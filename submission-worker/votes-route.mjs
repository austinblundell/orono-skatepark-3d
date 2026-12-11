import {cors, fail} from './clip-http.mjs';
import {isOwner} from './review-auth.mjs';
import {votingPage, votingScript} from './voting-page.mjs';

const publicPaths = {'/votes/board': 'GET', '/votes/profile': 'POST', '/votes/next': 'POST', '/votes/ballot': 'POST'};
const ownerPaths = {'/review/voting/list': 'GET', '/review/voting/testers': 'POST', '/review/voting/reset': 'POST'};

function page(content, script = false) {
  return new Response(content, {headers: {
    'Content-Type': script ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"}});
}

function network(request) {
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!address.includes(':')) return address;
  const [prefix, suffix = ''] = address.split('::');
  const left = prefix ? prefix.split(':') : [], right = suffix ? suffix.split(':') : [];
  return [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).join(':');
}

export async function votesRoute(request, env, ctx) {
  const url = new URL(request.url), path = url.pathname;
  const stub = () => env.CLIP_QUEUE.get(env.CLIP_QUEUE.idFromName('orono'));
  if (path === '/review/voting' || path === '/review/voting.js' || ownerPaths[path]) {
    const expected = path === '/review/voting' || path === '/review/voting.js' ? 'GET' : ownerPaths[path];
    if (request.method !== expected) return fail(405, 'Unsupported method.');
    if (expected === 'POST' && (request.headers.get('Origin') !== url.origin || request.headers.get('Content-Type') !== 'application/json')) {
      return fail(403, 'Use the private voting page.');
    }
    if (!(await isOwner(request, env))) {
      if (path === '/review/voting') return new Response(null, {status: 303, headers: {Location: '/review', 'Cache-Control': 'no-store'}});
      return new Response('Sign in at /review first.', {status: 401, headers: {'Cache-Control': 'no-store'}});
    }
    if (path === '/review/voting') return page(votingPage);
    if (path === '/review/voting.js') return page(votingScript, true);
    const original = await stub().fetch(request);
    const response = new Response(original.body, original);
    response.headers.delete('Access-Control-Allow-Origin');
    response.headers.set('Cache-Control', 'private, no-store');
    if (response.ok && expected === 'POST') ctx.waitUntil(caches.default.delete(new Request(url.origin + '/clips')));
    return response;
  }
  const method = publicPaths[path];
  if (!method) return fail(404, 'Unknown route.');
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
  if (request.method !== method) return fail(405, 'Unsupported method.');
  if (!env.CLIP_QUEUE) return fail(503, 'Voting is unavailable.');
  const from = network(request);
  if (path === '/votes/profile' && !(await env.VISITOR_LIMIT.limit({key: 'voter/' + from})).success) {
    return fail(429, 'Too many tries. Wait a minute and try again.');
  }
  if (!(await env.CLIP_REQUEST_LIMIT.limit({key: 'votes/' + from})).success ||
      !(await env.CLIP_REQUEST_GLOBAL.limit({key: 'votes'})).success) {
    return fail(429, 'The park is busy. Try again in a minute.');
  }
  const response = await stub().fetch(request);
  // A settled vote changes published points, so the cached clip feed must refresh.
  if (path === '/votes/ballot' && response.ok) ctx.waitUntil(caches.default.delete(new Request(url.origin + '/clips')));
  return response;
}
