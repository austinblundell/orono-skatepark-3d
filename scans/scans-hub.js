// LiDAR Scans Hub: browse scans, upload & calibrate new park/street scans, and view Mapper Credits.
import {ScanViewport} from './scan-engine.js';

const api = window.MobLidarScans;
const PARKS = window.MOB_PARKS?.parks || [];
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
  tab: query.get('upload') ? 'upload' : query.get('tab') === 'mappers' ? 'mappers' : 'browse',
  filterKind: 'all',
  scans: [],
  mappers: [],
  uploadKind: query.get('kind') === 'street' ? 'street' : 'park',
  selectedPark: null,
  modelFile: null,
  modelBuffer: null,
  modelFormat: null,
  parsedModel: null,
  transform: {scale: 1, rotX: 0, rotY: 0, rotZ: 0},
  bounds: null,
  pinnedMeasurements: [],
  latestUnsavedMeasure: null,
  thumbBlob: null,
  photos: [], // {blob, width, height, url, caption}
  viewport: null,
  streetMapReady: false,
  streetMarker: null,
  streetMapObj: null,
};

// ---------- Unit toggle ----------
function refreshUnitButton() {
  const u = api.getUnits();
  $('unitToggle').textContent = u === 'm' ? 'm / cm' : 'ft / in';
}
$('unitToggle').onclick = () => {
  api.setUnits(api.getUnits() === 'm' ? 'ft' : 'm');
  refreshUnitButton();
  renderBrowse();
  renderDemos();
  renderBuiltins();
  renderPinnedMeasurements();
  if (state.viewport) {
    state.viewport.refreshMeasureBadges();
    updateDimStrip();
  }
};
refreshUnitButton();

// ---------- Tabs ----------
const TABS = [
  ['browse', $('tabBrowse'), $('viewBrowse')],
  ['upload', $('tabUpload'), $('viewUpload')],
  ['mappers', $('tabMappers'), $('viewMappers')],
];
function setTab(name) {
  state.tab = name;
  for (const [k, btn, panel] of TABS) {
    btn.setAttribute('aria-selected', String(k === name));
    panel.hidden = k !== name;
  }
  if (name === 'upload') {
    if (state.uploadKind === 'street') initStreetMap();
    if (state.viewport) requestAnimationFrame(() => state.viewport.resize());
  }
}
$('tabBrowse').onclick = () => setTab('browse');
$('tabUpload').onclick = () => setTab('upload');
$('tabMappers').onclick = () => setTab('mappers');
$('goUpload').onclick = () => setTab('upload');

// ---------- Browse & Built-ins ----------
function scanCard(scan) {
  const thumb = el('div', {class: 'scan-thumb'},
    scan.thumbUrl ? el('img', {src: scan.thumbUrl, alt: scan.name, loading: 'lazy'})
      : scan.hasThumb ? el('img', {src: api.thumbUrl(scan.id), alt: scan.name, loading: 'lazy'})
      : el('span', {}, '3D ' + (scan.format || 'GLB').toUpperCase() + ' scan'),
    el('span', {class: 'scan-badge ' + (scan.demo ? 'demo' : scan.builtin ? 'builtin' : scan.kind)},
      scan.demo ? 'FAKE DEMO SCAN' : scan.builtin ? 'Built-in 3D' : scan.kind === 'street' ? 'Street spot' : 'Park scan')
  );
  const specs = [];
  if (scan.bounds) specs.push(api.fmtBounds(scan.bounds));
  if (scan.measurements?.length) specs.push(scan.measurements.length + ' measured');
  if (scan.photoCount) specs.push(scan.photoCount + (scan.photoCount === 1 ? ' photo' : ' photos'));
  if (scan.size) specs.push(api.fmtBytes(scan.size));
  if (scan.created) specs.push(api.fmtDate(scan.created));

  const openHref = 'scan.html?id=' + encodeURIComponent(scan.id);
  const compareTarget = scan.id === 'demo:plaza' ? 'demo:7stair'
    : scan.id === 'demo:7stair' ? 'builtin:orono'
    : scan.id === 'builtin:orono' ? 'builtin:st-cloud' : 'builtin:orono';
  const compareHref = 'scan.html?id=' + encodeURIComponent(scan.id) + '&compare=' + encodeURIComponent(compareTarget);

  return el('article', {class: 'scan-card'},
    thumb,
    el('div', {class: 'scan-body'},
      el('h3', {}, scan.name),
      scan.town ? el('p', {class: 'scan-town'}, scan.town) : null,
      el('span', {class: 'mapped-by' + (scan.demo ? ' demo' : '')},
        scan.demo ? 'FAKE DEMO SCAN · Example data' : scan.builtin ? scan.mapper : 'Mapped by ' + scan.mapper),
      specs.length ? el('div', {class: 'scan-specs'}, ...specs.map(s => el('span', {}, s))) : null,
      el('div', {class: 'scan-actions'},
        el('a', {class: 'btn gold small', href: openHref}, 'Open 3D & measure'),
        el('a', {class: 'btn small', href: compareHref}, 'Compare')
      )
    )
  );
}

