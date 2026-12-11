// Crown voting. Every published clip on the site is scored by head-to-head
// matchups: skaters pick A or B, and a matchup settles at five votes, or after
// 48 hours when it has at least one vote. Any two clips can meet, same spot
// first. Each spot's crown is its highest-scoring clip; a clip alone at its
// spot keeps the crown whatever it scores.
// Ratings follow the crown scoring rules: points = 100 × 10^((rating − 200)/400).
import {json, fail, readJSON, digest, provisionalPoints} from './clip-http.mjs';

export const seats = 5;
export const hours = 48;
export const kNew = 80, kSettled = 40;
export const openPerClip = 5;
// Owner-requested restarts of all voting. Add a new tag to wipe votes again.
const resetTags = ['2026-12-11'];
const windowMs = hours * 3600000;
export const siteURL = 'https://austinblundell.github.io/orono-skatepark-3d/';

export const ratingOf = points => 200 + 400 * Math.log10(Math.max(points, 1) / 100);
export const pointsOf = rating => Math.round(100 * 10 ** ((rating - 200) / 400));
export const expectedShare = (mine, theirs) => 1 / (1 + 10 ** ((theirs - mine) / 400));
const kFor = rounds => rounds < 2 ? kNew : kSettled;

export function parkOf(spot) {
  if (spot.startsWith('st-cloud:')) return 'Heritage Park · St. Cloud';
  if (spot.startsWith('third-lair:')) return '3rd Lair · Golden Valley';
  return 'Orono Park · Elk River';
}
const spotLabel = name => name.replace(/ \((St\. Cloud|3rd Lair)\)$/, '');

// Compares two sort keys item by item.
function before(x, y) {
  const i = x.findIndex((value, k) => value !== y[k]);
  return i >= 0 && x[i] < y[i];
}
function hex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''); }
const hashToken = async token => digest(new TextEncoder().encode('voter/' + token));
function validName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 40 &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

export class CrownVotes {
  constructor(ctx, sql) {
    this.ctx = ctx;
    this.sql = sql;
    const tables = new Set(sql.exec("SELECT name FROM sqlite_master WHERE type='table'").toArray().map(row => row.name));
    sql.exec(`
      CREATE TABLE IF NOT EXISTS voters (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT UNIQUE NOT NULL, tester INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS matchups (
        id INTEGER PRIMARY KEY AUTOINCREMENT, a TEXT NOT NULL, b TEXT NOT NULL, opened INTEGER NOT NULL, closed INTEGER,
        aVotes INTEGER, bVotes INTEGER, testVotes INTEGER, aBefore REAL, bBefore REAL, aAfter REAL, bAfter REAL, aK INTEGER, bK INTEGER,
        aTrick TEXT, bTrick TEXT, aSkater TEXT, bSkater TEXT, aSpot TEXT, bSpot TEXT, CHECK (a < b), UNIQUE (a, b)
      );
      CREATE TABLE IF NOT EXISTS matchup_votes (
        matchup INTEGER NOT NULL, voter TEXT NOT NULL, pick TEXT NOT NULL CHECK(pick IN ('a','b')),
        created INTEGER NOT NULL, PRIMARY KEY(matchup, voter)
      );
    `);
    const columns = sql.exec('PRAGMA table_info(clips)').toArray().map(column => column.name);
    if (!columns.includes('rating')) {
      ctx.storage.transactionSync(() => {
        sql.exec('ALTER TABLE clips ADD COLUMN rating REAL');
        sql.exec('ALTER TABLE clips ADD COLUMN rounds INTEGER NOT NULL DEFAULT 0');
        sql.exec('ALTER TABLE clips ADD COLUMN voter TEXT');
      });
    }
    // Same-spot challenges were replaced by site-wide matchups. Their votes are
    // discarded once and every clip starts over at the provisional score.
    if (tables.has('challenges')) {
      ctx.storage.transactionSync(() => {
        sql.exec('DROP TABLE IF EXISTS ballots');
        sql.exec('DROP TABLE IF EXISTS challenges');
        sql.exec("UPDATE clips SET rating=NULL, rounds=0, points=?, provisional=1 WHERE state='scored'", provisionalPoints);
      });
    }
    // Each tag wipes every vote and matchup once, the first time the server starts with it.
    sql.exec('CREATE TABLE IF NOT EXISTS vote_resets (tag TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    for (const tag of resetTags) {
      if (sql.exec('SELECT 1 FROM vote_resets WHERE tag=?', tag).toArray().length) continue;
      ctx.storage.transactionSync(() => {
        sql.exec('DELETE FROM matchup_votes');
        sql.exec('DELETE FROM matchups');
        sql.exec("UPDATE clips SET rating=NULL, rounds=0, points=?, provisional=1 WHERE state='scored'", provisionalPoints);
        sql.exec('INSERT INTO vote_resets (tag, at) VALUES (?, ?)', tag, Date.now());
      });
    }
  }

