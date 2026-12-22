# Faz 3: Seçmeli Satır-İçi Live Preview & Tekil Pano/Görsel OCR Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Local Qwen4 MCP Policy:** Always pass `thinking: false` and `reasoning_effort: "low"` with small focused single-file/single-function slices to `qwen-local-agent` MCP (server has deterministic `temperature: 0` defaults, and default high-thinking mode times out at 3m). Verify every snippet directly against TypeScript/Rust/Swift compilers and tests.

**Goal:** OpenMD'ye sıfır yeni bağımlılıkla iki kontrollü farklılaştırıcı eklemek: CodeMirror 6 üzerinde blok widget'sız, Türkçe IME & undo korumalı hafif satır-içi **Live Preview** (4. görünüm modu: `live`, `Cmd+4`) ve mevcut `ocr_engine.swift` üzerinden **Tekil Pano & Görsel OCR** (`Cmd+Alt+V`, `Cmd+Alt+I`, `0600` RAII `TempFileGuard`).

**Architecture:** `livePreviewUtils.ts` saf TS çözümleyicisi `livePreviewExtension.ts` CM6 `ViewPlugin` tarafından yalnızca `view.visibleRanges` içinde çalıştırılır; `useAppCommands.ts` ve `useImageOcr.ts` ayrıştırmasıyla `src/App.tsx` `< 650` satıra iner. Görsel/pano OCR, mevcut `ocr_engine.swift` ikilisini `--image` ve `AppKit.NSPasteboard` `--clipboard` kipleriyle genişletip `export_ops::TempFileGuard` (`0600` RAII) ve `30 s` zaman aşımıyla çalıştırılır.

**Tech Stack:** Rust 1.90+ (edition 2024), Tauri v2.12.5, Swift (`Vision`, `ImageIO`, `AppKit`), React 19, TypeScript 5.8, Vite 6, CodeMirror 6 (kurulu paketler), Node built-in test runner (`--experimental-strip-types`).

**Spec:** [2026-12-22-phase3-live-preview-image-ocr-design.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/.worktrees/phase3-live-preview-image-ocr/docs/superpowers/specs/2026-12-22-phase3-live-preview-image-ocr-design.md)

## Global Constraints

