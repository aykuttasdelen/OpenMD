# Faz 3: Seçmeli Satır-İçi Live Preview & Tekil Pano/Görsel OCR — Tasarım Dokümanı

**Tarih:** 2026-12-22  
**Dal:** `feat/phase3-live-preview-image-ocr` (`main` `156bee4` üzerinden izole worktree)  
**Proje:** OpenMD (macOS için Markdown & MDX Editörü — Rust / Tauri v2 + React 19 + TypeScript + CodeMirror 6)  
**Kapsam:** Faz 3 — CodeMirror 6 üzerinde seçmeli hafif satır-içi **Live Preview** (4. görünüm modu: `live`, `Cmd+4`, blok widget'sız, Türkçe IME & undo korumalı) ve mevcut Apple Vision `ocr_engine.swift` üzerinden **Tekil Pano & Görsel OCR** (`Cmd+Alt+V` ve `Cmd+Alt+I`, `0600` RAII `TempFileGuard`).

---

## 1. Amaç ve Neden

Faz 0 (`eef3084`), Faz 1 (`7be5561`) ve Faz 2 (`156bee4`) ile OpenMD; güvenlik/veri bütünlüğü, native macOS entegrasyonu, FSEvents harici dosya izleme, paralel arama, artımlı `<PreviewBlock>` önizleme, çift yönlü `data-line` scroll senkronizasyonu, CM6 yazım ergonomisi, canlı `auto` sistem teması, Zen/Typewriter modları ve şablonlu çok sayfalı native PDF dışa aktarım temellerini tamamladı (`src/App.tsx`: `697` satır, `entry JS`: `200.96 KB` gzip, `cargo test`: 51/51, `npm test`: 48 grup / 361 TR/EN anahtarı).

Faz 3, OpenMD'yi piyasadaki rakiplerden ayıran iki kontrollü farklılaştırıcıyı sıfır bağımlılık ve `< 55 MB` RAM bütçesiyle ekler:

1. **Hafif Satır-İçi Live Preview (4. Görünüm Modu):** Split modda iki panel yer kapladığında veya tek odak penceresinde yazarken biçimlendirilmiş başlık/kalın/eğik/kod/link/görev kutusu görünümünü doğrudan editör içinde sunar; imlecin olduğu satır ve Türkçe IME bileşim anında ham Markdown görünür.
2. **0 MB Ek Yüklü Tekil Pano & Görsel OCR:** Mevcut [ocr_engine.swift](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/native/ocr_engine.swift) yalnızca PDF dosyalarını kabul ediyor. Ekran görüntüsü (`Cmd+Ctrl+Shift+4`) veya tekil görsel dosyalarını (`.png`, `.jpg`, `.webp`, `.heic` vb.) doğrudan Apple Vision ile Markdown'a çevirip imleç konumuna ekleme olanağı henüz yok.

---

## 2. Hedefler, Hedef Dışındakiler ve Anti-Hedefler

### Hedefler
- **Faz 0/1/2 Değişmezlerini Koruma:**
  - Giriş JS paketi `<= 220.00 KB` gzip (`npm run check:bundle`; mevcut: `200.96 KB` gzip — `~19 KB` marj). Live Preview mantığı kompakt ve `codemirror` bölünmüş chunk'ıyla uyumlu tutulur.
  - **Sıfır yeni npm bağımlılığı** (`package.json` değişmez) ve **sıfır yeni Cargo crate'i** (`src-tauri/Cargo.toml` değişmez).
  - Sıkı `script-src 'self'` CSP, sınırlı `openmd-asset://` ve `read_image_base64`, `history.db` `PRAGMA user_version = 2` değişmez.
  - `src/App.tsx < 700` satır (`useAppCommands.ts` ve `useImageOcr.ts` ayrıştırmasıyla hedef `< 650` satır).
  - `src/` içinde `0` adet `window.alert`/`window.confirm` eşleşmesi.
  - Tüm `src/utils/*.ts` modülleri saf `.ts` (JSX yok, Vite `?raw` import yok, açık `.ts` göreli import'lar; Node `--experimental-strip-types` uyumlu).
  - Tam **TR / EN** anahtar eşitliği (`src/i18n/translations.ts`).
- **Türkçe IME & Undo Güvenliği:** Live Preview doküman metnine ve CM6 undo/redo geçmişine hiç dokunmaz; `view.composing === true` veya `compositionstart..compositionend` sırasında tüm dekorasyonlar devre dışı kalır.
- **Sıfır Yetim Temp Dosya:** Pano/görsel OCR sırasında oluşturulan `0600` izinli geçici dosyalar başarı, hata, iptal ve zaman aşımı yollarında `TempFileGuard` `Drop` ile garantili silinir.

### Hedef Dışındakiler (Kullanıcı Tarafından Onaylandı)
- **Pasif `[[wikilink]]` tıklama desteği:** Kapsam dışı — yalnızca standart Markdown göreli bağlantıları (`./dosya.md#baslik`) korunur.
- **CM6 içinde blok widget'lı Live Preview** (tablo, Mermaid, KaTeX, görsel blok widget'ları): Split ve Preview modlarında kalır.
- **Toplu PDF OCR kuyruğu** ve çoklu pencere (`Cmd+Shift+N`).

### Anti-Hedefler
- Görsel dekorasyon için CM6 doküman içeriğini veya undo geçmişini değiştirmek.
- `Cmd+Shift+V` (düz metin yapıştırma) veya diğer macOS sistem kısayollarını ezmek.
- `javascript:` / `vbscript:` / `data:` URL'lerini Live Preview bağlantılarından açmak.
- Türkçe IME (`ğ`, `ş`, `ı`, `İ`, `ö`, `ü`, `ç`) bileşiminde imleç sıçraması veya karakter kaybı yaratmak.
- Hata veya timeout durumunda temp dizininde OCR görsel dosyaları bırakmak.

---

## 3. Değerlendirilen Yaklaşımlar ve Seçilen Mimari

### 3.1 Live Preview (4. Görünüm Modu)
- **Seçilen Yaklaşım:** Saf CM6 `ViewPlugin` (`Decoration.mark` / `Decoration.replace`, yalnızca `view.visibleRanges` üzerinde çalışan, sıfır blok widget'lı) + saf TS ayrıştırıcı (`src/utils/livePreviewUtils.ts`).
- **Gerekçe:** Mevcut CodeMirror 6 ve RAM bütçesini (`< 55 MB`) korur; `view.composing` ve aktif satır korumalarıyla Türkçe IME ve undo güvenliği deterministik olarak sağlanır.
- **Elenen Alternatif:** Blok widget'lı tam WYSIWYG / Obsidian tarzı motor — IME zıplaması, yüksek RAM maliyeti ve paket şişmesi nedeniyle elendi.

### 3.2 Tekil Pano & Görsel OCR
- **Seçilen Yaklaşım:** Mevcut `src-tauri/native/ocr_engine.swift` dosyasına `--image <path>` ve macOS `NSPasteboard` tabanlı `--clipboard` kipleri eklenmesi + Rust `ocr_ops.rs` içinde `crate::commands::export_ops::TempFileGuard` (`0600` RAII) yeniden kullanımı.
- **Gerekçe:** Sıfır yeni Cargo/npm bağımlılığı, `WKWebView` `navigator.clipboard.read()` izin engellerini aşma, Apple Neural Engine hızlandırması ve mevcut `performOCR` mantığını yeniden kullanma.
- **Elenen Alternatif:** Yalnızca JS `navigator.clipboard.read()` — macOS `WKWebView` izin istemi ve güvenilmezlik nedeniyle elendi.

### 3.3 `[[wikilink]]`
- **Kullanıcı Kararı:** Kapsam dışı; standart Markdown göreli linkleri (`./dosya.md#baslik`) korunur.

---

## 4. Teknik Tasarım Detayları

### 4.1 Saf TS Live Preview Çözümleyicisi (`src/utils/livePreviewUtils.ts`)
- **Dışa aktarılan tipler ve fonksiyon:**
  ```ts
  export type LivePreviewDecoKind = 'mark' | 'replace';
  export interface LivePreviewDecoration {
    lineNumber: number; // 1-tabanlı
    from: number;       // satır içi 0-tabanlı başlangıç
    to: number;         // satır içi 0-tabanlı bitiş (>= from)
    kind: LivePreviewDecoKind;
    className: string;
    href?: string;      // yalnızca güvenli dış/göreli linklerde
    checked?: boolean;  // yalnızca görev kutusunda
  }
  export function computeLivePreviewDecorations(
    lines: string[],
    activeLines: ReadonlySet<number>,
    isComposing: boolean,
    options?: { activeFilePath?: string }
  ): LivePreviewDecoration[];
  ```
- **Kurallar:**
  - `isComposing === true` ise hemen `[]` döndürür.
  - Başlangıçtaki geçerli YAML frontmatter bloğunu (`parseFrontmatter` ile, `./frontmatterUtils.ts`) atlar; çitli kod blokları (`` ``` `` / `~~~`) ve çok satırlı `$$ ... $$` matematik bloklarının içindeki satırlara dokunmaz.
  - `activeLines` (imleç veya seçim aralığının değdiği tüm 1-tabanlı satırlar) atlanır — aktif satırda her zaman ham Markdown görünür.
  - Desteklenen satır-içi yapılar (tümü salt görsel, doküman değişmez):
    - ATX başlıklar (`#`–`######`): `# ` önekini `replace` ile gizle, metne `cm-lp-heading cm-lp-h{1..6}` `mark`.
    - Alıntı (`> `): `cm-lp-blockquote` satır/metin stili + önek sönümleme.
    - Görev listesi (`- [ ] `, `- [x] `, `- [X] `): `[ ]`/`[x]` işaretine görsel `cm-lp-checkbox` / `checked` dekorasyonu (blok widget'sız CSS mark veya minimal inline replacement).
    - Kalın (`**text**`, `__text__`), eğik (`*text*`, `_text_` — kelime içi `foo_bar_baz` güvenli), üstü çizili (`~~text~~`), satır-içi kod (`` `code` `` — içi yeniden ayrıştırılmaz).
    - Bağlantılar (`[label](url)`): `[` ve `](url)` kısımları `replace` ile gizlenir; `label` `cm-lp-link` ile işaretlenir. `href` yalnızca `getExternalLinkHref(url)` veya `parseRelativeMarkdownLink(url, options?.activeFilePath)` geçtiğinde eklenir (`javascript:`, `vbscript:`, `data:`, `file:`, `openmd-asset:` **asla** `href` olarak atanmaz).
  - **Sözleşme:** Dönen dizi `(lineNumber, from, to)` sırasına göre kesin sıralıdır; aynı `(lineNumber)` üzerinde `replace` aralıkları birbiriyle çakışmaz (`prev.to <= next.from`).
  - *Not:* Performans için `livePreviewUtils.ts` tüm satırların yanı sıra `startLine`/`endLine` penceresiyle de çalışabilir (`computeLivePreviewDecorationsInRange` veya `visibleRange`), böylece `500 KB` belgede yalnızca ekrandaki satırlar taranır.

### 4.2 CM6 Live Preview Eklentisi, `live` Görünüm Modu & `useAppCommands.ts`
- **Yeni dosya:** `src/components/livePreviewExtension.ts`
  - `createLivePreviewExtension({ onOpenExternalUrl, onNavigateRelativeLink, getActiveFilePath })`
  - CM6 `ViewPlugin.fromClass` ile yalnızca `view.visibleRanges` içinde dekorasyon üretir.
  - `view.composing` **ve** DOM `compositionstart` / `compositionend` dinleyicileriyle Türkçe IME bileşimi boyunca dekorasyonları anlık temizler; bileşim bittiğinde yeniden uygular.
  - `Cmd+Click` (macOS `metaKey`) veya `Ctrl+Click` bir `cm-lp-link` öğesinde yakalandığında güvenli dış bağlantıyı `onOpenExternalUrl`, göreli Markdown bağlantısını `onNavigateRelativeLink` ile açar.
  - Stil kuralları [index.css](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/index.css) içine tema değişkenleriyle (`var(--accent-primary)`, `var(--text-primary)` vb.) eklenir.
- **[Editor.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Editor.tsx):**
  - Yeni `Compartment`: `livePreviewCompartment`. Prop: `livePreview?: boolean`.
  - Hem ilk state oluşturmada, hem sekme geçişinde (`docId` değişimi / `EditorState` geri yükleme), hem de `livePreview` değiştiğinde `livePreviewCompartment.reconfigure(...)` çalışır.
  - `Cmd/Ctrl` ile `cm-lp-link` tıklamaları için callback ref (`onNavigateRelativeLinkRef`) kullanılır (memo stabilitesi korunur).
- **Görünüm Modu & Kısayol:**
  - [src/types/electron.d.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/types/electron.d.ts): `export type ViewMode = 'editor' | 'split' | 'preview' | 'live';`
  - [TitleBar.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/TitleBar.tsx): 4. düğme (`Live`, `Sparkles` veya `PenLine` ikonu, `Cmd+4`).
  - [menu.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/menu.rs): `View → Live Preview` (`view-live`, `CmdOrCtrl+4`).
  - [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx): `viewMode === 'live'` iken tam genişlik editör (`livePreview={true}`) görünür, split önizleme gizlenir.
- **`src/hooks/useAppCommands.ts` (App.tsx Ferahlatma):**
  - `App.tsx` şu an `697` satır. Klavye kısayolları (`handleKeyDown` web fallback), `onMenuCommand` dağıtıcısı ve `commands` (`CommandItem[]`) dizisi `src/hooks/useAppCommands.ts` içine taşınır; `App.tsx` **`< 650` satıra** iner ve mevcut kaynak-sözleşmesi testleri güncellenir (gevşetilmeden, Faz 1 Ruling 8 kalıbıyla).

### 4.3 `ocr_engine.swift` (`--image` & `--clipboard`) + Rust `ocr_ops.rs`
- **[src-tauri/native/ocr_engine.swift](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/native/ocr_engine.swift):**
  - Mevcut PDF argümanları bozulmadan yeni kipler eklenir:
    - `--image <path>`: Tekil görsel dosyasını `CGImageSourceCreateWithURL` ile yükler, EXIF orientation (`kCGImagePropertyOrientation`) değerini dikey/yatay piksel yönüne normalize eder (`CGContext` çizimiyle veya `VNImageRequestHandler(cgImage:orientation:)`), `performOCR` çalıştırır ve standart `OCRFinalResult` JSON'u basar.
    - `--clipboard`: `AppKit.NSPasteboard.general` üzerinden görsel verisini okur (`PNG`, `TIFF`, `JPEG` veya `readObjects(forClasses: [NSImage.self])`); pano boşsa veya görsel yoksa `{ "type": "result", "success": false, ..., "error": "CLIPBOARD_NO_IMAGE" }` JSON'u basıp non-zero çıkar. Geçici bir dosyaya ihtiyaç duymadan doğrudan bellek içi `CGImage` üzerinde `performOCR` çalıştırır.
  - Güvenlik: İsteğe bağlı `--languages tr-TR,en-US` filtresi yalnızca geçerli dil kodu biçimini (`^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?$`) kabul eder.
  - Derlenmiş ikili `src-tauri/native/ocr_engine` güncellemeden sonra `swiftc -O` ile yeniden derlenir (mevcut repo konvansiyonuyla uyumlu).
- **[src-tauri/src/commands/ocr_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/ocr_ops.rs):**
  - Sabitler & doğrulayıcılar:
    - `MAX_IMAGE_OCR_BYTES: u64 = 25 * 1024 * 1024` (`25 MiB`)
    - `ALLOWED_IMAGE_OCR_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "tiff", "tif", "heic", "bmp", "gif"]`
    - `pub fn validate_image_ocr_path(path: &Path) -> Result<PathBuf, String>`: Canonicalize edilmiş var olan normal dosya, uzantı allowlist ve `<= 25 MiB` boyut kontrolü.
    - `pub fn validate_ocr_languages(raw: &str) -> Result<String, String>`: En fazla 8 dil kodu, `^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?$` allowlist.
  - Ortak çalıştırma yardımcısı (`run_ocr_binary_with_timeout`): `30 s` `tokio::time::timeout` + `.kill_on_drop(true)` + sınırlı `stderr` (`32 KiB`).
  - Yeni IPC komutları (`lib.rs` `invoke_handler!` içine kaydedilir):
    - `ocr_image_file(app: AppHandle, image_path: String, languages: Option<String>) -> Result<OCRResult, String>`
    - `ocr_clipboard_image(app: AppHandle, languages: Option<String>, fallback_base64: Option<String>) -> Result<OCRResult, String>`
      - Varsayılan olarak `ocr_engine --clipboard` çağırır (macOS native `NSPasteboard`, WKWebView izin sorunu yok).
      - İsteğe bağlı `fallback_base64` verilirse (test/gelecek uyum) `crate::commands::export_ops::TempFileGuard::create_new("openmd-ocr", "png")` (`0600` RAII) ile diske yazıp `--image` çağırır ve çıkarken otomatik siler.
  - Mevcut `pdf_ocr` akışı ve `ocr_engine` çözümlemesi aynen korunur.

### 4.4 Frontend `useImageOcr.ts`, Kısayollar & Menü
- **Yeni hook:** `src/hooks/useImageOcr.ts`
  - `ocrBusy` ref/state koruması (eşzamanlı çift çalıştırmayı engeller).
  - `handleOcrClipboardImage()`: `ocrClipboardImage` IPC'sini çağırır; `CLIPBOARD_NO_IMAGE` durumunda `toast('info', t('ocr.clipboardNoImage'))`, başarıda `editorRef.current?.insertText(result.markdown)` + `toast('success', ...)`, boş metinde `toast('info', t('ocr.noTextFound'))`.
  - `handleOcrImageFile()`: Native `openImageDialog` (mevcut `rfd` veya yeni küçük `open_image_dialog` IPC komutu — `dialogs.rs` içine 15 satır) ile görsel dosyası seçer, `ocrImageFile` çağırır ve sonucu imlece ekler.
  - Dil parametresi: Aktif uygulama diline göre varsayılan `'tr-TR,en-US'`.
- **Kısayollar (macOS çakışmasız):**
  - `CmdOrCtrl+4` → Live Preview (`view-live`)
  - `CmdOrCtrl+Alt+V` → Panodan Görsel OCR (`ocr-clipboard-image`; `e.code === 'KeyV'` ile macOS `Option+V` `√` karakteri güvenli; **`Cmd+Shift+V` asla ezilmez**)
  - `CmdOrCtrl+Alt+I` → Görsel Dosyasından OCR (`ocr-image-file`; `e.code === 'KeyI'` ile macOS `Option+I` güvenli)
- **[src-tauri/src/menu.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/menu.rs):**
  - `File`: `ocr-clipboard-image` (`CmdOrCtrl+Alt+V`), `ocr-image-file` (`CmdOrCtrl+Alt+I`)
  - `View`: `view-live` (`CmdOrCtrl+4`)
- **[src/api/tauriBridge.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/api/tauriBridge.ts), [src/types/electron.d.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/types/electron.d.ts), [src/i18n/translations.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/i18n/translations.ts):** Yeni IPC metodları ve tam TR/EN anahtarları.

### 4.5 Yürütme Politikası & Doğrulama Kapıları
- **Yürütme:** `superpowers:subagent-driven-development` (`feat/phase3-live-preview-image-ocr`); yerel `qwen-local-agent` MCP odaklanmış dilimlerde `thinking: false, reasoning_effort: "low"` ile çağrılır (deterministik `temperature: 0` sunucuda tanımlı).
- **Doğrulama kapıları:**
  - `livePreviewUtils.ts` Türkçe IME, aktif satır, kod çiti, frontmatter, undo/doküman değişmezliği, güvenli link ve çakışmasız aralık testleri.
  - `ocr_ops.rs` birim testleri (`validate_image_ocr_path`, `validate_ocr_languages`, `TempFileGuard` `0600` temizliği).
  - Gerçek macOS `ocr_engine --image` smoke testi (küçük metinli test PNG'si oluşturup OCR çıktısını doğrulama, ardından temp PNG'yi silme) + `--clipboard` boş/görsel dışı hata kodu testi.
  - `npm run typecheck && npm test && npm run build && npm run check:bundle` (`entry JS <= 220.00 KB` gzip).
  - `cargo test --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`.
  - `wc -l src/App.tsx` (`< 700` satır, hedef `< 650`), `0` `alert`/`confirm` in `src/`, `package.json` & `src-tauri/Cargo.toml` değişmemiş (0 yeni bağımlılık).
