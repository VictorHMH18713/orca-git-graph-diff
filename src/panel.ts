import './protocol'
import { buildSplitRows, parseUnifiedDiff, type ParsedDiffFile, type ParsedDiffLine } from './diff-parser'
import { computeGraphLayout, GRAPH_PALETTE, type GraphEdge, type GraphRowLayout } from './graph-layout'
import type {
  BranchRef,
  ChangedFile,
  CommitDetailsResult,
  CommitNode,
  CompareSummaryResult,
  DiffRequestMode,
  GitLogResult,
  PathSuggestion,
  PluginSettings,
  RepoSummary,
  SshHostInfo
} from './protocol'

const ROW_HEIGHT = 28
const LANE_WIDTH = 14
const LANE_PAD_X = 11
const STORAGE_LAST_REPO = 'ui.lastRepoId'
const STORAGE_DIFF_MODE = 'ui.diffMode'
const STORAGE_FOLLOW_WS = 'ui.followWorkspace'

type DetailViewMode = 'none' | 'commit' | 'working' | 'compare'
type WorkingTreeFilter = 'all' | 'staged' | 'unstaged' | 'untracked'

interface PanelState {
  repos: RepoSummary[]
  sshHosts: SshHostInfo[]
  activeRepoId: string | null
  activeFolderRepoIds: string[]
  activeWorkspaceId: string | null
  followWorkspace: boolean
  settings: PluginSettings | null
  selectedRepoId: string | null

  // Graph & filters
  branchFilter: string
  searchQuery: string
  includeRemotes: boolean
  logData: GitLogResult | null
  logError: string | null
  loadingLog: boolean
  loadingMore: boolean

  // Selection & compare
  selectedHash: string | null // commit hash or '__UNCOMMITTED__'
  pinnedBaseHash: string | null
  detailMode: DetailViewMode
  commitDetails: CommitDetailsResult | null
  compareSummary: CompareSummaryResult | null
  wtFilter: WorkingTreeFilter

  // Files & Diff
  filesFilter: string
  selectedFile: ChangedFile | null
  diffMode: 'unified' | 'split'
  diffRaw: string
  diffParsed: ParsedDiffFile[]
  diffTruncated: boolean
  loadingDiff: boolean
  diffMaximized: boolean
}

const state: PanelState = {
  repos: [],
  sshHosts: [],
  activeRepoId: null,
  activeFolderRepoIds: [],
  activeWorkspaceId: null,
  followWorkspace: true,
  settings: null,
  selectedRepoId: null,

  branchFilter: '__ALL__',
  searchQuery: '',
  includeRemotes: true,
  logData: null,
  logError: null,
  loadingLog: false,
  loadingMore: false,

  selectedHash: null,
  pinnedBaseHash: null,
  detailMode: 'none',
  commitDetails: null,
  compareSummary: null,
  wtFilter: 'all',

  filesFilter: '',
  selectedFile: null,
  diffMode: 'unified',
  diffRaw: '',
  diffParsed: [],
  diffTruncated: false,
  loadingDiff: false,
  diffMaximized: false
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing element #${id}`)
  return el as T
}

const els = {
  repoPickerBtn: $<HTMLButtonElement>('repo-picker-btn'),
  repoPickerHost: $<HTMLSpanElement>('repo-picker-host'),
  repoPickerName: $<HTMLSpanElement>('repo-picker-name'),
  repoPickerBranch: $<HTMLSpanElement>('repo-picker-branch'),
  repoPickerDirty: $<HTMLSpanElement>('repo-picker-dirty'),
  repoPopover: $<HTMLDivElement>('repo-popover'),
  repoFilterInput: $<HTMLInputElement>('repo-filter-input'),
  repoList: $<HTMLDivElement>('repo-list'),
  repoAddHost: $<HTMLSelectElement>('repo-add-host'),
  repoAddInput: $<HTMLInputElement>('repo-add-input'),
  repoAddBtn: $<HTMLButtonElement>('repo-add-btn'),
  repoSuggestBox: $<HTMLDivElement>('repo-suggest-box'),
  repoSuggestBase: $<HTMLSpanElement>('repo-suggest-base'),
  repoSuggestUp: $<HTMLButtonElement>('repo-suggest-up'),
  repoSuggestList: $<HTMLDivElement>('repo-suggest-list'),
  repoAddError: $<HTMLDivElement>('repo-add-error'),

  followToggleBtn: $<HTMLButtonElement>('follow-toggle-btn'),
  compareToggleBtn: $<HTMLButtonElement>('compare-toggle-btn'),
  refreshBtn: $<HTMLButtonElement>('refresh-btn'),
  branchSelect: $<HTMLSelectElement>('branch-select'),
  commitSearch: $<HTMLInputElement>('commit-search'),
  commitSearchClear: $<HTMLButtonElement>('commit-search-clear'),
  remoteCheckbox: $<HTMLInputElement>('remote-checkbox'),

  compareBar: $<HTMLDivElement>('compare-bar'),
  compareBaseSelect: $<HTMLSelectElement>('compare-base-select'),
  compareTargetSelect: $<HTMLSelectElement>('compare-target-select'),
  compareSwapBtn: $<HTMLButtonElement>('compare-swap-btn'),
  compareThreeDot: $<HTMLInputElement>('compare-threedot'),
  compareRunBtn: $<HTMLButtonElement>('compare-run-btn'),
  compareCloseBtn: $<HTMLButtonElement>('compare-close-btn'),

  pinBanner: $<HTMLDivElement>('pin-banner'),
  pinBannerText: $<HTMLSpanElement>('pin-banner-text'),
  pinBannerCancel: $<HTMLButtonElement>('pin-banner-cancel'),

  workspaceSplit: $<HTMLElement>('workspace-split'),
  graphPane: $<HTMLElement>('graph-pane'),
  graphScroll: $<HTMLDivElement>('graph-scroll'),
  graphEmpty: $<HTMLDivElement>('graph-empty'),
  graphRows: $<HTMLDivElement>('graph-rows'),
  graphMoreWrap: $<HTMLDivElement>('graph-more-wrap'),
  graphMoreBtn: $<HTMLButtonElement>('graph-more-btn'),
  paneResizer: $<HTMLDivElement>('pane-resizer'),

  detailEmpty: $<HTMLDivElement>('detail-empty'),
  detailContent: $<HTMLDivElement>('detail-content'),
  detailTitle: $<HTMLDivElement>('detail-title'),
  detailSubtitle: $<HTMLDivElement>('detail-subtitle'),
  modeUnifiedBtn: $<HTMLButtonElement>('mode-unified-btn'),
  modeSplitBtn: $<HTMLButtonElement>('mode-split-btn'),
  copyDiffBtn: $<HTMLButtonElement>('copy-diff-btn'),
  maximizeDiffBtn: $<HTMLButtonElement>('maximize-diff-btn'),
  wtTabs: $<HTMLDivElement>('wt-tabs'),
  detailCommitBody: $<HTMLPreElement>('detail-commit-body'),

  filesCount: $<HTMLSpanElement>('files-count'),
  filesStats: $<HTMLSpanElement>('files-stats'),
  filesFilterWrap: $<HTMLDivElement>('files-filter-wrap'),
  filesFilterInput: $<HTMLInputElement>('files-filter-input'),
  filesList: $<HTMLDivElement>('files-list'),

  diffFileBar: $<HTMLDivElement>('diff-file-bar'),
  diffFilePath: $<HTMLSpanElement>('diff-file-path'),
  openInOrcaBtn: $<HTMLButtonElement>('open-in-orca-btn'),
  diffTruncatedBanner: $<HTMLDivElement>('diff-truncated-banner'),
  diffCodeContainer: $<HTMLDivElement>('diff-code-container'),

  toast: $<HTMLDivElement>('toast')
}

let toastTimer: number | null = null
let searchDebounce: number | null = null
let suggestDebounce: number | null = null
let suggestRequestSeq = 0
let logRequestSeq = 0
let detailRequestSeq = 0
let diffRequestSeq = 0

let suggestEntries: PathSuggestion[] = []
let suggestBaseDir = ''
let suggestActiveIdx = -1
let suggestLoading = false
let suggestError: string | null = null

