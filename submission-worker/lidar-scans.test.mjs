// Community LiDAR scans for parks and street spots: ticket, binary upload, measurements, photos, credits, flagging, review.
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {gzipSync} from 'node:zlib';
import {timingSafeEqual} from 'node:crypto';
import {LidarScans, maxScansPerPark, maxPhotosPerScan} from './lidar-scans.mjs';
import {CrownBoard} from './crown-board.mjs';
import worker from './worker.mjs';

crypto.subtle.timingSafeEqual ??= (a, b) => a.byteLength === b.byteLength && timingSafeEqual(a, b);

function makeGLB(extra = 0) {
  const json = JSON.stringify({asset: {version: '2.0', generator: 'lidar-test'}, scenes: [{nodes: []}], pad: 'x'.repeat(extra)});
  const enc = new TextEncoder().encode(json);
  const pad = (4 - (enc.length % 4)) % 4;
  const chunkLen = enc.length + pad;
  const total = 12 + 8 + chunkLen;
  const buf = new Uint8Array(total);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, 0x46546c67, true); // glTF
  dv.setUint32(4, 2, true);          // v2
  dv.setUint32(8, total, true);
  dv.setUint32(12, chunkLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // JSON
  buf.set(enc, 20);
  for (let i = 0; i < pad; i++) buf[20 + enc.length + i] = 0x20;
  return buf;
}

function makePLY() {
  return new TextEncoder().encode(
    'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 0 0\n0 1 0\n'
  );
}

function makeOBJ() {
  return new TextEncoder().encode('# test mesh\nv 0 0 0\nv 2 0 0\nv 0 0.5 1\nf 1 2 3\n');
}

function makePNG() {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
}

function makeJPEG() {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
}

function makeWebP() {
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
}

function makeStorage(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    get databaseSize() {
      const {page_count} = db.prepare('PRAGMA page_count').get();
      const {page_size} = db.prepare('PRAGMA page_size').get();
      return page_count * page_size;
    },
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
  };
  return {
    sql,
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const value = fn(); db.exec('COMMIT'); return value; } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  };
}

function setup(t, {limited = false, storageLimit} = {}) {
  const scanStorage = makeStorage(t);
  const crownStorage = makeStorage(t);
  const limit = {limit: async () => ({success: !limited})};
  const env = {
    LIDAR_SCANS: null,
    CROWN_BOARD: null,
    CLIP_REQUEST_LIMIT: limit,
    CLIP_REQUEST_GLOBAL: limit,
    VISITOR_LIMIT: limit,
    QUEUE_LIMIT: limit,
    REVIEW_PASSWORD: 'test-password',
    ...(storageLimit !== undefined ? {SCAN_STORAGE_LIMIT_BYTES: String(storageLimit)} : {}),
  };
  const scansDO = new LidarScans({storage: scanStorage}, env);
  const crownDO = new CrownBoard({storage: crownStorage});
  env.LIDAR_SCANS = {idFromName: name => name, get: () => scansDO};
  env.CROWN_BOARD = {idFromName: name => name, get: () => crownDO};
  let ip = 1;
  const call = (path, {method, body, headers = {}, from, raw} = {}) => {
    const ipHeader = {'CF-Connecting-IP': from || '203.0.113.' + ip++};
    const init = {method: method || (body !== undefined ? 'POST' : 'GET'), headers: {...ipHeader, ...headers}};
    if (raw !== undefined) {
      init.body = raw;
      init.headers['Content-Length'] = String(raw.byteLength);
    } else if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return worker.fetch(new Request('https://scans.test' + path, init), env, {waitUntil() {}});
  };
  return {call, env, scanStorage};
}

async function uploadScan(call, meta, bytes, from) {
  const ticketRes = await call('/scans/tickets', {body: {...meta, size: bytes.byteLength}, from});
  if (!ticketRes.ok) return {ticketRes};
  const ticket = await ticketRes.json();
  const putRes = await call('/scans/upload/' + ticket.id, {method: 'PUT', raw: bytes, from});
  return {ticketRes, ticket, putRes, body: putRes.ok ? await putRes.json() : await putRes.json().catch(() => ({}))};
}

