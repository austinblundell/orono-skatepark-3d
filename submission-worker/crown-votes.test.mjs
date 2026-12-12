import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {ClipQueue} from './clip-queue.mjs';
import {parkOf, ratingOf, pointsOf, winChance, fitRatings, startRating, scoredAt, settledAt, trickSpread, clipSpread, votesPerClipEach} from './crown-votes.mjs';

function setup(t, before) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  before?.(db);
  const storage = {
    sql: {
      databaseSize: 0,
      exec(query, ...params) {
        if (!params.length && query.includes('CREATE TABLE')) { db.exec(query); return; }
        const rows = db.prepare(query).all(...params);
        return {toArray: () => rows, one() { assert.equal(rows.length, 1); return rows[0]; }};
      }
    },
    transactionSync(fn) {
      if (db.isTransaction) return fn();
      db.exec('BEGIN');
      try { const value = fn(); db.exec('COMMIT'); return value; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {}
  };
  const q = new ClipQueue({storage, blockConcurrencyWhile: () => {}}, {});
  let clock = 1_000;
  const publish = (spot, trick, skater, voter = null) => {
    const id = crypto.randomUUID();
    db.prepare(`INSERT INTO clips (id,spot,spotName,skater,size,state,created,trick,points,provisional,voter)
      VALUES (?,?,?,?,1,'scored',?,?,300,1,?)`).run(id, spot, spot + ' name', skater, clock++, trick, voter);
    return id;
  };
  const call = async (path, body) => {
    const response = await q.fetch(new Request('https://park.test' + path, body === undefined ? {} :
      {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}));
    return {status: response.status, data: await response.json()};
  };
  const profile = async name => (await call('/votes/profile', {name})).data;
  const board = async () => (await call('/votes/board')).data;
  const pairId = (x, y) => {
    const [a, b] = x < y ? [x, y] : [y, x];
    db.prepare('INSERT OR IGNORE INTO matchups (a,b,opened) VALUES (?,?,0)').run(a, b);
    return db.prepare('SELECT id FROM matchups WHERE a=? AND b=?').get(a, b).id;
  };
  let voters = 0;
  // Each vote comes from a new voter, through the public ballot route.
  async function votes(winner, loser, count = 1) {
    for (let i = 0; i < count; i++) {
      const voter = await profile('Voter ' + ++voters);
      const reply = await call('/votes/ballot', {token: voter.token, matchup: pairId(winner, loser), clip: winner});
      assert.equal(reply.status, 200, reply.data.message);
    }
  }
  const stored = id => ({...db.prepare('SELECT rating,points,provisional,start FROM clips WHERE id=?').get(id)});
  const restart = () => new ClipQueue({storage, blockConcurrencyWhile: () => {}}, {});
  return {q, db, publish, call, profile, board, votes, pairId, stored, restart};
}

test('points are half as steep as vote odds', () => {
  assert.equal(ratingOf(300), startRating);
  for (const points of [1, 75, 300, 1000, 99_999]) assert.equal(pointsOf(ratingOf(points)), points);
  // Chance A beats B = A² / (A² + B²): twice the points wins 4 votes in 5.
  assert.ok(Math.abs(winChance(ratingOf(600), ratingOf(300)) - 0.8) < 1e-12);
  // A clip that wins 99 votes in 100 has about 10 times the points.
  assert.equal(pointsOf(startRating + 400 * Math.log10(99)), Math.round(300 * Math.sqrt(99)));
});

test('the fit finds the ratings that best explain the votes, pulled toward the start', () => {
  const clips = [{id: 'a', trick: 'Kickflip'}, {id: 'b', trick: 'Ollie'}];
  const {theta} = fitRatings(clips, [{a: 'a', b: 'b', aWins: 8, bWins: 2}]);
  const gap = theta[0] - theta[1];
  // Votes alone would put 8–2 at 400·log10(4) ≈ 241 apart; the start pulls the gap in a little.
  assert.ok(gap > 150 && gap < 400 * Math.log10(4));
  assert.ok(Math.abs(theta[0] - startRating + (theta[1] - startRating)) < 1e-9, 'equal starts move equally');
  // With different tricks, each clip starts at the site average with spread √(trick² + clip²), and the slope is flat at the fit.
  const p = winChance(theta[0], theta[1]);
  const slope = (theta[0] - startRating) / (trickSpread ** 2 + clipSpread ** 2) + Math.LN10 / 400 * (10 * p - 8);
  assert.ok(Math.abs(slope) < 1e-9);
});

test('a lone clip holds its crown unscored, and any second clip on the site can be voted against it', async t => {
  const {publish, board, profile, call} = setup(t);
  const henry = publish('henry-spot', 'Ollie', 'Henry');
  let clips = (await board()).clips;
  const h = clips[henry];
  assert.deepEqual([h.status, h.byDefault, h.scored, h.waiting, h.needed, h.points], ['crown', true, false, true, scoredAt, null]);
  const brandon = publish('st-cloud:bank-ledge', 'Ollie', 'Brandon');
  clips = (await board()).clips;
  assert.deepEqual([clips[henry].waiting, clips[brandon].status], [false, 'crown']);
  const voter = await profile('First voter');
  const next = (await call('/votes/next', {token: voter.token})).data.matchup;
  assert.deepEqual(Object.fromEntries(next.sides.map(s => [s.clip, s.skater])), {[henry]: 'Henry', [brandon]: 'Brandon'});
  assert.deepEqual([next.sides.map(side => side.clip).sort(), next.sameSpot], [[henry, brandon].sort(), false]);
});

test('every vote counts right away and moves both clips', async t => {
  const {publish, votes, stored, board} = setup(t);
  const a = publish('manny-pad', 'Manual', 'Ana');
  const b = publish('manny-pad', 'Kickflip', 'Ben');
  await votes(b, a);
  const clips = (await board()).clips;
  assert.deepEqual([clips[a].votes, clips[b].votes], [1, 1]);
  assert.ok(stored(b).points > 300 && stored(a).points < 300);
  assert.deepEqual([stored(a).provisional, stored(b).provisional], [1, 1]);
});

test('a clip shows a score at 15 votes and settles at 30', async t => {
  const {publish, votes, board, stored} = setup(t);
  const a = publish('manny-pad', 'Kickflip', 'Ana');
  const b = publish('black-ledge', 'Ollie', 'Ben');
  await votes(a, b, 10);
  await votes(b, a, scoredAt - 11);
  let s = (await board()).clips[a];
  assert.deepEqual([s.scored, s.needed, s.points, s.low, s.status, s.byDefault], [false, 1, null, null, 'crown', true]);
  await votes(b, a);
  s = (await board()).clips[a];
  assert.deepEqual([s.scored, s.settled, s.needed, s.toSettle, s.byDefault], [true, false, 0, settledAt - scoredAt, false]);
  assert.ok(s.low < s.points && s.points < s.high);
  assert.deepEqual([s.points, stored(a).provisional], [stored(a).points, 0]);
  assert.deepEqual([s.pairs[0].votesFor, s.pairs[0].votesAgainst], [10, 5]);
  assert.ok(Math.abs(s.pairs[0].expected - winChance(stored(a).rating, stored(b).rating)) < 1e-12);
  await votes(a, b, settledAt - scoredAt);
  assert.equal((await board()).clips[a].settled, true);
});

test('a new clip starts from its trick’s average, and an unknown trick from the site average', async t => {
  const {publish, votes, board, stored} = setup(t);
  const k1 = publish('a', 'Kickflip', 'A'), k2 = publish('b', ' kickflip ', 'B'), ollie = publish('c', 'Ollie', 'C');
  await votes(k1, ollie, 10);
  await votes(k2, ollie, 10);
  const k3 = publish('d', 'KICKFLIP', 'D'), heel = publish('e', 'Heelflip', 'E');
  const clips = (await board()).clips;
  assert.deepEqual([clips[k3].start.from, clips[k3].start.clips, clips[heel].start.from, clips[heel].start.points], ['trick', 2, 'site', 300]);
  assert.ok(clips[k3].start.points > 300);
  // With no votes of its own, a clip sits at its start.
  assert.deepEqual([stored(k3).points, stored(heel).points], [clips[k3].start.points, 300]);
});

test('the next matchup goes to the clip whose score is least certain', async t => {
  const {publish, votes, profile, call} = setup(t);
  const [a, b, c] = [publish('s1', 'One', 'A'), publish('s2', 'Two', 'B'), publish('s3', 'Three', 'C')];
  await votes(a, b, 6);
  await votes(b, c, 6);
  await votes(c, a, 6);
  const fresh = publish('s4', 'Four', 'D');
  const voter = await profile('Next voter');
  const next = (await call('/votes/next', {token: voter.token})).data.matchup;
  assert.ok(next.sides.some(side => side.clip === fresh));
});

test('a voter votes once per pair, never on their own clip, until every pair is done', async t => {
  const {publish, profile, call, pairId} = setup(t);
  const owner = await profile('Ben');
  const mine = publish('manny-pad', 'Tre flip', 'Ben', owner.voter.id);
  const a = publish('manny-pad', 'Nose Manual', 'Austin'), b = publish('black-ledge', 'Kickflip', 'Tom');
  let reply = (await call('/votes/next', {token: owner.token})).data;
  assert.deepEqual([reply.counts, reply.matchup.sides.map(side => side.clip).sort()], [{voted: 0, left: 1, own: 2, capped: 0}, [a, b].sort()]);
  assert.equal((await call('/votes/ballot', {token: owner.token, matchup: pairId(mine, a), clip: mine})).status, 403);
  assert.equal((await call('/votes/ballot', {token: owner.token, matchup: reply.matchup.id, clip: a})).status, 200);
  reply = (await call('/votes/next', {token: owner.token})).data;
  assert.deepEqual([reply.matchup, reply.counts], [null, {voted: 1, left: 0, own: 2, capped: 0}]);
  const voter = await profile('Busy voter');
  const seen = new Set();
  for (;;) {
    const next = (await call('/votes/next', {token: voter.token})).data.matchup;
    if (!next) break;
    assert.ok(!seen.has(next.id));
    seen.add(next.id);
    const clip = next.sides[0].clip;
    assert.equal((await call('/votes/ballot', {token: voter.token, matchup: next.id, clip})).status, 200);
    assert.equal((await call('/votes/ballot', {token: voter.token, matchup: next.id, clip})).status, 200, 'the same vote again is fine');
    assert.equal((await call('/votes/ballot', {token: voter.token, matchup: next.id, clip: next.sides[1].clip})).status, 409);
  }
  assert.equal(seen.size, 3);
});

test('a clip posted under the voter’s skater name counts as their own', async t => {
  const {publish, profile, call, pairId} = setup(t);
  const mine = publish('manny-pad', 'Kickflip', 'Austin B.');
  const a = publish('manny-pad', 'Ollie', 'Tom'), b = publish('black-ledge', 'Manual', 'Ben');
  const voter = await profile(' austin b ');
  const reply = (await call('/votes/next', {token: voter.token})).data;
  assert.deepEqual([reply.counts.own, reply.matchup.sides.map(side => side.clip).sort()], [2, [a, b].sort()]);
  assert.equal((await call('/votes/ballot', {token: voter.token, matchup: pairId(mine, a), clip: a})).status, 403);
});

test('the next matchup reports how many votes the voter cast since their local midnight', async t => {
  const {publish, profile, call, db} = setup(t);
  for (let i = 0; i < 4; i++) publish('spot-' + i, 'Trick ' + i, 'Skater ' + i);
  const voter = await profile('Daily voter');
  for (let k = 0; k < 3; k++) {
    const {matchup} = (await call('/votes/next', {token: voter.token})).data;
    await call('/votes/ballot', {token: voter.token, matchup: matchup.id, clip: matchup.sides[0].clip});
  }
  // One of the three was cast yesterday.
  db.prepare('UPDATE matchup_votes SET created=? WHERE rowid=(SELECT MIN(rowid) FROM matchup_votes)').run(Date.now() - 30 * 3_600_000);
  const midnight = Date.now() - 3_600_000;
  const reply = (await call('/votes/next', {token: voter.token, since: midnight})).data;
  assert.equal(reply.today, 2);
  // Without a usable midnight it counts the last 24 hours.
  assert.equal((await call('/votes/next', {token: voter.token, since: 'soon'})).data.today, 2);
});

test('the daily goal stays at 15 regardless of voting demand or available pairs', async t => {
  const {publish, votes, profile, call, board} = setup(t);
  const {token} = await profile('Asker');
  const ask = async () => (await call('/votes/next', {token})).data;
  let reply = await ask();
  assert.deepEqual([reply.dailyGoal, reply.matchup], [15, null]);
  const [a, b] = [publish('s1', 'One', 'A'), publish('s2', 'Two', 'B')];
  reply = await ask();
  assert.deepEqual([reply.dailyGoal, reply.need, reply.needClips, reply.behind], [15, 30, 2, true]);
  await votes(a, b, 26);
  reply = await ask();
  assert.deepEqual([reply.dailyGoal, reply.need, reply.behind], [15, 4, false]);
  await votes(b, a, 4);
  reply = await ask();
  assert.ok((await board()).clips[a].settled);
  assert.deepEqual([reply.dailyGoal, reply.need, reply.needClips, reply.behind], [15, 0, 0, false]);
});

test('one voter can reach the daily goal and keep voting', async t => {
  const {publish, profile, call} = setup(t);
  for (let i = 0; i < 10; i++) publish('spot-' + i, 'Trick ' + i, 'Skater ' + i);
  const {token} = await profile('Daily voter');
  const since = Date.now() - 1000;
  for (let n = 0; n <= 16; n++) {
    const {today, dailyGoal, matchup} = (await call('/votes/next', {token, since})).data;
    assert.deepEqual([today, dailyGoal], [n, 15]);
    if (n === 16) break;
    const vote = {token, matchup: matchup.id, clip: matchup.sides[0].clip};
    assert.equal((await call('/votes/ballot', vote)).status, 200);
  }
});

test('one person casts at most 5 votes on any one clip', async t => {
  const {publish, profile, call, pairId} = setup(t);
  const clips = Array.from({length: 8}, (_, i) => publish('spot-' + i, 'Trick ' + i, 'Skater ' + i));
  const voter = await profile('Keen voter');
  const per = new Map(), done = new Set();
  let reply;
  for (;;) {
    reply = (await call('/votes/next', {token: voter.token})).data;
    if (!reply.matchup) break;
    const {id, sides} = reply.matchup;
    for (const side of sides) per.set(side.clip, (per.get(side.clip) || 0) + 1);
    done.add(id);
    assert.equal((await call('/votes/ballot', {token: voter.token, matchup: id, clip: sides[0].clip})).status, 200);
  }
  // Eight clips have 7 opponents each, so the voter runs into the limit before running out of pairs.
  assert.equal(Math.max(...per.values()), votesPerClipEach);
  assert.deepEqual([reply.counts.left, reply.counts.capped > 0, reply.perClip], [0, true, votesPerClipEach]);
  // A sixth vote on a full clip is refused even when asked for directly.
  const full = [...per].find(([, count]) => count === votesPerClipEach)[0];
  const other = clips.find(clip => clip !== full && !done.has(pairId(full, clip)));
  assert.equal((await call('/votes/ballot', {token: voter.token, matchup: pairId(full, other), clip: full})).status, 409);
});

test('a voter sees a clip at most twice in any 5 matchups, and never twice in a row', async t => {
  const {publish, votes, profile, call} = setup(t);
  const old = Array.from({length: 13}, (_, i) => publish('spot-' + i, 'Trick ' + i, 'Skater ' + i));
  for (let i = 0; i < old.length; i++) await votes(old[i], old[(i + 1) % old.length], 3);
  // A new clip is the least certain, so without the rule it would fill nearly every matchup.
  const fresh = publish('spot-new', 'New trick', 'Newcomer');
  const voter = await profile('Keen voter');
  const shown = [];
  for (let k = 0; k < 15; k++) {
    const {matchup} = (await call('/votes/next', {token: voter.token})).data;
    shown.push(matchup.sides.map(side => side.clip));
    assert.equal((await call('/votes/ballot', {token: voter.token, matchup: matchup.id, clip: matchup.sides[0].clip})).status, 200);
  }
  assert.ok(shown[0].includes(fresh));
  for (let k = 1; k < shown.length; k++) assert.ok(!shown[k].some(clip => shown[k - 1].includes(clip)), 'a clip twice in a row');
  for (let k = 0; k + 5 <= shown.length; k++) {
    const window = shown.slice(k, k + 5).flat();
    for (const clip of new Set(window)) assert.ok(window.filter(c => c === clip).length <= 2, 'a clip three times in 5 matchups');
  }
});

test('on a board of a few clips the variety rule gives way, so every pair can still be voted', async t => {
  const {publish, profile, call} = setup(t);
  for (let i = 0; i < 4; i++) publish('spot-' + i, 'Trick ' + i, 'Skater ' + i);
  const voter = await profile('Keen voter');
  let count = 0;
  for (;;) {
    const {matchup} = (await call('/votes/next', {token: voter.token})).data;
    if (!matchup) break;
    assert.equal((await call('/votes/ballot', {token: voter.token, matchup: matchup.id, clip: matchup.sides[0].clip})).status, 200);
    count++;
  }
  assert.equal(count, 6);
});

test('the crown goes to the best scored clip at the spot, never an unscored one', async t => {
  const {publish, votes, board} = setup(t);
  const older = publish('manny-pad', 'Manual', 'Ana');
  const scoredClip = publish('manny-pad', 'Kickflip', 'Ben');
  const other = publish('black-ledge', 'Ollie', 'Cal');
  await votes(scoredClip, other, 12);
  await votes(other, scoredClip, 3);
  await votes(older, scoredClip, 10);
  const clips = (await board()).clips;
  assert.deepEqual([clips[scoredClip].status, clips[scoredClip].rank, clips[older].status, clips[older].rank, clips[older].scored],
    ['crown', 1, 'unscored', null, false]);
  assert.deepEqual([clips[other].status, clips[other].alone, clips[other].byDefault], ['crown', true, false]);
});

test('private voting history links picks to profiles, even when names match, without exposing tokens', async t => {
  const {publish, profile, pairId, board, call} = setup(t);
  const a = publish('rail', 'Boardslide', 'Ana'), b = publish('gap', 'Ollie', 'Ben');
  const voters = await Promise.all([profile('Alex'), profile('Alex'), profile('Alex')]);
  const matchup = pairId(a, b);
  for (const [i, clip] of [a, b].entries()) {
    assert.equal((await call('/votes/ballot', {token: voters[i].token, matchup, clip})).status, 200);
  }
  const {data: list} = await call('/review/voting/list');
  const [pair] = list.matchups;
  assert.deepEqual(pair.ballots.map(v => [v.voter, pair[v.pick]]), [[voters[0].voter.id, a], [voters[1].voter.id, b]]);
  assert.deepEqual(voters.map(v => list.voters.find(p => p.id === v.voter.id).ballots), [1, 1, 0]);
  assert.ok(!JSON.stringify(list).includes('token'));
  const publicData = JSON.stringify(await board());
  for (const v of voters) assert.ok(!publicData.includes(v.voter.id));
});

test('the owner can inspect older votes and profiles beyond the former list limits', async t => {
  const {db, publish, call, pairId} = setup(t);
  const ids = Array.from({length: 26}, (_, i) => publish('ledge', 'Ollie', 'Skater ' + i));
  let count = 0;
  for (const [i, a] of ids.entries()) for (const b of ids.slice(i + 1)) {
    const id = 'v' + ++count;
    db.prepare('INSERT INTO voters (id,name,token,created) VALUES (?,?,?,?)').run(id, id, id, count);
    db.prepare("INSERT INTO matchup_votes (matchup,voter,pick,created) VALUES (?,?,'b',?)").run(pairId(a, b), id, count);
  }
  const {data} = await call('/review/voting/list');
  assert.equal(data.voters.length, count);
  assert.equal(data.matchups.length, count);
  assert.equal(data.matchups[0].latest, count);
  assert.equal(data.matchups.at(-1).ballots[0].voter, 'v1');
});

test('test profiles can no longer be made, and a reset clears every vote', async t => {
  const {q, db, publish, votes, board, stored} = setup(t);
  const first = publish('manny-pad', 'Kickflip', 'Ana');
  const later = publish('manny-pad', 'Heelflip', 'Ben');
  const owner = (path, body) => q.fetch(new Request('https://park.test' + path, body ? {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {}));
  assert.equal((await owner('/review/voting/testers', {count: 5})).status, 404);
  await votes(later, first, 5);
  const list = await (await owner('/review/voting/list')).json();
  assert.deepEqual([list.matchups[0].ballots.length, list.clips.find(c => c.id === later).votes], [5, 5]);
  assert.ok(stored(later).points > 300);
  await owner('/review/voting/reset', {confirm: 'reset'});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchup_votes').get().n, 0);
  assert.deepEqual([stored(later).points, stored(later).provisional, (await board()).clips[later].votes], [300, 1, 0]);
});

test('old test profiles are deleted once with their votes, and real votes stay', async t => {
  const {db, publish, votes, restart, board} = setup(t);
  const a = publish('manny-pad', 'Kickflip', 'Ana');
  const b = publish('manny-pad', 'Heelflip', 'Ben');
  await votes(a, b, 3);
  db.exec("INSERT INTO voters (id,name,token,tester,created) VALUES ('t1','Test skater 1','x',1,1)");
  const matchup = db.prepare('SELECT matchup FROM matchup_votes LIMIT 1').get().matchup;
  db.prepare("INSERT INTO matchup_votes (matchup,voter,pick,created) VALUES (?,'t1','a',?)").run(matchup, Date.now());
  db.exec("DELETE FROM vote_resets WHERE tag='no-testers-2026-12-11'");
  restart();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM voters WHERE tester=1').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchup_votes').get().n, 3);
  assert.equal((await board()).clips[a].votes, 3);
});

