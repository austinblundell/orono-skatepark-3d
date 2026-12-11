import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {ClipQueue} from './clip-queue.mjs';
import {ratingOf, pointsOf, seats} from './crown-votes.mjs';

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
  const board = async () => (await call('/votes/board')).data.clips;
  async function vote(picks) {
    for (const [i, clip] of picks.entries()) {
      const voter = await profile('Voter ' + Math.random());
      const next = (await call('/votes/next', {token: voter.token})).data.matchup;
      assert.equal((await call('/votes/ballot', {token: voter.token, matchup: next.id, clip})).status, 200, 'vote ' + i);
    }
  }
  const restart = () => new ClipQueue({storage, blockConcurrencyWhile: () => {}}, {});
  return {q, db, publish, call, profile, board, vote, restart};
}

test('a lone clip holds its crown, and clips at different spots are matched against each other', async t => {
  const {publish, board} = setup(t);
  const henry = publish('henry-spot', 'Ollie', 'Henry');
  let clips = await board();
  assert.deepEqual([clips[henry].status, clips[henry].byDefault, clips[henry].matchups], ['crown', true, []]);
  const brandon = publish('st-cloud:bank-ledge', 'Ollie', 'Brandon');
  clips = await board();
  assert.equal(clips[henry].matchups[0].id, clips[brandon].matchups[0].id);
  assert.equal(clips[henry].matchups[0].opponent.sameSpot, false);
  assert.equal(clips[brandon].status, 'crown');
});

test('every pair opens at once with same-spot pairs first, so one voter can vote in all of them', async t => {
  const {publish, board, profile, call} = setup(t);
  const first = publish('manny-pad', 'Nose Manual', 'Austin');
  const other = publish('black-ledge', 'Kickflip', 'Tom');
  const second = publish('manny-pad', 'Manual', 'Austin');
  const clips = await board();
  assert.deepEqual([clips[first].matchups.length, clips[other].matchups.length, clips[second].matchups.length], [2, 2, 2]);
  const voter = await profile('Busy voter');
  const seen = [];
  for (;;) {
    const next = (await call('/votes/next', {token: voter.token})).data.matchup;
    if (!next) break;
    seen.push(next.sameSpot);
    await call('/votes/ballot', {token: voter.token, matchup: next.id, clip: next.sides[0].clip});
  }
  assert.deepEqual(seen, [true, false, false]);
});

test('each clip is in at most five open matchups at a time', async t => {
  const {publish, board} = setup(t);
  const ids = Array.from({length: 8}, (_, i) => publish('spot-' + i, 'Trick ' + i, 'Skater ' + i));
  const clips = await board();
  assert.ok(ids.every(id => clips[id].matchups.length <= 5 && clips[id].matchups.length >= 4));
});

test('five votes settle a matchup with the published Elo math, and the best clip at a spot holds the crown', async t => {
  const {publish, board, vote, profile, call} = setup(t);
  const holder = publish('manny-pad', 'Nose Manual', 'Austin');
  const owner = await profile('Ben');
  const newer = publish('manny-pad', 'Tre flip', 'Ben', owner.voter.id);
  assert.equal((await call('/votes/next', {token: owner.token})).data.matchup, null, 'owners skip their own matchup');
  assert.equal((await call('/votes/ballot', {token: owner.token, matchup: 1, clip: newer})).status, 403);
  await vote([newer, newer, newer, newer, holder]);
  const clips = await board();
  const start = ratingOf(300);
  // Equal ratings expect 50%. 80% of 5 votes: 80 × 5/5 × (0.8 − 0.5) = +24 rating.
  assert.ok(Math.abs(clips[newer].rating - (start + 24)) < 1e-9);
  assert.ok(Math.abs(clips[holder].rating - (start - 24)) < 1e-9);
  assert.equal(clips[newer].points, pointsOf(start + 24));
  assert.deepEqual([clips[newer].status, clips[holder].status, clips[holder].rank], ['crown', 'ranked', 2]);
  assert.deepEqual([clips[newer].math[0].votesFor, clips[newer].math[0].votesAgainst, clips[newer].math[0].expected, clips[newer].math[0].k], [4, 1, 0.5, 80]);
});

test('a clip alone at its spot keeps the crown even after losing votes', async t => {
  const {publish, board, vote} = setup(t);
  const henry = publish('henry-spot', 'Ollie', 'Henry');
  const tom = publish('black-ledge', 'Kickflip', 'Tom');
  await vote([tom, tom, tom, tom, tom]);
  const clips = await board();
  assert.ok(clips[henry].points < 300);
  assert.deepEqual([clips[henry].status, clips[henry].rank, clips[henry].alone], ['crown', 1, true]);
});

test('after 48 hours a matchup settles on the votes it has, scaled by votes over five', async t => {
  const {q, db, publish, call, profile, board} = setup(t);
  publish('manny-pad', 'Kickflip', 'Ana');
  const later = publish('manny-pad', 'Heelflip', 'Ben');
  const opened = Date.now();
  q.votes.sync(opened);
  const voter = await profile('Only voter');
  await call('/votes/ballot', {token: voter.token, matchup: 1, clip: later});
  q.votes.sync(opened + 47 * 3600000);
  assert.equal(db.prepare('SELECT closed FROM matchups').get().closed, null);
  q.votes.sync(opened + 48 * 3600000 + 1000);
  // One vote of five: 80 × 1/5 × (1 − 0.5) = +8 rating.
  assert.ok(Math.abs((await board())[later].rating - (ratingOf(300) + 8)) < 1e-9);
});

