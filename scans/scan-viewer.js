// Interactive 3D LiDAR scan viewer with metric/imperial tape measure, up-to-date spot photos,
// 3D obstacle crowns, and 1:1 true-scale side-by-side park/spot comparison.
import {ScanViewport} from './scan-engine.js';

const api = window.MobLidarScans;
const $ = id => document.getElementById(id);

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

const query = new URLSearchParams(location.search);
const state = {
  idA: query.get('id') || 'builtin:orono',
  idB: query.get('compare') || '',
  scanA: null,
  scanB: null,
  catalog: [],
  comparing: !!query.get('compare'),
  lockScale: true,
  syncOrbit: true,
  grid: true,
  detailsOpen: true,
  vpA: null,
  vpB: null,
  latestMeasureA: null,
  latestMeasureB: null,
  crowns: [],
  activeCrown: null,
  placingCrown: null, // {name, by, movingSpot?}
};

// ---------- Scale bar updater ----------
function refreshScaleBars() {
  if (state.vpA) {
    const sb = state.vpA.computeScaleBar();
    $('scaleLineA').style.width = Math.max(24, Math.min(180, sb.px)) + 'px';
    $('scaleTextA').textContent = sb.label;
  }
  if (state.vpB && state.comparing) {
    const sb = state.vpB.computeScaleBar();
    $('scaleLineB').style.width = Math.max(24, Math.min(180, sb.px)) + 'px';
    $('scaleTextB').textContent = sb.label;
  }
}

function updateUrl() {
  const next = new URLSearchParams();
  if (state.idA) next.set('id', state.idA);
  if (state.comparing && state.idB) next.set('compare', state.idB);
  if (query.get('api')) next.set('api', query.get('api'));
  history.replaceState(null, '', '?' + next);
}

// ---------- Units ----------
function refreshUnits() {
  const u = api.getUnits();
  $('btnUnits').textContent = u === 'm' ? 'm / cm' : 'ft / in';
  state.vpA?.refreshMeasureBadges();
  state.vpB?.refreshMeasureBadges();
  refreshScaleBars();
  renderSidebar();
  renderCompareDelta();
}
$('btnUnits').onclick = () => {
  api.setUnits(api.getUnits() === 'm' ? 'ft' : 'm');
  refreshUnits();
};

// ---------- Load a scan into Pane A or B ----------
async function fetchModelBytes(scan) {
  const url = scan.builtin ? scan.modelUrl : api.modelUrl(scan.id);
  const res = await fetch(url, {credentials: 'omit'});
  if (!res.ok) throw Error('Could not download 3D model (' + res.status + ').');
  return res.arrayBuffer();
}

function ensureVpA() {
  if (state.vpA) return state.vpA;
  state.vpA = new ScanViewport($('paneA'), {
    onCameraChange: cam => {
      refreshScaleBars();
      if (state.comparing && state.vpB && (state.lockScale || state.syncOrbit)) {
        state.vpB.applyCameraSync(cam, {syncDistance: state.lockScale, syncAngles: state.syncOrbit});
        refreshScaleBars();
      }
    },
    onMeasureChange: info => {
      $('paneAClear').hidden = !info.list.some(m => !m.saved);
      if (info.pending) {
        showStatus('A', 'Tap the second point on the obstacle to complete the measurement…');
      } else if (info.latest && !info.latest.saved) {
        state.latestMeasureA = info.latest;
        showStatus('A', measureReadout(info.latest));
        if (state.scanA && !state.scanA.builtin && api.canEdit(state.scanA.id)) {
          $('saveMeasureRow').hidden = false;
        }
      } else {
        state.latestMeasureA = info.list.filter(m => !m.saved).at(-1) || null;
        if (!state.latestMeasureA) hideStatus('A');
      }
      renderMeasurementsList();
      renderCompareDelta();
    },
    onPickPoint: (point, mesh) => handleCrownPick(point, mesh),
    onCrownClick: spot => openCrownBoard(spot),
  });
  return state.vpA;
}

