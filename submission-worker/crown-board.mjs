// Community crowns on the Google 3D crowns page (crowns-3d/). Anyone can place and name a crown; it is live
// for everyone at once and credits the name the rider typed. Riders can flag a crown: three flags from
// different networks hide it until the owner restores or deletes it at /review/crowns.
import {cors, json, fail, readJSON} from './clip-http.mjs';
import {isOwner, sign} from './review-auth.mjs';

export const maxCrownsPerPark = 100;
export const flagsToHide = 3;
const removedCrowns = ['75fbb9296715b0d1', '8ff4c59ba49b57c8'];
const reasons = ['not-an-obstacle', 'duplicate', 'wrong-spot', 'bad-name'];
const parkId = /^[a-z0-9][a-z0-9-]{0,119}$/;
const crownId = /^[0-9a-f]{16}$/;
const clean = (value, max, min = 0) => typeof value === 'string' && value.trim().length >= min && value.length <= max &&
  !/[\u0000-\u001f\u007f-\u009f<>]/u.test(value);
const angle = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
// Crowns on a hand-built park page (park id ending in -model, such as orono-model) sit on that page's 3D model:
// they carry the model point (and the mesh it was placed on) instead of a map position.
const modelPark = park => park.endsWith('-model');
const modelPoint = value => Array.isArray(value) && value.length === 3 && value.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 100000);
const shapeOf = row => { try { return row.shape ? JSON.parse(row.shape) : null; } catch { return null; } };
const publicCrown = row => ({id: row.id, park: row.park, name: row.name, by: row.by, lat: row.lat, lng: row.lng, created: row.created,
  ...shapeOf(row)});

// Keep these checks independent of the client. A rename or a move goes through
// the same checks as a new crown, immediately before the SQLite write.
const nameKey = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const spam = text => /(?:https?:|www\.|\b[\w-]+\.(?:com|net|org|io|xyz)\b|[\u202a-\u202e\u2066-\u2069]|(.)\1{7})/iu.test(text.normalize('NFKC'));
function near(a, b) {
  if (a.point || b.point) {
    return a.point && b.point && Math.hypot(...a.point.map((v, i) => v - b.point[i])) <= 1;
  }
  // Local metre approximation, only used to resolve a one-metre radius.
  const east = (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180);
  return Math.hypot(a.lat - b.lat, east) * 111320 <= 1;
}
function checkCrown(sql, row) {
  const key = nameKey(row.name);
  if (!key || spam(row.name) || spam(row.by)) return fail(400, 'Use an obstacle name and leave links and repeated characters out of the name and credit.');
  const candidate = publicCrown(row);
  const others = sql.exec('SELECT id,name,lat,lng,shape FROM crowns WHERE park=? AND hidden=0 AND id<>?', row.park, row.id).toArray();
  if (others.some(other => nameKey(other.name) === key && near(candidate, publicCrown(other)))) {
    return fail(409, 'A crown with this name already marks that spot. Open it to add a clip or choose a different spot.');
  }
}

