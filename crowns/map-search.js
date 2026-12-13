// The local directory also works while Maps is loading or unavailable.
window.MobMapSearch = (() => {
  const $ = id => document.getElementById(id);
  const input = $('q'), results = $('results'), rows = $('matches');
  let selectPark, themeChanged, extras = [];
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try { preference = localStorage.getItem('mob:map:theme'); } catch {}
  function theme() {
    const dark = preference ? preference === 'dark' : system.matches;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('theme').setAttribute('aria-pressed', String(dark));
    $('theme').textContent = dark ? '☀ Light' : '☾ Dark';
    themeChanged?.();
  }
  $('theme').onclick = () => {
    preference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('mob:map:theme', preference); } catch {}
    theme();
  };
  system.addEventListener('change', theme);
  theme();

  function close() {
    results.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }
  function find() {
    if (!input.value.trim()) return close();
    const hits = MobParkSearch.matching(extras.length ? [...extras, ...PINS] : PINS, input.value);
    $('count').textContent = hits.length ? hits.length.toLocaleString() + (hits.length === 1 ? ' spot' : ' spots') : 'No parks or spots found. Try another town, state or country.';
    rows.replaceChildren();
    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    const more = document.createElement('button');
    more.id = 'more';
    let offset = 0;
    function appendPage() {
      more.remove();
      const page = hits.slice(offset, offset + 40);
      for (const park of page) {
        const link = document.createElement('a');
        link.href = park.scanUrl || park.page || 'crowns-3d/?park=' + encodeURIComponent(park.p3d);
        const title = document.createElement('b'), town = document.createElement('span');
        title.textContent = park.name;
        town.textContent = park.street ? 'Street spot · ' + park.town + ' · Mapped by ' + park.mapper : park.town;
        link.append(title, town);
        if (park.page) {
          const warm = () => window.MobPrefetch?.preview(park.page);
          link.addEventListener('pointerenter', warm, { once: true });
          link.addEventListener('focus', warm, { once: true });
        }
        link.onclick = event => {
          if (!selectPark || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          close();
          input.blur();
          selectPark(park);
        };
        rows.append(link);
      }
      if (offset) rows.children[offset].focus({preventScroll:true});
      offset += page.length;
      if (offset < hits.length) {
        more.textContent = 'Show more parks (' + (hits.length - offset) + ' left)';
        rows.append(more);
      }
    }
    more.onclick = appendPage;
    appendPage();
    rows.scrollTop = 0;
  }
  input.addEventListener('input', find);
  input.addEventListener('focus', find);
  input.addEventListener('click', () => { if (results.hidden) find(); });
  $('search').addEventListener('keydown', e => {
    if (e.key === 'Escape' && !results.hidden) { e.preventDefault(); input.focus(); close(); }
    if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      if (results.hidden) find();
      if (rows.childElementCount === 1 && !results.hidden) rows.firstElementChild.click();
      else if (!results.hidden) rows.firstElementChild?.focus();
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      if (results.hidden) find();
      const next = e.target === input ? rows.firstElementChild :
        e.key === 'ArrowDown' ? e.target.nextElementSibling : e.target.previousElementSibling || input;
      next?.focus();
    }
  });
  $('closeSearch').onclick = () => { input.focus(); close(); };
  document.addEventListener('pointerdown', e => { if (!$('search').contains(e.target)) close(); });
  $('search').addEventListener('focusout', e => { if (e.relatedTarget && !$('search').contains(e.relatedTarget)) close(); });
  const asked = new URLSearchParams(location.search).get('find');
  if (asked) { input.value = asked; find(); }
  return {
    connect(select, repaint) {
      selectPark = select;
      themeChanged = repaint;
      if (asked && input.value === asked && !results.hidden && rows.childElementCount === 1) rows.firstElementChild.click();
    },
    setExtras(list) { extras = Array.isArray(list) ? list : []; if (!results.hidden) find(); },
    offline() { selectPark = null; }
  };
})();