function showToast(message: string): void {
  els.toast.textContent = message
  els.toast.classList.remove('hidden')
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    els.toast.classList.add('hidden')
    toastTimer = null
  }, 2400)
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatRelativeTime(unixSec: number): string {
  if (!unixSec) return ''
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - unixSec)
  if (diffSec < 60) return `${diffSec}s`
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo`
  return `${Math.floor(months / 12)}y`
}

function formatDateTime(unixSec: number): string {
  if (!unixSec) return ''
  try {
    return new Date(unixSec * 1000).toLocaleString()
  } catch {
    return ''
  }
}

function splitFilePath(fullPath: string): { base: string; dir: string } {
  const idx = fullPath.lastIndexOf('/')
  if (idx === -1) return { base: fullPath, dir: '' }
  return { base: fullPath.slice(idx + 1), dir: fullPath.slice(0, idx) }
}

function getSelectedRepo(): RepoSummary | null {
  if (!state.selectedRepoId) return null
  return state.repos.find((r) => r.id === state.selectedRepoId) ?? null
}

function applyTypography(typo: { fontSize?: number; lineHeight?: number } | null | undefined): void {
  if (!typo) return
  const root = document.documentElement
  if (typeof typo.fontSize === 'number' && typo.fontSize >= 9 && typo.fontSize <= 24) {
    const size = Math.min(14, Math.max(10.5, typo.fontSize - 1))
    root.style.setProperty('--gg-code-font-size', `${size}px`)
    root.style.setProperty('--gg-code-line-height', `${Math.round(size * 1.5)}px`)
  }
}

function renderFollowButton(): void {
  els.followToggleBtn.classList.toggle('active', state.followWorkspace)
  els.followToggleBtn.title = state.followWorkspace
    ? '已开启自动跟随：切换 Orca 对话/工作区时自动切换仓库（点击关闭）'
    : '已关闭自动跟随（点击开启并同步到当前工作区）'
}

/* ===========================
   Repo Picker & SSH Hosts
   =========================== */

function renderSshHostSelect(): void {
  const prev = els.repoAddHost.value
  els.repoAddHost.innerHTML = ''

  const localOpt = document.createElement('option')
  localOpt.value = ''
  localOpt.textContent = '本机'
  els.repoAddHost.appendChild(localOpt)

  for (const h of state.sshHosts) {
    const opt = document.createElement('option')
    opt.value = h.name
    opt.textContent = h.connected ? `SSH: ${h.name} ●` : `SSH: ${h.name}`
    els.repoAddHost.appendChild(opt)
  }

  const valid = new Set(Array.from(els.repoAddHost.options).map((o) => o.value))
  if (valid.has(prev)) {
    els.repoAddHost.value = prev
  }
}

function renderRepoHeader(): void {
  const repo = getSelectedRepo()
  if (!repo) {
    els.repoPickerHost.classList.add('hidden')
    els.repoPickerName.textContent = state.repos.length === 0 ? '未发现 Git 仓库 (点击添加)' : '选择仓库'
    els.repoPickerBranch.classList.add('hidden')
    els.repoPickerDirty.classList.add('hidden')
    return
  }

  if (repo.sshHost) {
    els.repoPickerHost.textContent = `SSH · ${repo.sshHost}`
    els.repoPickerHost.classList.remove('hidden')
  } else {
    els.repoPickerHost.classList.add('hidden')
  }

  els.repoPickerName.textContent = repo.name
  els.repoPickerBtn.title = repo.sshHost ? `SSH ${repo.sshHost}:${repo.path}` : repo.path

  els.repoPickerBranch.textContent = repo.branch
  els.repoPickerBranch.classList.remove('hidden')

  const dirtyTotal = repo.stagedCount + repo.unstagedCount + repo.untrackedCount
  if (dirtyTotal > 0) {
    els.repoPickerDirty.textContent = `● ${dirtyTotal}`
    els.repoPickerDirty.classList.remove('hidden')
  } else {
    els.repoPickerDirty.classList.add('hidden')
  }
}

function renderRepoItem(repo: RepoSummary): HTMLElement {
  const item = document.createElement('div')
  item.className = `repo-item${repo.id === state.selectedRepoId ? ' selected' : ''}`

  const main = document.createElement('div')
  main.className = 'repo-item-main'

  const top = document.createElement('div')
  top.className = 'repo-item-top'

  if (repo.sshHost) {
    const hostPill = document.createElement('span')
    hostPill.className = `repo-host-pill${repo.error ? ' offline' : ''}`
    hostPill.textContent = repo.sshHost
    hostPill.title = repo.error ? `SSH 离线: ${repo.error}` : `SSH 服务器: ${repo.sshHost}`
    top.appendChild(hostPill)
  }

  const nameEl = document.createElement('span')
  nameEl.className = 'repo-item-name'
  nameEl.textContent = repo.name
  top.appendChild(nameEl)

  const branchEl = document.createElement('span')
  branchEl.className = 'repo-item-branch'
  branchEl.textContent = repo.branch
  top.appendChild(branchEl)

  const pathEl = document.createElement('div')
  pathEl.className = 'repo-item-path'
  pathEl.textContent = repo.error ? `${repo.path} · ${repo.error}` : repo.path

  main.appendChild(top)
  main.appendChild(pathEl)

  const badges = document.createElement('div')
  badges.className = 'repo-item-badges'

  const dirtyTotal = repo.stagedCount + repo.unstagedCount + repo.untrackedCount
  if (dirtyTotal > 0) {
    const dirty = document.createElement('span')
    dirty.className = 'repo-dirty-pill'
    dirty.textContent = `${dirtyTotal}`
    dirty.title = `已暂存 ${repo.stagedCount} / 未暂存 ${repo.unstagedCount} / 未跟踪 ${repo.untrackedCount}`
    badges.appendChild(dirty)
  }

  if (repo.ahead > 0 || repo.behind > 0) {
    const ab = document.createElement('span')
    ab.className = 'repo-ab-pill'
    const parts: string[] = []
    if (repo.ahead > 0) parts.push(`↑${repo.ahead}`)
    if (repo.behind > 0) parts.push(`↓${repo.behind}`)
    ab.textContent = parts.join(' ')
    badges.appendChild(ab)
  }

  const pinBtn = document.createElement('button')
  pinBtn.type = 'button'
  pinBtn.className = `repo-action-btn${repo.isPinned ? ' pinned' : ''}`
  pinBtn.textContent = repo.isPinned ? '★' : '☆'
  pinBtn.title = repo.isPinned ? '取消置顶' : '置顶此仓库'
  pinBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    void togglePinRepo(repo.id)
  })
  badges.appendChild(pinBtn)

  if (repo.isCustom) {
    const rmBtn = document.createElement('button')
    rmBtn.type = 'button'
    rmBtn.className = 'repo-action-btn'
    rmBtn.textContent = '×'
    rmBtn.title = '移除自定义仓库'
    rmBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      void removeCustomRepo(repo.id)
    })
    badges.appendChild(rmBtn)
  }

  item.appendChild(main)
  item.appendChild(badges)
  item.addEventListener('click', () => {
    closeRepoPopover()
    void selectRepo(repo.id)
  })

  return item
}

function renderRepoList(): void {
  const query = els.repoFilterInput.value.trim().toLowerCase()
  const filtered = state.repos.filter(
    (r) =>
      !query ||
      r.name.toLowerCase().includes(query) ||
      r.path.toLowerCase().includes(query) ||
      r.branch.toLowerCase().includes(query) ||
      (r.sshHost && r.sshHost.toLowerCase().includes(query))
  )

  if (filtered.length === 0) {
    els.repoList.innerHTML = `<div class="empty-state"><div class="empty-sub">${
      state.repos.length === 0
        ? '暂未检测到 Git 仓库，请在下方选择本机或 SSH 服务器并输入仓库路径添加。'
        : '没有匹配的仓库'
    }</div></div>`
    return
  }

  const localRepos = filtered.filter((r) => !r.sshHost)
  const sshRepos = filtered.filter((r) => Boolean(r.sshHost))
  const showGroups = localRepos.length > 0 && sshRepos.length > 0

  els.repoList.innerHTML = ''
  const frag = document.createDocumentFragment()

  if (sshRepos.length > 0) {
    if (showGroups) {
      const lbl = document.createElement('div')
      lbl.className = 'repo-group-label'
      lbl.textContent = `SSH 服务器仓库 (${sshRepos.length})`
      frag.appendChild(lbl)
    }
    for (const r of sshRepos) frag.appendChild(renderRepoItem(r))
  }

  if (localRepos.length > 0) {
    if (showGroups) {
      const lbl = document.createElement('div')
      lbl.className = 'repo-group-label'
      lbl.textContent = `本机仓库 (${localRepos.length})`
      frag.appendChild(lbl)
    }
    for (const r of localRepos) frag.appendChild(renderRepoItem(r))
  }

  els.repoList.appendChild(frag)
}

function toggleRepoPopover(force?: boolean): void {
  const open = force ?? els.repoPopover.classList.contains('hidden')
  els.repoPopover.classList.toggle('hidden', !open)
  if (open) {
    els.repoAddError.classList.add('hidden')
    renderSshHostSelect()
    renderRepoList()
    els.repoFilterInput.focus()
  }
}

function syncAddButtonState(): void {
  els.repoAddBtn.disabled = els.repoAddInput.value.trim().length === 0
}

function hidePathSuggestions(): void {
  els.repoSuggestBox.classList.add('hidden')
  suggestActiveIdx = -1
}

function renderPathSuggestions(): void {
  els.repoSuggestBox.classList.remove('hidden')
  const host = els.repoAddHost.value.trim()
  const baseLabel = suggestBaseDir
    ? host
      ? `${host}:${suggestBaseDir}`
      : suggestBaseDir
    : host
      ? `${host}:~`
      : '~'
  els.repoSuggestBase.textContent = baseLabel
  els.repoSuggestBase.title = baseLabel
  els.repoSuggestUp.disabled = !suggestBaseDir || suggestBaseDir === '/'

  if (suggestLoading) {
    els.repoSuggestList.innerHTML = `<div class="suggest-empty">${
      host ? `正在读取 ${escapeHtml(host)} 目录…` : '正在读取目录…'
    }</div>`
    return
  }

  if (suggestError) {
    els.repoSuggestList.innerHTML = `<div class="suggest-empty">${escapeHtml(suggestError)}</div>`
    return
  }

  if (suggestEntries.length === 0) {
    els.repoSuggestList.innerHTML = '<div class="suggest-empty">当前路径下无匹配子目录</div>'
    return
  }

  const frag = document.createDocumentFragment()
  suggestEntries.forEach((entry, idx) => {
    const row = document.createElement('div')
    row.className = `suggest-item${idx === suggestActiveIdx ? ' active' : ''}`
    row.title = entry.path

    const icon = document.createElement('span')
    icon.className = 'suggest-icon'
    icon.textContent = entry.isGitRepo ? '⎇' : '▸'
    row.appendChild(icon)

    const name = document.createElement('span')
    name.className = 'suggest-name'
    name.textContent = entry.name
    row.appendChild(name)

    if (entry.isGitRepo) {
      const badge = document.createElement('span')
      badge.className = 'suggest-git-badge'
      badge.textContent = 'GIT'
      row.appendChild(badge)

      const quickAdd = document.createElement('button')
      quickAdd.type = 'button'
      quickAdd.className = 'btn btn-primary btn-xs'
      quickAdd.textContent = '添加'
      quickAdd.addEventListener('click', (e) => {
        e.stopPropagation()
        els.repoAddInput.value = entry.path
        syncAddButtonState()
        void addCustomRepo()
      })
      row.appendChild(quickAdd)
    } else {
      const arrow = document.createElement('span')
      arrow.className = 'suggest-arrow'
      arrow.textContent = '进入'
      row.appendChild(arrow)
    }

    row.addEventListener('click', () => {
      if (entry.isGitRepo) {
        els.repoAddInput.value = entry.path
        syncAddButtonState()
        els.repoAddInput.focus()
      } else {
        const nextPath = entry.path.endsWith('/') ? entry.path : `${entry.path}/`
        els.repoAddInput.value = nextPath
        syncAddButtonState()
        els.repoAddInput.focus()
        void fetchPathSuggestions(true)
      }
    })

    row.addEventListener('dblclick', () => {
      if (entry.isGitRepo) {
        els.repoAddInput.value = entry.path
        syncAddButtonState()
        void addCustomRepo()
      }
    })

    frag.appendChild(row)
  })

  els.repoSuggestList.innerHTML = ''
  els.repoSuggestList.appendChild(frag)
}

async function fetchPathSuggestions(immediate = false): Promise<void> {
  if (suggestDebounce !== null) {
    window.clearTimeout(suggestDebounce)
    suggestDebounce = null
  }
  const run = async (): Promise<void> => {
    const seq = ++suggestRequestSeq
    const sshHost = els.repoAddHost.value.trim() || null
    const inputVal = els.repoAddInput.value.trim()
    suggestLoading = true
    suggestError = null
    renderPathSuggestions()
    try {
      const res = await orca.plugin.request('fs.suggest', {
        sshHost,
        input: inputVal
      })
      if (seq !== suggestRequestSeq) return
      suggestBaseDir = res.baseDir
      suggestEntries = res.entries
      suggestError = res.error ?? null
      suggestActiveIdx = suggestEntries.length > 0 ? 0 : -1
    } catch (err) {
      if (seq !== suggestRequestSeq) return
      suggestEntries = []
      suggestError = err instanceof Error ? err.message : String(err)
    } finally {
      if (seq === suggestRequestSeq) {
        suggestLoading = false
        renderPathSuggestions()
      }
    }
  }

  if (immediate) {
    await run()
  } else {
    suggestDebounce = window.setTimeout(() => {
      void run()
    }, 180)
  }
}

function closeRepoPopover(): void {
  els.repoPopover.classList.add('hidden')
  hidePathSuggestions()
}

/* ===========================
   Branch & Compare Selectors
   =========================== */

function renderBranchSelects(branches: BranchRef[], tags: string[]): void {
  const prevBranch = state.branchFilter
  els.branchSelect.innerHTML = ''

  const allOpt = document.createElement('option')
  allOpt.value = '__ALL__'
  allOpt.textContent = '全部分支'
  els.branchSelect.appendChild(allOpt)

  const headOpt = document.createElement('option')
  headOpt.value = 'HEAD'
  headOpt.textContent = '当前 HEAD'
  els.branchSelect.appendChild(headOpt)

  const locals = branches.filter((b) => b.kind === 'branch')
  const remotes = branches.filter((b) => b.kind === 'remote')

  if (locals.length > 0) {
    const grp = document.createElement('optgroup')
    grp.label = '本地分支'
    for (const b of locals) {
      const opt = document.createElement('option')
      opt.value = b.name
      opt.textContent = b.isHead ? `● ${b.name}` : b.name
      grp.appendChild(opt)
    }
    els.branchSelect.appendChild(grp)
  }

  if (remotes.length > 0) {
    const grp = document.createElement('optgroup')
    grp.label = '远程分支'
    for (const b of remotes) {
      const opt = document.createElement('option')
      opt.value = b.name
      opt.textContent = b.name
      grp.appendChild(opt)
    }
    els.branchSelect.appendChild(grp)
  }

  const validValues = new Set(Array.from(els.branchSelect.options).map((o) => o.value))
  els.branchSelect.value = validValues.has(prevBranch) ? prevBranch : '__ALL__'
  state.branchFilter = els.branchSelect.value

  const populateCompareSelect = (select: HTMLSelectElement, includeWorking: boolean): void => {
    const prev = select.value
    select.innerHTML = ''
    if (includeWorking) {
      const wtOpt = document.createElement('option')
      wtOpt.value = '__WORKING__'
      wtOpt.textContent = 'Working Tree (工作区)'
      select.appendChild(wtOpt)
    }
    const headO = document.createElement('option')
    headO.value = 'HEAD'
    headO.textContent = 'HEAD'
    select.appendChild(headO)

    const headPrev = document.createElement('option')
    headPrev.value = 'HEAD~1'
    headPrev.textContent = 'HEAD~1'
    select.appendChild(headPrev)

    for (const b of locals) {
      const opt = document.createElement('option')
      opt.value = b.name
      opt.textContent = b.name
      select.appendChild(opt)
    }
    for (const b of remotes) {
      const opt = document.createElement('option')
      opt.value = b.name
      opt.textContent = b.name
      select.appendChild(opt)
    }
    for (const t of tags.slice(0, 40)) {
      const opt = document.createElement('option')
      opt.value = t
      opt.textContent = `tag: ${t}`
      select.appendChild(opt)
    }
    const opts = new Set(Array.from(select.options).map((o) => o.value))
    if (prev && opts.has(prev)) {
      select.value = prev
    }
  }

  populateCompareSelect(els.compareBaseSelect, false)
  populateCompareSelect(els.compareTargetSelect, true)

  if (!els.compareBaseSelect.value) {
    const defaultBase = locals.find((b) => b.name === 'main' || b.name === 'master')?.name ?? 'HEAD~1'
    els.compareBaseSelect.value = defaultBase
  }
  if (!els.compareTargetSelect.value) {
    els.compareTargetSelect.value = '__WORKING__'
  }
}

/* ===========================
   SVG Git Graph Rendering
   =========================== */

function laneX(lane: number): number {
  return LANE_PAD_X + lane * LANE_WIDTH
}

function buildEdgePath(edge: GraphEdge, isTop: boolean): string {
  const x1 = laneX(edge.fromLane)
  const x2 = laneX(edge.toLane)
  const y1 = isTop ? 0 : ROW_HEIGHT / 2
  const y2 = isTop ? ROW_HEIGHT / 2 : ROW_HEIGHT
  if (x1 === x2) {
    return `M ${x1} ${y1} L ${x2} ${y2}`
  }
  const cy = (y1 + y2) / 2
  return `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`
}

function renderGraphSvg(row: GraphRowLayout, svgWidth: number): string {
  const parts: string[] = [
    `<svg width="${svgWidth}" height="${ROW_HEIGHT}" viewBox="0 0 ${svgWidth} ${ROW_HEIGHT}" aria-hidden="true">`
  ]

  for (const edge of row.topEdges) {
    const color = GRAPH_PALETTE[edge.colorIndex % GRAPH_PALETTE.length]
    const dash = edge.dashed ? ' stroke-dasharray="3 2.5"' : ''
    parts.push(
      `<path d="${buildEdgePath(edge, true)}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round"${dash} />`
    )
  }

  for (const edge of row.bottomEdges) {
    const color = GRAPH_PALETTE[edge.colorIndex % GRAPH_PALETTE.length]
    const dash = edge.dashed ? ' stroke-dasharray="3 2.5"' : ''
    parts.push(
      `<path d="${buildEdgePath(edge, false)}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round"${dash} />`
    )
  }

  const cx = laneX(row.lane)
  const cy = ROW_HEIGHT / 2
  const color = GRAPH_PALETTE[row.colorIndex % GRAPH_PALETTE.length]

  if (row.kind === 'uncommitted') {
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="4.5" fill="var(--orca-background, #0d1117)" stroke="${color}" stroke-width="2" stroke-dasharray="2.5 2" />`
    )
  } else if (row.isHead) {
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="6" fill="none" stroke="${color}" stroke-width="1.6" opacity="0.55" />`
    )
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="3.8" fill="${color}" stroke="var(--orca-background, #0d1117)" stroke-width="1.5" />`
    )
  } else if (row.isMerge) {
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="4.3" fill="var(--orca-background, #0d1117)" stroke="${color}" stroke-width="2.2" />`
    )
  } else {
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="3.7" fill="${color}" stroke="var(--orca-background, #0d1117)" stroke-width="1.4" />`
    )
  }

  parts.push('</svg>')
  return parts.join('')
}

