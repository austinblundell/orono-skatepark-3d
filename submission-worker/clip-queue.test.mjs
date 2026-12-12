// Run with Node 22.13+ and ffmpeg. SQLite is real; only the Durable Object
// storage wrapper, clock and external mail/GitHub transports are local fakes.
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ClipQueue} from './clip-queue.mjs';
import {day} from './clip-http.mjs';
import {inspectClip} from './clip-media.mjs';
import worker from './worker.mjs';
import {isOwner} from './review-auth.mjs';
import {timingSafeEqual} from 'node:crypto';
// Cloudflare adds crypto.subtle.timingSafeEqual; Node has the same check in node:crypto.
crypto.subtle.timingSafeEqual ??= (a, b) => a.byteLength === b.byteLength && timingSafeEqual(a, b);

const sample = readFileSync(new URL('../crowns/manny-pad-try-1.mp4', import.meta.url));
const config = JSON.parse(readFileSync(new URL('./wrangler.jsonc', import.meta.url)));
function setup(t, extra = {REVIEW_CLIPS: 'on'}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let alarm = null;
  const storage = {
    sql: {
      get databaseSize() {
        return db.prepare('SELECT (page_count - freelist_count) * page_size AS bytes FROM pragma_page_count, pragma_freelist_count, pragma_page_size').get().bytes;
      },
      exec(query, ...params) {
        if (!params.length && query.includes('CREATE TABLE')) { db.exec(query); return; }
        const rows = db.prepare(query).all(...params);
        return {toArray: () => rows, one() { assert.equal(rows.length, 1); return rows[0]; }};
      }
    },
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const value = fn(); db.exec('COMMIT'); return value; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    getAlarm: async () => alarm, setAlarm: async at => { alarm = at; }, deleteAlarm: async () => { alarm = null; }
  };
  let ready;
  const ctx = {storage, blockConcurrencyWhile: fn => { ready = fn(); }};
  const q = new ClipQueue(ctx, {...config.vars, GITHUB_TOKEN: 'test', REVIEW_PASSWORD: 'test-password', RESEND_API_KEY: 'test-key', REVIEW_EMAIL: 'owner@example.org', ...extra});
  const reserve = data => q.reserve({spot: 'the-gap', size: sample.length, skater: 'Clip skater',
    trick: 'Kickflip', suggestedPoints: 500, ...data});
  const put = (id, bytes = sample) => q.fetch(new Request('https://park.test/clips/upload/' + id, {method: 'PUT', body: bytes}));
  const restart = async () => {
    const queue = new ClipQueue(ctx, q.env);
    await ready;
    return queue;
  };
  return {q, db, reserve, put, storage, restart};
}

