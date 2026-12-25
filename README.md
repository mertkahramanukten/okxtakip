# okxtakip

**okxtakip**, [`bot-motoru`](https://github.com/mertkahramanukten/bot-motoru) sanal işlem (paper trading) ve nicel analiz platformunun derleme adımı gerektirmeyen (zero-build, saf HTML/CSS/JavaScript) web arayüzü ve PWA uygulamasıdır.

- **Canlı Adres:** [okxtakip.kahramanukten.com](https://okxtakip.kahramanukten.com)
- **Geçmiş Aylık Karşılaştırma (Herkese Açık):** [okxtakip.kahramanukten.com/aylik.html](https://okxtakip.kahramanukten.com/aylik.html)
- **Strateji Rehberi & Sözlük (Herkese Açık):** [okxtakip.kahramanukten.com/rehber.html](https://okxtakip.kahramanukten.com/rehber.html)

> **Güvenlik ve Gizlilik:** Bu panel gerçek emir göndermez. Ekran görüntüsü (OCR) ve PDF ekstre portföy içe aktarma işlemleri tamamen tarayıcı içinde çalışır; görseller veya PDF dosyaları hiçbir sunucuya yüklenmez.

---

## Ön Yüz Mimarisi

```mermaid
flowchart LR
    subgraph PAGES["Statik Sayfalar (GitHub Pages / PWA)"]
        IDX["index.html (9 Sekmeli Ana Panel)"]
        AYL["aylik.html + aylik.json<br/>(Aylık Geçmiş Karşılaştırma)"]
        REH["rehber.html + rehber.js<br/>(Strateji Rehberi & Sözlük)"]
    end

    subgraph ENGINES["Saf Deterministik JS Motorları (UMD)"]
        ENG["engine.js (v3.0.0-bm055)<br/>Backtest, DSR, PBO, Risk, FX"]
        MAC["macro.js<br/>12 FRED Türetme, ALFRED, 8 Oran"]
        SEN["sentiment.js<br/>7 Kapsam Deneysel Duyarlılık"]
    end

    subgraph UIMOD["Arayüz Modülleri"]
        STU["studio.js — Strateji Stüdyosu"]
        KOY["koyfin.js — 7 Görünümlü Makro & Piyasa Panosu"]
        IMP["importer.js — Tarayıcı İçi OCR / PDF / CSV"]
        TRD["trend.js & yaris.js — Grafik ve Yarış"]
    end

    subgraph BACKEND["Supabase (bot-motoru)"]
        RPC["PostgreSQL RLS RPC'leri<br/>tb_*, us_*, wl_*, st_*, al_*"]
        MQ["market_quote v12<br/>(14 Salt-Okunur Veri Ucu)"]
    end

    IDX --> STU --> ENG
    IDX --> KOY --> MAC
    KOY --> SEN
    IDX --> IMP
    IDX --> TRD
    AYL --> TRD
    IDX <--> RPC
    IDX <--> MQ
```

---

## Başlıca Modüller

| Dosya | Rol |
|---|---|
| `index.html` & `panel.css` | 9 sekmeli (`Özet`, `Yarış`, `Stüdyo`, `ABD Botu`, `Takip`, `Kripto`, `İşlemler`, `Bilgi`, `Yönetim`) duyarlı (320px–1600px+) PWA ana uygulaması. |
| `engine.js` | Kurumsal düzeyde deterministik finansal simülasyon ve istatistiksel doğrulama motoru (`StudioEngine` v3.0.0-bm055): günlük FRED risksiz faizli Excess Sharpe (252/365), katı warm-up, 3'lü Train/Val/Bağımsız Test bölünmesi, Walk-Forward, DSR, CSCV PBO, varlık bazlı delta dengeleme, platform ücretleri, 8 alanlı veri bütünlüğü, sinyal/işlem fiyat ayrımı ve çoklu para birimi (`USD`/`TRY`/`EUR`/`USDT`) normalizasyonu. |
| `studio.js` | 14 hazır strateji şablonuyla oynama, sıfırdan kural oluşturma, çoklu strateji portföyü kaydetme, bakiye ekleme ve ortak para biriminde birleşik simülasyon arayüzü (`TradeStudio`). |
| `koyfin.js` | 7 alt sekmeli Koyfin tarzı ücretsiz analiz panosu (`TradeKoyfin`): Sektör/Faktör Isı Haritası, **Makro & Oranlar** (12 FRED + ALFRED vintage + 8 göreceli performans oranı), Piyasa Duyarlılığı, ABD Getiri Eğrisi, Risk–Getiri Scatter + R², Portföy Röntgeni, Uyarı Merkezi ve SEC EDGAR 10-K şirket finansal kartı. |
| `macro.js` | 12 FRED serisinden 6 yerel makro türetme, ALFRED point-in-time backtest sinyal koruması ve 8 göreceli performans oranının (20G/60G yardımcı piyasa göstergesi) deterministik hesaplayıcısı (`MacroAnalytics`). |
| `sentiment.js` | Bitcoin dışına genişletilmiş 7 bağımsız deneysel piyasa duyarlılığı motoru (`MarketSentiment`; geçmişe dayalı yüzdelik/Z-skor, eksik=0 engeli, kapsam kapısı, korelasyon/Etkin N uyarısı ve `BTC_ONLY` izole Alternative.me referansı). |
| `importer.js` | Ekran görüntüsü (Tesseract.js OCR), PDF ekstre (`pdf.js`) ve Metin/CSV'den portföy içe aktarma modülü (`PortfolioImporter`). |
| `trend.js`, `yaris.js`, `rehber.js` | Herkese açık eksenli/birimli performans grafikleri, 18+1 ABD strateji yarışı tablosu ve aranabilir strateji rehberi bağlantıları. |

---

## Test ve Doğrulama

```bash
# 1. JS sözdizimi denetimi
node --check engine.js studio.js importer.js sentiment.js macro.js koyfin.js trend.js yaris.js rehber.js

# 2. Deterministik Node.js birim testleri (22 test)
node --test tests/test_studio_engine.mjs tests/test_sentiment.mjs tests/test_macro.mjs

# 3. Playwright Chromium tam uçtan uca ve duyarlılık testi (320–1280px, 0 yatay taşma, 0 JS hatası)
CHROME_BIN=/usr/bin/google-chrome python3 tests/test_panel.py
```

---

## Kapsamlı Dokümantasyon

- **[`docs/DOKUMANTASYON.md`](docs/DOKUMANTASYON.md)** — Tüm sayfalar, JS motorları, veri sözleşmeleri, istatistiksel doğrulama metrikleri, backend API haritası ve test kapsamının ayrıntılı teknik dokümantasyonu.
- Backend Python motoru, Supabase Edge Functions ve veritabanı şeması için bkz. [`mertkahramanukten/bot-motoru/docs/MIMARI_VE_KOD_DOKUMANTASYONU.md`](https://github.com/mertkahramanukten/bot-motoru/blob/main/docs/MIMARI_VE_KOD_DOKUMANTASYONU.md).