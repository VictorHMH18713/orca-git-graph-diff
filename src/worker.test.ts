import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import {
  clearUnreachableSshHosts,
  getRepoSummaries,
  makeRepoId,
  parseRepoId,
  parseUserRepoInput,
  resolveGitRoots,
  shellQuote,
  shellQuoteRemotePath
} from './git'
import * as main from './worker'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim()
}

function createTempRepo(): { dir: string; firstHash: string; mergeHash: string } {
  const dir = mkdtempSync(join(tmpdir(), 'orca-gg-test-'))
  git(dir, ['init', '-b', 'main'])
  writeFileSync(join(dir, 'README.md'), '# Hello\nLine 1\n')
  git(dir, ['add', 'README.md'])
  git(dir, ['commit', '-m', 'Initial commit'])
  const firstHash = git(dir, ['rev-parse', 'HEAD'])

  git(dir, ['checkout', '-b', 'feat/ui'])
  writeFileSync(join(dir, 'feature.ts'), 'export const answer = 42\n')
  git(dir, ['add', 'feature.ts'])
  git(dir, ['commit', '-m', 'Add feature module'])

  git(dir, ['checkout', 'main'])
  writeFileSync(join(dir, 'README.md'), '# Hello\nLine 1 updated\n')
  git(dir, ['add', 'README.md'])
  git(dir, ['commit', '-m', 'Update README on main'])

  git(dir, ['merge', '--no-ff', 'feat/ui', '-m', 'Merge feat/ui into main'])
  const mergeHash = git(dir, ['rev-parse', 'HEAD'])

  writeFileSync(join(dir, 'feature.ts'), 'export const answer = 99\n')
  writeFileSync(join(dir, 'notes.txt'), 'draft note\n')

  return { dir, firstHash, mergeHash }
}

test('repo ID and SSH path helpers parse local and SSH targets safely', () => {
  const sshId = makeRepoId('/home/vic/PROJECTS/fib_simulation/', 'home-wsl2')
  assert.equal(sshId, 'ssh:home-wsl2:/home/vic/PROJECTS/fib_simulation')
  assert.deepEqual(parseRepoId(sshId), {
    sshHost: 'home-wsl2',
    path: '/home/vic/PROJECTS/fib_simulation'
  })

  assert.deepEqual(parseUserRepoInput('home-wsl2:~/PROJECTS/app'), {
    sshHost: 'home-wsl2',
    path: '~/PROJECTS/app'
  })
  assert.deepEqual(parseUserRepoInput('ssh://devbox/srv/repo'), {
    sshHost: 'devbox',
    path: '/srv/repo'
  })
  assert.deepEqual(parseUserRepoInput('~/Documents/T3'), {
    sshHost: null,
    path: '~/Documents/T3'
  })
  assert.equal(shellQuote("a'b"), "'a'\\''b'")
  assert.equal(shellQuoteRemotePath('~/PROJECTS/fib'), '"$HOME/"\'PROJECTS/fib\'')
})