test('admit anonymously, retain privately until reviewed, publish score and ranged video, remove bytes', async t => {
  const {q, db, reserve, put} = setup(t);
  const {id} = await (await reserve({points: 90000, state: 'scored'})).json();
  assert.equal((await put(id)).status, 201);
  assert.equal((await put(id)).status, 200);
  assert.deepEqual(await q.feed().json(), {pending: [{spot: 'the-gap', count: 1}], scores: []});
  const get = new Request('https://park.test', {headers: {Range: 'bytes=524286-524296'}});
  assert.equal(q.video(get, id, false).status, 404);
  assert.deepEqual(Buffer.from(await q.video(get, id, true).arrayBuffer()), sample.subarray(524286, 524297));
  const {id: other} = await (await reserve()).json();
  assert.equal((await put(other)).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clips').get().n, 1);
  assert.equal(q.review({action: 'score', points: -1}, id).status, 400);
  assert.equal(q.review({action: 'score', points: 1234}, id).status, 200);
  assert.equal(q.review({action: 'reject'}, id).status, 400);
  const {created} = db.prepare('SELECT created FROM clips WHERE id=?').get(id);
  assert.deepEqual(await q.feed().json(), {pending: [], scores: [{id, spot: 'the-gap', skater: 'Clip skater', trick: 'Kickflip', points: 1234, provisional: 0, created}]});
  assert.equal(q.video(get, id, false).status, 206);
  const full = await q.video(new Request('https://park.test'), id, false).arrayBuffer();
  assert.deepEqual(Buffer.from(full), sample);
  q.review({action: 'remove'}, id);
  assert.equal(q.video(get, id, false).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM media').get().n, 0);
});

test('require a trick and a skater name, take a suggested score only if it is whole, before consuming a reservation', async t => {
  const {db, reserve} = setup(t);
  for (const trick of [undefined, null, '', '   ', 'a'.repeat(81), 'Nose\nslide', 5]) {
    assert.equal((await reserve({trick})).status, 400);
  }
  for (const skater of [undefined, null, '', '   ', 'a'.repeat(41), 'Ann\nB', 5]) {
    assert.equal((await reserve({skater})).status, 400);
  }
  for (const suggestedPoints of ['', '10', -1, 1.5, 100000000]) {
    assert.equal((await reserve({suggestedPoints})).status, 400);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clips').get().n, 0);
  assert.equal((await reserve({trick: 'a'.repeat(80), suggestedPoints: 99999999})).status, 201);
  // The upload form no longer asks for a score.
  const {id} = await (await reserve({suggestedPoints: undefined, skater: '  Ann  '})).json();
  assert.deepEqual({...db.prepare('SELECT skater, suggestedPoints FROM clips WHERE id=?').get(id)}, {skater: 'Ann', suggestedPoints: null});
});

test('keep submissions private and publish the reviewer’s choice of trick and score', async t => {
  for (const [edits, expectedTrick, expectedPoints] of [
    [{}, 'Noseslide', 300], [{trick: '  Tailslide  '}, 'Tailslide', 300],
    [{points: 375}, 'Noseslide', 375], [{trick: 'Crooked grind', points: 875}, 'Crooked grind', 875]
  ]) {
    const {q, reserve, put} = setup(t);
    const {id} = await (await reserve({trick: '  Noseslide  ', suggestedPoints: 0})).json();
    await put(id);
    const list = await (await q.fetch(new Request('https://park.test/review/list'))).json();
    assert.equal(list.clips[0].submittedTrick, 'Noseslide');
    assert.equal(list.clips[0].suggestedPoints, 0);
    assert.equal(list.clips[0].points, null);
    assert.deepEqual(await q.feed().json(), {pending: [{spot: 'the-gap', count: 1}], scores: []});
    assert.equal(q.review({action: 'edit', trick: 'Tailslide'}, id).status, 409);
    assert.equal(q.review({action: 'score', trick: ' '}, id).status, 400);
    assert.equal(q.review({action: 'score', points: null}, id).status, 400);
    const decision = {action: 'score', ...edits};
    assert.equal(q.review(decision, id).status, 200);
    assert.equal(q.review(decision, id).status, 200);
    assert.equal(q.review({action: 'score', trick: 'Another trick', points: expectedPoints}, id).status, 409);
    const provisional = Number(expectedPoints === 300);
    assert.deepEqual((await q.feed().json()).scores, [{id, spot: 'the-gap', skater: 'Clip skater', trick: expectedTrick, points: expectedPoints, provisional, created: list.clips[0].created}]);
    assert.equal(q.review({action: 'edit', trick: 'Front board'}, id).status, 200);
    assert.equal((await q.feed().json()).scores[0].provisional, provisional);
    assert.equal(q.review({action: 'edit', points: 250}, id).status, 200);
    const edited = (await (await q.fetch(new Request('https://park.test/review/list'))).json()).clips[0];
    assert.deepEqual([edited.trick, edited.points, edited.provisional, edited.submittedTrick, edited.suggestedPoints], ['Front board', 250, 0, 'Noseslide', 0]);
  }
});

test('existing clips survive the metadata migration and can be reviewed without a suggested score', async t => {
  const {db, reserve, put, restart} = setup(t);
  const {id} = await (await reserve()).json();
  await put(id);
  db.exec('ALTER TABLE clips DROP COLUMN submittedTrick; ALTER TABLE clips DROP COLUMN suggestedPoints; ALTER TABLE clips DROP COLUMN trick');
  db.exec("CREATE TABLE attempts (source TEXT, at INTEGER); INSERT INTO attempts VALUES ('old-network', 1)");
  const upgraded = await restart();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='attempts'").get().n, 0);
  const {clips} = await (await upgraded.fetch(new Request('https://park.test/review/list'))).json();
  assert.equal(clips[0].state, 'pending');
  assert.equal(clips[0].submittedTrick, null);
  assert.equal(clips[0].suggestedPoints, null);
  assert.deepEqual(Buffer.from(await upgraded.video(new Request('https://park.test'), id, true).arrayBuffer()), sample);
  assert.equal(upgraded.review({action: 'score', points: 75}, id).status, 200);
  assert.deepEqual((await upgraded.feed().json()).scores, [{id, spot: 'the-gap', skater: 'Clip skater', trick: null, points: 75, provisional: 0, created: clips[0].created}]);
});

test('reset existing published scores once and keep upload order through later score edits', async t => {
  const {db, restart} = setup(t);
  db.exec('ALTER TABLE clips DROP COLUMN provisional');
  const insert = db.prepare(`INSERT INTO clips (id,spot,spotName,skater,size,state,created,points,suggestedPoints)
    VALUES (?, 'the-gap', 'The Gap', 'Skater', 1, ?, ?, ?, 500)`);
  insert.run('older', 'scored', 100, 5000);
  insert.run('newer-b', 'scored', 200, 500);
  insert.run('newer-a', 'scored', 200, 300);
  insert.run('unreviewed', 'pending', 300, null);
  const queue = await restart();
  const feed = await queue.feed().json();
  assert.deepEqual(feed.pending, [{spot: 'the-gap', count: 1}]);
  assert.deepEqual(feed.scores.map(clip => [clip.id, clip.created, clip.points, clip.provisional]), [
    ['newer-a', 200, 300, 1], ['newer-b', 200, 300, 1], ['older', 100, 300, 1]
  ]);
  const pending = db.prepare("SELECT points,provisional,suggestedPoints FROM clips WHERE id='unreviewed'").get();
  assert.deepEqual({...pending}, {points: null, provisional: 0, suggestedPoints: 500});
  assert.equal(queue.review({action: 'edit', points: 900}, 'older').status, 200);
  const persisted = await (await restart()).feed().json();
  assert.deepEqual(persisted.scores.map(clip => [clip.id, clip.points, clip.provisional]), [
    ['newer-a', 300, 1], ['newer-b', 300, 1], ['older', 900, 0]
  ]);
});

test('one network can submit 201 eight-second clips through the public routes before any review', async t => {
  const {q, db} = setup(t);
  const dir = mkdtempSync(join(tmpdir(), 'crown-upload-batch-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'take.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:rate=1:duration=8',
    '-metadata', 'comment=take-000', file]);
  const video = readFileSync(file);
  const marker = video.indexOf('take-000');
  assert.ok(marker >= 0);
  const flatground = {id: 'suggested-1-2-3-4', name: 'Flatground', mesh: 'concrete', point: [0, 0, 0]};
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://api.github.com/repos/austinblundell/orono-skatepark-3d/issues/42');
    return Response.json({...OronoSpotRecords.issueFields(flatground, 'suggest'), number: 42, state: 'open'});
  });

  const env = {...q.env, CLIP_QUEUE: {idFromName: () => 'orono', get: () => q}};
  const requests = new Map();
  for (const {name, simple} of config.ratelimits) {
    env[name] = {limit({key}) {
      const counter = name + '/' + key;
      const count = (requests.get(counter) || 0) + 1;
      requests.set(counter, count);
      return {success: count <= simple.limit};
    }};
  }
  const previousCaches = globalThis.caches;
  globalThis.caches = {default: {delete: async () => true}};
  t.after(() => { globalThis.caches = previousCaches; });
  const post = (path, method, type, body) => worker.fetch(new Request('https://park.test/clips/' + path, {
    method, headers: {'Content-Type': type, 'CF-Connecting-IP': '192.0.2.1'}, body
  }), env, {waitUntil() {}});
  for (let i = 0; i < 201; i++) {
    if (i === 101) requests.clear(); // Start the second simulated minute.
    video.write(String(i).padStart(3, '0'), marker + 5);
    const ticket = await post('tickets', 'POST', 'application/json', JSON.stringify({
      spot: flatground.id, issue: 42, size: video.length, trick: 'Shuvit to Nose Manual', skater: 'Rider ' + i
    }));
    assert.equal(ticket.status, 201);
    const {id} = await ticket.json();
    assert.equal((await post('upload/' + id, 'PUT', 'application/octet-stream', video)).status, 201);
  }
  assert.deepEqual((await q.feed().json()).pending, [{spot: flatground.id, count: 201}]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clips WHERE duration=8').get().n, 201);
});

test('parallel tickets hold bytes until failure or expiry, and intake can still be paused', async t => {
  const {q, db, reserve, put, storage} = setup(t);
  assert.equal((await reserve({spot: 'made-up'})).status, 400);
  assert.equal((await reserve({size: 50_000_001})).status, 413);
  q.env.CLIP_STORAGE_LIMIT_BYTES = storage.sql.databaseSize + 16;
  const tickets = await Promise.all([reserve({size: 8}), reserve({size: 9}), reserve({size: 8})]);
  assert.deepEqual(tickets.map(r => r.status), [201, 507, 201]);
  assert.equal((await reserve({size: 1})).status, 429);
  assert.equal((await put((await tickets[0].json()).id, new Uint8Array(8))).status, 422);
  assert.equal((await reserve({size: 9})).status, 507);
  assert.equal((await put((await tickets[2].json()).id, new Uint8Array(9))).status, 400);
  assert.equal((await reserve({size: 16})).status, 201);
  db.prepare('UPDATE clips SET created=0').run();
  assert.equal((await reserve({size: 16})).status, 201);
  assert.deepEqual(await q.feed().json(), {pending: [], scores: []});
  db.exec('UPDATE control SET paused=1');
  assert.equal((await reserve({size: 1})).status, 503);
});

test('pending and published footage consume storage until removed', async t => {
  const {q, db, reserve, put, storage} = setup(t);
  const {id} = await (await reserve()).json();
  assert.equal((await put(id)).status, 201);
  q.env.CLIP_STORAGE_LIMIT_BYTES = storage.sql.databaseSize + sample.length - 1;
  assert.equal((await reserve()).status, 507);
  q.review({action: 'score', points: 10}, id);
  assert.equal((await reserve()).status, 507);
  q.review({action: 'remove'}, id);
  const retry = await reserve();
  assert.equal(retry.status, 201);
  assert.equal((await put((await retry.json()).id)).status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clips').get().n, 1);
});

test('storage exhaustion during the transfer rolls back footage, ticket and notification', async t => {
  const {q, db, reserve, put, storage} = setup(t);
  // The raw file fits at admission. The actual SQLite pages and indexes can exceed that budget.
  q.env.CLIP_STORAGE_LIMIT_BYTES = storage.sql.databaseSize + sample.length;
  const first = await reserve();
  assert.equal(first.status, 201);
  assert.equal((await put((await first.json()).id)).status, 507);
  // An account or per-object provider limit can also be reached before any configured budget.
  delete q.env.CLIP_STORAGE_LIMIT_BYTES;
  db.exec(`CREATE TRIGGER backend_full BEFORE INSERT ON media WHEN NEW.part = 1
    BEGIN SELECT RAISE(ABORT, 'database or disk is full: SQLITE_FULL'); END`);
  const retry = await reserve();
  assert.equal(retry.status, 201);
  const response = await put((await retry.json()).id);
  assert.equal(response.status, 507);
  assert.match((await response.json()).message, /storage/);
  for (const table of ['media', 'clips', 'clip_emails']) {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n, 0);
  }
  db.exec('DROP TRIGGER backend_full');
  const {id} = await (await reserve()).json();
  assert.equal((await put(id)).status, 201);
});

test('send a separate email for each accepted clip, including reviewed clips and independent retries', async t => {
  const {q, db, reserve, put, storage} = setup(t);
  const spot = {id:'suggested-1-2-3-4', name:'Picnic ledge', mesh:'ledge', point:[1,2,3]};
  const mail = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/issues/42')) return Response.json({...OronoSpotRecords.issueFields(spot, 'suggest'), number:42, state:'open'});
    assert.equal(url, 'https://api.resend.com/emails');
    const body = JSON.parse(init.body);
    assert.deepEqual(body.to, ['owner@example.org']);
    assert.match(body.text, /\/review\/open#[a-f0-9]{64}/);
    assert.doesNotMatch(body.text + body.subject, /Clip skater|Picnic ledge/);
    mail.push({key: init.headers['Idempotency-Key'], body});
    return new Response(null, {status: mail.length === 1 ? 503 : 200});
  });
  assert.equal((await reserve({spot:'suggested-4-3-2-1', issue:42})).status, 400);
  const {id} = await (await reserve({spot:spot.id, issue:42})).json();
  assert.equal((await put(id)).status, 201);
  await q.alarm();
  assert.equal(mail.length, 1);
  assert.ok(await storage.getAlarm() > Date.now());
  assert.equal(db.prepare('SELECT notified FROM clips WHERE id=?').get(id).notified, 0);
  const second = await (await reserve({spot:'black-ledge'})).json();
  await put(second.id);
  // Scoring the second and rejecting the first must not erase either upload alert.
  q.review({action:'score', points:500}, second.id);
  q.review({action:'reject'}, id);
  assert.ok(await storage.getAlarm() <= Date.now());
  await q.alarm();
  assert.equal(mail.length, 2);
  assert.equal(mail[1].key, 'clip-' + second.id);
  assert.match(mail[1].body.subject, /Black Ledge/);
  assert.equal(db.prepare('SELECT notified FROM clips WHERE id=?').get(second.id).notified, 1);
  assert.equal((await put(second.id)).status, 200);
  await q.alarm();
  assert.equal(mail.length, 2);
  db.exec('UPDATE clip_emails SET retryAt=0');
  await q.alarm();
  assert.equal(mail.length, 3);
  assert.deepEqual(mail[2], mail[0]);
  assert.notEqual(mail[0].body.text, mail[1].body.text);
  await q.alarm();
  assert.equal(mail.length, 3);
  assert.equal(await storage.getAlarm(), null);
});

test('upgrade wakes the old timer and catches up each unsent pending clip exactly once', async t => {
  const {db, storage, restart} = setup(t);
  db.exec(`DROP TABLE clip_emails;
    ALTER TABLE control ADD COLUMN nextNotice INTEGER NOT NULL DEFAULT 0;
    INSERT INTO clips (id,spot,spotName,skater,size,state,created,notified) VALUES
      ('a','black-ledge','Black Ledge','A',1,'pending',1,0),
      ('b','black-ledge','Black Ledge','B',1,'pending',2,0),
      ('c','black-ledge','Black Ledge','C',1,'pending',3,1)`);
  const oldTimer = Date.now() + day / 4;
  db.prepare('UPDATE control SET nextNotice=?').run(oldTimer);
  await storage.setAlarm(oldTimer);
  const mail = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    mail.push(init.headers['Idempotency-Key']);
    return Response.json({id:'sent'});
  });
  const upgraded = await restart();
  assert.ok(await storage.getAlarm() <= Date.now());
  await upgraded.alarm();
  assert.ok(await storage.getAlarm() <= Date.now());
  await (await restart()).alarm();
  await (await restart()).alarm();
  assert.deepEqual(mail, ['clip-a','clip-b']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clips WHERE notified=0').get().n, 0);
  assert.equal(await storage.getAlarm(), null);
});