function renderPinBanner(): void {
  if (!state.pinnedBaseHash) {
    els.pinBanner.classList.add('hidden')
    return
  }
  const short = state.pinnedBaseHash.slice(0, 7)
  els.pinBannerText.textContent = `对比基准: ${short} — 点击任意其他提交即可查看双点 Diff`
  els.pinBanner.classList.remove('hidden')
}

function renderGraph(): void {
  renderPinBanner()
  const log = state.logData
  if (!log) {
    els.graphRows.innerHTML = ''
    els.graphMoreWrap.classList.add('hidden')
    els.graphEmpty.classList.remove('hidden')
    if (state.loadingLog) {
      const repo = getSelectedRepo()
      els.graphEmpty.innerHTML = `<div class="empty-sub">${
        repo?.sshHost ? `正在通过 SSH (${escapeHtml(repo.sshHost)}) 加载提交历史…` : '正在加载提交历史…'
      }</div>`
    } else if (state.logError) {
      els.graphEmpty.innerHTML = `<div class="empty-title">加载 Git 历史失败</div><div class="empty-sub">${escapeHtml(
        state.logError
      )}</div>`
    } else {
      els.graphEmpty.innerHTML =
        '<div class="empty-title">未选择 Git 仓库</div><div class="empty-sub">请点击左上角选择或添加本地 / SSH 仓库</div>'
    }
    return
  }

  const wtTotal =
    log.workingTree.stagedCount + log.workingTree.unstagedCount + log.workingTree.untrackedCount
  const hasUncommitted = wtTotal > 0 && !state.searchQuery.trim()

  if (!hasUncommitted && log.commits.length === 0) {
    els.graphRows.innerHTML = ''
    els.graphMoreWrap.classList.add('hidden')
    els.graphEmpty.classList.remove('hidden')
    els.graphEmpty.innerHTML = state.searchQuery
      ? '<div class="empty-title">没有匹配的提交</div><div class="empty-sub">尝试调整搜索关键字或切换分支筛选</div>'
      : '<div class="empty-title">此仓库暂无提交记录</div><div class="empty-sub">当前为初始空仓库，且工作区没有改动</div>'
    return
  }

  els.graphEmpty.classList.add('hidden')

  const layout = computeGraphLayout(log.commits, {
    headHash: log.headHash,
    hasUncommitted
  })

  const svgWidth = Math.max(26, LANE_PAD_X * 2 + Math.max(0, layout.maxLanes - 1) * LANE_WIDTH)
  const commitByHash = new Map<string, CommitNode>()
  for (const c of log.commits) commitByHash.set(c.hash, c)

  const frag = document.createDocumentFragment()

  for (const row of layout.rows) {
    const rowEl = document.createElement('div')
    const isSelected = state.selectedHash === row.hash
    const isPinned = state.pinnedBaseHash === row.hash
    rowEl.className = `graph-row${row.kind === 'uncommitted' ? ' uncommitted-row' : ''}${
      isSelected ? ' selected' : ''
    }${isPinned ? ' pinned-base' : ''}`

    const svgCell = document.createElement('div')
    svgCell.className = 'graph-svg-cell'
    svgCell.style.width = `${svgWidth}px`
    svgCell.innerHTML = renderGraphSvg(row, svgWidth)
    rowEl.appendChild(svgCell)

    const mainCell = document.createElement('div')
    mainCell.className = 'commit-main-cell'

    if (row.kind === 'uncommitted') {
      const subject = document.createElement('span')
      subject.className = 'commit-subject'
      const parts: string[] = []
      if (log.workingTree.stagedCount > 0) parts.push(`已暂存 ${log.workingTree.stagedCount}`)
      if (log.workingTree.unstagedCount > 0) parts.push(`未暂存 ${log.workingTree.unstagedCount}`)
      if (log.workingTree.untrackedCount > 0) parts.push(`未跟踪 ${log.workingTree.untrackedCount}`)
      subject.textContent = `Uncommitted Changes (${wtTotal})`
      subject.title = parts.join(' · ')
      mainCell.appendChild(subject)

      rowEl.appendChild(mainCell)

      const metaCell = document.createElement('div')
      metaCell.className = 'commit-meta-cell'
      const info = document.createElement('span')
      info.textContent = parts.join(' · ')
      metaCell.appendChild(info)
      rowEl.appendChild(metaCell)

      rowEl.addEventListener('click', () => {
        selectUncommitted()
      })
    } else {
      const commit = commitByHash.get(row.hash)
      if (!commit) continue

      if (commit.refs.length > 0) {
        const pillsWrap = document.createElement('div')
        pillsWrap.className = 'ref-pills'
        const maxPills = window.innerWidth < 460 ? 1 : 3
        const visibleRefs = commit.refs.slice(0, maxPills)
        for (const ref of visibleRefs) {
          const pill = document.createElement('span')
          const pillClass = ref.isHead ? 'head' : ref.kind
          pill.className = `ref-pill ${pillClass}`
          pill.textContent = ref.kind === 'tag' ? `🏷 ${ref.name}` : ref.name
          pill.title = ref.isHead ? `HEAD -> ${ref.name}` : ref.name
          pillsWrap.appendChild(pill)
        }
        if (commit.refs.length > maxPills) {
          const more = document.createElement('span')
          more.className = 'ref-pill more'
          more.textContent = `+${commit.refs.length - maxPills}`
          more.title = commit.refs.map((r) => (r.isHead ? `HEAD -> ${r.name}` : r.name)).join(', ')
          pillsWrap.appendChild(more)
        }
        mainCell.appendChild(pillsWrap)
      }

      const subject = document.createElement('span')
      subject.className = 'commit-subject'
      subject.textContent = commit.subject || '(无提交说明)'
      subject.title = `${commit.subject}\n${commit.hash}\n${commit.authorName} · ${formatDateTime(
        commit.authorDate
      )}`
      mainCell.appendChild(subject)
      rowEl.appendChild(mainCell)

      const metaCell = document.createElement('div')
      metaCell.className = 'commit-meta-cell'

      const authorEl = document.createElement('span')
      authorEl.className = 'commit-author'
      authorEl.textContent = commit.authorName
      authorEl.title = `${commit.authorName} <${commit.authorEmail}>`

      const timeEl = document.createElement('span')
      timeEl.className = 'commit-time'
      timeEl.textContent = formatRelativeTime(commit.authorDate)
      timeEl.title = formatDateTime(commit.authorDate)

      const shaEl = document.createElement('span')
      shaEl.className = 'commit-sha'
      shaEl.textContent = commit.shortHash

      metaCell.appendChild(authorEl)
      metaCell.appendChild(timeEl)
      metaCell.appendChild(shaEl)
      rowEl.appendChild(metaCell)

      const pinBtn = document.createElement('button')
      pinBtn.type = 'button'
      pinBtn.className = 'row-pin-btn'
      pinBtn.textContent = state.pinnedBaseHash === commit.hash ? '取消基准' : '对比'
      pinBtn.title = '设为对比基准，然后点击另一提交查看 Diff'
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        if (state.pinnedBaseHash === commit.hash) {
          state.pinnedBaseHash = null
        } else {
          state.pinnedBaseHash = commit.hash
          showToast(`已设为对比基准 ${commit.shortHash}，请点击目标提交`)
        }
        renderGraph()
      })
      rowEl.appendChild(pinBtn)

      rowEl.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey) {
          if (
            state.selectedHash &&
            state.selectedHash !== '__UNCOMMITTED__' &&
            state.selectedHash !== commit.hash
          ) {
            void runCompare(state.selectedHash, commit.hash, false)
            return
          }
          state.pinnedBaseHash = commit.hash
          renderGraph()
          showToast(`已设为对比基准 ${commit.shortHash}，请点击目标提交`)
          return
        }

        if (state.pinnedBaseHash && state.pinnedBaseHash !== commit.hash) {
          const base = state.pinnedBaseHash
          state.pinnedBaseHash = null
          void runCompare(base, commit.hash, false)
          return
        }

        void selectCommit(commit.hash)
      })
    }

    frag.appendChild(rowEl)
  }

  els.graphRows.innerHTML = ''
  els.graphRows.appendChild(frag)
  els.graphMoreWrap.classList.toggle('hidden', !log.hasMore)
  els.graphMoreBtn.disabled = state.loadingMore
  els.graphMoreBtn.textContent = state.loadingMore ? '加载中…' : '加载更多提交'
}

