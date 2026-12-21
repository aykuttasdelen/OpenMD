# Faz 0: Güvenlik, Veri Bütünlüğü ve Bellek/Açılış Sağlamlaştırma Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `main` (`v1.2.0`) dalındaki güvenlik açıklarını, veri kaybı risklerini, bellek/açılış sızıntılarını, bozuk çevrimdışı dışa aktarımı, kısayol çakışmalarını ve i18n tutarsızlıklarını Faz 0 bütçe ve regresyon kapılarıyla kapatmak.

**Architecture:** Mevcut Tauri v2 + Rust + React 19 + CodeMirror 6 mimarisi korunur; yeni ağır bağımlılık eklenmez. Yerel görseller `openmd-asset://` özel asenkron URI şemasıyla sıfır JS-heap kopyasıyla servis edilir, taslak oturumları ve tercihler mevcut WAL `history.db` içine (`session_drafts`, `app_prefs`) taşınır ve dışa aktarım DOM'dan bağımsız `exportRenderer.ts` boru hattıyla tamamen çevrimdışı çalıştırılır.

**Tech Stack:** Rust 1.90+ (edition 2024), Tauri v2.12.5, `rusqlite` (bundled), React 19, TypeScript 5.8, Vite 6, CodeMirror 6, `react-markdown`, `mermaid` (lazy), `katex` (lazy / `?raw` export), Node built-in test runner (`--experimental-strip-types`).

**Spec:** [2026-12-21-phase0-hardening-design.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/docs/superpowers/specs/2026-12-21-phase0-hardening-design.md)

## Global Constraints

- Soğuk açılış `< 400 ms`, boşta RAM `< 55 MB`, 10 görselli belgede JS heap artışı `~0 MB` (`openmd-asset://`).
- `tauri.conf.json` CSP `script-src 'self'` asla gevşetilmez; yalnızca `openmd-asset:` görsel şeması eklenir ve `fonts.googleapis.com` / `cdn.jsdelivr.net` kaldırılır.
- Yeni ağır Rust/JS bağımlılığı eklenmez; `walkdir`, `tauri-plugin-dialog`, `tauri-plugin-fs`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-fs` kaldırılır ve `tokio` özellikleri daraltılır.
- `history.db` şema sürümü (`PRAGMA user_version`) yalnızca `current_version < 2` ise `2`'ye yükseltilir; daha yüksek sürümler asla düşürülmez.
- `Cmd+N` Tauri modunda `~/Documents/İsimsiz.md` oluşturmaz; web-only (`!isTauri()`) mod `localStorage` geri dönüşüyle çalışmaya devam eder.
- Kısayol standardı: `Cmd+K` = Bağlantı Ekle, `Cmd+P` (+ `Cmd+Shift+P`) = Komut Paleti, `Cmd+E` = Dışa Aktar, `Cmd+,` = Ayarlar (Tauri modunda yalnızca native menü).
- Tüm kullanıcıya görünür yeni/taşınan metinler `src/i18n/translations.ts` içinde hem `tr` hem `en` anahtarlarıyla eşleşir.

## Review Focus

1. `PRAGMA user_version = 3` (gelecekteki bir sürümden kalan) bir `history.db` açıldığında `user_version` düşürülmemeli ve bilinmeyen tablolar silinmemeli; `session_drafts` ve `app_prefs` yine de idempotent olarak oluşturulmalı. → **Task 2** testiyle sabitlenir.
2. Büyük/küçük harf, baştaki boşluk veya kontrol karakterleriyle gizlenmiş URL'ler (`"  JaVaScRiPt:alert(1)"`, `"\tjava\nscript:alert(1)"`, `"data:image/svg+xml;base64,..."`) `sanitizeMarkdownUrl` tarafından `""` değerine nötralize edilmeli. → **Task 4** testiyle sabitlenir.
3. `editor` görünüm modundayken (`.preview-content` DOM'da yokken) KaTeX formülü (`$E=mc^2$`) ve callout içeren bir belge HTML/PDF dışa aktarıldığında ham `<pre>` yerine işlenmiş HTML ve sıfır `fonts.googleapis.com` / `cdn.jsdelivr.net` bağlantısı üretmeli. → **Task 6** testiyle sabitlenir.
4. `openmd-asset://` protokolüne percent-encoded path traversal (`%2e%2e%2fsecret.png`), NUL baytı veya görsel olmayan dosya (`.txt`, `.md`, `.env`) istendiğinde HTTP `403`/`400` döndürülmeli ve izinli görsel formatları dışındaki hiçbir dosya okunmamalı. → **Task 3** testiyle sabitlenir.
5. `history.db` içinde takip edilen ve bağlı olmayan bir macOS harici birimindeki (`/Volumes/OfflineDrive/note.md`) dosyalar `list_deleted_files()` tarafından yanlışlıkla silinmiş olarak raporlanmamalı. → **Task 2** testiyle sabitlenir.

---