function renderDemos() {
  const q = $('browseSearch').value.trim().toLowerCase();
  const demos = (api.DEMO_SCANS || []).filter(s => {
    if (state.filterKind !== 'all' && s.kind !== state.filterKind) return false;
    if (!q) return true;
    return [s.name, s.town, s.notes].some(v => (v || '').toLowerCase().includes(q));
  });
  $('demoGrid').replaceChildren(...demos.map(scanCard));
}

function renderBuiltins() {
  $('builtinGrid').replaceChildren(...api.BUILT_IN.map(scanCard));
}

function renderBrowse() {
  const q = $('browseSearch').value.trim().toLowerCase();
  const filtered = state.scans.filter(s => {
    if (state.filterKind !== 'all' && s.kind !== state.filterKind) return false;
    if (!q) return true;
    return [s.name, s.town, s.mapper, s.device, s.notes].some(v => (v || '').toLowerCase().includes(q));
  });
  $('countBrowse').textContent = String(state.scans.length);
  if (!filtered.length) {
    $('scanGrid').replaceChildren(el('div', {class: 'empty-state', style: 'grid-column:1/-1'},
      el('h3', {}, state.scans.length ? 'No matching scans' : 'No community LiDAR scans yet'),
      el('p', {}, state.scans.length
        ? 'Try a different filter or search term.'
        : 'Be the first local to LiDAR scan a skatepark or street spot for measurements, up-to-date photos, side-by-side comparisons, and a Mapped by credit.'),
      el('button', {type: 'button', class: 'btn gold', onclick: () => setTab('upload')}, '+ Upload the first LiDAR scan')
    ));
    return;
  }
  $('scanGrid').replaceChildren(...filtered.map(scanCard));
  // Update quick compare link to feature the latest community scan if available
  if (state.scans.length >= 2) {
    $('quickCompare').href = 'scan.html?id=' + encodeURIComponent(state.scans[0].id) + '&compare=' + encodeURIComponent(state.scans[1].id);
  } else if (state.scans.length === 1) {
    $('quickCompare').href = 'scan.html?id=' + encodeURIComponent(state.scans[0].id) + '&compare=builtin:orono';
  }
}

for (const chip of document.querySelectorAll('.chip[data-kind]')) {
  chip.onclick = () => {
    state.filterKind = chip.dataset.kind;
    for (const c of document.querySelectorAll('.chip[data-kind]')) {
      c.setAttribute('aria-pressed', String(c === chip));
    }
    renderBrowse();
    renderDemos();
  };
}
$('browseSearch').oninput = () => { renderBrowse(); renderDemos(); };

