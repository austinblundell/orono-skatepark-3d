import '../crowns/crown-spots.js';
import '../crowns/crown-records.js';
import '../st-cloud/spots.js';
import thirdLairSpots from '../third-lair/clip-spots.json' with {type: 'json'};
import {MiB, day, maxFile, provisionalPoints, json, fail, readBytes, readJSON, digest} from './clip-http.mjs';
import {sign, sessionCookie} from './review-auth.mjs';
import {inspectClip} from './clip-media.mjs';
import {CrownVotes} from './crown-votes.mjs';

const {repo, catalog} = globalThis.OronoSpotRecords;
// Orono retains the original unprefixed IDs. Other parks use permanent park-prefixed queue IDs.
const builtIn = new Map([
  ...globalThis.OronoCrownSpots.map(spot => [spot.id, {name: spot.name, queue: spot.name, park: 'Orono Park'}]),
  ...globalThis.StCloudCrownSpots.map(spot => ['st-cloud:' + spot.id,
    {name: spot.name, queue: spot.name + ' (St. Cloud)', park: 'Heritage Park in St. Cloud'}]),
  ...Object.entries(thirdLairSpots).map(([id, name]) =>
    [id, {name, queue: name + ' (3rd Lair)', park: '3rd Lair in Golden Valley'}])
]);
const community = {name: 'Community crown', queue: 'Community crown', park: 'Orono Park'};
// Crowns riders place on the Google 3D page (crown-board.mjs) take clips as 'board:<crown id>'.
// Their queue name is 'Crown name (Park, Town)', with the park named by the page that sent the clip.
export const boardSpot = /^board:([0-9a-f]{16})$/;
const cleanPlace = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120 &&
  !/[\u0000-\u001f\u007f-\u009f<>()]/u.test(value);
const chunkSize = MiB / 2;
const ttl = 5 * 60000;
const pending = 'Score pending review';
const live = 'Live on this crown';
// Owner review of clips is off unless REVIEW_CLIPS is 'on'. Off, a finished upload is published at once
// with the provisional score and votes settle it, and the owner gets a heads-up email for every upload
// (user, 2026-12-11: "a notification any time someone uploads"). The review code stays for 'on'.
export const reviewing = env => env?.REVIEW_CLIPS === 'on';
const storageFullMessage = 'There is not enough clip storage for this video. Choose a smaller file or free space in the review queue.';
class ClipStorageFull extends Error {}
const issueAPI = 'https://api.github.com/repos/' + repo + '/issues';
export const reviewURL = 'https://orono-crown-submissions.submission-worker.workers.dev/review';

function githubHeaders(env) {
  return {Authorization: 'Bearer ' + env.GITHUB_TOKEN, 'User-Agent': 'orono-crown-submissions',
    Accept: 'application/vnd.github+json', 'Content-Type': 'application/json'};
}

function boardCrown(sql, next) {
  if (!boardSpot.test(next.spot)) return null;
  const queue = sql.exec('SELECT spotName FROM clips WHERE id=?', next.id).toArray()[0]?.spotName || 'Rider-placed crown';
  const at = / \(([^()]*)\)$/.exec(queue);
  return {name: at ? queue.slice(0, at.index) : queue, queue, park: at ? at[1] : 'a park on the Google 3D page'};
}

export const clipFlagsToHide = 3;
export const clipFlagReasons = ['wrong-crown', 'not-skating', 'offensive', 'duplicate'];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const clipRemoveKey = (env, id) => sign(env.REVIEW_PASSWORD, 'clip-owner/' + id);

