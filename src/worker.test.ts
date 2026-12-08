import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import {
  getRepoSummaries,
  getRepoSummary,
  makeRepoId,
  parseRepoId,
  parseUserRepoInput,
  resolveGitRoot,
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

test('batched root and summary lookups give the same answers as one-at-a-time ones', async () => {
  // A stand-in `ssh` on PATH: it runs the remote command here, or fails like a dead host.
  if (process.platform === 'win32') return
  const { dir } = createTempRepo()
  const { dir: other } = createTempRepo()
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
    const calls = (host: string): number =>
      existsSync(callLog)
        ? readFileSync(callLog, 'utf8')
            .split('\n')
            .filter((line) => line === host).length
        : 0

    const missing = join(dir, 'no-such-folder')
    const paths = [dir, missing, other, join(other, '.git'), dir]

    // Roots: local and remote, batched against one at a time.
    for (const host of [null, 'box']) {
      const before = calls('box')
      const batched = await resolveGitRoots(paths, host)
      if (host) assert.equal(calls('box'), before + 1, 'one SSH round-trip for all remote paths')
      assert.equal(batched.size, 4)
      for (const p of new Set(paths)) {
        assert.equal(batched.get(p), await resolveGitRoot(p, host), `${host ?? 'local'} root of ${p}`)
      }
      assert.equal(batched.get(missing), null)
      assert.ok(batched.get(dir))
    }

    // Summaries: local and remote, batched against one at a time, in the input order.
    const top = git(dir, ['rev-parse', '--show-toplevel'])
    const otherTop = git(other, ['rev-parse', '--show-toplevel'])
    const meta = (sshHost: string | null, name?: string) => ({
      name,
      source: 'custom' as const,
      workspaceId: null,
      sshHost,
      isCustom: true,
      isPinned: false
    })
    const items = [
      { path: top, meta: meta(null, 'local one') },
      { path: top, meta: meta('box', 'remote one') },
      { path: missing, meta: meta('box') },
      { path: otherTop, meta: meta('box', 'remote two') },
      { path: otherTop, meta: meta(null) }
    ]
    const before = calls('box')
    const batched = await getRepoSummaries(items)
    assert.equal(calls('box'), before + 1, 'one SSH round-trip for all repos on a host')
    assert.equal(batched.length, items.length)
    for (const [index, item] of items.entries()) {
      assert.deepEqual(batched[index], await getRepoSummary(item.path, item.meta), `summary ${index}`)
    }
    assert.equal(batched[1]?.id, makeRepoId(top, 'box'))
    assert.equal(batched[1]?.branch, 'main')
    assert.equal(batched[1]?.unstagedCount, 1)
    assert.equal(batched[1]?.untrackedCount, 1)

    // An unreachable host: every repo on it is reported offline, as before.
    const dead = await getRepoSummaries([
      { path: '/srv/a', meta: meta('dead') },
      { path: '/srv/b', meta: meta('dead') }
    ])
    for (const [index, path] of ['/srv/a', '/srv/b'].entries()) {
      assert.deepEqual(dead[index], await getRepoSummary(path, meta('dead')))
      assert.equal(dead[index]?.branch, '')
      assert.ok(dead[index]?.error?.includes('timed out'))
    }
    const deadRoots = await resolveGitRoots(['/srv/a', '/srv/b'], 'dead')
    assert.equal(deadRoots.get('/srv/a'), null)
    assert.equal(deadRoots.get('/srv/b'), null)
  } finally {
    process.env.PATH = oldPath
    rmSync(dir, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
    rmSync(bin, { recursive: true, force: true })
  }
})
