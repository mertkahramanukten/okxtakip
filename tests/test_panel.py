"""Offline regression test. Run python tests/test_panel.py with Playwright Chromium."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
mock = """
window.saved=[{symbol:'AAA',qty:1,avg_cost:100,note:'not'}, {symbol:'BBB',qty:1,avg_cost:0}];
window.supabase={createClient:()=>({rpc:async(fn,args)=>{
  const s=args.p_symbol;
  if(fn==='wl_delete') saved=saved.filter(x=>x.symbol!==s);
  if(fn==='wl_upsert') saved=[...saved.filter(x=>x.symbol!==s),{symbol:s,qty:args.p_qty,avg_cost:args.p_avg_cost,note:args.p_note}];
  if(fn==='tb_logout') window.loggedOut=true;
  return {data:structuredClone(saved)};
}})};
"""
harness = """
token='demo'; document.body.classList.remove('out'); activeTab='takip';
$('panel-takip').hidden=false;
window.calls=[];
window.api={loadWatchlist,inspectTicker,refreshWatchQuotes,showShadowMonths,showLeague,logout,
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
"""


def page_content(route):
    name = route.request.url.split("/")[-1]
    if route.request.url.startswith("https://local.test/") and name in {"aylik.json", "aylik.html", "index.html"}:
        raw = (ROOT / name).read_text(encoding="utf-8")
        if name == "index.html":
            raw = raw.replace("\n}\n</script>", "\n"+harness+"\n}\n</script>")
        route.fulfill(body=raw,content_type=("application/json" if name.endswith(".json") else "text/html")+"; charset=utf-8")
    else:
        route.abort()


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
          rows:Array.from({length:19},(_,i)=>({name:i===0?'SPY':i===1?'<em>test</em>':'Kalkan '+i,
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
        p.evaluate("document.querySelector('#panel-abd').hidden=false;document.querySelector('#usLeague details').open=true")
        for w in (360,390,1280):
            p.set_viewport_size({"width":w,"height":800})
            assert league.evaluate("el=>el.clientWidth>0&&el.scrollWidth<=el.clientWidth")
        p.evaluate("api.logout()")
        assert not league.text_content()
        assert p.evaluate("loggedOut && api.state().items.length===0")
        p.goto("https://local.test/aylik.html")
        p.wait_for_selector("#year")
        assert "31 / 47" in p.locator("#result").inner_text()
        for w in (360,390,1280):
            p.set_viewport_size({"width":w,"height":800})
            for key in ("recent","prior","long","stocks","crypto"):
                p.select_option("#group",key)
                assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
                assert p.locator("#calendar span").count() in [11,12]
        assert not errors,errors
        browser.close()


if __name__ == "__main__":
    test_panel()
    print("Panel checks passed")