  async voter(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    return this.sql.exec('SELECT id,name,tester FROM voters WHERE token=?', await hashToken(token)).toArray()[0] || null;
  }

  // Ties a new upload to the phone's voting profile, so its owner cannot vote on it.
  async claim(clip, token) {
    const voter = await this.voter(token);
    if (voter) this.sql.exec('UPDATE clips SET voter=? WHERE id=?', voter.id, clip);
  }

  async createVoter(name, tester = false) {
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const voter = {id: crypto.randomUUID(), name: name.trim(), tester: Number(tester)};
    this.sql.exec('INSERT INTO voters (id,name,token,tester,created) VALUES (?,?,?,?,?)',
      voter.id, voter.name, await hashToken(token), voter.tester, Date.now());
    return {...voter, token};
  }

  scored() {
    return this.sql.exec(`SELECT id,spot,spotName,skater,trick,points,provisional,created,rating,rounds,voter
      FROM clips WHERE state='scored' ORDER BY created,id`).toArray();
  }

  // An owner who edits a score on the review page sets the rating that score implies.
  rating(clip) {
    if (clip.rating === null || pointsOf(clip.rating) !== clip.points) return ratingOf(clip.points);
    return clip.rating;
  }

  // The crown goes to the best voted clip at the spot. Until one has votes, the first clip holds it.
  holderOf(clips) {
    const ranked = clips.filter(clip => clip.rounds > 0);
    if (!ranked.length) return clips[0] || null;
    return ranked.reduce((best, clip) => this.rating(clip) > this.rating(best) ? clip : best);
  }

  // Opens matchups between clips that have not met, up to a few per clip at a
  // time, so one voter can keep voting. Clips with the fewest votes go first,
  // same spot before other spots, then the closest score. A matchup settles on
  // the scores both clips have when it closes.
  schedule(now) {
    const clips = this.scored();
    const load = new Map();
    for (const row of this.sql.exec('SELECT a,b FROM matchups WHERE closed IS NULL').toArray()) {
      for (const id of [row.a, row.b]) load.set(id, (load.get(id) || 0) + 1);
    }
    const met = new Set(this.sql.exec('SELECT a,b FROM matchups').toArray().map(row => row.a + '/' + row.b));
    const pairs = [];
    for (let i = 0; i < clips.length; i++) {
      for (let j = i + 1; j < clips.length; j++) {
        const [a, b] = clips[i].id < clips[j].id ? [clips[i], clips[j]] : [clips[j], clips[i]];
        if (met.has(a.id + '/' + b.id)) continue;
        pairs.push({a, b, key: [Math.min(a.rounds, b.rounds), Math.max(a.rounds, b.rounds), a.spot === b.spot ? 0 : 1,
          Math.abs(this.rating(a) - this.rating(b)), Math.max(a.created, b.created)]});
      }
    }
    // Fill the clips with the fewest open matchups first, so new clips are never starved.
    const loadOf = clip => load.get(clip.id) || 0;
    for (;;) {
      let best = null, bestKey = null;
      for (const pair of pairs) {
        if (pair.used || loadOf(pair.a) >= openPerClip || loadOf(pair.b) >= openPerClip) continue;
        const key = [Math.max(loadOf(pair.a), loadOf(pair.b)), loadOf(pair.a) + loadOf(pair.b), ...pair.key];
        if (!bestKey || before(key, bestKey)) { best = pair; bestKey = key; }
      }
      if (!best) return;
      best.used = true;
      this.sql.exec('INSERT INTO matchups (a,b,opened) VALUES (?,?,?)', best.a.id, best.b.id, now);
      load.set(best.a.id, loadOf(best.a) + 1);
      load.set(best.b.id, loadOf(best.b) + 1);
    }
  }

