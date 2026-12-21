# Faz 1: Native macOS & AI-Çağı İş Akışı Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** OpenMD'yi Faz 0 (`eef3084`) sağlamlaştırma temelinin üzerinde native macOS dosya/menü entegrasyonu, FSEvents harici dosya izleyicisi, Rust paralel çalışma alanı araması, Birleşik Quick Switcher, göreli link/slug navigasyonu, YAML Frontmatter / salt-okunur MDX kartları, Toast/ConfirmModal ve modüler `App.tsx` mimarisiyle günlük kullanıma hazır AI-çağı Markdown stüdyosuna taşımak.

**Architecture:** Rust backend'e yalnızca üç hafif crate (`notify = "7"`, `ignore = "0.4"`, `regex = "1"`) eklenir; npm tarafına sıfır yeni bağımlılık eklenir. Tüm kalıcı tercihler (`recent_files`, `recent_workspaces`) mevcut `history.db` `app_prefs` tablosunu yeniden kullanır; Frontmatter ve MDX özetleme saf TS yardımcı modüllerle hem `Preview.tsx` hem Node-uyumlu `exportRenderer.ts` içinde çalışır.

**Tech Stack:** Rust 1.90+ (edition 2024), Tauri v2.12.5, `notify = "7"`, `ignore = "0.4"`, `regex = "1"`, `rusqlite` (bundled), React 19, TypeScript 5.8, Vite 6, CodeMirror 6, Node built-in test runner (`--experimental-strip-types`).

**Spec:** [2026-12-22-phase1-macos-ai-workflow-design.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/docs/superpowers/specs/2026-12-22-phase1-macos-ai-workflow-design.md)

## Global Constraints

- Faz 0 bütçe ve güvenlik değişmezleri korunur: soğuk açılış `< 400 ms`, boşta RAM `< 55 MB`, giriş JS `<= 220 KB` gzip (`npm run check:bundle`), sıkı `script-src 'self'` CSP, sınırlı `openmd-asset://` ve `read_image_base64`, sıfır harici CDN.
- Sıfır yeni npm bağımlılığı; Rust tarafında yalnızca `notify = "7"`, `ignore = "0.4"` ve `regex = "1"` eklenir.
- `history.db` `PRAGMA user_version` değiştirilmez (`recent_files` / `recent_workspaces` mevcut `app_prefs` tablosunda tutulur).
- Tüm kullanıcıya görünür yeni metinler `src/i18n/translations.ts` içinde hem `tr` hem `en` anahtarlarıyla eşleşir.
- Web-only (`!isTauri()`) önizleme modu çalışmaya devam eder.
- `src/` içinde `window.alert` / `window.confirm` / çıplak `alert(` / `confirm(` çağrısı kalmaz (`0` eşleşme).
- `src/App.tsx` modülerleştirme sonunda `< 700` satır olur.

## Review Focus

1. OpenMD kendi kaydını (`write_file`, `save_file_dialog`, `create_file`, `rename_file`, `delete_file`, `history_restore_snapshot`, `history_recover_file`) yaptığında `mark_self_write` yankıyı `1500 ms` TTL içinde bastırmalı ve sahte `ExternalChangeBanner` üretmemeli. → **Task 3** testiyle sabitlenir.
2. Finder üzerinden soğuk açılışta (React mount edilmeden önce) gelen `RunEvent::Opened` yolları `PendingOpenedFiles` kuyruğunda tutulup `consume_pending_opened_files` ile tek seferde tüketilmeli ve ebeveyn dizinleri `openmd-asset://` için anında yetkilendirilmeli. → **Task 2** testiyle sabitlenir.
3. `parseRelativeMarkdownLink` `javascript:`, `file://`, `openmd-asset://`, `http(s):` ve NUL baytlı URL'leri `null` olarak reddetmeli; `search_workspace_files` `.gitignore` kurallarına uymalı, `> 2 MiB` ve ikili (NUL) dosyaları atlamalı ve `200` eşleşmede `truncated: true` döndürmeli. → **Tasks 5 & 6** testleriyle sabitlenir.
4. `parseFrontmatter` ve `preprocessMdxForPreview` çitli kod blokları içindeki `---` / `import` / `<Tag />` satırlarına veya belge ortasındaki yatay çizgilere dokunmamalı; bozuk YAML frontmatter gövdeyi bozmadan `null` döndürmeli. → **Task 7** testiyle sabitlenir.
5. Harici disk değişiklikleri kirli (`isModified: true`) sekmeleri asla sessizce ezmemeli, temiz sekmeleri canlı yenilemeli ve `src/` genelinde sıfır `window.alert`/`window.confirm` kalmalı. → **Tasks 1 & 3** testleriyle sabitlenir.