// ---------- Mappers Leaderboard ----------
function renderMappers() {
  $('countMappers').textContent = String(state.mappers.length);
  if (!state.mappers.length) {
    $('mappersList').replaceChildren(el('div', {class: 'empty-state'},
      el('h3', {}, 'No local mappers on the board yet'),
      el('p', {}, 'Upload a LiDAR scan of your local skatepark or a street spot to earn your Mapped by title and mapper credits.'),
      el('button', {type: 'button', class: 'btn gold', onclick: () => setTab('upload')}, '+ Upload a LiDAR scan')
    ));
    return;
  }
  $('mappersList').replaceChildren(...state.mappers.map((m, i) => el('article', {class: 'mapper-card'},
    el('div', {class: 'mapper-rank'}, '#' + (i + 1)),
    el('div', {},
      el('h3', {}, m.mapper),
      el('p', {class: 'mapper-meta'}, [
        m.parks ? m.parks + (m.parks === 1 ? ' park' : ' parks') : '',
        m.streets ? m.streets + (m.streets === 1 ? ' street spot' : ' street spots') : '',
        m.photos ? m.photos + (m.photos === 1 ? ' photo' : ' photos') : '',
        m.measurements ? m.measurements + ' measured' : '',
      ].filter(Boolean).join(' · '))
    ),
    el('div', {class: 'mapper-credits'},
      el('strong', {}, String(m.credits)),
      el('span', {}, 'credits')
    ),
    el('div', {class: 'mapper-spots'}, ...(m.scans || []).map(s =>
      el('a', {href: 'scan.html?id=' + encodeURIComponent(s.id)},
        (s.kind === 'street' ? 'Street · ' : '') + s.name)))
  )));
}

async function loadData() {
  $('browseStatus').textContent = 'Loading community LiDAR scans…';
  $('browseStatus').className = 'status-bar';
  try {
    const [scans, mapperReply] = await Promise.all([api.list(), api.mappers()]);
    state.scans = scans;
    state.mappers = mapperReply.mappers || [];
    $('browseStatus').textContent = '';
  } catch (err) {
    $('browseStatus').textContent = err.message;
    $('browseStatus').className = 'status-bar err';
  }
  renderBrowse();
  renderMappers();
}

// ---------- Upload Form: Park vs Street Spot ----------
function setUploadKind(kind) {
  state.uploadKind = kind;
  $('kindPark').setAttribute('aria-pressed', String(kind === 'park'));
  $('kindStreet').setAttribute('aria-pressed', String(kind === 'street'));
  $('parkFields').hidden = kind !== 'park';
  $('streetFields').hidden = kind !== 'street';
  if (kind === 'street') initStreetMap();
}
$('kindPark').onclick = () => setUploadKind('park');
$('kindStreet').onclick = () => setUploadKind('street');

function selectPark(park) {
  state.selectedPark = park;
  $('selectedParkBox').hidden = !park;
  $('parkSuggest').hidden = true;
  if (park) {
    $('selParkName').textContent = park.name;
    $('selParkTown').textContent = park.town || '';
    $('parkQuery').value = park.name;
    if (!$('parkSection').value.trim()) $('parkSection').value = park.name;
  } else {
    $('parkQuery').value = '';
  }
}
$('clearPark').onclick = () => { selectPark(null); $('parkQuery').focus(); };

$('parkQuery').oninput = () => {
  const q = $('parkQuery').value.trim();
  if (!q) { $('parkSuggest').hidden = true; return; }
  const hits = window.MobParkSearch ? window.MobParkSearch.matching(PARKS, q).slice(0, 12) : [];
  if (!hits.length) {
    $('parkSuggest').replaceChildren(el('button', {type: 'button', disabled: true}, 'No matching park found — switch to Street spot to add a custom pin.'));
    $('parkSuggest').hidden = false;
    return;
  }
  $('parkSuggest').replaceChildren(...hits.map(p => el('button', {type: 'button', onclick: () => selectPark(p)},
    p.name, el('small', {}, p.town || p.id))));
  $('parkSuggest').hidden = false;
};

// Preselect park from ?park=<id>
const preParkId = query.get('park');
if (preParkId) {
  const hit = PARKS.find(p => p.id === preParkId);
  if (hit) selectPark(hit);
}
$('mapperInput').value = api.mapperName();

// Interactive Google Map pin dropper for street spots (gracefully falls back to lat/lng inputs)
function setStreetCoords(lat, lng, pan = true) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  $('streetLat').value = lat.toFixed(6);
  $('streetLng').value = lng.toFixed(6);
  if (state.streetMapObj && window.google?.maps) {
    const pos = {lat, lng};
    if (!state.streetMarker) {
      state.streetMarker = new google.maps.Marker({map: state.streetMapObj, position: pos, draggable: true});
      state.streetMarker.addListener('dragend', e => {
        if (e.latLng) setStreetCoords(e.latLng.lat(), e.latLng.lng(), false);
      });
    } else {
      state.streetMarker.setPosition(pos);
    }
    if (pan) {
      state.streetMapObj.panTo(pos);
      if (state.streetMapObj.getZoom() < 16) state.streetMapObj.setZoom(17);
    }
  }
}

