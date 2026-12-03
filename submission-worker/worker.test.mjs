import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.mjs';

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
