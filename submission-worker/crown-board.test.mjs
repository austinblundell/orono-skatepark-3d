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
        if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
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

test('a placer can rename, move and remove their crown; the owner can edit an older crown', async t => {
  const {call} = setup(t);
  const first = await (await call('/crowns', spine)).json();
  const second = await (await call('/crowns', {...spine, name: 'Rail'})).json();
  const edit = changes => call('/crowns/edit', {id: first.crown.id, editKey: first.editKey, action: 'save', ...changes});
  const list = await (await call('/crowns?park=' + spine.park)).json();
  assert.ok(!JSON.stringify(list).includes(first.editKey));
  assert.equal((await edit({editKey: second.editKey, name: 'Changed'})).status, 403);
  assert.equal((await edit({editKey: '', action: 'delete'})).status, 403);
  assert.equal((await edit({lat: 100, lng: 20})).status, 400);
  assert.equal((await edit({name: '   '})).status, 400);
  assert.equal((await edit({name: 'North rail'})).status, 200);
  const moved = await (await edit({lat: 48, lng: -122})).json();
  assert.deepEqual(moved.crown, {...first.crown, name: 'North rail', lat: 48, lng: -122});
  const path = '/review/crowns/editor';
  const auth = {Authorization: 'Basic ' + btoa('owner:test-password'), Origin: 'https://crowns.test'};
  assert.equal((await call(path, {id: first.crown.id})).status, 401);
  const grant = await (await call(path, {id: first.crown.id}, {headers: auth})).json();
  assert.equal((await edit({editKey: grant.editKey, action: 'delete'})).status, 200);
  assert.deepEqual((await (await call('/crowns/counts')).json()).counts, {[spine.park]: 1});
  assert.equal((await edit({name: 'Missing'})).status, 404);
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

test('the clip queue can look up a live crown but not a hidden one', async t => {
  const {call, env} = setup(t);
  const board = env.CROWN_BOARD.get(env.CROWN_BOARD.idFromName("crowns"));
  const placed = await (await call('/crowns', {park: 'zz-test-park', name: 'Ledge', by: 'Rider', lat: 45, lng: -93})).json();
  const look = id => board.fetch(new Request('https://crowns.internal/crown?id=' + id));
  assert.deepEqual((await (await look(placed.crown.id)).json()).crown, placed.crown);
  assert.equal((await look('0000000000000000')).status, 404);
  for (let i = 0; i < 3; i++) await call('/crowns/flag', {id: placed.crown.id, reason: 'duplicate'});
  assert.equal((await look(placed.crown.id)).status, 404);
});

test('a crown on a hand-built park page keeps its spot on the 3D model', async t => {
  const {call} = setup(t);
  const on = {park: 'zz-test-model', name: 'Ledge', by: 'Rider', point: [1.5, 0.25, -3], mesh: 'Concrete_12'};
  assert.equal((await call('/crowns', {...on, point: [1, 2]})).status, 400);
  assert.equal((await call('/crowns', {...on, point: [1, 2, 1e6]})).status, 400);
  assert.equal((await call('/crowns', {...on, point: undefined, lat: 45, lng: -93})).status, 400);
  assert.equal((await call('/crowns', {...on, mesh: 'bad\nmesh'})).status, 400);
  const placed = await call('/crowns', on);
  assert.equal(placed.status, 201);
  const {crown, editKey} = await placed.json();
  assert.deepEqual([crown.point, crown.mesh, crown.lat, crown.lng], [[1.5, 0.25, -3], 'Concrete_12', 0, 0]);
  const list = await (await call('/crowns?park=zz-test-model')).json();
  assert.deepEqual(list.crowns.map(c => [c.name, c.point, c.mesh]), [['Ledge', [1.5, 0.25, -3], 'Concrete_12']]);
  const moved = await call('/crowns/edit', {id: crown.id, editKey, action: 'save', point: [2, 0, 2], mesh: 'Concrete_9'});
  assert.equal(moved.status, 200);
  assert.deepEqual((await moved.json()).crown.point, [2, 0, 2]);
  assert.equal((await call('/crowns/edit', {id: crown.id, editKey, action: 'save', mesh: 'Only_mesh'})).status, 400);
  const map = await call('/crowns', {park: 'zz-test-park', name: 'Map crown', by: '', lat: 45, lng: -93});
  assert.equal((await map.json()).crown.point, undefined, 'map crowns carry no model point');
});

test('the park picker can look up which park crowns are at, and the visitor state', async t => {
  const {call} = setup(t);
  const {crown} = await (await call('/crowns', spine)).json();
  const where = await (await call('/crowns/where?ids=' + crown.id + ',0123456789abcdef,bad')).json();
  assert.deepEqual(where.parks, {[crown.id]: spine.park});
  assert.deepEqual((await (await call('/crowns/where')).json()).parks, {});
  // Node requests carry no Cloudflare location.
  assert.deepEqual(await (await call('/crowns/region')).json(), {region: null});
});

test('rider names and credits reject obvious spam before publication or rename', async t => {
  const {call} = setup(t);
  for (const change of [{name: '!!!'}, {name: 'https://example.com'}, {by: 'www.example.net'},
    {name: 'Ledge\u202e'}, {name: 'AAAAAAAAAAAA'}]) {
    assert.equal((await call('/crowns', {...spine, ...change})).status, 400);
  }
  const placed = await (await call('/crowns', {...spine, name: 'Escalón nº 2'})).json();
  const edit = {action: 'save', id: placed.crown.id, editKey: placed.editKey};
  assert.equal((await call('/crowns/edit', {...edit, name: 'example.com'})).status, 400);
  assert.equal((await call('/crowns/edit', {...edit, point: [1,2,3]})).status, 400);
  const list = await (await call('/crowns?park=' + spine.park)).json();
  assert.deepEqual(list.crowns, [placed.crown]);
});

test('a nearby name collision is blocked per park, including a move, but other obstacles can share a name', async t => {
  const {call} = setup(t);
  const first = await (await call('/crowns', spine)).json();
  const repeated = {...spine, name: '  SP-ine! ', lng: spine.lng + .000005};
  assert.equal((await call('/crowns', repeated)).status, 409);
  assert.equal((await call('/crowns', {...repeated, park: 'different'})).status, 201);
  const second = await (await call('/crowns', {...spine, lat: spine.lat + .000025})).json();
  const move = {action: 'save', id: second.crown.id, editKey: second.editKey, lat: spine.lat, lng: spine.lng};
  assert.equal((await call('/crowns/edit', move)).status, 409);
  assert.equal((await call('/crowns/edit', {...move, name: 'West ledge'})).status, 200);
  assert.equal((await call('/crowns/edit', {action: 'save', id: first.crown.id, editKey: first.editKey, name: 'Spine!'})).status, 200);
  assert.equal((await (await call('/crowns/counts')).json()).counts[spine.park], 2);
});

test('duplicate model points use all three coordinates and exclude hidden crowns', async t => {
  const {call} = setup(t);
  const spot = {park: 'third-lair-model', name: 'Rail', point: [4,1,2]};
  const {crown, editKey} = await (await call('/crowns', spot)).json();
  assert.equal((await call('/crowns', {...spot, point: [4.2,1.1,2.3]})).status, 409);
  assert.equal((await call('/crowns', {...spot, point: [4,3,2]})).status, 201);
  assert.equal((await call('/crowns/edit', {id: crown.id, editKey, action: 'save', lat: 1, lng: 2})).status, 400);
  for (let i = 0; i < 3; i++) await call('/crowns/flag', {id: crown.id, reason: 'wrong-spot'});
  assert.equal((await call('/crowns', spot)).status, 201);
});
