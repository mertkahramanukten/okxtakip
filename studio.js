// BM-052: Personal Strategy Studio — tweak existing strategies, create custom rules,
// run zero-lookahead simulations on real market_quote data, manage multiple saved
// strategies with independent budgets & balance top-ups.
window.TradeStudio = (() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (v, d = 2) => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtSigned = (v, d = 2) => (v > 0.004 ? '+' : '') + nf(v, d);
  const fmtMoney = (v, market) => nf(v, 2) + (market === 'crypto' ? ' USDT' : ' $');
  const fmtShort = (v, unit) => {
    const a = Math.abs(v);
    if (unit === '%') return (v > 0.05 ? '+' : '') + nf(v, 1) + '%';
    const suf = unit === 'USDT' ? ' USDT' : ' $';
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

  const PRESETS = {
    kalkan: {
      label: '🛡️ Kalkan (ABD ETF)',
      market: 'us', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#65e4bf',
      desc: 'Her ay QQQ, SPY ve GLD arasından 200g SMA üstünde en güçlü momentumlu fonu seçer; yoksa BIL.'
    },
    yarim_kalkan: {
      label: '🛡️ Yarım Kalkan (%50)',
      market: 'us', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 50, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#7bd4f8',
      desc: 'Kalkan ile aynı kural, yeni girişte nakdin %50’sini kullanır.'
    },
    kalkan_v2: {
      label: '🛡️ Kalkan V2 (Vol-Ağırlıklı)',
      market: 'us', ruleType: 'vol_momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD', 'TLT'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#a69aff',
      desc: 'TLT ekler, getiriyi 63g oynaklığa bölerek daha sakin yükselen lideri seçer.'
    },
    sektor: {
      label: '🏭 Sektör Rotasyonu',
      market: 'us', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'XLY', 'XLP', 'XLU', 'XLB'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#f7d58b',
      desc: '9 ABD sektör fonu arasında aylık momentum liderini seçer; hiçbiri geçmezse BIL.'
    },
    orkestra: {
      label: '🎻 Orkestra (Genişlik)',
      market: 'us', ruleType: 'orkestra', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD', 'TLT', 'XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'XLU'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 126, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#b5f58e',
      desc: 'SPY 200g üstünde ve çoğunluk sektör güçlüyse sektör lideri, değilse Kalkan V2, ayıdaysa BIL.'
    },
    kirilim: {
      label: '⚡ Kırılım (20/10)',
      market: 'us', ruleType: 'breakout', rebalance: 'daily',
      symbols: ['QQQ', 'SPY', 'GLD', 'XLK', 'XLF', 'XLE'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 200, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#ffad7a',
      desc: '20 seans zirvesi kırılınca girer, 10 seans dibinde veya rejim zayıflayınca nakde geçer.'
    },
    kaplumbaga_us: {
      label: '🐢 Kaplumbağa ABD (55/20)',
      market: 'us', ruleType: 'breakout', rebalance: 'daily',
      symbols: ['QQQ', 'SPY', 'GLD', 'NVDA', 'AAPL', 'MSFT'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 200, momDays: 63, breakoutDays: 55, exitDays: 20, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#65e4bf',
      desc: '55 gün zirvesinde girer, 20 gün dibinde çıkar.'
    },
    momentum_3m: {
      label: '🚀 3 Ay Momentum (Hisse)',
      market: 'us', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'JPM', 'WMT'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 100, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#ff899f',
      desc: '100g ortalaması üstündeki hisselerden son 3 ayda en çok yükseleni aylık seçer.'
    },
    swing: {
      label: '🌊 Swing (8 Seans)',
      market: 'us', ruleType: 'swing', rebalance: 'daily',
      symbols: ['XLK', 'XLF', 'XLV', 'XLI', 'QQQ', 'SPY'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 100, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#7bd4f8',
      desc: 'Yükseliş trendinde son 5 günde sert düşüp tepki veren varlığı 8 seans taşır.'
    },
    mean_rev: {
      label: '🧲 Ortalamaya Dönüş',
      market: 'us', ruleType: 'mean_rev', rebalance: 'daily',
      symbols: ['AAPL', 'MSFT', 'JNJ', 'WMT', 'JPM', 'KO'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 100, momDays: 20, breakoutDays: 20, exitDays: 10, dipPct: 2.0, holdDays: 5,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#a69aff',
      desc: '100g trend üstünde 20g Z-skoru eşik altına inen aşırı satılmış varlığı 5 seans taşır.'
    },
    equal_hold: {
      label: '⚖️ Eşit Ağırlık Sepet',
      market: 'us', ruleType: 'equal_hold', rebalance: 'monthly',
      symbols: ['SPY', 'QQQ', 'GLD'], safeSymbol: '', benchmark: 'SPY',
      smaDays: 0, momDays: 63, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#f7d58b',
      desc: 'Seçilen tüm varlıkları eşit ağırlıkla taşır ve seçilen dönemde yeniden dengeler.'
    },
    kaplumbaga_cr: {
      label: '🐢 Kaplumbağa Kripto (30/15)',
      market: 'crypto', ruleType: 'breakout', rebalance: 'daily',
      symbols: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'BNB-USDT', 'LINK-USDT'], safeSymbol: '', benchmark: 'BTC-USDT',
      smaDays: 50, momDays: 30, breakoutDays: 30, exitDays: 15, dipPct: 3.0, holdDays: 5,
      fraction: 100, feeFlat: 0, slipPct: 0.2, capital: 1000, color: '#65e4bf',
      desc: 'BTC 50g SMA kalkanı altında 30g Donchian kırılımında girer, 15g dibinde çıkar.'
    },
    major_trend_cr: {
      label: '📈 Major Trend (BTC/ETH)',
      market: 'crypto', ruleType: 'sma_trend', rebalance: 'daily',
      symbols: ['BTC-USDT', 'ETH-USDT'], safeSymbol: '', benchmark: 'BTC-USDT',
      smaDays: 50, momDays: 20, breakoutDays: 20, exitDays: 10, dipPct: 3.0, holdDays: 5,
      fraction: 100, feeFlat: 0, slipPct: 0.2, capital: 1000, color: '#a69aff',
      desc: 'Kısa SMA (20g) uzun SMA (50g) üstündeyken güçlü majörü taşır, altında nakde geçer.'
    },
    lider_rot_cr: {
      label: '🏆 Lider Rotasyon (Kripto)',
      market: 'crypto', ruleType: 'momentum', rebalance: 'weekly',
      symbols: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'XRP-USDT', 'BNB-USDT', 'SUI-USDT', 'DOGE-USDT', 'LINK-USDT'], safeSymbol: '', benchmark: 'BTC-USDT',
      smaDays: 50, momDays: 30, breakoutDays: 30, exitDays: 15, dipPct: 3.0, holdDays: 5,
      fraction: 100, feeFlat: 0, slipPct: 0.2, capital: 1000, color: '#ff899f',
      desc: 'Haftalık olarak 50g trend üstündeki en güçlü momentumlu kripto liderine döner.'
    },
    custom: {
      label: '✨ Sıfırdan Kendi Stratejim',
      market: 'us', ruleType: 'momentum', rebalance: 'monthly',
      symbols: ['QQQ', 'SPY', 'GLD'], safeSymbol: 'BIL', benchmark: 'SPY',
      smaDays: 200, momDays: 90, breakoutDays: 20, exitDays: 10, dipPct: 2.5, holdDays: 8,
      fraction: 100, feeFlat: 1.5, slipPct: 0.1, capital: 1000, color: '#65e4bf',
      desc: 'Tüm varlıkları, sinyalleri, komisyonu ve bütçeyi kendin belirle.'
    }
  };

  const QUICK_SYMS = {
    us: ['SPY', 'QQQ', 'GLD', 'TLT', 'BIL', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'XLK', 'XLF', 'XLE', 'XLV', 'THYAO.IS'],
    crypto: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT', 'BNB-USDT', 'XRP-USDT', 'SUI-USDT', 'DOGE-USDT', 'LINK-USDT', 'AVAX-USDT']
  };

  const barCache = new Map();
  let host = null;
  let savedList = [];
  let loaded = false;
  let editingId = null;
  let lastSim = null;
  let chartUnit = 'money'; // 'money' | 'pct'
  let portfolioSim = null;

  const el = id => document.getElementById(id);

  function mean(arr) {
    if (!arr.length) return NaN;
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }
  function stdev(arr) {
    if (arr.length < 2) return NaN;
    const m = mean(arr);
    let ss = 0;
    for (let i = 0; i < arr.length; i++) ss += (arr[i] - m) ** 2;
    return Math.sqrt(ss / (arr.length - 1));
  }

  async function getBars(symbol, range) {
    const key = `${symbol}|${range}`;
    if (barCache.has(key)) return barCache.get(key);
    const data = await host.fetchMarket({ action: 'chart', symbol, range });
    const pts = (data && Array.isArray(data.points) ? data.points : [])
      .filter(p => p && p.date && Number.isFinite(Number(p.close)) && Number(p.close) > 0)
      .map(p => ({ day: String(p.date).slice(0, 10), close: Number(p.close) }));
    if (pts.length < 15) throw new Error(`${symbol} için yeterli geçmiş fiyat yok (${pts.length} gün)`);
    barCache.set(key, pts);
    return pts;
  }

  function alignSeries(map) {
    const syms = Object.keys(map);
    const daySets = syms.map(s => new Map(map[s].map(p => [p.day, p.close])));
    const baseDays = map[syms[0]].map(p => p.day);
    const common = baseDays.filter(d => daySets.every(m => m.has(d))).sort();
    const closes = {};
    for (let k = 0; k < syms.length; k++) {
      closes[syms[k]] = common.map(d => daySets[k].get(d));
    }
    return { days: common, closes };
  }

  // Zero-lookahead daily simulation: decision at close i, execution at close i+1 (next bar).
  function simulate(cfg, aligned) {
    const { days, closes } = aligned;
    const n = days.length;
    const pool = cfg.symbols.filter(s => closes[s]);
    const bench = closes[cfg.benchmark] ? cfg.benchmark : pool[0];
    const safe = cfg.safeSymbol && closes[cfg.safeSymbol] ? cfg.safeSymbol : '';
    const smaD = Math.max(0, Math.min(250, Number(cfg.smaDays) || 0));
    const momD = Math.max(5, Math.min(252, Number(cfg.momDays) || 63));
    const boD = Math.max(5, Math.min(120, Number(cfg.breakoutDays) || 20));
    const exD = Math.max(2, Math.min(80, Number(cfg.exitDays) || 10));
    const dipP = Math.max(0.5, Math.min(25, Number(cfg.dipPct) || 2.5));
    const holdD = Math.max(1, Math.min(60, Number(cfg.holdDays) || 8));
    const frac = Math.max(0.1, Math.min(1, (Number(cfg.fraction) || 100) / 100));
    const feeFlat = Math.max(0, Number(cfg.feeFlat) || 0);
    const slip = Math.max(0, Number(cfg.slipPct) || 0) / 100;
    const cap0 = Math.max(20, Number(cfg.capital) || 1000);

    const warmup = Math.min(Math.max(20, smaD, momD, boD + 1), Math.max(5, n - 15));
    if (n - warmup < 5) throw new Error('Seçilen aralık ve indikatör penceresi için yeterli ortak işlem günü yok.');

    const tail = (s, i, len, lag = 0) => closes[s].slice(Math.max(0, i + 1 - len - lag), i + 1 - lag);
    const upSma = (s, i, len = smaD) => !len || closes[s][i] > mean(tail(s, i, Math.min(len, i + 1)));
    const ret = (s, i, len) => {
      const idx = Math.max(0, i - len);
      return closes[s][i] / closes[s][idx] - 1;
    };
    const momScore = (s, i) => {
      const ws = [Math.max(10, Math.round(momD * 0.5)), momD, Math.min(i, Math.round(momD * 2))];
      return mean(ws.map(w => ret(s, i, Math.min(w, i))));
    };
    const vol63 = (s, i) => {
      const len = Math.min(63, i);
      const rs = [];
      for (let k = i - len + 1; k <= i; k++) rs.push(closes[s][k] / closes[s][k - 1] - 1);
      return Math.max(0.002, stdev(rs) || 0.01);
    };

    const isNewPeriod = (i) => {
      if (cfg.rebalance === 'daily') return true;
      if (i <= warmup) return true;
      if (cfg.rebalance === 'monthly') return days[i].slice(0, 7) !== days[i - 1].slice(0, 7);
      // weekly: ISO week jump (Monday or >3 day gap)
      const prev = new Date(days[i - 1] + 'T12:00:00Z').getUTCDay();
      const cur = new Date(days[i] + 'T12:00:00Z').getUTCDay();
      return cur < prev || (new Date(days[i] + 'T12:00:00Z') - new Date(days[i - 1] + 'T12:00:00Z')) > 4 * 86400000;
    };

    const pickBest = (cands, scoreFn, fallback = '') => {
      let best = fallback, hi = -Infinity;
      for (const s of cands) {
        const v = scoreFn(s);
        if (Number.isFinite(v) && v > hi) { hi = v; best = s; }
      }
      return best;
    };

    let cash = cap0, invested = 0, held = '', age = 0, orders = 0, totalFee = 0;
    let high = cap0, maxDD = 0;
    let nextTarget = '';
    const series = [];
    const benchBase = closes[bench][warmup];
    let equalWeights = null; // for equal_hold multi-asset basket

    function decide(i, currentHeld) {
      const bullRegime = upSma(bench, i, smaD);
      if (cfg.ruleType === 'equal_hold') return '__BASKET__';
      if (cfg.ruleType === 'momentum' || cfg.ruleType === 'vol_momentum') {
        const safeScore = safe ? momScore(safe, i) : 0;
        const cands = pool.filter(s => upSma(s, i, smaD) && momScore(s, i) > safeScore);
        if (cfg.ruleType === 'vol_momentum') {
          return pickBest(cands, s => momScore(s, i) / vol63(s, i), safe);
        }
        return pickBest(cands, s => momScore(s, i), safe);
      }
      if (cfg.ruleType === 'orkestra') {
        if (!bullRegime) return safe;
        const aboveCnt = pool.filter(s => upSma(s, i, smaD)).length;
        const safeScore = safe ? momScore(safe, i) : 0;
        const cands = pool.filter(s => upSma(s, i, smaD) && momScore(s, i) > safeScore);
        if (aboveCnt >= Math.ceil(pool.length * 0.6)) {
          return pickBest(cands, s => momScore(s, i), safe);
        }
        return pickBest(cands, s => momScore(s, i) / vol63(s, i), safe);
      }
      if (cfg.ruleType === 'sma_trend') {
        const fastLen = Math.max(5, Math.min(momD, Math.max(10, Math.round((smaD || 50) * 0.4))));
        const slowLen = Math.max(fastLen + 5, smaD || 50);
        const cands = pool.filter(s => mean(tail(s, i, fastLen)) > mean(tail(s, i, slowLen)));
        return pickBest(cands, s => mean(tail(s, i, fastLen)) / mean(tail(s, i, slowLen)) - 1, safe);
      }
      if (cfg.ruleType === 'breakout') {
        if (!bullRegime) return safe;
        if (currentHeld && currentHeld !== safe) {
          const lowN = Math.min(...tail(currentHeld, i, exD, 1));
          if (closes[currentHeld][i] < lowN) return safe;
          return currentHeld;
        }
        const broke = pool.filter(s => closes[s][i] > Math.max(...tail(s, i, boD, 1)));
        return pickBest(broke, s => closes[s][i] / Math.max(...tail(s, i, boD, 1)), safe);
      }
      if (cfg.ruleType === 'swing') {
        if (currentHeld && currentHeld !== safe) return age >= holdD ? safe : currentHeld;
        if (!bullRegime) return safe;
        const cands = pool.filter(s => upSma(s, i, smaD || 100) && ret(s, i, 5) < -(dipP / 100) && ret(s, i, 1) > 0);
        return pickBest(cands, s => -ret(s, i, 5), safe);
      }
      if (cfg.ruleType === 'mean_rev') {
        if (currentHeld && currentHeld !== safe) return age >= holdD ? safe : currentHeld;
        const zOf = s => {
          const t = tail(s, i, Math.min(20, i + 1));
          const sd = stdev(t);
          return sd > 0 ? (closes[s][i] - mean(t)) / sd : 0;
        };
        const cands = pool.filter(s => upSma(s, i, smaD || 100) && zOf(s) < -dipP);
        return pickBest(cands, s => -zOf(s), safe);
      }
      return safe;
    }

    for (let i = warmup; i < n; i++) {
      // Mark-to-market from previous close i-1 to i
      if (i > warmup) {
        if (held === '__BASKET__' && equalWeights) {
          let tot = 0;
          for (const s of pool) {
            equalWeights[s] *= closes[s][i] / closes[s][i - 1];
            tot += equalWeights[s];
          }
          invested = tot;
          age++;
        } else if (held) {
          invested *= closes[held][i] / closes[held][i - 1];
          age++;
        }
      }

      // Execute signal frozen at previous close (no lookahead!)
      if (i > warmup) {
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
              age = 0;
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
            age = 0;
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
              age = 0;
            }
          }
        }
      }

      const eq = cash + invested;
      high = Math.max(high, eq);
      const dd = 100 * (eq / high - 1);
      maxDD = Math.min(maxDD, dd);
      const benchEq = cap0 * (closes[bench][i] / benchBase);
      series.push({
        day: days[i],
        equity: eq,
        retPct: (eq / cap0 - 1) * 100,
        benchEq,
        benchPct: (benchEq / cap0 - 1) * 100,
        held: held === '__BASKET__' ? pool.join('+') : (held || 'Nakit')
      });

      // Compute signal at close i for execution at i+1
      if (isNewPeriod(i) || cfg.ruleType === 'breakout' || cfg.ruleType === 'swing' || cfg.ruleType === 'mean_rev') {
        nextTarget = decide(i, held);
      }
    }

    const dailyRets = [];
    for (let k = 1; k < series.length; k++) dailyRets.push(series[k].equity / series[k - 1].equity - 1);
    const ann = cfg.market === 'crypto' ? 365 : 252;
    const sd = stdev(dailyRets);
    const sharpe = sd > 0 ? (mean(dailyRets) / sd) * Math.sqrt(ann) : 0;
    const last = series[series.length - 1];
    return {
      cfg,
      bench,
      series,
      capital: cap0,
      endEquity: last.equity,
      totalPct: last.retPct,
      benchPct: last.benchPct,
      maxDD,
      sharpe,
      orders,
      totalFee,
      currentSignal: nextTarget === '__BASKET__' ? pool.join(' + ') : (nextTarget || 'Nakit'),
      startDay: series[0].day,
      endDay: last.day
    };
  }

  function renderEquityChart(box, sim, unitMode, onUnitChange) {
    const pts = sim.series;
    const n = pts.length;
    if (n < 2) { box.textContent = 'Grafik için yeterli veri yok.'; return; }
    const isPct = unitMode === 'pct';
    const unit = isPct ? '%' : (sim.cfg.market === 'crypto' ? 'USDT' : '$');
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
          <div><small class="tb-key" style="--dot:${esc(col)}">${esc(sim.cfg.name || 'Strateji')}</small><b data-st-val></b></div>
          <div><small class="tb-key tb-key2">${esc(sim.bench)} (Kıyas)</small><b data-st-bval></b></div>
          <div><small data-st-when></small><b data-st-held style="font-size:15px"></b><small>Aktif pozisyon</small></div>
        </div>
        <div class="tb-options" role="group" aria-label="Grafik birimi">
          <button type="button" data-stunit="money" aria-pressed="${!isPct}">${sim.cfg.market === 'crypto' ? 'USDT' : '$'}</button>
          <button type="button" data-stunit="pct" aria-pressed="${isPct}">%</button>
        </div>
      </div>
      <div class="tb-chart-grid">
        <div class="tb-yaxis" aria-hidden="true"><b class="tb-yunit">${isPct ? 'Getiri (%)' : `Bakiye (${unit})`}</b>${yLabels}</div>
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

    function showIdx(i) {
      const p = pts[i];
      wEl.textContent = fmtDate(p.day);
      vEl.textContent = isPct ? `${fmtSigned(p.retPct)}%` : fmtMoney(p.equity, sim.cfg.market);
      vEl.className = p.retPct < -0.005 ? 'neg' : p.retPct > 0.005 ? 'pos' : '';
      bvEl.textContent = isPct ? `${fmtSigned(p.benchPct)}%` : fmtMoney(p.benchEq, sim.cfg.market);
      hEl.textContent = p.held;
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
    return {
      name: (f.elements.name.value || '').trim() || 'Özel Stratejim',
      market,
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
      fraction: Number(f.elements.fraction.value) || 100,
      feeFlat: Number(f.elements.feeFlat.value) || 0,
      slipPct: Number(f.elements.slipPct.value) || 0.1,
      range: f.elements.range.value || '2y'
    };
  }

  function fillForm(cfg, id = null) {
    editingId = id;
    const f = el('stForm');
    if (!f) return;
    f.elements.name.value = cfg.name || '';
    f.elements.market.value = cfg.market || 'us';
    f.elements.ruleType.value = cfg.ruleType || 'momentum';
    f.elements.rebalance.value = cfg.rebalance || 'monthly';
    f.elements.symbols.value = (cfg.symbols || []).join(', ');
    f.elements.safeSymbol.value = cfg.safeSymbol ?? (cfg.market === 'us' ? 'BIL' : '');
    f.elements.smaDays.value = cfg.smaDays ?? 200;
    f.elements.momDays.value = cfg.momDays ?? 126;
    f.elements.breakoutDays.value = cfg.breakoutDays ?? 20;
    f.elements.exitDays.value = cfg.exitDays ?? 10;
    f.elements.dipPct.value = cfg.dipPct ?? 2.5;
    f.elements.holdDays.value = cfg.holdDays ?? 8;
    f.elements.fraction.value = cfg.fraction ?? 100;
    f.elements.feeFlat.value = cfg.feeFlat ?? (cfg.market === 'crypto' ? 0 : 1.5);
    f.elements.slipPct.value = cfg.slipPct ?? (cfg.market === 'crypto' ? 0.2 : 0.1);
    f.elements.capital.value = cfg.capital ?? 1000;
    f.elements.color.value = cfg.color || COLORS[savedList.length % COLORS.length];
    f.elements.range.value = cfg.range || '2y';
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
      const cfg = cfgOverride || readFormConfig();
      status.textContent = `${cfg.symbols.length} varlık için gerçek fiyatlar yükleniyor…`;
      const allSyms = [...new Set([...cfg.symbols, cfg.benchmark, ...(cfg.safeSymbol ? [cfg.safeSymbol] : [])])];
      const map = {};
      await Promise.all(allSyms.map(async s => { map[s] = await getBars(s, cfg.range || '2y'); }));
      const aligned = alignSeries(map);
      const sim = simulate(cfg, aligned);
      lastSim = sim;
      status.textContent = `Tamamlandı · ${fmtDate(sim.startDay)} → ${fmtDate(sim.endDay)} (${sim.series.length} işlem günü · sıfır lookahead)`;
      const diff = sim.totalPct - sim.benchPct;
      const ccy = cfg.market === 'crypto' ? 'USDT' : '$';
      out.hidden = false;
      el('stKpis').innerHTML = [
        ['Dönem sonu', fmtMoney(sim.endEquity, cfg.market), sim.totalPct >= 0 ? 'pos' : 'neg'],
        ['Net getiri', `${fmtSigned(sim.totalPct)}%`, sim.totalPct >= 0 ? 'pos' : 'neg'],
        [`${sim.bench} farkı`, `${fmtSigned(diff)} puan`, diff >= 0 ? 'pos' : 'neg'],
        ['Max düşüş (DD)', `${nf(sim.maxDD, 1)}%`, 'neg'],
        ['Sharpe', nf(sim.sharpe, 2), sim.sharpe >= 1 ? 'pos' : ''],
        ['İşlem / Gider', `${sim.orders} emir · ${nf(sim.totalFee, 1)} ${ccy}`, ''],
        ['Güncel sinyal', esc(sim.currentSignal), 'pos']
      ].map(([k, v, c]) => `<div class="tk-mcell"><small>${k}</small><b class="num ${c}">${v}</b></div>`).join('');
      const redrawSingle = u => { chartUnit = u; renderEquityChart(el('stChart'), sim, chartUnit, redrawSingle); };
      redrawSingle(chartUnit);
    } catch (err) {
      status.textContent = 'Simülasyon yapılamadı: ' + (err?.message || err);
    }
  }

  function renderSavedList() {
    const box = el('stSavedList');
    const sum = el('stPortSummary');
    if (!box || !sum) return;
    const active = savedList.filter(s => s.active !== false);
    const totalUs = active.filter(s => s.market !== 'crypto').reduce((a, s) => a + Number(s.capital || 0), 0);
    const totalCr = active.filter(s => s.market === 'crypto').reduce((a, s) => a + Number(s.capital || 0), 0);
    sum.innerHTML = [
      ['Kayıtlı strateji', `${savedList.length} / 20`, `${active.length} aktif`],
      ['ABD strateji bütçesi', `${nf(totalUs, 0)} $`, 'Çoklu strateji toplamı'],
      ['Kripto strateji bütçesi', `${nf(totalCr, 0)} USDT`, 'Çoklu strateji toplamı']
    ].map(([k, v, sub]) => `<div class="tk-pbox"><small>${k}</small><b class="num">${v}</b><small>${sub}</small></div>`).join('');

    if (!savedList.length) {
      box.innerHTML = '<div class="note">Henüz kişisel strateji eklemedin. Yukarıdan hazır bir strateji seçip parametreleriyle oyna veya sıfırdan oluşturup <b>+ Portföyüme ekle</b> butonuna bas.</div>';
      el('stCombinedWrap').hidden = true;
      return;
    }

    box.innerHTML = savedList.map(s => {
      const cfg = s.config || {};
      const ccy = s.market === 'crypto' ? 'USDT' : '$';
      const syms = Array.isArray(cfg.symbols) ? cfg.symbols.join(', ') : '';
      const depCount = Array.isArray(s.deposits) ? s.deposits.length : 0;
      return `<article class="st-card${s.active === false ? ' is-paused' : ''}" data-stid="${esc(s.id)}">
        <div class="st-card-top">
          <div class="st-card-title">
            <i style="background:${esc(s.color || '#65e4bf')}"></i>
            <div>
              <strong>${esc(s.name)}</strong>
              <small>${s.market === 'crypto' ? '🪙 Kripto' : '🇺🇸 ABD'} · ${esc(cfg.ruleType || 'momentum')} · ${esc(cfg.rebalance || 'monthly')} · ${esc(syms)}</small>
            </div>
          </div>
          <div class="st-card-cap">
            <b class="num">${nf(Number(s.capital || 0), 0)} ${ccy}</b>
            <small>${s.active === false ? 'Duraklatıldı' : 'Aktif'} · ${depCount} bakiye kaydı</small>
          </div>
        </div>
        <div class="st-card-actions">
          <button type="button" class="us-mode" data-stact="sim">▶ Test et</button>
          <button type="button" class="us-mode" data-stact="edit">✏️ Oyna / Düzenle</button>
          <button type="button" class="us-mode" data-stact="topup" data-delta="250">+250 ${ccy}</button>
          <button type="button" class="us-mode" data-stact="topup" data-delta="500">+500 ${ccy}</button>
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
    status.textContent = `${active.length} strateji birlikte simüle ediliyor…`;
    try {
      const results = [];
      for (const s of active) {
        const cfg = { ...PRESETS.custom, ...(s.config || {}), name: s.name, market: s.market, capital: Number(s.capital || 1000), color: s.color || '#65e4bf' };
        const allSyms = [...new Set([...(cfg.symbols || []), cfg.benchmark || (cfg.market === 'crypto' ? 'BTC-USDT' : 'SPY'), ...(cfg.safeSymbol ? [cfg.safeSymbol] : [])])];
        const map = {};
        await Promise.all(allSyms.map(async sym => { map[sym] = await getBars(sym, cfg.range || '1y'); }));
        const aligned = alignSeries(map);
        results.push(simulate(cfg, aligned));
      }
      // Align all strategy curves onto their common dates
      const maps = results.map(r => new Map(r.series.map(p => [p.day, p])));
      const commonDays = results[0].series.map(p => p.day).filter(d => maps.every(m => m.has(d)));
      if (commonDays.length < 5) throw new Error('Stratejilerin ortak tarih aralığı çok kısa.');
      const totalCap = results.reduce((a, r) => a + r.capital, 0);
      let hi = totalCap, maxDD = 0;
      const combSeries = commonDays.map(day => {
        let eq = 0, bEq = 0;
        const heldParts = [];
        results.forEach((r, idx) => {
          const p = maps[idx].get(day);
          eq += p.equity;
          bEq += p.benchEq;
          heldParts.push(`${r.cfg.name.slice(0, 10)}:${p.held}`);
        });
        hi = Math.max(hi, eq);
        maxDD = Math.min(maxDD, 100 * (eq / hi - 1));
        return {
          day,
          equity: eq,
          retPct: (eq / totalCap - 1) * 100,
          benchEq: bEq,
          benchPct: (bEq / totalCap - 1) * 100,
          held: heldParts.join(' · ')
        };
      });
      const last = combSeries[combSeries.length - 1];
      portfolioSim = {
        cfg: { name: `Birleşik Portföy (${results.length} strateji)`, market: 'us', color: '#65e4bf' },
        bench: 'Ağırlıklı Kıyas',
        series: combSeries,
        capital: totalCap,
        endEquity: last.equity,
        totalPct: last.retPct,
        benchPct: last.benchPct,
        maxDD
      };
      wrap.hidden = false;
      el('stCombinedKpis').innerHTML = [
        ['Toplam bütçe', nf(totalCap, 0) + ' $', ''],
        ['Birleşik son değer', nf(last.equity, 2) + ' $', last.retPct >= 0 ? 'pos' : 'neg'],
        ['Birleşik getiri', `${fmtSigned(last.retPct)}%`, last.retPct >= 0 ? 'pos' : 'neg'],
        ['Birleşik MaxDD', `${nf(maxDD, 1)}%`, 'neg']
      ].map(([k, v, c]) => `<div class="tk-mcell"><small>${k}</small><b class="num ${c}">${v}</b></div>`).join('');
      const redrawComb = u => renderEquityChart(el('stCombinedChart'), portfolioSim, u, redrawComb);
      redrawComb('money');
      status.textContent = `${results.length} strateji birleştirildi (${fmtDate(commonDays[0])} → ${fmtDate(commonDays[commonDays.length - 1])}).`;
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
              <h3>🧪 Strateji Tasarla veya Mevcutlarla Oyna</h3>
              <p class="note" style="margin:4px 0 0">Hazır bir stratejiyi kopyalayıp parametrelerini değiştir veya sıfırdan kendi kuralını kur. Gerçek günlük fiyatlarla sıfır lookahead test et, istediğin kadar stratejiyi ayrı bakiyelerle kaydet.</p>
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
                  <option value="us">🇺🇸 ABD Hisse / ETF / BIST</option>
                  <option value="crypto">🪙 Kripto (OKX USDT)</option>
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
                <input name="safeSymbol" type="text" value="BIL" placeholder="BIL veya boş (Nakit)" autocapitalize="characters" spellcheck="false">
              </label>
              <label>SMA trend filtresi (gün, 0=kapalı)
                <input name="smaDays" type="number" min="0" max="250" step="1" value="200">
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
              <label>Pozisyon oranı (%)
                <input name="fraction" type="number" min="10" max="100" step="1" value="100">
              </label>
              <label>Başlangıç bütçesi ($ / USDT)
                <input name="capital" type="number" min="20" max="10000000" step="any" value="1000" required>
              </label>
              <label>Sabit komisyon ($)
                <input name="feeFlat" type="number" min="0" max="100" step="any" value="1.5">
              </label>
              <label>Kayma (%)
                <input name="slipPct" type="number" min="0" max="5" step="any" value="0.1">
              </label>
              <label>Test dönemi
                <select name="range">
                  <option value="1y">Son 1 yıl</option>
                  <option value="2y" selected>Son 2 yıl</option>
                </select>
              </label>
              <label>Çizgi rengi
                <input name="color" type="color" value="#65e4bf" style="height:40px;padding:3px">
              </label>
            </div>

            <div class="st-actions">
              <button type="button" id="stSimBtn" class="st-btn-sec">▶ Gerçek Veri ile Simüle Et</button>
              <button type="submit" id="stSaveBtn" class="st-btn-pri">+ Portföyüme ekle</button>
              <button type="button" id="stCancelEdit" class="us-mode" hidden>Yeni stratejiye dön</button>
            </div>
            <p class="note" id="stSimStatus" role="status" style="margin:4px 0 0">Parametreleri seçip simüle edebilir veya doğrudan kişisel portföyüne kaydedebilirsin.</p>
          </form>

          <div id="stSimOut" class="st-simout" hidden>
            <div class="tk-metrics" id="stKpis"></div>
            <div class="tb-sample" style="margin-top:12px"><div class="tb-plot" id="stChart"></div></div>
          </div>
        </div>

        <div class="card st-portfolio">
          <div class="st-head">
            <div>
              <h3>📚 Kişisel Strateji Portföyüm (Çoklu Strateji)</h3>
              <p class="note" style="margin:4px 0 0">Birden fazla stratejiyi aynı anda ekle, her birine ayrı bakiye ata veya + bakiye ekle, hepsini birleşik portföy olarak test et.</p>
            </div>
            <button type="button" id="stCombinedBtn" class="st-btn-sec">📊 Tümünü Birlikte Simüle Et</button>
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
        f.elements.feeFlat.value = 0;
        f.elements.slipPct.value = 0.2;
      } else {
        f.elements.safeSymbol.value = 'BIL';
        f.elements.feeFlat.value = 1.5;
        f.elements.slipPct.value = 0.1;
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
    lastSim = null;
    portfolioSim = null;
    if (el('stSimOut')) el('stSimOut').hidden = true;
    if (el('stCombinedWrap')) el('stCombinedWrap').hidden = true;
    renderSavedList();
  }

  return { mount, loadSaved, openWithPreset, runSimulation, clear, presets: PRESETS, simulate };
})();
