import test from 'node:test';
import assert from 'node:assert/strict';
import engine from '../engine.js';

// Deterministic PRNG (Mulberry32) so every test is 100% reproducible
function makeRng(seed = 42) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNormalRng(seed = 42) {
  const u = makeRng(seed);
  return () => {
    const u1 = Math.max(1e-12, u());
    const u2 = u();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

// Generate weekday calendar starting from startDate
function makeBusinessDays(count, startDate = '2018-01-02') {
  const out = [];
  const d = new Date(startDate + 'T12:00:00Z');
  while (out.length < count) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function makeDailyCalendar(count, startDate = '2020-01-01') {
  const out = [];
  const d = new Date(startDate + 'T12:00:00Z');
  for (let i = 0; i < count; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function makeBarsFromPrices(days, prices, { volume = 1e7, volumeUnit = 'shares', adjusted = true, opens = null, divs = null, splits = null } = {}) {
  return {
    adjusted,
    volumeUnit,
    totalReturnMethod: adjusted ? 'synthetic_adjusted' : 'synthetic_raw',
    bars: days.map((day, i) => {
      const c = prices[i];
      const o = opens ? opens[i] : c;
      const b = { day, open: o, close: c, adjOpen: o, adjClose: c, volume };
      if (divs && divs[i]) b.div = divs[i];
      if (splits && splits[i] && splits[i] !== 1) b.split = splits[i];
      return b;
    })
  };
}

function makeConstRf(days, ratePct) {
  return days.map(day => ({ day, ratePct }));
}

function approx(actual, expected, tol = 1e-6, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual} (diff=${Math.abs(actual - expected)})`
  );
}

// =========================================================================
// 1. SHARPE RATIO: Risk-Free Rate & Market-Specific Annualization (252 / 365)
// =========================================================================
test('1. Sharpe Ratio subtracts daily risk-free rate and annualizes by 252 (US) vs 365 (Crypto)', () => {
  const days = makeBusinessDays(300, '2022-01-03');
  // Alternating +0.15% / -0.05% daily return -> non-zero variance, positive mean
  const rets = Array.from({ length: 252 }, (_, i) => (i % 2 === 0 ? 0.0015 : -0.0005));
  const prices = [100];
  for (let i = 0; i < days.length - 1; i++) {
    prices.push(prices[i] * (1 + rets[i % rets.length]));
  }
  const dataset = engine.alignDataset({ SPY: makeBarsFromPrices(days, prices) });
  const rfHigh = makeConstRf(days, 5.0);
  const rfZero = makeConstRf(days, 0.0);

  const cfgUs = {
    market: 'us', ruleType: 'equal_hold', rebalance: 'monthly',
    symbols: ['SPY'], benchmark: 'SPY', safeSymbol: '',
    smaDays: 0, capital: 10000, feeFlat: 0, slipPct: 0,
    risk: { spreadBps: 0, impactCoeff: 0, cashInterestCapture: 0 }
  };

  const simHighRf = engine.runBacktest(cfgUs, dataset, rfHigh, { evalStartIndex: 30, minEvalBars: 50 });
  const simZeroRf = engine.runBacktest(cfgUs, dataset, rfZero, { evalStartIndex: 30, minEvalBars: 50 });

  // Excess Sharpe under 5% RF must be strictly lower than 0% RF Sharpe
  assert.ok(simHighRf.sharpe < simZeroRf.sharpe - 0.5, `5% RF Sharpe (${simHighRf.sharpe}) must be much lower than 0% RF (${simZeroRf.sharpe})`);
  approx(simHighRf.sharpeZeroRf, simZeroRf.sharpe, 1e-9, 'sharpeZeroRf matches zero-RF Sharpe');
  assert.equal(simHighRf.annualizationDays, 252);

  // Analytical verification directly from daily excess returns
  const rfDaily = Math.pow(1.05, 1 / 252) - 1;
  const ex = simHighRf.dailyRets.map(r => r - rfDaily);
  const expectedSharpe = (engine.mean(ex) / engine.stdev(ex)) * Math.sqrt(252);
  approx(simHighRf.sharpe, expectedSharpe, 1e-10, 'Exact analytical Excess Sharpe');

  // Crypto annualization must use 365 trading days -> ratio equals sqrt(365 / 252)
  const cryptoDays = makeDailyCalendar(300, '2022-01-01');
  const cryptoDs = engine.alignDataset({ 'BTC-USDT': makeBarsFromPrices(cryptoDays, prices, { volumeUnit: 'quote_usd' }) });
  const simCrypto = engine.runBacktest(
    { ...cfgUs, market: 'crypto', symbols: ['BTC-USDT'], benchmark: 'BTC-USDT' },
    cryptoDs,
    makeConstRf(cryptoDays, 0.0),
    { evalStartIndex: 30, minEvalBars: 50 }
  );
  assert.equal(simCrypto.annualizationDays, 365);
  approx(simCrypto.sharpe / simZeroRf.sharpe, Math.sqrt(365 / 252), 1e-9, '365 vs 252 annualization ratio');
});

test('1b. Missing risk-free rate fails loudly instead of silently assuming zero', () => {
  const days = makeBusinessDays(120, '2022-01-03');
  const prices = days.map((_, i) => 100 + i * 0.2);
  const ds = engine.alignDataset({ SPY: makeBarsFromPrices(days, prices) });
  assert.throws(
    () => engine.runBacktest({ market: 'us', ruleType: 'equal_hold', symbols: ['SPY'], benchmark: 'SPY' }, ds, []),
    err => err.code === 'RF_DATA_MISSING'
  );
});

// =========================================================================
// 2. HISTORY LENGTH, WARM-UP SEPARATION & CRISIS WINDOWS
// =========================================================================
test('2. Strict warm-up never silently clamps SMA200 and separates warm-up from eval window', () => {
  const shortDays = makeBusinessDays(210, '2023-01-03');
  const shortPrices = shortDays.map((_, i) => 100 + i * 0.1);
  const shortDs = engine.alignDataset({
    SPY: makeBarsFromPrices(shortDays, shortPrices),
    QQQ: makeBarsFromPrices(shortDays, shortPrices.map(p => p * 1.1))
  });
  const cfg200 = {
    market: 'us', ruleType: 'momentum', rebalance: 'monthly',
    symbols: ['SPY', 'QQQ'], benchmark: 'SPY', safeSymbol: '',
    smaDays: 200, momDays: 126, capital: 1000
  };
  // Required warmup is max(200, 252) = 252 + minEval 20 = 272 > 210 -> MUST THROW!
  assert.throws(
    () => engine.runBacktest(cfg200, shortDs, makeConstRf(shortDays, 4.0)),
    err => err.code === 'INSUFFICIENT_HISTORY' && err.details.requiredWarmup === 252
  );

  // With 1600 bars (~6.3y), warm-up (252+) is strictly excluded from 5y evaluation window
  const longDays = makeBusinessDays(1600, '2018-01-02');
  const longPrices = longDays.map((_, i) => 100 * Math.pow(1.0003, i));
  const longDs = engine.alignDataset({
    SPY: makeBarsFromPrices(longDays, longPrices),
    QQQ: makeBarsFromPrices(longDays, longPrices.map((p, i) => p * (1 + 0.0001 * i)))
  });
  const sim5y = engine.runBacktest({ ...cfg200, range: '5y' }, longDs, makeConstRf(longDays, 3.0));
  assert.ok(sim5y.warmupBars >= 252, 'Warm-up must be >= 252');
  assert.equal(sim5y.evalBars, 5 * 252, '5Y evaluation window must have exact 1260 bars without losing warm-up');
  assert.equal(sim5y.series[0].equity, 1000, 'Evaluation window starts cleanly at initial capital');
  assert.ok(sim5y.crises.some(c => c.id === 'covid_2020' || c.id === 'bear_2022'), 'Crisis breakdown detected');
});

// =========================================================================
// 3. OVERFITTING, ZERO TEST LEAKAGE, DSR & PBO (CSCV)
// =========================================================================
test('3. Validation suite enforces 3-way chronological split and ZERO Independent Test leakage', () => {
  const days = makeBusinessDays(1500, '2018-01-02');
  const norm = makeNormalRng(101);
  const pSpy = [100], pQqq = [100], pBil = [100];
  for (let i = 1; i < days.length; i++) {
    pSpy.push(pSpy[i - 1] * (1 + 0.0004 + 0.01 * norm()));
    pQqq.push(pQqq[i - 1] * (1 + 0.0005 + 0.013 * norm()));
    pBil.push(pBil[i - 1] * (1 + 0.00015));
  }

  const cfg = {
    market: 'us', ruleType: 'momentum', rebalance: 'monthly',
    symbols: ['SPY', 'QQQ'], benchmark: 'SPY', safeSymbol: 'BIL',
    smaDays: 100, momDays: 63, capital: 10000, feeFlat: 1.5, slipPct: 0.1, range: '5y'
  };
  const ds1 = engine.alignDataset({
    SPY: makeBarsFromPrices(days, pSpy),
    QQQ: makeBarsFromPrices(days, pQqq),
    BIL: makeBarsFromPrices(days, pBil)
  });
  const rf = makeConstRf(days, 3.5);
  const val1 = engine.runValidationSuite(cfg, ds1, rf, { trialCount: 15 });

  // Strict chronological ordering with zero overlap
  assert.ok(val1.splits.train.endDay < val1.splits.validation.startDay);
  assert.ok(val1.splits.validation.endDay < val1.splits.test.startDay);
  assert.equal(val1.splits.leakageGuard.testExcludedFromTuning, true);
  assert.ok(val1.walkForward.folds.length >= 3);
  assert.ok(val1.pbo.pbo !== null && val1.pbo.pbo >= 0 && val1.pbo.pbo <= 1);
  assert.equal(val1.pbo.combinationsCount, 70); // C(8, 4) = 70

  // ZERO LEAKAGE PROOF: wildly corrupt ONLY the last 20% (inside the sealed 25% Test slice)
  const testStartDay = val1.splits.test.startDay;
  const corruptIdx = days.findIndex(d => d >= testStartDay) + 10;
  const pSpyMut = pSpy.map((v, i) => (i >= corruptIdx ? v * 0.2 : v));
  const pQqqMut = pQqq.map((v, i) => (i >= corruptIdx ? v * 3.5 : v));
  const ds2 = engine.alignDataset({
    SPY: makeBarsFromPrices(days, pSpyMut),
    QQQ: makeBarsFromPrices(days, pQqqMut),
    BIL: makeBarsFromPrices(days, pBil)
  });
  const val2 = engine.runValidationSuite(cfg, ds2, rf, { trialCount: 15 });

  // Train, Validation, Sensitivity AND PBO MUST BE BIT-FOR-BIT IDENTICAL!
  approx(val2.splits.train.sharpe, val1.splits.train.sharpe, 1e-12, 'Train invariant to Test mutation');
  approx(val2.splits.validation.sharpe, val1.splits.validation.sharpe, 1e-12, 'Validation invariant to Test mutation');
  approx(val2.pbo.pbo, val1.pbo.pbo, 1e-12, 'PBO invariant to Test mutation (ZERO TEST LEAKAGE)');
  assert.deepEqual(val2.sensitivity.rows, val1.sensitivity.rows, 'Sensitivity invariant to Test mutation (ZERO TEST LEAKAGE)');
  // While Independent Test slice MUST reflect the mutation
  assert.notEqual(val2.splits.test.totalPct, val1.splits.test.totalPct, 'Independent Test reflects mutated holdout');
});

test('3b. Deflated Sharpe Ratio penalizes multiple trials and PBO separates signal from pure noise', () => {
  const norm = makeNormalRng(777);
  const ex = Array.from({ length: 500 }, () => 0.0005 + 0.01 * norm());
  const dsr1 = engine.computeDeflatedSharpe(ex, 252, 1);
  const dsr20 = engine.computeDeflatedSharpe(ex, 252, 20);
  const dsr200 = engine.computeDeflatedSharpe(ex, 252, 200);

  assert.ok(dsr1.dsr > dsr20.dsr && dsr20.dsr > dsr200.dsr, 'DSR strictly decreases with more trials');
  assert.ok(dsr200.expectedMaxSharpeAnn > dsr20.expectedMaxSharpeAnn, 'Expected max null Sharpe grows with M');
  assert.ok(dsr200.bonferroniPValue >= dsr20.bonferroniPValue, 'Bonferroni p-value grows with M');

  // PBO test: 1 genuine positive alpha strategy + 7 pure zero-mean noise strategies -> low PBO
  const signalMatrix = [
    Array.from({ length: 400 }, () => 0.003 + 0.008 * norm()),
    ...Array.from({ length: 7 }, () => Array.from({ length: 400 }, () => 0.012 * norm()))
  ];
  const pboSignal = engine.computePBOFromMatrix(signalMatrix, 8);
  assert.ok(pboSignal.pbo < 0.25, `Genuine signal should have low PBO, got ${pboSignal.pbo}`);

  // Pure noise matrix -> high PBO
  const noiseMatrix = Array.from({ length: 12 }, () => Array.from({ length: 400 }, () => 0.01 * norm()));
  const pboNoise = engine.computePBOFromMatrix(noiseMatrix, 8);
  assert.ok(pboNoise.pbo > 0.35, `Pure noise should exhibit elevated PBO, got ${pboNoise.pbo}`);
});

// =========================================================================
// 4. TRANSACTION COSTS, EXACT PER-ASSET REBALANCING & TURNOVER
// =========================================================================
test('4. Exact per-asset rebalancing, itemized costs, zero double-deduction, and turnover accuracy', () => {
  // Construct 2-asset equal-weight basket over 2 months where A doubles and B stays flat
  const days = [
    ...makeBusinessDays(25, '2024-01-02'),
    ...makeBusinessDays(20, '2024-02-06') // starts in new month -> triggers exact 1 rebalance
  ];
  // Bar 20 = evalStart (signal computed at bar 20 close -> initial buy at bar 21 open)
  // Between bar 21 and month boundary (bar 25), A doubles from 100 to 200, B stays 100
  const pA = days.map((_, i) => (i <= 21 ? 100 : (i < 25 ? 100 + (i - 21) * 25 : 200)));
  const pB = days.map(() => 100);
  const ds = engine.alignDataset({
    A: makeBarsFromPrices(days, pA, { volume: 1e9 }),
    B: makeBarsFromPrices(days, pB, { volume: 1e9 })
  });

  const cfg = {
    market: 'us', ruleType: 'equal_hold', rebalance: 'monthly',
    symbols: ['A', 'B'], benchmark: 'B', safeSymbol: '',
    smaDays: 0, capital: 10000, feeFlat: 1.5, slipPct: 0.1,
    risk: { spreadBps: 4, impactCoeff: 0, cashInterestCapture: 0, minTradeUsd: 1 }
  };
  const sim = engine.runBacktest(cfg, ds, makeConstRf(days, 0), { evalStartIndex: 20, minEvalBars: 10 });

  // Verify itemized costs sum exactly to totalFee
  const cb = sim.costBreakdown;
  approx(cb.commission + cb.spread + cb.slippage + cb.impact, cb.total, 1e-10, 'Itemized cost sum');
  approx(sim.totalFee, cb.total, 1e-10, 'totalFee equals costBreakdown.total');

  // Verify initial entry at bar 21: 2 BUY orders (A & B) with exact no double-deduction
  const entryTrades = sim.trades.filter(t => t.day === days[21]);
  assert.equal(entryTrades.length, 2, 'Initial entry executes 2 separate BUY orders');
  assert.ok(entryTrades.every(t => t.side === 'BUY'));
  // At bar 21 close (prices still 100), equity + total entry cost MUST equal 10000 exact!
  const entryCost = entryTrades.reduce((s, t) => s + t.cost, 0);
  approx(sim.series[1].equity + entryCost, 10000, 1e-6, 'Zero double-deduction on initial buy');

  // Verify rebalance after month change: sells A (overweight winner) FIRST, then buys B (underweight loser)!
  const rebTrades = sim.trades.filter(t => t.day > days[21]);
  assert.ok(rebTrades.length >= 2, 'Rebalance executes both SELL A and BUY B');
  assert.equal(rebTrades[0].side, 'SELL');
  assert.equal(rebTrades[0].sym, 'A');
  assert.equal(rebTrades[1].side, 'BUY');
  assert.equal(rebTrades[1].sym, 'B');
  // Cash never goes negative on any bar
  assert.ok(sim.series.every(p => p.cash >= -1e-9), 'Cash balance never negative');
  // Turnover is strictly positive and finite
  assert.ok(sim.annualTurnoverPct > 100, `Expected meaningful annualized turnover, got ${sim.annualTurnoverPct}`);
});

test('4b. Proportional commission (feePct), minFee, fixed fee, and pip/bps spread work together accurately', () => {
  const days = makeBusinessDays(60, '2024-01-02');
  const flatPrice = days.map(() => 100);
  const ds = engine.alignDataset({ 'BTC-USDT': makeBarsFromPrices(days, flatPrice, { volume: 1e9, volumeUnit: 'quote_usd' }) });

  // OKX-style: 0 fixed + 0.10% taker commission + 10 bps full spread (5 bps half-spread) + 0.05% slippage
  const sim = engine.runBacktest(
    {
      market: 'crypto', ruleType: 'equal_hold', rebalance: 'monthly',
      symbols: ['BTC-USDT'], benchmark: 'BTC-USDT', safeSymbol: '',
      smaDays: 0, capital: 10000, feeFlat: 0, feePct: 0.10, slipPct: 0.05,
      risk: { spreadBps: 10, impactCoeff: 0, cashInterestCapture: 0, minTradeUsd: 1 }
    },
    ds,
    makeConstRf(days, 0),
    { evalStartIndex: 20, minEvalBars: 10 }
  );
  // Single entry order of notional N where N * (1 + 0.001 + 0.0005 + 0.0005) = 10000 => total rate = 0.20%
  assert.equal(sim.orders, 1);
  const expectedNotional = 10000 / 1.002;
  const expectedCommission = expectedNotional * 0.001;
  const expectedSpread = expectedNotional * 0.0005;
  const expectedSlip = expectedNotional * 0.0005;
  approx(sim.costBreakdown.commission, expectedCommission, 1e-4, 'OKX 0.10% proportional commission');
  approx(sim.costBreakdown.spread, expectedSpread, 1e-4, '10 bps (5 bps half) pip spread');
  approx(sim.costBreakdown.slippage, expectedSlip, 1e-4, '0.05% slippage');
  approx(sim.endEquity + sim.totalFee, 10000, 1e-4, 'Exact equity + totalFee conservation (zero double-deduction)');

  // Verify default market impact is OFF (0) for retail accounts and Top-10 platform averages match exact means
  assert.equal(engine.DEFAULT_RISK.impactCoeff, 0, 'Market impact disabled by default');
  const pf = engine.PLATFORM_FEES;
  approx(pf.avg_us.feeFlat, (1.5 + 1.0 + 0 + 0 + 0) / 5, 1e-6, 'US 5-platform avg flat fee ($0.50)');
  approx(pf.avg_us.spreadBps, (2 + 1 + 2 + 2 + 3) / 5, 1e-6, 'US 5-platform avg spread (2.0 bps)');
  approx(pf.avg_crypto.feePct, (0.10 + 0.10 + 0.10 + 0.09 + 0.60) / 5, 1e-6, 'Crypto 5-platform avg feePct (0.198%)');
  approx(pf.avg_crypto.spreadBps, (3 + 2 + 3 + 5 + 4) / 5, 1e-6, 'Crypto 5-platform avg spread (3.4 bps)');
});

// =========================================================================
// 5. DIVIDENDS, SPLITS, CASH INTEREST & DOUBLE-COUNTING GUARD
// =========================================================================
test('5. Dividends & splits: raw_plus_div_reinvest equals total_return_adj, blocks double-counting & models cash interest', () => {
  const days = makeBusinessDays(120, '2023-01-03');
  // Synthetic BIL-like ETF: raw price stays $100, pays $2 dividend on bar 50 & 2-for-1 split on bar 80
  const rawPrice = days.map((_, i) => (i >= 80 ? 50 : 100));
  const divs = days.map((_, i) => (i === 50 ? 2.0 : 0));
  const splits = days.map((_, i) => (i === 80 ? 2 : 1));

  // Equivalent backward-adjusted total-return series:
  // Before split (i < 80): split factor 0.5; before div (i < 50): div factor 100/102
  const adjPrice = days.map((_, i) => {
    let p = rawPrice[i];
    if (i < 80) p *= 0.5;
    if (i < 50) p *= 100 / 102;
    return p;
  });

  const dsRaw = engine.alignDataset(
    { BIL: makeBarsFromPrices(days, rawPrice, { adjusted: false, divs, splits }) },
    { dividendMode: 'raw_plus_div_reinvest' }
  );
  const dsAdj = engine.alignDataset(
    { BIL: makeBarsFromPrices(days, adjPrice, { adjusted: true }) },
    { dividendMode: 'total_return_adj' }
  );
  const dsRawCash = engine.alignDataset(
    { BIL: makeBarsFromPrices(days, rawPrice, { adjusted: false, divs, splits }) },
    { dividendMode: 'raw_plus_div_cash' }
  );

  const cfg = {
    market: 'us', ruleType: 'equal_hold', rebalance: 'monthly',
    symbols: ['BIL'], benchmark: 'BIL', safeSymbol: '',
    smaDays: 0, capital: 10000, feeFlat: 0, slipPct: 0,
    risk: { spreadBps: 0, impactCoeff: 0, cashInterestCapture: 0 }
  };
  const rf = makeConstRf(days, 0);
  const simRawReinv = engine.runBacktest(cfg, dsRaw, rf, { evalStartIndex: 20, minEvalBars: 20 });
  const simAdj = engine.runBacktest(cfg, dsAdj, rf, { evalStartIndex: 20, minEvalBars: 20 });
  const simRawCash = engine.runBacktest(cfg, dsRawCash, rf, { evalStartIndex: 20, minEvalBars: 20 });

  // Both DRIP raw and adjusted total-return MUST equal +2.000% (10200) and match benchmark!
  approx(simRawReinv.totalPct, 2.0, 1e-6, 'Raw DRIP total return');
  approx(simAdj.totalPct, 2.0, 1e-6, 'Adjusted total return');
  approx(simRawReinv.totalPct, simAdj.totalPct, 1e-6, 'Raw DRIP === Adjusted total return');
  approx(simRawCash.totalCashDividends, 200, 1e-6, 'Cash dividend credited accurately');
  approx(simAdj.totalPct, simAdj.benchPct, 1e-6, 'Strategy & benchmark use matched total-return methodology');

  // Guard 1: Unverified raw data rejected in total_return_adj mode
  assert.throws(
    () => engine.alignDataset({ BIL: makeBarsFromPrices(days, rawPrice, { adjusted: false }) }, { dividendMode: 'total_return_adj' }),
    err => err.code === 'UNVERIFIED_ADJUSTMENT'
  );

  // Guard 2: Dividend double-counting explicitly blocked!
  assert.throws(
    () => engine.alignDataset({ BIL: makeBarsFromPrices(days, adjPrice, { adjusted: true }) }, { dividendMode: 'total_return_adj', applyCashDividends: true }),
    err => err.code === 'DIVIDEND_DOUBLE_COUNT'
  );

  // Cash interest accrual on 100% uninvested cash with 5% annual RF & 100% capture
  const downPrices = days.map((_, i) => 100 - i * 0.2); // below SMA -> stays 100% in cash
  const dsDown = engine.alignDataset({ SPY: makeBarsFromPrices(days, downPrices) });
  const simCash = engine.runBacktest(
    {
      market: 'us', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['SPY'], benchmark: 'SPY', safeSymbol: '',
      smaDays: 20, momDays: 10, capital: 10000, feeFlat: 0, slipPct: 0,
      risk: { spreadBps: 0, impactCoeff: 0, cashInterestCapture: 1.0 }
    },
    dsDown,
    makeConstRf(days, 5.0),
    { evalStartIndex: 30, minEvalBars: 20 }
  );
  const expectedCashEnd = 10000 * Math.pow(1.05, (simCash.evalBars - 1) / 252);
  approx(simCash.endEquity, expectedCashEnd, 1e-4, 'Exact compound cash interest on uninvested balance');
});

// =========================================================================
// 6. PORTFOLIO RISK MANAGEMENT (Caps, Vol Target, Corr, DD Breaker, Impact, VaR/CVaR, Stale Halt)
// =========================================================================
test('6. Risk manager enforces asset/sector caps, vol targeting, correlation scaling, DD breaker, market impact, VaR/CVaR & stale halt', () => {
  const days = makeBusinessDays(320, '2022-01-03');
  const norm = makeNormalRng(2024);

  // Build 3 Tech stocks (QQQ, XLK, AAPL — highly correlated!) + 1 Gold (GLD — uncorrelated)
  // Plus a sharp 30% drawdown crash between bars 180..220
  const pQqq = [100], pXlk = [100], pAapl = [100], pGld = [100];
  for (let i = 1; i < days.length; i++) {
    const zTech = norm();
    const zGld = norm();
    const crash = (i >= 180 && i <= 215) ? -0.012 : 0.0012;
    pQqq.push(pQqq[i - 1] * (1 + crash + 0.022 * zTech));
    pXlk.push(pXlk[i - 1] * (1 + crash + 0.021 * (0.98 * zTech + 0.2 * norm())));
    pAapl.push(pAapl[i - 1] * (1 + crash + 0.025 * (0.95 * zTech + 0.3 * norm())));
    pGld.push(pGld[i - 1] * (1 + 0.0004 + 0.006 * zGld));
  }

  const ds = engine.alignDataset({
    QQQ: makeBarsFromPrices(days, pQqq, { volume: 5e7 }),
    XLK: makeBarsFromPrices(days, pXlk, { volume: 2e7 }),
    AAPL: makeBarsFromPrices(days, pAapl, { volume: 6e7 }),
    GLD: makeBarsFromPrices(days, pGld, { volume: 1e7 })
  });

  // 6a. Direct unit test of applyRiskControls (maxAssetWeight, maxSectorWeight, volTarget, corrDiv, grossCap)
  const riskCfg = engine.normalizeRisk({
    market: 'us',
    risk: { maxAssetWeight: 0.25, maxSectorWeight: 0.40, maxGrossExposure: 0.80, volTargetAnnual: 0.15, maxPairCorr: 0.70 }
  });
  const { weights, riskApplied } = engine.applyRiskControls({ QQQ: 0.35, XLK: 0.35, AAPL: 0.30 }, 150, ds, riskCfg, 252, '');
  assert.ok(riskApplied.includes('vol_target'), 'Volatility targeting applied');
  assert.ok(riskApplied.includes('corr_div'), 'Correlation diversification applied');
  const techSum = (weights.QQQ || 0) + (weights.XLK || 0) + (weights.AAPL || 0);
  assert.ok(techSum <= 0.400001, `Tech sector weight (${techSum}) must be <= 0.40`);
  for (const w of Object.values(weights)) assert.ok(w <= 0.250001, `Single asset weight (${w}) must be <= 0.25`);

  // 6b. Drawdown circuit breaker reduces drawdown during crash
  const baseCfg = {
    market: 'us', ruleType: 'equal_hold', rebalance: 'weekly',
    symbols: ['QQQ', 'XLK', 'AAPL'], benchmark: 'QQQ', safeSymbol: '',
    smaDays: 0, capital: 100000, feeFlat: 0, slipPct: 0,
    risk: { spreadBps: 0, impactCoeff: 0, cashInterestCapture: 0 }
  };
  const rf = makeConstRf(days, 3.0);
  const simNoBreaker = engine.runBacktest(baseCfg, ds, rf, { evalStartIndex: 70 });
  const simWithBreaker = engine.runBacktest(
    { ...baseCfg, risk: { ...baseCfg.risk, maxDrawdownLimit: 0.08, ddDeRiskFactor: 0.25 } },
    ds,
    rf,
    { evalStartIndex: 70 }
  );
  assert.ok(simWithBreaker.ddBreakerDays > 0, 'Drawdown circuit breaker triggered');
  assert.ok(simWithBreaker.maxDD > simNoBreaker.maxDD, `DD breaker (${simWithBreaker.maxDD.toFixed(2)}%) should improve maxDD vs uncapped (${simNoBreaker.maxDD.toFixed(2)}%)`);

  // 6c. Liquidity / square-root market impact higher on illiquid asset
  const dsIlliquid = engine.alignDataset({
    QQQ: makeBarsFromPrices(days, pQqq, { volume: 500 }) // ~$50k ADV -> large market impact on $100k order!
  });
  const dsLiquid = engine.alignDataset({
    QQQ: makeBarsFromPrices(days, pQqq, { volume: 5e7 }) // ~$5B ADV -> negligible market impact
  });
  const impactCfg = {
    market: 'us', ruleType: 'equal_hold', rebalance: 'monthly',
    symbols: ['QQQ'], benchmark: 'QQQ', safeSymbol: '',
    capital: 100000, feeFlat: 0, slipPct: 0,
    risk: { spreadBps: 0, impactCoeff: 0.2, cashInterestCapture: 0 }
  };
  const simIlliq = engine.runBacktest(impactCfg, dsIlliquid, rf, { evalStartIndex: 30 });
  const simLiq = engine.runBacktest(impactCfg, dsLiquid, rf, { evalStartIndex: 30 });
  assert.ok(simIlliq.costBreakdown.impact > simLiq.costBreakdown.impact * 50, 'Illiquid asset incurs much higher market impact');

  // 6d. VaR & CVaR exact analytical check on synthetic 100-return series
  const knownRets = Array.from({ length: 100 }, (_, i) => (i - 10) / 1000); // worst 5: -1.0%, -0.9%, -0.8%, -0.7%, -0.6%
  const dummySeries = [{ equity: 100, benchEq: 100 }, ...knownRets.map((_, i) => ({ equity: 100 + i * 0.1, benchEq: 100 }))];
  const mTail = engine.computeMetricsFromReturns(knownRets, knownRets, dummySeries, 252, 100);
  approx(mTail.var95Pct, 0.6, 1e-9, 'Exact VaR 95%');
  approx(mTail.cvar95Pct, 0.8, 1e-9, 'Exact CVaR 95% (mean of worst 5 returns)');
  approx(mTail.var99Pct, 1.0, 1e-9, 'Exact VaR 99%');
  approx(mTail.cvar99Pct, 1.0, 1e-9, 'Exact CVaR 99%');
  assert.ok(mTail.cvar95Pct >= mTail.var95Pct && mTail.cvar99Pct >= mTail.var99Pct);

  // 6e. Stale / missing data gap halts trading on that bar
  const gapDays = makeBusinessDays(80, '2024-01-02').filter((_, idx) => !(idx >= 40 && idx <= 49)); // 14-calendar-day gap!
  const gapPrices = gapDays.map((_, i) => 100 + i * 0.5);
  const dsGap = engine.alignDataset({ SPY: makeBarsFromPrices(gapDays, gapPrices) }, { maxGapDays: 7 });
  const simGap = engine.runBacktest(
    {
      market: 'us', ruleType: 'equal_hold', rebalance: 'daily',
      symbols: ['SPY'], benchmark: 'SPY', capital: 10000, feeFlat: 0, slipPct: 0,
      risk: { spreadBps: 0, impactCoeff: 0, cashInterestCapture: 0, maxGapDays: 7 }
    },
    dsGap,
    makeConstRf(gapDays, 0),
    { evalStartIndex: 25, minEvalBars: 10 }
  );
  assert.equal(simGap.haltedDays, 1, 'Stale gap must halt trading for 1 bar');
  const haltedDay = simGap.series.find(p => p.halted).day;
  assert.equal(simGap.trades.filter(t => t.day === haltedDay).length, 0, 'Zero trades executed on stale-halted day');
});

// =========================================================================
// 7. STRICT ZERO-LOOKAHEAD BIAS INVARIANCE TEST
// =========================================================================
test('7. Zero look-ahead invariance: future price mutations never alter historical equity or trades', () => {
  const days = makeBusinessDays(450, '2022-01-03');
  const norm = makeNormalRng(9001);
  const pA = [100], pB = [100], pSafe = [100];
  for (let i = 1; i < days.length; i++) {
    pA.push(pA[i - 1] * (1 + 0.0005 + 0.015 * norm()));
    pB.push(pB[i - 1] * (1 + 0.0003 + 0.014 * norm()));
    pSafe.push(pSafe[i - 1] * (1 + 0.00018));
  }
  const cutoff = 350;
  const pAMut = pA.map((v, i) => (i > cutoff ? v * 5.0 : v));
  const pBMut = pB.map((v, i) => (i > cutoff ? v * 0.1 : v));

  const cfg = {
    market: 'us', ruleType: 'vol_momentum', rebalance: 'monthly',
    symbols: ['A', 'B'], benchmark: 'A', safeSymbol: 'SAFE',
    smaDays: 100, momDays: 63, capital: 10000, feeFlat: 1.5, slipPct: 0.1,
    risk: { maxAssetWeight: 1.0, volTargetAnnual: 0.18, spreadBps: 2, impactCoeff: 0.1 }
  };
  const rf = makeConstRf(days, 4.0);
  const simOrig = engine.runBacktest(
    cfg,
    engine.alignDataset({ A: makeBarsFromPrices(days, pA), B: makeBarsFromPrices(days, pB), SAFE: makeBarsFromPrices(days, pSafe) }),
    rf,
    { evalStartIndex: 130 }
  );
  const simMut = engine.runBacktest(
    cfg,
    engine.alignDataset({ A: makeBarsFromPrices(days, pAMut), B: makeBarsFromPrices(days, pBMut), SAFE: makeBarsFromPrices(days, pSafe) }),
    rf,
    { evalStartIndex: 130 }
  );

  const checkBars = cutoff - 130 + 1;
  for (let k = 0; k < checkBars; k++) {
    approx(simMut.series[k].equity, simOrig.series[k].equity, 1e-10, `Equity mismatch at bar ${k}`);
    assert.equal(simMut.series[k].held, simOrig.series[k].held, `Held mismatch at bar ${k}`);
  }
  const tradesOrig = simOrig.trades.filter(t => t.day <= days[cutoff]);
  const tradesMut = simMut.trades.filter(t => t.day <= days[cutoff]);
  assert.deepEqual(tradesMut, tradesOrig, 'Historical trades must be 100% identical regardless of future bars');
});

// =========================================================================
// 8. BM-055 FINANCIAL DATA INTEGRITY VALIDATION (Missing, Invalid, Duplicate, Out-of-Order, Stale, Unadjusted)
// =========================================================================
test('8. BM-055 validateFinancialSeries detects missing (no zero-fill), invalid, duplicate, out-of-order, stale & unadjusted dividend data', () => {
  const days = makeBusinessDays(40, '2025-01-02');
  const bars = days.map((day, i) => ({
    day,
    timestamp: `${day}T21:00:00.000Z`,
    available_at: `${day}T21:00:00.000Z`,
    open: 100 + i * 0.2,
    close: 100 + i * 0.2,
    adjOpen: (100 + i * 0.2) * (0.95 + 0.05 * (i / 39)),
    adjClose: (100 + i * 0.2) * (0.95 + 0.05 * (i / 39)),
    volume: 1e6
  }));

  // Clean series -> verified & reliable
  const clean = engine.validateFinancialSeries({
    symbol: 'BIL',
    source: 'yahoo_finance',
    currency: 'USD',
    adjusted: true,
    adjustment_type: 'total_return_adj',
    corporateEvents: { dividendsCount: 2, splitsCount: 0 },
    bars
  }, { kind: 'price', asOfDay: days[days.length - 1] });
  assert.equal(clean.quality_status, 'verified');
  assert.equal(clean.reliable, true);
  assert.equal(clean.missingCount, 0);
  assert.equal(clean.invalidCount, 0);
  assert.equal(clean.duplicateCount, 0);
  assert.equal(clean.outOfOrderCount, 0);
  for (const field of engine.STANDARD_RECORD_FIELDS) {
    assert.ok(field in clean, `Standard field ${field} must exist on validation report`);
  }

  // Dirty series: missing (null close), invalid (<= 0), duplicate day, out-of-order day
  const dirtyBars = [
    bars[0],
    bars[2], // out of order relative to bars[1]
    bars[1],
    bars[2], // duplicate
    { ...bars[3], close: null, adjClose: null }, // missing -> NEVER zero-filled!
    { ...bars[4], close: -5, adjClose: -5 }, // invalid
    ...bars.slice(5)
  ];
  const dirty = engine.validateFinancialSeries({
    symbol: 'BAD',
    source: 'yahoo_finance',
    currency: 'USD',
    adjusted: true,
    bars: dirtyBars
  }, { kind: 'price', asOfDay: days[days.length - 1] });
  assert.equal(dirty.quality_status, 'degraded');
  assert.equal(dirty.reliable, false);
  assert.equal(dirty.missingCount, 1);
  assert.equal(dirty.invalidCount, 1);
  assert.equal(dirty.duplicateCount, 1);
  assert.ok(dirty.outOfOrderCount >= 1);

  // Stale series -> stale & unreliable
  const stale = engine.validateFinancialSeries({
    symbol: 'OLD',
    source: 'yahoo_finance',
    currency: 'USD',
    adjusted: true,
    bars: bars.slice(0, 15)
  }, { kind: 'price', asOfDay: '2026-06-01', maxStaleDays: 10 });
  assert.equal(stale.quality_status, 'stale');
  assert.equal(stale.reliable, false);
  assert.ok(stale.staleDays > 100);

  // Unadjusted dividend discrepancy: dividendsCount > 0 yet adjClose === close -> degraded & unreliable
  const fakeAdjBars = days.map((day, i) => ({
    day,
    open: 91.5,
    close: 91.5,
    adjOpen: 91.5,
    adjClose: 91.5,
    volume: 5e6
  }));
  const suspect = engine.validateFinancialSeries({
    symbol: 'BIL',
    source: 'yahoo_finance',
    currency: 'USD',
    adjusted: true,
    adjustment_type: 'total_return_adj',
    corporateEvents: { dividendsCount: 12, splitsCount: 0 },
    bars: fakeAdjBars
  }, { kind: 'price' });
  assert.equal(suspect.quality_status, 'degraded');
  assert.equal(suspect.reliable, false);
  assert.equal(suspect.adjustment_type, 'unverified');

  // Verify backtest propagates degraded dataQuality as reliable: false (never marks unreliable result as reliable!)
  const longDays = makeBusinessDays(90, '2025-01-02');
  const flatFake = longDays.map(day => ({ day, open: 91.5, close: 91.5, adjOpen: 91.5, adjClose: 91.5, volume: 5e6 }));
  const dsSuspect = engine.alignDataset({
    BIL: { symbol: 'BIL', source: 'yahoo_finance', currency: 'USD', adjusted: true, corporateEvents: { dividendsCount: 10, splitsCount: 0 }, bars: flatFake }
  });
  const simSuspect = engine.runBacktest(
    { market: 'us', ruleType: 'equal_hold', rebalance: 'monthly', symbols: ['BIL'], benchmark: 'BIL', capital: 1000, feeFlat: 0, slipPct: 0, risk: { spreadBps: 0 } },
    dsSuspect,
    makeConstRf(longDays, 4.0),
    { evalStartIndex: 25, minEvalBars: 20 }
  );
  assert.equal(simSuspect.reliable, false, 'Backtest on degraded/unverified data must set reliable === false');
  assert.equal(simSuspect.dataQuality.status, 'degraded');
});

// =========================================================================
// 9. BM-055 POINT-IN-TIME AVAILABILITY (available_at <= decisionTimestamp)
// =========================================================================
test('9. BM-055 point-in-time guard blocks future available_at bars and future-released RF rates', () => {
  const days = makeBusinessDays(120, '2024-01-02');
  const pricesA = days.map((_, i) => 100 * Math.pow(1.001, i));
  const barsA = days.map((day, i) => ({
    day,
    timestamp: `${day}T21:00:00.000Z`,
    // Bar 80 has future available_at (3 days after its bar timestamp!)
    available_at: i === 80 ? `${days[83]}T21:00:00.000Z` : `${day}T21:00:00.000Z`,
    open: pricesA[i],
    close: pricesA[i],
    adjOpen: pricesA[i],
    adjClose: pricesA[i],
    volume: 1e7
  }));

  const ds = engine.alignDataset({
    SPY: { symbol: 'SPY', source: 'yahoo_finance', currency: 'USD', adjusted: true, bars: barsA }
  });

  // RF rate jumps from 2% to 6% on day 50, but is only available_at on day 55!
  const rfPit = [
    { day: days[0], available_at: `${days[0]}T12:00:00.000Z`, ratePct: 2.0 },
    { day: days[50], available_at: `${days[55]}T22:00:00.000Z`, ratePct: 6.0 }
  ];
  const rfAligned = engine.alignRiskFree(days, rfPit, 252, null, ds.decisionTs);
  approx(rfAligned.annualRates[52], 0.02, 1e-12, 'Day 52 must still see 2% because 6% is not available until day 55 22:00Z');
  approx(rfAligned.annualRates[55], 0.02, 1e-12, 'Day 55 21:00Z decision still precedes 22:00Z release');
  approx(rfAligned.annualRates[56], 0.06, 1e-12, 'Day 56 sees 6% once available_at <= decisionTs');

  const sim = engine.runBacktest(
    { market: 'us', ruleType: 'momentum', rebalance: 'daily', symbols: ['SPY'], benchmark: 'SPY', smaDays: 20, momDays: 10, capital: 10000, feeFlat: 0, slipPct: 0, risk: { spreadBps: 0 } },
    ds,
    rfPit,
    { evalStartIndex: 30, minEvalBars: 20 }
  );
  assert.ok(sim.dataQuality.pointInTimeBlocked > 0, 'Point-in-time violation on bar 80 must be detected and blocked');
  assert.equal(sim.reliable, false, 'Point-in-time block must degrade reliability flag');
});

// =========================================================================
// 10. BM-055 SIGNAL VS EXECUTION PRICE SEPARATION + BIL/SGOV REGULAR DISTRIBUTIONS
// =========================================================================
test('10. BM-055 separates signalPrice (adjusted) from execOpen (execution fill) and handles splits & BIL/SGOV monthly distributions', () => {
  const days = makeBusinessDays(150, '2024-01-02');
  // 2-for-1 split on bar 100 in raw_plus_div_reinvest mode: raw price halves, adjClose stays smooth upward trend
  const rawBars = days.map((day, i) => {
    const smooth = 100 * Math.pow(1.0015, i);
    const split = i === 100 ? 2 : 1;
    const rawPx = i >= 100 ? smooth / 2 : smooth;
    return {
      day,
      open: rawPx,
      close: rawPx,
      adjOpen: smooth,
      adjClose: smooth,
      div: 0,
      split,
      volume: 1e7
    };
  });

  const dsSplit = engine.alignDataset(
    { AAPL: { symbol: 'AAPL', source: 'yahoo_finance', currency: 'USD', adjusted: false, bars: rawBars } },
    { dividendMode: 'raw_plus_div_reinvest' }
  );
  // Signal price uses adjusted close, while execOpen uses raw execution price
  approx(dsSplit.signalPrice.AAPL[100], dsSplit.signalPrice.AAPL[99] * 1.0015, 1e-9, 'signalPrice must remain smooth across 2-for-1 split');
  approx(dsSplit.execOpen.AAPL[100] * 2, dsSplit.signalPrice.AAPL[100], 1e-9, 'execOpen reflects unadjusted post-split price');

  const simSplit = engine.runBacktest(
    { market: 'us', ruleType: 'momentum', rebalance: 'daily', symbols: ['AAPL'], benchmark: 'AAPL', smaDays: 30, momDays: 15, capital: 10000, feeFlat: 0, slipPct: 0, risk: { spreadBps: 0 } },
    dsSplit,
    makeConstRf(days, 0),
    { evalStartIndex: 35, minEvalBars: 20 }
  );
  // Because signals use adjusted signalPrice, AAPL never falsely drops below SMA30 on the 2-for-1 split day!
  const postSplitSells = simSplit.trades.filter(t => t.side === 'SELL');
  assert.equal(postSplitSells.length, 0, '2-for-1 stock split must NOT trigger a false SMA sell signal');
  const expectedSplitRet = (dsSplit.signalPrice.AAPL[149] / dsSplit.signalPrice.AAPL[36] - 1) * 100;
  approx(simSplit.totalPct, expectedSplitRet, 0.05, 'Split-adjusted total return preserved accurately');

  // Verify mutating execOpen on non-trade bars NEVER changes signals!
  const barsA = days.map((day, i) => ({
    day, open: 100 * Math.pow(1.001, i), close: 100 * Math.pow(1.001, i),
    adjOpen: 100 * Math.pow(1.001, i), adjClose: 100 * Math.pow(1.001, i), volume: 1e7
  }));
  const barsOpenMut = barsA.map((b, i) => (i === 75 ? { ...b, open: b.open * 0.7, adjOpen: b.adjOpen * 0.7 } : b));
  const cfgHold = { market: 'us', ruleType: 'momentum', rebalance: 'monthly', symbols: ['SPY'], benchmark: 'SPY', smaDays: 30, momDays: 15, capital: 10000, feeFlat: 0, slipPct: 0, risk: { spreadBps: 0 } };
  const s1 = engine.runBacktest(cfgHold, engine.alignDataset({ SPY: { adjusted: true, bars: barsA } }), makeConstRf(days, 0), { evalStartIndex: 35 });
  const s2 = engine.runBacktest(cfgHold, engine.alignDataset({ SPY: { adjusted: true, bars: barsOpenMut } }), makeConstRf(days, 0), { evalStartIndex: 35 });
  assert.deepEqual(s1.series.map(p => p.held), s2.series.map(p => p.held), 'Mutating execution open price must NEVER alter signal decisions');

  // Synthetic BIL & SGOV regular monthly distribution ETF check (~5% annual yield via monthly ex-div drops)
  const etfDays = makeBusinessDays(260, '2024-01-02');
  let cumAdjFactor = 1.0;
  const makeDistEtf = (annualYield, baseNav) => {
    const monthlyDiv = baseNav * (annualYield / 12);
    const raw = [];
    const divs = [];
    for (let i = 0; i < etfDays.length; i++) {
      const isEx = i > 0 && etfDays[i].slice(0, 7) !== etfDays[i - 1].slice(0, 7);
      const dayInMonth = i % 21;
      const accrued = baseNav + monthlyDiv * (dayInMonth / 21);
      raw.push(accrued);
      divs.push(isEx ? monthlyDiv : 0);
    }
    // Build exact backward total-return adjusted price
    const adj = new Array(etfDays.length);
    let factor = 1.0;
    for (let i = etfDays.length - 1; i >= 0; i--) {
      adj[i] = raw[i] * factor;
      if (divs[i] > 0 && i > 0) factor *= raw[i - 1] / (raw[i - 1] + divs[i]);
    }
    return etfDays.map((day, i) => ({
      day, open: raw[i], close: raw[i], adjOpen: adj[i], adjClose: adj[i], div: divs[i], split: 1, volume: 5e6
    }));
  };
  const bilBars = makeDistEtf(0.05, 91.4);
  const sgovBars = makeDistEtf(0.052, 100.3);
  const dsEtf = engine.alignDataset({
    BIL: { symbol: 'BIL', source: 'yahoo_finance', currency: 'USD', adjusted: true, corporateEvents: { dividendsCount: 11, splitsCount: 0 }, bars: bilBars },
    SGOV: { symbol: 'SGOV', source: 'yahoo_finance', currency: 'USD', adjusted: true, corporateEvents: { dividendsCount: 11, splitsCount: 0 }, bars: sgovBars }
  });
  const simBil = engine.runBacktest(
    { market: 'us', ruleType: 'equal_hold', rebalance: 'monthly', symbols: ['BIL'], benchmark: 'BIL', capital: 10000, feeFlat: 0, slipPct: 0, risk: { spreadBps: 0 } },
    dsEtf, makeConstRf(etfDays, 5.0), { evalStartIndex: 25 }
  );
  const simSgov = engine.runBacktest(
    { market: 'us', ruleType: 'equal_hold', rebalance: 'monthly', symbols: ['SGOV'], benchmark: 'SGOV', capital: 10000, feeFlat: 0, slipPct: 0, risk: { spreadBps: 0 } },
    dsEtf, makeConstRf(etfDays, 5.0), { evalStartIndex: 25 }
  );
  assert.ok(simBil.totalPct > 4.0 && simBil.totalPct < 6.0, `BIL total return (${simBil.totalPct.toFixed(2)}%) should reflect ~5% distributions`);
  assert.ok(simSgov.totalPct > 4.2 && simSgov.totalPct < 6.2, `SGOV total return (${simSgov.totalPct.toFixed(2)}%) should reflect ~5.2% distributions`);
  approx(simBil.totalPct, simBil.benchPct, 0.05, 'BIL strategy & benchmark use identical total-return methodology');
  approx(simSgov.totalPct, simSgov.benchPct, 0.05, 'SGOV strategy & benchmark use identical total-return methodology');
});

// =========================================================================
// 11. BM-055 MULTI-CURRENCY NORMALIZATION (USD/TRY/EUR/USDT, FX Attribution, Non-1.0 USDT, No Direct Mixing)
// =========================================================================
test('11. BM-055 multi-currency normalization separates local vs FX return, uses real USDT/USD, and blocks summing mixed currencies without FX', () => {
  const days = makeBusinessDays(90, '2024-01-02');
  // THYAO.IS gains +50% in TRY while USD/TRY rises from 30 -> 37.5 (+25% USDTRY => TRY weakens -20% vs USD!)
  // Exact USD total return = (1 + 0.50) * (30 / 37.5) - 1 = 1.50 * 0.80 - 1 = +20.00%
  // Exact local return = +50.00%, exact FX return = -20.00%, identity: (1 + 0.50) * (1 - 0.20) = 1.20!
  const evalStart = 25;
  const span = days.length - 1 - (evalStart + 1); // entry happens at evalStart+1 open
  const tryPrices = days.map((_, i) => {
    const t = Math.max(0, (i - (evalStart + 1)) / span);
    return 100 * Math.pow(1.5, t);
  });
  const usdTryRates = days.map((_, i) => {
    const t = Math.max(0, (i - (evalStart + 1)) / span);
    return 30 * Math.pow(1.25, t);
  });
  // USDT depegs from 1.000 -> 0.980 (-2.0% vs USD) — engine must NOT assume 1 USDT === 1 USD!
  const usdtUsdRates = days.map((_, i) => {
    const t = Math.max(0, (i - (evalStart + 1)) / span);
    return 1.0 * Math.pow(0.98, t);
  });
  const eurUsdRates = days.map((_, i) => {
    const t = Math.max(0, (i - (evalStart + 1)) / span);
    return 1.10 * Math.pow(1.05, t);
  });

  const fxSeries = {
    pairs: {
      USDTRY: { symbol: 'USDTRY=X', source: 'yahoo_finance', currency: 'TRY', series: days.map((day, i) => ({ day, open: usdTryRates[i], close: usdTryRates[i] })) },
      EURUSD: { symbol: 'EURUSD=X', source: 'yahoo_finance', currency: 'USD', series: days.map((day, i) => ({ day, open: eurUsdRates[i], close: eurUsdRates[i] })) },
      USDTUSD: { symbol: 'USDT-USD', source: 'yahoo_finance', currency: 'USD', series: days.map((day, i) => ({ day, open: usdtUsdRates[i], close: usdtUsdRates[i] })) }
    }
  };

  const dsTry = engine.alignDataset({
    'THYAO.IS': { symbol: 'THYAO.IS', source: 'yahoo_finance', currency: 'TRY', adjusted: true, bars: days.map((day, i) => ({ day, open: tryPrices[i], close: tryPrices[i], adjOpen: tryPrices[i], adjClose: tryPrices[i], volume: 1e7 })) }
  });
  const cfgTry = {
    market: 'us', portfolioCurrency: 'USD', ruleType: 'equal_hold', rebalance: 'monthly',
    symbols: ['THYAO.IS'], benchmark: 'THYAO.IS', capital: 1000, feeFlat: 0, slipPct: 0,
    risk: { spreadBps: 0, impactCoeff: 0, cashInterestCapture: 0 }
  };

  // Guard: evaluating TRY asset in USD without FX data MUST throw FX_RATE_MISSING!
  assert.throws(
    () => engine.runBacktest(cfgTry, dsTry, makeConstRf(days, 0), { evalStartIndex: evalStart }),
    err => err.code === 'FX_RATE_MISSING'
  );

  // With historical USDTRY FX: exact +20% USD total, +50% local TRY, -20% FX effect!
  const simTryInUsd = engine.runBacktest(cfgTry, dsTry, makeConstRf(days, 0), { evalStartIndex: evalStart, fxSeries });
  approx(simTryInUsd.totalPct, 20.0, 0.05, 'USD total return of +50% TRY asset under +25% USDTRY');
  approx(simTryInUsd.localReturnPct, 50.0, 0.05, 'Local TRY asset return');
  approx(simTryInUsd.fxReturnPct, -20.0, 0.05, 'FX effect of TRY weakening 30 -> 37.5');
  // Exact multiplicative attribution identity: (1 + R_local) * (1 + R_fx) === 1 + R_total
  const prod = (1 + simTryInUsd.localReturnPct / 100) * (1 + simTryInUsd.fxReturnPct / 100) - 1;
  approx(prod * 100, simTryInUsd.totalPct, 1e-6, 'Exact multiplicative local * FX attribution identity');

  // Non-1.0 USDT/USD test: BTC-USDT flat in USDT (0% local) while USDT drops 1.00 -> 0.98 (-2% in USD)
  const btcBars = days.map(day => ({ day, open: 50000, close: 50000, adjOpen: 50000, adjClose: 50000, volume: 1e9 }));
  const dsBtc = engine.alignDataset({
    'BTC-USDT': { symbol: 'BTC-USDT', source: 'okx_spot', currency: 'USDT', adjusted: true, bars: btcBars }
  });
  const simBtcInUsd = engine.runBacktest(
    { market: 'crypto', portfolioCurrency: 'USD', ruleType: 'equal_hold', rebalance: 'monthly', symbols: ['BTC-USDT'], benchmark: 'BTC-USDT', capital: 1000, feeFlat: 0, slipPct: 0, risk: { spreadBps: 0, cashInterestCapture: 0 } },
    dsBtc, makeConstRf(days, 0), { evalStartIndex: evalStart, fxSeries }
  );
  approx(simBtcInUsd.localReturnPct, 0.0, 1e-4, 'BTC-USDT flat in USDT has 0% local return');
  approx(simBtcInUsd.fxReturnPct, -2.0, 0.05, 'USDT depeg 1.00 -> 0.98 creates -2% FX return (never assumed 1.0)');
  approx(simBtcInUsd.totalPct, -2.0, 0.05, 'Total USD return captures real USDT/USD depeg');

  // Guard: combinePortfoliosInCurrency MUST throw FX_RATE_MISSING when mixing USD + TRY strategies without FX
  const simTryNative = engine.runBacktest(
    { ...cfgTry, portfolioCurrency: 'TRY', capital: 30000 },
    dsTry, makeConstRf(days, 0), { evalStartIndex: evalStart }
  );
  assert.throws(
    () => engine.combinePortfoliosInCurrency([simBtcInUsd, simTryNative], 'USD', null, makeConstRf(days, 0)),
    err => err.code === 'FX_RATE_MISSING'
  );

  // Combining USD ($1000) + TRY (30,000 TRY = $1000 at start rate 30) in USD -> start capital === $2000 (NEVER 31,000!)
  const comb = engine.combinePortfoliosInCurrency([simBtcInUsd, simTryNative], 'USD', fxSeries, makeConstRf(days, 0));
  approx(comb.capital, 2000.0, 1e-4, 'Combined start capital converts 30,000 TRY / 30 = $1000 + $1000 = $2000');
  // End equity: BTC-USDT ($980) + THYAO.IS (45,000 TRY / 37.5 = $1200) = $2180!
  approx(comb.endEquity, 2180.0, 1.0, 'Combined end equity uses historical end FX rate');
});

