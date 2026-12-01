import type { CommitNode } from './protocol'

export const GRAPH_PALETTE = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ec4899', // pink
  '#8b5cf6', // violet
  '#06b6d4', // cyan
  '#f97316', // orange
  '#84cc16', // lime
  '#ef4444', // red
  '#14b8a6' // teal
] as const

export interface GraphEdge {
  fromLane: number
  toLane: number
  colorIndex: number
  dashed?: boolean
}

export interface GraphRowLayout {
  rowIndex: number
  kind: 'uncommitted' | 'commit'
  hash: string
  lane: number
  colorIndex: number
  isHead: boolean
  isMerge: boolean
  /** Edges drawn from the top half of this row into this row's node or passing through */
  topEdges: GraphEdge[]
  /** Edges drawn from this row's node (or passing lanes) down to the next row */
  bottomEdges: GraphEdge[]
}

export interface GraphLayoutResult {
  rows: GraphRowLayout[]
  maxLanes: number
}

interface ActiveLane {
  /** Expected next commit hash on this lane (null = empty slot) */
  hash: string
  colorIndex: number
}

/**
 * Compute a Git Graph-style swimlane layout for a topologically ordered commit list.
 * Each row carries its top-half edges (from previous row's lane positions to current row)
 * and bottom-half edges (from current row to next row's lane positions), enabling clean
 * per-row or full-column SVG bezier rendering.
 */