test('server accepts exactly 30 seconds and rejects longer video or audio, audio-only files and unreadable media', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'crown-clip-test-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  for (const [name,seconds,audioOnly] of [['exact',30,false],['over',30.2,false],['audio',2,true]]) {
    const path = join(dir, name + '.mp4');
    const src = audioOnly ? 'sine=frequency=440' : 'color=black:size=32x32:rate=10';
    execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i',src,'-t',String(seconds),path]);
    const info = await inspectClip(readFileSync(path));
    if (name === 'exact') assert.equal(info.duration, 30);
    else assert.ok(info.error);
  }
  const mixed = join(dir, 'mixed.mp4');
  execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i','color=black:size=32x32:rate=1:duration=1',
    '-f','lavfi','-i','sine=duration=31',mixed]);
  assert.ok((await inspectClip(readFileSync(mixed))).error);
});

test('only owner routes can review or fetch pending bytes; missing email cannot silently accept a submission', async () => {
  const limiter = {limit: async () => ({success:true})};
  const env = {CLIP_QUEUE:{}, VISITOR_LIMIT:limiter, REVIEW_PASSWORD:'test'};
  for (const path of ['/review/password','/review/list','/review/media/' + crypto.randomUUID()]) {
    assert.equal((await worker.fetch(new Request('https://example.test' + path), env)).status, 401);
  }
  assert.equal((await worker.fetch(new Request('https://example.test/clips/tickets', {method:'POST'}), env)).status, 503);
});

