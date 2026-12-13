// Park crowns on Google's 3D view: three hand-built parks plus every park on the Minnesota list, placed by machine.
// Google's pictures are only ever shown live by Google's own viewer. Nothing of theirs is stored here.
(() => {
  'use strict';
  const DATA = window.MOB_PARKS;
  // The three hand-built parks always open on their own model pages, never on Google's 3D view (user, 2026-12-11).
  const HAND_PAGES = { 'orono': '../orono.html', 'st-cloud': '../st-cloud.html', 'golden-valley-3rd-lair-skatepark-skateshop': '../third-lair/' };
  const MODEL_IDS = { 'orono': 'orono-model', 'st-cloud': 'st-cloud-model', 'golden-valley-3rd-lair-skatepark-skateshop': 'third-lair-model' };
  {
    const start = new URLSearchParams(location.search).get('park') || 'orono';
    if (HAND_PAGES[start]) { location.replace(HAND_PAGES[start]); return; }
  }
  // Only these three list as built by hand; Prairie Park (Otsego) came from the laser survey and lists under Minnesota.
  // Machine-placed crowns show only at the parks in MobCrownParks; anyone can still add crowns at any park.
  const hasCrowns = park => window.MobCrownParks.has(park.id);
  const machineNote = /(Crowns placed|Placed and named by machine)[^]*$/;
  for (const park of DATA.parks) {
    if (hasCrowns(park)) continue;
    park.crowns = [];
    if (park.note && machineNote.test(park.note)) park.note = park.note.replace(machineNote, 'No crowns placed here yet; you can add crowns by hand.');
  }
  const QUEUE = 'https://orono-crown-submissions.submission-worker.workers.dev/clips';
  // Community crowns: anyone can place and name one; it is live for everyone at once. Three flags hide it.
  const CROWNS = 'https://orono-crown-submissions.submission-worker.workers.dev/crowns';
  const BY_KEY = 'mob:g3d:by';
  const DEMO_KEY_PAGE = 'https://developers.google.com/maps/documentation/javascript/demo-key';
  const KEY = 'mob:g3d:key';
  const SVG = 'http://www.w3.org/2000/svg';
  const query = new URLSearchParams(location.search);
  const $ = (s, root = document) => root.querySelector(s);

  function el(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'class') node.className = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...kids.flat(3).filter(k => k != null && k !== false && k !== ''));
    return node;
  }
  const store = {
    get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
    drop(key) { try { localStorage.removeItem(key); } catch {} },
  };

  const editorKey = id => 'mob:g3d:editor:' + id;
  const editor = new URLSearchParams(location.hash.slice(1)).get('edit');
  if (editor && /^[a-f0-9]{64}$/.test(editor) && /^c-[a-f0-9]{16}$/.test(query.get('crown'))) {
    store.set(editorKey(query.get('crown')), editor);
    history.replaceState(null, '', location.pathname + location.search);
  }

  let top = null; // masthead actions, set up below
  const state = {
    park: DATA.parks.find(p => p.id === query.get('park')) || DATA.parks[0],
    crown: null, record: null, clips: [], clipState: 'loading',
    lib: null, Pin: null, map: null, pins: new Map(), models: new Map(),
    look: store.get('mob:g3d:look', 'model'),          // 'badge' = flat crown art, 'model' = 3D crowns
    names: false, placing: false, draft: null, draftPin: null, orbit: false, problems: [],
    shared: [], sharedState: 'loading', flagged: new Set(),
    lidarScans: [], lidarState: 'loading',
  };
  window.__g3d = { state, DATA };

  // ---------- crowns, clips, photos ----------
  const customKey = park => 'mob:g3d:custom:' + park.id;
  const customs = park => store.get(customKey(park), []);
  const crownsOf = park => [...park.crowns, ...state.shared, ...customs(park)];
  const sharedCrown = c => ({ id: 'c-' + c.id, sid: c.id, name: c.name, by: c.by, lat: c.lat, lng: c.lng, created: c.created, shared: true });
  const art = kind => 'media/crowns/' + kind + '.png';
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  // The clip queue's id for a crown: 'board:<id>' for one a rider placed, the park's own spot id for a
  // hand-mapped crown (Orono, St. Cloud), none for a machine guess or a crown only on this device.
  function clipSpot(park, crown) {
    if (crown.custom) return null;
    if (crown.shared) return { id: 'board:' + crown.sid, place: [park.name, park.town].filter(Boolean).join(', ').replace(/[()<>]/g, '') };
    if (!hasCrowns(park) || typeof park.clipPrefix !== 'string') return null;
    const previous = Object.keys(park.aliases || {}).filter(from => park.aliases[from] === crown.id);
    return { id: park.clipPrefix + crown.id, previousIds: previous.map(id => park.clipPrefix + id) };
  }
  const clipForms = new Map();
  function clipForm(park, crown) {
    const spot = clipSpot(park, crown);
    if (!spot || !window.MobCrownClips) return null;
    const key = spot.id + '|' + (spot.place || '');
    if (!clipForms.has(key)) clipForms.set(key, window.MobCrownClips.form(spot));
    return clipForms.get(key);
  }

  function clipsFor(park, crown) {
    if (crown.custom) return [];
    const ids = crown.shared ? ['board:' + crown.sid]
      : [crown.id, ...Object.keys(park.aliases).filter(from => park.aliases[from] === crown.id)].map(id => park.clipPrefix + id);
    const live = state.clips.filter(c => ids.includes(c.spot)).map(c => ({
      id: c.id, skater: c.skater, trick: c.trick, points: c.points, provisional: !!c.provisional, created: c.created,
      video: QUEUE + '/media/' + c.id,
    }));
    return [...live, ...(park.localClips[crown.id] || [])].sort((a, b) => (b.created || 0) - (a.created || 0));
  }
  // The best score in the park wears the big crown. A tie stays with the first spot in the list.
  function recordHolder(park) {
    let best = null, top = 0;
    for (const crown of park.crowns) {
      const points = Math.max(0, ...clipsFor(park, crown).map(c => c.points));
      if (points > top) { top = points; best = crown.id; }
    }
    return best;
  }
  const kindOf = crown => crown.custom ? 'silver' : crown.id === state.record ? 'imperial' : 'gold';
  function titleOf(crown) {
    if (crown.custom) return 'Not shared yet · only on this device';
    if (crown.shared) return 'Placed by ' + (crown.by || 'a rider');
    if (crown.id === state.record) return 'Park record crown';
    return crown.edition === 'challenge' ? 'Challenge crown' : 'Obstacle leaderboard';
  }
  const photosOf = (park, crown) => (crown.photos || []).map(id => park.photos.find(p => p.id === id)).filter(Boolean);

  // ---------- community crowns ----------
  let sharedRevision = 0;
  async function loadShared() {
    const revision = sharedRevision;
    const park = state.park;
    state.sharedState = 'loading';
    try {
      const reply = await fetch(CROWNS + '?park=' + encodeURIComponent(park.id), { cache: 'no-store', credentials: 'omit' });
      if (!reply.ok) throw Error(reply.status);
      const {crowns} = await reply.json();
      if (park !== state.park) return;
      if (revision !== sharedRevision) return loadShared();
      state.shared = (crowns || []).map(sharedCrown);
      state.sharedState = 'ok';
    } catch { if (park === state.park) state.sharedState = 'down'; }
    if (park !== state.park) return;
    if (state.crown && !crownsOf(park).some(c => c.id === state.crown.id)) state.crown = null;
    const want = new URLSearchParams(location.search).get('crown');
    if (!state.crown && want) state.crown = crownsOf(park).find(c => c.id === want) || null;
    renderAll();
    if (state.map) drawCrowns();
  }
  async function placeShared(park, name, by, lat, lng) {
    const reply = await fetch(CROWNS, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ park: park.id, name, by, lat, lng }) });
    const body = await reply.json().catch(() => ({}));
    if (!reply.ok) throw Error(body.message || 'The crown could not be saved. Try again.');
    const crown = sharedCrown(body.crown);
    if (body.editKey) store.set(editorKey(crown.id), body.editKey);
    if (park === state.park) {
      sharedRevision++;
      state.shared = [...state.shared.filter(c => c.id !== crown.id), crown];
    }
    return crown;
  }
  // Crowns saved on this device before sharing existed go up once the rider adds a name.
  async function shareDrafts(by) {
    const park = state.park;
    let sent = 0, problem = '';
    for (const draft of customs(park)) {
      try {
        await placeShared(park, draft.name, by, draft.lat, draft.lng);
        store.set(customKey(park), customs(park).filter(c => c.id !== draft.id));
        sent++;
      } catch (e) { problem = e.message; break; }
    }
    renderAll(); drawCrowns();
    return problem;
  }
  async function flagShared(crown, reason) {
    const park = state.park;
    const reply = await fetch(CROWNS + '/flag', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: crown.sid, reason }) });
    const body = await reply.json().catch(() => ({}));
    if (!reply.ok) throw Error(body.message || 'The flag could not be sent.');
    if (state.park !== park) return;
    state.flagged.add(crown.id);
    if (body.status === 'hidden') {
      sharedRevision++;
      state.shared = state.shared.filter(c => c.id !== crown.id);
      state.crown = null;
      setUrl(); drawCrowns();
    }
    renderAll();
  }
  const FLAGS = [['not-an-obstacle', 'Not a real obstacle'], ['duplicate', 'Duplicate'], ['wrong-spot', 'Wrong spot'], ['bad-name', 'Bad name']];
  function flagBox(crown) {
    if (state.flagged.has(crown.id)) return el('p', { class: 'flag-done' }, 'Thanks. Three flags from different riders take a crown off the map.');
    const box = el('div', { class: 'flag' });
    const choose = () => box.replaceChildren(el('p', { class: 'kicker' }, 'What’s wrong with this crown?'),
      el('div', { class: 'actions' }, ...FLAGS.map(([reason, label]) => el('button', { class: 'btn', type: 'button', onclick: async () => {
        try { await flagShared(crown, reason); } catch (e) { box.append(el('p', { class: 'err', role: 'alert' }, e.message)); }
      } }, label)), el('button', { class: 'btn', type: 'button', onclick: () => box.replaceChildren(open) }, 'Cancel')));
    const open = el('button', { class: 'btn flag-btn', type: 'button', onclick: choose }, 'Flag this crown');
    box.append(open);
    return box;
  }
  function shareBox() {
    const drafts = customs(state.park);
    if (!drafts.length) return null;
    const input = el('input', { name: 'by', type: 'text', maxlength: 40, placeholder: 'Your name', autocomplete: 'nickname', value: store.get(BY_KEY, '') });
    const note = el('p', { class: 'err', role: 'alert', hidden: true });
    return el('form', { class: 'draft share', onsubmit: async e => {
      e.preventDefault();
      const by = input.value.trim();
      store.set(BY_KEY, by);
      const problem = await shareDrafts(by);
      if (problem) { note.textContent = problem; note.hidden = false; }
    } }, el('p', {}, el('b', {}, plural(drafts.length, 'crown')), ' you placed on this device ', drafts.length === 1 ? 'isn’t' : 'aren’t',
        ' on the shared map yet. Add your name to share ', drafts.length === 1 ? 'it' : 'them', ' with everyone.'),
      el('label', {}, 'Credit to', input),
      el('div', { class: 'actions' }, el('button', { class: 'btn gold' }, 'Share with everyone')), note);
  }

  // Reuse the upload forms' feed on first load and after posting or removing a clip.
  window.addEventListener('orono-clip-scores', event => {
    if (!Array.isArray(event.detail)) return;
    const previous = state.record;
    state.clips = event.detail;
    state.clipState = 'ok';
    renderAll();
    if (state.map && previous !== state.record) drawCrowns();
  });
  async function loadClips() {
    const scores = await window.MobCrownClips.sync(true);
    if (!scores) { state.clipState = 'down'; renderAll(); }
  }

  // ---------- the panel ----------
  function renderAll() {
    const park = state.park;
    state.record = recordHolder(park);
    const toggle = $('#psCrowns');
    toggle.disabled = !state.map || !crownsOf(park).length;
    toggle.setAttribute('aria-pressed', String(!toggle.disabled && !state.hideCrowns));
    toggle.title = !state.map || state.sharedState === 'loading' ? 'Loading park crowns'
      : state.sharedState === 'down' ? 'Community crowns unavailable'
      : toggle.disabled ? 'No crowns here yet' : 'Show or hide crowns';
    $('#pickName').textContent = park.name;
    $('#pickTown').textContent = park.town.split(',')[0];
    if (!$('#pickMenu').hidden) renderPicker();
    $('#listView').hidden = !!state.crown;
    $('#boardView').hidden = !state.crown;
    if (state.crown) renderBoard(); else renderList();
    if (top?.scans) top.scans.href = new URL('../scans.html?upload=1&park=' + encodeURIComponent(park.id), location.href).href;
  }

  // ---------- the park picker ----------
  // Filters: All, Crowns, No crowns, and a chip for each state this rider is in or has clips in (user, 2026-12-11).
  const {stateOf, abbrOf, matching} = window.MobParkSearch;
  // Crowns a park shows: machine crowns (only where kept), rider crowns on the Google page, and on the
  // hand-built pages the crowns riders placed on the model.
  let crownCounts = null;
  const crownTotal = p => p.crowns.length + (crownCounts?.[p.id] || 0) + (crownCounts?.[MODEL_IDS[p.id]] || 0);
  let myStates = [];
  async function loadPickerData() {
    try {
      const reply = await fetch(CROWNS + '/counts', { cache: 'no-store', credentials: 'omit' });
      if (reply.ok) crownCounts = (await reply.json()).counts || {};
    } catch {}
    const states = new Set();
    try {
      const reply = await fetch(CROWNS + '/region', { cache: 'no-store', credentials: 'omit' });
      const region = reply.ok ? (await reply.json()).region : null;
      if (region) states.add(region);
    } catch {}
    // This rider's clips: the ones this phone posted, or under its voting profile's skater name.
    try {
      while (state.clipState === 'loading') await new Promise(done => setTimeout(done, 200));
      const posted = new Set(Object.keys(JSON.parse(localStorage.getItem('mob-my-clips') || '{}')));
      const name = window.MobCrownClips?.profiles.own()?.name?.trim().toLowerCase();
      const mine = state.clips.filter(c => posted.has(c.id) || (name && c.skater?.trim().toLowerCase() === name));
      const byPrefix = DATA.parks.filter(p => p.clipPrefix).sort((a, b) => b.clipPrefix.length - a.clipPrefix.length);
      const boardIds = [];
      for (const c of mine) {
        const board = /^board:([0-9a-f]{16})$/.exec(c.spot);
        if (board) { boardIds.push(board[1]); continue; }
        const park = byPrefix.find(p => c.spot.startsWith(p.clipPrefix)) || DATA.parks.find(p => p.id === 'orono');
        if (park) states.add(abbrOf(park));
      }
      if (boardIds.length) {
        const reply = await fetch(CROWNS + '/where?ids=' + [...new Set(boardIds)].slice(0, 100).join(','), { cache: 'no-store', credentials: 'omit' });
        const parks = reply.ok ? (await reply.json()).parks : {};
        const modelOf = Object.fromEntries(Object.entries(MODEL_IDS).map(([id, model]) => [model, id]));
        for (const parkId of Object.values(parks)) {
          const park = DATA.parks.find(p => p.id === (modelOf[parkId] || parkId));
          if (park) states.add(abbrOf(park));
        }
      }
    } catch {}
    myStates = [...states].sort();
    if (!$('#pickMenu').hidden) renderPicker();
  }
  let pickFilter = 'all';
  function renderPicker() {
    const filters = [['all', 'All', () => true], ['crowns', 'Crowns', p => crownTotal(p) > 0], ['none', 'No crowns', p => crownTotal(p) === 0],
      ...myStates.map(st => ['state:' + st, st, p => abbrOf(p) === st])];
    if (!filters.some(([k]) => k === pickFilter)) pickFilter = 'all';
    $('#pickFilters').replaceChildren(...filters.map(([k, label, test]) => el('button', { type: 'button', 'aria-pressed': String(pickFilter === k),
      onclick: () => { pickFilter = k; renderPicker(); } }, label + ' ', el('b', {}, String(DATA.parks.filter(test).length)))));
    const test = filters.find(([k]) => k === pickFilter)[2];
    const shown = matching(DATA.parks, $('#pickFind').value).filter(test);
    // thousands of parks: group by state, and draw at most MAX_ROWS until the search narrows it
    const MAX_ROWS = 300;
    const byState = new Map();
    for (const p of shown.filter(p => !HAND_PAGES[p.id])) {
      const st = stateOf(p);
      if (!byState.has(st)) byState.set(st, []);
      byState.get(st).push(p);
    }
    const groups = [['Built by hand', shown.filter(p => HAND_PAGES[p.id])], ...[...byState].sort((a, b) => a[0].localeCompare(b[0]))];
    let budget = MAX_ROWS;
    $('#pickList').replaceChildren(...groups.filter(([, ps]) => ps.length).flatMap(([title, all]) => {
      const ps = all.slice(0, Math.max(0, budget)); budget -= ps.length;
      return [
      el('p', { class: 'kicker pick-group' }, title + ' · ' + all.length + (ps.length < all.length ? ` (showing ${ps.length}: type to narrow)` : '')),
      ...ps.map(p => { const n = crownTotal(p); const hand = HAND_PAGES[p.id]; return el('button', { type: 'button', class: 'pick-row', 'aria-current': p === state.park ? 'true' : null,
          onpointerenter: hand ? () => window.MobPrefetch?.park(hand) : null,
          onfocus: hand ? () => window.MobPrefetch?.park(hand) : null,
          onclick: () => { closePicker(); showPark(p.id); } },
        el('i', { class: 'dot ' + (n ? 'd-gold' : 'd-gray') }),
        el('span', {}, el('b', {}, p.name), el('small', {}, p.town.split(',')[0])),
        el('em', {}, n ? plural(n, 'crown') : '—')); })]; }),
      ...(shown.length ? [] : [el('p', { class: 'pick-none' }, 'No park matches.')]));
  }
  function openPicker() {
    $('#pickMenu').hidden = false;
    $('#pickBtn').setAttribute('aria-expanded', 'true');
    renderPicker();
    $('#pickFind').focus();
    const here = $('#pickList [aria-current]');
    if (here) here.scrollIntoView({ block: 'center' });
  }
  function closePicker() {
    $('#pickMenu').hidden = true;
    $('#pickBtn').setAttribute('aria-expanded', 'false');
  }
  $('#pickBtn').onclick = () => $('#pickMenu').hidden ? openPicker() : closePicker();
  $('#pickFind').oninput = renderPicker;
  $('#pickFind').onkeydown = e => {
    if (e.key === 'Escape') { closePicker(); $('#pickBtn').focus(); }
    if (e.key === 'Enter') { const first = $('#pickList .pick-row'); if (first) first.click(); }
  };
  document.addEventListener('pointerdown', e => { if (!$('#pickMenu').hidden && !e.target.closest('.picker')) closePicker(); });

  function renderList() {
    const park = state.park, all = crownsOf(park);
    $('#parkName').textContent = park.name;
    $('#parkTown').textContent = park.town;
    $('#parkNote').textContent = park.note || '';
    $('#parkNote').hidden = !park.note;
    $('#gmaps').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(park.mapsQuery);
    const clipCount = all.reduce((n, c) => n + clipsFor(park, c).length, 0);
    const tally = (n, word) => el('span', {}, el('b', {}, String(n)), ' ' + word + (n === 1 ? '' : 's'));
    $('#tally').replaceChildren(tally(all.length, 'crown'), tally(clipCount, 'clip'), tally(park.photos.length, 'photo'));
    $('#addCrown').setAttribute('aria-pressed', String(state.placing));
    $('#addCrown').textContent = state.placing ? 'Done placing' : '+ Add a crown';
    $('#addCrown').hidden = !state.map;
    renderLidarBox();
    const draftBox = $('#draftBox');
    if (state.draft) {
      state.draft.form ??= draftForm(state.draft);
      if (draftBox.firstChild !== state.draft.form) draftBox.replaceChildren(state.draft.form);
    } else draftBox.replaceChildren(...[shareBox()].filter(Boolean));
    $('#crownList').replaceChildren(...all.map(crown => {
      const clips = clipsFor(park, crown).length, photos = photosOf(park, crown).length;
      return el('button', { class: 'crown-row', type: 'button', onclick: () => openCrown(crown.id, true) },
        el('img', { src: art(kindOf(crown)), alt: '' }),
        el('span', {}, el('strong', {}, crown.name), el('small', {}, titleOf(crown))),
        el('span', { class: 'chips' }, clips ? el('span', { class: 'c' }, plural(clips, 'clip')) : null,
          photos ? el('span', { class: 'p' }, plural(photos, 'photo')) : null));
    }));
    if (state.sharedState === 'down') {
      $('#crownList').append(el('button', { class: 'btn', type: 'button', onclick: loadShared }, 'Couldn’t load community crowns. Retry'));
    } else if (!all.length) {
      $('#crownList').append(el('p', { class: 'empty-crowns' }, state.sharedState === 'loading' ? 'Loading crowns…'
        : 'No crowns here yet. Choose “+ Add a crown” and tap the obstacle on the map.'));
    }
  }

  function renderBoard() {
    const park = state.park, crown = state.crown;
    const clips = clipsFor(park, crown), photos = photosOf(park, crown);
    const noClips = state.clipState === 'loading' ? 'Loading clips…'
      : state.clipState === 'down' ? 'The clip queue could not be reached, so clips are missing here.'
      : null;
    $('#boardView').replaceChildren(
      el('div', { class: 'board-head' },
        el('button', { class: 'back', type: 'button', onclick: closeCrown }, '‹ All crowns'),
        el('div', { class: 'title-row' }, el('img', { src: art(kindOf(crown)), alt: '' }),
          el('div', {}, el('p', { class: 'kicker' }, titleOf(crown) + ' · ' + park.name), el('h2', {}, crown.name))),
        crown.detail ? el('p', { class: 'detail' }, crown.detail) : null,
        crown.shared ? el('p', { class: 'detail' }, 'Placed by ' + (crown.by || 'a rider') + ' on ' +
          new Date(crown.created).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '.') : null,
        crown.goal ? el('p', { class: 'goal' }, crown.goal) : null,
        el('div', { class: 'actions' },
          state.map ? el('button', { class: 'btn gold', type: 'button', onclick: () => flyTo(crown) }, 'Find on map') : null,
          el('a', { class: 'btn', target: '_blank', rel: 'noopener', href: 'https://www.google.com/maps/search/?api=1&query=' + crown.lat + ',' + crown.lng }, 'This spot on Google Maps'),
          crown.custom ? el('button', { class: 'btn', type: 'button', onclick: () => removeCustom(crown) }, 'Remove this crown') : null),
        crown.custom || (crown.shared && store.get(editorKey(crown.id), '')) ? el('div', {class: 'actions'},
          el('button', {class: 'btn', type: 'button', onclick: () => editCrown(crown)}, 'Edit name or position'),
          crown.shared ? el('button', {class: 'btn', type: 'button', onclick: e => deleteShared(crown, e.currentTarget)}, 'Remove crown') : null) : null,
        crown.shared ? flagBox(crown) : null),
      el('div', { class: 'section' }, el('p', { class: 'kicker' }, 'Clips · ' + clips.length), clipForm(park, crown),
        clips.length ? clips.map(clipCard) : (empty => empty && el('p', { class: 'empty' }, empty))(crown.custom ? 'Clips open once a crown is on the shared map.' : noClips)),
      el('div', { class: 'section' }, el('p', { class: 'kicker' }, 'Photos · ' + photos.length),
        photos.length ? photos.map(photo => shot(photo, crown.id, false)) : null));
    $('#scroll').scrollTop = 0;
  }

  function clipCard(clip, i) {
    return el('article', { class: 'clip' },
      el('div', { class: 'clip-head' }, el('strong', {}, '#' + (i + 1) + ' ' + clip.skater),
        el('span', {}, clip.points == null ? 'Unscored' : clip.points.toLocaleString('en-US') + ' pts')),
      el('p', {}, clip.trick, clip.provisional ? el('em', {}, ' · provisional, awaiting votes') : null,
        clip.note ? el('em', {}, ' · ' + clip.note) : null),
      el('video', { controls: true, playsinline: true, preload: 'metadata', src: clip.video + '#t=0.1',
        'aria-label': clip.trick + ' by ' + clip.skater }),
      // Remove my clip / Flag this clip (crowns/crown-clips.js).
      clip.id && window.MobCrownClips ? window.MobCrownClips.actions(clip.id, { linkClass: 'btn' }) : null);
  }

  // A rider photo with crowns drawn where the obstacles are. `large` shows every crown in the picture.
  function shot(photo, activeId, large) {
    const layer = el('div', { class: 'marks' });
    const lines = document.createElementNS(SVG, 'svg');
    lines.setAttribute('viewBox', '0 0 100 100');
    lines.setAttribute('preserveAspectRatio', 'none');
    layer.append(lines);
    for (const mark of photo.marks) {
      const active = mark.crown === activeId;
      const crown = state.park.crowns.find(c => c.id === mark.crown);
      if (!crown || (!large && !active)) continue;
      // Keep the floating crown inside the picture when the obstacle is close to the top edge.
      const ty = Math.max(mark.ty, 0.08);
      const tx = mark.ty < 0.08 ? mark.x + (mark.tx - mark.x) * (mark.y - ty) / Math.max(mark.y - mark.ty, 1e-6) : mark.tx;
      const line = document.createElementNS(SVG, 'line');
      for (const [k, v] of [['x1', mark.x], ['y1', mark.y], ['x2', tx], ['y2', ty]]) line.setAttribute(k, v * 100);
      lines.append(line);
      layer.append(el('i', { class: 'mark-dot', style: `left:${mark.x * 100}%;top:${mark.y * 100}%` }));
      const width = Math.min(mark.size, 0.11) * (active ? 1.3 : 1) * (large ? 1 : 1.5) * 100;
      const place = `left:${tx * 100}%;top:${ty * 100}%;width:${width}%`;
      const inner = [el('img', { src: art(kindOf(crown)), alt: '' }), el('span', { class: 'mark-name' }, crown.name)];
      layer.append(large
        ? el('button', { class: 'mark-crown', type: 'button', style: place, 'data-active': String(active), 'aria-label': crown.name,
            onclick: () => { $('#lightbox').close(); openCrown(crown.id, true); } }, inner)
        : el('span', { class: 'mark-crown', style: place, 'data-active': 'true' }, inner));
    }
    const img = el('img', { class: 'photo', src: large ? photo.big || photo.src : photo.src, alt: photo.title,
      width: photo.w, height: photo.h, loading: 'lazy' });
    if (large) return el('div', { class: 'shot-frame' }, img, layer);
    const others = photo.marks.length - 1;
    return el('figure', { class: 'shot' },
      el('button', { class: 'shot-frame', type: 'button', 'aria-label': 'Enlarge photo: ' + photo.title,
        onclick: () => openLightbox(photo, activeId) }, img, layer),
      el('figcaption', {}, el('b', {}, photo.title), ' · your photo' +
        (others > 0 ? ' · ' + plural(others, 'more crown') + ' in this picture' : '')));
  }

  function openLightbox(photo, activeId) {
    $('#lbTitle').textContent = photo.title;
    $('#lbNote').textContent = 'Your photo · ' + plural(photo.marks.length, 'crown') + ' pinned. Tap a crown to open it.';
    $('#lbFrame').replaceChildren(shot(photo, activeId, true));
    $('#lightbox').showModal();
  }

  // ---------- moving between parks and crowns ----------
  function setUrl() {
    const next = new URLSearchParams(location.search);
    next.set('park', state.park.id);
    if (state.crown && !state.crown.custom) next.set('crown', state.crown.id); else next.delete('crown');
    next.delete('add');
    history.replaceState(null, '', '?' + next);
  }
  function renderLidarBox() {
    const box = $('#lidarBox');
    if (!box || !window.MobLidarScans) return;
    const park = state.park, scans = state.lidarScans || [];
    const uploadHref = '../scans.html?upload=1&park=' + encodeURIComponent(park.id);
    if (!scans.length) {
      box.replaceChildren(el('div', {class: 'lidar-card'},
        el('p', {class: 'kicker'}, '3D LiDAR Scan'),
        el('p', {}, 'Have an iPhone/iPad with LiDAR? Scan this park for measurements, side-by-side comparisons, up-to-date photos, and a “Mapped by” credit.'),
        el('div', {class: 'actions'},
          el('a', {class: 'btn teal', href: uploadHref}, '+ Upload LiDAR scan'),
          el('a', {class: 'btn', href: '../scans.html'}, 'Browse all scans'))));
      return;
    }
    const latest = scans[0];
    const specs = [
      latest.bounds ? window.MobLidarScans.fmtBounds(latest.bounds) : '',
      latest.measurements?.length ? latest.measurements.length + ' measured' : '',
      latest.photoCount ? plural(latest.photoCount, 'photo') : '',
      scans.length > 1 ? scans.length + ' scans total' : '',
    ].filter(Boolean).join(' · ');
    box.replaceChildren(el('div', {class: 'lidar-card'},
      el('p', {class: 'kicker'}, '3D LiDAR Scan'),
      latest.hasThumb ? el('img', {src: window.MobLidarScans.thumbUrl(latest.id), alt: latest.name}) : null,
      el('span', {class: 'lidar-by'}, 'Mapped by ' + latest.mapper),
      specs ? el('p', {}, specs) : null,
      el('div', {class: 'actions'},
        el('a', {class: 'btn teal', href: '../scan.html?id=' + encodeURIComponent(latest.id)}, 'Open 3D & measure'),
        el('a', {class: 'btn', href: '../scan.html?id=' + encodeURIComponent(latest.id) + '&compare=builtin:orono'}, 'Compare'),
        el('a', {class: 'btn', href: uploadHref}, '+ Add scan'))));
  }

  let lidarRevision = 0;
  async function loadLidarScans() {
    if (!window.MobLidarScans) return;
    const rev = ++lidarRevision;
    const park = state.park;
    state.lidarState = 'loading';
    try {
      const scans = await window.MobLidarScans.list({park: park.id});
      if (rev !== lidarRevision || park !== state.park) return;
      state.lidarScans = scans;
      state.lidarState = 'ok';
    } catch {
      if (rev !== lidarRevision || park !== state.park) return;
      state.lidarScans = [];
      state.lidarState = 'down';
    }
    if (!state.crown) renderLidarBox();
  }

  function showPark(id) {
    if (HAND_PAGES[id]) { location.href = HAND_PAGES[id]; return; }
    const park = DATA.parks.find(p => p.id === id);
    if (!park || park === state.park) return;
    sharedRevision++;
    state.park = park; state.crown = null; state.shared = []; state.flagged = new Set(); state.lidarScans = [];
    setPlacing(false);
    setUrl(); renderAll(); loadShared(); loadLidarScans();
    $('#scroll').scrollTop = 0;
    if (!state.map) return;
    stopOrbit();
    Object.assign(state.map, camera(park, null));
    drawCrowns();
  }
  function openCrown(id, fly) {
    const crown = crownsOf(state.park).find(c => c.id === id);
    if (!crown) return;
    // In fullscreen the board is outside the visible grid.
    if (document.body.classList.contains('map-full')) fullscreen(false);
    state.crown = crown;
    setPlacing(false);
    setUrl(); renderAll(); paintCrowns();
    if (fly) flyTo(crown);
  }
  function closeCrown() {
    state.crown = null;
    setUrl(); renderAll(); paintCrowns();
  }

  // ---------- Google's 3D view ----------
  const HINTS = {
    InvalidKeyMapError: 'Google does not recognise this key. Check that the whole key was copied.',
    ApiNotActivatedMapError: 'The Google project behind this key has not switched on the Maps JavaScript API.',
    BillingNotEnabledMapError: 'The Google project behind this key has no billing set up. A demo key works without it.',
    RefererNotAllowedMapError: 'This key is locked to other websites. Allow ' + location.origin + ' on the key.',
    ExpiredKeyMapError: 'This key has expired.',
    ApiTargetBlockedMapError: 'This key is not allowed to use the Maps JavaScript API.',
    OverQuotaMapError: 'This key has used up its map loads for now. Google resets the count daily.',
  };

  function ask(problem) {
    const input = el('input', { name: 'key', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'AIza…',
      required: true, 'aria-label': 'Google Maps key' });
    $('#notice').replaceChildren(el('div', { class: 'card' },
      el('p', { class: 'kicker' }, 'One thing needed'),
      el('h2', {}, 'Google’s 3D view needs a key'),
      el('p', {}, 'Google only sends its 3D view to pages that carry a key from a Google account. The free demo key has no card step.'),
      el('ol', {}, el('li', {}, 'Open ', el('a', { href: DEMO_KEY_PAGE, target: '_blank', rel: 'noopener' }, 'Google’s demo key page'), ' and sign in.'),
        el('li', {}, 'Copy the key it gives you.'), el('li', {}, 'Paste it below.')),
      el('form', { onsubmit: e => { e.preventDefault(); const k = input.value.trim(); if (k) { store.set(KEY, k); location.reload(); } } },
        input, el('button', { class: 'btn gold' }, 'Show the parks')),
      el('p', { class: 'fine' }, 'The key stays in this browser and goes to Google only.'),
      problem ? el('p', { class: 'err', role: 'alert' }, problem) : null));
    $('#notice').hidden = false;
    $('#tools').hidden = true;
  }
  function googleFailed(code) {
    state.problems.push('google: ' + code);
    store.drop(KEY);                                   // a rejected pasted key should not stick
    ask((HINTS[code] || 'Google refused to load the map.') + ' (Google’s code: ' + code + ')');
  }
  function watchGoogle() {
    const report = console.error;
    console.error = (...args) => {
      const hit = args.map(String).join(' ').match(/Google Maps JavaScript API error: (\w+)/);
      if (hit) googleFailed(hit[1]);
      report.apply(console, args);
    };
    window.gm_authFailure = () => { if (!state.problems.some(p => p.startsWith('google:'))) googleFailed('key not accepted'); };
  }
  function loadGoogle(key) {
    return new Promise((resolve, reject) => {
      window.__g3dLoaded = resolve;
      const send = new URLSearchParams({ key, loading: 'async', libraries: 'maps3d', callback: '__g3dLoaded' });
      if (query.get('gv')) send.set('v', query.get('gv'));
      const script = el('script', { src: 'https://maps.googleapis.com/maps/api/js?' + send, async: true });
      script.onerror = () => reject(Error('Google Maps could not be reached. Check the connection and reload.'));
      document.head.append(script);
    });
  }

  // Where the camera looks: the whole park, or one crown from close by. Heights are metres above sea level.
  // A narrow map area (a phone) needs the camera further back to show the same width of park.
  function fit(range) {
    const box = $('#stage').getBoundingClientRect();
    return range * Math.max(1, 1.3 / (box.width / Math.max(box.height, 1)));
  }
  function camera(park, crown) {
    const at = crown || park.centre;
    return {
      center: { lat: at.lat, lng: at.lng, altitude: (crown && crown.elev) || park.ground },
      range: fit(crown ? park.view.close : park.view.range),
      tilt: crown ? 62 : park.view.tilt,
      heading: crown && state.map ? state.map.heading : park.view.heading,
    };
  }
  function flyTo(crown) {
    if (!state.map) return;
    stopOrbit();
    state.map.flyCameraTo({ endCamera: camera(state.park, crown), durationMillis: 1500 });
  }
  function stopOrbit() {
    if (!state.orbit) return;
    state.orbit = false;
    state.map.stopCameraAnimation();
    $('#orbit').setAttribute('aria-pressed', 'false');
  }
  function toggleOrbit() {
    if (state.orbit) return stopOrbit();
    const m = state.map;
    const around = { camera: { center: m.center, range: m.range, tilt: m.tilt, heading: m.heading }, durationMillis: 48000 };
    try { m.flyCameraAround({ ...around, repeatCount: 3 }); } catch { m.flyCameraAround({ ...around, rounds: 3 }); }
    state.orbit = true;
    $('#orbit').setAttribute('aria-pressed', 'true');
  }

  async function startMap(key) {
    watchGoogle();
    await loadGoogle(key);
    const lib = state.lib = await google.maps.importLibrary('maps3d');
    if (!lib.Map3DElement) throw Error('Google did not send its 3D map to this browser.');
    try { state.Pin = (await google.maps.importLibrary('marker')).PinElement; } catch {}
    const map = state.map = new lib.Map3DElement({ ...camera(state.park, null), mode: 'SATELLITE', maxTilt: 82, gestureHandling: 'GREEDY' });
    map.addEventListener('gmp-click', mapClicked);
    map.addEventListener('gmp-error', e => state.problems.push('map: ' + (e.message || e.type)));
    map.addEventListener('gmp-steadychange', e => { if (e.isSteady) window.g3dSteady = true; });
    map.addEventListener('gmp-rangechange', schedulePaint);
    map.addEventListener('gmp-animationend', () => { if (state.orbit) { state.orbit = false; $('#orbit').setAttribute('aria-pressed', 'false'); } });
    $('#mapHost').append(map);
    $('#tools').hidden = false;
    $('#look').setAttribute('aria-pressed', String(state.look === 'model'));
    drawCrowns();
    renderAll();
    window.g3dStarted = true;
    if (query.get('add')) setPlacing(true);         // "Add crowns" on the skatepark map
  }

  // ---------- crowns on the map ----------
  // The crown mesh is 1 m wide, too small to read from above, so it grows as the camera pulls back.
  const modelScale = () => Math.max(1.4, Math.min(9, (state.map?.range || 100) * 0.034 *
    Math.max(1, Math.min(1.5, 650 / $('#stage').clientHeight))));
  const hover = (height, scale) => 0.7 + height * scale / 2;      // metres from the obstacle to the crown's middle
  const tiltOf = () => Number(query.get('mt') ?? 270);

  function badge(crown) {
    const wrap = el('div', { style: 'display:flex;flex-direction:column;align-items:center;cursor:pointer;line-height:1' });
    const name = el('span', { style: 'display:none;margin-bottom:3px;padding:3px 8px;border-radius:5px;background:#171a16;color:#fff5d6;' +
      'font:650 12px/1.35 system-ui,sans-serif;letter-spacing:.015em;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.5)' }, crown.name);
    const img = el('img', { alt: '', draggable: 'false', style: 'display:block;width:44px;height:auto;filter:drop-shadow(0 2px 3px rgba(0,0,0,.7))' });
    const stem = el('i', { style: 'display:block;width:2px;height:13px;background:#ffe5a7;box-shadow:0 0 0 1px rgba(40,30,10,.55)' });
    const dot = el('i', { style: 'display:block;width:7px;height:7px;margin-bottom:-3px;border-radius:50%;background:#ffe194;box-shadow:0 0 0 1px #342a19,0 1px 3px rgba(0,0,0,.6)' });
    wrap.append(name, img, stem, dot);
    wrap.dataset.crown = crown.id;
    wrap.addEventListener('mouseenter', () => { name.style.display = 'block'; });
    wrap.addEventListener('mouseleave', () => { if (state.crown?.id !== crown.id && !state.names) name.style.display = 'none'; });
    return { wrap, name, img, stem, dot };
  }

  function addPin(crown) {
    const lib = state.lib;
    // With 3D crowns the tap area sits over the floating crown instead of on the ground.
    const asModel = state.look === 'model' && !crown.custom && !query.get('pins');
    const position = { lat: crown.lat, lng: crown.lng, altitude: asModel ? 0.7 : 0.05 };
    const open = () => { state.pinClick = performance.now(); if (!state.placing) openCrown(crown.id, false); };
    let node, parts = null;
    try {
      if (lib.MarkerInteractiveElement && !query.get('pins')) {
        node = new lib.MarkerInteractiveElement({ position, altitudeMode: 'RELATIVE_TO_MESH', title: crown.name });
        parts = badge(crown);
        node.append(parts.wrap);
      } else {
        node = new lib.Marker3DInteractiveElement({ position: { ...position, altitude: 1.2 }, altitudeMode: 'RELATIVE_TO_MESH',
          title: crown.name, drawsWhenOccluded: true });
        if (state.Pin) {
          const pin = new state.Pin({ background: crown.custom ? '#c9d3dc' : '#f9d375', borderColor: '#342a19', glyphColor: '#342a19', glyphText: '♛', scale: 1.15 });
          node.append(pin.element || pin);
        }
      }
      node.addEventListener('gmp-click', open);
      if (parts) {                                         // keyboard focus shows the name instead of a box
        node.addEventListener('focus', () => { parts.name.style.display = 'block'; });
        node.addEventListener('blur', () => { if (state.crown?.id !== crown.id && !state.names) parts.name.style.display = 'none'; });
      }
      state.map.append(node);
      state.pins.set(crown.id, { node, parts, crown });
    } catch (e) { state.problems.push('pin ' + crown.id + ': ' + e.message); }
  }

  // Keep the interactive badge until the model file is available. A late download
  // must never re-add a crown after a park switch, deletion or visibility change.
  const meshes = new Map();
  let drawRevision = 0;
  async function addModel(crown, revision) {
    const lib = state.lib, Model = lib.Model3DInteractiveElement || lib.Model3DElement;
    if (!Model) return;
    const kind = kindOf(crown) === 'imperial' ? 'imperial' : 'gold';
    try {
      const src = new URL('models/crown-' + kind + '.glb', location.href).href;
      if (!meshes.has(src)) meshes.set(src, fetch(src, {cache: 'force-cache'}).then(async response => {
        if (!response.ok) throw Error('Crown file unavailable');
        const bytes = new DataView(await response.arrayBuffer());
        if (bytes.getUint32(0) !== 0x676c5446) throw Error('Invalid crown file');
      }).catch(error => { meshes.delete(src); throw error; }));
      await meshes.get(src);
      if (revision !== drawRevision) return;
      const height = DATA.crownSize[kind][1], scale = modelScale();
      const node = new Model({
        src, position: { lat: crown.lat, lng: crown.lng, altitude: hover(height, scale) },
        altitudeMode: 'RELATIVE_TO_MESH', orientation: { heading: 0, tilt: tiltOf(), roll: 0 }, scale,
      });
      node.addEventListener('gmp-click', () => { state.pinClick = performance.now(); if (!state.placing) openCrown(crown.id, false); });
      const fallback = () => {
        if (state.models.get(crown.id)?.node !== node) return;
        node.remove();
        state.models.delete(crown.id);
        paintCrowns();
      };
      node.addEventListener('error', fallback);
      node.addEventListener('gmp-error', fallback);
      state.map.append(node);
      state.models.set(crown.id, { node, crown, height });
      schedulePaint();
      startSpin();
    } catch (e) { state.problems.push('model ' + crown.id + ': ' + e.message); }
  }
  let paintFrame = 0;
  function schedulePaint() {
    if (!paintFrame) paintFrame = requestAnimationFrame(() => { paintFrame = 0; paintCrowns(); });
  }

  function drawCrowns() {
    drawRevision++;
    for (const { node } of state.pins.values()) node.remove();
    for (const { node } of state.models.values()) node.remove();
    state.pins.clear(); state.models.clear();
    for (const crown of state.hideCrowns ? [] : crownsOf(state.park)) {
      addPin(crown);
      if (state.look === 'model' && !crown.custom && !query.get('pins')) addModel(crown, drawRevision);
    }
    paintCrowns();
  }
  // Art, size and name tag for each crown, following the selection and the chosen look.
  function paintCrowns() {
    const park = state.park, home = fit(park.view.range);
    const base = Math.max(30, Math.min(46, $('#stage').clientWidth / 22)) * (park.crowns.length > 20 ? 0.8 : 1);
    const size = Math.round(base * Math.max(0.7, Math.min(1.1, Math.sqrt(home / (state.map?.range || home)))));
    for (const { node, parts, crown } of state.pins.values()) {
      if (!parts) continue;
      const chosen = state.crown?.id === crown.id;
      node.style.zIndex = chosen ? '5' : '';
      const asModel = state.look === 'model' && state.models.has(crown.id);
      parts.img.src = art(kindOf(crown));
      parts.img.style.visibility = asModel ? 'hidden' : 'visible';      // hidden art still takes taps for the 3D crown
      parts.stem.style.display = asModel ? 'none' : 'block';
      // Keep a visible anchor even when Google's renderer cannot draw a valid model.
      parts.dot.style.display = 'block';
      parts.img.style.width = (asModel ? Math.max(size, 38) : Math.round(size * (chosen ? 1.45 : 1))) + 'px';
      parts.name.style.display = chosen || state.names ? 'block' : 'none';
    }
    const scale = modelScale();
    for (const { node, crown, height } of state.models.values()) {
      node.scale = scale;
      node.position = { lat: crown.lat, lng: crown.lng, altitude: hover(height, scale) };
    }
  }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let spinFrame = 0;
  function startSpin() {
    if (!spinFrame && state.models.size && !query.get('still') && !reducedMotion.matches && !document.hidden) {
      spinFrame = requestAnimationFrame(spin);
    }
  }
  function spin(time) {
    spinFrame = 0;
    const heading = (time / 1000 * 42) % 360, tilt = tiltOf();
    for (const { node } of state.models.values()) node.orientation = { heading, tilt, roll: 0 };
    startSpin();
  }
  reducedMotion.addEventListener('change', startSpin);
  document.addEventListener('visibilitychange', startSpin);
  function toggleLook() {
    state.look = state.look === 'model' ? 'badge' : 'model';
    store.set('mob:g3d:look', state.look);
    $('#look').setAttribute('aria-pressed', String(state.look === 'model'));
    drawCrowns();
  }

  // ---------- placing a new crown ----------
  function setPlacing(on) {
    state.placing = on;
    $('#placeMessage').textContent = 'Tap the next crown’s spot';
    if (!on) { state.draft = null; state.draftPin?.remove(); state.draftPin = null; }
    $('#hint').hidden = !on || !!state.draft;
    $('#addCrown').setAttribute('aria-pressed', String(on));
    if (top) { top.addButton.setAttribute('aria-pressed', String(on)); top.addButton.textContent = on ? 'Done placing' : '+ Add a crown'; }
    if (!state.crown) renderList();
  }
  function mapClicked(event) {
    if (!state.placing || performance.now() - (state.pinClick || 0) < 250) return;
    const p = event.position;
    if (!p) return;
    event.preventDefault?.();
    const num = v => typeof v === 'function' ? v.call(p) : v;
    if (state.draft?.saving) return;
    state.draft ??= {};
    Object.assign(state.draft, {lat: num(p.lat), lng: num(p.lng)});
    state.draftPin?.remove();
    try {
      const lib = state.lib, position = { lat: state.draft.lat, lng: state.draft.lng, altitude: 0.05 };
      const Marker = lib.MarkerElement || lib.Marker3DElement;
      state.draftPin = new Marker({ position, altitudeMode: 'RELATIVE_TO_MESH' });
      if (lib.MarkerElement) { const b = badge({ id: '', name: 'New crown' }); b.img.src = art('silver'); state.draftPin.append(b.wrap); }
      state.map.append(state.draftPin);
    } catch (e) { state.problems.push('draft pin: ' + e.message); }
    $('#hint').hidden = true;
    renderList();
    $('#scroll').scrollTop = 0;
    $('#draftBox input')?.focus();
  }
  function editCrown(crown) {
    state.crown = null;
    state.draft = {crown, lat: crown.lat, lng: crown.lng};
    setPlacing(true);
    setUrl(); renderAll();
    $('#draftBox input')?.focus();
  }

  async function changeShared(crown, changes) {
    const response = await fetch(CROWNS + '/edit', {method: 'POST', credentials: 'omit',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id: crown.sid, editKey: store.get(editorKey(crown.id), ''), ...changes})});
    const body = await response.json();
    if (!response.ok) throw Error(body.message || 'Could not update this crown.');
    sharedRevision++;
    return body.crown ? sharedCrown(body.crown) : null;
  }

  async function deleteShared(crown, button) {
    if (!confirm('Remove “' + crown.name + '” from the public map?')) return;
    button.disabled = true;
    const park = state.park;
    try {
      await changeShared(crown, {action: 'delete'});
      store.drop(editorKey(crown.id));
      if (state.park !== park) return;
      state.shared = state.shared.filter(c => c.id !== crown.id);
      if (state.crown?.id === crown.id) closeCrown();
      renderAll();
      if (state.map) drawCrowns();
    } catch (e) { alert(e.message); button.disabled = false; }
  }

  function draftForm(draft) {
    const crown = draft.crown, park = state.park;
    const input = el('input', { name: 'name', type: 'text', maxlength: 60, required: true, value: crown?.name || '',
      placeholder: 'Kinked rail, hubba, gap…', autocomplete: 'off' });
    const by = el('input', { name: 'by', type: 'text', maxlength: 40, placeholder: 'Your name', autocomplete: 'nickname', value: store.get(BY_KEY, '') });
    const note = el('p', { class: 'err', role: 'alert', hidden: true });
    const save = el('button', { class: 'btn gold' }, crown ? 'Save changes' : 'Place & add next');
    return el('form', { class: 'draft', onsubmit: async e => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name || draft.saving) return;
      draft.saving = save.disabled = true;
      try {
        if (crown) {
          const changes = {};
          if (name !== crown.name) changes.name = name;
          if (draft.lat !== crown.lat || draft.lng !== crown.lng) Object.assign(changes, {lat: draft.lat, lng: draft.lng});
          if (Object.keys(changes).length && crown.custom) {
            store.set(customKey(park), customs(park).map(c => c.id === crown.id ? {...c, ...changes} : c));
          } else if (Object.keys(changes).length) {
            const updated = await changeShared(crown, {action: 'save', ...changes});
            if (state.park === park) state.shared = state.shared.map(c => c.id === crown.id ? updated : c);
          }
        } else {
          store.set(BY_KEY, by.value.trim());
          await placeShared(park, name, by.value.trim(), draft.lat, draft.lng);
        }
        if (state.park !== park) return;
        if (state.draft === draft) {
          setPlacing(false);
          if (crown) openCrown(crown.id, false);
          else {
            setPlacing(true);
            $('#placeMessage').textContent = 'Saved “' + name + '”. Tap the next spot.';
          }
        }
        renderAll();
        if (state.map) drawCrowns();
      } catch (err) {
        draft.saving = save.disabled = false;
        note.textContent = err.message; note.hidden = false;
      }
    } }, el('label', {}, crown ? 'Crown name' : 'Name the new crown', input), crown ? null : el('label', {}, 'Credit to', by),
      el('p', { class: 'fine' }, crown ? 'Tap a new spot on the map to move this crown.' : 'Tap the map to adjust the spot before saving.'),
      el('div', { class: 'actions' }, save,
        el('button', { class: 'btn', type: 'button', onclick: () => {
          if (draft.saving) return;
          setPlacing(false);
          if (crown) openCrown(crown.id, false);
        } }, 'Cancel')), note);
  }
  function removeCustom(crown) {
    store.set(customKey(state.park), customs(state.park).filter(c => c.id !== crown.id));
    state.crown = null;
    setUrl(); renderAll(); drawCrowns();
  }

  // ---------- start ----------
  // Arrived from the skatepark map (mn-map.html / us-map.html): its address, with the view to return to.
  const from = query.get('from') || '';
  if (/^(\.\.\/)?([a-z0-9-]+\.html)?(\?[\w.,=&%-]*)?$/i.test(from) && from) { $('#backToMap').href = from; $('#backToMap').hidden = false; }
  $('#addCrown').onclick = () => setPlacing(!state.placing);
  // The masthead keeps + Add a crown, Upload a clip and Vote in reach on every park, list or board.
  top = window.MobRiderCrowns?.actions($('#topActions'), {
    buttonClass: 'ps-action', addClass: 'ps-action add',
    crowns: () => crownsOf(state.park).filter(c => !c.custom).map(c => ({spot: c, name: c.name, detail: titleOf(c)})),
    add: () => {
      if (state.placing) return setPlacing(false);
      if (!state.map) return alert('The 3D map is still loading. Try again once the park shows.');
      if (state.crown) closeCrown();
      setPlacing(true);
    },
    open: crown => openCrown(crown.id, true)
  });
  $('#cancelPlace').onclick = () => setPlacing(false);
  $('#resetView').onclick = () => { stopOrbit(); state.map.flyCameraTo({ endCamera: camera(state.park, null), durationMillis: 1200 }); };
  $('#orbit').onclick = toggleOrbit;
  $('#look').onclick = toggleLook;
  // Labels (crown names), Crowns and Fullscreen on the map (crowns/park-shell.js).
  MobParkShell.toggle($('#names'), null, on => { state.names = on; if (state.map) paintCrowns(); }, false);
  MobParkShell.toggle($('#psCrowns'), 'mob:park:crowns', on => { state.hideCrowns = !on; if (state.map) drawCrowns(); });
  const fullscreen = MobParkShell.fullscreen($('#psFull'), () => { if (state.map) paintCrowns(); });
  $('#lbClose').onclick = () => $('#lightbox').close();
  $('#lightbox').addEventListener('click', e => { if (e.target === $('#lightbox')) $('#lightbox').close(); });

  state.crown = state.park.crowns.find(c => c.id === query.get('crown')) || null;
  renderAll();
  loadClips();
  loadPickerData();
  loadShared();
  loadLidarScans();
  const key = query.get('nokey') ? '' : store.get(KEY, '') || window.MOB_GOOGLE_KEY || '';
  if (!key) ask();
  else startMap(key).catch(e => { state.problems.push('start: ' + e.message); ask(e.message); });
})();