function initStreetMap() {
  if (state.streetMapReady || !window.MOB_GOOGLE_KEY) return;
  state.streetMapReady = true;
  const startMap = async () => {
    const {Map} = await google.maps.importLibrary('maps');
    const host = $('streetMap');
    host.replaceChildren();
    const map = state.streetMapObj = new Map(host, {
      center: {lat: 44.9778, lng: -93.265}, zoom: 4, mapTypeId: 'hybrid',
      streetViewControl: false, fullscreenControl: false, gestureHandling: 'greedy',
    });
    map.addListener('click', e => { if (e.latLng) setStreetCoords(e.latLng.lat(), e.latLng.lng(), false); });
    const lat = parseFloat($('streetLat').value), lng = parseFloat($('streetLng').value);
    if (Number.isFinite(lat) && Number.isFinite(lng)) setStreetCoords(lat, lng, true);
  };
  if (window.google?.maps?.importLibrary) { startMap().catch(() => {}); return; }
  window.__mobStreetMapReady = () => startMap().catch(() => {});
  const s = document.createElement('script');
  s.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({
    key: window.MOB_GOOGLE_KEY, loading: 'async', callback: '__mobStreetMapReady', v: 'weekly'
  });
  s.async = true;
  document.head.append(s);
}

$('streetLat').onchange = $('streetLng').onchange = () => {
  const lat = parseFloat($('streetLat').value), lng = parseFloat($('streetLng').value);
  if (Number.isFinite(lat) && Number.isFinite(lng)) setStreetCoords(lat, lng, true);
};

$('useGps').onclick = () => {
  if (!navigator.geolocation) {
    $('uploadStatus').textContent = 'GPS is unavailable in this browser. Tap the map or enter latitude and longitude.';
    $('uploadStatus').className = 'status-bar err';
    return;
  }
  $('useGps').disabled = true;
  navigator.geolocation.getCurrentPosition(pos => {
    $('useGps').disabled = false;
    setStreetCoords(pos.coords.latitude, pos.coords.longitude, true);
  }, () => {
    $('useGps').disabled = false;
    $('uploadStatus').textContent = 'Location permission was declined. Tap the map or type coordinates instead.';
    $('uploadStatus').className = 'status-bar err';
  }, {enableHighAccuracy: true, timeout: 10000});
};

// ---------- Live 3D Preview & Calibration ----------
function ensureViewport() {
  if (state.viewport) return state.viewport;
  $('previewEmpty').hidden = true;
  state.viewport = new ScanViewport($('previewStage'), {
    preserveDrawingBuffer: true,
    onMeasureChange: info => {
      if (info.pending) {
        $('previewMeasureHint').textContent = 'Tap the second point on the obstacle…';
        $('pinMeasureForm').hidden = true;
        $('btnCalibrate').hidden = true;
      } else if (info.latest && !info.latest.saved) {
        state.latestUnsavedMeasure = info.latest;
        $('previewMeasureHint').textContent =
          'Measured ' + api.fmtDist(info.latest.dist) +
          (info.latest.vert > 0.025 ? ' · Height ' + api.fmtDist(info.latest.vert, api.getUnits(), false) : '');
        $('pinMeasureForm').hidden = false;
        $('btnCalibrate').hidden = false;
      }
    }
  });
  return state.viewport;
}

function updateDimStrip() {
  if (!state.bounds) return;
  $('dimStrip').hidden = false;
  $('dimBounds').textContent = api.fmtBounds(state.bounds);
  $('dimFmt').textContent = (state.modelFormat || '').toUpperCase() + ' · ' + api.fmtBytes(state.modelBuffer?.byteLength || 0);
}

