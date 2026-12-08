/**
 * Panel UI strings.
 *
 * `zh-CN` is the source table: its keys define `MessageKey`, and every other table must provide
 * the same keys (enforced by the `Record<MessageKey, string>` type). To add a language, add a
 * table here, add its tag to `Locale` and `TABLES`, teach `resolveLocale` its BCP-47 prefix, and
 * add it to the `language` setting's `enum` in `orca-plugin.json`.
 *
 * Placeholders are written `{name}`. Countable strings come in `.one` / `.other` pairs and are
 * read with `tn()`.
 */

const zhCN = {
  'common.loading': '加载中…',
  'action.add': '添加',
  'action.close': '关闭',
  'action.cancel': '取消',

  'host.local': '本机',

  'repo.switch': '切换仓库',
  'repo.loading': '加载仓库中…',
  'repo.select': '选择仓库',
  'repo.noneFound': '未发现 Git 仓库 (点击添加)',
  'repo.filterPlaceholder': '搜索仓库名称、SSH 主机或路径…',
  'repo.hostSelectTitle': '选择主机（本机或 SSH 服务器）',
  'repo.addPlaceholder': '输入或选择目录路径（支持 Tab 补全）…',
  'repo.offline': '离线',
  'repo.sshOffline': 'SSH 离线: {error}',
  'repo.sshServer': 'SSH 服务器: {host}',
  'repo.dirtyTitle': '已暂存 {staged} / 未暂存 {unstaged} / 未跟踪 {untracked}',
  'repo.pin': '置顶此仓库',
  'repo.unpin': '取消置顶',
  'repo.removeCustom': '移除自定义仓库',
  'repo.emptyNone': '暂未检测到 Git 仓库，请在下方选择本机或 SSH 服务器并输入仓库路径添加。',
  'repo.emptyNoMatch': '没有匹配的仓库',
  'repo.groupSsh': 'SSH 服务器仓库 ({count})',
  'repo.groupLocal': '本机仓库 ({count})',
  'repo.addPrompt': '请先输入或从下方提示中选择一个 Git 仓库目录',
  'repo.added': '已添加仓库: {name}',
  'repo.addedSsh': '已添加 SSH 仓库: {host} / {name}',
  'repo.removed': '已移除自定义仓库',

  'suggest.up': '↑ 上一级',
  'suggest.upTitle': '返回上一级目录',
  'suggest.loading': '正在读取目录…',
  'suggest.loadingHost': '正在读取 {host} 目录…',
  'suggest.empty': '当前路径下无匹配子目录',
  'suggest.enter': '进入',

  'follow.label': '跟随',
  'follow.title': '跟随当前 Orca 对话 / 工作区自动切换仓库',
  'follow.onTitle': '已开启自动跟随：切换 Orca 对话/工作区时自动切换仓库（点击关闭）',
  'follow.offTitle': '已关闭自动跟随（点击开启并同步到当前工作区）',
  'follow.onToast': '已开启自动跟随当前对话工作区',
  'follow.offToast': '已关闭自动跟随（手动切换仓库）',

  'refresh.title': '刷新仓库与提交记录',

  'branch.filterTitle': '筛选分支',
  'branch.all': '全部分支',
  'branch.currentHead': '当前 HEAD',
  'branch.local': '本地分支',
  'branch.remote': '远程分支',

  'search.placeholder': '搜索提交信息 / 作者 / SHA…',
  'search.clear': '清除搜索',

  'remote.label': '远程',
  'remote.title': '是否包含远程分支',

  'compare.label': '对比',
  'compare.toggleTitle': '对比任意分支或提交',
  'compare.baseTitle': '基准 Ref (Base)',
  'compare.targetTitle': '目标 Ref (Target)',
  'compare.swapTitle': '交换对比方向',
  'compare.threeDot': '三点 (...)',
  'compare.threeDotTitle': '使用三点对比 (merge-base...target)',
  'compare.run': '查看 Diff',
  'compare.workingTree': 'Working Tree (工作区)',
  'compare.title': '对比: {range}',
  'compare.filesChanged.one': '{count} 个变更文件 (+{additions} / -{deletions})',
  'compare.filesChanged.other': '{count} 个变更文件 (+{additions} / -{deletions})',
  'compare.reverse': '⇄ 反转方向',
  'compare.workingTargetOnly': 'Working Tree 只能作为目标 (Target)',
  'compare.pickTwo': '请选择两个不同的分支或提交',

  'pin.banner': '对比基准: {hash} — 点击任意其他提交即可查看双点 Diff',
  'pin.set': '对比',
  'pin.unset': '取消基准',
  'pin.setTitle': '设为对比基准，然后点击另一提交查看 Diff',
  'pin.setToast': '已设为对比基准 {hash}，请点击目标提交',

  'graph.loadMore': '加载更多提交',
  'graph.loading': '正在加载提交历史…',
  'graph.loadingSsh': '正在通过 SSH ({host}) 加载提交历史…',
  'graph.loadFailed': '加载 Git 历史失败',
  'graph.noRepoTitle': '未选择 Git 仓库',
  'graph.noRepoSub': '请点击左上角选择或添加本地 / SSH 仓库',
  'graph.noMatchTitle': '没有匹配的提交',
  'graph.noMatchSub': '尝试调整搜索关键字或切换分支筛选',
  'graph.noCommitsTitle': '此仓库暂无提交记录',
  'graph.noCommitsSub': '当前为初始空仓库，且工作区没有改动',

  'resizer.title': '拖动调整高度',
  'resizer.splitTitle': '拖动调整大小',

  'detail.emptyTitle': '选择一个提交或未提交变更',
  'detail.emptySub': '点击上方提交查看改动与 Diff；按住 Cmd/Ctrl 点击两个提交可直接对比',

  'commit.noMessage': '(无提交说明)',
  'commit.copyShaTitle': '点击复制完整 SHA: {hash}',
  'commit.shaCopied': '已复制 SHA {hash}',
  'commit.parents': '父提交:',
  'commit.gotoParent': '跳转到父提交 {hash}',

  'wt.all': '全部',
  'wt.staged': '已暂存',
  'wt.unstaged': '未暂存',
  'wt.untracked': '未跟踪',
  'wt.title': '未提交变更 ({count} 项)',
  'wt.subtitle': '分支 {branch} · 已暂存 {staged} / 未暂存 {unstaged} / 未跟踪 {untracked}',

  'files.count.one': '{count} 个文件',
  'files.count.other': '{count} 个文件',
  'files.filterPlaceholder': '筛选文件…',
  'files.empty': '无变更文件',

  'file.tagStaged': '暂存',
  'file.tagUnstaged': '未暂存',
  'file.tagNew': '新建',
  'file.open': '打开文件',
  'file.openTitle': '在 Orca 编辑器中打开此文件',
  'file.openFailed': '无法在 Orca 中打开此文件',

  'diff.modeLabel': 'Diff 视图模式',
  'diff.copyTitle': '复制当前文件 Diff',
  'diff.maximizeToggle': '展开 / 恢复 Diff 视图',
  'diff.maximize': '展开 Diff 视图',
  'diff.restore': '恢复分屏视图',
  'diff.truncated': 'Diff 内容过大，已截断至前 650 KB 以保持流畅渲染。',
  'diff.selectFile': '从左侧选择一个文件查看 Diff',
  'diff.loading': '正在加载 Diff…',
  'diff.binaryTitle': '二进制文件',
  'diff.binaryNoPreview': '暂不支持文本 Diff 预览',
  'diff.binaryChanged': '二进制内容已变更',
  'diff.renameTitle': '纯重命名文件',
  'diff.renameSub': '文件内容无变化',
  'diff.noTextDiff': '无文本差异（可能是空文件、权限变动或子模块指针变更）',
  'diff.noLineDiff': '无文本行差异',
  'diff.nothingToCopy': '当前没有可复制的 Diff 内容',
  'diff.copied': '已复制 Diff 补丁到剪贴板',

  'error.loadRepos': '加载仓库失败: {message}',
  'error.remove': '移除失败: {message}',
  'error.operation': '操作失败: {message}',
  'error.loadLog': '加载 Git 日志失败: {message}',
  'error.commitDetails': '读取提交详情失败: {message}',
  'error.compare': '对比失败: {message}',
  'error.loadDiff': '加载 Diff 失败: {message}',
  'error.copy': '复制失败（剪贴板不可用）',
  'error.openFile': '打开文件失败: {message}',
  'error.sshFailed': 'SSH 连接失败',
  'error.sshHostUnreachable': '无法连接 SSH 主机 {host}'
}

