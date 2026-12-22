# Faz 2: Büyük Belge Performansı, Yazım Zanaatı & Yayınlama — Tasarım Dokümanı

**Tarih:** 2026-12-22  
**Dal:** `feat/phase2-craft-performance` (`main` `7be5561` üzerinden izole worktree)  
**Proje:** OpenMD (macOS için Markdown & MDX Editörü — Rust / Tauri v2 + React 19 + TypeScript + CodeMirror 6)  
**Kapsam:** Faz 2 — Blok-bazlı artımlı önizleme + `data-line` çift yönlü kaydırma senkronizasyonu, CodeMirror 6 yazım ergonomisi (`closeBrackets`, `bracketMatching`, `foldGutter`, akıllı liste/görev devamı, GFM tablo hizalama), Zen/Focus + Typewriter modu, tipografi ayarları, canlı `auto` macOS sistem teması, şablonlu çok sayfalı native macOS PDF dışa aktarım (`pdf_exporter.swift`) ve Zengin Metin Kopyala (`text/html` + `text/plain`).

---

## 1. Amaç ve Neden

Faz 0 (`eef3084`) ve Faz 1 (`7be5561`) ile OpenMD'nin güvenlik, veri bütünlüğü, native macOS dosya/menü entegrasyonu, FSEvents harici dosya izleyicisi, paralel çalışma alanı araması ve modüler hook mimarisi (`src/App.tsx`: `677` satır, `entry JS`: `188.23 KB` gzip, `cargo test`: 47/47, `npm test`: 37 grup / 314 TR/EN anahtarı) oturdu. Ancak uzun belgelerde yazım akıcılığı ve günlük yayıncılık zanaatında şu boşluklar sürüyor:

1. **Tüm AST'nin Her Düzenlemede Yeniden Ayrıştırılması:** [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx) tek bir `<ReactMarkdown>` ağacı kullandığından `500 KB` civarı teknik belgelerde tek karakterlik düzenleme bile tüm dokümanın yeniden ayrıştırılmasına yol açıyor.
2. **Tek Yönlü ve Yüzdesel Kaydırma Senkronizasyonu:** [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx#L195-L200) yalnızca `scrollPercentage` oranıyla editörden önizlemeye tek yönlü kaydırma yapıyor; görsel/diyagram/tablo yoğun belgelerde iki panel birbirinden kopuyor ve önizlemeden editöre ters senkronizasyon yok.
3. **Eksik CM6 Yazım Ergonomisi:** `@codemirror/autocomplete`, `@codemirror/language` ve `@codemirror/commands` kurulu olmasına rağmen [Editor.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Editor.tsx#L332-L352) içinde `closeBrackets`, `bracketMatching`, `foldGutter`, akıllı liste/görev devamı, liste içi `Tab`/`Shift+Tab` girintilemesi ve GFM tablo hizalama bulunmuyor.
4. **Yarı Hazır `auto` macOS Sistem Teması:** [lib.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/lib.rs#L219-L250) `NSAppearance` için `None` (sistem) modunu desteklese de [SettingsModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/SettingsModal.tsx#L381-L400) `"Sistem"` seçeneği sunmuyor, [index.css](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/index.css#L44-L70) yalnızca `[data-theme='light']` tanımlıyor ve [Editor.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Editor.tsx#L457-L465) / [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx#L409) canlı `prefers-color-scheme` değişikliklerini dinlemiyor.
5. **Eksik Tipografi, Odak ve Typewriter Modları:** Okuma genişliği (`max-width`), font ailesi (`sans`/`serif`/`mono`), satır aralığı (`line-height`), dikkat dağıtmayan Zen/Focus modu ve aktif satırı dikeyde ortalayan Typewriter modu henüz yok.
6. **Sadece Yazdırma Diyaloglu PDF & Eksik Zengin Metin Kopyalama:** [tauriBridge.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/api/tauriBridge.ts#L190-L288) PDF dışa aktarımı gizli iframe `window.print()` ile yapıyor; şablon/kağıt boyutu/yön/kenar boşluğu seçimi ve doğrudan `.pdf` diske yazma yok. [ExportModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/ExportModal.tsx#L153-L165) yalnızca ham HTML metni kopyalıyor; Word/Notion/Apple Mail'e yapıştırılabilir `text/html` + `text/plain` Zengin Metin Kopyala bulunmuyor.

---

## 2. Hedefler, Hedef Dışındakiler ve Anti-Hedefler

### Hedefler
- **Faz 0 & Faz 1 Değişmezlerini Koruma:**
  - Giriş JS paketi `<= 220.00 KB` gzip (`npm run check:bundle`; mevcut: `188.23 KB` gzip — `~31.77 KB` marj).
  - **Sıfır yeni npm bağımlılığı** (`package.json` değişmez) ve **sıfır yeni Cargo crate'i** (`src-tauri/Cargo.toml` değişmez).
  - Sıkı `script-src 'self'` CSP, sınırlı `openmd-asset://` ve `read_image_base64`, sıfır harici CDN.
  - `src/App.tsx < 700` satır, `src/` içinde `0` adet `window.alert`/`window.confirm` çağrısı.
  - Tüm yeni kullanıcıya görünür metinlerde tam **TR / EN** anahtar eşitliği (`src/i18n/translations.ts`).
  - Tüm `src/utils/*.ts` modülleri saf `.ts` (JSX yok, Vite `?raw` import yok, açık `.ts` göreli import'lar; Node `--experimental-strip-types` uyumlu).
  - `history.db` `PRAGMA user_version` değiştirilmez (`2`).
- **Büyük Belge Performansı:** `500 KB` sentetik Markdown belgesinde tek bir bloğun düzenlenmesi saf TS blok bölücü ve artımlı `React.memo` bloklarıyla **`< 16 ms`** içinde tamamlanır.
- **Hassas Çift Yönlü Senkronizasyon:** `data-line-start` / `data-line-end` blok sınırlarıyla görsel/diyagram/tablo içeren belgelerde hem editör → önizleme hem önizleme → editör kaydırma geri bildirimsiz (ping-pong'suz) çalışır.
- **Yüksek Zanaatlı Yazım:** `closeBrackets`, `bracketMatching`, `foldGutter`, akıllı liste/görev devamı, `Tab`/`Shift+Tab` girintileme, GFM tablo hizalama, Zen/Focus + Typewriter modu, tipografi ayarları ve canlı `auto` macOS sistem teması.
- **Yayıncılık Kalitesi:** Gerçek çok sayfalı A4/Letter sayfalamalı macOS native PDF dışa aktarım (Temiz / Akademik / Modern şablonları, yön ve kenar boşluğu) + şablonlu HTML çıktısı + Zengin Metin Kopyala (`text/html` + `text/plain`).

### Hedef Dışındakiler (Faz 2)
- CodeMirror 6 üzerinde seçmeli satır-içi **Live Preview** (4. görünüm modu — Faz 3).
- Apple Vision **Tekil Pano/Görsel OCR** (`--image` — Faz 3).
- Çoklu pencere (`Cmd+Shift+N`), `/` slash komutları, tam WYSIWYG motoru (ProseMirror/TipTap/Milkdown), harici Pandoc köprüsü ve Obsidian Backlinks/Graf görünümü.

### Anti-Hedefler
- macOS sistem kısayollarıyla çakışan bağlamalar tanımlamak (ör. `Cmd+Shift+Z` Redo'dur — Zen modu için **asla** kullanılmaz).
- `pdf_exporter.swift` içinde harici ağ isteklerine veya rastgele dosya erişimine izin vermek.
- Giriş JS paketini `220.00 KB` gzip üstüne taşıyacak kod veya kütüphane eklemek.
- Web-only (`!isTauri()`) önizleme modunu veya mevcut `window.print()` geri düşüşünü kırmak.

---

## 3. Değerlendirilen Yaklaşımlar ve Seçilen Mimari

### 3.1 Native macOS Çok Sayfalı Şablonlu PDF Motoru
- **Yaklaşım A — Rust içi `objc2-web-kit` + `WKWebView.createPDF`:** Ek yardımcı ikili gerektirmez; ancak `createPDF` tek uzun (sayfalamasız) PDF üretir ve çok sayfalı `NSPrintOperation` FFI'ı ana Tauri olay döngüsünde bloklama/reentrancy riski taşır.
- **Yaklaşım B — Yalnızca CSS `@page` şablonları + mevcut iframe `window.print()`:** En az kod ancak kullanıcıya tek tıkla doğrudan `.pdf` kaydetme deneyimi sunmaz.
- **Yaklaşım C (Seçilen) — Derlenmiş küçük Swift yardımcısı (`src-tauri/native/pdf_exporter.swift`, `WKWebView` + `NSPrintOperation`):** Mevcut [build.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/build.rs) / [ocr_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/ocr_ops.rs) kalıbını yeniden kullanır; sıfır ek crate ile gerçek çok sayfalı A4/Letter sayfalamalı PDF'i (`jobDisposition = .save`, `showsPrintPanel = false`) doğrudan diske atomik kaydeder. Yardımcı yoksa veya hata verirse mevcut iframe yazdırma diyaloğuna zarifçe geri düşer.

### 3.2 Blok-Bazlı Artımlı Önizleme ve Çift Yönlü Scroll
- **Yaklaşım A — Tek `<ReactMarkdown>` + `rehype` `data-line` eklentisi:** Daha az kod; ancak `500 KB` belgede her tuşta tüm AST yeniden ayrıştırılır (`< 16 ms` hedefini karşılamaz).
- **Yaklaşım B (Seçilen) — Saf TS Üst-Düzey Blok Bölücü (`src/utils/previewBlocks.ts`) + `React.memo` `<PreviewBlock>` + `src/utils/scrollSync.ts`:** Belgeyi satır aralıklı üst-düzey bloklara böler; düzenlemede yalnızca içeriği değişen blok yeniden işlenir. Bloklar arası başlık slug tekilliği (`createSlugger()`) ve paylaşılan referans link / dipnot tanımları (`[id]: url`, `[^fn]: ...`) korunur.

### 3.3 Yazım Zanaatı, Tipografi ve Odak Yönetimi
- **Seçilen Yaklaşım:** Hali hazırda kurulu CM6 paketleri (`@codemirror/autocomplete`, `@codemirror/language`, `@codemirror/commands`) + saf TS `editorCommands.ts` & `tableFormatter.ts` + yeni `src/hooks/useEditorPreferences.ts` hook'u. Tüm tercih state'i [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx) dışına alınarak `App.tsx < 700` satır sınırı korunur.

---

## 4. Teknik Tasarım Detayları

### 4.1 Saf TS Blok Bölücü & Kaydırma Matematiği (`src/utils/previewBlocks.ts`, `src/utils/scrollSync.ts`)
- **`src/utils/previewBlocks.ts`:**
  - `export interface MarkdownBlock { key: string; startLine: number; endLine: number; markdown: string; headingSlugs: string[]; }`
  - `export interface SplitBlocksResult { blocks: MarkdownBlock[]; sharedDefs: string; }`
  - `splitMarkdownBlocks(content: string, lineOffset = 0): SplitBlocksResult`
    - Sınır kuralları:
      - Çitli kod blokları (`` ``` `` / `~~~`, açılış uzunluğu ve karakteri eşleşene dek bölünmez).
      - Ekran matematiği (`$$ ... $$`, açılış/kapanış tek blokta kalır).
      - GFM tabloları (başlık + ayırıcı + gövde satırları tek blok).
      - Blok alıntılar (`>` ardışık/boş olmayan satırlar), listeler (madde, sıralı, görev ve girintili devam satırları), yatay çizgiler ve MDX `import`/`export`/çok satırlı JSX blokları (bölünmeden tek blok).
      - Normal paragraflar boş satır sınırında bölünür; başlıklar (`#`–`######`) ayrı blok olur.
    - **Çapraz-blok doğruluk:**
      - `headingSlugs`: Her blok için `createSlugger()` tek sefer tüm bloklar üzerinde yürütülerek önceden hesaplanır (iki ayrı bloktaki aynı başlıklarda `-1`, `-2` tekilliği bozulmaz).
      - `sharedDefs`: Belge genelindeki referans bağlantı tanımları (`^\[[^\]]+\]:\s+\S+`) ve dipnot tanımları (`^\[\^[^\]]+\]:`) toplanır; yalnızca `[ref]` / `[^fn]` kullanan bloğun sonuna render sırasında eklenir (böylece tek satırlık referans tanımı değişmediğinde diğer blokların `React.memo` anahtarı bozulmaz; yalnızca kullanan bloklar güncellenir).
    - `startLine` ve `endLine` 1-tabanlı editör satır numaralarıdır (`lineOffset`, YAML frontmatter varsa [frontmatterUtils.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/utils/frontmatterUtils.ts) ile atlanan satır sayısını taşır).
    - **Önbellekli kararlı `key`:** Blok içeriği + `headingSlugs` + ilgili `sharedDefs` imzasıyla önceki çalıştırmadaki eşleşen blok nesnesi referansı korunabilir (`reusePreviousBlocks`), ancak React `key` olarak pozisyon/satır bağımsız deterministik hash + tekrar sayacı veya blok indeksi kullanılır (aynı içeriğe sahip iki blok çakışmaz).
- **`src/utils/scrollSync.ts`:**
  - `export interface ScrollAnchor { startLine: number; endLine: number; offsetTop: number; height: number; }`
  - `mapLineToPreviewScrollTop(line: number, anchors: ScrollAnchor[], viewportHeight: number, maxScrollTop: number): number` — İlgili `startLine <= line <= endLine` bloğu içinde doğrusal enterpolasyon; bloklar arası boşluklarda en yakın iki çapa arasında doğrusal enterpolasyon; sonuç `[0, maxScrollTop]` aralığına sıkıştırılır.
  - `mapPreviewScrollTopToLine(scrollTop: number, anchors: ScrollAnchor[]): number` — Verilen `scrollTop` değerinin düştüğü çapa içinde kesirli satır enterpolasyonu (`>= 1`).
  - `createScrollSyncGuard(cooldownMs = 150)` — `{ claim(source: 'editor' | 'preview', now?: number): boolean; reset(): void }` döndürür; bir panel kaydırma başlattığında karşı panelin programatik `scroll` olayını `150 ms` boyunca yutar (ping-pong önleme).

### 4.2 Artımlı `Preview.tsx` & Çift Yönlü Scroll (`Preview.tsx`, `Editor.tsx`, `App.tsx`)
- **[Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx):**
  - `PreviewBlock`: `React.memo` ile sarılı; `data-line-start={block.startLine}` ve `data-line-end={block.endLine}` taşıyan `<div className="preview-block">`.
  - Her blok kendi önceden hesaplanmış `headingSlugs` dizisinden sırayla başlık `id` atar (blok yeniden render olduğunda slug sayacı kaymaz).
  - Görev kutusu tıklama (`onToggleTask`) mevcut DOM sırası (`querySelectorAll('input[type="checkbox"]')`) yaklaşımını korur; bloklar bölünmüş olsa da indeks belge geneliyle birebir aynıdır.
  - Blok sayısı için `useMemo` + `useDeferredValue(content)` kullanılır. Frontmatter ve MDX özet kartları en üstte kalır (`data-line-start="1"`).
  - `onPreviewScroll?: (topLine: number) => void` prop'u; `scroll` dinleyicisi `rAF` ile sınırlandırılmış şekilde `[data-line-start]` çapalarını ölçüp `mapPreviewScrollTopToLine` ile üst görünür satırı bildirir.
- **[Editor.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Editor.tsx):**
  - `EditorHandle` genişletilir:
    - `getTopVisibleLine: () => number` (`view.lineBlockAtHeight(view.scrollDOM.scrollTop)` → 1-tabanlı satır)
    - `scrollToLineTop: (line: number) => void` (`view.lineBlockAt(lineObj.from).top` + kesirli satır desteği)
    - `formatTableAtCursor: () => boolean`
  - `onScrollLine?: (line: number) => void` prop'u (`rAF` ile throttle edilmiş).
- **[App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx):**
  - `createScrollSyncGuard(150)` ref'i üzerinden `editor → preview` ve `preview → editor` bağlantısı kurulur.
  - `scrollSyncEnabled` (`useEditorPreferences`) `false` ise iki yönlü kaydırma tamamen devre dışı kalır.
  - *Builder kararı:* Mevcut `onScroll(percentage)` imzası geriye uyum için opsiyonel olarak tutulabilir veya testler güncellenerek temizlenir; üretimde yalnızca `scrollSyncEnabled` açıkken `data-line` senkronizasyonu çalışır.

### 4.3 CodeMirror 6 Yazım Ergonomisi (`editorCommands.ts`, `tableFormatter.ts`, `Editor.tsx`)
- **Kurulu CM6 Eklentileri (Sıfır yeni paket):**
  - `@codemirror/autocomplete`: `closeBrackets()`, `closeBracketsKeymap`
  - `@codemirror/language`: `bracketMatching()`, `foldGutter()`, `foldKeymap`
  - Markdown için `codeFolding` desteği `@codemirror/lang-markdown` üzerinden otomatik gelir; katlama ikonları CSS ile minimal ve tema uyumlu stillendirilir.
- **`src/utils/editorCommands.ts` (saf `.ts`):**
  - `computeSmartEnter(lineText: string, cursorCol: number): { insertText: string; replaceFromCol?: number; replaceToCol?: number; cursorOffset: number } | null`
    - Desteklenen desenler (opsiyonel `> ` alıntı öneki dahil):
      - Madde işaretli liste: `- `, `* `, `+ `
      - Sıralı liste: `1. `, `2. ` → otomatik `n + 1`
      - Görev listesi: `- [ ] ` veya `- [x] ` / `- [X] ` → her zaman `- [ ] ` olarak devam eder
      - Boş liste maddesinde `Enter` basılırsa madde işaretini kaldırır (listeden temiz çıkış).
      - İmleç satırın başında/önek içindeyse `null` döner (varsayılan `Enter` çalışır).
  - `computeListIndent(lineText: string, direction: 'indent' | 'outdent', tabSize = 2): { fromCol: number; toCol: number; insertText: string } | null`
    - Yalnızca liste/görev satırlarında `Tab` / `Shift+Tab` ile 2 boşluk ekler/çıkarır; diğer satırlarda mevcut `indentWithTab` çalışmaya devam eder.
- **`src/utils/tableFormatter.ts` (saf `.ts`):**
  - `findMarkdownTableRange(lines: string[], cursorLineIndex: number): { start: number; end: number } | null`
  - `parseGfmTable(tableLines: string[]): { rows: string[][]; alignments: ('left' | 'center' | 'right' | 'none')[] } | null`
    - Kaçışlı boru (`\|`) ve satır içi kod (`` `a|b` ``) içindeki boruları sütun ayırıcı olarak bölmez.
    - Ayırıcı satır (`:---`, `:---:`, `---:`, `---`) doğrulanır.
  - `formatGfmTable(tableLines: string[]): string[] | null`
    - Genişlik hesabı `Array.from(cell).length` (UTF-16 surrogate / emoji / Türkçe karakter güvenli grapheme-benzeri uzunluk; ek bağımlılık yok).
    - Hizalama belirteçlerini (`:---`, `:---:`, `---:`) korur; eksik hücreleri boş string ile tamamlar.
- **Kısayol:** `formatTableAtCursor()` `EditorHandle` üzerinde sunulur ve **`Mod-Alt-t`** (`Cmd+Alt+T`) ile tetiklenir (macOS sistem kısayoluyla çakışmaz). `FormattingBar.tsx` ve `CommandPalette.tsx` üzerinden de erişilebilir.

### 4.4 `useEditorPreferences`, Canlı `auto` Sistem Teması, Tipografi, Zen & Typewriter Modu
- **Yeni hook:** `src/hooks/useEditorPreferences.ts`
  - `localStorage` anahtarları (`openmd-*`, küçük UI tercihleri — `history.db` `user_version` değişmez):
    - `openmd-reading-width`: `'narrow' | 'medium' | 'wide' | 'full'` (varsayılan `'medium'` = `820px`; `'narrow'` = `680px`, `'wide'` = `980px`, `'full'` = `100%`)
    - `openmd-font-family`: `'sans' | 'serif' | 'mono'` (varsayılan `'sans'`, yalnızca sistem/yerel font yığınları — sıfır harici CDN)
    - `openmd-line-height`: sayı (`1.4` – `2.0`, adım `0.05`, varsayılan `1.65`)
    - `openmd-scroll-sync`: boolean (varsayılan `true`)
    - `openmd-typewriter-mode`: boolean (varsayılan `false`)
  - **Canlı `auto` macOS Sistem Teması:**
    - `theme` değeri (`'dark' | 'light' | 'auto'`) `window.electronAPI?.setWindowTheme?.(theme)` ile native `NSAppearance`'a olduğu gibi iletilir.
    - `useSystemDarkMode()` (`window.matchMedia('(prefers-color-scheme: dark)')` + `addEventListener('change', ...)`) ile `resolvedTheme: 'dark' | 'light'` hesaplanır.
    - `document.documentElement.setAttribute('data-theme', resolvedTheme)` atanır (böylece [index.css](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/index.css) içindeki `[data-theme='light']` kuralları `auto` modunda da sorunsuz çalışır), `Editor.tsx` `oneDark` ve `Preview.tsx` Mermaid `theme` değeri `resolvedTheme` alır.
  - **CSS Değişkenleri:** Kök elemanda `--reading-max-width`, `--font-preview-active`, `--editor-line-height` güncellenir; [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx) `.preview-content` ve [Editor.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Editor.tsx) `.cm-scroller` bu değişkenleri kullanır.
- **Zen / Focus Modu (`zenMode`):**
  - Kısayol: **`Cmd+Alt+Z`** (`Mod-Alt-z` — **asla** `Cmd+Shift+Z` değil, macOS Redo).
  - Açıkken: `Sidebar`, `TabBar`, `FormattingBar` ve `StatusBar` gizlenir; `TitleBar` otomatik saydamlaşır ve fare üst kenara geldiğinde belirir; sağ üstte zarif `"Odak Modundan Çık"` / `"Exit Focus Mode"` hap butonu yer alır.
  - Başka açık modal/palet/arama yokken `Escape` Zen modundan çıkar.
- **Typewriter Modu (`typewriterMode`):**
  - CM6 `Compartment` ile yönetilir: açıkken `.cm-content` alt dolgusu `45vh` olur ve aktif seçim/imleç değişiminde aktif satır görünüm yüksekliğinin ortasına yumuşak kaydırılır (`EditorView.scrollIntoView(pos, { y: 'center' })` veya `scrollDOM.scrollTop` doğrudan hizalama).
- **UI & Menü:**
  - [SettingsModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/SettingsModal.tsx): Genel sekmesine **Sistem (`auto`)** tema butonu (`Monitor` ikonu); Editör sekmesine Okuma Genişliği, Yazı Tipi, Satır Aralığı, Çift Yönlü Kaydırma Senkronizasyonu ve Typewriter Modu kontrolleri.
  - [TitleBar.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/TitleBar.tsx), [menu.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/menu.rs) (`View → Focus Mode`, `Typewriter Mode`, `Scroll Sync`; `Edit → Format Table`, `Copy as Rich Text`) ve [CommandPalette.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/CommandPalette.tsx) güncellenir.
  - *Builder kararı:* `theme` değiştirme düğmesi `TitleBar`'da `dark ↔ light ↔ auto` yerine mevcut tek tık açık/koyu geçişini bozmadan `resolvedTheme === 'dark' ? 'light' : 'dark'` olarak davranır; `auto` seçimi `SettingsModal` ve `CommandPalette`'ten yapılır.

### 4.5 Şablonlu HTML Çıktısı & Zengin Metin Kopyala (`markdownUtils.ts`, `richTextCopy.ts`)
- **`StandaloneHTMLOptions` genişletmesi ([markdownUtils.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/utils/markdownUtils.ts#L619-L628)):**
  ```ts
  export type ExportTemplate = 'clean' | 'academic' | 'modern';
  export type PaperSize = 'A4' | 'Letter';
  export type PageOrientation = 'portrait' | 'landscape';
  export type PageMargins = 'narrow' | 'normal' | 'wide';

  export interface StandaloneHTMLOptions {
    katexCss?: string;
    lang?: 'tr' | 'en';
    exportTemplate?: ExportTemplate;
    paperSize?: PaperSize;
    orientation?: PageOrientation;
    margins?: PageMargins;
  }
  ```
  - **Şablonlar (tamamı çevrimdışı sistem font yığınlarıyla):**
    - `clean`: Minimal sans-serif, sade başlık çizgileri, geniş nefes alanı (varsayılan — mevcut çıktıyla uyumlu).
    - `academic`: Serif gövde (`Georgia, "Times New Roman", serif`), ortalanmış `h1`, iki yana yaslı paragraflar, `break-after: avoid` başlıklar, kompakt tablo ve alıntılar.
    - `modern`: Koyu vurgu renkli başlık bandı, keskin sans-serif tipografi, modern kart gölgeleri ve renkli callout/tablo başlıkları.
  - **Sayfalama CSS (`@page`):** `size: A4 portrait` vb. ve kenar boşluğu (`narrow`: `12mm`, `normal`: `18mm`, `wide`: `26mm`); `h1–h4 { break-after: avoid; }`, `pre, blockquote, table, .callout, .mermaid-wrapper { break-inside: avoid; }`.
- **`src/utils/richTextCopy.ts` (saf `.ts`):**
  - `export interface RichTextPayload { html: string; text: string; }`
  - `buildRichTextPayload(renderedHtml: string, markdown: string): RichTextPayload` — `renderedHtml` içindeki `<script>`, `on*` özniteliklerini ve `javascript:` şemalı URL'leri temizleyen hafif güvenlik süzgeciyle (her ne kadar `exportRenderer` zaten güvenli çıktı üretse de savunma derinliği) HTML + düz metin çifti üretir.
  - `copyRichTextToClipboard(payload: RichTextPayload): Promise<'rich' | 'plain'>` — `ClipboardItem` ve `navigator.clipboard.write` mevcutsa `text/html` + `text/plain` yazar (`'rich'`), değilse/başarısız olursa `navigator.clipboard.writeText(payload.text)` yedek yolunu kullanır (`'plain'`).
  - Erişim: `Cmd+Alt+C`, `Edit → Copy as Rich Text`, `CommandPalette` ve `ExportModal` butonu.

### 4.6 Native macOS Çok Sayfalı Şablonlu PDF (`pdf_exporter.swift`, `export_ops.rs`)
- **Yeni dosya:** `src-tauri/native/pdf_exporter.swift`
  - Girdi arayüzü: `pdf_exporter --input <temp_html_path> --output <temp_pdf_path> --paper <A4|Letter> --orientation <portrait|landscape> --margins <narrow|normal|wide>`
  - Güvenlik ve kararlılık:
    - Offscreen `WKWebView` (`WKNavigationDelegate`), `decidePolicyFor navigationAction` içinde yalnızca `file://` (girdi dosyasının kendisi) ve `data:` / `about:blank` yüklemelerine izin verir; **tüm harici ağ (`http:`, `https:`) isteklerini `.cancel` eder**.
    - `NSPrintInfo` üzerinden kağıt boyutu (`A4`: `595×842 pt`, `Letter`: `612×792 pt`), yön (`portrait`/`landscape`), kenar boşluğu (`narrow`: `34 pt`, `normal`: `51 pt`, `wide`: `74 pt`) ve `jobDisposition = .save`, `showsPrintPanel = false`, `showsProgressPanel = false` ayarlanır.
    - Sayfa yüklemesi (`didFinish`) tamamlandıktan sonra kısa yerleşim gecikmesiyle (`0.15 s`) `webView.printOperation(with: printInfo).runModal(for:window, ...)` veya senkron `op.run()` çalıştırılır; başarıda exit `0`, hatada stderr mesajıyla non-zero çıkar.
- **[build.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/build.rs) & [tauri.conf.json](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/tauri.conf.json):**
  - `build.rs` içinde `native/ocr_engine.swift` kalıbıyla `native/pdf_exporter.swift` → `native/pdf_exporter` yalnızca macOS'ta ve hedef ikili yokken derlenir.
  - `tauri.conf.json` `bundle.resources` listesine `"native/pdf_exporter"` ve `"native/pdf_exporter.swift"` eklenir.
- **[export_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/export_ops.rs):**
  - Yeni struct `PdfExportOptions { paper_size: String, orientation: String, margins: String }` (`serde(rename_all = "camelCase")`) + allowlist doğrulaması (`validate_pdf_options`).
  - Yeni IPC komutu: `export_pdf_native(app: AppHandle, html_content: String, default_name: Option<String>, default_dir: Option<String>, options: Option<PdfExportOptions>) -> Result<Option<String>, String>`.
  - `rfd::AsyncFileDialog` ile kullanıcıdan hedef `.pdf` yolu alınır (`None` → iptal).
  - RAII `TempFileGuard` ile `0600` izinli geçici `.html` ve `.pdf` dosyaları oluşturulur ve her çıkış yolunda (başarı, hata, timeout) silinir.
  - Yardımcı ikili `ocr_ops.rs` ile aynı çözümleme sırasıyla (resource_dir → exe yanı → dev `src-tauri/native/`) bulunur; `30 s` `tokio::time::timeout` ile çalıştırılır.
  - Çıktı `atomic_write_file` ile hedefe taşınır/yazılır (yazımdan önce `mark_self_write` gerektirmez çünkü `.pdf` izlenen markdown uzantısı değildir).
  - **Zarif geri düşüş:** İkili yoksa, macOS dışındaysa veya yardımcı hata döndürürse frontend ([ExportModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/ExportModal.tsx)) otomatik olarak mevcut iframe `exportPDF` yazdırma diyaloğuna düşer ve kullanıcıya bilgilendirici `toast` gösterir. Başarılı doğrudan kayıtta `"Finder'da Göster"` butonu görünür.

### 4.7 Yürütme Politikası & Doğrulama Kapıları
- **Yürütme:** `superpowers:subagent-driven-development` (izole worktree `feat/phase2-craft-performance`) ile yürütülür; kullanıcı güncellenmiş yerel Qwen kodlama ajanını varsayılan deterministik ayarlarla (`temperature: 0`) doğrudan çağrılabilir hale getirdiğinden tüm kod yazım adımları yerel `qwen-local-agent` MCP üzerinden yapılır, mimari/planlama/inceleme/doğrulama bu oturumda tutulur.
- **Doğrulama kapıları:**
  - `500 KB` sentetik Markdown blok bölme ve tek-blok güncelleme benchmark testi (`< 16 ms`).
  - `npm run typecheck && npm test && npm run build && npm run check:bundle` (`entry JS <= 220.00 KB` gzip).
  - `cargo test --manifest-path src-tauri/Cargo.toml` ve `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`.
  - `wc -l src/App.tsx` (`< 700` satır) ve `src/` içinde `0` `alert`/`confirm` eşleşmesi.
