# Faz 2: Büyük Belge Performansı, Yazım Zanaatı & Yayınlama Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Local Qwen4 MCP Policy:** The user updated `qwen-local-agent` MCP with deterministic defaults (`temperature: 0`). Invoke `qwen_code_gen` / `qwen_refactor` / `qwen_debug` / `qwen_code_review` directly for code-writing steps without passing extra overrides (keep prompts focused on small single-file/single-function slices so local inference completes swiftly), and verify every generated snippet directly against TypeScript/Rust compilers and tests.

**Goal:** OpenMD'yi Faz 1 (`7be5561`) üzerine blok-bazlı artımlı önizleme + `data-line` çift yönlü kaydırma senkronizasyonu, CodeMirror 6 yazım ergonomisi (`closeBrackets`, `bracketMatching`, `foldGutter`, akıllı liste/görev devamı, GFM tablo hizalama), canlı `auto` macOS sistem teması, tipografi ayarları, Zen/Focus + Typewriter modu, şablonlu çok sayfalı native macOS PDF dışa aktarım (`pdf_exporter.swift`) ve Zengin Metin Kopyala (`text/html` + `text/plain`) yetenekleriyle taşımak.

**Architecture:** Sıfır yeni npm bağımlılığı ve sıfır yeni Cargo crate'i eklenir. Mevcut CodeMirror 6 paketleri, saf TS yardımcı modülleri (`previewBlocks.ts`, `scrollSync.ts`, `editorCommands.ts`, `tableFormatter.ts`, `richTextCopy.ts`), odaklı `useEditorPreferences.ts` hook'u ve `ocr_engine.swift` kalıbını izleyen `native/pdf_exporter.swift` (`WKWebView` + `NSPrintOperation`) kullanılır.

**Tech Stack:** Rust 1.90+ (edition 2024), Tauri v2.12.5, Swift (`WKWebView` + `NSPrintOperation`, macOS), React 19, TypeScript 5.8, Vite 6, CodeMirror 6 (kurulu paketler), Node built-in test runner (`--experimental-strip-types`).

**Spec:** [2026-12-22-phase2-craft-performance-design.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/.worktrees/phase2-craft-performance/docs/superpowers/specs/2026-12-22-phase2-craft-performance-design.md)

## Global Constraints

