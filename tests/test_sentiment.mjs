// BM-056: Deterministic Unit Tests for Multi-Market Experimental Sentiment Engine (sentiment.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sent = require('../sentiment.js');

test('1. Historical-only percentile & Z-score have ZERO lookahead and exclude nulls without zero-fill', () => {
  const base = Array.from({ length: 60 }, (_, i) => 10 + i * 0.5);
  base[20] = null; // missing observation must NEVER be treated as 0!
  const mutatedFuture = base.map((v, i) => (i > 40 ? 99999 : v));

  const p1 = sent.historicalPercentile(base, 40, 40, false);
  const p2 = sent.historicalPercentile(mutatedFuture, 40, 40, false);
  assert.equal(p1, p2, 'Future mutations must never alter historical percentile');

  const z1 = sent.historicalZScore(base, 40, 40, false);
  const z2 = sent.historicalZScore(mutatedFuture, 40, 40, false);
  assert.equal(z1, z2, 'Future mutations must never alter historical Z-score');

  // Verify null was NOT zero-filled: if null had been replaced with 0, mean would drop and z would shift!
  const withZero = base.map(v => (v === null ? 0 : v));
  const zZeroFilled = sent.historicalZScore(withZero, 40, 40, false);
  assert.notEqual(z1, zZeroFilled, 'Missing values must be excluded, never zero-filled');

  // Inverted stress indicator (e.g., VIX / realized volatility): highest value -> lowest sentiment score
  const invP = sent.historicalPercentile(base, 40, 40, true);
  assert.ok(invP < 5, `Inverted maximum should be near 0, got ${invP}`);
});

test('2. Missing components are NEVER treated as 0 and insufficient coverage refuses to produce a score', () => {
  // 5 of 6 available (83%) -> ok, equal weight = 20% each across the 5 available
  const compsOk = [
    { id: 'mom_7d', available: true, percentile: 80, zScore: 1.0 },
    { id: 'mom_30d', available: true, percentile: 60, zScore: 0.2 },
    { id: 'realized_vol', available: true, percentile: 40, zScore: -0.2 },
    { id: 'volume_dev', available: true, percentile: 70, zScore: 0.5 },
    { id: 'funding_rate', available: true, percentile: 50, zScore: 0.0 },
    { id: 'oi_change', available: false, percentile: null, zScore: null }
  ];
  const resOk = sent.computeCompositeSentiment(compsOk, { method: 'percentile' });
  assert.equal(resOk.status, 'ok');
  assert.equal(resOk.availableCount, 5);
  assert.equal(resOk.totalCount, 6);
  // Exact mean of [80, 60, 40, 70, 50] = 60.0 (if missing oi_change had been 0, mean would be 50.0!)
  assert.equal(resOk.score, 60.0, 'Missing component must be excluded, NOT averaged as 0');
  assert.equal(resOk.weightsValidated, false, 'Must explicitly state weights are not financially validated');

  // Low coverage (3/6 = 50% < 80%) -> produces score with low_coverage warning
  const compsLow = [
    { id: 'mom_7d', available: true, percentile: 70, zScore: 0.6 },
    { id: 'mom_30d', available: true, percentile: 50, zScore: 0.0 },
    { id: 'realized_vol', available: true, percentile: 30, zScore: -0.6 },
    { id: 'volume_dev', available: false, percentile: null, zScore: null },
    { id: 'funding_rate', available: false, percentile: null, zScore: null },
    { id: 'oi_change', available: false, percentile: null, zScore: null }
  ];
  const resLow = sent.computeCompositeSentiment(compsLow);
  assert.equal(resLow.status, 'low_coverage');
  assert.equal(resLow.score, 50.0);
  assert.ok(resLow.warnings.some(w => w.includes('Düşük veri kapsamı')));

  // Insufficient coverage (2/6 = 33% < 50% and < 3 components) -> MUST NOT produce composite score!
  const compsBad = compsLow.map((c, idx) => (idx === 2 ? { ...c, available: false, percentile: null, zScore: null } : c));
  const resBad = sent.computeCompositeSentiment(compsBad);
  assert.equal(resBad.status, 'insufficient_coverage');
  assert.equal(resBad.score, null, 'Insufficient coverage must refuse to produce a composite score');
  assert.equal(resBad.zComposite, null);
});

test('3. Configurable weights work, positioning components carry neutral warning, and redundancy detector flags high correlation', () => {
  const comps = [
    { id: 'mom_7d', available: true, percentile: 90, zScore: 1.5 },
    { id: 'mom_30d', available: true, percentile: 80, zScore: 1.0 },
    { id: 'realized_vol', available: true, percentile: 40, zScore: -0.4 },
    { id: 'funding_rate', available: true, percentile: 10, zScore: -1.5 },
    { id: 'oi_change', available: true, percentile: 10, zScore: -1.5 }
  ];

  const withPos = sent.computeCompositeSentiment(comps);
  assert.equal(withPos.score, 46.0);
  assert.ok(withPos.warnings.some(w => w.includes('tek başına olumlu veya olumsuz')), 'Funding/OI must emit non-directional warning');

  // Setting funding_rate & oi_change weights to 0 cleanly removes them from composite
  const withoutPos = sent.computeCompositeSentiment(comps, { weights: { funding_rate: 0, oi_change: 0 } });
  assert.equal(withoutPos.score, 70.0, 'Mean of [90, 80, 40] = 70.0 when positioning weights are 0');

  // Z-score mode produces valid bounded gauge score & exact weighted Z-composite
  const zRes = sent.computeCompositeSentiment(comps, { method: 'zscore', weights: { funding_rate: 0, oi_change: 0 } });
  assert.equal(zRes.zComposite, 0.7);
  assert.ok(zRes.score > 70 && zRes.score < 80);

  // High-correlation redundancy detection
  const a = Array.from({ length: 50 }, (_, i) => Math.sin(i / 5));
  const b = a.map(v => v * 2 + 0.05); // r ≈ +1.0 with a
  const c = Array.from({ length: 50 }, (_, i) => Math.cos(i / 5)); // orthogonal to a
  const red = sent.analyzeRedundancy({ mom_7d: a, mom_30d: b, volume_dev: c }, 0.70);
  assert.equal(red.warnings.length, 1, 'Should flag highly correlated mom_7d <-> mom_30d pair');
  assert.ok(red.warnings[0].r > 0.99);
  assert.ok(red.effectiveN < 3 && red.effectiveN > 1.5, `Effective N (${red.effectiveN}) should reflect redundancy`);
});

test('4. Alternative.me metadata is strictly quarantined to BTC_ONLY and discloses paused surveys', () => {
  const m = sent.ALTERNATIVE_ME_META;
  assert.equal(m.scope, 'BTC_ONLY');
  const sumW = m.publishedWeights.reduce((acc, w) => acc + w.weightPct, 0);
  assert.equal(sumW, 100);
  const survey = m.publishedWeights.find(w => w.key === 'surveys');
  assert.equal(survey.weightPct, 15);
  assert.equal(survey.status, 'paused');
  assert.ok(m.recreationDisclaimer.includes('varsayılmaz'));
  assert.ok(sent.EXPERIMENTAL_DISCLAIMER.includes('Deneysel'));
});