test('worker discovers repos, tracks active workspace, lists graph log, commit details, compare & diffs', async () => {
  const { dir, firstHash, mergeHash } = createTempRepo()
  try {
    const host = mockHost({
      capabilities: ['workspace:read', 'workspace:write', 'storage:own', 'settings:own'],
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-local-1',
          branch: 'main',
          displayName: 'Test Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-local-1',
              kind: 'worktree',
              name: 'Test Repo',
              project: 'TestProj',
              projectId: 'p1',
              path: dir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'project.list': { projects: [], truncated: false }
      },
      settings: {
        scanDirs: '',
        autoScanFolderWorkspaces: false,
        maxCommits: 50,
        defaultDiffMode: 'unified',
        showRemoteBranches: true
      }
    })

    const worker = await mountWorker(main, { host })

    // Discover active workspace repo (may also discover live Orca SSH environments on this machine)
    const listed = await worker.request('repos.list', { refresh: true })
    assert.ok(listed.repos.length >= 1)
    assert.ok(listed.activeRepoId !== null)
    assert.ok(listed.repos.some((r) => r.id === listed.activeRepoId))

    // Add custom repo (deduplicates with active repo)
    const added = await worker.request('repos.add', { path: dir })
    assert.equal(added.repo.branch, 'main')
    assert.equal(added.repo.isDirty, true)
    assert.equal(added.repo.unstagedCount, 1)
    assert.equal(added.repo.untrackedCount, 1)

    // Pin by repoId
    const pinned = await worker.request('repos.togglePin', { repoId: added.repo.id })
    assert.equal(pinned.pinned, true)

    // Git log
    const log = await worker.request('git.log', { repoPath: added.repo.path, sshHost: null })
    assert.equal(log.headHash, mergeHash)
    assert.equal(log.commits.length, 4)
    assert.equal(log.workingTree.unstagedCount, 1)
    assert.equal(log.workingTree.untrackedCount, 1)

    // Commit details (merge commit)
    const details = await worker.request('git.commitDetails', {
      repoPath: added.repo.path,
      hash: mergeHash
    })
    assert.equal(details.parents.length, 2)
    assert.ok(details.files.some((f) => f.path === 'feature.ts'))

    // Compare firstHash..mergeHash
    const cmp = await worker.request('git.compareSummary', {
      repoPath: added.repo.path,
      baseRef: firstHash,
      targetRef: mergeHash
    })
    assert.ok(cmp.files.length >= 2)

    // Working-tree unstaged diff
    const unstagedDiff = await worker.request('git.diff', {
      repoPath: added.repo.path,
      mode: 'working-unstaged',
      filePath: 'feature.ts'
    })
    assert.ok(unstagedDiff.rawDiff.includes('-export const answer = 42'))
    assert.ok(unstagedDiff.rawDiff.includes('+export const answer = 99'))

    // Untracked diff synthesis
    const untrackedDiff = await worker.request('git.diff', {
      repoPath: added.repo.path,
      mode: 'untracked',
      filePath: 'notes.txt'
    })
    assert.ok(untrackedDiff.rawDiff.includes('+draft note'))

    // Emit workspace.changed -> worker posts repos.updated with activeRepoId
    const beforeCount = worker.posts.length
    await worker.emit('workspace.changed', {
      context: { workspaceId: 'ws-local-1', branch: 'main', displayName: 'Test Repo', terminals: [] }
    })
    const wsPost = worker.posts.slice(beforeCount).find((p) => p.event === 'repos.updated')
    assert.ok(wsPost)
    assert.equal((wsPost.payload as { activeRepoId?: string }).activeRepoId, added.repo.id)

    // Path autocomplete suggestions finds temp git repo from its parent dir
    const parentDir = join(dir, '..')
    const sug = await worker.request('fs.suggest', { sshHost: null, input: `${parentDir}/` })
    const match = sug.entries.find((e) => e.name === basename(added.repo.path))
    assert.ok(match, 'expected temp repo in path suggestions')
    assert.equal(match.isGitRepo, true)

    // Remove custom repo entry
    await worker.request('repos.remove', { repoId: added.repo.id })

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const REPO_CACHE_KEY = 'cache.repos.v1'

/** A host whose only Orca workspace is the repo at `dir`. */
function hostWithWorkspace(dir: string, storage?: Record<string, unknown>) {
  return mockHost({
    capabilities: ['workspace:read', 'workspace:write', 'storage:own', 'settings:own'],
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-local-1',
        branch: 'main',
        displayName: 'Test Repo',
        terminals: []
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-local-1',
            kind: 'worktree',
            name: 'Test Repo',
            project: 'TestProj',
            projectId: 'p1',
            path: dir,
            branch: 'main',
            hostId: 'local'
          }
        ],
        truncated: false
      },
      'project.list': { projects: [], truncated: false }
    },
    settings: {
      scanDirs: '',
      autoScanFolderWorkspaces: false,
      maxCommits: 50,
      defaultDiffMode: 'unified',
      showRemoteBranches: true
    },
    ...(storage ? { storage: storage as never } : {})
  })
}

async function waitFor(check: () => boolean, what: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20))
  }
}

function discoveredPosts(worker: { posts: readonly { event: string; payload?: unknown }[] }): number {
  return worker.posts.filter(
    (p) => p.event === 'repos.updated' && (p.payload as { reason?: string })?.reason === 'discovered'
  ).length
}

