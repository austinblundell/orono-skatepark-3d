import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import '../crowns/crown-spots.js';
import '../st-cloud/spots.js';

test('park catalogs supply obstacles without seeding leaderboard entries or defenses', () => {
  const map = readFileSync(new URL('../third-lair/index.html', import.meta.url), 'utf8');
  const thirdLair = JSON.parse(map.match(/id="crown-data">([^<]+)<\/script>/)[1]).spots;
  for (const spot of [...globalThis.OronoCrownSpots, ...globalThis.StCloudCrownSpots, ...thirdLair]) {
    assert.equal(spot.runs?.length ?? 0, 0, spot.id);
    assert.equal(spot.crown?.defenses, undefined, spot.id);
  }
});