### Task 1: Rust Dependency Hygiene, Rotating File Logger, Atomic Writes & `Cmd+Q` Quit Guard

**Files:**
- Modify: `src-tauri/Cargo.toml:18-35`
- Modify: `package.json:20-45`
- Modify: `src-tauri/capabilities/default.json:8-13`
- Create: `src-tauri/src/logging.rs`
- Modify: `src-tauri/src/commands/fs_ops.rs:149-194`
- Modify: `src-tauri/src/commands/history_ops.rs:170-184`
- Modify: `src-tauri/src/commands/export_ops.rs:20-28`
- Modify: `src-tauri/src/menu.rs:19-21`, `107-109`
- Modify: `src-tauri/src/lib.rs:1-211`
- Modify: `src/api/tauriBridge.ts:227-229`
- Modify: `src/components/SettingsModal.tsx:755-759`
- Modify: `src/types/electron.d.ts`

**Interfaces:**
- Produces:
  - `logging::init_logger(log_dir: PathBuf) -> Option<PathBuf>`
  - `logging::log_info(msg: &str)`, `logging::log_warn(msg: &str)`, `logging::log_error(msg: &str)`
  - `AppDiagnostics { history_available: bool, log_file_path: Option<String>, version: String }` (`camelCase` JSON)
  - IPC command `get_app_diagnostics() -> AppDiagnostics`
  - `fs_ops::atomic_write_file(path: &Path, data: &[u8]) -> Result<(), String>`
  - `menu::resolve_quit_action(has_main_window: bool) -> QuitAction` (`EmitClosing` | `ExitNow`)
  - `tauriAPI.getAppVersion(): Promise<string>` (`@tauri-apps/api/app` `getVersion()`)
  - `tauriAPI.getAppDiagnostics(): Promise<AppDiagnostics>`

- [ ] **Step 1: Write failing unit tests for `logging`, `atomic_write_file`, and `menu::resolve_quit_action`**

Add unit tests in `src-tauri/src/logging.rs` (`test_rotating_logger_rolls_over_at_limit`) and `src-tauri/src/lib.rs` (`test_atomic_write_file_replaces_and_leaves_no_temp`, `test_resolve_quit_action_handles_missing_window`):
- Rotating logger writes lines to `openmd.log`, rotates to `openmd.log.1` when size exceeds `max_bytes`, and keeps the newest entry in `openmd.log`.
- `atomic_write_file` replaces existing file contents cleanly, leaves zero `.openmd-tmp-*` sibling files, and returns an error leaving original file intact when parent directory is missing.
- `menu::resolve_quit_action(true) == QuitAction::EmitClosing` and `menu::resolve_quit_action(false) == QuitAction::ExitNow`.

