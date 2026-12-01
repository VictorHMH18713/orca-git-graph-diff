export type DiffLineType = 'context' | 'add' | 'del' | 'meta'

export interface InlineSpan {
  text: string
  changed: boolean
}

export interface ParsedDiffLine {
  type: DiffLineType
  content: string
  oldLine: number | null
  newLine: number | null
  spans?: InlineSpan[]
}

export interface ParsedDiffHunk {
  header: string
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  lines: ParsedDiffLine[]
}

export interface ParsedDiffFile {
  oldPath: string
  newPath: string
  displayPath: string
  isNew: boolean
  isDeleted: boolean
  isRenamed: boolean
  isBinary: boolean
  additions: number
  deletions: number
  hunks: ParsedDiffHunk[]
}

export interface SplitDiffRow {
  left: ParsedDiffLine | null
  right: ParsedDiffLine | null
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

function stripGitPrefix(p: string): string {
  const cleaned = p.replace(/^"|"$/g, '')
  if (cleaned === '/dev/null') return '/dev/null'
  if (cleaned.startsWith('a/') || cleaned.startsWith('b/')) return cleaned.slice(2)
  return cleaned
}

/**
 * Parse raw unified git diff text into structured files, hunks, and numbered lines.
 */
export function parseUnifiedDiff(raw: string): ParsedDiffFile[] {
  if (!raw || !raw.trim()) return []

  const files: ParsedDiffFile[] = []
  const lines = raw.replace(/\r\n/g, '\n').split('\n')

  let currentFile: ParsedDiffFile | null = null
  let currentHunk: ParsedDiffHunk | null = null
  let oldLineNum = 0
  let newLineNum = 0

  const finishFile = (): void => {
    if (currentFile) {
      if (!currentFile.displayPath) {
        currentFile.displayPath =
          currentFile.newPath !== '/dev/null' && currentFile.newPath
            ? currentFile.newPath
            : currentFile.oldPath
      }
      files.push(currentFile)
    }
    currentFile = null
    currentHunk = null
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]

    if (line.startsWith('diff --git ')) {
      finishFile()
      const match = line.match(/^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/)
      const oldPath = match ? match[1] : ''
      const newPath = match ? match[2] : ''
      currentFile = {
        oldPath,
        newPath,
        displayPath: newPath || oldPath,
        isNew: false,
        isDeleted: false,
        isRenamed: false,
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: []
      }
      continue
    }

    if (!currentFile) {
      // Handle diffs without `diff --git` preamble (e.g. plain unified diff)
      if (line.startsWith('--- ')) {
        currentFile = {
          oldPath: stripGitPrefix(line.slice(4)),
          newPath: '',
          displayPath: '',
          isNew: false,
          isDeleted: false,
          isRenamed: false,
          isBinary: false,
          additions: 0,
          deletions: 0,
          hunks: []
        }
      }
      continue
    }

    if (!currentHunk) {
      if (line.startsWith('new file mode')) {
        currentFile.isNew = true
        continue
      }
      if (line.startsWith('deleted file mode')) {
        currentFile.isDeleted = true
        continue
      }
      if (line.startsWith('rename from ')) {
        currentFile.isRenamed = true
        currentFile.oldPath = line.slice('rename from '.length)
        continue
      }
      if (line.startsWith('rename to ')) {
        currentFile.isRenamed = true
        currentFile.newPath = line.slice('rename to '.length)
        currentFile.displayPath = currentFile.newPath
        continue
      }
      if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
        currentFile.isBinary = true
        continue
      }
      if (line.startsWith('--- ')) {
        const p = stripGitPrefix(line.slice(4))
        if (p === '/dev/null') currentFile.isNew = true
        else currentFile.oldPath = p
        continue
      }
      if (line.startsWith('+++ ')) {
        const p = stripGitPrefix(line.slice(4))
        if (p === '/dev/null') currentFile.isDeleted = true
        else {
          currentFile.newPath = p
          currentFile.displayPath = p
        }
        continue
      }
    }

    const hunkMatch = line.match(HUNK_RE)
    if (hunkMatch) {
      const oldStart = Number.parseInt(hunkMatch[1], 10) || 0
      const oldCount = hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1
      const newStart = Number.parseInt(hunkMatch[3], 10) || 0
      const newCount = hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1
      oldLineNum = oldStart
      newLineNum = newStart
      currentHunk = {
        header: line,
        oldStart,
        oldCount,
        newStart,
        newCount,
        lines: []
      }
      currentFile.hunks.push(currentHunk)
      continue
    }

    if (!currentHunk) continue

