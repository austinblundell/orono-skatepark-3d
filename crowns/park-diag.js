// Real-device diagnostics for the 3D park pages, only when the address has ?diag=1.
// It records what the graphics chip supports, shaders that fail to build, WebGL errors around texture
// uploads, context loss, console errors and a read of the finished picture, and posts them to __diag on
// the preview server. Without ?diag=1 this file does nothing; a failed post is ignored.
window.ParkDiag = (() => {
  'use strict';
  const off = { on: false, note() {}, attach() {}, ready() {}, send() {} };
  if (!/[?&]diag=1(?:&|$)/.test(location.search)) return off;

  const root = /\/(third-lair|crowns-3d)\//.test(location.pathname) ? '../' : '';
  const endpoint = root + '__diag';
  const id = Math.random().toString(36).slice(2, 10);
  const t0 = performance.now();
  const events = [];
  let timer = 0, seq = 0;

  const fmt = a => {
    if (a instanceof Error) return `${a.name}: ${a.message}`;
    if (a && typeof a === 'object') { try { return JSON.stringify(a).slice(0, 1500); } catch (_) { return String(a); } }
    return String(a);
  };
  function send(reason) {
    clearTimeout(timer);
    if (!events.length && reason === 'auto') return;
    const body = JSON.stringify({
      id, seq: seq++, reason, page: location.pathname + location.search,
      t: Math.round(performance.now() - t0), ua: navigator.userAgent, events: events.splice(0),
    });
    try {
      fetch(endpoint, { method: 'POST', body, keepalive: body.length < 60000, headers: { 'Content-Type': 'application/json' } }).catch(() => {});
    } catch (_) { /* never let diagnostics break the page */ }
  }
  function note(kind, data) {
    events.push({ t: Math.round(performance.now() - t0), kind, data });
    if (events.length > 300) events.splice(50, events.length - 300);
    clearTimeout(timer);
    // Post soon after things happen, so a tab that iOS kills still leaves a trail.
    timer = setTimeout(() => send('auto'), kind === 'start' ? 3000 : 1200);
  }

  for (const level of ['error', 'warn']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      try { note('console-' + level, args.map(fmt).join(' ').slice(0, 2500)); } catch (_) {}
      original(...args);
    };
  }
  addEventListener('error', e => note('window-error', `${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
  addEventListener('unhandledrejection', e => note('unhandled-rejection', fmt(e.reason)));
  addEventListener('pagehide', () => send('pagehide'));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send('hidden'); });

  const describe = a => {
    if (a == null || typeof a === 'number' || typeof a === 'boolean') return a;
    if (ArrayBuffer.isView(a)) return `${a.constructor.name}[${a.length}]`;
    if (typeof a === 'object' && 'width' in a) return `${a.constructor?.name || 'image'} ${a.width}x${a.height}`;
    return typeof a;
  };

  function attach({ renderer, park, quality, extra = {} }) {
    const gl = renderer.getContext();
    const caps = {};
    for (const k of ['MAX_TEXTURE_SIZE', 'MAX_TEXTURE_IMAGE_UNITS', 'MAX_COMBINED_TEXTURE_IMAGE_UNITS', 'MAX_VERTEX_TEXTURE_IMAGE_UNITS',
      'MAX_VARYING_VECTORS', 'MAX_VARYING_COMPONENTS', 'MAX_FRAGMENT_UNIFORM_VECTORS', 'MAX_VERTEX_UNIFORM_VECTORS',
      'MAX_FRAGMENT_INPUT_COMPONENTS', 'MAX_VERTEX_OUTPUT_COMPONENTS', 'MAX_RENDERBUFFER_SIZE', 'MAX_SAMPLES']) {
      try { caps[k] = gl.getParameter(gl[k]); } catch (_) {}
    }
    try {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      caps.renderer = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
      caps.vendor = gl.getParameter(info ? info.UNMASKED_VENDOR_WEBGL : gl.VENDOR);
      const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
      caps.fragmentHighp = hp && [hp.rangeMin, hp.rangeMax, hp.precision];
      caps.extensions = gl.getSupportedExtensions();
      caps.attributes = gl.getContextAttributes();
    } catch (_) {}
    note('device', {
      park, screen: [screen.width, screen.height], dpr: devicePixelRatio, cores: navigator.hardwareConcurrency,
      memory: navigator.deviceMemory, quality, caps, ...extra,
    });
    // Check for an error after every texture upload. getError waits for the GPU, so only in diagnostics.
    let errors = 0;
    for (const name of ['texImage2D', 'texSubImage2D', 'texStorage2D', 'compressedTexImage2D', 'compressedTexSubImage2D',
      'texImage3D', 'texSubImage3D', 'texStorage3D', 'generateMipmap', 'renderbufferStorageMultisample']) {
      const original = gl[name];
      if (typeof original !== 'function') continue;
      gl[name] = function (...args) {
        const result = original.apply(this, args);
        const code = gl.getError();
        if (code !== gl.NO_ERROR && errors++ < 60) note('gl-error', { call: name, code, args: args.map(describe) });
        return result;
      };
    }
    const canvas = renderer.domElement;
    canvas.addEventListener('webglcontextlost', () => { note('context-lost', {}); send('context-lost'); });
    canvas.addEventListener('webglcontextrestored', () => note('context-restored', {}));
  }

  function ready(probe) {
    try { note('ready', probe ? probe() : {}); } catch (e) { note('probe-failed', fmt(e)); }
    send('ready');
  }

  note('start', { href: location.href });
  return { on: true, note, attach, ready, send };
})();