- [ ] **Step 2: Run targeted Cargo tests to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml test_rotating_logger test_atomic_write_file test_resolve_quit_action`
Expected: FAIL (modules/functions not defined yet).

- [ ] **Step 3: Implement dependency cleanup, `logging.rs`, `atomic_write_file`, `Cmd+Q` guard, and `get_app_diagnostics`**

- Remove `walkdir`, `tauri-plugin-dialog`, `tauri-plugin-fs` from `src-tauri/Cargo.toml`; narrow `tokio` features to `["rt-multi-thread", "macros", "fs", "io-util", "process", "sync", "time"]`.
- Remove `@tauri-apps/plugin-dialog` and `@tauri-apps/plugin-fs` from `package.json`; remove `dialog:default` and `fs:default` from `src-tauri/capabilities/default.json`; remove both `.plugin(...)` calls from `src-tauri/src/lib.rs`.
- Create `src-tauri/src/logging.rs` writing to `~/Library/Logs/OpenMD/openmd.log` (`MAX_LOG_BYTES = 2 * 1024 * 1024`, 1 backup `.log.1`, stderr fallback). Replace `eprintln!` in `lib.rs`, `fs_ops.rs`, and `history_ops.rs` with `logging::log_warn` / `logging::log_error`.
- Implement `fs_ops::atomic_write_file` (`create_new(true)` sibling `.openmd-tmp-<pid>-<nanos>`, `write_all`, `sync_all`, `flush`, `rename`, cleanup on error) and route `fs_ops::write_path_with_history`, `history_ops::restore_snapshot_inner`, and `export_ops::save_html` through it.
- In `menu.rs`, replace `PredefinedMenuItem::quit` with `MenuItem::with_id(app, "quit-app", ..., Some("CmdOrCtrl+Q"))`. In `handle_menu_event` for `"quit-app"`, call `resolve_quit_action(app.get_webview_window("main").is_some())`: emit `"app:window-closing"` to `main` or call `app.exit(0)`.
- In `lib.rs`, store `AppDiagnosticsState { history_available: bool, log_file_path: Option<String> }`, expose `get_app_diagnostics`, and switch `.run(...)` to `.build(...)?.run(...)` to intercept `RunEvent::ExitRequested` when `!force_close` (emitting `"app:window-closing"`).
- In `src/api/tauriBridge.ts`, use `getVersion` from `@tauri-apps/api/app` (with fallback `'1.2.0'` only outside Tauri) and add `getAppDiagnostics`; update `src/types/electron.d.ts` and render the dynamic version in `src/components/SettingsModal.tsx:757`.

- [ ] **Step 4: Run verification checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && npm run typecheck`
Expected: All tests PASS, Clippy 0 warnings, `tsc --noEmit` 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/Cargo.toml src-tauri/Cargo.lock package.json src-tauri/capabilities/default.json src-tauri/src/logging.rs src-tauri/src/commands/fs_ops.rs src-tauri/src/commands/history_ops.rs src-tauri/src/commands/export_ops.rs src-tauri/src/menu.rs src-tauri/src/lib.rs src/api/tauriBridge.ts src/components/SettingsModal.tsx src/types/electron.d.ts
git commit -m "chore(core): clean unused deps, add rotating logs, atomic writes, and Cmd+Q guard"
```

---

### Task 2: `history.db` Migration Safety, WAL Stats, Unmounted Volume Guard & `session_drafts`/`app_prefs`

**Files:**
- Modify: `src-tauri/src/history_store.rs:75-165`, `715-772`
- Modify: `src-tauri/src/commands/history_ops.rs`
- Modify: `src-tauri/src/lib.rs:172-208`
- Modify: `src/types/electron.d.ts`
- Modify: `src/api/tauriBridge.ts`

**Interfaces:**
- Produces:
  - `SessionDraftRecord { tab_id: String, title: String, file_path: Option<String>, content: String, saved_content: String, is_modified: bool, sort_order: i64, updated_at: i64 }` (`camelCase` JSON)
  - `HistoryStore::load_session_drafts(&self) -> Result<Vec<SessionDraftRecord>, String>`
  - `HistoryStore::save_session_drafts(&self, drafts: &[SessionDraftRecord]) -> Result<(), String>`
  - `HistoryStore::get_app_prefs(&self) -> Result<HashMap<String, String>, String>`
  - `HistoryStore::set_app_pref(&self, key: &str, value: &str) -> Result<(), String>`
  - `history_store::is_path_on_unmounted_volume(path: &Path) -> bool`
  - IPC commands: `session_load_drafts`, `session_save_drafts`, `session_get_prefs`, `session_set_pref`
  - `tauriAPI.sessionLoadDrafts`, `tauriAPI.sessionSaveDrafts`, `tauriAPI.sessionGetPrefs`, `tauriAPI.sessionSetPref`

- [ ] **Step 1: Write failing tests in `src-tauri/src/history_store.rs`**

Add tests:
- `test_open_does_not_downgrade_higher_user_version`: seed SQLite DB with `PRAGMA user_version = 3` and table `future_table (id INTEGER PRIMARY KEY)`, call `HistoryStore::open`, assert `user_version == 3`, `future_table` still exists, AND `session_drafts` + `app_prefs` exist.
- `test_session_drafts_and_app_prefs_roundtrip`: save 2 drafts (one unsaved `file_path: None`, one modified file), reload in order, overwrite with 1 draft and assert stale row is removed; set/get/overwrite `app_prefs`.
- `test_stats_include_wal_size_and_incremental_vacuum`: record snapshot, assert `db_size_bytes >= db_file_len + wal_file_len`; delete file history and assert `PRAGMA incremental_vacuum` executes cleanly.
- `test_is_path_on_unmounted_volume_skips_missing_macos_volume`: assert `is_path_on_unmounted_volume(Path::new("/Volumes/__openmd_nonexistent_vol__/note.md")) == true` on macOS, `is_path_on_unmounted_volume(Path::new("/tmp/note.md")) == false`.

- [ ] **Step 2: Run targeted Cargo tests to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml history_store::tests`
Expected: FAIL (missing methods/tables and `user_version` downgraded to `1`).

- [ ] **Step 3: Implement schema migration v2, WAL stats, volume guard, and session IPC commands**

- In `HistoryStore::open`, read `PRAGMA user_version` first. Set `PRAGMA auto_vacuum = INCREMENTAL;` only when creating a fresh DB (`user_version == 0` and `tracked_files` does not exist). Execute base v1 DDL + idempotent v2 DDL (`session_drafts` and `app_prefs`). Set `PRAGMA user_version = 2;` **only** if `current_version < 2`.
- Implement `load_session_drafts`, `save_session_drafts` (single transaction `DELETE FROM session_drafts` + `INSERT`), `get_app_prefs`, `set_app_pref`.
- In `delete_file_history`, run `PRAGMA incremental_vacuum;` after deleting from `tracked_files`.
- In `get_stats`, sum metadata sizes of `self.db_path`, `<db_path>-wal`, and `<db_path>-shm`.
- Implement `is_path_on_unmounted_volume(path: &Path) -> bool` (on macOS, inspect `/Volumes/<vol>` prefix) and skip unmounted volume entries in `list_deleted_files` instead of calling `Path::exists()` or marking them deleted.
- Register `session_load_drafts`, `session_save_drafts`, `session_get_prefs`, `session_set_pref` in `history_ops.rs`, `lib.rs`, `electron.d.ts`, and `tauriBridge.ts`.

