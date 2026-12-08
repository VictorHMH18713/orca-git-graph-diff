import { execFile } from 'node:child_process'
import { posix, relative, resolve } from 'node:path'
import type { Disposable, OrcaWorkerApi } from 'orca/worker'
import {
  clearUnreachableSshHosts,
  getCommitDetails,
  getCompareSummary,
  getDiff,
  getGitLog,
  getRepoSummaries,
  getRepoSummary,
  makeRepoId,
  normalizePosixPath,
  parseRepoId,
  parseUserRepoInput,
  readSshConfigHosts,
  resolveGitRoot,
  resolveGitRoots,
  scanDirectoryForRepos,
  scanRemoteDirectoryForRepos,
  suggestDirectories
} from './git'
import { parseLanguageSetting } from './i18n'
import type { PluginSettings, RepoSource, RepoSummary, ReposListResult, SshHostInfo } from './protocol'

const CUSTOM_REPOS_KEY = 'customRepos'
const PINNED_REPOS_KEY = 'pinnedRepos'
const PLUGIN_KEY = 'local.git-graph-diff'
const PANEL_ID = 'git-graph-diff'
const HOST_CACHE_TTL_MS = 15_000
/** Where the last discovery is kept, so a reopened panel has a repo list to show at once. */
const REPO_CACHE_KEY = 'cache.repos.v1'
/** A cached discovery this recent is served as current, without starting another one. */
const REPO_CACHE_FRESH_MS = 4_000

interface RepoCandidate {
  id: string
  path: string
  sshHost: string | null
  name?: string
  source: RepoSource
  workspaceId: string | null
  workspaceRoot: string | null
}

interface WorkspaceBinding {
  directRepoId: string | null
  folderRepoIds: string[]
  workspaceRoot: string
  sshHost: string | null
  name: string
}

interface RepoWorkspaceLink {
  workspaceId: string
  workspaceRoot: string
  sshHost: string | null
  repoPath: string
}

/** One finished discovery, with what the worker needs to act on it after a restart. */
interface DiscoverySnapshot {
  /** `Date.now()` when the discovery finished */
  at: number
  result: ReposListResult
  bindings: Array<[string, WorkspaceBinding]>
  repoWorkspaces: Array<[string, RepoWorkspaceLink]>
}

interface OrcaHostEntry {
  kind: string
  name: string
  id: string
  connected?: boolean
}

interface OrcaEnvironmentInfo {
  id: string
  name: string
}

interface OrcaCliRepo {
  id: string
  path: string
  displayName?: string
  kind?: string
}

interface OrcaCliWorktree {
  id: string
  instanceId?: string
  path: string
  displayName?: string
  isMainWorktree?: boolean
}

let disposables: Disposable[] = []

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function parseScanDirs(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function isLocalHostId(hostId: string | null | undefined): boolean {
  return !hostId || hostId === 'local'
}

function normalizeStoredRepoId(raw: string): string {
  const parsed = parseRepoId(raw)
  return makeRepoId(parsed.path, parsed.sshHost)
}

/** Reads a snapshot back from plugin storage; anything that is not one is ignored. */
function parseSnapshot(value: unknown): DiscoverySnapshot | null {
  if (!value || typeof value !== 'object') return null
  const snap = value as Partial<DiscoverySnapshot>
  if (typeof snap.at !== 'number' || !snap.result || !Array.isArray(snap.result.repos)) return null
  if (!Array.isArray(snap.bindings) || !Array.isArray(snap.repoWorkspaces)) return null
  return snap as DiscoverySnapshot
}

function runOrcaCliJson<T>(args: string[], timeoutMs = 5_000): Promise<T | null> {
  const cli = process.env.ORCA_CLI_COMMAND || 'orca'
  return new Promise((resolvePromise) => {
    execFile(cli, [...args, '--json'], { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        resolvePromise(null)
        return
      }
      try {
        const parsed = JSON.parse(stdout) as { ok?: boolean; result?: T }
        resolvePromise(parsed.ok && parsed.result ? parsed.result : null)
      } catch {
        resolvePromise(null)
      }
    })
  })
}

