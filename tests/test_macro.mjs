// BM-057: Deterministic Unit Tests for Expanded FRED Macro Analytics & ALFRED Vintage Guard (macro.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const macro = require('../macro.js');

const REQUIRED_12 = [
  'CPIAUCSL', 'CPILFESL', 'UNRATE', 'FEDFUNDS',
  'DGS3MO', 'DGS10', 'T10Y2Y', 'T10Y3M',
  'VIXCLS', 'DTWEXBGS', 'BAMLH0A0HYM2', 'NFCI'
];

test('1. FRED_CATALOG contains all 12 verified series codes with license & revision metadata', () => {
  for (const id of REQUIRED_12) {
    const spec = macro.FRED_CATALOG[id];
    assert.ok(spec, `Missing FRED_CATALOG entry for ${id}`);
    assert.ok(typeof spec.license === 'string' && spec.license.length > 5, `${id} must document license terms`);
    assert.equal(typeof spec.revised, 'boolean');
    assert.equal(typeof spec.alfredRequired, 'boolean');
  }
  assert.equal(macro.FRED_CATALOG.BAMLH0A0HYM2.commercialOk, false, 'ICE BofA HY OAS requires pre-approval for commercial use');
  assert.equal(macro.FRED_CATALOG.CPIAUCSL.alfredRequired, true);
  assert.equal(macro.FRED_CATALOG.T10Y2Y.alfredRequired, false);
});