- [ ] **Step 4: Run verification checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && npm run typecheck`
Expected: All Rust tests PASS (including `user_version = 3` and `/Volumes` tests) and `tsc --noEmit` 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/history_store.rs src-tauri/src/commands/history_ops.rs src-tauri/src/lib.rs src/types/electron.d.ts src/api/tauriBridge.ts
git commit -m "feat(history): guard schema user_version, WAL stats, unmounted volumes, and add session drafts"
```

---

### Task 3: Zero-Copy `openmd-asset://` Custom URI Protocol & `base64ImageCache` Removal

**Files:**
- Modify: `src-tauri/src/commands/image_ops.rs:313-553`
- Modify: `src-tauri/src/lib.rs:114-175`
- Modify: `src-tauri/tauri.conf.json:29-31`
- Modify: `src/utils/markdownUtils.ts:159-200`
- Modify: `src/components/Preview.tsx:147-261`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `image_ops::resolve_image_bytes(file_path: String, base_dir: Option<String>, fallback_dirs: Vec<PathBuf>) -> Result<(Vec<u8>, &'static str), ImageResolveError>` (`ImageResolveError::InvalidOrForbidden(String)` | `NotFound(String)` | `IoError(String)`)
  - `image_ops::handle_openmd_asset_request(query: &str, fallback_dirs: Vec<PathBuf>) -> (u16, &'static str, Vec<u8>)`
  - `buildOpenmdAssetUrl(src: string, searchDirs?: string): string` (in `src/utils/markdownUtils.ts`)

- [ ] **Step 1: Write failing Rust and JS tests**

- In `src-tauri/src/lib.rs`, add `test_openmd_asset_protocol_security_and_success`:
  - Valid PNG in temp dir returns `(200, "image/png", bytes)`.
  - Percent-encoded traversal `src=%2e%2e%2fsecret.png&dirs=<base>` returns status `403`.
  - NUL byte `src=ok.png%00.txt&dirs=<base>` returns status `403`.
  - Non-image file `notes.txt` / `.env` returns status `403` (never reads bytes).
  - Missing image `missing.png` returns status `404`.
  - Percent-encoded Turkish subfolder path resolves to `(200, "image/png", bytes)`.
- In `test/test-utils.js`, test `buildOpenmdAssetUrl('assets/türkçe görsel.png', '/Users/test')` returns `openmd-asset://localhost/image?src=...&dirs=...` with proper percent encoding and preserves `https://` / `data:` URLs untouched when called via `resolvePreviewImageSrc`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml test_openmd_asset_protocol && npm test`
Expected: FAIL (missing `handle_openmd_asset_request` and `buildOpenmdAssetUrl`).

- [ ] **Step 3: Implement `resolve_image_bytes`, `openmd-asset://` protocol, CSP update, and remove `base64ImageCache`**

- Extract `resolve_image_bytes` and `ImageResolveError` from `resolve_and_read_image_base64` in `image_ops.rs` (preserving existing magic-byte MIME detection and NFC/NFD/ASCII-fold fallback). Keep `resolve_and_read_image_base64` as a thin wrapper for offline HTML export inlining.
- Add `handle_openmd_asset_request(query: &str, fallback_dirs: Vec<PathBuf>)` decoding `src` and `dirs` query params, rejecting traversal/NUL/non-image extensions with `403`, missing files with `404`, and returning `(200, mime, bytes)`.
- Register `.register_asynchronous_uri_scheme_protocol("openmd-asset", ...)` in `lib.rs` with headers `Content-Type`, `Cache-Control: private, max-age=300`, `X-Content-Type-Options: nosniff`.
- Update `src-tauri/tauri.conf.json` CSP `img-src` to include `openmd-asset: http://openmd-asset.localhost https://openmd-asset.localhost`, and remove `https://fonts.googleapis.com https://cdn.jsdelivr.net` from `style-src` and `https://fonts.gstatic.com https://cdn.jsdelivr.net` from `font-src`.
- Add `buildOpenmdAssetUrl` in `src/utils/markdownUtils.ts`.
- In `src/components/Preview.tsx`, delete `base64ImageCache` Map and async IPC effect in `PreviewImage`; in Tauri mode set `<img src={buildOpenmdAssetUrl(src, searchDirs)} loading="lazy" />`, falling back to `resolveRelativeImagePath(src, effectiveBaseDir)` in web mode.

- [ ] **Step 4: Run verification checks**

