import type { LanguageSetting } from './i18n'

export type RepoSource = 'orca-project' | 'orca-workspace' | 'scanned' | 'custom'

export interface RepoTarget {
  /** Unique identifier: `local:<path>` or `ssh:<sshHost>:<path>` */
  id: string
  path: string
  /** SSH host alias or user@host when remote; null when local */
  sshHost: string | null
}

export interface SshHostInfo {
  /** SSH alias or target name usable with `ssh <name>` */
  name: string
  /** Optional Orca hostId (`ssh:...` or `runtime:...`) */
  orcaHostId: string | null
  connected: boolean
  source: 'orca' | 'ssh-config'
}

export interface RepoSummary extends RepoTarget {
  name: string
  source: RepoSource
  workspaceId: string | null
  hostLabel: string
  branch: string
  headHash: string | null
  isDirty: boolean
  stagedCount: number
  unstagedCount: number
  untrackedCount: number
  ahead: number
  behind: number
  isCustom: boolean
  isPinned: boolean
  lastCommitTime: number | null
  /** Present if the remote host was unreachable during refresh */
  error?: string
  /** Set when `error` is the worker's generic fallback, not real output: the panel translates it */
  errorCode?: RemoteErrorCode
}

/** Why a remote call failed, when the worker has no better message than a generic one */
export type RemoteErrorCode = 'ssh-unreachable'

export interface PluginSettings {
  scanDirs: string
  autoScanFolderWorkspaces: boolean
  maxCommits: number
  defaultDiffMode: 'unified' | 'split'
  showRemoteBranches: boolean
  /** Panel language: `auto` follows Orca's UI language */
  language: LanguageSetting
  /** Diff font size in px (9 to 20); 0 follows Orca's editor font size */
  diffFontSize: number
}

export type RefKind = 'head' | 'branch' | 'remote' | 'tag'

export interface CommitRef {
  name: string
  kind: RefKind
  isHead?: boolean
}

export interface BranchRef {
  name: string
  fullName: string
  kind: 'branch' | 'remote'
  hash: string
  isHead: boolean
  upstream?: string | null
}

export interface CommitNode {
  hash: string
  shortHash: string
  parents: string[]
  authorName: string
  authorEmail: string
  authorDate: number
  subject: string
  refs: CommitRef[]
}

export type FileStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | '?'

export interface ChangedFile {
  path: string
  oldPath?: string
  status: FileStatus
  additions: number
  deletions: number
  binary: boolean
  section?: 'staged' | 'unstaged' | 'untracked'
}

export interface WorkingTreeSummary {
  stagedCount: number
  unstagedCount: number
  untrackedCount: number
  files: ChangedFile[]
}

export interface GitLogResult {
  repoPath: string
  sshHost: string | null
  headHash: string | null
  currentBranch: string
  branches: BranchRef[]
  tags: string[]
  commits: CommitNode[]
  hasMore: boolean
  workingTree: WorkingTreeSummary
}

export interface CommitDetailsResult {
  repoPath: string
  sshHost: string | null
  hash: string
  shortHash: string
  parents: string[]
  authorName: string
  authorEmail: string
  authorDate: number
  committerName: string
  committerDate: number
  subject: string
  body: string
  refs: CommitRef[]
  files: ChangedFile[]
  totalAdditions: number
  totalDeletions: number
}

export interface CompareSummaryResult {
  repoPath: string
  sshHost: string | null
  baseRef: string
  targetRef: string
  baseLabel: string
  targetLabel: string
  threeDot: boolean
  files: ChangedFile[]
  totalAdditions: number
  totalDeletions: number
}

export type DiffRequestMode =
  | 'commit'
  | 'compare'
  | 'working-staged'
  | 'working-unstaged'
  | 'working-all'
  | 'untracked'

export interface DiffResult {
  rawDiff: string
  truncated: boolean
  filePath?: string
}

export interface PathSuggestion {
  name: string
  path: string
  isGitRepo: boolean
}

export interface PathSuggestResult {
  baseDir: string
  sshHost: string | null
  entries: PathSuggestion[]
  error?: string
  /** Set when `error` is the worker's generic fallback: the panel translates it */
  errorCode?: RemoteErrorCode
}

export interface ReposListResult {
  repos: RepoSummary[]
  sshHosts: SshHostInfo[]
  /** Exact repo id matching the currently focused Orca workspace/conversation, if any */
  activeRepoId: string | null
  /** Repo ids discovered inside the focused folder workspace (when focused workspace is a container folder) */
  activeFolderRepoIds: string[]
  activeWorkspaceId: string | null
  activeWorkspaceName: string | null
  settings: PluginSettings
  /** True for a cached list served while a new discovery runs; `repos.updated` follows it */
  stale?: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'repos.list': {
      /**
       * `refresh`: discover again from scratch, retrying unreachable hosts.
       * `stale`: answer at once from the last discovery when there is one. Unless that one is
       * recent or `revalidate` is false, a new discovery then runs in the background.
       */
      input: { refresh?: boolean; stale?: boolean; revalidate?: boolean } | undefined
      output: ReposListResult
    }
    'repos.add': {
      input: { path: string; sshHost?: string | null }
      output: { repo: RepoSummary; repos: RepoSummary[] }
    }
    'repos.remove': {
      input: { repoId: string }
      output: { repos: RepoSummary[] }
    }
    'repos.togglePin': {
      input: { repoId: string }
      output: { pinned: boolean; repos: RepoSummary[] }
    }
    'git.log': {
      input: {
        repoPath: string
        sshHost?: string | null
        branch?: string
        search?: string
        includeRemotes?: boolean
        limit?: number
        skip?: number
      }
      output: GitLogResult
    }
    'git.commitDetails': {
      input: { repoPath: string; sshHost?: string | null; hash: string }
      output: CommitDetailsResult
    }
    'git.compareSummary': {
      input: {
        repoPath: string
        sshHost?: string | null
        baseRef: string
        targetRef: string
        threeDot?: boolean
      }
      output: CompareSummaryResult
    }
    'git.diff': {
      input: {
        repoPath: string
        sshHost?: string | null
        mode: DiffRequestMode
        baseRef?: string
        targetRef?: string
        filePath?: string
        threeDot?: boolean
        contextLines?: number
      }
      output: DiffResult
    }
    'orca.openFile': {
      input: { repoId: string; filePath: string }
      output: { opened: boolean; reason?: string }
    }
    'fs.suggest': {
      input: { sshHost?: string | null; input: string }
      output: PathSuggestResult
    }
  }

  interface PluginPanelEvents {
    'repos.updated': {
      /** `discovered`: the discovery behind a `stale` list finished */
      reason: 'workspace-changed' | 'settings-changed' | 'manual-refresh' | 'discovered'
      activeWorkspaceId: string | null
      activeRepoId: string | null
    }
  }
}