/* ===========================
   Details, Files & Diff Render
   =========================== */

function getActiveFilesList(): ChangedFile[] {
  if (state.detailMode === 'commit') {
    return state.commitDetails?.files ?? []
  }
  if (state.detailMode === 'compare') {
    return state.compareSummary?.files ?? []
  }
  if (state.detailMode === 'working') {
    const all = state.logData?.workingTree.files ?? []
    if (state.wtFilter === 'all') return all
    return all.filter((f) => f.section === state.wtFilter)
  }
  return []
}

function renderDetailHeader(): void {
  if (state.detailMode === 'none') {
    els.detailEmpty.classList.remove('hidden')
    els.detailContent.classList.add('hidden')
    return
  }

  els.detailEmpty.classList.add('hidden')
  els.detailContent.classList.remove('hidden')
  els.wtTabs.classList.toggle('hidden', state.detailMode !== 'working')

  els.modeUnifiedBtn.classList.toggle('active', state.diffMode === 'unified')
  els.modeSplitBtn.classList.toggle('active', state.diffMode === 'split')

  if (state.detailMode === 'commit' && state.commitDetails) {
    const d = state.commitDetails
    els.detailTitle.textContent = d.subject || '(无提交说明)'
    els.detailTitle.title = d.subject

    els.detailSubtitle.innerHTML = ''
    const shaBtn = document.createElement('button')
    shaBtn.type = 'button'
    shaBtn.className = 'sha-chip'
    shaBtn.textContent = d.shortHash
    shaBtn.title = `点击复制完整 SHA: ${d.hash}`
    shaBtn.addEventListener('click', () => {
      void copyText(d.hash, `已复制 SHA ${d.shortHash}`)
    })
    els.detailSubtitle.appendChild(shaBtn)

    const authorSpan = document.createElement('span')
    authorSpan.textContent = `${d.authorName} · ${formatDateTime(d.authorDate)}`
    els.detailSubtitle.appendChild(authorSpan)

    if (d.parents.length > 0) {
      const parentLabel = document.createElement('span')
      parentLabel.textContent = '父提交:'
      els.detailSubtitle.appendChild(parentLabel)
      for (const p of d.parents) {
        const pBtn = document.createElement('button')
        pBtn.type = 'button'
        pBtn.className = 'sha-chip'
        pBtn.textContent = p.slice(0, 7)
        pBtn.title = `跳转到父提交 ${p}`
        pBtn.addEventListener('click', () => {
          void selectCommit(p)
        })
        els.detailSubtitle.appendChild(pBtn)
      }
    }

    if (d.body) {
      els.detailCommitBody.textContent = d.body
      els.detailCommitBody.classList.remove('hidden')
    } else {
      els.detailCommitBody.classList.add('hidden')
    }
  } else if (state.detailMode === 'working' && state.logData) {
    const wt = state.logData.workingTree
    const total = wt.stagedCount + wt.unstagedCount + wt.untrackedCount
    els.detailTitle.textContent = `未提交变更 (${total} 项)`
    els.detailSubtitle.innerHTML = ''
    const sub = document.createElement('span')
    sub.textContent = `分支 ${state.logData.currentBranch} · 已暂存 ${wt.stagedCount} / 未暂存 ${wt.unstagedCount} / 未跟踪 ${wt.untrackedCount}`
    els.detailSubtitle.appendChild(sub)
    els.detailCommitBody.classList.add('hidden')

    for (const btn of Array.from(els.wtTabs.querySelectorAll<HTMLButtonElement>('.wt-tab'))) {
      const key = btn.dataset.wt as WorkingTreeFilter
      btn.classList.toggle('active', key === state.wtFilter)
      if (key === 'all') btn.textContent = `全部 (${total})`
      if (key === 'staged') btn.textContent = `已暂存 (${wt.stagedCount})`
      if (key === 'unstaged') btn.textContent = `未暂存 (${wt.unstagedCount})`
      if (key === 'untracked') btn.textContent = `未跟踪 (${wt.untrackedCount})`
    }
  } else if (state.detailMode === 'compare' && state.compareSummary) {
    const c = state.compareSummary
    els.detailTitle.textContent = `对比: ${c.baseLabel} ${c.threeDot ? '...' : '..'} ${c.targetLabel}`
    els.detailSubtitle.innerHTML = ''
    const info = document.createElement('span')
    info.textContent = `${c.files.length} 个变更文件 (+${c.totalAdditions} / -${c.totalDeletions})`
    els.detailSubtitle.appendChild(info)

    if (c.targetRef !== '__WORKING__') {
      const swapBtn = document.createElement('button')
      swapBtn.type = 'button'
      swapBtn.className = 'sha-chip'
      swapBtn.textContent = '⇄ 反转方向'
      swapBtn.addEventListener('click', () => {
        void runCompare(c.targetRef, c.baseRef, c.threeDot)
      })
      els.detailSubtitle.appendChild(swapBtn)
    }

    els.detailCommitBody.classList.add('hidden')
  }
}