function ensureVpB() {
  if (state.vpB) return state.vpB;
  state.vpB = new ScanViewport($('paneB'), {
    onCameraChange: cam => {
      refreshScaleBars();
      if (state.comparing && state.vpA && (state.lockScale || state.syncOrbit)) {
        state.vpA.applyCameraSync(cam, {syncDistance: state.lockScale, syncAngles: state.syncOrbit});
        refreshScaleBars();
      }
    },
    onMeasureChange: info => {
      $('paneBClear').hidden = !info.list.some(m => !m.saved);
      if (info.pending) {
        showStatus('B', 'Tap the second point on the right scan…');
      } else if (info.latest && !info.latest.saved) {
        state.latestMeasureB = info.latest;
        showStatus('B', measureReadout(info.latest));
      } else {
        state.latestMeasureB = info.list.filter(m => !m.saved).at(-1) || null;
        if (!state.latestMeasureB) hideStatus('B');
      }
      renderCompareDelta();
    },
  });
  state.vpB.setGridVisible(state.grid);
  return state.vpB;
}

function measureReadout(m) {
  const parts = ['Distance: ' + api.fmtDist(m.dist)];
  if (m.vert > 0.025) parts.push('Height: ' + api.fmtDist(m.vert, api.getUnits(), false));
  if (m.horiz > 0.025 && m.vert > 0.025) {
    parts.push('Run: ' + api.fmtDist(m.horiz, api.getUnits(), false));
    parts.push(m.angle.toFixed(1) + '°');
  }
  return parts.join(' · ');
}

function showStatus(pane, text) {
  const box = $('status' + pane);
  box.textContent = text;
  box.hidden = false;
}
function hideStatus(pane) { $('status' + pane).hidden = true; }

async function loadPrimary(id) {
  state.idA = id;
  $('loadingA').hidden = false;
  $('loadingA').textContent = 'Loading 3D LiDAR scan…';
  try {
    const scan = await api.get(id);
    state.scanA = scan;
    document.title = scan.name + ' · LiDAR 3D Scan · Make or Bail';
    $('scanTitle').textContent = scan.name;
    $('scanKindTag').textContent = scan.demo ? 'FAKE DEMO SCAN' : scan.builtin ? 'Built-in 3D park' : scan.kind === 'street' ? 'Street spot LiDAR' : 'Park LiDAR scan';
    $('scanTownTag').textContent = scan.town ? '· ' + scan.town : '';
    const badge = $('mappedByBadge');
    badge.className = 'mapped-by' + (scan.demo ? ' demo' : '');
    badge.textContent = scan.demo ? 'FAKE DEMO SCAN · Example' : scan.builtin ? scan.mapper : 'Mapped by ' + scan.mapper;
    badge.hidden = false;
    $('tagATitle').textContent = scan.name;
    $('tagABy').textContent = scan.demo ? 'FAKE DEMO SCAN · Example' : scan.builtin ? scan.mapper : 'Mapped by ' + scan.mapper;

    const vp = ensureVpA();
    vp.clearMeasurements();
    state.latestMeasureA = null;
    $('saveMeasureRow').hidden = true;
    const buf = await fetchModelBytes(scan);
    const loaded = await vp.loadFromBuffer(buf, scan.format || 'glb', scan.transform || {});
    if (!scan.bounds) scan.bounds = loaded.bounds;
    vp.loadSavedMeasurements(scan.measurements || []);
    $('loadingA').hidden = true;

    $('btnAddCrown').hidden = !!scan.builtin;
    $('btnCrownsVis').hidden = !!scan.builtin;
    $('crownsBlock').hidden = !!scan.builtin;
    if (!scan.builtin) loadScanCrowns(); else vp.setCrowns([]);

    renderSidebar();
    refreshScaleBars();
    renderCompareDelta();
    if (state.comparing && state.vpB && state.lockScale) syncScaleNow();
  } catch (err) {
    $('loadingA').textContent = 'Could not load 3D scan: ' + err.message;
  }
}

