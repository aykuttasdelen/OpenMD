# Faz 1: Native macOS & AI-Çağı İş Akışı — Tasarım Dokümanı

**Tarih:** 2026-12-22  
**Dal:** `main` (Faz 0 `eef3084` sonrası)  
**Proje:** OpenMD (macOS için Markdown & MDX Editörü — Rust / Tauri v2 + React 19 + TypeScript + CodeMirror 6)  
**Kapsam:** Faz 1 — Native macOS entegrasyonu, FSEvents harici dosya izleyici, Rust paralel arama ve Birleşik Quick Switcher, göreli link/slug navigasyonu, YAML Frontmatter ve salt-okunur MDX kartları, Toast/ConfirmModal ile `alert`/`confirm` tasfiyesi, `App.tsx` modülerleştirme.

---

## 1. Amaç ve Neden

Faz 0 ile OpenMD'nin güvenlik, veri bütünlüğü ve bellek/açılış temeli sağlamlaştırıldı (`entry JS 173.61 KB gzip`, `openmd-asset://` sınırlandırması, `history.db` v2, atomik yazım, `Cmd+Q` koruması). Ancak günlük geliştirici, teknik yazar ve AI-ajan (Claude Code, Codex, Cursor, Git) iş akışında şu yapısal boşluklar hâlâ duruyor:

1. **Harici Dosya İzleyici Eksikliği:** Git branch değişimi veya harici bir AI ajanının açık dosyayı diskte güncellemesi algılanmıyor; `Cmd+S` veya otomatik kayıt bu değişiklikleri sessizce ezebiliyor.
2. **Eksik macOS İşletim Sistemi Entegrasyonu:** [tauri.conf.json](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/tauri.conf.json) içinde `.md`/`.mdx`/`.markdown` `fileAssociations` ve [lib.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/lib.rs) içinde `RunEvent::Opened` yok (Finder'dan çift tıkla açma çalışmıyor); `File → Open Recent` alt menüsü bulunmuyor.
3. **Sabit Derinlikli (`max_depth = 4`) Sidebar Taraması:** [fs_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/fs_ops.rs) 5. seviye ve daha derin klasörleri sessizce gizliyor ve boş klasör kontrolü için dizini ikinci kez tarıyor.
4. **Çalışma Alanı Arama ve Quick Switcher Eksikliği:** 50–5.000 dosyalık klasörlerde içerik araması (`Cmd+Shift+F`) yok; [CommandPalette.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/CommandPalette.tsx) yalnızca ~20 sabit komutta `.includes()` araması yapıyor.
5. **Başlık Slug ID'leri ve Göreli Link Navigasyonu Yok:** Önizlemedeki `h1`–`h6` elemanlarında `id` özniteliği olmadığı için `#hash` bağlantıları başlıklara kaymıyor; `./doc.md#bolum` gibi göreli Markdown bağlantıları yeni sekme açmıyor.
6. **YAML Frontmatter ve `.mdx` Önizleme Eksikliği:** YAML frontmatter önizlemede bozuk yatay çizgi/metin olarak çıkıyor; `.mdx` dosyalarındaki `import`/`export` ve `<Component />` blokları ham metin gibi dağılıyor.
7. **Monolitik `App.tsx` ve Bloklayıcı Diyaloglar:** [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx) `2.141` satır büyüklüğünde; `src/` genelinde `17` adet bloklayıcı `window.alert` / `window.confirm` çağrısı var ve eski `window.electronAPI` isimlendirmesi sürüyor.

---

## 2. Hedefler, Hedef Dışındakiler ve Anti-Hedefler

### Hedefler
- **Faz 0 Bütçe & Güvenlik Koruması:** Soğuk açılış `< 400 ms`, boşta RAM `< 55 MB`, giriş JS `<= 220 KB` gzip (`npm run check:bundle`), sıkı CSP (`script-src 'self'`), sınırlı `openmd-asset://` ve `read_image_base64`, sıfır harici CDN ve tam TR/EN anahtar eşitliği.
- **Sıfır Sessiz Veri Kaybı (AI / Git):** Harici disk değişiklikleri 250 ms debounce ile yakalanır; temiz sekme canlı yenilenir, kirli sekme asla ezilmez (`ExternalChangeBanner`).
- **Hızlı Arama:** `1.000` `.md` dosyasında tam metin arama `< 50 ms`, kalıcı disk indeksi olmadan ve açılış gecikmesi yaratmadan.
- **Native macOS Akışı:** Finder çift tıklama (`fileAssociations` + `RunEvent::Opened`), soğuk açılış kuyruğu (`PendingOpenedFiles`), dinamik `File → Open Recent` menüsü ve lazy-on-expand sınırsız derinlikli Sidebar.
- **Bloklayıcı Olmayan UX:** `src/` içinde `0` adet `window.alert` / `window.confirm` çağrısı; `ToastContainer` + `ConfirmModal`.
- **Modüler Bakım:** `src/App.tsx < 700` satır; sekme, çalışma alanı, sürüm geçmişi ve tanılama mantığı odaklı hook'lara ayrılmış.

### Hedef Dışındakiler (Faz 1)
- Blok-bazlı artımlı önizleme ve AST `data-line` çift yönlü kaydırma senkronizasyonu (Faz 2).
- CodeMirror 6 akıllı yazım eklentileri (`closeBrackets`, `foldGutter`, liste/tablo yardımcıları), Zen/Focus modu ve `WKWebView.createPDF` şablonları / Rich Text Copy (Faz 2).
- Seçmeli satır-içi Live Preview ve Apple Vision pano/görsel OCR (Faz 3).
- Çoklu pencere (`Cmd+Shift+N`), kalıcı Tantivy/SQLite FTS5 arama indeksi, canlı React MDX çalışma zamanı, Obsidian Backlinks/Graf görünümü ve 3. parti eklenti mağazası.

### Anti-Hedefler
- Giriş JS paketini `220 KB` gzip üstüne taşıyacak ağır npm paketleri (`@mdx-js/mdx`, `js-yaml`, `fuse.js` vb.) eklemek.
- `tauri.conf.json` içindeki `script-src 'self'` CSP kuralını gevşetmek.
- OpenMD'nin kendi kayıtlarının sahte "diskte değişti" çakışma şeridi üretmesi.
- Web-only (`!isTauri()`) önizleme modunu kırmak.

---

## 3. Değerlendirilen Yaklaşımlar ve Seçilen Mimari

### 3.1 Harici Dosya İzleme
- **Yaklaşım A — `window.focus` `mtime` Yoklaması:** *Ödünleşim:* Bölünmüş ekranda terminalde AI ajanı dosyayı düzenlerken OpenMD penceresi odaklanmadan güncellenmez; klasör ağacı bayat kalır.
- **Yaklaşım B (Seçilen) — Rust `notify = "7"` (macOS FSEvents) + `mark_self_write` Yankı Bastırma + 250 ms Debounce:** *Gerekçe:* Arka planda düşük CPU ile canlı dosya/klasör yenileme sağlar; OpenMD'nin kendi kayıt/yeniden adlandırma işlemleri `1500 ms` TTL'li yankı filtresiyle bastırılır.

### 3.2 Çalışma Alanı Arama
- **Yaklaşım A — Kalıcı FTS5 / Tantivy İndeksi:** *Ödünleşim:* Açılışta tarama maliyeti, disk indeks senkronizasyonu ve bayat sonuç riski taşır.
- **Yaklaşım B (Seçilen) — Rust `ignore = "0.4"` + `regex = "1"` İsteğe Bağlı Paralel Akışlı Tarama:** *Gerekçe:* `0 ms` açılış maliyeti, `.gitignore` uyumu, `1.000` `.md` dosyasında `< 50 ms` arama ve hafif `list_workspace_files` (`< 2 MB` bellek) ile anlık Quick Switcher.

### 3.3 YAML Frontmatter ve MDX Önizleme
- **Yaklaşım A — `@mdx-js/mdx` + `js-yaml` Çalışma Zamanı Derlemesi:** *Ödünleşim:* Büyük paket artışı, CSP riski ve güvenilmeyen JSX çalıştırma tehlikesi.
- **Yaklaşım B (Seçilen) — Sıfır Bağımlılıklı Saf TS `frontmatterUtils.ts` + `mdxUtils.ts`:** *Gerekçe:* Sıfır yeni npm bağımlılığı, sıfır CSP gevşetmesi, hem `Preview.tsx` hem Node-uyumlu `exportRenderer.ts` ile deterministik salt-okunur özellik ve bileşen özet kartları.

### 3.4 Diyalog ve Bildirimler
- **Yaklaşım A — Her Uyarı İçin Native `rfd` Diyaloğu:** *Ödünleşim:* Basit hatalarda bile kullanıcı akışını ve event loop'u dondurur.
- **Yaklaşım B (Seçilen) — `ToastContainer` + `ConfirmModal`:** *Gerekçe:* Hata/bilgi mesajları bloklamadan sağ altta görünür; yıkıcı eylemler klavye erişilebilir (`Escape` / `Enter` odak güvenli) uygulama içi onay modalıyla çalışır.

---

## 4. Teknik Tasarım Detayları

### 4.1 Toast, ConfirmModal ve `window.openmdAPI`
- **Yeni modüller:** `src/components/ToastContainer.tsx`, `src/components/ConfirmModal.tsx`, `src/hooks/useToast.ts`, `src/hooks/useConfirm.ts`.
- `useToast`: `pushToast(kind: 'info' | 'warning' | 'error' | 'success', message: string, durationMs?: number)` (varsayılan `4500 ms`, `error` için `7000 ms`, aynı anda maks. `4` görünür bildirim).
- `useConfirm`: `confirm({ title, message, confirmLabel?, cancelLabel?, destructive? }): Promise<boolean>`.
- `src/api/tauriBridge.ts`: `getOpenMDAPI()` yardımcısı eklenir ve Tauri ortamında `window.openmdAPI` bağlanır; geriye uyum için `window.electronAPI` aynı referansı işaret etmeye devam eder.
- `src/App.tsx`, `src/components/Sidebar.tsx`, `src/components/HistoryModal.tsx` ve `src/components/SettingsModal.tsx` içindeki **17 adet** `window.alert` / `window.confirm` çağrısının tamamı `toast` / `confirm` ile değiştirilir.

### 4.2 Finder `fileAssociations`, `RunEvent::Opened` ve Open Recent
- [tauri.conf.json](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/tauri.conf.json): `bundle.fileAssociations` altına `.md`, `.mdx`, `.markdown` uzantıları (`role: "Editor"`, `mimeType: "text/markdown"`) eklenir.
- [lib.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/lib.rs):
  - `PendingOpenedFiles(Mutex<Vec<String>>)` state'i tanımlanır.
  - `RunEvent::Opened { urls }` yakalanır: `file://` URL'leri yerel yola çevrilir, `is_supported_open_path` (`.md`/`.mdx`/`.markdown`/`.pdf`) doğrulanır, `.md`/`.mdx`/`.markdown` için `register_asset_file_parent` + `allow_asset_file_parent` hemen çağrılır. Frontend henüz hazır değilse kuyruğa eklenir, hazırsa `"app:open-files"` event'i yayılır.
  - `consume_pending_opened_files` IPC komutu soğuk açılış kuyruğunu tek seferde tüketip döndürür (dosya düşmesi önlenir).
- **Son Açılanlar (Open Recent):**
  - `history_store::app_prefs` içinde JSON olarak `recent_files` (maks. `10`) ve `recent_workspaces` (maks. `5`) tutulur.
  - IPC komutları: `recents_get`, `recents_add(kind, path)`, `recents_clear`.
  - [menu.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/menu.rs): `File` altında dinamik `Open Recent` / `Son Açılanlar` alt menüsü ve `"Clear Menu"` / `"Menüyü Temizle"` öğesi eklenir (`recent-file:<index>`, `recent-workspace:<index>`, `clear-recents`). `set_menu_language` ve `recents_*` çağrıları menüyü güncel tutar.

### 4.3 Rust `notify` / FSEvents İzleyici ve Çakışma Şeridi
- **Yeni modül:** `src-tauri/src/watcher.rs` (`WorkspaceWatcher` + `WatcherState`).
- **Bağımlılık:** `notify = "7"` (macOS'ta native FSEvents backend).
- **Yankı Bastırma:** `mark_self_write(path: &Path)` (`1500 ms` TTL). `fs_ops::write_file`, `fs_ops::create_file`, `fs_ops::rename_file`, `fs_ops::delete_file`, `dialogs::save_file_dialog`, `history_ops::history_restore_snapshot` ve `history_ops::history_recover_file` disk yazımından **hemen önce** ilgili yolu işaretler.
- **Debouncing:** Arka plan iş parçacığında `250 ms` birleştirme penceresiyle `"fs:external-change"` olayı yayılır:
  ```json
  { "changedPaths": ["..."], "removedPaths": ["..."], "treeDirty": true }
  ```
- **IPC komutları:**
  - `watcher_set_targets(workspace_root: Option<String>, open_file_paths: Vec<String>)`
  - `diff_strings(old_content: String, new_content: String) -> DiffResult` (mevcut `history_store::compute_line_diff` motorunu yeniden kullanır).
- **Frontend davranışı (`src/components/ExternalChangeBanner.tsx`):**
  - **Temiz sekme (`!isModified`):** Disk içeriği okunur ve editör sessizce güncellenir (AI ajanı düzenlemelerini canlı izleme).
  - **Kirli sekme (`isModified`):** İçerik **asla** otomatik ezilmez; editör üstünde `ExternalChangeBanner` görünür: **Diskten Yeniden Yükle** (önce `pre_restore` snapshot almayı dener), **Benim Sürümümü Koru**, **Farkı Gör** (`diff_strings` ile satır bazlı diff önizleme).
  - **Diskten silinen açık dosya:** Temiz/kirli fark etmeksizin sessizce kapatılmaz; üst şeritte uyarı ve **Yeniden Kaydet / Sekmeyi Kapat** seçeneği sunulur.

### 4.4 Lazy-on-Expand Sidebar
- [models.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/models.rs): `FileItem` içine `#[serde(skip_serializing_if = "Option::is_none")] pub has_unloaded_children: Option<bool>` eklenir.
- [fs_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/fs_ops.rs):
  - `scan_dir_single_pass` ile boş klasör / md-dışı klasör ayrımı **tek `read_dir` geçişinde** yapılır (çift tarama kaldırılır).
  - `scan_directory` başlangıç derinliği `2` olur; derinliği aşan ve markdown veya alt klasör barındırabilecek dizinlerde `has_unloaded_children: Some(true)` işaretlenir.
  - Yeni IPC komutu `scan_directory_shallow(dir_path: String, markdown_only: Option<bool>) -> Vec<FileItem>` yalnızca tek seviyeyi tarar ve izinli asset dizinini günceller.
- [Sidebar.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Sidebar.tsx): Kullanıcı `hasUnloadedChildren: true` olan bir klasörü açtığında `onExpandFolder(path)` tetiklenir ve dönen alt öğeler ağaç düğümüne eklenir.

### 4.5 Rust Paralel Arama (`Cmd+Shift+F`) ve Birleşik Quick Switcher (`Cmd+P`)
- **Yeni modül:** `src-tauri/src/commands/search_ops.rs`.
- **Bağımlılıklar:** `ignore = "0.4"`, `regex = "1"`.
- **IPC komutları:**
  - `search_workspace_files(root_dir: String, query: String, case_sensitive: Option<bool>, use_regex: Option<bool>, max_results: Option<usize>) -> WorkspaceSearchResult`
    - `.gitignore` kurallarına uyar, gizli klasörleri (`.cursor`, `.agents` hariç) ve `node_modules`/`dist`/`target` dizinlerini atlar.
    - Yalnızca `.md`, `.mdx`, `.markdown` dosyalarını okur; `> 2 MiB` ve NUL bayt içeren ikili dosyaları atlar.
    - Varsayılan üst sınır `200` eşleşme; aşılırsa `truncated: true` döner.
    - Her eşleşmede `{ filePath, fileName, relativePath, lineNumber, lineText, matchStart, matchEnd }`.
  - `list_workspace_files(root_dir: String, max_files: Option<usize>) -> WorkspaceFileListResult`
    - Varsayılan üst sınır `5000` dosya; her dosya için `{ path, name, relativePath, firstHeading }`.
- **Frontend:**
  - `src/utils/fuzzySearch.ts`: sıfır bağımlılıklı fuzzy skorlama ve eşleşme sıralama yardımcısı (`rankFuzzyItems`).
  - `src/components/WorkspaceSearchModal.tsx` (`Cmd+Shift+F`, `menu.rs` `"search-workspace"`): debounced Rust araması, büyük/küçük harf ve regex toggle, sonuç satır önizlemesi ve tıklayınca dosyayı açıp ilgili satıra kaydırma.
  - [CommandPalette.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/CommandPalette.tsx):
    - `Cmd+P` → **Birleşik Quick Switcher** (açık sekmeler + çalışma alanı dosyaları + `#` önekiyle aktif belge başlıkları + `>` önekiyle komutlar).
    - `Cmd+Shift+P` → doğrudan `>` komut modu.

### 4.6 Başlık Slug ID'leri ve Göreli Link Navigasyonu
- [markdownUtils.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/utils/markdownUtils.ts):
  - `slugifyHeading(text: string): string` (Türkçe karakterler ve Unicode harfleri koruyan/temizleyen, boşlukları `-` yapan GitHub-benzeri deterministik slug).
  - `createSlugger(): (text: string) => string` (tekrarlı başlıklarda `-1`, `-2` eki).
  - `parseRelativeMarkdownLink(href: string, activeFilePath?: string): { targetPath: string; hash: string | null } | null`
    - `javascript:`, `vbscript:`, `data:`, `file:`, `openmd-asset:`, `http:`, `https:`, `mailto:`, NUL baytı içeren URL'leri `null` döndürerek reddeder.
    - Yalnızca `.md`, `.mdx`, `.markdown` uzantılı göreli yolları çözümler (başlangıç diziniyle birleştirir, `.` / `..` segmentlerini normalize eder).
- [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx) ve [exportRenderer.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/utils/exportRenderer.ts):
  - `h1`–`h6` bileşenleri `id={slugger(plainText)}` üretir (`#hash` linkleri artık gerçek başlıklara pürüzsüz kayar).
  - `Preview.tsx` içinde göreli `.md`/`.mdx`/`.markdown` bağlantısına tıklandığında `onNavigateRelativeLink(targetPath, hash)` çağrılır; hedef dosya açılır ve varsa `hash` başlığına kaydırılır.

### 4.7 YAML Frontmatter ve Salt-Okunur MDX Kartları
- `src/utils/frontmatterUtils.ts` (`parseFrontmatter(markdown: string)`):
  - Belgenin en başında (0. satır) açılan `---` ve kapanan `---` / `...` bloğunu ayırır (çitli kod bloğu içindeki `---` veya belge ortasındaki yatay çizgilere dokunmaz).
  - Düz `key: value`, tırnaklı string, boolean/number, inline liste (`[a, b]`) ve çok satırlı `- item` listelerini sıfır bağımlılıkla ayrıştırır; bozuk YAML gelirse `null` dönüp gövdeyi bozulmadan korur.
- `src/utils/mdxUtils.ts` (`preprocessMdxForPreview(markdown: string)`):
  - Yalnızca `.mdx` dosyalarında çalışır; çitli kod bloklarının (` ``` ` / `~~~`) içine **asla** dokunmaz.
  - Üst düzey `import ...` / `export ...` ifadelerini ve `<Component ... />` / `<Component>...</Component>` bloklarını salt-okunur metadata özetine ayırıp güvenli Markdown yer tutucularına dönüştürür (hiçbir JS/JSX çalıştırılmaz).
- `Preview.tsx` ve `exportRenderer.ts`:
  - Frontmatter varsa katlanabilir **Özellikler / Properties** kartı render edilir.
  - `.mdx` dosyalarında tespit edilen `import`/`export` ve JSX bileşen özetleri temiz **MDX Bileşen Kartı** olarak gösterilir.

### 4.8 `App.tsx` Modülerleştirme
- [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx) (`2.141` satır) şu odaklı hook'lara bölünür:
  - `src/hooks/useTabs.ts` (sekme CRUD, `session_drafts` / `localStorage` hydration ve `mergeHydratedTabs`, autosave, `dropTabState`, `handleNewFile`, `handleCloseTab`, `handleSaveFile`)
  - `src/hooks/useWorkspace.ts` (`rootFolderPath`, `fileTree`, lazy `handleExpandFolder`, `handleOpenFolder`, `handleCloseWorkspace`, dosya oluşturma/yeniden adlandırma/silme, `recents`)
  - `src/hooks/useHistory.ts` (`historySettings`, `historyStats`, `openHistoryModal`, geri yükleme/kopya/kurtarma callback'leri)
  - `src/hooks/useDiagnostics.ts` (`getAppDiagnostics`, `historyAvailable`, `autoSaveError`)
- Ayrıca Faz 0'dan ertelenen küçük bellek temizliği kapanır: `performCloseWorkspace` ve `handleDeleteFileFromTree` kapatılan sekmeler için `editorRef.current?.dropTabState(...)` çağırır.
- Hedef: `src/App.tsx < 700` satır.

---

## 5. Doğrulama Kriterleri

1. `npm run typecheck` — 0 hata.
2. `npm test` — tüm yeni (`Toast`/`Confirm` kontratları, `fuzzySearch`, `slugifyHeading`, `createSlugger`, `parseRelativeMarkdownLink`, `parseFrontmatter`, `preprocessMdxForPreview`, TR/EN i18n eşitliği) ve mevcut testler geçer.
3. `npm run build && npm run check:bundle` — giriş JS `<= 220 KB` gzip, sıfır CDN, `mermaid`/`katex` lazy chunk'larda.
4. `cargo test --manifest-path src-tauri/Cargo.toml` — tüm yeni (`PendingOpenedFiles`, `recents_*`, `mark_self_write` + debounce watcher, `scan_directory_shallow` + `has_unloaded_children`, `search_workspace_files` `.gitignore`/ikili/200-limit, `list_workspace_files`, `diff_strings`) ve mevcut 33 test geçer.
5. `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` — 0 uyarı.
6. Statik hijyen kontrolleri:
   - `grep -rn "window\.alert\|window\.confirm\|\balert(\|\bconfirm(" src/` → `0` eşleşme.
   - `wc -l src/App.tsx` → `< 700` satır.
7. Manuel macOS doğrulaması (`npm run dev:tauri`): Finder çift tıkla açma, açık dosyayı dışarıdan düzenleme (temiz sekmede canlı yenileme, kirli sekmede `ExternalChangeBanner`), `Cmd+Shift+F` çalışma alanı araması, `Cmd+P` birleşik atlama ve `File → Open Recent`.