export type MessageKey = keyof typeof zhCN

const en: Record<MessageKey, string> = {
  'common.loading': 'Loading…',
  'action.add': 'Add',
  'action.close': 'Close',
  'action.cancel': 'Cancel',

  'host.local': 'Local',

  'repo.switch': 'Switch repository',
  'repo.loading': 'Loading repositories…',
  'repo.select': 'Select repository',
  'repo.noneFound': 'No Git repositories found (click to add)',
  'repo.filterPlaceholder': 'Search by repository name, SSH host or path…',
  'repo.hostSelectTitle': 'Choose a host (this machine or an SSH server)',
  'repo.addPlaceholder': 'Type or pick a directory path (Tab to complete)…',
  'repo.offline': 'Offline',
  'repo.sshOffline': 'SSH offline: {error}',
  'repo.sshServer': 'SSH server: {host}',
  'repo.dirtyTitle': 'Staged {staged} / Unstaged {unstaged} / Untracked {untracked}',
  'repo.pin': 'Pin this repository',
  'repo.unpin': 'Unpin',
  'repo.removeCustom': 'Remove custom repository',
  'repo.emptyNone':
    'No Git repositories detected yet. Choose this machine or an SSH server below and enter a repository path to add one.',
  'repo.emptyNoMatch': 'No matching repositories',
  'repo.groupSsh': 'SSH repositories ({count})',
  'repo.groupLocal': 'Local repositories ({count})',
  'repo.addPrompt': 'Enter a Git repository directory, or pick one from the suggestions below',
  'repo.added': 'Added repository: {name}',
  'repo.addedSsh': 'Added SSH repository: {host} / {name}',
  'repo.removed': 'Custom repository removed',

  'suggest.up': '↑ Up',
  'suggest.upTitle': 'Go to the parent directory',
  'suggest.loading': 'Reading directories…',
  'suggest.loadingHost': 'Reading directories on {host}…',
  'suggest.empty': 'No matching subdirectories in this path',
  'suggest.enter': 'Open',

  'follow.label': 'Follow',
  'follow.title': 'Follow the active Orca conversation / workspace and switch repositories automatically',
  'follow.onTitle':
    'Auto-follow is on: the repository switches when you switch Orca conversations or workspaces (click to turn off)',
  'follow.offTitle': 'Auto-follow is off (click to turn on and sync to the current workspace)',
  'follow.onToast': 'Auto-follow is on for the active conversation workspace',
  'follow.offToast': 'Auto-follow is off (switch repositories manually)',

  'refresh.title': 'Refresh repositories and commits',

  'branch.filterTitle': 'Filter by branch',
  'branch.all': 'All branches',
  'branch.currentHead': 'Current HEAD',
  'branch.local': 'Local branches',
  'branch.remote': 'Remote branches',

  'search.placeholder': 'Search message / author / SHA…',
  'search.clear': 'Clear search',

  'remote.label': 'Remotes',
  'remote.title': 'Include remote branches',

  'compare.label': 'Compare',
  'compare.toggleTitle': 'Compare any two branches or commits',
  'compare.baseTitle': 'Base ref',
  'compare.targetTitle': 'Target ref',
  'compare.swapTitle': 'Swap the comparison direction',
  'compare.threeDot': 'Three-dot (...)',
  'compare.threeDotTitle': 'Use a three-dot comparison (merge-base...target)',
  'compare.run': 'View diff',
  'compare.workingTree': 'Working Tree',
  'compare.title': 'Compare: {range}',
  'compare.filesChanged.one': '{count} changed file (+{additions} / -{deletions})',
  'compare.filesChanged.other': '{count} changed files (+{additions} / -{deletions})',
  'compare.reverse': '⇄ Swap direction',
  'compare.workingTargetOnly': 'Working Tree can only be used as the target',
  'compare.pickTwo': 'Choose two different branches or commits',

  'pin.banner': 'Compare base: {hash} — click any other commit to view the two-dot diff',
  'pin.set': 'Compare',
  'pin.unset': 'Unset base',
  'pin.setTitle': 'Set as the compare base, then click another commit to view the diff',
  'pin.setToast': 'Compare base set to {hash}; now click the target commit',

  'graph.loadMore': 'Load more commits',
  'graph.loading': 'Loading commit history…',
  'graph.loadingSsh': 'Loading commit history over SSH ({host})…',
  'graph.loadFailed': 'Failed to load Git history',
  'graph.noRepoTitle': 'No Git repository selected',
  'graph.noRepoSub': 'Use the picker at the top left to select or add a local / SSH repository',
  'graph.noMatchTitle': 'No matching commits',
  'graph.noMatchSub': 'Try a different search term or branch filter',
  'graph.noCommitsTitle': 'This repository has no commits yet',
  'graph.noCommitsSub': 'It is a new, empty repository and the working tree has no changes',

  'resizer.title': 'Drag to resize',
  'resizer.splitTitle': 'Drag to resize',

  'detail.emptyTitle': 'Select a commit or the uncommitted changes',
  'detail.emptySub':
    'Click a commit above to see its changes and diff; Cmd/Ctrl-click two commits to compare them directly',

  'commit.noMessage': '(no commit message)',
  'commit.copyShaTitle': 'Click to copy the full SHA: {hash}',
  'commit.shaCopied': 'Copied SHA {hash}',
  'commit.parents': 'Parents:',
  'commit.gotoParent': 'Go to parent commit {hash}',

  'wt.all': 'All',
  'wt.staged': 'Staged',
  'wt.unstaged': 'Unstaged',
  'wt.untracked': 'Untracked',
  'wt.title': 'Uncommitted changes ({count})',
  'wt.subtitle': 'Branch {branch} · Staged {staged} / Unstaged {unstaged} / Untracked {untracked}',

  'files.count.one': '{count} file',
  'files.count.other': '{count} files',
  'files.filterPlaceholder': 'Filter files…',
  'files.empty': 'No changed files',

  'file.tagStaged': 'Staged',
  'file.tagUnstaged': 'Unstaged',
  'file.tagNew': 'New',
  'file.open': 'Open file',
  'file.openTitle': 'Open this file in the Orca editor',
  'file.openFailed': 'This file cannot be opened in Orca',

  'diff.modeLabel': 'Diff view mode',
  'diff.copyTitle': 'Copy the diff of this file',
  'diff.maximizeToggle': 'Maximize / restore the diff view',
  'diff.maximize': 'Maximize the diff view',
  'diff.restore': 'Restore the split view',
  'diff.truncated':
    'This diff is too large; it was truncated to the first 650 KB to keep rendering smooth.',
  'diff.selectFile': 'Select a file on the left to view its diff',
  'diff.loading': 'Loading diff…',
  'diff.binaryTitle': 'Binary file',
  'diff.binaryNoPreview': 'Text diff preview is not available',
  'diff.binaryChanged': 'Binary content changed',
  'diff.renameTitle': 'Pure rename',
  'diff.renameSub': 'The file content is unchanged',
  'diff.noTextDiff':
    'No text differences (possibly an empty file, a mode change, or a submodule pointer update)',
  'diff.noLineDiff': 'No line differences',
  'diff.nothingToCopy': 'There is no diff to copy',
  'diff.copied': 'Diff patch copied to the clipboard',

  'error.loadRepos': 'Failed to load repositories: {message}',
  'error.remove': 'Remove failed: {message}',
  'error.operation': 'Operation failed: {message}',
  'error.loadLog': 'Failed to load the Git log: {message}',
  'error.commitDetails': 'Failed to read commit details: {message}',
  'error.compare': 'Compare failed: {message}',
  'error.loadDiff': 'Failed to load the diff: {message}',
  'error.copy': 'Copy failed (clipboard unavailable)',
  'error.openFile': 'Failed to open the file: {message}',
  'error.sshFailed': 'SSH connection failed',
  'error.sshHostUnreachable': 'Cannot connect to SSH host {host}'
}