async function loadComparison(id) {
  if (!id || id === 'pick') return;
  state.idB = id;
  updateUrl();
  $('loadingB').hidden = false;
  $('loadingB').textContent = 'Loading comparison 3D model…';
  try {
    const scan = await api.get(id);
    state.scanB = scan;
    $('tagBTitle').textContent = scan.name;
    $('tagBBy').textContent = scan.demo ? 'FAKE DEMO SCAN · Example' : scan.builtin ? scan.mapper : 'Mapped by ' + scan.mapper;
    const vp = ensureVpB();
    vp.clearMeasurements();
    state.latestMeasureB = null;
    const buf = await fetchModelBytes(scan);
    const loaded = await vp.loadFromBuffer(buf, scan.format || 'glb', scan.transform || {});
    if (!scan.bounds) scan.bounds = loaded.bounds;
    vp.loadSavedMeasurements(scan.measurements || []);
    $('loadingB').hidden = true;
    if (state.lockScale) syncScaleNow();
    refreshScaleBars();
    renderCompareDelta();
  } catch (err) {
    $('loadingB').textContent = 'Could not load comparison: ' + err.message;
  }
}

function syncScaleNow() {
  if (!state.vpA || !state.vpB) return;
  const dist = Math.max(state.vpA.getCameraState().distance, state.vpB.getCameraState().distance);
  const camA = state.vpA.getCameraState();
  state.vpA.applyCameraSync({...camA, distance: dist}, {syncDistance: true, syncAngles: false});
  state.vpB.applyCameraSync({...camA, distance: dist}, {syncDistance: true, syncAngles: state.syncOrbit});
  refreshScaleBars();
}

// ---------- Side-by-side comparison controls ----------
function setComparing(on) {
  state.comparing = !!on;
  $('btnCompare').setAttribute('aria-pressed', String(state.comparing));
  $('compareBar').hidden = !state.comparing;
  $('paneB').hidden = !state.comparing;
  $('tagA').hidden = !state.comparing;
  $('stageWrap').classList.toggle('split', state.comparing);
  $('viewerShell').classList.toggle('comparing', state.comparing);
  $('viewerSide').hidden = state.comparing || !state.detailsOpen;
  $('btnDetails').setAttribute('aria-pressed', String(!state.comparing && state.detailsOpen));
  if (state.comparing) {
    ensureVpB();
    if (!state.idB || state.idB === 'pick') {
      const other = allCompareOptions().find(o => o.id !== state.idA) || api.BUILT_IN[0];
      state.idB = other.id;
    }
    populateCompareSelect();
    $('compareSelect').value = state.idB;
    loadComparison(state.idB);
  }
  updateUrl();
  requestAnimationFrame(() => {
    state.vpA?.resize();
    state.vpB?.resize();
    refreshScaleBars();
  });
}

function allCompareOptions() {
  const seen = new Set();
  const out = [];
  for (const s of [...state.catalog, ...(api.DEMO_SCANS || []), ...api.BUILT_IN]) {
    if (!seen.has(s.id)) { seen.add(s.id); out.push(s); }
  }
  return out;
}

function populateCompareSelect() {
  const sel = $('compareSelect');
  const community = state.catalog;
  sel.replaceChildren();
  if (community.length) {
    const g1 = el('optgroup', {label: 'Community LiDAR scans'},
      ...community.map(s => el('option', {value: s.id},
        (s.kind === 'street' ? '[Street] ' : '[Park] ') + s.name + ' · by ' + s.mapper)));
    sel.append(g1);
  }
  if (api.DEMO_SCANS?.length) {
    const gDemo = el('optgroup', {label: 'FAKE DEMO SCANS (Examples)'},
      ...api.DEMO_SCANS.map(d => el('option', {value: d.id}, d.name)));
    sel.append(gDemo);
  }
  const g2 = el('optgroup', {label: 'Built-in 3D parks'},
    ...api.BUILT_IN.map(b => el('option', {value: b.id}, b.name + ' (' + b.town.split(',')[0] + ')')));
  sel.append(g2);
  if (state.idB) sel.value = state.idB;
}