test('a matchup with no votes stays open past 48 hours', async t => {
  const {q, db, publish} = setup(t);
  publish('manny-pad', 'Kickflip', 'Ana');
  publish('manny-pad', 'Heelflip', 'Ben');
  q.votes.sync(0);
  q.votes.sync(100 * 3600000);
  assert.equal(db.prepare('SELECT closed FROM matchups').get().closed, null);
});

test('every pair meets once, so voting continues until all clips have met', async t => {
  const {publish, vote, db, board} = setup(t);
  const ids = [publish('a', 'One', 'A'), publish('b', 'Two', 'B'), publish('c', 'Three', 'C')];
  for (let round = 0; round < 3; round++) {
    await board();
    const open = db.prepare('SELECT a,b FROM matchups WHERE closed IS NULL').get();
    await vote(Array(seats).fill(open.a));
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchups').get().n, 3);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchups WHERE closed IS NULL').get().n, 0);
  assert.ok(ids.every(id => db.prepare('SELECT rounds FROM clips WHERE id=?').get(id).rounds === 2));
});

test('test profiles are marked and a reset restores provisional scores', async t => {
  const {q, db, publish, call, board} = setup(t);
  publish('manny-pad', 'Kickflip', 'Ana');
  const later = publish('manny-pad', 'Heelflip', 'Ben');
  const owner = (path, body) => q.fetch(new Request('https://park.test' + path, body ? {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {})).then(r => r.json());
  const made = await owner('/review/voting/testers', {count: 5});
  const packed = made.link.split('#testers=')[1].replace(/-/g, '+').replace(/_/g, '/');
  const testers = JSON.parse(atob(packed + '='.repeat((4 - packed.length % 4) % 4)));
  for (const tester of testers) {
    const next = (await call('/votes/next', {token: tester.token})).data;
    assert.equal(next.voter.tester, true);
    await call('/votes/ballot', {token: tester.token, matchup: next.matchup.id, clip: later});
  }
  assert.equal((await board())[later].math[0].testVotes, 5);
  assert.equal((await owner('/review/voting/list')).matchups.find(m => m.closed).ballots.length, 5);
  await owner('/review/voting/reset', {confirm: 'reset'});
  assert.deepEqual({...db.prepare('SELECT points,provisional,rounds FROM clips WHERE id=?').get(later)}, {points: 300, provisional: 1, rounds: 0});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM matchup_votes').get().n, 0);
});

test('an owner score edit sets the rating that score implies', async t => {
  const {q, db, publish, board} = setup(t);
  const clip = publish('manny-pad', 'Kickflip', 'Ana');
  db.prepare('UPDATE clips SET rating=?, rounds=1 WHERE id=?').run(ratingOf(300), clip);
  q.review({action: 'edit', points: 1000}, clip);
  const clips = await board();
  assert.equal(clips[clip].points, 1000);
  assert.ok(Math.abs(clips[clip].rating - 600) < 1e-9);
});

test('the old same-spot challenge votes are discarded once and scores start over', async t => {
  const {db} = setup(t, db => {
    db.exec(`CREATE TABLE clips (id TEXT PRIMARY KEY, spot TEXT NOT NULL, spotName TEXT NOT NULL, skater TEXT NOT NULL,
      size INTEGER NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL, duration REAL, mime TEXT, hash TEXT, points INTEGER,
      notified INTEGER NOT NULL DEFAULT 0, submittedTrick TEXT, suggestedPoints INTEGER, trick TEXT, provisional INTEGER NOT NULL DEFAULT 0,
      rating REAL, rounds INTEGER NOT NULL DEFAULT 0, voter TEXT, UNIQUE (spot, hash));
      CREATE TABLE challenges (id INTEGER PRIMARY KEY); CREATE TABLE ballots (challenge INTEGER);
      INSERT INTO clips (id,spot,spotName,skater,size,state,created,points,provisional,rating,rounds) VALUES ('x','s','S','A',1,'scored',1,314,0,${ratingOf(314)},1);`);
  });
  assert.deepEqual({...db.prepare("SELECT points,provisional,rating,rounds FROM clips WHERE id='x'").get()}, {points: 300, provisional: 1, rating: null, rounds: 0});
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('challenges','ballots')").get().n, 0);
});

test('a reset tag wipes votes once, and votes cast after it survive restarts', async t => {
  const {db, publish, vote, restart} = setup(t);
  const a = publish('manny-pad', 'Kickflip', 'Ana');
  publish('manny-pad', 'Heelflip', 'Ben');
  await vote(Array(seats).fill(a));
  restart();
  assert.equal(db.prepare('SELECT rounds FROM clips WHERE id=?').get(a).rounds, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM vote_resets').get().n, 1);
});