Run: `cargo test --manifest-path src-tauri/Cargo.toml && npm test && npm run typecheck`
Expected: All tests PASS, zero type errors.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/commands/image_ops.rs src-tauri/src/lib.rs src-tauri/tauri.conf.json src/utils/markdownUtils.ts src/components/Preview.tsx test/test-utils.js
git commit -m "perf(images): serve local assets via openmd-asset:// protocol and drop base64 JS cache"
```

---

### Task 4: Preview XSS Hardening (`sanitizeMarkdownUrl`, Mermaid `strict` + LRU Cache) & External Link Opener

**Files:**
- Modify: `src/utils/markdownUtils.ts`
- Modify: `src/components/Preview.tsx:24-65`, `149`, `263-364`
- Modify: `src/api/tauriBridge.ts`
- Modify: `src/types/electron.d.ts`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `sanitizeMarkdownUrl(url: string): string` (in `src/utils/markdownUtils.ts`)
  - `getExternalLinkHref(href: string | undefined): string | null` (in `src/utils/markdownUtils.ts`)
  - `tauriAPI.openExternalUrl(url: string): Promise<void>` (delegates to `@tauri-apps/plugin-opener` `openUrl`)
  - Bounded `mermaidSvgCache` (`MAX_MERMAID_CACHE = 50`) in `Preview.tsx`

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**

Add assertions for `sanitizeMarkdownUrl`:
- Blocks: `"javascript:alert(1)"`, `"  JaVaScRiPt:alert(1)"`, `"\tjava\nscript:alert(1)"`, `"vbscript:msgbox(1)"`, `"data:text/html,<script>alert(1)</script>"`, `"data:image/svg+xml;base64,PHN2Zz4="`.
- Allows: `"https://example.com"`, `"http://localhost:3000/a"`, `"mailto:test@example.com"`, `"#section-1"`, `"./assets/img.png"`, `"../doc.md"`, `"openmd-asset://localhost/image?src=a.png"`, `"data:image/png;base64,abc123=="`.
- Add assertions for `getExternalLinkHref`: returns URL for `http:`/`https:`/`mailto:`, returns `null` for `#anchor`, relative paths, and blocked schemes.

- [ ] **Step 2: Run `npm test` to verify failure**

Run: `npm test`
Expected: FAIL (`sanitizeMarkdownUrl` not exported).

- [ ] **Step 3: Implement `sanitizeMarkdownUrl`, Mermaid `strict` + LRU cache, `useDeferredValue`, and `opener`**

- Implement `sanitizeMarkdownUrl` (strip ASCII control chars `[\u0000-\u001f\u007f]` and whitespace before protocol check) and `getExternalLinkHref` in `src/utils/markdownUtils.ts`.
- Add `openExternalUrl` in `src/api/tauriBridge.ts` using `openUrl` from `@tauri-apps/plugin-opener` and declare it in `src/types/electron.d.ts`.
- In `src/components/Preview.tsx`:
  - Replace `passthroughUrlTransform` with `sanitizeMarkdownUrl`.
  - Set Mermaid `securityLevel: 'strict'`, add module-level `MAX_MERMAID_CACHE = 50` LRU cache keyed by `${isDark ? 'd' : 'l'}:${code}`, and prevent stale async render overwrites with a cancellation flag.
  - Add custom `a` component: `#hash` scrolls smoothly inside `.preview-scroll-container`; external `http(s):`/`mailto:` calls `window.electronAPI.openExternalUrl(safeHref)` (or `window.open` with `noopener,noreferrer` in web mode).
  - Wrap `content` with `useDeferredValue(content)` and memoize `remarkPlugins`, `rehypePlugins`, and `components`.

- [ ] **Step 4: Run verification checks**

Run: `npm test && npm run typecheck`
Expected: All tests PASS, zero type errors.

- [ ] **Step 5: Commit**

```bash
git add src/utils/markdownUtils.ts src/components/Preview.tsx src/api/tauriBridge.ts src/types/electron.d.ts test/test-utils.js
git commit -m "fix(security): sanitize preview URLs, enforce Mermaid strict mode with LRU cache, and route external links via opener"
```

---

### Task 5: Vite Code Splitting, Lazy Mermaid/KaTeX Loading & Offline Font Cleanup

**Files:**
- Modify: `index.html:8-12`
- Modify: `vite.config.ts:13-20`
- Modify: `src/index.css:1-3`
- Modify: `src/components/Preview.tsx:1-50`, `263-285`

**Interfaces:**
- Produces:
  - Separate non-entry Vite chunks for `mermaid`, `katex`, and `codemirror`
  - Zero `fonts.googleapis.com` links in `index.html`
  - Dynamic `import('mermaid')` inside `MermaidDiagram` and conditional `import('katex/dist/katex.min.css')` when content contains math syntax

- [ ] **Step 1: Verify baseline external fonts & bundle layout**

Run: `npm run build && ls -lh dist/assets/`
Expected: Shows single monolithic JS bundle containing `mermaid` and `katex`, and `dist/index.html` still references `fonts.googleapis.com`.