test('a reopened panel gets the cached repo list at once, then one discovered update', async () => {
  const { dir } = createTempRepo()
  try {
    // First run: nothing cached, so `stale` falls back to a full discovery and stores it.
    const first = await mountWorker(main, { host: hostWithWorkspace(dir) })
    const listed = await first.request('repos.list', { stale: true })
    assert.equal(Boolean(listed.stale), false)
    assert.ok(listed.activeRepoId !== null)
    await waitFor(() => REPO_CACHE_KEY in first.host.data().storage, 'the stored discovery')
    const stored = first.host.data().storage[REPO_CACHE_KEY] as { at: number }
    assert.equal(discoveredPosts(first), 0)
    await first.deactivate()

    // Second run (a restarted worker): the stored list is old, so it is served as stale.
    const aged = { ...stored, at: Date.now() - 60_000 }
    const second = await mountWorker(main, {
      host: hostWithWorkspace(dir, { [REPO_CACHE_KEY]: aged })
    })
    const cached = await second.request('repos.list', { stale: true })
    assert.equal(cached.stale, true)
    assert.deepEqual(
      cached.repos.map((r) => r.id),
      listed.repos.map((r) => r.id)
    )
    // The restarted worker still knows which repo the focused workspace belongs to.
    assert.equal(cached.activeRepoId, listed.activeRepoId)

    // The discovery it started in the background announces itself once.
    await waitFor(() => discoveredPosts(second) === 1, 'the discovered post')

    // The panel's answer to that post takes the new list and never starts another discovery.
    const calls = second.host.callsOf('workspace.list').length
    const fresh = await second.request('repos.list', { stale: true, revalidate: false })
    assert.equal(Boolean(fresh.stale), false)
    assert.ok(fresh.repos.some((r) => r.id === listed.activeRepoId))
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100))
    assert.equal(second.host.callsOf('workspace.list').length, calls)
    assert.equal(discoveredPosts(second), 1)

    assert.deepEqual(second.refusals, [])
    await second.deactivate()

    // Even an old list is only read, not rediscovered, when the panel asks for the cache alone.
    const third = await mountWorker(main, {
      host: hostWithWorkspace(dir, { [REPO_CACHE_KEY]: aged })
    })
    const cacheOnly = await third.request('repos.list', { stale: true, revalidate: false })
    assert.equal(Boolean(cacheOnly.stale), false)
    assert.equal(cacheOnly.repos.length, listed.repos.length)
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150))
    assert.equal(third.host.callsOf('workspace.list').length, 0)
    assert.equal(discoveredPosts(third), 0)
    await third.deactivate()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a stored cache that is not a discovery is ignored', async () => {
  const { dir } = createTempRepo()
  try {
    const worker = await mountWorker(main, {
      host: hostWithWorkspace(dir, { [REPO_CACHE_KEY]: { at: 'yesterday', result: { repos: 'none' } } })
    })
    const listed = await worker.request('repos.list', { stale: true })
    assert.equal(Boolean(listed.stale), false)
    assert.ok(listed.repos.length >= 1)
    await worker.deactivate()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('simultaneous list requests share one discovery, and a change is never answered from an older one', async () => {
  const { dir } = createTempRepo()
  const { dir: other } = createTempRepo()
  try {
    const worker = await mountWorker(main, { host: hostWithWorkspace(dir) })

    const [a, b, c] = await Promise.all([
      worker.request('repos.list', { refresh: false }),
      worker.request('repos.list', { refresh: false }),
      worker.request('repos.list', { refresh: false })
    ])
    assert.equal(worker.host.callsOf('workspace.list').length, 1)
    assert.deepEqual(a.repos, b.repos)
    assert.deepEqual(b.repos, c.repos)

    // A repo added while a discovery is running must be in the list the add returns.
    const running = worker.request('repos.list', { refresh: true })
    const added = await worker.request('repos.add', { path: other })
    assert.ok(added.repos.some((r) => r.id === added.repo.id))
    assert.equal(added.repo.isCustom, true)
    await running

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
  }
})

test('a list answer names the workspace focused now, even when it shares an older discovery', async () => {
  const { dir } = createTempRepo()
  const { dir: other } = createTempRepo()
  try {
    const workspace = (id: string, name: string, path: string) => ({
      id,
      kind: 'worktree',
      name,
      project: name,
      projectId: `p-${id}`,
      path,
      branch: 'main',
      hostId: 'local'
    })
    let focused = { workspaceId: 'ws-a', branch: 'main', displayName: 'A', terminals: [] }
    const host = mockHost({
      capabilities: ['workspace:read', 'workspace:write', 'storage:own', 'settings:own'],
      results: {
        'workspace.readContext': () => focused,
        'workspace.list': {
          workspaces: [workspace('ws-a', 'A', dir), workspace('ws-b', 'B', other)],
          truncated: false
        },
        'project.list': { projects: [], truncated: false }
      },
      settings: {
        scanDirs: '',
        autoScanFolderWorkspaces: false,
        maxCommits: 50,
        defaultDiffMode: 'unified',
        showRemoteBranches: true
      }
    })
    const worker = await mountWorker(main, { host })
    const pathOfActive = (list: { repos: { id: string; path: string }[]; activeRepoId: string | null }) =>
      basename(list.repos.find((r) => r.id === list.activeRepoId)?.path ?? '')

    // A discovery starts while A is focused; the person switches to B before it finishes.
    const startedOnA = worker.request('repos.list', { refresh: false })
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 5))
    focused = { workspaceId: 'ws-b', branch: 'main', displayName: 'B', terminals: [] }
    const afterSwitch = await worker.request('repos.list', { refresh: false })

    assert.equal(afterSwitch.activeWorkspaceId, 'ws-b')
    assert.equal(pathOfActive(afterSwitch), basename(other))
    // The request made before the switch is answered after it, so it names B as well.
    assert.equal(pathOfActive(await startedOnA), basename(other))

    // The cached answer follows the focused workspace too.
    focused = { workspaceId: 'ws-a', branch: 'main', displayName: 'A', terminals: [] }
    const cached = await worker.request('repos.list', { stale: true, revalidate: false })
    assert.equal(cached.activeWorkspaceId, 'ws-a')
    assert.equal(pathOfActive(cached), basename(dir))

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
  }
})