function renderCompareDelta() {
  const box = $('compareDelta');
  if (!state.comparing || !state.scanA || !state.scanB) { box.replaceChildren(); return; }
  const u = api.getUnits();
  const chips = [];
  const bA = state.scanA.bounds, bB = state.scanB.bounds;
  if (bA && bB) {
    const dh = bB.h - bA.h;
    const sign = dh >= 0 ? '+' : '−';
    chips.push(el('span', {}, 'Max height: ', el('b', {}, api.fmtDist(bA.h, u, false)), ' vs ',
      el('b', {}, api.fmtDist(bB.h, u, false)), ' (', sign + api.fmtDist(Math.abs(dh), u, false), ')'));
  }
  const mA = state.latestMeasureA, mB = state.latestMeasureB;
  if (mA && mB) {
    const dd = mB.dist - mA.dist;
    const dh = mB.vert - mA.vert;
    chips.push(el('span', {}, 'Measured: ', el('b', {}, api.fmtDist(mA.dist, u, false)), ' vs ',
      el('b', {}, api.fmtDist(mB.dist, u, false)), ' (Δ ', (dd >= 0 ? '+' : '−') + api.fmtDist(Math.abs(dd), u, false),
      mA.vert > 0.025 || mB.vert > 0.025 ? ', Rise Δ ' + (dh >= 0 ? '+' : '−') + api.fmtDist(Math.abs(dh), u, false) : '', ')'));
  } else {
    chips.push(el('span', {style: 'color:var(--muted)'}, 'Tip: tap Measure on both panes to compare ledge or stair heights live.'));
  }
  box.replaceChildren(...chips);
}

$('btnCompare').onclick = () => setComparing(!state.comparing);
$('compareSelect').onchange = () => loadComparison($('compareSelect').value);
$('btnLockScale').onclick = () => {
  state.lockScale = !state.lockScale;
  $('btnLockScale').setAttribute('aria-pressed', String(state.lockScale));
  if (state.lockScale) syncScaleNow();
};
$('btnSyncOrbit').onclick = () => {
  state.syncOrbit = !state.syncOrbit;
  $('btnSyncOrbit').setAttribute('aria-pressed', String(state.syncOrbit));
};
$('btnSwapCompare').onclick = () => {
  if (!state.scanB || state.scanB.local) return;
  const oldA = state.idA, oldB = state.idB;
  state.idA = oldB; state.idB = oldA;
  updateUrl();
  populateCompareSelect();
  loadPrimary(state.idA);
  loadComparison(state.idB);
};
$('btnCopyCompare').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $('btnCopyCompare').textContent = 'Link copied!';
    setTimeout(() => { $('btnCopyCompare').textContent = 'Copy link'; }, 1800);
  } catch {}
};

// Local file comparison (no upload required!)
$('compareLocalFile').onchange = async () => {
  const file = $('compareLocalFile').files[0];
  $('compareLocalFile').value = '';
  if (!file) return;
  const lower = file.name.toLowerCase();
  const base = lower.endsWith('.gz') ? lower.slice(0, -3) : lower;
  const fmt = base.endsWith('.glb') ? 'glb' : base.endsWith('.ply') ? 'ply' : base.endsWith('.obj') ? 'obj' : null;
  if (!fmt) { alert('Choose a .glb, .ply, or .obj file to compare locally.'); return; }
  $('loadingB').hidden = false;
  $('loadingB').textContent = 'Loading local scan…';
  try {
    const vp = ensureVpB();
    const loaded = await vp.loadFromBuffer(await file.arrayBuffer(), fmt, {});
    state.scanB = {id: 'local', local: true, name: file.name, mapper: 'Local file (not uploaded)', bounds: loaded.bounds};
    $('tagBTitle').textContent = file.name;
    $('tagBBy').textContent = 'Local file · ' + api.fmtBounds(loaded.bounds);
    $('loadingB').hidden = true;
    if (state.lockScale) syncScaleNow();
    refreshScaleBars();
    renderCompareDelta();
  } catch (err) {
    $('loadingB').textContent = 'Could not read local file: ' + err.message;
  }
};

