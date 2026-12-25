// BM-052 / BM-054 / BM-055: Personal Strategy Studio — powered by StudioEngine (engine.js)
// Institutional-grade financial modeling: Excess Sharpe (FRED DGS3MO), 5–20Y daily
// adjusted total-return history with strict warm-up separation, 3-way Train/Val/Test
// split, Walk-Forward, DSR, PBO (CSCV), parameter sensitivity, exact per-asset
// rebalancing & itemized costs, cash interest, unified data-integrity validation,
// point-in-time access, signal/execution price separation, and multi-currency FX normalization.
window.TradeStudio = (() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (v, d = 2) => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtSigned = (v, d = 2) => (v > 0.004 ? '+' : '') + nf(v, d);
  const normCcy = (c) => {
    const u = String(c || 'USD').toUpperCase();
    if (u === 'CRYPTO') return 'USDT';
    if (u === 'US') return 'USD';
    return ['USD', 'TRY', 'EUR', 'USDT'].includes(u) ? u : 'USD';
  };
  const ccySymbol = (c) => {
    const u = normCcy(c);
    if (u === 'TRY') return '₺';
    if (u === 'EUR') return '€';
    if (u === 'USDT') return 'USDT';
    return '$';
  };
  const fmtMoney = (v, ccyOrMarket) => `${nf(v, 2)} ${ccySymbol(ccyOrMarket)}`;
  const fmtShort = (v, unit) => {
    const a = Math.abs(v);
    if (unit === '%') return (v > 0.05 ? '+' : '') + nf(v, 1) + '%';
    const suf = ' ' + (['$', '₺', '€', 'USDT'].includes(unit) ? unit : ccySymbol(unit));
    if (a >= 1e6) return nf(v / 1e6, 1) + 'M' + suf;
    if (a >= 1e4) return nf(v / 1e3, 1) + 'k' + suf;
    return Math.round(v).toLocaleString('tr-TR') + suf;
  };
  const fmtDate = d => {
    if (!d) return '—';
    const t = new Date(String(d).slice(0, 10) + 'T12:00:00Z');
    return Number.isNaN(t.getTime()) ? String(d) : t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
  };

  const COLORS = ['#65e4bf', '#a69aff', '#ff899f', '#7bd4f8', '#f7d58b', '#b5f58e', '#ffad7a'];
  const TRIAL_KEY = 'tb_studio_trials_v1';

  const PRESETS = {
    kalkan: {
      label: '🛡️ Kalkan (ABD ETF)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#65e4bf',
      desc: 'Her ay QQQ, SPY ve GLD arasından 200g SMA üstünde en güçlü momentumlu fonu seçer; yoksa BIL (toplam getiri).'
    },
    yarim_kalkan: {
      label: '🛡️ Yarım Kalkan (%50)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 50, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#7bd4f8',
      desc: 'Kalkan ile aynı kural, brüt maruziyeti %50 ile sınırlar; kalan nakit risksiz faizle değerlendirilir.'
    },
    kalkan_v2: {
      label: '🛡️ Kalkan V2 (Vol-Ağırlıklı)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'vol_momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD', 'TLT'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#a69aff',
      desc: 'TLT ekler, getiriyi 63g oynaklığa bölerek daha sakin yükselen lideri seçer.'
    },
    sektor: {
      label: '🏭 Sektör Rotasyonu',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'XLY', 'XLP', 'XLU', 'XLB'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#f7d58b',
      desc: '9 ABD sektör fonu arasında aylık momentum liderini seçer; hiçbiri geçmezse BIL.'
    },
    orkestra: {
      label: '🎻 Orkestra (Genişlik)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'orkestra', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD', 'TLT', 'XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'XLU'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#b5f58e',
      desc: 'SPY 200g üstünde ve çoğunluk sektör güçlüyse sektör lideri, değilse Kalkan V2, ayıdaysa BIL.'
    },
    kirilim: {
      label: '⚡ Kırılım (20/10)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'breakout', rebalance: 'daily',
      symbols: ['QQQ', 'SPY', 'GLD', 'XLK', 'XLF', 'XLE'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 200, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#ffad7a',
      desc: '20 seans zirvesi kırılınca girer, 10 seans dibinde veya rejim zayıflayınca nakde geçer.'
    },
    kaplumbaga_us: {
      label: '🐢 Kaplumbağa ABD (55/20)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'breakout', rebalance: 'daily',
      symbols: ['QQQ', 'SPY', 'GLD', 'NVDA', 'AAPL', 'MSFT'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 200, momDays: 63, breakoutDays: 55, exitDays: 20, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#65e4bf',
      desc: '55 gün zirvesinde girer, 20 gün dibinde çıkar.'
    },
    momentum_3m: {
      label: '🚀 3 Ay Momentum (Hisse)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'JPM', 'WMT'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 100, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#ff899f',
      desc: '100g ortalaması üstündeki hisselerden son 3 ayda en çok yükseleni aylık seçer.'
    },
    swing: {
      label: '🌊 Swing (8 Seans)',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'swing', rebalance: 'daily',
      symbols: ['XLK', 'XLF', 'XLV', 'XLI', 'QQQ', 'SPY'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 100, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#7bd4f8',
      desc: 'Yükseliş trendinde son 5 günde sert düşüp tepki veren varlığı 8 seans taşır.'
    },
    mean_rev: {
      label: '🧲 Ortalamaya Dönüş',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'mean_rev', rebalance: 'daily',
      symbols: ['AAPL', 'MSFT', 'JNJ', 'WMT', 'JPM', 'KO'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 100, momDays: 20, breakoutDays: 20, exitDays: 10, dipPct: 2.0, holdDays: 5,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#a69aff',
      desc: '100g trend üstünde 20g Z-skoru eşik altına inen aşırı satılmış varlığı 5 seans taşır.'
    },
    equal_hold: {
      label: '⚖️ Eşit Ağırlık Sepet',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'equal_hold', rebalance: 'monthly',
      symbols: ['SPY', 'QQQ', 'GLD'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 0, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#f7d58b',
      desc: 'Seçilen tüm varlıkları eşit ağırlıkla taşır ve her varlık için kesin ağırlık farkına göre yeniden dengeler.'
    },
    kaplumbaga_cr: {
      label: '🐢 Kaplumbağa Kripto (30/15)',
      market: 'crypto', portfolioCurrency: 'USD', ruleType: 'breakout', rebalance: 'daily',
      symbols: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'BNB-USDT', 'LINK-USDT'], safeSymbol: '', benchmark: 'BTC-USDT',
      smaDays: 50, momDays: 30, breakoutDays: 30, exitDays: 15, dipPct: 3.0, holdDays: 5,
      fraction: 100, feeFlat: 0, feePct: 0.1, slipPct: 0.1, capital: 1000, range: '5y', color: '#65e4bf',
      desc: 'BTC 50g SMA kalkanı altında 30g Donchian kırılımında girer, 15g dibinde çıkar (365 gün/yıl, gerçek USDT/USD kuru ile USD bazında).'
    },
    major_trend_cr: {
      label: '📈 Major Trend (BTC/ETH)',
      market: 'crypto', portfolioCurrency: 'USD', ruleType: 'sma_trend', rebalance: 'daily',
      symbols: ['BTC-USDT', 'ETH-USDT'], safeSymbol: '', benchmark: 'BTC-USDT',
      smaDays: 50, momDays: 20, breakoutDays: 20, exitDays: 10, dipPct: 3.0, holdDays: 5,
      fraction: 100, feeFlat: 0, feePct: 0.1, slipPct: 0.1, capital: 1000, range: '5y', color: '#a69aff',
      desc: 'Kısa SMA (20g) uzun SMA (50g) üstündeyken güçlü majörü taşır, altında nakde geçer.'
    },
    lider_rot_cr: {
      label: '🏆 Lider Rotasyon (Kripto)',
      market: 'crypto', portfolioCurrency: 'USD', ruleType: 'momentum', rebalance: 'weekly',
      symbols: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'XRP-USDT', 'BNB-USDT', 'SUI-USDT', 'DOGE-USDT', 'LINK-USDT'], safeSymbol: '', benchmark: 'BTC-USDT',
      smaDays: 50, momDays: 30, breakoutDays: 30, exitDays: 15, dipPct: 3.0, holdDays: 5,
      fraction: 100, feeFlat: 0, feePct: 0.1, slipPct: 0.1, capital: 1000, range: '2y', color: '#ff899f',
      desc: 'Haftalık olarak 50g trend üstündeki en güçlü momentumlu kripto liderine döner.'
    },
    custom: {
      label: '✨ Sıfırdan Kendi Stratejim',
      market: 'us', portfolioCurrency: 'USD', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 90, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, range: '5y', color: '#65e4bf',
      desc: 'Tüm varlıkları, para birimini, sinyalleri, risk limitlerini, maliyetleri ve bütçeyi kendin belirle.'
    }
  };

  const QUICK_SYMS = {
    us: ['SPY', 'QQQ', 'GLD', 'TLT', 'BIL', 'SGOV', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'XLK', 'XLF', 'XLE', 'THYAO.IS'],
    crypto: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'BNB-USDT', 'XRP-USDT', 'SUI-USDT', 'DOGE-USDT', 'LINK-USDT', 'AVAX-USDT']
  };

  const barCache = new Map();
  const fxCache = new Map();
  let rfCache = null;
  let host = null;
  let savedList = [];
  let loaded = false;
  let editingId = null;
  let lastValidation = null;
  let chartUnit = 'money';
  let portfolioSim = null;

  const el = id => document.getElementById(id);
  const getEngine = () => {
    if (!window.StudioEngine) throw new Error('Finansal motor (engine.js) yüklenemedi. Sayfayı yenile.');
    return window.StudioEngine;
  };

  function getTrialCount() {
    try {
      const v = Number(localStorage.getItem(TRIAL_KEY) || 0);
      return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
    } catch { return 0; }
  }
  function bumpTrialCount() {
    const next = getTrialCount() + 1;
    try { localStorage.setItem(TRIAL_KEY, String(next)); } catch {}
    return next;
  }
  function resetTrialCount() {
    try { localStorage.setItem(TRIAL_KEY, '0'); } catch {}
  }

  function rangeToYears(range) {
    const m = String(range || '5y').match(/^(\d+)y$/i);
    return m ? Math.max(1, Math.min(20, Number(m[1]))) : 5;
  }

  async function getBacktestBars(symbol, range) {
    const years = rangeToYears(range);
    const key = `${symbol}|${years}y`;
    if (barCache.has(key)) return barCache.get(key);
    const data = await host.fetchMarket({ action: 'backtest_bars', symbol, years });
    if (data && Array.isArray(data.bars) && data.bars.length) {
      barCache.set(key, data);
      return data;
    }
    throw new Error(`${symbol} için doğrulanmış günlük toplam-getiri verisi alınamadı.`);
  }

  async function getRiskFreeSeries() {
    if (rfCache) return rfCache;
    const data = await host.fetchMarket({ action: 'rf_series', years: 20 });
    if (data && Array.isArray(data.series) && data.series.length) {
      rfCache = data;
      return data;
    }
    throw new Error('FRED risksiz faiz (DGS3MO) serisi alınamadı.');
  }

  async function getFxSeries(range, pairs = 'USDTRY,EURUSD,USDTUSD') {
    const years = Math.min(22, Math.max(rangeToYears(range) + 2, 6));
    const key = `${pairs}|${years}y`;
    if (fxCache.has(key)) return fxCache.get(key);
    const data = await host.fetchMarket({ action: 'fx_series', pairs, years });
    if (data && data.pairs && typeof data.pairs === 'object') {
      fxCache.set(key, data);
      return data;
    }
    throw new Error('Döviz kuru (FX) serisi alınamadı.');
  }

  // Compatibility wrapper exposing deterministic simulation through StudioEngine
  function simulate(cfg, barMap, rfSeries, options = {}) {
    const eng = getEngine();
    const risk = eng.normalizeRisk(cfg);
    const ds = barMap.days && barMap.close ? barMap : eng.alignDataset(barMap, { maxGapDays: risk.maxGapDays });
    return eng.runBacktest(cfg, ds, rfSeries, options);
  }

  function renderEquityChart(box, sim, unitMode, onUnitChange) {
    const pts = sim.series;
    const n = pts.length;
    if (n < 2) { box.textContent = 'Grafik için yeterli veri yok.'; return; }
    const isPct = unitMode === 'pct';
    const baseCcy = normCcy(sim.portfolioCurrency || sim.cfg?.portfolioCurrency || (sim.cfg?.market === 'crypto' ? 'USDT' : 'USD'));
    const moneySym = ccySymbol(baseCcy);
    const unit = isPct ? '%' : moneySym;
    const main = pts.map(p => isPct ? p.retPct : p.equity);
    const bench = pts.map(p => isPct ? p.benchPct : p.benchEq);
    const rawLo = Math.min(...main, ...bench), rawHi = Math.max(...main, ...bench);
    const pad = (rawHi - rawLo) * 0.08 || (isPct ? 2 : sim.capital * 0.05);
    const lo = rawLo - pad, hi = rawHi + pad, span = hi - lo || 1;
    const x = i => 8 + (584 * i) / (n - 1);
    const y = v => 176 - ((v - lo) * 154) / span;
    const path = arr => arr.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
    const yLabels = [4, 3, 2, 1, 0].map(k => `<span>${fmtShort(lo + (hi - lo) * k / 4, unit)}</span>`).join('');
    const col = sim.cfg.color || '#65e4bf';

    box.innerHTML = `
      <div class="st-chart-head">
        <div class="tb-values" style="flex:1">
          <div><small class="tb-key" style="--dot:${esc(col)}">${esc(sim.cfg.name || 'Strateji')} (${esc(baseCcy)})</small><b data-st-val></b></div>
          <div><small class="tb-key tb-key2">${esc(sim.bench)} (Toplam Getiri · ${esc(baseCcy)})</small><b data-st-bval></b></div>
          <div><small data-st-when></small><b data-st-held style="font-size:14px"></b><small data-st-meta>Aktif pozisyon</small></div>
        </div>
        <div class="tb-options" role="group" aria-label="Grafik birimi">
          <button type="button" data-stunit="money" aria-pressed="${!isPct}">${esc(moneySym)}</button>
          <button type="button" data-stunit="pct" aria-pressed="${isPct}">%</button>
        </div>
      </div>
      <div class="tb-chart-grid">
        <div class="tb-yaxis" aria-hidden="true"><b class="tb-yunit">${isPct ? 'Getiri (%)' : `Bakiye (${esc(moneySym)})`}</b>${yLabels}</div>
        <div class="tb-canvas">
          <svg viewBox="0 0 600 194" preserveAspectRatio="none" aria-hidden="true">
            ${[22, 60.5, 99, 137.5, 176].map(h => `<path d="M8 ${h}H592" stroke="var(--line)" stroke-dasharray="3 5"/>`).join('')}
            <line x1="8" y1="22" x2="8" y2="176" stroke="rgba(255,255,255,.24)"/>
            <line x1="8" y1="176" x2="592" y2="176" stroke="rgba(255,255,255,.24)"/>
            ${isPct && lo < 0 && hi > 0 ? `<line x1="8" y1="${y(0).toFixed(1)}" x2="592" y2="${y(0).toFixed(1)}" stroke="rgba(255,255,255,.4)" stroke-width="1.2"/>` : ''}
            <path d="${path(bench)}" fill="none" stroke="var(--lilac)" stroke-width="1.8" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>
            <path d="${path(main)}" fill="none" stroke="${esc(col)}" stroke-width="2.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
          </svg>
          <div class="tb-marker"><i style="background:${esc(col)}"></i><i></i></div>
          <input type="range" min="0" max="${n - 1}" value="${n - 1}" aria-label="Tarihe göre simülasyon bakiyesi">
        </div>
      </div>
      <div class="tb-axis tb-axis-pad">
        <span>${fmtDate(pts[0].day)}</span>
        <span>${fmtDate(pts[Math.floor(n / 2)].day)} · Tarih</span>
        <span>${fmtDate(pts[n - 1].day)}</span>
      </div>`;

    const input = box.querySelector('input');
    const marker = box.querySelector('.tb-marker');
    const vEl = box.querySelector('[data-st-val]');
    const bvEl = box.querySelector('[data-st-bval]');
    const wEl = box.querySelector('[data-st-when]');
    const hEl = box.querySelector('[data-st-held]');
    const mEl = box.querySelector('[data-st-meta]');

    function showIdx(i) {
      const p = pts[i];
      wEl.textContent = fmtDate(p.day);
      vEl.textContent = isPct ? `${fmtSigned(p.retPct)}%` : fmtMoney(p.equity, baseCcy);
      vEl.className = p.retPct < -0.005 ? 'neg' : p.retPct > 0.005 ? 'pos' : '';
      bvEl.textContent = isPct ? `${fmtSigned(p.benchPct)}%` : fmtMoney(p.benchEq, baseCcy);
      hEl.textContent = p.held;
      const flags = [];
      if (p.localRetPct != null && Math.abs(p.fxRetPct || 0) > 0.02) {
        flags.push(`Yerel ${fmtSigned(p.localRetPct, 1)}% · Kur ${fmtSigned(p.fxRetPct, 1)}%`);
      }
      if (p.ddPct != null) flags.push(`DD ${nf(p.ddPct, 1)}%`);
      if (p.rfAnnualPct != null) flags.push(`Rf %${nf(p.rfAnnualPct, 2)}`);
      if (p.ddBreaker) flags.push('🛡️ DD Koruması');
      if (p.halted) flags.push('⛔ Eksik Veri Duraklatma');
      mEl.textContent = flags.length ? flags.join(' · ') : 'Aktif pozisyon';
      marker.style.left = (x(i) / 6).toFixed(3) + '%';
      marker.children[0].style.top = (y(main[i]) / 1.94).toFixed(3) + '%';
      marker.children[1].style.top = (y(bench[i]) / 1.94).toFixed(3) + '%';
    }
    input.addEventListener('input', () => showIdx(+input.value));
    for (const b of box.querySelectorAll('[data-stunit]')) {
      b.addEventListener('click', () => onUnitChange(b.dataset.stunit));
    }
    showIdx(n - 1);
  }

  function renderQualityBadge(dq, reliable) {
    const st = dq?.status || (reliable ? 'verified' : 'degraded');
    if (reliable && st === 'verified') {
      return '<span class="st-val-badge good">✅ Veri Doğrulandı (Güvenilir)</span>';
    }
    const lbl = st === 'invalid' ? '⛔ Geçersiz Veri (Güvenilir Değil)'
      : (st === 'stale' ? '⚠️ Güncelliğini Yitirmiş Veri (Güvenilir Değil)' : '⚠️ Düşük Veri Kalitesi (Güvenilir Değil)');
    return `<span class="st-val-badge bad">${lbl}</span>`;
  }

  function renderValidationPanel(val) {
    const box = el('stValPanel');
    if (!box) return;
    const { full, splits, walkForward, sensitivity, pbo, dsr } = val;
    const baseCcy = normCcy(full.portfolioCurrency || full.cfg?.portfolioCurrency || 'USD');
    const ccy = ccySymbol(baseCcy);
    const cb = full.costBreakdown;

    const dsrPct = (dsr.dsr || 0) * 100;
    const dsrCls = dsrPct >= 95 ? 'good' : (dsrPct >= 75 ? 'warn' : 'bad');
    const pboPct = pbo.pbo != null ? pbo.pbo * 100 : null;
    const pboCls = pboPct == null ? '' : (pboPct <= 30 ? 'good' : (pboPct <= 55 ? 'warn' : 'bad'));
    const fragCls = sensitivity.fragility === 'Sağlam' ? 'good' : (sensitivity.fragility === 'Orta' ? 'warn' : 'bad');

    const dq = full.dataQuality || { status: 'verified', reliable: true, warnings: [], perSymbol: {} };
    const perSymList = Object.values(dq.perSymbol || {});
    const statusMap = {
      verified: '<span class="st-val-badge good">Doğrulandı</span>',
      degraded: '<span class="st-val-badge warn">Kısmi/Bozuk</span>',
      stale: '<span class="st-val-badge warn">Güncel Değil</span>',
      invalid: '<span class="st-val-badge bad">Geçersiz</span>'
    };
    const auditRows = perSymList.map(r => {
      const issues = `E:${r.missingCount || 0} · G:${r.invalidCount || 0} · T:${r.duplicateCount || 0} · S:${r.outOfOrderCount || 0}`;
      return `<tr>
        <td><b>${esc(r.symbol)}</b><small>${esc(r.source || '—')}</small></td>
        <td class="num">${esc(r.currency || '—')}</td>
        <td>${esc(r.adjustment_type || '—')}</td>
        <td>${statusMap[r.quality_status] || esc(r.quality_status || '—')}</td>
        <td class="num">${issues}</td>
        <td class="num">${fmtDate(r.lastDay)}<small>${r.available_at ? String(r.available_at).slice(0, 16).replace('T', ' ') + 'Z' : '—'}</small></td>
      </tr>`;
    }).join('');

    const fxPairs = Object.entries(full.fxSummary || {});
    const fxRows = fxPairs.map(([pair, info]) => `<tr>
      <td><b>${esc(pair)}</b><small>${esc(info.symbol || '')}</small></td>
      <td class="num">${nf(info.startRate, 4)}</td>
      <td class="num">${nf(info.endRate, 4)}</td>
      <td class="num ${info.chgPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(info.chgPct, 2)}%</td>
      <td>${statusMap[info.quality_status] || esc(info.quality_status || '—')}</td>
    </tr>`).join('');

    const splitRows = [splits.train, splits.validation, splits.test].map(sp => {
      if (sp.skipped) return `<tr><td>${esc(sp.label)}</td><td colspan="5" class="mute">Yeterli bar yok (${sp.bars} gün)</td></tr>`;
      return `<tr>
        <td><b>${esc(sp.label)}</b><small>${fmtDate(sp.startDay)} → ${fmtDate(sp.endDay)} (${sp.bars}g)</small></td>
        <td class="num ${sp.totalPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(sp.totalPct, 1)}%</td>
        <td class="num">${fmtSigned(sp.benchPct, 1)}%</td>
        <td class="num ${sp.sharpe >= 0.8 ? 'pos' : (sp.sharpe < 0 ? 'neg' : '')}">${nf(sp.sharpe, 2)}</td>
        <td class="num neg">${nf(sp.maxDD, 1)}%</td>
        <td class="num">${nf(sp.cvar95Pct, 2)}%</td>
      </tr>`;
    }).join('');

    const crisisRows = full.crises.length
      ? full.crises.map(c => `<tr>
          <td><b>${esc(c.label)}</b><small>${fmtDate(c.start)} → ${fmtDate(c.end)} (${c.bars}g)</small></td>
          <td class="num ${c.stratRetPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(c.stratRetPct, 1)}%</td>
          <td class="num ${c.benchRetPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(c.benchRetPct, 1)}%</td>
          <td class="num ${c.excessPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(c.excessPct, 1)} puan</td>
          <td class="num neg">${nf(c.maxDDPct, 1)}%</td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="mute">Seçilen dönem bilinen büyük kriz pencereleriyle (2008, 2020, 2022, 2025) çakışmıyor. Daha uzun dönem (5–20 yıl) seç.</td></tr>';

    const wfRows = walkForward.folds.map(f => `<tr>
      <td>Dilim #${f.fold}<small>${fmtDate(f.startDay)} → ${fmtDate(f.endDay)}</small></td>
      <td class="num ${f.totalPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(f.totalPct, 1)}%</td>
      <td class="num">${fmtSigned(f.benchPct, 1)}%</td>
      <td class="num ${f.sharpe >= 0.5 ? 'pos' : (f.sharpe < 0 ? 'neg' : '')}">${nf(f.sharpe, 2)}</td>
      <td class="num neg">${nf(f.maxDD, 1)}%</td>
    </tr>`).join('');

    const sensRows = sensitivity.rows.map(r => `<tr>
      <td>${esc(r.label)}</td>
      <td class="num ${r.sharpe >= 0.8 ? 'pos' : (r.sharpe < 0 ? 'neg' : '')}">${nf(r.sharpe, 2)}</td>
      <td class="num ${r.totalPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(r.totalPct, 1)}%</td>
      <td class="num neg">${nf(r.maxDD, 1)}%</td>
    </tr>`).join('');

    const a = full.assumptions;
    box.innerHTML = `
      <div class="st-val-grid">
        <div class="st-val-card" id="stFxCard">
          <h4>
            <span>💱 Para Birimi Normalizasyonu & Kur Etkisi Ayrıştırması</span>
            <span class="st-val-badge">Portföy: ${esc(baseCcy)} · Varlıklar: ${esc((full.assetCurrencies || [baseCcy]).join(', '))}</span>
          </h4>
          <div class="tk-metrics">
            <div class="tk-mcell"><small>Toplam Getiri (${esc(baseCcy)})</small><b class="num ${full.totalPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(full.totalPct, 2)}%</b></div>
            <div class="tk-mcell"><small>Varlık Yerel Getirisi</small><b class="num ${full.localReturnPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(full.localReturnPct, 2)}%</b></div>
            <div class="tk-mcell"><small>Döviz Kuru Etkisi (FX)</small><b class="num ${full.fxReturnPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(full.fxReturnPct, 2)}%</b></div>
            <div class="tk-mcell"><small>Kur Katkı Farkı</small><b class="num ${full.fxContributionPct >= 0 ? 'pos' : 'neg'}">${fmtSigned(full.fxContributionPct, 2)} puan</b></div>
          </div>
          ${fxRows ? `
          <div class="kf-table-wrap" style="margin-top:10px">
            <table class="kf-table">
              <thead><tr><th>Kur Çifti</th><th>Başlangıç</th><th>Son Kur</th><th>Dönem Değişimi</th><th>Kalite</th></tr></thead>
              <tbody>${fxRows}</tbody>
            </table>
          </div>` : `<p class="note" style="margin:8px 0 0;font-size:12px">Tüm varlıklar portföy para birimi (${esc(baseCcy)}) cinsindedir; kur dönüşümü gerekmedi (kur etkisi %0,00).</p>`}
        </div>

        <div class="st-val-card" id="stQualityCard">
          <h4>
            <span>🛡️ Finansal Veri Bütünlüğü & Point-in-Time Denetimi</span>
            ${renderQualityBadge(dq, full.reliable)}
          </h4>
          ${dq.warnings && dq.warnings.length ? `<div class="st-warn-banner st-warn-bad">⚠️ ${dq.warnings.map(w => esc(w)).join(' · ')}</div>` : ''}
          <div class="kf-table-wrap" style="margin-top:8px">
            <table class="kf-table">
              <thead><tr><th>Sembol / Kaynak</th><th>Para Birimi</th><th>Düzeltme</th><th>Kalite</th><th>Hata (E/G/T/S)</th><th>Son Tarih / Erişim</th></tr></thead>
              <tbody>${auditRows || '<tr><td colspan="6" class="mute">Denetim kaydı yok.</td></tr>'}</tbody>
            </table>
          </div>
          <p class="note" style="margin:6px 0 0;font-size:11.5px">E: Eksik (sıfırla doldurulmaz) · G: Geçersiz (≤0/NaN) · T: Tekrar · S: Sıra bozukluğu · Point-in-time engeli: <b>${dq.pointInTimeBlocked || 0}</b>.</p>
        </div>

        <div class="st-val-card">
          <h4>
            <span>📊 İstatistiksel Doğrulama & Overfitting (Aşırı Uyum) Denetimi</span>
            <span class="st-val-badge ${dsrCls}">DSR: %${nf(dsrPct, 1)} (${dsr.trials} deneme)</span>
          </h4>
          <div class="tk-metrics">
            <div class="tk-mcell"><small>Deflated Sharpe (DSR)</small><b class="num ${dsrPct >= 95 ? 'pos' : ''}">%${nf(dsrPct, 1)}</b></div>
            <div class="tk-mcell"><small>Overfitting Olasılığı (PBO)</small><b class="num ${pboCls === 'bad' ? 'neg' : (pboCls === 'good' ? 'pos' : '')}">${pboPct != null ? '%' + nf(pboPct, 1) : '—'}</b></div>
            <div class="tk-mcell"><small>Bonferroni p-değeri</small><b class="num">${nf(dsr.bonferroniPValue, 3)}</b></div>
            <div class="tk-mcell"><small>Walk-Forward Ort. Sharpe</small><b class="num">${walkForward.meanSharpe != null ? nf(walkForward.meanSharpe, 2) : '—'} (${walkForward.positiveFoldsPct != null ? '%' + nf(walkForward.positiveFoldsPct, 0) + ' poz.' : '—'})</b></div>
            <div class="tk-mcell"><small>Parametre Hassasiyeti</small><b class="num"><span class="st-val-badge ${fragCls}">${esc(sensitivity.fragility)}</span></b></div>
            <div class="tk-mcell"><small>Eşik Null Sharpe (M=${dsr.trials})</small><b class="num">${nf(dsr.expectedMaxSharpeAnn, 2)}</b></div>
          </div>
          <div class="st-trial-bar">
            <span>Kaydedilen strateji/parametre denemesi: <b>M = ${dsr.trials}</b> · Bağımsız Test verisi (%25) PBO ve hassasiyet analizinden tamamen izole edilmiştir.</span>
            <button type="button" id="stResetTrials" class="us-mode">Deneme sayacını sıfırla</button>
          </div>
        </div>

        <div class="st-val-card">
          <h4>
            <span>🧪 Kronolojik 3'lü Bölünme (Train / Validation / Bağımsız Test)</span>
            <span class="st-val-badge good">Sıfır Test Sızıntısı</span>
          </h4>
          <div class="kf-table-wrap">
            <table class="kf-table">
              <thead><tr><th>Dönem</th><th>Strateji</th><th>Kıyas</th><th>Excess Sharpe</th><th>MaxDD</th><th>CVaR %95</th></tr></thead>
              <tbody>${splitRows}</tbody>
            </table>
          </div>
        </div>

        <div class="st-val-card">
          <h4>
            <span>🌪️ Kriz & Piyasa Rejimi Stres Performansı</span>
            <span class="st-val-badge">VaR %95: -${nf(full.var95Pct, 2)}% · CVaR %95: -${nf(full.cvar95Pct, 2)}%</span>
          </h4>
          <div class="kf-table-wrap">
            <table class="kf-table">
              <thead><tr><th>Piyasa Dönemi</th><th>Strateji</th><th>${esc(full.bench)}</th><th>Fark</th><th>MaxDD</th></tr></thead>
              <tbody>${crisisRows}</tbody>
            </table>
          </div>
        </div>

        <div class="st-val-card">
          <h4>
            <span>💸 Maliyet, Devir Hızı (Turnover) ve Risk Olayları</span>
            <span class="st-val-badge">Yıllık Devir: %${nf(full.annualTurnoverPct, 0)}</span>
          </h4>
          <div class="tk-metrics">
            <div class="tk-mcell"><small>Komisyon (Sabit + %)</small><b class="num">${nf(cb.commission, 2)} ${esc(ccy)}</b></div>
            <div class="tk-mcell"><small>Spread / Pip (Yarım)</small><b class="num">${nf(cb.spread, 2)} ${esc(ccy)}</b></div>
            <div class="tk-mcell"><small>Kayma (Slippage)</small><b class="num">${nf(cb.slippage, 2)} ${esc(ccy)}</b></div>
            <div class="tk-mcell"><small>Toplam İşlem Gideri</small><b class="num neg">${nf(cb.total, 2)} ${esc(ccy)}</b></div>
            <div class="tk-mcell"><small>Nakit Faiz Geliri</small><b class="num pos">+${nf(full.totalCashInterest, 2)} ${esc(ccy)}</b></div>
            <div class="tk-mcell"><small>Risk Müdahaleleri</small><b class="num">DD:${full.ddBreakerDays}g · Durak:${full.haltedDays}g</b></div>
          </div>
        </div>

        ${walkForward.folds.length ? `
        <details class="st-risk-box">
          <summary><span>🔁 Walk-Forward Dilimleri (${walkForward.folds.length} adet) & Parametre Hassasiyeti (${sensitivity.variantsCount} varyant)</span><span>Aç / Kapat</span></summary>
          <div class="st-val-grid" style="margin-top:8px">
            <div class="kf-table-wrap">
              <table class="kf-table">
                <thead><tr><th>Walk-Forward Dilimi</th><th>Getiri</th><th>Kıyas</th><th>Excess Sharpe</th><th>MaxDD</th></tr></thead>
                <tbody>${wfRows}</tbody>
              </table>
            </div>
            ${sensitivity.rows.length ? `
            <div>
              <p class="note" style="margin:0 0 6px">Hassasiyet penceresi: ${esc(sensitivity.evaluatedOn)} · Sharpe aralığı: ${nf(sensitivity.minSharpe, 2)} → ${nf(sensitivity.maxSharpe, 2)} (σ=${nf(sensitivity.stdSharpe, 2)})</p>
              <div class="kf-table-wrap">
                <table class="kf-table">
                  <thead><tr><th>Varyant (Train+Val)</th><th>Excess Sharpe</th><th>Getiri</th><th>MaxDD</th></tr></thead>
                  <tbody>${sensRows}</tbody>
                </table>
              </div>
            </div>` : ''}
          </div>
        </details>` : ''}

        <div class="st-val-card">
          <h4><span>📋 Finansal Varsayımlar & Metodoloji Bildirimi (Motor ${esc(full.engineVersion)})</span></h4>
          <ul class="st-assump">
            <li><b>İşlem Zamanlaması & Fiyat Ayrımı:</b> ${esc(a.executionModel)}</li>
            <li><b>Temettü & Bölünmeler:</b> ${esc(a.totalReturnModel)}</li>
            <li><b>Kıyas (Benchmark):</b> ${esc(a.benchmarkParity)}</li>
            <li><b>Para Birimi Normalizasyonu:</b> ${esc(a.currencyModel || '')}</li>
            <li><b>Risksiz Oran & Yıllıklandırma:</b> ${esc(a.riskFreeModel)}</li>
            <li><b>İşlem Maliyeti:</b> ${esc(a.costModel)}</li>
            <li><b>Isınma (Warm-Up) Ayrımı:</b> ${esc(a.warmupSeparation)}</li>
          </ul>
          <div class="st-warn-banner">⚠️ ${esc(a.survivorshipWarning)}</div>
        </div>
      </div>`;

    el('stResetTrials')?.addEventListener('click', () => {
      resetTrialCount();
      el('stSimStatus').textContent = 'Deneme sayacı (M) sıfırlandı. Bir sonraki simülasyon M=1 ile başlayacak.';
    });
  }

  function readFormConfig() {
    const f = el('stForm');
    const market = f.elements.market.value;
    const rawSyms = String(f.elements.symbols.value || '')
      .toUpperCase()
      .split(/[\s,;]+/)
      .map(s => s.trim())
      .filter(s => /^[A-Z0-9.\-\^=]{1,20}$/.test(s));
    const symbols = [...new Set(rawSyms)].slice(0, 15);
    if (!symbols.length) throw new Error('En az 1 geçerli sembol gir (ör. QQQ, SPY, GLD veya BTC-USDT).');
    const fraction = Math.max(10, Math.min(100, Number(f.elements.fraction.value) || 100));
    const portfolioCurrency = normCcy(f.elements.portfolioCurrency?.value || 'USD');
    return {
      name: (f.elements.name.value || '').trim() || 'Özel Stratejim',
      market,
      portfolioCurrency,
      base_preset: f.elements.preset.value || 'custom',
      color: f.elements.color.value || '#65e4bf',
      capital: Math.max(20, Number(f.elements.capital.value) || 1000),
      ruleType: f.elements.ruleType.value,
      rebalance: f.elements.rebalance.value,
      symbols,
      safeSymbol: (f.elements.safeSymbol.value || '').trim().toUpperCase(),
      benchmark: market === 'crypto' ? 'BTC-USDT' : 'SPY',
      smaDays: Number(f.elements.smaDays.value) || 0,
      momDays: Number(f.elements.momDays.value) || 63,
      breakoutDays: Number(f.elements.breakoutDays.value) || 20,
      exitDays: Number(f.elements.exitDays.value) || 10,
      dipPct: Number(f.elements.dipPct.value) || 2.5,
      holdDays: Number(f.elements.holdDays.value) || 8,
      fraction,
      platformId: el('stCostPreset')?.value || (market === 'crypto' ? 'avg_crypto' : 'avg_us'),
      feeFlat: Number(f.elements.feeFlat.value) || 0,
      feePct: Number(f.elements.feePct.value) || 0,
      slipPct: Number(f.elements.slipPct.value) || 0,
      range: f.elements.range.value || '5y',
      risk: {
        maxAssetWeight: Math.max(0.1, Math.min(1, (Number(f.elements.maxAssetWeightPct.value) || 100) / 100)),
        maxSectorWeight: Math.max(0.15, Math.min(1, (Number(f.elements.maxSectorWeightPct.value) || 100) / 100)),
        maxGrossExposure: fraction / 100,
        volTargetAnnual: Math.max(0, Math.min(2, (Number(f.elements.volTargetPct.value) || 0) / 100)),
        maxPairCorr: Math.max(0.1, Math.min(1, Number(f.elements.maxPairCorr.value) || 1)),
        maxDrawdownLimit: Math.max(0, Math.min(0.95, (Number(f.elements.maxDrawdownPct.value) || 0) / 100)),
        ddDeRiskFactor: Math.max(0, Math.min(1, (Number(f.elements.ddDeRiskPct.value) || 50) / 100)),
        spreadBps: Math.max(0, Number(f.elements.spreadBps.value) || 0),
        impactCoeff: 0,
        cashInterestCapture: Math.max(0, Math.min(1, (Number(f.elements.cashInterestPct.value) || 0) / 100))
      }
    };
  }

  function applyPlatformPreset(platformId, silent = false) {
    const f = el('stForm');
    const fees = window.StudioEngine?.PLATFORM_FEES || {};
    const p = fees[platformId];
    if (!f || !p) return;
    f.elements.feeFlat.value = p.feeFlat;
    f.elements.feePct.value = p.feePct;
    f.elements.spreadBps.value = p.spreadBps;
    f.elements.slipPct.value = p.slipPct;
    const noteEl = el('stPlatformNote');
    if (noteEl) noteEl.textContent = `${p.label}: ${p.note}`;
    if (!silent && el('stSimStatus')) {
      el('stSimStatus').textContent = `Platform ücreti yüklendi → ${p.label} (${p.note})`;
    }
  }

  function fillForm(cfg, id = null) {
    editingId = id;
    const f = el('stForm');
    if (!f) return;
    const isCrypto = (cfg.market || 'us') === 'crypto';
    const r = cfg.risk || {};
    const fees = window.StudioEngine?.PLATFORM_FEES || {};
    const defPlat = cfg.platformId && fees[cfg.platformId] ? cfg.platformId : (isCrypto ? 'avg_crypto' : 'avg_us');
    const plat = fees[defPlat];
    f.elements.name.value = cfg.name || '';
    f.elements.market.value = cfg.market || 'us';
    if (f.elements.portfolioCurrency) {
      f.elements.portfolioCurrency.value = normCcy(cfg.portfolioCurrency || 'USD');
    }
    f.elements.ruleType.value = cfg.ruleType || 'momentum';
    f.elements.rebalance.value = cfg.rebalance || 'monthly';
    f.elements.symbols.value = (cfg.symbols || []).join(', ');
    f.elements.safeSymbol.value = cfg.safeSymbol ?? (isCrypto ? '' : 'BIL');
    f.elements.smaDays.value = cfg.smaDays ?? 200;
    f.elements.momDays.value = cfg.momDays ?? 126;
    f.elements.breakoutDays.value = cfg.breakoutDays ?? 20;
    f.elements.exitDays.value = cfg.exitDays ?? 10;
    f.elements.dipPct.value = cfg.dipPct ?? 2.5;
    f.elements.holdDays.value = cfg.holdDays ?? 8;
    f.elements.fraction.value = cfg.fraction ?? 100;
    if (el('stCostPreset')) el('stCostPreset').value = defPlat;
    const usePlatDefaults = !id && !cfg.platformId && plat;
    f.elements.feeFlat.value = usePlatDefaults ? plat.feeFlat : (cfg.feeFlat ?? (plat ? plat.feeFlat : 0));
    f.elements.feePct.value = usePlatDefaults ? plat.feePct : (cfg.feePct ?? (plat ? plat.feePct : 0));
    f.elements.slipPct.value = usePlatDefaults ? plat.slipPct : (cfg.slipPct ?? (plat ? plat.slipPct : 0.05));
    f.elements.capital.value = cfg.capital ?? 1000;
    f.elements.color.value = cfg.color || COLORS[savedList.length % COLORS.length];
    f.elements.range.value = cfg.range || '5y';

    f.elements.maxAssetWeightPct.value = Math.round((r.maxAssetWeight ?? 1) * 100);
    f.elements.maxSectorWeightPct.value = Math.round((r.maxSectorWeight ?? 1) * 100);
    f.elements.volTargetPct.value = Number(((r.volTargetAnnual ?? 0) * 100).toFixed(1));
    f.elements.maxPairCorr.value = r.maxPairCorr ?? 1;
    f.elements.maxDrawdownPct.value = Number(((r.maxDrawdownLimit ?? 0) * 100).toFixed(1));
    f.elements.ddDeRiskPct.value = Math.round((r.ddDeRiskFactor ?? 0.5) * 100);
    f.elements.spreadBps.value = usePlatDefaults ? plat.spreadBps : (r.spreadBps ?? (plat ? plat.spreadBps : 2));
    f.elements.cashInterestPct.value = Math.round((r.cashInterestCapture ?? (isCrypto ? 0 : 0.85)) * 100);
    if (el('stPlatformNote') && plat) el('stPlatformNote').textContent = `${plat.label}: ${plat.note}`;

    el('stSaveBtn').textContent = editingId ? 'Değişiklikleri kaydet' : '+ Portföyüme ekle';
    el('stCancelEdit').hidden = !editingId;
    renderSymChips(f.elements.market.value);
    syncParamVisibility();
  }

  function renderSymChips(market) {
    const box = el('stSymChips');
    if (!box) return;
    const list = QUICK_SYMS[market] || QUICK_SYMS.us;
    const cur = new Set(String(el('stForm')?.elements.symbols.value || '').toUpperCase().split(/[\s,;]+/).filter(Boolean));
    box.innerHTML = list.map(s => `<button type="button" class="tk-chip${market === 'crypto' ? ' crypto' : ''}" data-stsym="${s}" aria-pressed="${cur.has(s)}">${s}</button>`).join('');
  }

  function syncParamVisibility() {
    const f = el('stForm');
    if (!f) return;
    const rt = f.elements.ruleType.value;
    const show = (id, cond) => { const node = el(id); if (node) node.hidden = !cond; };
    show('stFieldBreakout', rt === 'breakout');
    show('stFieldDip', rt === 'swing' || rt === 'mean_rev');
    show('stFieldMom', rt === 'momentum' || rt === 'vol_momentum' || rt === 'orkestra' || rt === 'sma_trend');
  }

  async function runSimulation(cfgOverride = null) {
    const status = el('stSimStatus');
    const out = el('stSimOut');
    try {
      const eng = getEngine();
      const cfg = cfgOverride || readFormConfig();
      const baseCcy = normCcy(cfg.portfolioCurrency || 'USD');
      cfg.portfolioCurrency = baseCcy;
      const range = cfg.range || '5y';
      const allSyms = [...new Set([...cfg.symbols, cfg.benchmark, ...(cfg.safeSymbol ? [cfg.safeSymbol] : [])])];
      const inferredCcys = new Set(allSyms.map(s => eng.inferCurrency(s)));
      const likelyNeedFx = inferredCcys.size > 1 || [...inferredCcys].some(c => c !== baseCcy);

      status.textContent = `${cfg.symbols.length} varlık için düzeltilmiş günlük toplam-getiri verisi, FRED risksiz faiz${likelyNeedFx ? ' ve tarihsel FX kurları' : ''} yükleniyor…`;
      const map = {};
      const [rfRes, prefetchedFx] = await Promise.all([
        getRiskFreeSeries(),
        likelyNeedFx ? getFxSeries(range) : Promise.resolve(null),
        ...allSyms.map(async s => { map[s] = await getBacktestBars(s, range); })
      ]);

      const actualCcys = new Set(allSyms.map(s => normCcy(map[s]?.currency || eng.inferCurrency(s))));
      const needFx = actualCcys.size > 1 || [...actualCcys].some(c => c !== baseCcy);
      const fxSeries = needFx ? (prefetchedFx || await getFxSeries(range)) : null;

      const risk = eng.normalizeRisk(cfg);
      const dataset = eng.alignDataset(map, { dividendMode: 'total_return_adj', maxGapDays: risk.maxGapDays });
      const trials = bumpTrialCount();
      const val = eng.runValidationSuite(cfg, dataset, rfRes, {
        trialCount: trials,
        fxSeries,
        portfolioCurrency: baseCcy
      });
      const sim = val.full;
      lastValidation = val;

      const reqYrs = rangeToYears(range);
      const actualYrs = sim.evalBars / sim.annualizationDays;
      const covNote = actualYrs < reqYrs * 0.85
        ? ` · ⚠️ En kısa sembol (${dataset.bottleneckSymbol}) nedeniyle ${nf(actualYrs, 1)} yıl kapsandı`
        : '';
      const relNote = sim.reliable ? ' · ✅ Veri doğrulandı' : ' · ⚠️ VERİ KALİTESİ YETERSİZ (GÜVENİLİR DEĞİL)';

      status.textContent = `Tamamlandı (${baseCcy}) · ${fmtDate(sim.startDay)} → ${fmtDate(sim.endDay)} (${sim.evalBars} değerlendirme + ${sim.warmupBars}g warm-up · ${sim.annualizationDays}g/yıl · ${rfRes.source})${covNote}${relNote}`;
      const diff = sim.totalPct - sim.benchPct;
      const ccy = ccySymbol(baseCcy);
      out.hidden = false;

      const qBanner = el('stQualityBanner');
      if (qBanner) {
        if (!sim.reliable) {
          qBanner.hidden = false;
          qBanner.innerHTML = `<strong>⚠️ Güvenilir Değil — Veri Kalitesi Yetersiz (${esc(sim.dataQuality?.status || 'degraded')}):</strong> ${esc((sim.dataQuality?.warnings || ['Eksik, bozuk veya güncel olmayan veri tespit edildi.']).join(' · '))}`;
        } else {
          qBanner.hidden = true;
          qBanner.innerHTML = '';
        }
      }

      const kpiItems = [
        [`Dönem sonu (${baseCcy})`, fmtMoney(sim.endEquity, baseCcy), sim.totalPct >= 0 ? 'pos' : 'neg'],
        ['Toplam / CAGR', `${fmtSigned(sim.totalPct, 1)}% · ${fmtSigned(sim.cagrPct, 1)}%/y`, sim.totalPct >= 0 ? 'pos' : 'neg'],
        ['Yerel / Kur Etkisi', `${fmtSigned(sim.localReturnPct, 1)}% / ${fmtSigned(sim.fxReturnPct, 1)}%`, sim.localReturnPct >= 0 ? 'pos' : 'neg'],
        [`${sim.bench} farkı (${baseCcy})`, `${fmtSigned(diff, 1)} puan`, diff >= 0 ? 'pos' : 'neg'],
        ['Excess Sharpe (Rf düşülmüş)', `${nf(sim.sharpe, 2)} (Rf=0: ${nf(sim.sharpeZeroRf, 2)})`, sim.sharpe >= 0.8 ? 'pos' : (sim.sharpe < 0 ? 'neg' : '')],
        ['Max düşüş (DD)', `${nf(sim.maxDD, 1)}%`, 'neg'],
        ['VaR / CVaR (%95)', `-${nf(sim.var95Pct, 2)}% / -${nf(sim.cvar95Pct, 2)}%`, 'neg'],
        ['Devir / Gider', `%${nf(sim.annualTurnoverPct, 0)}/y · ${sim.orders} emir · ${nf(sim.totalFee, 1)} ${ccy}`, ''],
        ['Veri Güvenilirliği', sim.reliable ? '✅ Doğrulandı' : '⚠️ Güvenilir Değil', sim.reliable ? 'pos' : 'neg'],
        ['Güncel sinyal (T+1)', esc(sim.currentSignal), 'pos']
      ];
      el('stKpis').innerHTML = kpiItems.map(([k, v, c]) => `<div class="tk-mcell"><small>${k}</small><b class="num ${c}">${v}</b></div>`).join('');

      const redrawSingle = u => { chartUnit = u; renderEquityChart(el('stChart'), sim, chartUnit, redrawSingle); };
      redrawSingle(chartUnit);
      renderValidationPanel(val);
    } catch (err) {
      out.hidden = true;
      status.textContent = 'Simülasyon yapılamadı: ' + (err?.message || err);
    }
  }

  function renderSavedList() {
    const box = el('stSavedList');
    const sum = el('stPortSummary');
    if (!box || !sum) return;
    const active = savedList.filter(s => s.active !== false);
    // NEVER directly sum different currencies — group active budgets strictly by currency
    const byCcy = {};
    for (const s of active) {
      const ccy = normCcy(s.config?.portfolioCurrency || (s.market === 'crypto' ? 'USDT' : 'USD'));
      byCcy[ccy] = (byCcy[ccy] || 0) + Number(s.capital || 0);
    }
    const ccyEntries = Object.entries(byCcy);
    const sumCards = [
      ['Kayıtlı strateji', `${savedList.length} / 20`, `${active.length} aktif`]
    ];
    if (ccyEntries.length) {
      for (const [ccy, tot] of ccyEntries) {
        sumCards.push([`${ccy} strateji bütçesi`, `${nf(tot, 0)} ${ccySymbol(ccy)}`, 'Aynı para birimi toplamı']);
      }
    } else {
      sumCards.push(['Aktif bütçe', '0 $', 'Farklı kurlar doğrudan toplanmaz']);
    }
    sum.innerHTML = sumCards.map(([k, v, sub]) => `<div class="tk-pbox"><small>${k}</small><b class="num">${v}</b><small>${sub}</small></div>`).join('');

    if (!savedList.length) {
      box.innerHTML = '<div class="note">Henüz kişisel strateji eklemedin. Yukarıdan hazır bir strateji seçip parametreleriyle oyna veya sıfırdan oluşturup <b>+ Portföyüme ekle</b> butonuna bas.</div>';
      el('stCombinedWrap').hidden = true;
      return;
    }

    box.innerHTML = savedList.map(s => {
      const cfg = s.config || {};
      const baseCcy = normCcy(cfg.portfolioCurrency || (s.market === 'crypto' ? 'USDT' : 'USD'));
      const ccy = ccySymbol(baseCcy);
      const syms = Array.isArray(cfg.symbols) ? cfg.symbols.join(', ') : '';
      const depCount = Array.isArray(s.deposits) ? s.deposits.length : 0;
      const riskSummary = cfg.risk && (cfg.risk.maxAssetWeight < 1 || cfg.risk.volTargetAnnual > 0 || cfg.risk.maxDrawdownLimit > 0)
        ? ` · 🛡️ Risk aktif`
        : '';
      return `<article class="st-card${s.active === false ? ' is-paused' : ''}" data-stid="${esc(s.id)}">
        <div class="st-card-top">
          <div class="st-card-title">
            <i style="background:${esc(s.color || '#65e4bf')}"></i>
            <div>
              <strong>${esc(s.name)}</strong>
              <small>${s.market === 'crypto' ? '🪙 Kripto' : '🇺🇸 ABD'} · ${esc(baseCcy)} · ${esc(cfg.ruleType || 'momentum')} · ${esc(cfg.rebalance || 'monthly')} · ${esc(syms)}${riskSummary}</small>
            </div>
          </div>
          <div class="st-card-cap">
            <b class="num">${nf(Number(s.capital || 0), 0)} ${esc(ccy)}</b>
            <small>${s.active === false ? 'Duraklatıldı' : 'Aktif'} · ${depCount} bakiye kaydı</small>
          </div>
        </div>
        <div class="st-card-actions">
          <button type="button" class="us-mode" data-stact="sim">▶ Test et</button>
          <button type="button" class="us-mode" data-stact="edit">✏️ Oyna / Düzenle</button>
          <button type="button" class="us-mode" data-stact="topup" data-delta="250">+250 ${esc(ccy)}</button>
          <button type="button" class="us-mode" data-stact="topup" data-delta="500">+500 ${esc(ccy)}</button>
          <button type="button" class="us-mode" data-stact="topupCustom">+ Tutar ekle</button>
          <button type="button" class="us-mode" data-stact="toggle">${s.active === false ? '▶ Aktifleştir' : '⏸ Duraklat'}</button>
          <button type="button" class="tk-del" data-stact="del">Sil</button>
        </div>
      </article>`;
    }).join('');
  }

  async function runCombinedPortfolio() {
    const active = savedList.filter(s => s.active !== false);
    const status = el('stPortStatus');
    const wrap = el('stCombinedWrap');
    if (!active.length) { status.textContent = 'Önce en az 1 aktif strateji ekle.'; return; }
    const targetCcy = normCcy(el('stCombinedCurrency')?.value || 'USD');
    status.textContent = `${active.length} strateji toplam-getiri, FRED risksiz oran ve tarihsel FX kurlarıyla (${targetCcy}) birlikte simüle ediliyor…`;
    try {
      const eng = getEngine();
      const maxRangeYears = Math.max(...active.map(s => rangeToYears(s.config?.range || '5y')), 5);
      const [rfRes, fxRes] = await Promise.all([
        getRiskFreeSeries(),
        getFxSeries(`${maxRangeYears}y`)
      ]);
      const results = [];
      for (const s of active) {
        const stratCcy = normCcy(s.config?.portfolioCurrency || (s.market === 'crypto' ? 'USDT' : 'USD'));
        const cfg = {
          ...PRESETS.custom,
          ...(s.config || {}),
          name: s.name,
          market: s.market,
          portfolioCurrency: stratCcy,
          capital: Number(s.capital || 1000),
          color: s.color || '#65e4bf'
        };
        const range = cfg.range || '5y';
        const allSyms = [...new Set([...(cfg.symbols || []), cfg.benchmark || (cfg.market === 'crypto' ? 'BTC-USDT' : 'SPY'), ...(cfg.safeSymbol ? [cfg.safeSymbol] : [])])];
        const map = {};
        await Promise.all(allSyms.map(async sym => { map[sym] = await getBacktestBars(sym, range); }));
        const risk = eng.normalizeRisk(cfg);
        const ds = eng.alignDataset(map, { dividendMode: 'total_return_adj', maxGapDays: risk.maxGapDays });
        results.push(eng.runBacktest(cfg, ds, rfRes, { fxSeries: fxRes, portfolioCurrency: stratCcy }));
      }

      // Normalize all strategies into targetCcy via historical daily FX — NEVER directly sum mixed currencies!
      portfolioSim = eng.combinePortfoliosInCurrency(results, targetCcy, fxRes, rfRes);
      const last = portfolioSim.series[portfolioSim.series.length - 1];
      wrap.hidden = false;
      el('stCombinedKpis').innerHTML = [
        [`Başlangıç bütçesi (${targetCcy})`, fmtMoney(portfolioSim.capital, targetCcy), ''],
        [`Birleşik son değer (${targetCcy})`, fmtMoney(last.equity, targetCcy), last.retPct >= 0 ? 'pos' : 'neg'],
        ['Birleşik getiri', `${fmtSigned(last.retPct, 1)}%`, last.retPct >= 0 ? 'pos' : 'neg'],
        ['Yerel / Kur Etkisi', `${fmtSigned(portfolioSim.localReturnPct, 1)}% / ${fmtSigned(portfolioSim.fxReturnPct, 1)}%`, portfolioSim.localReturnPct >= 0 ? 'pos' : 'neg'],
        ['Excess Sharpe', nf(portfolioSim.sharpe, 2), portfolioSim.sharpe >= 0.8 ? 'pos' : ''],
        ['Birleşik MaxDD', `${nf(portfolioSim.maxDD, 1)}%`, 'neg'],
        ['VaR / CVaR (%95)', `-${nf(portfolioSim.var95Pct, 2)}% / -${nf(portfolioSim.cvar95Pct, 2)}%`, 'neg'],
        ['Veri Güvenilirliği', portfolioSim.reliable ? '✅ Doğrulandı' : '⚠️ Güvenilir Değil', portfolioSim.reliable ? 'pos' : 'neg']
      ].map(([k, v, c]) => `<div class="tk-mcell"><small>${k}</small><b class="num ${c}">${v}</b></div>`).join('');
      const redrawComb = u => renderEquityChart(el('stCombinedChart'), portfolioSim, u, redrawComb);
      redrawComb('money');
      status.textContent = `${results.length} strateji ${targetCcy} cinsinde birleştirildi (${fmtDate(portfolioSim.series[0].day)} → ${fmtDate(last.day)})${portfolioSim.reliable ? ' · ✅ Veri doğrulandı' : ' · ⚠️ Veri kalitesi uyarısı'}.`;
    } catch (err) {
      status.textContent = 'Birleşik simülasyon hatası: ' + (err?.message || err);
    }
  }

  async function loadSaved(force = false) {
    if (!host || (!force && loaded)) return;
    const token = host.getToken();
    if (!token) return;
    const sb = host.getSupabase();
    if (!sb) return;
    try {
      const { data, error } = await sb.rpc('st_list', { p_token: token });
      if (!error && Array.isArray(data)) {
        savedList = data;
        loaded = true;
        renderSavedList();
      }
    } catch (_) {}
  }

  async function saveCurrent(e) {
    e.preventDefault();
    const status = el('stSimStatus');
    const sb = host?.getSupabase();
    const token = host?.getToken();
    if (!sb || !token) { status.textContent = 'Kaydetmek için giriş yapmalısın.'; return; }
    try {
      const cfg = readFormConfig();
      status.textContent = 'Strateji kaydediliyor…';
      const { data, error } = await sb.rpc('st_save', {
        p_token: token,
        p_id: editingId,
        p_name: cfg.name,
        p_market: cfg.market,
        p_base_preset: cfg.base_preset,
        p_color: cfg.color,
        p_capital: cfg.capital,
        p_start_day: new Date().toISOString().slice(0, 10),
        p_active: true,
        p_config: cfg
      });
      if (error) throw error;
      savedList = Array.isArray(data) ? data : savedList;
      editingId = null;
      el('stSaveBtn').textContent = '+ Portföyüme ekle';
      el('stCancelEdit').hidden = true;
      renderSavedList();
      status.textContent = `"${cfg.name}" kişisel strateji portföyüne kaydedildi.`;
    } catch (err) {
      status.textContent = 'Kaydedilemedi: ' + (err?.message || err);
    }
  }

  async function handleCardAction(e) {
    const b = e.target.closest('[data-stact]');
    if (!b) return;
    const card = b.closest('[data-stid]');
    if (!card) return;
    const id = card.dataset.stid;
    const item = savedList.find(x => x.id === id);
    if (!item) return;
    const act = b.dataset.stact;
    const sb = host.getSupabase(), token = host.getToken();
    const status = el('stPortStatus');

    if (act === 'sim') {
      const cfg = { ...PRESETS.custom, ...(item.config || {}), name: item.name, market: item.market, capital: Number(item.capital || 1000), color: item.color };
      fillForm(cfg, item.id);
      runSimulation(cfg);
      el('stForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (act === 'edit') {
      const cfg = { ...PRESETS.custom, ...(item.config || {}), name: item.name, market: item.market, capital: Number(item.capital || 1000), color: item.color };
      fillForm(cfg, item.id);
      el('stForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (act === 'topup' || act === 'topupCustom') {
      let delta = Number(b.dataset.delta || 0);
      if (act === 'topupCustom') {
        const raw = window.prompt(`"${item.name}" için eklenecek tutar (azaltmak için eksi gir):`, '500');
        if (raw === null) return;
        delta = Number(String(raw).replace(',', '.'));
      }
      if (!Number.isFinite(delta) || !delta) { status.textContent = 'Geçerli bir tutar gir.'; return; }
      status.textContent = 'Bakiye güncelleniyor…';
      const { data, error } = await sb.rpc('st_add_capital', { p_token: token, p_id: id, p_delta: delta, p_note: `${item.name} bakiye hareketi` });
      if (error) { status.textContent = 'Olmadı: ' + error.message; return; }
      savedList = Array.isArray(data) ? data : savedList;
      renderSavedList();
      status.textContent = `"${item.name}" bütçesi ${delta > 0 ? '+' : ''}${nf(delta, 0)} güncellendi.`;
      return;
    }
    if (act === 'toggle') {
      const nextActive = item.active === false;
      const { data, error } = await sb.rpc('st_save', {
        p_token: token, p_id: item.id, p_name: item.name, p_market: item.market,
        p_base_preset: item.base_preset || 'custom', p_color: item.color || '#65e4bf',
        p_capital: Number(item.capital || 1000), p_start_day: item.start_day,
        p_active: nextActive, p_config: item.config || {}
      });
      if (error) { status.textContent = 'Olmadı: ' + error.message; return; }
      savedList = Array.isArray(data) ? data : savedList;
      renderSavedList();
      return;
    }
    if (act === 'del') {
      if (!window.confirm(`"${item.name}" stratejisini silmek istiyor musun?`)) return;
      const { data, error } = await sb.rpc('st_delete', { p_token: token, p_id: id });
      if (error) { status.textContent = 'Silinemedi: ' + error.message; return; }
      savedList = Array.isArray(data) ? data : savedList;
      if (editingId === id) editingId = null;
      renderSavedList();
      status.textContent = `"${item.name}" silindi.`;
    }
  }

  function mount(api) {
    host = api;
    const root = el('stMount');
    if (!root) return;
    const presetOpts = Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('');
    root.innerHTML = `
      <div class="st-shell">
        <div class="card st-builder">
          <div class="st-head">
            <div>
              <h3>🧪 Strateji Tasarla, Test Et & İstatistiksel Doğrula</h3>
              <p class="note" style="margin:4px 0 0">Temettü/bölünme düzeltmeli (total-return) günlük fiyatlar, FRED 3A risksiz faiz (Excess Sharpe), ayrı warm-up, Train/Val/Test ayrımı, DSR, PBO ve portföy risk limitleriyle güvenilir backtest.</p>
            </div>
          </div>
          <form id="stForm" class="st-form">
            <div class="st-grid">
              <label>Başlangıç şablonu (oynamak için seç)
                <select name="preset" id="stPreset">${presetOpts}</select>
              </label>
              <label>Strateji adı
                <input name="name" type="text" maxlength="80" value="Benim Kalkan Stratejim" required>
              </label>
              <label>Piyasa
                <select name="market">
                  <option value="us">🇺🇸 ABD Hisse / ETF / BIST (252g/yıl)</option>
                  <option value="crypto">🪙 Kripto OKX USDT (365g/yıl)</option>
                </select>
              </label>
              <label>Portföy para birimi
                <select name="portfolioCurrency" id="stPortfolioCurrency" aria-label="Portföy para birimi">
                  <option value="USD" selected>🇺🇸 USD ($ — Varsayılan)</option>
                  <option value="TRY">🇹🇷 TRY (₺ — Tarihsel USD/TRY)</option>
                  <option value="EUR">🇪🇺 EUR (€ — Tarihsel EUR/USD)</option>
                  <option value="USDT">🪙 USDT (Gerçek USDT/USD kuru)</option>
                </select>
              </label>
              <label>Kural motoru
                <select name="ruleType">
                  <option value="momentum">Momentum / Kalkan Lideri</option>
                  <option value="vol_momentum">Oynaklık-Ağırlıklı Momentum (V2)</option>
                  <option value="orkestra">Orkestra (Piyasa Genişliği)</option>
                  <option value="breakout">Donchian Kırılım / Kaplumbağa</option>
                  <option value="sma_trend">SMA Trend Kesişim</option>
                  <option value="swing">Swing (Kısa Geri Çekilme)</option>
                  <option value="mean_rev">Ortalamaya Dönüş (Z-Score Dip)</option>
                  <option value="equal_hold">Eşit Ağırlık Sepet (Al-Tut)</option>
                </select>
              </label>
            </div>

            <div class="st-syms">
              <label>Varlık havuzu (virgülle ayır, en fazla 15 sembol)
                <input name="symbols" type="text" value="QQQ, SPY, GLD" autocapitalize="characters" spellcheck="false" required>
              </label>
              <div class="tk-chips" id="stSymChips" aria-label="Hızlı sembol ekle/çıkar"></div>
            </div>

            <div class="st-params">
              <label>Yeniden dengeleme
                <select name="rebalance">
                  <option value="monthly">Aylık</option>
                  <option value="weekly">Haftalık</option>
                  <option value="daily">Günlük</option>
                </select>
              </label>
              <label>Güvenli liman (opsiyonel)
                <input name="safeSymbol" type="text" value="BIL" placeholder="BIL, SGOV veya boş (Nakit)" autocapitalize="characters" spellcheck="false">
              </label>
              <label>SMA trend filtresi (gün, 0=kapalı)
                <input name="smaDays" type="number" min="0" max="252" step="1" value="200">
              </label>
              <label id="stFieldMom">Momentum / Bakış (gün)
                <input name="momDays" type="number" min="5" max="252" step="1" value="126">
              </label>
              <div id="stFieldBreakout" class="st-pair" hidden>
                <label>Kırılım giriş (gün)<input name="breakoutDays" type="number" min="5" max="120" step="1" value="20"></label>
                <label>Kırılım çıkış (gün)<input name="exitDays" type="number" min="2" max="80" step="1" value="10"></label>
              </div>
              <div id="stFieldDip" class="st-pair" hidden>
                <label>Dip eşiği (% veya Z)<input name="dipPct" type="number" min="0.5" max="25" step="any" value="2.5"></label>
                <label>Tutma süresi (seans)<input name="holdDays" type="number" min="1" max="60" step="1" value="8"></label>
              </div>
              <label>Maks. brüt maruziyet (%)
                <input name="fraction" type="number" min="10" max="100" step="1" value="100">
              </label>
              <label>Başlangıç bütçesi (Portföy para birimi)
                <input name="capital" type="number" min="20" max="10000000" step="any" value="1000" required>
              </label>
              <label>Platform / aracı kurum (ücret otomatik dolar)
                <select id="stCostPreset" aria-label="Platform ve aracı kurum ücret seçimi">
                  <optgroup label="📊 Popüler 10 Platform Ortalaması">
                    <option value="avg_us" selected>📊 ABD Ortalama (5 Platform: $0,50 + 2 bps)</option>
                    <option value="avg_crypto">📊 Kripto Ortalama (5 Platform: %0,20 + 3,4 bps)</option>
                    <option value="avg_bist">📊 BIST Ortalama (Midas + Banka: %0,10 + 5 bps)</option>
                  </optgroup>
                  <optgroup label="🇺🇸 ABD Hisse / ETF Platformları">
                    <option value="midas_us">Midas ABD ($1,50 sabit + 2 bps)</option>
                    <option value="ibkr_pro">Interactive Brokers Pro ($1,00 min + 1 bps)</option>
                    <option value="schwab">Charles Schwab ($0 + 2 bps)</option>
                    <option value="fidelity">Fidelity ($0 + 2 bps)</option>
                    <option value="robinhood">Robinhood ($0 + 3 bps)</option>
                  </optgroup>
                  <optgroup label="🪙 Kripto Spot Borsaları">
                    <option value="okx">OKX Spot (%0,10 + 3 bps)</option>
                    <option value="binance">Binance Spot (%0,10 + 2 bps)</option>
                    <option value="bybit">Bybit Spot (%0,10 + 3 bps)</option>
                    <option value="btcturk">BtcTurk USDT (%0,09 + 5 bps)</option>
                    <option value="paribu">Paribu USDT (%0,10 + 5 bps)</option>
                    <option value="coinbase">Coinbase Advanced (%0,60 + 4 bps)</option>
                  </optgroup>
                  <optgroup label="🇹🇷 BIST Platformları">
                    <option value="midas_bist">Midas BIST (%0 komisyon + 5 bps)</option>
                    <option value="garanti_bist">Garanti BBVA / Banka (%0,205 + 5 bps)</option>
                  </optgroup>
                  <optgroup label="🧪 Kıyas">
                    <option value="zero">Sıfır maliyet (brüt kıyas)</option>
                  </optgroup>
                </select>
              </label>
              <label>Sabit komisyon (emir başı)
                <input name="feeFlat" type="number" min="0" max="100" step="any" value="0.5">
              </label>
              <label>Oransal komisyon (% / işlem)
                <input name="feePct" type="number" min="0" max="5" step="any" value="0">
              </label>
              <label>Spread / Pip farkı (bps, tam)
                <input name="spreadBps" type="number" min="0" max="200" step="any" value="2">
              </label>
              <label>Kayma / Slippage (%)
                <input name="slipPct" type="number" min="0" max="5" step="any" value="0.05">
              </label>
              <label>Test dönemi (günlük + ayrı warm-up)
                <select name="range">
                  <option value="1y">Son 1 yıl</option>
                  <option value="2y">Son 2 yıl</option>
                  <option value="5y" selected>Son 5 yıl (önerilen)</option>
                  <option value="10y">Son 10 yıl (2020 &amp; 2022 krizleri)</option>
                  <option value="15y">Son 15 yıl</option>
                  <option value="20y">Son 20 yıl (2008 GFC dahil)</option>
                </select>
              </label>
              <label>Çizgi rengi
                <input name="color" type="color" value="#65e4bf" style="height:40px;padding:3px">
              </label>
            </div>
            <p class="note" id="stPlatformNote" style="margin:-6px 0 0;font-size:12px"></p>

            <details class="st-risk-box" id="stRiskBox">
              <summary><span>🛡️ Portföy Risk Yönetimi Parametreleri</span><span>Yapılandır</span></summary>
              <div class="st-params">
                <label>Maks. tek varlık ağırlığı (%)
                  <input name="maxAssetWeightPct" type="number" min="10" max="100" step="1" value="100">
                </label>
                <label>Maks. sektör ağırlığı (%)
                  <input name="maxSectorWeightPct" type="number" min="15" max="100" step="1" value="100">
                </label>
                <label>Hedef yıllık volatilite (%, 0=kapalı)
                  <input name="volTargetPct" type="number" min="0" max="150" step="any" value="0">
                </label>
                <label>Maks. korelasyon eşiği (1=kapalı)
                  <input name="maxPairCorr" type="number" min="0.1" max="1" step="any" value="1">
                </label>
                <label>Maks. Drawdown sınırı (%, 0=kapalı)
                  <input name="maxDrawdownPct" type="number" min="0" max="80" step="any" value="0">
                </label>
                <label>DD risk azaltma çarpanı (%)
                  <input name="ddDeRiskPct" type="number" min="0" max="100" step="1" value="50">
                </label>
                <label>Nakit faiz yansıtma (% × Rf)
                  <input name="cashInterestPct" type="number" min="0" max="100" step="1" value="85">
                </label>
              </div>
            </details>

            <div class="st-actions">
              <button type="button" id="stSimBtn" class="st-btn-sec">▶ Gerçek Veri ile Simüle Et &amp; Doğrula</button>
              <button type="submit" id="stSaveBtn" class="st-btn-pri">+ Portföyüme ekle</button>
              <button type="button" id="stCancelEdit" class="us-mode" hidden>Yeni stratejiye dön</button>
            </div>
            <p class="note" id="stSimStatus" role="status" style="margin:4px 0 0">Parametreleri, portföy para birimini, platform ücretini ve risk limitlerini seçip gerçek toplam-getiri verisiyle simüle edebilirsin.</p>
          </form>

          <div id="stSimOut" class="st-simout" hidden>
            <div id="stQualityBanner" class="st-warn-banner st-warn-bad" hidden style="margin:0 0 12px"></div>
            <div class="tk-metrics" id="stKpis"></div>
            <div class="tb-sample" style="margin-top:12px"><div class="tb-plot" id="stChart"></div></div>
            <div id="stValPanel"></div>
          </div>
        </div>

        <div class="card st-portfolio">
          <div class="st-head">
            <div>
              <h3>📚 Kişisel Strateji Portföyüm (Çoklu Strateji)</h3>
              <p class="note" style="margin:4px 0 0">Birden fazla stratejiyi ekle; farklı para birimleri asla doğrudan toplanmaz, seçilen ortak para biriminde tarihsel FX kuruyla birleştirilir.</p>
            </div>
            <div class="st-comb-ctrl">
              <select id="stCombinedCurrency" class="st-ccy-select" aria-label="Birleşik portföy para birimi">
                <option value="USD" selected>Birleşik: USD ($)</option>
                <option value="TRY">Birleşik: TRY (₺)</option>
                <option value="EUR">Birleşik: EUR (€)</option>
                <option value="USDT">Birleşik: USDT</option>
              </select>
              <button type="button" id="stCombinedBtn" class="st-btn-sec">📊 Tümünü Birlikte Simüle Et</button>
            </div>
          </div>
          <div class="tk-psum" id="stPortSummary"></div>
          <p class="note" id="stPortStatus" role="status" style="margin:0 0 10px"></p>
          <div id="stCombinedWrap" hidden style="margin-bottom:14px">
            <div class="tk-metrics" id="stCombinedKpis"></div>
            <div class="tb-sample" style="margin-top:10px"><div class="tb-plot" id="stCombinedChart"></div></div>
          </div>
          <div id="stSavedList" class="st-list"></div>
        </div>
      </div>`;

    const f = el('stForm');
    el('stCostPreset')?.addEventListener('change', () => {
      applyPlatformPreset(el('stCostPreset').value, false);
    });
    el('stPreset').addEventListener('change', () => {
      const k = el('stPreset').value;
      const p = PRESETS[k] || PRESETS.custom;
      fillForm({ ...p, name: k === 'custom' ? 'Yeni Özel Stratejim' : p.label.replace(/^[^\wĞÜŞİÖÇğüşıöç]+/u, '').trim() + ' (Özel)' }, null);
      el('stSimStatus').textContent = p.desc;
    });
    f.elements.market.addEventListener('change', () => {
      const m = f.elements.market.value;
      if (m === 'crypto') {
        f.elements.safeSymbol.value = '';
        f.elements.cashInterestPct.value = 0;
        if (el('stCostPreset')) el('stCostPreset').value = 'avg_crypto';
        applyPlatformPreset('avg_crypto', true);
      } else {
        f.elements.safeSymbol.value = 'BIL';
        f.elements.cashInterestPct.value = 85;
        if (el('stCostPreset')) el('stCostPreset').value = 'avg_us';
        applyPlatformPreset('avg_us', true);
      }
      renderSymChips(m);
    });
    f.elements.ruleType.addEventListener('change', syncParamVisibility);
    el('stSymChips').addEventListener('click', e => {
      const b = e.target.closest('[data-stsym]');
      if (!b) return;
      const sym = b.dataset.stsym;
      const list = String(f.elements.symbols.value || '').toUpperCase().split(/[\s,;]+/).filter(Boolean);
      const idx = list.indexOf(sym);
      if (idx >= 0) list.splice(idx, 1);
      else list.push(sym);
      f.elements.symbols.value = list.join(', ');
      renderSymChips(f.elements.market.value);
    });
    el('stSimBtn').addEventListener('click', () => runSimulation());
    f.addEventListener('submit', saveCurrent);
    el('stCancelEdit').addEventListener('click', () => {
      editingId = null;
      fillForm({ ...PRESETS.kalkan, name: 'Yeni Stratejim' }, null);
    });
    el('stSavedList').addEventListener('click', handleCardAction);
    el('stCombinedBtn').addEventListener('click', runCombinedPortfolio);

    fillForm({ ...PRESETS.kalkan, name: 'Benim Kalkan Stratejim' }, null);
    renderSavedList();
  }

  function openWithPreset(presetKey) {
    const p = PRESETS[presetKey] || PRESETS.kalkan;
    if (el('stPreset')) el('stPreset').value = PRESETS[presetKey] ? presetKey : 'kalkan';
    fillForm({ ...p, name: p.label.replace(/^[^\wĞÜŞİÖÇğüşıöç]+/u, '').trim() + ' (Özel)' }, null);
    el('stSimStatus').textContent = p.desc;
  }

  function clear() {
    savedList = [];
    loaded = false;
    editingId = null;
    lastValidation = null;
    portfolioSim = null;
    if (el('stSimOut')) el('stSimOut').hidden = true;
    if (el('stCombinedWrap')) el('stCombinedWrap').hidden = true;
    renderSavedList();
  }

  return {
    mount,
    loadSaved,
    openWithPreset,
    runSimulation,
    clear,
    presets: PRESETS,
    simulate,
    getLastValidation: () => lastValidation
  };
})();