---

### Task 1: Non-Blocking `ToastContainer`, `ConfirmModal` & `window.openmdAPI` Alias

**Files:**
- Create: `src/hooks/useToast.ts`
- Create: `src/hooks/useConfirm.ts`
- Create: `src/components/ToastContainer.tsx`
- Create: `src/components/ConfirmModal.tsx`
- Modify: `src/api/tauriBridge.ts`
- Modify: `src/types/electron.d.ts`
- Modify: `src/App.tsx`, `src/components/Sidebar.tsx`, `src/components/HistoryModal.tsx`, `src/components/SettingsModal.tsx`
- Modify: `src/i18n/translations.ts`, `src/index.css`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `ToastKind = 'info' | 'warning' | 'error' | 'success'`
  - `ToastItem { id: string; kind: ToastKind; message: string }`
  - `useToast(): { toasts: ToastItem[]; pushToast: (kind: ToastKind, message: string, durationMs?: number) => void; dismissToast: (id: string) => void }`
  - `ConfirmOptions { title?: string; message: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean }`
  - `useConfirm(): { confirmState: ConfirmOptions | null; confirm: (options: ConfirmOptions) => Promise<boolean>; handleConfirm: () => void; handleCancel: () => void }`
  - `getOpenMDAPI(): ElectronAPI | undefined` and `window.openmdAPI` (aliased to `window.electronAPI` for backwards compatibility)

- [ ] **Step 1: Write failing test in `test/test-utils.js`**

Add source-contract test asserting:
- Zero matches for `/(?<!\w)(?:window\.)?(?:alert|confirm)\s*\(/` across all `.ts`/`.tsx` files under `src/`.
- `src/api/tauriBridge.ts` exports `getOpenMDAPI` and binds `window.openmdAPI`.
- Required TR/EN keys (`common.confirm`, `common.cancel`, `common.close`, `toast.dismiss`) exist and match.

- [ ] **Step 2: Run `npm test` to verify failure**

Run: `npm test`
Expected: FAIL (17 `alert`/`confirm` calls found; `getOpenMDAPI` and keys missing).

- [ ] **Step 3: Implement `useToast`, `useConfirm`, `ToastContainer`, `ConfirmModal`, `getOpenMDAPI`, and replace all 17 `alert`/`confirm` calls**

- `useToast`: cap visible queue at `4`, default duration `4500 ms` (`7000 ms` for `'error'`), clean timers on unmount.
- `ConfirmModal`: `role="alertdialog"`, `Escape` cancels, auto-focuses Cancel on `destructive: true`, supports backdrop click cancel.
- Pass `pushToast` / `confirm` (or lightweight callbacks) into `Sidebar`, `HistoryModal`, `SettingsModal`, and replace all 17 `alert`/`confirm` calls cleanly (preserving `t(...)` error messages).
- Add `window.openmdAPI` and `getOpenMDAPI()` in `tauriBridge.ts` + `Window.openmdAPI` in `src/types/electron.d.ts`.

- [ ] **Step 4: Run verification checks**

Run: `npm run typecheck && npm test && npm run build`
Expected: Zero errors, all tests PASS (zero `alert`/`confirm` in `src/`).

- [ ] **Step 5: Commit**

```bash
git add src/hooks/useToast.ts src/hooks/useConfirm.ts src/components/ToastContainer.tsx src/components/ConfirmModal.tsx src/api/tauriBridge.ts src/types/electron.d.ts src/App.tsx src/components/Sidebar.tsx src/components/HistoryModal.tsx src/components/SettingsModal.tsx src/i18n/translations.ts src/index.css test/test-utils.js
git commit -m "feat(ux): add ToastContainer/ConfirmModal, remove all alert/confirm calls, and expose window.openmdAPI"
```

---

### Task 2: Finder `fileAssociations`, `RunEvent::Opened` Cold-Start Queue & Open Recent Menu

