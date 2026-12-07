import assert from 'node:assert/strict';
import test from 'node:test';
import '../st-cloud/spots.js';

// These IDs shipped on the original map and may occur in saved links and clip records.
const original = ('six-stair manual-pad pyramid bowl long-ledge-1 long-ledge-2 wave-bank corner-quarter planter ' +
  'ledge-2 flat-bar-2 l-ledge bank-1 ledge-3 wedge long-bank ledge-1 end-bank ledge-4 rail flat-bar-1 ' +
  'bank-ledge bank-2 mini-quarter bench box').split(' ');

test('historical St. Cloud clip boards resolve to one public crown per obstacle', () => {
  const catalog = globalThis.StCloudCrownSpots;
  const byId = new Map(catalog.map(spot => [spot.id, spot]));
  assert.equal(byId.size, catalog.length);
  for (const id of original) assert.ok(byId.has(id), id);
  for (const spot of catalog) {
    const target = spot.redirectTo ? byId.get(spot.redirectTo) : spot;
    assert.ok(target && !target.redirectTo, spot.id);
    assert.ok(Array.isArray(target.point) && target.point.length === 3 && target.point.every(Number.isFinite), spot.id);
  }
  assert.equal(byId.get('long-bank').redirectTo, 'corner-quarter');
  assert.equal(byId.get('bank-ledge').name, 'Bank Ledge');
  for (const id of ['pool-blocks','two-stairs','stair-bank']) assert.ok(byId.get(id)?.point, id);
});