// One SQLite Durable Object holds every park's community crowns.
export class CrownBoard {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.ctx = ctx;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS crowns (
        id TEXT PRIMARY KEY, park TEXT NOT NULL, name TEXT NOT NULL, by TEXT NOT NULL,
        lat REAL NOT NULL, lng REAL NOT NULL, created INTEGER NOT NULL, net TEXT NOT NULL,
        flags INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, kept INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS crowns_by_park ON crowns(park, hidden);
      CREATE TABLE IF NOT EXISTS flags (
        crown TEXT NOT NULL, net TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (crown, net)
      );`);
    if (!this.sql.exec('PRAGMA table_info(crowns)').toArray().some(column => column.name === 'shape')) {
      this.sql.exec('ALTER TABLE crowns ADD COLUMN shape TEXT');
    }
    // Test crowns the owner asked to take off (2026-12-11): Wallington, NJ and Point Roberts, WA back to no crowns.
    // Ids are random, so removing these exact ones on every start never touches a later crown.
    for (const id of removedCrowns) {
      this.sql.exec('DELETE FROM flags WHERE crown=?', id);
      this.sql.exec('DELETE FROM crowns WHERE id=?', id);
    }
  }

  async fetch(request) {
    const url = new URL(request.url), path = url.pathname;
    if (path === '/counts') {
      const rows = this.sql.exec('SELECT park, COUNT(*) AS n FROM crowns WHERE hidden=0 GROUP BY park').toArray();
      return json({counts: Object.fromEntries(rows.map(row => [row.park, row.n]))});
    }
    if (path === '/where') {
      const ids = (url.searchParams.get('ids') || '').split(',').filter(id => crownId.test(id)).slice(0, 100);
      const rows = ids.length ? this.sql.exec(`SELECT id, park FROM crowns WHERE hidden=0 AND id IN (${ids.map(() => '?').join(',')})`, ...ids).toArray() : [];
      return json({parks: Object.fromEntries(rows.map(row => [row.id, row.park]))});
    }
    if (path === '/crown') {
      // The clip queue checks a rider-placed crown here before it takes a clip for it.
      const row = this.sql.exec('SELECT * FROM crowns WHERE id=? AND hidden=0', url.searchParams.get('id') || '').toArray()[0];
      return row ? json({crown: publicCrown(row)}) : fail(404, 'This crown is no longer on the map.');
    }
    if (path === '/list') {
      const park = url.searchParams.get('park') || '';
      if (!parkId.test(park)) return fail(400, 'Choose a park.');
      const rows = this.sql.exec('SELECT * FROM crowns WHERE park=? AND hidden=0 ORDER BY created', park).toArray();
      return json({crowns: rows.map(publicCrown)});
    }
    if (path === '/review/list') {
      const rows = this.sql.exec('SELECT * FROM crowns WHERE flags>0 OR hidden=1 OR created>? ORDER BY hidden DESC, flags DESC, created DESC LIMIT 300',
        Date.now() - 14 * 864e5).toArray();
      const flags = this.sql.exec('SELECT crown, reason, COUNT(*) AS n FROM flags GROUP BY crown, reason').toArray();
      return json({crowns: rows.map(row => ({...publicCrown(row), flags: row.flags, hidden: !!row.hidden, kept: !!row.kept,
        reasons: Object.fromEntries(flags.filter(f => f.crown === row.id).map(f => [f.reason, f.n]))}))});
    }
    const data = await request.json();
    if (path === '/place') {
      const count = this.sql.exec('SELECT COUNT(*) AS n FROM crowns WHERE park=? AND hidden=0', data.park).one().n;
      if (count >= maxCrownsPerPark) return fail(409, `This park already has ${maxCrownsPerPark} crowns.`);
      const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
      const shape = data.point ? JSON.stringify({point: data.point, ...(data.mesh ? {mesh: data.mesh} : {})}) : null;
      const row = {id, park: data.park, name: data.name.trim(), by: data.by.trim(), lat: data.lat ?? 0, lng: data.lng ?? 0, created: Date.now(), shape};
      const problem = checkCrown(this.sql, row);
      if (problem) return problem;
      this.sql.exec('INSERT INTO crowns (id, park, name, by, lat, lng, created, net, shape) VALUES (?,?,?,?,?,?,?,?,?)',
        row.id, row.park, row.name, row.by, row.lat, row.lng, row.created, data.net, shape);
      return json({crown: publicCrown(row)}, 201);
    }
    if (path === '/edit') {
      const row = this.sql.exec('SELECT * FROM crowns WHERE id=? AND hidden=0', data.id).toArray()[0];
      if (!row) return fail(404, 'This crown is no longer on the map.');
      if (data.action === 'delete') {
        this.ctx.storage.transactionSync(() => {
          this.sql.exec('DELETE FROM flags WHERE crown=?', data.id);
          this.sql.exec('DELETE FROM crowns WHERE id=?', data.id);
        });
        return json({status: 'deleted'});
      }
      if (modelPark(row.park) ? data.lat !== undefined : data.point !== undefined) {
        return fail(400, 'Choose a position in this park’s view.');
      }
      const name = data.name?.trim() ?? row.name;
      const lat = data.lat ?? row.lat, lng = data.lng ?? row.lng;
      const shape = data.point ? JSON.stringify({point: data.point, ...(data.mesh ? {mesh: data.mesh} : {})}) : row.shape;
      const problem = checkCrown(this.sql, {...row, name, lat, lng, shape});
      if (problem) return problem;
      this.sql.exec('UPDATE crowns SET name=?, lat=?, lng=?, shape=? WHERE id=?', name, lat, lng, shape, data.id);
      return json({crown: publicCrown({...row, name, lat, lng, shape})});
    }
    if (path === '/flag') {
      const crown = this.sql.exec('SELECT * FROM crowns WHERE id=?', data.id).toArray()[0];
      if (!crown || crown.hidden) return json({status: 'hidden'});
      this.ctx.storage.transactionSync(() => {
        const added = this.sql.exec('INSERT OR IGNORE INTO flags (crown, net, reason, created) VALUES (?,?,?,?)',
          data.id, data.net, data.reason, Date.now()).rowsWritten;
        if (!added) return;
        const flags = this.sql.exec('SELECT COUNT(*) AS n FROM flags WHERE crown=?', data.id).one().n;
        // A crown the owner restored stays up; new flags are still recorded for the review page.
        this.sql.exec('UPDATE crowns SET flags=?, hidden=? WHERE id=?', flags, Number(!crown.kept && flags >= flagsToHide), data.id);
      });
      const after = this.sql.exec('SELECT hidden FROM crowns WHERE id=?', data.id).one();
      return json({status: after.hidden ? 'hidden' : 'flagged'});
    }
    if (path === '/review/decision') {
      if (data.action === 'delete') {
        this.sql.exec('DELETE FROM flags WHERE crown=?', data.id);
        this.sql.exec('DELETE FROM crowns WHERE id=?', data.id);
      } else if (data.action === 'restore') {
        this.sql.exec('UPDATE crowns SET hidden=0, kept=1 WHERE id=?', data.id);
      } else if (data.action === 'hide') {
        this.sql.exec('UPDATE crowns SET hidden=1, kept=0 WHERE id=?', data.id);
      } else return fail(400, 'Unknown decision.');
      return json({status: 'saved'});
    }
    return fail(404, 'Unknown route.');
  }
}

// Visitors on the same IPv6 /64 count as one network, like the clip queue's limits.
function networkOf(request) {
  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!address.includes(':')) return address;
  const [prefix, suffix = ''] = address.split('::');
  const left = prefix ? prefix.split(':') : [], right = suffix ? suffix.split(':') : [];
  return [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).join(':');
}

function page(content, script = false) {
  return new Response(content, {headers: {
    'Content-Type': script ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"}});
}

export async function crownRoute(request, env) {
  const url = new URL(request.url), path = url.pathname;
  if (!env.CROWN_BOARD) return fail(503, 'Community crowns are unavailable.');
  const board = () => env.CROWN_BOARD.get(env.CROWN_BOARD.idFromName('crowns'));
  const inner = (route, body) => board().fetch(new Request('https://crowns.internal' + route,
    body === undefined ? {} : {method: 'POST', body: JSON.stringify(body)}));
  const net = networkOf(request);
  const editKey = id => sign(env.REVIEW_PASSWORD, 'community-crown-editor/' + id);

  if (path.startsWith('/review/')) {
    if (path === '/review/crowns.js') return page(reviewScript, true);
    if (!(await isOwner(request, env))) {
      if (path === '/review/crowns') return new Response(null, {status: 303, headers: {Location: '/review', 'Cache-Control': 'no-store'}});
      return new Response('Sign in to review crowns.', {status: 401, headers: {'Cache-Control': 'no-store'}});
    }
    if (path === '/review/crowns') return page(reviewPage);
    if (path === '/review/crowns/list' && request.method === 'GET') return withoutCors(await inner('/review/list'));
    if (path === '/review/crowns/editor' && request.method === 'POST') {
      if (request.headers.get('Origin') !== url.origin) return fail(403, 'Use the review page.');
      const data = await readJSON(request);
      if (!crownId.test(data?.id || '')) return fail(400, 'Choose a crown.');
      return withoutCors(json({editKey: await editKey(data.id)}));
    }
    if (path === '/review/crowns/decision' && request.method === 'POST') {
      if (request.headers.get('Origin') !== url.origin) return fail(403, 'Use the review page.');
      const data = await readJSON(request);
      if (!data || !crownId.test(data.id || '')) return fail(400, 'Choose a crown.');
      return withoutCors(await inner('/review/decision', {id: data.id, action: data.action}));
    }
    return fail(404, 'Unknown route.');
  }

  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
  if (['/crowns', '/crowns/counts', '/crowns/where', '/crowns/region'].includes(path) && request.method === 'GET') {
    if (!(await env.CLIP_REQUEST_LIMIT.limit({key: 'crowns/GET/' + net})).success) return fail(429, 'The park is busy. Try again in a minute.');
    if (path === '/crowns/counts') return inner('/counts');
    // The park picker's state chips: the visitor's US state from Cloudflare's IP location (never stored), and
    // which park each of the rider's crowns is at.
    if (path === '/crowns/region') return json({region: request.cf?.country === 'US' && /^[A-Z]{2}$/.test(request.cf.regionCode || '') ? request.cf.regionCode : null});
    if (path === '/crowns/where') return inner('/where?ids=' + encodeURIComponent(url.searchParams.get('ids') || ''));
    return inner('/list?park=' + encodeURIComponent(url.searchParams.get('park') || ''));
  }
  if (request.method !== 'POST' || !['/crowns', '/crowns/flag', '/crowns/edit'].includes(path)) return fail(404, 'Unknown route.');
  const data = await readJSON(request);
  if (path === '/crowns') {
    const onModel = parkId.test(data?.park || '') && modelPark(data.park);
    if (!data || !parkId.test(data.park || '') || !clean(data.name, 60, 1) || !clean(data.by ?? '', 40) ||
        (onModel ? !modelPoint(data.point) || (data.mesh !== undefined && !clean(data.mesh, 200, 1))
          : !angle(data.lat, 90) || !angle(data.lng, 180))) return fail(400, 'Name the crown (up to 60 characters) and place it in the park.');
    if (!(await env.VISITOR_LIMIT.limit({key: 'crown/' + net})).success || !(await env.QUEUE_LIMIT.limit({key: 'crowns'})).success) {
      return fail(429, 'Too many new crowns at once. Try again in a minute.');
    }
    const result = await inner('/place', onModel
      ? {park: data.park, name: data.name, by: data.by ?? '', point: data.point, mesh: data.mesh, net}
      : {park: data.park, name: data.name, by: data.by ?? '', lat: data.lat, lng: data.lng, net});
    if (!result.ok || !env.REVIEW_PASSWORD) return result;
    const {crown} = await result.json();
    return json({crown, editKey: await editKey(crown.id)}, 201);
  }
  if (path === '/crowns/edit') {
    if (!env.REVIEW_PASSWORD || !crownId.test(data?.id || '') || !/^[a-f0-9]{64}$/.test(data?.editKey || '')) return fail(403, 'Editing permission required.');
    if (!(await env.CLIP_REQUEST_LIMIT.limit({key: 'crown-edit/' + net})).success) return fail(429, 'Try again in a minute.');
    const bytes = new TextEncoder();
    if (!crypto.subtle.timingSafeEqual(bytes.encode(await editKey(data.id)), bytes.encode(data.editKey))) return fail(403, 'Editing permission required.');
    if (data.action === 'delete') return inner('/edit', {id: data.id, action: 'delete'});
    if (data.action !== 'save' || (data.name === undefined && data.lat === undefined && data.point === undefined) ||
        (data.name !== undefined && !clean(data.name, 60, 1)) ||
        ((data.lat !== undefined || data.lng !== undefined) && (!angle(data.lat, 90) || !angle(data.lng, 180))) ||
        (data.point !== undefined && !modelPoint(data.point)) ||
        (data.mesh !== undefined && (data.point === undefined || !clean(data.mesh, 200, 1)))) return fail(400, 'Check the crown name and position.');
    return inner('/edit', {id: data.id, name: data.name, lat: data.lat, lng: data.lng, point: data.point, mesh: data.mesh});
  }
  if (!data || !crownId.test(data.id || '') || !reasons.includes(data.reason)) return fail(400, 'Choose a crown and a reason.');
  if (!(await env.VISITOR_LIMIT.limit({key: 'flag/' + net})).success) return fail(429, 'Too many flags at once. Try again in a minute.');
  return inner('/flag', {id: data.id, reason: data.reason, net});
}

function withoutCors(original) {
  const response = new Response(original.body, original);
  response.headers.delete('Access-Control-Allow-Origin');
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

const reviewPage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Community crowns · review</title>
<style>
:root{color-scheme:dark;font:16px/1.45 system-ui,sans-serif;background:#161815;color:#f4f4ed}
body{max-width:48rem;margin:2rem auto;padding:0 1rem}h1{font-size:2rem;margin-bottom:.25rem}
article{border-top:1px solid #50554a;padding:.7rem 0 1rem}article.hidden{opacity:.75}
button{font:inherit;padding:.4rem .7rem;border:1px solid #85897b;border-radius:.35rem;background:none;color:inherit;cursor:pointer}
button.keep{background:#f6cd64;color:#211c10;border-color:#f6cd64}small,.meta{color:#cbd0c4}a{color:#f6cd64}
#status{color:#f6cd64;min-height:1.5em}.tools{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.5rem}
</style><main><h1>Community crowns</h1><p class="meta">Flagged and hidden crowns first, then everything placed in the last 14 days.
Three flags from different riders hide a crown. Restoring one keeps it up for good. <a href="/review">Clip review</a> · <a href="/review/scans">LiDAR scans</a></p>
<p id="status" role="status">Loading…</p><section id="list"></section></main>
<script src="/review/crowns.js" defer></script></html>`;

const reviewScript = `(() => {
  const $ = id => document.getElementById(id);
  const words = {'not-an-obstacle': 'not a real obstacle', duplicate: 'duplicate', 'wrong-spot': 'wrong spot', 'bad-name': 'bad name'};
  async function load() {
    const response = await fetch('/review/crowns/list', {cache: 'no-store'});
    if (!response.ok) { $('status').textContent = 'Could not load crowns.'; return; }
    const {crowns} = await response.json();
    $('status').textContent = crowns.length ? '' : 'No flagged or recent crowns.';
    $('list').replaceChildren(...crowns.map(c => {
      const a = document.createElement('article');
      if (c.hidden) a.className = 'hidden';
      const flags = Object.entries(c.reasons).map(([r, n]) => n + ' × ' + (words[r] || r)).join(', ');
      const h = document.createElement('h2'); h.textContent = c.name;
      const p = document.createElement('p'); p.className = 'meta';
      p.textContent = (c.hidden ? 'HIDDEN · ' : c.kept ? 'Kept by you · ' : '') + 'Park ' + c.park + ' · placed by ' + (c.by || 'a rider') +
        ' · ' + new Date(c.created).toLocaleString() + (flags ? ' · flags: ' + flags : '');
      const link = document.createElement('a');
      const page = {'orono-model': 'orono.html', 'st-cloud-model': 'st-cloud.html', 'third-lair-model': 'third-lair/'}[c.park];
      link.href = page !== undefined ? 'https://austinblundell.github.io/orono-skatepark-3d/' + page + '?crown=board:' + c.id
        : 'https://www.google.com/maps/search/?api=1&query=' + c.lat + ',' + c.lng;
      link.target = '_blank'; link.rel = 'noopener';
      link.textContent = page !== undefined ? 'Open on the park page' : 'Spot on Google Maps';
      const tools = document.createElement('div'); tools.className = 'tools';
      if (!c.hidden && !c.point) {
        const edit = document.createElement('button');
        edit.textContent = 'Edit on park map';
        edit.onclick = async () => {
          const reply = await fetch('/review/crowns/editor', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: c.id})});
          if (!reply.ok) { $('status').textContent = 'Could not open editor.'; return; }
          const {editKey} = await reply.json();
          location.assign('https://austinblundell.github.io/orono-skatepark-3d/crowns-3d/?park=' + encodeURIComponent(c.park) + '&crown=c-' + c.id + '#edit=' + editKey);
        };
        tools.append(edit);
      }
      for (const [action, label] of c.hidden ? [['restore', 'Restore'], ['delete', 'Delete']] : [['hide', 'Hide'], ['delete', 'Delete']]) {
        const b = document.createElement('button'); b.textContent = label; if (action === 'restore') b.className = 'keep';
        b.onclick = async () => {
          if (action === 'delete' && !confirm('Delete "' + c.name + '" for good?')) return;
          const r = await fetch('/review/crowns/decision', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: c.id, action})});
          $('status').textContent = r.ok ? 'Saved.' : 'Could not save.';
          load();
        };
        tools.append(b);
      }
      a.append(h, p, link, tools);
      return a;
    }));
  }
  load();
})();`;
