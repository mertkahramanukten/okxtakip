// Shared public, historical charts. No account data is read here.
window.TradeTrend = (() => {
  const fmt = new Intl.NumberFormat('tr-TR',{minimumFractionDigits:2, maximumFractionDigits:2});
  const month = key => new Date(key+'-01T12:00:00Z').toLocaleDateString('tr-TR',{month:'short',year:'numeric',timeZone:'UTC'});
  const percent = v => (v > 0 ? '+' : '') + fmt.format(v) + '%';
  const amount = val => fmt.format(val)+' $';
  function curve(row,keys,capital) {
    const series = [capital];
    for(const k of keys) {
      if (!Number.isFinite(row.monthly[k])) throw Error('missing month');
      series.push(series.at(-1) * (1 + row.monthly[k]/100));
    }
    // The report's period total has less compounding error than rounded monthly values.
    series[series.length-1] = capital*(1+row.total/100);
    return series;
  }
  const shortAmount = val => {
    const a = Math.abs(val);
    if (a >= 1e6) return (val / 1e6).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + 'M $';
    if (a >= 1e4) return (val / 1e3).toLocaleString('tr-TR', { maximumFractionDigits: 1 }) + 'k $';
    return Math.round(val).toLocaleString('tr-TR') + ' $';
  };
  function draw(box,row,ref,capital) {
    const keys=Object.keys(row.monthly).sort();
    const n=keys.length;
    const main=curve(row,keys,capital);
    const compare=row.name!==ref.name;
    const bench=compare?curve(ref,keys,capital):[];
    const rawLow=Math.min(...main,...bench), rawHigh=Math.max(...main,...bench);
    const pad=(rawHigh-rawLow)*0.08 || capital*0.05;
    const low=Math.max(0,rawLow-pad), high=rawHigh+pad, spread=high-low||1;
    const x=i=>8+584*i/n, y=v=>174-(v-low)*152/spread;
    const line=series=>series.map((v,i)=>(i?'L':'M')+x(i).toFixed(2)+' '+y(v).toFixed(2)).join(' ');
    const yLabels=[4,3,2,1,0].map(k=>`<span>${shortAmount(low+(high-low)*k/4)}</span>`).join('');
    box.innerHTML = `
      <div class="tb-values">
        <div><small class="tb-key" data-label></small><b data-value></b></div>
        ${compare?'<div><small class="tb-key tb-key2" data-label></small><b data-value></b></div>':''}
        <div><small data-when></small><b data-ret></b><small>Toplam getiri (%)</small></div>
      </div>
      <div class="tb-chart-grid">
        <div class="tb-yaxis" aria-hidden="true"><b class="tb-yunit">Bakiye ($)</b>${yLabels}</div>
        <div class="tb-canvas">
          <svg viewBox="0 0 600 192" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="cashFade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--mint)" stop-opacity=".23"/><stop offset="1" stop-color="var(--mint)" stop-opacity="0"/></linearGradient></defs>
            ${[22,60,98,136,174].map(h=>'<path d="M8 '+h+'H592" stroke="var(--line)" stroke-dasharray="3 5"/>').join('')}
            <line x1="8" y1="22" x2="8" y2="174" stroke="rgba(255,255,255,.22)"/>
            <line x1="8" y1="174" x2="592" y2="174" stroke="rgba(255,255,255,.22)"/>
            <path d="${line(main)} L592 174H8Z" fill="url(#cashFade)"/>
            ${compare?'<path d="'+line(bench)+'" fill="none" stroke="var(--lilac)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>':''}
            <path d="${line(main)}" stroke-width="2.7" stroke="var(--mint)" vector-effect="non-scaling-stroke" fill="none" stroke-linejoin="round"/>
          </svg>
          <div class="tb-marker"><i></i>${compare?'<i></i>':''}</div>
          <input type="range" min="0" max="${n}" value="${n}" aria-label="Aylara göre tahmini bakiye">
        </div>
      </div>
      <div class="tb-axis tb-axis-pad"><span>Başlangıç</span><span>${month(keys[Math.round(n/2)-1])}</span><span>${month(keys.at(-1))} · Ay</span></div>
      <p class="tb-hint">${month(keys[0])} – ${month(keys.at(-1))} · Y ekseni: Bakiye ($) · X ekseni: Tarih · Kaydırarak incele.</p>`;
    const labels=box.querySelectorAll('[data-label]'), values=box.querySelectorAll('[data-value]');
    labels[0].textContent=row.name;
    if(compare)labels[1].textContent=ref.name;
    const input=box.querySelector('input'), ret=box.querySelector('[data-ret]'), marker=box.querySelector('.tb-marker');
    function display(i) {
      const when=i?month(keys[i-1]):'Başlangıç';
      box.querySelector('[data-when]').textContent=when;
      values[0].textContent=amount(main[i]);
      if(compare)values[1].textContent=amount(bench[i]);
      const r=100*(main[i]/capital-1);
      ret.textContent=percent(r);
      ret.title='Başlangıçtan itibaren değişim';
      ret.className=r<0?'neg':'pos';
      marker.style.left=(x(i)/6).toFixed(3)+'%';
      marker.children[0].style.top=(y(main[i])/1.92).toFixed(3)+'%';
      if(compare)marker.children[1].style.top=(y(bench[i])/1.92).toFixed(3)+'%';
      input.setAttribute('aria-valuetext',when+', '+row.name+' '+amount(main[i])+(compare?', '+ref.name+' '+amount(bench[i]):''));
    }
    input.oninput=()=>display(+input.value);
    display(n);
  }
  const sample = document.getElementById('samplePlot');
  if (sample) {
    fetch('aylik.json').then(r=>{ if(!r.ok)throw Error('feed'); return r.json(); }).then(d=>{
      const options=document.querySelectorAll('[data-sample]');
      function show(btn) {
        const selected=d.groups.recent.find(x=>x.name===btn.dataset.sample);
        draw(sample,selected,d.groups.recent[0],d.capital);
        options.forEach(b=>b.setAttribute('aria-pressed',String(btn===b)));
        document.getElementById('allTests').href='aylik.html?strateji='+encodeURIComponent(selected.name);
      }
      options.forEach(btn=>btn.onclick=()=>show(btn));
      show(options[0]);
    }).catch(()=>{
      sample.textContent='Grafik yüklenemedi. Geçmiş testler sayfasını açabilirsin.';
      document.querySelector('#tbSample .tb-options').hidden=true;
    });
  }
  return {draw};
})();