function applyTransform({keepCamera = false} = {}) {
  if (!state.parsedModel || !state.viewport) return;
  // Clear unsaved measurements if transform changes, since coordinates shift
  state.viewport.clearMeasurements();
  state.pinnedMeasurements = [];
  renderPinnedMeasurements();
  $('pinMeasureForm').hidden = true;
  $('btnCalibrate').hidden = true;
  state.bounds = state.viewport.setParsedModel(state.parsedModel, state.transform, {keepCamera});
  updateDimStrip();
}

async function handleModelFile(file) {
  if (!file) return;
  $('uploadStatus').textContent = '';
  $('uploadStatus').className = 'status-bar';
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.usdz') || lower.endsWith('.usd')) {
    $('uploadStatus').textContent = 'Apple USDZ uses binary crate format that web browsers cannot decode directly. In Scaniverse, Polycam, or 3d Scanner App, export as GLB (recommended) or PLY.';
    $('uploadStatus').className = 'status-bar err';
    return;
  }
  const cleanName = lower.endsWith('.gz') ? lower.slice(0, -3) : lower;
  const format = cleanName.endsWith('.glb') ? 'glb' : cleanName.endsWith('.ply') ? 'ply' : cleanName.endsWith('.obj') ? 'obj' : null;
  if (!format) {
    $('uploadStatus').textContent = 'Choose a .glb, .ply, or .obj LiDAR scan file.';
    $('uploadStatus').className = 'status-bar err';
    return;
  }
  if (file.size > 80_000_000) {
    $('uploadStatus').textContent = 'File is over 80 MB. Decimate or export medium-res GLB in your LiDAR app first.';
    $('uploadStatus').className = 'status-bar err';
    return;
  }
  $('modelDropTitle').textContent = file.name;
  $('modelDropSub').textContent = api.fmtBytes(file.size) + ' · Loading 3D preview…';

  try {
    const buffer = await file.arrayBuffer();
    const vp = ensureViewport();
    state.transform = {scale: 1, rotX: 0, rotY: 0, rotZ: 0};
    $('unitPreset').value = '1';
    const loaded = await vp.loadFromBuffer(buffer.slice(0), format, state.transform);
    state.modelFile = file;
    state.modelBuffer = new Uint8Array(buffer);
    state.modelFormat = format;
    state.parsedModel = loaded.parsed;
    state.bounds = loaded.bounds;
    state.pinnedMeasurements = [];
    state.latestUnsavedMeasure = null;
    $('dimVerts').textContent = (loaded.vertexCount || 0).toLocaleString('en-US') + (loaded.isPointCloud ? ' pts' : '');
    updateDimStrip();
    $('previewTools').hidden = false;
    $('measureBox').hidden = false;
    renderPinnedMeasurements();
    $('modelDropSub').textContent = api.fmtBytes(file.size) + ' · Loaded in 3D (' + api.fmtBounds(loaded.bounds) + ')';
    // Capture initial preview thumbnail automatically after one rendered frame
    requestAnimationFrame(async () => {
      try { state.thumbBlob = await vp.captureThumbnail(); } catch {}
    });
  } catch (err) {
    $('uploadStatus').textContent = 'Could not read 3D scan: ' + err.message;
    $('uploadStatus').className = 'status-bar err';
    $('modelDropSub').textContent = 'Try exporting as GLB (binary glTF 2.0) or PLY.';
  }
}

$('modelFile').onchange = () => handleModelFile($('modelFile').files[0]);
const drop = $('modelDrop');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
drop.addEventListener('drop', e => {
  e.preventDefault(); drop.classList.remove('drag');
  if (e.dataTransfer?.files?.[0]) handleModelFile(e.dataTransfer.files[0]);
});