  // Settles finished matchups and opens new ones. Runs before every read.
  sync(now = Date.now()) {
    this.ctx.storage.transactionSync(() => {
      for (const clip of this.sql.exec("SELECT id,points,rating FROM clips WHERE state='scored' AND rating IS NOT NULL").toArray()) {
        if (pointsOf(clip.rating) !== clip.points) this.sql.exec('UPDATE clips SET rating=? WHERE id=?', ratingOf(clip.points), clip.id);
      }
      const open = this.sql.exec(`SELECT m.*, (SELECT COUNT(*) FROM matchup_votes v WHERE v.matchup=m.id) AS votes,
        (SELECT COUNT(*) FROM clips c WHERE c.state='scored' AND c.id IN (m.a, m.b)) AS alive
        FROM matchups m WHERE closed IS NULL`).toArray();
      for (const matchup of open) {
        if (matchup.alive < 2) {
          this.sql.exec('DELETE FROM matchup_votes WHERE matchup=?', matchup.id);
          this.sql.exec('DELETE FROM matchups WHERE id=?', matchup.id);
        } else if (matchup.votes >= seats || (matchup.votes > 0 && now - matchup.opened >= windowMs)) {
          this.settle(matchup.id, now);
        }
      }
      this.schedule(now);
    });
  }

  settle(id, now) {
    const matchup = this.sql.exec('SELECT * FROM matchups WHERE id=?', id).one();
    const clip = clipId => this.sql.exec('SELECT id,skater,trick,spot,spotName,points,rating,rounds FROM clips WHERE id=?', clipId).one();
    const a = clip(matchup.a), b = clip(matchup.b);
    const tally = this.sql.exec(`SELECT COUNT(*) FILTER (WHERE pick='a') AS a, COUNT(*) FILTER (WHERE pick='b') AS b,
      COUNT(*) FILTER (WHERE v.tester=1) AS tests FROM matchup_votes m LEFT JOIN voters v ON v.id=m.voter WHERE m.matchup=?`, id).one();
    const votes = tally.a + tally.b;
    const before = [this.rating(a), this.rating(b)];
    const shift = (votes / seats) * (tally.a / votes - expectedShare(before[0], before[1]));
    const k = [kFor(a.rounds), kFor(b.rounds)];
    const after = [before[0] + k[0] * shift, before[1] - k[1] * shift];
    for (const [row, rating] of [[a, after[0]], [b, after[1]]]) {
      this.sql.exec('UPDATE clips SET rating=?, points=?, provisional=0, rounds=rounds+1 WHERE id=?', rating, pointsOf(rating), row.id);
    }
    this.sql.exec(`UPDATE matchups SET closed=?, aVotes=?, bVotes=?, testVotes=?, aBefore=?, bBefore=?, aAfter=?, bAfter=?, aK=?, bK=?,
      aTrick=?, bTrick=?, aSkater=?, bSkater=?, aSpot=?, bSpot=? WHERE id=?`, now, tally.a, tally.b, tally.tests, ...before, ...after, ...k,
      a.trick, b.trick, a.skater, b.skater, spotLabel(a.spotName), spotLabel(b.spotName), id);
  }