**Files:**
- Modify: `src-tauri/tauri.conf.json:43-57`
- Modify: `src-tauri/src/history_store.rs` (`app_prefs` helpers for recents)
- Modify: `src-tauri/src/commands/history_ops.rs` (`recents_get`, `recents_add`, `recents_clear`)
- Modify: `src-tauri/src/menu.rs` (`Open Recent` submenu)
- Modify: `src-tauri/src/lib.rs` (`PendingOpenedFiles`, `RunEvent::Opened`, `consume_pending_opened_files`, `recents_*` wiring)
- Modify: `src/api/tauriBridge.ts`, `src/types/electron.d.ts`, `src/App.tsx`, `src/i18n/translations.ts`

**Interfaces:**
- Produces:
  - `PendingOpenedFiles(pub Mutex<Vec<String>>)`
  - `is_supported_open_path(path: &Path) -> bool` (accepts `.md`, `.mdx`, `.markdown`, `.pdf` case-insensitively)
  - `RecentEntries { files: Vec<String>, workspaces: Vec<String> }` (`camelCase` JSON, max `10` files, max `5` workspaces)
  - IPC commands: `consume_pending_opened_files() -> Vec<String>`, `recents_get() -> RecentEntries`, `recents_add(kind: String, path: String) -> RecentEntries`, `recents_clear() -> RecentEntries`
  - Event: `"app:open-files"` with payload `Vec<String>`
  - Menu event IDs: `"recent-file:<index>"`, `"recent-workspace:<index>"`, `"clear-recents"`

- [ ] **Step 1: Write failing Rust tests in `src-tauri/src/lib.rs` and `src-tauri/src/history_store.rs`**

- `test_pending_opened_files_queues_dedups_and_drains`: push duplicates and supported/unsupported paths, verify `consume` returns deduplicated supported paths in order and leaves queue empty.
- `test_recents_add_dedups_moves_front_and_caps`: add 12 files and 7 workspaces into `HistoryStore`, verify `files.len() == 10` (newest first, deduplicated), `workspaces.len() == 5`, and `clear_recents` empties both.

- [ ] **Step 2: Run targeted Cargo tests to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml test_pending_opened_files test_recents_add`
Expected: FAIL (missing helpers/methods).

- [ ] **Step 3: Implement `fileAssociations`, `RunEvent::Opened`, `PendingOpenedFiles`, and dynamic `Open Recent` menu**

- Add `bundle.fileAssociations` for `["md", "mdx", "markdown"]` (`role: "Editor"`, `mimeType: "text/markdown"`) in `src-tauri/tauri.conf.json`.
- Implement `get_recents`, `add_recent(kind, path)`, `clear_recents` in `history_store.rs` backed by `app_prefs` keys `recent_files` and `recent_workspaces` (JSON arrays).
- Handle `RunEvent::Opened { urls }` in `lib.rs`: convert `file://` URLs via `url.to_file_path()`, filter with `is_supported_open_path`, call `register_asset_file_parent` + `allow_asset_file_parent` immediately for Markdown files, push to `PendingOpenedFiles` if frontend hasn't drained yet (or always queue + emit `"app:open-files"` safely).
- Build dynamic `File → Open Recent` / `Son Açılanlar` submenu in `menu.rs` reflecting current `RecentEntries` (showing basename + clear action, preserving language on `set_menu_language`). Rebuild menu after `recents_add` / `recents_clear`.
- Wire `consumePendingOpenedFiles`, `onOpenFiles`, `recentsGet`, `recentsAdd`, `recentsClear` in `tauriBridge.ts`, `electron.d.ts`, and `App.tsx` (handle cold-start open, recent file/workspace menu events, and record opens on file/folder open & save).

- [ ] **Step 4: Run verification checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && npm run typecheck && npm test`
Expected: All tests PASS, Clippy 0 warnings, typecheck 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/tauri.conf.json src-tauri/src/history_store.rs src-tauri/src/commands/history_ops.rs src-tauri/src/menu.rs src-tauri/src/lib.rs src/api/tauriBridge.ts src/types/electron.d.ts src/App.tsx src/i18n/translations.ts
git commit -m "feat(macos): add Finder file associations, RunEvent::Opened queue, and Open Recent menu"
```

---

### Task 3: Rust `notify` / FSEvents File Watcher, Self-Write Suppression & `ExternalChangeBanner`

