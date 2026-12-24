// Links in the race and the historical report use the same Turkish names.
window.TradeGuideLink = (name, stocks = false) => {
  const slug = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/ı/g,'i').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  return 'rehber.html#' + (stocks && slug !== 'spy' ? 'hisse-' : '') + slug;
};

(() => {
  const get = id => document.getElementById(id);
  const nav = get('markets');
  if (!nav || !get('finder')) return;
  const sections = [...document.querySelectorAll('main > section')];
  const groups = [...document.querySelectorAll('.group')];
  const cards = [...document.querySelectorAll('details[data-kind]')];
  const search = get('find');
  const fold = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/ı/g,'i').replace(/[_·/()-]+/g,' ').trim();
  const index = cards.map(el => fold([el.id, el.closest('section').id,
    el.closest('.group').querySelector('h2').textContent,
    el.querySelector('summary').textContent, el.querySelector('dl').textContent].join(' ')));
  let current = sections[0];
  function display() {
    const q = fold(search.value);
    const words = q.split(/\s+/);
    let count = 0;
    cards.forEach((el,i) => {
      el.hidden = !!q && !words.every(w => index[i].includes(w));
      if (!el.hidden) count++;
    });
    groups.forEach(g => g.hidden = !g.querySelector('details:not([hidden])'));
    sections.forEach(s => {
      s.hidden = q ? !s.querySelector('.group:not([hidden])') : s !== current;
      s.querySelector('.overview').hidden = !!q;
    });
    for (const a of nav.querySelectorAll('a')) {
      if (!q && a.hash === '#'+current.id) a.setAttribute('aria-current','location');
      else a.removeAttribute('aria-current');
    }
    get('reset').hidden = !search.value;
    get('matches').textContent = q ? 'Tüm bölümlerde ' + count + ' sonuç' : '';
    get('nothing').hidden = !q || !!count;
  }
  function navigate() {
    const target = get(location.hash.slice(1));
    const card = cards.includes(target) ? target : null;
    current = card ? card.closest('section') : sections.includes(target) ? target : sections[0];
    search.value = '';
    display();
    if (card) {
      card.open = true;
      card.querySelector('summary').focus({preventScroll:true});
      card.scrollIntoView({block:'start'});
    } else if (sections.includes(target)) nav.scrollIntoView({block:'start'});
  }
  nav.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (location.hash !== a.hash) history.pushState(null,'',a.hash);
    navigate();
  });
  document.querySelectorAll('.foot a:last-child').forEach(a => {
    a.href = '#' + a.closest('section').id;
    a.addEventListener('click', e => {
      if (a.hash === location.hash && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        navigate();
      }
    });
  });
  if (navigator.clipboard?.writeText) {
    document.querySelectorAll('.foot a:first-child').forEach(a => {
      a.textContent = 'Bağlantıyı kopyala';
      a.addEventListener('click', async e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        try {
          await navigator.clipboard.writeText(a.href);
          a.textContent = 'Kopyalandı ✓';
          setTimeout(() => a.textContent = 'Bağlantıyı kopyala',2000);
        } catch {
          location.hash = a.hash;
          a.textContent = 'Adres çubuğundan kopyala';
        }
      });
    });
  }
  window.addEventListener('hashchange',navigate);
  search.addEventListener('input',display);
  function clear() {
    search.value = '';
    display();
    search.focus();
  }
  get('reset').onclick = clear;
  get('nothing').querySelector('button').onclick = clear;
  get('finder').hidden = false;
  const scenario = get('scenario');
  function simulate() {
    const n = Number(get('breadth').value);
    get('count').textContent = n + ' / 9';
    scenario.querySelector('output').textContent = !get('bull').checked
      ? 'BIL seçilir. SPY koşulu sağlanmadığı için sektör sayısı kararı değiştirmez.'
      : n >= 6 ? 'Sektör rotasyonu çalışır. Altı sektör eşiğine ulaşıldı.'
      : 'Kalkan V2 çalışır. Altı sektörün altında kalındı.';
  }
  scenario.hidden = false;
  scenario.addEventListener('input',simulate);
  simulate();
  navigate();
})();