- Faz 0, 1 ve 2 değişmezleri korunur: `entry JS <= 220.00 KB` gzip (`npm run check:bundle`; mevcut: `200.96 KB` — ~`19 KB` marj), sıkı `script-src 'self'` CSP, sınırlı `openmd-asset://` ve `read_image_base64`, `history.db` `PRAGMA user_version = 2`.
- Sıfır yeni npm bağımlılığı (`package.json` değişmez) ve sıfır yeni Cargo crate'i (`src-tauri/Cargo.toml` değişmez).
- Tüm `src/utils/*.ts` modülleri saf `.ts` kalır (JSX yok, Vite `?raw` import yok, açık `.ts` göreli import'lar).
- `src/App.tsx < 700` satır (hedef `< 650` satır); `src/` içinde `0` `alert`/`confirm` eşleşmesi; tam **TR / EN** anahtar eşitliği.
- `[[wikilink]]` kapsam dışı — yalnızca standart Markdown göreli linkleri (`./dosya.md#baslik`) desteklenir.
- macOS sistem kısayolları korunur (`Cmd+Shift+V` asla ezilmez): `Cmd+4` (Live Preview), `Cmd+Alt+V` (Pano OCR), `Cmd+Alt+I` (Görsel Dosya OCR).

## Review Focus

1. `computeLivePreviewDecorations` `isComposing === true` iken ve `activeLines` içindeki satırlarda `[]` üretmeli; YAML frontmatter, kod çitleri ve `$$` matematik bloklarını atlamalı; `foo_bar_baz` içindeki `_` karakterlerini italik saymamalı; `javascript:`/`vbscript:`/`data:`/`file:`/`openmd-asset:` URL'lerini `href` olarak **asla** yaymamalı; aralıklar sıralı ve çakışmasız olmalı. → **Task 1** testiyle sabitlenir.
2. `livePreviewExtension.ts` yalnızca `view.visibleRanges` içinde dekorasyon üretmeli, `view.composing` + `compositionstart`/`compositionend` ile Türkçe IME'yi korumalı ve CM6 doküman metni ile undo geçmişine **asla** dokunmamalı. → **Task 2** testiyle sabitlenir.
3. `ocr_engine.swift` `--image` (EXIF orientation normalizasyonu dahil) ve `--clipboard` (`NSPasteboard`, görsel yoksa `CLIPBOARD_NO_IMAGE`) kiplerini desteklemeli; `ocr_ops.rs` uzantı/`25 MiB`/dil allowlist'i, `0600` RAII `TempFileGuard`, `kill_on_drop` ve `30 s` timeout uygulamalı. → **Task 3** testi & smoke testiyle sabitlenir.
4. `useImageOcr.ts` eşzamanlı çift çalıştırmayı engellemeli (`ocrBusy`), `Cmd+Alt+V`/`Cmd+Alt+I` macOS `Option` `e.code` ile yakalanmalı (`Cmd+Shift+V` dokunulmadan kalmalı), ve `App.tsx` `< 650` satırda kalmalı. → **Task 4** testiyle sabitlenir.
5. `entry JS <= 220.00 KB` gzip bütçesi, sıfır yeni bağımlılık ve tüm Faz 0/1/2 regresyon testleri yeşil kalmalı. → **Tasks 2, 4 & 5** kapılarıyla sabitlenir.

---

### Task 1: Pure-TS Live Preview Inline Parser (`src/utils/livePreviewUtils.ts`)

**Files:**
- Create: `src/utils/livePreviewUtils.ts`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `LivePreviewDecoKind = 'mark' | 'replace'`
  - `LivePreviewDecoration { lineNumber: number; from: number; to: number; kind: LivePreviewDecoKind; className: string; href?: string; checked?: boolean }`
  - `computeLivePreviewDecorations(lines: string[], activeLines: ReadonlySet<number>, isComposing: boolean, options?: { activeFilePath?: string; startLine?: number; endLine?: number }): LivePreviewDecoration[]`

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**
  - `isComposing === true` returns `[]`.
  - `activeLines` skips cursor/selection lines completely while decorating surrounding lines.
  - Skips leading valid YAML frontmatter, fenced code blocks (`` ``` `` / `~~~`), and multi-line `$$ ... $$` math blocks.
  - Headings (`#`–`######`), blockquotes (`> `), task checkboxes (`- [ ]`, `- [x]`, `- [X]`).
  - Inline formatting: `**bold**`, `__bold__`, `*italic*`, `_italic_` (and ignores `foo_bar_baz`), `~~strike~~`, `` `code` `` (interior NOT parsed for `**` or `*`).
  - Turkish characters (`ğ`, `ş`, `ı`, `İ`, `ö`, `ü`, `ç`) preserve exact UTF-16 `from`/`to` offsets.
  - Links `[label](url)`: allows safe `https://`, `mailto:`, and valid relative `.md` links (via `getExternalLinkHref` / `parseRelativeMarkdownLink`); strips/omits `href` for `javascript:`, `vbscript:`, `data:`, `file:`, `openmd-asset:`.
  - Strictly sorted by `(lineNumber, from, to)` and non-overlapping `replace` spans (`prev.to <= next.from`).
  - `startLine`/`endLine` viewport slice produces exact 1-based `lineNumber` values while respecting upstream frontmatter/fence/math state.

- [ ] **Step 2: Run `npm test` to verify failure**
- [ ] **Step 3: Implement `src/utils/livePreviewUtils.ts`** (pure `.ts`, explicit `./frontmatterUtils.ts` and `./markdownUtils.ts` imports).
- [ ] **Step 4: Run `npm run typecheck && npm test`**
- [ ] **Step 5: Commit**
  ```bash
  git add src/utils/livePreviewUtils.ts test/test-utils.js
  git commit -m "feat(live-preview): add pure-TS inline decoration parser with IME and URL guards"
  ```

---

### Task 2: CM6 `livePreviewExtension.ts`, `live` ViewMode (`Cmd+4`) & `useAppCommands.ts`

**Files:**
- Create: `src/components/livePreviewExtension.ts`
- Create: `src/hooks/useAppCommands.tsx` (extracts `handleKeyDown` web fallback, `onMenuCommand`, and `commands: CommandItem[]` from `App.tsx` so `App.tsx` drops `< 650` lines — note `.tsx` because `CommandItem.icon` uses Lucide JSX!)
- Modify: `src/types/electron.d.ts` (`ViewMode = 'editor' | 'split' | 'preview' | 'live'`)
- Modify: `src/components/Editor.tsx` (`livePreviewCompartment`, `livePreview?: boolean`, `onNavigateRelativeLink?: ...` ref)
- Modify: `src/components/TitleBar.tsx` (4th `Live` button)
- Modify: `src/App.tsx` (use `useAppCommands`, wire `viewMode === 'live'` full-width editor with `livePreview={true}`)
- Modify: `src-tauri/src/menu.rs` (`View → Live Preview`, `view-live`, `CmdOrCtrl+4`)
- Modify: `src/i18n/translations.ts`, `src/index.css`

**Interfaces:**
- Consumes: Task 1 (`computeLivePreviewDecorations`)
- Produces:
  - `createLivePreviewExtension(opts: LivePreviewExtensionOptions): Extension`
  - `ViewMode = 'editor' | 'split' | 'preview' | 'live'`
  - `useAppCommands(...)` returning `{ commands }` and registering single-mount `onMenuCommand` & `keydown` handlers

- [ ] **Step 1: Write failing source-contract tests in `test/test-utils.js`**
  - Update earlier `App.tsx` source-contract pointers cleanly ONLY where handlers moved into `useAppCommands.tsx` (never weaken assertions — exact Ruling 8 pattern from Phase 1!).
  - Assert `livePreviewExtension.ts` uses `view.visibleRanges`, `view.composing`, `compositionstart`, `compositionend`, and never dispatches document edits (`view.dispatch({ changes: ... })`).
  - Assert `Editor.tsx` uses `livePreviewCompartment`, `ViewMode` includes `'live'`, `menu.rs` contains `view-live` (`CmdOrCtrl+4`), and `src/App.tsx < 700` lines (target `< 650`).

- [ ] **Step 2: Run `npm test` to verify failure**
- [ ] **Step 3: Implement `livePreviewExtension.ts`, `useAppCommands.tsx`, `Editor.tsx`, `TitleBar.tsx`, `App.tsx`, `menu.rs`, `translations.ts`, `index.css`**
- [ ] **Step 4: Run T2 gate:**
  `npm run typecheck && npm test && npm run build && npm run check:bundle && cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && wc -l src/App.tsx`
- [ ] **Step 5: Commit**
  ```bash
  git add src/components/livePreviewExtension.ts src/hooks/useAppCommands.tsx src/types/electron.d.ts src/components/Editor.tsx src/components/TitleBar.tsx src/App.tsx src-tauri/src/menu.rs src/i18n/translations.ts src/index.css test/test-utils.js
  git commit -m "feat(live-preview): add CM6 Live Preview mode (Cmd+4) and extract useAppCommands"
  ```

---

### Task 3: Apple Vision `--image` & `--clipboard` OCR (`ocr_engine.swift`, `ocr_ops.rs`, `dialogs.rs`)

**Files:**
- Modify: `src-tauri/native/ocr_engine.swift` (add `--image <path>`, `--clipboard` via `AppKit.NSPasteboard`, EXIF orientation normalization, `CLIPBOARD_NO_IMAGE`)
- Recompile: `src-tauri/native/ocr_engine` (`swiftc -O` matching repo tracking)
- Modify: `src-tauri/src/commands/ocr_ops.rs` (`MAX_IMAGE_OCR_BYTES`, `ALLOWED_IMAGE_OCR_EXTENSIONS`, `validate_image_ocr_path`, `validate_ocr_languages`, `run_ocr_binary_with_timeout`, `ocr_image_file`, `ocr_clipboard_image`, unit tests)
- Modify: `src-tauri/src/commands/dialogs.rs` (`open_image_dialog`)
- Modify: `src-tauri/src/lib.rs` (register `ocr_image_file`, `ocr_clipboard_image`, `open_image_dialog`)

**Interfaces:**
- Produces:
  - `validate_image_ocr_path(path: &Path) -> Result<PathBuf, String>`
  - `validate_ocr_languages(raw: &str) -> Result<String, String>`
  - `ocr_image_file(app: AppHandle, image_path: String, languages: Option<String>) -> Result<OCRResult, String>`
  - `ocr_clipboard_image(app: AppHandle, languages: Option<String>, fallback_base64: Option<String>) -> Result<OCRResult, String>`
  - `open_image_dialog() -> Result<Option<String>, String>`

- [ ] **Step 1: Write failing Rust unit tests in `src-tauri/src/commands/ocr_ops.rs`**
  - `validate_image_ocr_path`: accepts existing `.png`/`.jpg`/`.webp` under 25 MiB; rejects missing file, directory, disallowed extension (`.pdf`, `.exe`, `.sh`), oversized file (> 25 MiB), symlink pointing to disallowed extension.
  - `validate_ocr_languages`: accepts `"tr-TR,en-US"`, `"en"`; rejects `"; rm -rf /"`, empty token, > 8 entries.
  - `fallback_base64` decoding / `TempFileGuard` cleanup test (verifies invalid base64 rejected and `0600` temp file removed on drop).

- [ ] **Step 2: Run `cargo test --manifest-path src-tauri/Cargo.toml` to verify failure**
- [ ] **Step 3: Implement `ocr_engine.swift` (`--image`, `--clipboard`), recompile `ocr_engine`, implement `ocr_ops.rs`, `dialogs.rs`, `lib.rs`**
  - In `ocr_engine.swift`: use `CGImageSourceCreateWithURL` + `kCGImagePropertyOrientation` (pass mapped `CGImagePropertyOrientation` to `VNImageRequestHandler(cgImage:orientation:)`!) so rotated phone photos OCR upright; `--clipboard` reads `NSPasteboard.general` (`png`/`tiff`/`jpeg`/`NSImage`), emits `CLIPBOARD_NO_IMAGE` JSON if empty/no image.
  - In `ocr_ops.rs`: reuse `crate::commands::export_ops::TempFileGuard` (`0600` RAII), `30 s` `tokio::time::timeout`, `.kill_on_drop(true)`, bounded `stderr` (`32 KiB`).
- [ ] **Step 4: Recompile `src-tauri/native/ocr_engine` + real macOS smoke test + Rust gate**
  - Create a tiny temporary PNG containing crisp text (via Swift/CoreGraphics in temp dir), run `src-tauri/native/ocr_engine --image <tmp.png> --languages en-US`, verify `success: true` & recognized text, delete temp PNG!
  - Run `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`.
- [ ] **Step 5: Commit**
  ```bash
  git add src-tauri/native/ocr_engine.swift src-tauri/native/ocr_engine src-tauri/src/commands/ocr_ops.rs src-tauri/src/commands/dialogs.rs src-tauri/src/lib.rs
  git commit -m "feat(ocr): add single image (--image) and macOS clipboard (--clipboard) Apple Vision OCR"
  ```

---

### Task 4: Frontend `useImageOcr.ts`, Shortcuts (`Cmd+Alt+V` / `Cmd+Alt+I`), Menu & i18n

**Files:**
- Create: `src/hooks/useImageOcr.ts`
- Modify: `src/api/tauriBridge.ts` (`openImageDialog`, `ocrImageFile`, `ocrClipboardImage`)
- Modify: `src/types/electron.d.ts`
- Modify: `src/hooks/useAppCommands.tsx` (wire `ocr-clipboard-image` `Cmd+Alt+V`, `ocr-image-file` `Cmd+Alt+I`, macOS `Option` `e.code === 'KeyV'` / `'KeyI'`, Command Palette items)
- Modify: `src/App.tsx` (connect `useImageOcr`)
- Modify: `src-tauri/src/menu.rs` (`File → OCR from Clipboard`, `OCR from Image...`)
- Modify: `src/i18n/translations.ts`
- Test: `test/test-utils.js`

- [ ] **Step 1: Write failing source-contract tests in `test/test-utils.js`**
  - Assert `useImageOcr.ts` guards concurrent runs (`ocrBusyRef`), handles `CLIPBOARD_NO_IMAGE`, inserts OCR text via `editorRef.current?.insertText`.
  - Assert `useAppCommands.tsx` uses `Cmd+Alt+V` (`KeyV`) & `Cmd+Alt+I` (`KeyI`) and NEVER overrides `Cmd+Shift+V`.
  - Assert `menu.rs` has `ocr-clipboard-image` (`CmdOrCtrl+Alt+V`) and `ocr-image-file` (`CmdOrCtrl+Alt+I`).
  - Assert full TR/EN key parity & `src/App.tsx < 700` lines.

- [ ] **Step 2: Run `npm test` to verify failure**
- [ ] **Step 3: Implement `useImageOcr.ts` and wire IPC, menu, commands, and TR/EN keys**
- [ ] **Step 4: Run T4 gate:**
  `npm run typecheck && npm test && npm run build && npm run check:bundle && cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && wc -l src/App.tsx`
- [ ] **Step 5: Commit**
  ```bash
  git add src/hooks/useImageOcr.ts src/api/tauriBridge.ts src/types/electron.d.ts src/hooks/useAppCommands.tsx src/App.tsx src-tauri/src/menu.rs src/i18n/translations.ts test/test-utils.js
  git commit -m "feat(ocr): wire clipboard/image OCR hook, menu items, and non-conflicting shortcuts"
  ```

---

### Task 5: Docs (`README.md`), Phase 3 Structural Gate & Final Verification

**Files:**
- Modify: `README.md` (document `Cmd+4` Live Preview, `Cmd+Alt+V` OCR from Clipboard, `Cmd+Alt+I` OCR from Image)
- Modify: `test/test-utils.js` (Phase 3 gate: zero new deps, `App.tsx < 700`, `README.md` docs)

- [ ] **Step 1: Update `README.md` & add Phase 3 gate test in `test/test-utils.js`**
- [ ] **Step 2: Run FULL Phase 3 verification suite:**
  `npm run typecheck && npm test && npm run build && npm run check:bundle && cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && wc -l src/App.tsx`
  Confirm `0` `alert`/`confirm` in `src/`, `package.json` & `src-tauri/Cargo.toml` unchanged.
- [ ] **Step 3: Commit**
  ```bash
  git add README.md test/test-utils.js
  git commit -m "docs(phase3): document Live Preview and clipboard/image OCR shortcuts"
  ```

---

## Self-Review Checklist
- Spec coverage: Tasks 1–5 cover all subsections of Spec §4 (`4.1 → T1`, `4.2 → T2`, `4.3 → T3`, `4.4 → T4`, `4.5 → T5`).
- Review Focus coverage: All 5 critical failure modes pinned to tests in Tasks 1–5.
- Zero conflicts with Phase 0/1/2 invariants: `check:bundle <= 220.00 KB` gzip, CSP `script-src 'self'`, `openmd-asset://` / `read_image_base64` confinement, zero new npm/Cargo deps, `App.tsx < 700` lines, `0` `alert`/`confirm`, TR/EN parity, `[[wikilink]]` excluded.