**Files:**
- Modify: `src-tauri/Cargo.toml` (add `notify = "7"`)
- Create: `src-tauri/src/watcher.rs`
- Modify: `src-tauri/src/lib.rs` (manage `WatcherState`, register `watcher_set_targets` & `diff_strings`)
- Modify: `src-tauri/src/commands/fs_ops.rs`, `src-tauri/src/commands/dialogs.rs`, `src-tauri/src/commands/history_ops.rs` (`mark_self_write` hooks)
- Create: `src/components/ExternalChangeBanner.tsx`
- Modify: `src/api/tauriBridge.ts`, `src/types/electron.d.ts`, `src/App.tsx`, `src/i18n/translations.ts`

**Interfaces:**
- Produces:
  - `SELF_WRITE_TTL_MS = 1500`, `WATCHER_DEBOUNCE_MS = 250`
  - `ExternalChangeEvent { changed_paths: Vec<String>, removed_paths: Vec<String>, tree_dirty: bool }` (`camelCase` JSON)
  - `WorkspaceWatcher::mark_self_write(&self, path: &Path)`
  - `WorkspaceWatcher::is_suppressed_self_write(&self, path: &Path) -> bool`
  - `WorkspaceWatcher::set_targets(&self, workspace_root: Option<PathBuf>, open_files: Vec<PathBuf>) -> Result<(), String>`
  - IPC commands: `watcher_set_targets(workspace_root: Option<String>, open_file_paths: Vec<String>) -> bool`, `diff_strings(old_content: String, new_content: String) -> DiffResult`
  - Event: `"fs:external-change"`
  - `ExternalChangeBanner` component (Reload / Keep Mine / View Diff, plus missing-file warning variant)

- [ ] **Step 1: Write failing tests in `src-tauri/src/watcher.rs`**

- `test_self_write_suppression_expires_after_ttl`: mark path as self-write, verify `is_suppressed_self_write(path) == true` immediately and `false` after TTL expires (using injectable `now` / short TTL helper).
- `test_debounce_coalesces_events_and_skips_self_writes`: feed multiple modify events + one self-written path into batcher, verify output emits deduplicated `changed_paths` without the self-written path and sets `tree_dirty: true`.
- `test_diff_strings_computes_line_diff`: call `history_store::compute_line_diff("a\nb", "a\nc")` and assert `added_count == 1`, `removed_count == 1`.

- [ ] **Step 2: Run targeted Cargo tests to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml watcher::tests`
Expected: FAIL (`watcher` module missing).

- [ ] **Step 3: Implement `watcher.rs`, `mark_self_write` hooks, `diff_strings`, and `ExternalChangeBanner.tsx`**

- Add `notify = "7"` to `src-tauri/Cargo.toml`.
- Implement `WorkspaceWatcher` using `notify::recommended_watcher` (macOS FSEvents) watching `workspace_root` recursively (filtering hidden/heavy dirs `.git`/`node_modules`/`dist`/`target`) and parent dirs of standalone open files. Batch events over `250 ms` on a background thread and emit `"fs:external-change"`.
- Call `mark_self_write` right before disk writes/renames/deletes in `fs_ops.rs` (`write_file`, `create_file`, `rename_file`, `delete_file`), `dialogs.rs` (`save_file_dialog`), and `history_ops.rs` (`history_restore_snapshot`, `history_recover_file`).
- Expose `watcher_set_targets` and `diff_strings` (reusing `history_store::compute_line_diff` as `pub(crate)`).
- Create `ExternalChangeBanner.tsx` with TR/EN copy (`watcher.*` keys) supporting: **Reload from Disk** (saving a `pre_restore` snapshot first via `history_store` / `write_file` if dirty), **Keep Mine**, **View Diff** (inline diff drawer populated by `diff_strings`), and **Deleted on Disk** (Save As / Close Tab).
- In `App.tsx`, update `watcherSetTargets` whenever `rootFolderPath` or open file paths change; on `"fs:external-change"`: live-reload clean tabs silently (`isModified === false`), flag dirty tabs (`isModified === true`) for `ExternalChangeBanner` without overwriting, flag removed open files without auto-closing, and refresh the file tree when `treeDirty`.

- [ ] **Step 4: Run verification checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && npm run typecheck && npm test`
Expected: All tests PASS, Clippy 0 warnings, zero TS errors.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/watcher.rs src-tauri/src/history_store.rs src-tauri/src/lib.rs src-tauri/src/commands/fs_ops.rs src-tauri/src/commands/dialogs.rs src-tauri/src/commands/history_ops.rs src/components/ExternalChangeBanner.tsx src/api/tauriBridge.ts src/types/electron.d.ts src/App.tsx src/i18n/translations.ts
git commit -m "feat(watcher): add FSEvents external file watcher with self-write suppression and conflict banner"
```

---

### Task 4: Lazy-on-Expand Sidebar & Single-Pass Directory Scanning

**Files:**
- Modify: `src-tauri/src/models.rs:3-13`
- Modify: `src-tauri/src/commands/fs_ops.rs:33-137`, `210-228`
- Modify: `src-tauri/src/lib.rs` (register `scan_directory_shallow`)
- Modify: `src/types/electron.d.ts`, `src/api/tauriBridge.ts`
- Modify: `src/components/Sidebar.tsx`, `src/App.tsx`

**Interfaces:**
- Produces:
  - `FileItem.has_unloaded_children: Option<bool>` (`camelCase`: `hasUnloadedChildren?: boolean`)
  - IPC command `scan_directory_shallow(dir_path: String, markdown_only: Option<bool>) -> Vec<FileItem>`
  - `SidebarProps.onExpandFolder?: (dirPath: string) => Promise<void>`

- [ ] **Step 1: Write failing Rust tests in `src-tauri/src/lib.rs`**

- `test_scan_dir_single_pass_and_lazy_depth_flag`: create a 5-level nested tree (`a/b/c/d/e/deep.md`) plus an `images/` folder (only `.png`) and an `empty/` folder. Assert:
  - Initial scan (`max_depth = 2`) prunes `images/`, keeps `empty/`, and marks `a/b/c` with `has_unloaded_children == Some(true)`.
  - Calling `scan_dir_shallow` on `a/b/c` returns `d` with `has_unloaded_children == Some(true)`, and eventually reaches `e/deep.md` with zero fixed 4-level limit.

- [ ] **Step 2: Run targeted Cargo test to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml test_scan_dir_single_pass`
Expected: FAIL (missing `has_unloaded_children` and `scan_directory_shallow`).

