import { assert, test } from 'orca/testing'
import { computeGraphLayout } from './graph-layout'
import type { CommitNode } from './protocol'

function makeCommit(hash: string, parents: string[]): CommitNode {
  return {
    hash,
    shortHash: hash.slice(0, 7),
    parents,
    authorName: 'Alice',
    authorEmail: 'alice@example.com',
    authorDate: 1700000000,
    subject: `Commit ${hash}`,
    refs: []
  }
}

test('lays out linear commits on lane 0 with single color', () => {
  const commits = [
    makeCommit('c3', ['c2']),
    makeCommit('c2', ['c1']),
    makeCommit('c1', [])
  ]
  const res = computeGraphLayout(commits, { headHash: 'c3' })
  assert.equal(res.rows.length, 3)
  assert.equal(res.maxLanes, 1)
  assert.equal(res.rows[0].lane, 0)
  assert.equal(res.rows[0].isHead, true)
  assert.equal(res.rows[1].lane, 0)
  assert.equal(res.rows[2].lane, 0)
  assert.equal(res.rows[2].bottomEdges.length, 0)
})

test('assigns separate lane for merge parent and converges back', () => {
  // m1 merges f1 into c2; both f1 and c2 descend from c1
  const commits = [
    makeCommit('m1', ['c2', 'f1']),
    makeCommit('f1', ['c1']),
    makeCommit('c2', ['c1']),
    makeCommit('c1', [])
  ]
  const res = computeGraphLayout(commits, { headHash: 'm1' })
  assert.equal(res.rows.length, 4)
  assert.ok(res.maxLanes >= 2)
  assert.equal(res.rows[0].isMerge, true)
  assert.equal(res.rows[0].lane, 0)
  // f1 should be on lane 1
  assert.equal(res.rows[1].lane, 1)
  // c2 continues on lane 0
  assert.equal(res.rows[2].lane, 0)
  // c1 converges on lane 0
  assert.equal(res.rows[3].lane, 0)
})

test('adds dashed uncommitted row linked to HEAD', () => {
  const commits = [makeCommit('head1', ['prev1']), makeCommit('prev1', [])]
  const res = computeGraphLayout(commits, { headHash: 'head1', hasUncommitted: true })
  assert.equal(res.rows.length, 3)
  assert.equal(res.rows[0].kind, 'uncommitted')
  assert.equal(res.rows[0].bottomEdges.length, 1)
  assert.equal(res.rows[0].bottomEdges[0].dashed, true)
  assert.equal(res.rows[1].isHead, true)
})
