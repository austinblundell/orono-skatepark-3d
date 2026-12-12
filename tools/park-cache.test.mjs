import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('the viewer can consume a model immediately while the worker updates its cache', async () => {
  const events = {};
  const origin = 'https://park.local';
  let saved, network = 'first', storage = true;
  const cache = {
    match: async () => saved && new Response(saved),
    put: async (_, response) => { saved = await response.text(); },
  };
  runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
    self: { location: { origin }, addEventListener(name, handler) { events[name] = handler; } },
    URL,
    caches: { open: async () => { if (!storage) throw Error('unavailable'); return cache; } },
    fetch: async () => { if (!network) throw Error('offline'); return new Response(network); },
  });
  async function load() {
    let response, done;
    events.fetch({
      request: new Request(origin + '/model.glb.gz'),
      respondWith(p) { response = p; },
      waitUntil(p) { done = p; },
    });
    const value = await (await response).text();
    await done;
    return value;
  }
  assert.equal(await load(), 'first');
  assert.equal(saved, 'first');
  network = 'relit';
  assert.equal(await load(), 'first');
  assert.equal(saved, 'relit');
  network = null;
  assert.equal(await load(), 'relit');
  storage = false;
  network = 'uncached';
  assert.equal(await load(), 'uncached');
});