- [ ] **Step 3: Implement single-pass scanning, `scan_directory_shallow`, and lazy Sidebar expansion**

- Refactor `scan_dir_recursive` in `fs_ops.rs` to inspect entries once per directory (no redundant second `fs::read_dir` to decide pruning).
- Default `scan_directory` to `max_depth = 2`; flag deeper dirs that contain any non-ignored entry with `has_unloaded_children: Some(true)` and `children: Some(vec![])`.
- Add `scan_directory_shallow` IPC command (registers/allows dir just like `scan_directory`, scans single level `max_depth = 0`, marks non-empty subdirectories with `has_unloaded_children: Some(true)`).
- In `Sidebar.tsx`, default un-expanded lazy directories to collapsed; on click call `onExpandFolder(path)` once with a loading indicator. Splice returned children immutably into `fileTree` in `App.tsx`.

- [ ] **Step 4: Run verification checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && npm run typecheck && npm test`
Expected: All tests PASS, Clippy 0 warnings, zero TS errors.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/models.rs src-tauri/src/commands/fs_ops.rs src-tauri/src/lib.rs src/types/electron.d.ts src/api/tauriBridge.ts src/components/Sidebar.tsx src/App.tsx
git commit -m "perf(sidebar): switch directory scanning to single-pass lazy-on-expand without max_depth 4 limit"
```

---

### Task 5: Rust Parallel Workspace Search (`Cmd+Shift+F`) & Unified Quick Switcher (`Cmd+P`)

**Files:**
- Modify: `src-tauri/Cargo.toml` (add `ignore = "0.4"`, `regex = "1"`)
- Create: `src-tauri/src/commands/search_ops.rs`
- Modify: `src-tauri/src/commands/mod.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/menu.rs` (`search-workspace`, `CmdOrCtrl+Shift+F`)
- Create: `src/utils/fuzzySearch.ts`
- Create: `src/components/WorkspaceSearchModal.tsx`
- Modify: `src/components/CommandPalette.tsx`, `src/api/tauriBridge.ts`, `src/types/electron.d.ts`, `src/App.tsx`, `src/i18n/translations.ts`, `README.md`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `WorkspaceSearchMatch { file_path, file_name, relative_path, line_number, line_text, match_start, match_end }` (`camelCase`)
  - `WorkspaceSearchResult { matches: Vec<WorkspaceSearchMatch>, truncated: bool, scanned_files: usize, elapsed_ms: u64 }` (`camelCase`)
  - `WorkspaceFileEntry { path, name, relative_path, first_heading: Option<String> }` (`camelCase`)
  - `WorkspaceFileListResult { files: Vec<WorkspaceFileEntry>, truncated: bool }` (`camelCase`)
  - IPC commands: `search_workspace_files`, `list_workspace_files`
  - `fuzzyScore(query: string, candidate: string): number` and `rankFuzzyItems<T>(items: T[], query: string, getText: (item: T) => string): T[]` in `src/utils/fuzzySearch.ts`