  // Public standings: every published clip's place at its spot, its open matchup and the arithmetic behind its points.
  board() {
    const clips = this.scored();
    const byId = new Map(clips.map(clip => [clip.id, clip]));
    const open = new Map();
    for (const row of this.sql.exec(`SELECT m.id, m.a, m.b, m.opened,
        (SELECT COUNT(*) FROM matchup_votes v WHERE v.matchup=m.id) AS votes FROM matchups m WHERE closed IS NULL
        ORDER BY votes DESC, m.id`).toArray()) {
      for (const id of [row.a, row.b]) {
        if (!open.has(id)) open.set(id, []);
        open.get(id).push(row);
      }
    }
    const history = new Map();
    for (const m of this.sql.exec('SELECT * FROM matchups WHERE closed IS NOT NULL ORDER BY closed, id').toArray()) {
      for (const side of ['a', 'b']) {
        const other = side === 'a' ? 'b' : 'a';
        const votes = m.aVotes + m.bVotes, mine = m[side + 'Before'], theirs = m[other + 'Before'];
        const entry = {
          matchup: m.id, closed: m.closed,
          opponent: {trick: m[other + 'Trick'], skater: m[other + 'Skater'], spot: m[other + 'Spot'], sameSpot: m.aSpot === m.bSpot},
          votesFor: m[side + 'Votes'], votesAgainst: m[other + 'Votes'], votes, testVotes: m.testVotes,
          expected: expectedShare(mine, theirs), share: m[side + 'Votes'] / votes, k: m[side + 'K'],
          ratingBefore: mine, ratingAfter: m[side + 'After'], pointsBefore: pointsOf(mine), pointsAfter: pointsOf(m[side + 'After']),
          opponentPoints: pointsOf(theirs)
        };
        if (!history.has(m[side])) history.set(m[side], []);
        history.get(m[side]).push(entry);
      }
    }
    const bySpot = new Map();
    for (const clip of clips) {
      if (!bySpot.has(clip.spot)) bySpot.set(clip.spot, []);
      bySpot.get(clip.spot).push(clip);
    }
    const result = {};
    for (const spotClips of bySpot.values()) {
      const holder = this.holderOf(spotClips);
      const ranked = spotClips.filter(clip => clip.rounds > 0 || clip.id === holder.id)
        .sort((a, b) => (b.id === holder.id) - (a.id === holder.id) || this.rating(b) - this.rating(a) || a.created - b.created);
      for (const clip of spotClips) {
        const rank = ranked.indexOf(clip) + 1;
        const info = {status: rank === 1 ? 'crown' : rank ? 'ranked' : 'unranked', rank: rank || null,
          rating: this.rating(clip), points: pointsOf(this.rating(clip)), rounds: clip.rounds,
          alone: spotClips.length === 1, byDefault: clip.id === holder.id && clip.rounds === 0, math: history.get(clip.id) || []};
        info.matchups = (open.get(clip.id) || []).map(m => {
          const other = byId.get(m.a === clip.id ? m.b : m.a);
          return {id: m.id, votes: m.votes, needed: seats - m.votes, deadline: m.opened + windowMs,
            opponent: {trick: other.trick, spot: spotLabel(other.spotName), sameSpot: other.spot === clip.spot}};
        });
        result[clip.id] = info;
      }
    }
    return {clips: result, rules: {seats, hours, kNew, kSettled, startPoints: provisionalPoints, startRating: ratingOf(provisionalPoints)}};
  }

  async next(data) {
    const voter = await this.voter(data?.token);
    if (!voter) return fail(401, 'Set up your skater name to vote.');
    const skipped = Array.isArray(data.skip) ? data.skip.filter(Number.isSafeInteger).slice(0, 200) : [];
    const rows = this.sql.exec(`SELECT m.id, m.a, m.b, m.opened,
        (SELECT COUNT(*) FROM matchup_votes v WHERE v.matchup=m.id) AS votes,
        a.trick AS aTrick, b.trick AS bTrick, a.spot AS aSpot, b.spot AS bSpot, a.spotName AS aSpotName, b.spotName AS bSpotName,
        a.voter AS aOwner, b.voter AS bOwner,
        EXISTS (SELECT 1 FROM matchup_votes v WHERE v.matchup=m.id AND v.voter=?) AS voted
      FROM matchups m JOIN clips a ON a.id=m.a JOIN clips b ON b.id=m.b
      WHERE m.closed IS NULL ORDER BY votes DESC, m.opened, m.id`, voter.id).toArray();
    const own = row => row.aOwner === voter.id || row.bOwner === voter.id;
    const eligible = rows.filter(row => !row.voted && !own(row));
    const fresh = eligible.filter(row => !skipped.includes(row.id));
    const counts = {open: rows.length, voted: rows.filter(row => row.voted).length, own: rows.filter(own).length, waiting: fresh.length};
    const profile = {id: voter.id, name: voter.name, tester: Boolean(voter.tester)};
    // Matchups closest to settling come first, so votes finish scores instead of spreading thin.
    const row = (Number.isSafeInteger(data.prefer) && fresh.find(r => r.id === data.prefer)) || fresh[0];
    if (!row) return json({voter: profile, counts, matchup: null});
    const side = key => ({clip: row[key], trick: row[key + 'Trick'], spot: spotLabel(row[key + 'SpotName']), park: parkOf(row[key + 'Spot'])});
    const sides = [side('a'), side('b')];
    // Each voter sees a fixed but independent A/B order.
    if (parseInt((await digest(new TextEncoder().encode(row.id + '/' + voter.id))).slice(0, 2), 16) & 1) sides.reverse();
    return json({voter: profile, counts, matchup: {id: row.id, votes: row.votes, needed: seats - row.votes,
      deadline: row.opened + windowMs, sameSpot: row.aSpot === row.bSpot, sides}});
  }