- [ ] **Step 2: Remove Google Fonts, configure `vite.config.ts` `manualChunks`, and lazy-load `mermaid` and KaTeX CSS**

- Remove lines 9–11 (`fonts.googleapis.com` / `fonts.gstatic.com`) from `index.html`.
- Remove top-level `@import 'katex/dist/katex.min.css';` from `src/index.css:1` (keep `highlight.js/styles/github-dark.css`).
- In `src/components/Preview.tsx`, replace static `import mermaid from 'mermaid'` with dynamic `import('mermaid')` inside `MermaidDiagram`, and trigger `void import('katex/dist/katex.min.css')` once when `hasMathSyntax(deferredContent)` is true (helper checking `\$|\$\$|\\\[|\\(`).
- In `vite.config.ts`, add `build.rollupOptions.output.manualChunks` isolating `mermaid`, `katex`, `codemirror`, and `highlight` into separate chunks.

- [ ] **Step 3: Rebuild and inspect split chunks**

Run: `npm run typecheck && npm run build && ls -lh dist/assets/`
Expected: `mermaid`, `katex`, and `codemirror` appear as separate chunks; `grep -i "fonts.googleapis" dist/index.html` returns no matches.

- [ ] **Step 4: Commit**

```bash
git add index.html vite.config.ts src/index.css src/components/Preview.tsx
git commit -m "perf(bundle): remove external Google Fonts, split Vite chunks, and lazy-load mermaid/katex"
```

---

### Task 6: Mode-Independent Offline Export Renderer & Print Iframe Lifecycle Fix

**Files:**
- Create: `src/utils/exportRenderer.ts`
- Modify: `src/utils/markdownUtils.ts:277-288`
- Modify: `src/components/ExportModal.tsx:1-113`
- Modify: `src/api/tauriBridge.ts:157-213`
- Modify: `src/App.tsx` (pass `activeFilePath`, `rootFolderPath`, `defaultSavePath` or `baseDir` to `ExportModal` if needed)
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `renderMarkdownForExport(markdown: string, options?: ExportRenderOptions): Promise<string>` where `ExportRenderOptions = { baseDir?: string; inlineLocalImages?: boolean; readImageBase64?: (src: string, baseDir?: string) => Promise<string>; renderMermaid?: (code: string) => Promise<string> }`
  - `generateStandaloneHTML(title: string, renderedHTML: string, options?: { katexCss?: string; lang?: 'tr' | 'en' }): string`
  - Fixed `tauriAPI.exportPDF` iframe cleanup (no 2-second premature deletion)

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**

Add tests verifying:
- `renderMarkdownForExport('# Title\n\n> [!NOTE]\n> Hello\n\nInline $E = mc^2$\n\n[Bad](javascript:alert(1))')` produces HTML containing `<h1>Title</h1>`, `callout-note`, KaTeX markup (`class="katex"`), zero `<pre># Title`, and zero `javascript:` URLs (runs directly in Node with zero DOM `.preview-content`).
- `generateStandaloneHTML('Doc', '<p>Hi</p>', { katexCss: '.katex{display:inline}' })` contains `.katex{display:inline}` and does **not** contain `fonts.googleapis.com` or `cdn.jsdelivr.net`.

- [ ] **Step 2: Run `npm test` to verify failure**

Run: `npm test`
Expected: FAIL (`exportRenderer.ts` missing; `generateStandaloneHTML` still includes Google Fonts & jsDelivr).

- [ ] **Step 3: Implement `exportRenderer.ts`, offline `generateStandaloneHTML`, `ExportModal`, and print iframe lifecycle fix**

