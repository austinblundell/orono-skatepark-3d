// Crown voting. Skaters pick the better of two published clips from anywhere on
// the site, and every vote counts right away: one fit of all the votes finds the
// scores that best explain who beat whom, starting each clip from its trick's
// average. A clip shows a score after 15 votes and settles at 30. Each spot's
// crown is its best scored clip; a clip alone at its spot keeps the crown.
//
// One person casts at most 5 votes on any one clip, so a score always comes from at
// least 3 people. Each voter sees a clip at most twice in any 5 matchups in a row,
// and never twice in a row, unless every pair they have left breaks that.
//
// Points are half as steep as vote odds. Chance A beats B = A² / (A² + B²), so a
// clip with twice the points is expected to win 4 votes in 5. Inside, that is a
// Bradley–Terry rating: points = 300 × 10^((rating − 390.8) / 800).
import {json, fail, readJSON, digest, provisionalPoints} from './clip-http.mjs';

export const scoredAt = 15, settledAt = 30;
// The most votes one person casts on any one clip.
export const votesPerClipEach = 5;
// The daily ask follows voting pressure: the votes every clip still needs to settle, shared among a
// typical day's voters, in rounds of 5, never more than 15. None when every clip is settled.
export const dailyMost = 15, dailyLeast = 5;
// A clip shows at most recentMost times in any recentWindow matchups in a row for one voter.
const recentWindow = 5, recentMost = 2;
// How far apart trick averages usually sit, and clips of one trick, in rating units.
export const trickSpread = 200, clipSpread = 120;
export const startRating = 200 + 400 * Math.log10(3);
const logit = Math.LN10 / 400;
// Pairs at the same spot decide crowns, so they are asked a little sooner.
const sameSpotBoost = 1.25;
// The likely range holds the score that unlimited votes would give 8 times in 10.
const likely = 1.2816;
// One-time changes, applied the first time the server starts with each tag:
// 'wipe' deletes every vote; 'rescore' keeps the votes and rescores every clip; 'testers' deletes
// the owner's test profiles and their votes, since voting is for real now.
// 'fit-2026-12-11' started every score over when one fit of all votes replaced matchup steps.
// 'reset-2026-12-11b' cleared the test votes the owner cast after launch.
// 'voter:<name>' deletes every vote cast by profiles with that name and keeps the profiles; the owner asked
// to reset the votes of "Austin" on 2026-12-11.
const upgrades = [['2026-12-11', 'wipe'], ['fit-2026-12-11', 'wipe'], ['reset-2026-12-11b', 'wipe'], ['reset-2026-12-11c', 'wipe'], ['no-testers-2026-12-11', 'testers'],
  ['reset-austin-2026-12-11', 'voter:Austin']];
export const siteURL = 'https://austinblundell.github.io/orono-skatepark-3d/';

export const ratingOf = points => startRating + 800 * Math.log10(Math.max(points, 1) / provisionalPoints);
export const pointsOf = rating => Math.round(provisionalPoints * 10 ** ((rating - startRating) / 800));
export const winChance = (mine, theirs) => 1 / (1 + 10 ** ((theirs - mine) / 400));

export function parkOf(spot, spotName = '') {
  if (spot.startsWith('board:')) return / \(([^()]*)\)$/.exec(spotName)?.[1] || 'Google 3D page';
  if (spot.startsWith('st-cloud:')) return 'Heritage Park · St. Cloud';
  if (spot.startsWith('third-lair:')) return '3rd Lair · Golden Valley';
  return 'Orono Park · Elk River';
}
const spotLabel = (name, spot = '') => name.replace(spot.startsWith('board:') ? / \([^()]*\)$/ : / \((St\. Cloud|3rd Lair)\)$/, '');
// A clip is the voter's own if it was uploaded from their phone or posted under their skater name.
const nameKey = name => (name || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const ownedBy = (clip, voter) => clip.voter === voter.id || (nameKey(clip.skater) !== '' && nameKey(clip.skater) === nameKey(voter.name));
const trickName = clip => clip.trick?.trim().replace(/\s+/g, ' ') || '';
const trickKey = clip => trickName(clip) ? 'trick:' + trickName(clip).toLowerCase() : 'clip:' + clip.id;

function hex(bytes) { return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''); }
const hashToken = async token => digest(new TextEncoder().encode('voter/' + token));
function validName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 40 &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}
// A small fixed number per voter and pair, so equally useful pairs reach different voters.
function jitter(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 2 ** 32;
}