test('remote repos take one SSH round-trip per host, and an unreachable host is not retried at once', async () => {
  // A stand-in `ssh` on PATH: it runs the remote command here, or fails like a dead host.
  if (process.platform === 'win32') return
  const { dir } = createTempRepo()
  const bin = mkdtempSync(join(tmpdir(), 'orca-gg-ssh-'))
  const callLog = join(bin, 'calls.log')
  const oldPath = process.env.PATH
  try {
    writeFileSync(
      join(bin, 'ssh'),
      [
        '#!/bin/sh',
        'host=""; cmd=""',
        'for arg; do host="$cmd"; cmd="$arg"; done',
        `printf '%s\\n' "$host" >> '${callLog}'`,
        'if [ "$host" = "dead" ]; then',
        '  echo "ssh: connect to host dead port 22: Connection timed out" >&2',
        '  exit 255',
        'fi',
        'exec sh -c "$cmd"',
        ''
      ].join('\n'),
      { mode: 0o755 }
    )
    process.env.PATH = `${bin}${delimiter}${oldPath ?? ''}`
    clearUnreachableSshHosts()
    const calls = (host: string): number =>
      existsSync(callLog)
        ? readFileSync(callLog, 'utf8')
            .split('\n')
            .filter((line) => line === host).length
        : 0

    const top = git(dir, ['rev-parse', '--show-toplevel'])
    const missing = join(dir, 'no-such-folder')
    const nested = join(dir, '.git')

    const roots = await resolveGitRoots([dir, missing, dir, nested], 'box')
    assert.equal(roots.get(dir), top)
    assert.equal(roots.get(missing), null)
    assert.equal(roots.size, 3)
    assert.equal(calls('box'), 1)

    const meta = {
      source: 'custom' as const,
      workspaceId: null,
      sshHost: 'box',
      isCustom: true,
      isPinned: false
    }
    const summaries = await getRepoSummaries([
      { path: top, meta: { ...meta, name: 'first' } },
      { path: missing, meta },
      { path: top, meta: { ...meta, name: 'again' } }
    ])
    assert.equal(calls('box'), 2)
    assert.equal(summaries.length, 3)
    for (const index of [0, 2]) {
      const summary = summaries[index]
      assert.ok(summary)
      assert.equal(summary.id, makeRepoId(top, 'box'))
      assert.equal(summary.branch, 'main')
      assert.equal(summary.unstagedCount, 1)
      assert.equal(summary.untrackedCount, 1)
      assert.equal(typeof summary.lastCommitTime, 'number')
      assert.equal(summary.error, undefined)
    }
    assert.equal(summaries[0]?.name, 'first')
    assert.equal(summaries[2]?.name, 'again')
    // A path that is not a repo still gets its own slot, without disturbing its neighbours.
    assert.equal(summaries[1]?.lastCommitTime, null)
    assert.equal(summaries[1]?.unstagedCount, 0)

    // An unreachable host costs one attempt; what follows is answered from memory.
    const deadRoots = await resolveGitRoots(['/srv/a', '/srv/b'], 'dead')
    assert.equal(deadRoots.get('/srv/a'), null)
    assert.equal(deadRoots.get('/srv/b'), null)
    assert.equal(calls('dead'), 1)
    const [offline] = await getRepoSummaries([{ path: '/srv/a', meta: { ...meta, sshHost: 'dead' } }])
    assert.equal(calls('dead'), 1)
    assert.equal(offline?.branch, '')
    assert.ok(offline?.error?.includes('timed out'))
    assert.equal(offline?.errorCode, undefined)

    // The refresh button forgets that, so the host is tried again.
    clearUnreachableSshHosts()
    await resolveGitRoots(['/srv/a'], 'dead')
    assert.equal(calls('dead'), 2)
  } finally {
    process.env.PATH = oldPath
    clearUnreachableSshHosts()
    rmSync(dir, { recursive: true, force: true })
    rmSync(bin, { recursive: true, force: true })
  }
})