- Create `src/utils/exportRenderer.ts` using `react-dom/server` `renderToStaticMarkup`, `react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `rehype-highlight`, and `sanitizeMarkdownUrl` (with GitHub callout divs and optional Mermaid SVG / local image base64 inlining).
- Update `generateStandaloneHTML` in `src/utils/markdownUtils.ts` to drop both `fonts.googleapis.com` and `cdn.jsdelivr.net` `<link>` tags, accept optional `katexCss` & `lang`, and inline `<style>${katexCss}</style>` when provided.
- Update `ExportModal.tsx` to import `katex/dist/katex.min.css?raw`, call `renderMarkdownForExport(markdownContent, ...)` for HTML export, PDF export, and HTML copy regardless of whether the app is in `editor`, `split`, or `preview` mode, and localize callout labels via `t(...)`.
- In `tauriBridge.ts:157-213`, remove `setTimeout(cleanup, 2000)`. Clean up the print iframe on `afterprint`, on `window` `focus` after print is triggered (short delay), or on a `120_000 ms` safety timeout.

- [ ] **Step 4: Run verification checks**

Run: `npm test && npm run typecheck && npm run build`
Expected: All tests PASS, zero type errors, clean production build.

- [ ] **Step 5: Commit**

```bash
git add src/utils/exportRenderer.ts src/utils/markdownUtils.ts src/components/ExportModal.tsx src/api/tauriBridge.ts src/App.tsx test/test-utils.js
git commit -m "fix(export): render offline HTML/PDF independently of view mode and fix premature print cleanup"
```

---

### Task 7: `App.tsx` Ref-Backed IPC Listeners, `cursorPos` Isolation, Draft-Only `Cmd+N`, `EditorState` Pruning & `ErrorBoundary`

**Files:**
- Create: `src/components/ErrorBoundary.tsx`
- Modify: `src/main.tsx:1-14`
- Modify: `src/components/Editor.tsx:18-23`, `100-145`
- Modify: `src/components/StatusBar.tsx:1-99`
- Modify: `src/App.tsx:197-249`, `491-561`, `1114-1315`, bottom JSX render of `StatusBar`

**Interfaces:**
- Consumes: Task 1 (`tauriAPI.getAppDiagnostics`), Task 2 (`tauriAPI.sessionLoadDrafts`, `tauriAPI.sessionSaveDrafts`, `tauriAPI.sessionGetPrefs`, `tauriAPI.sessionSetPref`)
- Produces:
  - `EditorHandle.dropTabState(docId: string): void`
  - `StatusBarHandle.setCursorPos(line: number, col: number): void`
  - `ErrorBoundary` wrapping `<App />` in `src/main.tsx`
  - Ref-backed single-registration `useEffect(..., [])` for `onWindowClosing`, `onMenuCommand`, and `onFileDrop`
  - Draft-only `handleNewFile` (zero `writeFile` call to `~/Documents/İsimsiz.md`) + one-time `localStorage` → `session_drafts` migration

- [ ] **Step 1: Create `ErrorBoundary.tsx` and wrap `<App />` in `src/main.tsx`**

Render a styled fallback screen with error summary, "Reload" button (`window.location.reload()`), and "Copy Error Details" button (`navigator.clipboard.writeText`). Localize copy using `translations.ts` keys.

- [ ] **Step 2: Add `dropTabState` to `Editor.tsx` and `StatusBarHandle` to `StatusBar.tsx`**

- In `Editor.tsx`, add `dropTabState: (docId: string) => { tabStatesRef.current.delete(docId); }` to `useImperativeHandle`.
- Convert `StatusBar.tsx` to `forwardRef<StatusBarHandle, StatusBarProps>` storing `cursorPos` internally, exposing `setCursorPos(line, col)`, and rendering optional `historyUnavailable?: boolean` / `autoSaveError?: string | null` warning badges.

- [ ] **Step 3: Refactor listeners, cursor updates, draft-only `Cmd+N`, and session persistence in `App.tsx`**

- Replace `cursorPos` `useState` in `App.tsx` with `statusBarRef.current?.setCursorPos(line, col)` inside `onCursorChange`.
- Store latest `handleNewFile`, `handleOpenFile`, `handleOpenFolder`, `handleCloseWorkspace`, `handleSaveFile`, `handleCloseTab`, `handleInsertFormat`, `openHistoryModal`, `openFileInTab`, `tabs`, and `activeTabId` in a ref updated each render; register `onWindowClosing`, `onMenuCommand`, and `onFileDrop` once (`[]` deps).
- Call `editorRef.current?.dropTabState(tabId)` when closing a tab.
- In `handleNewFile`, remove automatic `getDefaultDocumentsDir` / `getAvailablePath` / `writeFile` disk pre-creation; create an in-memory draft tab (`filePath: undefined`, `savedContent: ''`, `isModified: false`) and persist via debounced `sessionSaveDrafts` when `isTauri()`. On desktop startup, load `sessionLoadDrafts()` (migrating `localStorage` tabs once if DB is empty). Keep `localStorage` fallback for web-only mode.
- Call `getAppDiagnostics()` on mount and display a non-blocking warning in `StatusBar` when `!historyAvailable` or when auto-save throws.

- [ ] **Step 4: Run verification checks**

Run: `npm run typecheck && npm test`
Expected: Zero type errors and all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/ErrorBoundary.tsx src/main.tsx src/components/Editor.tsx src/components/StatusBar.tsx src/App.tsx
git commit -m "perf(app): stabilize IPC listeners, isolate cursor state, keep Cmd+N drafts in SQLite, add ErrorBoundary"
```

---

### Task 8: Shortcut Consistency (`Cmd+K`/`Cmd+P`/`Cmd+E`/`Cmd+,`) & Hardcoded Turkish i18n Cleanup

**Files:**
- Modify: `src-tauri/src/menu.rs:12`, `41-42`, `62`, `73`
- Modify: `src/App.tsx:1147-1226`
- Modify: `src/components/Preview.tsx:244`, `381-421`, `523`
- Modify: `src/components/Editor.tsx:298`
- Modify: `src/components/SettingsModal.tsx:778-781`
- Modify: `src/i18n/translations.ts`
- Modify: `README.md:115-134`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - Consistent shortcuts: `Cmd+K` (`format-link`), `Cmd+P` (`command-palette`), `Cmd+E` (`export-html`), `Cmd+,` (native menu only in Tauri mode)
  - Full TR/EN key parity with zero hardcoded Turkish strings in `Preview.tsx`, `Editor.tsx`, `SettingsModal.tsx`