test('a named voter reset deletes only that name\'s votes and keeps the profile', async t => {
  const {db, publish, votes, restart, board} = setup(t);
  const a = publish('manny-pad', 'Kickflip', 'Ana');
  const b = publish('manny-pad', 'Heelflip', 'Ben');
  await votes(a, b, 3);
  const matchup = db.prepare('SELECT matchup FROM matchup_votes LIMIT 1').get().matchup;
  db.exec("INSERT INTO voters (id,name,token,tester,created) VALUES ('me1','Austin','x1',0,1), ('me2',' austin ','x2',0,1)");
  db.prepare("INSERT INTO matchup_votes (matchup,voter,pick,created) VALUES (?,'me1','a',?), (?,'me2','b',?)").run(matchup, Date.now(), matchup, Date.now());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchup_votes').get().n, 5);
  db.exec("DELETE FROM vote_resets WHERE tag='reset-austin-2026-12-11'");
  restart();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM matchup_votes WHERE voter IN ('me1','me2')").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchup_votes').get().n, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM voters WHERE id IN ('me1','me2')").get().n, 2);
  assert.equal((await board()).clips[a].votes, 3);
});

test('a score the reviewer types becomes where the clip starts', async t => {
  const {q, db, publish, votes, board, stored} = setup(t);
  const clip = publish('manny-pad', 'Kickflip', 'Ana');
  const rival = publish('manny-pad', 'Ollie', 'Ben');
  await board();
  q.review({action: 'edit', points: 1000}, clip);
  let clips = (await board()).clips;
  assert.deepEqual([clips[clip].start, stored(clip).points], [{from: 'reviewer', points: 1000}, 1000]);
  await votes(rival, clip, 3);
  clips = (await board()).clips;
  assert.ok(stored(clip).points < 1000 && stored(clip).points > 300);
  assert.deepEqual(clips[clip].start, {from: 'reviewer', points: 1000}, 'the start stays after votes');
  // A score typed when publishing sets the start the same way.
  const typed = publish('black-ledge', 'Tre flip', 'Cal');
  db.prepare('UPDATE clips SET points=2000, provisional=0 WHERE id=?').run(typed);
  assert.deepEqual((await board()).clips[typed].start, {from: 'reviewer', points: 2000});
  assert.equal(stored(typed).points, 2000);
});

