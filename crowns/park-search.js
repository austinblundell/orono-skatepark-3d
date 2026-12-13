// Both park pickers use the same town, state and punctuation rules.
window.MobParkSearch = (() => {
  const STATE_ABBR = { 'Alabama': 'AL', 'Alaska': 'AK', 'Arizona': 'AZ', 'Arkansas': 'AR', 'California': 'CA', 'Colorado': 'CO', 'Connecticut': 'CT',
    'Delaware': 'DE', 'District of Columbia': 'DC', 'Florida': 'FL', 'Georgia': 'GA', 'Hawaii': 'HI', 'Idaho': 'ID', 'Illinois': 'IL', 'Indiana': 'IN',
    'Iowa': 'IA', 'Kansas': 'KS', 'Kentucky': 'KY', 'Louisiana': 'LA', 'Maine': 'ME', 'Maryland': 'MD', 'Massachusetts': 'MA', 'Michigan': 'MI',
    'Minnesota': 'MN', 'Mississippi': 'MS', 'Missouri': 'MO', 'Montana': 'MT', 'Nebraska': 'NE', 'Nevada': 'NV', 'New Hampshire': 'NH',
    'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', 'Ohio': 'OH', 'Oklahoma': 'OK',
    'Oregon': 'OR', 'Pennsylvania': 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', 'Tennessee': 'TN', 'Texas': 'TX',
    'Utah': 'UT', 'Vermont': 'VT', 'Virginia': 'VA', 'Washington': 'WA', 'West Virginia': 'WV', 'Wisconsin': 'WI', 'Wyoming': 'WY' };
  const stateOf = p => (p.town.split(',').pop() || '').trim() || 'Other';
  const abbrOf = p => STATE_ABBR[stateOf(p)] || stateOf(p);
  const normalize = text => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/[.'’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\bsaint\b/g, 'st');
  const states = new Map(Object.entries(STATE_ABBR).flatMap(([name, code]) =>
    [[normalize(name), code], [code.toLowerCase(), code]]));
  const COUNTRY_ALIAS = { 'uk': 'united kingdom', 'usa': 'united states', 'uae': 'united arab emirates' };
  const index = new WeakMap();
  function fields(park) {
    if (!index.has(park)) {
      const name = normalize(park.name), town = normalize(park.town.split(',')[0]);
      index.set(park, {name, town, state: abbrOf(park), text: name + ' ' + normalize(park.town)});
    }
    return index.get(park);
  }
  function matching(parks, text) {
    let q = normalize(text);
    if (!q) return text.trim() ? [] : parks;
    if (COUNTRY_ALIAS[q]) q = COUNTRY_ALIAS[q];
    const words = q.split(' ').flatMap(w => COUNTRY_ALIAS[w] ? COUNTRY_ALIAS[w].split(' ') : [w]);
    // A state alone or a trailing abbreviation ("St Cloud MN") is a filter.
    const state = states.get(q) || (words.at(-1).length === 2 && states.get(words.at(-1)));
    if (states.has(q)) return parks.filter(p => fields(p).state === state);
    if (state) words.pop();
    const exact = [], other = [];
    for (const p of parks) {
      const f = fields(p);
      if (state && f.state !== state) continue;
      if (words.every(word => f.text.includes(word))) {
        (f.name === q || f.town === q ? exact : other).push(p);
      }
    }
    return exact.concat(other);
  }
  return {stateOf, abbrOf, matching};
})();
