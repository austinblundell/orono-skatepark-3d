// Shared by the session viewer and the public park. Clips go live when they finish uploading
// (owner review is off in the worker); votes settle their scores.
window.MobCrownClips = (() => {
  const endpoint = 'https://orono-crown-submissions.submission-worker.workers.dev/clips';
  const votesEndpoint = endpoint.replace(/\/clips$/, '/votes');
  const voteURL = new URL(/\/(third-lair|crowns-3d)\//.test(location.pathname) ? '../vote.html' : 'vote.html', location.href).href;
  const maxMB = 50;
  let entries = new Map(), waiting = new Map(), snapshot = '[]', loading, checked = 0, unavailable = false, rules = null;
  // A phone's voting profile is its skater name. Test profiles come from the owner's voting page.
  function readStore(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function writeStore(key, value) {
    try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); } catch {}
  }
  const profiles = {
    own: () => readStore('mob-voting-profile', null),
    testers: () => readStore('mob-voting-testers', []),
    active() {
      const own = this.own(), testers = this.testers(), chosen = readStore('mob-voting-active', null);
      return testers.find(t => t.id === chosen) || (own && own.id === chosen ? own : null) || own || null;
    },
    choose(id) { writeStore('mob-voting-active', id); },
    save(profile) { writeStore('mob-voting-profile', profile); writeStore('mob-voting-active', profile.id); },
    addTesters(list) {
      const known = this.testers().filter(t => !list.some(n => n.id === t.id));
      writeStore('mob-voting-testers', [...known, ...list]);
    },
    forgetTesters() { writeStore('mob-voting-testers', null); writeStore('mob-voting-active', this.own()?.id ?? null); }
  };
  if (!document.getElementById('crown-vote-styles')) {
    const style = document.createElement('style');
    style.id = 'crown-vote-styles';
    style.textContent = `.crown-vote-status{margin:6px 0 0;font-size:13px;line-height:1.4}
.crown-vote-status a{color:inherit;font-weight:650;text-underline-offset:2px}
.crown-vote-math{margin:6px 0 0;font-size:12px;line-height:1.45;opacity:.85}
.crown-vote-math summary{cursor:pointer;font-weight:600}.crown-vote-math p{margin:4px 0}
.crown-vote-math code{font:12px/1.4 ui-monospace,Menlo,monospace}
.crown-needs-votes{margin:16px 0 6px;font-size:13px;font-weight:650;letter-spacing:.02em;opacity:.75}
.crown-clip-actions{display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;margin:8px 0 0;font-size:13px;line-height:1.4}
.crown-clip-actions button.crown-clip-link{appearance:none;margin:0;padding:6px 0;border:0;background:none;color:inherit;font:650 13px/1.4 system-ui,sans-serif;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.crown-dialog .crown-clip-actions button.crown-clip-link{color:var(--gold,#f9d375);text-decoration:none}
.crown-clip-actions button:disabled{opacity:.5;cursor:default}`;
    document.head.append(style);
  }
  // Every upload belongs to the phone's own voting profile, so its skater never votes on it.
  // A phone without one gets one made from the skater name it uploads under.
  async function ownProfile(name) {
    if (profiles.own()) return profiles.own();
    try {
      const response = await fetch(votesEndpoint + '/profile', {method: 'POST', credentials: 'omit',
        headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name})});
      if (!response.ok) return null;
      const data = await response.json();
      const own = {...data.voter, token: data.token};
      profiles.save(own);
      return own;
    } catch { return null; }
  }
  // Clips this phone posted, with the key that lets it remove them, and clips it has flagged.
  const mine = () => readStore('mob-my-clips', {});
  const flaggedClips = () => readStore('mob-flagged-clips', []);
  const FLAGS = [['wrong-crown', 'Wrong crown'], ['not-skating', 'Not skating'], ['offensive', 'Offensive'], ['duplicate', 'Duplicate']];
  const flagThanks = 'Thanks. Three flags from different riders take a clip down.';
  // "Remove my clip" on the phone that posted it, "Flag this clip" for everyone else.
  function actions(clipId, {linkClass = 'crown-clip-link', onChanged} = {}) {
    const box = document.createElement('div');
    box.className = 'crown-clip-actions';
    const button = (label, run) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = linkClass; b.textContent = label; b.onclick = run;
      return b;
    };
    const say = text => { const p = document.createElement('span'); p.textContent = text; return p; };
    const post = (path, body) => request(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const done = () => { sync(true).then(() => onChanged?.()); };
    const key = mine()[clipId];
    if (key) {
      const remove = button('Remove my clip', async () => {
        if (!confirm('Remove this clip for everyone? Its score goes with it.')) return;
        remove.disabled = true;
        try {
          await post('/remove', {id: clipId, key});
          const left = mine(); delete left[clipId]; writeStore('mob-my-clips', left);
          box.closest('.crown-run, .clip')?.remove();
          done();
        } catch (error) { remove.disabled = false; box.append(say(error.message)); }
      });
      box.append(remove);
      return box;
    }
    if (flaggedClips().includes(clipId)) { box.append(say(flagThanks)); return box; }
    const open = button('Flag this clip', () => box.replaceChildren(say('What’s wrong? '), ...FLAGS.map(([reason, label]) => button(label, async event => {
      event.currentTarget.disabled = true;
      try {
        const reply = await post('/flag', {id: clipId, reason});
        writeStore('mob-flagged-clips', [...flaggedClips(), clipId].slice(-500));
        box.replaceChildren(say(flagThanks));
        if (reply.status === 'hidden') { box.closest('.crown-run, .clip')?.remove(); done(); }
      } catch (error) { box.replaceChildren(say(error.message), open); }
    })), button('Cancel', () => box.replaceChildren(open))));
    box.append(open);
    return box;
  }
  async function request(path, options) {
    let response;
    try { response = await fetch(endpoint + path, {credentials: 'omit', ...options}); }
    catch { throw Error('Could not reach the clip queue. Check your connection and try again.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.message || 'The clip queue is busy. Try again later.');
    return data;
  }
  function sync(force = false) {
    if (loading) return force ? loading.then(() => sync(true)) : loading;
    if (!force && (location.protocol === 'file:' || Date.now() - checked < 20000)) return;
    checked = Date.now();
    const standings = fetch(votesEndpoint + '/board', {credentials: 'omit', cache: 'no-store'})
      .then(response => response.ok ? response.json() : null).catch(() => null);
    loading = Promise.all([request('', {cache: 'no-store'}), standings]).then(([data, reply]) => {
      // Standings from an older vote service have no score threshold and are ignored.
      const board = reply?.rules?.scoredAt ? reply : null;
      rules = board?.rules || null;
      const next = JSON.stringify([data.scores, board?.clips]);
      waiting = new Map(data.pending.map(p => [p.spot, p.count]));
      const scores = new Map();
      for (const clip of data.scores) {
        if (!scores.has(clip.spot)) scores.set(clip.spot, []);
        const standing = board?.clips?.[clip.id];
        // A clip has no score until it has enough votes.
        scores.get(clip.spot).push({clipId: clip.id, skater: clip.skater, trick: clip.trick,
          points: standing ? standing.points : clip.points, created: clip.created,
          provisional: standing ? !standing.scored : clip.provisional, standing});
      }
      entries = scores;
      unavailable = false;
      if (next !== snapshot) {
        snapshot = next;
        window.dispatchEvent(new CustomEvent('orono-clip-scores', {detail: data.scores}));
      }
      return data.scores;
    }).catch(() => { unavailable = true; }).finally(() => {
      loading = null;
      document.querySelectorAll('.crown-clip-box').forEach(update);
    });
    return loading;
  }
  function newestFirst(a, b) {
    return (b.created ?? 0) - (a.created ?? 0) || (a.clipId || '').localeCompare(b.clipId || '');
  }
  // Ranked clips first (the crown holder, then by points), then clips still waiting on votes, newest first.
  function standingOrder(a, b) {
    const ra = a.standing?.rank, rb = b.standing?.rank;
    if (ra && rb) return ra - rb;
    if (ra || rb) return ra ? -1 : 1;
    return newestFirst(a, b);
  }
  function board(spot, original) {
    const clips = entries.get(spot.id);
    if (!clips?.length) return original;
    return {...original, entries: [...(original?.entries || []), ...clips].sort(standingOrder)};
  }
  function update(section) {
    const ids = [section.dataset.spot, ...(section.dataset.previousSpots || '').split(' ').filter(Boolean)];
    const count = ids.reduce((sum, id) => sum + (waiting.get(id) || 0), 0);
    section.querySelector('.crown-clip-count').textContent = count ? 'Score pending review · ' + count + (count === 1 ? ' clip' : ' clips')
      : unavailable ? 'Community scores are unavailable.' : '';
  }
  function durationOf(file) {
    return new Promise(resolve => {
      const video = document.createElement('video'), url = URL.createObjectURL(file);
      const finish = duration => {
        clearTimeout(timer);
        video.onloadedmetadata = video.onerror = null;
        video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url);
        resolve(duration);
      };
      // Some browsers cannot preview a phone codec. The service still checks
      // the actual samples before it will accept the file.
      const timer = setTimeout(() => finish(null), 4000);
      video.preload = 'metadata';
      video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? video.duration : null);
      video.onerror = () => finish(null);
      video.src = url;
    });
  }
  function form(spot) {
    const section = document.createElement('section');
    section.className = 'crown-clip-box';
    section.dataset.spot = spot.id;
    if (spot.previousIds?.length) section.dataset.previousSpots = spot.previousIds.join(' ');
    section.innerHTML = '<p class="crown-clip-count" aria-live="polite"></p>';
    if (spot.suggested && !spot.issue && !spot.rider) {
      section.append('Submit this spot to the shared map to open clip uploads.');
      return section;
    }
    const form = document.createElement('form');
    form.className = 'crown-suggestion-form';
    form.innerHTML = `<label class="crown-clip-picker"><strong>Upload a clip</strong><span>30 sec · ${maxMB} MB max</span>
      <input name="clip" type="file" accept=".mp4,.mov,.m4v,.webm,video/mp4,video/quicktime,video/webm" required></label>
      <div class="crown-clip-fields" hidden><p class="crown-clip-name"></p>
        <label>Trick name<input name="trick" type="text" maxlength="80" required></label>
        <label>Skater name<input name="skater" type="text" maxlength="40" autocomplete="nickname" required></label>
        <p>Votes set its score.</p>
        <button type="submit">Post clip</button></div><p role="status"></p>`;
    section.prepend(form);
    const {clip: fileInput, skater, trick} = form.elements;
    if (profiles.active()) skater.value = profiles.active().name;
    const controls = form.querySelectorAll('input, button');
    const fields = form.querySelector('.crown-clip-fields'), label = form.querySelector('strong');
    const send = form.querySelector('button'), status = form.querySelector('[role=status]');
    let ticket, selected, ticketKey;
    function showFile() {
      const file = fileInput.files[0];
      fields.hidden = !file;
      label.textContent = file ? 'Change clip' : 'Upload a clip';
      form.querySelector('.crown-clip-name').textContent = file?.name || '';
    }
    const sizeError = `Choose a video up to ${maxMB} MB.`;
    fileInput.onchange = () => {
      ticket = null;
      status.textContent = '';
      const file = fileInput.files[0];
      if (file && (!file.size || file.size > maxMB * 1_000_000)) {
        fileInput.value = '';
        status.textContent = sizeError;
      }
      showFile();
      if (fileInput.files.length && location.protocol === 'file:') sync(true);
    };
    fields.oninput = () => { ticket = null; status.textContent = ''; };
    form.onsubmit = async event => {
      event.preventDefault();
      const file = fileInput.files[0];
      if (!file || send.disabled) return;
      const trickName = trick.value.trim();
      if (!trickName) {
        status.textContent = 'Enter a trick name.';
        trick.focus();
        return;
      }
      const skaterName = skater.value.trim();
      if (!skaterName) {
        status.textContent = 'Enter your skater name.';
        skater.focus();
        return;
      }
      controls.forEach(control => { control.disabled = true; });
      try {
        if (!ticket || selected !== file) {
          status.textContent = 'Checking clip…';
          if ((await durationOf(file)) > 30.000001) throw Error('Trim the clip to 30 seconds or less.');
          status.textContent = 'Checking upload availability…';
          const reply = await request('/tickets', {method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({spot: spot.id, issue: spot.issue, place: spot.place, skater: skaterName, size: file.size,
              trick: trickName, voter: (await ownProfile(skaterName))?.token})});
          ticket = reply.id;
          ticketKey = reply.removeKey;
          selected = file;
        }
        status.textContent = 'Uploading clip…';
        const result = await request('/upload/' + ticket, {method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: file});
        status.textContent = 'Clip posted.';
        if (ticketKey) writeStore('mob-my-clips', {...mine(), [ticket]: ticketKey});
        section.querySelector('.crown-clip-count').textContent = result.status + '.';
        form.reset(); showFile(); ticket = selected = ticketKey = null;
        if (profiles.active()) skater.value = profiles.active().name;
        await sync(true);
      } catch (error) {
        status.textContent = error.message;
        // A dropped success response can be recovered with the same ticket.
        if (!error.message.startsWith('Could not reach')) ticket = null;
      } finally { controls.forEach(control => { control.disabled = false; }); }
    };
    update(section);
    return section;
  }
  // A score still settling wears a ~, a settled one is a plain number.
  const pointsText = entry => entry?.points == null ? 'Unscored'
    : (entry.standing?.scored && !entry.standing.settled ? '~' : '') + entry.points.toLocaleString('en-US') + ' pts';
  // Clips without a score sit under a "Needs votes" heading below the ranked ones.
  function needsVotes(entries, i) {
    if (entries.findIndex(entry => entry.standing && !entry.standing.rank) !== i) return null;
    const head = document.createElement('h4');
    head.className = 'crown-needs-votes';
    head.textContent = 'Needs votes';
    return head;
  }
  function showScore(card, entry) {
    card.querySelector('.crown-run-points').textContent = pointsText(entry);
    if (entry.provisional && !entry.standing) {
      const note = document.createElement('p');
      note.className = 'crown-score-status';
      note.textContent = 'Provisional score, awaiting votes';
      card.querySelector('.crown-run-head').after(note);
    }
  }
  const pct = value => Math.round(value * 100) + '%';
  const fmt = value => value.toLocaleString('en-US');
  const votesWord = n => fmt(n) + (n === 1 ? ' vote' : ' votes');
  const more = n => fmt(n) + ' more ' + (n === 1 ? 'vote' : 'votes');
  function voteStatus(entry) {
    const s = entry.standing, line = document.createElement('p');
    line.className = 'crown-vote-status';
    if (s.waiting) line.textContent = 'Waiting for another clip to vote against';
    else if (!s.scored) line.textContent = more(s.needed) + ' needed';
    else line.textContent = 'Still settling · ' + more(s.toSettle);
    return line;
  }
  function voteMath(entry) {
    const s = entry.standing, box = document.createElement('details');
    box.className = 'crown-vote-math';
    box.innerHTML = '<summary></summary>';
    box.querySelector('summary').textContent = s.scored ? 'How these points were worked out' : 'How this clip gets a score';
    const para = (...parts) => { const p = document.createElement('p'); p.append(...parts); box.append(p); };
    const code = text => { const c = document.createElement('code'); c.textContent = text; return c; };
    const scoredAt = rules?.scoredAt ?? 15, settledAt = rules?.settledAt ?? 30;
    if (s.scored) para(fmt(s.points) + ' pts from ' + votesWord(s.votes) + '. Likely range ' + fmt(s.low) + '–' + fmt(s.high) +
      ' pts: with many more votes, the score lands in this range 8 times in 10.');
    else para(votesWord(s.votes) + ' so far. The score shows at ' + scoredAt + ' votes.');
    const start = s.start;
    para(start.from === 'reviewer' ? 'Starts from the reviewer’s score, ' + fmt(start.points) + ' pts.'
      : start.from === 'trick' ? 'Starts from ' + fmt(start.points) + ' pts, the average of ' + start.clips + ' other ' + start.trick +
        (start.clips === 1 ? ' clip' : ' clips') + ', pulled toward the site average.'
      : 'Starts from ' + fmt(start.points) + ' pts, the site average, since no other clip has this trick yet.');
    for (const p of s.pairs) {
      const o = p.opponent;
      para('vs ' + (o.trick || 'unnamed trick') + ' by ' + o.skater + (o.sameSpot ? '' : ' (' + o.spot + ')') + ': ' +
        (p.votesFor > p.votesAgainst ? 'won ' : p.votesFor < p.votesAgainst ? 'lost ' : 'split ') + p.votesFor + '–' + p.votesAgainst +
        (p.testVotes ? ' (' + p.testVotes + ' from test profiles)' : '') +
        (p.expected == null ? '.' : '. At ' + fmt(s.points) + ' vs ' + fmt(o.points) + ' pts, it’s expected to win ' + pct(p.expected) + ' of votes.'));
    }
    para('Chance A beats B = ', code('A² ÷ (A² + B²)'), ' with each clip’s points, so twice the points wins 4 votes in 5. Every vote counts right away: one fit of all ' +
      votesWord(rules?.votes ?? 0) + ' on the site finds the points that best explain every result, starting each clip from its trick’s average. ' +
      'A score shows at ' + scoredAt + ' votes and settles at ' + settledAt + '. No one casts more than ' + (rules?.votesPerClipEach ?? 5) +
      ' votes on any one clip, so every score comes from at least 3 people. 300 pts is the site average.');
    para('The crown goes to the best scored clip at each spot. A clip alone at its spot keeps the crown.');
    return box;
  }
  function card(entry, rank) {
    const el = document.createElement('article');
    el.className = 'crown-run';
    el.innerHTML = '<div class="crown-run-head"><strong></strong><span class="crown-real">Real clip</span><span class="crown-run-points"></span></div><video controls playsinline preload="none"></video>';
    const s = entry.standing;
    el.querySelector('strong').textContent = (s ? (s.rank ? '#' + s.rank + ' ' : '') : '#' + rank + ' ') + entry.skater;
    if (s?.status === 'crown') el.querySelector('.crown-real').textContent = 'Crown';
    showScore(el, entry);

    const player = el.querySelector('video');
    if (entry.trick) {
      const line = document.createElement('p');
      line.className = 'crown-line';
      line.textContent = entry.trick;
      player.before(line);
    }
    if (s) player.before(...(s.settled ? [] : [voteStatus(entry)]), voteMath(entry));
    player.src = endpoint + '/media/' + entry.clipId;
    player.setAttribute('aria-label', 'Clip by ' + entry.skater);
    if (entry.clipId) player.after(actions(entry.clipId));
    return el;
  }
  return {board, form, card, actions, sync, showScore, pointsText, needsVotes, newestFirst, standingOrder, profiles, votesEndpoint, voteURL};
})();
