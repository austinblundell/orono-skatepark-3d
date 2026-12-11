// Owner-only view of every clip's score, every matchup's votes, test profiles and a reset.
export const votingPage = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Crown voting</title><style>
:root{color-scheme:dark}body{margin:0;background:#191b16;color:#f2f0e8;font:15px/1.5 system-ui,sans-serif}
main{max-width:860px;margin:auto;padding:1.2rem 1rem 3rem}h1{margin:.2rem 0 1rem;font-size:1.4rem}h2{font-size:1.05rem;margin:1.6rem 0 .5rem}
section.tools{display:grid;gap:.6rem;padding:.9rem;border:1px solid #50554a;border-radius:.5rem}
.row{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center}
button,input{font:inherit;padding:.45rem .7rem;border:1px solid #85897b;border-radius:.35rem;background:#2a2d25;color:inherit}button{cursor:pointer}
button.primary{background:#f6cd64;color:#211c10;border-color:#f6cd64}button.danger{border-color:#e68b74;color:#ffc1ae}
input[type=number]{width:4.5rem}#link{width:100%;box-sizing:border-box;font:13px ui-monospace,Menlo,monospace}
article{border-top:1px solid #50554a;padding:.7rem 0}article h3{margin:0;font-size:1rem}small,.muted{color:#b9bdb0}
ol{margin:.3rem 0 .3rem 1.2rem;padding:0}code{font:13px ui-monospace,Menlo,monospace;color:#f6cd64}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:.35rem .4rem;border-top:1px solid #50554a;vertical-align:top}
th{color:#b9bdb0;font-weight:600}td.num{text-align:right;white-space:nowrap}
.tag{display:inline-block;font-size:12px;padding:0 .45rem;border-radius:99px;background:#3a3e33;margin-left:.3rem}
#status{color:#f6cd64;min-height:1.5em}a{color:#f6cd64}
</style><main><h1>Crown voting</h1><p class="muted">Only you can see this page. It shows every clip’s current estimate, even before the public board shows a score.
<a href="/review">Back to clip review</a></p>
<section class="tools"><strong>Test profiles</strong>
<p class="muted" style="margin:0">Makes profiles you can switch between on the public vote page. Their votes count like real votes and are marked “test” in the math.</p>
<div class="row"><input id="count" type="number" min="1" max="8" value="5" aria-label="Number of test profiles"><button class="primary" id="make">Make test profiles</button></div>
<div id="made" hidden><p style="margin:0">Open this link on your phone. It adds the profiles to that phone only, so don’t share it.</p>
<input id="link" readonly><div class="row"><button id="copy">Copy link</button><a id="open" target="_blank" rel="noopener">Open vote page</a></div></div>
<strong style="margin-top:.6rem">Reset</strong>
<p class="muted" style="margin:0">Deletes every vote and matchup, so every published clip goes back to Unscored. Profiles and the scores you typed on the review page stay.</p>
<div class="row"><button class="danger" id="reset">Reset all votes</button></div></section>
<p id="status" role="status"></p><h2>Scores</h2><p class="muted" id="rules"></p><div id="scores"></div>
<h2>Matchups with votes</h2><div id="matchups"></div><h2>Voting profiles</h2><div id="voters"></div></main>
<script src="/review/voting.js"></script></html>`;

export const votingScript = `(() => {
  const $ = id => document.getElementById(id);
  const pts = n => n.toLocaleString() + ' pts';
  async function request(path, body) {
    const response = await fetch('/review/voting/' + path, body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {});
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.message || 'Request failed.');
    return data;
  }
  function item(text) { const li = document.createElement('li'); li.textContent = text; return li; }
  function startText(start) {
    if (start.from === 'reviewer') return 'your score, ' + pts(start.points);
    if (start.from === 'trick') return pts(start.points) + ' from ' + start.clips + ' other ' + start.trick;
    return pts(start.points) + ', site average';
  }
  async function load() {
    const data = await request('list');
    const r = data.rules;
    $('rules').textContent = 'A clip shows a score on the public board at ' + r.scoredAt + ' votes and settles at ' + r.settledAt +
      '. No one casts more than ' + r.votesPerClipEach + ' votes on any one clip. Range = likely range, 8 in 10. Start = where the clip began before its own votes.';
    const scores = $('scores');
    scores.replaceChildren();
    if (!data.clips.length) scores.textContent = 'No published clips yet.';
    else {
      const table = document.createElement('table');
      table.innerHTML = '<thead><tr><th>Clip</th><th>Votes</th><th>Score</th><th>Range</th><th>Start</th></tr></thead><tbody></tbody>';
      for (const c of [...data.clips].sort((x, y) => y.points - x.points)) {
        const row = document.createElement('tr');
        for (const [text, num] of [[(c.trick || 'Unnamed trick') + ' · ' + c.skater + ' · ' + c.spot + ' · ' + c.park.split(' · ')[0], false],
            [String(c.votes), true], [(c.votes < r.scoredAt ? '(unscored) ' : '') + pts(c.points), true],
            [c.votes < r.scoredAt ? '' : c.low.toLocaleString() + '–' + c.high.toLocaleString(), true], [startText(c.start), false]]) {
          const cell = document.createElement('td');
          cell.textContent = text;
          if (num) cell.className = 'num';
          row.append(cell);
        }
        table.tBodies[0].append(row);
      }
      scores.append(table);
    }
    const list = $('matchups');
    list.replaceChildren();
    if (!data.matchups.length) list.textContent = 'No votes yet. Voting opens once two clips are published.';
    for (const m of data.matchups) {
      const el = document.createElement('article');
      const side = k => (m[k + 'TrickNow'] || m[k + 'Trick'] || 'removed clip') + ' · ' + (m[k + 'SkaterNow'] || m[k + 'Skater'] || '') +
        ' · ' + (m[k + 'SpotNow'] || m[k + 'Spot'] || '');
      const a = m.ballots.filter(b => b.pick === 'a').length, b = m.ballots.length - a;
      el.innerHTML = '<h3></h3><small></small><ol></ol>';
      el.querySelector('h3').textContent = 'Matchup ' + m.id + ' · A ' + a + ' – B ' + b;
      el.querySelector('small').textContent = 'A: ' + side('a') + ' — B: ' + side('b');
      const ballots = el.querySelector('ol');
      for (const v of m.ballots) ballots.append(item((v.name || 'deleted profile') + (v.tester ? ' (test)' : '') + ' → ' + v.pick.toUpperCase() + ' · ' + new Date(v.created).toLocaleString()));
      list.append(el);
    }
    const voters = $('voters');
    voters.replaceChildren();
    const ol = document.createElement('ol');
    for (const v of data.voters) {
      const li = item(v.name + ' · ' + v.ballots + (v.ballots === 1 ? ' vote' : ' votes') + ' · joined ' + new Date(v.created).toLocaleDateString());
      if (v.tester) { const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = 'test'; li.append(tag); }
      ol.append(li);
    }
    voters.append(data.voters.length ? ol : 'No profiles yet.');
  }
  $('make').onclick = async () => {
    $('status').textContent = '';
    try {
      const data = await request('testers', {count: $('count').valueAsNumber});
      $('made').hidden = false; $('link').value = data.link; $('open').href = data.link;
      $('status').textContent = 'Made ' + data.testers.map(t => t.name).join(', ') + '.';
      await load();
    } catch (error) { $('status').textContent = error.message; }
  };
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('link').value); $('status').textContent = 'Link copied.'; }
    catch { $('link').select(); $('status').textContent = 'Select the link and copy it.'; }
  };
  $('reset').onclick = async () => {
    if (!confirm('Delete every vote and matchup so every clip goes back to Unscored?')) return;
    try { await request('reset', {confirm: 'reset'}); $('status').textContent = 'All votes reset.'; await load(); }
    catch (error) { $('status').textContent = error.message; }
  };
  load().catch(error => { $('status').textContent = error.message; });
})();`;