function renderFilesList(): void {
  const files = getActiveFilesList()
  const filter = state.filesFilter.trim().toLowerCase()
  const visibleFiles = filter
    ? files.filter(
        (f) =>
          f.path.toLowerCase().includes(filter) ||
          (f.oldPath && f.oldPath.toLowerCase().includes(filter))
      )
    : files

  els.filesCount.textContent = `${visibleFiles.length} 个文件`
  let totalAdd = 0
  let totalDel = 0
  for (const f of files) {
    totalAdd += f.additions
    totalDel += f.deletions
  }
  els.filesStats.innerHTML = `<span class="stat-add">+${totalAdd}</span><span class="stat-del">-${totalDel}</span>`
  els.filesFilterWrap.classList.toggle('hidden', files.length <= 5)

  if (visibleFiles.length === 0) {
    els.filesList.innerHTML = '<div class="empty-state"><div class="empty-sub">无变更文件</div></div>'
    return
  }

  const frag = document.createDocumentFragment()
  for (const f of visibleFiles) {
    const item = document.createElement('div')
    const isSel =
      state.selectedFile?.path === f.path && state.selectedFile?.section === f.section
    item.className = `file-item${isSel ? ' selected' : ''}`
    item.title = f.oldPath ? `${f.oldPath} → ${f.path}` : f.path

    const st = document.createElement('span')
    const stKey = f.status === '?' ? 'Q' : f.status
    st.className = `file-status st-${stKey}`
    st.textContent = f.status
    item.appendChild(st)

    const { base, dir } = splitFilePath(f.path)
    const nameWrap = document.createElement('div')
    nameWrap.className = 'file-name-wrap'

    const baseEl = document.createElement('span')
    baseEl.className = 'file-base'
    baseEl.textContent = base
    nameWrap.appendChild(baseEl)

    if (dir || f.oldPath) {
      const dirEl = document.createElement('span')
      dirEl.className = 'file-dir'
      dirEl.textContent = f.oldPath ? `← ${f.oldPath}` : dir
      nameWrap.appendChild(dirEl)
    }
    item.appendChild(nameWrap)

    if (f.section && state.wtFilter === 'all' && state.detailMode === 'working') {
      const tag = document.createElement('span')
      tag.className = 'file-sec-tag'
      tag.textContent = f.section === 'staged' ? '暂存' : f.section === 'unstaged' ? '未暂存' : '新建'
      item.appendChild(tag)
    }

    if (f.additions > 0 || f.deletions > 0) {
      const nums = document.createElement('span')
      nums.className = 'file-nums'
      if (f.additions > 0) {
        const a = document.createElement('span')
        a.className = 'stat-add'
        a.textContent = `+${f.additions}`
        nums.appendChild(a)
      }
      if (f.deletions > 0) {
        const d = document.createElement('span')
        d.className = 'stat-del'
        d.textContent = `-${f.deletions}`
        nums.appendChild(d)
      }
      item.appendChild(nums)
    } else if (f.binary) {
      const bin = document.createElement('span')
      bin.className = 'file-sec-tag'
      bin.textContent = 'BIN'
      item.appendChild(bin)
    }

    item.addEventListener('click', () => {
      void selectFileForDiff(f)
    })

    frag.appendChild(item)
  }

  els.filesList.innerHTML = ''
  els.filesList.appendChild(frag)
}

function renderLineContentHtml(line: ParsedDiffLine): string {
  if (!line.spans || line.spans.length === 0) {
    return escapeHtml(line.content)
  }
  const wordClass = line.type === 'add' ? 'word-add' : line.type === 'del' ? 'word-del' : ''
  return line.spans
    .map((span) => {
      const safe = escapeHtml(span.text)
      return span.changed && wordClass ? `<span class="${wordClass}">${safe}</span>` : safe
    })
    .join('')
}