function validTrick(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 80 && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function validPoints(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 99999999;
}

// A single named SQLite Durable Object owns admission, the bytes and the review
// decision. Synchronous transactions cannot interleave across visitors or regions.
export class ClipQueue {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.uploadTurn = Promise.resolve();
    this.sql.exec(`
      DROP TABLE IF EXISTS attempts;
      CREATE TABLE IF NOT EXISTS clips (
        id TEXT PRIMARY KEY, spot TEXT NOT NULL, spotName TEXT NOT NULL, skater TEXT NOT NULL,
        size INTEGER NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL,
        duration REAL, mime TEXT, hash TEXT, points INTEGER, notified INTEGER NOT NULL DEFAULT 0,
        submittedTrick TEXT, suggestedPoints INTEGER, trick TEXT, provisional INTEGER NOT NULL DEFAULT 0,
        UNIQUE (spot, hash)
      );
      CREATE INDEX IF NOT EXISTS active_clip_tickets ON clips(created) WHERE state IN ('reserved','uploading');
      CREATE TABLE IF NOT EXISTS media (id TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(id,part));
      CREATE TABLE IF NOT EXISTS review_links (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS control (id INTEGER PRIMARY KEY CHECK(id=1), paused INTEGER NOT NULL DEFAULT 0);
      INSERT OR IGNORE INTO control (id) VALUES (1);
      CREATE TABLE IF NOT EXISTS clip_flags (
        clip TEXT NOT NULL, net TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (clip, net)
      );
      CREATE TABLE IF NOT EXISTS clip_emails (
        id TEXT PRIMARY KEY, spot TEXT NOT NULL, retryAt INTEGER NOT NULL DEFAULT 0, retryDelay INTEGER NOT NULL DEFAULT 60000
      );
      INSERT OR IGNORE INTO clip_emails (id,spot) SELECT id,spot FROM clips WHERE state='pending' AND notified=0;
    `);
    // Older submissions can still be reviewed with their original footage.
    const columns = this.sql.exec('PRAGMA table_info(clips)').toArray().map(column => column.name);
    if (!columns.includes('submittedTrick')) {
      ctx.storage.transactionSync(() => {
        this.sql.exec('ALTER TABLE clips ADD COLUMN submittedTrick TEXT');
        this.sql.exec('ALTER TABLE clips ADD COLUMN suggestedPoints INTEGER');
        this.sql.exec('ALTER TABLE clips ADD COLUMN trick TEXT');
      });
    }
    // Reset published scores once. Later decisions must survive every restart.
    if (!columns.includes('provisional')) {
      ctx.storage.transactionSync(() => {
        this.sql.exec('ALTER TABLE clips ADD COLUMN provisional INTEGER NOT NULL DEFAULT 0');
        this.sql.exec("UPDATE clips SET points=?, provisional=1 WHERE state='scored'", provisionalPoints);
      });
    }
    // A clip the owner restored after flags stays up (kept=1); new flags are still counted.
    if (!columns.includes('kept')) this.sql.exec('ALTER TABLE clips ADD COLUMN kept INTEGER NOT NULL DEFAULT 0');
    this.votes = new CrownVotes(ctx, this.sql);
    // With review off, publish anything still waiting and drop its review emails. Upload notices for clips that
    // are already live stay queued.
    if (!reviewing(env)) ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM clip_emails WHERE id IN (SELECT id FROM clips WHERE state='pending')");
      this.sql.exec("UPDATE clips SET state='scored', trick=submittedTrick, points=?, provisional=1 WHERE state='pending'", provisionalPoints);
    });
    // Bring pending submissions forward from the previous six-hour schedule.
    const {due} = this.sql.exec('SELECT MIN(retryAt) AS due FROM clip_emails').one();
    if (due !== null) ctx.blockConcurrencyWhile(async () => {
      const alarm = await ctx.storage.getAlarm(), when = Math.max(Date.now(), due);
      if (alarm === null || alarm > when) await ctx.storage.setAlarm(when);
    });
  }

  async reserve(data) {
    const {spot, issue, size, skater = '', trick, suggestedPoints, place} = data || {};
    if (!Number.isSafeInteger(size) || size <= 0 || size > maxFile) return fail(413, 'Choose a clip up to 50 MB.');
    if (typeof skater !== 'string' || !skater.trim() || skater.length > 40 || /[\u0000-\u001f\u007f]/u.test(skater)) return fail(400, 'Enter a skater name up to 40 characters.');
    if (!validTrick(trick)) return fail(400, 'Enter a trick name up to 80 characters.');
    // The upload form no longer asks for a score; older pages may still send one.
    if (suggestedPoints != null && !validPoints(suggestedPoints)) return fail(400, 'Enter a suggested score from 0 to 99,999,999 in whole points.');
    let known = builtIn.get(spot);
    const board = typeof spot === 'string' && boardSpot.exec(spot);
    if (board) {
      if (!this.env.CROWN_BOARD) return fail(503, 'Could not check this crown. Try again later.');
      const lookup = await this.env.CROWN_BOARD.get(this.env.CROWN_BOARD.idFromName('crowns'))
        .fetch('https://crowns.internal/crown?id=' + board[1]);
      if (lookup.status === 404) return fail(400, 'This crown is no longer on the map.');
      if (!lookup.ok) return fail(503, 'Could not check this crown. Try again later.');
      const {crown} = await lookup.json();
      known = {queue: crown.name + ' (' + (cleanPlace(place) ? place.trim() : crown.park) + ')'};
    } else if (!known && !(typeof spot === 'string' && /^suggested-\d{1,10}(?:-\d{1,10}){3}$/.test(spot) && Number.isSafeInteger(issue) && issue > 0)) {
      return fail(400, 'Choose a crown on the shared park map.');
    }
    const id = crypto.randomUUID(), now = Date.now();
    const denial = this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM clips WHERE state IN ('reserved','uploading') AND created <= ?", now - ttl);
      if (this.sql.exec('SELECT paused FROM control').one().paused) return fail(503, 'Clip uploads are paused.');
      const {active, heldBytes} = this.sql.exec(`SELECT COUNT(*) AS active, COALESCE(SUM(size),0) AS heldBytes
        FROM clips WHERE state IN ('reserved','uploading')`).one();
      if (active >= 2) return fail(429, 'Two uploads are in progress. Try again in a few minutes.');
      if (this.sql.databaseSize + heldBytes + size > this.storageLimit()) return fail(507, storageFullMessage);
      this.sql.exec("INSERT INTO clips (id,spot,spotName,skater,submittedTrick,suggestedPoints,size,state,created) VALUES (?,?,?,?,?,?,?,'reserved',?)",
        id, spot, known?.queue || '', skater.trim(), trick.trim(), suggestedPoints ?? null, size, now);
      return null;
    });
    if (denial) return denial;
    // Verify a community crown against its actual submission after reserving a
    // slot, so a visitor cannot cause unbounded lookups of invented issue IDs.
    if (!known && !board) {
      try {
        const response = await fetch(issueAPI + '/' + issue, {headers: githubHeaders(this.env)});
        if (!response.ok && response.status !== 404) throw Error();
        const actual = response.ok && catalog([await response.json()]).get(spot);
        if (!actual || actual.issue !== issue) {
          this.sql.exec('DELETE FROM clips WHERE id=?', id);
          return fail(400, 'Submit this spot to the shared map before uploading a clip.');
        }
        this.sql.exec('UPDATE clips SET spotName=? WHERE id=?', actual.name, id);
      } catch {
        this.sql.exec('DELETE FROM clips WHERE id=?', id);
        return fail(503, 'Could not verify the community crown. Try again later.');
      }
    }
    await this.votes.claim(id, data.voter);
    // The uploading phone keeps removeKey so its rider can take the clip down later (clipRemoveKey).
    return json({id, removeKey: await clipRemoveKey(this.env, id)}, 201);
  }

  storageLimit() {
    if (this.env.CLIP_STORAGE_LIMIT_BYTES === undefined) return Infinity;
    const bytes = Number(this.env.CLIP_STORAGE_LIMIT_BYTES);
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw Error('Invalid CLIP_STORAGE_LIMIT_BYTES');
    return bytes;
  }

  async upload(request, id) {
    const clip = this.sql.exec('SELECT state,size,spot,created,notified FROM clips WHERE id=?', id).toArray()[0];
    if (!clip) return fail(404, 'This upload has expired. Choose the clip again.');
    if (clip.state === 'pending' || clip.state === 'scored') {
      if (!clip.notified && await this.ctx.storage.getAlarm() === null) await this.scheduleNextEmail();
      return json({id, status: clip.state === 'pending' ? pending : reviewing(this.env) ? 'Scored' : live});
    }
    if (clip.state !== 'reserved' || Date.now() - clip.created >= ttl) return fail(409, 'This upload is in progress or has expired.');
    this.sql.exec("UPDATE clips SET state='uploading' WHERE id=?", id);
    // Keep only one full video buffer in this isolate, even when both
    // reservation holders start their transfers at the same time.
    const transfer = this.uploadTurn.then(() => this.storeUpload(request, id, clip));
    this.uploadTurn = transfer.then(() => {}, () => {});
    return transfer;
  }

  async storeUpload(request, id, clip) {
    try {
      let bytes;
      try { bytes = await readBytes(request, clip.size, true); }
      catch { return fail(400, 'The transfer did not match the reserved file. Choose the clip again.'); }
      const media = await inspectClip(bytes);
      if (media.error) return fail(422, media.error);
      const hash = await digest(bytes);
      const saved = this.ctx.storage.transactionSync(() => {
        if (this.sql.exec("SELECT id FROM clips WHERE id=? AND state='uploading'", id).toArray().length === 0) {
          return fail(409, 'The upload has expired.');
        }
        if (this.sql.exec('SELECT id FROM clips WHERE spot=? AND hash=?', clip.spot, hash).toArray().length) {
          return fail(409, 'This clip has already been submitted to this crown.');
        }
        for (let start = 0; start < bytes.length; start += chunkSize) {
          this.sql.exec('INSERT INTO media VALUES (?,?,?)', id, start / chunkSize, bytes.subarray(start, start + chunkSize));
        }
        if (!reviewing(this.env)) {
          this.sql.exec("UPDATE clips SET state='scored',duration=?,mime=?,hash=?,trick=submittedTrick,points=?,provisional=1 WHERE id=?",
            media.duration, media.type, hash, provisionalPoints, id);
          this.sql.exec('INSERT INTO clip_emails (id,spot) VALUES (?,?)', id, clip.spot);
          if (this.sql.databaseSize > this.storageLimit()) throw new ClipStorageFull();
          return json({id, status: live}, 201);
        }
        this.sql.exec("UPDATE clips SET state='pending',duration=?,mime=?,hash=? WHERE id=?", media.duration, media.type, hash, id);
        this.sql.exec('INSERT INTO clip_emails (id,spot) VALUES (?,?)', id, clip.spot);
        // SQLite pages and indexes can take more space than the file itself.
        // Throw inside the transaction so its chunks and email roll back together.
        if (this.sql.databaseSize > this.storageLimit()) throw new ClipStorageFull();
        return json({id, status: pending}, 201);
      });
      // Schedule on the same turn as the SQLite commit. The output gate
      // waits for the alarm write before acknowledging the upload.
      if (saved.ok) await this.ctx.storage.setAlarm(Date.now());
      return saved;
    } finally {
      this.sql.exec("DELETE FROM clips WHERE id=? AND state='uploading'", id);
    }
  }

  scheduleNextEmail() {
    const {due} = this.sql.exec('SELECT MIN(retryAt) AS due FROM clip_emails').one();
    if (due === null) return this.ctx.storage.deleteAlarm();
    return this.ctx.storage.setAlarm(Math.max(Date.now(), due));
  }

  async alarm() {
    const now = Date.now();
    const next = this.sql.exec('SELECT * FROM clip_emails WHERE retryAt<=? ORDER BY retryAt,id LIMIT 1', now).toArray()[0];
    if (!next) { await this.scheduleNextEmail(); return; }

    // Persist this clip's retry before contacting the provider. Another
    // upload can be delivered immediately, including during a retry delay.
    this.sql.exec('UPDATE clip_emails SET retryAt=?, retryDelay=? WHERE id=?',
      now + next.retryDelay, Math.min(next.retryDelay * 2, 6 * 3600000), next.id);
    await this.scheduleNextEmail();
    const crown = builtIn.get(next.spot) || boardCrown(this.sql, next) || community;
    const clip = this.sql.exec('SELECT state,skater,submittedTrick FROM clips WHERE id=?', next.id).toArray()[0];
    let sent;
    if (reviewing(this.env)) {
      sent = await this.sendEmail('clip-' + next.id, 'New crown clip · ' + crown.queue,
        'A new clip was submitted to ' + crown.name + ' at ' + crown.park + '.');
    } else if (clip?.state === 'scored') {
      // Review off: the clip is already live, so this is a heads-up with a link to watch it.
      sent = await this.sendEmail('clip-' + next.id, 'New clip · ' + clip.skater + ' · ' + crown.queue,
        clip.skater + ' posted ' + clip.submittedTrick + ' on ' + crown.name + ' at ' + crown.park + '. It is live now.\n\n' +
        'Watch it:\n' + reviewURL.replace(/\/review$/, '/clips/media/') + next.id, 'To take a clip down, open your clip list:');
    } else sent = true; // Taken down before the email went out: nothing to tell.
    if (!sent) return;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('UPDATE clips SET notified=1 WHERE id=?', next.id);
      this.sql.exec('DELETE FROM clip_emails WHERE id=?', next.id);
    });
    await this.scheduleNextEmail();
  }

  async sendEmail(key, subject, message, linkLine = 'Open your private review queue:') {
    const now = Date.now();
    const token = await sign(this.env.REVIEW_PASSWORD, 'email-link/' + key);
    const hash = await digest(new TextEncoder().encode(token));
    this.sql.exec('DELETE FROM review_links WHERE expires <= ?', now);
    this.sql.exec('INSERT OR IGNORE INTO review_links (hash,expires) VALUES (?,?)', hash, now + 7 * day);
    const notice = await fetch('https://api.resend.com/emails', {method: 'POST', headers: {
      Authorization: 'Bearer ' + this.env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': key
    }, body: JSON.stringify({
      from: this.env.REVIEW_FROM || 'Orono Park <onboarding@resend.dev>', to: [this.env.REVIEW_EMAIL], subject,
      text: message + '\n\n' + linkLine + '\n' + reviewURL + '/open#' + token +
        '\n\nTap Open review queue to sign in. This link works once and expires in seven days.'
    })});
    if (!notice.ok) console.error('Crown review email failed', notice.status);
    return notice.ok;
  }

  async redeem(data) {
    if (typeof data?.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) return fail(400, 'Open the complete link in your email.');
    const hash = await digest(new TextEncoder().encode(data.token));
    const cookie = await sessionCookie(this.env.REVIEW_PASSWORD);
    const used = this.sql.exec('UPDATE review_links SET used=1 WHERE hash=? AND used=0 AND expires>? RETURNING used', hash, Date.now()).toArray();
    if (!used.length) return fail(410, 'This link has already been used or has expired. Open a newer email link or use your owner password.');
    return new Response('{}', {headers: {'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'Set-Cookie': cookie}});
  }

  feed() {
    const pending = this.sql.exec("SELECT spot,COUNT(*) AS count FROM clips WHERE state='pending' GROUP BY spot").toArray();
    const scores = this.sql.exec("SELECT id,spot,skater,trick,points,provisional,created FROM clips WHERE state='scored' ORDER BY created DESC,id").toArray();
    return json({pending, scores});
  }

  review(data, id) {
    const clip = this.sql.exec('SELECT state,submittedTrick,suggestedPoints,trick,points,provisional FROM clips WHERE id=?', id).toArray()[0];
    if (!clip) return fail(404, 'This clip is no longer in the queue.');
    if (data?.action === 'score' || data?.action === 'edit') {
      const editing = data.action === 'edit';
      if (editing && clip.state !== 'scored') return fail(409, 'This clip has not been published.');
      if (data.trick !== undefined && !validTrick(data.trick)) return fail(400, 'Enter a trick name up to 80 characters.');
      const trick = data.trick === undefined ? (editing ? clip.trick : clip.submittedTrick) : data.trick.trim();
      const points = data.points === undefined ? (editing ? clip.points : provisionalPoints) : data.points;
      if (!validPoints(points)) return fail(400, 'Enter a score from 0 to 99,999,999 in whole points.');
      if (clip.state === 'scored' && clip.points === points && clip.trick === trick) return json({status: 'Scored'});
      if (!editing && clip.state !== 'pending') return fail(409, 'This clip has already been reviewed.');
      const provisional = editing ? clip.provisional && points === clip.points : points === provisionalPoints;
      this.sql.exec("UPDATE clips SET state='scored', trick=?, points=?, provisional=? WHERE id=?", trick, points, Number(provisional), id);
      return json({status: 'Scored'});
    }
    if ((data?.action === 'reject' && clip.state === 'pending') || (data?.action === 'remove' && ['scored', 'hidden'].includes(clip.state))) {
      this.drop(id);
      return json({status: 'Removed'});
    }
    if (data?.action === 'restore' && clip.state === 'hidden') {
      this.sql.exec("UPDATE clips SET state='scored', kept=1 WHERE id=?", id);
      return json({status: 'Restored'});
    }
    return fail(400, 'Choose a pending clip and enter a whole-number score or reject it.');
  }

  // Deletes a clip with its footage and flags. A queued email stays: with review on it still alerts the owner,
  // and with review off the alarm skips clips that are gone.
  drop(id) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM media WHERE id=?', id);
      this.sql.exec('DELETE FROM clip_flags WHERE clip=?', id);
      this.sql.exec('DELETE FROM clips WHERE id=?', id);
    });
  }

  // The rider who uploaded a clip can take it down from the same phone, with the key the ticket gave it.
  async removeOwn(data) {
    if (!this.env.REVIEW_PASSWORD || !uuidPattern.test(data?.id || '') || !/^[a-f0-9]{64}$/.test(data?.key || '')) return fail(403, 'Only the phone that posted this clip can remove it.');
    const bytes = new TextEncoder();
    if (!crypto.subtle.timingSafeEqual(bytes.encode(await clipRemoveKey(this.env, data.id)), bytes.encode(data.key))) return fail(403, 'Only the phone that posted this clip can remove it.');
    const clip = this.sql.exec('SELECT state FROM clips WHERE id=?', data.id).toArray()[0];
    if (!clip || !['pending', 'scored', 'hidden'].includes(clip.state)) return fail(404, 'This clip is already gone.');
    this.drop(data.id);
    return json({status: 'Removed'});
  }

  // Anyone can flag a live clip. Flags from clipFlagsToHide different networks hide it until the owner restores
  // or deletes it; a clip the owner restored stays up.
  flag(data) {
    if (!uuidPattern.test(data?.id || '') || !clipFlagReasons.includes(data?.reason) || typeof data?.net !== 'string') return fail(400, 'Choose what is wrong with this clip.');
    const clip = this.sql.exec('SELECT state,kept FROM clips WHERE id=?', data.id).toArray()[0];
    if (!clip || clip.state !== 'scored') return fail(404, 'This clip is no longer on the map.');
    const hidden = this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT OR IGNORE INTO clip_flags (clip,net,reason,created) VALUES (?,?,?,?)', data.id, data.net, data.reason, Date.now());
      const {n} = this.sql.exec('SELECT COUNT(*) AS n FROM clip_flags WHERE clip=?', data.id).one();
      if (clip.kept || n < clipFlagsToHide) return false;
      this.sql.exec("UPDATE clips SET state='hidden' WHERE id=?", data.id);
      return true;
    });
    return json({status: hidden ? 'hidden' : 'flagged'});
  }

  video(request, id, owner) {
    const clip = this.sql.exec('SELECT state,size,mime FROM clips WHERE id=?', id).toArray()[0];
    if (!clip || !(clip.state === 'scored' || owner && clip.state === 'pending')) return fail(404, 'Clip unavailable.');
    let start = 0, end = clip.size - 1;
    const range = request.headers.get('Range');
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m && (m[1] || m[2])) {
        start = m[1] ? Number(m[1]) : Math.max(0, clip.size - Number(m[2]));
        end = m[1] && m[2] ? Math.min(end, Number(m[2])) : end;
      } else { start = clip.size; }
      if (!Number.isSafeInteger(start) || start > end) return new Response(null, {status: 416, headers: {'Content-Range': 'bytes */' + clip.size}});
    }
    const headers = {'Content-Type': clip.mime, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1),
      'Cache-Control': owner ? 'private, no-store' : 'public, max-age=60', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox"};
    if (!owner) headers['Access-Control-Allow-Origin'] = '*';
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${clip.size}`;
    let pos = start;
    const sql = this.sql;
    const body = request.method === 'HEAD' ? null : new ReadableStream({pull(controller) {
      const part = Math.floor(pos / chunkSize);
      const bytes = new Uint8Array(sql.exec('SELECT bytes FROM media WHERE id=? AND part=?', id, part).one().bytes);
      const slice = bytes.subarray(pos % chunkSize, Math.min(bytes.length, end - part * chunkSize + 1));
      controller.enqueue(slice);
      pos += slice.byteLength;
      if (pos > end) controller.close();
    }});
    return new Response(body, {status: range ? 206 : 200, headers});
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    try {
      if (path === '/clips/tickets') return await this.reserve(await readJSON(request));
      if (path.startsWith('/clips/upload/')) return await this.upload(request, path.split('/').pop());
    } catch (error) {
      if (error instanceof ClipStorageFull || /SQLITE_FULL|database or disk is full/i.test(error.message)) {
        return fail(507, storageFullMessage);
      }
      throw error;
    }
    if (path.startsWith('/votes/') || path.startsWith('/review/voting/')) return this.votes.fetch(request);
    if (path === '/clips') return this.feed();
    if (path === '/clips/remove') return this.removeOwn(await readJSON(request));
    if (path === '/clips/flag') return this.flag(await readJSON(request));
    if (path === '/review/session') return this.redeem(await readJSON(request));
    if (path === '/review/email') {
      const sent = await this.sendEmail('owner-' + Math.floor(Date.now() / 3600000), 'Your private crown review link',
        'Use this link to open crown clip review on your phone or computer.');
      return sent ? json({sent: true}) : fail(503, 'Could not send the sign-in link.');
    }
    if (path === '/review/list') {
      return json({paused: Boolean(this.sql.exec('SELECT paused FROM control').one().paused),
        clips: this.sql.exec(`SELECT id,spotName,skater,size,duration,submittedTrick,suggestedPoints,trick,points,provisional,state,created,notified,
          (SELECT COUNT(*) FROM clip_flags WHERE clip=clips.id) AS flags FROM clips
          WHERE state IN ('pending','scored','hidden') ORDER BY state,created DESC,id`).toArray()});
    }
    if (path === '/review/intake') {
      const data = await readJSON(request);
      if (typeof data?.paused !== 'boolean') return fail(400, 'Choose an intake setting.');
      this.sql.exec('UPDATE control SET paused=?', Number(data.paused));
      return json({paused: data.paused});
    }
    if (path.startsWith('/review/decision/')) return this.review(await readJSON(request), path.split('/').pop());
    return this.video(request, path.split('/').pop(), path.startsWith('/review/'));
  }
}
