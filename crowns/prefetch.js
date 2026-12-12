// Registers the asset-caching service worker and prefetches hand-built park maps on intent.
window.MobPrefetch = (() => {
  'use strict';
  const inSub = /\/(third-lair|crowns-3d)\//.test(location.pathname);
  const root = inSub ? '../' : '';

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
    const register = () => navigator.serviceWorker.register(root + 'sw.js', { scope: root }).catch(() => {});
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }

  const seen = new Set();
  function canPrefetch() {
    const conn = navigator.connection;
    if (!conn) return true;
    if (conn.saveData) return false;
    if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return false;
    return true;
  }

  function addLink(rel, href, as) {
    const full = new URL(root + href, location.href).href;
    if (seen.has(full)) return;
    seen.add(full);
    const link = document.createElement('link');
    link.rel = rel;
    link.href = full;
    if (as) link.as = as;
    document.head.append(link);
  }

  function identify(ref) {
    if (!ref) return null;
    const s = String(ref).toLowerCase();
    if (s.includes('orono')) return 'orono';
    if (s.includes('st-cloud')) return 'st-cloud';
    if (s.includes('third-lair') || s.includes('3rd-lair')) return 'third-lair';
    return null;
  }

  // Phones and tablets load lighter models than the desktop files, and iOS Safari has a hard
  // per-tab memory ceiling, so they only warm the page and its preview picture on intent.
  function phoneLike() {
    const ua = navigator.userAgent || '';
    const appleTouch = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    return appleTouch || /Android|Mobile/.test(ua) || (coarse && Math.min(screen.width, screen.height) < 820);
  }

  function isTall(park) {
    const ratio = window.innerWidth / Math.max(1, window.innerHeight);
    if (park === 'st-cloud') return ratio < 0.98;
    return ratio < 0.85;
  }

  function preview(ref) {
    const id = identify(ref);
    if (!id || !canPrefetch()) return;
    const orient = isTall(id) ? 'tall' : 'wide';
    if (id === 'orono') {
      addLink('prefetch', `orono-assets/preview-${orient}.webp`, 'image');
      addLink('prefetch', 'crowns/preview-crown.webp', 'image');
    } else if (id === 'st-cloud') {
      addLink('prefetch', `st-cloud/preview-${orient}.webp`, 'image');
      addLink('prefetch', 'crowns/preview-crown.webp', 'image');
    } else if (id === 'third-lair') {
      addLink('prefetch', `third-lair/preview-${orient}.webp`, 'image');
    }
  }

  function park(ref) {
    const id = identify(ref);
    if (!id || !canPrefetch()) return;
    preview(id);
    const full = !phoneLike();
    if (id === 'orono') {
      addLink('prefetch', 'orono.html', 'document');
      if (full) addLink('prefetch', 'orono-assets/park-base.glb.gz', 'fetch');
    } else if (id === 'st-cloud') {
      addLink('prefetch', 'st-cloud.html', 'document');
      addLink('prefetch', 'st-cloud/scene/survey.json?v=studio1', 'fetch');
      if (full) addLink('prefetch', 'st-cloud/scene/park.glb.gz', 'fetch');
      addLink('prefetch', 'st-cloud/scene/runtime.js?v=studio1', 'script');
    } else if (id === 'third-lair') {
      addLink('prefetch', 'third-lair/', 'document');
      addLink('prefetch', full ? 'third-lair/terrain.glb.gz?v=fast1' : 'third-lair/terrain-mobile.glb.gz', 'fetch');
      addLink('prefetch', 'st-cloud/scene/runtime.js?v=studio1', 'script');
    }
  }

  // Warm preview thumbnails when the user interacts with a park switcher dropdown.
  function wireSwitcher() {
    const sel = document.getElementById('parkPick') || document.getElementById('site-park');
    if (!sel) return;
    const warm = () => {
      preview('orono');
      preview('st-cloud');
      preview('third-lair');
    };
    sel.addEventListener('pointerenter', warm, { once: true });
    sel.addEventListener('focus', warm, { once: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireSwitcher, { once: true });
  else wireSwitcher();

  return { park, preview, identify };
})();