$('btnFlipZ').onclick = () => {
  state.transform.rotX = state.transform.rotX === -90 ? 0 : -90;
  applyTransform();
};
$('btnRotY').onclick = () => {
  state.transform.rotY = (state.transform.rotY + 90) % 360;
  applyTransform();
};
$('unitPreset').onchange = () => {
  state.transform.scale = Number($('unitPreset').value) || 1;
  applyTransform();
};
$('btnPreviewMeasure').onclick = () => {
  if (!state.viewport) return;
  const next = !state.viewport.measureMode;
  state.viewport.setMeasureMode(next);
  $('btnPreviewMeasure').setAttribute('aria-pressed', String(next));
  $('previewMeasureHint').textContent = next ? 'Tap two points on the scan to measure.' : 'Tap Tape measure to measure an obstacle.';
};
$('btnCalibrate').onclick = () => {
  const m = state.latestUnsavedMeasure;
  if (!m || !m.dist) return;
  const u = api.getUnits();
  const promptText = u === 'm'
    ? `Currently measured ${m.dist.toFixed(2)} m. Enter the real distance in metres (e.g. 0.50):`
    : `Currently measured ${api.fmtFeet(m.dist)}. Enter the real distance in feet (e.g. 1.5 for 1′ 6″):`;
  const raw = prompt(promptText);
  if (raw == null) return;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return;
  const targetMetres = u === 'm' ? num : num * 0.3048;
  const factor = targetMetres / m.dist;
  state.transform.scale = +(state.transform.scale * factor).toFixed(6);
  applyTransform();
  $('uploadStatus').textContent = 'Scale calibrated — new footprint: ' + api.fmtBounds(state.bounds);
  $('uploadStatus').className = 'status-bar';
};
$('btnSnapThumb').onclick = async () => {
  if (!state.viewport) return;
  state.thumbBlob = await state.viewport.captureThumbnail();
  $('uploadStatus').textContent = 'Updated preview thumbnail from current 3D angle.';
  $('uploadStatus').className = 'status-bar';
};

function renderPinnedMeasurements() {
  $('pinnedMeasureList').replaceChildren(...state.pinnedMeasurements.map((m, idx) =>
    el('div', {class: 'measure-item'},
      el('div', {},
        el('strong', {}, m.label),
        el('small', {}, api.fmtDist(m.dist) + (m.vert > 0.025 ? ' · Rise ' + api.fmtDist(m.vert, api.getUnits(), false) : ''))
      ),
      el('button', {type: 'button', class: 'btn small', onclick: () => {
        state.pinnedMeasurements.splice(idx, 1);
        state.viewport?.loadSavedMeasurements(state.pinnedMeasurements);
        renderPinnedMeasurements();
      }}, 'Remove')
    )
  ));
}

$('btnSavePinMeasure').onclick = () => {
  const m = state.latestUnsavedMeasure;
  const label = $('pinMeasureLabel').value.trim();
  if (!m || !label) { $('pinMeasureLabel').focus(); return; }
  if (state.pinnedMeasurements.length >= 12) return;
  state.pinnedMeasurements.push({label, a: m.a, b: m.b, dist: m.dist, horiz: m.horiz, vert: m.vert});
  $('pinMeasureLabel').value = '';
  $('pinMeasureForm').hidden = true;
  state.viewport.clearMeasurements({onlyUnsaved: true});
  state.viewport.loadSavedMeasurements(state.pinnedMeasurements);
  renderPinnedMeasurements();
};

// ---------- Spot Photos ----------
function renderPhotoPreviews() {
  $('photoPreviews').replaceChildren(...state.photos.map((p, idx) => el('div', {class: 'photo-tile'},
    el('img', {src: p.url, alt: p.caption || 'Spot photo'}),
    el('input', {type: 'text', maxlength: 100, placeholder: 'Caption (optional)', value: p.caption,
      oninput: e => { p.caption = e.target.value; }}),
    el('button', {type: 'button', class: 'btn small', onclick: () => {
      URL.revokeObjectURL(p.url);
      state.photos.splice(idx, 1);
      renderPhotoPreviews();
    }}, 'Remove')
  )));
}

$('photoFiles').onchange = async () => {
  const files = [...$('photoFiles').files].slice(0, Math.max(0, 4 - state.photos.length));
  $('photoFiles').value = '';
  for (const file of files) {
    try {
      const opt = await api.optimizeImage(file, 1600, 0.84);
      state.photos.push({...opt, caption: ''});
    } catch {}
  }
  renderPhotoPreviews();
};