// ---------- Viewport Toolbar & Per-pane Controls ----------
function toggleMeasureA(force) {
  if (!state.vpA) return;
  const next = force !== undefined ? force : !state.vpA.measureMode;
  state.vpA.setMeasureMode(next);
  $('btnMeasure').setAttribute('aria-pressed', String(next));
  $('paneAMeasure').setAttribute('aria-pressed', String(next));
  if (next) showStatus('A', 'Tape measure on: tap two points on the 3D scan.');
  else if (!state.latestMeasureA) hideStatus('A');
}
$('btnMeasure').onclick = () => toggleMeasureA();
$('paneAMeasure').onclick = () => toggleMeasureA();
$('paneAClear').onclick = () => {
  state.vpA?.clearMeasurements({onlyUnsaved: true});
  state.latestMeasureA = null;
  $('saveMeasureRow').hidden = true;
  hideStatus('A');
  renderCompareDelta();
};
$('paneBMeasure').onclick = () => {
  if (!state.vpB) return;
  const next = !state.vpB.measureMode;
  state.vpB.setMeasureMode(next);
  $('paneBMeasure').setAttribute('aria-pressed', String(next));
  if (next) showStatus('B', 'Tape measure on: tap two points on the right scan.');
  else if (!state.latestMeasureB) hideStatus('B');
};
$('paneBClear').onclick = () => {
  state.vpB?.clearMeasurements({onlyUnsaved: true});
  state.latestMeasureB = null;
  hideStatus('B');
  renderCompareDelta();
};
for (const btn of document.querySelectorAll('[data-view]')) {
  btn.onclick = () => {
    const vp = btn.dataset.pane === 'B' ? state.vpB : state.vpA;
    vp?.setView(btn.dataset.view);
    refreshScaleBars();
  };
}
$('btnGrid').onclick = () => {
  state.grid = !state.grid;
  $('btnGrid').setAttribute('aria-pressed', String(state.grid));
  state.vpA?.setGridVisible(state.grid);
  state.vpB?.setGridVisible(state.grid);
};
$('btnDetails').onclick = () => {
  if (state.comparing) setComparing(false);
  state.detailsOpen = !state.detailsOpen;
  $('btnDetails').setAttribute('aria-pressed', String(state.detailsOpen));
  $('viewerShell').classList.toggle('panel-collapsed', !state.detailsOpen);
  $('viewerSide').hidden = !state.detailsOpen;
  requestAnimationFrame(() => state.vpA?.resize());
};
$('btnCrownsVis').onclick = () => {
  if (!state.vpA) return;
  const next = !state.vpA.crownsVisible;
  state.vpA.setCrownsVisible(next);
  $('btnCrownsVis').setAttribute('aria-pressed', String(next));
};

// ---------- Sidebar rendering (Credit, Measurements, Photos, Crowns, Owner/Flag) ----------
function renderSidebar() {
  const s = state.scanA;
  if (!s) return;
  $('demoNotice').hidden = !s.demo;
  $('sideMapper').textContent = s.demo ? 'FAKE DEMO SCAN (synthetic example)' : s.builtin ? s.mapper : 'Mapped by ' + s.mapper + (s.credits ? ' · ' + s.credits + ' credits' : '');
  const specs = [];
  if (s.bounds) specs.push('Footprint: ' + api.fmtBounds(s.bounds));
  if (s.device) specs.push(s.device);
  if (s.format && !s.builtin) specs.push(s.format.toUpperCase() + ' · ' + api.fmtBytes(s.size));
  if (s.created) specs.push(api.fmtDate(s.created));
  $('sideSpecs').textContent = specs.join(' · ');
  $('sideNotes').textContent = s.notes || '';
  $('sideNotes').hidden = !s.notes;

  const links = [];
  if (s.builtin && s.pageUrl) {
    links.push(el('a', {class: 'btn small gold', href: s.pageUrl}, 'Open full park page'));
  } else if (s.kind === 'park' && s.park) {
    const hand = {orono: 'orono.html', 'st-cloud': 'st-cloud.html', 'golden-valley-3rd-lair-skatepark-skateshop': 'third-lair/'}[s.park];
    links.push(el('a', {class: 'btn small', href: hand || 'crowns-3d/?park=' + encodeURIComponent(s.park)}, 'Open park on map'));
  }
  if (Number.isFinite(s.lat) && Number.isFinite(s.lng)) {
    links.push(el('a', {
      class: 'btn small', target: '_blank', rel: 'noopener',
      href: 'https://www.google.com/maps/search/?api=1&query=' + s.lat + ',' + s.lng
    }, 'Google Maps'));
  }
  links.push(el('a', {class: 'btn small', href: 'scans.html?upload=1' + (s.kind === 'park' && s.park ? '&park=' + encodeURIComponent(s.park) : '&kind=street')}, '+ Upload scan'));
  $('sideLinks').replaceChildren(...links);

  renderMeasurementsList();
  renderPhotos();
  renderOwnerAndFlag();
}

