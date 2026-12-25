"""Offline regression test. Run python tests/test_panel.py with Playwright Chromium."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
mock = """
window.saved=[{symbol:'AAA',qty:1,avg_cost:100,note:'not'}, {symbol:'BBB',qty:1,avg_cost:0}];
window.customStrats=[];
window.userAlerts=[];
window.capState={crypto:1000,us:1000,ledger:[]};
window.supabase={createClient:()=>({rpc:async(fn,args)=>{
  const s=args.p_symbol;
  if(fn==='wl_delete') saved=saved.filter(x=>x.symbol!==s);
  if(fn==='wl_upsert') saved=[...saved.filter(x=>x.symbol!==s),{symbol:s,qty:args.p_qty,avg_cost:args.p_avg_cost,note:args.p_note}];
  if(fn==='st_list') return {data:structuredClone(customStrats)};
  if(fn==='st_save') {
    const id=args.p_id||('st-'+(customStrats.length+1));
    const row={id,name:args.p_name,market:args.p_market,base_preset:args.p_base_preset,color:args.p_color,capital:args.p_capital,start_day:args.p_start_day,active:args.p_active,config:args.p_config,deposits:[{delta:args.p_capital,capital:args.p_capital}]};
    customStrats=[...customStrats.filter(x=>x.id!==id),row];
    return {data:structuredClone(customStrats)};
  }
  if(fn==='st_add_capital') {
    customStrats=customStrats.map(x=>x.id===args.p_id?{...x,capital:Number(x.capital)+Number(args.p_delta),deposits:[...(x.deposits||[]),{delta:args.p_delta}]}:x);
    return {data:structuredClone(customStrats)};
  }
  if(fn==='st_delete') { customStrats=customStrats.filter(x=>x.id!==args.p_id); return {data:structuredClone(customStrats)}; }
  if(fn==='al_list') return {data:structuredClone(userAlerts)};
  if(fn==='al_save') {
    userAlerts.unshift({id:'al-'+(userAlerts.length+1),symbol:args.p_symbol,rule:args.p_rule,threshold:args.p_threshold,note:args.p_note,active:true});
    return {data:structuredClone(userAlerts)};
  }
  if(fn==='al_toggle') { userAlerts=userAlerts.map(x=>x.id===args.p_id?{...x,active:args.p_active}:x); return {data:structuredClone(userAlerts)}; }
  if(fn==='al_delete') { userAlerts=userAlerts.filter(x=>x.id!==args.p_id); return {data:structuredClone(userAlerts)}; }
  if(fn==='tb_add_capital') {
    capState.crypto+=Number(args.p_delta);
    capState.ledger.unshift({scope:'crypto',delta:args.p_delta,balance_after:capState.crypto,currency:'USDT',note:args.p_note,created_at:'2026-12-25T00:00:00Z'});
    return {data:{capital:capState.crypto,delta:args.p_delta,ledger:capState.ledger.filter(x=>x.scope==='crypto')}};
  }
  if(fn==='us_add_capital') {
    capState.us+=Number(args.p_delta);
    capState.ledger.unshift({scope:'us',delta:args.p_delta,balance_after:capState.us,currency:'USD',note:args.p_note,created_at:'2026-12-25T00:00:00Z'});
    return {data:{capital:capState.us,delta:args.p_delta,ledger:capState.ledger.filter(x=>x.scope==='us')}};
  }
  if(fn==='cap_ledger') return {data:capState.ledger.filter(x=>!args.p_scope||x.scope===args.p_scope)};
  if(fn==='tb_login')return {data:'test-session'};
  if(fn==='tb_dashboard')return {error:{message:'Offline QA'}};
  if(fn==='tb_admin_state')return {error:{message:'Offline QA'}};
  if(fn==='us_overview')return {data:{account:{is_admin:true,capital:capState.us},reports:{paper_league:window.testSnapshot}}};
  if(fn==='tb_logout') sessionStorage.setItem('logoutDemo','yes');
  return {data:structuredClone(saved)};
}})};
"""
harness = """
if (!sessionStorage.getItem('logoutDemo')) {
token='demo'; document.body.classList.remove('out'); activeTab='takip';
$('panel-takip').hidden=false;
window.calls=[];
window.api={strategyKeys:Object.keys({...STRAT,...EXTRA_STRAT}),loadWatchlist,inspectTicker,refreshWatchQuotes,showShadowMonths,showLeague,logout,
  state:()=>({sel:tkSelected,chart:tkChartData?.symbol,quotes:tkQuotes,items:tkItems})};
fetchMarket=async ({action,symbol,symbols,range})=>{
  if(action==='quotes'){
    if(window.quotesOffline) throw Error('offline');
    calls.push(symbols.split(',').length);
    return {quotes:Object.fromEntries(symbols.split(',').map(s=>[s,window.fail&&s==='BBB'?{error:'no data'}:
       {symbol:s,price:s==='AAA'?110:90,prevClose:s==='AAA'?100:90,dayChgPct:10,sma50:100,sma200:95}]))};
  }
  if(action==='dashboard'){
    return {rows:[
      {symbol:'XLK',name:'Teknoloji',group:'sectors',price:170,d1:1.2,w1:3.1,m1:5.2,m3:12.4,ytd:18.5,y1:22.1,vol20:24.0,above200:true},
      {symbol:'MTUM',name:'Momentum',group:'factors',price:210,d1:0.8,w1:2.0,m1:4.1,m3:9.5,ytd:14.0,y1:19.0,vol20:18.5,above200:true},
      {symbol:'GLD',name:'Altın',group:'macro',price:240,d1:-0.3,w1:0.5,m1:2.0,m3:6.0,ytd:25.0,y1:28.0,vol20:13.2,above200:true},
    ]};
  }
  if(action==='yieldcurve'){
    return {asOf:'2026-12-22',spreads:{s10_2:0.17,s10_3m:0.57,s2_fed:0.97},summary:'Normal eğri',
      points:[{id:'FEDFUNDS',label:'Fed (0A)',now:3.6,m1:3.7,y1:4.5},{id:'DGS2',label:'2Y',now:4.5,m1:4.3,y1:4.2},{id:'DGS10',label:'10Y',now:4.7,m1:4.5,y1:4.4}]};
  }
  if(action==='fundamentals'){
    if(symbol==='AAA'||symbol==='AAPL'){
      return {symbol,supported:true,entityName:'Apple Inc.',summary:{latestFy:2026,revGrowthPct:15.1,netMarginPct:27.6,fcfMarginPct:28.4,debtToEquity:0.61},
        annual:[{fy:2025,rev:390e9,net:98e9,fcf:102e9,marginPct:25.1,eps:6.4},{fy:2026,rev:449e9,net:124e9,fcf:128e9,marginPct:27.6,eps:7.8}]};
    }
    return {symbol,supported:false};
  }
  if(action==='rf_series'){
    const out=[]; let d=new Date('2019-01-02T12:00:00Z');
    for(let i=0;i<1900;i++){
      if(d.getUTCDay()!==0&&d.getUTCDay()!==6){
        const day=d.toISOString().slice(0,10);
        out.push({day,timestamp:day+'T12:00:00.000Z',available_at:day+'T12:00:00.000Z',ratePct:i>800?4.25:1.5});
      }
      d.setUTCDate(d.getUTCDate()+1);
    }
    return {symbol:'DGS3MO',source:'FRED:DGS3MO',currency:'USD',adjustment_type:'none',quality_status:'verified',unit:'annual_pct',count:out.length,series:out};
  }
  if(action==='fx_series'){
    const mkPair=(sym,ccy,fn)=>{
      const out=[]; let d=new Date('2019-01-02T12:00:00Z');
      for(let i=0;i<2400;i++){
        if(d.getUTCDay()!==0&&d.getUTCDay()!==6){
          const day=d.toISOString().slice(0,10);
          const v=Number(fn(i).toFixed(5));
          out.push({day,timestamp:day+'T18:00:00.000Z',available_at:day+'T18:00:00.000Z',open:v,close:v});
        }
        d.setUTCDate(d.getUTCDate()+1);
      }
      return {symbol:sym,source:'yahoo_finance',currency:ccy,adjustment_type:'fx_spot_close',quality_status:'verified',count:out.length,series:out};
    };
    return {
      source:'yahoo_finance',
      pairs:{
        USDTRY:mkPair('USDTRY=X','TRY',i=>6.0+i*0.015),
        EURUSD:mkPair('EURUSD=X','USD',i=>1.12-Math.sin(i/120)*0.04),
        USDTUSD:mkPair('USDT-USD','USD',i=>0.9995+Math.sin(i/45)*0.0015),
      }
    };
  }
  if(action==='backtest_bars'){
    const bars=[]; let d=new Date('2019-06-03T12:00:00Z');
    let p=100;
    const seed=symbol.split('').reduce((a,c)=>a+c.charCodeAt(0),0);
    const totalSteps=2200;
    for(let i=0;i<totalSteps;i++){
      if(d.getUTCDay()!==0&&d.getUTCDay()!==6){
        const day=d.toISOString().slice(0,10);
        const wave=Math.sin((i+seed)/23)*0.008;
        const drift=symbol==='QQQ'?0.0007:symbol==='SPY'?0.0005:symbol==='GLD'?0.0004:symbol==='BIL'?0.00016:0.00055;
        const shock=(i>200&&i<235&&symbol!=='BIL')?-0.009:0;
        const open=Number(p.toFixed(4));
        p=Math.max(10,p*(1+drift+wave+shock));
        const close=Number(p.toFixed(4));
        const divFactor=symbol.endsWith('-USDT')?1:(0.92+0.08*(i/totalSteps));
        const adjOpen=Number((open*divFactor).toFixed(4));
        const adjClose=Number((close*divFactor).toFixed(4));
        bars.push({day,timestamp:day+'T21:00:00.000Z',available_at:day+'T21:00:00.000Z',open,close,adjOpen,adjClose,volume:25000000});
      }
      d.setUTCDate(d.getUTCDate()+1);
    }
    const isCr=symbol.endsWith('-USDT');
    const ccy=isCr?'USDT':(symbol.endsWith('.IS')?'TRY':'USD');
    return {
      symbol,source:isCr?'okx_spot':'yahoo_finance',currency:ccy,market:isCr?'crypto':'us',
      volumeUnit:isCr?'quote_usd':'shares',adjusted:true,
      adjustment_type:isCr?'spot_close':'total_return_adj',
      quality_status:window.degradeData?'degraded':'verified',
      quality:window.degradeData?{warnings:['Mock düşük veri kalitesi uyarısı']}:undefined,
      totalReturnMethod:isCr?'okx_spot_daily':'yahoo_adjclose_reinvested',
      corporateEvents:{dividendsCount:isCr?0:20,splitsCount:0},
      count:bars.length,bars
    };
  }
  if(action==='sentiment'){
    const mkC=(id,label,raw,unit,pct,z,dir,avail=true)=>({id,label,available:avail,rawValue:avail?raw:null,rawUnit:unit,percentile:avail?pct:null,zScore:avail?z:null,sampleSize:avail?120:0,direction:dir,source:'mock'});
    return {
      version:'1.0.0-bm056',experimental:true,
      btcExternalReference:{
        provider:'Alternative.me Fear & Greed Index',scope:'BTC_ONLY',available:true,value:22,classification:'Extreme Fear',timestamp:'2026-12-24T00:00:00.000Z',
        scopeNote:'Yalnızca Bitcoin için harici referans.',recreationDisclaimer:'Anket (%15) askıya alınmıştır; yeniden dağıtım varsayılmaz.',
        publishedWeights:[
          {key:'volatility',label:'Volatilite',weightPct:25,status:'active'},
          {key:'momentum_volume',label:'Momentum ve İşlem Hacmi',weightPct:25,status:'active'},
          {key:'social_media',label:'Sosyal Medya',weightPct:15,status:'active'},
          {key:'surveys',label:'Yatırımcı Anketleri',weightPct:15,status:'paused',note:'Askıya alındı'},
          {key:'btc_dominance',label:'Bitcoin Dominansı',weightPct:10,status:'active'},
          {key:'google_trends',label:'Google Trends',weightPct:10,status:'active'},
        ]
      },
      scopes:[
        {id:'BTC',assetClass:'crypto',title:'Bitcoin (BTC-USDT)',subtitle:'OKX Spot + Sürekli Vadeli',asOfDay:'2026-12-24',lookbackDays:180,
          components:[
            mkC('mom_7d','7 Günlük Momentum',5.2,'%',72,0.7,'higher_is_risk_on'),
            mkC('mom_30d','30 Günlük Momentum',11.4,'%',68,0.5,'higher_is_risk_on'),
            mkC('realized_vol','Gerçekleşen Volatilite (20g)',48.0,'%',45,-0.1,'higher_is_stress'),
            mkC('volume_dev','Hacim Sapması (30g Ort.)',12.0,'%',60,0.3,'neutral_activity'),
            mkC('funding_rate','Perpetual Funding Rate',0.008,'%/8s',55,0.1,'neutral_positioning'),
            mkC('oi_change','Open Interest Değişimi (7g)',4.5,'%',62,0.3,'neutral_positioning'),
            mkC('breadth','Kripto Piyasa Genişliği',70.0,'%',74,0.8,'higher_is_risk_on'),
          ],
          redundancy:{effectiveN:2.6,analyzedComponents:7,warnings:[{a:'mom_7d',b:'breadth',r:0.75,message:'7 Günlük Momentum ↔ Kripto Piyasa Genişliği yüksek korelasyonlu (r = +0.75).'}]}},
        {id:'ETH',assetClass:'crypto',title:'Ethereum (ETH-USDT)',subtitle:'OKX Spot + Sürekli Vadeli',asOfDay:'2026-12-24',lookbackDays:180,
          components:[
            mkC('mom_7d','7 Günlük Momentum',3.1,'%',60,0.3,'higher_is_risk_on'),
            mkC('mom_30d','30 Günlük Momentum',6.2,'%',55,0.1,'higher_is_risk_on'),
            mkC('realized_vol','Gerçekleşen Volatilite (20g)',52.0,'%',40,-0.3,'higher_is_stress'),
            mkC('volume_dev','Hacim Sapması (30g Ort.)',5.0,'%',52,0.1,'neutral_activity'),
            mkC('funding_rate','Perpetual Funding Rate',0.006,'%/8s',50,0.0,'neutral_positioning'),
            mkC('oi_change','Open Interest Değişimi (7g)',null,'%',null,null,'neutral_positioning',false),
            mkC('breadth','Kripto Piyasa Genişliği',70.0,'%',74,0.8,'higher_is_risk_on'),
          ],
          redundancy:{effectiveN:2.4,analyzedComponents:6,warnings:[]}},
        {id:'US_EQUITY',assetClass:'equity',title:'ABD Hisse Senedi Piyasası',subtitle:'SPY + ^VIX + 11 Sektör',asOfDay:'2026-12-24',lookbackDays:180,
          components:[
            mkC('index_mom','Endeks Momentumu (30g/63g)',2.5,'%',55,0.2,'higher_is_risk_on'),
            mkC('ma_breadth','50g Ort. Üstü Varlık Oranı',64,'%',52,0.1,'higher_is_risk_on'),
            mkC('realized_vol','Gerçekleşen Volatilite (20g)',16.5,'%',60,0.3,'higher_is_stress'),
            mkC('volume_dev','Hacim Sapması (30g Ort.)',-10,'%',42,-0.2,'neutral_activity'),
            mkC('drawdown','Zirveden Düşüş (52H)',-2.1,'%',70,0.6,'higher_is_risk_on'),
            mkC('vix','ABD VIX (Cboe ^VIX)',15.2,'puan',82,1.1,'higher_is_stress'),
          ],
          redundancy:{effectiveN:2.1,analyzedComponents:6,warnings:[]}},
        {id:'BIST100',assetClass:'equity',title:'BIST 100 (XU100.IS)',subtitle:'XU100.IS + 10 Likit BIST',asOfDay:'2026-12-24',lookbackDays:180,
          components:[
            mkC('index_mom','Endeks Momentumu (30g/63g)',-4.0,'%',35,-0.5,'higher_is_risk_on'),
            mkC('ma_breadth','50g Ort. Üstü Varlık Oranı',40,'%',42,-0.2,'higher_is_risk_on'),
            mkC('realized_vol','Gerçekleşen Volatilite (20g)',22.0,'%',65,0.4,'higher_is_stress'),
            mkC('volume_dev','Hacim Sapması (30g Ort.)',-5.0,'%',50,0.0,'neutral_activity'),
            mkC('drawdown','Zirveden Düşüş (52H)',-14.0,'%',22,-0.9,'higher_is_risk_on'),
          ],
          redundancy:{effectiveN:1.8,analyzedComponents:5,warnings:[]}},
      ],
      highVolCoins:[]
    };
  }
  if(action==='macro'){
    const mDays=Array.from({length:18},(_,i)=>`${2025+Math.floor(i/12)}-${String((i%12)+1).padStart(2,'0')}-01`);
    const dDays=Array.from({length:120},(_,i)=>new Date(Date.UTC(2026,0,2+i)).toISOString().slice(0,10));
    const rawSeries={
      CPIAUCSL:mDays.map((day,i)=>({day,val:300+i*1.1})),
      CPILFESL:mDays.map((day,i)=>({day,val:310+i*0.9})),
      UNRATE:mDays.map(day=>({day,val:4.0})),
      FEDFUNDS:mDays.map((day,i)=>({day,val:i>14?3.88:3.63})),
      DGS3MO:dDays.map(day=>({day,val:4.45})),
      DGS10:dDays.map(day=>({day,val:5.02})),
      T10Y2Y:dDays.map(day=>({day,val:0.19})),
      T10Y3M:dDays.map(day=>({day,val:0.58})),
      VIXCLS:dDays.map(day=>({day,val:15.68})),
      DTWEXBGS:dDays.map((day,i)=>({day,val:120+i*0.05})),
      BAMLH0A0HYM2:dDays.map((day,i)=>({day,val:3.55+(i>100?-0.08:0)})),
      NFCI:dDays.filter((_,i)=>i%7===0).map(day=>({day,val:-0.438})),
    };
    const ids=Object.keys(rawSeries);
    return {
      version:'1.0.0-bm057',source:'FRED (St. Louis Fed)',
      alfredPolicy:'Revize edilen seriler backtestte yalnızca ALFRED vintage ile kullanılabilir.',
      indicators:ids.map(id=>({id,label:id+' Gösterge',unit:'%',freq:'daily',revised:['CPIAUCSL','CPILFESL','UNRATE','FEDFUNDS','DTWEXBGS','NFCI'].includes(id),alfredRequiredForBacktest:['CPIAUCSL','CPILFESL','UNRATE','FEDFUNDS','DTWEXBGS','NFCI'].includes(id),license:'Public Domain',available:true,lastDay:'2026-12-23',last:rawSeries[id].at(-1).val,chg1m:0.1,chg3m:0.2})),
      rawSeries
    };
  }
  if(action==='ratios'){
    const rDays=Array.from({length:80},(_,i)=>new Date(Date.UTC(2026,8,1+i)).toISOString().slice(0,10));
    const mkS=(base,drift)=>rDays.map((day,i)=>({day,close:Number((base*Math.pow(drift,i)).toFixed(4))}));
    return {
      version:'1.0.0-bm058',
      sources:['yahoo_finance','okx_spot'],
      directTradeSignal:false,
      rawSeries:{
        QQQ:mkS(500,1.0018), SPY:mkS(550,1.0010), IWM:mkS(210,1.0005), RSP:mkS(175,1.0012),
        XLY:mkS(190,1.0016), XLP:mkS(80,1.0004), HYG:mkS(78,1.0009), LQD:mkS(109,1.0003),
        TLT:mkS(92,0.9996), GLD:mkS(240,1.0002),
        'ETH-USDT':mkS(2800,1.0022), 'BTC-USDT':mkS(90000,1.0011)
      }
    };
  }
  if(action==='alfred_vintage'){
    return {seriesId:'CPIAUCSL',vintageDate:'2024-06-15',lastObservationDay:'2024-05-01',vintageValue:313.225,latestRevisedValue:313.175,revisionDelta:-0.05,revisedSinceVintage:true,eligibleForBacktestSignal:true};
  }
  if(action==='chart'){
    if(symbol==='AAA') await new Promise(r=>setTimeout(r,80));
    if(window.studioChartMode){
      const pts=Array.from({length:60},(_,i)=>{
        const d=new Date(Date.UTC(2026,0,1+i*3)).toISOString().slice(0,10);
        const drift=symbol==='QQQ'?1.006:symbol==='SPY'?1.003:1.001;
        return {date:d,close:Number((100*Math.pow(drift,i)).toFixed(2))};
      });
      return {symbol,price:pts.at(-1).close,dayChgPct:1.2,points:pts};
    }
    return {symbol,price:110,dayChgPct:range==='5y'?60:10,points:[{date:'2026-12-23',close:99},{date:'2026-12-24',close:110}]};
  }
  return {};
};
}
"""


def page_content(route):
    name = urlsplit(route.request.url).path.split("/")[-1] or "index.html"
    if route.request.url.startswith("https://local.test/") and name in {"aylik.json", "aylik.html", "index.html", "panel.css", "trend.js", "yaris.js", "rehber.html", "rehber.css", "rehber.js", "engine.js", "studio.js", "importer.js", "sentiment.js", "macro.js", "koyfin.js"}:
        raw = (ROOT / name).read_text(encoding="utf-8")
        if name == "index.html":
            raw = raw.replace("\n}\n</script>", "\n"+harness+"\n}\n</script>")
        route.fulfill(body=raw,content_type={".json":"application/json", ".css":"text/css", ".js":"text/javascript"}.get(Path(name).suffix,"text/html")+"; charset=utf-8")
    else:
        route.abort()


def check_guide(p, strategy_keys, history_links):
    p.goto("https://local.test/rehber.html")
    cards = p.locator("details[data-kind]")
    ids = cards.evaluate_all("els=>els.map(e=>e.id)")
    assert len(ids) == len(set(ids))
    assert set(strategy_keys) == set(p.locator('[data-kind=kripto]').evaluate_all("els=>els.map(e=>e.id)"))
    assert len(strategy_keys) == 16
    assert p.locator('[data-kind=abd]').count() == 13
    assert p.locator('[data-kind=hisse]').count() == 5
    assert p.locator('[data-kind=gecmis]').count() == 4
    assert p.locator('[data-kind=kiyas]').count() == 1
    assert set(history_links).issubset(ids)
    assert p.evaluate("""() => Array.from(document.querySelectorAll(
        '#abd details:not([data-kind=info])')).every(el =>
        TradeGuideLink(el.querySelector('strong').textContent) === 'rehber.html#'+el.id)""")
    assert p.locator("#abd").is_visible() and not p.locator("#kripto").is_visible()
    p.locator("#markets a[href='#kripto']").click()
    assert p.locator("#kripto").is_visible()
    p.locator("#find").fill("KOSUCU SEYREK")
    assert p.locator("details:visible").count() == 1
    p.locator("#kosucu_seyrek summary").press("Enter")
    assert "12 ATR" in p.locator("#kosucu_seyrek dd").nth(1).inner_text()
    p.locator("#find").fill("kırılım")
    assert p.locator("#abd").is_visible() and p.locator("#kripto").is_visible()
    p.locator("#find").fill("<b>fixture</b>")
    assert p.locator("#nothing").is_visible()
    p.locator("#nothing button").click()
    assert p.locator("#kripto").is_visible() and not p.locator("#abd").is_visible()
    p.locator("#markets a[href='#sozluk']").click()
    assert p.locator("#atr").is_visible()
    p.go_back()
    p.locator("#kripto").wait_for(state="visible")
    p.goto("https://local.test/rehber.html#orkestra")
    p.locator("#scenario").wait_for(state="visible")
    out = p.locator("#scenario output")
    assert "Sektör rotasyonu" in out.inner_text()
    p.locator("#breadth").press("ArrowLeft")
    assert "Sektör rotasyonu" in out.inner_text()
    p.locator("#breadth").press("ArrowLeft")
    assert "Kalkan V2" in out.inner_text()
    p.locator("#bull").uncheck()
    assert "BIL" in out.inner_text()
    p.goto("https://local.test/rehber.html#kaplumbaga_20")
    p.locator("#kaplumbaga_20[open]").wait_for(state="visible")
    cards.evaluate_all("els=>els.forEach(e=>e.open=true)")
    for w in (320,360,390,768,1280):
        p.set_viewport_size({"width":w,"height":800})
        for section in ("abd","kripto","sozluk"):
            p.locator(f"#markets a[href='#{section}']").click()
            assert p.locator("#"+section).is_visible()
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    p.locator(".tb-top .tb-link").click()
    p.locator("#lform").wait_for(state="visible")


def test_panel():
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
        p = browser.new_page(viewport={"width":390,"height":844})
        p.set_default_timeout(3500)
        p.route("**/*",page_content)
        p.on("pageerror",lambda e: (print("JS error",e),errors.append(str(e))))
        p.add_init_script(mock)
        p.goto("https://local.test/index.html")
        strategy_keys = p.evaluate("api.strategyKeys")
        assert p.locator(".guide-home").is_visible()
        p.evaluate("api.loadWatchlist()")
        summary = p.locator("#tkPortfolioSum")
        assert "200,00" in summary.inner_text() and "+10,00" in summary.inner_text()
        assert "maliyeti eksik" in summary.inner_text()
        p.evaluate("saved.push({symbol:'CCC',qty:1,avg_cost:100});quotesOffline=true;api.loadWatchlist()")
        assert "Kısmi değer" in summary.inner_text() and "—" in p.locator(".tk-pbox").last.inner_text()
        p.evaluate("saved.pop();quotesOffline=false;api.loadWatchlist()")
        p.evaluate("fail=true;api.refreshWatchQuotes()")
        assert "200,00" in summary.inner_text() and "Önceki fiyat" in summary.inner_text()
        p.evaluate("Promise.all([api.inspectTicker('AAA'),api.inspectTicker('BBB')])")
        assert p.evaluate("api.state().chart") == "BBB"
        p.evaluate("fail=false;api.inspectTicker('AAA')")
        p.locator("#tkQty").fill("77")
        p.set_viewport_size({"width":844,"height":390})
        p.wait_for_timeout(220)
        assert p.locator("#tkQty").input_value()=="77"
        p.locator('[data-range="5y"]').click()
        p.wait_for_selector("#tkQty")
        assert p.locator("#tkQty").input_value()=="77"
        assert "+10,00%" in p.locator(".tk-head").inner_text()
        p.evaluate("quotesOffline=true;api.inspectTicker('AAA')")
        assert "—" in p.locator(".tk-head").inner_text() and p.locator("#tkChartWrap").count()==1
        p.evaluate("quotesOffline=false")
        p.once("dialog",lambda dialog:dialog.dismiss())
        p.locator("#tkRemoveBtn").click()
        assert p.evaluate("saved.length")==2
        p.once("dialog",lambda dialog:dialog.accept())
        p.locator("[data-del='AAA']").click()
        p.locator("#tkUndo button").click()
        assert p.evaluate("saved.find(x=>x.symbol==='AAA').note")=="not"
        p.evaluate("saved=Array.from({length:65},(_,i)=>({symbol:'X'+i})); calls=[]; api.loadWatchlist()")
        assert p.evaluate("calls")==[30,30,5]
        p.evaluate("api.showShadowMonths({reports:{live_shadow:{series:[{day:'2026-10-31',shadow_equity:1000},{day:'2026-11-20',shadow_equity:1090}]}}})")
        assert "+9,00%" in p.locator("#usMonths").text_content()
        p.evaluate("api.showShadowMonths({account:{scale:2},reports:{live_shadow:{series:[{day:'2026-12-23',shadow_equity:1100},{day:'2026-12-12',shadow_equity:1000}]}}})")
        assert "İlk kayıttan beri" in p.locator("#usMonths").text_content()
        assert "+200,00 $ (+10,00%)" in p.locator("#usMonths").text_content()
        p.evaluate("""window.race={reports:{paper_league:{version:1,start:'2026-12-23',day:'2026-12-23',sessions:0,
          rows:Array.from({length:19},(_,i)=>({name:i===0?'SPY':i===1?'<em>test</em>':i===14?'Hisse · Swing':i>13?'Hisse · Test '+i:'Kalkan '+i,
          mtd:0,dd:0,drag:0,orders:0,monthBase:1000,equity:1000}))}}};
          api.showLeague(race);document.querySelector('#usLeague details').open=true;""")
        league = p.locator("#usLeague")
        assert "Başlangıç kaydı" in league.text_content()
        assert league.locator(".league-line").count()==19 and not league.locator("em").count()
        p.evaluate("""const r=race.reports.paper_league;r.sessions=1;
          r.rows[2].equity=1010;r.rows[2].mtd=1;api.showLeague(race);api.showLeague(race)""")
        assert "1 tanesi" in league.text_content() and "+1,00%" in league.text_content()
        assert league.locator('details[open]').count()==1
        p.evaluate("api.showLeague({reports:{paper_league:{}}});api.showLeague(race)")
        assert "1 tanesi" in league.text_content()
        p.locator('#tab-yaris').click()
        assert p.url.endswith('#yaris') and league.is_visible()
        league.locator('[data-group=stock]').click()
        assert league.locator('.league-line').count()==6
        assert league.locator('[data-row="Hisse · Swing"] .guide-short').get_attribute('href') == 'rehber.html#hisse-swing'
        assert league.locator('[data-row="SPY"] .guide-short').get_attribute('href') == 'rehber.html#spy'
        league.locator('[data-group=fund]').click()
        assert league.locator('.league-line').count()==14
        league.locator('[data-group=all]').click()
        league.locator('[data-period=total]').click()
        assert 'Başlangıçtan beri' in league.locator('.race-intro').inner_text()
        league.locator('select').select_option('name')
        league.locator('.league-line summary').nth(1).click()
        assert league.locator('.race-detail:visible').count()==1
        p.evaluate("api.showLeague(race)")
        assert league.locator('.race-detail:visible').count()==1
        for w in (320,360,390,768,1280):
            p.set_viewport_size({"width":w,"height":800})
            assert league.evaluate("el=>el.clientWidth>0&&el.scrollWidth<=el.clientWidth")
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
            assert p.locator("#tablist").evaluate("el=>el.scrollWidth<=el.clientWidth")
        p.locator("#tab-abd").click()
        p.locator("#usSec .tb-jump").click()
        league.wait_for(state="visible")
        p.locator("#calendarSwitch").click()
        assert p.locator("#raceCalendar").is_visible()
        assert not p.locator("#ownerPlan").is_visible()
        # BM-052: Portfolio Importer modal (text/CSV + BIST/Crypto normalization + commit)
        p.locator("#tab-takip").click()
        p.locator("#tkImportBtn").click()
        assert p.locator("#impDialog").is_visible()
        p.locator('[data-impmode="pdf"]').click()
        assert p.locator("#impPanePdf").is_visible()
        p.locator('[data-impmode="text"]').click()
        p.locator("#impPasteBox").fill("AAPL 10 185.50\nTHYAO 200 295,40\nBTC 0.05 92000")
        p.locator("#impParseTextBtn").click()
        assert p.locator("#impRows tr").count() == 3
        p.locator("#impCommitBtn").click()
        p.wait_for_timeout(150)
        assert p.evaluate("saved.some(x=>x.symbol==='THYAO.IS'&&x.qty===200)")
        assert p.evaluate("saved.some(x=>x.symbol==='BTC-USDT'&&x.qty===0.05)")
        p.evaluate("document.getElementById('impDialog').close()")
        # BM-053: Koyfin Heatmap, FRED Yield Curve, Risk-Return Scatter, Portfolio X-Ray, SEC EDGAR card & Alerts
        p.locator("#kfHeatBody tr[data-kfsym='XLK']").wait_for(state="visible")
        p.locator('[data-kfgrp="sectors"]').click()
        assert p.locator("#kfHeatBody tbody tr").count() == 1
        p.locator('[data-kfgrp="all"]').click()
        p.locator('[data-kfpane="macro"]').click()
        p.locator("#kfMacroDerived").wait_for(state="visible")
        m_txt = p.locator("#kfMacroBody").inner_text()
        assert "Yıllık Enflasyon (Yerel)" in m_txt
        assert "Enflasyon Eğilimi" in m_txt
        assert "Faiz Değişim Eğilimi" in m_txt
        assert "Getiri Eğrisi İnversiyonu" in m_txt
        assert "Kredi Riski Değişimi" in m_txt
        assert "ABD Doları Eğilimi" in m_txt
        assert "12 / 12 Aktif" in m_txt
        assert "Göreceli Performans Oranları" in m_txt
        assert "8 / 8 Aktif" in m_txt
        assert "Doğrudan yatırım sinyali değildir" in m_txt
        for pair in ("QQQ / SPY", "IWM / SPY", "RSP / SPY", "XLY / XLP", "HYG / LQD", "SPY / TLT", "GLD / SPY", "ETH / BTC"):
            assert pair in m_txt, f"Missing ratio pair in UI: {pair}"
        assert p.locator("#kfRelRatiosCard svg.spark").count() == 8
        for w in (320,360,390,768,1280):
            p.set_viewport_size({"width":w,"height":800})
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
        p.set_viewport_size({"width":1280,"height":800})
        p.locator('#kfAlfredForm button[type="submit"]').click()
        p.wait_for_timeout(120)
        assert "313,225" in p.locator("#kfAlfredOut").inner_text()
        assert "Revizyon tespit edildi" in p.locator("#kfAlfredOut").inner_text()
        p.locator('[data-kfpane="sentiment"]').click()
        p.locator("#kfSentGrid .kf-sent-card").first.wait_for(state="visible")
        sent_txt = p.locator("#kfSentBody").inner_text()
        assert "Deneysel Piyasa Duyarlılığı" in sent_txt
        assert "YALNIZCA BİTCOİN" in sent_txt
        assert "Askıya Alındı" in sent_txt
        assert "ABD Hisse Senedi Piyasası" in sent_txt
        assert "BIST 100" in sent_txt
        p.locator('[data-sentscope="ETH"]').click()
        assert "Eksik (0 sayılmaz)" in p.locator("#kfSentDetail").inner_text()
        p.locator('[data-sentm="zscore"]').click()
        p.locator('[data-sentact="zeroPos"]').click()
        p.locator('[data-kfpane="yield"]').click()
        assert "10Y − 2Y Makası" in p.locator("#kfYcBody").inner_text()
        p.locator('[data-kfpane="scatter"]').click()
        assert "R²" in p.locator("#kfScatterBody").inner_text()
        p.evaluate("window.studioChartMode = true")
        p.locator('[data-kfpane="xray"]').click()
        p.locator("#kfXrayBody .kf-corr").wait_for(state="visible")
        assert "SPY Betası" in p.locator("#kfXrayBody").inner_text()
        p.evaluate("window.studioChartMode = false")
        p.locator('[data-kfpane="alerts"]').click()
        p.locator("#kfAlSym").fill("AAA")
        p.locator("#kfAlRule").select_option("price_above")
        p.locator("#kfAlThr").fill("100")
        p.locator('#kfAlertForm button[type="submit"]').click()
        p.locator("#kfAlertList .kf-trig").wait_for(state="visible")
        assert "TETİKLENDİ" in p.locator("#kfAlertList").inner_text()
        p.evaluate("api.inspectTicker('AAPL')")
        p.locator("#tkFundSlot .kf-fund").wait_for(state="visible")
        assert "Apple Inc." in p.locator("#tkFundSlot").inner_text()
        for w in (320,360,390,768,1280):
            p.set_viewport_size({"width":w,"height":800})
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
        # BM-052: Crypto balance top-up
        p.locator("#tab-kripto").click()
        p.locator('[data-crdelta="500"]').click()
        p.wait_for_timeout(120)
        assert p.evaluate("capState.crypto === 1500")
        assert "+500 USDT" in p.locator("#crCapMsg").inner_text()
        # BM-052 / BM-054: Strategy Studio — tweak preset, risk controls, simulate with institutional validation, save 2 strategies, top up & combine
        p.locator("#tab-studyo").click()
        p.evaluate("window.studioChartMode = true")
        p.locator("#stPreset").select_option("kalkan")
        assert p.locator('#stForm input[name="feeFlat"]').input_value() == "0.5"
        p.locator("#stCostPreset").select_option("midas_us")
        assert p.locator('#stForm input[name="feeFlat"]').input_value() == "1.5"
        p.locator("#stCostPreset").select_option("okx")
        assert p.locator('#stForm input[name="feePct"]').input_value() == "0.1"
        p.locator("#stCostPreset").select_option("avg_us")
        p.locator("#stRiskBox summary").click()
        p.locator('#stForm input[name="maxAssetWeightPct"]').fill("50")
        p.locator('#stForm input[name="volTargetPct"]').fill("15")
        p.locator('#stForm input[name="maxDrawdownPct"]').fill("12")
        p.locator("#stSimBtn").click()
        p.locator("#stChart .tb-yunit").wait_for(state="visible")
        assert "Bakiye ($)" in p.locator("#stChart .tb-yunit").inner_text()
        assert "Excess Sharpe" in p.locator("#stKpis").inner_text()
        assert "VaR / CVaR" in p.locator("#stKpis").inner_text()
        assert "Doğrulandı" in p.locator("#stKpis").inner_text()
        assert p.locator("#stQualityBanner").is_hidden()
        val_txt = p.locator("#stValPanel").inner_text()
        assert "Finansal Veri Bütünlüğü" in val_txt
        assert "Para Birimi Normalizasyonu" in val_txt
        assert "Deflated Sharpe (DSR)" in val_txt
        assert "Overfitting Olasılığı (PBO)" in val_txt
        assert "Bağımsız Test (Holdout %25)" in val_txt
        assert "Sıfır Test Sızıntısı" in val_txt
        assert "Finansal Varsayımlar" in val_txt
        p.locator('#stChart [data-stunit="pct"]').click()
        assert "Getiri (%)" in p.locator("#stChart .tb-yunit").inner_text()
        # BM-055: Switch portfolio currency to TRY -> historical USD/TRY FX conversion & FX attribution
        p.locator("#stPortfolioCurrency").select_option("TRY")
        p.locator('#stChart [data-stunit="money"]').click()
        p.locator("#stSimBtn").click()
        p.wait_for_timeout(150)
        assert "Bakiye (₺)" in p.locator("#stChart .tb-yunit").inner_text()
        assert "USDTRY" in p.locator("#stFxCard").inner_text()
        assert "Döviz Kuru Etkisi (FX)" in p.locator("#stFxCard").inner_text()
        # Switch back to USD and save 2 strategies (USD + Crypto/USDT), top up & combine in TRY
        p.locator("#stPortfolioCurrency").select_option("USD")
        p.locator("#stSaveBtn").click()
        p.locator("#stSavedList .st-card").first.wait_for(state="visible")
        p.locator("#stPreset").select_option("kirilim")
        p.locator("#stSaveBtn").click()
        p.wait_for_timeout(100)
        assert p.locator("#stSavedList .st-card").count() == 2
        p.locator('#stSavedList [data-stact="topup"][data-delta="250"]').first.click()
        p.wait_for_timeout(100)
        assert p.evaluate("customStrats[0].capital === 1250")
        p.locator("#stCombinedCurrency").select_option("TRY")
        p.locator("#stCombinedBtn").click()
        p.locator("#stCombinedChart .tb-yunit").wait_for(state="visible")
        assert "Bakiye (₺)" in p.locator("#stCombinedChart .tb-yunit").inner_text()
        assert "Excess Sharpe" in p.locator("#stCombinedKpis").inner_text()
        assert "Yerel / Kur Etkisi" in p.locator("#stCombinedKpis").inner_text()
        for w in (320,360,390,768,1280):
            p.set_viewport_size({"width":w,"height":800})
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
            assert p.locator("#tablist").evaluate("el=>el.scrollWidth<=el.clientWidth")
        p.evaluate("window.studioChartMode = false")
        p.evaluate("document.querySelector('#pwOld').value='fixture';document.querySelector('#usBody').textContent='test-account'")
        with p.expect_navigation():
            p.locator("#logout").click()
        assert not p.locator("#usLeague").text_content().strip()
        assert p.evaluate("sessionStorage.getItem('logoutDemo')==='yes'")
        assert p.locator('#pwOld').input_value()=='' and 'test-account' not in p.locator('#usBody').text_content()
        assert not p.locator("#logout").is_visible()
        assert p.locator("#lform").is_visible()
        p.locator("#seePass").click()
        assert p.locator('#lpass').get_attribute("type")=="text"
        p.locator("#signup").click()
        assert p.locator("#lpass").get_attribute("type")=="password"
        assert p.locator("#regBox").is_visible()
        p.locator("#signup").click()
        for w in (320,360,390,768,1280):
            p.set_viewport_size({"width":w,"height":800})
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
        p.locator(".guide-home").click()
        assert p.locator("#markets").is_visible()
        p.locator(".tb-top .tb-link").click()
        p.locator('[data-sample=Orkestra]').click()
        assert p.locator('#samplePlot [data-label]').first.inner_text()=="Orkestra"
        assert "Bakiye ($)" in p.locator('#samplePlot .tb-yunit').inner_text()
        p.locator('#allTests').click()
        p.wait_for_selector("#year")
        assert p.locator('#strategy option:checked').text_content()=="Orkestra"
        assert p.locator('#strategyGuide').get_attribute('href') == 'rehber.html#orkestra'
        assert "Bakiye ($)" in p.locator('#historyPlot .tb-yunit').inner_text()
        p.locator('#historyPlot input').press("Home")
        assert p.locator('#historyPlot [data-when]').text_content()=="Başlangıç"
        p.locator(".tb-top .tb-link").click()
        p.locator("#lform").wait_for(state="visible")
        assert p.url.endswith('#yaris')
        p.evaluate("""window.testSnapshot={version:1,start:'2026-12-23',day:'2026-12-23',sessions:0,
          rows:Array.from({length:19},(_,i)=>({name:i?'Test '+i:'SPY',
          mtd:0,dd:0,drag:0,orders:0,monthBase:1000,equity:1000}))}""")
        p.locator("#luser").fill("demo")
        p.locator("#lpass").fill("local-test")
        p.locator("#lsubmit").click()
        p.locator("#usLeague .race-stats").wait_for(state="visible")
        assert p.locator("#usLeague .league-line").count()==19
        p.locator("#calendarSwitch").click()
        assert p.locator("#ownerPlan").is_visible()
        with p.expect_navigation():
            p.locator("#logout").click()
        assert p.locator("#lform").is_visible() and not p.locator("#ownerPlan").is_visible()
        p.goto("https://local.test/aylik.html")
        p.wait_for_selector("#year")
        assert "31 / 47" in p.locator("#result").inner_text()
        for w in (320,360,390,768,1280):
            p.set_viewport_size({"width":w,"height":800})
            for key in ("recent","prior","long","stocks","crypto"):
                p.select_option("#group",key)
                assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
                assert p.locator("#calendar span").count() in [11,12]
        links = []
        for key in ("recent","prior","long","stocks","crypto"):
            p.select_option("#group",key)
            for n in range(p.locator("#strategy option").count()):
                p.select_option("#strategy",index=n)
                link = p.locator("#strategyGuide").get_attribute("href")
                assert link.startswith("rehber.html#")
                links.append(link.split("#")[1])
        check_guide(p,strategy_keys,links)
        assert not errors,errors
        browser.close()


if __name__ == "__main__":
    test_panel()
    print("Panel checks passed")