export type Locale = 'en' | 'zh-CN'

/** The `language` plugin setting: follow Orca, or force one of the bundled languages. */
export type LanguageSetting = 'auto' | Locale

/** Base keys of the `.one` / `.other` pairs, for `tn()`. */
export type PluralKey = MessageKey extends infer K
  ? K extends `${infer Base}.other`
    ? Base
    : never
  : never

export type MessageParams = Record<string, string | number>

const TABLES: Record<Locale, Record<MessageKey, string>> = {
  en,
  'zh-CN': zhCN
}

export const SUPPORTED_LOCALES = Object.keys(TABLES) as Locale[]

export const FALLBACK_LOCALE: Locale = 'en'

let currentLocale: Locale = FALLBACK_LOCALE

/** Maps a BCP-47 tag (`zh`, `zh-CN`, `zh_Hans_CN`, `en-GB`, `de`…) to a bundled language. */
export function resolveLocale(tag: string | null | undefined): Locale {
  const lower = (tag ?? '').trim().toLowerCase().replace(/_/g, '-')
  // Traditional-script readers get the Simplified table rather than English: there is no
  // zh-Hant table yet, and it is the closer match.
  if (lower === 'zh' || lower.startsWith('zh-')) return 'zh-CN'
  return FALLBACK_LOCALE
}