function renderMeasurementsList() {
  const list = state.vpA?.getMeasurements() || [];
  const isOwner = state.scanA && !state.scanA.builtin && api.canEdit(state.scanA.id);
  const rows = list.map(m => el('div', {class: 'measure-item'},
    el('button', {
      type: 'button', style: 'border:0;background:none;text-align:left;padding:0;flex:1',
      onclick: () => state.vpA?.focusMeasurement(m.id)
    },
      el('strong', {}, m.label || (m.saved ? 'Saved measure' : 'Active measure')),
      el('small', {}, measureReadout(m))
    ),
    !m.saved ? el('button', {type: 'button', class: 'btn small', onclick: () => state.vpA?.removeMeasurement(m.id)}, '×')
      : isOwner ? el('button', {type: 'button', class: 'btn small', onclick: () => removeSavedMeasurement(m)}, '×')
      : null
  ));
  $('measurementsList').replaceChildren(...rows);
}

async function persistSavedMeasurements(nextList) {
  const res = await api.edit(state.scanA.id, {
    action: 'save',
    measurements: nextList.map(({label, a, b}) => ({label, a, b})),
  });
  state.scanA = res.scan;
  state.vpA.clearMeasurements({onlyUnsaved: true});
  state.vpA.loadSavedMeasurements(state.scanA.measurements || []);
  renderSidebar();
}

$('btnCommitMeasure').onclick = async () => {
  const m = state.latestMeasureA;
  const label = $('saveMeasureName').value.trim();
  if (!m || !label) { $('saveMeasureName').focus(); return; }
  $('btnCommitMeasure').disabled = true;
  try {
    const next = [...(state.scanA.measurements || []), {label, a: m.a, b: m.b}];
    await persistSavedMeasurements(next);
    $('saveMeasureName').value = '';
    $('saveMeasureRow').hidden = true;
  } catch (err) { alert(err.message); }
  finally { $('btnCommitMeasure').disabled = false; }
};

async function removeSavedMeasurement(target) {
  const next = (state.scanA.measurements || []).filter(m => !(m.label === target.label && m.a[0] === target.a[0] && m.b[0] === target.b[0]));
  try { await persistSavedMeasurements(next); } catch (err) { alert(err.message); }
}

// ---------- Reference Photos ----------
function renderPhotos() {
  const s = state.scanA;
  if (!s) return;
  const photos = s.photos || [];
  const isOwner = !s.builtin && api.canEdit(s.id);
  $('addPhotoLabel').hidden = !isOwner || photos.length >= 4;
  $('photosEmpty').hidden = photos.length > 0;
  $('photosGrid').replaceChildren(...photos.map(p => el('button', {
    type: 'button', onclick: () => openPhotoLightbox(p)
  },
    el('img', {src: api.photoUrl(s.id, p.id), alt: p.caption || s.name, loading: 'lazy'}),
    p.caption ? el('span', {}, p.caption) : null
  )));
}

function openPhotoLightbox(photo) {
  const s = state.scanA;
  $('photoDlgTitle').textContent = photo.caption || s.name;
  $('photoDlgImg').src = api.photoUrl(s.id, photo.id);
  $('photoDlgCaption').textContent = (photo.caption ? photo.caption + ' · ' : '') + 'Uploaded by ' + s.mapper;
  const tools = $('photoDlgTools');
  tools.replaceChildren();
  if (!s.builtin && api.canEdit(s.id)) {
    tools.append(el('button', {type: 'button', class: 'btn danger small', onclick: async () => {
      if (!confirm('Remove this reference photo?')) return;
      try {
        const res = await api.edit(s.id, {action: 'delete-photo', photoId: photo.id});
        state.scanA = res.scan;
        $('photoDialog').close();
        renderPhotos();
      } catch (err) { alert(err.message); }
    }}, 'Remove photo'));
  }
  $('photoDialog').showModal();
}
$('photoDlgClose').onclick = () => $('photoDialog').close();
$('photoDialog').addEventListener('click', e => { if (e.target === $('photoDialog')) $('photoDialog').close(); });