const parkMeta = {
  kind: 'park',
  park: 'us-mn-minneapolis-elliot-park-skatepark',
  name: 'Elliot Park Skatepark',
  town: 'Minneapolis, Minnesota',
  lat: 44.9692,
  lng: -93.2614,
  mapper: 'Alex Skater',
  device: 'iPhone 15 Pro · Scaniverse',
  notes: 'Smooth poured concrete, waxed ledge on west end.',
  format: 'glb',
  encoding: 'identity',
  bounds: {w: 24.5, d: 18.2, h: 2.1},
  transform: {scale: 1, rotX: 0, rotY: 0, rotZ: 0},
  measurements: [
    {label: 'West hubba height', a: [0, 0, 0], b: [0, 0.52, 0]},
    {label: 'Flat ledge length', a: [1, 0.45, 0], b: [4.65, 0.45, 0]},
  ],
};

test('park LiDAR scan uploads in chunks, streams back intact, and awards mapper credits', async t => {
  const {call} = setup(t);
  const glb = makeGLB(600_000); // > 512 KB to test multi-chunk storage and streaming
  const {ticketRes, ticket, putRes, body} = await uploadScan(call, parkMeta, glb);
  assert.equal(ticketRes.status, 201);
  assert.match(ticket.id, /^[0-9a-f]{16}$/);
  assert.match(ticket.editKey, /^[a-f0-9]{64}$/);
  assert.equal(putRes.status, 201);
  assert.equal(body.scan.mapper, 'Alex Skater');
  assert.equal(body.scan.modelPark, 'scan-' + ticket.id + '-model');
  assert.equal(body.scan.measurements.length, 2);
  assert.equal(body.scan.measurements[0].vert, 0.52);
  assert.equal(body.scan.measurements[1].horiz, 3.65);
  assert.equal(body.scan.credits, 12); // 10 base + 2 measurements

  const modelRes = await call('/scans/model/' + ticket.id);
  assert.equal(modelRes.status, 200);
  assert.equal(modelRes.headers.get('X-Scan-Format'), 'glb');
  assert.equal(modelRes.headers.get('X-Scan-Encoding'), 'identity');
  const got = new Uint8Array(await modelRes.arrayBuffer());
  assert.equal(got.byteLength, glb.byteLength);
  assert.deepEqual(got, glb);

  const headRes = await call('/scans/model/' + ticket.id, {method: 'HEAD'});
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('Content-Length'), String(glb.byteLength));

  const summary = await (await call('/scans/summary')).json();
  assert.equal(summary.totalScans, 1);
  assert.equal(summary.byPark[parkMeta.park].mapper, 'Alex Skater');
  assert.equal(summary.byPark[parkMeta.park].latestId, ticket.id);
  assert.equal(summary.mappers[0].mapper, 'Alex Skater');
  assert.equal(summary.mappers[0].credits, 12);
  assert.equal(summary.mappers[0].parks, 1);

  const filtered = await (await call('/scans?park=' + parkMeta.park)).json();
  assert.equal(filtered.scans.length, 1);
  assert.equal(filtered.scans[0].net, undefined, 'uploader network must never leak');
});