test('a removed clip’s votes stop counting', async t => {
  const {q, publish, votes, board, call, profile, pairId} = setup(t);
  const a = publish('manny-pad', 'Kickflip', 'Ana'), b = publish('manny-pad', 'Ollie', 'Ben'), c = publish('black-ledge', 'Manual', 'Cal');
  await votes(a, b, 4);
  await votes(a, c, 2);
  q.review({action: 'remove'}, b);
  const clips = (await board()).clips;
  assert.deepEqual([clips[a].votes, clips[b]], [2, undefined]);
  const voter = await profile('Late voter');
  assert.equal((await call('/votes/ballot', {token: voter.token, matchup: pairId(a, b), clip: a})).status, 409);
});

test('the switch to one fit deletes every vote and starts every score over, once', async t => {
  const oldPoints = rating => Math.round(100 * 10 ** ((rating - 200) / 400));
  const {db, board, stored} = setup(t, db => {
    db.exec(`CREATE TABLE clips (id TEXT PRIMARY KEY, spot TEXT NOT NULL, spotName TEXT NOT NULL, skater TEXT NOT NULL,
      size INTEGER NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL, duration REAL, mime TEXT, hash TEXT, points INTEGER,
      notified INTEGER NOT NULL DEFAULT 0, submittedTrick TEXT, suggestedPoints INTEGER, trick TEXT, provisional INTEGER NOT NULL DEFAULT 0,
      rating REAL, rounds INTEGER NOT NULL DEFAULT 0, voter TEXT, UNIQUE (spot, hash));
      CREATE TABLE voters (id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT UNIQUE NOT NULL, tester INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
      CREATE TABLE matchups (id INTEGER PRIMARY KEY AUTOINCREMENT, a TEXT NOT NULL, b TEXT NOT NULL, opened INTEGER NOT NULL, closed INTEGER,
        aVotes INTEGER, bVotes INTEGER, testVotes INTEGER, aBefore REAL, bBefore REAL, aAfter REAL, bAfter REAL, aK INTEGER, bK INTEGER,
        aTrick TEXT, bTrick TEXT, aSkater TEXT, bSkater TEXT, aSpot TEXT, bSpot TEXT, CHECK (a < b), UNIQUE (a, b));
      CREATE TABLE matchup_votes (matchup INTEGER NOT NULL, voter TEXT NOT NULL, pick TEXT NOT NULL CHECK(pick IN ('a','b')),
        created INTEGER NOT NULL, PRIMARY KEY(matchup, voter));
      CREATE TABLE vote_resets (tag TEXT PRIMARY KEY, at INTEGER NOT NULL);
      INSERT INTO vote_resets VALUES ('2026-12-11', 1);
      INSERT INTO clips (id,spot,spotName,skater,size,state,created,trick,points,provisional,rating,rounds)
        VALUES ('x','s','S','A',1,'scored',1,'Kickflip',${oldPoints(424)},0,424,1), ('y','s','S','B',1,'scored',2,'Ollie',${oldPoints(357.7)},0,357.7,1);
      INSERT INTO voters VALUES ('v1','One','t1',0,1), ('v2','Two','t2',0,1), ('v3','Three','t3',0,1), ('v4','Four','t4',0,1), ('v5','Five','t5',0,1);
      INSERT INTO matchups (id,a,b,opened,closed,aVotes,bVotes) VALUES (1,'x','y',1,2,4,1);
      INSERT INTO matchup_votes VALUES (1,'v1','a',1), (1,'v2','a',1), (1,'v3','a',1), (1,'v4','a',1), (1,'v5','b',1);`);
  });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchup_votes').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchups').get().n, 0);
  assert.deepEqual([stored('x'), stored('y')], [{rating: null, points: 300, provisional: 1, start: null}, {rating: null, points: 300, provisional: 1, start: null}]);
  const clips = (await board()).clips;
  assert.deepEqual([clips.x.votes, clips.x.scored, stored('x').points, stored('x').start], [0, false, 300, null]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM vote_resets').get().n, 6);
});