export function computeGraphLayout(
  commits: CommitNode[],
  options?: {
    headHash?: string | null
    hasUncommitted?: boolean
  }
): GraphLayoutResult {
  const headHash = options?.headHash ?? null
  const hasUncommitted = Boolean(options?.hasUncommitted)
  const rows: GraphRowLayout[] = []

  // Active lanes represent expected next commit hashes as we walk top -> bottom.
  const lanes: Array<ActiveLane | null> = []
  let nextColor = 0
  let maxLanes = 1

  const allocColor = (): number => {
    const c = nextColor % GRAPH_PALETTE.length
    nextColor += 1
    return c
  }

  const findFreeLane = (preferred?: number): number => {
    if (preferred !== undefined && preferred >= 0) {
      if (preferred < lanes.length && lanes[preferred] === null) return preferred
    }
    for (let i = 0; i < lanes.length; i += 1) {
      if (lanes[i] === null) return i
    }
    lanes.push(null)
    return lanes.length - 1
  }

  const trimTrailingNulls = (): void => {
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop()
    }
  }

  const trackMaxLanes = (): void => {
    let active = 0
    for (let i = lanes.length - 1; i >= 0; i -= 1) {
      if (lanes[i] !== null) {
        active = i + 1
        break
      }
    }
    if (active > maxLanes) maxLanes = active
  }

  // Optional synthetic Uncommitted Changes row at top, linking down to HEAD
  if (hasUncommitted) {
    const uncommittedColor = allocColor()
    const bottomEdges: GraphEdge[] = []
    if (headHash && commits.some((c) => c.hash === headHash)) {
      lanes[0] = { hash: headHash, colorIndex: uncommittedColor }
      bottomEdges.push({
        fromLane: 0,
        toLane: 0,
        colorIndex: uncommittedColor,
        dashed: true
      })
    }
    rows.push({
      rowIndex: 0,
      kind: 'uncommitted',
      hash: '__UNCOMMITTED__',
      lane: 0,
      colorIndex: uncommittedColor,
      isHead: false,
      isMerge: false,
      topEdges: [],
      bottomEdges
    })
    trackMaxLanes()
  }

  for (let i = 0; i < commits.length; i += 1) {
    const commit = commits[i]
    const topEdges: GraphEdge[] = []
    const bottomEdges: GraphEdge[] = []

    // Find all lanes currently expecting this commit hash
    const matchingLanes: number[] = []
    for (let l = 0; l < lanes.length; l += 1) {
      if (lanes[l]?.hash === commit.hash) {
        matchingLanes.push(l)
      }
    }

    let commitLane: number
    let commitColor: number

    if (matchingLanes.length > 0) {
      commitLane = matchingLanes[0]
      commitColor = lanes[commitLane]!.colorIndex
      // Draw incoming edges from all matching lanes into commitLane
      for (const ml of matchingLanes) {
        const laneInfo = lanes[ml]!
        topEdges.push({
          fromLane: ml,
          toLane: commitLane,
          colorIndex: laneInfo.colorIndex,
          dashed: hasUncommitted && rows.length === 1 && ml === 0 && commit.hash === headHash
        })
        if (ml !== commitLane) {
          lanes[ml] = null
        }
      }
    } else {
      // New branch tip not previously expected
      commitLane = findFreeLane()
      commitColor = allocColor()
      lanes[commitLane] = { hash: commit.hash, colorIndex: commitColor }
    }

    // Passing lanes (other active lanes not matching this commit) draw straight through top half
    for (let l = 0; l < lanes.length; l += 1) {
      if (l === commitLane) continue
      const laneInfo = lanes[l]
      if (!laneInfo) continue
      topEdges.push({
        fromLane: l,
        toLane: l,
        colorIndex: laneInfo.colorIndex
      })
    }

    // Now advance lanes for this commit's parents
    const parents = commit.parents
    if (parents.length === 0) {
      // Root commit ends this lane
      lanes[commitLane] = null
    } else {
      // First parent continues on commitLane unless a LEFT-SIDE lane already tracks it
      // (keeping the leftmost/main trunk lane straight, letting side branches curve back in)
      const firstParent = parents[0]
      const existingFirstIdx = lanes.findIndex(
        (item, idx) => idx < commitLane && item?.hash === firstParent
      )

      if (existingFirstIdx !== -1) {
        // Converge side branch commitLane left into main lane existingFirstIdx
        lanes[commitLane] = null
        bottomEdges.push({
          fromLane: commitLane,
          toLane: existingFirstIdx,
          colorIndex: commitColor
        })
      } else {
        lanes[commitLane] = { hash: firstParent, colorIndex: commitColor }
        bottomEdges.push({
          fromLane: commitLane,
          toLane: commitLane,
          colorIndex: commitColor
        })
      }

      // Secondary parents (merge commits) branch out to existing or new lanes
      for (let p = 1; p < parents.length; p += 1) {
        const parentHash = parents[p]
        const existingIdx = lanes.findIndex((item) => item?.hash === parentHash)
        if (existingIdx !== -1) {
          bottomEdges.push({
            fromLane: commitLane,
            toLane: existingIdx,
            colorIndex: lanes[existingIdx]!.colorIndex
          })
        } else {
          const newLane = findFreeLane(commitLane + 1)
          const branchColor = allocColor()
          lanes[newLane] = { hash: parentHash, colorIndex: branchColor }
          bottomEdges.push({
            fromLane: commitLane,
            toLane: newLane,
            colorIndex: branchColor
          })
        }
      }
    }

    // All other continuing lanes pass straight down in bottom half
    for (let l = 0; l < lanes.length; l += 1) {
      if (l === commitLane) continue
      const laneInfo = lanes[l]
      if (!laneInfo) continue
      // Avoid duplicating if we already added a bottomEdge from a non-commitLane? No, commitLane edges start at commitLane.
      bottomEdges.push({
        fromLane: l,
        toLane: l,
        colorIndex: laneInfo.colorIndex
      })
    }

    maxLanes = Math.max(maxLanes, commitLane + 1)
    trackMaxLanes()
    trimTrailingNulls()

    rows.push({
      rowIndex: rows.length,
      kind: 'commit',
      hash: commit.hash,
      lane: commitLane,
      colorIndex: commitColor,
      isHead: headHash !== null && commit.hash === headHash,
      isMerge: parents.length > 1,
      topEdges,
      bottomEdges
    })
  }

  return { rows, maxLanes }
}
