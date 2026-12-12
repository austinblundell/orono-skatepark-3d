import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';
import {sessionCookie} from './review-auth.mjs';

test('anonymous creation, movement, approval lock and retries', async t => {
  const issues = [];
  const {issueFields} = globalThis.OronoSpotRecords;
  const limit = {limit: async () => ({success: true})};
  const env = {GITHUB_TOKEN: 'test-only', VISITOR_LIMIT: limit, QUEUE_LIMIT: limit};
  const submit = data => worker.fetch(new Request('https://example.test/submissions', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
  }), env);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer test-only');
    if (init.method !== 'POST') return Response.json(issues);
    const issue = {...JSON.parse(init.body), number: issues.length + 1, state: 'open', user: {id: 45920306}};
    issues.push(issue);
    return Response.json(issue, {status: 201});
  });
  const spot = {id: 'suggested-1-2-3-4', name: 'Quarter', mesh: 'quarter', point: [1,2,3], action: 'suggest'};
  assert.equal((await submit({...spot, action: 'approve'})).status, 400);
  assert.equal((await submit({...spot, point: [1,2,3000]})).status, 400);
  assert.equal((await submit(spot)).status, 201);
  assert.equal((await submit(spot)).status, 200);
  const move = {...spot, action: 'move', issue: 1, point: [1,2,4]};
  assert.equal((await submit(move)).status, 201);
  assert.equal((await submit(move)).status, 200);
  issues.push({...issueFields(move, 'approve'), number: 3, user: {id: 45920306}});
  assert.equal((await submit({...move, point: [3,2,1]})).status, 409);
  assert.equal(issues.length, 3);
  env.VISITOR_LIMIT = {limit: async () => ({success: false})};
  assert.equal((await submit(spot)).status, 429);
});

test('visitors propose moves for built-in and approved crowns; only the owner can apply a proposal', async t => {
  const {catalog, issueFields} = globalThis.OronoSpotRecords;
  const owner = 45920306;
  const issues = [];
  function add(fields, user = owner) {
    const issue = {...fields, user: {id: user}, state: 'open', number: issues.length + 1};
    issues.push(issue);
    return issue;
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => init.method === 'POST'
    ? Response.json(add(JSON.parse(init.body)), {status: 201}) : Response.json(issues));
  const limit = {limit: async () => ({success: true})};
  const env = {GITHUB_TOKEN: 'test', VISITOR_LIMIT: limit, QUEUE_LIMIT: limit};
  const submit = data => worker.fetch(new Request('https://example.test/submissions', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
  }), env);
  const builtin = globalThis.OronoCrownSpots[0];
  const community = {id: 'suggested-8-7-6-5', name: 'Grass gap', mesh: 'grass', point: [0, 1, 2]};
  const original = add(issueFields(community, 'suggest'));
  const request = {action: 'relocate', name: 'Visitor supplied name', mesh: 'new-surface', point: [3, 4, 5]};
  assert.equal((await submit({...request, id: community.id})).status, 409);
  add(issueFields({...community, issue: original.number}, 'approve'));
  for (const crown of [builtin, community]) {
    const move = {...request, id: crown.id};
    const response = await submit(move);
    assert.equal(response.status, 201);
    const {issue: proposal} = await response.json();
    assert.equal(issues.at(-1).title, 'Suggest crown move · ' + crown.name);
    assert.equal((await (await submit(move)).json()).issue, proposal);
    const read = () => catalog(issues).get(crown.id);
    assert.deepEqual(read().point, crown.point);
    assert.equal(read().moves.length, 1);
    const approval = {...move, proposal};
    assert.equal((await submit({...approval, action: 'approve-move'})).status, 400);
    add(issueFields(approval, 'approve-move'), 123);
    add(issueFields({...approval, point: [9, 8, 7]}, 'approve-move'));
    assert.deepEqual(read().point, crown.point);
    add(issueFields(approval, 'approve-move'));
    issues[proposal - 1].state = 'closed';
    assert.deepEqual(read().point, move.point);
    assert.deepEqual(read().moves, []);
    assert.equal(read().name, crown.name);
    assert.equal((await submit(move)).status, 400);
    await submit({...move, point: [4, 5, 6]});
    issues.at(-1).state = 'closed';
    assert.deepEqual(read().moves, []);
    assert.deepEqual(read().point, move.point);
  }
  assert.equal((await submit({...request, id: 'unknown-crown'})).status, 400);
});

test('the voting report requires a private session and allows same-origin video', async () => {
  const queue = {fetch: () => Response.json({}, {headers: {'Access-Control-Allow-Origin': '*'}})};
  const env = {REVIEW_PASSWORD: 'test', CLIP_QUEUE: {idFromName: () => 1, get: () => queue}};
  const read = (path, headers) => worker.fetch(new Request('https://park.test/review/voting' + path, {headers}), env);
  const owner = {Cookie: (await sessionCookie(env.REVIEW_PASSWORD)).split(';')[0]};
  const review = await worker.fetch(new Request('https://park.test/review', {headers: owner}), env);
  assert.match(await review.text(), /href="\/review\/voting"/);
  for (const path of ['', '.js', '/list']) {
    assert.equal((await read(path)).status, path ? 401 : 303);
    const response = await read(path, owner);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
    if (!path) assert.match(response.headers.get('Content-Security-Policy'), /media-src 'self';/);
    if (path === '.js') new Function(await response.text()); // Parse the browser script without running it.
  }
});