function renderDiffView(): void {
  const file = state.selectedFile
  const repo = getSelectedRepo()

  if (!file) {
    els.diffFileBar.classList.add('hidden')
    els.diffTruncatedBanner.classList.add('hidden')
    els.diffCodeContainer.innerHTML =
      '<div class="empty-state"><div class="empty-sub">从左侧选择一个文件查看 Diff</div></div>'
    return
  }

  els.diffFileBar.classList.remove('hidden')
  els.diffFilePath.textContent = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
  els.diffFilePath.title = els.diffFilePath.textContent

  const canOpen = Boolean(repo?.workspaceId && file.status !== 'D')
  els.openInOrcaBtn.classList.toggle('hidden', !canOpen)

  els.diffTruncatedBanner.classList.toggle('hidden', !state.diffTruncated)

  if (state.loadingDiff) {
    els.diffCodeContainer.innerHTML =
      '<div class="empty-state"><div class="empty-sub">正在加载 Diff…</div></div>'
    return
  }

  if (state.diffParsed.length === 0) {
    if (file.binary) {
      els.diffCodeContainer.innerHTML =
        '<div class="empty-state"><div class="empty-title">二进制文件</div><div class="empty-sub">暂不支持文本 Diff 预览</div></div>'
    } else if (file.status === 'R') {
      els.diffCodeContainer.innerHTML =
        '<div class="empty-state"><div class="empty-title">纯重命名文件</div><div class="empty-sub">文件内容无变化</div></div>'
    } else {
      els.diffCodeContainer.innerHTML =
        '<div class="empty-state"><div class="empty-sub">无文本差异（可能是空文件、权限变动或子模块指针变更）</div></div>'
    }
    return
  }

  const parsedFile = state.diffParsed[0]
  if (parsedFile.isBinary) {
    els.diffCodeContainer.innerHTML =
      '<div class="empty-state"><div class="empty-title">二进制文件</div><div class="empty-sub">二进制内容已变更</div></div>'
    return
  }

  if (parsedFile.hunks.length === 0) {
    els.diffCodeContainer.innerHTML =
      '<div class="empty-state"><div class="empty-sub">无文本行差异</div></div>'
    return
  }

  if (state.diffMode === 'split') {
    const rowsHtml: string[] = ['<table class="diff-table split"><tbody>']
    for (const hunk of parsedFile.hunks) {
      rowsHtml.push(
        `<tr class="diff-hunk-row"><td colspan="4">${escapeHtml(hunk.header)}</td></tr>`
      )
      const splitRows = buildSplitRows(hunk.lines)
      for (const pair of splitRows) {
        const l = pair.left
        const r = pair.right

        const lLnCls = l?.type === 'del' ? 'diff-ln cell-del-ln' : l ? 'diff-ln' : 'diff-ln cell-empty'
        const lCodeCls =
          l?.type === 'del'
            ? 'split-code split-sep cell-del'
            : l
              ? 'split-code split-sep'
              : 'split-code split-sep cell-empty'
        const rLnCls = r?.type === 'add' ? 'diff-ln cell-add-ln' : r ? 'diff-ln' : 'diff-ln cell-empty'
        const rCodeCls =
          r?.type === 'add'
            ? 'split-code cell-add'
            : r
              ? 'split-code'
              : 'split-code cell-empty'

        const lLn = l?.oldLine ?? ''
        const rLn = r?.newLine ?? ''
        const lHtml = l ? renderLineContentHtml(l) : ''
        const rHtml = r ? renderLineContentHtml(r) : ''

        rowsHtml.push(
          `<tr><td class="${lLnCls}">${lLn}</td><td class="${lCodeCls}">${lHtml}</td><td class="${rLnCls}">${rLn}</td><td class="${rCodeCls}">${rHtml}</td></tr>`
        )
      }
    }
    rowsHtml.push('</tbody></table>')
    els.diffCodeContainer.innerHTML = rowsHtml.join('')
  } else {
    const rowsHtml: string[] = ['<table class="diff-table unified"><tbody>']
    for (const hunk of parsedFile.hunks) {
      rowsHtml.push(
        `<tr class="diff-hunk-row"><td colspan="4">${escapeHtml(hunk.header)}</td></tr>`
      )
      for (const line of hunk.lines) {
        const trCls =
          line.type === 'add'
            ? 'diff-line-add'
            : line.type === 'del'
              ? 'diff-line-del'
              : line.type === 'meta'
                ? 'diff-line-meta'
                : ''
        const sign = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '
        rowsHtml.push(
          `<tr class="${trCls}"><td class="diff-ln">${line.oldLine ?? ''}</td><td class="diff-ln">${
            line.newLine ?? ''
          }</td><td class="diff-sign">${sign}</td><td class="diff-code">${renderLineContentHtml(
            line
          )}</td></tr>`
        )
      }
    }
    rowsHtml.push('</tbody></table>')
    els.diffCodeContainer.innerHTML = rowsHtml.join('')
  }
}

/* ===========================
   Data Actions (Worker RPC)
   =========================== */

function pickTargetRepoId(options: {
  repos: RepoSummary[]
  activeRepoId: string | null
  activeFolderRepoIds: string[]
  preferActiveWorkspace: boolean
  preserveSelection: boolean
  savedLastId: string | null
}): string | null {
  const {
    repos,
    activeRepoId,
    activeFolderRepoIds,
    preferActiveWorkspace,
    preserveSelection,
    savedLastId
  } = options
  const has = (id: string | null): id is string => Boolean(id && repos.some((r) => r.id === id))

  if (preferActiveWorkspace) {
    // 1. Exact workspace Git repo (e.g. switching to an SSH or worktree conversation!)
    if (has(activeRepoId)) return activeRepoId
    // 2. Folder workspace containing repos: keep current if already inside it, else pick best inside it
    if (activeFolderRepoIds.length > 0) {
      if (state.selectedRepoId && activeFolderRepoIds.includes(state.selectedRepoId) && has(state.selectedRepoId)) {
        return state.selectedRepoId
      }
      if (savedLastId && activeFolderRepoIds.includes(savedLastId) && has(savedLastId)) {
        return savedLastId
      }
      // Prefer highest-sorted repo in `repos` that belongs to this folder workspace
      const firstInFolder = repos.find((r) => activeFolderRepoIds.includes(r.id))
      if (firstInFolder) return firstInFolder.id
    }
  }

  if (preserveSelection && has(state.selectedRepoId)) {
    return state.selectedRepoId
  }
  if (has(activeRepoId)) return activeRepoId
  if (has(savedLastId)) return savedLastId
  return repos[0]?.id ?? null
}

