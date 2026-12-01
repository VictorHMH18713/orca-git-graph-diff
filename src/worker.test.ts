import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { makeRepoId, parseRepoId, parseUserRepoInput, shellQuote, shellQuoteRemotePath } from './git'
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
