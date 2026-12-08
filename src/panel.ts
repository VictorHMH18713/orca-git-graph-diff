import './protocol'
import { buildSplitRows, parseUnifiedDiff, type ParsedDiffFile, type ParsedDiffLine } from './diff-parser'
import { computeGraphLayout, GRAPH_PALETTE, type GraphEdge, type GraphRowLayout } from './graph-layout'
import {
  getLocale,
  parseLanguageSetting,
  pickLocale,
  setLocale,
  t,
  tn,
  translateDom,
  type LanguageSetting,
  type MessageKey,
  type MessageParams
} from './i18n'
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
const STORAGE_FILES_WIDTH = 'ui.filesPaneWidth'
const STORAGE_FILES_HEIGHT = 'ui.filesPaneHeight'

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
  detailBody: $<HTMLDivElement>('detail-body'),
  filesPane: $<HTMLElement>('files-pane'),
  filesResizer: $<HTMLDivElement>('files-resizer'),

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

/** A translated string, escaped for `innerHTML`. */
function th(key: MessageKey, params?: MessageParams): string {
  return escapeHtml(t(key, params))
}

/** The title and detail lines of an empty state, as `innerHTML`; either may be omitted. */
function emptyStateHtml(title: MessageKey | null, sub: MessageKey | null): string {
  return (
    (title ? `<div class="empty-title">${th(title)}</div>` : '') +
    (sub ? `<div class="empty-sub">${th(sub)}</div>` : '')
  )
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The worker reports an unreachable SSH repo with an empty branch; show that as "Offline". */
function repoBranchLabel(repo: RepoSummary): string {
  return repo.branch || (repo.error ? t('repo.offline') : '')
}

/** The repo's error text; a generic worker fallback (`errorCode`) is shown translated. */
function repoErrorText(repo: RepoSummary): string {
  return repo.errorCode === 'ssh-unreachable' ? t('error.sshFailed') : (repo.error ?? '')
}

/* ===========================
   Language
   =========================== */

/** BCP-47 tag passed to date formatting: Orca's own tag on `auto`, else the chosen language. */
let dateLocale: string | undefined
let staticTextTranslated = false
/** Set once the first repo list has rendered: from then on a language switch re-renders. */
let reposLoaded = false

/** Orca's UI language; `navigator.language` (the OS language) on an Orca without `orca.locale`. */
function hostLocaleTag(): string {
  const tag = (orca as { locale?: unknown }).locale
  return typeof tag === 'string' && tag ? tag : navigator.language
}

/** Shows the panel in the language `setting` asks for; cheap when nothing changed. */
function applyLanguage(setting: LanguageSetting): void {
  const hostTag = hostLocaleTag()
  const changed = setLocale(pickLocale(setting, hostTag))
  dateLocale = setting === 'auto' ? hostTag : setting
  if (!changed && staticTextTranslated) return
  staticTextTranslated = true

  translateDom(document)
  document.documentElement.lang = getLocale()
  if (reposLoaded) {
    rerenderForLanguage()
  } else {
    els.filesCount.textContent = tn('files.count', 0)
  }
}

/** Redraws everything whose text is built in code, after `translateDom` reset the static text. */
function rerenderForLanguage(): void {
  renderFollowButton()
  renderSshHostSelect()
  renderRepoHeader()
  if (!els.repoPopover.classList.contains('hidden')) {
    renderRepoList()
    renderPathSuggestions()
  }
  if (state.logData) renderBranchSelects(state.logData.branches, state.logData.tags)
  renderGraph()
  renderDetailHeader()
  renderFilesList()
  renderDiffView()
  if (state.diffMaximized) els.maximizeDiffBtn.title = t('diff.restore')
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
    return new Date(unixSec * 1000).toLocaleString(dateLocale)
  } catch {
    // An Orca locale tag this runtime's Intl rejects: fall back to its default.
    return new Date(unixSec * 1000).toLocaleString()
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

/** Orca's editor font size as last reported, and the `diffFontSize` setting (0: follow it). */
let editorFontSize: number | null = null
let diffFontSizeSetting = 0

function applyTypography(typo: { fontSize?: number; lineHeight?: number } | null | undefined): void {
  if (!typo) return
  if (typeof typo.fontSize === 'number' && typo.fontSize >= 9 && typo.fontSize <= 24) {
    editorFontSize = typo.fontSize
    applyCodeFont()
  }
}

/** Takes the `diffFontSize` setting as stored; anything outside 9 to 20 means "follow the editor". */
function setDiffFontSize(value: unknown): void {
  diffFontSizeSetting = typeof value === 'number' && value >= 9 && value <= 20 ? value : 0
  applyCodeFont()
}

/** The diff's font size: the setting when it names one, else a little under the editor's. */
function applyCodeFont(): void {
  const root = document.documentElement
  const size =
    diffFontSizeSetting > 0
      ? diffFontSizeSetting
      : editorFontSize !== null
        ? Math.min(14, Math.max(10.5, editorFontSize - 1))
        : null
  if (size === null) {
    // Neither is known: back to the stylesheet's own size.
    root.style.removeProperty('--gg-code-font-size')
    root.style.removeProperty('--gg-code-line-height')
    return
  }
  root.style.setProperty('--gg-code-font-size', `${size}px`)
  root.style.setProperty('--gg-code-line-height', `${Math.round(size * 1.5)}px`)
}

function renderFollowButton(): void {
  els.followToggleBtn.classList.toggle('active', state.followWorkspace)
  els.followToggleBtn.title = state.followWorkspace ? t('follow.onTitle') : t('follow.offTitle')
}

/* ===========================
   Repo Picker & SSH Hosts
   =========================== */

function renderSshHostSelect(): void {
  const prev = els.repoAddHost.value
  els.repoAddHost.innerHTML = ''

  const localOpt = document.createElement('option')
  localOpt.value = ''
  localOpt.textContent = t('host.local')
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
    els.repoPickerName.textContent = state.repos.length === 0 ? t('repo.noneFound') : t('repo.select')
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

  els.repoPickerBranch.textContent = repoBranchLabel(repo)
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
    hostPill.title = repo.error
      ? t('repo.sshOffline', { error: repoErrorText(repo) })
      : t('repo.sshServer', { host: repo.sshHost })
    top.appendChild(hostPill)
  }

  const nameEl = document.createElement('span')
  nameEl.className = 'repo-item-name'
  nameEl.textContent = repo.name
  top.appendChild(nameEl)

  const branchEl = document.createElement('span')
  branchEl.className = 'repo-item-branch'
  branchEl.textContent = repoBranchLabel(repo)
  top.appendChild(branchEl)

  const pathEl = document.createElement('div')
  pathEl.className = 'repo-item-path'
  pathEl.textContent = repo.error ? `${repo.path} · ${repoErrorText(repo)}` : repo.path

  main.appendChild(top)
  main.appendChild(pathEl)

  const badges = document.createElement('div')
  badges.className = 'repo-item-badges'

  const dirtyTotal = repo.stagedCount + repo.unstagedCount + repo.untrackedCount
  if (dirtyTotal > 0) {
    const dirty = document.createElement('span')
    dirty.className = 'repo-dirty-pill'
    dirty.textContent = `${dirtyTotal}`
    dirty.title = t('repo.dirtyTitle', {
      staged: repo.stagedCount,
      unstaged: repo.unstagedCount,
      untracked: repo.untrackedCount
    })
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
  pinBtn.title = repo.isPinned ? t('repo.unpin') : t('repo.pin')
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
    rmBtn.title = t('repo.removeCustom')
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
    els.repoList.innerHTML = `<div class="empty-state">${emptyStateHtml(
      null,
      state.repos.length === 0 ? 'repo.emptyNone' : 'repo.emptyNoMatch'
    )}</div>`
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
      lbl.textContent = t('repo.groupSsh', { count: sshRepos.length })
      frag.appendChild(lbl)
    }
    for (const r of sshRepos) frag.appendChild(renderRepoItem(r))
  }

  if (localRepos.length > 0) {
    if (showGroups) {
      const lbl = document.createElement('div')
      lbl.className = 'repo-group-label'
      lbl.textContent = t('repo.groupLocal', { count: localRepos.length })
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
      host ? th('suggest.loadingHost', { host }) : th('suggest.loading')
    }</div>`
    return
  }

  if (suggestError) {
    els.repoSuggestList.innerHTML = `<div class="suggest-empty">${escapeHtml(suggestError)}</div>`
    return
  }

  if (suggestEntries.length === 0) {
    els.repoSuggestList.innerHTML = `<div class="suggest-empty">${th('suggest.empty')}</div>`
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
      quickAdd.textContent = t('action.add')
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
      arrow.textContent = t('suggest.enter')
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
      suggestError =
        res.errorCode === 'ssh-unreachable' && sshHost
          ? t('error.sshHostUnreachable', { host: sshHost })
          : (res.error ?? null)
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
  allOpt.textContent = t('branch.all')
  els.branchSelect.appendChild(allOpt)

  const headOpt = document.createElement('option')
  headOpt.value = 'HEAD'
  headOpt.textContent = t('branch.currentHead')
  els.branchSelect.appendChild(headOpt)

  const locals = branches.filter((b) => b.kind === 'branch')
  const remotes = branches.filter((b) => b.kind === 'remote')

  if (locals.length > 0) {
    const grp = document.createElement('optgroup')
    grp.label = t('branch.local')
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
    grp.label = t('branch.remote')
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
      wtOpt.textContent = t('compare.workingTree')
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
  els.pinBannerText.textContent = t('pin.banner', { hash: short })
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
        repo?.sshHost ? th('graph.loadingSsh', { host: repo.sshHost }) : th('graph.loading')
      }</div>`
    } else if (state.logError) {
      els.graphEmpty.innerHTML = `${emptyStateHtml('graph.loadFailed', null)}<div class="empty-sub">${escapeHtml(
        state.logError
      )}</div>`
    } else {
      els.graphEmpty.innerHTML = emptyStateHtml('graph.noRepoTitle', 'graph.noRepoSub')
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
      ? emptyStateHtml('graph.noMatchTitle', 'graph.noMatchSub')
      : emptyStateHtml('graph.noCommitsTitle', 'graph.noCommitsSub')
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
      if (log.workingTree.stagedCount > 0) parts.push(`${t('wt.staged')} ${log.workingTree.stagedCount}`)
      if (log.workingTree.unstagedCount > 0) parts.push(`${t('wt.unstaged')} ${log.workingTree.unstagedCount}`)
      if (log.workingTree.untrackedCount > 0) parts.push(`${t('wt.untracked')} ${log.workingTree.untrackedCount}`)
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
      subject.textContent = commit.subject || t('commit.noMessage')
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
      pinBtn.textContent = state.pinnedBaseHash === commit.hash ? t('pin.unset') : t('pin.set')
      pinBtn.title = t('pin.setTitle')
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        if (state.pinnedBaseHash === commit.hash) {
          state.pinnedBaseHash = null
        } else {
          state.pinnedBaseHash = commit.hash
          showToast(t('pin.setToast', { hash: commit.shortHash }))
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
          showToast(t('pin.setToast', { hash: commit.shortHash }))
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
  els.graphMoreBtn.textContent = state.loadingMore ? t('common.loading') : t('graph.loadMore')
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
    els.detailTitle.textContent = d.subject || t('commit.noMessage')
    els.detailTitle.title = d.subject

    els.detailSubtitle.innerHTML = ''
    const shaBtn = document.createElement('button')
    shaBtn.type = 'button'
    shaBtn.className = 'sha-chip'
    shaBtn.textContent = d.shortHash
    shaBtn.title = t('commit.copyShaTitle', { hash: d.hash })
    shaBtn.addEventListener('click', () => {
      void copyText(d.hash, t('commit.shaCopied', { hash: d.shortHash }))
    })
    els.detailSubtitle.appendChild(shaBtn)

    const authorSpan = document.createElement('span')
    authorSpan.textContent = `${d.authorName} · ${formatDateTime(d.authorDate)}`
    els.detailSubtitle.appendChild(authorSpan)

    if (d.parents.length > 0) {
      const parentLabel = document.createElement('span')
      parentLabel.textContent = t('commit.parents')
      els.detailSubtitle.appendChild(parentLabel)
      for (const p of d.parents) {
        const pBtn = document.createElement('button')
        pBtn.type = 'button'
        pBtn.className = 'sha-chip'
        pBtn.textContent = p.slice(0, 7)
        pBtn.title = t('commit.gotoParent', { hash: p })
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
    els.detailTitle.textContent = t('wt.title', { count: total })
    els.detailSubtitle.innerHTML = ''
    const sub = document.createElement('span')
    sub.textContent = t('wt.subtitle', {
      branch: state.logData.currentBranch,
      staged: wt.stagedCount,
      unstaged: wt.unstagedCount,
      untracked: wt.untrackedCount
    })
    els.detailSubtitle.appendChild(sub)
    els.detailCommitBody.classList.add('hidden')

    for (const btn of Array.from(els.wtTabs.querySelectorAll<HTMLButtonElement>('.wt-tab'))) {
      const key = btn.dataset.wt as WorkingTreeFilter
      btn.classList.toggle('active', key === state.wtFilter)
      if (key === 'all') btn.textContent = `${t('wt.all')} (${total})`
      if (key === 'staged') btn.textContent = `${t('wt.staged')} (${wt.stagedCount})`
      if (key === 'unstaged') btn.textContent = `${t('wt.unstaged')} (${wt.unstagedCount})`
      if (key === 'untracked') btn.textContent = `${t('wt.untracked')} (${wt.untrackedCount})`
    }
  } else if (state.detailMode === 'compare' && state.compareSummary) {
    const c = state.compareSummary
    els.detailTitle.textContent = t('compare.title', {
      range: `${c.baseLabel} ${c.threeDot ? '...' : '..'} ${c.targetLabel}`
    })
    els.detailSubtitle.innerHTML = ''
    const info = document.createElement('span')
    info.textContent = tn('compare.filesChanged', c.files.length, {
      additions: c.totalAdditions,
      deletions: c.totalDeletions
    })
    els.detailSubtitle.appendChild(info)

    if (c.targetRef !== '__WORKING__') {
      const swapBtn = document.createElement('button')
      swapBtn.type = 'button'
      swapBtn.className = 'sha-chip'
      swapBtn.textContent = t('compare.reverse')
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

  els.filesCount.textContent = tn('files.count', visibleFiles.length)
  let totalAdd = 0
  let totalDel = 0
  for (const f of files) {
    totalAdd += f.additions
    totalDel += f.deletions
  }
  els.filesStats.innerHTML = `<span class="stat-add">+${totalAdd}</span><span class="stat-del">-${totalDel}</span>`
  els.filesFilterWrap.classList.toggle('hidden', files.length <= 5)

  if (visibleFiles.length === 0) {
    els.filesList.innerHTML = `<div class="empty-state">${emptyStateHtml(null, 'files.empty')}</div>`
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
      tag.textContent =
        f.section === 'staged'
          ? t('file.tagStaged')
          : f.section === 'unstaged'
            ? t('file.tagUnstaged')
            : t('file.tagNew')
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
    els.diffCodeContainer.innerHTML = `<div class="empty-state">${emptyStateHtml(null, 'diff.selectFile')}</div>`
    return
  }

  els.diffFileBar.classList.remove('hidden')
  els.diffFilePath.textContent = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
  els.diffFilePath.title = els.diffFilePath.textContent

  const canOpen = Boolean(repo?.workspaceId && file.status !== 'D')
  els.openInOrcaBtn.classList.toggle('hidden', !canOpen)

  els.diffTruncatedBanner.classList.toggle('hidden', !state.diffTruncated)

  if (state.loadingDiff) {
    els.diffCodeContainer.innerHTML = `<div class="empty-state">${emptyStateHtml(null, 'diff.loading')}</div>`
    return
  }

  if (state.diffParsed.length === 0) {
    if (file.binary) {
      els.diffCodeContainer.innerHTML = `<div class="empty-state">${emptyStateHtml(
        'diff.binaryTitle',
        'diff.binaryNoPreview'
      )}</div>`
    } else if (file.status === 'R') {
      els.diffCodeContainer.innerHTML = `<div class="empty-state">${emptyStateHtml(
        'diff.renameTitle',
        'diff.renameSub'
      )}</div>`
    } else {
      els.diffCodeContainer.innerHTML = `<div class="empty-state">${emptyStateHtml(null, 'diff.noTextDiff')}</div>`
    }
    return
  }

  const parsedFile = state.diffParsed[0]
  if (parsedFile.isBinary) {
    els.diffCodeContainer.innerHTML = `<div class="empty-state">${emptyStateHtml(
      'diff.binaryTitle',
      'diff.binaryChanged'
    )}</div>`
    return
  }

  if (parsedFile.hunks.length === 0) {
    els.diffCodeContainer.innerHTML = `<div class="empty-state">${emptyStateHtml(null, 'diff.noLineDiff')}</div>`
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

/** Why the refresh icon is spinning; it stops once none of these is left. */
const busy = { repoLoads: 0, log: false, discovery: false }
let discoveryTimer: number | null = null
/** After a cached list that lacked the focused workspace's repo: follow it once discovery is in. */
let followAfterDiscovery = false
/**
 * Counts the attempts to follow the focused workspace. Only the newest may move the selection:
 * an answer to an older request describes an older focus, and must not pull the panel back.
 */
let followEpoch = 0

/** The settings a commit log is loaded with; a log loaded under another key is out of date. */
function logSettingsKey(): string {
  return `${state.settings?.maxCommits ?? ''}|${state.includeRemotes}`
}

function renderBusy(): void {
  els.refreshBtn.classList.toggle('spinning', busy.repoLoads > 0 || busy.log || busy.discovery)
}

/** Spins while the worker's background discovery runs; gives up if it never reports back. */
function setDiscoveryBusy(on: boolean): void {
  if (discoveryTimer !== null) window.clearTimeout(discoveryTimer)
  discoveryTimer = on ? window.setTimeout(() => setDiscoveryBusy(false), 45_000) : null
  busy.discovery = on
  renderBusy()
}

interface LoadReposOptions {
  preserveSelection?: boolean
  preferActiveWorkspace?: boolean
  /** Discover from scratch (the default); false shares a discovery that is already running */
  forceRefresh?: boolean
  /** Show the worker's cached list now; `repos.updated` (`discovered`) follows when it was old */
  allowStale?: boolean
  /** With `allowStale`: never start a discovery for this request (the answer to `discovered`) */
  cacheOnly?: boolean
  /** Leave the open repo's commit log as it is when the selection does not change */
  keepLog?: boolean
}

async function loadRepos(options: LoadReposOptions = {}, retryCount = 0): Promise<void> {
  const preserveSelection = options.preserveSelection ?? true
  const preferActiveWorkspace = options.preferActiveWorkspace ?? state.followWorkspace
  const epoch = preferActiveWorkspace ? ++followEpoch : followEpoch
  busy.repoLoads += 1
  renderBusy()

  // A full discovery can take seconds, and the open repo's log does not depend on it: reload the
  // log now instead of after the list comes back.
  let earlyLogRepoId: string | null = null
  const earlyLogSettings = logSettingsKey()
  if (!options.allowStale && preserveSelection && retryCount === 0 && getSelectedRepo()) {
    earlyLogRepoId = state.selectedRepoId
    void loadLog(false)
  }

  try {
    const res = await orca.plugin.request(
      'repos.list',
      options.allowStale
        ? { stale: true, revalidate: !options.cacheOnly }
        : { refresh: options.forceRefresh ?? true }
    )
    if (res.stale) {
      setDiscoveryBusy(true)
    } else if (!options.allowStale || options.cacheOnly) {
      setDiscoveryBusy(false)
    }
    state.repos = res.repos
    state.sshHosts = res.sshHosts
    state.activeRepoId = res.activeRepoId
    state.activeFolderRepoIds = res.activeFolderRepoIds
    state.activeWorkspaceId = res.activeWorkspaceId
    state.settings = res.settings

    if (res.settings) {
      state.includeRemotes = res.settings.showRemoteBranches
      els.remoteCheckbox.checked = state.includeRemotes
      // Also how a changed `language` setting arrives: the worker posts `repos.updated`.
      applyLanguage(parseLanguageSetting(res.settings.language))
      setDiffFontSize(res.settings.diffFontSize)
    }
    reposLoaded = true

    const savedLastRaw = await orca.storage.get(STORAGE_LAST_REPO).catch(() => null)
    const savedLastId = typeof savedLastRaw === 'string' ? savedLastRaw : null

    // A newer follow (another request, or a workspace switch applied meanwhile) outranks this
    // answer: take its list, but leave the selection to the newer one.
    const newest = epoch === followEpoch
    const targetId = pickTargetRepoId({
      repos: res.repos,
      activeRepoId: res.activeRepoId,
      activeFolderRepoIds: res.activeFolderRepoIds,
      preferActiveWorkspace: preferActiveWorkspace && newest,
      preserveSelection: preserveSelection || !newest,
      savedLastId
    })

    // The cached list may predate the focused workspace: remember to follow it once discovery
    // reports back, instead of leaving the panel on another repo.
    if (res.stale) {
      followAfterDiscovery =
        preferActiveWorkspace &&
        !res.repos.some((r) => r.id === res.activeRepoId) &&
        !res.repos.some((r) => res.activeFolderRepoIds.includes(r.id))
    }

    const switchedRepo = targetId !== state.selectedRepoId
    renderSshHostSelect()

    if (targetId && switchedRepo) {
      await selectRepo(targetId)
    } else if (targetId) {
      state.selectedRepoId = targetId
      renderRepoHeader()
      if (!els.repoPopover.classList.contains('hidden')) renderRepoList()
      const logIsCurrent =
        // The early reload stands unless this list brought settings the log depends on.
        (earlyLogRepoId === targetId && earlyLogSettings === logSettingsKey()) ||
        (options.keepLog && (state.logData !== null || state.loadingLog)) ||
        (options.allowStale && state.loadingLog)
      if (!logIsCurrent) await loadLog(false)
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
    showToast(t('error.loadRepos', { message: msg }))
  } finally {
    busy.repoLoads -= 1
    renderBusy()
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
    els.repoAddError.textContent = t('repo.addPrompt')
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
        ? t('repo.addedSsh', { host: res.repo.sshHost, name: res.repo.name })
        : t('repo.added', { name: res.repo.name })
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
    showToast(t('repo.removed'))
  } catch (err) {
    showToast(t('error.remove', { message: errorMessage(err) }))
  }
}

async function togglePinRepo(repoId: string): Promise<void> {
  try {
    const res = await orca.plugin.request('repos.togglePin', { repoId })
    state.repos = res.repos
    renderRepoList()
  } catch (err) {
    showToast(t('error.operation', { message: errorMessage(err) }))
  }
}

async function loadLog(append: boolean): Promise<void> {
  const repo = getSelectedRepo()
  if (!repo) return

  const seq = ++logRequestSeq
  if (append) {
    state.loadingMore = true
    els.graphMoreBtn.disabled = true
    els.graphMoreBtn.textContent = t('common.loading')
  } else {
    state.loadingLog = true
    state.logError = null
    busy.log = true
    renderBusy()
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
    showToast(t('error.loadLog', { message: msg }))
  } finally {
    if (seq === logRequestSeq) {
      state.loadingLog = false
      state.loadingMore = false
      busy.log = false
      renderBusy()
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
    showToast(t('error.commitDetails', { message: errorMessage(err) }))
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
    showToast(t('error.compare', { message: errorMessage(err) }))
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
    showToast(t('error.loadDiff', { message: errorMessage(err) }))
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
    showToast(t('error.copy'))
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

type FilesSplit = 'width' | 'height'

/** The smallest the file list and the diff may get: beside each other, and stacked. */
const FILES_SPLIT_LIMITS: Record<FilesSplit, { files: number; diff: number; storage: string }> = {
  width: { files: 72, diff: 110, storage: STORAGE_FILES_WIDTH },
  height: { files: 56, diff: 90, storage: STORAGE_FILES_HEIGHT }
}

/**
 * The file list's size as a share of the detail area, so it scales with the sidebar. Beside the
 * diff that is its width, stacked above it (narrow sidebar) its height; each is kept separately,
 * and the stylesheet's default stands until the person drags.
 */
function applyFilesSplit(split: FilesSplit, share: number): void {
  const percent = `${(Math.max(0.05, Math.min(0.9, share)) * 100).toFixed(2)}%`
  const style = els.detailBody.style
  if (split === 'width') {
    style.setProperty('--gg-files-width', percent)
    style.setProperty('--gg-files-min-width', `${FILES_SPLIT_LIMITS.width.files}px`)
    style.setProperty('--gg-files-max-width', `calc(100% - ${FILES_SPLIT_LIMITS.width.diff}px)`)
  } else {
    style.setProperty('--gg-files-height', percent)
  }
}

/** Dragging the handle between the file list and the diff resizes the two; the split is kept. */
function setupFilesResizer(): void {
  let dragging: FilesSplit | null = null
  let startPos = 0
  let startSize = 0
  let share: number | null = null

  els.filesResizer.addEventListener('pointerdown', (e) => {
    // Stacked when the sidebar is narrow (see the stylesheet), beside each other otherwise.
    dragging = getComputedStyle(els.detailBody).flexDirection === 'column' ? 'height' : 'width'
    const rect = els.filesPane.getBoundingClientRect()
    startPos = dragging === 'height' ? e.clientY : e.clientX
    startSize = dragging === 'height' ? rect.height : rect.width
    share = null
    els.filesResizer.setPointerCapture(e.pointerId)
    els.filesResizer.classList.add('dragging')
    document.body.style.cursor = dragging === 'height' ? 'row-resize' : 'col-resize'
    e.preventDefault()
  })

  els.filesResizer.addEventListener('pointermove', (e) => {
    if (!dragging) return
    const body = els.detailBody.getBoundingClientRect()
    const total = dragging === 'height' ? body.height : body.width
    if (total <= 0) return
    const limits = FILES_SPLIT_LIMITS[dragging]
    const moved = (dragging === 'height' ? e.clientY : e.clientX) - startPos
    const size = Math.max(limits.files, Math.min(total - limits.diff, startSize + moved))
    share = size / total
    applyFilesSplit(dragging, share)
  })

  const endDrag = (): void => {
    if (!dragging) return
    const split = dragging
    dragging = null
    els.filesResizer.classList.remove('dragging')
    document.body.style.cursor = ''
    if (share !== null) {
      void orca.storage.set(FILES_SPLIT_LIMITS[split].storage, share).catch(() => {})
    }
  }

  els.filesResizer.addEventListener('pointerup', endDrag)
  els.filesResizer.addEventListener('pointercancel', endDrag)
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
      showToast(t('follow.onToast'))
      void loadRepos({ preserveSelection: false, preferActiveWorkspace: true, allowStale: true })
    } else {
      showToast(t('follow.offToast'))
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
      showToast(t('compare.workingTargetOnly'))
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
      showToast(t('compare.pickTwo'))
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
      showToast(t('diff.nothingToCopy'))
      return
    }
    void copyText(state.diffRaw, t('diff.copied'))
  })

  els.maximizeDiffBtn.addEventListener('click', () => {
    state.diffMaximized = !state.diffMaximized
    els.workspaceSplit.classList.toggle('diff-maximized', state.diffMaximized)
    els.maximizeDiffBtn.textContent = state.diffMaximized ? '⤡' : '⤢'
    els.maximizeDiffBtn.title = state.diffMaximized ? t('diff.restore') : t('diff.maximize')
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
        showToast(res.reason || t('file.openFailed'))
      }
    } catch (err) {
      showToast(t('error.openFile', { message: errorMessage(err) }))
    }
  })

  // Worker notifications (including instant workspace switch!)
  orca.plugin.on('repos.updated', (payload) => {
    if (payload.reason === 'discovered') {
      // The discovery behind a cached list finished: take the new list, keep what is on screen.
      const follow = followAfterDiscovery && state.followWorkspace
      followAfterDiscovery = false
      void loadRepos({
        preserveSelection: true,
        preferActiveWorkspace: follow,
        allowStale: true,
        cacheOnly: true,
        keepLog: true
      })
      return
    }
    if (payload.reason === 'workspace-changed') {
      if (!state.followWorkspace) return
      // Fast-path: if worker already knows the exact repo for the new conversation and we have it loaded, switch instantly!
      if (payload.activeRepoId && state.repos.some((r) => r.id === payload.activeRepoId)) {
        state.activeRepoId = payload.activeRepoId
        state.activeWorkspaceId = payload.activeWorkspaceId
        followEpoch += 1
        if (state.selectedRepoId !== payload.activeRepoId) {
          void selectRepo(payload.activeRepoId)
        }
        return
      }
      // Folder workspace or newly created workspace -> sync repos & switch
      void loadRepos({
        preserveSelection: false,
        preferActiveWorkspace: true,
        allowStale: true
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
      allowStale: true
    })
  })

  orca.on('editor.typography.changed', (typo) => {
    applyTypography(typo)
  })

  setupResizer()
  setupFilesResizer()
}

/* ===========================
   Bootstrap
   =========================== */

async function init(): Promise<void> {
  // Before the first await, so the static text never shows in the wrong language.
  applyLanguage('auto')
  bindEvents()

  try {
    const settings = (await orca.settings.get()) as Record<string, unknown> | null
    applyLanguage(parseLanguageSetting(settings?.language))
    setDiffFontSize(settings?.diffFontSize)
  } catch {
    // Optional: stay on Orca's language
  }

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

    for (const split of ['width', 'height'] as const) {
      const saved = await orca.storage.get(FILES_SPLIT_LIMITS[split].storage)
      if (typeof saved === 'number' && saved > 0 && saved < 1) applyFilesSplit(split, saved)
    }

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

  // The worker answers from its last discovery when it has one, so the graph shows at once;
  // it then discovers again in the background and posts `repos.updated` (`discovered`).
  await loadRepos({
    preserveSelection: false,
    preferActiveWorkspace: state.followWorkspace,
    allowStale: true
  })
}

void init()
