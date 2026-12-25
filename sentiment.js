// BM-056: Multi-Market Experimental Sentiment Engine (Pure Deterministic UMD Module)
// Transparent, historical-only (zero-lookahead) sentiment indicators for:
//   - Crypto: BTC, ETH, SOL, High-Volume Altcoins, General Crypto Market (OKX public data)
//   - Equities: US Equity Market (SPY + 11 Sector ETFs + ^VIX), BIST 100 (XU100.IS + 10 liquid BIST proxies)
//   - Alternative.me Fear & Greed Index strictly quarantined as BTC-only external reference.
// IMPORTANT: Experimental market sentiment indicator — NOT a validated predictive model.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MarketSentiment = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SENTIMENT_VERSION = '1.0.0-bm056';

  const EXPERIMENTAL_DISCLAIMER =
    'Deneysel piyasa duyarlılığı göstergesi: Bu skor doğrulanmış bir tahmin modeli değildir. Varsayılan ağırlıklar eşit dağılımdır ve finansal olarak doğrulanmış değildir.';

  const ALTERNATIVE_ME_META = {
    provider: 'Alternative.me Fear & Greed Index',
    scope: 'BTC_ONLY',
    scopeNote:
      'Yalnızca Bitcoin’e özgü harici referans göstergedir. Ethereum, SOL, diğer kripto varlıklar veya hisse senetlerinin piyasa duyarlılığı olarak KULLANILMAZ.',
    recreationDisclaimer:
      'Anket (%15) bileşeni sağlayıcı tarafından askıya alınmıştır. Bu ağırlığın sağlayıcı tarafından nasıl yeniden dağıtıldığı varsayılmaz ve Alternative.me endeksi yeniden oluşturulmaz.',
    publishedWeights: [
      { key: 'volatility', label: 'Volatilite', weightPct: 25, status: 'active' },
      { key: 'momentum_volume', label: 'Momentum ve İşlem Hacmi', weightPct: 25, status: 'active' },
      { key: 'social_media', label: 'Sosyal Medya', weightPct: 15, status: 'active' },
      { key: 'surveys', label: 'Yatırımcı Anketleri', weightPct: 15, status: 'paused', note: 'Sağlayıcı tarafından askıya alındı; yeniden dağıtım varsayımı yapılmaz.' },
      { key: 'btc_dominance', label: 'Bitcoin Dominansı', weightPct: 10, status: 'active' },
      { key: 'google_trends', label: 'Google Trends', weightPct: 10, status: 'active' }
    ]
  };

  const COMPONENT_META = {
    // Crypto components
    mom_7d: {
      label: '7 Günlük Momentum',
      group: 'crypto',
      direction: 'higher_is_risk_on',
      note: 'Son 7 günlük kapanış getirisi (yalnızca geçmiş dağılıma göre normalize).'
    },
    mom_30d: {
      label: '30 Günlük Momentum',
      group: 'crypto',
      direction: 'higher_is_risk_on',
      note: 'Son 30 günlük kapanış getirisi (7g momentum ile yüksek korelasyon gösterebilir).'
    },
    realized_vol: {
      label: 'Gerçekleşen Volatilite (20g)',
      group: 'both',
      direction: 'higher_is_stress',
      note: '20 günlük yıllık gerçekleşen volatilite. Yüksek volatilite stres/korku olarak ters yönlü ölçeklenir.'
    },
    volume_dev: {
      label: 'Hacim Sapması (30g Ort.)',
      group: 'both',
      direction: 'neutral_activity',
      note: 'Günlük işlem hacminin 30 günlük tarihsel ortalamadan sapması (piyasa aktivitesi/katılım ölçümü).'
    },
    funding_rate: {
      label: 'Perpetual Funding Rate',
      group: 'crypto',
      direction: 'neutral_positioning',
      note: 'OKX sürekli vadeli fonlama oranı. Tek başına olumlu veya olumsuz yönlü sinyal varsayılmaz; kalabalık pozisyonlanma / kaldıraç ısınması göstergesidir.'
    },
    oi_change: {
      label: 'Open Interest Değişimi (7g)',
      group: 'crypto',
      direction: 'neutral_positioning',
      note: 'OKX 7 günlük açık pozisyon değişimi. Tek başına olumlu veya olumsuz sinyal varsayılmaz; kaldıraç giriş/çıkış yoğunluğunu yansıtır.'
    },
    breadth: {
      label: 'Kripto Piyasa Genişliği',
      group: 'crypto',
      direction: 'higher_is_risk_on',
      note: '10 likit kripto varlık içinde son 7 günde yükselen varlıkların oranı.'
    },
    // Equity components
    index_mom: {
      label: 'Endeks Momentumu (30g/63g)',
      group: 'equity',
      direction: 'higher_is_risk_on',
      note: 'Endeksin 30 ve 63 günlük harmanlanmış getirisi.'
    },
    ma_breadth: {
      label: '50g Ort. Üstü Varlık Oranı',
      group: 'equity',
      direction: 'higher_is_risk_on',
      note: 'Temsilci sepet içinde 50 günlük hareketli ortalamanın üzerinde işlem gören varlık oranı.'
    },
    drawdown: {
      label: 'Zirveden Düşüş (52H Drawdown)',
      group: 'equity',
      direction: 'higher_is_risk_on',
      note: 'Son 252 işlem günü zirvesine uzaklık; zirveye yakınlık yüksek, derin düşüş düşük skor üretir.'
    },
    vix: {
      label: 'ABD VIX (Cboe ^VIX)',
      group: 'equity',
      direction: 'higher_is_stress',
      note: 'Yalnızca ABD hisse piyasası için geçerlidir. Yüksek VIX stres/korku olarak ters yönlü ölçeklenir.'
    }
  };

  function mean(arr) {
    if (!arr || !arr.length) return NaN;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function stdev(arr) {
    if (!arr || arr.length < 2) return NaN;
    const m = mean(arr);
    let ss = 0;
    for (let i = 0; i < arr.length; i++) {
      const d = arr[i] - m;
      ss += d * d;
    }
    return Math.sqrt(ss / (arr.length - 1));
  }

  // Strictly historical-only empirical percentile rank at index `idx` using ONLY [idx - lookback + 1 .. idx].
  // Never peeks at indices > idx. Null/NaN entries are excluded (NEVER zero-filled!).
  function historicalPercentile(series, idx, lookback = 180, invert = false) {
    if (!Array.isArray(series) || idx < 0 || idx >= series.length) return null;
    const cur = series[idx];
    if (cur === null || cur === undefined || !Number.isFinite(Number(cur))) return null;
    const curVal = Number(cur);
    const start = Math.max(0, idx - Math.max(10, lookback) + 1);
    const hist = [];
    for (let k = start; k <= idx; k++) {
      const v = series[k];
      if (v !== null && v !== undefined && Number.isFinite(Number(v))) hist.push(Number(v));
    }
    if (hist.length < 10) return null;
    let less = 0;
    let equal = 0;
    for (let i = 0; i < hist.length; i++) {
      if (hist[i] < curVal) less++;
      else if (hist[i] === curVal) equal++;
    }
    // Mid-rank percentile in [0, 100]
    let pct = ((less + 0.5 * equal) / hist.length) * 100;
    if (invert) pct = 100 - pct;
    return Math.max(0, Math.min(100, pct));
  }

  // Strictly historical-only standardized Z-score at index `idx` using ONLY [idx - lookback + 1 .. idx].
  function historicalZScore(series, idx, lookback = 180, invert = false) {
    if (!Array.isArray(series) || idx < 0 || idx >= series.length) return null;
    const cur = series[idx];
    if (cur === null || cur === undefined || !Number.isFinite(Number(cur))) return null;
    const start = Math.max(0, idx - Math.max(10, lookback) + 1);
    const hist = [];
    for (let k = start; k <= idx; k++) {
      const v = series[k];
      if (v !== null && v !== undefined && Number.isFinite(Number(v))) hist.push(Number(v));
    }
    if (hist.length < 10) return null;
    const m = mean(hist);
    const sd = stdev(hist);
    if (!Number.isFinite(sd) || sd < 1e-12) return 0;
    let z = (Number(cur) - m) / sd;
    if (invert) z = -z;
    return Math.max(-4, Math.min(4, z));
  }

  // Smoothly maps a standardized Z-score (-2.5..+2.5) to [0..100] via normal-CDF approximation for comparable gauge display
  function zScoreToGauge(z) {
    if (z === null || z === undefined || !Number.isFinite(Number(z))) return null;
    const x = Number(z) / Math.SQRT2;
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * ax);
    const poly = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
    const erf = sign * (1 - poly * Math.exp(-ax * ax));
    return Math.max(0, Math.min(100, 50 * (1 + erf)));
  }

  // Pairwise Pearson correlation over aligned finite observations of historical component series
  function pearsonAligned(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return null;
    const len = Math.min(a.length, b.length);
    const xs = [], ys = [];
    for (let i = 0; i < len; i++) {
      const av = a[a.length - len + i];
      const bv = b[b.length - len + i];
      if (av !== null && av !== undefined && bv !== null && bv !== undefined && Number.isFinite(Number(av)) && Number.isFinite(Number(bv))) {
        xs.push(Number(av));
        ys.push(Number(bv));
      }
    }
    if (xs.length < 15) return null;
    const mx = mean(xs), my = mean(ys);
    let num = 0, dx2 = 0, dy2 = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - mx, dy = ys[i] - my;
      num += dx * dy;
      dx2 += dx * dx;
      dy2 += dy * dy;
    }
    const den = Math.sqrt(dx2 * dy2);
    return den > 1e-12 ? Math.max(-1, Math.min(1, num / den)) : 0;
  }

  // Detect highly correlated components that may carry redundant information + compute Effective N
  function analyzeRedundancy(componentSeriesMap, threshold = 0.70) {
    const keys = Object.keys(componentSeriesMap || {}).filter(k => Array.isArray(componentSeriesMap[k]) && componentSeriesMap[k].length >= 15);
    const pairs = [];
    const warnings = [];
    let absCorrSum = keys.length; // diagonal = 1 for each component
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const r = pearsonAligned(componentSeriesMap[keys[i]], componentSeriesMap[keys[j]]);
        if (r === null) continue;
        absCorrSum += 2 * Math.abs(r);
        pairs.push({ a: keys[i], b: keys[j], r: Number(r.toFixed(3)) });
        if (Math.abs(r) >= threshold) {
          const la = COMPONENT_META[keys[i]]?.label || keys[i];
          const lb = COMPONENT_META[keys[j]]?.label || keys[j];
          warnings.push({
            a: keys[i],
            b: keys[j],
            r: Number(r.toFixed(2)),
            message: `${la} ↔ ${lb} yüksek korelasyonlu (r = ${r >= 0 ? '+' : ''}${r.toFixed(2)}); aynı piyasa bilgisini tekrar taşıyabilir.`
          });
        }
      }
    }
    const effectiveN = keys.length > 0 ? Number(Math.max(1, Math.min(keys.length, (keys.length * keys.length) / absCorrSum)).toFixed(2)) : 0;
    return { pairs, warnings, effectiveN, analyzedComponents: keys.length };
  }

  function classifyBand(score) {
    if (score === null || score === undefined || !Number.isFinite(Number(score))) {
      return { key: 'insufficient', label: 'Skor Üretilmedi (Yetersiz Veri)', cls: 'warn' };
    }
    const s = Number(score);
    if (s < 20) return { key: 'extreme_fear', label: 'Aşırı Temkinli / Stresli', cls: 'bad' };
    if (s < 40) return { key: 'fear', label: 'Temkinli / Zayıf', cls: 'bad' };
    if (s <= 60) return { key: 'neutral', label: 'Nötr / Dengeli', cls: '' };
    if (s <= 80) return { key: 'greed', label: 'Risk İştahı Yüksek', cls: 'good' };
    return { key: 'extreme_greed', label: 'Aşırı Isınmış / Coşkulu', cls: 'warn' };
  }

  // Compute transparent composite sentiment from normalized component descriptors.
  // Rules enforced:
  //  1. Equal weighting by default; user-provided weights override per component.
  //  2. Missing components (`available !== true` or null score) are EXCLUDED (NEVER treated as 0!).
  //  3. Insufficient coverage (< minComponents or < minCoverageRatio) refuses to produce a score (score: null).
  //  4. Low coverage (< lowCoverageThreshold) emits explicit low-coverage warning.
  //  5. Funding rate & OI change carry explicit neutral-positioning notes (never assumed directional).
  function computeCompositeSentiment(components, options = {}) {
    const list = Array.isArray(components) ? components : [];
    const method = options.method === 'zscore' ? 'zscore' : 'percentile';
    const customWeights = options.weights && typeof options.weights === 'object' ? options.weights : {};
    const minComponents = Math.max(1, Math.round(options.minComponents ?? 3));
    const minCoverageRatio = Math.max(0.1, Math.min(1, Number(options.minCoverageRatio ?? 0.5)));
    const lowCoverageThreshold = Math.max(minCoverageRatio, Math.min(1, Number(options.lowCoverageThreshold ?? 0.8)));

    const totalCount = list.length;
    const enriched = list.map(c => {
      const rawWeight = customWeights[c.id] !== undefined ? Number(customWeights[c.id]) : 1;
      const weight = Number.isFinite(rawWeight) && rawWeight >= 0 ? rawWeight : 1;
      const valPct = c.available && c.percentile !== null && c.percentile !== undefined && Number.isFinite(Number(c.percentile))
        ? Number(c.percentile)
        : null;
      const valZ = c.available && c.zScore !== null && c.zScore !== undefined && Number.isFinite(Number(c.zScore))
        ? Number(c.zScore)
        : null;
      const metricValue = method === 'zscore' ? valZ : valPct;
      const usable = Boolean(c.available) && metricValue !== null;
      return {
        ...c,
        label: c.label || COMPONENT_META[c.id]?.label || c.id,
        direction: c.direction || COMPONENT_META[c.id]?.direction || 'higher_is_risk_on',
        note: c.note || COMPONENT_META[c.id]?.note || '',
        configuredWeight: weight,
        usable,
        metricValue
      };
    });

    const availableItems = enriched.filter(c => c.usable);
    const activeWeighted = availableItems.filter(c => c.configuredWeight > 0);
    const missingItems = enriched.filter(c => !c.usable);
    const availableCount = availableItems.length;
    const coverageRatio = totalCount > 0 ? availableCount / totalCount : 0;
    const coveragePct = Math.round(coverageRatio * 100);

    const warnings = [];
    if (missingItems.length > 0) {
      warnings.push(
        `${missingItems.length} bileşen eksik (${missingItems.map(m => m.label).join(', ')}); sıfır olarak doldurulmadı ve hesaplama dışı bırakıldı.`
      );
    }

    const positioningActive = activeWeighted.filter(c => c.direction === 'neutral_positioning');
    if (positioningActive.length > 0) {
      warnings.push(
        `Türev konumlanma bileşenleri (${positioningActive.map(p => p.label).join(', ')}) tek başına olumlu veya olumsuz yönlü sinyal varsayılmaz; ağırlıklarını 0 yaparak yalnızca spot bileşenlerle inceleyebilirsin.`
      );
    }

    const totalWeight = activeWeighted.reduce((acc, c) => acc + c.configuredWeight, 0);
    const effectiveComponents = enriched.map(c => ({
      ...c,
      effectiveWeightPct: c.usable && c.configuredWeight > 0 && totalWeight > 0
        ? Number(((c.configuredWeight / totalWeight) * 100).toFixed(1))
        : 0
    }));

    const insufficient =
      totalCount === 0 ||
      availableCount < minComponents ||
      coverageRatio < minCoverageRatio ||
      activeWeighted.length === 0 ||
      totalWeight <= 0;

    if (insufficient) {
      warnings.unshift(
        `Yetersiz veri kapsamı (${availableCount}/${totalCount}, %${coveragePct}): Güvenilir olmayan skor üretilmedi (en az ${minComponents} bileşen ve %${Math.round(minCoverageRatio * 100)} kapsam gerekir).`
      );
      return {
        version: SENTIMENT_VERSION,
        method,
        status: 'insufficient_coverage',
        score: null,
        zComposite: null,
        band: classifyBand(null),
        availableCount,
        totalCount,
        coveragePct,
        components: effectiveComponents,
        warnings,
        disclaimer: EXPERIMENTAL_DISCLAIMER,
        weightsValidated: false
      };
    }

    let weightedPct = 0;
    let weightedZ = 0;
    let zWeightSum = 0;
    let pctWeightSum = 0;
    for (const c of activeWeighted) {
      if (c.percentile !== null && c.percentile !== undefined && Number.isFinite(Number(c.percentile))) {
        weightedPct += Number(c.percentile) * c.configuredWeight;
        pctWeightSum += c.configuredWeight;
      }
      if (c.zScore !== null && c.zScore !== undefined && Number.isFinite(Number(c.zScore))) {
        weightedZ += Number(c.zScore) * c.configuredWeight;
        zWeightSum += c.configuredWeight;
      }
    }

    const zComposite = zWeightSum > 0 ? Number((weightedZ / zWeightSum).toFixed(2)) : null;
    const rawScore = method === 'zscore'
      ? zScoreToGauge(zComposite)
      : (pctWeightSum > 0 ? weightedPct / pctWeightSum : null);
    const score = rawScore !== null ? Number(rawScore.toFixed(1)) : null;

    let status = 'ok';
    if (coverageRatio < lowCoverageThreshold) {
      status = 'low_coverage';
      warnings.unshift(`Düşük veri kapsamı uyarısı: ${availableCount}/${totalCount} bileşen (%${coveragePct}) mevcut.`);
    }

    return {
      version: SENTIMENT_VERSION,
      method,
      status,
      score,
      zComposite,
      band: classifyBand(score),
      availableCount,
      totalCount,
      coveragePct,
      components: effectiveComponents,
      warnings,
      disclaimer: EXPERIMENTAL_DISCLAIMER,
      weightsValidated: false
    };
  }

  return {
    SENTIMENT_VERSION,
    EXPERIMENTAL_DISCLAIMER,
    ALTERNATIVE_ME_META,
    COMPONENT_META,
    historicalPercentile,
    historicalZScore,
    zScoreToGauge,
    pearsonAligned,
    analyzeRedundancy,
    classifyBand,
    computeCompositeSentiment
  };
});