test('the old same-spot challenge votes are discarded once and scores start over', async t => {
  const {db} = setup(t, db => {
    db.exec(`CREATE TABLE clips (id TEXT PRIMARY KEY, spot TEXT NOT NULL, spotName TEXT NOT NULL, skater TEXT NOT NULL,
      size INTEGER NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL, duration REAL, mime TEXT, hash TEXT, points INTEGER,
      notified INTEGER NOT NULL DEFAULT 0, submittedTrick TEXT, suggestedPoints INTEGER, trick TEXT, provisional INTEGER NOT NULL DEFAULT 0,
      rating REAL, rounds INTEGER NOT NULL DEFAULT 0, voter TEXT, UNIQUE (spot, hash));
      CREATE TABLE challenges (id INTEGER PRIMARY KEY); CREATE TABLE ballots (challenge INTEGER);
      INSERT INTO clips (id,spot,spotName,skater,size,state,created,points,provisional,rating,rounds) VALUES ('x','s','S','A',1,'scored',1,314,0,400,1);`);
  });
  assert.deepEqual({...db.prepare("SELECT points,provisional,rating,rounds FROM clips WHERE id='x'").get()}, {points: 300, provisional: 1, rating: null, rounds: 0});
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('challenges','ballots')").get().n, 0);
});

test('upgrade tags run once, and votes cast after them survive restarts', async t => {
  const {db, publish, votes, restart, board} = setup(t);
  const a = publish('manny-pad', 'Kickflip', 'Ana');
  const b = publish('manny-pad', 'Heelflip', 'Ben');
  await votes(a, b, 3);
  restart();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchup_votes').get().n, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM vote_resets').get().n, 6);
  assert.equal((await board()).clips[a].votes, 3);
});

test('a rider-placed crown names its own park on the voting page', () => {
  assert.equal(parkOf('board:0123456789abcdef', 'Euro Gap (big) (Carpenter Park, Thornton, Colorado)'), 'Carpenter Park, Thornton, Colorado');
  assert.equal(parkOf('st-cloud:bank', 'Bank (St. Cloud)'), 'Heritage Park · St. Cloud');
  assert.equal(parkOf('the-gap', 'The Gap'), 'Orono Park · Elk River');
});
