// Instant camera-matched park preview with live projected crowns & labels before WebGL finishes loading.
window.MobInstantPreview = (() => {
  'use strict';
  const perf = (window.__parkPerf = window.__parkPerf || {});

  function injectStyles() {
    if (document.getElementById('mob-instant-preview-css')) return;
    const style = document.createElement('style');
    style.id = 'mob-instant-preview-css';
    style.textContent = `
#instant-preview {
  position: absolute; inset: 0; z-index: 2; overflow: hidden;
  pointer-events: none; background: #eeeee6;
  transition: opacity 220ms ease-out;
}
#instant-preview.is-ready { opacity: 0; pointer-events: none; }
#instant-preview[hidden] { display: none !important; }
#instant-preview picture,
#instant-preview picture img {
  position: absolute; inset: 0; width: 100%; height: 100%;
  object-fit: cover; object-position: center; display: block;
  user-select: none; -webkit-user-drag: none;
}
.preview-crowns, .preview-labels {
  position: absolute; inset: 0; overflow: hidden; pointer-events: none;
}
.preview-crowns[hidden], .preview-labels[hidden] { display: none !important; }
.preview-crown-pin { position: absolute; left: 0; top: 0; width: 0; height: 0; }
.preview-crown-pin[hidden] { display: none !important; }
.preview-crown-img {
  width: var(--crown-pixels); height: var(--crown-pixels);
  object-fit: contain; pointer-events: none;
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.45));
}
.preview-labels svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
`;
    document.head.append(style);
  }

  function projectPoint(m, x, y, z) {
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0.0001) return null;
    return { nx: cx / cw, ny: cy / cw, nz: cz / cw, cw };
  }

  function mount(root, config) {
    injectStyles();
    if (!root) return null;
    const {
      wide,
      tall,
      tallMedia = '(max-aspect-ratio: 98/100)',
      crownIcon = 'crowns/preview-crown.webp',
      imperialIcon = 'crowns/preview-imperial.webp',
      centerHeight = 1.05,
      frameFill = 0.9,
      spots: initialSpots = [],
      labels: initialLabels = [],
      crownsVisible = true,
      labelsVisible = true,
    } = config;

    const img = root.querySelector('picture img') || root.querySelector('img');
    const crownBox = root.querySelector('.preview-crowns') || (() => {
      const d = document.createElement('div');
      d.className = 'preview-crowns';
      root.append(d);
      return d;
    })();
    let labelBox = root.querySelector('.preview-labels');
    let labelSvg = labelBox?.querySelector('svg') || null;
    if (initialLabels.length && !labelBox) {
      labelBox = document.createElement('div');
      labelBox.className = 'preview-labels';
      labelSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      labelSvg.setAttribute('aria-hidden', 'true');
      labelBox.append(labelSvg);
      root.append(labelBox);
    }

    const mq = matchMedia(tallMedia);
    let spots = initialSpots;
    let labels = initialLabels;
    let showCrowns = crownsVisible;
    let showLabels = labelsVisible;
    let dismissed = false;
    let crownHandler = null;
    let labelHandler = null;
    let pendingSpot = null;
    let pendingLabel = null;
    const pinNodes = new Map();
    const labelNodes = new Map();

    const markImagePainted = () => {
      if (perf.firstMap == null && img && img.complete && img.naturalWidth > 0) {
        perf.firstMap = Math.round(performance.now());
      }
    };
    if (img) {
      if (img.complete && img.naturalWidth > 0) markImagePainted();
      else img.addEventListener('load', () => { markImagePainted(); layout(); }, { once: true });
    }

    function activeCam() {
      return mq.matches && tall ? tall : wide;
    }

    function coverRect(cam, sw, sh) {
      const scale = Math.max(sw / cam.w, sh / cam.h);
      const rw = cam.w * scale;
      const rh = cam.h * scale;
      return { rw, rh, ox: (sw - rw) / 2, oy: (sh - rh) / 2 };
    }

    function ensurePins() {
      const keep = new Set();
      for (const spot of spots) {
        if (!spot || !Array.isArray(spot.point)) continue;
        keep.add(spot.id);
        let entry = pinNodes.get(spot.id);
        if (!entry) {
          const pin = document.createElement('div');
          pin.className = 'preview-crown-pin crown-pin';
          pin.dataset.edition = spot.edition || spot.crown?.edition || 'standard';
          const tether = document.createElement('i');
          tether.className = 'crown-tether';
          tether.setAttribute('aria-hidden', 'true');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'crown-target';
          btn.dataset.spot = spot.id;
          btn.dataset.name = spot.name;
          btn.setAttribute('aria-haspopup', 'dialog');
          btn.setAttribute('aria-label', spot.name + ' leaderboard');
          const icon = document.createElement('img');
          icon.className = 'preview-crown-img';
          icon.alt = '';
          icon.decoding = 'async';
          icon.src = pin.dataset.edition === 'royal' ? imperialIcon : crownIcon;
          btn.append(icon);
          btn.onclick = (e) => {
            e.stopPropagation();
            if (crownHandler) crownHandler(spot);
            else pendingSpot = spot;
          };
          pin.append(tether, btn);
          crownBox.append(pin);
          entry = { spot, pin, tether, btn, icon };
          pinNodes.set(spot.id, entry);
        } else {
          entry.spot = spot;
          const ed = spot.edition || spot.crown?.edition || 'standard';
          entry.pin.dataset.edition = ed;
          entry.btn.dataset.name = spot.name;
          const wantedSrc = ed === 'royal' ? imperialIcon : crownIcon;
          if (!entry.icon.src.endsWith(wantedSrc)) entry.icon.src = wantedSrc;
        }
      }
      for (const [id, entry] of pinNodes) {
        if (!keep.has(id)) {
          entry.pin.remove();
          pinNodes.delete(id);
        }
      }
    }

    function ensureLabels() {
      if (!labelBox) return;
      for (const item of labels) {
        if (labelNodes.has(item.id)) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'poi';
        btn.textContent = item.name;
        btn.onclick = (e) => {
          e.stopPropagation();
          if (labelHandler) labelHandler(item.id);
          else pendingLabel = item.id;
        };
        labelBox.append(btn);
        labelNodes.set(item.id, { item, btn });
      }
    }

    function layout() {
      if (dismissed) return;
      const sw = root.clientWidth;
      const sh = root.clientHeight;
      if (!sw || !sh) return;
      const cam = activeCam();
      const { rw, rh, ox, oy } = coverRect(cam, sw, sh);

      crownBox.hidden = !showCrowns || !spots.length;
      if (!crownBox.hidden) {
        ensurePins();
        const focalPx = rh * cam.focal;
        for (const { spot, pin, tether } of pinNodes.values()) {
          const [px, py, pz] = spot.point;
          const top = projectPoint(cam.pv, px, py + centerHeight, pz);
          if (!top || top.nz < -1 || top.nz > 1) {
            pin.hidden = true;
            continue;
          }
          const x = ox + (top.nx + 1) * 0.5 * rw;
          const y = oy + (1 - top.ny) * 0.5 * rh;
          const side = (1 / frameFill) * focalPx / (cam.ortho ? 1 : top.cw);
          const half = side / 2;
          if (x + half < 0 || x - half > sw || y + half < 0 || y - half > sh) {
            pin.hidden = true;
            continue;
          }
          pin.hidden = false;
          pin.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;
          pin.style.setProperty('--crown-pixels', Math.max(14, side).toFixed(2) + 'px');
          pin.style.zIndex = Math.round(100000 / Math.max(0.1, top.cw));
          const bot = projectPoint(cam.pv, px, py, pz);
          if (bot && Math.abs(bot.nz) <= 1) {
            const ax = ox + (bot.nx + 1) * 0.5 * rw;
            const ay = oy + (1 - bot.ny) * 0.5 * rh;
            const dx = ax - x;
            const dy = ay - y;
            tether.hidden = false;
            tether.style.width = Math.max(0, Math.hypot(dx, dy) - side * 0.33).toFixed(2) + 'px';
            tether.style.transform = `translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px) rotate(${Math.atan2(-dy, -dx)}rad)`;
          } else {
            tether.hidden = true;
          }
        }
      }

      if (labelBox && labelSvg) {
        labelBox.hidden = !showLabels || !labels.length;
        labelSvg.replaceChildren();
        if (!labelBox.hidden) {
          ensureLabels();
          const f = sw < 540 ? 0.61 : 1;
          for (const { item, btn } of labelNodes.values()) {
            const p = projectPoint(cam.pv, item.point[0], item.point[1], item.point[2]);
            if (!p || Math.abs(p.nz) > 1) { btn.hidden = true; continue; }
            const ax = ox + (p.nx + 1) * 0.5 * rw;
            const ay = oy + (1 - p.ny) * 0.5 * rh;
            btn.hidden = !(ax > 0 && ay > 20 && ax < sw && ay < sh - 20);
            if (btn.hidden) continue;
            const bw = btn.offsetWidth || 84;
            const x = Math.max(bw / 2 + 4, Math.min(sw - bw / 2 - 4, ax + item.offset[0] * f));
            const y = Math.max(58, Math.min(sh - 45, ay + item.offset[1] * f));
            btn.style.left = x.toFixed(1) + 'px';
            btn.style.top = y.toFixed(1) + 'px';
            const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            line.setAttribute('x1', x); line.setAttribute('y1', y);
            line.setAttribute('x2', ax); line.setAttribute('y2', ay);
            line.setAttribute('class', 'leader');
            const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            dot.setAttribute('cx', ax); dot.setAttribute('cy', ay); dot.setAttribute('r', '2.7');
            dot.setAttribute('class', 'pin');
            labelSvg.append(line, dot);
          }
        }
      }
    }

    const ro = new ResizeObserver(layout);
    ro.observe(root);
    mq.addEventListener('change', layout);
    layout();

    let clearAttempt;
    let lost = false;
    function fadeOut() {
      // Let the browser composite the first WebGL frame before fading the
      // whole preview, including pins. Avoid a frame with no park or crowns.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (lost) return;
        root.classList.add('is-ready');
        root.inert = true;
        setTimeout(() => {
          if (lost) return;
          root.hidden = true;
          crownBox.replaceChildren();
          pinNodes.clear();
          if (labelBox) labelBox.replaceChildren();
          labelNodes.clear();
        }, 240);
      }));
    }

    // A recoverable GPU reset is different from Safari terminating the tab.
    // Keep the park visible while Three.js restores its drawing buffers.
    const canvas = root.parentElement.querySelector('canvas');
    canvas?.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      lost = true;
      window.ParkQuality?.recordCrash?.(location.pathname);
      root.hidden = false;
      root.classList.remove('is-ready');
    });
    canvas?.addEventListener('webglcontextrestored', () => {
      lost = false;
      if (!dismissed) return;
      window.__viewer?.invalidate?.();
      fadeOut();
    });
    // WebKit can recreate the tab with empty session storage after terminating
    // its web process. Arm both stores before any model request or GL context.
    async function before3D() {
      const ios = window.ParkQuality?.isIOS?.();
      if (!ios && !matchMedia('(max-width: 820px), (pointer: coarse)').matches) return;
      const key = 'mob:starting3d:' + location.pathname;
      const stores = [];
      let interrupted = false;
      for (const name of ios ? ['sessionStorage', 'localStorage'] : ['sessionStorage']) {
        try {
          const store = window[name];
          const previous = Number(store.getItem(key));
          const age = Date.now() - previous;
          if (previous && age >= 0 && age < 90000) interrupted = true;
          stores.push(store);
        } catch {}
      }
      let stamp;
      function arm() {
        stamp = String(Date.now());
        let stored = false;
        for (const store of stores) {
          try {
            store.setItem(key, stamp);
            stored ||= store.getItem(key) === stamp;
          } catch {}
        }
        return stored;
      }
      clearAttempt = () => {
        for (const store of stores) {
          // A second tab may have started the same park in the meantime.
          try { if (store.getItem(key) === stamp) store.removeItem(key); } catch {}
        }
      };
      window.addEventListener('pagehide', clearAttempt);
      window.addEventListener('pageshow', event => {
        if (event.persisted && stamp && !dismissed) arm();
      });
      const stored = arm();
      if (interrupted || (ios && !stored && performance.getEntriesByType('navigation')[0]?.type === 'reload')) {
        window.ParkQuality?.recordCrash?.(location.pathname);
        const loading = document.getElementById('loading');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '3D was interrupted · Try again';
        button.style.cssText = 'position:absolute;top:14px;left:50%;transform:translateX(-50%);z-index:9;padding:12px 16px;border:0;border-radius:24px;background:#2b4139;color:white;font:600 14px system-ui;white-space:nowrap';
        if (loading) loading.hidden = true;
        root.after(button);
        await new Promise(resolve => button.onclick = resolve);
        button.remove();
        if (loading) loading.hidden = false;
        arm();
      }
    }

    return {
      before3D,
      layout,
      setSpots(next) {
        spots = next || [];
        layout();
      },
      setCrownsVisible(on) {
        showCrowns = !!on;
        layout();
      },
      setLabelsVisible(on) {
        showLabels = !!on;
        layout();
      },
      onCrownClick(fn) {
        crownHandler = fn;
        if (pendingSpot && fn) {
          const s = pendingSpot;
          pendingSpot = null;
          fn(s);
        }
      },
      onLabelClick(fn) {
        labelHandler = fn;
        if (pendingLabel && fn) {
          const id = pendingLabel;
          pendingLabel = null;
          fn(id);
        }
      },
      dismiss() {
        if (dismissed) return;
        dismissed = true;
        window.ParkDiag?.note('3d-shown', { ms: Math.round(performance.now()) });
        if (clearAttempt) setTimeout(clearAttempt, 15000);
        ro.disconnect();
        mq.removeEventListener('change', layout);
        fadeOut();
      },
    };
  }

  return { mount };
})();
