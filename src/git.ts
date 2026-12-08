import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, posix, resolve } from 'node:path'
import type {
  BranchRef,
  ChangedFile,
  CommitDetailsResult,
  CommitNode,
  CommitRef,
  CompareSummaryResult,
  DiffRequestMode,
  DiffResult,
  FileStatus,
  GitLogResult,
  PathSuggestResult,
  PathSuggestion,
  RemoteErrorCode,
  RepoSource,
  RepoSummary,
  WorkingTreeSummary
} from './protocol'

const GIT_MAX_BUFFER = 16 * 1024 * 1024
const GIT_TIMEOUT_MS = 25_000
const SSH_TIMEOUT_MS = 20_000
const MAX_DIFF_CHARS = 650_000
const MAX_UNTRACKED_BYTES = 256 * 1024
const SSH_CONTROL_PATH = '/tmp/ogg-ssh-%C'

const SKIP_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '.Trash',
  'Library',
  'Applications',
  'Movies',
  'Music',
  'Pictures',
  'Public',
  'Downloads',
  '.cache',
  '.npm',
  '.pnpm-store',
  '.cargo',
  '.rustup',
  '.nvm',
  '.pyenv',
  '.rbenv',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.orca'
])

export interface GitExecResult {
  stdout: string
  stderr: string
  exitCode: number
}

export function normalizePosixPath(p: string): string {
  const trimmed = p.trim()
  if (!trimmed) return ''
  if (trimmed === '~' || trimmed.startsWith('~/')) return trimmed
  return posix.normalize(trimmed).replace(/\/+$/, '') || '/'
}

export function makeRepoId(repoPath: string, sshHost: string | null | undefined): string {
  if (sshHost && sshHost.trim()) {
    return `ssh:${sshHost.trim()}:${normalizePosixPath(repoPath)}`
  }
  return `local:${resolve(repoPath)}`
}

export function parseRepoId(repoId: string): { sshHost: string | null; path: string } {
  if (repoId.startsWith('ssh:')) {
    const rest = repoId.slice(4)
    const idx = rest.indexOf(':')
    if (idx > 0) {
      return {
        sshHost: rest.slice(0, idx),
        path: rest.slice(idx + 1)
      }
    }
  }
  if (repoId.startsWith('local:')) {
    return { sshHost: null, path: repoId.slice(6) }
  }
  return { sshHost: null, path: repoId }
}

export function parseUserRepoInput(
  rawPath: string,
  explicitSshHost?: string | null
): { sshHost: string | null; path: string } {
  const trimmed = rawPath.trim()
  if (explicitSshHost && explicitSshHost.trim()) {
    return { sshHost: explicitSshHost.trim(), path: trimmed }
  }
  // Support ssh://host/path
  const sshUrl = trimmed.match(/^ssh:\/\/([^/\s]+)(\/.*)$/)
  if (sshUrl) {
    return { sshHost: sshUrl[1], path: sshUrl[2] }
  }
  // Support shorthand `host:/path` or `host:~/path` (avoid single-letter Windows drive like C:\)
  const colonMatch = trimmed.match(/^([A-Za-z0-9._@-]{2,}):((?:\/|~\/|~).*)$/)
  if (colonMatch) {
    return { sshHost: colonMatch[1], path: colonMatch[2] }
  }
  return { sshHost: null, path: trimmed }
}

export function expandHome(inputPath: string): string {
  const trimmed = inputPath.trim()
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return join(homedir(), trimmed.slice(2))
  }
  return trimmed
}

export function assertSafeRef(ref: string): string {
  const trimmed = ref.trim()
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error(`Invalid git ref: ${ref}`)
  }
  return trimmed
}