$('addPhotoInput').onchange = async () => {
  const file = $('addPhotoInput').files[0];
  $('addPhotoInput').value = '';
  if (!file || !state.scanA) return;
  const caption = prompt('Optional photo caption (e.g. "Waxed ledge & run-up"):') || '';
  try {
    const opt = await api.optimizeImage(file, 1600, 0.84);
    await api.uploadPhoto(state.scanA.id, opt.blob, {caption, width: opt.width, height: opt.height});
    URL.revokeObjectURL(opt.url);
    state.scanA = await api.get(state.scanA.id);
    renderSidebar();
  } catch (err) { alert(err.message); }
};

// ---------- Owner Edit / Delete & Flagging ----------
const FLAGS = [
  ['not-a-spot', 'Not a skate spot'],
  ['broken-scan', 'Broken scan'],
  ['wrong-location', 'Wrong location'],
  ['bad-info', 'Bad info'],
  ['duplicate', 'Duplicate'],
];

function renderOwnerAndFlag() {
  const s = state.scanA;
  if (!s || s.builtin) { $('ownerBlock').hidden = true; $('flagBlock').hidden = true; return; }
  const isOwner = api.canEdit(s.id);
  $('ownerBlock').hidden = !isOwner;
  $('flagBlock').hidden = isOwner;

  if (isOwner) {
    $('ownerActions').replaceChildren(
      el('button', {type: 'button', class: 'btn small', onclick: async () => {
        const nextName = prompt('Spot or scan name:', s.name);
        if (nextName == null || !nextName.trim()) return;
        const nextNotes = prompt('Spot notes (optional):', s.notes || '');
        if (nextNotes == null) return;
        try {
          const res = await api.edit(s.id, {action: 'save', name: nextName.trim(), notes: nextNotes.trim()});
          state.scanA = res.scan;
          $('scanTitle').textContent = state.scanA.name;
          renderSidebar();
        } catch (err) { alert(err.message); }
      }}, 'Edit name & notes'),
      el('button', {type: 'button', class: 'btn danger small', onclick: async () => {
        if (!confirm('Delete "' + s.name + '" from the public map? This cannot be undone.')) return;
        try {
          await api.edit(s.id, {action: 'delete'});
          location.href = 'scans.html';
        } catch (err) { alert(err.message); }
      }}, 'Delete scan')
    );
  } else {
    const box = $('flagBox');
    if (api.flaggedSet().has(s.id)) {
      box.replaceChildren(el('p', {style: 'margin:0;font-size:12.5px;color:var(--muted)'}, 'Thanks. Three flags from different riders take a scan off the map.'));
    } else {
      const openBtn = el('button', {type: 'button', class: 'btn small', onclick: () => {
        box.replaceChildren(
          el('p', {style: 'margin:0 0 6px;font-size:12.5px'}, 'What’s wrong with this LiDAR scan?'),
          el('div', {style: 'display:flex;flex-wrap:wrap;gap:5px'},
            ...FLAGS.map(([reason, label]) => el('button', {type: 'button', class: 'btn small', onclick: async () => {
              try {
                const res = await api.flag(s.id, reason);
                if (res.status === 'hidden') { alert('This scan has been hidden pending review.'); location.href = 'scans.html'; return; }
                renderOwnerAndFlag();
              } catch (err) { alert(err.message); }
            }}, label)),
            el('button', {type: 'button', class: 'btn small', onclick: () => renderOwnerAndFlag()}, 'Cancel')
          )
        );
      }}, 'Flag this scan');
      box.replaceChildren(openBtn);
    }
  }
}

// ---------- 3D Crowns on LiDAR Scan (CrownBoard + ClipQueue) ----------
async function loadScanCrowns() {
  const s = state.scanA;
  if (!s || s.builtin || !window.MobRiderCrowns) return;
  try {
    const raw = await window.MobRiderCrowns.list(s.modelPark);
    const place = [s.name, s.town].filter(Boolean).join(', ').replace(/[()<>]/g, '');
    state.crowns = raw.map(c => window.MobRiderCrowns.spotOf(c, place));
  } catch { state.crowns = []; }
  state.vpA?.setCrowns(state.crowns);
  renderCrownsList();
}