function cholesky(a, n) {
  const l = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i * n + j];
      for (let k = 0; k < j; k++) s -= l[i * n + k] * l[j * n + k];
      l[i * n + j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / l[j * n + j];
    }
  }
  return l;
}
function solve(l, n, b) {
  const y = new Float64Array(n), x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= l[i * n + k] * y[k];
    y[i] = s / l[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= l[k * n + i] * x[k];
    x[i] = s / l[i * n + i];
  }
  return x;
}
function invert(l, n) {
  const inverse = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    const unit = new Float64Array(n);
    unit[j] = 1;
    solve(l, n, unit).forEach((value, i) => { inverse[i * n + j] = value; });
  }
  return inverse;
}
const softplus = x => x > 0 ? x + Math.log1p(Math.exp(-x)) : Math.log1p(Math.exp(x));

// Clips without a reviewer's start, grouped by trick name.
function trickGroups(clips) {
  const groups = new Map();
  clips.forEach((clip, i) => {
    if (clip.start != null) return;
    const key = trickKey(clip);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  return groups;
}

// The ratings that best explain every vote, and how sure each one is. Votes
// follow Bradley–Terry odds. Before votes, clips of one trick share a trick
// average that sits about trickSpread from the site average, and each clip sits
// about clipSpread from its trick's average. A score typed by the reviewer
// replaces the trick average for that clip.
export function fitRatings(clips, results, warm = new Map()) {
  const n = clips.length, at = new Map(clips.map((clip, i) => [clip.id, i]));
  const precision = new Float64Array(n * n), mean = new Float64Array(n).fill(startRating);
  for (const members of trickGroups(clips).values()) {
    const share = trickSpread ** 2 / (clipSpread ** 2 + members.length * trickSpread ** 2);
    for (const i of members) for (const j of members) precision[i * n + j] = (Number(i === j) - share) / clipSpread ** 2;
  }
  clips.forEach((clip, i) => {
    if (clip.start == null) return;
    precision[i * n + i] = clipSpread ** -2;
    mean[i] = clip.start;
  });
  const pairs = results.map(r => [at.get(r.a), at.get(r.b), r.aWins, r.bWins])
    .filter(([i, j, x, y]) => i !== undefined && j !== undefined && x + y > 0);
  const cost = theta => {
    let total = 0;
    for (const [i, j, x, y] of pairs) {
      const gap = logit * (theta[i] - theta[j]);
      total += x * softplus(-gap) + y * softplus(gap);
    }
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) total += (theta[i] - mean[i]) * precision[i * n + j] * (theta[j] - mean[j]) / 2;
    }
    return total;
  };
  const slope = theta => {
    const grad = new Float64Array(n), hess = Float64Array.from(precision);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) grad[i] += precision[i * n + j] * (theta[j] - mean[j]);
    for (const [i, j, x, y] of pairs) {
      const p = 1 / (1 + Math.exp(-logit * (theta[i] - theta[j])));
      const g = logit * ((x + y) * p - x), h = logit ** 2 * (x + y) * p * (1 - p);
      grad[i] += g; grad[j] -= g;
      hess[i * n + i] += h; hess[j * n + j] += h; hess[i * n + j] -= h; hess[j * n + i] -= h;
    }
    return {grad, hess};
  };
  // Newton steps, halved whenever a full step would fit the votes worse.
  let theta = Float64Array.from(clips, (clip, i) => warm.get(clip.id) ?? mean[i]), fit = cost(theta);
  for (let round = 0; round < 100 && n; round++) {
    const {grad, hess} = slope(theta);
    const move = solve(cholesky(hess, n), n, grad);
    let scale = 1, next, after;
    for (;;) {
      next = theta.map((value, i) => value - scale * move[i]);
      after = cost(next);
      if (after <= fit || scale < 1e-6) break;
      scale /= 2;
    }
    theta = next;
    fit = after;
    if (move.reduce((most, value) => Math.max(most, Math.abs(value)), 0) * scale < 1e-7) break;
  }
  return {theta, cov: n ? invert(cholesky(slope(theta).hess, n), n) : new Float64Array(0), mean};
}

