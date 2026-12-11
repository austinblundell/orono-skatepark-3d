// Crown challenges. The first published clip at a spot holds its crown. Every
// later clip challenges the holder once: skaters pick A or B, and the challenge
// settles at five votes, or after 48 hours when it has at least one vote.
// Ratings follow the crown scoring rules: points = 100 × 10^((rating − 200)/400).
import {json, fail, readJSON, digest, provisionalPoints} from './clip-http.mjs';

export const seats = 5;
export const hours = 48;
export const kNew = 80, kSettled = 40;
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
    sql.exec(`
      CREATE TABLE IF NOT EXISTS voters (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT UNIQUE NOT NULL, tester INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS challenges (
        id INTEGER PRIMARY KEY AUTOINCREMENT, spot TEXT NOT NULL, holder TEXT NOT NULL, challenger TEXT NOT NULL,
        opened INTEGER NOT NULL, closed INTEGER, holderVotes INTEGER, challengerVotes INTEGER, testVotes INTEGER,
        holderBefore REAL, challengerBefore REAL, holderAfter REAL, challengerAfter REAL, holderK INTEGER, challengerK INTEGER,
        holderTrick TEXT, challengerTrick TEXT, holderSkater TEXT, challengerSkater TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_open_challenge ON challenges(spot) WHERE closed IS NULL;
      CREATE TABLE IF NOT EXISTS ballots (
        challenge INTEGER NOT NULL, voter TEXT NOT NULL, pick TEXT NOT NULL CHECK(pick IN ('holder','challenger')),
        created INTEGER NOT NULL, PRIMARY KEY(challenge, voter)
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

  holderOf(clips) {
    const ranked = clips.filter(clip => clip.rounds > 0);
    if (!ranked.length) return clips[0] || null;
    return ranked.reduce((best, clip) => this.rating(clip) > this.rating(best) ? clip : best);
  }

  // Settles finished challenges and opens the next one at each spot. Runs before every read.
  sync(now = Date.now()) {
    this.ctx.storage.transactionSync(() => {
      for (const clip of this.sql.exec('SELECT id,points,rating FROM clips WHERE state=\'scored\' AND rating IS NOT NULL').toArray()) {
        if (pointsOf(clip.rating) !== clip.points) this.sql.exec('UPDATE clips SET rating=? WHERE id=?', ratingOf(clip.points), clip.id);
      }
      const open = this.sql.exec(`SELECT ch.*, (SELECT COUNT(*) FROM ballots b WHERE b.challenge=ch.id) AS votes,
        (SELECT COUNT(*) FROM clips c WHERE c.state='scored' AND c.id IN (ch.holder, ch.challenger)) AS alive
        FROM challenges ch WHERE closed IS NULL`).toArray();
      for (const challenge of open) {
        if (challenge.alive < 2) {
          this.sql.exec('DELETE FROM ballots WHERE challenge=?', challenge.id);
          this.sql.exec('DELETE FROM challenges WHERE id=?', challenge.id);
        } else if (challenge.votes >= seats || (challenge.votes > 0 && now - challenge.opened >= windowMs)) {
          this.settle(challenge.id, now);
        }
      }
      const bySpot = new Map();
      for (const clip of this.scored()) {
        if (!bySpot.has(clip.spot)) bySpot.set(clip.spot, []);
        bySpot.get(clip.spot).push(clip);
      }
      const busy = new Set(this.sql.exec('SELECT spot FROM challenges WHERE closed IS NULL').toArray().map(row => row.spot));
      for (const [spot, clips] of bySpot) {
        if (busy.has(spot)) continue;
        const holder = this.holderOf(clips);
        const next = clips.find(clip => clip.id !== holder.id && clip.rounds === 0);
        if (next) this.sql.exec('INSERT INTO challenges (spot,holder,challenger,opened) VALUES (?,?,?,?)', spot, holder.id, next.id, now);
      }
    });
  }

  settle(id, now) {
    const challenge = this.sql.exec('SELECT * FROM challenges WHERE id=?', id).one();
    const clip = clipId => this.sql.exec('SELECT id,skater,trick,points,rating,rounds FROM clips WHERE id=?', clipId).one();
    const holder = clip(challenge.holder), challenger = clip(challenge.challenger);
    const tally = this.sql.exec(`SELECT COUNT(*) FILTER (WHERE pick='holder') AS h, COUNT(*) FILTER (WHERE pick='challenger') AS c,
      COUNT(*) FILTER (WHERE v.tester=1) AS tests FROM ballots b LEFT JOIN voters v ON v.id=b.voter WHERE b.challenge=?`, id).one();
    const votes = tally.h + tally.c;
    const before = [this.rating(holder), this.rating(challenger)];
    const shift = (votes / seats) * (tally.c / votes - expectedShare(before[1], before[0]));
    const k = [kFor(holder.rounds), kFor(challenger.rounds)];
    const after = [before[0] - k[0] * shift, before[1] + k[1] * shift];
    for (const [row, rating] of [[holder, after[0]], [challenger, after[1]]]) {
      this.sql.exec('UPDATE clips SET rating=?, points=?, provisional=0, rounds=rounds+1 WHERE id=?', rating, pointsOf(rating), row.id);
    }
    this.sql.exec(`UPDATE challenges SET closed=?, holderVotes=?, challengerVotes=?, testVotes=?, holderBefore=?, challengerBefore=?,
      holderAfter=?, challengerAfter=?, holderK=?, challengerK=?, holderTrick=?, challengerTrick=?, holderSkater=?, challengerSkater=?
      WHERE id=?`, now, tally.h, tally.c, tally.tests, ...before, ...after, ...k,
      holder.trick, challenger.trick, holder.skater, challenger.skater, id);
  }

  // Public standings: every published clip's place, its open challenge and the arithmetic behind its points.
  board(now = Date.now()) {
    const clips = this.scored();
    const open = new Map(this.sql.exec(`SELECT ch.id, ch.spot, ch.holder, ch.challenger, ch.opened,
      (SELECT COUNT(*) FROM ballots b WHERE b.challenge=ch.id) AS votes FROM challenges ch WHERE closed IS NULL`).toArray()
      .map(row => [row.spot, row]));
    const settled = this.sql.exec('SELECT * FROM challenges WHERE closed IS NOT NULL ORDER BY closed, id').toArray();
    const history = new Map();
    for (const ch of settled) {
      for (const role of ['holder', 'challenger']) {
        const other = role === 'holder' ? 'challenger' : 'holder';
        const votes = ch.holderVotes + ch.challengerVotes;
        const mine = ch[role + 'Before'], theirs = ch[other + 'Before'];
        const entry = {
          challenge: ch.id, closed: ch.closed, role,
          opponent: {trick: ch[other + 'Trick'], skater: ch[other + 'Skater']},
          votesFor: ch[role + 'Votes'], votesAgainst: ch[other + 'Votes'], votes, testVotes: ch.testVotes,
          expected: expectedShare(mine, theirs), share: ch[role + 'Votes'] / votes, k: ch[role + 'K'],
          ratingBefore: mine, ratingAfter: ch[role + 'After'], pointsBefore: pointsOf(mine), pointsAfter: pointsOf(ch[role + 'After']),
          opponentRating: theirs, opponentPoints: pointsOf(theirs)
        };
        const id = ch[role];
        if (!history.has(id)) history.set(id, []);
        history.get(id).push(entry);
      }
    }
    const result = {};
    const bySpot = new Map();
    for (const clip of clips) {
      if (!bySpot.has(clip.spot)) bySpot.set(clip.spot, []);
      bySpot.get(clip.spot).push(clip);
    }
    for (const [spot, spotClips] of bySpot) {
      const holder = this.holderOf(spotClips);
      const challenge = open.get(spot);
      const ranked = spotClips.filter(clip => clip.rounds > 0 || clip.id === holder.id)
        .sort((a, b) => (b.id === holder.id) - (a.id === holder.id) || this.rating(b) - this.rating(a) || a.created - b.created);
      const queued = spotClips.filter(clip => !ranked.includes(clip));
      for (const clip of spotClips) {
        const rank = ranked.indexOf(clip) + 1;
        let status = rank === 1 ? 'crown' : rank ? 'ranked' : 'queued';
        const info = {status, rank: rank || null, rating: this.rating(clip), points: pointsOf(this.rating(clip)),
          rounds: clip.rounds, byDefault: clip.id === holder.id && clip.rounds === 0, math: history.get(clip.id) || []};
        if (challenge && (challenge.holder === clip.id || challenge.challenger === clip.id)) {
          info.challenge = {id: challenge.id, role: challenge.holder === clip.id ? 'holder' : 'challenger', votes: challenge.votes,
            needed: seats - challenge.votes, deadline: challenge.opened + windowMs};
          if (info.challenge.role === 'challenger') info.status = 'challenging';
        } else if (!rank) {
          info.ahead = queued.indexOf(clip) - (challenge && queued.some(c => c.id === challenge.challenger) ? 1 : 0);
        }
        result[clip.id] = info;
      }
    }
    return {clips: result, rules: {seats, hours, kNew, kSettled, startPoints: provisionalPoints, startRating: ratingOf(provisionalPoints)}};
  }

  async next(data) {
    const voter = await this.voter(data?.token);
    if (!voter) return fail(401, 'Set up your skater name to vote.');
    const skipped = Array.isArray(data.skip) ? data.skip.filter(Number.isSafeInteger).slice(0, 200) : [];
    const rows = this.sql.exec(`SELECT ch.id, ch.spot, ch.holder, ch.challenger, ch.opened,
        (SELECT COUNT(*) FROM ballots b WHERE b.challenge=ch.id) AS votes,
        h.trick AS holderTrick, c.trick AS challengerTrick, h.spotName AS spotName, h.voter AS holderOwner, c.voter AS challengerOwner,
        EXISTS (SELECT 1 FROM ballots b WHERE b.challenge=ch.id AND b.voter=?) AS voted
      FROM challenges ch JOIN clips h ON h.id=ch.holder JOIN clips c ON c.id=ch.challenger
      WHERE ch.closed IS NULL ORDER BY ch.opened, ch.id`, voter.id).toArray();
    const own = row => row.holderOwner === voter.id || row.challengerOwner === voter.id;
    const eligible = rows.filter(row => !row.voted && !own(row));
    const fresh = eligible.filter(row => !skipped.includes(row.id));
    const counts = {open: rows.length, voted: rows.filter(row => row.voted).length, own: rows.filter(own).length, waiting: fresh.length};
    const row = (Number.isSafeInteger(data.prefer) && fresh.find(r => r.id === data.prefer)) || fresh[0];
    if (!row) return json({voter: {id: voter.id, name: voter.name, tester: Boolean(voter.tester)}, counts, challenge: null});
    const sides = [{clip: row.holder, trick: row.holderTrick}, {clip: row.challenger, trick: row.challengerTrick}];
    // Each voter sees a fixed but independent A/B order, so holders do not always sit on the left.
    if (parseInt((await digest(new TextEncoder().encode(row.id + '/' + voter.id))).slice(0, 2), 16) & 1) sides.reverse();
    return json({voter: {id: voter.id, name: voter.name, tester: Boolean(voter.tester)}, counts,
      challenge: {id: row.id, spot: row.spot, spotName: row.spotName.replace(/ \((St\. Cloud|3rd Lair)\)$/, ''), park: parkOf(row.spot),
        votes: row.votes, needed: seats - row.votes, deadline: row.opened + windowMs, sides}});
  }

  async ballot(data) {
    const voter = await this.voter(data?.token);
    if (!voter) return fail(401, 'Set up your skater name to vote.');
    if (!Number.isSafeInteger(data.challenge) || typeof data.clip !== 'string') return fail(400, 'Choose clip A or clip B.');
    const result = this.ctx.storage.transactionSync(() => {
      const challenge = this.sql.exec('SELECT * FROM challenges WHERE id=?', data.challenge).toArray()[0];
      if (!challenge || challenge.closed !== null) return fail(409, 'That challenge has already been decided. Load the next one.');
      const pick = data.clip === challenge.holder ? 'holder' : data.clip === challenge.challenger ? 'challenger' : null;
      if (!pick) return fail(400, 'That clip is not in this challenge.');
      const owners = this.sql.exec('SELECT voter FROM clips WHERE id IN (?,?)', challenge.holder, challenge.challenger).toArray();
      if (owners.some(row => row.voter === voter.id)) return fail(403, 'You cannot vote on a challenge with your own clip.');
      const prior = this.sql.exec('SELECT pick FROM ballots WHERE challenge=? AND voter=?', challenge.id, voter.id).toArray()[0];
      if (prior) return prior.pick === pick ? json({recorded: true}) : fail(409, 'You already voted in this challenge.');
      this.sql.exec('INSERT INTO ballots (challenge,voter,pick,created) VALUES (?,?,?,?)', challenge.id, voter.id, pick, Date.now());
      return json({recorded: true});
    });
    if (result.ok) this.sync();
    return result;
  }

  ownerList() {
    const challenges = this.sql.exec(`SELECT ch.*, h.trick AS holderTrickNow, c.trick AS challengerTrickNow,
        h.skater AS holderSkaterNow, c.skater AS challengerSkaterNow, h.spotName AS spotName
      FROM challenges ch LEFT JOIN clips h ON h.id=ch.holder LEFT JOIN clips c ON c.id=ch.challenger ORDER BY ch.id DESC`).toArray();
    const ballots = this.sql.exec(`SELECT b.challenge, b.pick, b.created, v.name, v.tester FROM ballots b
      LEFT JOIN voters v ON v.id=b.voter ORDER BY b.created`).toArray();
    const voters = this.sql.exec(`SELECT v.id, v.name, v.tester, v.created, (SELECT COUNT(*) FROM ballots b WHERE b.voter=v.id) AS ballots
      FROM voters v ORDER BY v.created DESC LIMIT 200`).toArray();
    return {challenges: challenges.map(ch => ({...ch, ballots: ballots.filter(b => b.challenge === ch.id)})), voters};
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
        this.sql.exec('DELETE FROM ballots');
        this.sql.exec('DELETE FROM challenges');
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