test('private email link is single use and the resulting session is signed, scoped and expiring', async t => {
  const {q, db} = setup(t);
  let message;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    message = JSON.parse(init.body);
    return Response.json({id: 'mail-id'});
  });
  await q.sendEmail('first', 'Private link', 'Open the queue.');
  const token = message.text.match(/open#([a-f0-9]{64})/)[1];
  assert.ok(!db.prepare('SELECT hash FROM review_links').get().hash.includes(token));
  const first = await q.redeem({token});
  assert.equal(first.status, 200);
  const cookie = first.headers.get('Set-Cookie');
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
  const session = cookie.split(';')[0];
  const request = value => new Request('https://example.test/review/list', {headers:{Cookie:value}});
  assert.equal(await isOwner(request(session), q.env), true);
  assert.equal(await isOwner(request(session.replace(/=\d+/, '=' + (Date.now() + day))), q.env), false);
  assert.equal((await q.redeem({token})).status, 410);
  await q.sendEmail('second', 'Private link', 'Open the queue.');
  const expired = message.text.match(/open#([a-f0-9]{64})/)[1];
  db.exec('UPDATE review_links SET expires=0');
  assert.equal((await q.redeem({token:expired})).status, 410);
});

test('take St. Cloud clips by park-prefixed spot id and name the park in the queue and email', async t => {
  const {q, reserve, put} = setup(t);
  const mail = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    mail.push(JSON.parse(init.body));
    return new Response(null, {status: 200});
  });
  // A St. Cloud id is only a crown with its park prefix.
  assert.equal((await reserve({spot: 'manual-pad'})).status, 400);
  const {id} = await (await reserve({spot: 'st-cloud:manual-pad'})).json();
  assert.equal((await put(id)).status, 201);
  const list = await (await q.fetch(new Request('https://park.test/review/list'))).json();
  assert.equal(list.clips[0].spotName, 'Manual Pad (St. Cloud)');
  assert.deepEqual(await q.feed().json(), {pending: [{spot: 'st-cloud:manual-pad', count: 1}], scores: []});
  await q.alarm();
  assert.equal(mail[0].subject, 'New crown clip · Manual Pad (St. Cloud)');
  assert.match(mail[0].text, /^A new clip was submitted to Manual Pad at Heritage Park in St\. Cloud\./);
  assert.equal(q.review({action: 'score', points: 3100}, id).status, 200);
  assert.deepEqual((await q.feed().json()).scores, [{id, spot: 'st-cloud:manual-pad', skater: 'Clip skater', trick: 'Kickflip', points: 3100, provisional: 0, created: list.clips[0].created}]);
});

