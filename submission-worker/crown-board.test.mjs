// Community crowns: place, list, flag, hide, restore. SQLite is real; the Durable Object wrapper is a local fake.
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {CrownBoard, maxCrownsPerPark} from './crown-board.mjs';
import worker from './worker.mjs';
import {timingSafeEqual} from 'node:crypto';

// Cloudflare adds crypto.subtle.timingSafeEqual; Node has the same check in node:crypto.
crypto.subtle.timingSafeEqual ??= (a, b) => a.byteLength === b.byteLength && timingSafeEqual(a, b);

function setup(t, {limited = false} = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const storage = {
    sql: {
      exec(query, ...params) {
        if (!params.length && query.includes('CREATE TABLE')) { db.exec(query); return; }
        const statement = db.prepare(query);
        if (/^\s*SELECT/i.test(query)) {
          const rows = statement.all(...params);
          return {toArray: () => rows, one() { assert.equal(rows.length, 1); return rows[0]; }};
        }
        const {changes} = statement.run(...params);
        return {rowsWritten: changes, toArray: () => []};
      }
    },
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const value = fn(); db.exec('COMMIT'); return value; } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
  const board = new CrownBoard({storage});
  const limit = {limit: async () => ({success: !limited})};
  const env = {
    CROWN_BOARD: {idFromName: name => name, get: () => board},
    CLIP_REQUEST_LIMIT: limit, VISITOR_LIMIT: limit, QUEUE_LIMIT: limit, REVIEW_PASSWORD: 'test-password'
  };
  let ip = 1;
  const call = (path, body, {from, headers = {}} = {}) => worker.fetch(new Request('https://crowns.test' + path, body === undefined
    ? {headers: {'CF-Connecting-IP': from || '203.0.113.' + ip++, ...headers}}
    : {method: 'POST', headers: {'Content-Type': 'application/json', 'CF-Connecting-IP': from || '203.0.113.' + ip++, ...headers},
       body: JSON.stringify(body)}), env, {waitUntil() {}});
  return {call, env};
}

const spine = {park: 'us-nv-north-las-vegas-craig-ranch', name: 'Spine', by: 'Austin', lat: 36.2365, lng: -115.1606};

test('a placed crown is live for everyone, with credit', async t => {
  const {call} = setup(t);
  const placed = await call('/crowns', spine);
  assert.equal(placed.status, 201);
  const {crown} = await placed.json();
  assert.match(crown.id, /^[0-9a-f]{16}$/);
  assert.equal(crown.by, 'Austin');
  const list = await (await call('/crowns?park=' + spine.park)).json();
  assert.deepEqual(list.crowns.map(c => [c.name, c.by]), [['Spine', 'Austin']]);
  assert.equal(list.crowns[0].net, undefined, 'the placer network is never sent out');
  const other = await (await call('/crowns?park=co-denver-other')).json();
  assert.equal(other.crowns.length, 0);
});

test('bad input is refused', async t => {
  const {call} = setup(t);
  for (const bad of [{...spine, name: ''}, {...spine, name: 'x'.repeat(61)}, {...spine, name: '<b>'}, {...spine, lat: 91},
                     {...spine, park: 'Not A Park'}, {...spine, by: 'y'.repeat(41)}]) {
    assert.equal((await call('/crowns', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('/crowns/flag', {id: 'nope', reason: 'duplicate'})).status, 400);
});

test(`a park holds at most ${maxCrownsPerPark} crowns`, async t => {
  const {call} = setup(t);
  for (let i = 0; i < maxCrownsPerPark; i++) assert.equal((await call('/crowns', {...spine, name: 'Crown ' + i})).status, 201);
  assert.equal((await call('/crowns', {...spine, name: 'One too many'})).status, 409);
});

test('three flags from different networks hide a crown; one network counts once; the owner can restore it', async t => {
  const {call} = setup(t);
  const {crown} = await (await call('/crowns', spine)).json();
  const flag = from => call('/crowns/flag', {id: crown.id, reason: 'not-an-obstacle'}, {from});
  assert.equal((await (await flag('198.51.100.1')).json()).status, 'flagged');
  assert.equal((await (await flag('198.51.100.1')).json()).status, 'flagged');
  assert.equal((await (await flag('2001:db8:1:2::1')).json()).status, 'flagged');
  assert.equal((await (await flag('2001:db8:1:2::99')).json()).status, 'flagged', 'same IPv6 /64 is one network');
  assert.equal((await (await flag('198.51.100.3')).json()).status, 'hidden');
  assert.equal((await (await call('/crowns?park=' + spine.park)).json()).crowns.length, 0);
  assert.deepEqual((await (await call('/crowns/counts')).json()).counts, {});

  const auth = {Authorization: 'Basic ' + btoa('owner:test-password'), Origin: 'https://crowns.test'};
  assert.equal((await call('/review/crowns/list')).status, 401);
  const review = await (await call('/review/crowns/list', undefined, {headers: auth})).json();
  assert.equal(review.crowns[0].hidden, true);
  assert.deepEqual(review.crowns[0].reasons, {'not-an-obstacle': 3});
  assert.equal((await call('/review/crowns/decision', {id: crown.id, action: 'restore'}, {headers: {...auth, Origin: 'https://evil.test'}})).status, 403);
  assert.equal((await call('/review/crowns/decision', {id: crown.id, action: 'restore'}, {headers: auth})).status, 200);
  assert.equal((await (await call('/crowns?park=' + spine.park)).json()).crowns.length, 1);
  assert.deepEqual((await (await call('/crowns/counts')).json()).counts, {[spine.park]: 1});
  assert.equal((await (await flag('198.51.100.4')).json()).status, 'flagged', 'a restored crown stays up');
  assert.equal((await call('/review/crowns/decision', {id: crown.id, action: 'delete'}, {headers: auth})).status, 200);
  assert.equal((await (await call('/crowns?park=' + spine.park)).json()).crowns.length, 0);
  assert.deepEqual((await (await call('/crowns/counts')).json()).counts, {});
});

test('rate limits apply to placing and flagging', async t => {
  const {call} = setup(t, {limited: true});
  assert.equal((await call('/crowns', spine)).status, 429);
  assert.equal((await call('/crowns/flag', {id: '0123456789abcdef', reason: 'duplicate'})).status, 429);
});
