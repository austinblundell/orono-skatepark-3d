import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function loadParkQuality() {
  const ctx = {
    window: {},
    URLSearchParams,
    performance: { now: () => 0 },
  };
  runInNewContext(
    readFileSync(new URL('../crowns/park-quality.js', import.meta.url), 'utf8'),
    ctx,
  );
  return ctx.window.ParkQuality;
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('detects device tiers across phones, tablets, weak laptops, and strong desktops', () => {
  const PQ = loadParkQuality();

  // Older iPhone SE (2x, 375x667) -> low, but antialias stays on
  const se = PQ.detect({
    env: {
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
      platform: 'iPhone', maxTouchPoints: 5, deviceMemory: null, cores: 4,
      saveData: false, dpr: 2, screenWidth: 375, screenHeight: 667,
      coarse: true, narrow: true, reducedMotion: false, search: '',
    },
    glInfo: { gpu: 'Apple GPU', maxTextureSize: 8192 },
  });
  assert.equal(se.tier, 'low');
  assert.equal(se.antialias, true);
  assert.equal(se.postProcess, false);

  // Standard iPhone 13 retains antialiasing and finishes with baked shadows.
  const ip13 = PQ.detect({
    env: {
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
      platform: 'iPhone', maxTouchPoints: 5, deviceMemory: null, cores: 6,
      saveData: false, dpr: 3, screenWidth: 390, screenHeight: 844,
      coarse: true, narrow: true, reducedMotion: false, search: '',
    },
    glInfo: { gpu: 'Apple GPU', maxTextureSize: 16384 },
  });
  assert.equal(ip13.tier, 'mid');
  assert.equal(ip13.antialias, true);
  assert.equal(ip13.fullFinishes, true);
  assert.equal(ip13.shadows, false);
  assert.equal(ip13.spinCrowns, true);
  assert.equal(ip13.pixelRatio, 1.55);

  // High tier still runs inside the iPhone memory budget.
  const ip16p = PQ.detect({
    env: {
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
      platform: 'iPhone', maxTouchPoints: 5, deviceMemory: null, cores: 6,
      saveData: false, dpr: 3, screenWidth: 402, screenHeight: 874,
      coarse: true, narrow: true, reducedMotion: false, search: '',
    },
    glInfo: { gpu: 'Apple GPU', maxTextureSize: 16384 },
  });
  assert.equal(ip16p.tier, 'high');
  assert.equal(ip16p.antialias, true);
  assert.equal(ip16p.fullFinishes, true);
  assert.equal(ip16p.secondaryKtx, false);
  assert.equal(ip16p.postProcess, false); // still respects iOS Safari HalfFloat VRAM limit
  assert.equal(ip16p.mobileAssets, true);
  assert.equal(ip16p.maxPixelRatio, 1.65);

  // Weak 4 GB integrated laptop -> mid (doesn't choke on desktop ultra!)
  const chromebook = PQ.detect({
    env: {
      ua: 'Mozilla/5.0 (X11; CrOS x86_64) AppleWebKit/537.36 Chrome/130',
      platform: 'Linux x86_64', maxTouchPoints: 0, deviceMemory: 4, cores: 4,
      saveData: false, dpr: 1.5, screenWidth: 1366, screenHeight: 768,
      coarse: false, narrow: false, reducedMotion: false, search: '',
    },
    glInfo: { gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620)', maxTextureSize: 16384 },
  });
  assert.equal(chromebook.tier, 'mid');
  assert.equal(chromebook.postProcess, false);

  // Apple Silicon Mac desktop -> ultra (100% original desktop fidelity)
  const mac = PQ.detect({
    env: {
      ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      platform: 'MacIntel', maxTouchPoints: 0, deviceMemory: null, cores: 10,
      saveData: false, dpr: 2, screenWidth: 1728, screenHeight: 1117,
      coarse: false, narrow: false, reducedMotion: false, search: '',
    },
    glInfo: { gpu: 'Apple GPU', maxTextureSize: 16384 },
  });
  assert.equal(mac.tier, 'ultra');
  assert.equal(mac.postProcess, true);
  assert.equal(mac.mobileAssets, false);
  assert.equal(mac.oronoCaptureLight, true);
  assert.equal(mac.secondaryKtx, true);
  assert.equal(mac.ktxWorkers, 2);
  assert.equal(mac.wetMirrors, true);
  assert.equal(mac.shadowMapSize, 2048);
  assert.equal(mac.lairMaxGlbTex, 1536);
});

const phone = { ua: 'iPhone', platform: 'iPhone', cores: 6, maxTouchPoints: 5,
  dpr: 3, screenWidth: 430, screenHeight: 932 };

test('iOS survey budgets cover both parks, iPad desktop UA, rotation and explicit ultra', () => {
  const pq = loadParkQuality();
  for (const parkId of ['/parks/st-cloud.html', '/third-lair/', '/parks/third-lair/index.html']) {
    for (const env of [phone, { ...phone, screenWidth: 932, screenHeight: 430 },
      { ...phone, ua: 'Macintosh', platform: 'MacIntel', screenWidth: 1024, screenHeight: 1366 },
      { ...phone, search: '?quality=ultra' }]) {
      const q = pq.detect({ parkId, env });
      assert.equal(q.tier, 'high');
      assert.equal(q.antialias, true);
      assert.ok(q.pixelRatio <= 1.65 && q.pixelRatio === q.maxPixelRatio);
      assert.equal(q.ktxWorkers, 1);
      assert.equal(q.secondaryKtx, false);
      assert.equal(q.shadows, false);
      assert.equal(q.wetMirrors, false);
      assert.equal(q.postProcess, false);
      assert.equal(q.fullFinishes, true);
      assert.equal(q.mobileAssets, true);
      assert.ok(q.maxKtx <= 1024 && q.maxAtlas <= 1536 && q.lairMaxGlbTex <= 768);
    }
    const storage = makeStorage();
    pq.recordCrash(parkId, storage);
    const retry = pq.detect({ parkId, storage, env: { ...phone, search: '?quality=high' } });
    assert.equal(retry.tier, 'mid');
    assert.equal(retry.fullFinishes, false);
    assert.equal(retry.lairMaxGlbTex, 512);
    assert.equal(retry.maxAtlas, 1024);
    assert.equal(retry.antialias, true);
    assert.equal(retry.pixelRatio, 1.5);
  }
});

function previewFixture({ local = makeStorage(), session = makeStorage() } = {}) {
  const path = '/parks/st-cloud.html', key = 'mob:starting3d:' + path;
  const listeners = {}, buttons = [], timers = [];
  const element = () => ({ style: {}, append() {}, remove() {}, querySelector() {} });
  const root = { ...element(), parentElement: element(), after(b) { buttons.push(b); } };
  const window = {
    addEventListener(name, fn) { listeners[name] = fn; },
    get localStorage() { if (!local) throw Error('blocked'); return local; },
    get sessionStorage() { if (!session) throw Error('blocked'); return session; },
  };
  const ctx = {
    window, location: { pathname: path }, navigator: { userAgent: 'iPhone' },
    document: { createElement: element, getElementById: element, head: element() },
    URLSearchParams, performance: { getEntriesByType: () => [] },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    ResizeObserver: class { observe() {} disconnect() {} },
    setTimeout: fn => timers.push(fn), requestAnimationFrame() {},
  };
  for (const script of ['park-quality', 'instant-preview']) {
    runInNewContext(readFileSync(new URL(`../crowns/${script}.js`, import.meta.url), 'utf8'), ctx);
  }
  const preview = window.MobInstantPreview.mount(root, {});
  return { preview, key, local, session, buttons, listeners, timers,
    quality: () => window.ParkQuality.detect({ env: phone, parkId: path }) };
}

test('a lost session still stops before WebGL and steps down before an explicit retry', async () => {
  const first = previewFixture();
  await first.preview.before3D();
  assert.equal(first.buttons.length, 0);
  assert.ok(first.local.getItem(first.key));
  assert.ok(first.session.getItem(first.key));
  const next = previewFixture({ local: first.local, session: null });
  let started = false;
  const retry = next.preview.before3D().then(() => { started = true; });
  await Promise.resolve();
  assert.equal(started, false);
  assert.equal(next.buttons.length, 1);
  assert.equal(next.quality().tier, 'mid');
  next.buttons[0].onclick();
  await retry;
  assert.equal(started, true);
  next.listeners.pagehide();
  assert.equal(first.local.getItem(first.key), null);
  next.listeners.pageshow({ persisted: true });
  assert.ok(first.local.getItem(first.key));
  next.preview.dismiss();
  next.timers[0]();
  assert.equal(first.local.getItem(first.key), null);
});

test('stale attempts expire, cleanup respects other tabs and storage failures retain the retry budget', async () => {
  const f = previewFixture();
  f.local.setItem(f.key, Date.now() - 95000);
  await f.preview.before3D();
  assert.equal(f.buttons.length, 0);
  f.local.setItem(f.key, 'other-tab');
  f.listeners.pagehide();
  assert.equal(f.session.getItem(f.key), null);
  assert.equal(f.local.getItem(f.key), 'other-tab');

  const blocked = previewFixture({ local: null });
  blocked.session.setItem(blocked.key, Date.now());
  const attempt = blocked.preview.before3D();
  blocked.buttons[0].onclick();
  await attempt;
  assert.equal(blocked.quality().tier, 'mid');
  assert.equal(blocked.quality().fullFinishes, false);
});

test('WebKit uses independent canvas sources and never closes a borrowed glTF image', async () => {
  let closed = 0, bitmaps = 0;
  const canvas = () => {
    const c = { getContext: () => ({ drawImage(source) { c.source = source; } }) };
    return c;
  };
  const ctx = {
    window: {}, URLSearchParams, navigator: { userAgent: 'iPhone' },
    document: { createElement: canvas },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    Image: class { width = 1024; height = 512; async decode() {} },
    createImageBitmap() { bitmaps++; throw Error('unexpected ImageBitmap'); },
  };
  runInNewContext(readFileSync(new URL('../crowns/park-quality.js', import.meta.url), 'utf8'), ctx);
  const pq = ctx.window.ParkQuality;
  const borrowed = { width: 1024, height: 512, close() { closed++; } };
  const tex = { image: borrowed, dispose() {} };
  const [one, two] = await Promise.all([pq.decodeImage({}, 512), pq.downscaleImage(borrowed, 256)]);
  assert.notEqual(one, two);
  assert.equal(one.width, 512);
  assert.equal(two.width, 256);
  assert.equal(two.source, borrowed);
  assert.equal(await pq.capTexture(tex, 128), true);
  assert.equal(tex.image.height, 64);
  assert.equal(tex.needsUpdate, true);
  assert.equal(closed, 0);
  assert.equal(bitmaps, 0);
});

test('crash step-down lowers tier on retry and ?quality= overrides cleanly', () => {
  const PQ = loadParkQuality();
  const storage = makeStorage();
  const env = {
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
    platform: 'iPhone', maxTouchPoints: 5, deviceMemory: null, cores: 6,
    saveData: false, dpr: 3, screenWidth: 430, screenHeight: 932,
    coarse: true, narrow: true, reducedMotion: false, search: '',
  };
  assert.equal(PQ.detect({ parkId: '/orono.html', env, storage }).tier, 'high');
  PQ.recordCrash('/orono.html', storage);
  assert.equal(PQ.detect({ parkId: '/orono.html', env, storage }).tier, 'mid');
  PQ.recordCrash('/orono.html', storage);
  assert.equal(PQ.detect({ parkId: '/orono.html', env, storage }).tier, 'low');

  // Explicit URL override bypasses crash step-down
  const forced = PQ.detect({ parkId: '/orono.html', env: { ...env, search: '?quality=high' }, storage });
  assert.equal(forced.tier, 'high');
  assert.equal(forced.forced, true);
});

test('live governor climbs resolution when fast and steps down then drops post-process when slow', () => {
  let fakeNow = 0;
  const ctx = {
    window: {},
    URLSearchParams,
    performance: { now: () => fakeNow },
  };
  runInNewContext(
    readFileSync(new URL('../crowns/park-quality.js', import.meta.url), 'utf8'),
    ctx,
  );
  const PQ = ctx.window.ParkQuality;

  let appliedPR = 1.65;
  let droppedPost = false;
  const renderer = { setPixelRatio: (v) => { appliedPR = v; } };
  const profile = { pixelRatio: 1.65, minPixelRatio: 1.3, maxPixelRatio: 1.9, postProcess: true };
  const gov = PQ.createGovernor({
    renderer,
    profile,
    onDropPostProcess: () => { droppedPost = true; },
  });

  // Warmup (3 frames) + 8 fast interactive frames (5 ms each) after 1.7s -> climbs PR
  for (let i = 0; i < 12; i++) {
    fakeNow += 200;
    gov.beginFrame();
    fakeNow += 5;
    gov.endFrame(true);
  }
  assert.ok(appliedPR > 1.65, `expected pixelRatio to climb above 1.65, got ${appliedPR}`);

  // Now simulate slow frames (48 ms each) -> steps down PR, then drops post-processing
  for (let round = 0; round < 6; round++) {
    fakeNow += 1500;
    for (let i = 0; i < 6; i++) {
      gov.beginFrame();
      fakeNow += 48;
      gov.endFrame(true);
    }
  }
  assert.equal(appliedPR, 1.3);
  assert.equal(droppedPost, true);
});