test('Third Lair clips enter review and publish to their own obstacle', async t => {
  const {q, reserve, put} = setup(t);
  const spot = 'third-lair:five-stair';
  const {id} = await (await reserve({spot})).json();
  assert.ok(id);
  assert.equal((await put(id)).status, 201);
  const {clips} = await (await q.fetch(new Request('https://park.test/review/list'))).json();
  assert.equal(clips[0].spotName, 'Five Stair (3rd Lair)');
  assert.deepEqual(await q.feed().json(), {pending: [{spot, count: 1}], scores: []});
  assert.equal(q.review({action: 'score', points: 3100}, id).status, 200);
  assert.deepEqual((await q.feed().json()).scores, [{id, spot, skater: 'Clip skater', trick: 'Kickflip', points: 3100, provisional: 0, created: clips[0].created}]);
});

test('take clips for a rider-placed crown on the Google 3D page, named by the crown and its park', async t => {
  const {q, db, reserve, put} = setup(t);
  const crowns = {'0123456789abcdef': {id: '0123456789abcdef', park: 'co-thornton-park', name: 'Euro Gap (big)', by: 'Rider'}};
  const asked = [];
  q.env.CROWN_BOARD = {idFromName: name => name, get: name => ({fetch: async url => {
    assert.equal(name, 'crowns');
    const id = new URL(url).searchParams.get('id');
    asked.push(id);
    return crowns[id] ? Response.json({crown: crowns[id]}) : Response.json({message: 'gone'}, {status: 404});
  }})};
  const mail = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    mail.push(JSON.parse(init.body));
    return new Response(null, {status: 200});
  });
  assert.equal((await reserve({spot: 'board:fedcba9876543210'})).status, 400);
  assert.equal((await reserve({spot: 'board:XYZ'})).status, 400);
  assert.deepEqual(asked, ['fedcba9876543210']);
  const {id} = await (await reserve({spot: 'board:0123456789abcdef', place: 'Carpenter Park, Thornton, Colorado'})).json();
  assert.equal((await put(id)).status, 201);
  assert.equal(db.prepare('SELECT spotName FROM clips WHERE id=?').get(id).spotName, 'Euro Gap (big) (Carpenter Park, Thornton, Colorado)');
  await q.alarm();
  assert.match(mail[0].subject, /Euro Gap \(big\) \(Carpenter Park, Thornton, Colorado\)/);
  assert.match(mail[0].text, /submitted to Euro Gap \(big\) at Carpenter Park, Thornton, Colorado\./);
  // A park name the page cannot vouch for falls back to the park id.
  const other = await (await reserve({spot: 'board:0123456789abcdef', place: 'Bad <b>name</b>', size: 10})).json();
  assert.equal(db.prepare('SELECT spotName FROM clips WHERE id=?').get(other.id).spotName, 'Euro Gap (big) (co-thornton-park)');
  q.review({action: 'score', points: 400}, id);
  assert.deepEqual((await q.feed().json()).scores.map(c => c.spot), ['board:0123456789abcdef']);
});