export class CrownVotes {
  constructor(ctx, sql) {
    this.ctx = ctx;
    this.sql = sql;
    this.model = null;
    const tables = new Set(sql.exec("SELECT name FROM sqlite_master WHERE type='table'").toArray().map(row => row.name));
    // A matchup is a pair of clips. Its votes keep counting, and each voter votes once per pair.
    // The columns after 'closed' hold results from the old one-off matchups and are no longer written.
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
    ctx.storage.transactionSync(() => {
      if (!columns.includes('rating')) {
        sql.exec('ALTER TABLE clips ADD COLUMN rating REAL');
        sql.exec('ALTER TABLE clips ADD COLUMN rounds INTEGER NOT NULL DEFAULT 0');
        sql.exec('ALTER TABLE clips ADD COLUMN voter TEXT');
      }
      // A score the reviewer types becomes where that clip starts, as a rating.
      if (!columns.includes('start')) sql.exec('ALTER TABLE clips ADD COLUMN start REAL');
    });
    // Same-spot challenges were replaced by site-wide matchups. Their votes are
    // discarded once and every clip starts over.
    if (tables.has('challenges')) {
      ctx.storage.transactionSync(() => {
        sql.exec('DROP TABLE IF EXISTS ballots');
        sql.exec('DROP TABLE IF EXISTS challenges');
        sql.exec("UPDATE clips SET rating=NULL, rounds=0, points=?, provisional=1 WHERE state='scored'", provisionalPoints);
      });
    }
    sql.exec('CREATE TABLE IF NOT EXISTS vote_resets (tag TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    for (const [tag, kind] of upgrades) {
      if (sql.exec('SELECT 1 FROM vote_resets WHERE tag=?', tag).toArray().length) continue;
      ctx.storage.transactionSync(() => {
        if (kind === 'wipe') {
          sql.exec('DELETE FROM matchup_votes');
          sql.exec('DELETE FROM matchups');
        }
        if (kind.startsWith('voter:')) {
          const key = nameKey(kind.slice(6));
          for (const {id} of sql.exec('SELECT id, name FROM voters').toArray().filter(v => nameKey(v.name) === key)) {
            sql.exec('DELETE FROM matchup_votes WHERE voter=?', id);
          }
        }
        if (kind === 'testers') {
          sql.exec('DELETE FROM matchup_votes WHERE voter IN (SELECT id FROM voters WHERE tester=1)');
          sql.exec('DELETE FROM voters WHERE tester=1');
        }
        sql.exec("UPDATE clips SET rating=NULL, start=NULL, rounds=0, points=?, provisional=1 WHERE state='scored'", provisionalPoints);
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

  // Scores every published clip from all the votes and saves the scores to the
  // clips table. Runs before every read and after every vote; the fit is reused
  // until a vote, a clip or a trick name changes.
  sync() {
    return this.ctx.storage.transactionSync(() => {
      const clips = this.sql.exec(`SELECT id,spot,spotName,skater,trick,points,provisional,created,rating,start,voter
        FROM clips WHERE state='scored' ORDER BY created,id`).toArray();
      for (const clip of clips) {
        // Saved scores always match their ratings, so a mismatch is a score the reviewer typed.
        if (clip.rating === null ? !clip.provisional : pointsOf(clip.rating) !== clip.points) {
          clip.start = ratingOf(clip.points);
          this.sql.exec('UPDATE clips SET start=? WHERE id=?', clip.start, clip.id);
        }
      }
      const results = this.sql.exec(`SELECT m.id, m.a, m.b, COUNT(*) FILTER (WHERE v.pick='a') AS aWins,
          COUNT(*) FILTER (WHERE v.pick='b') AS bWins, COUNT(*) FILTER (WHERE t.tester=1) AS tests
        FROM matchups m JOIN matchup_votes v ON v.matchup=m.id LEFT JOIN voters t ON t.id=v.voter GROUP BY m.id ORDER BY m.id`).toArray();
      const key = JSON.stringify([clips.map(clip => [clip.id, trickKey(clip), clip.start]), results.map(r => [r.id, r.aWins, r.bWins, r.tests])]);
      if (this.model?.key !== key) this.model = this.score(clips, results, key);
      const model = this.model;
      model.clips = clips;
      clips.forEach((clip, i) => {
        const rating = model.theta[i], points = pointsOf(rating), provisional = Number(model.votes[i] < scoredAt);
        if (clip.rating === rating && clip.points === points && clip.provisional === provisional) return;
        this.sql.exec('UPDATE clips SET rating=?, points=?, provisional=? WHERE id=?', rating, points, provisional, clip.id);
        Object.assign(clip, {rating, points, provisional});
      });
      return model;
    });
  }

  score(clips, results, key) {
    const previous = this.model;
    const warm = new Map(previous ? previous.clips.map((clip, i) => [clip.id, previous.theta[i]])
      : clips.filter(clip => clip.rating !== null).map(clip => [clip.id, clip.rating]));
    const {theta, cov} = fitRatings(clips, results, warm);
    const n = clips.length, at = new Map(clips.map((clip, i) => [clip.id, i]));
    const votes = new Array(n).fill(0);
    for (const r of results) {
      const i = at.get(r.a), j = at.get(r.b);
      if (i === undefined || j === undefined) continue;
      votes[i] += r.aWins + r.bWins;
      votes[j] += r.aWins + r.bWins;
    }
    // Votes only show how clips compare, and 300 points is the site average, so
    // each score's spread is measured against the site average.
    const rowMean = Array.from({length: n}, (_, i) => cov.subarray(i * n, i * n + n).reduce((s, v) => s + v, 0) / n);
    const grand = rowMean.reduce((s, v) => s + v, 0) / (n || 1);
    const spread = rowMean.map((r, i) => Math.sqrt(Math.max(0, cov[i * n + i] - 2 * r + grand)));
    return {key, clips, at, theta, cov, votes, spread, results, gains: null};
  }

  // One more vote on the pair u = e(a) − e(b) shrinks the total spread of the
  // scores, measured against the site average, by w·uᵀMu / (1 + w·uᵀΣu), where
  // w is the vote's information and M = (CΣ)ᵀ(CΣ). Returns M.
  gains(model) {
    if (model.gains) return model.gains;
    const n = model.clips.length, centred = Float64Array.from(model.cov);
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += centred[i * n + j];
      for (let i = 0; i < n; i++) centred[i * n + j] -= s / n;
    }
    const m = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let s = 0;
        for (let k = 0; k < n; k++) s += centred[k * n + i] * centred[k * n + j];
        m[i * n + j] = m[j * n + i] = s;
      }
    }
    return model.gains = m;
  }

  // Where a clip's score starts before its own votes: the reviewer's score, or the
  // average of the other clips of its trick pulled toward the site average.
  startOf(model, i) {
    const clip = model.clips[i];
    if (clip.start != null) return {from: 'reviewer', points: pointsOf(clip.start)};
    const others = [];
    model.clips.forEach((other, j) => { if (j !== i && other.start == null && trickKey(other) === trickKey(clip)) others.push(j); });
    if (!others.length) return {from: 'site', points: provisionalPoints};
    const share = trickSpread ** 2 / (clipSpread ** 2 + others.length * trickSpread ** 2);
    const rating = startRating + share * others.reduce((s, j) => s + model.theta[j] - startRating, 0);
    return {from: 'trick', points: pointsOf(rating), clips: others.length, trick: trickName(clip)};
  }

  // Public standings: every clip's place at its spot, its score once it has enough
  // votes, and the record behind it.
  board(model) {
    const {clips, theta, votes, spread} = model, n = clips.length;
    const scored = i => votes[i] >= scoredAt;
    const bySpot = new Map();
    clips.forEach((clip, i) => {
      if (!bySpot.has(clip.spot)) bySpot.set(clip.spot, []);
      bySpot.get(clip.spot).push(i);
    });
    const pairsOf = new Map(clips.map(clip => [clip.id, []]));
    for (const r of model.results) {
      const i = model.at.get(r.a), j = model.at.get(r.b);
      if (i === undefined || j === undefined) continue;
      for (const [mine, other, won, lost] of [[i, j, r.aWins, r.bWins], [j, i, r.bWins, r.aWins]]) {
        const o = clips[other];
        pairsOf.get(clips[mine].id).push({
          opponent: {trick: o.trick, skater: o.skater, spot: spotLabel(o.spotName, o.spot), sameSpot: o.spot === clips[mine].spot,
            points: scored(other) ? pointsOf(theta[other]) : null},
          votesFor: won, votesAgainst: lost, testVotes: r.tests,
          expected: scored(mine) && scored(other) ? winChance(theta[mine], theta[other]) : null
        });
      }
    }
    const result = {};
    for (const members of bySpot.values()) {
      // The crown goes to the best scored clip at the spot. Until one has a score, the first clip holds it.
      const ranked = members.filter(scored).sort((x, y) => theta[y] - theta[x] || clips[x].created - clips[y].created);
      if (!ranked.length) ranked.push(members[0]);
      for (const i of members) {
        const rank = ranked.indexOf(i) + 1, has = scored(i);
        const pairs = pairsOf.get(clips[i].id).sort((x, y) => y.votesFor + y.votesAgainst - x.votesFor - x.votesAgainst);
        result[clips[i].id] = {
          status: rank === 1 ? 'crown' : rank ? 'ranked' : 'unscored', rank: rank || null,
          alone: members.length === 1, byDefault: rank === 1 && !has,
          votes: votes[i], scored: has, settled: votes[i] >= settledAt, waiting: n < 2,
          needed: Math.max(0, scoredAt - votes[i]), toSettle: Math.max(0, settledAt - votes[i]),
          points: has ? pointsOf(theta[i]) : null,
          low: has ? pointsOf(theta[i] - likely * spread[i]) : null,
          high: has ? pointsOf(theta[i] + likely * spread[i]) : null,
          start: this.startOf(model, i), pairs
        };
      }
    }
    const total = votes.reduce((s, v) => s + v, 0) / 2;
    return {clips: result, rules: {startPoints: provisionalPoints, scoredAt, settledAt, votesPerClipEach, votes: total, clips: n}};
  }

  // The next pair for this voter: the one whose vote would sharpen the scores
  // most, never with the voter's own clip, a pair they already voted on, or a clip
  // they have already voted on 5 times. A pair that would show a clip twice in a
  // row, or a third time in 5 matchups, waits until no other pair is left.
  async next(data, model) {
    const voter = await this.voter(data?.token);
    if (!voter) return fail(401, 'Set up your skater name to vote.');
    const skipped = new Set(Array.isArray(data.skip) ? data.skip.filter(Number.isSafeInteger).slice(0, 500) : []);
    const ids = new Map(this.sql.exec('SELECT id,a,b FROM matchups').toArray().map(row => [row.a + '/' + row.b, row.id]));
    // This voter's ballots, newest first.
    const mine = this.sql.exec(`SELECT m.a, m.b FROM matchup_votes v JOIN matchups m ON m.id=v.matchup
      WHERE v.voter=? ORDER BY v.created DESC, v.rowid DESC`, voter.id).toArray();
    const voted = new Set(mine.map(row => row.a + '/' + row.b));
    // The phone sends its local midnight, so "today" follows the voter's clock; anything odd falls back to the last 24 hours.
    const now = Date.now(), since = Number.isSafeInteger(data.since) && data.since <= now && data.since > now - 2 * 86_400_000 ? data.since : now - 86_400_000;
    const today = this.sql.exec('SELECT COUNT(*) AS n FROM matchup_votes WHERE voter=? AND created>=?', voter.id, since).one().n;
    const appearances = rows => {
      const count = new Map();
      for (const row of rows) for (const clip of [row.a, row.b]) count.set(clip, (count.get(clip) || 0) + 1);
      return clip => count.get(clip) || 0;
    };
    const each = appearances(mine), recent = appearances(mine.slice(0, recentWindow - 1));
    const last = new Set(mine.length ? [mine[0].a, mine[0].b] : []);
    // 0: fine; 1: the clip was in the voter's last matchup; 2: it would be a third showing in recentWindow matchups.
    const repeatOf = clip => recent(clip) >= recentMost ? 2 : last.has(clip) ? 1 : 0;
    const {clips, theta, cov} = model, n = clips.length, m = this.gains(model);
    const counts = {voted: 0, left: 0, own: 0, capped: 0};
    let best = null, bestGain = -1, bestRepeat = 3, preferred = null;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const [x, y] = clips[i].id < clips[j].id ? [i, j] : [j, i];
        const key = clips[x].id + '/' + clips[y].id;
        if (voted.has(key)) { counts.voted++; continue; }
        if (ownedBy(clips[x], voter) || ownedBy(clips[y], voter)) { counts.own++; continue; }
        if (each(clips[x].id) >= votesPerClipEach || each(clips[y].id) >= votesPerClipEach) { counts.capped++; continue; }
        counts.left++;
        const id = ids.get(key);
        if (skipped.has(id)) continue;
        if (id !== undefined && id === data.prefer) preferred = [x, y];
        const p = 1 / (1 + Math.exp(-logit * (theta[x] - theta[y]))), w = logit ** 2 * p * (1 - p);
        const shrink = m[x * n + x] + m[y * n + y] - 2 * m[x * n + y];
        const spread = cov[x * n + x] + cov[y * n + y] - 2 * cov[x * n + y];
        const gain = w * shrink / (1 + w * spread) * (clips[x].spot === clips[y].spot ? sameSpotBoost : 1) *
          (1 + 1e-6 * jitter(voter.id + key));
        const repeat = Math.max(repeatOf(clips[x].id), repeatOf(clips[y].id));
        if (repeat < bestRepeat || (repeat === bestRepeat && gain > bestGain)) { best = [x, y]; bestGain = gain; bestRepeat = repeat; }
      }
    }
    const profile = {id: voter.id, name: voter.name, tester: Boolean(voter.tester)};
    const pick = preferred || best;
    const daily = this.pressure(model);
    if (!pick) return json({voter: profile, counts, perClip: votesPerClipEach, today, ...daily, matchup: null});
    const [a, b] = pick.map(i => clips[i]);
    this.sql.exec('INSERT OR IGNORE INTO matchups (a,b,opened) VALUES (?,?,?)', a.id, b.id, Date.now());
    const id = this.sql.exec('SELECT id FROM matchups WHERE a=? AND b=?', a.id, b.id).one().id;
    const side = clip => ({clip: clip.id, skater: clip.skater, trick: clip.trick, spot: spotLabel(clip.spotName, clip.spot), park: parkOf(clip.spot, clip.spotName)});
    const sides = [side(a), side(b)];
    // Each voter sees a fixed but independent A/B order.
    if (parseInt((await digest(new TextEncoder().encode(id + '/' + voter.id))).slice(0, 2), 16) & 1) sides.reverse();
    return json({voter: profile, counts, perClip: votesPerClipEach, today, ...daily, matchup: {id, sameSpot: a.spot === b.spot, sides}});
  }

  // How much voting the site needs today: votes still missing before every clip settles (each vote
  // serves two clips), split among the voters of a typical day this past week.
  pressure(model) {
    const short = model.clips.length < 2 ? [] : model.votes.filter(v => v < settledAt);
    const need = Math.ceil(short.reduce((sum, v) => sum + settledAt - v, 0) / 2);
    const weekly = this.sql.exec('SELECT COUNT(DISTINCT voter) AS n FROM matchup_votes WHERE created>=?', Date.now() - 7 * 86_400_000).one().n;
    const perDay = Math.max(1, weekly / 7);
    const dailyGoal = need ? Math.min(dailyMost, Math.max(dailyLeast, Math.ceil(need / perDay / 5) * 5)) : 0;
    return {dailyGoal, need, needClips: short.length, behind: need > perDay * dailyMost};
  }

  async ballot(data) {
    const voter = await this.voter(data?.token);
    if (!voter) return fail(401, 'Set up your skater name to vote.');
    if (!Number.isSafeInteger(data.matchup) || typeof data.clip !== 'string') return fail(400, 'Choose clip A or clip B.');
    const result = this.ctx.storage.transactionSync(() => {
      const matchup = this.sql.exec('SELECT id,a,b FROM matchups WHERE id=?', data.matchup).toArray()[0];
      const live = matchup ? this.sql.exec("SELECT voter, skater FROM clips WHERE state='scored' AND id IN (?,?)", matchup.a, matchup.b).toArray() : [];
      if (live.length < 2) return fail(409, 'One of those clips was removed. Load the next matchup.');
      const pick = data.clip === matchup.a ? 'a' : data.clip === matchup.b ? 'b' : null;
      if (!pick) return fail(400, 'That clip is not in this matchup.');
      if (live.some(row => ownedBy(row, voter))) return fail(403, 'You cannot vote on a matchup with your own clip.');
      const prior = this.sql.exec('SELECT pick FROM matchup_votes WHERE matchup=? AND voter=?', matchup.id, voter.id).toArray()[0];
      if (prior) return prior.pick === pick ? json({recorded: true}) : fail(409, 'You already voted in this matchup.');
      const used = this.sql.exec(`SELECT COUNT(*) FILTER (WHERE m.a=? OR m.b=?) AS a, COUNT(*) FILTER (WHERE m.a=? OR m.b=?) AS b
        FROM matchup_votes v JOIN matchups m ON m.id=v.matchup WHERE v.voter=?`,
        matchup.a, matchup.a, matchup.b, matchup.b, voter.id).one();
      if (Math.max(used.a, used.b) >= votesPerClipEach) {
        return fail(409, 'You’ve already cast ' + votesPerClipEach + ' votes on one of these clips, so other voters decide the rest.');
      }
      this.sql.exec('INSERT INTO matchup_votes (matchup,voter,pick,created) VALUES (?,?,?,?)', matchup.id, voter.id, pick, Date.now());
      return json({recorded: true});
    });
    if (result.ok) this.sync();
    return result;
  }

  ownerList(model) {
    const {clips, theta, votes, spread} = model;
    const scores = clips.map((clip, i) => ({id: clip.id, trick: clip.trick, skater: clip.skater, spot: spotLabel(clip.spotName, clip.spot),
      park: parkOf(clip.spot, clip.spotName), votes: votes[i], points: pointsOf(theta[i]), low: pointsOf(theta[i] - likely * spread[i]),
      high: pointsOf(theta[i] + likely * spread[i]), start: this.startOf(model, i)}));
    const matchups = this.sql.exec(`SELECT m.id, m.a, m.b, m.aTrick, m.bTrick, m.aSkater, m.bSkater, m.aSpot, m.bSpot,
        a.trick AS aTrickNow, b.trick AS bTrickNow, a.skater AS aSkaterNow, b.skater AS bSkaterNow,
        a.spotName AS aSpotNow, b.spotName AS bSpotNow, (SELECT MAX(created) FROM matchup_votes v WHERE v.matchup=m.id) AS latest
      FROM matchups m LEFT JOIN clips a ON a.id=m.a LEFT JOIN clips b ON b.id=m.b
      WHERE EXISTS (SELECT 1 FROM matchup_votes v WHERE v.matchup=m.id) ORDER BY latest DESC LIMIT 300`).toArray();
    const ballots = this.sql.exec(`SELECT m.matchup, m.pick, m.created, v.name, v.tester FROM matchup_votes m
      LEFT JOIN voters v ON v.id=m.voter ORDER BY m.created`).toArray();
    const voters = this.sql.exec(`SELECT v.id, v.name, v.tester, v.created, (SELECT COUNT(*) FROM matchup_votes m WHERE m.voter=v.id) AS ballots
      FROM voters v ORDER BY v.created DESC LIMIT 200`).toArray();
    return {clips: scores, matchups: matchups.map(m => ({...m, ballots: ballots.filter(b => b.matchup === m.id)})), voters,
      rules: {scoredAt, settledAt, votesPerClipEach, startPoints: provisionalPoints}};
  }

  async owner(request, path) {
    if (path === '/review/voting/list') return json(this.ownerList(this.sync()));
    const data = await readJSON(request);
    if (path === '/review/voting/reset') {
      if (data?.confirm !== 'reset') return fail(400, 'Confirm the reset.');
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM matchup_votes');
        this.sql.exec('DELETE FROM matchups');
      });
      this.sync();
      return json({reset: true});
    }
    return fail(404, 'Unknown route.');
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/review/voting/')) return this.owner(request, path);
    const model = this.sync();
    if (path === '/votes/board') return json(this.board(model));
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
    if (path === '/votes/next') return this.next(data, model);
    if (path === '/votes/ballot') return this.ballot(data);
    return fail(404, 'Unknown route.');
  }
}
