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

  // Standard iPhone 13 (3x, 390x844) -> mid with full finishes, crisp antialias, shadows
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
  assert.equal(ip13.shadows, true);
  assert.equal(ip13.spinCrowns, true);
  assert.ok(ip13.pixelRatio >= 1.6);

  // Flagship iPhone 16 Pro (3x, 402x874) -> high phone with secondary KTX, MSAA, 1.85+ PR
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
  assert.equal(ip16p.secondaryKtx, true);
  assert.equal(ip16p.postProcess, false); // still respects iOS Safari HalfFloat VRAM limit
  assert.equal(ip16p.mobileAssets, true);
  assert.ok(ip16p.maxPixelRatio >= 2.0);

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
