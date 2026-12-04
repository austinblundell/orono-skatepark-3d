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
    getAlarm: async () => alarm, setAlarm: async at => { alarm = at; }
  };
  const q = new ClipQueue({storage}, {GITHUB_TOKEN: 'test', REVIEW_PASSWORD: 'test-password', RESEND_API_KEY: 'test-key', REVIEW_EMAIL: 'owner@example.org'});
  const reserve = (source, data) => q.reserve({spot: 'the-gap', size: sample.length, skater: 'Clip skater', ...data}, source);
  const put = (id, bytes = sample) => q.upload(new Request('https://park.test', {method: 'PUT', body: bytes}), id);
  return {q, db, reserve, put, storage};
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
  assert.deepEqual(await q.feed().json(), {pending: [], scores: [{id, spot: 'the-gap', skater: 'Clip skater', points: 1234}]});
  assert.equal(q.video(get, id, false).status, 206);
  const full = await q.video(new Request('https://park.test'), id, false).arrayBuffer();
  assert.deepEqual(Buffer.from(full), sample);
  q.review({action: 'remove'}, id);
  assert.equal(q.video(get, id, false).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM media').get().n, 0);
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

test('community crowns use their shared issue and mail batches include only accepted, unreviewed uploads', async t => {
  const {q, db, reserve, put, storage} = setup(t);
  const spot = {id:'suggested-1-2-3-4', name:'Picnic ledge', mesh:'ledge', point:[1,2,3]};
  let mails = 0, mailStatus = 503;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/issues/42')) return Response.json({...OronoSpotRecords.issueFields(spot, 'suggest'), number:42, state:'open'});
    assert.equal(url, 'https://api.resend.com/emails');
    const mail = JSON.parse(init.body);
    assert.deepEqual(mail.to, ['owner@example.org']);
    assert.match(mail.text, /\/review/);
    assert.doesNotMatch(mail.text, /Clip skater|Picnic ledge/);
    assert.ok(init.headers['Idempotency-Key']);
    mails++;
    return new Response(null, {status: mailStatus});
  });
  assert.equal((await reserve('bad', {spot:'suggested-4-3-2-1', issue:42})).status, 400);
  const {id} = await (await reserve('1', {spot:spot.id, issue:42})).json();
  assert.equal((await put(id)).status, 201);
  await q.alarm();
  assert.equal(mails, 1);
  assert.ok(await storage.getAlarm() > Date.now() + day/5);
  assert.equal(db.prepare('SELECT notified FROM clips WHERE id=?').get(id).notified, 0);
  const second = await (await reserve('2', {spot:'black-ledge'})).json();
  await put(second.id);
  await q.alarm();
  assert.equal(mails, 1);
  mailStatus = 200;
  db.exec('UPDATE control SET nextNotice=0');
  await q.alarm();
  assert.equal(mails, 2);
  await q.alarm();
  assert.equal(mails, 2);
  assert.equal(q.review({action:'reject'}, id).status, 200);
  assert.equal(q.video(new Request('https://park.test'), id, true).status, 404);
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
