# okxtakip — Kapsamlı Ön Yüz ve Analiz Motoru Dokümantasyonu

> **Kapsam:** Bu belge `mertkahramanukten/okxtakip` deposundaki tüm HTML sayfalarını, tarayıcı içi finansal/istatistiksel analiz motorlarını (`engine.js`, `macro.js`, `sentiment.js`), arayüz modüllerini (`studio.js`, `koyfin.js`, `importer.js`, `trend.js`, `yaris.js`, `rehber.js`), backend API/RPC sözleşmelerini ve otomatik test paketlerini kod tabanına birebir dayalı olarak belgeler.

---

## İçindekiler

1. [Uygulama Yapısı, Sayfalar ve PWA](#1-uygulama-yapısı-sayfalar-ve-pwa)
2. [Ana Panel Sekmeleri ve Kullanıcı Akışları (`index.html`)](#2-ana-panel-sekmeleri-ve-kullanıcı-akışları-indexhtml)
3. [Finansal Simülasyon ve İstatistiksel Doğrulama Motoru (`engine.js` & `studio.js`)](#3-finansal-simülasyon-ve-istatistiksel-doğrulama-motoru-enginejs--studiojs)
4. [Makroekonomi, ALFRED ve Göreceli Performans Oranları (`macro.js`)](#4-makroekonomi-alfred-ve-göreceli-performans-oranları-macrojs)
5. [Deneysel Çoklu-Piyasa Duyarlılığı Motoru (`sentiment.js`)](#5-deneysel-çoklu-piyasa-duyarlılığı-motoru-sentimentjs)
6. [Koyfin Tarzı Analiz Panosu (`koyfin.js`)](#6-koyfin-tarzı-analiz-panosu-koyfinjs)
7. [Gizlilik Odaklı Portföy İçe Aktarıcı (`importer.js`)](#7-gizlilik-odaklı-portföy-içe-aktarıcı-importerjs)
8. [Grafik Standartları ve Yardımcı Modüller (`trend.js`, `yaris.js`, `rehber.js`)](#8-grafik-standartları-ve-yardımcı-modüller-trendjs-yarisjs-rehberjs)
9. [Backend API & Supabase RPC Sözleşmesi](#9-backend-api--supabase-rpc-sözleşmesi)
10. [Test Altyapısı ve Kalite Kapıları (`tests/`)](#10-test-altyapısı-ve-kalite-kapıları-tests)

---

## 1. Uygulama Yapısı, Sayfalar ve PWA

`okxtakip` hiçbir bundler veya framework derlemesi gerektirmez; doğrudan GitHub Pages (`CNAME`: `okxtakip.kahramanukten.com`) üzerinden sunulur. Önbellek yönetimi `index.html` içindeki `?v=NN` sürüm parametreleriyle yapılır.

| Dosya | Satır | Görev |
|---|---:|---|
| `index.html` | 3.928 | Oturum yönetimi, 9 sekmeli ana kokpit, ABD 3D Canvas grafikleri, Kripto/Özet/Takip/İşlemler/Bilgi/Yönetim arayüzleri ve modül montajı. |
| `panel.css` | 387 | Karanlık tema, duyarlı tablo sarmalayıcıları (`.kf-table-wrap`), Stüdyo/Koyfin/Duyarlılık bileşen stilleri ve mobil kırılım kuralları. |
| `aylik.html` & `aylik.json` | 112 | Giriş gerektirmeyen aylık geçmiş strateji karşılaştırma ve takvim görünümü (`recent`, `prior`, `long`, `stocks`, `crypto`). |
| `rehber.html`, `rehber.css`, `rehber.js` | 801 | Giriş gerektirmeyen aranabilir strateji rehberi (13 ABD fonu, 5 hisse kuralı, SPY, 16 kripto stratejisi, 4 geçmiş kripto testi, sözlük ve Orkestra tarayıcı örneği). |
| `manifest.webmanifest` & ikonlar | — | Mobil ana ekrana eklenebilir PWA tanımları. |

### Güvenlik ve Oturum Kuralları
- Çıkış (`#logout`) yapıldığında tüm oturum anahtarları ve form alanları temizlenir, sayfa yeniden yüklenir; önceki kullanıcıya ait hiçbir yanıt bellekten yeniden kullanılmaz.
- Giriş öncesi ekranda yalnızca herkese açık tarihsel karşılaştırmalar ve rehber görünür; kullanıcı portföy, uyarı ve strateji verileri asla sayfaya gömülmez.

---

## 2. Ana Panel Sekmeleri ve Kullanıcı Akışları (`index.html`)

| Sekme | İçerik ve Yetenekler |
|---|---|
| **Özet** | Canlı Piyasa Havası (BTC 50g trendi, 20g oynaklık, Korku & Açgözlülük, Vadeli fonlama, 90g Hurst, BTC OI), ABD Botu / SPY özet grafiği ve açık pozisyonlar. |
| **Yarış** | `paper_league` günlük 18 ABD stratejisi + SPY yarışı (`yaris.js`), fon/hisse filtreleme, dönem getirisi, maliyet ve otomatik takvim. |
| **Stüdyo** | Kişisel strateji laboratuvarı (`studio.js` + `engine.js`): 14 hazır şablonla oynama, sıfırdan strateji kurma, 1–20Y backtest, kurumsal doğrulama, çoklu strateji kaydı, bakiye ekleme ve ortak para biriminde birleşik portföy simülasyonu. |
| **ABD Botu** | 3 alt sekme (`Kokpit & 3D`, `Emirler & Midas`, `Analizler`), etkileşimli 3D Canvas grafikler, canlı maliyet / açık K-Z kartları, `+250/+500/+1.000 USD` bakiye ekleme (`us_add_capital`) ve rapor akordeonları. |
| **Takip** | Canlı Piyasa Nabzı, hibrit Kripto/Hisse/BIST arama, 2D/3D şerit fiyat + SMA50/200 grafiği, **SEC EDGAR 10-K şirket finansal kartı**, kişisel portföy K/Z (`USD`/`TRY`/`USDT`), **OCR/PDF/CSV Portföy İçe Aktarma** ve 7 sekmeli **Makro & Piyasa Analiz Panosu** (`koyfin.js`). |
| **Kripto** | Canlı `tick` v16 turnuva sıralaması, Tur 1–2 arşiv rozetleri, `+100/+500/+1.000 USDT` bakiye ekleme (`tb_add_capital`) ve bakiye defteri. |
| **İşlemler** | Kripto açık/kapalı işlemler ve bot karar kayıtları (`decisions`). |
| **Bilgi** | Strateji özetleri, sözlük ve `rehber.html` derin bağlantıları. |
| **Yönetim** | Yalnızca sahip (`is_owner`) görünümü: kullanıcı/bot yönetimi ve kripto `DURDUR` (kill switch) kontrolü. |

---

## 3. Finansal Simülasyon ve İstatistiksel Doğrulama Motoru (`engine.js` & `studio.js`)

**Kaynaklar:** `engine.js` (2.536 satır, `StudioEngine` v3.0.0-bm055 — saf UMD modülü, Node.js ve tarayıcıda aynı kod) ve `studio.js` (1.316 satır, `TradeStudio`).

> Matematiksel formüller ve 10 yıllık Öncesi/Sonrası kıyaslama tablosu ayrıca [`bot-motoru/docs/studyo_finansal_dogrulama.md`](https://github.com/mertkahramanukten/bot-motoru/blob/main/docs/studyo_finansal_dogrulama.md) içinde belgelenmiştir.

### 3.1 Finansal Modelleme ve Veri Bütünlüğü
- **Ortak 8 Alanlı Veri Standardı (`STANDARD_RECORD_FIELDS`):** `symbol`, `source`, `currency`, `timestamp`, `available_at`, `fetched_at`, `adjustment_type`, `quality_status`.
- **Ortak Doğrulayıcı (`validateFinancialSeries`, `mergeQualityReports`):** Eksik (sıfırla doldurmadan), geçersiz, tekrarlanan, kronolojik sırası bozuk, güncel olmayan veya temettü/bölünme varken ham fiyatla özdeş (`unadjusted`) verileri tespit eder. Veri kalitesi yetersizse sonuç `reliable: false` işaretlenir ve kullanıcıya kırmızı uyarı + Sembol Bazlı Denetim Tablosu gösterilir.
- **Point-in-Time Koruması:** Backtest karar anında yalnızca `available_at <= decisionTs` koşulunu sağlayan barlar ve risksiz faiz gözlemleri kullanılır (`alignDataset`, `alignRiskFree`).
- **Sinyal vs İşlem Fiyatı Ayrımı:** Göstergeler ve momentum sinyalleri düzeltilmiş toplam getiri kapanışından (`signalPrice = adjClose`), alım/satım dolumları ise bir sonraki günün açılış fiyatından (`execOpen`) hesaplanır. Temettü çifte sayımı (`DIVIDEND_DOUBLE_COUNT`) ve doğrulanmamış düzeltme (`UNVERIFIED_ADJUSTMENT`) açık hata ile engellenir.
- **Risksiz Faiz ve Piyasa Yıllıklandırması:** Excess Sharpe her gün FRED `DGS3MO` risksiz faizini düşer; eksik risksiz faiz sessizce `0` kabul edilmez (`MISSING_RISK_FREE`). Yıllıklandırma ABD için `252`, Kripto için `365` gündür.
- **Katı Warm-Up Ayrımı (`computeRequiredWarmup`):** 1, 2, 5, 10, 15 ve 20 yıllık testlerde gösterge ısınma dönemi değerlendirme penceresinden ayrılır; geçmiş veri yetersizse SMA periyodu sessizce kısaltılmaz, `INSUFFICIENT_HISTORY` hatası verilir.
- **Varlık Bazlı Dengeleme ve Platform Ücretleri (`PLATFORM_FEES`):** Önce satışlar, sonra alımlar işlenir; sabit komisyon (`feeFlat`), oransal komisyon (`feePct`), asgari ücret (`minFee`), yarım spread (`spreadBps`), kayma (`slipBps`) ve isteğe bağlı karekök piyasa etkisi ayrıştırılarak hesaplanır, yıllık tek yönlü devir hızı (turnover) raporlanır. Popüler 10 platform önayarı (Midas ABD `1,50 USD`, IBKR, OKX, Binance vb. + ABD/Kripto ortalamaları) desteklenir.

### 3.2 Çoklu Para Birimi Normalizasyonu (`USD`, `TRY`, `EUR`, `USDT`)
- Varsayılan portföy para birimi `USD`'dir; `USD`, `TRY`, `EUR` ve `USDT` arasında yapılandırılabilir.
- Tarihsel işlemlerde her günün kendi döviz kuru (`buildFxRates`) kullanılır; `USDT === 1 USD` varsayımı yapılmaz (gerçek `USDT-USD` serisi kullanılır).
- **Yerel Getiri vs Kur Etkisi (FX) Ayrıştırması:** Toplam getiri çarpımsal olarak varlığın kendi getirisi ve döviz kuru etkisi şeklinde ayrı ayrı raporlanır.
- **Birleşik Portföy Koruması (`combinePortfoliosInCurrency`):** Farklı para birimlerindeki strateji tutarları asla doğrudan toplanmaz; önce tek seçilen para birimine tarihsel kurla dönüştürülür.

### 3.3 Aşırı Uyum (Overfitting) ve Portföy Risk Yönetimi
- **3'lü Kronolojik Bölünme (`runValidationSuite`):** Geliştirme (`%50`) / Doğrulama (`%25`) / **Bağımsız Test (`%25` — parametre seçiminde asla kullanılmaz, sıfır sızıntı)**.
- **İstatistiksel Metrikler:** Walk-Forward analizi, kalıcı deneme sayacı (`M`), **Deflated Sharpe Ratio (`computeDeflatedSharpe`)**, **CSCV Probability of Backtest Overfitting (`computePBOFromMatrix`)**, parametre hassasiyet taraması ve tarihsel kriz dönemleri kırılımı (`2008`, `2020`, `2022`, `2025–2026`).
- **Portföy Risk Kontrolleri (`applyRiskControls`, `DEFAULT_RISK`):** Maksimum tek varlık ve sektör ağırlığı, volatilite hedefleme, korelasyon tabanlı çeşitlendirme cezası, brüt maruziyet tavanı, MaxDD devre kesicisi, tarihsel `%95 / %99 VaR` ve `CVaR (Expected Shortfall)` ve takvim boşluğunda/bayat veride işlem engelleme.

---

## 4. Makroekonomi, ALFRED ve Göreceli Performans Oranları (`macro.js`)

**Kaynak:** `macro.js` (511 satır, `MacroAnalytics` — saf UMD modülü).

### 4.1 12 FRED Makro Serisi, 6 Yerel Türetme ve ALFRED Koruması
- **`FRED_CATALOG`:** 12 serinin (`CPIAUCSL`, `CPILFESL`, `UNRATE`, `FEDFUNDS`, `DGS3MO`, `DGS10`, `T10Y2Y`, `T10Y3M`, `VIXCLS`, `DTWEXBGS`, `BAMLH0A0HYM2`, `NFCI`) lisans, revizyon ve ALFRED gereksinim meta verilerini taşır.
- **`computeDerivedIndicators(rawMap)`:** 6 göstergeyi yerel olarak hesaplar:
  1. Yıllık enflasyon oranı (Manşet & Çekirdek CPI YoY `%`)
  2. Enflasyon eğilimi (3A YoY değişimi + 3A yıllıklandırılmış hız)
  3. Faiz değişim eğilimi (`FEDFUNDS`, `DGS3MO`, `DGS10` + reel politika faizi)
  4. Getiri eğrisi inversiyonu (`T10Y2Y` ve `T10Y3M`)
  5. Kredi riskindeki değişim (`BAMLH0A0HYM2` 1A/3A bps)
  6. ABD doları güçlenme/zayıflama eğilimi (`DTWEXBGS` 1A/3A/6A `%` + SMA50)
- **`validateBacktestSignalEligibility` & `alignMacroForBacktest`:** Yayın tarihi doğrulanmamış veya ALFRED vintage olmadan kullanılan revize serileri geçmiş işlem sinyallerinde açık hata koduyla (`ALFRED_VINTAGE_REQUIRED`, `UNVERIFIED_PUBLICATION_DATE`) engeller.

### 4.2 8 Göreceli Performans Oranı — BM-058 (`computeRelativeRatios`)
- **Yeni veri sağlayıcısı yok:** Mevcut Yahoo Finance ETF ve OKX spot onaylı günlük kapanışlarından (`market_quote?action=ratios`) beslenir.
- **Kapsam (`RELATIVE_RATIO_SPECS`):** `QQQ / SPY`, `IWM / SPY`, `RSP / SPY`, `XLY / XLP`, `HYG / LQD`, `SPY / TLT`, `GLD / SPY`, `ETH / BTC`.
- **Hesaplama:** İki bacağın ortak işlem günlerinde hizalanmasıyla son oran, **20 günlük** ve **60 günlük** yüzde değişim, 60 günlük sparkline dizisi ve piyasa bağlamı üretilir. Eksik bacaklarda asla sıfır doldurulmaz (`available: false`).
- **Sinyal Rolü:** Tüm çıktılar `directTradeSignal: false`, `signalRole: "contextual_market_indicator"` ve açık *"doğrudan yatırım sinyali değildir; piyasa koşullarını değerlendiren yardımcı göstergelerdir"* bildirimi taşır.

---

## 5. Deneysel Çoklu-Piyasa Duyarlılığı Motoru (`sentiment.js`)

**Kaynak:** `sentiment.js` (403 satır, `MarketSentiment` — saf UMD modülü).

- **Harici Bitcoin Referansı (`ALTERNATIVE_ME_META`):** Alternative.me Fear & Greed Index kesin olarak `BTC_ONLY` olarak izole edilir; ETH, diğer kripto varlıkları veya hisse senetleri için kullanılmaz. Yayınlanan 6 ağırlık (askıya alınan `%15` anket bileşeni dahil) ve yeniden dağıtım varsayımı yapılmadığı açıkça gösterilir.
- **7 Bağımsız Kapsam:** `BTC`, `ETH`, `SOL`, `CRYPTO_HIGH_VOL` (7 yüksek hacimli altcoin), `CRYPTO_MARKET` (genel kripto), `US_EQUITY` (`SPY` + `^VIX` + 11 sektör) ve `BIST100` (`XU100.IS` + 10 likit BIST hissesi).
- **Normalizasyon ve Kurallar:**
  - Her bileşen yalnızca geçmiş verilerle (`historicalPercentile`, `historicalZScore`) normalize edilir — sıfır lookahead.
  - Varsayılan ağırlık eşittir ve arayüzden yapılandırılabilir; ağırlıkların finansal olarak doğrulanmış olduğu iddia edilmez.
  - Funding rate ve open interest artışı tek başına olumlu/olumsuz sinyal varsayılmaz (nötr konumlanma uyarısı ve tek tıkla ağırlığı sıfırlama butonu).
  - Eksik bileşen asla `0` sayılmaz; kapsam `< 3` bileşen veya `< %50` ise skor üretilmez, `< %80` ise düşük kapsam uyarısı verilir.
  - **`analyzeRedundancy`:** Yüksek korelasyonlu (`|r| >= 0,70`) bileşen çiftlerini ve Etkin Bağımsız Bileşen sayısını ($N_{\text{eff}}$) raporlar.

---

## 6. Koyfin Tarzı Analiz Panosu (`koyfin.js`)

**Kaynak:** `koyfin.js` (1.102 satır, `TradeKoyfin`) — `Takip` sekmesine monte edilir ve 7 alt görünüm sunar:

1. **🔥 Sektör & Faktör Isı Haritası:** 24 ETF (`sectors`, `factors`, `macro`) çoklu dönem ısı haritası ve sıralama.
2. **🏛️ Makro & Oranlar:** 6 yerel türetilmiş makro kartı, **⚖️ Göreceli Performans Oranları (20G / 60G + 60G SVG sparkline)** tablosu, 12 FRED lisans/revizyon denetim tablosu ve etkileşimli **ALFRED Vintage Doğrulayıcı** (`action=macro` ve `action=ratios` paralel yüklenir).
3. **🧭 Piyasa Duyarlılığı:** 7 kapsam kartı, yüzdelik/Z-skor geçişi, etkileşimli ağırlık ayarları, yüksek hacimli altcoin dökümü ve izole BTC Alternative.me kartı.
4. **📈 ABD Getiri Eğrisi:** Bugün / 1A / 1Y çoklu eğri SVG grafiği ve `10Y-2Y`, `10Y-3M`, `2Y-Fed` makasları.
5. **🎯 Risk–Getiri Scatter:** 24 ETF yıllık volatilite vs 1Y/3A getiri dağılımı ve OLS regresyon $R^2$ çizgisi.
6. **🩺 Portföy Röntgeni:** İzleme listesindeki açık pozisyonlar için volatilite, SPY betası, kriz stres senaryoları ve N×N korelasyon matrisi.
7. **🔔 Uyarı Merkezi:** Canlı fiyat üstü/altı ve 50g/200g SMA kırılım uyarıları (`al_list`, `al_save`, `al_toggle`, `al_delete`) + üst başlıkta tetiklenen uyarı rozeti.

Ayrıca `loadFundamentals(symbol)` ile Takip varlık inceleyicisine 5 yıllık **🏢 SEC EDGAR 10-K Şirket Finansal Kartı** (Gelir & Net Kâr sütun grafiği + tablo) eklenir.

---

## 7. Gizlilik Odaklı Portföy İçe Aktarıcı (`importer.js`)

**Kaynak:** `importer.js` (495 satır, `PortfolioImporter`) — `<dialog id="impDialog">` üzerinden çalışır:

- **3 Giriş Yöntemi:**
  1. **Ekran Görüntüsü (OCR):** `Tesseract.js` tarayıcı içinde lazy-load edilir; koyu tema ekran görüntüleri için otomatik kontrast/tersleme ön işlemesi uygulanır; dosya seçici, sürükle-bırak ve `Ctrl+V` pano yapıştırma desteklenir.
  2. **PDF Ekstre:** `pdf.js` tarayıcı içinde lazy-load edilerek aracı kurum ekstrelerinden metin çıkarılır.
  3. **Metin / CSV Yapıştırma:** Tab, virgül veya boşlukla ayrılmış tablolar doğrudan ayrıştırılır (`parsePortfolioText`).
- **Akıllı Normalizasyon (`normalizeSymbol`, `parseNumber`):** Türk sayı biçimleri (`1.234,56`), BIST hisseleri (`.IS`), kripto çiftleri (`-USDT`) ve ABD hisseleri otomatik tanınır; kullanıcı kaydetmeden önce düzenlenebilir onay tablosunda tüm satırları gözden geçirir ve `wl_upsert` ile kaydeder.

---

## 8. Grafik Standartları ve Yardımcı Modüller (`trend.js`, `yaris.js`, `rehber.js`)

- **Eksen ve Birim Standardı:** Paneldeki tüm grafikler (HTML/SVG/2D Canvas/3D Canvas) açık Y ekseni birimi (`Bakiye ($)`, `Bakiye (₺)`, `Getiri (%)`, `Net K/Z (USDT)`, `Fiyat (USD/TRY/USDT)`) ve X ekseni zaman etiketi taşır.
- **`trend.js` (98L, `TradeTrend`):** Giriş sayfası ve `aylik.html` için erişilebilir, klavye destekli (`Home`/`End`/ok tuşları) bakiye grafiği; hiçbir hesap verisi okumaz.
- **`yaris.js` (146L, `TradeRace`):** Yalnızca oturum açmış `us_overview` anlık görüntüsündeki `paper_league` verisini işler; harici depolama veya bağımsız API çağrısı yapmaz.
- **`rehber.js` (111L, `TradeGuideLink`):** Yarış satırları, Kripto tablosu ve `aylik.html` ile `rehber.html#<id>` kartları arasında tutarlı Türkçe bağlantı eşlemesi sağlar.

---

## 9. Backend API & Supabase RPC Sözleşmesi

| Ön Yüz Modülü | `market_quote` v12 `action` Çağrıları | Supabase RPC Çağrıları |
|---|---|---|
| `index.html` | `search`, `quotes`, `chart`, `market` | `tb_login`, `tb_register`, `tb_logout`, `tb_dash`, `tb_race`, `tb_set_kill`, `tb_add_capital`, `tb_admin_*`, `us_overview`, `us_set_capital`, `us_add_capital`, `wl_list`, `wl_upsert`, `wl_delete`, `cap_ledger` |
| `studio.js` | `backtest_bars`, `rf_series`, `fx_series` | `st_list`, `st_save`, `st_add_capital`, `st_delete` |
| `koyfin.js` | `dashboard`, `yieldcurve`, `fundamentals`, `sentiment`, `macro`, `alfred_vintage`, `ratios`, `quotes`, `chart` | `al_list`, `al_save`, `al_toggle`, `al_delete` |
| `importer.js` | — (tamamen yerel tarayıcı içi) | `wl_upsert` (onay sonrası) |

---

## 10. Test Altyapısı ve Kalite Kapıları (`tests/`)

| Test Dosyası | Tür | Kapsam |
|---|---|---|
| `tests/test_studio_engine.mjs` | Node.js `node:test` (14 test) | Excess Sharpe (252/365), eksik RF hatası, katı warm-up, 3'lü bölünme sıfır test sızıntısı, DSR & PBO, varlık bazlı delta dengeleme & ücretler, temettü/bölünme & çifte sayım koruması, risk kontrolleri & VaR/CVaR, sıfır lookahead değişmezliği, 8 alanlı veri doğrulayıcı, point-in-time `available_at`, `signalPrice`/`execOpen` ayrımı (`BIL`/`SGOV`) ve çoklu para birimi (`USD`/`TRY`/`EUR`/`USDT` + gerçek `USDT-USD`). |
| `tests/test_sentiment.mjs` | Node.js `node:test` (4 test) | Sıfır lookahead geçmişe dayalı yüzdelik/Z-skor, eksik bileşen = 0 yasağı & yetersiz kapsam reddi, yapılandırılabilir ağırlıklar & korelasyon/Etkin N uyarısı, `BTC_ONLY` izole Alternative.me meta verisi. |
| `tests/test_macro.mjs` | Node.js `node:test` (4 test) | 12 FRED kataloğu & lisans/revizyon etiketleri, 6 yerel makro türetme matematiği, ALFRED vintage & yayın tarihi backtest koruması ve BM-058 8 göreceli performans oranı (20G/60G, ortak gün kesişimi, eksik bacak, `directTradeSignal === false`). |
| `tests/test_panel.py` | Playwright Chromium E2E | Tüm sayfalar (`index.html`, `aylik.html`, `rehber.html`), 9 sekme, Koyfin 7 görünüm (Makro + 8 oran SVG sparkline + ALFRED + Duyarlılık + Getiri Eğrisi + Scatter + X-Ray + Uyarılar + SEC 10-K), Stüdyo, Bakiye Ekleme, OCR/PDF/CSV diyaloğu, çıkış temizliği ve **5 ekran genişliğinde (`320, 360, 390, 768, 1280px`) sıfır yatay taşma + sıfır JS hatası** doğrulaması. |
