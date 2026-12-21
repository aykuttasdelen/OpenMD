# Faz 0: Güvenlik, Veri Bütünlüğü ve Bellek/Açılış Sağlamlaştırma — Tasarım Dokümanı

**Tarih:** 2026-12-21  
**Dal:** `main` (`v1.2.0`)  
**Proje:** OpenMD (macOS için Markdown & MDX Editörü — Rust / Tauri v2 + React 19 + TypeScript + CodeMirror 6)  
**Kapsam:** Faz 0 — Güvenlik, veri bütünlüğü, bellek/açılış bütçesi, dışa aktarım doğruluğu, kısayol ve i18n temizliği. (Ayrı dalda tutulan Google Drive bulut yedekleme çalışmasından tamamen bağımsızdır.)

---

## 1. Amaç ve Neden

`main` dalındaki (`v1.2.0`) kaynak kod incelemesi ve iki ajanlı tasarım tartışması (`/brainstorming` + `/egm-brainstorm`) sonucunda, yeni özellik eklemeden önce kapatılması gereken somut güvenlik, veri kaybı, bellek ve doğruluk sorunları tespit edilmiştir:

1. **Çift Önizleme XSS Yüzeyi:**
   - [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx#L34) Mermaid başlatmasında `securityLevel: 'loose'` kullanıyor.
   - [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx#L149) `passthroughUrlTransform = (url) => url` ile `react-markdown`'ın varsayılan `javascript:` protokol filtresini tamamen devre dışı bırakıyor.
   - Önizlemedeki harici bağlantılar `tauri-plugin-opener` ile sistem tarayıcısına yönlendirilmiyor.
2. **Sınırsız `base64ImageCache` Bellek Sızıntısı:**
   - [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx#L148) yerel görselleri IPC üzerinden base64 string'e çevirip modül düzeyinde sınırsız bir `Map`'te tutuyor. 10 adet 3 MB görsel ~40 MB kalıcı JS heap maliyeti üreterek 35–55 MB RAM hedefini bozuyor.
3. **Atomik Olmayan Yazım ve `Cmd+Q` Koruması Açığı:**
   - [fs_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/fs_ops.rs#L158), [history_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/history_ops.rs#L179) ve [export_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/export_ops.rs#L22) doğrudan `tokio::fs::write` kullanıyor (yazım sırasında çökmede dosya 0 byte riski).
   - [menu.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/menu.rs#L20) `PredefinedMenuItem::quit` kullandığı için macOS'ta `Cmd+Q`, [lib.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/lib.rs#L164-L170) içindeki `WindowEvent::CloseRequested` kaydedilmemiş değişiklik korumasını atlayabiliyor.
4. **`history.db` Migrasyon ve Disk İstatistiği Hataları:**
   - [history_store.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/history_store.rs#L112) mevcut sürümü kontrol etmeden koşulsuz `PRAGMA user_version = 1;` çalıştırıyor (gelecekteki üst şemalardan geri dönüşte sürüm düşürme riski).
   - [history_store.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/history_store.rs#L731) `list_deleted_files` bağlı olmayan `/Volumes/*` sürücülerindeki dosyaları silinmiş gibi raporlayabiliyor.
   - [history_store.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/history_store.rs#L764) `get_stats` `-wal` ve `-shm` dosya boyutlarını dahil etmiyor; `delete_file_history` disk alanı geri kazanmıyor.
5. **`localStorage` Kota Riski ve `Cmd+N` Çöp Dosya Üretimi:**
   - [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx#L238-L248) her düzenlemeden 400 ms sonra tüm sekmelerin `content` ve `savedContent` alanlarını (çift kopya) `localStorage`'a yazıyor (5 MB kota taşması ve ana iş parçacığı blokajı).
   - [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx#L492-L542) her `Cmd+N` çağrısında kullanıcı hiçbir şey yazmasa bile `~/Documents/İsimsiz.md` dosyasını hemen diske yazıyor.
6. **`App.tsx` Dinleyici/Render Sorunları ve `EditorState` Sızıntısı:**
   - [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx#L1115-L1129) (`onWindowClosing`) ve [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx#L1241-L1286) (`onMenuCommand`) `tabs` bağımlı callback'lerle kurulduğu için her tuş vuruşunda Tauri IPC listener'larını söküp yeniden kaydediyor.
   - `cursorPos` state'i [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx#L198) içinde tutulduğu için her imleç hareketinde kök bileşen yeniden render oluyor.
   - [Editor.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Editor.tsx#L100) `tabStatesRef` kapatılan sekmelerin `EditorState` nesnelerini (tüm undo/redo geçmişiyle) silmiyor.
7. **Gözlemlenebilirlik Eksikleri:**
   - [main.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/main.tsx) içinde React `ErrorBoundary` yok.
   - Rust tarafı yalnızca `eprintln!` kullanıyor; dönen dosya loglaması (`~/Library/Logs/OpenMD/openmd.log`) yok ve `history.db` açılamadığında kullanıcıya görünür uyarı gösterilmiyor.
   - Uygulama sürümü [tauriBridge.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/api/tauriBridge.ts#L228) ve [SettingsModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/SettingsModal.tsx#L757) içinde `'1.2.0'` olarak sabit kodlu.
8. **Harici CDN Bağımlılıkları ve Kod Bölme Eksikliği:**
   - [index.html](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/index.html#L9-L11) her açılışta `fonts.googleapis.com`'a istek atıyor.
   - [vite.config.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/vite.config.ts) içinde `manualChunks` yok; `mermaid` ve `katex` açılış paketinde statik yükleniyor.
9. **Bozuk Çevrimdışı Dışa Aktarım ve Print Yaşam Döngüsü:**
   - [ExportModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/ExportModal.tsx#L37-L45) DOM'dan `.preview-content` kazıdığı için `editor` görünüm modunda ham `<pre>` dışa aktarıyor.
   - [markdownUtils.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/utils/markdownUtils.ts#L284-L287) bağımsız HTML çıktısında Google Fonts ve `cdn.jsdelivr.net` KaTeX CSS kullanıyor.
   - [tauriBridge.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/api/tauriBridge.ts#L207) PDF yazdırma `iframe`'ini 2 saniye sonra koşulsuz siliyor.
10. **Ölü Bağımlılıklar, Kısayol Çakışmaları ve Hardcoded Türkçe Sızıntıları:**
    - [Cargo.toml](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/Cargo.toml) içinde kullanılmayan `walkdir`, `tauri-plugin-dialog`, `tauri-plugin-fs` ve aşırı geniş `tokio/full` bulunuyor.
    - [menu.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/menu.rs), [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx) ve [README.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/README.md) arasında `Cmd+K`, `Cmd+P`, `Cmd+E` ve `Cmd+,` kısayol tutarsızlıkları var.
    - [Preview.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Preview.tsx), [Editor.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/Editor.tsx#L298) ve [SettingsModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/SettingsModal.tsx#L778-L781) içinde EN modunda da Türkçe kalan metinler mevcut.

---

## 2. Hedefler, Hedef Dışındakiler ve Anti-Hedefler

### Hedefler
- **Performans & Bellek Bütçesi:** Soğuk açılış `< 400 ms`, boşta RAM `< 55 MB`, 10 yerel görselli belgede JS heap artışı `~0 MB` (`openmd-asset://`).
- **Sıfır Bilinen Preview XSS Vektörü:** Mermaid `securityLevel: 'strict'`, `sanitizeMarkdownUrl` ile `javascript:` / `vbscript:` / `data:image/svg+xml` / `data:text/html` ve kontrol karakterli gizlemelerin engellenmesi.
- **Sıfır Sessiz Veri Kaybı:** Atomik dosya yazımı (`tmp` + `sync_all` + `rename`), `Cmd+Q` kapanış koruması, SQLite WAL `session_drafts` ve `PRAGMA user_version` düşürmeme garantisi.
- **Temiz Dosya Sistemi:** `Cmd+N` diske otomatik `~/Documents/İsimsiz.md` dosyası yazmaz; yalnızca `session_drafts` tablosunda taslak tutar.
- **%100 Çevrimdışı Çalışma ve Dışa Aktarım:** Açılışta ve dışa aktarılan HTML/PDF'te sıfır `fonts.googleapis.com` ve `cdn.jsdelivr.net` isteği.
- **Moddan Bağımsız Dışa Aktarım:** `editor`, `split` ve `preview` modlarının tamamında aynı işlenmiş HTML/PDF çıktısı üretilir.
- **Tam TR / EN Tutarlılığı ve Kısayol Birliği:** Hardcoded Türkçe sızıntıları temizlenir; `menu.rs`, `App.tsx` ve `README.md` birebir aynı kısayolları belgeler ve çalıştırır.
- **Otomatik Kalite Kapısı:** `scripts/check-bundle-budget.mjs` + regresyon birim testleri.

### Hedef Dışındakiler (Faz 0)
- `notify`/FSEvents harici dosya izleyici ve çakışma şeridi (Faz 1).
- Finder `fileAssociations`, `RunEvent::Opened` ve Son Açılanlar menüsü (Faz 1).
- Rust paralel çalışma alanı araması (`Cmd+Shift+F`), Quick Switcher (`Cmd+P` dosya atlama) ve lazy Sidebar (Faz 1).
- `App.tsx` dosyasının tam hook/store modüllerine bölünmesi (Faz 1; Faz 0 yalnızca IPC listener yeniden kaydı ve `cursorPos` re-render sorununu giderir).
- Blok-bazlı artımlı önizleme ve AST `data-line` çift yönlü scroll senkronizasyonu (Faz 2).
- CodeMirror 6 akıllı yazım eklentileri (`closeBrackets`, `foldGutter`, liste/tablo yardımcıları), Zen/Focus modu, şablonlu `WKWebView.createPDF` (Faz 2).
- Seçmeli satır-içi Live Preview ve Apple Vision pano/görsel OCR (Faz 3).
- Çoklu pencere ve Google Drive senkronizasyonu.

### Anti-Hedefler
- İkili boyutunu veya soğuk açılışı büyüten yeni ağır Rust/JS bağımlılıkları eklemek.
- Mevcut `history.db` v1 kullanıcı verilerini bozmak veya daha yüksek `PRAGMA user_version` şemalarını düşürmek.
- Web önizleme modunu (`npm run dev`, Tauri dışı) kırmak.

---

## 3. Değerlendirilen Yaklaşımlar ve Seçilen Mimari

### 3.1 Görsel Servisi
- **Yaklaşım A — Sınırlı LRU `base64ImageCache`:** Mevcut base64 IPC mekanizmasına üst sınır koyar. *Ödünleşim:* Çok MB'lık base64 kopyaları hâlâ IPC üzerinden JS heap'ine girer, bellek ve GC yükü devam eder.
- **Yaklaşım B (Seçilen) — Özel `openmd-asset://` Asenkron URI Protokolü:** Tauri v2 `register_asynchronous_uri_scheme_protocol("openmd-asset", ...)` ile [image_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/image_ops.rs) içindeki mevcut NFC/NFD/ASCII-fold çözümleme mantığı ham bayt akışı olarak `WKWebView`'a servis edilir. *Gerekçe:* JS heap'te **0 byte base64 kopyası**, tarayıcının yerel disk/GPU önbelleği ve `loading="lazy"` desteği kazanılır. `read_image_base64` komutu yalnızca çevrimdışı bağımsız HTML dışa aktarımında yerel görselleri gömmek için korunur.

### 3.2 Oturum & Taslak Kalıcılığı
- **Yaklaşım A — `localStorage` + Geçici Disk Dosyaları:** *Ödünleşim:* 5 MB `localStorage` sınırı ve diskte sahipsiz dosya birikimi sürer.
- **Yaklaşım B (Seçilen) — Mevcut SQLite WAL `history.db` İçinde `session_drafts` ve `app_prefs`:** *Gerekçe:* Tek atomik WAL deposu; 5 MB kota limiti ve `Cmd+N` çöp dosya sorunu tek mekanizmayla çözülür. Web-only (`!isTauri()`) modda `localStorage` geri dönüşü korunur.

### 3.3 Moddan Bağımsız Çevrimdışı Dışa Aktarım
- **Yaklaşım A — Gizli `<Preview />` Bileşenini DOM'da Bağlı Tutmak:** *Ödünleşim:* `editor` modunda boşuna ReactMarkdown render maliyeti ve zamanlama yarışları yaratır.
- **Yaklaşım B (Seçilen) — `src/utils/exportRenderer.ts` + Yerel Vite `?raw` KaTeX CSS:** Zaten kurulu `react-dom/server` (`renderToStaticMarkup`), `react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `rehype-highlight` ve `sanitizeMarkdownUrl` kullanılarak görünümden bağımsız deterministik HTML üretilir; `katex/dist/katex.min.css?raw` doğrudan çıktıya gömülür. *Gerekçe:* Sıfır yeni bağımlılık, sıfır CDN isteği, tüm görünüm modlarında birebir aynı çıktı ve birim test edilebilirlik.

### 3.4 Kısayol Standardizasyonu
Tüm katmanlarda (`menu.rs`, `App.tsx`, `TitleBar`, `CommandPalette`, `README.md`) tek standarda geçilir:
- `Cmd+K` → Bağlantı Ekle (`format-link`)
- `Cmd+P` → Komut Paleti (`command-palette`; Faz 1'de Birleşik Quick Switcher olacak) + `Cmd+Shift+P` takma kısayol
- `Cmd+E` → Dışa Aktar (`export-modal`)
- `Cmd+,` → Ayarlar (Tauri masaüstü modunda yalnızca native `menu.rs` tetikler; `App.tsx` içindeki çift `keydown` yakalayıcısı devre dışı bırakılır)

---

## 4. Teknik Tasarım Detayları

### 4.1 Rust Hijyen, Dönen Dosya Loglaması, Atomik Yazım ve `Cmd+Q` Koruması
- **Bağımlılık Temizliği:**
  - [Cargo.toml](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/Cargo.toml): `walkdir`, `tauri-plugin-dialog`, `tauri-plugin-fs` kaldırılır; `tokio` özellikleri `["rt-multi-thread", "macros", "fs", "io-util", "process", "sync", "time"]` olarak daraltılır.
  - [package.json](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/package.json): `@tauri-apps/plugin-dialog` ve `@tauri-apps/plugin-fs` kaldırılır.
  - [default.json](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/capabilities/default.json): `dialog:default` ve `fs:default` izinleri kaldırılır.
  - [lib.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/lib.rs): `tauri_plugin_dialog::init()` ve `tauri_plugin_fs::init()` çağrıları kaldırılır.
- **Dönen Dosya Loglaması (`src-tauri/src/logging.rs`):**
  - `init_logger(log_dir: PathBuf)`: `openmd.log` dosyasını açar (`~/Library/Logs/OpenMD/openmd.log`), boyut `2 MiB` sınırını aşarsa `openmd.log.1` olarak döndürür; dosya açılamazsa `stderr` fallback çalışır.
  - `log_info`, `log_warn`, `log_error` yardımcıları `[ISO/epoch] [LEVEL] msg` biçiminde yazar.
  - `get_app_diagnostics` IPC komutu `{ historyAvailable: bool, logFilePath: string | null, version: string }` döndürür.
  - `tauriBridge.ts` `getAppVersion()` sabit `'1.2.0'` yerine `@tauri-apps/api/app` `getVersion()` çağırır; `SettingsModal.tsx` bu değeri gösterir.
- **Atomik Dosya Yazımı (`fs_ops::atomic_write_file`):**
  - `pub(crate) async fn atomic_write_file(path: &Path, data: &[u8]) -> Result<(), String>`: aynı dizinde benzersiz `.openmd-tmp-<pid>-<nanos>` dosyası oluşturur (`create_new(true)`), `write_all` + `sync_all` + `flush` uygular, `tokio::fs::rename` ile hedefe taşır; hata durumunda geçici dosyayı temizler.
  - `fs_ops::write_path_with_history`, `history_ops::restore_snapshot_inner` ve `export_ops::save_html` bu yardımcıyı kullanır.
- **`Cmd+Q` Kapanış Koruması:**
  - `menu.rs`: `PredefinedMenuItem::quit` yerine `MenuItem::with_id(app, "quit-app", ..., Some("CmdOrCtrl+Q"))`.
  - `handle_menu_event`: `"quit-app"` geldiğinde `main` penceresi varsa `"app:window-closing"` event'ini yayar; pencere yoksa `app.exit(0)` çağırır.
  - `lib.rs`: `.run(...)` yerine `.build(...)?.run(...)` ile `!force_close` durumunda `RunEvent::ExitRequested` engellenip `"app:window-closing"` yayılır.

### 4.2 `history.db` Migrasyon Güvenliği ve `session_drafts` / `app_prefs`
- **Güvenli Migrasyon:**
  - `HistoryStore::open` önce `PRAGMA user_version;` değerini okur (`current_version`).
  - Yeni veritabanlarında (`current_version == 0` ve tablo yokken) `PRAGMA auto_vacuum = INCREMENTAL;` ayarlanır.
  - Temel v1 DDL (`CREATE TABLE IF NOT EXISTS ...`) ve idempotent v2 DDL çalıştırılır:
    ```sql
    CREATE TABLE IF NOT EXISTS session_drafts (
        tab_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        file_path TEXT,
        content TEXT NOT NULL,
        saved_content TEXT NOT NULL,
        is_modified INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_prefs (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    ```
  - `PRAGMA user_version = 2;` **yalnızca** `current_version < 2` ise çalıştırılır. `current_version >= 2` (örn. `3`) durumunda sürüme dokunulmaz ve bilinmeyen tablo/sütunlar korunur.
- **Disk Alanı ve İstatistikler:**
  - `delete_file_history` sonrasında `PRAGMA incremental_vacuum;` çalıştırılır.
  - `get_stats()` `db_size_bytes` hesabında `db_path`, `<db_path>-wal` ve `<db_path>-shm` boyutlarının toplamını döndürür.
- **Bağlı Olmayan `/Volumes` Koruması:**
  - `list_deleted_files()` içinde `is_path_on_unmounted_volume(path: &Path) -> bool`: macOS'ta `/Volumes/<vol>/...` yollarında `/Volumes/<vol>` kökü mevcut değilse dosya silinmiş sayılmaz ve `Path::exists()` çağrısı atlanır.
- **Yeni IPC Komutları (`history_ops.rs`):**
  - `session_load_drafts() -> Vec<SessionDraftRecord>`
  - `session_save_drafts(drafts: Vec<SessionDraftRecord>) -> bool` (tek SQLite transaction içinde `DELETE` + `INSERT`)
  - `session_get_prefs() -> HashMap<String, String>`
  - `session_set_pref(key: String, value: String) -> bool`

### 4.3 `openmd-asset://` Özel URI Protokolü
- `image_ops::resolve_image_bytes(file_path, base_dir, fallback_dirs) -> Result<(Vec<u8>, &'static str), String>`: mevcut yol çözümleme, percent-decode, `..`/NUL reddi, NFC/NFD/ASCII-fold ve magic-byte MIME doğrulamasını paylaşılabilir fonksiyon olarak çıkarır. `resolve_and_read_image_base64` bu fonksiyonu çağırır.
- Frontend yardımcı `buildOpenmdAssetUrl(src: string, searchDirs?: string): string` (`src/utils/markdownUtils.ts`):
  - Biçim: `openmd-asset://localhost/image?src=<percent-encoded>&dirs=<percent-encoded>`
  - Tauri ortamında `PreviewImage` doğrudan bu URL'yi `<img loading="lazy" src={...} />` ile kullanır. `base64ImageCache` Map'i kaldırılır.
- `lib.rs` içinde `register_asynchronous_uri_scheme_protocol("openmd-asset", |ctx, request, responder| ...)`:
  - `src` ve `dirs` sorgu parametrelerini ayrıştırır.
  - `..` / percent-encoded `%2e%2e%2f` / NUL / desteklenmeyen uzantı veya MIME reddedildiğinde `403 Forbidden`, dosya bulunamadığında `404 Not Found`, geçersiz istekte `400 Bad Request` döndürür.
  - Başarılı yanıtta `200 OK`, `Content-Type: <mime>`, `Cache-Control: private, max-age=300`, `X-Content-Type-Options: nosniff` başlıklarını kullanır.
- [tauri.conf.json](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/tauri.conf.json#L30) CSP güncellemesi:
  ```
  default-src 'self'; img-src 'self' openmd-asset: http://openmd-asset.localhost https://openmd-asset.localhost asset: https://asset.localhost data: blob: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self' ipc: http://ipc.localhost ws://localhost:5173
  ```

### 4.4 Preview Güvenliği, Performans ve Harici Bağlantılar
- `sanitizeMarkdownUrl(url: string): string` (`src/utils/markdownUtils.ts`):
  - ASCII kontrol karakterleri (`\u0000-\u001f`, `\u007f`) ve baştaki/sondaki boşluklar temizlenerek protokol küçük harfe indirgenir.
  - İzin verilenler: `http:`, `https:`, `mailto:`, `#`, göreli yollar (`./`, `../`, `/` veya şemasız), `openmd-asset:`, `asset:`, `data:image/(png|jpeg|jpg|gif|webp|avif);base64,`.
  - `javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml` ve diğer tüm bilinmeyen şemalar `""` olarak döndürülür.
- `MermaidDiagram`:
  - `mermaid` yalnızca diyagram içeren belgede dinamik `import('mermaid')` ile yüklenir.
  - `securityLevel: 'strict'` kullanılır.
  - Modül düzeyinde boyut sınırlı LRU önbelleği (`MAX_MERMAID_CACHE = 50`), anahtar: `${isDark ? 'd' : 'l'}:${code}`.
- `Preview.tsx` performans ve link yönlendirme:
  - `useDeferredValue(content)` ile ağır Markdown yeniden render'ları tuş vuruşunu bloklamaz.
  - `remarkPlugins`, `rehypePlugins` ve `components` `useMemo` ile sabitlenir.
  - Matematik sözdizimi (`$` veya `\[`) algılandığında `katex/dist/katex.min.css` dinamik yüklenir (açılış CSS yükünü azaltır).
  - Özel `a` bileşeni: `http(s):` ve `mailto:` bağlantıları `tauriAPI.openExternalUrl(href)` (`@tauri-apps/plugin-opener` `openUrl`) ile sistem tarayıcısında açılır; `#anchor` bağlantıları `.preview-scroll-container` içinde kaydırılır.

### 4.5 Çevrimdışı Dışa Aktarım ve Print Yaşam Döngüsü
- `src/utils/exportRenderer.ts`:
  - `renderMarkdownForExport(markdown: string, options?: ExportRenderOptions): Promise<string>`
  - `react-dom/server` `renderToStaticMarkup` ile görünüm modundan tamamen bağımsız HTML üretir (GFM, KaTeX, syntax highlight, GitHub callouts, `sanitizeMarkdownUrl`).
  - `inlineLocalImages: true` ve `readImageBase64` mevcutsa yerel görsel `src` değerlerini base64 `data:` URL'ye çevirir.
  - Mermaid kod blokları varsa tarayıcı/WebView ortamında dinamik `import('mermaid')` (`securityLevel: 'strict'`) ile SVG'ye dönüştürüp gömer; Node test ortamında güvenli `<pre><code class="language-mermaid">` fallback döndürür.
- `generateStandaloneHTML(title: string, renderedHTML: string, options?: { katexCss?: string; lang?: 'tr' | 'en' }): string`:
  - Tüm `fonts.googleapis.com` ve `cdn.jsdelivr.net` `<link>` etiketlerini kaldırır.
  - `options.katexCss` verildiğinde `<style>` içine gömer (frontend Vite'tan `katex/dist/katex.min.css?raw` ile yüklenir; uzak URL'li `@font-face` tanımları sistem/Unicode fallback uyumlu kalır veya gömülür).
- `tauriBridge.ts` `exportPDF`:
  - Sabit `setTimeout(cleanup, 2000)` kaldırılır.
  - `iframe` temizliği `afterprint` olayında, yazdırma başladıktan sonra ana pencereye dönüş (`focus`) olayında veya `120_000 ms` güvenlik zaman aşımında yapılır.

### 4.6 `App.tsx` Dinleyici/State İzolasyonu, Taslak `Cmd+N`, `ErrorBoundary`, Kısayol ve i18n
- **`src/components/ErrorBoundary.tsx`:** `src/main.tsx` içinde `<App />` bileşenini sarar; beklenmeyen render hatasında beyaz ekran yerine kurtarma ve yeniden yükleme arayüzü gösterir.
- **Kalıcı IPC Dinleyicileri:** `App.tsx` içindeki `onWindowClosing`, `onMenuCommand` ve `onFileDrop` dinleyicileri `useRef` üzerinde güncel handler referanslarını okuyarak bileşen ömründe **yalnızca bir kez** (`[]` bağımlılık) kaydedilir.
- **`cursorPos` İzolasyonu:** `cursorPos` React state'i `App.tsx`'ten çıkarılır; `StatusBar` ref/abonelik (`StatusBarHandle.setCursorPos`) üzerinden doğrudan güncellenir.
- **`EditorState` Temizliği:** `EditorHandle`'a `dropTabState: (docId: string) => void` eklenir; sekme kapatıldığında `App.tsx` bu metodu çağırarak `tabStatesRef.current.delete(docId)` yapar.
- **Taslak `Cmd+N` ve `localStorage` → `session_drafts` Migrasyonu:**
  - `handleNewFile()` Tauri modunda diske `~/Documents/İsimsiz.md` yazmaz; `filePath: undefined`, `isModified: false` (veya düzenlenince `true`) bir taslak sekmesi oluşturup debounced olarak `session_save_drafts` ile `history.db`'ye kaydeder.
  - Masaüstü ilk açılışında `session_drafts` boşsa ve `localStorage` (`openmd-session-tabs`) doluysa tek seferlik migrasyon yapılır.
- **Görünür Hata Bildirimi:** `getAppDiagnostics()` sonucunda `historyAvailable === false` ise veya auto-save başarısız olursa `StatusBar`'da müdahalesiz uyarı rozeti gösterilir.
- **i18n Temizliği:** `Preview.tsx` (`Büyütmek için tıklayın`, `Kapat`, `Not`, `İpucu`, `Önemli`, `Uyarı`, `Dikkat`), `Editor.tsx` (`![Görsel]`) ve `SettingsModal.tsx` (Hakkında teknik satırları) içindeki sert kodlu Türkçe metinler `translations.ts` TR/EN anahtarlarına taşınır.

### 4.7 Otomatik Doğrulama ve Paket Bütçe Kapısı
- `scripts/check-bundle-budget.mjs`: `npm run build` sonrasında `dist/` çıktısını denetler:
  1. `dist/index.html` içinde `fonts.googleapis.com` veya `cdn.jsdelivr.net` bulunmamalı.
  2. `mermaid` ve `katex` giriş chunk'ından ayrı `.js` chunk'larında olmalı.
  3. Giriş `.js` chunk gzip boyutu bütçe (`<= 220 KB`) içinde olmalı (başlangıç ölçümünde gerekirse gerçekçi eşik dokümante edilip kilitlenir).
- `package.json`: `"check:bundle": "node scripts/check-bundle-budget.mjs"` script'i eklenir.

---

## 5. Doğrulama Kriterleri

1. `cargo test --manifest-path src-tauri/Cargo.toml` — tüm yeni (atomik yazım, logger, `user_version = 3` koruma, `session_drafts`, `app_prefs`, unmounted `/Volumes`, `openmd-asset` traversal/MIME) ve mevcut testler geçer.
2. `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` — 0 uyarı.
3. `npm run typecheck` — 0 TypeScript hatası.
4. `npm test` — tüm `sanitizeMarkdownUrl`, `buildOpenmdAssetUrl`, `exportRenderer` (`editor` modu dahil), `generateStandaloneHTML` (CDN yok), i18n TR/EN anahtar eşitliği ve mevcut testler geçer.
5. `npm run build && npm run check:bundle` — kod bölme ve çevrimdışı bütçe kapısı geçer.
6. Manuel doğrulama (`npm run dev:tauri`): `Cmd+Q` kaydedilmemiş uyarı modalını açar, `Cmd+N` `~/Documents` klasöründe dosya oluşturmaz, 10 görselli belgede `openmd-asset://` ile görseller açılır ve harici `https://` linkler sistem tarayıcısında açılır.
