// BM-057: Local Macroeconomic Derivations & ALFRED Point-in-Time Signal Guard (Pure UMD Module)
// Reuses official FRED series (12 verified indicators) and enforces:
//   1. Local derivation of YoY inflation, inflation trend, rate change trend,
//      yield curve inversion, credit spread change, and USD strength/weakness trend.
//   2. Revised macro series MUST use ALFRED point-in-time vintage data in historical backtests.
//   3. Series with unverified publication dates are BLOCKED from historical trading signals.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MacroAnalytics = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MACRO_VERSION = '1.0.0-bm057';

  // Verified FRED series codes, provider licensing terms, frequency & revision flags
  const FRED_CATALOG = {
    CPIAUCSL: {
      id: 'CPIAUCSL',
      label: 'ABD Tüketici Fiyat Endeksi',
      unit: 'endeks',
      freq: 'monthly',
      revised: true,
      alfredRequired: true,
      license: 'Public Domain: Citation Requested (BLS)',
      commercialOk: true
    },
    CPILFESL: {
      id: 'CPILFESL',
      label: 'Çekirdek Tüketici Fiyat Endeksi',
      unit: 'endeks',
      freq: 'monthly',
      revised: true,
      alfredRequired: true,
      license: 'Public Domain: Citation Requested (BLS)',
      commercialOk: true
    },
    UNRATE: {
      id: 'UNRATE',
      label: 'İşsizlik Oranı',
      unit: '%',
      freq: 'monthly',
      revised: true,
      alfredRequired: true,
      license: 'Public Domain: Citation Requested (BLS)',
      commercialOk: true
    },
    FEDFUNDS: {
      id: 'FEDFUNDS',
      label: 'Fed Efektif Politika Faizi',
      unit: '%',
      freq: 'monthly',
      revised: true,
      alfredRequired: true,
      license: 'Public Domain: Citation Requested (Fed Board)',
      commercialOk: true
    },
    DGS3MO: {
      id: 'DGS3MO',
      label: '3 Aylık Hazine Tahvili Getirisi',
      unit: '%',
      freq: 'daily',
      revised: false,
      alfredRequired: false,
      license: 'Public Domain: Citation Requested (Fed Board)',
      commercialOk: true
    },
    DGS10: {
      id: 'DGS10',
      label: '10 Yıllık Hazine Tahvili Getirisi',
      unit: '%',
      freq: 'daily',
      revised: false,
      alfredRequired: false,
      license: 'Public Domain: Citation Requested (Fed Board)',
      commercialOk: true
    },
    T10Y2Y: {
      id: 'T10Y2Y',
      label: '10 Yıl − 2 Yıl Faiz Farkı',
      unit: 'puan',
      freq: 'daily',
      revised: false,
      alfredRequired: false,
      license: 'Copyrighted: Citation Required (St. Louis Fed)',
      commercialOk: true
    },
    T10Y3M: {
      id: 'T10Y3M',
      label: '10 Yıl − 3 Ay Faiz Farkı',
      unit: 'puan',
      freq: 'daily',
      revised: false,
      alfredRequired: false,
      license: 'Copyrighted: Citation Required (St. Louis Fed)',
      commercialOk: true
    },
    VIXCLS: {
      id: 'VIXCLS',
      label: 'VIX Volatilite Endeksi',
      unit: 'puan',
      freq: 'daily',
      revised: false,
      alfredRequired: false,
      license: 'Copyrighted: Citation Required (Cboe)',
      commercialOk: true
    },
    DTWEXBGS: {
      id: 'DTWEXBGS',
      label: 'Geniş Kapsamlı ABD Doları Endeksi',
      unit: 'endeks',
      freq: 'daily',
      revised: true,
      alfredRequired: true,
      license: 'Public Domain: Citation Requested (Fed Board)',
      commercialOk: true
    },
    BAMLH0A0HYM2: {
      id: 'BAMLH0A0HYM2',
      label: 'Yüksek Getirili Kredi Risk Primi (HY OAS)',
      unit: '%',
      freq: 'daily',
      revised: false,
      alfredRequired: false,
      license: 'Copyrighted: Pre-approval Required (ICE Data Indices — kişisel araştırma)',
      commercialOk: false
    },
    NFCI: {
      id: 'NFCI',
      label: 'Finansal Koşullar Endeksi (NFCI)',
      unit: 'endeks',
      freq: 'weekly',
      revised: true,
      alfredRequired: true,
      license: 'Copyrighted: Citation Required (Chicago Fed)',
      commercialOk: true
    }
  };

  function cleanSeries(arr) {
    if (!Array.isArray(arr)) return [];
    const byDay = new Map();
    for (const p of arr) {
      if (!p || typeof p.day !== 'string') continue;
      const day = p.day.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      if (p.val === null || p.val === undefined || p.val === '' || p.val === '.') continue;
      const v = Number(p.val);
      if (!Number.isFinite(v)) continue;
      byDay.set(day, { day, val: v, available_at: p.available_at || null });
    }
    return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  }

  function pickAtCalendarOffset(pts, daysBack) {
    if (!pts.length) return null;
    if (daysBack <= 0) return pts[pts.length - 1];
    const lastMs = Date.parse(pts[pts.length - 1].day + 'T12:00:00Z');
    const targetMs = lastMs - daysBack * 86400_000;
    let chosen = null;
    for (let i = 0; i < pts.length; i++) {
      if (Date.parse(pts[i].day + 'T12:00:00Z') <= targetMs) chosen = pts[i];
      else break;
    }
    return chosen;
  }

  function meanVals(pts, n) {
    if (!pts.length) return null;
    const sl = pts.slice(Math.max(0, pts.length - n));
    if (sl.length < Math.min(n, 5)) return null;
    let s = 0;
    for (let i = 0; i < sl.length; i++) s += sl[i].val;
    return s / sl.length;
  }

  function computeMonthlyYoYSeries(pts) {
    // Expects monthly points sorted chronologically; matches exact 12-month prior index when consecutive
    const byMonth = new Map();
    for (const p of pts) byMonth.set(p.day.slice(0, 7), p.val);
    const out = [];
    for (const p of pts) {
      const y = Number(p.day.slice(0, 4)) - 1;
      const ymPrev = `${y}-${p.day.slice(5, 7)}`;
      const prev = byMonth.get(ymPrev);
      if (prev !== undefined && prev > 0) {
        out.push({ day: p.day, val: (p.val / prev - 1) * 100 });
      }
    }
    return out;
  }

  // Strictly enforces backtest signal hygiene for macro indicators:
  // 1. Revised macro series MUST come from ALFRED vintage data (not latest retroactively revised FRED!)
  // 2. Any series without verified publication dates (available_at) is BLOCKED from historical trading signals.
  function validateBacktestSignalEligibility(seriesId, metadata = {}) {
    const id = String(seriesId || '').toUpperCase();
    const spec = FRED_CATALOG[id] || { id, revised: true, alfredRequired: true };
    const source = String(metadata.source || '').toLowerCase();
    const isAlfredVintage = Boolean(metadata.isAlfredVintage || source === 'alfred_vintage');
    const pubVerified = Boolean(metadata.publicationDateVerified);
    const reasons = [];

    if (!pubVerified) {
      reasons.push(`${id}: Yayın tarihi (release/available_at) doğrulanmadığı için geçmiş işlem sinyallerinde kullanılamaz.`);
    }
    if (spec.alfredRequired && !isAlfredVintage) {
      reasons.push(`${id}: Revize edilen makroekonomik seri — backtest işlem sinyallerinde yalnızca ALFRED tarihsel vintage versiyonu kullanılabilir.`);
    }

    return {
      seriesId: id,
      revised: Boolean(spec.revised),
      alfredRequired: Boolean(spec.alfredRequired),
      isAlfredVintage,
      publicationDateVerified: pubVerified,
      eligibleForBacktestSignal: reasons.length === 0,
      reasons
    };
  }

  // Point-in-time alignment of a macro series onto decisionTimestamps; throws or returns blocked if unverified.
  function alignMacroForBacktest(seriesId, points, decisionTimestamps, metadata = {}) {
    const check = validateBacktestSignalEligibility(seriesId, metadata);
    if (!check.eligibleForBacktestSignal) {
      const err = new Error(check.reasons.join(' '));
      err.code = !check.publicationDateVerified ? 'UNVERIFIED_PUBLICATION_DATE' : 'ALFRED_VINTAGE_REQUIRED';
      err.eligibility = check;
      throw err;
    }
    const pts = cleanSeries(points).filter(p => p.available_at && Number.isFinite(Date.parse(p.available_at)));
    if (!pts.length) {
      const err = new Error(`${seriesId}: Doğrulanmış available_at damgalı gözlem bulunamadı.`);
      err.code = 'UNVERIFIED_PUBLICATION_DATE';
      throw err;
    }
    const sorted = pts.map(p => ({ ...p, availMs: Date.parse(p.available_at) })).sort((a, b) => a.availMs - b.availMs);
    const aligned = new Array(decisionTimestamps.length).fill(null);
    let ptr = -1;
    for (let i = 0; i < decisionTimestamps.length; i++) {
      const decMs = Number(decisionTimestamps[i]);
      while (ptr + 1 < sorted.length && sorted[ptr + 1].availMs <= decMs) ptr++;
      if (ptr >= 0) aligned[i] = sorted[ptr].val;
    }
    return { aligned, eligibility: check };
  }

  // Compute all 6 locally derived macro indicators from raw FRED series map { [id]: [{ day, val }] }
  function computeDerivedIndicators(rawMap = {}) {
    const get = id => cleanSeries(rawMap[id]?.series || rawMap[id] || []);

    const cpiPts = get('CPIAUCSL');
    const corePts = get('CPILFESL');
    const ffPts = get('FEDFUNDS');
    const dgs3mPts = get('DGS3MO');
    const dgs10Pts = get('DGS10');
    const t10y2yPts = get('T10Y2Y');
    const t10y3mPts = get('T10Y3M');
    const hyPts = get('BAMLH0A0HYM2');
    const usdPts = get('DTWEXBGS');
    const unratePts = get('UNRATE');
    const vixPts = get('VIXCLS');
    const nfciPts = get('NFCI');

    // 1. Yıllık enflasyon oranı (Headline & Core CPI YoY %)
    const cpiYoy = computeMonthlyYoYSeries(cpiPts);
    const coreYoy = computeMonthlyYoYSeries(corePts);
    const lastCpiYoy = cpiYoy.length ? cpiYoy[cpiYoy.length - 1] : null;
    const lastCoreYoy = coreYoy.length ? coreYoy[coreYoy.length - 1] : null;

    // 2. Enflasyon eğilimi (3m change in YoY + 3m annualized CPI pace)
    let inflTrend = { available: false, label: 'Veri yok', direction: 'unknown', headlineDelta3m: null, coreDelta3m: null, annualized3mPct: null };
    if (cpiYoy.length >= 4) {
      const prev3m = cpiYoy[cpiYoy.length - 4];
      const delta3m = lastCpiYoy.val - prev3m.val;
      const coreDelta3m = coreYoy.length >= 4 ? (lastCoreYoy.val - coreYoy[coreYoy.length - 4].val) : null;
      let ann3m = null;
      if (cpiPts.length >= 4) {
        const ratio = cpiPts[cpiPts.length - 1].val / cpiPts[cpiPts.length - 4].val;
        ann3m = (Math.pow(ratio, 4) - 1) * 100;
      }
      const dir = delta3m > 0.15 ? 'rising' : (delta3m < -0.15 ? 'cooling' : 'stable');
      const label = dir === 'rising' ? 'Hızlanıyor (Yukarı)' : (dir === 'cooling' ? 'Soğuyor (Aşağı)' : 'Yatay / Dengeli');
      inflTrend = {
        available: true,
        direction: dir,
        label,
        headlineDelta3m: Number(delta3m.toFixed(2)),
        coreDelta3m: coreDelta3m !== null ? Number(coreDelta3m.toFixed(2)) : null,
        annualized3mPct: ann3m !== null ? Number(ann3m.toFixed(2)) : null
      };
    }

    // 3. Faiz değişim eğilimi (FEDFUNDS, DGS3MO, DGS10 3m & 6m change)
    const rateDelta = (pts, daysBack) => {
      if (!pts.length) return null;
      const cur = pts[pts.length - 1];
      const prev = pickAtCalendarOffset(pts, daysBack);
      return prev ? Number((cur.val - prev.val).toFixed(2)) : null;
    };
    const ffChg3m = rateDelta(ffPts, 90);
    const ffChg6m = rateDelta(ffPts, 180);
    const dgs10Chg3m = rateDelta(dgs10Pts, 90);
    const dgs3mChg3m = rateDelta(dgs3mPts, 90);
    const primaryRateChg = ffChg6m ?? dgs3mChg3m ?? dgs10Chg3m;
    const rateDir = primaryRateChg === null ? 'unknown' : (primaryRateChg > 0.15 ? 'hiking' : (primaryRateChg < -0.15 ? 'cutting' : 'hold'));
    const rateLabel = rateDir === 'hiking' ? 'Artış / Sıkılaşma' : (rateDir === 'cutting' ? 'Düşüş / Gevşeme' : (rateDir === 'hold' ? 'Yatay / Sabit' : 'Veri yok'));
    const realFedFunds = (ffPts.length && lastCpiYoy) ? Number((ffPts[ffPts.length - 1].val - lastCpiYoy.val).toFixed(2)) : null;

    // 4. Getiri eğrisi inversiyonu (T10Y2Y & T10Y3M + local DGS10-DGS3MO check)
    const lastT10y2y = t10y2yPts.length ? t10y2yPts[t10y2yPts.length - 1] : null;
    const lastT10y3m = t10y3mPts.length ? t10y3mPts[t10y3mPts.length - 1] : null;
    const inv2y = lastT10y2y ? lastT10y2y.val < 0 : null;
    const inv3m = lastT10y3m ? lastT10y3m.val < 0 : null;
    const anyInv = Boolean(inv2y || inv3m);
    const bothInv = Boolean(inv2y && inv3m);
    const curveLabel = (lastT10y2y || lastT10y3m)
      ? (bothInv ? 'Tam İnversiyon (2Y ve 3A Ters)' : (anyInv ? 'Kısmi İnversiyon' : 'Normal Eğri (Pozitif)'))
      : 'Veri yok';

    // 5. Kredi riskindeki değişim (BAMLH0A0HYM2 1m & 3m change in percentage points / bps)
    const lastHy = hyPts.length ? hyPts[hyPts.length - 1] : null;
    const hyChg1m = rateDelta(hyPts, 30);
    const hyChg3m = rateDelta(hyPts, 90);
    const hyDir = hyChg1m === null ? 'unknown' : (hyChg1m > 0.25 ? 'widening' : (hyChg1m < -0.25 ? 'tightening' : 'stable'));
    const hyLabel = hyDir === 'widening' ? 'Risk Primi Genişliyor (Stres)' : (hyDir === 'tightening' ? 'Risk Primi Daralıyor (Rahatlama)' : (hyDir === 'stable' ? 'Dengeli / Yatay' : 'Veri yok'));

    // 6. Doların güçlenme veya zayıflama eğilimi (DTWEXBGS 1m/3m/6m % + SMA50/200)
    let usdTrend = { available: false, label: 'Veri yok', direction: 'unknown', last: null, chg1mPct: null, chg3mPct: null, chg6mPct: null, vsSma50Pct: null };
    if (usdPts.length >= 20) {
      const cur = usdPts[usdPts.length - 1];
      const p1m = pickAtCalendarOffset(usdPts, 30);
      const p3m = pickAtCalendarOffset(usdPts, 90);
      const p6m = pickAtCalendarOffset(usdPts, 180);
      const sma50 = meanVals(usdPts, 50);
      const chg1mPct = p1m ? Number(((cur.val / p1m.val - 1) * 100).toFixed(2)) : null;
      const chg3mPct = p3m ? Number(((cur.val / p3m.val - 1) * 100).toFixed(2)) : null;
      const chg6mPct = p6m ? Number(((cur.val / p6m.val - 1) * 100).toFixed(2)) : null;
      const vsSma50Pct = sma50 ? Number(((cur.val / sma50 - 1) * 100).toFixed(2)) : null;
      const refChg = chg3mPct ?? chg1mPct ?? 0;
      const dir = refChg > 1.0 ? 'strengthening' : (refChg < -1.0 ? 'weakening' : 'neutral');
      const label = dir === 'strengthening' ? 'Dolar Güçleniyor' : (dir === 'weakening' ? 'Dolar Zayıflıyor' : 'Yatay Seyir');
      usdTrend = { available: true, direction: dir, label, last: Number(cur.val.toFixed(2)), chg1mPct, chg3mPct, chg6mPct, vsSma50Pct };
    }

    return {
      annualInflation: {
        available: Boolean(lastCpiYoy || lastCoreYoy),
        headlineYoYPct: lastCpiYoy ? Number(lastCpiYoy.val.toFixed(2)) : null,
        coreYoYPct: lastCoreYoy ? Number(lastCoreYoy.val.toFixed(2)) : null,
        asOf: lastCpiYoy?.day || lastCoreYoy?.day || null
      },
      inflationTrend: inflTrend,
      rateTrend: {
        available: primaryRateChg !== null,
        direction: rateDir,
        label: rateLabel,
        fedFundsLast: ffPts.length ? Number(ffPts[ffPts.length - 1].val.toFixed(2)) : null,
        fedFundsChg3m: ffChg3m,
        fedFundsChg6m: ffChg6m,
        dgs3mChg3m,
        dgs10Chg3m,
        realFedFunds
      },
      yieldCurveInversion: {
        available: Boolean(lastT10y2y || lastT10y3m),
        inverted: anyInv,
        bothInverted: bothInv,
        label: curveLabel,
        t10y2y: lastT10y2y ? Number(lastT10y2y.val.toFixed(2)) : null,
        t10y3m: lastT10y3m ? Number(lastT10y3m.val.toFixed(2)) : null,
        t10y2yInverted: inv2y,
        t10y3mInverted: inv3m
      },
      creditRiskChange: {
        available: Boolean(lastHy),
        direction: hyDir,
        label: hyLabel,
        lastPct: lastHy ? Number(lastHy.val.toFixed(2)) : null,
        chg1mBps: hyChg1m !== null ? Math.round(hyChg1m * 100) : null,
        chg3mBps: hyChg3m !== null ? Math.round(hyChg3m * 100) : null
      },
      dollarTrend: usdTrend,
      snapshotExtras: {
        unratePct: unratePts.length ? Number(unratePts[unratePts.length - 1].val.toFixed(2)) : null,
        vixClose: vixPts.length ? Number(vixPts[vixPts.length - 1].val.toFixed(2)) : null,
        nfci: nfciPts.length ? Number(nfciPts[nfciPts.length - 1].val.toFixed(3)) : null
      }
    };
  }

  // --- BM-058: Relative Performance Ratios (Contextual Market Condition Indicators — NOT direct trade signals) ---
  const RELATIVE_RATIO_DISCLAIMER =
    'Piyasa koşullarını değerlendiren yardımcı göstergelerdir; doğrudan alım-satım veya yatırım sinyali değildir.';

  const RELATIVE_RATIO_SPECS = [
    { id: 'QQQ_SPY', pair: 'QQQ / SPY', num: 'QQQ', den: 'SPY', market: 'us', behavior: 'Teknoloji ve büyüme hisselerinin göreceli performansı', numLabel: 'Teknoloji / Büyüme', denLabel: 'Genel Piyasa (S&P 500)' },
    { id: 'IWM_SPY', pair: 'IWM / SPY', num: 'IWM', den: 'SPY', market: 'us', behavior: 'Küçük şirketlerin göreceli performansı', numLabel: 'Küçük Şirketler (Russell 2000)', denLabel: 'Büyük Şirketler (S&P 500)' },
    { id: 'RSP_SPY', pair: 'RSP / SPY', num: 'RSP', den: 'SPY', market: 'us', behavior: 'Eşit ağırlıklı piyasanın göreceli performansı', numLabel: 'Eşit Ağırlıklı S&P 500', denLabel: 'Piyasa Değeri Ağırlıklı S&P 500' },
    { id: 'XLY_XLP', pair: 'XLY / XLP', num: 'XLY', den: 'XLP', market: 'us', behavior: 'Döngüsel ve defansif tüketim hisseleri', numLabel: 'Döngüsel Tüketim', denLabel: 'Defansif Tüketim' },
    { id: 'HYG_LQD', pair: 'HYG / LQD', num: 'HYG', den: 'LQD', market: 'us', behavior: 'Kredi piyasasındaki göreceli risk iştahı', numLabel: 'Yüksek Getirili Tahvil (HY)', denLabel: 'Yatırım Yapılabilir Tahvil (IG)' },
    { id: 'SPY_TLT', pair: 'SPY / TLT', num: 'SPY', den: 'TLT', market: 'us', behavior: 'Hisse senedi ve uzun vadeli tahvil performansı', numLabel: 'ABD Hisse Senetleri', denLabel: 'Uzun Vadeli ABD Tahvili (20Y+)' },
    { id: 'GLD_SPY', pair: 'GLD / SPY', num: 'GLD', den: 'SPY', market: 'us', behavior: 'Altının hisse senetlerine göre performansı', numLabel: 'Altın (GLD)', denLabel: 'ABD Hisse Senetleri (SPY)' },
    { id: 'ETH_BTC', pair: 'ETH / BTC', num: 'ETH-USDT', den: 'BTC-USDT', market: 'crypto', behavior: 'Ethereum’un Bitcoin’e göre performansı', numLabel: 'Ethereum (ETH)', denLabel: 'Bitcoin (BTC)' }
  ];

  function cleanPriceSeries(arr) {
    if (!Array.isArray(arr)) return [];
    const byDay = new Map();
    for (const p of arr) {
      if (!p || typeof p.day !== 'string') continue;
      const day = p.day.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const raw = p.close ?? p.val;
      if (raw === null || raw === undefined || raw === '' || raw === '.') continue;
      const v = Number(raw);
      if (Number.isFinite(v) && v > 0) byDay.set(day, v);
    }
    return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }

  function computeRelativeRatios(rawSeriesMap = {}) {
    const cleaned = {};
    for (const [k, v] of Object.entries(rawSeriesMap || {})) {
      cleaned[k] = new Map(cleanPriceSeries(v?.series || v?.bars || v));
    }

    const rows = RELATIVE_RATIO_SPECS.map(spec => {
      const mNum = cleaned[spec.num] || new Map();
      const mDen = cleaned[spec.den] || new Map();
      const commonDays = [...mNum.keys()].filter(d => mDen.has(d)).sort();
      if (commonDays.length < 2) {
        return {
          ...spec,
          available: false,
          asOfDay: null,
          ratio: null,
          chg20dPct: null,
          chg60dPct: null,
          context: 'Veri yok',
          direction: 'unknown',
          commonDays: commonDays.length,
          sparkline: [],
          directTradeSignal: false
        };
      }
      const ratios = commonDays.map(d => mNum.get(d) / mDen.get(d));
      const n = ratios.length;
      const last = ratios[n - 1];
      const chg20dPct = n > 20 ? Number(((last / ratios[n - 1 - 20] - 1) * 100).toFixed(2)) : null;
      const chg60dPct = n > 60 ? Number(((last / ratios[n - 1 - 60] - 1) * 100).toFixed(2)) : null;

      let direction = 'balanced';
      let context = 'Dengeli';
      if (chg20dPct !== null && chg60dPct !== null) {
        if (chg20dPct > 0.5 && chg60dPct > 0.5) {
          direction = 'num_leading';
          context = `${spec.numLabel} öne çıkıyor`;
        } else if (chg20dPct < -0.5 && chg60dPct < -0.5) {
          direction = 'den_leading';
          context = `${spec.denLabel} öne çıkıyor`;
        } else if (chg20dPct > 0.5 && chg60dPct < -0.5) {
          direction = 'turning_up';
          context = `Kısa vadede ${spec.numLabel} toparlanıyor`;
        } else if (chg20dPct < -0.5 && chg60dPct > 0.5) {
          direction = 'turning_down';
          context = `Kısa vadede ${spec.denLabel} güçleniyor`;
        }
      }

      return {
        ...spec,
        available: true,
        asOfDay: commonDays[n - 1],
        ratio: Number(last.toFixed(spec.id === 'ETH_BTC' ? 5 : 4)),
        chg20dPct,
        chg60dPct,
        context,
        direction,
        commonDays: n,
        sparkline: ratios.slice(-60).map(v => Number(v.toFixed(5))),
        directTradeSignal: false
      };
    });

    return {
      version: MACRO_VERSION,
      directTradeSignal: false,
      signalRole: 'contextual_market_indicator',
      disclaimer: RELATIVE_RATIO_DISCLAIMER,
      availableCount: rows.filter(r => r.available).length,
      totalCount: rows.length,
      rows
    };
  }

  return {
    MACRO_VERSION,
    FRED_CATALOG,
    RELATIVE_RATIO_SPECS,
    RELATIVE_RATIO_DISCLAIMER,
    cleanSeries,
    computeMonthlyYoYSeries,
    validateBacktestSignalEligibility,
    alignMacroForBacktest,
    computeDerivedIndicators,
    computeRelativeRatios
  };
});