- Faz 0 & Faz 1 değişmezleri korunur: soğuk açılış `< 400 ms`, boşta RAM `< 55 MB`, giriş JS `<= 220.00 KB` gzip (`npm run check:bundle`; mevcut: `188.23 KB`), sıkı `script-src 'self'` CSP, sınırlı `openmd-asset://` ve `read_image_base64`, sıfır harici CDN.
- Sıfır yeni npm bağımlılığı (`package.json` değişmez) ve sıfır yeni Cargo crate'i (`src-tauri/Cargo.toml` değişmez).
- Tüm `src/utils/*.ts` modülleri saf `.ts` kalır (JSX yok, Vite `?raw` import yok, açık `.ts` göreli import'lar; Node `--experimental-strip-types` uyumlu).
- `history.db` `PRAGMA user_version` değiştirilmez (`2`).
- `src/App.tsx` `< 700` satır kalır (`useEditorPreferences` ile).
- `src/` içinde `0` adet `window.alert` / `window.confirm` eşleşmesi kalır.
- Tüm yeni kullanıcıya görünür metinler `src/i18n/translations.ts` içinde hem `tr` hem `en` anahtarlarıyla eşleşir.
- Web-only (`!isTauri()`) önizleme modu ve mevcut `window.print()` PDF geri düşüşü çalışmaya devam eder.

## Review Focus

1. `splitMarkdownBlocks` çitli kod bloklarını, `$$` matematiğini, GFM tablolarını, listeleri ve MDX `import`/JSX bloklarını bölmeden tutmalı; çapraz-blok başlık slug tekilliğini (`createSlugger()`) ve paylaşılan referans/dipnot tanımlarını korumalı; `500 KB` sentetik belgede tek-blok güncelleme `< 16 ms` olmalı. → **Task 1** testiyle sabitlenir.
2. Çift yönlü `data-line` scroll senkronizasyonu `createScrollSyncGuard(150)` ile ping-pong döngüsünü tamamen engellemeli ve `scrollSyncEnabled: false` iken hiçbir kaydırma tetiklememeli. → **Tasks 1 & 2** testleriyle sabitlenir.
3. `computeSmartEnter`, `computeListIndent` ve `formatGfmTable` kaçışlı boruları (`\|`), satır içi kodu (`` `a|b` ``), Türkçe karakterleri/emojileri, boş liste çıkışını ve `- [x]` → `- [ ]` devamını doğru işlemeli. → **Task 3** testiyle sabitlenir.
4. `auto` macOS sistem teması `matchMedia` değişimlerini canlı izlemeli; Zen modu `Cmd+Alt+Z` kullanmalı (`Cmd+Shift+Z` Redo asla ezilmemeli); `App.tsx < 700` satır kalmalı. → **Task 4** testiyle sabitlenir.
5. `pdf_exporter.swift` harici ağ isteklerini (`http:`/`https:`) iptal etmeli; `export_pdf_native` seçenekleri allowlist doğrulamasından geçirmeli, `0600` izinli RAII `TempFileGuard` ve `30 s` timeout kullanmalı ve hata/non-macOS durumunda mevcut `exportPDF` yazdırma diyaloğuna zarifçe düşmeli. → **Task 6** testiyle sabitlenir.

---

### Task 1: Pure-TS Block Chunker (`previewBlocks.ts`) & Scroll Sync Math (`scrollSync.ts`)

**Files:**
- Create: `src/utils/previewBlocks.ts`
- Create: `src/utils/scrollSync.ts`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `MarkdownBlock { key: string; startLine: number; endLine: number; markdown: string; headingSlugs: string[] }`
  - `SplitBlocksResult { blocks: MarkdownBlock[]; sharedDefs: string }`
  - `splitMarkdownBlocks(content: string, lineOffset?: number): SplitBlocksResult`
  - `ScrollAnchor { startLine: number; endLine: number; offsetTop: number; height: number }`
  - `mapLineToPreviewScrollTop(line: number, anchors: ScrollAnchor[], viewportHeight: number, maxScrollTop: number): number`
  - `mapPreviewScrollTopToLine(scrollTop: number, anchors: ScrollAnchor[]): number`
  - `createScrollSyncGuard(cooldownMs?: number): { claim(source: 'editor' | 'preview', now?: number): boolean; reset(): void }`

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**
  - Verify `splitMarkdownBlocks`:
    - Keeps fenced code blocks (`` ``` `` / `~~~` with blank lines inside), `$$ ... $$` math blocks, GFM tables, nested lists, blockquotes, and multi-line MDX `import`/JSX blocks intact.
    - Preserves exact 1-based `startLine`/`endLine` with non-zero `lineOffset` (frontmatter).
    - Produces unique cross-block `headingSlugs` for duplicate headings (`intro`, `intro-1`).
    - Propagates reference link definitions (`[id]: https://...`) and footnote definitions (`[^1]: ...`) to `sharedDefs` and only appends them to blocks that reference them.
    - Generates non-colliding `key` values for identical repeated blocks.
    - `500 KB` synthetic Markdown benchmark: `splitMarkdownBlocks` runs cleanly and a single-block edit measurement completes in `< 16 ms` (assert comfortably `< 50 ms` in CI/Node strip-types, log exact ms).
  - Verify `scrollSync`:
    - `mapLineToPreviewScrollTop` interpolates inside blocks, across gaps, and clamps to `[0, maxScrollTop]`.
    - `mapPreviewScrollTopToLine` maps `scrollTop` back to fractional 1-based lines (`>= 1`).
    - `createScrollSyncGuard(150)` allows same source, blocks opposite source during cooldown window, allows opposite source after cooldown, and resets cleanly.

- [ ] **Step 2: Run `npm test` to verify failure**
  - Run: `npm test`
  - Expected: FAIL (`previewBlocks.ts` / `scrollSync.ts` missing).

- [ ] **Step 3: Implement `src/utils/previewBlocks.ts` and `src/utils/scrollSync.ts`**
  - Keep both modules pure `.ts` with explicit `.ts` relative sibling imports (`./markdownUtils.ts`).
  - Use `createSlugger()` from `./markdownUtils.ts` across all blocks in document order.
  - Reuse previous fence/frontmatter conventions from `markdownUtils.ts` / `mdxUtils.ts` without duplicating fragile regexes where clean imports work.

- [ ] **Step 4: Run verification**
  - Run: `npm run typecheck && npm test`
  - Expected: Exit 0, all tests PASS including the 500 KB benchmark.

- [ ] **Step 5: Commit**
  ```bash
  git add src/utils/previewBlocks.ts src/utils/scrollSync.ts test/test-utils.js
  git commit -m "feat(perf): add pure-TS markdown block chunker and scroll sync math"
  ```

---

### Task 2: Incremental `Preview.tsx` & Bidirectional `data-line` Scroll Sync

**Files:**
- Modify: `src/components/Preview.tsx`
- Modify: `src/components/Editor.tsx` (`getTopVisibleLine`, `scrollToLineTop`, `onScrollLine`)
- Modify: `src/App.tsx` (wire `createScrollSyncGuard(150)` and `onPreviewScroll` / `onScrollLine`)
- Modify: `src/index.css` (`.preview-block` spacing without collapsing margins unexpectedly)
- Test: `test/test-utils.js`

**Interfaces:**
- Consumes: Task 1 (`splitMarkdownBlocks`, `mapLineToPreviewScrollTop`, `mapPreviewScrollTopToLine`, `createScrollSyncGuard`)
- Produces:
  - `EditorHandle`: adds `getTopVisibleLine: () => number` and `scrollToLineTop: (line: number) => void`
  - `EditorProps`: adds `onScrollLine?: (line: number) => void`
  - `PreviewProps`: adds `onPreviewScroll?: (topLine: number) => void`

- [ ] **Step 1: Write failing source-contract tests in `test/test-utils.js`**
  - Assert `Preview.tsx` uses `splitMarkdownBlocks`, wraps blocks in `React.memo` with `data-line-start` and `data-line-end`, and passes precomputed `headingSlugs`.
  - Assert `Editor.tsx` exposes `getTopVisibleLine` and `scrollToLineTop` on `EditorHandle` and supports `onScrollLine`.
  - Assert `App.tsx` uses `createScrollSyncGuard` for bidirectional sync.

- [ ] **Step 2: Run `npm test` to verify failure**

- [ ] **Step 3: Implement incremental `<PreviewBlock>` & bidirectional `data-line` sync**
  - In `Preview.tsx`:
    - Compute `frontmatter`, `lineOffset`, `mdxPreprocessed`, and `splitMarkdownBlocks(renderedMarkdown, lineOffset)` in `useMemo` on `deferredContent`.
    - Render each block via `React.memo` `PreviewBlock` with `<div className="preview-block" data-line-start={block.startLine} data-line-end={block.endLine}>`.
    - Assign heading IDs per block sequentially from `block.headingSlugs` (with `slugger` fallback).
    - Keep DOM-order checkbox indexing (`querySelectorAll('input[type="checkbox"]')`) intact across blocks.
    - Keep `FrontmatterCard` & `MdxSummaryCard` above blocks (`data-line-start="1"`).
    - Throttle `scroll` handler with `requestAnimationFrame` to measure `[data-line-start]` anchors and invoke `onPreviewScroll(topLine)`.
  - In `Editor.tsx`:
    - Implement `getTopVisibleLine()` using `view.lineBlockAtHeight(view.scrollDOM.scrollTop)` (fractional 1-based line).
    - Implement `scrollToLineTop(line)` using `view.lineBlockAt(lineObj.from).top` + fractional offset within line block.
    - Throttle `onScrollLine` with `requestAnimationFrame`.
  - In `App.tsx`:
    - Wire `scrollSyncGuardRef = useRef(createScrollSyncGuard(150))` between `handleEditorScrollLine` and `handlePreviewScrollLine`.

- [ ] **Step 4: Run verification + bundle budget check (T2 gate)**
  - Run: `npm run typecheck && npm test && npm run build && npm run check:bundle && wc -l src/App.tsx`
  - Expected: Exit 0, `entry JS <= 220.00 KB` gzip, `src/App.tsx < 700` lines.

- [ ] **Step 5: Commit**
  ```bash
  git add src/components/Preview.tsx src/components/Editor.tsx src/App.tsx src/index.css test/test-utils.js
  git commit -m "feat(perf): add incremental PreviewBlock rendering and bidirectional data-line scroll sync"
  ```

---

### Task 3: CM6 Writing Ergonomics, Smart List/Task Continuation & GFM Table Formatter

**Files:**
- Create: `src/utils/editorCommands.ts`
- Create: `src/utils/tableFormatter.ts`
- Modify: `src/components/Editor.tsx` (`closeBrackets`, `bracketMatching`, `foldGutter`, smart Enter/Tab/Shift-Tab keymap, `formatTableAtCursor` on `EditorHandle`, `Mod-Alt-t`)
- Modify: `src/components/FormattingBar.tsx` (Format Table button)
- Modify: `src/components/CommandPalette.tsx` (Format Table command)
- Modify: `src/i18n/translations.ts`, `src/index.css` (minimal theme-matched fold gutter styling)
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `computeSmartEnter(lineText: string, cursorCol: number): SmartEnterResult | null`
  - `computeListIndent(lineText: string, direction: 'indent' | 'outdent', tabSize?: number): ListIndentResult | null`
  - `findMarkdownTableRange(lines: string[], cursorLineIndex: number): { start: number; end: number } | null`
  - `parseGfmTable(tableLines: string[]): ParsedGfmTable | null`
  - `formatGfmTable(tableLines: string[]): string[] | null`
  - `EditorHandle.formatTableAtCursor: () => boolean`

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**
  - `computeSmartEnter`: bullet (`- `, `* `, `+ `), ordered (`3. ` → `4. `), task (`- [ ] ` → `- [ ] `, `- [x] ` → `- [ ] `), blockquote list (`> - item`), empty item exit (`- ` → removes marker), cursor inside prefix returns `null`.
  - `computeListIndent`: indent/outdent list & task lines by 2 spaces, clamp at col 0, return `null` on non-list lines.
  - `parseGfmTable` & `formatGfmTable`: left/center/right/none alignment, escaped `\|`, inline code `` `a|b` ``, ragged rows padded, UTF-16/Turkish/emoji column widths (`Array.from(cell).length`), invalid non-table returns `null`.
  - Assert new TR/EN keys match across `tr` and `en`.

- [ ] **Step 2: Run `npm test` to verify failure**

- [ ] **Step 3: Implement `editorCommands.ts`, `tableFormatter.ts`, and wire into `Editor.tsx` / `FormattingBar.tsx` / `CommandPalette.tsx`**
  - Enable `closeBrackets()`, `closeBracketsKeymap`, `bracketMatching()`, `foldGutter()`, `foldKeymap` from already-installed `@codemirror/autocomplete` and `@codemirror/language`.
  - Put smart Enter / Tab / Shift-Tab / `Mod-Alt-t` (`formatTableAtCursor`) in high-precedence or well-ordered CM6 `keymap.of([...])` before `defaultKeymap` / `indentWithTab` so non-list/non-table lines keep standard behavior.
  - Add Format Table action button in `FormattingBar.tsx` and command in `CommandPalette.tsx`.

- [ ] **Step 4: Run verification**
  - Run: `npm run typecheck && npm test && npm run build`
  - Expected: Exit 0, zero errors.

- [ ] **Step 5: Commit**
  ```bash
  git add src/utils/editorCommands.ts src/utils/tableFormatter.ts src/components/Editor.tsx src/components/FormattingBar.tsx src/components/CommandPalette.tsx src/i18n/translations.ts src/index.css test/test-utils.js
  git commit -m "feat(editor): add CM6 brackets/folding, smart list continuation, and GFM table formatter"
  ```

---

### Task 4: `useEditorPreferences`, Live `auto` System Theme, Typography, Zen & Typewriter Modes

**Files:**
- Create: `src/hooks/useEditorPreferences.ts`
- Modify: `src/components/Editor.tsx` (Typewriter `Compartment`, live `resolvedTheme`, `--editor-line-height`)
- Modify: `src/components/Preview.tsx` (live `resolvedTheme` for Mermaid, `--reading-max-width`, `--font-preview-active`)
- Modify: `src/components/SettingsModal.tsx` (`System` / `auto` theme option, Editor tab typography/scroll-sync/typewriter controls)
- Modify: `src/components/TitleBar.tsx` (Zen mode toggle & auto-fade hover bar + exit button)
- Modify: `src/App.tsx` (wire `useEditorPreferences`, `resolvedTheme`, `zenMode` `Cmd+Alt+Z` & `Escape`, `scrollSyncEnabled` guard)
- Modify: `src-tauri/src/menu.rs` (`View → Focus Mode`, `Typewriter Mode`, `Scroll Sync`; `Edit → Format Table`, `Copy as Rich Text` — menu event IDs prepared for Task 5 too)
- Modify: `src/i18n/translations.ts`, `src/index.css`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `ReadingWidth = 'narrow' | 'medium' | 'wide' | 'full'` (`680px` / `820px` / `980px` / `100%`)
  - `PreviewFontFamily = 'sans' | 'serif' | 'mono'`
  - `useEditorPreferences(): { readingWidth, setReadingWidth, fontFamily, setFontFamily, lineHeight, setLineHeight, scrollSyncEnabled, setScrollSyncEnabled, typewriterMode, setTypewriterMode, zenMode, setZenMode, toggleZenMode, systemIsDark }`
  - `resolvedTheme: 'dark' | 'light'`

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**
  - Assert `useEditorPreferences.ts` persists `readingWidth`, `fontFamily`, `lineHeight`, `scrollSyncEnabled`, `typewriterMode` and listens to `prefers-color-scheme: dark` `change` events.
  - Assert `App.tsx` stays `< 700` lines, passes `resolvedTheme` for `data-theme`, passes raw `theme` (`'auto'`) to `setWindowTheme`, and maps Zen Mode to `Cmd/Ctrl+Alt+Z` (never `Cmd+Shift+Z`!).
  - Assert `SettingsModal.tsx` exposes `'auto'` theme option (`Monitor` icon) and typography controls.
  - Assert `menu.rs` contains `toggle-zen-mode`, `toggle-typewriter-mode`, `toggle-scroll-sync`, `format-table`, `copy-rich-text` (TR/EN labels).

- [ ] **Step 2: Run `npm test` to verify failure**

- [ ] **Step 3: Implement `useEditorPreferences`, live `auto` theme, typography CSS vars, Zen/Focus mode, Typewriter mode, and native menu entries**
  - Ensure `document.documentElement.setAttribute('data-theme', resolvedTheme)` plus CSS vars `--reading-max-width`, `--font-preview-active`, `--editor-line-height`.
  - Zen mode hides Sidebar/TabBar/FormattingBar/StatusBar, auto-fades TitleBar (reveals on hover near top), renders floating Exit Focus button, and exits on `Escape` when no modal/palette/search is open.
  - Typewriter mode uses a CM6 `Compartment` adding `paddingBottom: '45vh'` and vertically centering active cursor lines on `selectionSet` / `docChanged`.
  - Keep `App.tsx` strictly `< 700` lines!

- [ ] **Step 4: Run verification + bundle budget check (T4 gate)**
  - Run: `npm run typecheck && npm test && npm run build && npm run check:bundle && cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && wc -l src/App.tsx`
  - Expected: All pass, `entry JS <= 220.00 KB` gzip, `src/App.tsx < 700` lines.

- [ ] **Step 5: Commit**
  ```bash
  git add src/hooks/useEditorPreferences.ts src/components/Editor.tsx src/components/Preview.tsx src/components/SettingsModal.tsx src/components/TitleBar.tsx src/App.tsx src-tauri/src/menu.rs src/i18n/translations.ts src/index.css test/test-utils.js
  git commit -m "feat(ui): add live auto system theme, typography settings, Zen/Focus and Typewriter modes"
  ```

---

### Task 5: Templated HTML Pagination & Rich Text Copy (`richTextCopy.ts`)

**Files:**
- Modify: `src/utils/markdownUtils.ts` (`ExportTemplate`, `PaperSize`, `PageOrientation`, `PageMargins`, templated CSS & `@page` pagination in `generateStandaloneHTML`)
- Create: `src/utils/richTextCopy.ts`
- Modify: `src/components/ExportModal.tsx` (template/paper/orientation/margin selectors + Copy Rich Text button)
- Modify: `src/components/CommandPalette.tsx` (Copy as Rich Text command)
- Modify: `src/App.tsx` (handle `copy-rich-text` menu command & `Cmd+Alt+C` web fallback)
- Modify: `src/i18n/translations.ts`
- Test: `test/test-utils.js`

**Interfaces:**
- Produces:
  - `ExportTemplate = 'clean' | 'academic' | 'modern'`
  - `PaperSize = 'A4' | 'Letter'`
  - `PageOrientation = 'portrait' | 'landscape'`
  - `PageMargins = 'narrow' | 'normal' | 'wide'`
  - `RichTextPayload { html: string; text: string }`
  - `buildRichTextPayload(renderedHtml: string, markdown: string): RichTextPayload`
  - `copyRichTextToClipboard(payload: RichTextPayload): Promise<'rich' | 'plain'>`

- [ ] **Step 1: Write failing tests in `test/test-utils.js`**
  - Verify `generateStandaloneHTML` emits distinct offline CSS for `clean`, `academic`, and `modern` templates, emits `@page { size: Letter landscape; margin: 12mm; }` (and defaults cleanly to `A4 portrait` / `18mm`), includes `break-after: avoid` and `break-inside: avoid`, and contains zero external CDN hosts.
  - Verify `buildRichTextPayload` strips `<script>`, inline `on*` handlers, and `javascript:` URLs while keeping safe semantic HTML and original Markdown/plain text.
  - Verify TR/EN key parity for new template/paper/margin/rich-text keys.

- [ ] **Step 2: Run `npm test` to verify failure**

- [ ] **Step 3: Implement templated HTML pagination & `richTextCopy.ts` and wire UI**
  - Extend `StandaloneHTMLOptions` backwards-compatibly (all new fields optional).
  - Implement `copyRichTextToClipboard` using `ClipboardItem` (`text/html` + `text/plain`) with graceful fallback to `navigator.clipboard.writeText(payload.text)`.
  - Wire template/paper/orientation/margin selectors & Copy Rich Text button in `ExportModal.tsx` (remember: reuse helper function for `copy-rich-text` from `App.tsx` / `CommandPalette.tsx` without duplicating `exportRenderer` setup).

- [ ] **Step 4: Run verification**
  - Run: `npm run typecheck && npm test && npm run build && wc -l src/App.tsx`
  - Expected: Exit 0, `src/App.tsx < 700` lines.

- [ ] **Step 5: Commit**
  ```bash
  git add src/utils/markdownUtils.ts src/utils/richTextCopy.ts src/components/ExportModal.tsx src/components/CommandPalette.tsx src/App.tsx src/i18n/translations.ts test/test-utils.js
  git commit -m "feat(export): add Clean/Academic/Modern HTML pagination templates and Rich Text Copy"
  ```

---

### Task 6: Native macOS Multi-Page Templated PDF (`pdf_exporter.swift` + `export_pdf_native`)

**Files:**
- Create: `src-tauri/native/pdf_exporter.swift`
- Modify: `src-tauri/build.rs` (compile `pdf_exporter.swift` → `native/pdf_exporter` on macOS when missing)
- Modify: `src-tauri/tauri.conf.json` (add `"native/pdf_exporter"` and `"native/pdf_exporter.swift"` to `bundle.resources`)
- Modify: `src-tauri/src/commands/export_ops.rs` (`PdfExportOptions`, `validate_pdf_options`, `TempFileGuard`, `resolve_pdf_exporter_path`, `export_pdf_native` + unit tests)
- Modify: `src-tauri/src/lib.rs` (register `export_ops::export_pdf_native`)
- Modify: `src/api/tauriBridge.ts`, `src/types/electron.d.ts`, `src/components/ExportModal.tsx` (use `exportPdfNative` with automatic fallback to `exportPDF` print sheet + toast + `"Show in Finder"` on saved PDF)
- Modify: `src/i18n/translations.ts`

**Interfaces:**
- Produces:
  - `PdfExportOptions { paperSize: string; orientation: string; margins: string }` (`camelCase`)
  - `export_pdf_native(app: AppHandle, html_content: String, default_name: Option<String>, default_dir: Option<String>, options: Option<PdfExportOptions>) -> Result<Option<String>, String>`
  - `window.openmdAPI.exportPdfNative?(htmlContent: string, defaultName?: string, defaultDir?: string | null, options?: { paperSize: PaperSize; orientation: PageOrientation; margins: PageMargins }): Promise<string | null>`

- [ ] **Step 1: Write failing Rust unit tests in `src-tauri/src/commands/export_ops.rs`**
  - Test `validate_pdf_options`: accepts valid `A4`/`Letter`, `portrait`/`landscape`, `narrow`/`normal`/`wide`; rejects invalid/injection strings (`"A4; rm -rf /"`, `""`, etc.).
  - Test `TempFileGuard`: creates file with `0600` permissions (on Unix) and deletes it cleanly on drop (both normal and early-return paths).

- [ ] **Step 2: Run `cargo test --manifest-path src-tauri/Cargo.toml` to verify failure**

- [ ] **Step 3: Implement `pdf_exporter.swift`, `build.rs`, `tauri.conf.json`, `export_ops.rs`, and frontend wiring**
  - `pdf_exporter.swift`:
    - Parse `--input`, `--output`, `--paper`, `--orientation`, `--margins`.
    - Offscreen `WKWebView` with `WKNavigationDelegate` allowing ONLY the input `file://` URL, `data:`, and `about:blank` (cancels all `http:` / `https:` / arbitrary external navigations).
    - Configure `NSPrintInfo` (`paperSize`, `orientation`, margins, `jobDisposition = .save`, `showsPrintPanel = false`, `showsProgressPanel = false`, output URL).
    - Wait for `didFinish`, tiny settle delay (`0.15s`), execute `webView.printOperation(with: printInfo).run()`, exit `0` if output PDF exists and is non-empty, else print error to stderr and exit non-zero.
  - `export_ops.rs`:
    - `rfd::AsyncFileDialog` Save dialog (`.pdf`).
    - Write HTML to `0600` RAII temp file, invoke binary with `30 s` `tokio::time::timeout`, verify non-empty output PDF, commit via `fs_ops::atomic_write_file`, clean temp files on drop.
  - `ExportModal.tsx`:
    - Prefer `exportPdfNative` when available; on error/missing binary, fall back gracefully to existing iframe `exportPDF` print sheet and push an informational `toast`. Show `"Show in Finder"` button on direct PDF save.

- [ ] **Step 4: Compile `pdf_exporter` (macOS) & run verification + bundle check (T6 gate)**
  - Run: `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && npm run typecheck && npm test && npm run build && npm run check:bundle`
  - If `swiftc` succeeds on macOS, also run a quick smoke test converting a minimal 2-page HTML string to a temp `.pdf` and verify `%PDF-` header (and delete temp files afterwards).

- [ ] **Step 5: Commit**
  ```bash
  git add src-tauri/native/pdf_exporter.swift src-tauri/build.rs src-tauri/tauri.conf.json src-tauri/src/commands/export_ops.rs src-tauri/src/lib.rs src/api/tauriBridge.ts src/types/electron.d.ts src/components/ExportModal.tsx src/i18n/translations.ts
  git commit -m "feat(pdf): add native macOS multi-page templated PDF exporter with graceful fallback"
  ```

---

### Task 7: Final Polish, Docs (`README.md`), Regression Audit & Full Phase 2 Gate

**Files:**
- Modify: `README.md` (document new Phase 2 shortcuts: `Cmd+Alt+T` Format Table, `Cmd+Alt+Z` Focus/Zen Mode, `Cmd+Alt+C` Copy as Rich Text, and templated PDF/typography features)
- Modify: `test/test-utils.js` (any missing Phase 2 structural checks, e.g., zero `alert`/`confirm`, `App.tsx < 700` lines, TR/EN parity, `package.json` zero new deps guard if clean)

- [ ] **Step 1: Update `README.md` & confirm all Phase 2 structural checks**
- [ ] **Step 2: Run FULL Phase 2 verification suite**
  ```bash
  npm run typecheck && npm test && npm run build && npm run check:bundle && cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings && wc -l src/App.tsx
  ```
  - Also verify `0` `window.alert`/`window.confirm` matches across `src/`, and confirm `package.json` and `src-tauri/Cargo.toml` gained **0** new dependencies.
- [ ] **Step 3: Commit**
  ```bash
  git add README.md test/test-utils.js
  git commit -m "docs(phase2): document craft, focus, and export shortcuts"
  ```

---

## Self-Review Checklist
- Spec coverage: Tasks 1–7 cover all subsections of Spec §4 (`4.1 → T1`, `4.2 → T2`, `4.3 → T3`, `4.4 → T4`, `4.5 → T5`, `4.6 → T6`, `4.7 → T7`).
- Review Focus coverage: All 5 critical failure modes pinned to explicit tests in Tasks 1, 2, 3, 4, and 6.
- Zero conflicts with Phase 0 & Phase 1 invariants: `check:bundle <= 220.00 KB` gzip, CSP `script-src 'self'`, `openmd-asset://` / `read_image_base64` confinement, zero external CDNs, zero new npm deps, zero new Cargo crates, `App.tsx < 700` lines, `0` `alert`/`confirm`, TR/EN key parity.
- Proportion: Interfaces, constants, TDD assertions, and verification gates only — concise and directly executable.
