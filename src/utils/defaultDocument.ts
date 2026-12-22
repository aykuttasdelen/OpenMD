export const DEFAULT_WELCOME_MARKDOWN = `# Hoş Geldiniz! 🚀 OpenMD Markdown Editörü

**OpenMD**, macOS için tasarlanmış modern, hızlı ve estetik bir açık kaynak Markdown editörüdür. Kod yazarken, not tutarken veya dokümantasyon hazırlarken en akıcı deneyimi sunar.

> [!NOTE]
> OpenMD, macOS Human Interface Guidelines (HIG) ilkelerine göre tasarlanmıştır. \`Cmd+P\` tuşlarına basarak **Komut Paleti**'ne dilediğiniz an erişebilirsiniz.

---

## ⚡ Hızlı Kısayollar

| Özellik | macOS Kısayolu | Açıklama |
| :--- | :--- | :--- |
| **Yeni Belge** | \`Cmd + N\` | Yeni boş bir sekme açar |
| **Dosya Aç** | \`Cmd + O\` | Bilgisayarınızdan bir \`.md\` dosyası seçer |
| **Klasör Aç** | \`Cmd + Shift + O\` | Çalışma alanı klasör ağacını açar |
| **Kaydet** | \`Cmd + S\` | Mevcut belgeyi diske kaydeder |
| **Kenar Çubuğu** | \`Cmd + \\\` | Dosya gezgini ve başlık ağacını açar/kapatır |
| **Görünüm Modları** | \`Cmd + 1 / 2 / 3 / 4\` | Editör / Bölünmüş / Önizleme / Canlı Önizleme |
| **Odak Modu (Zen)** | \`Cmd + Alt + Z\` | Dikkat dağıtmayan tam ekran yazım modu |
| **Tablo Hizalama** | \`Cmd + Alt + T\` | İmleçteki Markdown tablosunu otomatik hizalar |
| **Panodan / Görselden OCR** | \`Cmd + Alt + V\` / \`Cmd + Alt + I\` | Pano veya görseldeki metni Apple Vision ile aktarır |
| **Sürüm Geçmişi** | \`Cmd + Shift + H\` | Belgenin yerel SQLite geçmişini ve farklarını açar |
| **Komut Paleti** | \`Cmd + P\` | Hızlı eylem, dosya ve başlık arama penceresi |
| **Dışa Aktar** | \`Cmd + E\` | Tek tıkla stilize HTML ve çok sayfalı PDF |

---

## ✨ Öne Çıkan Özellikler

- **Canlı Önizleme (\`Cmd + 4\`)**: Başlıklar, bağlantılar, kod blokları ve görev listeleri yazarken satır içi biçimlendirilir.
- **Odak Modu (\`Cmd + Alt + Z\`)**: Kenar çubuğu ve araç çubuklarını gizleyerek yalnızca metninize odaklanmanızı sağlar (\`Esc\` ile çıkabilirsiniz).
- **Akıllı Tablo Biçimlendirme (\`Cmd + Alt + T\`)**: İmleç bir tablo içindeyken tüm sütun genişliklerini ve hizalamaları tek tuşla düzenler.
- **Görsel, Pano ve PDF OCR**: Apple Vision motoruyla PDF dosyalarından, panoya kopyalanan ekran görüntülerinden (\`Cmd + Alt + V\`) veya görsellerden (\`Cmd + Alt + I\`) doğrudan metin aktarabilirsiniz.
- **Yerel Sürüm Geçmişi (\`Cmd + Shift + H\`)**: Kaydedilen belgelerinizin anlık görüntülerini sıkıştırılmış SQLite deposunda saklar, satır bazlı fark (diff) gösterir ve önceki sürümlere dönmenizi sağlar.

---

## 📋 İnteraktif Görev Listesi

Aşağıdaki görevleri doğrudan önizleme ekranından işaretleyebilirsiniz:
- [x] macOS Pencere Entegrasyonu ve Cam Efekti
- [x] CodeMirror 6 Sözdizimi Vurgulama ve Canlı Önizleme (\`Cmd + 4\`)
- [x] Canlı Bölünmüş Ekran (Split-view)
- [ ] Kendi Markdown dosyanızı açın (\`Cmd+O\`)
- [ ] Belgeyi PDF olarak dışa aktarmayı deneyin
- [ ] Bu kılavuzu dilediğiniz zaman **Komut Paleti** (\`Cmd+P\`) veya **Ayarlar → Hakkında** üzerinden yeniden açabilirsiniz

---

## 🧮 Matematiksel Formüller (KaTeX Desteği)

İster satır içi formüller $f(x) = \\int_{-\\infty}^\\infty \\hat{f}(\\xi)\\,e^{2 \\pi i \\xi x}\\,d\\xi$, ister blok formüller oluşturun:

$$
E = mc^2 \\quad \\Longleftrightarrow \\quad \\nabla \\times \\mathbf{B} = \\mu_0\\mathbf{J} + \\mu_0\\epsilon_0\\frac{\\partial\\mathbf{E}}{\\partial t}
$$

---

## 📊 Akıllı Diyagramlar (Mermaid.js)

Kod blokları içinde doğrudan akış şemaları ve mimari diyagramlar çizebilirsiniz:

\`\`\`mermaid
graph TD
    A[Markdown Metni] -->|CodeMirror 6| B(Anlık Parser)
    B --> C{Render Modu}
    C -->|Split View| D[GFM + KaTeX + Mermaid]
    C -->|Export| E[Stilli Bağımsız HTML & PDF]
    D --> F[macOS Görsel Şölen]
\`\`\`

---

## 💻 Kod Blokları ve Sözdizimi Renklendirme

\`\`\`typescript
interface DocumentStats {
  words: number;
  characters: number;
  readingTimeMinutes: number;
}

export function calculateStats(content: string): DocumentStats {
  const words = content.trim().split(/\\s+/).filter(Boolean).length;
  const characters = content.length;
  const readingTimeMinutes = Math.ceil(words / 200);
  return { words, characters, readingTimeMinutes };
}
\`\`\`

---

> [!TIP]
> Sol kenar çubuğundaki **Anahat (Outline)** sekmesine tıklayarak belgenizdeki başlıklara anında zıplayabilirsiniz!

Keyifli yazmalar! ✍️
`;