test('street spot scan supports gzipped PLY/OBJ, thumbnail, up-to-date photos, and 3D crowns', async t => {
  const {call} = setup(t);
  const plyGz = new Uint8Array(gzipSync(makePLY()));
  const streetMeta = {
    kind: 'street',
    name: 'Central Library 7-Stair',
    town: 'Minneapolis, Minnesota',
    lat: 44.9806,
    lng: -93.2698,
    mapper: 'Alex Skater',
    device: 'iPhone 16 Pro · Polycam',
    format: 'ply',
    encoding: 'gzip',
    bounds: {w: 5.4, d: 4.1, h: 1.55},
    measurements: [{label: '7-stair drop', a: [0, 1.42, 0], b: [2.6, 0, 0]}],
  };
  const {ticket, putRes, body} = await uploadScan(call, streetMeta, plyGz);
  assert.equal(putRes.status, 201);
  assert.equal(body.scan.kind, 'street');
  assert.equal(body.scan.park, 'street-' + ticket.id);
  assert.equal(body.scan.encoding, 'gzip');
  assert.equal(body.scan.rawSize, makePLY().byteLength);

  // Thumbnail upload requires valid editKey and valid image magic
  const badThumb = await call('/scans/thumb/' + ticket.id, {method: 'PUT', raw: makeWebP(), headers: {'X-Edit-Key': '0'.repeat(64)}});
  assert.equal(badThumb.status, 403);
  const fakeImg = await call('/scans/thumb/' + ticket.id, {method: 'PUT', raw: new TextEncoder().encode('<svg></svg>123456'), headers: {'X-Edit-Key': ticket.editKey}});
  assert.equal(fakeImg.status, 422);
  const goodThumb = await call('/scans/thumb/' + ticket.id, {method: 'PUT', raw: makeWebP(), headers: {'X-Edit-Key': ticket.editKey}});
  assert.equal(goodThumb.status, 200);
  const thumbRes = await call('/scans/thumb/' + ticket.id);
  assert.equal(thumbRes.status, 200);
  assert.equal(thumbRes.headers.get('Content-Type'), 'image/webp');

  // Upload reference photos up to maxPhotosPerScan (4), verify 5th is rejected
  const photoPayloads = [makeJPEG(), makePNG(), makeWebP(), makeJPEG()];
  let firstPhotoId;
  for (let i = 0; i < maxPhotosPerScan; i++) {
    const res = await call('/scans/photos/' + ticket.id, {
      method: 'POST', raw: photoPayloads[i],
      headers: {'X-Edit-Key': ticket.editKey, 'X-Photo-Caption': encodeURIComponent('Run-up angle #' + (i + 1)), 'X-Photo-Width': '1200', 'X-Photo-Height': '900'}
    });
    assert.equal(res.status, 201);
    const {photo} = await res.json();
    if (i === 0) firstPhotoId = photo.id;
  }
  const fifth = await call('/scans/photos/' + ticket.id, {method: 'POST', raw: makeJPEG(), headers: {'X-Edit-Key': ticket.editKey}});
  assert.equal(fifth.status, 409);

  const photoGet = await call('/scans/photo/' + ticket.id + '/' + firstPhotoId);
  assert.equal(photoGet.status, 200);
  assert.equal(photoGet.headers.get('Content-Type'), 'image/jpeg');

  // Mapper credits include base 10 + 4*2 photos + 1 measurement = 19
  const mappers = await (await call('/scans/mappers')).json();
  assert.equal(mappers.mappers[0].credits, 19);
  assert.equal(mappers.mappers[0].streets, 1);
  assert.equal(mappers.mappers[0].photos, 4);

  // Also test OBJ upload
  const objRes = await uploadScan(call, {...streetMeta, name: 'Riverfront Curb', format: 'obj', encoding: 'identity'}, makeOBJ());
  assert.equal(objRes.putRes.status, 201);

  // Verify CrownBoard accepts 3D crowns directly on the LiDAR scan's modelPark
  const crownRes = await call('/crowns', {body: {park: body.scan.modelPark, name: '7-stair handrail', by: 'Alex Skater', point: [1.1, 0.9, 0.2], mesh: 'stairs'}});
  assert.equal(crownRes.status, 201);
  const crownsList = await (await call('/crowns?park=' + body.scan.modelPark)).json();
  assert.equal(crownsList.crowns.length, 1);
  assert.deepEqual(crownsList.crowns[0].point, [1.1, 0.9, 0.2]);
});

test('invalid binary scan files and bad metadata are rejected cleanly', async t => {
  const {call} = setup(t);
  for (const bad of [
    {...parkMeta, kind: 'other', size: 100},
    {...parkMeta, mapper: '', size: 100},
    {...parkMeta, name: 'Check https://spam.com', size: 100},
    {kind: 'street', name: 'Spot', town: 'MN', mapper: 'Alex', format: 'glb', size: 100}, // missing lat/lng
    {...parkMeta, format: 'usdz', size: 100},
    {...parkMeta, bounds: {w: -1, d: 2, h: 1}, size: 100},
  ]) {
    assert.equal((await call('/scans/tickets', {body: bad})).status, 400, JSON.stringify(bad));
  }

  // Corrupt GLB rejected on PUT
  const corrupt = await uploadScan(call, parkMeta, new TextEncoder().encode('not a glb file at all 1234567890'));
  assert.equal(corrupt.putRes.status, 422);

  // Corrupt gzip rejected on PUT
  const badGz = await uploadScan(call, {...parkMeta, encoding: 'gzip'}, new Uint8Array(64).fill(0x41));
  assert.equal(badGz.putRes.status, 422);

  // Duplicate park scan file rejected
  const glb = makeGLB(12);
  assert.equal((await uploadScan(call, parkMeta, glb)).putRes.status, 201);
  assert.equal((await uploadScan(call, parkMeta, glb)).putRes.status, 409);
});