// ---------- Publish Upload ----------
$('uploadForm').onsubmit = async e => {
  e.preventDefault();
  const status = $('uploadStatus');
  const setErr = msg => { status.textContent = msg; status.className = 'status-bar err'; };
  const setOk = msg => { status.textContent = msg; status.className = 'status-bar'; };

  const mapper = $('mapperInput').value.trim();
  if (!mapper) return setErr('Enter your skater name for the "Mapped by" credit.');
  if (!state.modelBuffer || !state.modelFormat) return setErr('Choose a .glb, .ply, or .obj LiDAR scan file first.');

  let payload;
  if (state.uploadKind === 'park') {
    if (!state.selectedPark) return setErr('Pick the skatepark from the search box above (or switch to Street spot).');
    const name = $('parkSection').value.trim() || state.selectedPark.name;
    payload = {
      kind: 'park',
      park: state.selectedPark.id,
      name,
      town: state.selectedPark.town || '',
      lat: state.selectedPark.centre?.lat ?? null,
      lng: state.selectedPark.centre?.lng ?? null,
    };
  } else {
    const name = $('streetName').value.trim();
    const town = $('streetTown').value.trim();
    const lat = parseFloat($('streetLat').value), lng = parseFloat($('streetLng').value);
    if (!name) return setErr('Enter a name for the street spot.');
    if (town.length < 2) return setErr('Enter the city and state/country for this street spot.');
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return setErr('Tap the map (or enter coordinates) to pin the street spot.');
    payload = {kind: 'street', name, town, lat, lng};
  }

  api.saveMapperName(mapper);
  const submit = $('submitScan');
  const prog = $('uploadProg');
  submit.disabled = true;
  prog.hidden = false;
  prog.value = 5;

  try {
    setOk('Preparing 3D scan for upload…');
    // Already gzipped? Keep as-is; otherwise gzip if it meaningfully shrinks the payload.
    const alreadyGz = state.modelBuffer.byteLength >= 2 && state.modelBuffer[0] === 0x1f && state.modelBuffer[1] === 0x8b;
    const packed = alreadyGz ? {bytes: state.modelBuffer, encoding: 'gzip'} : await api.gzipIfSmaller(state.modelBuffer);
    if (packed.bytes.byteLength > 50_000_000) {
      throw Error('Scan is ' + api.fmtBytes(packed.bytes.byteLength) + ' after compression (max 50 MB). Export a slightly lighter mesh.');
    }

    setOk('Reserving upload slot…');
    const ticket = await api.reserve({
      ...payload,
      mapper,
      device: $('deviceInput').value.trim(),
      notes: $('notesInput').value.trim(),
      format: state.modelFormat,
      encoding: packed.encoding,
      size: packed.bytes.byteLength,
      bounds: state.bounds,
      transform: state.transform,
      measurements: state.pinnedMeasurements.map(({label, a, b}) => ({label, a, b})),
    });
    prog.value = 15;

    setOk('Uploading 3D model (' + api.fmtBytes(packed.bytes.byteLength) + ')…');
    await api.uploadModel(ticket.id, packed.bytes, frac => { prog.value = 15 + Math.round(frac * 65); });

    // Capture fresh thumbnail if we don't have one yet
    if (!state.thumbBlob && state.viewport) {
      try { state.thumbBlob = await state.viewport.captureThumbnail(); } catch {}
    }
    if (state.thumbBlob) {
      setOk('Saving 3D preview thumbnail…');
      try { await api.uploadThumb(ticket.id, state.thumbBlob, ticket.editKey); } catch {}
    }
    prog.value = 85;

    for (let i = 0; i < state.photos.length; i++) {
      setOk(`Uploading reference photo ${i + 1} of ${state.photos.length}…`);
      const p = state.photos[i];
      await api.uploadPhoto(ticket.id, p.blob, {caption: p.caption, width: p.width, height: p.height}, ticket.editKey);
      prog.value = 85 + Math.round(((i + 1) / state.photos.length) * 15);
    }

    prog.value = 100;
    setOk('Published! Opening your 3D LiDAR scan…');
    const qs = new URLSearchParams({id: ticket.id});
    if (query.get('api')) qs.set('api', query.get('api'));
    location.href = 'scan.html?' + qs;
  } catch (err) {
    setErr(err.message);
    submit.disabled = false;
    prog.hidden = true;
  }
};

setUploadKind(state.uploadKind);
setTab(state.tab);
renderDemos();
renderBuiltins();
loadData();
