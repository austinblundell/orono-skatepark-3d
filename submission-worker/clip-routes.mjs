import {cors, fail, readJSON} from './clip-http.mjs';
import {isOwner, sessionCookie} from './review-auth.mjs';
import {reviewPage, reviewScript, signInPage, signInScript} from './review-page.mjs';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const upload = new RegExp('^/clips/upload/' + uuid + '$');
const media = new RegExp('^/(clips|review)/media/' + uuid + '$');
const decision = new RegExp('^/review/decision/' + uuid + '$');

function reviewAsset(content, script = false) {
  return new Response(content, {headers: {
    'Content-Type': script ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; media-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"}});
}

export async function clipRoute(request, env, ctx) {
  const url = new URL(request.url), path = url.pathname;
  const owner = path === '/review' || path.startsWith('/review/');
  const isMedia = media.test(path);
  const method = (['/clips/tickets', '/clips/remove', '/clips/flag'].includes(path) || ['/review/intake','/review/session','/review/email'].includes(path) || decision.test(path)) ? 'POST'
    : upload.test(path) ? 'PUT' : isMedia || ['/clips','/review','/review/list','/review/app.js','/review/open','/review/sign-in.js','/review/password'].includes(path) ? 'GET' : null;
  if (!method) return fail(404, 'Unknown route.');
  if (!owner && request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
  if (request.method !== method && !(isMedia && request.method === 'HEAD')) return fail(405, 'Unsupported method.');
  if (!env.CLIP_QUEUE) return fail(503, 'The clip queue is unavailable.');
  if ((method === 'PUT' || path === '/clips/tickets') && !(env.REVIEW_PASSWORD && env.RESEND_API_KEY && env.REVIEW_EMAIL)) {
    return fail(503, 'Clip uploads will open when the reviewer connects email alerts.');
  }
  // Group IPv6 clients by /64 for short-lived edge rate limits.
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  let network = address;
  if (address.includes(':')) {
    const [prefix, suffix = ''] = address.split('::');
    const left = prefix ? prefix.split(':') : [], right = suffix ? suffix.split(':') : [];
    network = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).join(':');
  }
  const stub = () => env.CLIP_QUEUE.get(env.CLIP_QUEUE.idFromName('orono'));
  const cacheKey = new Request(url.origin + '/clips');
  if (owner) {
    if (method === 'POST' && (request.headers.get('Origin') !== url.origin || request.headers.get('Content-Type') !== 'application/json')) {
      return fail(403, 'Use the private review page to change a clip.');
    }
    if (path === '/review/sign-in.js') return reviewAsset(signInScript, true);
    const authenticated = await isOwner(request, env);
    if (path === '/review/open') {
      // Redirect an already signed-in phone to its queue. The empty fragment
      // keeps the incoming email capability out of the redirected URL.
      if (authenticated) return new Response(null, {status: 303, headers: {Location: '/review#', 'Cache-Control': 'no-store'}});
      return reviewAsset(signInPage);
    }
    if (path === '/review/session') {
      if (authenticated) return Response.json({}, {headers: {'Cache-Control': 'no-store'}});
      if (!env.REVIEW_PASSWORD || !(await env.VISITOR_LIMIT.limit({key: 'link/' + network})).success ||
          !(await env.QUEUE_LIMIT.limit({key: 'redeem'})).success) return fail(429, 'Please try the link again in a minute.');
    } else if (!authenticated) {
      if (path === '/review') return reviewAsset(signInPage);
      if (!(await env.VISITOR_LIMIT.limit({key: 'login/' + network})).success) return fail(429, 'Try again in a minute.');
      const headers = {'Cache-Control': 'no-store'};
      if (path === '/review/password') headers['WWW-Authenticate'] = 'Basic realm="Orono crown review", charset="UTF-8"';
      return new Response('Sign in to review crown clips.', {status: 401, headers});
    }
    if (path === '/review/password') return new Response(null, {status: 303, headers: {
      Location: '/review', 'Cache-Control': 'no-store', 'Set-Cookie': await sessionCookie(env.REVIEW_PASSWORD)}});
    if (path === '/review' || path === '/review/app.js') return reviewAsset(path === '/review' ? reviewPage : reviewScript, path.endsWith('.js'));
    const original = await stub().fetch(request);
    const response = new Response(original.body, original);
    // Owner data always remains same-origin, including error responses.
    response.headers.delete('Access-Control-Allow-Origin');
    response.headers.set('Cache-Control', 'private, no-store');
    if (decision.test(path) && response.ok) ctx.waitUntil(caches.default.delete(cacheKey));
    return response;
  }
  // A rider removing their own clip, or anyone flagging one: small JSON posts under the visitor limit.
  if (path === '/clips/remove' || path === '/clips/flag') {
    if (!(await env.VISITOR_LIMIT.limit({key: path.slice(1) + '/' + network})).success) return fail(429, 'Try again in a minute.');
    const data = await readJSON(request);
    if (!data || typeof data !== 'object') return fail(400, 'Choose a clip.');
    const response = await stub().fetch(new Request(url.origin + path, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({id: data.id, key: data.key, reason: data.reason, net: network})}));
    if (response.ok) ctx.waitUntil(caches.default.delete(cacheKey));
    return response;
  }
  if (method === 'GET' && !isMedia) {
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
  }
  // Ticket requests, transfers and playback each have their own burst allowance.
  const key = 'clips/' + method;
  if (!(await env.CLIP_REQUEST_LIMIT.limit({key: key + '/' + network})).success ||
      !(await env.CLIP_REQUEST_GLOBAL.limit({key})).success) {
    return fail(429, 'The park is busy. Try again in a minute.');
  }
  const response = await stub().fetch(request);
  if (path === '/clips' && response.ok) {
    const feed = new Response(response.body, response);
    feed.headers.set('Cache-Control', 'public, max-age=15');
    ctx.waitUntil(caches.default.put(cacheKey, feed.clone()));
    return feed;
  }
  if (method === 'PUT' && response.ok) ctx.waitUntil(caches.default.delete(cacheKey));
  return response;
}
