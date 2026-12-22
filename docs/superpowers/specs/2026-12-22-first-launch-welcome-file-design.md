# İlk Kurulum `Hoş Geldiniz.md` Dosyası ve Tek Seferlik Bayrak Tasarımı

**Tarih:** 2026-12-22  
**Durum:** Onaylandı (Kullanıcı onayı: *"Onaylıyorum"*)  
**Kapsam:** Küçük değişiklik (mevcut `useTabs.ts` ve `test/test-utils.js`)

## Amaç (Intent & Why)
Uygulama sıfırdan kurulduğunda `Hoş Geldiniz.md` tanıtım dosyasının diskte gerçek bir Markdown dosyası olarak oluşması, kullanıcının isterse düzenleyip/silebilmesi ve bu dosyayı bir kez gördükten sonra sekmeyi kapatıp uygulamadan çıktığında tekrar açıldığında bir daha görmemesi.

## Hedefler / Kapsam Dışı / Anti-Hedefler
- **Hedefler:**
  - Gerçek ilk kurulumda (`drafts.length === 0`, legacy `localStorage` boş ve `welcome_guide_shown_v1 !== 'true'`) `~/Documents/OpenMD/Hoş Geldiniz.md` (veya kullanıcı tarafından ayarlanmış `defaultSavePath`) dosyasını oluşturup gerçek sekme (`filePath` dolu) olarak açmak.
  - Dosya diskte zaten varsa üzerine yazmadan mevcut içeriğiyle açmak.
  - Tek seferlik `welcome_guide_shown_v1 = 'true'` bayrağını SQLite `app_prefs` (ve fallback olarak `localStorage`) içine kaydetmek.
  - Bayrak işaretliyken oturum boş olsa bile temiz bir `İsimsiz.md` sekmesi açmak; `Hoş Geldiniz.md` dosyasını yeniden oluşturmamak.
  - `Documents` klasörüne yazma izni reddedilirse veya disk hatası oluşursa uygulamayı kırmadan bellek içi `createWelcomeTab()` sekmesine düşmek ve bayrağı işaretlemek.
- **Kapsam Dışı (Non-Goals):**
  - Ayarlar ekranına yeni "Başlangıç davranışı" seçeneği eklememek.
  - Yeni Rust komutu, npm paketi veya Cargo bağımlılığı eklememek.
  - Mevcut kullanıcıların kayıtlı oturum sekmelerini değiştirmemek.
- **Anti-Hedefler:**
  - Kullanıcının düzenlediği mevcut `Hoş Geldiniz.md` dosyasının üzerine yazmak.
  - Sekmeyi kapatıp uygulamadan çıkan kullanıcıya her açılışta karşılama dosyasını tekrar göstermek.

## Değerlendirilen Yaklaşımlar
- **Yaklaşım A — Yalın İlk Kurulum Dosyası + Tek Seferlik Bayrak *(Seçildi)*:** İlk kurulumda gerçek `.md` dosyası oluşturur, `welcome_guide_shown_v1` ile işaretler, kapatılınca bir daha göstermez. Ekstra ayar karmaşası yoktur.
- **Yaklaşım B — Yaklaşım A + Ayarlar'da "Başlangıç Davranışı" Seçicisi:** Her açılışta son oturum / boş belge / kılavuz seçimi sunar. Çoğu kullanıcı için gereksiz ayar karmaşası ve durum kombinasyonu eklediği için elendi.

## Kararlaştırılan Davranış
1. **Bayrak Anahtarları:**
   - SQLite `app_prefs`: `welcome_guide_shown_v1 = 'true'`
   - `localStorage` fallback: `openmd-welcome-guide-shown-v1 = 'true'`
2. **Sıfır Kurulum:** `~/Documents/OpenMD/Hoş Geldiniz.md` (veya önceden seçilmiş `defaultSavePath/Hoş Geldiniz.md`) `readFile` ile kontrol edilir; yoksa `createDirectory` + `writeFile` ile oluşturulur ve `filePath` dolu, `isModified: false` sekme olarak açılır.
3. **Mevcut Kullanıcı / Sonraki Açılışlar:**
   - `drafts.length > 0` veya legacy migration veya pre-hydration Finder dosya açılışı varsa bayrak sessizce `'true'` işaretlenir.
   - Bayrak `'true'` iken oturum boşsa temiz `İsimsiz.md` açılır.
   - **Komut Paleti (`Cmd+P`)** ve **Ayarlar → Hakkında → Hoş Geldiniz Kılavuzunu Aç** mevcut şekilde isteğe bağlı çalışmaya devam eder.

## Doğrulama
- `test/test-utils.js` içinde `useTabs.ts` kaynak/sözleşme testleri.
- `npm run typecheck`, `npm test`, `npm run build && npm run check:bundle`, `cargo test --manifest-path src-tauri/Cargo.toml`, `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`.
