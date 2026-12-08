import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import registered from '../third-lair/clip-spots.json' with {type: 'json'};

test('each published Third Lair board has a unique stable ID registered for uploads', () => {
  const map = readFileSync(new URL('../third-lair/index.html', import.meta.url), 'utf8');
  const {spots} = JSON.parse(map.match(/id="crown-data">([^<]+)<\/script>/)[1]);
  assert.equal(spots.length, Object.keys(registered).length);
  for (const {id} of spots) assert.match(id, /^third-lair:[a-z0-9-]+$/);
  assert.deepEqual(Object.fromEntries(spots.map(s => [s.id, s.name])), registered);
});
