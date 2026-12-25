// BM-053: Koyfin-grade Free Analytics Suite for okxtakip.
// Features: Sector/Factor/Macro Heatmap, FRED US Yield Curve, Risk-Return Scatter + R²,
// Portfolio Risk/Correlation/Stress X-Ray, SEC EDGAR Company Fundamentals, Price/SMA Alerts.
window.TradeKoyfin = (() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (v, d = 2) => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const signed = (v, d = 1) => v == null || !Number.isFinite(Number(v)) ? '—' : (Number(v) > 0.004 ? '+' : '') + nf(v, d) + '%';
  const cls = v => v == null ? '' : Number(v) > 0.004 ? 'pos' : Number(v) < -0.004 ? 'neg' : '';
  const fmtBigUsd = v => {
    if (v == null || !Number.isFinite(Number(v))) return '—';
    const a = Math.abs(v), s = v < 0 ? '−' : '';
    if (a >= 1e12) return s + '$' + nf(a / 1e12, 2) + 'T';
    if (a >= 1e9) return s + '$' + nf(a / 1e9, 1) + 'B';
    if (a >= 1e6) return s + '$' + nf(a / 1e6, 0) + 'M';
    return s + '$' + nf(a, 0);
  };
  const heatBg = v => {
    if (v == null || !Number.isFinite(Number(v))) return '';
    const n = Number(v);
    const alpha = Math.min(0.38, Math.max(0.05, Math.abs(n) / 28));
    return n >= 0 ? `rgba(101,228,191,${alpha.toFixed(2)})` : `rgba(255,137,159,${alpha.toFixed(2)})`;
  };

  let host = null;
  let dashData = null;
  let ycData = null;
  let sentData = null;
  let macroData = null;
  let ratioData = null;
  let sentMethod = 'percentile'; // 'percentile' | 'zscore'
  let sentScopeId = 'BTC';
  let sentWeights = {}; // { [scopeId]: { [compId]: number } }
  let alerts = [];
  let dashGroup = 'all';
  let dashSort = 'm3';
  let scatterMetric = 'y1'; // 'y1' | 'm3'
  let activePane = 'heatmap';
  let loadedSuite = false;
  let fundReq = 0;

  const el = id => document.getElementById(id);

  function renderHeatmap() {
    const box = el('kfHeatBody');
    if (!box) return;
    const allRows = Array.isArray(dashData?.rows) ? dashData.rows : [];
    if (!allRows.length) {
      box.innerHTML = '<p class="note">Piyasa ısı haritası verisi henüz yüklenmedi.</p>';
      return;
    }
    const rows = allRows.filter(r => dashGroup === 'all' || r.group === dashGroup);
    rows.sort((a, b) => (Number(b[dashSort] ?? -999)) - (Number(a[dashSort] ?? -999)));
    const groupLbl = { sectors: 'Sektör', factors: 'Faktör', macro: 'Makro' };
    box.innerHTML = `<div class="kf-table-wrap"><table class="kf-table">
      <thead><tr>
        <th>Varlık</th><th>Fiyat ($)</th><th>1G %</th><th>1H %</th><th>1A %</th><th>3A %</th><th>YTD %</th><th>1Y %</th><th>Vol %</th><th>200g</th>
      </tr></thead>
      <tbody>${rows.map(r => `<tr data-kfsym="${esc(r.symbol)}" tabindex="0">
        <td><b>${esc(r.symbol)}</b><small>${esc(r.name)} · ${groupLbl[r.group] || ''}</small></td>
        <td class="num">$${nf(r.price, 2)}</td>
        <td class="num" style="background:${heatBg(r.d1)}"><span class="${cls(r.d1)}">${signed(r.d1, 1)}</span></td>
        <td class="num" style="background:${heatBg(r.w1)}"><span class="${cls(r.w1)}">${signed(r.w1, 1)}</span></td>
        <td class="num" style="background:${heatBg(r.m1)}"><span class="${cls(r.m1)}">${signed(r.m1, 1)}</span></td>
        <td class="num" style="background:${heatBg(r.m3)}"><span class="${cls(r.m3)}">${signed(r.m3, 1)}</span></td>
        <td class="num" style="background:${heatBg(r.ytd)}"><span class="${cls(r.ytd)}">${signed(r.ytd, 1)}</span></td>
        <td class="num" style="background:${heatBg(r.y1)}"><span class="${cls(r.y1)}">${signed(r.y1, 1)}</span></td>
        <td class="num">${r.vol20 != null ? nf(r.vol20, 0) + '%' : '—'}</td>
        <td><span class="us-pill ${r.above200 === true ? 'mint' : r.above200 === false ? 'rose' : ''}" style="padding:2px 7px;font-size:11px">${r.above200 === true ? 'Üstü' : r.above200 === false ? 'Altı' : '—'}</span></td>
      </tr>`).join('')}</tbody>
    </table></div>`;
  }

  function renderYieldCurve() {
    const box = el('kfYcBody');
    if (!box) return;
    const pts = Array.isArray(ycData?.points) ? ycData.points.filter(p => p.now != null) : [];
    if (pts.length < 3) {
      box.innerHTML = '<p class="note">FRED ABD Hazine getiri eğrisi yüklenemedi.</p>';
      return;
    }
    const sp = ycData.spreads || {};
    const allVals = pts.flatMap(p => [p.now, p.m1, p.y1]).filter(v => v != null && Number.isFinite(Number(v)));
    let lo = Math.min(...allVals), hi = Math.max(...allVals);
    const pad = Math.max(0.25, (hi - lo) * 0.15);
    lo = Math.max(0, lo - pad); hi = hi + pad;
    const W = 620, H = 225, L = 56, R = 16, T = 22, B = 34;
    const X = i => L + (i / (pts.length - 1)) * (W - L - R);
    const Y = v => T + (hi - v) / (hi - lo || 1) * (H - T - B);
    const makePath = key => {
      let d = '', started = false;
      pts.forEach((p, i) => {
        if (p[key] == null) return;
        d += `${started ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p[key]).toFixed(1)} `;
        started = true;
      });
      return d.trim();
    };
    let grid = `<text x="${L - 6}" y="13" fill="var(--mint)" font-size="10" font-weight="600" text-anchor="end">Faiz (%)</text>`;
    for (let k = 0; k <= 4; k++) {
      const v = lo + (hi - lo) * k / 4, yp = Y(v);
      grid += `<line x1="${L}" y1="${yp.toFixed(1)}" x2="${W - R}" y2="${yp.toFixed(1)}" stroke="rgba(255,255,255,.08)"/>`
        + `<text x="${L - 6}" y="${(yp + 3.5).toFixed(1)}" fill="var(--mute)" font-size="10" text-anchor="end">${nf(v, 2)}%</text>`;
    }
    grid += `<line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="rgba(255,255,255,.24)"/>`
      + `<line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="rgba(255,255,255,.24)"/>`;
    pts.forEach((p, i) => {
      grid += `<text x="${X(i).toFixed(1)}" y="${H - 12}" fill="var(--mute)" font-size="10" text-anchor="middle">${esc(p.label)}</text>`;
    });
    grid += `<text x="${W - R}" y="${H - 1}" fill="var(--mint)" font-size="9.5" text-anchor="end">X ekseni: Vade</text>`;

    const dots = pts.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.now).toFixed(1)}" r="4" fill="#65e4bf" stroke="#0c1019" stroke-width="1.5"><title>${esc(p.label)}: Bugün ${nf(p.now, 2)}% · 1A önce ${p.m1 != null ? nf(p.m1, 2) + '%' : '—'} · 1Y önce ${p.y1 != null ? nf(p.y1, 2) + '%' : '—'}</title></circle>`).join('');
    const spreadCard = (title, val, hint) => `<div class="tk-mcell"><small>${title}</small><b class="num ${val == null ? '' : val < 0 ? 'neg' : 'pos'}">${val == null ? '—' : (val >= 0 ? '+' : '') + nf(val, 2) + ' puan'}</b><small>${hint}</small></div>`;

    box.innerHTML = `
      <div class="tk-metrics" style="margin-top:0;margin-bottom:10px">
        ${spreadCard('10Y − 2Y Makası', sp.s10_2, sp.s10_2 != null && sp.s10_2 < 0 ? 'Ters eğri (resesyon uyarısı)' : 'Pozitif / normal eğri')}
        ${spreadCard('10Y − 3A Makası', sp.s10_3m, 'Kısa–uzun vade farkı')}
        ${spreadCard('2Y − Fed Faizi', sp.s2_fed, sp.s2_fed != null && sp.s2_fed < -0.25 ? 'İndirim beklentisi' : 'Sabit / yüksek beklenti')}
        <div class="tk-mcell"><small>Son FRED verisi</small><b>${esc(ycData.asOf || '—')}</b><small>Resmi ABD Hazinesi</small></div>
      </div>
      <div class="ov-svgwrap">
        <div class="ov-svgleg">
          <span><i style="background:#65e4bf"></i>Bugün</span>
          <span><i style="background:#a69aff"></i>1 Ay Önce</span>
          <span><i style="background:#ff899f"></i>1 Yıl Önce</span>
          <span>Y: Faiz (%) · X: Vade</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="ABD Hazine Tahvil Getiri Eğrisi">
          ${grid}
          <path d="${makePath('y1')}" fill="none" stroke="#ff899f" stroke-width="1.6" stroke-dasharray="4 4" opacity=".8"/>
          <path d="${makePath('m1')}" fill="none" stroke="#a69aff" stroke-width="1.8" stroke-dasharray="5 3" opacity=".88"/>
          <path d="${makePath('now')}" fill="none" stroke="#65e4bf" stroke-width="2.6" stroke-linejoin="round"/>
          ${dots}
        </svg>
      </div>
      <p class="note" style="margin-top:8px">${esc(ycData.summary || '')}</p>
      <div class="kf-table-wrap" style="margin-top:8px"><table class="kf-table">
        <thead><tr><th>Vade</th><th>Bugün (%)</th><th>1 Ay Önce (%)</th><th>1 Yıl Önce (%)</th><th>1A Değişim</th></tr></thead>
        <tbody>${pts.map(p => {
          const d1m = p.now != null && p.m1 != null ? p.now - p.m1 : null;
          return `<tr><td><b>${esc(p.label)}</b></td><td class="num">${nf(p.now, 2)}%</td><td class="num">${p.m1 != null ? nf(p.m1, 2) + '%' : '—'}</td><td class="num">${p.y1 != null ? nf(p.y1, 2) + '%' : '—'}</td><td class="num ${cls(d1m)}">${d1m != null ? (d1m > 0 ? '+' : '') + nf(d1m, 2) + ' puan' : '—'}</td></tr>`;
        }).join('')}</tbody>
      </table></div>`;
  }

  function renderScatter() {
    const box = el('kfScatterBody');
    if (!box) return;
    const rows = (Array.isArray(dashData?.rows) ? dashData.rows : [])
      .filter(r => Number.isFinite(Number(r.vol20)) && Number.isFinite(Number(r[scatterMetric])));
    if (rows.length < 3) {
      box.innerHTML = '<p class="note">Dağılım grafiği için piyasa verisi bekleniyor…</p>';
      return;
    }
    const xs = rows.map(r => Number(r.vol20));
    const ys = rows.map(r => Number(r[scatterMetric]));
    let xLo = Math.min(...xs), xHi = Math.max(...xs), yLo = Math.min(0, ...ys), yHi = Math.max(0, ...ys);
    const xPad = Math.max(2, (xHi - xLo) * 0.12), yPad = Math.max(3, (yHi - yLo) * 0.14);
    xLo = Math.max(0, xLo - xPad); xHi += xPad; yLo -= yPad; yHi += yPad;

    // OLS linear regression + R² (Koyfin Market Scatter signature feature)
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < xs.length; i++) {
      sxx += (xs[i] - mx) ** 2;
      syy += (ys[i] - my) ** 2;
      sxy += (xs[i] - mx) * (ys[i] - my);
    }
    const slope = sxx > 0 ? sxy / sxx : 0;
    const intercept = my - slope * mx;
    const r2 = sxx > 0 && syy > 0 ? (sxy ** 2) / (sxx * syy) : 0;

    const W = 620, H = 260, L = 58, R = 18, T = 24, B = 36;
    const X = v => L + (v - xLo) / (xHi - xLo || 1) * (W - L - R);
    const Y = v => T + (yHi - v) / (yHi - yLo || 1) * (H - T - B);
    const colOf = g => g === 'sectors' ? '#65e4bf' : g === 'factors' ? '#a69aff' : '#f7d58b';
    const yTitle = scatterMetric === 'y1' ? '1 Yıllık Getiri (%)' : '3 Aylık Getiri (%)';

    let grid = `<text x="${L - 6}" y="13" fill="var(--mint)" font-size="10" font-weight="600" text-anchor="end">${yTitle}</text>`;
    for (let k = 0; k <= 4; k++) {
      const yv = yLo + (yHi - yLo) * k / 4, yp = Y(yv);
      grid += `<line x1="${L}" y1="${yp.toFixed(1)}" x2="${W - R}" y2="${yp.toFixed(1)}" stroke="rgba(255,255,255,.08)"/>`
        + `<text x="${L - 6}" y="${(yp + 3.5).toFixed(1)}" fill="var(--mute)" font-size="10" text-anchor="end">${yv > 0 ? '+' : ''}${nf(yv, 0)}%</text>`;
      const xv = xLo + (xHi - xLo) * k / 4, xp = X(xv);
      grid += `<line x1="${xp.toFixed(1)}" y1="${T}" x2="${xp.toFixed(1)}" y2="${H - B}" stroke="rgba(255,255,255,.06)"/>`
        + `<text x="${xp.toFixed(1)}" y="${H - 14}" fill="var(--mute)" font-size="10" text-anchor="middle">${nf(xv, 0)}%</text>`;
    }
    grid += `<line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="rgba(255,255,255,.24)"/>`
      + `<line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="rgba(255,255,255,.24)"/>`
      + `<text x="${(L + W - R) / 2}" y="${H - 2}" fill="var(--mint)" font-size="9.5" text-anchor="middle">X ekseni: Yıllık Volatilite (%) · R² = ${nf(r2, 2)}</text>`;
    if (yLo < 0 && yHi > 0) {
      grid += `<line x1="${L}" y1="${Y(0).toFixed(1)}" x2="${W - R}" y2="${Y(0).toFixed(1)}" stroke="rgba(255,255,255,.32)" stroke-dasharray="3 3"/>`;
    }
    const rx1 = xLo, ry1 = Math.max(yLo, Math.min(yHi, intercept + slope * rx1));
    const rx2 = xHi, ry2 = Math.max(yLo, Math.min(yHi, intercept + slope * rx2));
    const regLine = `<line x1="${X(rx1).toFixed(1)}" y1="${Y(ry1).toFixed(1)}" x2="${X(rx2).toFixed(1)}" y2="${Y(ry2).toFixed(1)}" stroke="rgba(255,255,255,.42)" stroke-width="1.4" stroke-dasharray="5 4"/>`;

    const dots = rows.map(r => {
      const cx = X(Number(r.vol20)), cy = Y(Number(r[scatterMetric])), c = colOf(r.group);
      return `<g class="kf-dot" data-kfsym="${esc(r.symbol)}" style="cursor:pointer">
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.5" fill="${c}" opacity=".88" stroke="#0c1019" stroke-width="1.2"/>
        <text x="${(cx + 7).toFixed(1)}" y="${(cy + 3.5).toFixed(1)}" fill="var(--ink)" font-size="9.5">${esc(r.symbol)}</text>
        <title>${esc(r.symbol)} (${esc(r.name)}) · ${yTitle}: ${signed(r[scatterMetric], 1)} · Vol: ${nf(r.vol20, 1)}%</title>
      </g>`;
    }).join('');

    box.innerHTML = `<div class="ov-svgwrap">
      <div class="ov-svgleg">
        <span><i style="background:#65e4bf"></i>Sektörler</span>
        <span><i style="background:#a69aff"></i>Faktörler</span>
        <span><i style="background:#f7d58b"></i>Küresel &amp; Emtia</span>
        <span>Regresyon R² = <b>${nf(r2, 2)}</b></span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Risk ve getiri dağılım grafiği">
        ${grid}${regLine}${dots}
      </svg>
    </div>
    <p class="note" style="margin-top:6px">Sol üst köşe = daha düşük oynaklıkla daha yüksek getiri (verimli bölge). Bir noktaya tıklayarak Takip inceleyicisinde açabilirsin.</p>`;
  }

  async function runPortfolioXray() {
    const box = el('kfXrayBody');
    if (!box) return;
    const items = (host.getWatchItems() || []).filter(x => Number(x.qty) > 0);
    const quotes = host.getWatchQuotes() || {};
    if (!items.length) {
      box.innerHTML = '<p class="note">Portföy röntgeni için Takip listende adedi 0’dan büyük en az 1 varlık olmalı (veya 📸 Portföy içe aktar ile ekle).</p>';
      return;
    }
    const valued = items.map(it => {
      const px = Number(quotes[it.symbol]?.price || it.avg_cost || 0);
      return { symbol: it.symbol, val: Number(it.qty) * px };
    }).filter(x => x.val > 0).sort((a, b) => b.val - a.val).slice(0, 10);
    if (!valued.length) {
      box.innerHTML = '<p class="note">Pozisyon değerleri hesaplanamadı (fiyat veya ortalama maliyet eksik).</p>';
      return;
    }
    const totalVal = valued.reduce((a, x) => a + x.val, 0);
    const weights = valued.map(x => ({ ...x, w: x.val / totalVal }));

    box.innerHTML = `<p class="note">${weights.length} pozisyon için 1 yıllık günlük seriler ve korelasyon matrisi hesaplanıyor…</p>`;
    try {
      const syms = [...new Set([...weights.map(x => x.symbol), 'SPY'])];
      const map = {};
      await Promise.all(syms.map(async s => {
        const c = await host.fetchMarket({ action: 'chart', symbol: s, range: '1y' });
        const pts = (Array.isArray(c?.points) ? c.points : [])
          .filter(p => p && p.date && Number.isFinite(Number(p.close)) && Number(p.close) > 0);
        if (pts.length >= 15) map[s] = new Map(pts.map(p => [String(p.date).slice(0, 10), Number(p.close)]));
      }));
      const activeW = weights.filter(x => map[x.symbol]);
      if (!activeW.length || !map.SPY) throw new Error('Ortak günlük seri bulunamadı.');
      const wSum = activeW.reduce((a, x) => a + x.w, 0);
      activeW.forEach(x => { x.w /= wSum; });

      const baseDays = [...map[activeW[0].symbol].keys()].sort();
      const common = baseDays.filter(d => map.SPY.has(d) && activeW.every(x => map[x.symbol].has(d)));
      if (common.length < 10) throw new Error(`Ortak işlem günü yetersiz (${common.length} gün).`);

      const retsOf = sym => {
        const m = map[sym], out = [];
        for (let i = 1; i < common.length; i++) out.push(m.get(common[i]) / m.get(common[i - 1]) - 1);
        return out;
      };
      const spyR = retsOf('SPY');
      const assetR = Object.fromEntries(activeW.map(x => [x.symbol, retsOf(x.symbol)]));
      const portR = spyR.map((_, i) => activeW.reduce((a, x) => a + x.w * assetR[x.symbol][i], 0));

      const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
      const cov = (a, b) => {
        const ma = mean(a), mb = mean(b);
        return a.reduce((s, v, i) => s + (v - ma) * (b[i] - mb), 0) / Math.max(1, a.length - 1);
      };
      const corr = (a, b) => {
        const va = cov(a, a), vb = cov(b, b);
        return va > 0 && vb > 0 ? cov(a, b) / Math.sqrt(va * vb) : 0;
      };
      const annVol = Math.sqrt(cov(portR, portR) * 252) * 100;
      const spyVar = cov(spyR, spyR);
      const beta = spyVar > 0 ? cov(portR, spyR) / spyVar : 1;
      const topConc = activeW[0].w * 100;

      // Pairwise correlation matrix + average off-diagonal correlation
      let pairSum = 0, pairCnt = 0;
      const corrRows = activeW.map(a => {
        const cells = activeW.map(b => {
          const c = a.symbol === b.symbol ? 1 : corr(assetR[a.symbol], assetR[b.symbol]);
          if (a.symbol !== b.symbol) { pairSum += c; pairCnt++; }
          return c;
        });
        return { sym: a.symbol, cells };
      });
      const avgCorr = pairCnt > 0 ? pairSum / pairCnt : 0;

      const stress = [
        ['Sert Düzeltme (SPY −%15)', -15 * beta],
        ['2022 Ayı Piyasası (SPY −%25)', -25 * beta],
        ['Boğa Rallisi (SPY +%20)', 20 * beta],
      ];

      box.innerHTML = `
        <div class="tk-metrics" style="margin-top:0">
          <div class="tk-mcell"><small>Yıllık Volatilite</small><b class="num">${nf(annVol, 1)}%</b><small>${common.length} ortak gün</small></div>
          <div class="tk-mcell"><small>SPY Betası</small><b class="num">${nf(beta, 2)}×</b><small>${beta > 1.2 ? 'Piyasadan oynak' : beta < 0.8 ? 'Defansif' : 'Piyasaya yakın'}</small></div>
          <div class="tk-mcell"><small>En Büyük Ağırlık</small><b class="num ${topConc > 45 ? 'neg' : 'pos'}">%${nf(topConc, 1)}</b><small>${esc(activeW[0].symbol)}</small></div>
          <div class="tk-mcell"><small>Ort. Korelasyon</small><b class="num ${avgCorr > 0.7 ? 'neg' : 'pos'}">${nf(avgCorr, 2)}</b><small>${avgCorr > 0.7 ? 'Yüksek çakışma' : 'İyi çeşitlendirme'}</small></div>
        </div>
        <div class="kf-stress">
          ${stress.map(([lbl, pct]) => `<div class="kf-scell"><small>${lbl}</small><b class="num ${cls(pct)}">${signed(pct, 1)}</b><small class="num">Tahmini etki: ${pct >= 0 ? '+' : '−'}${nf(Math.abs(totalVal * pct / 100), 0)}</small></div>`).join('')}
        </div>
        ${activeW.length >= 2 ? `<h4 style="margin:12px 0 6px;font-size:13.5px;color:var(--mute)">Korelasyon Matrisi (−1: ters yön · +1: birebir aynı yön)</h4>
        <div class="kf-table-wrap"><table class="kf-table kf-corr">
          <thead><tr><th>Varlık</th>${activeW.map(x => `<th>${esc(x.symbol.replace('-USDT', '').replace('.IS', ''))}</th>`).join('')}</tr></thead>
          <tbody>${corrRows.map(r => `<tr><td><b>${esc(r.sym.replace('-USDT', '').replace('.IS', ''))}</b></td>${r.cells.map(c => {
            const bg = c >= 0.75 ? 'rgba(255,137,159,.28)' : c >= 0.4 ? 'rgba(247,213,139,.16)' : c <= 0.1 ? 'rgba(101,228,191,.22)' : 'rgba(255,255,255,.04)';
            return `<td class="num" style="background:${bg}">${nf(c, 2)}</td>`;
          }).join('')}</tr>`).join('')}</tbody>
        </table></div>` : '<p class="note">Korelasyon matrisi için en az 2 varlık gerekir.</p>'}`;
    } catch (err) {
      box.innerHTML = `<p class="note">Portföy röntgeni hesaplanamadı: ${esc(err?.message || err)}</p>`;
    }
  }

  // SEC EDGAR Company Fundamentals card inside Takip Inspector
  async function loadFundamentals(symbol) {
    const slot = el('tkFundSlot');
    if (!slot) return;
    const sym = String(symbol || '').toUpperCase();
    if (!/^[A-Z]{1,5}(\.[A-Z])?$/.test(sym)) {
      slot.innerHTML = '';
      return;
    }
    const myReq = ++fundReq;
    slot.innerHTML = '<div class="kf-fund"><span class="mute" style="font-size:13px">🏢 SEC EDGAR şirket bilançosu yükleniyor…</span></div>';
    try {
      const data = await host.fetchMarket({ action: 'fundamentals', symbol: sym });
      if (myReq !== fundReq) return;
      if (!data?.supported || !Array.isArray(data.annual) || !data.annual.length) {
        slot.innerHTML = '';
        return;
      }
      const rows = data.annual;
      const sum = data.summary || {};
      const maxVal = Math.max(1, ...rows.flatMap(r => [Math.abs(r.rev || 0), Math.abs(r.net || 0)]));
      const W = 500, H = 172, L = 58, R = 10, T = 20, B = 28;
      const slotW = (W - L - R) / rows.length;
      const Y = v => T + (1 - Math.max(0, v) / maxVal) * (H - T - B);
      let grid = `<text x="${L - 5}" y="12" fill="var(--mint)" font-size="9.5" font-weight="600" text-anchor="end">Tutar ($)</text>`;
      for (const f of [0, 0.5, 1]) {
        const v = maxVal * f, yp = Y(v);
        grid += `<line x1="${L}" y1="${yp.toFixed(1)}" x2="${W - R}" y2="${yp.toFixed(1)}" stroke="rgba(255,255,255,.08)"/>`
          + `<text x="${L - 5}" y="${(yp + 3.5).toFixed(1)}" fill="var(--mute)" font-size="9.5" text-anchor="end">${fmtBigUsd(v)}</text>`;
      }
      grid += `<line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="rgba(255,255,255,.22)"/>`
        + `<line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="rgba(255,255,255,.22)"/>`;
      const bars = rows.map((r, i) => {
        const cx = L + i * slotW + slotW / 2;
        const bw = Math.min(26, slotW * 0.34);
        const yRev = Y(r.rev || 0), hRev = (H - B) - yRev;
        const yNet = Y(Math.max(0, r.net || 0)), hNet = (H - B) - yNet;
        return `<rect x="${(cx - bw - 2).toFixed(1)}" y="${yRev.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, hRev).toFixed(1)}" rx="3" fill="#a69aff" opacity=".88"><title>${r.fy} Gelir: ${fmtBigUsd(r.rev)}</title></rect>
          <rect x="${(cx + 2).toFixed(1)}" y="${yNet.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, hNet).toFixed(1)}" rx="3" fill="${(r.net || 0) >= 0 ? '#65e4bf' : '#ff899f'}" opacity=".92"><title>${r.fy} Net Kâr: ${fmtBigUsd(r.net)}</title></rect>
          <text x="${cx.toFixed(1)}" y="${H - 10}" fill="var(--mute)" font-size="10" text-anchor="middle">${r.fy}</text>`;
      }).join('');

      slot.innerHTML = `<div class="kf-fund">
        <div class="kf-fund-top">
          <b>🏢 ${esc(data.entityName || sym)} · SEC EDGAR 10-K</b>
          <span class="mute" style="font-size:12px">Son mali yıl: ${esc(sum.latestFy || '—')} · Ücretsiz resmi veri</span>
        </div>
        <div class="tk-metrics" style="margin-top:8px">
          <div class="tk-mcell"><small>Gelir Büyümesi (YoY)</small><b class="num ${cls(sum.revGrowthPct)}">${signed(sum.revGrowthPct, 1)}</b></div>
          <div class="tk-mcell"><small>Net Kâr Marjı</small><b class="num ${cls(sum.netMarginPct)}">${sum.netMarginPct != null ? nf(sum.netMarginPct, 1) + '%' : '—'}</b></div>
          <div class="tk-mcell"><small>FCF Marjı</small><b class="num ${cls(sum.fcfMarginPct)}">${sum.fcfMarginPct != null ? nf(sum.fcfMarginPct, 1) + '%' : '—'}</b></div>
          <div class="tk-mcell"><small>Borç / Özkaynak</small><b class="num">${sum.debtToEquity != null ? nf(sum.debtToEquity, 2) + '×' : '—'}</b></div>
        </div>
        <div class="ov-svgwrap" style="margin-top:10px">
          <div class="ov-svgleg"><span><i style="background:#a69aff"></i>Gelir</span><span><i style="background:#65e4bf"></i>Net Kâr</span><span>Y: USD ($) · X: Mali Yıl</span></div>
          <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(sym)} yıllık gelir ve net kâr grafiği">${grid}${bars}</svg>
        </div>
        <div class="kf-table-wrap" style="margin-top:8px"><table class="kf-table">
          <thead><tr><th>Yıl</th><th>Gelir</th><th>Net Kâr</th><th>Serbest Nakit (FCF)</th><th>Marj %</th><th>EPS ($)</th></tr></thead>
          <tbody>${[...rows].reverse().map(r => `<tr>
            <td><b>${r.fy}</b></td>
            <td class="num">${fmtBigUsd(r.rev)}</td>
            <td class="num ${cls(r.net)}">${fmtBigUsd(r.net)}</td>
            <td class="num ${cls(r.fcf)}">${fmtBigUsd(r.fcf)}</td>
            <td class="num">${r.marginPct != null ? nf(r.marginPct, 1) + '%' : '—'}</td>
            <td class="num">${r.eps != null ? '$' + nf(r.eps, 2) : '—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>`;
    } catch (_) {
      if (myReq === fundReq) slot.innerHTML = '';
    }
  }

  // Price & SMA Alert Center
  const RULE_LABELS = {
    price_above: 'Fiyat üstüne çıkınca',
    price_below: 'Fiyat altına inince',
    above_sma200: '200g SMA üstüne geçince',
    below_sma200: '200g SMA altına inince',
    above_sma50: '50g SMA üstüne geçince',
    below_sma50: '50g SMA altına inince',
  };

  function evalAlert(a, quotes) {
    const q = quotes[a.symbol];
    if (!q || !Number.isFinite(Number(q.price))) return { state: 'unknown', detail: 'Fiyat bekleniyor' };
    const p = Number(q.price), s50 = Number(q.sma50), s200 = Number(q.sma200), thr = Number(a.threshold);
    if (a.rule === 'price_above') return { state: p >= thr ? 'triggered' : 'watching', detail: `Güncel ${nf(p, 2)} / Hedef ≥ ${nf(thr, 2)}` };
    if (a.rule === 'price_below') return { state: p <= thr ? 'triggered' : 'watching', detail: `Güncel ${nf(p, 2)} / Hedef ≤ ${nf(thr, 2)}` };
    if (a.rule === 'above_sma200' && Number.isFinite(s200)) return { state: p > s200 ? 'triggered' : 'watching', detail: `Fiyat ${nf(p, 2)} · SMA200 ${nf(s200, 2)}` };
    if (a.rule === 'below_sma200' && Number.isFinite(s200)) return { state: p < s200 ? 'triggered' : 'watching', detail: `Fiyat ${nf(p, 2)} · SMA200 ${nf(s200, 2)}` };
    if (a.rule === 'above_sma50' && Number.isFinite(s50)) return { state: p > s50 ? 'triggered' : 'watching', detail: `Fiyat ${nf(p, 2)} · SMA50 ${nf(s50, 2)}` };
    if (a.rule === 'below_sma50' && Number.isFinite(s50)) return { state: p < s50 ? 'triggered' : 'watching', detail: `Fiyat ${nf(p, 2)} · SMA50 ${nf(s50, 2)}` };
    return { state: 'unknown', detail: 'SMA verisi bekleniyor' };
  }

  function renderAlerts() {
    const listEl = el('kfAlertList');
    const badgeEl = el('kfAlertBadge');
    if (!listEl) return;
    const quotes = host?.getWatchQuotes() || {};
    let trigCount = 0;
    const evaluated = alerts.map(a => {
      const ev = a.active === false ? { state: 'paused', detail: 'Duraklatıldı' } : evalAlert(a, quotes);
      if (ev.state === 'triggered') trigCount++;
      return { a, ev };
    });
    if (badgeEl) {
      badgeEl.textContent = trigCount ? `🔔 ${trigCount} tetiklendi` : `${alerts.length} uyarı`;
      badgeEl.className = 'us-pill ' + (trigCount ? 'gold' : '');
    }
    if (!evaluated.length) {
      listEl.innerHTML = '<p class="note">Henüz uyarı tanımlamadın. Örn: <b>BTC-USDT</b> 50g SMA üstü veya <b>AAPL</b> hedef fiyat uyarısı ekleyebilirsin.</p>';
      return;
    }
    listEl.innerHTML = evaluated.map(({ a, ev }) => `<div class="st-card${ev.state === 'triggered' ? ' kf-trig' : ''}" data-alid="${esc(a.id)}">
      <div class="st-card-top">
        <div class="st-card-title">
          <i style="background:${ev.state === 'triggered' ? '#f7d58b' : a.active === false ? 'var(--dusk)' : 'var(--mint)'}"></i>
          <div>
            <strong>${esc(a.symbol)} · ${esc(RULE_LABELS[a.rule] || a.rule)}${a.threshold ? ' (' + nf(a.threshold, 2) + ')' : ''}</strong>
            <small>${esc(ev.detail)}${a.note ? ' · ' + esc(a.note) : ''}</small>
          </div>
        </div>
        <div class="st-card-actions">
          ${ev.state === 'triggered' ? '<span class="us-pill gold">🔔 TETİKLENDİ</span>' : ''}
          <button type="button" class="us-mode" data-alact="toggle">${a.active === false ? 'Aktifleştir' : 'Duraklat'}</button>
          <button type="button" class="tk-del" data-alact="del">Sil</button>
        </div>
      </div>
    </div>`).join('');
  }

  async function loadAlerts() {
    const sb = host?.getSupabase(), token = host?.getToken();
    if (!sb || !token) return;
    try {
      const { data, error } = await sb.rpc('al_list', { p_token: token });
      if (!error && Array.isArray(data)) {
        alerts = data;
        // Fetch live quotes for any alerted symbols not yet in watchQuotes
        const q = host.getWatchQuotes() || {};
        const missing = [...new Set(alerts.map(a => a.symbol).filter(s => !q[s]))];
        if (missing.length) {
          try {
            const res = await host.fetchMarket({ action: 'quotes', symbols: missing.join(',') });
            if (res?.quotes) Object.assign(q, res.quotes);
          } catch (_) {}
        }
        renderAlerts();
      }
    } catch (_) {}
  }

  async function loadSuite(force = false) {
    if (!host || (!force && loadedSuite)) { renderAlerts(); return; }
    loadedSuite = true;
    const st = el('kfStatus');
    if (st) st.textContent = 'Piyasa ısı haritası ve ABD getiri eğrisi yükleniyor…';
    const [dRes, yRes] = await Promise.allSettled([
      host.fetchMarket({ action: 'dashboard' }),
      host.fetchMarket({ action: 'yieldcurve' }),
    ]);
    if (dRes.status === 'fulfilled' && dRes.value?.rows) {
      dashData = dRes.value;
      renderHeatmap();
      renderScatter();
    }
    if (yRes.status === 'fulfilled' && yRes.value?.points) {
      ycData = yRes.value;
      renderYieldCurve();
    }
    if (activePane === 'sentiment') await loadSentiment(true);
    if (activePane === 'macro') await loadMacro(true);
    await loadAlerts();
    if (st) st.textContent = 'Koyfin tarzı ücretsiz analiz panosu güncel (Yahoo Finance + FRED + SEC EDGAR + OKX).';
  }

  async function loadSentiment(force = false) {
    const box = el('kfSentBody');
    if (!box) return;
    if (sentData && !force) { renderSentiment(); return; }
    box.innerHTML = '<p class="note">OKX (spot + perpetual funding + open interest) ve Yahoo Finance (ABD + VIX + BIST 100) verilerinden deneysel piyasa duyarlılığı hesaplanıyor…</p>';
    try {
      const res = await host.fetchMarket({ action: 'sentiment' });
      if (res && Array.isArray(res.scopes)) {
        sentData = res;
        if (!res.scopes.some(s => s.id === sentScopeId) && res.scopes.length) {
          sentScopeId = res.scopes[0].id;
        }
        renderSentiment();
      } else {
        box.innerHTML = '<p class="note">Piyasa duyarlılığı verisi alınamadı.</p>';
      }
    } catch (err) {
      box.innerHTML = `<p class="note">Piyasa duyarlılığı yüklenemedi: ${esc(err?.message || err)}</p>`;
    }
  }

  function renderSentiment() {
    const box = el('kfSentBody');
    const engine = window.MarketSentiment;
    if (!box || !sentData || !engine) return;

    const scopes = Array.isArray(sentData.scopes) ? sentData.scopes : [];
    const alt = sentData.btcExternalReference || engine.ALTERNATIVE_ME_META;

    const evaluated = scopes.map(sc => {
      const wMap = sentWeights[sc.id] || {};
      const comp = engine.computeCompositeSentiment(sc.components || [], {
        method: sentMethod,
        weights: wMap
      });
      return { sc, comp };
    });

    const cardsHtml = evaluated.map(({ sc, comp }) => {
      const active = sc.id === sentScopeId;
      const scoreTxt = comp.score != null ? nf(comp.score, 1) : '—';
      const zTxt = comp.zComposite != null ? `Z: ${comp.zComposite >= 0 ? '+' : ''}${nf(comp.zComposite, 2)}` : 'Z: —';
      const covCls = comp.status === 'ok' ? 'good' : (comp.status === 'low_coverage' ? 'warn' : 'bad');
      const barW = comp.score != null ? Math.max(0, Math.min(100, comp.score)) : 0;
      return `<button type="button" class="kf-sent-card${active ? ' is-sel' : ''}" data-sentscope="${esc(sc.id)}" aria-pressed="${active}">
        <div class="kf-sent-top">
          <b>${esc(sc.title)}</b>
          <span class="st-val-badge ${covCls}">${comp.availableCount}/${comp.totalCount} (%${comp.coveragePct})</span>
        </div>
        <div class="kf-sent-val">
          <strong class="num ${comp.band.cls === 'good' ? 'pos' : comp.band.cls === 'bad' ? 'neg' : ''}">${scoreTxt}</strong>
          <small>${esc(comp.band.label)} · ${zTxt}</small>
        </div>
        <div class="kf-sent-bar" aria-hidden="true"><i style="width:${barW.toFixed(1)}%"></i></div>
        <div class="kf-sent-foot">
          <span>${esc(sc.asOfDay || '—')}</span>
          <span>Etkin N: ${sc.redundancy?.effectiveN != null ? nf(sc.redundancy.effectiveN, 2) : '—'}</span>
        </div>
      </button>`;
    }).join('');

    const current = evaluated.find(x => x.sc.id === sentScopeId) || evaluated[0];
    let detailHtml = '';
    if (current) {
      const { sc, comp } = current;
      const dirLabels = {
        higher_is_risk_on: 'Yüksek = Risk İştahı',
        higher_is_stress: 'Ters (Yüksek = Stres)',
        neutral_activity: 'Aktivite / Katılım',
        neutral_positioning: 'Konumlanma (Yönsüz)'
      };
      const compRows = comp.components.map(c => {
        const rawTxt = c.rawValue != null ? `${nf(c.rawValue, c.id === 'funding_rate' ? 4 : 2)} ${esc(c.rawUnit || '')}` : 'Eksik';
        const pctTxt = c.usable && c.percentile != null ? `${nf(c.percentile, 1)}` : '—';
        const zTxt = c.usable && c.zScore != null ? `${c.zScore >= 0 ? '+' : ''}${nf(c.zScore, 2)}` : '—';
        const statusCell = c.usable
          ? `<span class="st-val-badge good">${esc(dirLabels[c.direction] || c.direction)}</span>`
          : '<span class="st-val-badge warn">Eksik (0 sayılmaz)</span>';
        return `<tr>
          <td><b>${esc(c.label)}</b><small>${esc(c.source || '—')} · n=${c.sampleSize || 0}${c.note ? ' · ' + esc(c.note) : ''}</small></td>
          <td class="num">${rawTxt}</td>
          <td class="num">${pctTxt}</td>
          <td class="num">${zTxt}</td>
          <td>${statusCell}</td>
          <td><input type="number" class="kf-w-inp" data-sentw-scope="${esc(sc.id)}" data-sentw-id="${esc(c.id)}" min="0" max="10" step="any" value="${c.configuredWeight}" aria-label="${esc(c.label)} ağırlığı"></td>
          <td class="num">${c.effectiveWeightPct > 0 ? '%' + nf(c.effectiveWeightPct, 1) : '—'}</td>
        </tr>`;
      }).join('');

      const warnHtml = (comp.warnings || []).map(w => `<div class="st-warn-banner">⚠️ ${esc(w)}</div>`).join('');
      const corrWarns = sc.redundancy?.warnings || [];
      const corrHtml = corrWarns.length
        ? `<div class="st-warn-banner" style="margin-top:8px">🔗 <b>Korelasyon / Tekrarlayan Bilgi Uyarısı (Etkin Bağımsız Bileşen N = ${nf(sc.redundancy.effectiveN, 2)} / ${sc.redundancy.analyzedComponents}):</b><ul class="st-assump" style="margin-top:4px">${corrWarns.map(w => `<li>${esc(w.message)}</li>`).join('')}</ul></div>`
        : `<p class="note" style="margin:8px 0 0;font-size:12px">🔗 Yüksek korelasyonlu (|r| ≥ 0,70) tekrarlayan bileşen çifti tespit edilmedi (Etkin N = ${sc.redundancy?.effectiveN != null ? nf(sc.redundancy.effectiveN, 2) : '—'}).</p>`;

      const hasPos = comp.components.some(c => c.direction === 'neutral_positioning');
      detailHtml = `<div class="st-val-card" id="kfSentDetail" style="margin-top:12px">
        <h4>
          <span>🔎 ${esc(sc.title)} — Bileşenler &amp; Yapılandırılabilir Ağırlıklar</span>
          <span class="st-val-badge ${comp.status === 'ok' ? 'good' : comp.status === 'low_coverage' ? 'warn' : 'bad'}">
            ${comp.score != null ? `Skor: ${nf(comp.score, 1)} (${esc(comp.band.label)})` : 'Skor Üretilmedi (Yetersiz Kapsam)'}
          </span>
        </h4>
        <p class="note" style="margin:0 0 8px;font-size:12.5px">${esc(sc.subtitle)} · Geçmiş pencere: yalnızca son ${sc.lookbackDays || 180} gün (sıfır lookahead) · Kapsam: <b>${comp.availableCount}/${comp.totalCount} (%${comp.coveragePct})</b></p>
        ${warnHtml}
        <div class="imp-bar" style="margin:10px 0 8px">
          <span class="note" style="margin:0;font-size:12px">Varsayılan: eşit ağırlık (1). Her bileşenin ağırlığını değiştirebilir veya 0 yaparak hariç tutabilirsin.</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${hasPos ? `<button type="button" class="us-mode" data-sentact="zeroPos" data-sentscope="${esc(sc.id)}">Funding &amp; OI Ağırlığını 0 Yap</button>` : ''}
            <button type="button" class="us-mode" data-sentact="resetW" data-sentscope="${esc(sc.id)}">Eşit Ağırlığa Sıfırla</button>
          </div>
        </div>
        <div class="kf-table-wrap">
          <table class="kf-table">
            <thead><tr><th>Bileşen / Kaynak</th><th>Ham Değer</th><th>Yüzdelik (0–100)</th><th>Z-Skor</th><th>Rol / Durum</th><th>Ağırlık</th><th>Etkin %</th></tr></thead>
            <tbody>${compRows}</tbody>
          </table>
        </div>
        ${corrHtml}
      </div>`;
    }

    const highVolList = Array.isArray(sentData.highVolCoins) ? sentData.highVolCoins : [];
    const hvHtml = highVolList.length ? `<details class="st-risk-box" style="margin-top:12px">
      <summary><span>🪙 Yüksek Hacimli Diğer Kripto Varlıkları (${highVolList.length} tekil varlık)</span><span>Aç / Kapat</span></summary>
      <div class="kf-table-wrap" style="margin-top:8px">
        <table class="kf-table">
          <thead><tr><th>Varlık</th><th>Skor</th><th>Durum</th><th>Kapsam</th><th>7g Mom</th><th>30g Mom</th><th>Vol (20g)</th><th>Funding</th><th>OI (7g)</th></tr></thead>
          <tbody>${highVolList.map(c => {
            const ev = engine.computeCompositeSentiment(c.components || [], { method: sentMethod });
            const byId = Object.fromEntries((c.components || []).map(x => [x.id, x]));
            const cell = (id, d = 1) => byId[id]?.available && byId[id].rawValue != null ? `${nf(byId[id].rawValue, d)}${esc(byId[id].rawUnit || '')}` : '—';
            return `<tr>
              <td><b>${esc(c.title)}</b></td>
              <td class="num"><b>${ev.score != null ? nf(ev.score, 1) : '—'}</b></td>
              <td>${esc(ev.band.label)}</td>
              <td class="num">${ev.availableCount}/${ev.totalCount} (%${ev.coveragePct})</td>
              <td class="num">${cell('mom_7d', 1)}</td>
              <td class="num">${cell('mom_30d', 1)}</td>
              <td class="num">${cell('realized_vol', 1)}</td>
              <td class="num">${cell('funding_rate', 4)}</td>
              <td class="num">${cell('oi_change', 1)}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>
    </details>` : '';

    const altWeights = Array.isArray(alt.publishedWeights) ? alt.publishedWeights : engine.ALTERNATIVE_ME_META.publishedWeights;
    const altHtml = `<div class="st-val-card" id="kfAltBtcRef" style="margin-top:12px">
      <h4>
        <span>₿ Harici Referans: Alternative.me Fear &amp; Greed Index</span>
        <span class="st-val-badge warn">YALNIZCA BİTCOİN (HARİCİ REFERANS)</span>
      </h4>
      <div class="tk-metrics" style="margin-top:0">
        <div class="tk-mcell"><small>Bitcoin F&amp;G Değeri</small><b class="num">${alt.available && alt.value != null ? `${alt.value} / 100` : 'Erişilemedi'}</b></div>
        <div class="tk-mcell"><small>Sağlayıcı Etiketi</small><b>${esc(alt.classification || '—')}</b></div>
        <div class="tk-mcell"><small>Kapsam Sınırı</small><b>Yalnızca BTC</b></div>
        <div class="tk-mcell"><small>Güncelleme</small><b class="num">${alt.timestamp ? esc(String(alt.timestamp).slice(0, 10)) : '—'}</b></div>
      </div>
      <p class="note" style="margin:8px 0 6px;font-size:12px">${esc(alt.scopeNote || engine.ALTERNATIVE_ME_META.scopeNote)}</p>
      <div class="kf-table-wrap">
        <table class="kf-table">
          <thead><tr><th>Yayınlanan Bileşen</th><th>Yayınlanan Ağırlık</th><th>Durum</th></tr></thead>
          <tbody>${altWeights.map(w => `<tr>
            <td><b>${esc(w.label)}</b></td>
            <td class="num">%${w.weightPct}</td>
            <td>${w.status === 'paused' ? `<span class="st-val-badge bad">Askıya Alındı</span> <small>${esc(w.note || '')}</small>` : '<span class="st-val-badge good">Aktif</span>'}</td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
      <div class="st-warn-banner">⚠️ ${esc(alt.recreationDisclaimer || engine.ALTERNATIVE_ME_META.recreationDisclaimer)}</div>
    </div>`;

    box.innerHTML = `
      <div class="st-warn-banner" style="margin:0 0 10px">🧪 <b>Deneysel Piyasa Duyarlılığı Göstergesi:</b> ${esc(engine.EXPERIMENTAL_DISCLAIMER)}</div>
      <div class="imp-bar" style="margin-bottom:10px">
        <div class="tb-options" id="kfSentMethodBtns" role="group" aria-label="Normalizasyon yöntemi">
          <button type="button" data-sentm="percentile" aria-pressed="${sentMethod === 'percentile'}">Yüzdelik Sıra (0–100)</button>
          <button type="button" data-sentm="zscore" aria-pressed="${sentMethod === 'zscore'}">Standartlaştırılmış Z-Skor</button>
        </div>
        <span class="note" style="margin:0;font-size:12px">Kaynaklar: yalnızca mevcut OKX + Yahoo Finance (sıfır yeni sağlayıcı)</span>
      </div>
      <div class="kf-sent-grid" id="kfSentGrid">${cardsHtml}</div>
      ${detailHtml}
      ${hvHtml}
      ${altHtml}`;
  }

  function miniRatioSpark(vals, chg20) {
    if (!Array.isArray(vals) || vals.length < 2) return '<span class="note">—</span>';
    const w = 74, h = 22, pad = 2;
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = max - min || 1;
    const pts = vals.map((v, i) => {
      const x = pad + (i / (vals.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const stroke = chg20 == null ? 'var(--mute)' : chg20 > 0.25 ? 'var(--mint)' : chg20 < -0.25 ? 'var(--rose)' : 'var(--mute)';
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="60 günlük oran eğrisi"><polyline fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/></svg>`;
  }

  async function loadMacro(force = false) {
    const box = el('kfMacroBody');
    if (!box) return;
    if (macroData && ratioData && !force) { renderMacro(); return; }
    box.innerHTML = '<p class="note">12 doğrulanmış FRED makroekonomik serisi ve 8 göreceli performans oranı (20G/60G) yükleniyor…</p>';
    const [mRes, rRes] = await Promise.allSettled([
      (!force && macroData) ? Promise.resolve(macroData) : host.fetchMarket({ action: 'macro' }),
      (!force && ratioData) ? Promise.resolve(ratioData) : host.fetchMarket({ action: 'ratios' }),
    ]);
    if (mRes.status === 'fulfilled' && mRes.value && Array.isArray(mRes.value.indicators)) {
      macroData = mRes.value;
    }
    if (rRes.status === 'fulfilled' && rRes.value && rRes.value.rawSeries) {
      ratioData = rRes.value;
    }
    if (macroData || ratioData) {
      renderMacro();
    } else {
      const errMsg = mRes.status === 'rejected' ? (mRes.reason?.message || mRes.reason) : 'Makro ve oran verisi alınamadı.';
      box.innerHTML = `<p class="note">Makro verisi yüklenemedi: ${esc(errMsg)}</p>`;
    }
  }

  function renderMacro() {
    const box = el('kfMacroBody');
    const eng = window.MacroAnalytics;
    if (!box || !eng || (!macroData && !ratioData)) return;

    const sgn = (v, u = '', dec = 2) => v == null ? '—' : `${v > 0.0005 ? '+' : ''}${nf(v, dec)}${u}`;
    const card = (title, main, sub, clsName = '') =>
      `<div class="tk-mcell"><small>${title}</small><b class="num ${clsName}">${main}</b><small>${sub}</small></div>`;

    let derivedGrid = '';
    let fredCardHtml = '';
    let alfredBanner = '';
    if (macroData) {
      const d = eng.computeDerivedIndicators(macroData.rawSeries || {});
      const inds = Array.isArray(macroData.indicators) ? macroData.indicators : [];

      derivedGrid = `<div class="tk-metrics" id="kfMacroDerived" style="margin-top:0">
        ${card(
          'Yıllık Enflasyon (Yerel)',
          d.annualInflation.available ? `%${nf(d.annualInflation.headlineYoYPct, 2)} · Çekirdek %${nf(d.annualInflation.coreYoYPct, 2)}` : '—',
          `CPIAUCSL & CPILFESL YoY (${esc(d.annualInflation.asOf || '—')})`,
          (d.annualInflation.headlineYoYPct ?? 0) > 3 ? 'neg' : 'pos'
        )}
        ${card(
          'Enflasyon Eğilimi (3A)',
          esc(d.inflationTrend.label),
          d.inflationTrend.available ? `YoY 3A: ${sgn(d.inflationTrend.headlineDelta3m, ' puan')} · Çekirdek: ${sgn(d.inflationTrend.coreDelta3m, ' puan')} · 3A Yıllık: %${nf(d.inflationTrend.annualized3mPct, 2)}` : 'Veri yok',
          d.inflationTrend.direction === 'rising' ? 'neg' : (d.inflationTrend.direction === 'cooling' ? 'pos' : '')
        )}
        ${card(
          'Faiz Değişim Eğilimi',
          esc(d.rateTrend.label),
          d.rateTrend.available ? `Fed: %${nf(d.rateTrend.fedFundsLast, 2)} (6A ${sgn(d.rateTrend.fedFundsChg6m)}) · 3A:${sgn(d.rateTrend.dgs3mChg3m)} · 10Y:${sgn(d.rateTrend.dgs10Chg3m)} · Reel:${sgn(d.rateTrend.realFedFunds)}` : 'Veri yok',
          d.rateTrend.direction === 'hiking' ? 'neg' : (d.rateTrend.direction === 'cutting' ? 'pos' : '')
        )}
        ${card(
          'Getiri Eğrisi İnversiyonu',
          esc(d.yieldCurveInversion.label),
          d.yieldCurveInversion.available ? `10Y−2Y: ${sgn(d.yieldCurveInversion.t10y2y)} · 10Y−3A: ${sgn(d.yieldCurveInversion.t10y3m)}` : 'Veri yok',
          d.yieldCurveInversion.inverted ? 'neg' : 'pos'
        )}
        ${card(
          'Kredi Riski Değişimi (HY OAS)',
          esc(d.creditRiskChange.label),
          d.creditRiskChange.available ? `Düzey: %${nf(d.creditRiskChange.lastPct, 2)} · 1A: ${d.creditRiskChange.chg1mBps != null ? (d.creditRiskChange.chg1mBps >= 0 ? '+' : '') + d.creditRiskChange.chg1mBps + ' bps' : '—'} · 3A: ${d.creditRiskChange.chg3mBps != null ? (d.creditRiskChange.chg3mBps >= 0 ? '+' : '') + d.creditRiskChange.chg3mBps + ' bps' : '—'}` : 'Veri yok',
          d.creditRiskChange.direction === 'widening' ? 'neg' : (d.creditRiskChange.direction === 'tightening' ? 'pos' : '')
        )}
        ${card(
          'ABD Doları Eğilimi (DTWEXBGS)',
          esc(d.dollarTrend.label),
          d.dollarTrend.available ? `Son: ${nf(d.dollarTrend.last, 2)} · 1A: ${sgn(d.dollarTrend.chg1mPct, '%')} · 3A: ${sgn(d.dollarTrend.chg3mPct, '%')} · SMA50: ${sgn(d.dollarTrend.vsSma50Pct, '%')}` : 'Veri yok',
          d.dollarTrend.direction === 'strengthening' ? 'pos' : (d.dollarTrend.direction === 'weakening' ? 'neg' : '')
        )}
      </div>`;

      const rowsHtml = inds.map(r => {
        const dec = r.id === 'NFCI' ? 3 : 2;
        const alfredBadge = r.alfredRequiredForBacktest
          ? '<span class="st-val-badge warn">Revize Edilir · Backtest = ALFRED</span>'
          : '<span class="st-val-badge good">Piyasa Kapanışı (T+1)</span>';
        return `<tr>
          <td><b>${esc(r.id)}</b><small>${esc(r.label)}</small></td>
          <td class="num"><b>${r.last != null ? nf(r.last, dec) : '—'}</b> <small style="display:inline">${esc(r.unit || '')}</small></td>
          <td class="num">${r.chg1m != null ? sgn(r.chg1m, '', dec) : '—'}</td>
          <td class="num">${r.chg3m != null ? sgn(r.chg3m, '', dec) : '—'}</td>
          <td class="num">${esc(r.lastDay || '—')}</td>
          <td>${alfredBadge}</td>
          <td><small style="white-space:normal">${esc(r.license || '')}</small></td>
        </tr>`;
      }).join('');

      alfredBanner = `<div class="st-warn-banner" style="margin:12px 0">🛡️ <b>ALFRED &amp; Yayın Tarihi Kuralı:</b> ${esc(macroData.alfredPolicy || '')}</div>`;
      fredCardHtml = `<div class="st-val-card" style="margin-top:12px">
        <h4>
          <span>🏛️ 12 Doğrulanmış FRED Makro Göstergesi &amp; Lisans/Revizyon Denetimi</span>
          <span class="st-val-badge good">${inds.filter(x => x.available).length} / ${inds.length} Aktif</span>
        </h4>
        <div class="kf-table-wrap">
          <table class="kf-table">
            <thead><tr><th>FRED Kodu / Gösterge</th><th>Son Değer</th><th>1A Fark</th><th>3A Fark</th><th>Tarih</th><th>Backtest / ALFRED Kuralı</th><th>Kullanım Koşulu</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>`;
    }

    let ratiosCardHtml = '';
    if (ratioData?.rawSeries && typeof eng.computeRelativeRatios === 'function') {
      const rel = eng.computeRelativeRatios(ratioData.rawSeries);
      const ratioRowsHtml = rel.rows.map(r => {
        const dec = r.id === 'ETH_BTC' ? 5 : 4;
        return `<tr>
          <td><b>${esc(r.pair)}</b><small style="white-space:normal">${esc(r.behavior)}</small></td>
          <td class="num"><b>${r.available && r.ratio != null ? nf(r.ratio, dec) : '—'}</b><small>${esc(r.asOfDay || '')}</small></td>
          <td class="num" style="background:${heatBg(r.chg20dPct)}"><span class="${cls(r.chg20dPct)}">${r.chg20dPct != null ? signed(r.chg20dPct, 2) : '—'}</span></td>
          <td class="num" style="background:${heatBg(r.chg60dPct)}"><span class="${cls(r.chg60dPct)}">${r.chg60dPct != null ? signed(r.chg60dPct, 2) : '—'}</span></td>
          <td class="num">${miniRatioSpark(r.sparkline, r.chg20dPct)}</td>
          <td><small style="white-space:normal">${esc(r.context)}</small></td>
        </tr>`;
      }).join('');
      ratiosCardHtml = `<div class="st-val-card" id="kfRelRatiosCard" style="margin-top:12px">
        <h4>
          <span>⚖️ Göreceli Performans Oranları (20G / 60G — Yardımcı Piyasa Göstergeleri)</span>
          <span class="st-val-badge good">${rel.availableCount} / ${rel.totalCount} Aktif · Yeni Sağlayıcı Yok</span>
        </h4>
        <div class="st-warn-banner" style="margin:0 0 10px">ℹ️ <b>Doğrudan yatırım sinyali değildir:</b> ${esc(rel.disclaimer)} Kaynaklar: mevcut Yahoo Finance ETF + OKX spot kapanışları.</div>
        <div class="kf-table-wrap">
          <table class="kf-table">
            <thead><tr><th>Karşılaştırma / Piyasa Davranışı</th><th>Son Oran</th><th>20G %</th><th>60G %</th><th>60G Trend</th><th>Piyasa Bağlamı</th></tr></thead>
            <tbody>${ratioRowsHtml}</tbody>
          </table>
        </div>
      </div>`;
    }

    box.innerHTML = `
      ${derivedGrid}
      ${ratiosCardHtml}
      ${alfredBanner}
      ${fredCardHtml}
      <div class="st-val-card" style="margin-top:12px">
        <h4><span>🕰️ ALFRED Point-in-Time Vintage Doğrulayıcı (Revize Edilen Seriler)</span></h4>
        <p class="note" style="margin:0 0 8px;font-size:12px">Belirli bir geçmiş tarihte piyasanın gerçekten bildiği (revize edilmemiş) makro veri sürümünü ALFRED üzerinden kontrol et.</p>
        <form id="kfAlfredForm" class="usform" style="margin:0;padding:0;border:0">
          <select id="kfAlfSeries" aria-label="ALFRED serisi" style="min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--line);background:rgba(0,0,0,.28);color:var(--ink)">
            <option value="CPIAUCSL">CPIAUCSL (ABD TÜFE)</option>
            <option value="CPILFESL">CPILFESL (Çekirdek TÜFE)</option>
            <option value="UNRATE">UNRATE (İşsizlik)</option>
            <option value="FEDFUNDS">FEDFUNDS (Fed Faizi)</option>
            <option value="NFCI">NFCI (Finansal Koşullar)</option>
            <option value="DTWEXBGS">DTWEXBGS (Dolar Endeksi)</option>
          </select>
          <input id="kfAlfDate" type="date" value="2024-06-15" aria-label="Vintage tarihi" style="min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--line);background:rgba(0,0,0,.28);color:var(--ink)">
          <button type="submit" class="st-btn-sec" style="min-height:40px">🔍 ALFRED Sürümünü Getir</button>
        </form>
        <div id="kfAlfredOut" class="note" style="margin-top:8px"></div>
      </div>`;
  }

  function mount(api) {
    host = api;
    const root = el('kfMount');
    if (!root) return;
    root.innerHTML = `<div class="card kf-card">
      <div class="st-head" style="margin-bottom:10px">
        <div>
          <h3>🔭 Makro &amp; Piyasa Analiz Panosu <span class="us-pill" id="kfAlertBadge" style="margin-left:6px;font-size:11.5px">0 uyarı</span></h3>
          <p class="note" id="kfStatus" style="margin:4px 0 0">Sektör/faktör ısı haritası, 12 FRED makro göstergesi + 8 göreceli performans oranı (20G/60G) + ALFRED vintage, çoklu-piyasa duyarlılığı, ABD getiri eğrisi, risk–getiri dağılımı, portföy röntgeni ve uyarı merkezi.</p>
        </div>
        <button type="button" id="kfRefreshBtn" class="us-mode">↻ Panoyu Yenile</button>
      </div>
      <div class="us-modes" id="kfTabs" role="tablist" aria-label="Piyasa analiz görünümleri" style="margin-bottom:12px">
        <button type="button" class="us-mode" role="tab" data-kfpane="heatmap" aria-pressed="true" aria-selected="true">🔥 Sektör &amp; Faktör Isı Haritası</button>
        <button type="button" class="us-mode" role="tab" data-kfpane="macro" aria-pressed="false" aria-selected="false">🏛️ Makro &amp; Oranlar</button>
        <button type="button" class="us-mode" role="tab" data-kfpane="sentiment" aria-pressed="false" aria-selected="false">🧭 Piyasa Duyarlılığı</button>
        <button type="button" class="us-mode" role="tab" data-kfpane="yield" aria-pressed="false" aria-selected="false">📈 ABD Getiri Eğrisi</button>
        <button type="button" class="us-mode" role="tab" data-kfpane="scatter" aria-pressed="false" aria-selected="false">🎯 Risk–Getiri Scatter</button>
        <button type="button" class="us-mode" role="tab" data-kfpane="xray" aria-pressed="false" aria-selected="false">🩺 Portföy Röntgeni</button>
        <button type="button" class="us-mode" role="tab" data-kfpane="alerts" aria-pressed="false" aria-selected="false">🔔 Uyarı Merkezi</button>
      </div>

      <div id="kfPane-heatmap">
        <div class="imp-bar" style="margin-bottom:10px">
          <div class="tb-options" id="kfGroupBtns" role="group" aria-label="Piyasa grubu">
            <button type="button" data-kfgrp="all" aria-pressed="true">Tümü</button>
            <button type="button" data-kfgrp="sectors" aria-pressed="false">Sektörler</button>
            <button type="button" data-kfgrp="factors" aria-pressed="false">Faktörler</button>
            <button type="button" data-kfgrp="macro" aria-pressed="false">Küresel &amp; Emtia</button>
          </div>
          <label style="font-size:12.5px;color:var(--mute);display:flex;align-items:center;gap:6px">Sırala
            <select id="kfSortSel" aria-label="Isı haritası sıralaması">
              <option value="m3" selected>3 Aylık %</option>
              <option value="d1">Günlük %</option>
              <option value="w1">Haftalık %</option>
              <option value="m1">1 Aylık %</option>
              <option value="ytd">YTD %</option>
              <option value="y1">1 Yıllık %</option>
              <option value="vol20">Volatilite %</option>
            </select>
          </label>
        </div>
        <div id="kfHeatBody"><p class="note">Yükleniyor…</p></div>
      </div>

      <div id="kfPane-macro" hidden><div id="kfMacroBody"><p class="note">FRED makro göstergeleri yükleniyor…</p></div></div>

      <div id="kfPane-sentiment" hidden><div id="kfSentBody"><p class="note">Piyasa duyarlılığı yükleniyor…</p></div></div>

      <div id="kfPane-yield" hidden><div id="kfYcBody"><p class="note">FRED ABD getiri eğrisi yükleniyor…</p></div></div>

      <div id="kfPane-scatter" hidden>
        <div class="tb-options" id="kfScatterBtns" role="group" aria-label="Dağılım getirisi" style="margin-bottom:10px">
          <button type="button" data-kfsc="y1" aria-pressed="true">1 Yıllık Getiri (%)</button>
          <button type="button" data-kfsc="m3" aria-pressed="false">3 Aylık Getiri (%)</button>
        </div>
        <div id="kfScatterBody"><p class="note">Yükleniyor…</p></div>
      </div>

      <div id="kfPane-xray" hidden>
        <div class="imp-bar" style="margin-bottom:10px">
          <span class="note" style="margin:0">Takip portföyündeki açık pozisyonların korelasyon, SPY betası ve kriz stres analizi.</span>
          <button type="button" id="kfRunXrayBtn" class="st-btn-sec">🩺 Portföyü Analiz Et</button>
        </div>
        <div id="kfXrayBody"><p class="note">Analizi başlatmak için <b>Portföyü Analiz Et</b> butonuna bas.</p></div>
      </div>

      <div id="kfPane-alerts" hidden>
        <form id="kfAlertForm" class="usform" style="margin-top:0;padding-top:0;border-top:0;margin-bottom:12px">
          <input id="kfAlSym" name="symbol" type="text" placeholder="Sembol (ör. AAPL, BTC-USDT)" maxlength="20" autocapitalize="characters" spellcheck="false" required style="width:155px">
          <select id="kfAlRule" name="rule" aria-label="Uyarı kuralı" style="min-height:40px;padding:0 10px;border-radius:10px;border:1px solid var(--line);background:rgba(0,0,0,.28);color:var(--ink)">
            <option value="price_above">Fiyat üstüne çıkınca</option>
            <option value="price_below">Fiyat altına inince</option>
            <option value="above_sma200">200g SMA üstüne geçince</option>
            <option value="below_sma200">200g SMA altına inince</option>
            <option value="above_sma50">50g SMA üstüne geçince</option>
            <option value="below_sma50">50g SMA altına inince</option>
          </select>
          <input id="kfAlThr" name="threshold" type="number" step="any" min="0.000001" placeholder="Hedef fiyat" aria-label="Hedef fiyat" style="width:120px">
          <input id="kfAlNote" name="note" type="text" maxlength="120" placeholder="Not (opsiyonel)" aria-label="Uyarı notu" style="width:150px">
          <button type="submit" class="st-btn-pri" style="min-height:40px">+ Uyarı ekle</button>
        </form>
        <p class="note" id="kfAlMsg" role="status" style="margin:0 0 10px"></p>
        <div id="kfAlertList" class="st-list"></div>
      </div>
    </div>`;

    el('kfTabs').addEventListener('click', e => {
      const b = e.target.closest('[data-kfpane]');
      if (!b) return;
      activePane = b.dataset.kfpane;
      for (const btn of el('kfTabs').querySelectorAll('[data-kfpane]')) {
        const on = btn.dataset.kfpane === activePane;
        btn.setAttribute('aria-pressed', String(on));
        btn.setAttribute('aria-selected', String(on));
      }
      for (const k of ['heatmap', 'macro', 'sentiment', 'yield', 'scatter', 'xray', 'alerts']) {
        el('kfPane-' + k).hidden = k !== activePane;
      }
      if (activePane === 'macro') loadMacro(false);
      if (activePane === 'sentiment') loadSentiment(false);
      if (activePane === 'xray') runPortfolioXray();
      if (activePane === 'alerts') loadAlerts();
    });
    el('kfMacroBody').addEventListener('submit', async e => {
      if (e.target?.id !== 'kfAlfredForm') return;
      e.preventDefault();
      const outEl = el('kfAlfredOut');
      const sid = el('kfAlfSeries')?.value || 'CPIAUCSL';
      const vDate = el('kfAlfDate')?.value || '2024-06-15';
      if (outEl) outEl.textContent = `ALFRED üzerinden ${sid} @ ${vDate} vintage sürümü sorgulanıyor…`;
      try {
        const res = await host.fetchMarket({ action: 'alfred_vintage', series: sid, vintage_date: vDate });
        if (outEl) {
          const revTxt = res.revisedSinceVintage
            ? `⚠️ Revizyon tespit edildi (Fark: ${res.revisionDelta >= 0 ? '+' : ''}${nf(res.revisionDelta, 4)})`
            : '✅ Bu gözlemde sonraki revizyon farkı yok';
          outEl.innerHTML = `<b>${esc(res.seriesId)} @ ${esc(res.vintageDate)} (ALFRED Point-in-Time):</b> Son gözlem <b>${esc(res.lastObservationDay || '—')}</b> = <b>${res.vintageValue != null ? nf(res.vintageValue, 3) : '—'}</b> · Güncel revize FRED = <b>${res.latestRevisedValue != null ? nf(res.latestRevisedValue, 3) : '—'}</b> · ${revTxt}`;
        }
      } catch (err) {
        if (outEl) outEl.textContent = 'ALFRED sorgusu başarısız: ' + (err?.message || err);
      }
    });
    el('kfSentBody').addEventListener('click', e => {
      const mb = e.target.closest('[data-sentm]');
      if (mb) { sentMethod = mb.dataset.sentm; renderSentiment(); return; }
      const scBtn = e.target.closest('[data-sentscope]');
      const actBtn = e.target.closest('[data-sentact]');
      if (actBtn) {
        const sid = actBtn.dataset.sentscope;
        if (actBtn.dataset.sentact === 'resetW') {
          delete sentWeights[sid];
          renderSentiment();
        } else if (actBtn.dataset.sentact === 'zeroPos') {
          sentWeights[sid] = { ...(sentWeights[sid] || {}), funding_rate: 0, oi_change: 0 };
          renderSentiment();
        }
        return;
      }
      if (scBtn) { sentScopeId = scBtn.dataset.sentscope; renderSentiment(); }
    });
    el('kfSentBody').addEventListener('change', e => {
      const inp = e.target.closest('[data-sentw-scope]');
      if (!inp) return;
      const sid = inp.dataset.sentwScope;
      const cid = inp.dataset.sentwId;
      const val = Math.max(0, Number(inp.value) || 0);
      sentWeights[sid] = { ...(sentWeights[sid] || {}), [cid]: val };
      renderSentiment();
    });
    el('kfRefreshBtn').addEventListener('click', () => loadSuite(true));
    el('kfGroupBtns').addEventListener('click', e => {
      const b = e.target.closest('[data-kfgrp]');
      if (!b) return;
      dashGroup = b.dataset.kfgrp;
      for (const x of el('kfGroupBtns').querySelectorAll('[data-kfgrp]')) x.setAttribute('aria-pressed', String(x === b));
      renderHeatmap();
    });
    el('kfSortSel').addEventListener('change', e => { dashSort = e.target.value; renderHeatmap(); });
    el('kfScatterBtns').addEventListener('click', e => {
      const b = e.target.closest('[data-kfsc]');
      if (!b) return;
      scatterMetric = b.dataset.kfsc;
      for (const x of el('kfScatterBtns').querySelectorAll('[data-kfsc]')) x.setAttribute('aria-pressed', String(x === b));
      renderScatter();
    });
    const onPickSym = e => {
      const target = e.target.closest('[data-kfsym]');
      if (target) host.inspectTicker(target.dataset.kfsym);
    };
    el('kfHeatBody').addEventListener('click', onPickSym);
    el('kfScatterBody').addEventListener('click', onPickSym);
    el('kfRunXrayBtn').addEventListener('click', runPortfolioXray);

    const ruleSel = el('kfAlRule'), thrInp = el('kfAlThr');
    const syncThr = () => {
      const need = ruleSel.value === 'price_above' || ruleSel.value === 'price_below';
      thrInp.hidden = !need;
      thrInp.required = need;
    };
    ruleSel.addEventListener('change', syncThr);
    syncThr();

    el('kfAlertForm').addEventListener('submit', async e => {
      e.preventDefault();
      const sb = host.getSupabase(), token = host.getToken();
      if (!sb || !token) return;
      el('kfAlMsg').textContent = 'Uyarı kaydediliyor…';
      const rule = ruleSel.value;
      const thr = rule === 'price_above' || rule === 'price_below' ? Number(thrInp.value) : null;
      const { data, error } = await sb.rpc('al_save', {
        p_token: token,
        p_symbol: el('kfAlSym').value.trim().toUpperCase(),
        p_rule: rule,
        p_threshold: thr,
        p_note: el('kfAlNote').value.trim() || null,
      });
      if (error) { el('kfAlMsg').textContent = 'Olmadı: ' + error.message; return; }
      alerts = Array.isArray(data) ? data : alerts;
      el('kfAlertForm').reset();
      syncThr();
      el('kfAlMsg').textContent = 'Uyarı kaydedildi.';
      await loadAlerts();
    });

    el('kfAlertList').addEventListener('click', async e => {
      const b = e.target.closest('[data-alact]');
      if (!b) return;
      const card = b.closest('[data-alid]');
      const id = card?.dataset.alid;
      const item = alerts.find(x => x.id === id);
      if (!item) return;
      const sb = host.getSupabase(), token = host.getToken();
      const act = b.dataset.alact;
      const { data, error } = act === 'del'
        ? await sb.rpc('al_delete', { p_token: token, p_id: id })
        : await sb.rpc('al_toggle', { p_token: token, p_id: id, p_active: item.active === false });
      if (!error && Array.isArray(data)) {
        alerts = data;
        renderAlerts();
      }
    });
  }

  function clear() {
    alerts = [];
    loadedSuite = false;
    ++fundReq;
    if (el('tkFundSlot')) el('tkFundSlot').replaceChildren();
    renderAlerts();
  }

  return { mount, loadSuite, loadFundamentals, loadAlerts, renderAlerts, runPortfolioXray, clear };
})();
