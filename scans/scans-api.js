// Shared client helpers for community LiDAR scans, street spots, mapper credits, and unit formatting.
window.MobLidarScans = (() => {
  'use strict';
  const PROD_BASE = 'https://orono-crown-submissions.submission-worker.workers.dev';
  const BY_KEY = 'mob:g3d:by';
  const UNITS_KEY = 'mob:lidar:units';
  const FLAGGED_KEY = 'mob:lidar:flagged';
  const EDIT_PREFIX = 'mob:lidar:edit:';
  const DEV_API_KEY = 'mob:lidar:dev-api';

  const isLocalHost = ['localhost', '127.0.0.1'].includes(location.hostname);
  function resolveBase() {
    if (isLocalHost) {
      const qApi = new URLSearchParams(location.search).get('api');
      if (qApi && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(qApi)) {
        try { sessionStorage.setItem(DEV_API_KEY, qApi); } catch {}
        return qApi;
      }
      try {
        const saved = sessionStorage.getItem(DEV_API_KEY);
        if (saved && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(saved)) return saved;
      } catch {}
    }
    return PROD_BASE;
  }

  const base = resolveBase();
  const endpoint = base + '/scans';
  const crownsEndpoint = base + '/crowns';

  const store = {
    get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
    drop(key) { try { localStorage.removeItem(key); } catch {} },
  };

  // Synthetic example scans clearly labeled FAKE DEMO SCAN so visitors can test 3D measurements & side-by-side comparison right away.
  const DEMO_SCANS = [
    {
      id: 'demo:plaza', demo: true, builtin: true, kind: 'park', park: '',
      name: 'FAKE DEMO SCAN · Concrete Plaza', town: 'Synthetic demo park scan (not a real location)',
      mapper: 'FAKE DEMO SCAN', device: 'Synthetic example mesh (GLB)',
      notes: 'FAKE DEMO SCAN — synthetic skate plaza with a 1′ 0″ manual pad and a 1′ 9½″ concrete ledge so you can test the 3D tape measure and 1:1 side-by-side comparison.',
      modelUrl: 'scans/demo/demo-plaza.glb', thumbUrl: 'scans/demo/demo-plaza-thumb.webp',
      format: 'glb', encoding: 'identity', size: 2824,
      bounds: {w: 8.0, d: 5.0, h: 0.63},
      transform: {scale: 1, rotX: 0, rotY: 0, rotZ: 0},
      measurements: [
        {label: 'Demo ledge length', a: [0.0, 0.63, -1.25], b: [4.0, 0.63, -1.25], dist: 4.0, horiz: 4.0, vert: 0},
        {label: 'Demo ledge height', a: [4.0, 0.08, -0.9], b: [4.0, 0.63, -0.9], dist: 0.55, horiz: 0, vert: 0.55},
        {label: 'Demo manual pad height', a: [-3.0, 0.08, 0.6], b: [-3.0, 0.38, 0.6], dist: 0.30, horiz: 0, vert: 0.30},
      ],
      photos: [], photoCount: 0,
    },
    {
      id: 'demo:7stair', demo: true, builtin: true, kind: 'street', park: '',
      name: 'FAKE DEMO SCAN · 7-Stair Street Spot', town: 'Synthetic demo street spot (not a real location)',
      mapper: 'FAKE DEMO SCAN', device: 'Synthetic example mesh (PLY)',
      notes: 'FAKE DEMO SCAN — synthetic 7-stair set and side hubba so you can test 3D rise/run/angle measurements and 1:1 scale comparison against skateparks.',
      modelUrl: 'scans/demo/demo-7stair.ply', thumbUrl: 'scans/demo/demo-7stair-thumb.webp',
      format: 'ply', encoding: 'identity', size: 7274,
      bounds: {w: 3.5, d: 2.5, h: 1.65},
      transform: {scale: 1, rotX: 0, rotY: 0, rotZ: 0},
      measurements: [
        {label: 'Demo 7-stair drop', a: [-0.25, 1.40, -1.08], b: [-0.25, 0.0, 1.13], dist: 2.616, horiz: 2.21, vert: 1.40},
        {label: 'Demo hubba height', a: [1.5, 0.0, 1.25], b: [1.5, 1.65, 1.25], dist: 1.65, horiz: 0, vert: 1.65},
      ],
      photos: [], photoCount: 0,
    },
  ];

  // Built-in hand-surveyed 3D parks available as 1:1 scale comparison targets.
  const BUILT_IN = [
    {
      id: 'builtin:orono', builtin: true, kind: 'park', park: 'orono',
      name: 'Orono Park Skate Park', town: 'Elk River, Minnesota',
      mapper: 'Make or Bail · Surveyed 3D', device: 'Built-in 3D park model',
      notes: 'Hand-built metric 3D model of Orono Park Skate Park.',
      modelUrl: 'orono-assets/park-base.glb.gz', thumbUrl: 'orono-assets/preview-wide.webp',
      pageUrl: 'orono.html', format: 'glb', encoding: 'gzip',
      transform: {scale: 1, rotX: 0, rotY: 0, rotZ: 0}, measurements: [], photos: [],
    },
    {
      id: 'builtin:st-cloud', builtin: true, kind: 'park', park: 'st-cloud',
      name: 'Heritage Park Skate Plaza', town: 'St. Cloud, Minnesota',
      mapper: 'Make or Bail · Surveyed 3D', device: 'Built-in 3D park model',
      notes: 'Hand-built metric 3D model of Heritage Park Skate Plaza in St. Cloud.',
      modelUrl: 'st-cloud/scene/park.glb.gz', thumbUrl: 'st-cloud/preview-wide.webp',
      pageUrl: 'st-cloud.html', format: 'glb', encoding: 'gzip',
      transform: {scale: 1, rotX: 0, rotY: 0, rotZ: 0}, measurements: [], photos: [],
    },
    {
      id: 'builtin:third-lair', builtin: true, kind: 'park', park: 'golden-valley-3rd-lair-skatepark-skateshop',
      name: '3rd Lair Skatepark', town: 'Golden Valley, Minnesota',
      mapper: 'Make or Bail · Surveyed 3D', device: 'Built-in 3D park model',
      notes: 'Hand-built metric 3D model of 3rd Lair Skatepark (street, bowls, mini, yard).',
      modelUrl: 'third-lair/terrain-mobile.glb.gz', thumbUrl: 'third-lair/preview-wide.webp',
      pageUrl: 'third-lair/', format: 'glb', encoding: 'gzip',
      transform: {scale: 1, rotX: 0, rotY: 0, rotZ: 0}, measurements: [], photos: [],
    },
  ];

  // ---------- measurement formatting ----------
  function getUnits() {
    const saved = store.get(UNITS_KEY, null);
    if (saved === 'm' || saved === 'ft') return saved;
    const lang = (navigator.language || '').toLowerCase();
    return lang.startsWith('en-us') ? 'ft' : 'm';
  }
  function setUnits(u) { store.set(UNITS_KEY, u === 'm' ? 'm' : 'ft'); }

  function fmtFeet(m) {
    if (!Number.isFinite(m)) return '—';
    const sign = m < -0.006 ? '−' : '';
    const totalHalfIn = Math.round((Math.abs(m) / 0.0254) * 2);
    const wholeIn = Math.floor(totalHalfIn / 2);
    const half = totalHalfIn % 2 === 1;
    const ft = Math.floor(wholeIn / 12);
    const inch = wholeIn % 12;
    if (ft === 0) return sign + inch + (half ? '½' : '') + '″';
    if (ft >= 10) {
      const roundedIn = Math.round(Math.abs(m) / 0.0254);
      return sign + Math.floor(roundedIn / 12) + '′ ' + (roundedIn % 12) + '″';
    }
    return sign + ft + '′ ' + inch + (half ? '½' : '') + '″';
  }

  function fmtMetres(m) {
    if (!Number.isFinite(m)) return '—';
    const abs = Math.abs(m);
    if (abs < 1) return (m < 0 ? '−' : '') + Math.round(abs * 100) + ' cm';
    return m.toFixed(abs < 10 ? 2 : 1) + ' m';
  }

  function fmtDist(m, units = getUnits(), both = true) {
    if (!Number.isFinite(m)) return '—';
    const a = units === 'm' ? fmtMetres(m) : fmtFeet(m);
    if (!both) return a;
    const b = units === 'm' ? fmtFeet(m) : fmtMetres(m);
    return `${a} (${b})`;
  }

  function fmtBounds(bounds, units = getUnits()) {
    if (!bounds || !Number.isFinite(bounds.w)) return '';
    if (units === 'm') {
      return `${bounds.w.toFixed(1)} × ${bounds.d.toFixed(1)} × ${bounds.h.toFixed(1)} m`;
    }
    return `${fmtFeet(bounds.w)} × ${fmtFeet(bounds.d)} × ${fmtFeet(bounds.h)}`;
  }

  function fmtBytes(n) {
    if (!Number.isFinite(n)) return '';
    if (n < 1e6) return Math.round(n / 1000) + ' KB';
    return (n / 1e6).toFixed(1) + ' MB';
  }

  function fmtDate(ms) {
    if (!ms) return '';
    return new Date(ms).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
  }

  // ---------- URLs & ownership ----------
  const modelUrl = id => endpoint + '/model/' + encodeURIComponent(id);
  const thumbUrl = id => endpoint + '/thumb/' + encodeURIComponent(id);
  const photoUrl = (scanId, photoId) => endpoint + '/photo/' + encodeURIComponent(scanId) + '/' + encodeURIComponent(photoId);
  const editKeyOf = id => store.get(EDIT_PREFIX + id, '');
  const saveEditKey = (id, key) => { if (key) store.set(EDIT_PREFIX + id, key); };
  const dropEditKey = id => store.drop(EDIT_PREFIX + id);
  const canEdit = id => !!editKeyOf(id);
  const mapperName = () => store.get(BY_KEY, '') || '';
  const saveMapperName = name => store.set(BY_KEY, (name || '').trim());
  const flaggedSet = () => new Set(store.get(FLAGGED_KEY, []));
  const markFlagged = id => store.set(FLAGGED_KEY, [...flaggedSet(), id].slice(-500));

  // ---------- API ----------
  async function requestJSON(path, options = {}) {
    let res;
    try { res = await fetch(endpoint + path, {credentials: 'omit', cache: 'no-store', ...options}); }
    catch { throw Error('Could not reach the LiDAR scan service. Check your connection and try again.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(data.message || 'The LiDAR scan service is unavailable right now.');
    return data;
  }

  async function summary() {
    try {
      const res = await fetch(endpoint + '/summary', {credentials: 'omit', cache: 'no-store'});
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }

  async function list(params = {}) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
    const suffix = qs.toString() ? '?' + qs : '';
    return (await requestJSON(suffix)).scans || [];
  }

  async function mappers() {
    return requestJSON('/mappers');
  }

  async function get(id) {
    const built = DEMO_SCANS.find(b => b.id === id) || BUILT_IN.find(b => b.id === id);
    if (built) return built;
    return (await requestJSON('/item/' + encodeURIComponent(id))).scan;
  }

  async function reserve(meta) {
    const data = await requestJSON('/tickets', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(meta),
    });
    if (data.editKey) saveEditKey(data.id, data.editKey);
    return data;
  }

  function uploadModel(id, bytes, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', endpoint + '/upload/' + encodeURIComponent(id));
      xhr.responseType = 'json';
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = e => {
          if (e.lengthComputable) onProgress(e.loaded / e.total, e.loaded, e.total);
        };
      }
      xhr.onload = () => {
        const body = xhr.response || {};
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(Error(body.message || 'Upload failed (' + xhr.status + ').'));
      };
      xhr.onerror = () => reject(Error('Upload interrupted. Check your connection and try again.'));
      xhr.send(bytes);
    });
  }

  async function uploadThumb(id, blob, editKey = editKeyOf(id)) {
    const res = await fetch(endpoint + '/thumb/' + encodeURIComponent(id), {
      method: 'PUT', credentials: 'omit', headers: {'X-Edit-Key': editKey}, body: blob,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw Error(body.message || 'Could not save preview thumbnail.');
    }
    return res.json();
  }

  async function uploadPhoto(id, blob, {caption = '', width = 0, height = 0} = {}, editKey = editKeyOf(id)) {
    const headers = {'X-Edit-Key': editKey};
    if (caption) headers['X-Photo-Caption'] = encodeURIComponent(caption.trim().slice(0, 100));
    if (width) headers['X-Photo-Width'] = String(Math.round(width));
    if (height) headers['X-Photo-Height'] = String(Math.round(height));
    const res = await fetch(endpoint + '/photos/' + encodeURIComponent(id), {
      method: 'POST', credentials: 'omit', headers, body: blob,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(body.message || 'Could not upload reference photo.');
    return body.photo;
  }

  async function edit(id, changes) {
    const editKey = editKeyOf(id);
    const data = await requestJSON('/edit', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id, editKey, ...changes}),
    });
    if (changes.action === 'delete') dropEditKey(id);
    return data;
  }

  async function flag(id, reason) {
    const data = await requestJSON('/flag', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id, reason}),
    });
    markFlagged(id);
    return data;
  }

  // ---------- client-side compression & photo optimization ----------
  async function gzipIfSmaller(uint8) {
    if (typeof CompressionStream === 'undefined') return {bytes: uint8, encoding: 'identity'};
    try {
      const stream = new Blob([uint8]).stream().pipeThrough(new CompressionStream('gzip'));
      const gz = new Uint8Array(await new Response(stream).arrayBuffer());
      if (gz.byteLength > 0 && gz.byteLength < uint8.byteLength * 0.92) {
        return {bytes: gz, encoding: 'gzip'};
      }
    } catch {}
    return {bytes: uint8, encoding: 'identity'};
  }

  async function optimizeImage(file, maxDim = 1600, quality = 0.84) {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height, 1));
    const width = Math.max(1, Math.round(bmp.width * scale));
    const height = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
    bmp.close?.();
    const toBlob = type => new Promise(res => canvas.toBlob(res, type, quality));
    let blob = await toBlob('image/webp');
    if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg');
    if (!blob) throw Error('Could not encode image.');
    return {blob, width, height, url: URL.createObjectURL(blob)};
  }

  return {
    base, endpoint, crownsEndpoint, DEMO_SCANS, BUILT_IN,
    getUnits, setUnits, fmtFeet, fmtMetres, fmtDist, fmtBounds, fmtBytes, fmtDate,
    modelUrl, thumbUrl, photoUrl, editKeyOf, saveEditKey, dropEditKey, canEdit,
    mapperName, saveMapperName, flaggedSet, markFlagged,
    summary, list, mappers, get, reserve, uploadModel, uploadThumb, uploadPhoto, edit, flag,
    gzipIfSmaller, optimizeImage,
  };
})();
