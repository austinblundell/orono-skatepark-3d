import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { gzipSync, gunzipSync } from 'node:zlib';

test('streamed models work with raw and server-decoded gzip, even with a split signature', async () => {
  const ctx = { window: {}, ReadableStream, Response, DecompressionStream };
  runInNewContext(readFileSync(new URL('../lighting/transfer.js', import.meta.url), 'utf8'), ctx);
  const data = Buffer.from('glTF the survey payload');
  for (const bytes of [data, gzipSync(data)]) {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 1));
        controller.enqueue(bytes.subarray(1, 8));
        controller.enqueue(bytes.subarray(8));
        controller.close();
      },
    });
    const result = await ctx.window.ParkLight.readBinary(new Response(body));
    assert.deepEqual(Buffer.from(result), data);
  }
  await assert.rejects(ctx.window.ParkLight.readBinary(new Response(new Uint8Array(1))), /Truncated/);
});

test('3rd Lair phone textures share the desktop geometry, scene layout and material assignments', () => {
  function readGLB(name) {
    const bytes = gunzipSync(readFileSync(new URL('../third-lair/' + name, import.meta.url)));
    const length = bytes.readUInt32LE(12);
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    const doc = JSON.parse(bytes.toString('utf8', 20, 20 + length));
    const binary = bytes.subarray(28 + length);
    const slice = v => binary.subarray(v.byteOffset, v.byteOffset + v.byteLength);
    const meshes = doc.bufferViews.filter(v => v.buffer === 1).map(v => slice(v.extensions.EXT_meshopt_compression));
    return { doc, meshes, images: doc.images.map(im => slice(doc.bufferViews[im.bufferView])) };
  }
  const desktop = readGLB('terrain.glb.gz');
  const phone = readGLB('terrain-mobile.glb.gz');
  for (const k of ['accessors', 'meshes', 'nodes', 'scenes', 'materials', 'samplers']) {
    assert.deepEqual(phone.doc[k], desktop.doc[k]);
  }
  assert.ok(phone.meshes.length > 0);
  assert.deepEqual(phone.meshes, desktop.meshes);
  assert.equal(phone.images.length, desktop.images.length);
  for (const [i, image] of phone.images.entries()) {
    assert.equal(phone.doc.textures[i].extensions.EXT_texture_webp.source, desktop.doc.textures[i].source);
    assert.equal(image.toString('ascii', 8, 16), 'WEBPVP8 ');
    assert.equal(image.readUInt16LE(26) & 0x3fff, 768);
    assert.equal(image.readUInt16LE(28) & 0x3fff, 768);
  }
});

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