test('with review off, a finished upload is live at once with the provisional score and emails the owner a heads-up', async t => {
  const {q, db, reserve, put, storage} = setup(t, {});
  const mail = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => { mail.push(init); return Response.json({id: 'sent'}); });
  const {id} = await (await reserve()).json();
  const first = await put(id);
  assert.equal(first.status, 201);
  assert.equal((await first.json()).status, 'Live on this crown');
  assert.equal((await (await put(id)).json()).status, 'Live on this crown');
  const {created} = db.prepare('SELECT created FROM clips WHERE id=?').get(id);
  assert.deepEqual(await q.feed().json(), {pending: [], scores: [{id, spot: 'the-gap', skater: 'Clip skater', trick: 'Kickflip', points: 300, provisional: 1, created}]});
  const get = new Request('https://park.test', {headers: {Range: 'bytes=0-9'}});
  assert.equal(q.video(get, id, false).status, 206);
  // One heads-up per upload, sent by the alarm, naming the skater, trick and crown with a link to watch.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clip_emails').get().n, 1);
  assert.ok(await storage.getAlarm() <= Date.now());
  assert.equal(mail.length, 0);
  await q.alarm();
  assert.equal(mail.length, 1);
  const body = JSON.parse(mail[0].body);
  assert.deepEqual(body.to, ['owner@example.org']);
  assert.match(body.subject, /^New clip · Clip skater · /);
  assert.match(body.text, /^Clip skater posted Kickflip on .+ It is live now\./);
  assert.ok(body.text.includes('/clips/media/' + id));
  assert.match(body.text, /To take a clip down, open your clip list:\n.*\/review\/open#[a-f0-9]{64}/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clip_emails').get().n, 0);
  assert.equal(db.prepare('SELECT notified FROM clips WHERE id=?').get(id).notified, 1);
  await q.alarm();
  assert.equal(mail.length, 1);
  // A clip removed before its email goes out sends nothing.
  const second = await (await reserve({spot: 'black-ledge', trick: 'Heelflip'})).json();
  const putSecond = await put(second.id);
  assert.equal(putSecond.status, 201);
  assert.equal(q.review({action: 'remove'}, second.id).status, 200);
  await q.alarm();
  assert.equal(mail.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clip_emails').get().n, 0);
  // The owner can still take a live clip down.
  assert.equal(q.review({action: 'remove'}, id).status, 200);
  assert.equal(q.video(get, id, false).status, 404);
});

test('turning review off publishes clips that were waiting and drops their emails', async t => {
  const {q, db, reserve, put, restart} = setup(t);
  const {id} = await (await reserve({trick: 'Heelflip'})).json();
  assert.equal((await put(id)).status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clip_emails').get().n, 1);
  delete q.env.REVIEW_CLIPS;
  const after = await restart();
  const row = db.prepare('SELECT state,trick,points,provisional FROM clips WHERE id=?').get(id);
  assert.deepEqual({...row}, {state: 'scored', trick: 'Heelflip', points: 300, provisional: 1});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clip_emails').get().n, 0);
  assert.deepEqual((await after.feed().json()).pending, []);
});

test('the phone that posted a clip can remove it with its key; nobody else can', async t => {
  const {q, db, reserve, put} = setup(t, {});
  t.mock.method(globalThis, 'fetch', async () => Response.json({id: 'sent'}));
  const {id, removeKey} = await (await reserve()).json();
  assert.match(removeKey, /^[a-f0-9]{64}$/);
  assert.equal((await put(id)).status, 201);
  const post = (path, body) => q.fetch(new Request('https://park.test' + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}));
  assert.equal((await post('/clips/remove', {id, key: 'f'.repeat(64)})).status, 403);
  assert.equal((await post('/clips/remove', {id})).status, 403);
  const other = await (await reserve({spot: 'black-ledge'})).json();
  assert.equal((await post('/clips/remove', {id, key: other.removeKey})).status, 403);
  assert.equal((await q.feed().json()).scores.length, 1);
  const removed = await post('/clips/remove', {id, key: removeKey});
  assert.equal(removed.status, 200);
  assert.equal((await q.feed().json()).scores.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM media WHERE id=?').get(id).n, 0);
  assert.equal((await post('/clips/remove', {id, key: removeKey})).status, 404);
});

test('three flags from different networks hide a clip until the owner restores or deletes it', async t => {
  const {q, db, reserve, put} = setup(t, {});
  t.mock.method(globalThis, 'fetch', async () => Response.json({id: 'sent'}));
  const {id} = await (await reserve()).json();
  await put(id);
  const flag = (net, reason = 'not-skating') => q.fetch(new Request('https://park.test/clips/flag', {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id, reason, net})}));
  assert.equal((await flag('1.1.1.1', 'nonsense')).status, 400);
  assert.equal((await (await flag('1.1.1.1')).json()).status, 'flagged');
  assert.equal((await (await flag('1.1.1.1', 'offensive')).json()).status, 'flagged'); // same network counts once
  assert.equal((await (await flag('2.2.2.2')).json()).status, 'flagged');
  assert.equal((await q.feed().json()).scores.length, 1);
  assert.equal((await (await flag('3.3.3.3', 'wrong-crown')).json()).status, 'hidden');
  assert.equal((await q.feed().json()).scores.length, 0);
  assert.equal(q.video(new Request('https://park.test'), id, false).status, 404);
  assert.equal((await flag('4.4.4.4')).status, 404);
  const list = await (await q.fetch(new Request('https://park.test/review/list'))).json();
  assert.deepEqual(list.clips.map(c => [c.state, c.flags]), [['hidden', 3]]);
  // Restored, it stays up even with more flags.
  assert.equal(q.review({action: 'restore'}, id).status, 200);
  assert.equal((await q.feed().json()).scores.length, 1);
  assert.equal((await (await flag('5.5.5.5')).json()).status, 'flagged');
  assert.equal((await q.feed().json()).scores.length, 1);
  // A hidden clip can be deleted for good.
  db.prepare("UPDATE clips SET state='hidden' WHERE id=?").run(id);
  assert.equal(q.review({action: 'remove'}, id).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clip_flags').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clips').get().n, 0);
});
