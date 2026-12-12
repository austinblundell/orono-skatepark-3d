// Adaptive device capability tiering, memory-safe texture capping, crash step-down,
// and live frame-time resolution scaling shared across Orono, St. Cloud, and 3rd Lair.
window.ParkQuality = (() => {
  'use strict';

  const TIERS = ['low', 'mid', 'high', 'ultra'];
  const STEPDOWN_KEY = 'mob:quality-stepdown:v1';
  const STEPDOWN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  const SOFTWARE_GPU = /swiftshader|llvmpipe|software|microsoft basic|subzero|mesa offscreen/i;
  const WEAK_GPU = /mali-4|mali-t|adreno.*(?:3\d\d|4\d\d|50\d|51\d|610)|powervr|intel.*hd graphics (?:2|3|4|5)\d\d\d|geforce (?:6|7|8|9)\d\d\b|\bgt [1-7]\d\d\b/i;
  const MID_GPU = /intel.*(?:uhd|hd graphics 6|iris plus 6)|mali-g(?:5|6|7[1-6])\b|adreno.*(?:5[34]\d|6[1-4]\d)/i;
  const STRONG_GPU = /nvidia|geforce (?:rtx|gtx)|radeon (?:rx|pro)|apple m[1-9]|apple.*(?:pro|max|ultra)|intel.*arc\b|adreno.*(?:7[3-9]\d|8\d\d)|immortalis|mali-g7[12]\d|xclipse/i;

  function readStepDowns(parkId, storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return 0;
    try {
      const raw = store.getItem(STEPDOWN_KEY);
      if (!raw) return 0;
      const map = JSON.parse(raw);
      const entry = map && (map[parkId] || map['*']);
      if (!entry || !entry.steps) return 0;
      if (Date.now() - (entry.at || 0) > STEPDOWN_TTL_MS) return 0;
      return Math.min(2, Math.max(0, Number(entry.steps) || 0));
    } catch {
      return 0;
    }
  }

  function recordCrash(parkId = '*', storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return;
    try {
      const raw = store.getItem(STEPDOWN_KEY);
      const map = raw ? JSON.parse(raw) : {};
      const prev = map[parkId] && (Date.now() - (map[parkId].at || 0) <= STEPDOWN_TTL_MS)
        ? (Number(map[parkId].steps) || 0) : 0;
      map[parkId] = { steps: Math.min(2, prev + 1), at: Date.now() };
      store.setItem(STEPDOWN_KEY, JSON.stringify(map));
    } catch {}
  }

  function clearCrash(parkId = '*', storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return;
    try {
      const raw = store.getItem(STEPDOWN_KEY);
      if (!raw) return;
      const map = JSON.parse(raw);
      if (map && Object.prototype.hasOwnProperty.call(map, parkId)) {
        delete map[parkId];
        store.setItem(STEPDOWN_KEY, JSON.stringify(map));
      }
    } catch {}
  }

  function probeGl(gl) {
    if (!gl) return { gpu: '', maxTextureSize: 0 };
    let gpu = '';
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : String(gl.getParameter(gl.RENDERER) || '');
    } catch {}
    let maxTextureSize = 0;
    try {
      maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    } catch {}
    return { gpu, maxTextureSize };
  }

  function readBrowserEnv() {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const scr = typeof screen !== 'undefined' ? screen : { width: 1280, height: 800 };
    const mm = typeof matchMedia === 'function' ? matchMedia : () => ({ matches: false });
    const search = typeof location !== 'undefined' ? location.search : '';
    return {
      ua: String(nav.userAgent || ''),
      platform: String(nav.platform || ''),
      maxTouchPoints: Number(nav.maxTouchPoints) || 0,
      deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
      cores: Number(nav.hardwareConcurrency) || 4,
      saveData: Boolean(nav.connection && nav.connection.saveData),
      dpr: (typeof window !== 'undefined' && Number(window.devicePixelRatio)) || 1,
      screenWidth: Number(scr.width) || 1280,
      screenHeight: Number(scr.height) || 800,
      coarse: Boolean(mm('(pointer: coarse)').matches),
      narrow: Boolean(mm('(max-width: 820px)').matches),
      reducedMotion: Boolean(mm('(prefers-reduced-motion: reduce)').matches),
      search,
    };
  }

  function buildProfile(rank, ctx) {
    const tier = TIERS[rank];
    const { isPhone, isTablet, isMobile, isIOS, dpr, reducedMotion, saveData, gpu, forced, stepDowns, softwareGpu, cores } = ctx;
    const cap = (v) => Math.round(Math.min(dpr, v) * 100) / 100;

    if (rank === 0) {
      return {
        tier, rank, isPhone, isTablet, isMobile, isIOS, reducedMotion, saveData, gpu, forced, stepDowns,
        antialias: !softwareGpu,
        powerPreference: isPhone ? 'default' : 'high-performance',
        pixelRatio: cap(1.4),
        minPixelRatio: Math.min(dpr, 1.15),
        maxPixelRatio: cap(1.6),
        anisotropy: 2,
        maxTex: 1024,
        shadows: false,
        shadowMapSize: 1024,
        oronoShadowSize: 512,
        postProcess: false,
        mobileAssets: true,
        fullFinishes: false,
        secondaryKtx: false,
        wetMirrors: false,
        spinCrowns: false,
        skyTier: 'low',
        oronoTexMode: 'minimal',
        oronoLandscape: 'low',
        oronoCaptureLight: false,
        lairMaxGlbTex: 512,
        ktxWorkers: 1,
        texConcurrency: 1,
        bvhSliceMs: 5,
        bvhGapMs: 24,
      };
    }

    if (rank === 1) {
      return {
        tier, rank, isPhone, isTablet, isMobile, isIOS, reducedMotion, saveData, gpu, forced, stepDowns,
        antialias: true,
        powerPreference: isPhone ? 'default' : 'high-performance',
        pixelRatio: cap(1.65),
        minPixelRatio: Math.min(dpr, 1.3),
        maxPixelRatio: cap(isPhone ? 1.9 : 1.85),
        anisotropy: 4,
        maxTex: 1536,
        shadows: true,
        shadowMapSize: 1024,
        oronoShadowSize: 1024,
        postProcess: false,
        mobileAssets: true,
        fullFinishes: true,
        secondaryKtx: false,
        wetMirrors: false,
        spinCrowns: !reducedMotion,
        skyTier: 'med',
        oronoTexMode: 'all-512',
        oronoLandscape: 'mid',
        oronoCaptureLight: false,
        lairMaxGlbTex: 1024,
        ktxWorkers: cores > 4 ? 2 : 1,
        texConcurrency: 1,
        bvhSliceMs: 6,
        bvhGapMs: 20,
      };
    }

    if (rank === 2) {
      return {
        tier, rank, isPhone, isTablet, isMobile, isIOS, reducedMotion, saveData, gpu, forced, stepDowns,
        antialias: true,
        powerPreference: isPhone ? 'default' : 'high-performance',
        pixelRatio: cap(isPhone ? 1.85 : 2.0),
        minPixelRatio: Math.min(dpr, 1.45),
        maxPixelRatio: cap(isPhone ? 2.15 : 2.0),
        anisotropy: 8,
        maxTex: 2048,
        shadows: true,
        shadowMapSize: isPhone ? 1024 : 2048,
        oronoShadowSize: isPhone ? 1024 : 2048,
        // Skip HalfFloat MSAA post-process targets on iOS/iPadOS Safari to protect WebKit memory limits.
        postProcess: !isIOS && !isPhone,
        mobileAssets: isPhone,
        fullFinishes: true,
        secondaryKtx: true,
        wetMirrors: !isPhone,
        spinCrowns: !reducedMotion,
        skyTier: isPhone ? 'med' : 'hi',
        oronoTexMode: isPhone ? 'all-1024' : 'all-2048',
        oronoLandscape: isPhone ? 'mid' : 'high',
        oronoCaptureLight: false,
        lairMaxGlbTex: isPhone ? 1024 : 1536,
        ktxWorkers: 2,
        texConcurrency: isPhone ? 2 : 3,
        bvhSliceMs: 8,
        bvhGapMs: 16,
      };
    }

    // rank === 3 ('ultra'): full original desktop fidelity
    return {
      tier, rank, isPhone, isTablet, isMobile, isIOS, reducedMotion, saveData, gpu, forced, stepDowns,
      antialias: true,
      powerPreference: 'high-performance',
      pixelRatio: cap(2.0),
      minPixelRatio: Math.min(dpr, 1.5),
      maxPixelRatio: cap(2.0),
      anisotropy: 16,
      maxTex: 4096,
      shadows: true,
      shadowMapSize: 2048,
      oronoShadowSize: 4096,
      postProcess: true,
      mobileAssets: false,
      fullFinishes: true,
      secondaryKtx: true,
      wetMirrors: true,
      spinCrowns: !reducedMotion,
      skyTier: 'ultra',
      oronoTexMode: 'full',
      oronoLandscape: 'ultra',
      oronoCaptureLight: true,
      lairMaxGlbTex: 1536,
      ktxWorkers: 2,
      texConcurrency: 4,
      bvhSliceMs: 10,
      bvhGapMs: 16,
    };
  }

  function detect(options = {}) {
    const parkId = options.parkId || '*';
    const env = Object.assign(readBrowserEnv(), options.env || {});
    const glInfo = options.glInfo || probeGl(options.gl);
    const gpu = glInfo.gpu || '';
    const maxTextureSize = glInfo.maxTextureSize || 0;

    const isIOS = /iPhone|iPad|iPod/i.test(env.ua) || (env.platform === 'MacIntel' && env.maxTouchPoints > 1);
    const isIPad = /iPad/i.test(env.ua) || (env.platform === 'MacIntel' && env.maxTouchPoints > 1);
    const minDim = Math.min(env.screenWidth, env.screenHeight);
    const maxDim = Math.max(env.screenWidth, env.screenHeight);
    const isPhone = !isIPad && (
      /iPhone|iPod|Android.*Mobile/i.test(env.ua) ||
      (env.coarse && minDim < 650) ||
      (env.narrow && env.coarse)
    );
    const isTablet = isIPad || (env.coarse && !isPhone);
    const isMobile = isPhone || isTablet;

    const softwareGpu = SOFTWARE_GPU.test(gpu);
    const weakGpu = WEAK_GPU.test(gpu);
    const midGpu = MID_GPU.test(gpu);
    const strongGpu = STRONG_GPU.test(gpu);

    const qs = new URLSearchParams(env.search || '');
    const explicit = (qs.get('quality') || qs.get('tier') || '').toLowerCase();
    const forcedIndex = TIERS.indexOf(explicit);

    let rank;
    let forced = false;
    let stepDowns = 0;

    if (forcedIndex !== -1) {
      rank = forcedIndex;
      forced = true;
    } else {
      if (softwareGpu || weakGpu || (maxTextureSize > 0 && maxTextureSize < 4096)) {
        rank = 0;
      } else if (isPhone) {
        if (isIOS) {
          // Distinguish older 2-3 GB iPhones (SE/8/7), standard 4-6 GB models (X-14),
          // and modern flagship 3x Pro/Plus models (14 Pro / 15 / 16 series, 6-8 GB RAM).
          if (maxDim <= 736 || (env.dpr < 3 && minDim <= 375 && maxDim < 800)) {
            rank = 0;
          } else if (env.dpr >= 3 && maxDim >= 852) {
            rank = 2;
          } else {
            rank = 1;
          }
        } else {
          if ((env.deviceMemory !== null && env.deviceMemory <= 3) || env.cores <= 4) {
            rank = 0;
          } else if (env.deviceMemory !== null && env.deviceMemory >= 8 && env.cores >= 8 && (strongGpu || !midGpu)) {
            rank = 2;
          } else if (midGpu && env.deviceMemory !== null && env.deviceMemory <= 4) {
            rank = 0;
          } else {
            rank = 1;
          }
        }
      } else if (isTablet) {
        if ((env.deviceMemory !== null && env.deviceMemory <= 3) || midGpu) {
          rank = 1;
        } else {
          rank = 2;
        }
      } else {
        // Desktop / laptop
        if ((env.deviceMemory !== null && env.deviceMemory <= 2) || env.cores <= 2) {
          rank = 0;
        } else if ((env.deviceMemory !== null && env.deviceMemory <= 4) || midGpu) {
          rank = 1;
        } else if (strongGpu || (env.cores >= 6 && (env.deviceMemory === null || env.deviceMemory >= 8))) {
          rank = 3;
        } else {
          rank = 2;
        }
      }

      if (env.saveData) rank = Math.max(0, rank - 1);
      stepDowns = readStepDowns(parkId, options.storage);
      rank = Math.max(0, rank - stepDowns);
    }

    const profile = buildProfile(rank, {
      isPhone, isTablet, isMobile, isIOS,
      dpr: env.dpr,
      reducedMotion: env.reducedMotion,
      saveData: env.saveData,
      gpu, forced, stepDowns, softwareGpu,
      cores: env.cores,
    });
    profile.parkId = parkId;
    if (typeof window !== 'undefined' && !options.env) {
      window.__parkQuality = profile;
    }
    return profile;
  }

  // Reused single scratch canvas so sequential texture downscales never stack memory.
  let scratchCanvas = null;
  function getScratch(w, h) {
    if (!scratchCanvas) scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = w;
    scratchCanvas.height = h;
    return scratchCanvas;
  }
  function releaseScratch() {
    if (scratchCanvas) {
      scratchCanvas.width = 1;
      scratchCanvas.height = 1;
    }
  }

  function sourceSize(img) {
    if (!img) return [0, 0];
    return [img.naturalWidth || img.width || 0, img.naturalHeight || img.height || 0];
  }

  async function downscaleImage(img, maxDim) {
    if (!img || !maxDim) return img;
    const [w, h] = sourceSize(img);
    const big = Math.max(w, h);
    if (!big || big <= maxDim) return img;
    const scale = maxDim / big;
    const nw = Math.max(1, Math.round(w * scale));
    const nh = Math.max(1, Math.round(h * scale));
    const canvas = getScratch(nw, nh);
    const ctx = canvas.getContext('2d');
    if (!ctx) return img;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, nw, nh);
    ctx.drawImage(img, 0, 0, nw, nh);
    try {
      if (typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(canvas);
        if (typeof img.close === 'function') img.close();
        releaseScratch();
        return bmp;
      }
    } catch {}
    // Fallback when createImageBitmap(canvas) is unavailable: copy into a dedicated right-sized canvas.
    const out = document.createElement('canvas');
    out.width = nw;
    out.height = nh;
    const outCtx = out.getContext('2d');
    if (outCtx) outCtx.drawImage(canvas, 0, 0);
    if (typeof img.close === 'function') img.close();
    releaseScratch();
    return out;
  }

  async function decodeImage(blob, maxDim) {
    let img = null;
    if (typeof createImageBitmap === 'function') {
      try { img = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
      catch {
        try { img = await createImageBitmap(blob); } catch {}
      }
    }
    if (!img) {
      const url = URL.createObjectURL(blob);
      try {
        const el = new Image();
        el.src = url;
        await el.decode();
        img = el;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (maxDim) return downscaleImage(img, maxDim);
    return img;
  }

  async function capTexture(tex, maxDim) {
    if (!tex || !tex.image || !maxDim) return false;
    const [w, h] = sourceSize(tex.image);
    if (Math.max(w, h) <= maxDim) return false;
    const resized = await downscaleImage(tex.image, maxDim);
    if (resized === tex.image) return false;
    tex.dispose();
    tex.image = resized;
    tex.needsUpdate = true;
    return true;
  }

  // Live render-time governor: climbs resolution smoothly when frames are fast,
  // and steps resolution (then post-processing) down if sustained frames stall.
  function createGovernor(opts) {
    const { renderer, profile, onResize, onDropPostProcess, onChange } = opts;
    let currentPR = profile.pixelRatio;
    let ceilingPR = profile.maxPixelRatio;
    const floorPR = Math.min(profile.minPixelRatio, currentPR);
    let postActive = Boolean(profile.postProcess);
    let warmup = 3;
    let samples = [];
    let lastStepAt = 0;
    let downgraded = false;
    let frameStart = 0;

    function median(arr) {
      const sorted = arr.slice().sort((a, b) => a - b);
      const mid = sorted.length >> 1;
      return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
    }

    function applyPR(next, reason) {
      const rounded = Math.round(next * 100) / 100;
      if (Math.abs(rounded - currentPR) < 0.04) return;
      currentPR = rounded;
      renderer.setPixelRatio(currentPR);
      onResize?.(currentPR, reason);
      onChange?.({ pixelRatio: currentPR, postActive, reason });
      if (typeof window !== 'undefined' && window.__parkQuality) {
        window.__parkQuality.currentPixelRatio = currentPR;
      }
    }

    function beginFrame() {
      frameStart = performance.now();
    }

    function endFrame(interactive = true) {
      if (!interactive || !frameStart) return;
      const dt = performance.now() - frameStart;
      frameStart = 0;
      if (warmup > 0) { warmup--; return; }
      // Ignore tab-switch outliers (> 350 ms) that aren't steady GPU load.
      if (dt > 350) return;

      samples.push(dt);
      const now = performance.now();
      const neededDown = 5;
      const neededUp = downgraded ? 14 : 8;

      if (samples.length >= neededDown && now - lastStepAt > 1200) {
        const recent = samples.slice(-neededDown);
        const med = median(recent);
        if (med > 28) {
          lastStepAt = now;
          samples = [];
          if (currentPR > floorPR + 0.04) {
            downgraded = true;
            ceilingPR = Math.min(ceilingPR, Math.max(floorPR, currentPR - 0.1));
            applyPR(Math.max(floorPR, currentPR - 0.2), 'step-down');
            return;
          }
          if (postActive && med > 38 && onDropPostProcess) {
            postActive = false;
            downgraded = true;
            onDropPostProcess();
            onChange?.({ pixelRatio: currentPR, postActive, reason: 'drop-post' });
            return;
          }
        }
      }

      if (samples.length >= neededUp && now - lastStepAt > 1600) {
        const recent = samples.slice(-neededUp);
        const med = median(recent);
        const climbThreshold = downgraded ? 6 : 9;
        if (med < climbThreshold && currentPR < ceilingPR - 0.04) {
          lastStepAt = now;
          samples = [];
          applyPR(Math.min(ceilingPR, currentPR + 0.15), 'climb');
          return;
        }
        if (samples.length > 20) samples = samples.slice(-14);
      }
    }

    if (typeof window !== 'undefined' && window.__parkQuality) {
      window.__parkQuality.currentPixelRatio = currentPR;
    }

    return {
      beginFrame,
      endFrame,
      get pixelRatio() { return currentPR; },
      get postActive() { return postActive; },
    };
  }

  return {
    TIERS,
    detect,
    recordCrash,
    clearCrash,
    downscaleImage,
    decodeImage,
    capTexture,
    createGovernor,
  };
})();
