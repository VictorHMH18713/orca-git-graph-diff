# Git Graph Diff for Orca

An Orca plugin inspired by VS Code **Git Graph**, built for browsing commit graphs, inspecting working-tree changes, and reviewing Unified / Side-by-Side diffs across **multiple local and SSH Git repositories**.

## Features

- **Multi-Repository Support (Local + SSH)**:
  - Automatically discovers local Git projects, worktrees, folder workspaces, and remote repositories on Orca-connected SSH targets / paired environments.
  - Uses OpenSSH `ControlMaster` connection multiplexing and single-round-trip batched Git commands for fast, reliable remote browsing.
  - Add any local or SSH repository with interactive **path autocomplete & directory drill-down** (`↑` / `↓` / `Tab` / `Enter`), with detected Git repositories highlighted with a `GIT` badge.
  - Pin favorite repositories, inspect branch names, dirty counts, and ahead/behind status at a glance.
- **Auto-Follow Active Orca Workspace**:
  - Toggleable **Follow** mode automatically switches the Git Graph & Diff view whenever you switch conversations or workspaces in Orca (both local and SSH).
- **Git Graph Visualization**:
  - Multi-lane SVG commit graph with bezier branch/merge curves, HEAD ring, merge rings, and branch / remote / tag badges.
  - Synthetic **Uncommitted Changes** row connected to `HEAD` with `All / Staged / Unstaged / Untracked` filters.
  - Branch filter, remote branch toggle, commit search (message, author, or SHA), and pagination.
- **Rich Diff Viewer**:
  - **Unified** and **Side-by-Side (Split)** modes with **word-level inline diff highlights**.
  - Compare any two commits (`Cmd/Ctrl + Click` or hover **Compare**), or compare any two branches / tags / Working Tree (`..` and `...`).
  - Copy SHA / Copy Diff patch, open changed files directly in Orca's editor, and automatic sync with Orca's light/dark themes and editor typography.

## Languages

The panel is available in **English** and **简体中文**. By default it follows Orca's interface language (`orca.locale`) and falls back to English when there is no matching translation. To pick a language yourself, set **Language** in the plugin's settings.

To add a language, add a table to `src/i18n.ts` (the `zh-CN` table lists every key), map its locale tag in `resolveLocale`, and add it to the `language` setting in `orca-plugin.json`. `src/i18n.test.ts` checks that every table has the same keys and placeholders.

## Install in Orca

```bash
orca plugin install VictorHMH18713/orca-git-graph-diff
```

Orca will display the plugin's requested capabilities and approval fingerprint before enabling it. Once approved, open the **Git Graph Diff** panel from Orca's right sidebar or run:

```bash
orca plugin open VictorHMH18713.git-graph-diff --panel git-graph-diff
```

## Development & Testing

```bash
orca plugin validate . --json
orca plugin test . --json
orca plugin dev watch . --check --json
```

## License

MIT
