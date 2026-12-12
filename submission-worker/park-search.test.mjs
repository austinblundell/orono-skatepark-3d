import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const window = {};
runInNewContext(read('crowns/park-search.js'), {window});
const parks = JSON.parse(read('index.html').match(/const PINS = (\[.*\]);/)[1]);
const search = text => window.MobParkSearch.matching(parks, text);

test('town and state searches return every matching park in the US directory', () => {
  const mn = parks.filter(p => p.town.endsWith(', Minnesota'));
  assert.ok(mn.length > 100);
  for (const name of ['mn', 'Minnesota']) assert.deepEqual(search(name), mn);
  const city = mn.filter(p => p.town.startsWith('Minneapolis,'));
  assert.ok(city.length > 1);
  assert.deepEqual([...search('Minneapolis, MN')], city);
  assert.equal(search('No such town anywhere').length, 0);
  assert.equal(search('...').length, 0);
});

test('St Cloud resolves the hand-built Heritage Park with punctuation, an alias or a state code', () => {
  for (const q of ['St Cloud', '  st. CLOUD ', 'Saint Cloud, MN', 'heritage st cloud mn']) {
    assert.equal(search(q)[0].page, 'st-cloud.html');
  }
  assert.equal(search('St Cloud, WI').some(p => p.page === 'st-cloud.html'), false);
});