export function assertSafeSshHost(sshHost: string): string {
  const trimmed = sshHost.trim()
  if (!trimmed || trimmed.startsWith('-') || /[\s'"`$;|&<>\\\r\n]/.test(trimmed)) {
    throw new Error(`Invalid SSH host: ${sshHost}`)
  }
  return trimmed
}

export function shellQuote(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`
}

export function shellQuoteRemotePath(p: string): string {
  const trimmed = p.trim()
  if (trimmed === '~') return '"$HOME"'
  if (trimmed.startsWith('~/')) {
    return `"$HOME/"${shellQuote(trimmed.slice(2))}`
  }
  return shellQuote(trimmed)
}

function buildSshArgs(sshHost: string, remoteCommand: string): string[] {
  const safeHost = assertSafeSshHost(sshHost)
  return [
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=8',
    '-o',
    'LogLevel=ERROR',
    '-o',
    'ControlMaster=auto',
    '-o',
    `ControlPath=${SSH_CONTROL_PATH}`,
    '-o',
    'ControlPersist=180',
    '--',
    safeHost,
    remoteCommand
  ]
}

/**
 * The `error` fields for a failed SSH call: its stderr, or else `fallback` together with an
 * `errorCode`, so the panel can show the generic message in its own language.
 */
function sshFailure(
  stderr: string,
  fallback: string
): { error: string; errorCode?: RemoteErrorCode } {
  const text = stderr.trim()
  return text ? { error: text } : { error: fallback, errorCode: 'ssh-unreachable' }
}

/** How long a failed SSH connection is remembered before the host is tried again. */
const SSH_UNREACHABLE_TTL_MS = 30_000
/** ssh exits 255 for its own failures; these messages mean the host itself cannot be reached. */
const SSH_UNREACHABLE_PATTERN =
  /timed out|could not resolve hostname|connection refused|no route to host|network is unreachable|host key verification failed|permission denied \(/i

const unreachableSshHosts = new Map<string, { until: number; stderr: string }>()

/**
 * A host that just failed to connect is not retried for a short while: every probe to an
 * unreachable host waits out the connect timeout, and discovery makes many of them.
 */
function knownUnreachable(sshHost: string): string | null {
  const entry = unreachableSshHosts.get(sshHost)
  if (!entry) return null
  if (entry.until <= Date.now()) {
    unreachableSshHosts.delete(sshHost)
    return null
  }
  return entry.stderr
}

function noteSshResult(sshHost: string, exitCode: number, stderr: string): void {
  if (exitCode === 0) {
    unreachableSshHosts.delete(sshHost)
  } else if (exitCode === 255 && SSH_UNREACHABLE_PATTERN.test(stderr)) {
    unreachableSshHosts.set(sshHost, { until: Date.now() + SSH_UNREACHABLE_TTL_MS, stderr })
  }
}

/** Forget unreachable hosts, so the next command tries them again (the refresh button). */
export function clearUnreachableSshHosts(): void {
  unreachableSshHosts.clear()
}

export function runSshCommand(
  sshHost: string,
  remoteCommand: string,
  options?: { allowNonZero?: boolean; timeoutMs?: number }
): Promise<GitExecResult> {
  const unreachable = knownUnreachable(sshHost)
  if (unreachable !== null) {
    return options?.allowNonZero
      ? Promise.resolve({ stdout: '', stderr: unreachable, exitCode: 255 })
      : Promise.reject(new Error(unreachable.trim() || 'ssh command failed'))
  }
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      'ssh',
      buildSshArgs(sshHost, remoteCommand),
      {
        maxBuffer: GIT_MAX_BUFFER,
        timeout: options?.timeoutMs ?? SSH_TIMEOUT_MS,
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C' }
      },
      (err, stdout, stderr) => {
        if (!err) {
          noteSshResult(sshHost, 0, '')
          resolvePromise({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 })
          return
        }
        const exitCode = typeof err.code === 'number' ? err.code : 1
        noteSshResult(sshHost, exitCode, stderr ?? '')
        if (options?.allowNonZero) {
          resolvePromise({ stdout: stdout ?? '', stderr: stderr ?? err.message, exitCode })
          return
        }
        const message = (stderr || err.message || 'ssh command failed').trim()
        rejectPromise(new Error(message))
      }
    )
  })
}

const SSH_SECTION_SEP = '__ORCA_GG_SECTION_9c41__'

/**
 * Runs several shell snippets in one SSH round-trip and returns each one's stdout, in order.
 * `sections` is shorter than `snippets` when the command was cut short; it is empty when the
 * host could not be reached at all.
 */
async function runSshSections(
  sshHost: string,
  snippets: string[],
  timeoutMs: number
): Promise<{ sections: string[]; stderr: string }> {
  if (snippets.length === 0) return { sections: [], stderr: '' }
  const script = snippets.map((snippet) => `${snippet}; printf '\\n${SSH_SECTION_SEP}\\n'`).join('; ')
  const res = await runSshCommand(sshHost, script, { allowNonZero: true, timeoutMs })
  const parts = res.stdout.split(SSH_SECTION_SEP)
  // Text after the last separator is not a section: the snippet it belongs to never finished.
  return { sections: parts.slice(0, -1), stderr: res.stderr }
}

/** Runs `fn` over `items` with at most `limit` running at once; results keep the input order. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const run = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
  return results
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function runSshCommandBuffer(
  sshHost: string,
  remoteCommand: string,
  timeoutMs = SSH_TIMEOUT_MS
): Promise<{ stdout: Buffer; exitCode: number }> {
  if (knownUnreachable(sshHost) !== null) {
    return Promise.resolve({ stdout: Buffer.alloc(0), exitCode: 255 })
  }
  return new Promise((resolvePromise) => {
    execFile(
      'ssh',
      buildSshArgs(sshHost, remoteCommand),
      {
        maxBuffer: GIT_MAX_BUFFER,
        timeout: timeoutMs,
        encoding: 'buffer',
        env: { ...process.env, LC_ALL: 'C' }
      },
      (err, stdout) => {
        const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? '')
        const exitCode = err ? (typeof err.code === 'number' ? err.code : 1) : 0
        resolvePromise({ stdout: buf, exitCode })
      }
    )
  })
}

export function readSshConfigHosts(): string[] {
  const cfgPath = join(homedir(), '.ssh', 'config')
  if (!existsSync(cfgPath)) return []
  try {
    const content = readFileSync(cfgPath, 'utf8')
    const hosts: string[] = []
    const seen = new Set<string>()
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, '').trim()
      if (!line) continue
      const match = line.match(/^Host\s+(.+)$/i)
      if (!match) continue
      for (const token of match[1].trim().split(/\s+/)) {
        if (!token || /[*?!]/.test(token)) continue
        if (!seen.has(token)) {
          seen.add(token)
          hosts.push(token)
        }
      }
    }
    return hosts
  } catch {
    return []
  }
}

export function runGit(
  cwd: string,
  args: string[],
  options?: { allowNonZero?: boolean; timeoutMs?: number; sshHost?: string | null }
): Promise<GitExecResult> {
  const sshHost = options?.sshHost?.trim() || null
  if (sshHost) {
    const remoteCmd = [
      'LC_ALL=C',
      'GIT_TERMINAL_PROMPT=0',
      'git',
      '-C',
      shellQuoteRemotePath(cwd),
      '-c',
      'core.quotepath=false',
      ...args.map(shellQuote)
    ].join(' ')
    return runSshCommand(sshHost, remoteCmd, {
      allowNonZero: options?.allowNonZero,
      timeoutMs: options?.timeoutMs ?? SSH_TIMEOUT_MS
    })
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const fullArgs = ['-c', 'core.quotepath=false', ...args]
    execFile(
      'git',
      fullArgs,
      {
        cwd,
        maxBuffer: GIT_MAX_BUFFER,
        timeout: options?.timeoutMs ?? GIT_TIMEOUT_MS,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          LC_ALL: 'C'
        }
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolvePromise({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 })
          return
        }
        const exitCode = typeof err.code === 'number' ? err.code : 1
        if (options?.allowNonZero) {
          resolvePromise({ stdout: stdout ?? '', stderr: stderr ?? err.message, exitCode })
          return
        }
        const message = (stderr || err.message || 'git command failed').trim()
        rejectPromise(new Error(message))
      }
    )
  })
}

export async function resolveGitRoot(
  inputPath: string,
  sshHost?: string | null
): Promise<string | null> {
  const host = sshHost?.trim() || null
  if (host) {
    const remoteCmd = `cd -- ${shellQuoteRemotePath(inputPath)} 2>/dev/null && LC_ALL=C git rev-parse --show-toplevel`
    const res = await runSshCommand(host, remoteCmd, { allowNonZero: true, timeoutMs: 10_000 })
    if (res.exitCode !== 0) return null
    const top = res.stdout.trim().split(/\r?\n/).pop()?.trim() ?? ''
    return top ? normalizePosixPath(top) : null
  }

  const expanded = resolve(expandHome(inputPath))
  if (!existsSync(expanded)) return null
  try {
    const stat = statSync(expanded)
    if (!stat.isDirectory()) return null
  } catch {
    return null
  }
  const res = await runGit(expanded, ['rev-parse', '--show-toplevel'], {
    allowNonZero: true,
    timeoutMs: 5_000
  })
  if (res.exitCode !== 0) return null
  const top = res.stdout.trim()
  return top ? resolve(top) : null
}

/** Local probes run a few at a time; remote ones share one SSH round-trip per this many paths. */
const LOCAL_PROBE_CONCURRENCY = 8
const REMOTE_ROOTS_PER_ROUND_TRIP = 40

/**
 * `resolveGitRoot` for many paths on one host. Remote paths are resolved in a single SSH
 * round-trip per batch instead of one each, which also keeps the plugin well under OpenSSH's
 * per-connection session limit.
 */
export async function resolveGitRoots(
  paths: readonly string[],
  sshHost?: string | null
): Promise<Map<string, string | null>> {
  const host = sshHost?.trim() || null
  const unique = Array.from(new Set(paths))
  const roots = new Map<string, string | null>()

  if (!host) {
    const resolved = await mapLimit(unique, LOCAL_PROBE_CONCURRENCY, (p) => resolveGitRoot(p, null))
    unique.forEach((p, index) => roots.set(p, resolved[index]))
    return roots
  }

  await Promise.all(
    chunked(unique, REMOTE_ROOTS_PER_ROUND_TRIP).map(async (batch) => {
      const snippets = batch.map(
        (p) =>
          `(cd -- ${shellQuoteRemotePath(p)} 2>/dev/null && LC_ALL=C git rev-parse --show-toplevel 2>/dev/null) || true`
      )
      const { sections } = await runSshSections(host, snippets, 12_000)
      batch.forEach((p, index) => {
        const top = sections[index]?.trim().split(/\r?\n/).pop()?.trim() ?? ''
        roots.set(p, top ? normalizePosixPath(top) : null)
      })
    })
  )
  return roots
}

export function scanDirectoryForRepos(rootDir: string, maxDepth = 2, maxRepos = 60): string[] {
  const expanded = resolve(expandHome(rootDir))
  if (!existsSync(expanded)) return []
  const found: string[] = []
  const visited = new Set<string>()

  function walk(dir: string, depth: number): void {
    if (found.length >= maxRepos || depth > maxDepth) return
    if (visited.has(dir)) return
    visited.add(dir)

    const gitMarker = join(dir, '.git')
    if (existsSync(gitMarker)) {
      found.push(dir)
      return
    }
    if (depth === maxDepth) return

    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }

    for (const name of entries) {
      if (found.length >= maxRepos) break
      if (!name || name.startsWith('.') || SKIP_SCAN_DIRS.has(name)) continue
      const child = join(dir, name)
      try {
        const st = lstatSync(child)
        if (!st.isDirectory() || st.isSymbolicLink()) continue
      } catch {
        continue
      }
      walk(child, depth + 1)
    }
  }

  walk(expanded, 0)
  return found
}

export async function scanRemoteDirectoryForRepos(
  sshHost: string,
  rootDir: string,
  maxDepth = 2,
  maxRepos = 40
): Promise<string[]> {
  const depth = Math.max(1, Math.min(4, maxDepth + 1))
  const quotedRoot = shellQuoteRemotePath(rootDir)
  // Prune common heavy directories and stop descending inside discovered git repos
  const cmd = [
    `if [ -d ${quotedRoot} ]; then`,
    `find ${quotedRoot} -maxdepth ${depth}`,
    `\\( -name node_modules -o -name .cache -o -name .venv -o -name venv -o -name target -o -name dist -o -name build \\) -prune -o`,
    `-name .git -print -prune 2>/dev/null | head -n ${maxRepos};`,
    `fi`
  ].join(' ')
  const res = await runSshCommand(sshHost, cmd, { allowNonZero: true, timeoutMs: 12_000 })
  if (!res.stdout.trim()) return []
  const repos: string[] = []
  const seen = new Set<string>()
  for (const line of res.stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.endsWith('/.git')) continue
    const repoDir = normalizePosixPath(trimmed.slice(0, -'/.git'.length))
    if (repoDir && !seen.has(repoDir)) {
      seen.add(repoDir)
      repos.push(repoDir)
    }
  }
  return repos
}

export function parseDecorations(raw: string): CommitRef[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)

  const refs: CommitRef[] = []
  for (const part of parts) {
    if (part.startsWith('HEAD -> ')) {
      const branch = part.slice('HEAD -> '.length).trim()
      if (branch) {
        refs.push({ name: branch, kind: 'branch', isHead: true })
      }
      continue
    }
    if (part === 'HEAD') {
      refs.push({ name: 'HEAD', kind: 'head', isHead: true })
      continue
    }
    if (part.startsWith('tag: ')) {
      const tag = part.slice('tag: '.length).trim()
      if (tag) refs.push({ name: tag, kind: 'tag' })
      continue
    }
    if (part.includes(' -> ')) {
      const target = part.split(' -> ')[1]?.trim()
      if (target) refs.push({ name: target, kind: 'remote' })
      continue
    }
    if (part.includes('/')) {
      refs.push({ name: part, kind: 'remote' })
    } else {
      refs.push({ name: part, kind: 'branch' })
    }
  }
  return refs
}

export function normalizeDecorations(refs: CommitRef[], localBranchSet: Set<string>): CommitRef[] {
  return refs.map((ref) => {
    if (ref.kind === 'remote' && localBranchSet.has(ref.name)) {
      return { ...ref, kind: 'branch' }
    }
    return ref
  })
}

export function parseStatusPorcelainV2(output: string): {
  branch: string
  headHash: string | null
  ahead: number
  behind: number
  stagedCount: number
  unstagedCount: number
  untrackedCount: number
} {
  let branch = 'HEAD'
  let headHash: string | null = null
  let ahead = 0
  let behind = 0
  let stagedCount = 0
  let unstagedCount = 0
  let untrackedCount = 0

  for (const line of output.split(/\r?\n/)) {
    if (!line) continue
    if (line.startsWith('# branch.oid ')) {
      const oid = line.slice('# branch.oid '.length).trim()
      headHash = oid === '(initial)' ? null : oid
    } else if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length).trim()
      branch = head === '(detached)' ? (headHash ? headHash.slice(0, 7) : 'HEAD') : head
    } else if (line.startsWith('# branch.ab ')) {
      const match = line.match(/\+(\d+)\s+-(\d+)/)
      if (match) {
        ahead = Number(match[1]) || 0
        behind = Number(match[2]) || 0
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const xy = line.slice(2, 4)
      const x = xy[0]
      const y = xy[1]
      if (x && x !== '.') stagedCount += 1
      if (y && y !== '.') unstagedCount += 1
    } else if (line.startsWith('u ')) {
      stagedCount += 1
      unstagedCount += 1
    } else if (line.startsWith('? ')) {
      untrackedCount += 1
    }
  }

  return {
    branch,
    headHash,
    ahead,
    behind,
    stagedCount,
    unstagedCount,
    untrackedCount
  }
}

export interface RepoSummaryMeta {
  name?: string
  source: RepoSource
  workspaceId: string | null
  sshHost?: string | null
  isCustom: boolean
  isPinned: boolean
}

const SUMMARY_TIME_MARKER = '__ORCA_GG_TIME__'
const LOCAL_SUMMARY_CONCURRENCY = 8
const REMOTE_SUMMARIES_PER_ROUND_TRIP = 20

/** The fields of a summary that do not depend on git's answer. */
function summaryIdentity(
  repoPath: string,
  meta: RepoSummaryMeta
): Pick<
  RepoSummary,
  'id' | 'path' | 'sshHost' | 'name' | 'source' | 'workspaceId' | 'hostLabel' | 'isCustom' | 'isPinned'
> {
  const sshHost = meta.sshHost?.trim() || null
  return {
    id: makeRepoId(repoPath, sshHost),
    path: repoPath,
    sshHost,
    name: meta.name?.trim() || (sshHost ? posix.basename(repoPath) : basename(repoPath)),
    source: meta.source,
    workspaceId: meta.workspaceId,
    hostLabel: sshHost ?? 'local',
    isCustom: meta.isCustom,
    isPinned: meta.isPinned
  }
}

function summaryFromGit(
  repoPath: string,
  meta: RepoSummaryMeta,
  statusOut: string,
  timeOut: string
): RepoSummary {
  const parsed = parseStatusPorcelainV2(statusOut)
  const rawTime = Number.parseInt(timeOut.trim(), 10)
  return {
    ...summaryIdentity(repoPath, meta),
    branch: parsed.branch,
    headHash: parsed.headHash,
    isDirty: parsed.stagedCount + parsed.unstagedCount + parsed.untrackedCount > 0,
    stagedCount: parsed.stagedCount,
    unstagedCount: parsed.unstagedCount,
    untrackedCount: parsed.untrackedCount,
    ahead: parsed.ahead,
    behind: parsed.behind,
    lastCommitTime: Number.isFinite(rawTime) ? rawTime : null
  }
}

/** The summary of a remote repo whose host did not answer. */
function unreachableSummary(repoPath: string, meta: RepoSummaryMeta, stderr: string): RepoSummary {
  return {
    ...summaryIdentity(repoPath, meta),
    // Empty: the panel shows its own translated "Offline" label for an unreachable repo.
    branch: '',
    headHash: null,
    isDirty: false,
    stagedCount: 0,
    unstagedCount: 0,
    untrackedCount: 0,
    ahead: 0,
    behind: 0,
    lastCommitTime: null,
    ...sshFailure(stderr, 'SSH connection failed')
  }
}

/** Status, a marker, then the last commit time: one repo's summary in a single remote command. */
function remoteSummarySnippet(repoPath: string): string {
  const qPath = shellQuoteRemotePath(repoPath)
  return `LC_ALL=C GIT_OPTIONAL_LOCKS=0 git -C ${qPath} -c core.quotepath=false status --porcelain=v2 --branch; printf '\\n${SUMMARY_TIME_MARKER}\\n'; LC_ALL=C git -C ${qPath} log -1 --format=%ct 2>/dev/null || true`
}

function splitSummaryOutput(output: string): { statusOut: string; timeOut: string } | null {
  const idx = output.indexOf(SUMMARY_TIME_MARKER)
  if (idx === -1) return null
  return { statusOut: output.slice(0, idx), timeOut: output.slice(idx + SUMMARY_TIME_MARKER.length) }
}

export async function getRepoSummary(repoPath: string, meta: RepoSummaryMeta): Promise<RepoSummary> {
  const sshHost = meta.sshHost?.trim() || null

  if (sshHost) {
    // Combine status + last commit timestamp into 1 SSH round-trip
    const res = await runSshCommand(sshHost, remoteSummarySnippet(repoPath), {
      allowNonZero: true,
      timeoutMs: 12_000
    })
    const split = splitSummaryOutput(res.stdout)
    if (!split && res.exitCode !== 0) return unreachableSummary(repoPath, meta, res.stderr)
    return summaryFromGit(repoPath, meta, split?.statusOut ?? res.stdout, split?.timeOut ?? '')
  }

  // Why no optional locks: this status runs in the background for every listed repo, and must not
  // hold `index.lock` while the person or an agent is committing in one of them.
  const [statusRes, timeRes] = await Promise.all([
    runGit(repoPath, ['--no-optional-locks', 'status', '--porcelain=v2', '--branch'], {
      allowNonZero: true
    }),
    runGit(repoPath, ['log', '-1', '--format=%ct'], { allowNonZero: true })
  ])
  return summaryFromGit(repoPath, meta, statusRes.stdout, timeRes.stdout)
}

/**
 * `getRepoSummary` for many repos, in the input order (null where it failed). Local repos run a
 * few at a time; remote ones are grouped by host and share one SSH round-trip per batch.
 */
export async function getRepoSummaries(
  items: ReadonlyArray<{ path: string; meta: RepoSummaryMeta }>
): Promise<Array<RepoSummary | null>> {
  const results = new Array<RepoSummary | null>(items.length).fill(null)
  const local: number[] = []
  const byHost = new Map<string, number[]>()
  items.forEach((item, index) => {
    const host = item.meta.sshHost?.trim() || null
    if (!host) {
      local.push(index)
      return
    }
    const list = byHost.get(host)
    if (list) list.push(index)
    else byHost.set(host, [index])
  })

  const localWork = mapLimit(local, LOCAL_SUMMARY_CONCURRENCY, async (index) => {
    // A repo whose summary fails is left out of the list rather than failing all of them.
    results[index] = await getRepoSummary(items[index].path, items[index].meta).catch(() => null)
  })

  const remoteWork = Array.from(byHost, ([host, indexes]) =>
    Promise.all(
      chunked(indexes, REMOTE_SUMMARIES_PER_ROUND_TRIP).map(async (batch) => {
        const { sections, stderr } = await runSshSections(
          host,
          batch.map((index) => remoteSummarySnippet(items[index].path)),
          12_000 + batch.length * 1_500
        )
        batch.forEach((index, position) => {
          const { path, meta } = items[index]
          const split = position < sections.length ? splitSummaryOutput(sections[position]) : null
          // No section: the host was unreachable, or the batch was cut short before this repo.
          results[index] = split
            ? summaryFromGit(path, meta, split.statusOut, split.timeOut)
            : unreachableSummary(path, meta, stderr)
        })
      })
    )
  )

  await Promise.all([localWork, ...remoteWork])
  return results
}

function parseNameStatusZ(
  output: string
): Array<{ status: FileStatus; path: string; oldPath?: string }> {
  const tokens = output.split('\0')
  const items: Array<{ status: FileStatus; path: string; oldPath?: string }> = []
  let i = 0
  while (i < tokens.length) {
    const rawStatus = tokens[i]
    if (!rawStatus) {
      i += 1
      continue
    }
    const code = rawStatus[0] as FileStatus
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[i + 1] ?? ''
      const newPath = tokens[i + 2] ?? ''
      if (newPath) {
        items.push({ status: code, path: newPath, oldPath })
      }
      i += 3
    } else {
      const filePath = tokens[i + 1] ?? ''
      if (filePath) {
        const normalized: FileStatus =
          code === 'A' || code === 'M' || code === 'D' || code === 'T' || code === 'U' ? code : 'M'
        items.push({ status: normalized, path: filePath })
      }
      i += 2
    }
  }
  return items
}

function parseNumstatZ(
  output: string
): Map<string, { additions: number; deletions: number; binary: boolean }> {
  const map = new Map<string, { additions: number; deletions: number; binary: boolean }>()
  const tokens = output.split('\0')
  let i = 0
  while (i < tokens.length) {
    const entry = tokens[i]
    if (!entry) {
      i += 1
      continue
    }
    const parts = entry.split('\t')
    if (parts.length < 3) {
      i += 1
      continue
    }
    const addRaw = parts[0]
    const delRaw = parts[1]
    const binary = addRaw === '-' && delRaw === '-'
    const additions = binary ? 0 : Number.parseInt(addRaw, 10) || 0
    const deletions = binary ? 0 : Number.parseInt(delRaw, 10) || 0

    let filePath = parts.slice(2).join('\t')
    if (filePath === '') {
      filePath = tokens[i + 2] ?? tokens[i + 1] ?? ''
      i += 3
    } else {
      i += 1
    }
    if (filePath) {
      map.set(filePath, { additions, deletions, binary })
    }
  }
  return map
}

export function mergeFileStats(
  nameStatusOut: string,
  numstatOut: string,
  section?: 'staged' | 'unstaged' | 'untracked'
): ChangedFile[] {
  const statuses = parseNameStatusZ(nameStatusOut)
  const stats = parseNumstatZ(numstatOut)
  const seen = new Set<string>()
  const files: ChangedFile[] = []

  for (const item of statuses) {
    const key = `${section ?? ''}:${item.path}`
    if (seen.has(key)) continue
    seen.add(key)
    const stat = stats.get(item.path) ?? { additions: 0, deletions: 0, binary: false }
    const file: ChangedFile = {
      path: item.path,
      status: item.status,
      additions: stat.additions,
      deletions: stat.deletions,
      binary: stat.binary
    }
    if (item.oldPath) file.oldPath = item.oldPath
    if (section) file.section = section
    files.push(file)
  }
  return files
}

function buildRemoteGitSnippet(repoPath: string, args: string[]): string {
  return [
    'LC_ALL=C',
    'GIT_TERMINAL_PROMPT=0',
    'git',
    '-C',
    shellQuoteRemotePath(repoPath),
    '-c',
    'core.quotepath=false',
    ...args.map(shellQuote)
  ].join(' ')
}

/**
 * Run multiple git commands in a single SSH round-trip (avoids OpenSSH MaxSessions exhaustion
 * and cuts remote latency by ~5x). Each section output is returned in order.
 */
async function runSshGitBatch(
  sshHost: string,
  repoPath: string,
  commandArgLists: string[][],
  timeoutMs = SSH_TIMEOUT_MS
): Promise<string[]> {
  const sep = '__ORCA_GG_BATCH_SEP_7f3a__'
  const parts = commandArgLists.map(
    (args) => `(${buildRemoteGitSnippet(repoPath, args)} 2>/dev/null || true)`
  )
  const script = parts.join(`; printf '\\n${sep}\\n'; `)
  const res = await runSshCommand(sshHost, script, { allowNonZero: true, timeoutMs })
  if (res.exitCode !== 0 && !res.stdout) {
    throw new Error((res.stderr || `SSH command failed on ${sshHost}`).trim())
  }
  const sections = res.stdout.split(`\n${sep}\n`)
  // Handle case where first command produced empty stdout so separator starts at byte 0
  if (sections.length < commandArgLists.length) {
    return res.stdout.split(sep).map((s) => s.replace(/^\r?\n/, ''))
  }
  return sections
}

export async function getWorkingTreeSummary(
  repoPath: string,
  sshHost?: string | null
): Promise<WorkingTreeSummary> {
  const host = sshHost?.trim() || null
  let stagedStatusOut = ''
  let stagedNumOut = ''
  let unstagedStatusOut = ''
  let unstagedNumOut = ''
  let untrackedOut = ''

  if (host) {
    const [s1, s2, s3, s4, s5] = await runSshGitBatch(host, repoPath, [
      ['diff', '--cached', '--name-status', '-z', '-M'],
      ['diff', '--cached', '--numstat', '-z', '-M'],
      ['diff', '--name-status', '-z', '-M'],
      ['diff', '--numstat', '-z', '-M'],
      ['ls-files', '--others', '--exclude-standard', '-z']
    ])
    stagedStatusOut = s1 ?? ''
    stagedNumOut = s2 ?? ''
    unstagedStatusOut = s3 ?? ''
    unstagedNumOut = s4 ?? ''
    untrackedOut = s5 ?? ''
  } else {
    const opt = { allowNonZero: true }
    const [stagedStatus, stagedNum, unstagedStatus, unstagedNum, untrackedRes] = await Promise.all([
      runGit(repoPath, ['diff', '--cached', '--name-status', '-z', '-M'], opt),
      runGit(repoPath, ['diff', '--cached', '--numstat', '-z', '-M'], opt),
      runGit(repoPath, ['diff', '--name-status', '-z', '-M'], opt),
      runGit(repoPath, ['diff', '--numstat', '-z', '-M'], opt),
      runGit(repoPath, ['ls-files', '--others', '--exclude-standard', '-z'], opt)
    ])
    stagedStatusOut = stagedStatus.stdout
    stagedNumOut = stagedNum.stdout
    unstagedStatusOut = unstagedStatus.stdout
    unstagedNumOut = unstagedNum.stdout
    untrackedOut = untrackedRes.stdout
  }

  const stagedFiles = mergeFileStats(stagedStatusOut, stagedNumOut, 'staged')
  const unstagedFiles = mergeFileStats(unstagedStatusOut, unstagedNumOut, 'unstaged')
  const untrackedPaths = untrackedOut
    .split('\0')
    .map((p) => p.trim())
    .filter(Boolean)

  const untrackedFiles: ChangedFile[] = untrackedPaths.map((p) => ({
    path: p,
    status: '?',
    additions: 0,
    deletions: 0,
    binary: false,
    section: 'untracked'
  }))

  return {
    stagedCount: stagedFiles.length,
    unstagedCount: unstagedFiles.length,
    untrackedCount: untrackedFiles.length,
    files: [...stagedFiles, ...unstagedFiles, ...untrackedFiles]
  }
}

export async function getGitLog(input: {
  repoPath: string
  sshHost?: string | null
  branch?: string
  search?: string
  includeRemotes?: boolean
  limit?: number
  skip?: number
}): Promise<GitLogResult> {
  const { repoPath } = input
  const sshHost = input.sshHost?.trim() || null
  const limit = Math.max(10, Math.min(1000, input.limit ?? 150))
  const skip = Math.max(0, input.skip ?? 0)
  const includeRemotes = input.includeRemotes ?? true
  const opt = { allowNonZero: true, sshHost }

  const logArgs = [
    'log',
    '--topo-order',
    `--max-count=${limit + 1}`,
    `--skip=${skip}`,
    '--format=%x1e%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D'
  ]

  const branchFilter = input.branch?.trim()
  if (branchFilter && branchFilter !== '__ALL__') {
    logArgs.push(assertSafeRef(branchFilter))
  } else if (includeRemotes) {
    logArgs.push('--branches', '--remotes', '--tags', 'HEAD')
  } else {
    logArgs.push('--branches', '--tags', 'HEAD')
  }

  const search = input.search?.trim()

  let refsOut = ''
  let tagsOut = ''
  let headHash: string | null = null
  let headBranchOut = ''
  let workingTree: WorkingTreeSummary
  let preloadedLogOut: string | null = null

  if (sshHost) {
    // Batch all metadata + working tree + (non-search) git log into ONE single SSH round-trip!
    const batchCmds: string[][] = [
      [
        'for-each-ref',
        '--sort=-committerdate',
        '--format=%(refname)\x1f%(refname:short)\x1f%(objectname)\x1f%(HEAD)\x1f%(upstream:short)',
        'refs/heads',
        'refs/remotes'
      ],
      ['tag', '--sort=-creatordate'],
      ['rev-parse', '--verify', 'HEAD'],
      ['symbolic-ref', '--short', 'HEAD'],
      ['diff', '--cached', '--name-status', '-z', '-M'],
      ['diff', '--cached', '--numstat', '-z', '-M'],
      ['diff', '--name-status', '-z', '-M'],
      ['diff', '--numstat', '-z', '-M'],
      ['ls-files', '--others', '--exclude-standard', '-z']
    ]
    if (!search) {
      batchCmds.push(logArgs)
    }
    const sections = await runSshGitBatch(sshHost, repoPath, batchCmds, 25_000)
    refsOut = sections[0] ?? ''
    tagsOut = sections[1] ?? ''
    const headTrim = (sections[2] ?? '').trim()
    headHash = /^[0-9a-f]{40}$/i.test(headTrim) ? headTrim : null
    headBranchOut = (sections[3] ?? '').trim()

    const stagedFiles = mergeFileStats(sections[4] ?? '', sections[5] ?? '', 'staged')
    const unstagedFiles = mergeFileStats(sections[6] ?? '', sections[7] ?? '', 'unstaged')
    const untrackedFiles: ChangedFile[] = (sections[8] ?? '')
      .split('\0')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => ({
        path: p,
        status: '?',
        additions: 0,
        deletions: 0,
        binary: false,
        section: 'untracked'
      }))
    workingTree = {
      stagedCount: stagedFiles.length,
      unstagedCount: unstagedFiles.length,
      untrackedCount: untrackedFiles.length,
      files: [...stagedFiles, ...unstagedFiles, ...untrackedFiles]
    }
    if (!search) {
      preloadedLogOut = sections[9] ?? ''
    }
  } else {
    const [refsRes, tagsRes, headRes, headBranchRes, wt] = await Promise.all([
      runGit(
        repoPath,
        [
          'for-each-ref',
          '--sort=-committerdate',
          '--format=%(refname)\x1f%(refname:short)\x1f%(objectname)\x1f%(HEAD)\x1f%(upstream:short)',
          'refs/heads',
          'refs/remotes'
        ],
        opt
      ),
      runGit(repoPath, ['tag', '--sort=-creatordate'], opt),
      runGit(repoPath, ['rev-parse', '--verify', 'HEAD'], opt),
      runGit(repoPath, ['symbolic-ref', '--short', 'HEAD'], opt),
      getWorkingTreeSummary(repoPath, null)
    ])
    refsOut = refsRes.stdout
    tagsOut = tagsRes.stdout
    headHash = headRes.exitCode === 0 ? headRes.stdout.trim() || null : null
    headBranchOut = headBranchRes.exitCode === 0 ? headBranchRes.stdout.trim() : ''
    workingTree = wt
  }

  const currentBranch = headBranchOut
    ? headBranchOut
    : headHash
      ? `HEAD (${headHash.slice(0, 7)})`
      : 'Unborn HEAD'

  const branches: BranchRef[] = []
  const localBranchSet = new Set<string>()
  for (const line of refsOut.split(/\r?\n/)) {
    if (!line) continue
    const [fullName, shortName, hash, headMark, upstream] = line.split('\x1f')
    if (!fullName || !shortName) continue
    if (shortName.endsWith('/HEAD')) continue
    const kind = fullName.startsWith('refs/remotes/') ? 'remote' : 'branch'
    if (kind === 'branch') localBranchSet.add(shortName)
    branches.push({
      name: shortName,
      fullName,
      kind,
      hash: hash ?? '',
      isHead: headMark === '*',
      upstream: upstream || null
    })
  }

  const tags = tagsOut
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 200)

  if (!headHash) {
    return {
      repoPath,
      sshHost,
      headHash: null,
      currentBranch,
      branches,
      tags,
      commits: [],
      hasMore: false,
      workingTree
    }
  }

  let commits: CommitNode[] = []

  if (search) {
    const looksLikeSha = /^[0-9a-f]{4,40}$/i.test(search)
    if (looksLikeSha) {
      const revCheck = await runGit(repoPath, ['rev-parse', '--verify', `${search}^{commit}`], opt)
      if (revCheck.exitCode === 0 && revCheck.stdout.trim()) {
        const singleRes = await runGit(
          repoPath,
          [
            'log',
            '-1',
            '--format=%x1e%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D',
            revCheck.stdout.trim()
          ],
          opt
        )
        commits = parseGitLogOutput(singleRes.stdout, localBranchSet)
      }
    }

    if (commits.length === 0) {
      const grepArgs = [...logArgs, '--regexp-ignore-case', `--grep=${search}`]
      const grepRes = await runGit(repoPath, grepArgs, opt)
      commits = parseGitLogOutput(grepRes.stdout, localBranchSet)

      if (commits.length === 0) {
        const authorArgs = [...logArgs, '--regexp-ignore-case', `--author=${search}`]
        const authorRes = await runGit(repoPath, authorArgs, opt)
        commits = parseGitLogOutput(authorRes.stdout, localBranchSet)
      }
    }
  } else if (preloadedLogOut !== null) {
    commits = parseGitLogOutput(preloadedLogOut, localBranchSet)
  } else {
    const logRes = await runGit(repoPath, logArgs, opt)
    commits = parseGitLogOutput(logRes.stdout, localBranchSet)
  }

  const hasMore = commits.length > limit
  if (hasMore) {
    commits = commits.slice(0, limit)
  }

  return {
    repoPath,
    sshHost,
    headHash,
    currentBranch,
    branches,
    tags,
    commits,
    hasMore,
    workingTree
  }
}

export function parseGitLogOutput(stdout: string, localBranchSet = new Set<string>()): CommitNode[] {
  const records = stdout.split('\x1e')
  const commits: CommitNode[] = []
  for (const record of records) {
    const cleaned = record.replace(/^\r?\n+|\r?\n+$/g, '')
    if (!cleaned) continue
    const fields = cleaned.split('\x1f')
    if (fields.length < 7) continue
    const [hash, shortHash, parentsRaw, authorName, authorEmail, authorDateRaw, subject, decorRaw] =
      fields
    if (!hash) continue
    const parents = (parentsRaw ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    const refs = normalizeDecorations(parseDecorations(decorRaw ?? ''), localBranchSet)
    commits.push({
      hash,
      shortHash: shortHash || hash.slice(0, 7),
      parents,
      authorName: authorName ?? '',
      authorEmail: authorEmail ?? '',
      authorDate: Number.parseInt(authorDateRaw ?? '0', 10) || 0,
      subject: subject ?? '',
      refs
    })
  }
  return commits
}

export async function getCommitDetails(
  repoPath: string,
  hash: string,
  sshHost?: string | null
): Promise<CommitDetailsResult> {
  const host = sshHost?.trim() || null
  const safeHash = assertSafeRef(hash)
  const metaFormat = '%H%x1f%h%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%s%x1f%b%x1f%D'

  let metaOut = ''
  let nameStatusOut = ''
  let numstatOut = ''

  if (host) {
    const [s1, s2, s3] = await runSshGitBatch(host, repoPath, [
      ['show', '-s', `--format=${metaFormat}`, safeHash],
      ['show', '--format=', '--root', '-m', '--first-parent', '-M', '--name-status', '-z', safeHash],
      ['show', '--format=', '--root', '-m', '--first-parent', '-M', '--numstat', '-z', safeHash]
    ])
    metaOut = s1 ?? ''
    nameStatusOut = s2 ?? ''
    numstatOut = s3 ?? ''
  } else {
    const [metaRes, nameStatusRes, numstatRes] = await Promise.all([
      runGit(repoPath, ['show', '-s', `--format=${metaFormat}`, safeHash]),
      runGit(
        repoPath,
        ['show', '--format=', '--root', '-m', '--first-parent', '-M', '--name-status', '-z', safeHash],
        { allowNonZero: true }
      ),
      runGit(
        repoPath,
        ['show', '--format=', '--root', '-m', '--first-parent', '-M', '--numstat', '-z', safeHash],
        { allowNonZero: true }
      )
    ])
    metaOut = metaRes.stdout
    nameStatusOut = nameStatusRes.stdout
    numstatOut = numstatRes.stdout
  }

  const fields = metaOut.split('\x1f')
  const [
    fullHash,
    shortHash,
    parentsRaw,
    authorName,
    authorEmail,
    authorDateRaw,
    committerName,
    committerDateRaw,
    subject,
    body,
    decorRaw
  ] = fields

  const files = mergeFileStats(nameStatusOut, numstatOut)
  let totalAdditions = 0
  let totalDeletions = 0
  for (const f of files) {
    totalAdditions += f.additions
    totalDeletions += f.deletions
  }

  return {
    repoPath,
    sshHost: host,
    hash: (fullHash ?? safeHash).trim(),
    shortHash: (shortHash ?? safeHash.slice(0, 7)).trim(),
    parents: (parentsRaw ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    authorName: authorName ?? '',
    authorEmail: authorEmail ?? '',
    authorDate: Number.parseInt(authorDateRaw ?? '0', 10) || 0,
    committerName: committerName ?? '',
    committerDate: Number.parseInt(committerDateRaw ?? '0', 10) || 0,
    subject: subject ?? '',
    body: (body ?? '').trim(),
    refs: parseDecorations((decorRaw ?? '').trim()),
    files,
    totalAdditions,
    totalDeletions
  }
}

export async function getCompareSummary(
  repoPath: string,
  baseRef: string,
  targetRef: string,
  threeDot = false,
  sshHost?: string | null
): Promise<CompareSummaryResult> {
  const host = sshHost?.trim() || null
  const safeBase = assertSafeRef(baseRef)
  const isWorkingTarget = targetRef === '__WORKING__'
  const rangeArg = isWorkingTarget
    ? [safeBase]
    : [`${safeBase}${threeDot ? '...' : '..'}${assertSafeRef(targetRef)}`]

  let nameStatusOut = ''
  let numstatOut = ''
  if (host) {
    const [s1, s2] = await runSshGitBatch(host, repoPath, [
      ['diff', '-M', '--name-status', '-z', ...rangeArg],
      ['diff', '-M', '--numstat', '-z', ...rangeArg]
    ])
    nameStatusOut = s1 ?? ''
    numstatOut = s2 ?? ''
  } else {
    const opt = { allowNonZero: true }
    const [nameStatusRes, numstatRes] = await Promise.all([
      runGit(repoPath, ['diff', '-M', '--name-status', '-z', ...rangeArg], opt),
      runGit(repoPath, ['diff', '-M', '--numstat', '-z', ...rangeArg], opt)
    ])
    nameStatusOut = nameStatusRes.stdout
    numstatOut = numstatRes.stdout
  }

  const files = mergeFileStats(nameStatusOut, numstatOut)
  let totalAdditions = 0
  let totalDeletions = 0
  for (const f of files) {
    totalAdditions += f.additions
    totalDeletions += f.deletions
  }

  return {
    repoPath,
    sshHost: host,
    baseRef: safeBase,
    targetRef,
    baseLabel: /^[0-9a-f]{40}$/i.test(safeBase) ? safeBase.slice(0, 7) : safeBase,
    targetLabel: isWorkingTarget
      ? 'Working Tree'
      : /^[0-9a-f]{40}$/i.test(targetRef)
        ? targetRef.slice(0, 7)
        : targetRef,
    threeDot: isWorkingTarget ? false : threeDot,
    files,
    totalAdditions,
    totalDeletions
  }
}

function truncateDiff(raw: string): { rawDiff: string; truncated: boolean } {
  if (raw.length <= MAX_DIFF_CHARS) {
    return { rawDiff: raw, truncated: false }
  }
  const sliced = raw.slice(0, MAX_DIFF_CHARS)
  const lastNewline = sliced.lastIndexOf('\n')
  return {
    rawDiff: lastNewline > 0 ? sliced.slice(0, lastNewline) : sliced,
    truncated: true
  }
}

function synthesizeUntrackedDiffFromBuffer(buf: Buffer, relPath: string): DiffResult {
  const truncated = buf.length > MAX_UNTRACKED_BYTES
  const slice = truncated ? buf.subarray(0, MAX_UNTRACKED_BYTES) : buf

  const probeLen = Math.min(slice.length, 8192)
  for (let i = 0; i < probeLen; i += 1) {
    if (slice[i] === 0) {
      return {
        rawDiff: `diff --git a/${relPath} b/${relPath}\nnew file mode 100644\nBinary files /dev/null and b/${relPath} differ\n`,
        truncated: false,
        filePath: relPath
      }
    }
  }

  const text = slice.toString('utf8')
  const lines = text.length === 0 ? [] : text.replace(/\r\n/g, '\n').split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }

  const header = [
    `diff --git a/${relPath} b/${relPath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${relPath}`,
    `@@ -0,0 +1,${lines.length} @@`
  ]
  for (const line of lines) {
    header.push(`+${line}`)
  }

  return {
    rawDiff: header.join('\n') + '\n',
    truncated,
    filePath: relPath
  }
}

async function buildUntrackedDiff(
  repoPath: string,
  relPath: string,
  sshHost?: string | null
): Promise<DiffResult> {
  const host = sshHost?.trim() || null
  if (host) {
    // Reject obvious traversal segments
    const normalizedRel = posix.normalize(relPath)
    if (normalizedRel.startsWith('..') || posix.isAbsolute(normalizedRel)) {
      throw new Error('File path outside repository')
    }
    const remoteFile = posix.join(normalizePosixPath(repoPath), normalizedRel)
    const cmd = `if [ -f ${shellQuoteRemotePath(remoteFile)} ]; then head -c ${MAX_UNTRACKED_BYTES + 1} -- ${shellQuoteRemotePath(remoteFile)}; fi`
    const res = await runSshCommandBuffer(host, cmd, 12_000)
    if (res.stdout.length === 0) {
      return { rawDiff: '', truncated: false, filePath: relPath }
    }
    return synthesizeUntrackedDiffFromBuffer(res.stdout, relPath)
  }

  const fullPath = resolve(repoPath, relPath)
  const normalizedRoot = resolve(repoPath)
  if (!fullPath.startsWith(normalizedRoot + '/') && fullPath !== normalizedRoot) {
    throw new Error('File path outside repository')
  }
  if (!existsSync(fullPath)) {
    return { rawDiff: '', truncated: false, filePath: relPath }
  }

  const stat = statSync(fullPath)
  if (stat.isDirectory()) {
    return { rawDiff: '', truncated: false, filePath: relPath }
  }

  const buf = readFileSync(fullPath)
  return synthesizeUntrackedDiffFromBuffer(buf, relPath)
}

export async function getDiff(input: {
  repoPath: string
  sshHost?: string | null
  mode: DiffRequestMode
  baseRef?: string
  targetRef?: string
  filePath?: string
  threeDot?: boolean
  contextLines?: number
}): Promise<DiffResult> {
  const { repoPath, mode, filePath } = input
  const sshHost = input.sshHost?.trim() || null
  const ctx = Math.max(0, Math.min(20, input.contextLines ?? 3))
  const pathTail = filePath ? ['--', filePath] : []

  if (mode === 'untracked') {
    if (!filePath) return { rawDiff: '', truncated: false }
    return buildUntrackedDiff(repoPath, filePath, sshHost)
  }

  let args: string[]
  if (mode === 'commit') {
    const hash = assertSafeRef(input.targetRef ?? input.baseRef ?? 'HEAD')
    args = [
      'show',
      '--format=',
      '--root',
      '-m',
      '--first-parent',
      '-M',
      `--unified=${ctx}`,
      hash,
      ...pathTail
    ]
  } else if (mode === 'compare') {
    const base = assertSafeRef(input.baseRef ?? 'HEAD~1')
    const target = input.targetRef ?? '__WORKING__'
    if (target === '__WORKING__') {
      args = ['diff', '-M', `--unified=${ctx}`, base, ...pathTail]
    } else {
      const range = `${base}${input.threeDot ? '...' : '..'}${assertSafeRef(target)}`
      args = ['diff', '-M', `--unified=${ctx}`, range, ...pathTail]
    }
  } else if (mode === 'working-staged') {
    args = ['diff', '--cached', '-M', `--unified=${ctx}`, ...pathTail]
  } else if (mode === 'working-unstaged') {
    args = ['diff', '-M', `--unified=${ctx}`, ...pathTail]
  } else {
    const headCheck = await runGit(repoPath, ['rev-parse', '--verify', 'HEAD'], {
      allowNonZero: true,
      sshHost
    })
    if (headCheck.exitCode === 0) {
      args = ['diff', 'HEAD', '-M', `--unified=${ctx}`, ...pathTail]
    } else {
      args = ['diff', '--cached', '-M', `--unified=${ctx}`, ...pathTail]
    }
  }

  const res = await runGit(repoPath, args, { allowNonZero: true, sshHost })
  const { rawDiff, truncated } = truncateDiff(res.stdout)
  return filePath ? { rawDiff, truncated, filePath } : { rawDiff, truncated }
}

/**
 * List directory suggestions (marking Git repositories) for path autocomplete on local or SSH hosts.
 */
export async function suggestDirectories(input: {
  sshHost?: string | null
  input: string
}): Promise<PathSuggestResult> {
  const parsed = parseUserRepoInput(input.input, input.sshHost)
  const sshHost = parsed.sshHost?.trim() || null
  const rawInput = parsed.path.trim()

  if (sshHost) {
    return suggestRemoteDirectories(sshHost, rawInput)
  }
  return suggestLocalDirectories(rawInput)
}

function splitDirAndPrefix(raw: string, isPosixRemote: boolean): { dirPart: string; prefix: string } {
  if (!raw) {
    return { dirPart: '~', prefix: '' }
  }
  if (raw === '~') {
    return { dirPart: '~', prefix: '' }
  }
  if (raw.endsWith('/')) {
    return { dirPart: raw, prefix: '' }
  }
  const idx = raw.lastIndexOf('/')
  if (idx === -1) {
    return { dirPart: isPosixRemote ? '~' : '~', prefix: raw }
  }
  if (idx === 0) {
    return { dirPart: '/', prefix: raw.slice(1) }
  }
  return {
    dirPart: raw.slice(0, idx),
    prefix: raw.slice(idx + 1)
  }
}

function suggestLocalDirectories(rawInput: string): PathSuggestResult {
  const { dirPart, prefix } = splitDirAndPrefix(rawInput, false)
  const baseDir = resolve(expandHome(dirPart))
  const lowerPrefix = prefix.toLowerCase()
  const showHidden = prefix.startsWith('.')

  if (!existsSync(baseDir)) {
    return { baseDir, sshHost: null, entries: [] }
  }

  let names: string[]
  try {
    names = readdirSync(baseDir)
  } catch (err) {
    return {
      baseDir,
      sshHost: null,
      entries: [],
      error: err instanceof Error ? err.message : String(err)
    }
  }

  const entries: PathSuggestion[] = []
  for (const name of names) {
    if (!showHidden && name.startsWith('.')) continue
    if (SKIP_SCAN_DIRS.has(name) && !lowerPrefix) continue
    if (lowerPrefix && !name.toLowerCase().includes(lowerPrefix)) continue
    const full = join(baseDir, name)
    try {
      const st = statSync(full)
      if (!st.isDirectory()) continue
    } catch {
      continue
    }
    const isGitRepo = existsSync(join(full, '.git'))
    entries.push({ name, path: full, isGitRepo })
  }

  // Sort: Git repos first, then prefix matches, then alphabetical
  entries.sort((a, b) => {
    if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1
    if (lowerPrefix) {
      const aStarts = a.name.toLowerCase().startsWith(lowerPrefix)
      const bStarts = b.name.toLowerCase().startsWith(lowerPrefix)
      if (aStarts !== bStarts) return aStarts ? -1 : 1
    }
    return a.name.localeCompare(b.name)
  })

  return {
    baseDir,
    sshHost: null,
    entries: entries.slice(0, 40)
  }
}

async function suggestRemoteDirectories(
  sshHost: string,
  rawInput: string
): Promise<PathSuggestResult> {
  const { dirPart, prefix } = splitDirAndPrefix(rawInput, true)
  const lowerPrefix = prefix.toLowerCase()
  const showHidden = prefix.startsWith('.')
  const qDir = shellQuoteRemotePath(dirPart)

  // Single fast POSIX sh call: resolve canonical baseDir and list immediate subdirectories + whether .git exists
  const cmd = [
    `BASE=$(cd -- ${qDir} 2>/dev/null && pwd -P);`,
    `if [ -z "$BASE" ]; then exit 0; fi;`,
    `printf 'BASE\\t%s\\n' "$BASE";`,
    `for d in "$BASE"/* ${showHidden ? '"$BASE"/.*' : ''}; do`,
    `  [ -d "$d" ] || continue;`,
    `  n=$(basename -- "$d");`,
    `  [ "$n" = "." ] || [ "$n" = ".." ] && continue;`,
    `  if [ -e "$d/.git" ]; then g=1; else g=0; fi;`,
    `  printf 'DIR\\t%s\\t%s\\t%s\\n' "$g" "$n" "$d";`,
    `done`
  ].join(' ')

  const res = await runSshCommand(sshHost, cmd, { allowNonZero: true, timeoutMs: 10_000 })
  if (res.exitCode !== 0 && !res.stdout.trim()) {
    return {
      baseDir: dirPart,
      sshHost,
      entries: [],
      ...sshFailure(res.stderr, `Cannot connect to SSH host ${sshHost}`)
    }
  }

  let baseDir = dirPart
  const entries: PathSuggestion[] = []
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line) continue
    if (line.startsWith('BASE\t')) {
      baseDir = line.slice('BASE\t'.length).trim() || baseDir
      continue
    }
    if (line.startsWith('DIR\t')) {
      const parts = line.split('\t')
      if (parts.length < 4) continue
      const isGitRepo = parts[1] === '1'
      const name = parts[2]
      const fullPath = normalizePosixPath(parts.slice(3).join('\t'))
      if (!showHidden && name.startsWith('.')) continue
      if (SKIP_SCAN_DIRS.has(name) && !lowerPrefix) continue
      if (lowerPrefix && !name.toLowerCase().includes(lowerPrefix)) continue
      entries.push({ name, path: fullPath, isGitRepo })
    }
  }

  entries.sort((a, b) => {
    if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1
    if (lowerPrefix) {
      const aStarts = a.name.toLowerCase().startsWith(lowerPrefix)
      const bStarts = b.name.toLowerCase().startsWith(lowerPrefix)
      if (aStarts !== bStarts) return aStarts ? -1 : 1
    }
    return a.name.localeCompare(b.name)
  })

  return {
    baseDir,
    sshHost,
    entries: entries.slice(0, 40)
  }
}
