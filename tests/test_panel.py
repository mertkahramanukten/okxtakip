"""Offline regression test. Run python tests/test_panel.py with Playwright Chromium."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
mock = """
window.saved=[{symbol:'AAA',qty:1,avg_cost:100,note:'not'}, {symbol:'BBB',qty:1,avg_cost:0}];
window.supabase={createClient:()=>({rpc:async(fn,args)=>{
  const s=args.p_symbol;
  if(fn==='wl_delete') saved=saved.filter(x=>x.symbol!==s);
  if(fn==='wl_upsert') saved=[...saved.filter(x=>x.symbol!==s),{symbol:s,qty:args.p_qty,avg_cost:args.p_avg_cost,note:args.p_note}];
  if(fn==='tb_login')return {data:'test-session'};
  if(fn==='tb_dashboard')return {error:{message:'Offline QA'}};
  if(fn==='tb_admin_state')return {error:{message:'Offline QA'}};
  if(fn==='us_overview')return {data:{account:{is_admin:true,capital:1000},reports:{paper_league:window.testSnapshot}}};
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
       {symbol:s,price:s==='AAA'?110:90,prevClose:s==='AAA'?100:90,dayChgPct:10}]))};
  }
  if(action==='chart'){
    if(symbol==='AAA') await new Promise(r=>setTimeout(r,80));
    return {symbol,price:110,dayChgPct:range==='5y'?60:10,points:[{close:99},{close:110}]};
  }
  return {};
};
}
"""


def page_content(route):
    name = urlsplit(route.request.url).path.split("/")[-1] or "index.html"
    if route.request.url.startswith("https://local.test/") and name in {"aylik.json", "aylik.html", "index.html", "panel.css", "trend.js", "yaris.js", "rehber.html", "rehber.css", "rehber.js"}:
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
        p.locator('#allTests').click()
        p.wait_for_selector("#year")
        assert p.locator('#strategy option:checked').text_content()=="Orkestra"
        assert p.locator('#strategyGuide').get_attribute('href') == 'rehber.html#orkestra'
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
