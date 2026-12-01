import { assert, test } from 'orca/testing'
import { buildSplitRows, computeInlineDiff, parseUnifiedDiff } from './diff-parser'

const SAMPLE_DIFF = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,4 +1,5 @@
 const greeting = 'hello'
-const target = 'world'
+const target = 'orca'
+const version = 2
 console.log(greeting, target)
`

test('parses unified diff hunks, line numbers, and stats', () => {
  const files = parseUnifiedDiff(SAMPLE_DIFF)
  assert.equal(files.length, 1)
  const file = files[0]
  assert.equal(file.displayPath, 'src/app.ts')
  assert.equal(file.additions, 2)
  assert.equal(file.deletions, 1)
  assert.equal(file.hunks.length, 1)

  const lines = file.hunks[0].lines
  assert.equal(lines.length, 5)
  assert.equal(lines[0].type, 'context')
  assert.equal(lines[0].oldLine, 1)
  assert.equal(lines[0].newLine, 1)

  assert.equal(lines[1].type, 'del')
  assert.equal(lines[1].oldLine, 2)
  assert.equal(lines[1].newLine, null)
  assert.ok(lines[1].spans && lines[1].spans.some((s) => s.changed && s.text.includes('world')))

  assert.equal(lines[2].type, 'add')
  assert.equal(lines[2].oldLine, null)
  assert.equal(lines[2].newLine, 2)
  assert.ok(lines[2].spans && lines[2].spans.some((s) => s.changed && s.text.includes('orca')))
})

test('builds aligned split rows for paired del/add blocks', () => {
  const files = parseUnifiedDiff(SAMPLE_DIFF)
  const rows = buildSplitRows(files[0].hunks[0].lines)
  assert.equal(rows.length, 4)
  // Row 0: context on both sides
  assert.equal(rows[0].left?.type, 'context')
  assert.equal(rows[0].right?.type, 'context')
  // Row 1: paired del on left, first add on right
  assert.equal(rows[1].left?.type, 'del')
  assert.equal(rows[1].right?.type, 'add')
  // Row 2: null on left, second add on right
  assert.equal(rows[2].left, null)
  assert.equal(rows[2].right?.type, 'add')
})

test('computeInlineDiff highlights only changed tokens', () => {
  const { oldSpans, newSpans } = computeInlineDiff('const foo = 100', 'const foo = 200')
  assert.deepEqual(oldSpans, [
    { text: 'const foo = ', changed: false },
    { text: '100', changed: true }
  ])
  assert.deepEqual(newSpans, [
    { text: 'const foo = ', changed: false },
    { text: '200', changed: true }
  ])
})

test('detects binary file diffs', () => {
  const binDiff = `diff --git a/logo.png b/logo.png
new file mode 100644
Binary files /dev/null and b/logo.png differ
`
  const files = parseUnifiedDiff(binDiff)
  assert.equal(files.length, 1)
  assert.equal(files[0].isBinary, true)
  assert.equal(files[0].isNew, true)
})