async function loadRepos(
  options: { preserveSelection?: boolean; preferActiveWorkspace?: boolean; forceRefresh?: boolean } = {},
  retryCount = 0
): Promise<void> {
  const preserveSelection = options.preserveSelection ?? true
  const preferActiveWorkspace = options.preferActiveWorkspace ?? state.followWorkspace
  els.refreshBtn.classList.add('spinning')

  try {
    const res = await orca.plugin.request('repos.list', {
      refresh: options.forceRefresh ?? true
    })
    state.repos = res.repos
    state.sshHosts = res.sshHosts
    state.activeRepoId = res.activeRepoId
    state.activeFolderRepoIds = res.activeFolderRepoIds
    state.activeWorkspaceId = res.activeWorkspaceId
    state.settings = res.settings

    if (res.settings) {
      state.includeRemotes = res.settings.showRemoteBranches
      els.remoteCheckbox.checked = state.includeRemotes
    }

    const savedLastRaw = await orca.storage.get(STORAGE_LAST_REPO).catch(() => null)
    const savedLastId = typeof savedLastRaw === 'string' ? savedLastRaw : null

    const targetId = pickTargetRepoId({
      repos: res.repos,
      activeRepoId: res.activeRepoId,
      activeFolderRepoIds: res.activeFolderRepoIds,
      preferActiveWorkspace,
      preserveSelection,
      savedLastId
    })

    const switchedRepo = targetId !== state.selectedRepoId
    renderSshHostSelect()

    if (targetId && switchedRepo) {
      await selectRepo(targetId)
    } else if (targetId) {
      state.selectedRepoId = targetId
      renderRepoHeader()
      if (!els.repoPopover.classList.contains('hidden')) renderRepoList()
      await loadLog(false)
    } else {
      state.selectedRepoId = null
      state.logData = null
      renderRepoHeader()
      renderGraph()
      renderDetailHeader()
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (retryCount < 2 && /cancelled|unavailable|restarting/i.test(msg)) {
      window.setTimeout(() => {
        void loadRepos(options, retryCount + 1)
      }, 400)
      return
    }
    showToast(`加载仓库失败: ${msg}`)
  } finally {
    els.refreshBtn.classList.remove('spinning')
  }
}

async function selectRepo(repoId: string): Promise<void> {
  if (state.selectedRepoId === repoId && state.logData) return
  state.selectedRepoId = repoId
  state.branchFilter = '__ALL__'
  state.searchQuery = ''
  els.commitSearch.value = ''
  els.commitSearchClear.classList.add('hidden')
  state.pinnedBaseHash = null
  state.selectedHash = null
  state.detailMode = 'none'
  state.commitDetails = null
  state.compareSummary = null
  state.selectedFile = null
  state.diffRaw = ''
  state.diffParsed = []
  state.logData = null
  state.logError = null
  els.compareBar.classList.add('hidden')

  void orca.storage.set(STORAGE_LAST_REPO, repoId).catch(() => {})
  renderRepoHeader()
  if (!els.repoPopover.classList.contains('hidden')) renderRepoList()
  renderDetailHeader()
  await loadLog(false)
}

async function addCustomRepo(): Promise<void> {
  const path = els.repoAddInput.value.trim()
  if (!path) {
    els.repoAddError.textContent = '请先输入或从下方提示中选择一个 Git 仓库目录'
    els.repoAddError.classList.remove('hidden')
    void fetchPathSuggestions(true)
    return
  }
  const sshHost = els.repoAddHost.value.trim() || null
  els.repoAddBtn.disabled = true
  els.repoAddError.classList.add('hidden')
  try {
    const payload: { path: string; sshHost?: string | null } = { path }
    if (sshHost) payload.sshHost = sshHost
    const res = await orca.plugin.request('repos.add', payload)
    state.repos = res.repos
    els.repoAddInput.value = ''
    syncAddButtonState()
    closeRepoPopover()
    showToast(
      res.repo.sshHost
        ? `已添加 SSH 仓库: ${res.repo.sshHost} / ${res.repo.name}`
        : `已添加仓库: ${res.repo.name}`
    )
    await selectRepo(res.repo.id)
  } catch (err) {
    els.repoAddError.textContent = err instanceof Error ? err.message : String(err)
    els.repoAddError.classList.remove('hidden')
  } finally {
    syncAddButtonState()
  }
}

async function removeCustomRepo(repoId: string): Promise<void> {
  try {
    const res = await orca.plugin.request('repos.remove', { repoId })
    state.repos = res.repos
    if (state.selectedRepoId === repoId) {
      const nextId = res.repos[0]?.id ?? null
      if (nextId) {
        await selectRepo(nextId)
      } else {
        state.selectedRepoId = null
        state.logData = null
        renderGraph()
        renderDetailHeader()
      }
    }
    renderRepoHeader()
    renderRepoList()
    showToast('已移除自定义仓库')
  } catch (err) {
    showToast(`移除失败: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function togglePinRepo(repoId: string): Promise<void> {
  try {
    const res = await orca.plugin.request('repos.togglePin', { repoId })
    state.repos = res.repos
    renderRepoList()
  } catch (err) {
    showToast(`操作失败: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function loadLog(append: boolean): Promise<void> {
  const repo = getSelectedRepo()
  if (!repo) return

  const seq = ++logRequestSeq
  if (append) {
    state.loadingMore = true
    els.graphMoreBtn.disabled = true
    els.graphMoreBtn.textContent = '加载中…'
  } else {
    state.loadingLog = true
    state.logError = null
    els.refreshBtn.classList.add('spinning')
    renderGraph()
  }

  try {
    const skip = append ? state.logData?.commits.length ?? 0 : 0
    const res = await orca.plugin.request('git.log', {
      repoPath: repo.path,
      sshHost: repo.sshHost,
      branch: state.branchFilter,
      search: state.searchQuery,
      includeRemotes: state.includeRemotes,
      limit: state.settings?.maxCommits ?? 150,
      skip
    })
    if (seq !== logRequestSeq) return

    if (append && state.logData) {
      const seen = new Set(state.logData.commits.map((c) => c.hash))
      const extra = res.commits.filter((c) => !seen.has(c.hash))
      state.logData = {
        ...res,
        commits: [...state.logData.commits, ...extra]
      }
    } else {
      state.logData = res
      renderBranchSelects(res.branches, res.tags)
    }

    renderGraph()

    if (!append && !state.selectedHash) {
      const wtCount =
        res.workingTree.stagedCount + res.workingTree.unstagedCount + res.workingTree.untrackedCount
      if (wtCount > 0) {
        selectUncommitted()
      } else if (res.commits.length > 0) {
        void selectCommit(res.commits[0].hash)
      }
    } else if (!append && state.selectedHash === '__UNCOMMITTED__') {
      selectUncommitted()
    }
  } catch (err) {
    if (seq !== logRequestSeq) return
    const msg = err instanceof Error ? err.message : String(err)
    state.logError = msg
    console.error('[git-graph-diff] git.log failed:', err)
    showToast(`加载 Git 日志失败: ${msg}`)
  } finally {
    if (seq === logRequestSeq) {
      state.loadingLog = false
      state.loadingMore = false
      els.refreshBtn.classList.remove('spinning')
      renderGraph()
    }
  }
}

function selectUncommitted(): void {
  state.selectedHash = '__UNCOMMITTED__'
  state.detailMode = 'working'
  state.commitDetails = null
  state.compareSummary = null
  state.filesFilter = ''
  els.filesFilterInput.value = ''

  renderGraph()
  renderDetailHeader()
  renderFilesList()

  const files = getActiveFilesList()
  if (files.length > 0) {
    const keep = state.selectedFile
      ? files.find((f) => f.path === state.selectedFile?.path && f.section === state.selectedFile?.section)
      : null
    void selectFileForDiff(keep ?? files[0])
  } else {
    state.selectedFile = null
    state.diffRaw = ''
    state.diffParsed = []
    renderDiffView()
  }
}

async function selectCommit(hash: string): Promise<void> {
  const repo = getSelectedRepo()
  if (!repo) return

  state.selectedHash = hash
  state.detailMode = 'commit'
  state.compareSummary = null
  state.filesFilter = ''
  els.filesFilterInput.value = ''
  renderGraph()

  const seq = ++detailRequestSeq
  try {
    const details = await orca.plugin.request('git.commitDetails', {
      repoPath: repo.path,
      sshHost: repo.sshHost,
      hash
    })
    if (seq !== detailRequestSeq) return

    state.commitDetails = details
    renderDetailHeader()
    renderFilesList()

    if (details.files.length > 0) {
      void selectFileForDiff(details.files[0])
    } else {
      state.selectedFile = null
      state.diffRaw = ''
      state.diffParsed = []
      renderDiffView()
    }
  } catch (err) {
    if (seq !== detailRequestSeq) return
    showToast(`读取提交详情失败: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function runCompare(baseRef: string, targetRef: string, threeDot: boolean): Promise<void> {
  const repo = getSelectedRepo()
  if (!repo) return

  state.detailMode = 'compare'
  state.commitDetails = null
  state.filesFilter = ''
  els.filesFilterInput.value = ''
  renderGraph()

  const seq = ++detailRequestSeq
  try {
    const summary = await orca.plugin.request('git.compareSummary', {
      repoPath: repo.path,
      sshHost: repo.sshHost,
      baseRef,
      targetRef,
      threeDot
    })
    if (seq !== detailRequestSeq) return

    state.compareSummary = summary
    renderDetailHeader()
    renderFilesList()

    if (summary.files.length > 0) {
      void selectFileForDiff(summary.files[0])
    } else {
      state.selectedFile = null
      state.diffRaw = ''
      state.diffParsed = []
      renderDiffView()
    }
  } catch (err) {
    if (seq !== detailRequestSeq) return
    showToast(`对比失败: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function selectFileForDiff(file: ChangedFile): Promise<void> {
  const repo = getSelectedRepo()
  if (!repo) return

  state.selectedFile = file
  state.loadingDiff = true
  state.diffTruncated = false
  renderFilesList()
  renderDiffView()

  const seq = ++diffRequestSeq

  let mode: DiffRequestMode
  let baseRef: string | undefined
  let targetRef: string | undefined
  let threeDot = false

  if (state.detailMode === 'commit' && state.commitDetails) {
    mode = 'commit'
    targetRef = state.commitDetails.hash
  } else if (state.detailMode === 'compare' && state.compareSummary) {
    mode = 'compare'
    baseRef = state.compareSummary.baseRef
    targetRef = state.compareSummary.targetRef
    threeDot = state.compareSummary.threeDot
  } else if (file.section === 'untracked') {
    mode = 'untracked'
  } else if (file.section === 'staged') {
    mode = 'working-staged'
  } else {
    mode = 'working-unstaged'
  }

  try {
    const diffPayload: {
      repoPath: string
      sshHost: string | null
      mode: DiffRequestMode
      baseRef?: string
      targetRef?: string
      threeDot: boolean
      filePath: string
    } = {
      repoPath: repo.path,
      sshHost: repo.sshHost,
      mode,
      threeDot,
      filePath: file.path
    }
    if (baseRef !== undefined) diffPayload.baseRef = baseRef
    if (targetRef !== undefined) diffPayload.targetRef = targetRef

    const res = await orca.plugin.request('git.diff', diffPayload)
    if (seq !== diffRequestSeq) return

    state.diffRaw = res.rawDiff
    state.diffTruncated = res.truncated
    state.diffParsed = parseUnifiedDiff(res.rawDiff)
  } catch (err) {
    if (seq !== diffRequestSeq) return
    console.error('[git-graph-diff] git.diff failed:', err)
    state.diffRaw = ''
    state.diffParsed = []
    showToast(`加载 Diff 失败: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (seq === diffRequestSeq) {
      state.loadingDiff = false
      renderDiffView()
    }
  }
}

async function copyText(text: string, okMsg: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    showToast(okMsg)
  } catch {
    showToast('复制失败（剪贴板不可用）')
  }
}

/* ===========================
   Event Listeners & Resizer
   =========================== */

function setupResizer(): void {
  let dragging = false
  let startY = 0
  let startHeight = 0

  els.paneResizer.addEventListener('pointerdown', (e) => {
    dragging = true
    startY = e.clientY
    startHeight = els.graphPane.getBoundingClientRect().height
    els.paneResizer.setPointerCapture(e.pointerId)
    document.body.style.cursor = 'row-resize'
  })

  els.paneResizer.addEventListener('pointermove', (e) => {
    if (!dragging) return
    const totalHeight = els.workspaceSplit.getBoundingClientRect().height
    const nextHeight = Math.max(90, Math.min(totalHeight - 140, startHeight + (e.clientY - startY)))
    els.graphPane.style.height = `${nextHeight}px`
  })

  const endDrag = (): void => {
    if (!dragging) return
    dragging = false
    document.body.style.cursor = ''
  }

  els.paneResizer.addEventListener('pointerup', endDrag)
  els.paneResizer.addEventListener('pointercancel', endDrag)
}

function bindEvents(): void {
  els.repoPickerBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    toggleRepoPopover()
  })

  document.addEventListener('click', (e) => {
    const target = e.target as Node
    if (
      !els.repoPopover.classList.contains('hidden') &&
      !els.repoPopover.contains(target) &&
      !els.repoPickerBtn.contains(target)
    ) {
      closeRepoPopover()
    }
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeRepoPopover()
      if (state.pinnedBaseHash) {
        state.pinnedBaseHash = null
        renderGraph()
      }
    }
  })

  els.repoFilterInput.addEventListener('input', () => renderRepoList())
  els.repoAddBtn.addEventListener('click', () => void addCustomRepo())

  els.repoAddHost.addEventListener('change', () => {
    els.repoAddError.classList.add('hidden')
    els.repoAddInput.value = ''
    syncAddButtonState()
    els.repoAddInput.focus()
    void fetchPathSuggestions(true)
  })

  els.repoAddInput.addEventListener('focus', () => {
    void fetchPathSuggestions(true)
  })

  els.repoAddInput.addEventListener('input', () => {
    els.repoAddError.classList.add('hidden')
    syncAddButtonState()
    void fetchPathSuggestions(false)
  })

  els.repoSuggestUp.addEventListener('click', () => {
    if (!suggestBaseDir || suggestBaseDir === '/') return
    const idx = suggestBaseDir.lastIndexOf('/')
    const parent = idx <= 0 ? '/' : `${suggestBaseDir.slice(0, idx)}/`
    els.repoAddInput.value = parent
    syncAddButtonState()
    els.repoAddInput.focus()
    void fetchPathSuggestions(true)
  })

  els.repoAddInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && suggestEntries.length > 0) {
      e.preventDefault()
      suggestActiveIdx = (suggestActiveIdx + 1) % suggestEntries.length
      renderPathSuggestions()
      return
    }
    if (e.key === 'ArrowUp' && suggestEntries.length > 0) {
      e.preventDefault()
      suggestActiveIdx =
        suggestActiveIdx <= 0 ? suggestEntries.length - 1 : suggestActiveIdx - 1
      renderPathSuggestions()
      return
    }
    if (e.key === 'Tab' && suggestEntries.length > 0) {
      e.preventDefault()
      const pick = suggestEntries[Math.max(0, suggestActiveIdx)]
      if (pick) {
        els.repoAddInput.value = pick.isGitRepo ? pick.path : `${pick.path}/`
        syncAddButtonState()
        if (!pick.isGitRepo) void fetchPathSuggestions(true)
      }
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const currentVal = els.repoAddInput.value.trim()
      const activeEntry =
        suggestActiveIdx >= 0 && suggestActiveIdx < suggestEntries.length
          ? suggestEntries[suggestActiveIdx]
          : null
      if (!currentVal && activeEntry) {
        if (activeEntry.isGitRepo) {
          els.repoAddInput.value = activeEntry.path
          syncAddButtonState()
          void addCustomRepo()
        } else {
          els.repoAddInput.value = `${activeEntry.path}/`
          syncAddButtonState()
          void fetchPathSuggestions(true)
        }
        return
      }
      if (activeEntry && !activeEntry.isGitRepo && currentVal.endsWith('/')) {
        els.repoAddInput.value = `${activeEntry.path}/`
        syncAddButtonState()
        void fetchPathSuggestions(true)
        return
      }
      void addCustomRepo()
    }
  })

  els.followToggleBtn.addEventListener('click', () => {
    state.followWorkspace = !state.followWorkspace
    void orca.storage.set(STORAGE_FOLLOW_WS, state.followWorkspace).catch(() => {})
    renderFollowButton()
    if (state.followWorkspace) {
      showToast('已开启自动跟随当前对话工作区')
      void loadRepos({ preserveSelection: false, preferActiveWorkspace: true, forceRefresh: false })
    } else {
      showToast('已关闭自动跟随（手动切换仓库）')
    }
  })

  els.refreshBtn.addEventListener('click', () => {
    void loadRepos({ preserveSelection: true, preferActiveWorkspace: false, forceRefresh: true })
  })

  els.compareToggleBtn.addEventListener('click', () => {
    const willOpen = els.compareBar.classList.contains('hidden')
    els.compareBar.classList.toggle('hidden', !willOpen)
    els.compareToggleBtn.classList.toggle('active', willOpen)
  })

  els.compareCloseBtn.addEventListener('click', () => {
    els.compareBar.classList.add('hidden')
    els.compareToggleBtn.classList.remove('active')
  })

  els.compareSwapBtn.addEventListener('click', () => {
    const base = els.compareBaseSelect.value
    const target = els.compareTargetSelect.value
    if (target === '__WORKING__') {
      showToast('Working Tree 只能作为目标 (Target)')
      return
    }
    els.compareBaseSelect.value = target
    els.compareTargetSelect.value = base
  })

  els.compareRunBtn.addEventListener('click', () => {
    const base = els.compareBaseSelect.value
    const target = els.compareTargetSelect.value
    if (!base || !target) return
    if (base === target) {
      showToast('请选择两个不同的分支或提交')
      return
    }
    void runCompare(base, target, els.compareThreeDot.checked)
  })

  els.branchSelect.addEventListener('change', () => {
    state.branchFilter = els.branchSelect.value
    void loadLog(false)
  })

  els.remoteCheckbox.addEventListener('change', () => {
    state.includeRemotes = els.remoteCheckbox.checked
    void loadLog(false)
  })

  els.commitSearch.addEventListener('input', () => {
    const val = els.commitSearch.value
    els.commitSearchClear.classList.toggle('hidden', val.length === 0)
    if (searchDebounce !== null) window.clearTimeout(searchDebounce)
    searchDebounce = window.setTimeout(() => {
      state.searchQuery = val.trim()
      void loadLog(false)
    }, 260)
  })

  els.commitSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      if (searchDebounce !== null) window.clearTimeout(searchDebounce)
      state.searchQuery = els.commitSearch.value.trim()
      void loadLog(false)
    }
  })

  els.commitSearchClear.addEventListener('click', () => {
    els.commitSearch.value = ''
    els.commitSearchClear.classList.add('hidden')
    state.searchQuery = ''
    void loadLog(false)
  })

  els.pinBannerCancel.addEventListener('click', () => {
    state.pinnedBaseHash = null
    renderGraph()
  })

  els.graphMoreBtn.addEventListener('click', () => {
    void loadLog(true)
  })

  const setDiffMode = (mode: 'unified' | 'split'): void => {
    if (state.diffMode === mode) return
    state.diffMode = mode
    void orca.storage.set(STORAGE_DIFF_MODE, mode).catch(() => {})
    renderDetailHeader()
    renderDiffView()
  }

  els.modeUnifiedBtn.addEventListener('click', () => setDiffMode('unified'))
  els.modeSplitBtn.addEventListener('click', () => setDiffMode('split'))

  els.copyDiffBtn.addEventListener('click', () => {
    if (!state.diffRaw) {
      showToast('当前没有可复制的 Diff 内容')
      return
    }
    void copyText(state.diffRaw, '已复制 Diff 补丁到剪贴板')
  })

  els.maximizeDiffBtn.addEventListener('click', () => {
    state.diffMaximized = !state.diffMaximized
    els.workspaceSplit.classList.toggle('diff-maximized', state.diffMaximized)
    els.maximizeDiffBtn.textContent = state.diffMaximized ? '⤡' : '⤢'
    els.maximizeDiffBtn.title = state.diffMaximized ? '恢复分屏视图' : '展开 Diff 视图'
  })

  els.filesFilterInput.addEventListener('input', () => {
    state.filesFilter = els.filesFilterInput.value
    renderFilesList()
  })

  for (const tab of Array.from(els.wtTabs.querySelectorAll<HTMLButtonElement>('.wt-tab'))) {
    tab.addEventListener('click', () => {
      const next = tab.dataset.wt as WorkingTreeFilter
      if (!next || next === state.wtFilter) return
      state.wtFilter = next
      renderDetailHeader()
      renderFilesList()
      const files = getActiveFilesList()
      if (files.length > 0) {
        void selectFileForDiff(files[0])
      } else {
        state.selectedFile = null
        state.diffRaw = ''
        state.diffParsed = []
        renderDiffView()
      }
    })
  }

  els.openInOrcaBtn.addEventListener('click', async () => {
    const repo = getSelectedRepo()
    if (!repo || !state.selectedFile) return
    try {
      const res = await orca.plugin.request('orca.openFile', {
        repoId: repo.id,
        filePath: state.selectedFile.path
      })
      if (!res.opened) {
        showToast(res.reason || '无法在 Orca 中打开此文件')
      }
    } catch (err) {
      showToast(`打开文件失败: ${err instanceof Error ? err.message : String(err)}`)
    }
  })

  // Worker notifications (including instant workspace switch!)
  orca.plugin.on('repos.updated', (payload) => {
    if (payload.reason === 'workspace-changed') {
      if (!state.followWorkspace) return
      // Fast-path: if worker already knows the exact repo for the new conversation and we have it loaded, switch instantly!
      if (payload.activeRepoId && state.repos.some((r) => r.id === payload.activeRepoId)) {
        state.activeRepoId = payload.activeRepoId
        state.activeWorkspaceId = payload.activeWorkspaceId
        if (state.selectedRepoId !== payload.activeRepoId) {
          void selectRepo(payload.activeRepoId)
        }
        return
      }
      // Folder workspace or newly created workspace -> sync repos & switch
      void loadRepos({
        preserveSelection: false,
        preferActiveWorkspace: true,
        forceRefresh: false
      })
      return
    }
    void loadRepos({
      preserveSelection: true,
      preferActiveWorkspace: false,
      forceRefresh: true
    })
  })

  // Also subscribe directly to Orca workspace.changed in frame so even if worker was idle, switching conversations wakes it immediately!
  orca.on('workspace.changed', (payload) => {
    const nextWsId = payload?.context?.workspaceId ?? null
    if (!state.followWorkspace) return
    if (nextWsId && nextWsId === state.activeWorkspaceId) return
    state.activeWorkspaceId = nextWsId
    void loadRepos({
      preserveSelection: false,
      preferActiveWorkspace: true,
      forceRefresh: false
    })
  })

  orca.on('editor.typography.changed', (typo) => {
    applyTypography(typo)
  })

  setupResizer()
}

/* ===========================
   Bootstrap
   =========================== */

async function init(): Promise<void> {
  bindEvents()

  try {
    if (orca.host.has('editor.readTypography')) {
      const typo = await orca.host.call('editor.readTypography')
      applyTypography(typo)
    }
  } catch {
    // Optional
  }

  try {
    const savedFollow = await orca.storage.get(STORAGE_FOLLOW_WS)
    if (typeof savedFollow === 'boolean') {
      state.followWorkspace = savedFollow
    }
    renderFollowButton()

    const savedMode = await orca.storage.get(STORAGE_DIFF_MODE)
    if (savedMode === 'split' || savedMode === 'unified') {
      state.diffMode = savedMode
    } else {
      const settings = (await orca.settings.get()) as Record<string, unknown> | null
      if (settings?.defaultDiffMode === 'split') {
        state.diffMode = 'split'
      }
    }
  } catch {
    // Optional
  }

  await loadRepos({
    preserveSelection: false,
    preferActiveWorkspace: state.followWorkspace,
    forceRefresh: true
  })
}

void init()