    if (line.startsWith('+')) {
      currentFile.additions += 1
      currentHunk.lines.push({
        type: 'add',
        content: line.slice(1),
        oldLine: null,
        newLine: newLineNum
      })
      newLineNum += 1
    } else if (line.startsWith('-')) {
      currentFile.deletions += 1
      currentHunk.lines.push({
        type: 'del',
        content: line.slice(1),
        oldLine: oldLineNum,
        newLine: null
      })
      oldLineNum += 1
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({
        type: 'context',
        content: line.slice(1),
        oldLine: oldLineNum,
        newLine: newLineNum
      })
      oldLineNum += 1
      newLineNum += 1
    } else if (line.startsWith('\\ ')) {
      currentHunk.lines.push({
        type: 'meta',
        content: line,
        oldLine: null,
        newLine: null
      })
    }
  }

  finishFile()

  // Enrich paired del/add lines with inline word-level diff highlights
  for (const file of files) {
    for (const hunk of file.hunks) {
      annotateHunkInlineDiffs(hunk.lines)
    }
  }

  return files
}

function tokenizeLine(str: string): string[] {
  // Split into identifiers, whitespace runs, and individual punctuation/symbols
  return str.match(/[A-Za-z0-9_\u4e00-\u9fff]+|\s+|./g) ?? []
}

function mergeSpans(spans: InlineSpan[]): InlineSpan[] {
  const out: InlineSpan[] = []
  for (const s of spans) {
    if (!s.text) continue
    const last = out[out.length - 1]
    if (last && last.changed === s.changed) {
      last.text += s.text
    } else {
      out.push({ ...s })
    }
  }
  return out
}

/**
 * Compute word-level inline diff spans for a pair of (oldText, newText) lines.
 */
export function computeInlineDiff(
  oldText: string,
  newText: string
): { oldSpans: InlineSpan[]; newSpans: InlineSpan[] } {
  if (oldText === newText) {
    return {
      oldSpans: [{ text: oldText, changed: false }],
      newSpans: [{ text: newText, changed: false }]
    }
  }

  const a = tokenizeLine(oldText)
  const b = tokenizeLine(newText)

  // Skip LCS on extremely long lines to stay O(1) instant in UI
  if (a.length * b.length > 25_000) {
    return {
      oldSpans: [{ text: oldText, changed: true }],
      newSpans: [{ text: newText, changed: true }]
    }
  }

  const m = a.length
  const n = b.length
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
      }
    }
  }

  const oldSpans: InlineSpan[] = []
  const newSpans: InlineSpan[] = []
  let i = 0
  let j = 0

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      oldSpans.push({ text: a[i], changed: false })
      newSpans.push({ text: b[j], changed: false })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      oldSpans.push({ text: a[i], changed: true })
      i += 1
    } else {
      newSpans.push({ text: b[j], changed: true })
      j += 1
    }
  }
  while (i < m) {
    oldSpans.push({ text: a[i], changed: true })
    i += 1
  }
  while (j < n) {
    newSpans.push({ text: b[j], changed: true })
    j += 1
  }

  return {
    oldSpans: mergeSpans(oldSpans),
    newSpans: mergeSpans(newSpans)
  }
}

function annotateHunkInlineDiffs(lines: ParsedDiffLine[]): void {
  let idx = 0
  while (idx < lines.length) {
    if (lines[idx].type !== 'del') {
      idx += 1
      continue
    }
    const delStart = idx
    while (idx < lines.length && lines[idx].type === 'del') idx += 1
    const delEnd = idx
    const addStart = idx
    while (idx < lines.length && lines[idx].type === 'add') idx += 1
    const addEnd = idx

    const pairCount = Math.min(delEnd - delStart, addEnd - addStart)
    for (let k = 0; k < pairCount; k += 1) {
      const delLine = lines[delStart + k]
      const addLine = lines[addStart + k]
      const { oldSpans, newSpans } = computeInlineDiff(delLine.content, addLine.content)
      delLine.spans = oldSpans
      addLine.spans = newSpans
    }
  }
}

/**
 * Convert a hunk's lines into aligned left/right rows for Side-by-Side (Split) diff mode.
 */
export function buildSplitRows(lines: ParsedDiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (line.type === 'context' || line.type === 'meta') {
      rows.push({ left: line, right: line })
      i += 1
      continue
    }
    if (line.type === 'del') {
      const dels: ParsedDiffLine[] = []
      while (i < lines.length && lines[i].type === 'del') {
        dels.push(lines[i])
        i += 1
      }
      const adds: ParsedDiffLine[] = []
      while (i < lines.length && lines[i].type === 'add') {
        adds.push(lines[i])
        i += 1
      }
      const maxLen = Math.max(dels.length, adds.length)
      for (let k = 0; k < maxLen; k += 1) {
        rows.push({
          left: dels[k] ?? null,
          right: adds[k] ?? null
        })
      }
      continue
    }
    if (line.type === 'add') {
      rows.push({ left: null, right: line })
      i += 1
      continue
    }
    i += 1
  }
  return rows
}