- [ ] **Step 1: Add failing i18n key assertions to `test/test-utils.js`**

Require both `tr` and `en` non-empty keys for:
`preview.clickToZoom`, `preview.close`, `preview.calloutNote`, `preview.calloutTip`, `preview.calloutImportant`, `preview.calloutWarning`, `preview.calloutCaution`, `editor.imageAlt`, `settings.aboutArch`, `settings.aboutPlatform`, `settings.aboutAuthor`, `settings.aboutSource`, `status.historyUnavailable`, `status.autoSaveError`, `errorBoundary.title`, `errorBoundary.reload`, `errorBoundary.copyDetails`.

- [ ] **Step 2: Run `npm test` to verify failure**

Run: `npm test`
Expected: FAIL (new i18n keys missing).

- [ ] **Step 3: Implement shortcut unification and i18n cleanup**

- In `src-tauri/src/menu.rs`: set `command-palette` accelerator to `CmdOrCtrl+P`, `format-link` accelerator to `CmdOrCtrl+K`, and `export-html` accelerator to `CmdOrCtrl+E`.
- In `src/App.tsx`: guard `if (isElectron) return;` **before** `Cmd+,` so native menu handles `Cmd+,` once in Tauri mode; in web fallback map `Cmd+P` (and `Cmd+Shift+P`) to Command Palette, `Cmd+K` to Insert Link, and `Cmd+E` to Export Modal.
- Add all missing TR/EN keys in `src/i18n/translations.ts` (and update `titlebar.commandPalette` / `format.link` shortcut labels to `Cmd+P` / `Cmd+K`).
- Replace hardcoded Turkish strings in `Preview.tsx`, `Editor.tsx`, and `SettingsModal.tsx` with `t(...)` calls.
- Update the shortcuts table in `README.md` to match the unified bindings (including `Cmd+Shift+H` for Version History).

- [ ] **Step 4: Run verification checks**

Run: `npm test && npm run typecheck`
Expected: All tests PASS with matching TR/EN key counts, zero type errors.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/menu.rs src/App.tsx src/components/Preview.tsx src/components/Editor.tsx src/components/SettingsModal.tsx src/i18n/translations.ts README.md test/test-utils.js
git commit -m "fix(ux): unify Cmd+K/P/E shortcuts and replace hardcoded Turkish strings with i18n keys"
```

---

### Task 9: Regression Gate & Bundle Budget Script

**Files:**
- Create: `scripts/check-bundle-budget.mjs`
- Modify: `package.json` (`"check:bundle"` script)
- Test: `scripts/check-bundle-budget.mjs` + full repo verification suite

**Interfaces:**
- Produces:
  - `npm run check:bundle` validating:
    1. Zero `fonts.googleapis.com` / `cdn.jsdelivr.net` references in `dist/index.html` or entry JS.
    2. Separate non-entry chunks exist for `mermaid` and `katex`.
    3. Entry JS chunk gzip size `<= 220 KB` (or reports exact KB if exceeded and exits non-zero).

- [ ] **Step 1: Write `scripts/check-bundle-budget.mjs` and add `"check:bundle"` to `package.json`**

Use Node built-in `node:fs`, `node:path`, `node:zlib` (`gzipSync`). Print a concise table of entry chunk raw/gzip KB and lazy chunks (`mermaid`, `katex`, `codemirror`, `highlight`). Exit with code `1` on any violated assertion.

- [ ] **Step 2: Run full Phase 0 verification suite**

Run:
```bash
npm run typecheck && npm test && npm run build && npm run check:bundle && cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```
Expected: All commands exit `0` with zero warnings, zero errors, and bundle budget PASS.

- [ ] **Step 3: Commit**

```bash
git add scripts/check-bundle-budget.mjs package.json
git commit -m "ci(perf): add bundle budget and offline asset verification script"
```

---

## Self-Review Checklist
- Spec coverage: Tasks 1–9 cover every section of `2026-12-21-phase0-hardening-design.md` (4.1 → Task 1, 4.2 → Task 2, 4.3 → Task 3, 4.4 → Task 4, 4.5 → Task 6, 4.6 → Tasks 7–8, 4.7 → Task 9, Vite/fonts → Task 5).
- Review Focus coverage: All 5 Review Focus failure modes are explicitly pinned to tests in Tasks 2, 3, 4, and 6.
- Interface consistency: `openmd-asset://`, `sanitizeMarkdownUrl`, `resolve_image_bytes`, `atomic_write_file`, `session_drafts`/`app_prefs`, `get_app_diagnostics`, `dropTabState`, and `StatusBarHandle` match identically across spec and tasks.
