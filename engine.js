// BM-054: Institutional-Grade Deterministic Financial Simulation & Statistical Validation Engine
// Dual-compatible: Browser (window.StudioEngine) and Node.js (module.exports)
//
// Core guarantees:
// 1. Excess Sharpe Ratio using daily risk-free series (FRED DGS3MO) & market-specific annualization (252 US / 365 Crypto)
// 2. Strict separation of warm-up period from evaluation window; never silently shortens indicator lookbacks
// 3. Chronological 3-way split (Train / Validation / Sealed Test), Walk-Forward OOS, Trial counter,
//    Deflated Sharpe Ratio (DSR), Probability of Backtest Overfitting (PBO via CSCV), Parameter Sensitivity
//    with strict zero-leakage (Independent Test slice is stripped before any optimization/PBO/sensitivity)
// 4. Per-asset rebalancing with exact weight deltas, sells-before-buys, itemized Commission + Half-Spread +
//    Slippage + Square-Root Market Impact, annualized one-way turnover, and zero double-deduction
// 5. Verified corporate-action / total-return handling (adjOpen/adjClose OR raw + explicit div/split),
//    explicit dividend double-counting guard, cash interest accrual, and matched benchmark methodology
// 6. Configurable portfolio risk management: max asset weight, max sector weight, volatility targeting,
//    gross exposure cap, correlation-based diversification, max drawdown circuit breaker, liquidity/impact,
//    historical VaR/CVaR (95%/99%), and stale/missing-bar trading halt.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.StudioEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ENGINE_VERSION = '3.0.0-bm055';
  const EULER_MASCHERONI = 0.5772156649015329;

  const TRADING_DAYS = { us: 252, crypto: 365 };
  const SUPPORTED_CURRENCIES = ['USD', 'TRY', 'EUR', 'USDT'];
  const STANDARD_RECORD_FIELDS = [
    'symbol', 'source', 'currency', 'timestamp',
    'available_at', 'fetched_at', 'adjustment_type', 'quality_status'
  ];

  const SECTOR_MAP = {
    SPY: 'Broad Equity', VOO: 'Broad Equity', VTI: 'Broad Equity', IVV: 'Broad Equity', IWM: 'Broad Equity', DIA: 'Broad Equity',
    QQQ: 'Tech', XLK: 'Tech', SMH: 'Tech', AAPL: 'Tech', MSFT: 'Tech', NVDA: 'Tech', AVGO: 'Tech', AMD: 'Tech', ORCL: 'Tech',
    XLF: 'Financials', JPM: 'Financials', BAC: 'Financials', GS: 'Financials', BRK: 'Financials', V: 'Financials', MA: 'Financials',
    XLE: 'Energy', XOM: 'Energy', CVX: 'Energy',
    XLV: 'Healthcare', JNJ: 'Healthcare', UNH: 'Healthcare', LLY: 'Healthcare',
    XLI: 'Industrials', CAT: 'Industrials', HON: 'Industrials',
    XLY: 'Consumer Disc', AMZN: 'Consumer Disc', TSLA: 'Consumer Disc', HD: 'Consumer Disc',
    XLP: 'Consumer Staples', WMT: 'Consumer Staples', KO: 'Consumer Staples', PG: 'Consumer Staples', COST: 'Consumer Staples',
    XLU: 'Utilities', NEE: 'Utilities',
    XLB: 'Materials', LIN: 'Materials',
    XLRE: 'Real Estate', VNQ: 'Real Estate',
    XLC: 'Comm Services', META: 'Comm Services', GOOGL: 'Comm Services', GOOG: 'Comm Services', NFLX: 'Comm Services',
    GLD: 'Gold', IAU: 'Gold', SLV: 'Commodities', DBC: 'Commodities', USO: 'Commodities',
    TLT: 'Long Bond', IEF: 'Bond', AGG: 'Bond', BND: 'Bond', LQD: 'Bond', HYG: 'High Yield',
    SHY: 'Short Bond', BIL: 'Cash/T-Bill', SGOV: 'Cash/T-Bill', SHV: 'Cash/T-Bill',
    EFA: 'Intl Equity', EEM: 'EM Equity',
    'THYAO.IS': 'BIST', 'GARAN.IS': 'BIST', 'ASELS.IS': 'BIST', 'AKBNK.IS': 'BIST', 'XU100.IS': 'BIST'
  };

  const CRISIS_WINDOWS = [
    { id: 'gfc_2008', label: '2008 Küresel Kriz (GFC)', start: '2007-10-09', end: '2009-03-09' },
    { id: 'covid_2020', label: '2020 COVID Çöküşü', start: '2020-02-19', end: '2020-04-30' },
    { id: 'bear_2022', label: '2022 Enflasyon / Faiz Ayısı', start: '2022-01-03', end: '2022-10-14' },
    { id: 'regime_2025', label: '2025–2026 Güncel Rejim', start: '2025-01-01', end: '2026-12-31' }
  ];

  const DEFAULT_RISK = {
    maxAssetWeight: 1.0,
    maxSectorWeight: 1.0,
    maxGrossExposure: 1.0,
    volTargetAnnual: 0,       // 0 = disabled; e.g. 0.15 = 15% annualized target vol
    volLookback: 20,
    maxPairCorr: 1.0,         // 1.0 = disabled; e.g. 0.75 = penalize correlated co-holdings
    corrLookback: 63,
    maxDrawdownLimit: 0,      // 0 = disabled; e.g. 0.15 = 15% DD circuit breaker
    ddDeRiskFactor: 0.5,      // multiplier applied to risky weights when DD breaker is active
    spreadBps: 2,             // full bid-ask spread in bps (half-spread charged per side)
    impactCoeff: 0,           // 0 = disabled by default for retail accounts; optional square-root impact k
    cashInterestCapture: 0.85,// fraction of daily risk-free rate credited to uninvested cash
    maxGapDays: 7,            // max calendar day gap before halting trades for stale data (crypto: 3)
    minTradeUsd: 10,          // skip rebalance dust trades below this dollar value (unless closing to 0)
    topK: 1                   // number of top-ranked assets to hold (auto-expanded when maxAssetWeight < 1)
  };

  // Verified fee schedules for the 10 most popular platforms (5 US + 5 Crypto) plus TR BIST & Paribu
  const RAW_PLATFORMS = {
    // --- 5 Popular US Stock / ETF Platforms ---
    midas_us: { id: 'midas_us', group: 'us', inAvg: true, label: 'Midas (ABD Borsa)', feeFlat: 1.50, feePct: 0, spreadBps: 2.0, slipPct: 0.05, note: 'Sabit $1,50/emir + 2 bps spread' },
    ibkr_pro: { id: 'ibkr_pro', group: 'us', inAvg: true, label: 'Interactive Brokers (IBKR Pro)', feeFlat: 1.00, feePct: 0, spreadBps: 1.0, slipPct: 0.05, note: 'Min $1,00/emir ($0,005/hisse) + 1 bps spread' },
    schwab:   { id: 'schwab',   group: 'us', inAvg: true, label: 'Charles Schwab (ABD)', feeFlat: 0, feePct: 0, spreadBps: 2.0, slipPct: 0.05, note: '$0 komisyon + 2 bps spread' },
    fidelity: { id: 'fidelity', group: 'us', inAvg: true, label: 'Fidelity (ABD)', feeFlat: 0, feePct: 0, spreadBps: 2.0, slipPct: 0.05, note: '$0 komisyon + 2 bps spread' },
    robinhood:{ id: 'robinhood',group: 'us', inAvg: true, label: 'Robinhood (ABD)', feeFlat: 0, feePct: 0, spreadBps: 3.0, slipPct: 0.05, note: '$0 komisyon + 3 bps spread (PFOF)' },
    // --- 5 Popular Crypto Spot Platforms ---
    okx:      { id: 'okx',      group: 'crypto', inAvg: true, label: 'OKX (Spot)', feeFlat: 0, feePct: 0.10, spreadBps: 3.0, slipPct: 0.05, note: '%0,10 taker komisyon + 3 bps spread' },
    binance:  { id: 'binance',  group: 'crypto', inAvg: true, label: 'Binance (Spot)', feeFlat: 0, feePct: 0.10, spreadBps: 2.0, slipPct: 0.05, note: '%0,10 taker komisyon + 2 bps spread' },
    bybit:    { id: 'bybit',    group: 'crypto', inAvg: true, label: 'Bybit (Spot)', feeFlat: 0, feePct: 0.10, spreadBps: 3.0, slipPct: 0.05, note: '%0,10 taker komisyon + 3 bps spread' },
    btcturk:  { id: 'btcturk',  group: 'crypto', inAvg: true, label: 'BtcTurk (USDT Spot)', feeFlat: 0, feePct: 0.09, spreadBps: 5.0, slipPct: 0.05, note: '%0,09 USDT taker komisyon + 5 bps spread' },
    coinbase: { id: 'coinbase', group: 'crypto', inAvg: true, label: 'Coinbase Advanced (Spot)', feeFlat: 0, feePct: 0.60, spreadBps: 4.0, slipPct: 0.05, note: '%0,60 giriş taker komisyon + 4 bps spread' },
    // --- Additional Popular TR Platforms ---
    paribu:       { id: 'paribu',       group: 'crypto', inAvg: false, label: 'Paribu (USDT Spot)', feeFlat: 0, feePct: 0.10, spreadBps: 5.0, slipPct: 0.05, note: '%0,10 USDT taker komisyon + 5 bps spread' },
    midas_bist:   { id: 'midas_bist',   group: 'bist',   inAvg: true,  label: 'Midas (BIST)', feeFlat: 0, feePct: 0, spreadBps: 5.0, slipPct: 0.05, note: 'BIST komisyonsuz (%0) + 5 bps spread' },
    garanti_bist: { id: 'garanti_bist', group: 'bist',   inAvg: true,  label: 'Garanti BBVA / Banka (BIST)', feeFlat: 0, feePct: 0.205, spreadBps: 5.0, slipPct: 0.05, note: 'Binde 1,95 + %5 BSMV (~%0,205) + 5 bps spread' }
  };

  function buildPlatformAvg(id, group, label) {
    const items = Object.values(RAW_PLATFORMS).filter(p => p.group === group && p.inAvg);
    const avg = fn => Number((items.reduce((s, x) => s + fn(x), 0) / items.length).toFixed(3));
    return {
      id,
      group,
      isAverage: true,
      members: items.map(x => x.label),
      label,
      feeFlat: avg(x => x.feeFlat),
      feePct: avg(x => x.feePct),
      spreadBps: avg(x => x.spreadBps),
      slipPct: avg(x => x.slipPct),
      note: `${items.length} popüler platform ortalaması (${items.map(x => x.label.split(' (')[0]).join(', ')})`
    };
  }

  const PLATFORM_FEES = {
    avg_us: buildPlatformAvg('avg_us', 'us', '📊 ABD Ortalama (5 Popüler Platform)'),
    avg_crypto: buildPlatformAvg('avg_crypto', 'crypto', '📊 Kripto Ortalama (5 Popüler Platform)'),
    avg_bist: buildPlatformAvg('avg_bist', 'bist', '📊 BIST Ortalama (Midas + Banka)'),
    ...RAW_PLATFORMS,
    zero: { id: 'zero', group: 'other', label: 'Sıfır maliyet (kıyas amaçlı)', feeFlat: 0, feePct: 0, spreadBps: 0, slipPct: 0, note: 'Komisyon, spread ve kayma sıfır' }
  };

  // --- Custom Typed Errors (fail loudly, never silently accept invalid assumptions) ---
  class FinancialEngineError extends Error {
    constructor(code, message, details = {}) {
      super(message);
      this.name = 'FinancialEngineError';
      this.code = code;
      this.details = details;
    }
  }

  // --- Pure Statistical & Math Helpers ---
  function mean(arr) {
    if (!arr || !arr.length) return NaN;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function variance(arr, ddof = 1) {
    if (!arr || arr.length <= ddof) return NaN;
    const m = mean(arr);
    let ss = 0;
    for (let i = 0; i < arr.length; i++) {
      const d = arr[i] - m;
      ss += d * d;
    }
    return ss / (arr.length - ddof);
  }

  function stdev(arr, ddof = 1) {
    const v = variance(arr, ddof);
    return Number.isFinite(v) && v >= 0 ? Math.sqrt(v) : NaN;
  }

  function moments(arr) {
    const n = arr.length;
    if (n < 4) return { mean: mean(arr), std: stdev(arr), skew: 0, kurtosis: 3 };
    const m = mean(arr);
    let m2 = 0, m3 = 0, m4 = 0;
    for (let i = 0; i < n; i++) {
      const d = arr[i] - m;
      const d2 = d * d;
      m2 += d2;
      m3 += d2 * d;
      m4 += d2 * d2;
    }
    const v = m2 / (n - 1);
    const s = Math.sqrt(v);
    if (!(s > 0)) return { mean: m, std: 0, skew: 0, kurtosis: 3 };
    const popVar = m2 / n;
    const popSd = Math.sqrt(popVar);
    const skew = (m3 / n) / (popSd * popSd * popSd);
    const kurtosis = (m4 / n) / (popVar * popVar); // raw kurtosis (normal = 3)
    return { mean: m, std: s, skew: Number.isFinite(skew) ? skew : 0, kurtosis: Number.isFinite(kurtosis) ? kurtosis : 3 };
  }

  // Standard normal CDF (Abramowitz & Stegun 7.1.26, max error < 1.5e-7)
  function normCdf(x) {
    if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x) / Math.SQRT2;
    const t = 1 / (1 + 0.3275911 * ax);
    const poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
    const erf = 1 - poly * Math.exp(-ax * ax);
    return 0.5 * (1 + sign * erf);
  }

  // Inverse standard normal CDF (Peter Acklam's rational approximation, accuracy ~1.15e-9)
  function normInv(p) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    if (p === 0.5) return 0;
    const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
    const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
    const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
    const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];
    const pLow = 0.02425;
    const pHigh = 1 - pLow;
    let q, r;
    if (p < pLow) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p <= pHigh) {
      q = p - 0.5;
      r = q * q;
      return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
        (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    }
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }

  function pearsonCorr(a, b) {
    const n = Math.min(a.length, b.length);
    if (n < 3) return 0;
    const ma = mean(a), mb = mean(b);
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      const xa = a[i] - ma;
      const xb = b[i] - mb;
      num += xa * xb;
      da += xa * xa;
      db += xb * xb;
    }
    const den = Math.sqrt(da * db);
    return den > 1e-12 ? Math.max(-1, Math.min(1, num / den)) : 0;
  }

  function getSector(symbol) {
    const sym = String(symbol || '').toUpperCase();
    if (/-USDT$|-USD$|-BTC$/.test(sym)) return 'Crypto';
    if (SECTOR_MAP[sym]) return SECTOR_MAP[sym];
    if (sym.endsWith('.IS')) return 'BIST';
    return 'Other';
  }

  function dayDiffCalendar(d1, d2) {
    const t1 = Date.parse(d1 + 'T12:00:00Z');
    const t2 = Date.parse(d2 + 'T12:00:00Z');
    if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 1;
    return Math.round((t2 - t1) / 86400000);
  }

  function normalizeRisk(cfg) {
    const r = cfg.risk && typeof cfg.risk === 'object' ? cfg.risk : {};
    const isCrypto = cfg.market === 'crypto';
    const maxAssetWeight = clampNum(r.maxAssetWeight ?? cfg.maxAssetWeight ?? DEFAULT_RISK.maxAssetWeight, 0.05, 1.0);
    const maxSectorWeight = clampNum(r.maxSectorWeight ?? cfg.maxSectorWeight ?? DEFAULT_RISK.maxSectorWeight, 0.1, 1.0);
    const maxGrossExposure = clampNum(r.maxGrossExposure ?? cfg.maxGrossExposure ?? ((Number(cfg.fraction) || 100) / 100), 0.05, 1.0);
    const volTargetAnnual = clampNum(r.volTargetAnnual ?? cfg.volTargetAnnual ?? DEFAULT_RISK.volTargetAnnual, 0, 2.0);
    const volLookback = Math.max(5, Math.min(126, Math.round(r.volLookback ?? DEFAULT_RISK.volLookback)));
    const maxPairCorr = clampNum(r.maxPairCorr ?? cfg.maxPairCorr ?? DEFAULT_RISK.maxPairCorr, 0.1, 1.0);
    const corrLookback = Math.max(15, Math.min(252, Math.round(r.corrLookback ?? DEFAULT_RISK.corrLookback)));
    const maxDrawdownLimit = clampNum(r.maxDrawdownLimit ?? cfg.maxDrawdownLimit ?? DEFAULT_RISK.maxDrawdownLimit, 0, 0.95);
    const ddDeRiskFactor = clampNum(r.ddDeRiskFactor ?? cfg.ddDeRiskFactor ?? DEFAULT_RISK.ddDeRiskFactor, 0, 1.0);
    const spreadBps = Math.max(0, Math.min(500, Number(r.spreadBps ?? cfg.spreadBps ?? (isCrypto ? 4 : DEFAULT_RISK.spreadBps)) || 0));
    const impactCoeff = Math.max(0, Math.min(5, Number(r.impactCoeff ?? cfg.impactCoeff ?? DEFAULT_RISK.impactCoeff) || 0));
    const cashInterestCapture = clampNum(
      r.cashInterestCapture ?? cfg.cashInterestCapture ?? (isCrypto ? 0 : DEFAULT_RISK.cashInterestCapture),
      0,
      1.0
    );
    const maxGapDays = Math.max(1, Math.min(30, Math.round(r.maxGapDays ?? (isCrypto ? 3 : DEFAULT_RISK.maxGapDays))));
    const minTradeUsd = Math.max(0, Number(r.minTradeUsd ?? DEFAULT_RISK.minTradeUsd) || 0);
    const autoTopK = maxAssetWeight < 0.999 ? Math.ceil(1 / maxAssetWeight) : 1;
    const topK = Math.max(1, Math.min(15, Math.round(r.topK ?? cfg.topK ?? autoTopK)));
    return {
      maxAssetWeight,
      maxSectorWeight,
      maxGrossExposure,
      volTargetAnnual,
      volLookback,
      maxPairCorr,
      corrLookback,
      maxDrawdownLimit,
      ddDeRiskFactor,
      spreadBps,
      impactCoeff,
      cashInterestCapture,
      maxGapDays,
      minTradeUsd,
      topK
    };
  }

  function clampNum(v, lo, hi) {
    const n = Number(v);
    if (!Number.isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
  }

  function inferCurrency(symbol, explicitCurrency) {
    const raw = String(explicitCurrency || '').trim().toUpperCase();
    if (SUPPORTED_CURRENCIES.includes(raw)) return raw;
    const sym = String(symbol || '').toUpperCase();
    if (sym.endsWith('-USDT')) return 'USDT';
    if (sym.endsWith('.IS')) return 'TRY';
    if (/\.(DE|PA|AS|MI|MC|BR|VI)$/.test(sym)) return 'EUR';
    return 'USD';
  }

  function defaultBarTimes(day, symbol) {
    const sym = String(symbol || '').toUpperCase();
    if (sym.endsWith('-USDT')) {
      const next = new Date(Date.parse(day + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
      return { timestamp: `${day}T00:00:00Z`, available_at: `${next}T00:00:00Z` };
    }
    if (sym.endsWith('.IS')) return { timestamp: `${day}T15:10:00Z`, available_at: `${day}T15:10:00Z` };
    return { timestamp: `${day}T21:00:00Z`, available_at: `${day}T21:00:00Z` };
  }

  // --- 0. Common Financial Data Integrity Validator (all providers) ---
  function validateFinancialSeries(input, options = {}) {
    const kind = options.kind || 'price'; // 'price' | 'rf' | 'fx'
    const isObj = input && !Array.isArray(input);
    const records = isObj
      ? (Array.isArray(input.bars) ? input.bars : (Array.isArray(input.series) ? input.series : []))
      : (Array.isArray(input) ? input : []);
    const symbol = String(options.symbol || (isObj ? input.symbol : '') || 'UNKNOWN').toUpperCase();
    const source = String(options.source || (isObj ? input.source : '') || 'unspecified');
    const currency = inferCurrency(symbol, options.currency || (isObj ? input.currency : ''));
    const fetchedAt = (isObj && input.fetched_at) ? String(input.fetched_at) : (options.fetchedAt || null);
    const asOfDay = options.asOfDay || (fetchedAt ? fetchedAt.slice(0, 10) : null);
    const maxStaleDays = options.maxStaleDays ?? (currency === 'USDT' ? 3 : (kind === 'rf' ? 10 : 7));
    const maxGapDays = options.maxGapDays ?? (currency === 'USDT' ? 3 : 9);
    const adjustmentType = (isObj && input.adjustment_type)
      ? String(input.adjustment_type)
      : (kind === 'rf' ? 'rate_annual_pct' : (kind === 'fx' ? 'fx_spot_close' : (isObj && input.adjusted ? 'total_return_adj' : 'raw')));

    let missingCount = 0;
    let invalidCount = 0;
    let duplicateCount = 0;
    let outOfOrderCount = 0;
    const seen = new Set();
    let prevDay = '';
    const validDays = [];

    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (!r || typeof r !== 'object' || !r.day) { missingCount++; continue; }
      const day = String(r.day).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { invalidCount++; continue; }
      if (prevDay && day < prevDay) outOfOrderCount++;
      prevDay = day;
      if (seen.has(day)) { duplicateCount++; continue; }

      if (kind === 'rf') {
        if (r.ratePct === null || r.ratePct === undefined || r.ratePct === '') { missingCount++; continue; }
        const v = Number(r.ratePct);
        if (!Number.isFinite(v) || v < 0 || v > 50) { invalidCount++; continue; }
      } else {
        const c = r.close;
        const o = r.open ?? r.close;
        if (c === null || c === undefined || c === '' || o === null || o === undefined || o === '') {
          missingCount++;
          continue;
        }
        const cn = Number(c), on = Number(o);
        if (!Number.isFinite(cn) || !Number.isFinite(on) || cn <= 0 || on <= 0) { invalidCount++; continue; }
        if (kind === 'price' && r.volume !== undefined && r.volume !== null && Number(r.volume) < 0) {
          invalidCount++;
          continue;
        }
      }
      seen.add(day);
      validDays.push(day);
    }

    validDays.sort();
    let maxInternalGapDays = 0;
    for (let i = 1; i < validDays.length; i++) {
      const g = dayDiffCalendar(validDays[i - 1], validDays[i]);
      if (g > maxInternalGapDays) maxInternalGapDays = g;
    }

    const lastDay = validDays[validDays.length - 1] || null;
    const staleDays = (lastDay && asOfDay) ? Math.max(0, dayDiffCalendar(lastDay, asOfDay)) : 0;
    const warnings = [];

    // Check upstream quality_status & warnings (never hide upstream degradation!)
    const upstreamStatus = isObj && input.quality_status ? String(input.quality_status) : null;
    if (isObj && input.quality && Array.isArray(input.quality.warnings)) {
      for (const w of input.quality.warnings) warnings.push(String(w));
    }

    // Adjustment sanity check for dividend/split paying equities/ETFs
    let adjustmentSuspect = false;
    if (kind === 'price' && adjustmentType === 'total_return_adj' && isObj && input.corporateEvents) {
      const ev = input.corporateEvents;
      if ((ev.dividendsCount > 0 || ev.splitsCount > 0) && records.length >= 2) {
        const first = records.find(r => r && Number(r.close) > 0 && Number(r.adjClose) > 0);
        if (first && Math.abs(Number(first.adjClose) / Number(first.close) - 1) < 1e-5) {
          adjustmentSuspect = true;
          warnings.push(`${symbol}: ${ev.dividendsCount} temettü / ${ev.splitsCount} bölünme olmasına rağmen adjClose ham close ile aynı.`);
        }
      }
    }

    if (!validDays.length) warnings.push(`${symbol}: Geçerli finansal veri kaydı bulunamadı.`);
    if (missingCount > 0) warnings.push(`${symbol}: ${missingCount} eksik kayıt tespit edildi (sıfırla doldurulmadı).`);
    if (invalidCount > 0) warnings.push(`${symbol}: ${invalidCount} geçersiz değer (<=0 veya NaN) elendi.`);
    if (duplicateCount > 0) warnings.push(`${symbol}: ${duplicateCount} tekrarlanan tarih tespit edildi.`);
    if (outOfOrderCount > 0) warnings.push(`${symbol}: ${outOfOrderCount} kronolojik sıra bozukluğu tespit edildi.`);
    if (maxInternalGapDays > maxGapDays) warnings.push(`${symbol}: ${maxInternalGapDays} takvim günlük veri boşluğu (eşik: ${maxGapDays}g).`);
    if (asOfDay && staleDays > maxStaleDays) warnings.push(`${symbol}: Son kayıt ${staleDays} gün eski (${lastDay}).`);

    let status = 'verified';
    if (!validDays.length || upstreamStatus === 'invalid') status = 'invalid';
    else if (upstreamStatus === 'stale' || (asOfDay && staleDays > maxStaleDays)) status = 'stale';
    else if (
      upstreamStatus === 'degraded' ||
      adjustmentSuspect ||
      missingCount > 0 ||
      invalidCount > 0 ||
      duplicateCount > 0 ||
      outOfOrderCount > 0 ||
      maxInternalGapDays > maxGapDays
    ) {
      status = 'degraded';
    }

    const lastRec = validDays.length ? records.find(r => r && String(r.day).slice(0, 10) === lastDay) : null;
    const defTimes = lastDay ? defaultBarTimes(lastDay, symbol) : { timestamp: null, available_at: null };
    return {
      symbol,
      source,
      currency,
      timestamp: (isObj && input.timestamp) || lastRec?.timestamp || defTimes.timestamp,
      available_at: (isObj && input.available_at) || lastRec?.available_at || defTimes.available_at,
      fetched_at: fetchedAt,
      adjustment_type: adjustmentSuspect ? 'unverified' : adjustmentType,
      quality_status: status,
      reliable: status === 'verified',
      validCount: validDays.length,
      missingCount,
      invalidCount,
      duplicateCount,
      outOfOrderCount,
      staleDays,
      maxInternalGapDays,
      firstDay: validDays[0] || null,
      lastDay,
      warnings: [...new Set(warnings)]
    };
  }

  function mergeQualityReports(reports) {
    const rank = { verified: 0, degraded: 1, stale: 2, invalid: 3 };
    let worst = 'verified';
    const warnings = [];
    const perSymbol = {};
    for (const r of reports) {
      if (!r) continue;
      if ((rank[r.quality_status] || 0) > (rank[worst] || 0)) worst = r.quality_status;
      for (const w of (r.warnings || [])) warnings.push(w);
      perSymbol[r.symbol] = r;
    }
    return {
      status: worst,
      reliable: worst === 'verified',
      warnings: [...new Set(warnings)],
      perSymbol
    };
  }

  // --- 1. Risk-Free Rate Alignment (Point-in-Time, Zero Lookahead Forward-Fill) ---
  function alignRiskFree(days, rfInput, annDays, fallbackAnnualPct = null, decisionTimestamps = null) {
    const isObj = rfInput && !Array.isArray(rfInput) && Array.isArray(rfInput.series);
    const rawList = isObj ? rfInput.series : (Array.isArray(rfInput) ? rfInput : []);
    const qualityReport = rawList.length
      ? validateFinancialSeries(isObj ? rfInput : { symbol: 'DGS3MO', source: 'fred_csv', currency: 'USD', series: rawList }, { kind: 'rf' })
      : null;

    const clean = rawList
      .filter(p => p && typeof p.day === 'string' && p.ratePct !== null && p.ratePct !== undefined && p.ratePct !== '' && Number.isFinite(Number(p.ratePct)) && Number(p.ratePct) >= 0)
      .map(p => {
        const day = p.day.slice(0, 10);
        const availTs = p.available_at ? Date.parse(p.available_at) : null;
        return { day, availTs: Number.isFinite(availTs) ? availTs : null, rate: Number(p.ratePct) / 100 };
      })
      .sort((a, b) => a.day.localeCompare(b.day));

    const annualRates = new Array(days.length);
    const dailyRates = new Array(days.length);
    let ptr = -1;
    let matchedCount = 0;
    let missingCount = 0;
    const hasFallback = fallbackAnnualPct !== null && fallbackAnnualPct !== undefined && Number.isFinite(Number(fallbackAnnualPct));
    const fbRate = hasFallback ? Math.max(0, Number(fallbackAnnualPct) / 100) : 0;

    for (let i = 0; i < days.length; i++) {
      const d = days[i];
      const decTs = decisionTimestamps && Number.isFinite(decisionTimestamps[i]) ? decisionTimestamps[i] : null;
      while (ptr + 1 < clean.length) {
        const nxt = clean[ptr + 1];
        // Point-in-time guard: when both available_at and decision timestamp exist, require available_at <= decisionTs
        if (decTs !== null && nxt.availTs !== null) {
          if (nxt.availTs <= decTs) ptr++;
          else break;
        } else if (nxt.day <= d) {
          ptr++;
        } else {
          break;
        }
      }
      let annRate;
      if (ptr >= 0) {
        annRate = clean[ptr].rate;
        matchedCount++;
      } else if (hasFallback) {
        annRate = fbRate;
        missingCount++;
      } else if (clean.length > 0) {
        throw new FinancialEngineError(
          'RF_DATA_MISSING',
          `Risksiz faiz serisi ${d} tarihini kapsamıyor (ilk erişilebilir kayıt: ${clean[0].day}).`,
          { firstDay: d, rfStart: clean[0].day }
        );
      } else {
        throw new FinancialEngineError(
          'RF_DATA_MISSING',
          'Risksiz faiz verisi (FRED DGS3MO) sağlanmadı ve varsayılan oran belirtilmedi.',
          {}
        );
      }
      annualRates[i] = annRate;
      dailyRates[i] = Math.pow(1 + annRate, 1 / annDays) - 1;
    }

    return {
      annualRates,
      dailyRates,
      verified: matchedCount === days.length && (!qualityReport || qualityReport.reliable),
      matchedCount,
      missingCount,
      avgAnnualPct: mean(annualRates) * 100,
      quality: qualityReport
    };
  }

  // --- 1b. Multi-Currency Historical FX Converter (USD, TRY, EUR, USDT — never assumes USDT===USD!) ---
  function alignSingleFxPair(days, pairObj, decisionTimestamps = null) {
    const rawList = pairObj && Array.isArray(pairObj.series)
      ? pairObj.series
      : (pairObj && Array.isArray(pairObj.bars) ? pairObj.bars : (Array.isArray(pairObj) ? pairObj : []));
    const quality = validateFinancialSeries(
      Array.isArray(pairObj) ? { symbol: 'FX', source: 'yahoo_finance', series: rawList } : pairObj,
      { kind: 'fx' }
    );
    const clean = rawList
      .filter(p => p && p.day && Number(p.close) > 0 && Number(p.open ?? p.close) > 0)
      .map(p => ({
        day: String(p.day).slice(0, 10),
        availTs: p.available_at ? Date.parse(p.available_at) : null,
        open: Number(p.open ?? p.close),
        close: Number(p.close)
      }))
      .sort((a, b) => a.day.localeCompare(b.day));

    const openArr = new Array(days.length);
    const closeArr = new Array(days.length);
    let ptr = -1;
    for (let i = 0; i < days.length; i++) {
      const d = days[i];
      const decTs = decisionTimestamps && Number.isFinite(decisionTimestamps[i]) ? decisionTimestamps[i] : null;
      while (ptr + 1 < clean.length) {
        const nxt = clean[ptr + 1];
        if (decTs !== null && Number.isFinite(nxt.availTs)) {
          if (nxt.availTs <= decTs) ptr++;
          else break;
        } else if (nxt.day <= d) {
          ptr++;
        } else {
          break;
        }
      }
      if (ptr < 0) {
        throw new FinancialEngineError(
          'FX_RATE_MISSING',
          `${quality.symbol} döviz kuru ${d} tarihini kapsamıyor (kur başlangıcı: ${clean[0]?.day || 'yok'}).`,
          { symbol: quality.symbol, day: d }
        );
      }
      openArr[i] = clean[ptr].open;
      closeArr[i] = clean[ptr].close;
    }
    return { open: openArr, close: closeArr, quality };
  }

  function buildFxRates(days, fxInput, neededCurrencies, baseCurrency, decisionTimestamps = null) {
    const base = String(baseCurrency || 'USD').toUpperCase();
    if (!SUPPORTED_CURRENCIES.includes(base)) {
      throw new FinancialEngineError('UNSUPPORTED_CURRENCY', `Desteklenmeyen portföy para birimi: ${base}`);
    }
    const pairsRaw = fxInput && fxInput.pairs && typeof fxInput.pairs === 'object' ? fxInput.pairs : (fxInput || {});
    const needed = [...new Set(neededCurrencies.map(c => String(c || 'USD').toUpperCase()))];
    const ones = new Array(days.length).fill(1);
    const ratesOpen = { [base]: ones };
    const ratesClose = { [base]: ones };
    const qualityReports = [];
    const pairSummary = {};

    // Determine which USD-hub pairs are required (never assume USDT === 1 USD!)
    const allInvolved = new Set([...needed, base]);
    const needPair = (ccy) => ccy !== 'USD' && allInvolved.has(ccy) && (allInvolved.size > 1);
    const alignedHub = {};
    const loadHub = (key, label) => {
      if (alignedHub[key]) return alignedHub[key];
      const src = pairsRaw[key];
      if (!src) {
        throw new FinancialEngineError(
          'FX_RATE_MISSING',
          `${label} döviz kuru verisi eksik. Farklı para birimlerindeki (${[...allInvolved].join(', ')}) tutarlar kur verisi olmadan doğrudan toplanamaz.`,
          { missingPair: key, currencies: [...allInvolved], baseCurrency: base }
        );
      }
      const res = alignSingleFxPair(days, src, decisionTimestamps);
      alignedHub[key] = res;
      qualityReports.push(res.quality);
      pairSummary[key] = {
        symbol: res.quality.symbol,
        startRate: res.close[0],
        endRate: res.close[res.close.length - 1],
        chgPct: (res.close[res.close.length - 1] / res.close[0] - 1) * 100,
        quality_status: res.quality.quality_status
      };
      return res;
    };

    if (needPair('TRY')) loadHub('USDTRY', 'USD/TRY');
    if (needPair('EUR')) loadHub('EURUSD', 'EUR/USD');
    if (needPair('USDT')) loadHub('USDTUSD', 'USDT/USD');

    // Convert any currency C -> USD (units of USD per 1 unit of C)
    const toUsd = (ccy, field, i) => {
      if (ccy === 'USD') return 1;
      if (ccy === 'TRY') return 1 / alignedHub.USDTRY[field][i];
      if (ccy === 'EUR') return alignedHub.EURUSD[field][i];
      if (ccy === 'USDT') return alignedHub.USDTUSD[field][i];
      throw new FinancialEngineError('UNSUPPORTED_CURRENCY', `Desteklenmeyen varlık para birimi: ${ccy}`);
    };

    for (const ccy of needed) {
      if (ccy === base) continue;
      const oArr = new Array(days.length);
      const cArr = new Array(days.length);
      for (let i = 0; i < days.length; i++) {
        oArr[i] = toUsd(ccy, 'open', i) / toUsd(base, 'open', i);
        cArr[i] = toUsd(ccy, 'close', i) / toUsd(base, 'close', i);
      }
      ratesOpen[ccy] = oArr;
      ratesClose[ccy] = cArr;
    }

    return {
      baseCurrency: base,
      ratesOpen,
      ratesClose,
      qualityReports,
      pairSummary
    };
  }

  // --- 2. Strict Dataset Alignment, Unified Schema & Signal/Execution Price Separation ---
  function alignDataset(barMap, options = {}) {
    const dividendMode = options.dividendMode || 'total_return_adj'; // 'total_return_adj' | 'raw_plus_div_reinvest' | 'raw_plus_div_cash'
    const applyCashDividends = options.applyCashDividends ?? (dividendMode !== 'total_return_adj');
    const maxGapDays = Math.max(1, Math.round(options.maxGapDays || 7));

    if (!['total_return_adj', 'raw_plus_div_reinvest', 'raw_plus_div_cash'].includes(dividendMode)) {
      throw new FinancialEngineError('INVALID_DIVIDEND_MODE', `Geçersiz temettü modu: ${dividendMode}`);
    }

    const syms = Object.keys(barMap || {});
    if (!syms.length) throw new FinancialEngineError('EMPTY_DATASET', 'Hiç varlık verisi sağlanmadı.');

    const normalized = {};
    const meta = {};
    const currency = {};
    const qualityReports = [];
    let bottleneckSymbol = syms[0];
    let bottleneckCount = Infinity;

    for (const s of syms) {
      const raw = barMap[s];
      const isObj = raw && !Array.isArray(raw) && Array.isArray(raw.bars);
      const bars = isObj ? raw.bars : (Array.isArray(raw) ? raw : []);
      const symCcy = inferCurrency(s, isObj ? raw.currency : undefined);
      currency[s] = symCcy;
      const adjusted = isObj ? raw.adjusted === true : Boolean(bars.length && bars.every(b => Number.isFinite(Number(b.adjClose)) && Number(b.adjClose) > 0 && b.adjusted !== false));
      const volumeUnit = isObj ? (raw.volumeUnit || 'shares') : (/-USDT$/.test(s) ? 'quote_usd' : 'shares');
      const totalReturnMethod = isObj ? (raw.totalReturnMethod || (adjusted ? 'adjusted_verified' : 'unverified')) : (adjusted ? 'adjusted_verified' : 'unverified');

      // Guard 1: Never silently accept unverified/unadjusted prices in total_return_adj mode
      if (dividendMode === 'total_return_adj' && !adjusted) {
        throw new FinancialEngineError(
          'UNVERIFIED_ADJUSTMENT',
          `${s} için temettü/bölünme düzeltmesi doğrulanamadı (adjusted !== true). Düzeltilmemiş fiyatlarla toplam getiri simülasyonu sessizce çalıştırılamaz.`,
          { symbol: s, totalReturnMethod }
        );
      }

      // Guard 2: Explicitly prevent double-counting dividends (adjusted prices + cash dividends)
      if (dividendMode === 'total_return_adj' && applyCashDividends) {
        throw new FinancialEngineError(
          'DIVIDEND_DOUBLE_COUNT',
          `${s}: Temettü düzeltmeli fiyat serisi (adjClose) üzerinde ayrıca nakit temettü uygulanamaz (çifte sayım engellendi).`,
          { symbol: s, dividendMode }
        );
      }

      // Common financial data validator per symbol (never zero-fills missing data!)
      const qReport = validateFinancialSeries(
        isObj ? raw : { symbol: s, currency: symCcy, adjusted, bars },
        { kind: 'price', symbol: s, currency: symCcy, maxGapDays, asOfDay: options.asOfDay }
      );
      qualityReports.push(qReport);

      const byDay = new Map();
      for (const b of bars) {
        if (!b || !b.day) continue;
        const day = String(b.day).slice(0, 10);
        if (b.close === null || b.close === undefined || b.close === '') continue;
        const close = Number(b.close);
        const open = Number(b.open ?? b.close);
        const hasAdjClose = b.adjClose !== null && b.adjClose !== undefined && Number(b.adjClose) > 0;
        const adjClose = hasAdjClose ? Number(b.adjClose) : (adjusted ? close : NaN);
        const adjOpen = Number(b.adjOpen ?? (Number.isFinite(adjClose) && close > 0 ? open * (adjClose / close) : NaN));
        const volume = Number.isFinite(Number(b.volume)) && Number(b.volume) >= 0 ? Number(b.volume) : 0;
        const div = Number.isFinite(Number(b.div)) && Number(b.div) > 0 ? Number(b.div) : 0;
        const split = Number.isFinite(Number(b.split)) && Number(b.split) > 0 ? Number(b.split) : 1;

        if (dividendMode === 'total_return_adj') {
          if (!(adjClose > 0) || !(adjOpen > 0)) continue;
        } else {
          if (!(close > 0) || !(open > 0)) continue;
        }
        const defTimes = defaultBarTimes(day, s);
        const timestamp = b.timestamp || defTimes.timestamp;
        const available_at = b.available_at || timestamp;
        const dollarVol = volumeUnit === 'quote_usd' ? volume : volume * (close > 0 ? close : adjClose);
        if (!byDay.has(day)) {
          byDay.set(day, { day, timestamp, available_at, open, close, adjOpen, adjClose, volume, dollarVol, div, split });
        }
      }

      if (byDay.size < bottleneckCount) {
        bottleneckCount = byDay.size;
        bottleneckSymbol = s;
      }
      normalized[s] = byDay;
      meta[s] = {
        symbol: s,
        source: qReport.source,
        currency: symCcy,
        timestamp: qReport.timestamp,
        available_at: qReport.available_at,
        fetched_at: qReport.fetched_at,
        adjustment_type: qReport.adjustment_type,
        quality_status: qReport.quality_status,
        quality: qReport,
        adjusted,
        volumeUnit,
        totalReturnMethod,
        corporateEvents: isObj && raw.corporateEvents ? raw.corporateEvents : { dividendsCount: 0, splitsCount: 0 },
        barCount: byDay.size
      };
    }

    const baseDays = [...normalized[syms[0]].keys()].sort();
    const days = baseDays.filter(d => syms.every(s => normalized[s].has(d)));
    if (days.length < 5) {
      throw new FinancialEngineError(
        'INSUFFICIENT_COMMON_DAYS',
        `Ortak işlem günü sayısı çok az (${days.length} gün). En kısıtlayıcı sembol: ${bottleneckSymbol} (${bottleneckCount} gün).`,
        { commonDays: days.length, bottleneckSymbol, bottleneckCount }
      );
    }

    // Separate signalPrice (split/div adjusted close) from execOpen (execution fill) and markClose (valuation)
    const signalPrice = {}, execOpen = {}, markClose = {};
    const open = {}, close = {}, volume = {}, dollarVol = {}, div = {}, split = {};
    const timestamp = {}, availableAt = {};
    const decisionTs = new Array(days.length);

    for (const s of syms) {
      signalPrice[s] = new Array(days.length);
      execOpen[s] = new Array(days.length);
      markClose[s] = new Array(days.length);
      open[s] = execOpen[s];
      close[s] = markClose[s];
      volume[s] = new Array(days.length);
      dollarVol[s] = new Array(days.length);
      div[s] = new Array(days.length);
      split[s] = new Array(days.length);
      timestamp[s] = new Array(days.length);
      availableAt[s] = new Array(days.length);

      for (let i = 0; i < days.length; i++) {
        const b = normalized[s].get(days[i]);
        // Signal calculation ALWAYS uses split/div-adjusted total-return close when present
        // so stock splits & ex-dividend drops never trigger false technical signals!
        signalPrice[s][i] = Number.isFinite(b.adjClose) && b.adjClose > 0 ? b.adjClose : b.close;
        execOpen[s][i] = dividendMode === 'total_return_adj' ? b.adjOpen : b.open;
        markClose[s][i] = dividendMode === 'total_return_adj' ? b.adjClose : b.close;
        volume[s][i] = b.volume;
        dollarVol[s][i] = b.dollarVol;
        div[s][i] = dividendMode === 'total_return_adj' ? 0 : b.div;
        split[s][i] = dividendMode === 'total_return_adj' ? 1 : b.split;
        timestamp[s][i] = Date.parse(b.timestamp);
        availableAt[s][i] = Date.parse(b.available_at);
      }
    }

    for (let i = 0; i < days.length; i++) {
      let maxTs = -Infinity;
      for (const s of syms) {
        if (timestamp[s][i] > maxTs) maxTs = timestamp[s][i];
      }
      decisionTs[i] = maxTs;
    }

    // Stale/missing-data calendar gap detection
    const calendarGaps = new Array(days.length).fill(0);
    const staleHalted = new Array(days.length).fill(false);
    for (let i = 1; i < days.length; i++) {
      const gap = dayDiffCalendar(days[i - 1], days[i]);
      calendarGaps[i] = gap;
      if (gap > maxGapDays) staleHalted[i] = true;
    }

    const dataQuality = mergeQualityReports(qualityReports);

    return {
      days,
      symbols: syms,
      currency,
      signalPrice,
      execOpen,
      markClose,
      open,
      close,
      volume,
      dollarVol,
      div,
      split,
      timestamp,
      availableAt,
      decisionTs,
      calendarGaps,
      staleHalted,
      dividendMode,
      meta,
      dataQuality,
      bottleneckSymbol,
      bottleneckCount
    };
  }

  // --- 3. Strict Warm-Up Calculation (Never Clamped!) ---
  function computeRequiredWarmup(cfg, risk) {
    const rt = cfg.ruleType || 'momentum';
    const smaD = Math.max(0, Math.min(252, Math.round(Number(cfg.smaDays) || 0)));
    const momD = Math.max(5, Math.min(252, Math.round(Number(cfg.momDays) || 63)));
    const boD = Math.max(5, Math.min(120, Math.round(Number(cfg.breakoutDays) || 20)));
    const exD = Math.max(2, Math.min(80, Math.round(Number(cfg.exitDays) || 10)));

    let req = 20;
    if (rt === 'equal_hold') {
      req = 20;
    } else if (rt === 'momentum' || rt === 'vol_momentum' || rt === 'orkestra') {
      const momLong = Math.min(252, Math.round(momD * 2));
      req = Math.max(req, smaD, momLong, (rt === 'vol_momentum' || rt === 'orkestra') ? 64 : 20);
    } else if (rt === 'sma_trend') {
      const fastLen = Math.max(5, Math.min(momD, Math.max(10, Math.round((smaD || 50) * 0.4))));
      const slowLen = Math.max(fastLen + 5, smaD || 50);
      req = Math.max(req, slowLen);
    } else if (rt === 'breakout') {
      req = Math.max(req, smaD, boD + 1, exD + 1);
    } else if (rt === 'swing') {
      req = Math.max(req, smaD || 100, 6);
    } else if (rt === 'mean_rev') {
      req = Math.max(req, smaD || 100, 21);
    }

    if (risk.volTargetAnnual > 0) req = Math.max(req, risk.volLookback + 1);
    if (risk.maxPairCorr < 0.999) req = Math.max(req, risk.corrLookback + 1);
    if (risk.impactCoeff > 0) req = Math.max(req, 21);
    return req;
  }

  // --- 4. Portfolio Risk Manager (Applied strictly at Close i for Bar i+1 Execution) ---
  function computeAssetDailyReturns(closeArr, i, len) {
    const rs = [];
    const start = Math.max(1, i - len + 1);
    for (let k = start; k <= i; k++) {
      rs.push(closeArr[k] / closeArr[k - 1] - 1);
    }
    return rs;
  }

  function applyRiskControls(rawWeights, i, dataset, risk, annDays, safeSymbol) {
    const weights = {};
    let totalRaw = 0;
    for (const [s, w] of Object.entries(rawWeights)) {
      if (w > 1e-9) {
        weights[s] = w;
        totalRaw += w;
      }
    }
    if (totalRaw <= 1e-9) return { weights: {}, riskApplied: [] };

    const riskApplied = [];
    const riskySyms = Object.keys(weights).filter(s => s !== safeSymbol);

    // 4a. Volatility Targeting (position sizing — strictly on signalPrice!)
    const sigMap = dataset.signalPrice || dataset.close;
    if (risk.volTargetAnnual > 0 && riskySyms.length > 0) {
      let scaledAny = false;
      for (const s of riskySyms) {
        const rs = computeAssetDailyReturns(sigMap[s], i, risk.volLookback);
        const dailySd = stdev(rs);
        if (Number.isFinite(dailySd) && dailySd > 1e-6) {
          const annVol = dailySd * Math.sqrt(annDays);
          const scale = Math.min(1, risk.volTargetAnnual / annVol);
          if (scale < 0.999) {
            weights[s] *= scale;
            scaledAny = true;
          }
        }
      }
      if (scaledAny) riskApplied.push('vol_target');
    }

    // 4b. Correlation-Based Diversification (penalize highly correlated co-held risky assets)
    if (risk.maxPairCorr < 0.999 && riskySyms.length >= 2) {
      const retMap = {};
      for (const s of riskySyms) retMap[s] = computeAssetDailyReturns(sigMap[s], i, risk.corrLookback);
      let corrScaled = false;
      const mult = {};
      for (const s of riskySyms) mult[s] = 1;
      for (let a = 0; a < riskySyms.length; a++) {
        let excessSum = 0;
        let excessCnt = 0;
        for (let b = 0; b < riskySyms.length; b++) {
          if (a === b) continue;
          const rho = pearsonCorr(retMap[riskySyms[a]], retMap[riskySyms[b]]);
          if (rho > risk.maxPairCorr) {
            excessSum += (rho - risk.maxPairCorr) / Math.max(0.05, 1 - risk.maxPairCorr);
            excessCnt++;
          }
        }
        if (excessCnt > 0) {
          mult[riskySyms[a]] = 1 / (1 + 0.5 * (excessSum / excessCnt));
          corrScaled = true;
        }
      }
      if (corrScaled) {
        for (const s of riskySyms) weights[s] *= mult[s];
        riskApplied.push('corr_div');
      }
    }

    // 4c. Max Single-Asset Weight Cap (applied to risky assets; safe/T-bill can absorb defensive capital)
    if (risk.maxAssetWeight < 0.999) {
      let capped = false;
      for (const s of riskySyms) {
        if (weights[s] > risk.maxAssetWeight) {
          weights[s] = risk.maxAssetWeight;
          capped = true;
        }
      }
      if (capped) riskApplied.push('max_asset_cap');
    }

    // 4d. Max Sector Weight Cap
    if (risk.maxSectorWeight < 0.999 && riskySyms.length > 0) {
      const bySector = {};
      for (const s of riskySyms) {
        const sec = getSector(s);
        bySector[sec] = (bySector[sec] || 0) + weights[s];
      }
      let secCapped = false;
      for (const [sec, sumW] of Object.entries(bySector)) {
        if (sumW > risk.maxSectorWeight) {
          const factor = risk.maxSectorWeight / sumW;
          for (const s of riskySyms) {
            if (getSector(s) === sec) weights[s] *= factor;
          }
          secCapped = true;
        }
      }
      if (secCapped) riskApplied.push('max_sector_cap');
    }

    // 4e. Max Gross Exposure Limit
    let sumRisky = 0;
    for (const s of riskySyms) sumRisky += weights[s];
    const safeW = safeSymbol && weights[safeSymbol] ? weights[safeSymbol] : 0;
    const totalW = sumRisky + safeW;
    if (totalW > risk.maxGrossExposure) {
      const factor = risk.maxGrossExposure / totalW;
      for (const s of Object.keys(weights)) weights[s] *= factor;
      riskApplied.push('gross_cap');
    }

    for (const s of Object.keys(weights)) {
      if (!(weights[s] > 1e-6)) delete weights[s];
    }
    return { weights, riskApplied };
  }

  // --- 5. Core Zero-Lookahead, Multi-Currency, Point-in-Time Portfolio Backtest Engine ---
  function runBacktest(cfg, dataset, rfInput, options = {}) {
    const market = cfg.market === 'crypto' ? 'crypto' : 'us';
    const annDays = TRADING_DAYS[market];
    const risk = normalizeRisk(cfg);

    const { days, dollarVol, div, split, staleHalted, dividendMode } = dataset;
    const signalPrice = dataset.signalPrice || dataset.close;
    const execOpen = dataset.execOpen || dataset.open;
    const markClose = dataset.markClose || dataset.close;
    const symCurrency = dataset.currency || Object.fromEntries(dataset.symbols.map(s => [s, inferCurrency(s)]));
    const availableAt = dataset.availableAt || null;
    const decisionTs = dataset.decisionTs || null;

    const n = days.length;
    const pool = (cfg.symbols || []).filter(s => markClose[s]);
    if (!pool.length) {
      throw new FinancialEngineError('EMPTY_POOL', 'Varlık havuzunda geçerli sembol bulunamadı.');
    }
    const bench = markClose[cfg.benchmark] ? cfg.benchmark : pool[0];
    const safe = cfg.safeSymbol && markClose[cfg.safeSymbol] ? cfg.safeSymbol : '';
    const allTradable = [...new Set([...pool, ...(safe ? [safe] : [])])];
    const allNeededSyms = [...new Set([...allTradable, bench])];
    const assetCurrencies = [...new Set(allNeededSyms.map(s => symCurrency[s] || 'USD'))];

    // Resolve portfolio currency: explicit config wins; if omitted and all assets share one currency use it, else default USD (and require FX!)
    const explicitBase = cfg.portfolioCurrency || options.portfolioCurrency;
    const portfolioCurrency = explicitBase
      ? String(explicitBase).toUpperCase()
      : (assetCurrencies.length === 1 ? assetCurrencies[0] : 'USD');

    const smaD = Math.max(0, Math.min(252, Math.round(Number(cfg.smaDays) || 0)));
    const momD = Math.max(5, Math.min(252, Math.round(Number(cfg.momDays) || 63)));
    const boD = Math.max(5, Math.min(120, Math.round(Number(cfg.breakoutDays) || 20)));
    const exD = Math.max(2, Math.min(80, Math.round(Number(cfg.exitDays) || 10)));
    const dipP = Math.max(0.5, Math.min(25, Number(cfg.dipPct) || 2.5));
    const holdD = Math.max(1, Math.min(60, Math.round(Number(cfg.holdDays) || 8)));
    const feeFlat = Math.max(0, Number(cfg.feeFlat) || 0);
    const feePctRate = Math.max(0, Number(cfg.feePct ?? risk.feePct ?? 0) || 0) / 100;
    const minFee = Math.max(0, Number(cfg.minFee ?? risk.minFee ?? 0) || 0);
    const slipRate = Math.max(0, Number(cfg.slipPct) || 0) / 100;
    const halfSpreadRate = risk.spreadBps / 20000;
    const cap0 = Math.max(20, Number(cfg.capital) || 1000);

    // Strict Warm-Up Verification (NO SILENT CLAMPING!)
    const requiredWarmup = computeRequiredWarmup(cfg, risk);
    const minEvalBars = Math.max(5, Math.round(options.minEvalBars || 20));
    const evalEnd = options.evalEndIndex !== undefined ? Math.min(n, options.evalEndIndex) : n;

    let evalStart;
    if (options.evalStartIndex !== undefined) {
      evalStart = options.evalStartIndex;
      if (evalStart < requiredWarmup) {
        throw new FinancialEngineError(
          'INSUFFICIENT_WARMUP',
          `Gösterge başlangıç süresi (warm-up) yetersiz: ${requiredWarmup} işlem günü gerekiyor, evalStart=${evalStart}.`,
          { requiredWarmup, evalStart, availableBars: n, bottleneckSymbol: dataset.bottleneckSymbol }
        );
      }
    } else {
      if (evalEnd < requiredWarmup + minEvalBars) {
        throw new FinancialEngineError(
          'INSUFFICIENT_HISTORY',
          `Yetersiz geçmiş veri: Bu strateji için en az ${requiredWarmup} gün gösterge ısınması + ${minEvalBars} gün test = ${requiredWarmup + minEvalBars} ortak işlem günü gerekiyor; mevcut veri yalnızca ${evalEnd} gün (kısıtlayıcı sembol: ${dataset.bottleneckSymbol}). Gösterge periyodu sessizce kısaltılmadı.`,
          { requiredWarmup, minEvalBars, availableBars: evalEnd, bottleneckSymbol: dataset.bottleneckSymbol }
        );
      }
      const requestedYears = Number(options.targetYears ?? parseRangeYears(cfg.range));
      if (Number.isFinite(requestedYears) && requestedYears > 0) {
        const wantBars = Math.round(requestedYears * annDays);
        evalStart = Math.max(requiredWarmup, evalEnd - wantBars);
      } else {
        evalStart = requiredWarmup;
      }
    }

    const evalBars = evalEnd - evalStart;
    if (evalBars < minEvalBars) {
      throw new FinancialEngineError(
        'INSUFFICIENT_EVAL_BARS',
        `Değerlendirme penceresi çok kısa: ${evalBars} gün (en az ${minEvalBars} gün gerekli).`,
        { evalBars, minEvalBars, requiredWarmup }
      );
    }

    // Align Risk-Free series & Historical FX rates (strictly point-in-time: available_at <= decisionTs)
    const rfAligned = rfInput && rfInput.dailyRates && rfInput.dailyRates.length === n
      ? rfInput
      : alignRiskFree(days, rfInput, annDays, options.fallbackRfAnnualPct ?? null, decisionTs);

    const fxAligned = options.fxAligned && options.fxAligned.baseCurrency === portfolioCurrency && options.fxAligned.ratesClose[portfolioCurrency]?.length === n
      ? options.fxAligned
      : buildFxRates(days, options.fxSeries || cfg.fxSeries || null, assetCurrencies, portfolioCurrency, decisionTs);

    const fxOpenOf = (s, i) => fxAligned.ratesOpen[symCurrency[s] || 'USD'][i];
    const fxCloseOf = (s, i) => fxAligned.ratesClose[symCurrency[s] || 'USD'][i];
    const execPriceBase = (s, i) => execOpen[s][i] * fxOpenOf(s, i);
    const markPriceBase = (s, i) => markClose[s][i] * fxCloseOf(s, i);

    // Point-in-time guard for signal indicators: ensures bar k is accessible at decision i (available_at <= decisionTs[i])
    let pointInTimeBlocked = 0;
    const isAvailableAtDecision = (s, k, decisionIdx) => {
      if (!availableAt || !decisionTs) return true;
      const avail = availableAt[s]?.[k];
      const dec = decisionTs[decisionIdx];
      if (Number.isFinite(avail) && Number.isFinite(dec) && avail > dec) {
        pointInTimeBlocked++;
        return false;
      }
      return true;
    };

    // Signal helpers strictly read separated `signalPrice` (split/div adjusted) & enforce point-in-time availability
    const sliceSignal = (s, i, len, lag = 0) => {
      const end = i + 1 - lag;
      const start = end - len;
      if (start < 0) {
        throw new FinancialEngineError('WARMUP_VIOLATION', `İç hata: ${s} için ${len} günlük pencere bar ${i}'de taşma yaptı.`);
      }
      const out = [];
      for (let k = start; k < end; k++) {
        if (isAvailableAtDecision(s, k, i)) out.push(signalPrice[s][k]);
      }
      return out;
    };
    const latestSignal = (s, i) => {
      for (let k = i; k >= 0; k--) {
        if (isAvailableAtDecision(s, k, i)) return signalPrice[s][k];
      }
      return NaN;
    };
    const upSma = (s, i, len = smaD) => {
      if (!len) return true;
      const sl = sliceSignal(s, i, len);
      const cur = latestSignal(s, i);
      return sl.length >= Math.max(1, len - 1) && Number.isFinite(cur) && cur > mean(sl);
    };
    const retBack = (s, i, len) => {
      const cur = latestSignal(s, i);
      const past = isAvailableAtDecision(s, i - len, i) ? signalPrice[s][i - len] : NaN;
      return Number.isFinite(cur) && Number.isFinite(past) && past > 0 ? cur / past - 1 : NaN;
    };
    const momScore = (s, i) => {
      const wShort = Math.max(10, Math.round(momD * 0.5));
      const wMid = momD;
      const wLong = Math.min(252, Math.round(momD * 2));
      return (retBack(s, i, wShort) + retBack(s, i, wMid) + retBack(s, i, wLong)) / 3;
    };
    const vol63 = (s, i) => {
      const rs = computeAssetDailyReturns(signalPrice[s], i, 63);
      return Math.max(0.002, stdev(rs) || 0.01);
    };
    const vol20 = (s, i) => {
      const rs = computeAssetDailyReturns(signalPrice[s], i, 20);
      return Math.max(0.001, stdev(rs) || 0.01);
    };
    const adv20 = (s, i) => {
      const start = Math.max(0, i - 19);
      let sum = 0, cnt = 0;
      for (let k = start; k <= i; k++) {
        if (dollarVol[s][k] > 0) { sum += dollarVol[s][k] * fxCloseOf(s, k); cnt++; }
      }
      return cnt > 0 ? sum / cnt : 0;
    };

    const isNewPeriod = (i) => {
      if (cfg.rebalance === 'daily') return true;
      if (i <= evalStart) return true;
      if (cfg.rebalance === 'monthly') return days[i].slice(0, 7) !== days[i - 1].slice(0, 7);
      const prevDow = new Date(days[i - 1] + 'T12:00:00Z').getUTCDay();
      const curDow = new Date(days[i] + 'T12:00:00Z').getUTCDay();
      return curDow < prevDow || dayDiffCalendar(days[i - 1], days[i]) > 4;
    };

    const rankTopK = (cands, scoreFn, k) => {
      const scored = [];
      for (const s of cands) {
        const v = scoreFn(s);
        if (Number.isFinite(v)) scored.push({ s, v });
      }
      scored.sort((a, b) => (b.v - a.v) || a.s.localeCompare(b.s));
      return scored.slice(0, k).map(x => x.s);
    };

    function decideRawWeights(i, currentPrimary, holdAge) {
      const rt = cfg.ruleType || 'momentum';
      const bullRegime = upSma(bench, i, smaD);
      const safeOut = safe ? { [safe]: 1 } : {};

      if (rt === 'equal_hold') {
        const w = 1 / pool.length;
        const out = {};
        for (const s of pool) out[s] = w;
        return { rawWeights: out, primary: '__BASKET__' };
      }

      if (rt === 'momentum' || rt === 'vol_momentum') {
        const safeScore = safe ? momScore(safe, i) : 0;
        const cands = pool.filter(s => upSma(s, i, smaD) && momScore(s, i) > safeScore);
        const picks = rankTopK(cands, s => rt === 'vol_momentum' ? momScore(s, i) / vol63(s, i) : momScore(s, i), risk.topK);
        if (!picks.length) return { rawWeights: safeOut, primary: safe };
        const w = 1 / picks.length;
        const out = {};
        for (const s of picks) out[s] = w;
        return { rawWeights: out, primary: picks[0] };
      }

      if (rt === 'orkestra') {
        if (!bullRegime) return { rawWeights: safeOut, primary: safe };
        const aboveCnt = pool.filter(s => upSma(s, i, smaD)).length;
        const safeScore = safe ? momScore(safe, i) : 0;
        const cands = pool.filter(s => upSma(s, i, smaD) && momScore(s, i) > safeScore);
        const broad = aboveCnt >= Math.ceil(pool.length * 0.6);
        const picks = rankTopK(cands, s => broad ? momScore(s, i) : momScore(s, i) / vol63(s, i), risk.topK);
        if (!picks.length) return { rawWeights: safeOut, primary: safe };
        const w = 1 / picks.length;
        const out = {};
        for (const s of picks) out[s] = w;
        return { rawWeights: out, primary: picks[0] };
      }

      if (rt === 'sma_trend') {
        const fastLen = Math.max(5, Math.min(momD, Math.max(10, Math.round((smaD || 50) * 0.4))));
        const slowLen = Math.max(fastLen + 5, smaD || 50);
        const cands = pool.filter(s => mean(sliceSignal(s, i, fastLen)) > mean(sliceSignal(s, i, slowLen)));
        const picks = rankTopK(cands, s => mean(sliceSignal(s, i, fastLen)) / mean(sliceSignal(s, i, slowLen)) - 1, risk.topK);
        if (!picks.length) return { rawWeights: safeOut, primary: safe };
        const w = 1 / picks.length;
        const out = {};
        for (const s of picks) out[s] = w;
        return { rawWeights: out, primary: picks[0] };
      }

      if (rt === 'breakout') {
        if (!bullRegime) return { rawWeights: safeOut, primary: safe };
        if (currentPrimary && currentPrimary !== safe && signalPrice[currentPrimary]) {
          const lowN = Math.min(...sliceSignal(currentPrimary, i, exD, 1));
          if (latestSignal(currentPrimary, i) < lowN) return { rawWeights: safeOut, primary: safe };
          return { rawWeights: { [currentPrimary]: 1 }, primary: currentPrimary };
        }
        const broke = pool.filter(s => latestSignal(s, i) > Math.max(...sliceSignal(s, i, boD, 1)));
        const picks = rankTopK(broke, s => latestSignal(s, i) / Math.max(...sliceSignal(s, i, boD, 1)), risk.topK);
        if (!picks.length) return { rawWeights: safeOut, primary: safe };
        const w = 1 / picks.length;
        const out = {};
        for (const s of picks) out[s] = w;
        return { rawWeights: out, primary: picks[0] };
      }

      if (rt === 'swing') {
        if (currentPrimary && currentPrimary !== safe) {
          return holdAge >= holdD ? { rawWeights: safeOut, primary: safe } : { rawWeights: { [currentPrimary]: 1 }, primary: currentPrimary };
        }
        if (!bullRegime) return { rawWeights: safeOut, primary: safe };
        const cands = pool.filter(s => upSma(s, i, smaD || 100) && retBack(s, i, 5) < -(dipP / 100) && retBack(s, i, 1) > 0);
        const picks = rankTopK(cands, s => -retBack(s, i, 5), risk.topK);
        if (!picks.length) return { rawWeights: safeOut, primary: safe };
        const w = 1 / picks.length;
        const out = {};
        for (const s of picks) out[s] = w;
        return { rawWeights: out, primary: picks[0] };
      }

      if (rt === 'mean_rev') {
        if (currentPrimary && currentPrimary !== safe) {
          return holdAge >= holdD ? { rawWeights: safeOut, primary: safe } : { rawWeights: { [currentPrimary]: 1 }, primary: currentPrimary };
        }
        const zOf = s => {
          const t = sliceSignal(s, i, 20);
          const sd = stdev(t);
          return sd > 0 ? (latestSignal(s, i) - mean(t)) / sd : 0;
        };
        const cands = pool.filter(s => upSma(s, i, smaD || 100) && zOf(s) < -dipP);
        const picks = rankTopK(cands, s => -zOf(s), risk.topK);
        if (!picks.length) return { rawWeights: safeOut, primary: safe };
        const w = 1 / picks.length;
        const out = {};
        for (const s of picks) out[s] = w;
        return { rawWeights: out, primary: picks[0] };
      }

      return { rawWeights: safeOut, primary: safe };
    }

    // Portfolio State (denominated in portfolioCurrency)
    const shares = {};
    for (const s of allTradable) shares[s] = 0;

    let cash = cap0;
    let primaryHeld = '';
    let holdAge = 0;
    let highEq = cap0;
    let maxDD = 0;
    let prevDD = 0;
    let ddBreakerActive = false;
    let ddBreakerDays = 0;
    let haltedDays = 0;

    let orders = 0;
    let totalTradedNotional = 0;
    const costBreakdown = { commission: 0, spread: 0, slippage: 0, impact: 0, total: 0 };
    let totalCashInterest = 0;
    let totalCashDividends = 0;
    let totalReinvestedDividends = 0;
    const riskEvents = { vol_target: 0, corr_div: 0, max_asset_cap: 0, max_sector_cap: 0, gross_cap: 0, dd_breaker: 0, stale_halt: 0 };

    // Benchmark state (matched total-return methodology & matched portfolioCurrency!)
    let benchShares = cap0 / markPriceBase(bench, evalStart);
    let benchCash = 0;

    // Local vs FX multiplicative attribution accumulators
    let prevCloseWeights = {};
    let prevCloseEq = cap0;
    let cumLocalFactor = 1.0;
    let cumFxFactor = 1.0;

    let pendingTargetWeights = null;
    let pendingPrimary = '';
    const series = [];
    const trades = [];

    const calcOrderCost = (sym, notional, idx) => {
      if (!(notional > 0)) return { commission: 0, spread: 0, slippage: 0, impact: 0, total: 0 };
      const commission = Math.max(minFee, feeFlat + notional * feePctRate);
      const spread = notional * halfSpreadRate;
      const slippage = notional * slipRate;
      let impact = 0;
      if (risk.impactCoeff > 0) {
        const adv = adv20(sym, Math.max(0, idx - 1));
        if (adv > 0) {
          const sig = vol20(sym, Math.max(1, idx - 1));
          const impactRate = Math.min(0.05, risk.impactCoeff * sig * Math.sqrt(notional / adv));
          impact = notional * impactRate;
        }
      }
      return { commission, spread, slippage, impact, total: commission + spread + slippage + impact };
    };

    for (let i = evalStart; i < evalEnd; i++) {
      // 1. Corporate Actions on Bar i (raw_plus_div_* modes only; total_return_adj already encodes them)
      if (i > evalStart && dividendMode !== 'total_return_adj') {
        for (const s of allTradable) {
          if (shares[s] > 0) {
            const sp = split[s][i];
            if (sp !== 1 && sp > 0) shares[s] *= sp;
            const dPerShare = div[s][i];
            if (dPerShare > 0) {
              const divAmtLocal = shares[s] * dPerShare;
              const divAmtBase = divAmtLocal * fxOpenOf(s, i);
              if (dividendMode === 'raw_plus_div_reinvest') {
                shares[s] += divAmtLocal / execOpen[s][i];
                totalReinvestedDividends += divAmtBase;
              } else {
                cash += divAmtBase;
                totalCashDividends += divAmtBase;
              }
            }
          }
        }
        // Matched benchmark corporate actions
        const bSp = split[bench][i];
        if (bSp !== 1 && bSp > 0) benchShares *= bSp;
        const bDiv = div[bench][i];
        if (bDiv > 0) {
          const bDivLocal = benchShares * bDiv;
          if (dividendMode === 'raw_plus_div_reinvest') benchShares += bDivLocal / execOpen[bench][i];
          else benchCash += bDivLocal * fxOpenOf(bench, i);
        }
      }

      // 2. Cash Interest Accrual on Uninvested Cash
      if (i > evalStart && cash > 0 && risk.cashInterestCapture > 0) {
        const interest = cash * rfAligned.dailyRates[i] * risk.cashInterestCapture;
        cash += interest;
        totalCashInterest += interest;
      }

      // 3. Execute Pending Signal (frozen at close i-1) at Bar i Open (converted at Bar i historical FX!)
      if (i > evalStart && pendingTargetWeights !== null) {
        if (staleHalted[i]) {
          haltedDays++;
          riskEvents.stale_halt++;
        } else {
          let investedOpen = 0;
          const curVals = {};
          for (const s of allTradable) {
            const v = shares[s] * execPriceBase(s, i);
            curVals[s] = v;
            investedOpen += v;
          }
          const eqOpen = cash + investedOpen;

          // Apply Drawdown Circuit Breaker based strictly on prior close drawdown (no lookahead)
          const effectiveTargets = { ...pendingTargetWeights };
          if (risk.maxDrawdownLimit > 0) {
            if (prevDD <= -risk.maxDrawdownLimit * 100) ddBreakerActive = true;
            else if (ddBreakerActive && prevDD > -risk.maxDrawdownLimit * 50) ddBreakerActive = false;

            if (ddBreakerActive) {
              ddBreakerDays++;
              riskEvents.dd_breaker++;
              let freed = 0;
              for (const s of Object.keys(effectiveTargets)) {
                if (s !== safe) {
                  const orig = effectiveTargets[s];
                  const next = orig * risk.ddDeRiskFactor;
                  freed += orig - next;
                  effectiveTargets[s] = next;
                }
              }
              if (safe && freed > 0) {
                effectiveTargets[safe] = Math.min(risk.maxGrossExposure, (effectiveTargets[safe] || 0) + freed);
              }
            }
          }

          // Compute exact per-asset sells and buys in portfolioCurrency
          const sells = [];
          const buys = [];
          for (const s of allTradable) {
            const tw = effectiveTargets[s] || 0;
            const targetVal = tw * eqOpen;
            const curVal = curVals[s] || 0;
            const delta = targetVal - curVal;
            if (delta < 0 && (tw === 0 || Math.abs(delta) >= risk.minTradeUsd)) {
              sells.push({ sym: s, closeFull: tw === 0, notional: tw === 0 ? curVal : Math.min(curVal, Math.abs(delta)) });
            } else if (delta > 0 && delta >= risk.minTradeUsd) {
              buys.push({ sym: s, notional: delta });
            }
          }

          // Phase A: Sells first
          for (const ord of sells) {
            if (!(ord.notional > 0)) continue;
            const c = calcOrderCost(ord.sym, ord.notional, i);
            const proceeds = Math.max(0, ord.notional - c.total);
            const pxBase = execPriceBase(ord.sym, i);
            if (ord.closeFull) shares[ord.sym] = 0;
            else shares[ord.sym] = Math.max(0, shares[ord.sym] - ord.notional / pxBase);
            cash += proceeds;
            orders++;
            totalTradedNotional += ord.notional;
            costBreakdown.commission += c.commission;
            costBreakdown.spread += c.spread;
            costBreakdown.slippage += c.slippage;
            costBreakdown.impact += c.impact;
            costBreakdown.total += c.total;
            trades.push({
              day: days[i], sym: ord.sym, side: 'SELL',
              notional: ord.notional, priceLocal: execOpen[ord.sym][i],
              fxRate: fxOpenOf(ord.sym, i), price: pxBase,
              currency: symCurrency[ord.sym], cost: c.total
            });
          }

          // Phase B: Buys second (scale proportionally so cash never goes negative)
          if (buys.length > 0 && cash > risk.minTradeUsd) {
            let totalNeeded = 0;
            const buyEst = buys.map(b => {
              const c = calcOrderCost(b.sym, b.notional, i);
              totalNeeded += b.notional + c.total;
              return { ...b, estTotal: b.notional + c.total };
            });
            const scale = totalNeeded > cash ? (cash / totalNeeded) * 0.999999 : 1;
            for (const b of buyEst) {
              const wantNotional = b.notional * scale;
              if (wantNotional < risk.minTradeUsd) continue;
              const c = calcOrderCost(b.sym, wantNotional, i);
              let actualNotional = wantNotional;
              let actualCost = c;
              if (actualNotional + actualCost.total > cash) {
                const fixedFloor = Math.max(feeFlat, minFee);
                const avail = cash - fixedFloor;
                if (avail < risk.minTradeUsd) continue;
                const varRate = feePctRate + halfSpreadRate + slipRate + (c.impact / Math.max(1e-9, wantNotional));
                actualNotional = avail / (1 + varRate);
                actualCost = calcOrderCost(b.sym, actualNotional, i);
                if (actualNotional + actualCost.total > cash) actualNotional = Math.max(0, cash - actualCost.total);
                if (actualNotional < risk.minTradeUsd) continue;
              }
              const pxBase = execPriceBase(b.sym, i);
              cash = Math.max(0, cash - (actualNotional + actualCost.total));
              shares[b.sym] += actualNotional / pxBase;
              orders++;
              totalTradedNotional += actualNotional;
              costBreakdown.commission += actualCost.commission;
              costBreakdown.spread += actualCost.spread;
              costBreakdown.slippage += actualCost.slippage;
              costBreakdown.impact += actualCost.impact;
              costBreakdown.total += actualCost.total;
              trades.push({
                day: days[i], sym: b.sym, side: 'BUY',
                notional: actualNotional, priceLocal: execOpen[b.sym][i],
                fxRate: fxOpenOf(b.sym, i), price: pxBase,
                currency: symCurrency[b.sym], cost: actualCost.total
              });
            }
          }

          if (pendingPrimary !== primaryHeld) {
            primaryHeld = pendingPrimary;
            holdAge = 0;
          } else if (primaryHeld) {
            holdAge++;
          }
          pendingTargetWeights = null;
        }
      } else if (i > evalStart && primaryHeld) {
        holdAge++;
      }

      // 4. Mark-to-Market at Bar i Close (in portfolioCurrency)
      let investedClose = 0;
      const heldList = [];
      const curCloseWeights = {};
      for (const s of allTradable) {
        const val = shares[s] * markPriceBase(s, i);
        investedClose += val;
        if (val > 1) heldList.push({ s, val });
      }
      const eq = cash + investedClose;
      if (eq > 0) {
        for (const s of allTradable) {
          const val = shares[s] * markPriceBase(s, i);
          if (val > 0) curCloseWeights[s] = val / eq;
        }
      }

      // Exact Local Return vs FX Return Multiplicative Attribution
      if (i > evalStart && prevCloseEq > 0) {
        const dayTotalRet = eq / prevCloseEq - 1;
        let dayFxRet = 0;
        for (const [s, wPrev] of Object.entries(prevCloseWeights)) {
          const prevFx = fxCloseOf(s, i - 1);
          const curFx = fxCloseOf(s, i);
          if (prevFx > 0) dayFxRet += wPrev * (curFx / prevFx - 1);
        }
        const fxFactor = Math.max(1e-6, 1 + dayFxRet);
        const localFactor = (1 + dayTotalRet) / fxFactor;
        cumFxFactor *= fxFactor;
        cumLocalFactor *= localFactor;
      }
      prevCloseWeights = curCloseWeights;
      prevCloseEq = eq;

      highEq = Math.max(highEq, eq);
      const dd = 100 * (eq / highEq - 1);
      prevDD = dd;
      maxDD = Math.min(maxDD, dd);

      const benchEq = benchCash + benchShares * markPriceBase(bench, i);
      heldList.sort((a, b) => b.val - a.val);
      const heldLabel = heldList.length
        ? heldList.map(h => heldList.length > 1 ? `${h.s}(${Math.round(100 * h.val / eq)}%)` : h.s).join('+')
        : 'Nakit';

      series.push({
        day: days[i],
        equity: eq,
        cash,
        invested: investedClose,
        retPct: (eq / cap0 - 1) * 100,
        localRetPct: (cumLocalFactor - 1) * 100,
        fxRetPct: (cumFxFactor - 1) * 100,
        benchEq,
        benchPct: (benchEq / cap0 - 1) * 100,
        ddPct: dd,
        rfAnnualPct: rfAligned.annualRates[i] * 100,
        halted: staleHalted[i],
        ddBreaker: ddBreakerActive,
        held: heldLabel
      });

      // 5. Compute Signal at Bar i Close for Execution at Bar i+1 Open (ZERO LOOKAHEAD)
      const shouldDecide =
        i === evalStart ||
        isNewPeriod(i) ||
        cfg.ruleType === 'breakout' ||
        cfg.ruleType === 'swing' ||
        cfg.ruleType === 'mean_rev';

      if (shouldDecide) {
        const { rawWeights, primary } = decideRawWeights(i, primaryHeld, holdAge);
        const { weights: controlled, riskApplied } = applyRiskControls(rawWeights, i, dataset, risk, annDays, safe);
        for (const tag of riskApplied) riskEvents[tag] = (riskEvents[tag] || 0) + 1;
        pendingTargetWeights = controlled;
        pendingPrimary = primary;
      }
    }

    // --- Compute Institutional Risk & Performance Metrics ---
    const dailyRets = [];
    const dailyExcess = [];
    const benchRets = [];
    let eqSum = 0;
    for (let k = 0; k < series.length; k++) eqSum += series[k].equity;
    for (let k = 1; k < series.length; k++) {
      const r = series[k].equity / series[k - 1].equity - 1;
      const rfD = rfAligned.dailyRates[evalStart + k];
      dailyRets.push(r);
      dailyExcess.push(r - rfD);
      benchRets.push(series[k].benchEq / series[k - 1].benchEq - 1);
    }

    const metrics = computeMetricsFromReturns(dailyRets, dailyExcess, series, annDays, cap0, totalTradedNotional, eqSum / series.length);
    const crises = computeCrisisBreakdown(series);
    const last = series[series.length - 1];
    const nextSignalWeights = pendingTargetWeights || {};
    const nextSignalParts = Object.entries(nextSignalWeights)
      .sort((a, b) => b[1] - a[1])
      .map(([s, w]) => `${s} (%${Math.round(w * 100)})`);

    // Aggregate Data Integrity across Price + RF + FX + Point-in-Time checks
    const allQualityReports = [
      ...Object.values(dataset.dataQuality?.perSymbol || {}),
      ...(rfAligned.quality ? [rfAligned.quality] : []),
      ...(fxAligned.qualityReports || [])
    ];
    const mergedQuality = mergeQualityReports(allQualityReports);
    if (pointInTimeBlocked > 0) {
      mergedQuality.status = mergedQuality.status === 'invalid' ? 'invalid' : 'degraded';
      mergedQuality.reliable = false;
      mergedQuality.warnings.push(`Karar anında erişilebilir olmayan (${pointInTimeBlocked} kez available_at > karar zamanı) veri engellendi.`);
    }
    mergedQuality.pointInTimeBlocked = pointInTimeBlocked;

    const localReturnPct = (cumLocalFactor - 1) * 100;
    const fxReturnPct = (cumFxFactor - 1) * 100;
    const fxContributionPct = last.retPct - localReturnPct;

    return {
      engineVersion: ENGINE_VERSION,
      cfg: { ...cfg, risk, portfolioCurrency },
      portfolioCurrency,
      assetCurrencies,
      bench,
      safe,
      series,
      tradesCount: trades.length,
      trades,
      capital: cap0,
      endEquity: last.equity,
      totalPct: last.retPct,
      localReturnPct,
      fxReturnPct,
      fxContributionPct,
      fxSummary: fxAligned.pairSummary,
      benchPct: last.benchPct,
      maxDD,
      sharpe: metrics.sharpeExcess,
      sharpeZeroRf: metrics.sharpeZeroRf,
      sortino: metrics.sortino,
      calmar: metrics.calmar,
      cagrPct: metrics.cagrPct,
      benchCagrPct: metrics.benchCagrPct,
      annVolPct: metrics.annVolPct,
      var95Pct: metrics.var95Pct,
      cvar95Pct: metrics.cvar95Pct,
      var99Pct: metrics.var99Pct,
      cvar99Pct: metrics.cvar99Pct,
      skewness: metrics.skewness,
      excessKurtosis: metrics.excessKurtosis,
      avgRfAnnualPct: rfAligned.avgAnnualPct,
      rfVerified: rfAligned.verified,
      dataQuality: mergedQuality,
      reliable: mergedQuality.reliable,
      annualizationDays: annDays,
      orders,
      totalFee: costBreakdown.total,
      costBreakdown,
      annualTurnoverPct: metrics.annualTurnoverPct,
      totalTradedNotional,
      totalCashInterest,
      totalCashDividends,
      totalReinvestedDividends,
      haltedDays,
      ddBreakerDays,
      riskEvents,
      warmupBars: evalStart,
      requiredWarmup,
      evalBars: series.length,
      startDay: series[0].day,
      endDay: last.day,
      dividendMode,
      crises,
      dailyRets,
      dailyExcess,
      currentSignal: nextSignalParts.length ? nextSignalParts.join(' + ') : 'Nakit',
      assumptions: buildAssumptionsDisclosure(cfg, dataset, rfAligned, risk, annDays, evalStart, series.length, portfolioCurrency, fxAligned)
    };
  }

  function computeMetricsFromReturns(dailyRets, dailyExcess, series, annDays, cap0, totalTradedNotional = 0, avgEq = cap0) {
    const T = dailyRets.length;
    const last = series[series.length - 1];
    const years = Math.max(1 / annDays, T / annDays);
    const cagrPct = last && cap0 > 0 ? (Math.pow(Math.max(1e-9, last.equity / cap0), 1 / years) - 1) * 100 : 0;
    const benchCagrPct = last && cap0 > 0 ? (Math.pow(Math.max(1e-9, last.benchEq / cap0), 1 / years) - 1) * 100 : 0;

    const exMom = moments(dailyExcess);
    const rawMom = moments(dailyRets);
    const sharpeExcess = exMom.std > 1e-12 ? (exMom.mean / exMom.std) * Math.sqrt(annDays) : 0;
    const sharpeZeroRf = rawMom.std > 1e-12 ? (rawMom.mean / rawMom.std) * Math.sqrt(annDays) : 0;
    const annVolPct = rawMom.std > 0 ? rawMom.std * Math.sqrt(annDays) * 100 : 0;

    // Sortino using downside semi-deviation of excess returns below 0
    let downSq = 0;
    for (let i = 0; i < T; i++) {
      if (dailyExcess[i] < 0) downSq += dailyExcess[i] * dailyExcess[i];
    }
    const downDev = T > 0 ? Math.sqrt(downSq / T) : 0;
    const sortino = downDev > 1e-12 ? (exMom.mean / downDev) * Math.sqrt(annDays) : 0;

    let maxDD = 0, hi = series[0]?.equity || cap0;
    for (let i = 0; i < series.length; i++) {
      hi = Math.max(hi, series[i].equity);
      maxDD = Math.min(maxDD, 100 * (series[i].equity / hi - 1));
    }
    const calmar = maxDD < -1e-6 ? cagrPct / Math.abs(maxDD) : 0;

    // Historical VaR & CVaR (Expected Shortfall), positive percentages representing loss magnitude
    const sorted = [...dailyRets].sort((a, b) => a - b);
    const calcTail = (alpha) => {
      if (!sorted.length) return { varPct: 0, cvarPct: 0 };
      const k = Math.max(1, Math.floor(alpha * sorted.length));
      const varVal = -sorted[k - 1];
      let tailSum = 0;
      for (let j = 0; j < k; j++) tailSum += sorted[j];
      const cvarVal = -(tailSum / k);
      return {
        varPct: Math.max(0, varVal * 100),
        cvarPct: Math.max(Math.max(0, varVal * 100), cvarVal * 100)
      };
    };
    const t95 = calcTail(0.05);
    const t99 = calcTail(0.01);

    // Annualized one-way turnover (%) = (0.5 * sum(|Notional|) / avgEquity) * (annDays / T) * 100
    const annualTurnoverPct = T > 0 && avgEq > 0
      ? ((0.5 * totalTradedNotional) / avgEq) * (annDays / T) * 100
      : 0;

    return {
      cagrPct,
      benchCagrPct,
      sharpeExcess,
      sharpeZeroRf,
      sortino,
      calmar,
      maxDD,
      annVolPct,
      var95Pct: t95.varPct,
      cvar95Pct: t95.cvarPct,
      var99Pct: t99.varPct,
      cvar99Pct: t99.cvarPct,
      skewness: exMom.skew,
      excessKurtosis: exMom.kurtosis - 3,
      annualTurnoverPct
    };
  }

  function computeCrisisBreakdown(series) {
    const out = [];
    for (const w of CRISIS_WINDOWS) {
      const sub = series.filter(p => p.day >= w.start && p.day <= w.end);
      if (sub.length < 15) continue;
      const stratRet = (sub[sub.length - 1].equity / sub[0].equity - 1) * 100;
      const benchRet = (sub[sub.length - 1].benchEq / sub[0].benchEq - 1) * 100;
      let hi = sub[0].equity, dd = 0;
      for (const p of sub) {
        hi = Math.max(hi, p.equity);
        dd = Math.min(dd, 100 * (p.equity / hi - 1));
      }
      out.push({
        id: w.id,
        label: w.label,
        start: sub[0].day,
        end: sub[sub.length - 1].day,
        bars: sub.length,
        stratRetPct: stratRet,
        benchRetPct: benchRet,
        excessPct: stratRet - benchRet,
        maxDDPct: dd
      });
    }
    return out;
  }

  function buildAssumptionsDisclosure(cfg, dataset, rfAligned, risk, annDays, warmupBars, evalBars, portfolioCurrency = 'USD', fxAligned = null) {
    const hasIndividualStocks = (cfg.symbols || []).some(s => {
      const sec = getSector(s);
      return sec !== 'Broad Equity' && sec !== 'Gold' && sec !== 'Bond' && sec !== 'Long Bond' && sec !== 'Short Bond' && sec !== 'Cash/T-Bill' && sec !== 'Crypto' && !/^XL[A-Z]$/.test(s);
    });
    const fxPairs = fxAligned ? Object.keys(fxAligned.pairSummary || {}) : [];
    const fxText = fxPairs.length
      ? `Portföy para birimi ${portfolioCurrency}; tarihsel günlük kurlar (${fxPairs.join(', ')}) işlem gününe göre uygulanır (USDT=1 USD varsayılmaz, varlık getirisi ve kur etkisi ayrı raporlanır).`
      : `Portföy para birimi ${portfolioCurrency}; tüm varlıklar aynı para birimindedir (doğrudan farklı kur toplama yok).`;
    return {
      engineVersion: ENGINE_VERSION,
      executionModel: 'Sinyaller yalnızca düzeltilmiş sinyal fiyatından (signalPrice = adjClose) gün i kapanışında (available_at ≤ karar zamanı) hesaplanır; emirler ayrılmış işlem fiyatından (execOpen, T+1 açılış) uygulanır.',
      totalReturnModel: dataset.dividendMode === 'total_return_adj'
        ? 'Yahoo Finance temettü+bölünme düzeltmeli (adjOpen/adjClose) toplam getiri serisi; nakit temettü ikinci kez eklenmez.'
        : `Ham fiyat + açık kurumsal işlem (${dataset.dividendMode}); sinyaller bölünme/temettü düzeltmeli seriden hesaplanır.`,
      benchmarkParity: `Kıyas (benchmark) strateji ile birebir aynı toplam getiri metodolojisi ve ${portfolioCurrency} para birimiyle hesaplanır.`,
      currencyModel: fxText,
      riskFreeModel: rfAligned.verified
        ? `FRED 3 Aylık ABD Hazine Bonosu (DGS3MO, point-in-time) günlük efektif faizi; yıllıklandırma = ${annDays} gün (ort. %${rfAligned.avgAnnualPct.toFixed(2)}).`
        : `Kısmi/sabit risksiz oran (ort. %${rfAligned.avgAnnualPct.toFixed(2)}), yıllıklandırma = ${annDays} gün.`,
      costModel: `Sabit komisyon \$${Number(cfg.feeFlat || 0).toFixed(2)} + oransal komisyon %${Number(cfg.feePct ?? risk.feePct ?? 0).toFixed(2)} + yarım spread ${(risk.spreadBps / 2).toFixed(1)} bps (tam ${Number(risk.spreadBps).toFixed(1)} bps/pip) + kayma %${Number(cfg.slipPct || 0).toFixed(2)}${risk.impactCoeff > 0 ? ` + karekök piyasa etkisi (k=${risk.impactCoeff})` : ''}.`,
      warmupSeparation: `${warmupBars} gün gösterge ısınması, ${evalBars} gün bağımsız değerlendirme penceresinden ayrıldı.`,
      survivorshipWarning: hasIndividualStocks
        ? 'DİKKAT (Survivorship Bias): Bireysel hisse havuzu bugünkü hayatta kalan şirketlerden seçilmiştir; borsadan çıkarılmış/iflas etmiş hisseler ücretsiz veri kaynağında yer almadığından tarihsel getiri yukarı yanlı olabilir.'
        : 'ETF/Endeks havuzunda bireysel hisse hayatta kalma yanlılığı daha düşüktür; ancak kapanmış ETF’ler veri setinde yer almaz.'
    };
  }

  function parseRangeYears(range) {
    const m = String(range || '').match(/^(\d+)y$/i);
    return m ? Number(m[1]) : null;
  }

  // --- 6. Statistical Validation & Overfitting Suite (DSR, PSR, PBO/CSCV, 3-Way Split, Walk-Forward, Sensitivity) ---

  // Probabilistic Sharpe Ratio & Deflated Sharpe Ratio (Bailey & López de Prado, 2014)
  function computeDeflatedSharpe(dailyExcess, annDays, trialCount = 1, trialSharpeVariance = null) {
    const T = dailyExcess.length;
    const M = Math.max(1, Math.round(trialCount || 1));
    if (T < 10) {
      return {
        trials: M,
        observedSharpeAnn: 0,
        expectedMaxSharpeAnn: 0,
        psr: 0.5,
        dsr: 0.5,
        bonferroniPValue: 1,
        significantAt95: false
      };
    }
    const m = moments(dailyExcess);
    const srDaily = m.std > 1e-12 ? m.mean / m.std : 0;
    const srAnn = srDaily * Math.sqrt(annDays);

    // Non-normal standard error denominator (Bailey & López de Prado 2014, Eq. 2)
    const denomSq = Math.max(1e-6, 1 - m.skew * srDaily + ((m.kurtosis - 1) / 4) * srDaily * srDaily);
    const psrZ = (srDaily * Math.sqrt(T - 1)) / Math.sqrt(denomSq);
    const psr = normCdf(psrZ);

    // Expected maximum daily Sharpe across M independent trials under null H0: E[SR]=0
    let sr0Daily = 0;
    if (M > 1) {
      const varSrDaily = Number.isFinite(trialSharpeVariance) && trialSharpeVariance > 0
        ? trialSharpeVariance
        : (1 / Math.max(1, T - 1));
      const z1 = normInv(1 - 1 / M);
      const z2 = normInv(1 - 1 / (M * Math.E));
      sr0Daily = Math.sqrt(varSrDaily) * ((1 - EULER_MASCHERONI) * z1 + EULER_MASCHERONI * z2);
    }
    const dsrZ = ((srDaily - sr0Daily) * Math.sqrt(T - 1)) / Math.sqrt(denomSq);
    const dsr = normCdf(dsrZ);
    const rawP = Math.max(0, 1 - psr);
    const bonferroniPValue = Math.min(1, rawP * M);

    return {
      trials: M,
      sampleBars: T,
      observedSharpeAnn: srAnn,
      expectedMaxSharpeAnn: sr0Daily * Math.sqrt(annDays),
      psr,
      dsr,
      bonferroniPValue,
      significantAt95: dsr >= 0.95
    };
  }

  // Generate combinations C(n, k) deterministically
  function combinations(n, k) {
    const out = [];
    const cur = [];
    function rec(start) {
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (let i = start; i <= n - (k - cur.length); i++) {
        cur.push(i);
        rec(i + 1);
        cur.pop();
      }
    }
    rec(0);
    return out;
  }

  // Probability of Backtest Overfitting via CSCV (Bailey, Borwein, López de Prado, Zhu 2015)
  // matrix: array of N strategies, each an array of T daily excess returns (STRICTLY Train+Val only, NO Test data!)
  function computePBOFromMatrix(strategyExcessMatrix, numBlocks = 8) {
    const N = strategyExcessMatrix.length;
    if (N < 2) return { pbo: null, medianLogit: null, combinationsCount: 0, note: 'PBO için en az 2 varyant gerekir.' };
    const T = Math.min(...strategyExcessMatrix.map(r => r.length));
    const S = numBlocks % 2 === 0 ? numBlocks : numBlocks - 1;
    const blockSize = Math.floor(T / S);
    if (blockSize < 15) {
      return { pbo: null, medianLogit: null, combinationsCount: 0, note: `CSCV blok boyutu yetersiz (${blockSize} gün/blok).` };
    }
    const usedT = blockSize * S;

    // Precompute block sum and sum-of-squares for fast exact Sharpe per block combination
    const blockSums = Array.from({ length: N }, () => new Array(S));
    const blockSqSums = Array.from({ length: N }, () => new Array(S));
    for (let sIdx = 0; sIdx < N; sIdx++) {
      const arr = strategyExcessMatrix[sIdx];
      for (let b = 0; b < S; b++) {
        let sum = 0, sq = 0;
        const start = b * blockSize;
        for (let k = start; k < start + blockSize; k++) {
          const v = arr[k];
          sum += v;
          sq += v * v;
        }
        blockSums[sIdx][b] = sum;
        blockSqSums[sIdx][b] = sq;
      }
    }

    const half = S / 2;
    const combos = combinations(S, half);
    const halfLen = half * blockSize;

    const sharpeOfBlocks = (sIdx, blocks) => {
      let sum = 0, sq = 0;
      for (let j = 0; j < blocks.length; j++) {
        sum += blockSums[sIdx][blocks[j]];
        sq += blockSqSums[sIdx][blocks[j]];
      }
      const m = sum / halfLen;
      const v = (sq - halfLen * m * m) / Math.max(1, halfLen - 1);
      return v > 1e-14 ? m / Math.sqrt(v) : 0;
    };

    const logits = [];
    let overfitCount = 0;
    const allIdx = Array.from({ length: S }, (_, i) => i);

    for (const isBlocks of combos) {
      const isSet = new Set(isBlocks);
      const oosBlocks = allIdx.filter(b => !isSet.has(b));

      let bestN = 0, bestIS = -Infinity;
      const oosScores = new Array(N);
      for (let nIdx = 0; nIdx < N; nIdx++) {
        const isSr = sharpeOfBlocks(nIdx, isBlocks);
        if (isSr > bestIS) { bestIS = isSr; bestN = nIdx; }
        oosScores[nIdx] = sharpeOfBlocks(nIdx, oosBlocks);
      }

      const chosenOOS = oosScores[bestN];
      // Rank of chosen strategy in OOS (1 = worst, N = best)
      let worse = 0, equal = 0;
      for (let nIdx = 0; nIdx < N; nIdx++) {
        if (oosScores[nIdx] < chosenOOS) worse++;
        else if (oosScores[nIdx] === chosenOOS) equal++;
      }
      const rank = worse + (equal + 1) / 2;
      const omega = Math.max(1e-6, Math.min(1 - 1e-6, rank / (N + 1)));
      const logit = Math.log(omega / (1 - omega));
      logits.push(logit);
      if (logit <= 0) overfitCount++;
    }

    logits.sort((a, b) => a - b);
    const mid = Math.floor(logits.length / 2);
    const medianLogit = logits.length % 2 ? logits[mid] : (logits[mid - 1] + logits[mid]) / 2;

    return {
      pbo: overfitCount / combos.length,
      medianLogit,
      combinationsCount: combos.length,
      strategiesEvaluated: N,
      blocks: S,
      blockSize,
      usedBars: usedT
    };
  }

  // Build local parameter perturbation grid (strictly for sensitivity & CSCV PBO on Train+Val ONLY!)
  function buildPerturbationConfigs(cfg) {
    const variants = [{ label: 'Baz', cfg: { ...cfg } }];
    const rt = cfg.ruleType || 'momentum';
    const add = (label, patch) => variants.push({ label, cfg: { ...cfg, ...patch } });

    const sma0 = Math.round(Number(cfg.smaDays) || 0);
    if (sma0 >= 20 && rt !== 'equal_hold') {
      add(`SMA ${Math.round(sma0 * 0.85)}g (-%15)`, { smaDays: Math.max(10, Math.round(sma0 * 0.85)) });
      add(`SMA ${Math.min(250, Math.round(sma0 * 1.15))}g (+%15)`, { smaDays: Math.min(250, Math.round(sma0 * 1.15)) });
    }
    if (rt === 'momentum' || rt === 'vol_momentum' || rt === 'orkestra' || rt === 'sma_trend') {
      const m0 = Math.round(Number(cfg.momDays) || 63);
      for (const mult of [0.7, 0.85, 1.15, 1.3]) {
        const m1 = Math.max(10, Math.min(126, Math.round(m0 * mult)));
        if (m1 !== m0) add(`Mom ${m1}g (${mult < 1 ? '-' : '+'}${Math.round(Math.abs(mult - 1) * 100)}%)`, { momDays: m1 });
      }
    } else if (rt === 'breakout') {
      const b0 = Math.round(Number(cfg.breakoutDays) || 20);
      const e0 = Math.round(Number(cfg.exitDays) || 10);
      for (const mult of [0.75, 0.85, 1.15, 1.3]) {
        const b1 = Math.max(6, Math.min(110, Math.round(b0 * mult)));
        const e1 = Math.max(3, Math.min(70, Math.round(e0 * mult)));
        if (b1 !== b0) add(`Kırılım ${b1}/${e1}`, { breakoutDays: b1, exitDays: e1 });
      }
    } else if (rt === 'swing' || rt === 'mean_rev') {
      const d0 = Number(cfg.dipPct) || 2.5;
      const h0 = Math.round(Number(cfg.holdDays) || 8);
      for (const mult of [0.8, 0.9, 1.1, 1.25]) {
        add(`Dip ${(d0 * mult).toFixed(2)}`, { dipPct: Number((d0 * mult).toFixed(2)) });
      }
      if (h0 >= 3) {
        add(`Tutma ${Math.max(2, h0 - 2)}g`, { holdDays: Math.max(2, h0 - 2) });
        add(`Tutma ${Math.min(50, h0 + 2)}g`, { holdDays: Math.min(50, h0 + 2) });
      }
    } else if (rt === 'equal_hold') {
      for (const rb of ['daily', 'weekly', 'monthly']) {
        if (rb !== cfg.rebalance) add(`Dengeleme: ${rb}`, { rebalance: rb });
      }
    }
    return variants;
  }

  // Strictly slice dataset to [0 .. endIdxExclusive) to GUARANTEE Independent Test data cannot leak
  function sliceDatasetPrefix(dataset, endIdxExclusive) {
    const cut = Math.min(dataset.days.length, endIdxExclusive);
    const signalPrice = {}, execOpen = {}, markClose = {}, open = {}, close = {};
    const volume = {}, dollarVol = {}, div = {}, split = {}, timestamp = {}, availableAt = {};
    for (const s of dataset.symbols) {
      signalPrice[s] = (dataset.signalPrice || dataset.close)[s].slice(0, cut);
      execOpen[s] = (dataset.execOpen || dataset.open)[s].slice(0, cut);
      markClose[s] = (dataset.markClose || dataset.close)[s].slice(0, cut);
      open[s] = execOpen[s];
      close[s] = markClose[s];
      volume[s] = dataset.volume[s].slice(0, cut);
      dollarVol[s] = dataset.dollarVol[s].slice(0, cut);
      div[s] = dataset.div[s].slice(0, cut);
      split[s] = dataset.split[s].slice(0, cut);
      if (dataset.timestamp?.[s]) timestamp[s] = dataset.timestamp[s].slice(0, cut);
      if (dataset.availableAt?.[s]) availableAt[s] = dataset.availableAt[s].slice(0, cut);
    }
    return {
      ...dataset,
      days: dataset.days.slice(0, cut),
      signalPrice,
      execOpen,
      markClose,
      open,
      close,
      volume,
      dollarVol,
      div,
      split,
      timestamp,
      availableAt,
      decisionTs: dataset.decisionTs ? dataset.decisionTs.slice(0, cut) : null,
      calendarGaps: dataset.calendarGaps.slice(0, cut),
      staleHalted: dataset.staleHalted.slice(0, cut)
    };
  }

  function sliceRfPrefix(rfAligned, endIdxExclusive) {
    const cut = Math.min(rfAligned.dailyRates.length, endIdxExclusive);
    const annualRates = rfAligned.annualRates.slice(0, cut);
    return {
      ...rfAligned,
      annualRates,
      dailyRates: rfAligned.dailyRates.slice(0, cut),
      avgAnnualPct: mean(annualRates) * 100
    };
  }

  // Full Statistical Validation Suite (3-way split, Walk-Forward, DSR, PBO, Parameter Sensitivity)
  function runValidationSuite(cfg, dataset, rfInput, options = {}) {
    const market = cfg.market === 'crypto' ? 'crypto' : 'us';
    const annDays = TRADING_DAYS[market];
    const rfAligned = rfInput && rfInput.dailyRates && rfInput.dailyRates.length === dataset.days.length
      ? rfInput
      : alignRiskFree(dataset.days, rfInput, annDays, options.fallbackRfAnnualPct ?? null, dataset.decisionTs || null);

    // 1. Full evaluation run
    const fullSim = runBacktest(cfg, dataset, rfAligned, options);
    const evalStart = fullSim.warmupBars;
    const totalEval = fullSim.evalBars;
    const evalEnd = evalStart + totalEval;

    // 2. Chronological 3-Way Split (50% Train / 25% Validation / 25% Independent Sealed Test)
    const trainLen = Math.floor(totalEval * 0.50);
    const valLen = Math.floor(totalEval * 0.25);

    const trainStart = evalStart;
    const valStart = trainStart + trainLen;
    const testStart = valStart + valLen;

    const runSlice = (label, sIdx, eIdx) => {
      if (eIdx - sIdx < 15) return { label, bars: eIdx - sIdx, skipped: true };
      const sim = runBacktest(cfg, dataset, rfAligned, {
        ...options,
        evalStartIndex: sIdx,
        evalEndIndex: eIdx,
        minEvalBars: 10
      });
      return {
        label,
        startDay: sim.startDay,
        endDay: sim.endDay,
        bars: sim.evalBars,
        totalPct: sim.totalPct,
        benchPct: sim.benchPct,
        cagrPct: sim.cagrPct,
        sharpe: sim.sharpe,
        maxDD: sim.maxDD,
        var95Pct: sim.var95Pct,
        cvar95Pct: sim.cvar95Pct,
        turnoverPct: sim.annualTurnoverPct
      };
    };

    const splits = {
      train: runSlice('Geliştirme (Train %50)', trainStart, valStart),
      validation: runSlice('Doğrulama (Validation %25)', valStart, testStart),
      test: runSlice('Bağımsız Test (Holdout %25)', testStart, evalEnd),
      leakageGuard: {
        trainEndDay: dataset.days[valStart - 1],
        valStartDay: dataset.days[valStart],
        valEndDay: dataset.days[testStart - 1],
        testStartDay: dataset.days[testStart],
        testExcludedFromTuning: true
      }
    };

    // 3. Walk-Forward Analysis (5 sequential non-overlapping OOS folds)
    const numFolds = Math.max(3, Math.min(6, Math.round(options.walkForwardFolds || 5)));
    const foldSize = Math.floor(totalEval / numFolds);
    const walkForwardFolds = [];
    if (foldSize >= 20) {
      for (let f = 0; f < numFolds; f++) {
        const fStart = evalStart + f * foldSize;
        const fEnd = f === numFolds - 1 ? evalEnd : fStart + foldSize;
        const fSim = runBacktest(cfg, dataset, rfAligned, {
          ...options,
          evalStartIndex: fStart,
          evalEndIndex: fEnd,
          minEvalBars: 15
        });
        walkForwardFolds.push({
          fold: f + 1,
          startDay: fSim.startDay,
          endDay: fSim.endDay,
          bars: fSim.evalBars,
          totalPct: fSim.totalPct,
          benchPct: fSim.benchPct,
          sharpe: fSim.sharpe,
          maxDD: fSim.maxDD
        });
      }
    }
    const wfSharpes = walkForwardFolds.map(f => f.sharpe);
    const walkForward = {
      folds: walkForwardFolds,
      meanSharpe: wfSharpes.length ? mean(wfSharpes) : null,
      minSharpe: wfSharpes.length ? Math.min(...wfSharpes) : null,
      positiveFoldsPct: wfSharpes.length ? (100 * wfSharpes.filter(v => v > 0).length) / wfSharpes.length : null
    };

    // 4. ZERO-LEAKAGE Parameter Sensitivity & PBO (CSCV)
    const trainValDataset = sliceDatasetPrefix(dataset, testStart);
    const trainValRf = sliceRfPrefix(rfAligned, testStart);
    const variants = buildPerturbationConfigs(cfg);

    const sensitivityRows = [];
    const pboMatrix = [];
    const variantDailySharpes = [];
    const maxVariantWarmup = Math.max(...variants.map(v => computeRequiredWarmup(v.cfg, normalizeRisk(v.cfg))));
    const commonTvStart = Math.max(evalStart, maxVariantWarmup);

    if (testStart - commonTvStart >= 40) {
      for (const v of variants) {
        try {
          const vSim = runBacktest(v.cfg, trainValDataset, trainValRf, {
            ...options,
            fxAligned: undefined,
            evalStartIndex: commonTvStart,
            evalEndIndex: testStart,
            minEvalBars: 20
          });
          sensitivityRows.push({
            label: v.label,
            sharpe: vSim.sharpe,
            totalPct: vSim.totalPct,
            maxDD: vSim.maxDD
          });
          pboMatrix.push(vSim.dailyExcess);
          const mEx = moments(vSim.dailyExcess);
          variantDailySharpes.push(mEx.std > 1e-12 ? mEx.mean / mEx.std : 0);
        } catch (_) {
          // Skip variant if its extended lookback exceeds available train+val warmup
        }
      }
    }

    const baseSensSharpe = sensitivityRows[0]?.sharpe ?? fullSim.sharpe;
    const sensSharpes = sensitivityRows.map(r => r.sharpe);
    const sensStd = sensSharpes.length >= 2 ? stdev(sensSharpes) : 0;
    const sensSpread = sensSharpes.length >= 2 ? Math.max(...sensSharpes) - Math.min(...sensSharpes) : 0;
    const fragility = sensSpread > 0.6 || sensStd > 0.25 ? 'Kırılgan' : (sensSpread > 0.3 || sensStd > 0.12 ? 'Orta' : 'Sağlam');

    const sensitivity = {
      evaluatedOn: `Train+Val (${dataset.days[commonTvStart] || '—'} → ${dataset.days[testStart - 1] || '—'}; Test hariç)`,
      variantsCount: sensitivityRows.length,
      baseSharpe: baseSensSharpe,
      minSharpe: sensSharpes.length ? Math.min(...sensSharpes) : null,
      maxSharpe: sensSharpes.length ? Math.max(...sensSharpes) : null,
      meanSharpe: sensSharpes.length ? mean(sensSharpes) : null,
      stdSharpe: sensStd,
      fragility,
      rows: sensitivityRows
    };

    const pbo = pboMatrix.length >= 2
      ? computePBOFromMatrix(pboMatrix, options.cscvBlocks || 8)
      : { pbo: null, medianLogit: null, combinationsCount: 0, note: 'PBO için yeterli Train+Val verisi veya varyant yok.' };

    // 5. Deflated Sharpe Ratio (DSR) & Multiple-Testing Bias Adjustment
    const effectiveTrials = Math.max(1, Math.round(options.trialCount || 1), sensitivityRows.length);
    const trialSrVar = variantDailySharpes.length >= 2 ? variance(variantDailySharpes) : null;
    const dsr = computeDeflatedSharpe(fullSim.dailyExcess, annDays, effectiveTrials, trialSrVar);

    return {
      full: fullSim,
      splits,
      walkForward,
      sensitivity,
      pbo,
      dsr
    };
  }

  // --- 6b. Multi-Strategy Currency-Normalized Portfolio Combiner (NEVER sums different currencies directly!) ---
  function combinePortfoliosInCurrency(results, targetCurrency, fxInput, rfInput = null) {
    if (!Array.isArray(results) || !results.length) {
      throw new FinancialEngineError('EMPTY_PORTFOLIO', 'Birleştirilecek strateji bulunamadı.');
    }
    const base = String(targetCurrency || 'USD').toUpperCase();
    const maps = results.map(r => new Map(r.series.map(p => [p.day, p])));
    const commonDays = results[0].series.map(p => p.day).filter(d => maps.every(m => m.has(d)));
    if (commonDays.length < 5) {
      throw new FinancialEngineError('INSUFFICIENT_COMMON_DAYS', 'Stratejilerin ortak tarih aralığı çok kısa.');
    }
    const stratCcys = results.map(r => String(r.portfolioCurrency || (r.cfg?.market === 'crypto' ? 'USDT' : 'USD')).toUpperCase());
    const fx = buildFxRates(commonDays, fxInput, stratCcys, base);

    // Convert initial capital at day 0 historical rate & daily equity at day i historical rate
    let totalCapBase = 0;
    results.forEach((r, idx) => {
      const p0 = maps[idx].get(commonDays[0]);
      totalCapBase += p0.equity * fx.ratesClose[stratCcys[idx]][0];
    });

    let hi = totalCapBase;
    let maxDD = 0;
    let prevEq = totalCapBase;
    let prevWeights = results.map((r, idx) => (maps[idx].get(commonDays[0]).equity * fx.ratesClose[stratCcys[idx]][0]) / Math.max(1e-9, totalCapBase));
    let cumLocal = 1;
    let cumFx = 1;

    const combSeries = commonDays.map((day, i) => {
      let eq = 0, bEq = 0;
      const heldParts = [];
      const vals = [];
      results.forEach((r, idx) => {
        const p = maps[idx].get(day);
        const rate = fx.ratesClose[stratCcys[idx]][i];
        const v = p.equity * rate;
        eq += v;
        bEq += p.benchEq * rate;
        vals.push(v);
        heldParts.push(`${(r.cfg?.name || 'Strateji').slice(0, 10)}:${p.held}`);
      });
      if (i > 0 && prevEq > 0) {
        const dayTot = eq / prevEq - 1;
        let dayFx = 0;
        for (let idx = 0; idx < results.length; idx++) {
          const rPrev = fx.ratesClose[stratCcys[idx]][i - 1];
          const rCur = fx.ratesClose[stratCcys[idx]][i];
          if (rPrev > 0) dayFx += prevWeights[idx] * (rCur / rPrev - 1);
        }
        const fxFac = Math.max(1e-6, 1 + dayFx);
        cumFx *= fxFac;
        cumLocal *= (1 + dayTot) / fxFac;
      }
      prevEq = eq;
      prevWeights = eq > 0 ? vals.map(v => v / eq) : vals.map(() => 0);

      hi = Math.max(hi, eq);
      const ddPct = 100 * (eq / hi - 1);
      maxDD = Math.min(maxDD, ddPct);
      return {
        day,
        equity: eq,
        retPct: (eq / totalCapBase - 1) * 100,
        localRetPct: (cumLocal - 1) * 100,
        fxRetPct: (cumFx - 1) * 100,
        benchEq: bEq,
        benchPct: (bEq / totalCapBase - 1) * 100,
        ddPct,
        held: heldParts.join(' · ')
      };
    });

    const combRets = [];
    const combExcess = [];
    const rfAligned = rfInput ? alignRiskFree(commonDays, rfInput, 252) : null;
    for (let k = 1; k < combSeries.length; k++) {
      const r = combSeries[k].equity / combSeries[k - 1].equity - 1;
      combRets.push(r);
      combExcess.push(rfAligned ? (r - rfAligned.dailyRates[k]) : r);
    }
    const m = computeMetricsFromReturns(combRets, combExcess, combSeries, 252, totalCapBase);
    const last = combSeries[combSeries.length - 1];
    const allQ = [
      ...results.flatMap(r => Object.values(r.dataQuality?.perSymbol || {})),
      ...(fx.qualityReports || []),
      ...(rfAligned?.quality ? [rfAligned.quality] : [])
    ];
    const dataQuality = mergeQualityReports(allQ);

    return {
      cfg: { name: `Birleşik Portföy (${results.length} strateji)`, market: base === 'USDT' ? 'crypto' : 'us', portfolioCurrency: base, color: '#65e4bf' },
      portfolioCurrency: base,
      bench: `Ağırlıklı Kıyas (${base})`,
      series: combSeries,
      capital: totalCapBase,
      endEquity: last.equity,
      totalPct: last.retPct,
      localReturnPct: (cumLocal - 1) * 100,
      fxReturnPct: (cumFx - 1) * 100,
      fxContributionPct: last.retPct - (cumLocal - 1) * 100,
      fxSummary: fx.pairSummary,
      benchPct: last.benchPct,
      sharpe: m.sharpeExcess,
      var95Pct: m.var95Pct,
      cvar95Pct: m.cvar95Pct,
      maxDD,
      dataQuality,
      reliable: dataQuality.reliable
    };
  }

  // --- 7. Legacy BM-052 Simulator (Strictly for Before-vs-After Comparison & Audit) ---
  function simulateLegacyBM052(cfg, rawBarMap) {
    const syms = Object.keys(rawBarMap);
    const dayMaps = {};
    for (const s of syms) {
      const bars = Array.isArray(rawBarMap[s]) ? rawBarMap[s] : (rawBarMap[s]?.bars || []);
      dayMaps[s] = new Map(bars.map(b => [String(b.day).slice(0, 10), Number(b.close)]));
    }
    const days = [...dayMaps[syms[0]].keys()].filter(d => syms.every(s => dayMaps[s].has(d))).sort();
    const closes = {};
    for (const s of syms) closes[s] = days.map(d => dayMaps[s].get(d));

    const n = days.length;
    const pool = cfg.symbols.filter(s => closes[s]);
    const bench = closes[cfg.benchmark] ? cfg.benchmark : pool[0];
    const safe = cfg.safeSymbol && closes[cfg.safeSymbol] ? cfg.safeSymbol : '';
    const smaD = Math.max(0, Math.min(250, Number(cfg.smaDays) || 0));
    const momD = Math.max(5, Math.min(252, Number(cfg.momDays) || 63));
    const boD = Math.max(5, Math.min(120, Number(cfg.breakoutDays) || 20));
    const frac = Math.max(0.1, Math.min(1, (Number(cfg.fraction) || 100) / 100));
    const feeFlat = Math.max(0, Number(cfg.feeFlat) || 0);
    const slip = Math.max(0, Number(cfg.slipPct) || 0) / 100;
    const cap0 = Math.max(20, Number(cfg.capital) || 1000);

    const warmup = Math.min(Math.max(20, smaD, momD, boD + 1), Math.max(5, n - 15));
    const tail = (s, i, len) => closes[s].slice(Math.max(0, i + 1 - len), i + 1);
    const upSma = (s, i, len = smaD) => !len || closes[s][i] > mean(tail(s, i, Math.min(len, i + 1)));
    const ret = (s, i, len) => closes[s][i] / closes[s][Math.max(0, i - len)] - 1;
    const momScore = (s, i) => {
      const ws = [Math.max(10, Math.round(momD * 0.5)), momD, Math.min(i, Math.round(momD * 2))];
      return mean(ws.map(w => ret(s, i, Math.min(w, i))));
    };
    const isNewPeriod = (i) => {
      if (cfg.rebalance === 'daily') return true;
      if (i <= warmup) return true;
      if (cfg.rebalance === 'monthly') return days[i].slice(0, 7) !== days[i - 1].slice(0, 7);
      return dayDiffCalendar(days[i - 1], days[i]) > 4;
    };

    let cash = cap0, invested = 0, held = '', orders = 0, totalFee = 0, high = cap0, maxDD = 0, nextTarget = '';
    let equalWeights = null;
    const eqSeries = [];
    for (let i = warmup; i < n; i++) {
      if (i > warmup) {
        if (held === '__BASKET__' && equalWeights) {
          let tot = 0;
          for (const s of pool) { equalWeights[s] *= closes[s][i] / closes[s][i - 1]; tot += equalWeights[s]; }
          invested = tot;
        } else if (held) {
          invested *= closes[held][i] / closes[held][i - 1];
        }
        const want = nextTarget;
        if (want === '__BASKET__') {
          if (held !== '__BASKET__' || isNewPeriod(i)) {
            const totalEq = cash + invested;
            const targetInv = totalEq * frac;
            const per = targetInv / pool.length;
            const cost = (held !== '__BASKET__' ? pool.length : 1) * (feeFlat + per * slip);
            if (targetInv - cost >= 20) {
              totalFee += cost;
              orders += held !== '__BASKET__' ? pool.length : 1;
              const netInv = targetInv - cost;
              equalWeights = {};
              for (const s of pool) equalWeights[s] = netInv / pool.length;
              invested = netInv;
              cash = Math.max(0, totalEq - targetInv);
              held = '__BASKET__';
            }
          }
        } else if (want !== held) {
          if (held) {
            const cost = feeFlat + invested * slip;
            cash += Math.max(0, invested - cost);
            totalFee += cost;
            orders++;
            held = '';
            invested = 0;
            equalWeights = null;
          }
          if (want) {
            const budget = cash * frac;
            const net = (budget - feeFlat) / (1 + slip);
            if (net >= 20) {
              invested = net;
              totalFee += budget - net;
              cash -= budget;
              orders++;
              held = want;
            }
          }
        }
      }
      const eq = cash + invested;
      high = Math.max(high, eq);
      maxDD = Math.min(maxDD, 100 * (eq / high - 1));
      eqSeries.push(eq);

      if (isNewPeriod(i)) {
        if (cfg.ruleType === 'equal_hold') nextTarget = '__BASKET__';
        else {
          const safeScore = safe ? momScore(safe, i) : 0;
          const cands = pool.filter(s => upSma(s, i, smaD) && momScore(s, i) > safeScore);
          let best = safe, hi = -Infinity;
          for (const s of cands) { const v = momScore(s, i); if (v > hi) { hi = v; best = s; } }
          nextTarget = best;
        }
      }
    }

    const dailyRets = [];
    for (let k = 1; k < eqSeries.length; k++) dailyRets.push(eqSeries[k] / eqSeries[k - 1] - 1);
    const ann = cfg.market === 'crypto' ? 365 : 252;
    const sd = stdev(dailyRets);
    const sharpe = sd > 0 ? (mean(dailyRets) / sd) * Math.sqrt(ann) : 0;
    const endEq = eqSeries[eqSeries.length - 1];
    const benchPct = (closes[bench][n - 1] / closes[bench][warmup] - 1) * 100;
    return {
      endEquity: endEq,
      totalPct: (endEq / cap0 - 1) * 100,
      benchPct,
      maxDD,
      sharpe,
      orders,
      totalFee,
      warmupBars: warmup,
      evalBars: eqSeries.length
    };
  }

  return {
    ENGINE_VERSION,
    TRADING_DAYS,
    SUPPORTED_CURRENCIES,
    STANDARD_RECORD_FIELDS,
    SECTOR_MAP,
    CRISIS_WINDOWS,
    DEFAULT_RISK,
    PLATFORM_FEES,
    FinancialEngineError,
    mean,
    variance,
    stdev,
    moments,
    normCdf,
    normInv,
    pearsonCorr,
    getSector,
    inferCurrency,
    normalizeRisk,
    validateFinancialSeries,
    mergeQualityReports,
    alignRiskFree,
    buildFxRates,
    alignDataset,
    computeRequiredWarmup,
    applyRiskControls,
    runBacktest,
    computeMetricsFromReturns,
    computeCrisisBreakdown,
    computeDeflatedSharpe,
    computePBOFromMatrix,
    runValidationSuite,
    combinePortfoliosInCurrency,
    simulateLegacyBM052
  };
});