function renderCrownsList() {
  $('crownsEmpty').hidden = state.crowns.length > 0;
  $('crownsList').replaceChildren(...state.crowns.map(spot => el('div', {class: 'measure-item'},
    el('button', {type: 'button', style: 'border:0;background:none;text-align:left;padding:0;flex:1', onclick: () => openCrownBoard(spot)},
      el('strong', {}, spot.name),
      el('small', {}, spot.detail || '')
    ),
    el('button', {type: 'button', class: 'btn gold small', onclick: () => openCrownBoard(spot)}, 'Clips')
  )));
}

$('btnAddCrown').onclick = () => {
  if (!state.scanA || state.scanA.builtin || !window.MobRiderCrowns) return;
  if (state.placingCrown) {
    state.placingCrown = null;
    state.vpA?.setPickMode(false);
    hideStatus('A');
    $('btnAddCrown').textContent = '+ Add a crown';
    return;
  }
  $('addCrownBody').replaceChildren(window.MobRiderCrowns.addForm((name, by) => {
    $('addCrownDialog').close();
    state.placingCrown = {name, by};
    toggleMeasureA(false);
    state.vpA?.setPickMode(true);
    $('btnAddCrown').textContent = 'Cancel crown';
    showStatus('A', `Tap "${name}" directly on the 3D LiDAR scan to drop its crown.`);
  }, {intro: 'Name the obstacle, then tap its exact spot on the 3D LiDAR scan.'}));
  $('addCrownDialog').showModal();
};
$('addCrownClose').onclick = () => $('addCrownDialog').close();

async function handleCrownPick(point, mesh) {
  const p = state.placingCrown;
  if (!p || !state.scanA) return;
  state.placingCrown = null;
  state.vpA?.setPickMode(false);
  $('btnAddCrown').textContent = '+ Add a crown';
  showStatus('A', 'Saving 3D crown…');
  try {
    const coords = point.toArray().map(n => +n.toFixed(4));
    if (p.movingSpot) {
      await window.MobRiderCrowns.edit(p.movingSpot, {point: coords, mesh: mesh || undefined});
    } else {
      await window.MobRiderCrowns.place({park: state.scanA.modelPark, name: p.name, by: p.by, point: coords, mesh: mesh || undefined});
    }
    hideStatus('A');
    await loadScanCrowns();
  } catch (err) {
    showStatus('A', err.message);
  }
}

function renderCrownClips() {
  if (!state.activeCrown || !window.MobCrownClips) return;
  const entries = window.MobCrownClips.board(state.activeCrown)?.entries || [];
  $('crownClipsBox').replaceChildren(...entries.flatMap((entry, i) =>
    [window.MobCrownClips.needsVotes(entries, i), window.MobCrownClips.card(entry, i + 1)].filter(Boolean)
  ));
  $('crownRecord').hidden = !entries.length;
  if (entries.length) $('crownRecord').querySelector('strong').textContent = window.MobCrownClips.pointsText(entries[0]);
}

function openCrownBoard(spot) {
  state.activeCrown = spot;
  $('crownLoc').textContent = state.scanA?.name || 'LiDAR scan';
  $('crownTitle').textContent = spot.name;
  $('crownUploadBox').replaceChildren(
    window.MobCrownClips ? window.MobCrownClips.form(spot) : null,
    window.MobRiderCrowns ? window.MobRiderCrowns.details(spot, {
      onMove: s => {
        $('crownBoard').close();
        state.placingCrown = {name: s.name, by: s.by, movingSpot: s};
        state.vpA?.setPickMode(true);
        showStatus('A', `Tap the new spot for "${s.name}" on the 3D scan.`);
      },
      onChanged: () => { $('crownBoard').close(); loadScanCrowns(); },
    }) : null
  );
  renderCrownClips();
  $('crownBoard').showModal();
  window.MobCrownClips?.sync();
}
$('crownClose').onclick = () => $('crownBoard').close();
$('crownBoard').addEventListener('close', () => {
  state.activeCrown = null;
  $('crownClipsBox').querySelectorAll('video').forEach(v => v.pause());
});
window.addEventListener('orono-clip-scores', renderCrownClips);

// ---------- Boot ----------
refreshUnits();
(async () => {
  try { state.catalog = await api.list(); } catch { state.catalog = []; }
  populateCompareSelect();
  await loadPrimary(state.idA);
  if (state.comparing) setComparing(true);
})();