test('2. Local macro derivations compute exact YoY inflation, trend, rates, inversion, credit bps & USD trend', () => {
  // Build 18 consecutive monthly observations for CPI (+4% YoY accelerating) & Core CPI (+3% YoY)
  const months = [];
  for (let i = 0; i < 18; i++) {
    const y = 2025 + Math.floor(i / 12);
    const m = String((i % 12) + 1).padStart(2, '0');
    months.push(`${y}-${m}-01`);
  }
  const cpi = months.map((day, i) => ({ day, val: i < 12 ? 300 : (i === 17 ? 312 : 306 + (i - 12)) }));
  // Set exact month 5 (2025-06-01) = 300 and month 17 (2026-06-01) = 312 => exact +4.00% YoY!
  // Set month 2 (2025-03-01) = 300 and month 14 (2026-03-01) = 308 => +2.67% YoY => 3m delta = +1.33 pp (rising!)
  const core = months.map((day, i) => ({ day, val: i < 12 ? 300 : (i === 17 ? 309 : 306) }));
  const fedfunds = months.map((day, i) => ({ day, val: i >= 14 ? 4.5 : 5.25 })); // cut -0.75 over 6m

  // Build 120 daily points for spreads, credit, USD
  const days = [];
  let d = new Date('2026-01-02T12:00:00Z');
  for (let i = 0; i < 120; i++) {
    days.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const t10y2y = days.map(day => ({ day, val: -0.35 }));
  const t10y3m = days.map(day => ({ day, val: -0.50 }));
  const dgs3mo = days.map((day, i) => ({ day, val: 5.0 - i * 0.005 }));
  const dgs10 = days.map((day, i) => ({ day, val: 4.5 - i * 0.004 }));
  const hy = days.map((day, i) => ({ day, val: i >= 100 ? 4.20 : 3.50 })); // +70 bps widening
  const usd = days.map((day, i) => ({ day, val: 120 * (1 + 0.05 * (i / 119)) })); // +5% strengthening

  const derived = macro.computeDerivedIndicators({
    CPIAUCSL: cpi,
    CPILFESL: core,
    FEDFUNDS: fedfunds,
    DGS3MO: dgs3mo,
    DGS10: dgs10,
    T10Y2Y: t10y2y,
    T10Y3M: t10y3m,
    BAMLH0A0HYM2: hy,
    DTWEXBGS: usd
  });

  assert.equal(derived.annualInflation.headlineYoYPct, 4.0);
  assert.equal(derived.annualInflation.coreYoYPct, 3.0);
  assert.equal(derived.inflationTrend.direction, 'rising');
  assert.ok(derived.inflationTrend.headlineDelta3m > 1.0);
  assert.equal(derived.rateTrend.direction, 'cutting');
  assert.equal(derived.rateTrend.fedFundsChg6m, -0.75);
  assert.equal(derived.yieldCurveInversion.inverted, true);
  assert.equal(derived.yieldCurveInversion.bothInverted, true);
  assert.equal(derived.creditRiskChange.direction, 'widening');
  assert.equal(derived.creditRiskChange.chg1mBps, 70);
  assert.equal(derived.dollarTrend.direction, 'strengthening');
  assert.ok(derived.dollarTrend.chg3mPct > 2.0);
});

test('3. Backtest signal guard blocks unverified publication dates and revised non-ALFRED series, and enforces point-in-time alignment', () => {
  // Unverified publication date -> BLOCKED even for daily non-revised series
  const unv = macro.validateBacktestSignalEligibility('T10Y2Y', { publicationDateVerified: false, isAlfredVintage: false });
  assert.equal(unv.eligibleForBacktestSignal, false);

  // Revised series (CPIAUCSL) without ALFRED vintage -> BLOCKED even if publicationDateVerified is true
  const nonAlfred = macro.validateBacktestSignalEligibility('CPIAUCSL', { publicationDateVerified: true, isAlfredVintage: false });
  assert.equal(nonAlfred.eligibleForBacktestSignal, false);
  assert.throws(
    () => macro.alignMacroForBacktest('CPIAUCSL', [{ day: '2024-05-01', val: 313.175, available_at: '2024-06-12T12:30:00Z' }], [Date.parse('2024-06-15T21:00:00Z')], { publicationDateVerified: true, isAlfredVintage: false }),
    err => err.code === 'ALFRED_VINTAGE_REQUIRED'
  );

  // Revised series WITH ALFRED vintage + verified publication date -> ALLOWED & strictly point-in-time!
  const pts = [
    { day: '2024-04-01', val: 313.207, available_at: '2024-05-15T12:30:00.000Z' },
    { day: '2024-05-01', val: 313.225, available_at: '2024-06-12T12:30:00.000Z' }
  ];
  const decisions = [
    Date.parse('2024-06-10T21:00:00.000Z'), // BEFORE May CPI release -> MUST see April (313.207)!
    Date.parse('2024-06-12T21:00:00.000Z')  // AFTER May CPI release -> sees May ALFRED vintage (313.225)!
  ];
  const res = macro.alignMacroForBacktest('CPIAUCSL', pts, decisions, {
    source: 'alfred_vintage',
    isAlfredVintage: true,
    publicationDateVerified: true
  });
  assert.equal(res.eligibility.eligibleForBacktestSignal, true);
  assert.deepEqual(res.aligned, [313.207, 313.225], 'Point-in-time ALFRED alignment must prevent lookahead before release date');
});

test('4. BM-058 relative performance ratios: all 8 pairs, exact 20d/60d math, common-day alignment, missing-leg guard, contextual non-signal role', () => {
  const EXPECTED_PAIRS = [
    'QQQ / SPY', 'IWM / SPY', 'RSP / SPY', 'XLY / XLP',
    'HYG / LQD', 'SPY / TLT', 'GLD / SPY', 'ETH / BTC'
  ];
  assert.deepEqual(macro.RELATIVE_RATIO_SPECS.map(s => s.pair), EXPECTED_PAIRS);

  // Build 70 common daily dates (indices 0..69 -> last=69, 20d ago=49, 60d ago=9)
  const days = [];
  let d = new Date('2026-09-01T12:00:00Z');
  for (let i = 0; i < 70; i++) {
    days.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  const flat = (val) => days.map(day => ({ day, close: val }));
  // QQQ/SPY exact math: at idx 9 ratio = 1.00, at idx 49 ratio = 1.10, at idx 69 ratio = 1.21
  // => 20d change = (1.21 / 1.10 - 1) * 100 = +10.00%, 60d change = (1.21 / 1.00 - 1) * 100 = +21.00%
  const qqqSeries = days.map((day, i) => ({
    day,
    close: i === 69 ? 121 : (i >= 49 ? 110 : 100)
  }));
  // Add an extra non-matching day to QQQ only to verify common-day intersection ignores unmatched legs
  qqqSeries.push({ day: '2026-12-31', close: 999 });

  // ETH-USDT / BTC-USDT: declining ratio (idx 9 = 0.05, idx 49 = 0.04, idx 69 = 0.036 => 20d = -10.00%, 60d = -28.00%)
  const ethSeries = days.map((day, i) => ({
    day,
    close: i === 69 ? 3600 : (i >= 49 ? 4000 : 5000)
  }));
  const btcSeries = flat(100000);

  const rawMap = {
    QQQ: qqqSeries,
    SPY: flat(100),
    IWM: flat(200),
    RSP: flat(180),
    XLY: flat(220),
    XLP: flat(80),
    HYG: flat(78),
    LQD: flat(108),
    TLT: flat(90),
    // Intentionally omit GLD to verify missing-leg handling (must NOT zero-fill!)
    'ETH-USDT': ethSeries,
    'BTC-USDT': btcSeries
  };

  const out = macro.computeRelativeRatios(rawMap);
  assert.equal(out.directTradeSignal, false, 'Relative ratios must never be flagged as direct trade signals');
  assert.equal(out.signalRole, 'contextual_market_indicator');
  assert.match(out.disclaimer, /yardımcı göstergelerdir/i);
  assert.equal(out.totalCount, 8);
  assert.equal(out.availableCount, 7, 'Missing GLD must reduce availableCount to 7 instead of zero-filling');

  const qqqSpy = out.rows.find(r => r.id === 'QQQ_SPY');
  assert.equal(qqqSpy.available, true);
  assert.equal(qqqSpy.commonDays, 70, 'Unmatched extra day on QQQ must be excluded from common trading days');
  assert.equal(qqqSpy.ratio, 1.21);
  assert.equal(qqqSpy.chg20dPct, 10.0);
  assert.equal(qqqSpy.chg60dPct, 21.0);
  assert.equal(qqqSpy.direction, 'num_leading');
  assert.equal(qqqSpy.sparkline.length, 60);
  assert.equal(qqqSpy.directTradeSignal, false);

  const ethBtc = out.rows.find(r => r.id === 'ETH_BTC');
  assert.equal(ethBtc.available, true);
  assert.equal(ethBtc.ratio, 0.036);
  assert.equal(ethBtc.chg20dPct, -10.0);
  assert.equal(ethBtc.chg60dPct, -28.0);
  assert.equal(ethBtc.direction, 'den_leading');

  const gldSpy = out.rows.find(r => r.id === 'GLD_SPY');
  assert.equal(gldSpy.available, false);
  assert.equal(gldSpy.ratio, null);
  assert.equal(gldSpy.chg20dPct, null);
  assert.equal(gldSpy.chg60dPct, null);
  assert.equal(gldSpy.context, 'Veri yok');
});