test('mapper can edit measurements, remove photos, and delete their scan; others cannot', async t => {
  const {call} = setup(t);
  const {ticket, putRes} = await uploadScan(call, parkMeta, makeGLB(8));
  assert.equal(putRes.status, 201);
  const photo = (await (await call('/scans/photos/' + ticket.id, {method: 'POST', raw: makePNG(), headers: {'X-Edit-Key': ticket.editKey}})).json()).photo;

  assert.equal((await call('/scans/edit', {body: {id: ticket.id, editKey: 'a'.repeat(64), action: 'save', name: 'Hijacked'}})).status, 403);

  const edited = await call('/scans/edit', {
    body: {
      id: ticket.id, editKey: ticket.editKey, action: 'save',
      name: 'Elliot Park · Main Plaza',
      notes: 'Updated after repave.',
      measurements: [{label: 'Rail height', a: [0, 0, 0], b: [0, 0.44, 0]}],
    }
  });
  assert.equal(edited.status, 200);
  const {scan} = await edited.json();
  assert.equal(scan.name, 'Elliot Park · Main Plaza');
  assert.equal(scan.measurements.length, 1);

  const delPhoto = await call('/scans/edit', {body: {id: ticket.id, editKey: ticket.editKey, action: 'delete-photo', photoId: photo.id}});
  assert.equal(delPhoto.status, 200);
  assert.equal((await call('/scans/photo/' + ticket.id + '/' + photo.id)).status, 404);

  const deleted = await call('/scans/edit', {body: {id: ticket.id, editKey: ticket.editKey, action: 'delete'}});
  assert.equal(deleted.status, 200);
  assert.equal((await call('/scans/item/' + ticket.id)).status, 404);
  assert.equal((await call('/scans/model/' + ticket.id)).status, 404);
});

test('three flags from distinct networks hide a scan; owner review can restore or delete it', async t => {
  const {call} = setup(t);
  const {ticket} = await uploadScan(call, parkMeta, makeGLB(4));
  const flag = from => call('/scans/flag', {body: {id: ticket.id, reason: 'broken-scan'}, from});

  assert.equal((await (await flag('198.51.100.1')).json()).status, 'flagged');
  assert.equal((await (await flag('198.51.100.1')).json()).status, 'flagged', 'same IP counts once');
  assert.equal((await (await flag('2001:db8:aaaa:bbbb::1')).json()).status, 'flagged');
  assert.equal((await (await flag('2001:db8:aaaa:bbbb::99')).json()).status, 'flagged', 'same IPv6 /64 counts once');
  assert.equal((await (await flag('198.51.100.3')).json()).status, 'hidden');

  assert.equal((await call('/scans/item/' + ticket.id)).status, 404);
  assert.equal((await (await call('/scans/summary')).json()).totalScans, 0);

  const auth = {Authorization: 'Basic ' + btoa('owner:test-password'), Origin: 'https://scans.test'};
  assert.equal((await call('/review/scans/list')).status, 401);
  const list = await (await call('/review/scans/list', {headers: auth})).json();
  assert.equal(list.scans.length, 1);
  assert.equal(list.scans[0].hidden, true);
  assert.deepEqual(list.scans[0].reasons, {'broken-scan': 3});

  // Wrong origin rejected
  assert.equal((await call('/review/scans/decision', {body: {id: ticket.id, action: 'restore'}, headers: {...auth, Origin: 'https://evil.test'}})).status, 403);
  // Restore makes it live and kept=1
  assert.equal((await call('/review/scans/decision', {body: {id: ticket.id, action: 'restore'}, headers: auth})).status, 200);
  assert.equal((await call('/scans/item/' + ticket.id)).status, 200);
  // A 4th flag does not re-hide a restored scan
  assert.equal((await (await flag('198.51.100.4')).json()).status, 'flagged');
  assert.equal((await call('/scans/item/' + ticket.id)).status, 200);

  // Owner delete removes permanently
  assert.equal((await call('/review/scans/decision', {body: {id: ticket.id, action: 'delete'}, headers: auth})).status, 200);
  assert.equal((await call('/scans/item/' + ticket.id)).status, 404);
});

test(`a park holds at most ${maxScansPerPark} scans and enforces storage and rate limits`, async t => {
  const {call} = setup(t);
  for (let i = 0; i < maxScansPerPark; i++) {
    const res = await uploadScan(call, {...parkMeta, name: 'Scan ' + i}, makeGLB(i + 1));
    assert.equal(res.putRes.status, 201);
  }
  const extra = await call('/scans/tickets', {body: {...parkMeta, size: 100}});
  assert.equal(extra.status, 409);

  // Storage limit test
  const tight = setup(t, {storageLimit: 50_000});
  const bigRes = await tight.call('/scans/tickets', {body: {...parkMeta, size: 60_000}});
  assert.equal(bigRes.status, 507);

  // Rate limit test
  const limited = setup(t, {limited: true});
  assert.equal((await limited.call('/scans/tickets', {body: {...parkMeta, size: 100}})).status, 429);
});
