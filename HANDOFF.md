# OpenMD — Proje Devir Dokümanı (HANDOFF)

**Tarih:** 2026-12-21  
**Repo:** `OpenMD` (macOS için Markdown & MDX Editörü — Rust / Tauri v2 + React 19 + TypeScript + CodeMirror 6)  
**Aktif Dal:** `feat/google-drive-backup` (`origin/feat/google-drive-backup` ile senkron, `main`'in 17 commit önünde)  
**HEAD Commit:** `f1f9d14` (`refactor(drive): remove custom BYO OAuth client settings and code`)  
**Mevcut Sürüm:** `1.2.0` (`package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`)  
**Çalışma Ağacı:** Temiz (bu `HANDOFF.md` dosyası hariç)

---

## 1. Proje Özeti ve Mevcut Durum

OpenMD; Electron yerine native macOS `WKWebView` kullanan, düşük bellek tüketimli (~35–55 MB RAM), hızlı açılışlı ve native macOS entegrasyonuna sahip bir Markdown/MDX editörüdür.

### Doğrulama Durumu
- **`npm run typecheck` (`tsc --noEmit`):** Başarılı (0 hata).
- **`npm test` (`node --experimental-strip-types test/test-utils.js`):** Başarılı (`316` eşleşen TR/EN i18n anahtarı, `historyUtils`, `driveUtils`, Markdown/yol/OCR asset testleri geçti). *Not: Sandbox ortamında `swiftc` ModuleCache yazma kısıtı nedeniyle native Swift OCR E2E testi atlanır.*
- **`cargo test --manifest-path src-tauri/Cargo.toml`:** `63 passed; 0 failed; 0 ignored` (0.20 sn). *Not: `drive_auth`, `drive_client`, `drive_sync` ve `drive_ops` içindeki yerel loopback HTTP mock sunucu testleri `127.0.0.1:0` bind/connect erişimi gerektirir.*
- **Gerçek Google hesabı ile uçtan uca manuel test:** Henüz tamamlanmadı (bkz. Bölüm 5).

---

## 2. Şu Ana Kadar Yapılanlar

### 2.1 Çekirdek Uygulama ve Tauri v2 Mimarisi (`main`)
- **Backend (Rust 1.90+, edition 2024, Tauri v2.12.5):** Atomic/güvenli dosya I/O (`fs_ops.rs`), native diyaloglar (`rfd`), çöp kutusu entegrasyonu (`trash`), özyinelemeli klasör tarayıcı (`walkdir`), dinamik native macOS menü çubuğu (`menu.rs`), pencere kapatma koruması ve `NSAppearance` üzerinden açık/koyu tema senkronizasyonu (`objc2-app-kit`).
- **Frontend (React 19, TypeScript 5.8, Vite 6):** CodeMirror 6 editörü, canlı split önizleme (`react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `rehype-highlight`, `mermaid`), tıklanabilir GFM görev listeleri, akıllı pano görsel yapıştırma (`assets/paste-{timestamp}.png`), çoklu sekme ve oturum kurtarma, çakışmasız isimlendirme (`Untitled.md`, `Untitled 2.md`), bağımsız HTML ve native WebKit PDF dışa aktarım, Komut Paleti (`Cmd+P`) ve tam **TR / EN** yerelleştirme.
- **Güvenlik Sertleştirmesi (`7877674`):** `validate_single_component` ile path traversal koruması, görsel yükleme/kaydetmede SVG ve uzantı/yol doğrulaması (`image_ops.rs`), sıkı `tauri.conf.json` CSP politikası (`connect-src 'self' ipc: http://ipc.localhost ws://localhost:5173`).

### 2.2 Native Apple Vision PDF OCR & Görsel Çıkarma (`main`)
- `src-tauri/native/ocr_engine.swift` ve derlenmiş `ocr_engine` ikilisiyle 0 MB ek paket yükü olan hibrit boru hattı (`ocr_ops.rs`): seçilebilir dijital metni anında çıkarır, taranmış sayfalarda Apple Vision (`VNRecognizeTextRequest`) OCR çalıştırır.
- Gömülü PDF görsellerinin belgeye özel alt klasörlere çıkarılması, `folderOnly` yerleştirme modu ve önizleme lightbox desteği.
- Dinamik Tauri `assetProtocol` kapsam genişletme ve base64 otomatik geri dönüş (percent-encoded Türkçe dosya adları ve NFC/NFD uyumluluğu dahil).
- `src-tauri/build.rs` içinde `ocr_engine` ikilisi mevcutken yeniden derlemeyi atlayarak `tauri dev` sonsuz derleme döngüsü koruması.

### 2.3 Aşama 1 — Yerel Sürüm Geçmişi ve Dosya Kurtarma (`main`, `v1.2.0`)
- **`history_store.rs`:** `app_local_data_dir()/history.db` (macOS'ta `~/Library/Application Support/com.openmd.editor/history.db`), SQLite WAL modu, `rusqlite` (`bundled`), `flate2` gzip sıkıştırma, `sha2` içerik tekilleştirme ve `similar` ile satır bazlı diff motoru (50.000 satır üstü kırpma korumalı).
- **Hibrit Sürüm Politikası:** `initial` (mevcut dosyanın ilk düzenlenmesinde taban yakalama), `manual` (anında kayıt), `autosave` (varsayılan 3 dk throttling), `pre_restore` (geri alma öncesi mevcut içeriği koruma). Dosya başına varsayılan `50` sürüm (`5–200`), tekil snapshot üst sınırı `10 MiB`.
- **Yaşam Döngüsü ve Kurtarma:** `write_file`, `save_file_dialog`, `rename_file` (dosya ve klasör önek taşıma + hedef çakışma birleştirme) entegrasyonları; yerel silme geçmişi silmez. `commands/history_ops.rs` (12 IPC komutu) ile `HistoryModal.tsx`, `SettingsModal.tsx` depo ayar/istatistikleri, `TitleBar` butonu, Komut Paleti ve `Cmd+Shift+H` menü kısayolu.

### 2.4 Aşama 2 — Google Drive Bulut Yedekleme (`feat/google-drive-backup`, 17 commit)
- **Veritabanı Migrasyonu (`604de22`):** `history.db` `PRAGMA user_version` `1 → 2` veri kayıpsız migrasyon; `drive_folders`, `drive_files`, `idx_drive_files_dirty` tabloları ve `drive_*` ayar anahtarları.
- **OAuth 2.0 PKCE + Keychain (`drive_auth.rs`):** `127.0.0.1:0` tek kullanımlık loopback dinleyicisi, S256 PKCE, `state` doğrulaması, 180 sn zaman aşımı, iptal desteği (`watch` kanalı), `TokenStore` trait (`KeychainTokenStore` — servis `com.openmd.editor`, hesap `google-drive-oauth` — ve testler için `MemoryTokenStore`). `refresh_lock` ile serileştirilmiş token yenileme ve revocation (`72c110e`), `invalid_grant` durumunda `auth_required` kilitlemesi.
- **Google Drive REST v3 İstemcisi (`drive_client.rs`):** `reqwest` (`rustls-tls`) tabanlı, yapılandırılabilir endpoint'li istemci. `q` sorgu kaçışı (`'` ve `\`), RFC 3339 parser, klasör önbelleği + HTTP 404 kendi kendini onarma, `root_folder_id_hint` için `files.get` doğrulaması (`d155288`), multipart upload, media PATCH, `addParents`/`removeParents` taşıma/yeniden adlandırma, sayfalı BFS listeleme (max `5.000` öğe), `10 MiB` yükleme/indirme sınırı.
- **Senkronizasyon Motoru (`drive_sync.rs`):** `DriveManager` (`DriveState`), deterministik `compute_remote_path` (`$HOME` içi göreli yol, dışı `_external/...`), 8 durumlu state machine (`disconnected`, `paused`, `idle`, `syncing`, `pending`, `offline`, `auth_required`, `error`), 30 sn hareketsizlik + 5 dk periyodik zamanlayıcı + üstel geri çekilme (`30s → 60s → 120s → 300s → 900s`) + açılışta 2 sn gecikmeli kuyruk işleme (`019de25` backoff uyandırma düzeltmesi dahil). Farklı Google hesabına geçişte eski Drive önbelleğini temizleme (`23c1d71`).
- **Dosya Yaşam Döngüsü Hook'ları & IPC (`commands/drive_ops.rs`):** `fs_ops` (`write_file`, `create_file`, `rename_file`), `dialogs` (`save_file_dialog`) ve `history_ops` (`restore_snapshot`, `recover_file`) içinde best-effort hook'lar. **11 Tauri IPC komutu:**
  - `drive_get_status`, `drive_update_settings`, `drive_connect`, `drive_cancel_auth`, `drive_disconnect`, `drive_sync_now`, `drive_flush_before_quit`, `drive_list_remote_files`, `drive_download_file_content`, `drive_restore_file`, `drive_restore_all`.
- **Kapanışta Yedekleme (Quit Flush) & `Cmd+Q` Yakalama (`menu.rs`, `lib.rs`):** `PredefinedMenuItem::quit` yerine `"quit-app"` (`CmdOrCtrl+Q`) kullanılarak ana pencere kapatma akışına yönlendirme (ana pencere yoksa fallback çıkış testi `c4a934b`), `RunEvent::ExitRequested` engelleme, `RunEvent::Exit` içinde 3 sn acil bloklayıcı flush.
- **Frontend Entegrasyonu:** `tauriBridge.ts`, `electron.d.ts`, `driveUtils.ts`, TR/EN çeviriler, `SettingsModal.tsx` (`Bulut Yedekleme` sekmesi), `StatusBar.tsx` bulut durumu göstergesi, `DriveRestoreModal.tsx` (canlı arama, önizleme, yeni sekmede açma, tekli/toplu geri yükleme), `DriveQuitSyncModal.tsx` (10 sn quit flush + aktif sync sırasında `Escape` koruması `1c79d84`). Tüm Drive UI ve komutları yalnızca Tauri masaüstü modunda (`isTauri()`) aktiftir.
- **Son Sadeleştirme (`f1f9d14`):** Kullanıcı tanımlı özel BYO OAuth istemcisi ayarları, Keychain kaydı ve ilgili 2 IPC komutu kaldırıldı (12 dosyada -626 / +35 satır).

---

## 3. Önemli Mimari Kararlar ve Gerekçeleri

1. **Tamamen Rust backend tabanlı bulut motoru:** Token'lar ve Drive API çağrıları yalnızca Rust belleği ve macOS Keychain'de tutulur; WebView JS belleğine ve `localStorage`'a sızmaz. `tauri.conf.json` CSP hiç gevşetilmez ve kapanışta tek `tokio` motoru kuyruğu atomik boşaltır.
2. **Tek yönlü yedekleme (`Yerel → Drive`) + isteğe bağlı geri yükleme (`Drive → Yerel`):** İki yönlü çakışmalı senkronizasyon riskinden kaçınılır. Yerel disk her zaman yetkili kaynaktır; yerelde silinen dosyalar Google Drive'dan **asla otomatik silinmez**.
3. **Hassas olmayan OAuth kapsamı (`drive.file openid email`):** Google'ın ağır CASA güvenlik denetimine girmeden yalnızca OpenMD'nin oluşturduğu `OpenMD/` klasörü ve dosyalarına erişilir.
4. **BYO OAuth istemcisinin kaldırılması (`f1f9d14`):** Kullanıcı deneyimini ve kod bakımını sadeleştirmek için özel (BYO) OAuth istemci desteği kaldırıldı. Uygulama yalnızca `src-tauri/build.rs` üzerinden derleme zamanında gömülen yerleşik OAuth istemci kimlik bilgilerini (`OPENMD_GOOGLE_CLIENT_ID` ve `OPENMD_GOOGLE_CLIENT_SECRET`, süreç ortam değişkeni veya gitignore'lu `.env.local`) kullanır.
   > **Not:** `docs/superpowers/specs/2026-11-21-google-drive-backup-design.md` ve `docs/superpowers/plans/2026-11-21-google-drive-backup.md` dosyaları `f1f9d14` refactor'undan önce yazıldığı için hâlâ BYO OAuth ve 13 IPC komutu bilgisi içerir. Güncel kaynak kodda BYO yoktur ve **11 Drive IPC komutu** aktiftir.
5. **Tek SQLite veritabanı (`history.db`, `PRAGMA user_version = 2`) ve best-effort hook'lar:** Sürüm geçmişi ve Drive senkronizasyon kuyruğu aynı WAL veritabanında tutulur. Ağ, OAuth veya SQLite hataları hiçbir koşulda yerel disk kaydını engellemez ya da başarısız kılmaz.
6. **Geri yükleme güvenliği:** `validate_remote_path_segments` (`.` / `..` / `/` / `\` / NUL reddi), `resolve_available_path` ve `create_new(true)` ile path traversal ve sessiz dosya ezme engellenir. Yükleme/indirme boyutu `10 MiB` ile sınırlıdır ve yalnızca `.md`, `.mdx`, `.markdown` (geçerli UTF-8) dosyaları işlenir.
7. **Kısıtlı tarama kapsamı:** `Open Folder...` veya uygulama açılışı otomatik toplu klasör taraması tetiklemez. `drive_connect` ve `drive_sync_now` yalnızca aktif çalışma alanını (`max_depth = 8`, gizli klasörler/`node_modules`/`dist`/`target` hariç) ve/veya diske kaydedilmiş açık sekmeleri tarar.

---

## 4. Önemli Dosya ve Referans Haritası

| Alan | Dosyalar |
|---|---|
| **Backend Giriş & Menü** | [lib.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/lib.rs), [menu.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/menu.rs), [build.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/build.rs), [tauri.conf.json](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/tauri.conf.json) |
| **Yerel Sürüm Geçmişi** | [history_store.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/history_store.rs), [history_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/history_ops.rs), [HistoryModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/HistoryModal.tsx), [historyUtils.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/utils/historyUtils.ts) |
| **Google Drive Yedekleme** | [drive_auth.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/drive_auth.rs), [drive_client.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/drive_client.rs), [drive_sync.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/drive_sync.rs), [drive_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/drive_ops.rs) |
| **Drive Frontend** | [DriveRestoreModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/DriveRestoreModal.tsx), [DriveQuitSyncModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/DriveQuitSyncModal.tsx), [SettingsModal.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/SettingsModal.tsx), [StatusBar.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/components/StatusBar.tsx), [driveUtils.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/utils/driveUtils.ts) |
| **IPC & Çeviriler** | [tauriBridge.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/api/tauriBridge.ts), [electron.d.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/types/electron.d.ts), [translations.ts](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/i18n/translations.ts), [App.tsx](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src/App.tsx) |
| **Native OCR** | [ocr_ops.rs](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/src/commands/ocr_ops.rs), [ocr_engine.swift](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/src-tauri/native/ocr_engine.swift) |
| **Tasarım & Plan Dokümanları** | [2026-11-21-local-version-history-design.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/docs/superpowers/specs/2026-11-21-local-version-history-design.md), [2026-11-21-google-drive-backup-design.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/docs/superpowers/specs/2026-11-21-google-drive-backup-design.md), [2026-11-21-google-drive-backup.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/docs/superpowers/plans/2026-11-21-google-drive-backup.md) |
| **Yerel Gizli Ayarlar** | `.env.local` (gitignore'lu) — `OPENMD_GOOGLE_CLIENT_ID` ve `OPENMD_GOOGLE_CLIENT_SECRET` anahtarları tanımlıdır; **değerler git deposuna veya dokümanlara eklenmemelidir.** |

---

## 5. Sıradaki Adımlar

### Kısa Vadeli / Yayın Öncesi (`feat/google-drive-backup` → `main`)
1. **Gerçek Google hesabı ile uçtan uca manuel doğrulama:**
   - `npm run dev:tauri` ile uygulamayı başlatıp PKCE tarayıcı girişi ve macOS Keychain token saklamayı doğrula.
   - Otomatik (hareketsizlik / periyodik) ve manuel `"Şimdi Yedekle"` yüklemelerini, Drive'daki `OpenMD/` klasör hiyerarşisini kontrol et.
   - Dosya/klasör yeniden adlandırma ve taşımanın Drive'a yansıdığını (`addParents`/`removeParents`) test et.
   - Ağ kesintisinde `offline` / üstel geri çekilme davranışını ve ağ geldiğinde kuyruğun boşaltılmasını doğrula.
   - `Cmd+Q` / pencere kapatma sırasında `DriveQuitSyncModal` 10 sn flush, `"Beklemeden Kapat"`, `"İptal"` ve aktif sync sırasında `Escape` korumasını test et.
   - Farklı bir Google hesabına geçişte eski Drive önbelleğinin temizlendiğini doğrula.
   - `DriveRestoreModal` üzerinden arama, önizleme, yeni sekmede açma, tekli ve toplu çakışmasız geri yüklemeyi doğrula.
2. **Google Cloud Console ve CI/CD yapılandırması:**
   - OAuth Consent Screen durumunu (Test kullanıcıları / Production doğrulaması, `drive.file` non-sensitive kapsam) kontrol et.
   - CI/release pipeline için `OPENMD_GOOGLE_CLIENT_ID` ve `OPENMD_GOOGLE_CLIENT_SECRET` build secret'larını tanımla.
3. **`feat/google-drive-backup` dalını `main` ile birleştirme:** PR incelemesi veya doğrudan merge sonrası son doğrulama.
4. **Sürüm yükseltme ve release derlemesi:** Sürümü `1.2.0` → `1.3.0` olarak güncelle (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`) ve `npm run build:tauri` ile macOS `.app`/`.dmg` paketini üret.
5. **Dokümantasyon güncellemesi:**
   - [README.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/README.md) içine Aşama 1 (Yerel Sürüm Geçmişi) ve Aşama 2 (Google Drive Bulut Yedekleme) özelliklerini ekle.
   - [2026-11-21-google-drive-backup-design.md](file:///Users/aykuttasdelen/Documents/Projeler/OpenMD/docs/superpowers/specs/2026-11-21-google-drive-backup-design.md) içindeki eski BYO OAuth ve 13 IPC komutu ifadelerine güncel refactor (`f1f9d14`) notu düş.

### Orta / Uzun Vadeli İyileştirmeler (Opsiyonel Roadmap)
- `assets/` görsellerinin ve ikili eklerin bulut yedeklemeye dahil edilmesi (şu an yalnızca `.md`, `.mdx`, `.markdown` <= 10 MiB).
- İki yönlü senkronizasyon / çakışma çözümü veya harici dosya değişiklik izleyicisi (file watcher) değerlendirmesi.
- Tauri updater ile otomatik güncelleme ve macOS code signing / notarization süreci.

---

## 6. Hızlı Başlangıç / Geliştirici Komutları

```bash
# Masaüstü geliştirme modu (Vite + Tauri)
npm run dev:tauri

# TypeScript tip kontrolü ve frontend birim testleri
npm run typecheck
npm test

# Rust backend testleri ve Clippy kalite kapısı
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings

# Production macOS paketi (.app / .dmg)
npm run build:tauri
```
