// Helpers for the shared park page look (park-shell.css): the park switcher on the park's name, a switch
// button (Labels, Crowns) and the Fullscreen button. 3rd Lair has its own copies inside third-lair/index.html.
window.MobParkShell = (() => {
  const inSub = /\/(third-lair|crowns-3d)\//.test(location.pathname);
  const root = inSub ? '../' : '';
  // The US map is the site's front page; each hand-built park has its own page.
  const parks = [
    ['map', '', 'All skateparks · map'],
    ['orono', 'orono.html', 'Orono Park · Elk River'],
    ['st-cloud', 'st-cloud.html', 'Heritage Park · St. Cloud'],
    ['third-lair', 'third-lair/', '3rd Lair · Golden Valley'],
    ['scans', 'scans.html', 'LiDAR scans & street spots'],
    ['vote', 'vote.html', 'Vote on crown clips'],
  ];
  function picker(select, current) {
    select.replaceChildren(...parks.map(([key, path, label]) => {
      const option = document.createElement('option');
      option.value = root + path || './';
      if (option.value === '') option.value = './';
      option.textContent = label;
      if (key === current) { option.selected = true; option.defaultSelected = true; }
      return option;
    }));
    if (!parks.some(([key]) => key === current)) {
      // A park without its own page (the Google 3D page) shows its own name first.
      const here = document.createElement('option');
      here.value = ''; here.textContent = current; here.selected = here.defaultSelected = true;
      select.prepend(here);
    }
    select.onchange = () => { if (select.value) location.href = new URL(select.value, location.href).href; };
    // Back shows this page again: put the picker back on it.
    addEventListener('pageshow', () => { const o = [...select.options].find(x => x.defaultSelected); if (o) select.value = o.value; });
  }
  // A Labels or Crowns switch. `set(on)` applies it; the choice is remembered on this phone under `key`.
  function toggle(button, key, set, start = true) {
    let on = start;
    try { const saved = key && localStorage.getItem(key); if (saved) on = saved === 'on'; } catch (_) {}
    const apply = () => { button.setAttribute('aria-pressed', String(on)); set(on); };
    button.onclick = () => { on = !on; try { if (key) localStorage.setItem(key, on ? 'on' : 'off'); } catch (_) {} apply(); };
    apply();
    return { get on() { return on; }, set(v) { on = v; apply(); } };
  }
  // Fullscreen: the map fills the screen. `after` runs once the layout has changed (to resize a canvas).
  function fullscreen(button, after = () => {}) {
    const set = on => {
      document.body.classList.toggle('map-full', on);
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen');
      button.title = on ? 'Exit fullscreen' : 'Fullscreen';
      const el = document.documentElement;
      if (on && !document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
      if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      requestAnimationFrame(() => { after(on); dispatchEvent(new Event('resize')); });
    };
    button.onclick = () => set(!document.body.classList.contains('map-full'));
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('map-full')) set(false); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.body.classList.contains('map-full') && !document.querySelector('dialog[open]')) set(false);
    });
    return set;
  }
  return { picker, toggle, fullscreen, root };
})();