- [ ] **Step 1: Write failing Rust and JS tests**

- In `src-tauri/src/commands/search_ops.rs`:
  - `test_search_respects_gitignore_skips_binary_and_oversized`: `.gitignore` ignores `ignored.md`; `binary.md` contains `\0`; `huge.md` is `> 2 MiB`; `note.md` matches query. Assert only `note.md` is returned.
  - `test_search_truncates_at_max_results`: create file with 250 matching lines, assert `matches.len() == 200` and `truncated == true`.
  - `test_list_workspace_files_extracts_first_heading_and_caps`: assert `first_heading` extracted outside code fences and `truncated` works when exceeding `max_files`.
- In `test/test-utils.js`: test `fuzzyScore` and `rankFuzzyItems` ordering (exact prefix > contiguous substring > subsequence > non-match filtered out).

- [ ] **Step 2: Run targeted tests to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml search_ops::tests && npm test`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `search_ops.rs`, `fuzzySearch.ts`, `WorkspaceSearchModal.tsx`, and Unified `CommandPalette.tsx`**

- Add `ignore = "0.4"` and `regex = "1"` to `src-tauri/Cargo.toml`.
- Implement `search_workspace_files` (`MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024`, `DEFAULT_MAX_SEARCH_RESULTS = 200`, supports case-sensitive and regex modes, validates regex returning clean error) and `list_workspace_files` (`DEFAULT_MAX_WORKSPACE_FILES = 5000`).
- Add `search-workspace` menu item (`CmdOrCtrl+Shift+F`) in `menu.rs` and web fallback shortcut in `App.tsx`; update `README.md` shortcuts table (`Cmd+Shift+F`, `Cmd+Shift+P`).
- Create `WorkspaceSearchModal.tsx` with debounced IPC calls (`150 ms`), case/regex toggles, match highlight snippets, keyboard navigation, and click-to-jump (`openFileInTab` + `editorRef.current?.scrollToLine`).
- Upgrade `CommandPalette.tsx` to support unified `Cmd+P` mode (open tabs + `list_workspace_files` + `#` active document headings + `>` commands) and `Cmd+Shift+P` commands mode, using `rankFuzzyItems`. Keep zero external search libraries.

- [ ] **Step 4: Run verification checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && npm run typecheck && npm test && npm run build && npm run check:bundle`
Expected: All PASS; entry JS stays `<= 220 KB` gzip.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/commands/search_ops.rs src-tauri/src/commands/mod.rs src-tauri/src/lib.rs src-tauri/src/menu.rs src/utils/fuzzySearch.ts src/components/WorkspaceSearchModal.tsx src/components/CommandPalette.tsx src/api/tauriBridge.ts src/types/electron.d.ts src/App.tsx src/i18n/translations.ts README.md test/test-utils.js
git commit -m "feat(search): add Rust parallel workspace search (Cmd+Shift+F) and unified Quick Switcher (Cmd+P)"
```

---

### Task 6: Heading Slug IDs & Relative Markdown Link Navigation

**Files:**
- Modify: `src/utils/markdownUtils.ts`
- Modify: `src/components/Preview.tsx`
- Modify: `src/utils/exportRenderer.ts`
- Modify: `src/App.tsx`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `slugifyHeading(text: string): string`
  - `createSlugger(): (text: string) => string`
  - `parseRelativeMarkdownLink(href: string, activeFilePath?: string): { targetPath: string; hash: string | null } | null`
  - `PreviewProps.onNavigateRelativeLink?: (targetPath: string, hash: string | null) => void`

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**

- Test `slugifyHeading` (`"Türkçe Başlık 1!"` → `"türkçe-başlık-1"`, `"Hello   World"` → `"hello-world"`).
- Test `createSlugger` deduplication (`"Setup"`, `"Setup"`, `"Setup"` → `"setup"`, `"setup-1"`, `"setup-2"`).
- Test `parseRelativeMarkdownLink`:
  - Resolves `"./notes/guide.md#install"` relative to `"/Users/a/docs/index.md"` → `{ targetPath: "/Users/a/docs/notes/guide.md", hash: "install" }`.
  - Resolves `"../README.MD"` relative to `"/Users/a/docs/sub/page.md"` → `{ targetPath: "/Users/a/docs/README.MD", hash: null }`.
  - Rejects (`null`): `"javascript:alert(1)"`, `"file:///etc/passwd"`, `"openmd-asset://localhost/image?src=a.png"`, `"https://example.com/a.md"`, `"./secret.txt"`, `"./bad\u0000.md"`, `"#only-hash"`.
