import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {ClipQueue} from './clip-queue.mjs';
import {ratingOf, pointsOf, seats} from './crown-votes.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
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
      VALUES (?,?,?,?,1,'scored',?,?,300,1,?)`).run(id, spot, 'Shop Ledge (3rd Lair)', skater, clock++, trick, voter);
    return id;
  };
  const call = async (path, body) => {
    const response = await q.fetch(new Request('https://park.test' + path, body === undefined ? {} :
      {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}));
    return {status: response.status, data: await response.json()};
  };
  const profile = async name => (await call('/votes/profile', {name})).data;
  return {q, db, publish, call, profile};
}

test('the first clip holds the crown by default and a second clip opens a challenge', async t => {
  const {publish, call} = setup(t);
  const first = publish('third-lair:shop-ledge', 'Kickflip', 'Ana');
  let board = (await call('/votes/board')).data;
  assert.equal(board.clips[first].status, 'crown');
  assert.equal(board.clips[first].byDefault, true);
  assert.equal(board.clips[first].points, 300);
  const second = publish('third-lair:shop-ledge', 'Heelflip', 'Ben');
  board = (await call('/votes/board')).data;
  assert.equal(board.clips[second].status, 'challenging');
  assert.deepEqual([board.clips[second].challenge.votes, board.clips[second].challenge.needed], [0, seats]);
  assert.equal(board.clips[first].challenge.role, 'holder');
});

test('five votes settle a challenge with the published Elo math, and the winner takes the crown', async t => {
  const {publish, call, profile} = setup(t);
  const holder = publish('third-lair:shop-ledge', 'Kickflip', 'Ana');
  const owner = await profile('Ben');
  const challenger = publish('third-lair:shop-ledge', 'Tre flip', 'Ben', owner.voter.id);
  const third = publish('third-lair:shop-ledge', 'Ollie', 'Cy');
  assert.equal((await call('/votes/next', {token: owner.token})).data.challenge, null, 'owners skip their own challenge');
  const ownVote = await call('/votes/ballot', {token: owner.token, challenge: 1, clip: challenger});
  assert.equal(ownVote.status, 403);
  const picks = [challenger, challenger, challenger, challenger, holder];
  for (const [i, clip] of picks.entries()) {
    const voter = await profile('Voter ' + i);
    const next = (await call('/votes/next', {token: voter.token})).data.challenge;
    assert.deepEqual(next.sides.map(side => side.trick).sort(), ['Kickflip', 'Tre flip']);
    assert.equal(next.needed, seats - i);
    assert.equal((await call('/votes/ballot', {token: voter.token, challenge: next.id, clip})).status, 200);
  }
  const board = (await call('/votes/board')).data;
  const start = ratingOf(300);
  // Equal ratings expect 50%. Challenger got 80%: 80 × (0.8 − 0.5) = +24 rating.
  assert.ok(Math.abs(board.clips[challenger].rating - (start + 24)) < 1e-9);
  assert.ok(Math.abs(board.clips[holder].rating - (start - 24)) < 1e-9);
  assert.equal(board.clips[challenger].points, pointsOf(start + 24));
  assert.equal(board.clips[challenger].status, 'crown');
  assert.equal(board.clips[holder].rank, 2);
  const [math] = board.clips[challenger].math;
  assert.deepEqual([math.votesFor, math.votesAgainst, math.expected, math.k], [4, 1, 0.5, 80]);
  // The next clip in line now challenges the new holder.
  assert.equal(board.clips[third].challenge.role, 'challenger');
  assert.equal((await call('/votes/board')).data.clips[challenger].challenge.role, 'holder');
});

test('after 48 hours a challenge settles on the votes it has, scaled by votes over five', async t => {
  const {q, db, publish, call, profile} = setup(t);
  const holder = publish('third-lair:shop-ledge', 'Kickflip', 'Ana');
  const challenger = publish('third-lair:shop-ledge', 'Heelflip', 'Ben');
  const opened = Date.now();
  q.votes.sync(opened);
  const voter = await profile('Only voter');
  await call('/votes/ballot', {token: voter.token, challenge: 1, clip: challenger});
  q.votes.sync(opened + 47 * 3600000);
  assert.equal(db.prepare('SELECT closed FROM challenges').get().closed, null);
  q.votes.sync(opened + 48 * 3600000 + 1000);
  const board = (await call('/votes/board')).data;
  // One vote of five: 80 × 1/5 × (1 − 0.5) = +8 rating.
  assert.ok(Math.abs(board.clips[challenger].rating - (ratingOf(300) + 8)) < 1e-9);
  assert.equal(board.clips[holder].status, 'ranked');
});

test('a challenge with no votes stays open past 48 hours', async t => {
  const {q, db, publish} = setup(t);
  publish('third-lair:shop-ledge', 'Kickflip', 'Ana');
  publish('third-lair:shop-ledge', 'Heelflip', 'Ben');
  q.votes.sync(0);
  q.votes.sync(100 * 3600000);
  assert.equal(db.prepare('SELECT closed FROM challenges').get().closed, null);
});

test('test profiles are marked and a reset restores provisional scores', async t => {
  const {q, db, publish, call} = setup(t);
  publish('third-lair:shop-ledge', 'Kickflip', 'Ana');
  const challenger = publish('third-lair:shop-ledge', 'Heelflip', 'Ben');
  const owner = (path, body) => q.fetch(new Request('https://park.test' + path, body ? {method: 'POST',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {})).then(r => r.json());
  const made = await owner('/review/voting/testers', {count: 5});
  const packed = made.link.split('#testers=')[1].replace(/-/g, '+').replace(/_/g, '/');
  const testers = JSON.parse(atob(packed + '='.repeat((4 - packed.length % 4) % 4)));
  assert.equal(testers.length, 5);
  for (const tester of testers) {
    const next = (await call('/votes/next', {token: tester.token})).data;
    assert.equal(next.voter.tester, true);
    await call('/votes/ballot', {token: tester.token, challenge: next.challenge.id, clip: challenger});
  }
  const board = (await call('/votes/board')).data;
  assert.equal(board.clips[challenger].math[0].testVotes, 5);
  assert.equal((await owner('/review/voting/list')).challenges[0].ballots.length, 5);
  await owner('/review/voting/reset', {confirm: 'reset'});
  assert.deepEqual({...db.prepare("SELECT points,provisional,rounds FROM clips WHERE id=?").get(challenger)}, {points: 300, provisional: 1, rounds: 0});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ballots').get().n, 0);
});

test('an owner score edit sets the rating that score implies', async t => {
  const {q, db, publish, call} = setup(t);
  const clip = publish('third-lair:shop-ledge', 'Kickflip', 'Ana');
  db.prepare('UPDATE clips SET rating=?, rounds=1 WHERE id=?').run(ratingOf(300), clip);
  q.review({action: 'edit', points: 1000}, clip);
  const board = (await call('/votes/board')).data;
  assert.equal(board.clips[clip].points, 1000);
  assert.ok(Math.abs(board.clips[clip].rating - 600) < 1e-9);
});