/** Reads the `language` setting, treating anything unknown as `auto`. */
export function parseLanguageSetting(value: unknown): LanguageSetting {
  return typeof value === 'string' && (SUPPORTED_LOCALES as string[]).includes(value)
    ? (value as Locale)
    : 'auto'
}

/** The language to show: the setting when it names one, otherwise the one matching `hostTag`. */
export function pickLocale(setting: LanguageSetting, hostTag: string | null | undefined): Locale {
  return setting === 'auto' ? resolveLocale(hostTag) : setting
}

export function getLocale(): Locale {
  return currentLocale
}

/** Switches the active language; returns whether it changed. */
export function setLocale(locale: Locale): boolean {
  if (locale === currentLocale) return false
  currentLocale = locale
  return true
}

function format(template: string, params?: MessageParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  )
}

function lookup(key: string): string | undefined {
  const table: Record<string, string> = TABLES[currentLocale]
  const fallback: Record<string, string> = TABLES[FALLBACK_LOCALE]
  return table[key] ?? fallback[key]
}

/** The string for `key` in the active language, with `{name}` placeholders filled in. */
export function t(key: MessageKey, params?: MessageParams): string {
  return format(lookup(key) ?? key, params)
}

/** A countable string: `key.one` when `count` is 1, else `key.other`; `{count}` is filled in. */
export function tn(key: PluralKey, count: number, params?: MessageParams): string {
  const full = `${key}.${count === 1 ? 'one' : 'other'}`
  return format(lookup(full) ?? full, { count, ...params })
}

/** Attributes `translateDom` fills, and the attribute naming the message key for each. */
const DOM_ATTRIBUTES: ReadonlyArray<[source: string, target: string]> = [
  ['data-i18n-title', 'title'],
  ['data-i18n-placeholder', 'placeholder'],
  ['data-i18n-aria-label', 'aria-label']
]

/**
 * Translates static markup under `root`: `data-i18n` sets an element's text, and
 * `data-i18n-title` / `-placeholder` / `-aria-label` set that attribute. Unknown keys are left
 * as written.
 */
export function translateDom(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll('[data-i18n]'))) {
    const text = lookup(el.getAttribute('data-i18n') ?? '')
    if (text !== undefined) el.textContent = text
  }
  for (const [source, target] of DOM_ATTRIBUTES) {
    for (const el of Array.from(root.querySelectorAll(`[${source}]`))) {
      const text = lookup(el.getAttribute(source) ?? '')
      if (text !== undefined) el.setAttribute(target, text)
    }
  }
}

/** Every table, for tests. */
export const MESSAGES: Readonly<Record<Locale, Readonly<Record<MessageKey, string>>>> = TABLES