- Verify `renderMarkdownForExport('# Intro\n\n# Intro\n')` emits distinct `id="intro"` and `id="intro-1"` attributes.

- [ ] **Step 2: Run `npm test` to verify failure**

Run: `npm test`
Expected: FAIL (helpers missing; headings have no `id`).

- [ ] **Step 3: Implement slugger, `parseRelativeMarkdownLink`, and heading/link integration**

- Implement `slugifyHeading`, `createSlugger`, and `parseRelativeMarkdownLink` in `src/utils/markdownUtils.ts`.
- Add `id` attributes to `h1`–`h6` in `Preview.tsx` (using a per-render `sluggerRef` reset before `ReactMarkdown` renders, matching the DOM-order checkbox pattern) and in `exportRenderer.ts`.
- In `Preview.tsx` custom `a` component, detect `parseRelativeMarkdownLink(href, activeFilePath)` and call `onNavigateRelativeLink(parsed.targetPath, parsed.hash)`. Wire `onNavigateRelativeLink` in `App.tsx` to read/open the file in a tab (or activate if open) and scroll to the target heading line if `hash` is present (reporting missing file via `pushToast('warning', ...)`).

- [ ] **Step 4: Run verification checks**

Run: `npm run typecheck && npm test && npm run build`
Expected: Zero errors, all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/markdownUtils.ts src/components/Preview.tsx src/utils/exportRenderer.ts src/App.tsx test/test-utils.js
git commit -m "feat(nav): add heading slug IDs and relative Markdown link navigation"
```

---

### Task 7: Zero-Dependency YAML Frontmatter & Read-Only MDX Summary Cards

**Files:**
- Create: `src/utils/frontmatterUtils.ts`
- Create: `src/utils/mdxUtils.ts`
- Modify: `src/components/Preview.tsx`
- Modify: `src/utils/exportRenderer.ts`
- Modify: `src/i18n/translations.ts`, `src/index.css`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `FrontmatterField { key: string; value: string | string[] | boolean | number }`
  - `parseFrontmatter(markdown: string): { fields: FrontmatterField[]; raw: string; body: string } | null` (pure `.ts`, Node-compatible)
  - `MdxPreviewSummary { imports: string[]; exports: string[]; components: string[] }`
  - `preprocessMdxForPreview(markdown: string, isMdx: boolean): { markdown: string; summary: MdxPreviewSummary | null }` (pure `.ts`, Node-compatible)

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**

- Test `parseFrontmatter`:
  - Valid frontmatter with strings, quoted values, booleans, numbers, inline array `[a, b]`, and multiline `- item` list returns structured `fields` and clean `body`.
  - Document starting with body text containing `---` horizontal rule later returns `null` (untouched).
  - Unclosed `---` or malformed YAML line returns `null` (never truncates body).
  - Code-fenced `---\ntitle: fake\n---` returns `null`.
- Test `preprocessMdxForPreview`:
  - When `isMdx === false`, returns `{ markdown, summary: null }` untouched.
  - When `isMdx === true`, extracts top-level `import`/`export` statements and `<Callout>` / `<Chart />` JSX tags outside fenced code blocks into `summary`, while preserving identical `import`/`<Tag />` examples **inside** ` ```tsx ` fenced code blocks!
- Test `renderMarkdownForExport` with frontmatter renders `.frontmatter-card` and excludes raw `title: ...` from the body paragraph flow.

- [ ] **Step 2: Run `npm test` to verify failure**

Run: `npm test`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `frontmatterUtils.ts`, `mdxUtils.ts`, and Preview/Export cards**

- Create pure `.ts` `src/utils/frontmatterUtils.ts` and `src/utils/mdxUtils.ts` (zero external deps, zero JSX, Node `--experimental-strip-types` compatible).
- Render a clean collapsible Properties card (`preview.frontmatterTitle`) and read-only MDX summary card (`preview.mdxSummaryTitle`, `preview.mdxImports`, `preview.mdxExports`, `preview.mdxComponents`) in `Preview.tsx` (passing `isMdx` derived from `activeFilePath?.toLowerCase().endsWith('.mdx')`) and non-collapsible static card markup in `exportRenderer.ts`.
- Add matching TR/EN keys in `src/i18n/translations.ts` and theme-aware CSS rules in `src/index.css`.