  async ballot(data) {
    const voter = await this.voter(data?.token);
    if (!voter) return fail(401, 'Set up your skater name to vote.');
    if (!Number.isSafeInteger(data.matchup) || typeof data.clip !== 'string') return fail(400, 'Choose clip A or clip B.');
    const result = this.ctx.storage.transactionSync(() => {
      const matchup = this.sql.exec('SELECT * FROM matchups WHERE id=?', data.matchup).toArray()[0];
      if (!matchup || matchup.closed !== null) return fail(409, 'That matchup has already been decided. Load the next one.');
      const pick = data.clip === matchup.a ? 'a' : data.clip === matchup.b ? 'b' : null;
      if (!pick) return fail(400, 'That clip is not in this matchup.');
      const owners = this.sql.exec('SELECT voter FROM clips WHERE id IN (?,?)', matchup.a, matchup.b).toArray();
      if (owners.some(row => row.voter === voter.id)) return fail(403, 'You cannot vote on a matchup with your own clip.');
      const prior = this.sql.exec('SELECT pick FROM matchup_votes WHERE matchup=? AND voter=?', matchup.id, voter.id).toArray()[0];
      if (prior) return prior.pick === pick ? json({recorded: true}) : fail(409, 'You already voted in this matchup.');
      this.sql.exec('INSERT INTO matchup_votes (matchup,voter,pick,created) VALUES (?,?,?,?)', matchup.id, voter.id, pick, Date.now());
      return json({recorded: true});
    });
    if (result.ok) this.sync();
    return result;
  }

  ownerList() {
    const matchups = this.sql.exec(`SELECT m.*, a.trick AS aTrickNow, b.trick AS bTrickNow, a.skater AS aSkaterNow, b.skater AS bSkaterNow,
        a.spotName AS aSpotNow, b.spotName AS bSpotNow
      FROM matchups m LEFT JOIN clips a ON a.id=m.a LEFT JOIN clips b ON b.id=m.b ORDER BY (m.closed IS NULL) DESC, m.id DESC`).toArray();
    const votes = this.sql.exec(`SELECT m.matchup, m.pick, m.created, v.name, v.tester FROM matchup_votes m
      LEFT JOIN voters v ON v.id=m.voter ORDER BY m.created`).toArray();
    const voters = this.sql.exec(`SELECT v.id, v.name, v.tester, v.created, (SELECT COUNT(*) FROM matchup_votes m WHERE m.voter=v.id) AS ballots
      FROM voters v ORDER BY v.created DESC LIMIT 200`).toArray();
    return {matchups: matchups.map(m => ({...m, ballots: votes.filter(v => v.matchup === m.id)})), voters};
  }

  async owner(request, path) {
    if (path === '/review/voting/list') { this.sync(); return json(this.ownerList()); }
    const data = await readJSON(request);
    if (path === '/review/voting/testers') {
      const count = data?.count;
      if (!Number.isSafeInteger(count) || count < 1 || count > 8) return fail(400, 'Make 1 to 8 test profiles.');
      const existing = this.sql.exec('SELECT COUNT(*) AS n FROM voters WHERE tester=1').one().n;
      const made = [];
      for (let i = 0; i < count; i++) made.push(await this.createVoter('Test skater ' + (existing + i + 1), true));
      const packed = btoa(JSON.stringify(made.map(({id, name, token}) => ({id, name, token}))))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return json({link: siteURL + 'vote.html#testers=' + packed, testers: made.map(({id, name}) => ({id, name}))});
    }
    if (path === '/review/voting/reset') {
      if (data?.confirm !== 'reset') return fail(400, 'Confirm the reset.');
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM matchup_votes');
        this.sql.exec('DELETE FROM matchups');
        this.sql.exec("UPDATE clips SET rating=NULL, rounds=0, points=?, provisional=1 WHERE state='scored'", provisionalPoints);
      });
      this.sync();
      return json({reset: true});
    }
    return fail(404, 'Unknown route.');
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/review/voting/')) return this.owner(request, path);
    this.sync();
    if (path === '/votes/board') return json(this.board());
    const data = await readJSON(request);
    if (path === '/votes/profile') {
      if (data?.token !== undefined) {
        const voter = await this.voter(data.token);
        return voter ? json({voter: {id: voter.id, name: voter.name, tester: Boolean(voter.tester)}}) : fail(401, 'This phone’s voting profile was not found.');
      }
      if (!validName(data?.name)) return fail(400, 'Enter a skater name up to 40 characters.');
      const {id, name, token} = await this.createVoter(data.name);
      return json({voter: {id, name, tester: false}, token}, 201);
    }
    if (path === '/votes/next') return this.next(data);
    if (path === '/votes/ballot') return this.ballot(data);
    return fail(404, 'Unknown route.');
  }
}
