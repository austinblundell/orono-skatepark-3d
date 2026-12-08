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
import {day, MiB} from './clip-http.mjs';
import {inspectClip} from './clip-media.mjs';
import worker from './worker.mjs';
import {isOwner} from './review-auth.mjs';

const sample = readFileSync(new URL('../crowns/manny-pad-try-1.mp4', import.meta.url));
function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let alarm = null;
  const storage = {
    sql: {exec(query, ...params) {
      if (!params.length && query.includes('CREATE TABLE')) { db.exec(query); return; }
      const rows = db.prepare(query).all(...params);
      return {toArray: () => rows, one() { assert.equal(rows.length, 1); return rows[0]; }};
    }},
    transactionSync(fn) {
      db.exec('BEGIN');
      try { const value = fn(); db.exec('COMMIT'); return value; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    getAlarm: async () => alarm, setAlarm: async at => { alarm = at; }, deleteAlarm: async () => { alarm = null; }
  };
  let ready;
  const ctx = {storage, blockConcurrencyWhile: fn => { ready = fn(); }};
  const q = new ClipQueue(ctx, {GITHUB_TOKEN: 'test', REVIEW_PASSWORD: 'test-password', RESEND_API_KEY: 'test-key', REVIEW_EMAIL: 'owner@example.org'});
  const reserve = (source, data) => q.reserve({spot: 'the-gap', size: sample.length, skater: 'Clip skater',
    trick: 'Kickflip', suggestedPoints: 500, ...data}, source);
  const put = (id, bytes = sample) => q.upload(new Request('https://park.test', {method: 'PUT', body: bytes}), id);
  const restart = async () => {
    const queue = new ClipQueue(ctx, q.env);
    await ready;
    return queue;
  };
  return {q, db, reserve, put, storage, restart};
}

test('admit anonymously, retain privately until reviewed, publish score and ranged video, remove bytes', async t => {
  const {q, db, reserve, put} = setup(t);
  const {id} = await (await reserve('visitor', {points: 90000, state: 'scored'})).json();
  assert.equal((await put(id)).status, 201);
  assert.equal((await put(id)).status, 200);
  assert.deepEqual(await q.feed().json(), {pending: [{spot: 'the-gap', count: 1}], scores: []});
  const get = new Request('https://park.test', {headers: {Range: 'bytes=524286-524296'}});
  assert.equal(q.video(get, id, false).status, 404);
  assert.deepEqual(Buffer.from(await q.video(get, id, true).arrayBuffer()), sample.subarray(524286, 524297));
  const {id: other} = await (await reserve('another')).json();
  assert.equal((await put(other)).status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM clips').get().n, 1);
  assert.equal(q.review({action: 'score', points: -1}, id).status, 400);
  assert.equal(q.review({action: 'score', points: 1234}, id).status, 200);
  assert.equal(q.review({action: 'reject'}, id).status, 400);
  assert.deepEqual(await q.feed().json(), {pending: [], scores: [{id, spot: 'the-gap', skater: 'Clip skater', trick: 'Kickflip', points: 1234}]});
  assert.equal(q.video(get, id, false).status, 206);
  const full = await q.video(new Request('https://park.test'), id, false).arrayBuffer();
  assert.deepEqual(Buffer.from(full), sample);
  q.review({action: 'remove'}, id);
  assert.equal(q.video(get, id, false).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM media').get().n, 0);
});

test('require a trick and whole suggested score before consuming a reservation', async t => {
  const {db, reserve} = setup(t);
  for (const trick of [undefined, null, '', '   ', 'a'.repeat(81), 'Nose\nslide', 5]) {
    assert.equal((await reserve('visitor', {trick})).status, 400);
  }
  for (const suggestedPoints of [undefined, null, '', '10', -1, 1.5, 100000000]) {
    assert.equal((await reserve('visitor', {suggestedPoints})).status, 400);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM attempts').get().n, 0);
  assert.equal((await reserve('visitor', {trick: 'a'.repeat(80), suggestedPoints: 99999999})).status, 201);
});

test('keep submissions private and publish the reviewer’s choice of trick and score', async t => {
  for (const [edits, expectedTrick, expectedPoints] of [
    [{}, 'Noseslide', 0], [{trick: '  Tailslide  '}, 'Tailslide', 0],
    [{points: 375}, 'Noseslide', 375], [{trick: 'Crooked grind', points: 875}, 'Crooked grind', 875]
  ]) {
    const {q, reserve, put} = setup(t);
    const {id} = await (await reserve('visitor', {trick: '  Noseslide  ', suggestedPoints: 0})).json();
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
    assert.deepEqual((await q.feed().json()).scores, [{id, spot: 'the-gap', skater: 'Clip skater', trick: expectedTrick, points: expectedPoints}]);
    assert.equal(q.review({action: 'edit', trick: 'Front board'}, id).status, 200);
    assert.equal(q.review({action: 'edit', points: 250}, id).status, 200);
    const edited = (await (await q.fetch(new Request('https://park.test/review/list'))).json()).clips[0];
    assert.deepEqual([edited.trick, edited.points, edited.submittedTrick, edited.suggestedPoints], ['Front board', 250, 'Noseslide', 0]);
  }
});

test('existing clips survive the metadata migration and can be reviewed without a suggested score', async t => {
  const {db, reserve, put, restart} = setup(t);
  const {id} = await (await reserve('visitor')).json();
  await put(id);
  db.exec('ALTER TABLE clips DROP COLUMN submittedTrick; ALTER TABLE clips DROP COLUMN suggestedPoints; ALTER TABLE clips DROP COLUMN trick');
  const upgraded = await restart();
  const {clips} = await (await upgraded.fetch(new Request('https://park.test/review/list'))).json();
  assert.equal(clips[0].state, 'pending');
  assert.equal(clips[0].submittedTrick, null);
  assert.equal(clips[0].suggestedPoints, null);
  assert.deepEqual(Buffer.from(await upgraded.video(new Request('https://park.test'), id, true).arrayBuffer()), sample);
  assert.equal(upgraded.review({action: 'score', points: 75}, id).status, 200);
  assert.deepEqual((await upgraded.feed().json()).scores, [{id, spot: 'the-gap', skater: 'Clip skater', trick: null, points: 75}]);
});

test('hard limits include simultaneous tickets, expired attempts, invalid media and global retained bytes', async t => {
  const {q, db, reserve, put} = setup(t);
  assert.equal((await reserve('a', {spot: 'made-up'})).status, 400);
  assert.equal((await reserve('a', {size: 50_000_001})).status, 413);
  const results = await Promise.all(['a','a','b'].map(ip => reserve(ip, {size: 8})));
  assert.deepEqual(results.map(r => r.status), [201,201,429]);
  const {id} = await results[0].json();
  assert.equal((await put(id, new Uint8Array(8))).status, 422);
  assert.equal((await reserve('a')).status, 429);
  assert.equal((await put((await results[1].json()).id, new Uint8Array(9))).status, 400);
  assert.deepEqual(await q.feed().json(), {pending: [], scores: []});
  db.prepare('UPDATE attempts SET at=0').run();
  for (let i=0; i<24; i++) {
    const r = await reserve('visitor-' + i, {size: 1});
    assert.equal(r.status, 201);
    db.prepare('UPDATE clips SET created=0').run();
  }
  assert.equal((await reserve('next')).status, 429);
  db.exec("DELETE FROM attempts; DELETE FROM clips");
  for (let i=0; i<5; i++) {
    const r = await reserve('visitor-' + i, {size: 50_000_000});
    assert.equal(r.status, 201);
    db.prepare("UPDATE clips SET state='scored' WHERE id=?").run((await r.json()).id);
  }
  const remaining = 256 * MiB - 250_000_000;
  assert.equal((await reserve('next', {size: remaining + 1})).status, 429);
  assert.equal((await reserve('next', {size: remaining})).status, 201);
  db.exec("DELETE FROM clips; UPDATE control SET paused=1");
  assert.equal((await reserve('z')).status, 503);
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
  assert.equal((await reserve('bad', {spot:'suggested-4-3-2-1', issue:42})).status, 400);
  const {id} = await (await reserve('1', {spot:spot.id, issue:42})).json();
  assert.equal((await put(id)).status, 201);
  await q.alarm();
  assert.equal(mail.length, 1);
  assert.ok(await storage.getAlarm() > Date.now());
  assert.equal(db.prepare('SELECT notified FROM clips WHERE id=?').get(id).notified, 0);
  const second = await (await reserve('2', {spot:'black-ledge'})).json();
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
  assert.equal((await reserve('a', {spot: 'manual-pad'})).status, 400);
  const {id} = await (await reserve('b', {spot: 'st-cloud:manual-pad'})).json();
  assert.equal((await put(id)).status, 201);
  const list = await (await q.fetch(new Request('https://park.test/review/list'))).json();
  assert.equal(list.clips[0].spotName, 'Manual Pad (St. Cloud)');
  assert.deepEqual(await q.feed().json(), {pending: [{spot: 'st-cloud:manual-pad', count: 1}], scores: []});
  await q.alarm();
  assert.equal(mail[0].subject, 'New crown clip · Manual Pad (St. Cloud)');
  assert.match(mail[0].text, /^A new clip was submitted to Manual Pad at Heritage Park in St\. Cloud\./);
  assert.equal(q.review({action: 'score', points: 3100}, id).status, 200);
  assert.deepEqual((await q.feed().json()).scores, [{id, spot: 'st-cloud:manual-pad', skater: 'Clip skater', trick: 'Kickflip', points: 3100}]);
});

test('Third Lair clips enter review and publish to their own obstacle', async t => {
  const {q, reserve, put} = setup(t);
  const spot = 'third-lair:five-stair';
  const {id} = await (await reserve('a', {spot})).json();
  assert.ok(id);
  assert.equal((await put(id)).status, 201);
  const {clips} = await (await q.fetch(new Request('https://park.test/review/list'))).json();
  assert.equal(clips[0].spotName, 'Five Stair (3rd Lair)');
  assert.deepEqual(await q.feed().json(), {pending: [{spot, count: 1}], scores: []});
  assert.equal(q.review({action: 'score', points: 3100}, id).status, 200);
  assert.deepEqual((await q.feed().json()).scores, [{id, spot, skater: 'Clip skater', trick: 'Kickflip', points: 3100}]);
});