- [ ] **Step 4: Run verification checks**

Run: `npm run typecheck && npm test && npm run build && npm run check:bundle`
Expected: All PASS, entry JS `<= 220 KB` gzip.

- [ ] **Step 5: Commit**

```bash
git add src/utils/frontmatterUtils.ts src/utils/mdxUtils.ts src/components/Preview.tsx src/utils/exportRenderer.ts src/i18n/translations.ts src/index.css test/test-utils.js
git commit -m "feat(preview): add zero-dependency YAML frontmatter and read-only MDX summary cards"
```

---

### Task 8: Modularize `App.tsx` into Focused Hooks (`< 700` lines) & Close Remaining `dropTabState` Paths

**Files:**
- Create: `src/hooks/useTabs.ts`
- Create: `src/hooks/useWorkspace.ts`
- Create: `src/hooks/useHistory.ts`
- Create: `src/hooks/useDiagnostics.ts`
- Modify: `src/App.tsx`
- Test: `test/test-utils.js` (line-count & hook-wiring guard)

**Interfaces:**
- Consumes: Tasks 1–7 (`useToast`, `useConfirm`, `getOpenMDAPI`, `watcherSetTargets`, `scanDirectoryShallow`, `recentsAdd`, `mergeHydratedTabs`, `ExternalChangeBanner`, `WorkspaceSearchModal`)
- Produces:
  - `src/App.tsx` reduced to `< 700` lines as a clean layout/composition shell
  - `editorRef.current?.dropTabState` wired into `performCloseWorkspace` and `handleDeleteFileFromTree` in addition to `handleCloseTab`

- [ ] **Step 1: Add failing structural assertion in `test/test-utils.js`**

Assert `src/App.tsx` has `< 700` lines and imports `useTabs`, `useWorkspace`, `useHistory`, and `useDiagnostics`.

- [ ] **Step 2: Run `npm test` to verify failure**

Run: `npm test`
Expected: FAIL (`src/App.tsx` is ~2,141 lines).

- [ ] **Step 3: Extract `useTabs`, `useWorkspace`, `useHistory`, and `useDiagnostics` from `App.tsx`**

- Keep every single existing behavior, ref-backed single-registration IPC listener, `mergeHydratedTabs` pre-hydration safety, draft-only `Cmd+N`, `StatusBarHandle` cursor isolation, and `dropTabState` cleanup strictly identical.
- Wire `dropTabState` into `performCloseWorkspace` and `handleDeleteFileFromTree` for every closed/removed tab ID.
- Ensure `src/App.tsx` stays well under `700` lines.

- [ ] **Step 4: Run FULL Phase 1 verification suite**

Run:
```bash
npm run typecheck && npm test && npm run build && npm run check:bundle && cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && wc -l src/App.tsx
```
Expected: All commands exit `0`, zero warnings, zero errors, `src/App.tsx < 700` lines, zero `window.alert`/`window.confirm` in `src/`.

- [ ] **Step 5: Commit**

```bash
git add src/hooks/useTabs.ts src/hooks/useWorkspace.ts src/hooks/useHistory.ts src/hooks/useDiagnostics.ts src/App.tsx test/test-utils.js
git commit -m "refactor(app): extract useTabs, useWorkspace, useHistory, and useDiagnostics hooks (<700 LOC)"
```

---

## Self-Review Checklist
- Spec coverage: Tasks 1–8 cover all 8 subsections of Spec §4 (`4.1 → T1`, `4.2 → T2`, `4.3 → T3`, `4.4 → T4`, `4.5 → T5`, `4.6 → T6`, `4.7 → T7`, `4.8 → T8`).
- Review Focus coverage: All 5 Review Focus failure modes are explicitly pinned to tests in Tasks 1, 2, 3, 5, 6, and 7.
- Zero conflicts with Phase 0 invariants: `check:bundle <= 220 KB` gzip, CSP `script-src 'self'`, `openmd-asset://` / `read_image_base64` confinement, zero external CDNs, and TR/EN key parity all preserved.
- Proportion: Signatures, schemas, constants, and test assertions only — zero bloated implementation transcripts.
