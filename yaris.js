// Only consumes the signed-in us_overview snapshot. No independent API or storage.
window.TradeRace=(()=>{
  const el=id=>document.getElementById(id);
  const box=el('usLeague');
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const decimal=new Intl.NumberFormat('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2});
  const fmt=v=>decimal.format(Math.abs(v)<.005?0:v);
  const amount=v=>fmt(v)+' $';
  const signed=v=>(v>=.005?'+':'')+fmt(v);
  const rate=v=>signed(v)+'%';
  const color=v=>v>=.005?'pos':v<=-.005?'neg':'';
  const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s));
  const date=s=>new Date(s+'T12:00:00Z').toLocaleDateString('tr-TR',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const rules=new Map(Object.entries({
    'SPY':'S&P 500 endeksini izleyen fonu alıp tutar. Diğer hesapları bununla kıyaslarız.',
    'Kalkan':'Her ay QQQ, SPY ve GLD arasından güçlü olanı seçer. Uygun fon bulamazsa BIL’e geçer.',
    'Yarım Kalkan':'Kalkan ile aynı seçimi yapar. Yeni pozisyon açarken nakdin yarısını kullanır.',
    'Kalkan V2':'Fonların son dönemdeki gücünü fiyat dalgalanmasına göre değerlendirir. Uzun vadeli tahvil fonunu da hesaba katar.',
    'Sektör rotasyonu':'Ayda bir, dokuz sektör fonu arasındaki güçlü adayı seçer. Uygun fon yoksa BIL’e geçer.',
    'Orkestra':'SPY zayıfsa BIL’e geçer. Piyasa güçlüyken sektörlerin durumuna göre sektör rotasyonu ile Kalkan V2 arasında seçim yapar.',
    'Swing':'Piyasa yükselirken kısa düşüşün ardından toparlanma arar. Pozisyonu sekiz seans taşır.',
    'Ortalamaya dönüş':'Uzun eğilimi yukarıda olan bir varlıkta sert düşüş arar. Pozisyonu beş seans taşır.',
    'Kırılım':'Güçlü piyasada 20 seansın zirvesi aşılınca girer. 10 seansın dibinde veya piyasa zayıfladığında çıkar.',
    'Kaplumbağa ABD':'Güçlü piyasada 55 seansın zirvesi aşılınca girer. 20 seansın dibinde veya piyasa zayıfladığında çıkar.',
    'Momentum':'Ayda bir son üç ayda güçlenen uygun adaylar arasından lideri seçer.',
    'Kalite · SPHQ':'Kalite ölçütleriyle şirket seçen SPHQ fonunu tutar.',
    'Temettü büyümesi · VIG':'Temettüsünü büyüten şirketlere odaklanan VIG fonunu tutar.',
    'Değer · VTV':'Değer hisselerini izleyen VTV fonunu tutar.'
  }));
  let signature='',period='month',group='all',sort='return';
  function hints(text) {
    for (const id of ['ovRaceHint','usRaceHint'])el(id).textContent=text;
  }
  function clear() {
    box.replaceChildren(); signature=''; period='month'; group='all'; sort='return';
    hints('18 strateji ve SPY ile aylık karşılaştırma');
  }
  const isStock=r=>r.name.startsWith('Hisse · ');
  function valid(rep) {
    return rep?.version===1&&validDay(rep.day)&&validDay(rep.start)&&rep.start<=rep.day
      &&Number.isInteger(rep.sessions)&&rep.sessions>=0
      &&Array.isArray(rep.rows)&&rep.rows.length===19
      &&rep.rows.every(r=>r&&typeof r.name==='string'&&r.name.length>0
        &&[r.equity,r.mtd,r.orders,r.drag,r.dd,r.monthBase].every(Number.isFinite)
        &&r.monthBase>0&&r.equity>0&&r.orders>=0&&r.drag>=0)
      &&new Set(rep.rows.map(r=>r.name)).size===19&&rep.rows.some(r=>r.name==='SPY');
  }
  function render(rep) {
    if(!valid(rep)) {
      signature='';
      hints('Son kayıt alınamadı · Yarışı aç');
      box.innerHTML='<div class="card tb-empty" role="status"><p>'+
        (rep?'Strateji yarışının verisi eksik.':'Yarış kaydı alınamadı.')+
        ' Güncel veri gelince tablo otomatik açılır.</p><button type="button">Yeniden dene</button></div>';
      box.querySelector('button').onclick=()=>location.reload();
      return;
    }
    const stale=Date.now()-Date.parse(rep.day+'T22:00:00Z')>4*86400000;
    const key=JSON.stringify([rep,stale]);
    if(signature===key&&box.firstChild)return;
    const opened=new Set(Array.from(box.querySelectorAll('details[open]'),d=>d.dataset.row));
    signature=key;
    const spy=rep.rows.find(r=>r.name==='SPY'), list=rep.rows.filter(r=>r!==spy);
    const fresh=rep.sessions===0;
    const delta=(r)=>r.equity-(period==='month'?r.monthBase:1000);
    const change=(r)=>period==='month'?r.mtd:100*(r.equity/1000-1);
    const month=rep.day.slice(0,7);
    const cut=month===rep.start.slice(0,7);
    const monthLabel=new Date(rep.day+'T12:00:00Z').toLocaleDateString('tr-TR',{month:'long',year:'numeric',timeZone:'UTC'});
    const vsMonth=list.filter(r=>r.mtd-spy.mtd>1e-8).length;
    hints((stale?'Eski kayıt · ':'')+date(rep.day)+' · '+(fresh?'18 strateji hazır':'Bu ay '+vsMonth+'/18 strateji SPY’ı geçti'));
    const options=(name,items,selected)=>items.map(([k,v])=>'<button type="button" data-'+name+'="'+k+'" aria-pressed="'+(selected===k)+'">'+v+'</button>').join('');
    box.innerHTML=`
      <div class="race-meta"><span>Son kayıt · ${date(rep.day)}</span><span>${rep.sessions} seans · 19 sanal hesap</span></div>
      ${stale?'<p class="tb-warn">Dört günden uzun süredir yeni kayıt yok. Aşağıdaki sonuçlar eski olabilir.</p>':''}
      <div class="tb-options race-period" role="group" aria-label="Getiri dönemi">${options('period',[['month',monthLabel],['total','Başlangıçtan beri']],period)}</div>
      <div class="race-stats" aria-live="polite"></div>
      <div class="race-intro"></div>
      <div class="race-tools">
        <div class="tb-options" role="group" aria-label="Varlık türü">${options('group',[['all','Tümü'],['fund','Fonlar'],['stock','Hisseler']],group)}</div>
        <label>Sırala <select aria-label="Sıralama"><option value="return">Net getiri</option><option value="dd">En az gerileme</option><option value="cost">En az maliyet</option><option value="name">A → Z</option></select></label>
      </div>
      <div class="race-board">
        <div class="race-head" aria-hidden="true"><span>Strateji</span><span>Bakiye</span><span>Net getiri</span><span>SPY farkı</span></div>
        <div class="race-list"></div>
      </div>
      <details class="race-info" data-row="info"><summary>Yarış nasıl çalışıyor?</summary>
        <p>Her hesap ${date(rep.start)} tarihinde 1.000 sanal dolarla başladı. İlk ay kısmi. Sonraki aylarda önceki ayın son bakiyesi temel alınır. Açık pozisyonlar dahildir.</p>
        <p>Kapanışta seçilen varlık en erken sonraki açılışta alınır. Her alış ve satışta 1,50 $ komisyon ve %0,10 fiyat kayması düşülür. Vergi ve kur farkı hariçtir.</p>
        <p>SPY, S&amp;P 500 endeksini takip eden fondur. SPY farkı, seçilen dönemde strateji getirisi ile fon getirisi arasındaki yüzde puan farkıdır. Hisse grubu 12 şirketlik sabit bir örneklem kullanır.</p>
        <p>ABD seansı sonrasında Türkiye saatiyle ertesi gün 01.15’te kayıt denenir. Veri gecikirse 02.15’te tekrar denenir. Seans olmayan günlerde yeni kayıt beklenmez.</p>
      </details>`;
    const field = selector=>box.querySelector(selector);
    const table=field('.race-list');
    function line(r,idx) {
      const ref=r===spy;
      const tag=ref?'Kıyas':isStock(r)?'Hisse':'Fon';
      const name=isStock(r)?r.name.slice(8):r.name;
      const note=rules.get(name)||'';
      const diff=change(r)-change(spy);
      const view=ref?'SPY · S&P 500':name;
      return `<details data-row="${escape(r.name)}" class="league-line${ref?' is-spy':''}" ${opened.has(r.name)?'open':''}>
        <summary>
          <span class="race-name"><i aria-hidden="true">${ref?'◆':fresh?'·':String(idx).padStart(2,'0')}</i>
            <span><strong>${escape(view)}</strong><small>${tag} · ${escape(r.held||'Nakit')}</small></span></span>
          <span class="race-cash">${amount(r.equity)}</span>
          <span class="race-return ${color(change(r))}">${rate(change(r))}<small>${signed(delta(r))} $</small></span>
          <span class="race-diff ${color(diff)}">${ref?'Kıyas':signed(diff)+' puan'}</span>
          <span class="race-chevron" aria-hidden="true"></span>
        </summary>
        <div class="race-detail"><p>${escape(note)}</p>
          <a class="guide-short" href="${window.TradeGuideLink && note ? TradeGuideLink(name,isStock(r)) : 'rehber.html#abd'}">Kurallar, örnek ve risk →</a>
          <dl><div><dt>SPY farkı</dt><dd>${ref?'Kıyas':signed(diff)+' puan'}</dd></div>
          <div><dt>Zirveden düşüş</dt><dd>${rate(r.dd)}</dd></div>
          <div><dt>Toplam işlem</dt><dd>${r.orders}</dd></div>
          <div><dt>Toplam maliyet</dt><dd>${amount(r.drag)}</dd></div></dl>
        </div></details>`;
    }
    function update() {
      const rows=list.filter(r=>group==='all'||(group==='stock')===isStock(r));
      rows.sort((a,b)=>sort==='name'?a.name.localeCompare(b.name,'tr'):sort==='cost'?a.drag-b.drag:sort==='dd'?b.dd-a.dd:change(b)-change(a));
      const wins=rows.filter(r=>change(r)-change(spy)>1e-8).length;
      const green=rows.filter(r=>change(r)>1e-8).length;
      const metric=(title,v,sub)=>'<div><small>'+title+'</small><b>'+v+'</b><small>'+sub+'</small></div>';
      field('.race-stats').innerHTML=fresh?
        metric('Her hesap','1.000 $','Başlangıç')+metric('Strateji',rows.length,'Seçili grup')+metric('İlk seans','Bekleniyor','İşlem yok'):
        metric('SPY getirisi',rate(change(spy)),'Kıyas')+metric('SPY üstü',wins+' / '+rows.length,'Strateji')+metric('Artıda',green+' / '+rows.length,'Strateji');
      field('.race-intro').textContent=fresh?'Başlangıç kaydı alındı. İlk sonuç bir sonraki seansın ardından hesaplanacak.':
        (period==='month'?(cut?'İlk ay kısmi. ':'Bu ay '):'Başlangıçtan beri ')+rows.length+' stratejinin '+wins+' tanesi SPY’ı geçti.';
      table.innerHTML=line(spy,0)+rows.map((r,i)=>line(r,i+1)).join('');
      for(const b of box.querySelectorAll('[data-period],[data-group]'))
        b.setAttribute('aria-pressed',String(b.dataset.period===period||b.dataset.group===group));
    }
    table.addEventListener('toggle',e=>{
      const d=e.target;
      if(d.open)opened.add(d.dataset.row); else opened.delete(d.dataset.row);
    },true);
    for(const b of box.querySelectorAll('[data-period]')) b.onclick=()=>{period=b.dataset.period;update();};
    for(const b of box.querySelectorAll('[data-group]')) b.onclick=()=>{group=b.dataset.group;update();};
    field('select').value=sort;
    field('select').onchange=e=>{sort=e.target.value;update();};
    field('.race-info').open=opened.has('info');
    update();
  }
  return {render,clear};
})();