function tryOpenPanelViaCli(): Promise<boolean> {
  const cli = process.env.ORCA_CLI_COMMAND || 'orca'
  return new Promise((resolvePromise) => {
    execFile(cli, ['plugin', 'open', PLUGIN_KEY, '--panel', PANEL_ID, '--json'], { timeout: 5_000 }, (err) => {
      resolvePromise(!err)
    })
  })
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const repoWorkspaceMap = new Map<string, RepoWorkspaceLink>()
  const workspaceBindingMap = new Map<string, WorkspaceBinding>()

  let cachedHostList: {
    at: number
    map: Map<string, { sshHost: string; connected: boolean }>
    sshHosts: SshHostInfo[]
    environments: OrcaEnvironmentInfo[]
  } | null = null

  async function resolveOrcaHosts(force = false): Promise<{
    map: Map<string, { sshHost: string; connected: boolean }>
    sshHosts: SshHostInfo[]
    environments: OrcaEnvironmentInfo[]
  }> {
    if (!force && cachedHostList && Date.now() - cachedHostList.at < HOST_CACHE_TTL_MS) {
      return {
        map: cachedHostList.map,
        sshHosts: cachedHostList.sshHosts,
        environments: cachedHostList.environments
      }
    }

    const hostMap = new Map<string, { sshHost: string; connected: boolean }>()
    const sshHostsByName = new Map<string, SshHostInfo>()
    const environments: OrcaEnvironmentInfo[] = []

    const cliRes = await runOrcaCliJson<{ hosts?: OrcaHostEntry[] }>(['host', 'list'])
    const entries = cliRes?.hosts ?? []

    // First pass: map ssh targets and environments
    const sshNameConnected = new Map<string, boolean>()
    for (const h of entries) {
      if (h.kind === 'ssh' && h.id && h.name) {
        const connected = Boolean(h.connected)
        hostMap.set(`ssh:${h.id}`, { sshHost: h.name, connected })
        hostMap.set(h.id, { sshHost: h.name, connected })
        sshNameConnected.set(h.name, connected)
        sshHostsByName.set(h.name, {
          name: h.name,
          orcaHostId: `ssh:${h.id}`,
          connected,
          source: 'orca'
        })
      }
    }
    for (const h of entries) {
      if (h.kind === 'environment' && h.id && h.name) {
        const connected = sshNameConnected.get(h.name) ?? true
        hostMap.set(`runtime:${h.id}`, { sshHost: h.name, connected })
        hostMap.set(h.id, { sshHost: h.name, connected })
        environments.push({ id: h.id, name: h.name })
        if (!sshHostsByName.has(h.name)) {
          sshHostsByName.set(h.name, {
            name: h.name,
            orcaHostId: `runtime:${h.id}`,
            connected,
            source: 'orca'
          })
        }
      }
    }

    // Merge ~/.ssh/config hosts so user can add any SSH host even if not yet in Orca
    for (const alias of readSshConfigHosts()) {
      if (!sshHostsByName.has(alias)) {
        sshHostsByName.set(alias, {
          name: alias,
          orcaHostId: null,
          connected: false,
          source: 'ssh-config'
        })
      }
    }

    const sshHosts = Array.from(sshHostsByName.values()).sort((a, b) => {
      if (a.connected !== b.connected) return a.connected ? -1 : 1
      return a.name.localeCompare(b.name)
    })

    cachedHostList = { at: Date.now(), map: hostMap, sshHosts, environments }
    return { map: hostMap, sshHosts, environments }
  }

  async function readSettings(): Promise<PluginSettings> {
    try {
      const raw = (await orca.settings.get()) as Record<string, unknown> | null
      const scanDirs = typeof raw?.scanDirs === 'string' ? raw.scanDirs : ''
      const autoScanFolderWorkspaces =
        typeof raw?.autoScanFolderWorkspaces === 'boolean' ? raw.autoScanFolderWorkspaces : true
      const maxCommitsRaw = typeof raw?.maxCommits === 'number' ? raw.maxCommits : 150
      const maxCommits = Math.max(20, Math.min(1000, Math.floor(maxCommitsRaw)))
      const defaultDiffMode = raw?.defaultDiffMode === 'split' ? 'split' : 'unified'
      const showRemoteBranches =
        typeof raw?.showRemoteBranches === 'boolean' ? raw.showRemoteBranches : true
      return {
        scanDirs,
        autoScanFolderWorkspaces,
        maxCommits,
        defaultDiffMode,
        showRemoteBranches,
        language: parseLanguageSetting(raw?.language),
        diffFontSize:
          typeof raw?.diffFontSize === 'number' && raw.diffFontSize >= 9 && raw.diffFontSize <= 20
            ? raw.diffFontSize
            : 0
      }
    } catch {
      return {
        scanDirs: '',
        autoScanFolderWorkspaces: true,
        maxCommits: 150,
        defaultDiffMode: 'unified',
        showRemoteBranches: true,
        language: 'auto',
        diffFontSize: 0
      }
    }
  }

  async function getCustomRepos(): Promise<string[]> {
    try {
      const val = await orca.storage.get(CUSTOM_REPOS_KEY)
      return parseStringArray(val).map(normalizeStoredRepoId)
    } catch {
      return []
    }
  }

  async function setCustomRepos(ids: string[]): Promise<void> {
    await orca.storage.set(CUSTOM_REPOS_KEY, ids)
  }

  async function getPinnedRepos(): Promise<string[]> {
    try {
      const val = await orca.storage.get(PINNED_REPOS_KEY)
      return parseStringArray(val).map(normalizeStoredRepoId)
    } catch {
      return []
    }
  }

  async function setPinnedRepos(ids: string[]): Promise<void> {
    await orca.storage.set(PINNED_REPOS_KEY, ids)
  }

  /** The focused Orca workspace, or nulls when Orca does not say. */
  async function readActiveWorkspace(): Promise<{ id: string | null; name: string | null }> {
    try {
      const ctx = await orca.host.call('workspace.readContext')
      return { id: ctx?.workspaceId ?? null, name: ctx?.displayName ?? null }
    } catch {
      return { id: null, name: null }
    }
  }

  /** The binding for a workspace: by exact id, by id suffix (paired workspaces), then by name. */
  function resolveActiveBinding(
    workspaceId: string | null,
    workspaceName: string | null
  ): WorkspaceBinding | undefined {
    let binding = workspaceId ? workspaceBindingMap.get(workspaceId) : undefined
    if (!binding && workspaceId) {
      // Some paired workspaces embed the remote id suffix inside workspaceId
      for (const [key, candidate] of workspaceBindingMap) {
        if (workspaceId.endsWith(key) || key.endsWith(workspaceId)) {
          binding = candidate
          break
        }
      }
    }
    if (!binding && workspaceName) {
      for (const candidate of workspaceBindingMap.values()) {
        if (candidate.name === workspaceName && candidate.directRepoId) {
          binding = candidate
          break
        }
      }
    }
    return binding
  }

  async function runDiscovery(forceHosts: boolean): Promise<ReposListResult> {
    const [settings, customList, pinnedList, hostResolution, activeWorkspace] = await Promise.all([
      readSettings(),
      getCustomRepos(),
      getPinnedRepos(),
      resolveOrcaHosts(forceHosts),
      readActiveWorkspace()
    ])
    const { map: orcaHostMap, sshHosts, environments } = hostResolution
    const customSet = new Set(customList)
    const pinnedSet = new Set(pinnedList)
    const activeWorkspaceId = activeWorkspace.id
    const activeWorkspaceName = activeWorkspace.name

    // Each of these starts the Orca CLI, which is slow to launch: begin now, so they run while
    // the workspaces and projects below are resolved, and collect the answers in step 2b.
    const environmentListings = environments.map((env) => ({
      env,
      repos: runOrcaCliJson<{ repos?: OrcaCliRepo[] }>(['repo', 'list', '--environment', env.name], 4_500),
      worktrees: runOrcaCliJson<{ worktrees?: OrcaCliWorktree[] }>(
        ['worktree', 'list', '--environment', env.name],
        4_500
      )
    }))

    const candidates = new Map<string, RepoCandidate>()
    const localFoldersToScan: Array<{ dir: string; workspaceIds: string[] }> = []
    const remoteFoldersToScan: Array<{ sshHost: string; dir: string; workspaceIds: string[] }> = []

    const nextWorkspaceBindings = new Map<string, WorkspaceBinding>()

    const ensureWorkspaceBinding = (
      wsId: string,
      wsRoot: string,
      sshHost: string | null,
      name: string
    ): WorkspaceBinding => {
      let b = nextWorkspaceBindings.get(wsId)
      if (!b) {
        b = { directRepoId: null, folderRepoIds: [], workspaceRoot: wsRoot, sshHost, name }
        nextWorkspaceBindings.set(wsId, b)
      }
      return b
    }

    const addCandidate = async (
      rawPath: string,
      sshHost: string | null,
      source: RepoSource,
      name?: string,
      workspaceId: string | null = null,
      workspaceRoot: string | null = null
    ): Promise<string | null> => {
      const root = await cachedResolveGitRoot(rawPath, sshHost)
      if (!root) return null
      const id = makeRepoId(root, sshHost)
      const existing = candidates.get(id)
      if (!existing) {
        candidates.set(id, { id, path: root, sshHost, name, source, workspaceId, workspaceRoot })
      } else {
        if (!existing.workspaceId && workspaceId) {
          existing.workspaceId = workspaceId
          existing.workspaceRoot = workspaceRoot
        }
        // If this workspace is the currently active workspace, prioritize its workspaceId for editor.open
        if (workspaceId && activeWorkspaceId && workspaceId === activeWorkspaceId) {
          existing.workspaceId = workspaceId
          existing.workspaceRoot = workspaceRoot
        }
        if (source === 'orca-workspace' || source === 'orca-project') {
          existing.source = source
          if (name && !existing.name) existing.name = name
        }
      }
      return id
    }

    // Deduplicate remote resolveGitRoot probes across multiple chats sharing the same folder (e.g. fib_simulation)
    const rootProbeCache = new Map<string, Promise<string | null>>()
    const rootKey = (p: string, sshHost: string | null): string => `${sshHost ?? 'local'}::${p}`
    // A repo root resolves to itself, so asking again about a root we were given needs no probe.
    const rememberRoot = (root: string | null, sshHost: string | null): string | null => {
      if (root && !rootProbeCache.has(rootKey(root, sshHost))) {
        rootProbeCache.set(rootKey(root, sshHost), Promise.resolve(root))
      }
      return root
    }
    const cachedResolveGitRoot = (p: string, sshHost: string | null): Promise<string | null> => {
      const key = rootKey(p, sshHost)
      let prom = rootProbeCache.get(key)
      if (!prom) {
        prom = resolveGitRoot(p, sshHost).then((root) => rememberRoot(root, sshHost))
        rootProbeCache.set(key, prom)
      }
      return prom
    }
    // Resolves many paths before the loops below ask for them one by one: local ones in
    // parallel, remote ones in a single SSH round-trip per host.
    const warmRoots = async (
      items: ReadonlyArray<{ path: string; sshHost: string | null }>
    ): Promise<void> => {
      const byHost = new Map<string | null, string[]>()
      for (const { path, sshHost } of items) {
        if (rootProbeCache.has(rootKey(path, sshHost))) continue
        const list = byHost.get(sshHost)
        if (list) {
          if (!list.includes(path)) list.push(path)
        } else {
          byHost.set(sshHost, [path])
        }
      }
      await Promise.all(
        Array.from(byHost, async ([sshHost, paths]) => {
          const pending = resolveGitRoots(paths, sshHost).catch(() => new Map<string, string | null>())
          for (const path of paths) {
            rootProbeCache.set(
              rootKey(path, sshHost),
              pending.then((roots) => rememberRoot(roots.get(path) ?? null, sshHost))
            )
          }
          await pending
        })
      )
    }

    const resolveHostForItem = (hostId: string | null | undefined): { ok: boolean; sshHost: string | null } => {
      if (isLocalHostId(hostId)) return { ok: true, sshHost: null }
      const entry = orcaHostMap.get(hostId!)
      if (!entry) return { ok: false, sshHost: null }
      return { ok: true, sshHost: entry.sshHost }
    }

    // 1. Orca workspaces (local + SSH + paired runtimes)
    if (orca.host.has('workspace.list')) {
      try {
        const wsRes = await orca.host.call('workspace.list')
        await warmRoots(
          wsRes.workspaces.flatMap((ws) => {
            const hostInfo = resolveHostForItem(ws.hostId)
            if (!ws.path || !hostInfo.ok) return []
            const sshHost = hostInfo.sshHost
            return [{ sshHost, path: sshHost ? normalizePosixPath(ws.path) : resolve(ws.path) }]
          })
        )
        const localFolderGroup = new Map<string, string[]>()
        const remoteFolderGroup = new Map<string, { sshHost: string; dir: string; workspaceIds: string[] }>()

        for (const ws of wsRes.workspaces) {
          if (!ws.path) continue
          const hostInfo = resolveHostForItem(ws.hostId)
          if (!hostInfo.ok) continue

          const sshHost = hostInfo.sshHost
          const wsPath = sshHost ? normalizePosixPath(ws.path) : resolve(ws.path)
          const binding = ensureWorkspaceBinding(ws.id, wsPath, sshHost, ws.name)

          if (ws.kind === 'worktree') {
            const root = await cachedResolveGitRoot(wsPath, sshHost)
            if (root) {
              const label = ws.project ? `${ws.project} (${ws.name})` : ws.name
              const repoId = await addCandidate(root, sshHost, 'orca-workspace', label, ws.id, wsPath)
              if (repoId) binding.directRepoId = repoId
            }
          } else {
            const directRoot = await cachedResolveGitRoot(wsPath, sshHost)
            if (directRoot) {
              const label = ws.project || (sshHost ? posix.basename(directRoot) : ws.name)
              const repoId = await addCandidate(
                directRoot,
                sshHost,
                'orca-workspace',
                label,
                ws.id,
                wsPath
              )
              if (repoId) binding.directRepoId = repoId
            } else if (settings.autoScanFolderWorkspaces) {
              if (sshHost) {
                const key = `${sshHost}::${wsPath}`
                const grp = remoteFolderGroup.get(key)
                if (grp) grp.workspaceIds.push(ws.id)
                else remoteFolderGroup.set(key, { sshHost, dir: wsPath, workspaceIds: [ws.id] })
              } else {
                const list = localFolderGroup.get(wsPath)
                if (list) list.push(ws.id)
                else localFolderGroup.set(wsPath, [ws.id])
              }
            }
          }
        }

        for (const [dir, workspaceIds] of localFolderGroup) {
          localFoldersToScan.push({ dir, workspaceIds })
        }
        for (const grp of remoteFolderGroup.values()) {
          remoteFoldersToScan.push(grp)
        }
      } catch (err) {
        orca.log(`workspace.list failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // 2. Orca projects (local + SSH + paired runtimes)
    if (orca.host.has('project.list')) {
      try {
        const projRes = await orca.host.call('project.list')
        await warmRoots(
          projRes.projects.flatMap((proj) => {
            const hostInfo = resolveHostForItem(proj.hostId)
            if (!proj.path || !hostInfo.ok) return []
            const sshHost = hostInfo.sshHost
            return [{ sshHost, path: sshHost ? normalizePosixPath(proj.path) : resolve(proj.path) }]
          })
        )
        for (const proj of projRes.projects) {
          if (!proj.path) continue
          const hostInfo = resolveHostForItem(proj.hostId)
          if (!hostInfo.ok) continue
          const sshHost = hostInfo.sshHost
          const pPath = sshHost ? normalizePosixPath(proj.path) : resolve(proj.path)

          if (proj.kind === 'git') {
            const root = await cachedResolveGitRoot(pPath, sshHost)
            if (root) {
              await addCandidate(root, sshHost, 'orca-project', proj.name, null, null)
            }
          } else {
            const directRoot = await cachedResolveGitRoot(pPath, sshHost)
            if (directRoot) {
              await addCandidate(directRoot, sshHost, 'orca-project', proj.name, null, null)
            } else if (settings.autoScanFolderWorkspaces) {
              if (sshHost) {
                if (!remoteFoldersToScan.some((f) => f.sshHost === sshHost && f.dir === pPath)) {
                  remoteFoldersToScan.push({ sshHost, dir: pPath, workspaceIds: [] })
                }
              } else if (!localFoldersToScan.some((f) => f.dir === pPath)) {
                localFoldersToScan.push({ dir: pPath, workspaceIds: [] })
              }
            }
          }
        }
      } catch (err) {
        orca.log(`project.list failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // 2b. Paired remote Orca environments (e.g. SSH-tunneled runtimes like home-wsl2)
    //     Query `orca repo list --environment <name>` & `orca worktree list --environment <name>`
    //     so remote repos & conversations appear automatically even when local workspace.list omits them.
    if (environmentListings.length > 0) {
      await Promise.all(
        environmentListings.map(async ({ env, repos, worktrees }) => {
          const [envReposRes, envWtRes] = await Promise.all([repos, worktrees])

          const sshHost = env.name
          const envRepos = envReposRes?.repos ?? []
          const envWorktrees = envWtRes?.worktrees ?? []
          await warmRoots(
            [...envWorktrees, ...envRepos]
              .filter((item) => Boolean(item.path))
              .map((item) => ({ sshHost, path: normalizePosixPath(item.path) }))
          )

          for (const wt of envWorktrees) {
            if (!wt.path) continue
            const wsPath = normalizePosixPath(wt.path)
            const keys = [wt.id, `runtime:${env.id}::${wt.id}`]
            if (wt.instanceId) keys.push(wt.instanceId)
            const directRoot = await cachedResolveGitRoot(wsPath, sshHost)
            if (directRoot) {
              const label = posix.basename(directRoot) || wt.displayName || env.name
              const repoId = await addCandidate(
                directRoot,
                sshHost,
                'orca-workspace',
                label,
                wt.id,
                wsPath
              )
              if (repoId) {
                for (const k of keys) {
                  const b = ensureWorkspaceBinding(k, wsPath, sshHost, wt.displayName || label)
                  b.directRepoId = repoId
                }
              }
            } else if (settings.autoScanFolderWorkspaces) {
              for (const k of keys) {
                ensureWorkspaceBinding(k, wsPath, sshHost, wt.displayName || env.name)
              }
              const existingGrp = remoteFoldersToScan.find(
                (f) => f.sshHost === sshHost && f.dir === wsPath
              )
              if (existingGrp) {
                for (const k of keys) {
                  if (!existingGrp.workspaceIds.includes(k)) existingGrp.workspaceIds.push(k)
                }
              } else {
                remoteFoldersToScan.push({ sshHost, dir: wsPath, workspaceIds: keys })
              }
            }
          }

          for (const repo of envRepos) {
            if (!repo.path) continue
            const pPath = normalizePosixPath(repo.path)
            const directRoot = await cachedResolveGitRoot(pPath, sshHost)
            if (directRoot) {
              await addCandidate(
                directRoot,
                sshHost,
                'orca-project',
                repo.displayName || posix.basename(directRoot),
                null,
                null
              )
            } else if (
              settings.autoScanFolderWorkspaces &&
              !remoteFoldersToScan.some((f) => f.sshHost === sshHost && f.dir === pPath)
            ) {
              remoteFoldersToScan.push({ sshHost, dir: pPath, workspaceIds: [] })
            }
          }
        })
      )
    }

    // 3. Configured extra scan directories (supports both local paths & `sshHost:/path`)
    for (const rawDir of parseScanDirs(settings.scanDirs)) {
      const parsed = parseUserRepoInput(rawDir)
      if (parsed.sshHost) {
        remoteFoldersToScan.push({
          sshHost: parsed.sshHost,
          dir: parsed.path,
          workspaceIds: []
        })
      } else {
        localFoldersToScan.push({ dir: parsed.path, workspaceIds: [] })
      }
    }

    // Scan local folder roots
    const scannedLocal = new Set<string>()
    for (const item of localFoldersToScan) {
      const normalized = resolve(item.dir)
      if (scannedLocal.has(normalized)) continue
      scannedLocal.add(normalized)
      const discovered = scanDirectoryForRepos(normalized, 2, 40)
      await warmRoots(discovered.map((path) => ({ path, sshHost: null })))
      const primaryWsId = item.workspaceIds[0] ?? null
      for (const repoDir of discovered) {
        const repoId = await addCandidate(
          repoDir,
          null,
          'scanned',
          undefined,
          primaryWsId,
          primaryWsId ? normalized : null
        )
        if (repoId) {
          for (const wsId of item.workspaceIds) {
            const b = nextWorkspaceBindings.get(wsId)
            if (b && !b.folderRepoIds.includes(repoId)) b.folderRepoIds.push(repoId)
          }
        }
      }
    }

    // Scan remote SSH folder roots
    const scannedRemote = new Set<string>()
    await Promise.all(
      remoteFoldersToScan.map(async (item) => {
        const key = `${item.sshHost}::${item.dir}`
        if (scannedRemote.has(key)) return
        scannedRemote.add(key)
        const discovered = await scanRemoteDirectoryForRepos(item.sshHost, item.dir, 2, 30)
        await warmRoots(discovered.map((path) => ({ path, sshHost: item.sshHost })))
        const primaryWsId = item.workspaceIds[0] ?? null
        for (const repoDir of discovered) {
          const repoId = await addCandidate(
            repoDir,
            item.sshHost,
            'scanned',
            undefined,
            primaryWsId,
            primaryWsId ? item.dir : null
          )
          if (repoId) {
            for (const wsId of item.workspaceIds) {
              const b = nextWorkspaceBindings.get(wsId)
              if (b && !b.folderRepoIds.includes(repoId)) b.folderRepoIds.push(repoId)
            }
          }
        }
      })
    )

    // 4. Custom saved repositories (local + SSH)
    await warmRoots(customList.map((storedId) => parseRepoId(storedId)))
    await Promise.all(
      customList.map(async (storedId) => {
        const parsed = parseRepoId(storedId)
        const added = await addCandidate(parsed.path, parsed.sshHost, 'custom')
        // Keep unreachable custom SSH repos visible as offline entries so user can see/remove them
        if (!added && parsed.sshHost) {
          const id = makeRepoId(parsed.path, parsed.sshHost)
          if (!candidates.has(id)) {
            candidates.set(id, {
              id,
              path: parsed.path,
              sshHost: parsed.sshHost,
              source: 'custom',
              workspaceId: null,
              workspaceRoot: null
            })
          }
        }
      })
    )

    // Refresh caches
    workspaceBindingMap.clear()
    for (const [k, v] of nextWorkspaceBindings) workspaceBindingMap.set(k, v)

    repoWorkspaceMap.clear()
    for (const [id, cand] of candidates) {
      if (cand.workspaceId && cand.workspaceRoot) {
        repoWorkspaceMap.set(id, {
          workspaceId: cand.workspaceId,
          workspaceRoot: cand.workspaceRoot,
          sshHost: cand.sshHost,
          repoPath: cand.path
        })
      }
    }

    // Determine active repo from focused workspace (try exact workspaceId, or fallback by displayName match)
    const activeBinding = resolveActiveBinding(activeWorkspaceId, activeWorkspaceName)
    const activeRepoId = activeBinding?.directRepoId ?? null
    const activeFolderRepoIds = activeBinding?.folderRepoIds ?? []

    // Fetch git summaries: local repos a few at a time, remote ones in one round-trip per host
    const summaries = await getRepoSummaries(
      Array.from(candidates.values()).map((cand) => ({
        path: cand.path,
        meta: {
          name: cand.name,
          source: cand.source,
          workspaceId: cand.workspaceId,
          sshHost: cand.sshHost,
          isCustom: customSet.has(cand.id),
          isPinned: pinnedSet.has(cand.id)
        }
      }))
    )

    const repos: RepoSummary[] = summaries.filter((item): item is RepoSummary => item !== null)

    // Sort: pinned -> active workspace repo -> dirty -> recent commit -> name
    repos.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
      const aActive = activeRepoId !== null && a.id === activeRepoId
      const bActive = activeRepoId !== null && b.id === activeRepoId
      if (aActive !== bActive) return aActive ? -1 : 1
      if (a.isDirty !== b.isDirty) return a.isDirty ? -1 : 1
      const timeDiff = (b.lastCommitTime ?? 0) - (a.lastCommitTime ?? 0)
      if (timeDiff !== 0) return timeDiff
      return a.name.localeCompare(b.name)
    })

    return {
      repos,
      sshHosts,
      activeRepoId,
      activeFolderRepoIds,
      activeWorkspaceId,
      activeWorkspaceName,
      settings
    }
  }

  let snapshot: DiscoverySnapshot | null = null
  let discoveryInFlight: Promise<ReposListResult> | null = null
  let discoveryInFlightForced = false
  let backgroundRefresh: Promise<void> | null = null

  function rememberDiscovery(result: ReposListResult): void {
    snapshot = {
      at: Date.now(),
      result,
      bindings: Array.from(workspaceBindingMap),
      repoWorkspaces: Array.from(repoWorkspaceMap)
    }
    // Not awaited: the stored copy only makes the next open faster.
    void Promise.resolve()
      .then(() => orca.storage.set(REPO_CACHE_KEY, JSON.parse(JSON.stringify(snapshot))))
      .catch(() => undefined)
  }

  /** The last discovery: this process's, else the one a previous run stored. */
  async function loadSnapshot(): Promise<DiscoverySnapshot | null> {
    if (snapshot) return snapshot
    let stored: DiscoverySnapshot | null = null
    try {
      stored = parseSnapshot(await orca.storage.get(REPO_CACHE_KEY))
    } catch {
      // Optional
    }
    if (stored && !snapshot) {
      snapshot = stored
      // A restarted worker knows no workspaces yet: restore them, so a workspace switch and
      // "open file" work before the first discovery finishes.
      if (workspaceBindingMap.size === 0) {
        for (const [key, binding] of stored.bindings) workspaceBindingMap.set(key, binding)
      }
      if (repoWorkspaceMap.size === 0) {
        for (const [key, link] of stored.repoWorkspaces) repoWorkspaceMap.set(key, link)
      }
    }
    return snapshot
  }

  /**
   * One discovery at a time: a caller that arrives while one runs shares its result. A forced
   * call never settles for an unforced run; it waits for that one, then runs its own.
   */
  function discoverRepos(forceHosts = false): Promise<ReposListResult> {
    if (discoveryInFlight && (discoveryInFlightForced || !forceHosts)) return discoveryInFlight
    const previous = discoveryInFlight
    const run = (async () => {
      if (previous) await previous.catch(() => undefined)
      const result = await runDiscovery(forceHosts)
      rememberDiscovery(result)
      return result
    })()
    discoveryInFlight = run
    discoveryInFlightForced = forceHosts
    const clear = (): void => {
      if (discoveryInFlight === run) discoveryInFlight = null
    }
    run.then(clear, clear)
    return run
  }

  /** A discovery that starts after the caller's change to storage, never one already running. */
  async function discoverAfterChange(): Promise<ReposListResult> {
    const running = discoveryInFlight
    if (running) {
      await running.catch(() => undefined)
      if (discoveryInFlight === running) discoveryInFlight = null
    }
    return discoverRepos(false)
  }

  /** Runs a discovery nobody waits for, and tells the panel when its list has changed. */
  function refreshInBackground(): void {
    if (backgroundRefresh) return
    backgroundRefresh = discoverRepos(false)
      .then((result) => {
        orca.panels.post('repos.updated', {
          reason: 'discovered',
          activeWorkspaceId: result.activeWorkspaceId,
          activeRepoId: result.activeRepoId
        })
      })
      .catch((err) => {
        orca.log(`background discovery failed: ${err instanceof Error ? err.message : String(err)}`)
      })
      .finally(() => {
        backgroundRefresh = null
      })
  }

  /**
   * A repo list as of now: the workspace focused at this moment, and the repo that belongs to it.
   * Why not the discovery's own answer: a discovery can take seconds and is shared by every
   * caller that arrives while it runs, so the workspace it saw when it started may no longer be
   * the focused one. Answering with that would leave the panel on the repo the person just left.
   */
  async function withCurrentWorkspace(result: ReposListResult): Promise<ReposListResult> {
    const active = await readActiveWorkspace()
    // Orca did not say: keep what the discovery found rather than answer "no workspace".
    if (active.id === null && active.name === null) return result
    const binding = resolveActiveBinding(active.id, active.name)
    return {
      ...result,
      activeWorkspaceId: active.id,
      activeWorkspaceName: active.name,
      activeRepoId: binding?.directRepoId ?? null,
      activeFolderRepoIds: binding?.folderRepoIds ?? []
    }
  }

  /**
   * The cached repo list with the current workspace and settings, or null when there is no
   * cache. When the cache is not recent, a discovery starts in the background and the result is
   * marked `stale`: the panel shows it now and is told (`repos.updated`) when the new one is in.
   */
  async function serveCached(revalidate: boolean): Promise<ReposListResult | null> {
    const cached = await loadSnapshot()
    if (!cached) return null
    const age = Date.now() - cached.at
    // Why `revalidate` can be off: the panel's answer to `discovered` must never start another
    // discovery, or a slow panel would keep the worker discovering in a loop.
    const stale = revalidate && (age < 0 || age >= REPO_CACHE_FRESH_MS)
    if (stale) refreshInBackground()
    const [settings, current] = await Promise.all([
      readSettings(),
      withCurrentWorkspace(cached.result)
    ])
    return { ...current, settings, stale }
  }

  disposables = [
    orca.panels.handle('repos.list', async (input) => {
      if (input?.refresh) {
        // The refresh button: try unreachable hosts again and re-read Orca's host list.
        clearUnreachableSshHosts()
        return withCurrentWorkspace(await discoverRepos(true))
      }
      if (input?.stale) {
        const cached = await serveCached(input.revalidate !== false)
        if (cached) return cached
      }
      return withCurrentWorkspace(await discoverRepos(false))
    }),

    orca.panels.handle('repos.add', async (input) => {
      const rawPath = input?.path?.trim()
      if (!rawPath) {
        throw Object.assign(new Error('Repository path is required'), { code: 'invalid_params' })
      }
      const parsed = parseUserRepoInput(rawPath, input?.sshHost)
      const root = await resolveGitRoot(parsed.path, parsed.sshHost)
      if (!root) {
        const targetLabel = parsed.sshHost ? `${parsed.sshHost}:${parsed.path}` : parsed.path
        throw Object.assign(new Error(`Not a valid Git repository: ${targetLabel}`), {
          code: 'invalid_params'
        })
      }
      const repoId = makeRepoId(root, parsed.sshHost)
      const existing = await getCustomRepos()
      const next = Array.from(new Set([...existing, repoId]))
      await setCustomRepos(next)
      const list = await discoverAfterChange()
      const repo =
        list.repos.find((r) => r.id === repoId) ??
        (await getRepoSummary(root, {
          source: 'custom',
          workspaceId: null,
          sshHost: parsed.sshHost,
          isCustom: true,
          isPinned: false
        }))
      return { repo, repos: list.repos }
    }),

    orca.panels.handle('repos.remove', async (input) => {
      const targetId = input?.repoId ? normalizeStoredRepoId(input.repoId) : ''
      const existing = await getCustomRepos()
      const next = existing.filter((id) => id !== targetId)
      await setCustomRepos(next)
      const list = await discoverAfterChange()
      return { repos: list.repos }
    }),

    orca.panels.handle('repos.togglePin', async (input) => {
      const targetId = input?.repoId ? normalizeStoredRepoId(input.repoId) : ''
      if (!targetId) {
        throw Object.assign(new Error('repoId is required'), { code: 'invalid_params' })
      }
      const existing = await getPinnedRepos()
      const set = new Set(existing)
      let pinned: boolean
      if (set.has(targetId)) {
        set.delete(targetId)
        pinned = false
      } else {
        set.add(targetId)
        pinned = true
      }
      await setPinnedRepos(Array.from(set))
      const list = await discoverAfterChange()
      return { pinned, repos: list.repos }
    }),

    orca.panels.handle('git.log', async (input) => {
      if (!input?.repoPath) {
        throw Object.assign(new Error('repoPath is required'), { code: 'invalid_params' })
      }
      const settings = await readSettings()
      return getGitLog({
        repoPath: input.repoPath,
        sshHost: input.sshHost ?? null,
        branch: input.branch,
        search: input.search,
        includeRemotes: input.includeRemotes ?? settings.showRemoteBranches,
        limit: input.limit ?? settings.maxCommits,
        skip: input.skip ?? 0
      })
    }),

    orca.panels.handle('git.commitDetails', async (input) => {
      if (!input?.repoPath || !input?.hash) {
        throw Object.assign(new Error('repoPath and hash are required'), { code: 'invalid_params' })
      }
      return getCommitDetails(input.repoPath, input.hash, input.sshHost ?? null)
    }),

    orca.panels.handle('git.compareSummary', async (input) => {
      if (!input?.repoPath || !input?.baseRef || !input?.targetRef) {
        throw Object.assign(new Error('repoPath, baseRef and targetRef are required'), {
          code: 'invalid_params'
        })
      }
      return getCompareSummary(
        input.repoPath,
        input.baseRef,
        input.targetRef,
        input.threeDot,
        input.sshHost ?? null
      )
    }),

    orca.panels.handle('git.diff', async (input) => {
      if (!input?.repoPath || !input?.mode) {
        throw Object.assign(new Error('repoPath and mode are required'), { code: 'invalid_params' })
      }
      return getDiff({
        ...input,
        sshHost: input.sshHost ?? null
      })
    }),

    orca.panels.handle('fs.suggest', async (input) => {
      return suggestDirectories({
        sshHost: input?.sshHost ?? null,
        input: input?.input ?? ''
      })
    }),

    orca.panels.handle('orca.openFile', async (input) => {
      if (!input?.repoId || !input?.filePath) {
        return { opened: false, reason: 'Missing repoId or filePath' }
      }
      if (!orca.host.has('editor.open')) {
        return { opened: false, reason: 'editor.open is unavailable in this Orca build' }
      }
      const mapping = repoWorkspaceMap.get(input.repoId)
      if (!mapping) {
        return { opened: false, reason: 'Repository is not linked to an Orca workspace' }
      }
      let relToWorkspace: string
      if (mapping.sshHost) {
        const absRemote = posix.join(mapping.repoPath, input.filePath)
        relToWorkspace = posix.relative(mapping.workspaceRoot, absRemote)
      } else {
        const absLocal = resolve(mapping.repoPath, input.filePath)
        relToWorkspace = relative(mapping.workspaceRoot, absLocal)
      }
      if (!relToWorkspace || relToWorkspace.startsWith('..')) {
        return { opened: false, reason: 'File is outside the linked Orca workspace' }
      }
      try {
        await orca.host.call('editor.open', {
          workspaceId: mapping.workspaceId,
          path: relToWorkspace
        })
        return { opened: true }
      } catch (err) {
        return { opened: false, reason: err instanceof Error ? err.message : String(err) }
      }
    }),

    orca.commands.register('gitGraphDiff.open', async () => {
      const opened = await tryOpenPanelViaCli()
      return opened ? undefined : 'Open the Git Graph Diff panel from Orca right sidebar.'
    }),

    orca.commands.register('gitGraphDiff.refresh', async () => {
      orca.panels.post('repos.updated', {
        reason: 'manual-refresh',
        activeWorkspaceId: null,
        activeRepoId: null
      })
      return 'Refreshed Git Graph Diff.'
    }),

    orca.events.on('workspace.changed', (payload) => {
      const wsId = payload?.context?.workspaceId ?? null
      const wsName = payload?.context?.displayName ?? null
      const binding = resolveActiveBinding(wsId, wsName)
      orca.panels.post('repos.updated', {
        reason: 'workspace-changed',
        activeWorkspaceId: wsId,
        activeRepoId: binding?.directRepoId ?? null
      })
    }),

    orca.events.on('workspace.created', () => {
      orca.panels.post('repos.updated', {
        reason: 'workspace-changed',
        activeWorkspaceId: null,
        activeRepoId: null
      })
    }),

    orca.events.on('workspace.removed', () => {
      orca.panels.post('repos.updated', {
        reason: 'workspace-changed',
        activeWorkspaceId: null,
        activeRepoId: null
      })
    }),

    orca.settings.onDidChange(() => {
      orca.panels.post('repos.updated', {
        reason: 'settings-changed',
        activeWorkspaceId: null,
        activeRepoId: null
      })
    })
  ]

  // Restore the last discovery's workspace bindings before the first event needs them.
  void loadSnapshot()
}

export async function deactivate(): Promise<void> {
  for (const d of disposables) d.dispose()
  disposables = []
}
