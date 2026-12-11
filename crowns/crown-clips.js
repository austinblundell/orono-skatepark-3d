// Shared by the session viewer and the public park. Only reviewed entries
// are merged into standings. Pending footage is visible in the owner's inbox.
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
.crown-vote-math code{font:12px/1.4 ui-monospace,Menlo,monospace}`;
    document.head.append(style);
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
    loading = Promise.all([request('', {cache: 'no-store'}), standings]).then(([data, board]) => {
      rules = board?.rules || null;
      const next = JSON.stringify([data.scores, board?.clips]);
      waiting = new Map(data.pending.map(p => [p.spot, p.count]));
      const scores = new Map();
      for (const clip of data.scores) {
        if (!scores.has(clip.spot)) scores.set(clip.spot, []);
        const standing = board?.clips?.[clip.id];
        scores.get(clip.spot).push({clipId: clip.id, skater: clip.skater, trick: clip.trick,
          points: standing ? standing.points : clip.points, created: clip.created,
          provisional: standing ? !standing.rounds : clip.provisional, standing});
      }
      entries = scores;
      unavailable = false;
      if (next !== snapshot) {
        snapshot = next;
        window.dispatchEvent(new Event('orono-clip-scores'));
      }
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
    if (spot.suggested && !spot.issue) {
      section.append('Submit this spot to the shared map to open clip uploads.');
      return section;
    }
    const form = document.createElement('form');
    form.className = 'crown-suggestion-form';
    form.innerHTML = `<label class="crown-clip-picker"><strong>Upload a clip</strong><span>30 sec · ${maxMB} MB max</span>
      <input name="clip" type="file" accept=".mp4,.mov,.m4v,.webm,video/mp4,video/quicktime,video/webm" required></label>
      <div class="crown-clip-fields" hidden><p class="crown-clip-name"></p>
        <label>Trick name<input name="trick" type="text" maxlength="80" required></label>
        <label>Suggested score (pts)<input name="suggestedPoints" type="number" inputmode="numeric" min="0" max="99999999" step="1" required></label>
        <label>Skater name (optional)<input name="skater" type="text" maxlength="40" placeholder="Guest skater"></label>
        <p>Only the reviewer can watch your clip until they publish its score.</p>
        <button type="submit">Submit for review</button></div><p role="status"></p>`;
    section.prepend(form);
    const {clip: fileInput, skater, trick, suggestedPoints} = form.elements;
    if (profiles.active()) skater.value = profiles.active().name;
    const controls = form.querySelectorAll('input, button');
    const fields = form.querySelector('.crown-clip-fields'), label = form.querySelector('strong');
    const send = form.querySelector('button'), status = form.querySelector('[role=status]');
    let ticket, selected;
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
      controls.forEach(control => { control.disabled = true; });
      try {
        if (!ticket || selected !== file) {
          status.textContent = 'Checking clip…';
          if ((await durationOf(file)) > 30.000001) throw Error('Trim the clip to 30 seconds or less.');
          status.textContent = 'Checking upload availability…';
          const reply = await request('/tickets', {method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({spot: spot.id, issue: spot.issue, skater: skater.value.trim(), size: file.size,
              trick: trickName, suggestedPoints: suggestedPoints.valueAsNumber, voter: profiles.active()?.token})});
          ticket = reply.id;
          selected = file;
        }
        status.textContent = 'Uploading clip…';
        const result = await request('/upload/' + ticket, {method: 'PUT', headers: {'Content-Type': 'application/octet-stream'}, body: file});
        status.textContent = 'Clip submitted.';
        section.querySelector('.crown-clip-count').textContent = result.status + '.';
        form.reset(); showFile(); ticket = selected = null;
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
  function showScore(card, entry) {
    card.querySelector('.crown-run-points').textContent = entry.points.toLocaleString('en-US') + ' pts';
    if (entry.provisional && !entry.standing) {
      const note = document.createElement('p');
      note.className = 'crown-score-status';
      note.textContent = 'Provisional score, awaiting votes';
      card.querySelector('.crown-run-head').after(note);
    }
  }
  const pct = value => Math.round(value * 100) + '%';
  const signed = value => (value >= 0 ? '+' : '−') + Math.abs(value).toFixed(1);
  const votesWord = n => n + (n === 1 ? ' vote' : ' votes');
  function voteLink(matchup, text) {
    const link = document.createElement('a');
    link.href = voteURL + '#matchup=' + matchup.id;
    link.textContent = text;
    return link;
  }
  function voteStatus(entry) {
    const s = entry.standing, line = document.createElement('p');
    line.className = 'crown-vote-status';
    const add = (...parts) => line.append(...parts);
    const open = s.matchups || [], m = open.reduce((best, x) => !best || x.needed < best.needed ? x : best, null);
    if (s.status === 'crown') {
      add(s.byDefault ? 'Holds the crown as the first clip here.' : s.alone ? 'Holds the crown as the only clip here.' : 'Holds the crown with the best score here.');
    } else if (s.status === 'ranked') {
      add('Ranked by vote.');
    }
    const sep = line.childNodes.length ? ' ' : '';
    const votesOf = n => n + ' more ' + (n === 1 ? 'vote' : 'votes');
    if (open.length === 1) {
      const against = ' vs ' + m.opponent.trick + (m.opponent.sameSpot ? '' : ' at ' + m.opponent.spot);
      add(sep + 'In a matchup' + against + ': ' + votesOf(m.needed) + ' needed' + (s.rounds ? '.' : ' to score it.') + ' ', voteLink(m, 'Vote'));
    } else if (open.length) {
      add(sep + 'In ' + open.length + ' open matchups; the closest needs ' + votesOf(m.needed) + (s.rounds ? '.' : ' to score it.') + ' ', voteLink(m, 'Vote'));
    } else if (!s.rounds) {
      add((line.childNodes.length ? ' ' : '') + 'Waiting for another clip to be matched against.');
    }
    return line;
  }
  function voteMath(entry) {
    const s = entry.standing, box = document.createElement('details');
    box.className = 'crown-vote-math';
    box.innerHTML = '<summary>How these points were worked out</summary>';
    const para = (...parts) => { const p = document.createElement('p'); p.append(...parts); box.append(p); };
    const code = text => { const c = document.createElement('code'); c.textContent = text; return c; };
    const start = rules?.startPoints ?? 300, seats = rules?.seats ?? 5;
    if (!s.math.length) para('No settled votes yet, so this clip keeps its ' + entry.points.toLocaleString('en-US') + ' points.');
    for (const m of s.math) {
      const step = m.k * (m.votes / seats) * (m.share - m.expected);
      para(new Date(m.closed).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ', vs ' + m.opponent.trick +
        ' by ' + m.opponent.skater + (m.opponent.sameSpot ? '' : ' (' + m.opponent.spot + ')') + ': ' + (m.votesFor > m.votesAgainst ? 'won ' : m.votesFor < m.votesAgainst ? 'lost ' : 'split ') +
        m.votesFor + '–' + m.votesAgainst + ' (' + pct(m.share) + ' of ' + votesWord(m.votes) +
        (m.testVotes ? ', ' + m.testVotes + ' from test profiles' : '') + '). Expected ' + pct(m.expected) + ' (' +
        m.pointsBefore.toLocaleString('en-US') + ' vs ' + m.opponentPoints.toLocaleString('en-US') + ' pts). ',
        code(m.k + ' × ' + m.votes + '/' + seats + ' × (' + pct(m.share) + ' − ' + pct(m.expected) + ') = ' + signed(step)),
        ', rating ' + m.ratingBefore.toFixed(1) + ' → ' + m.ratingAfter.toFixed(1) + ' = ' + m.pointsAfter.toLocaleString('en-US') + ' pts.');
    }
    para('Every clip starts at ' + start + ' points. Points come from a rating: ',
      code('points = 100 × 10^((rating − 200) / 400)'), ', so ' + start + ' points is rating ' + (rules ? rules.startRating.toFixed(1) : '390.8') + '.');
    para('Every clip is matched against other clips on the site, same spot first. A matchup settles at ' + seats + ' votes, or after ' +
      (rules?.hours ?? 48) + ' hours if it has at least one vote. Ratings then move by ',
      code('K × (votes ÷ ' + seats + ') × (vote share − expected share)'),
      '. K is ' + (rules?.kNew ?? 80) + ' for a clip’s first two matchups and ' + (rules?.kSettled ?? 40) +
      ' after. Expected share comes from both clips’ points before the vote: ', code('mine ÷ (mine + theirs)'),
      '. The crown goes to the best-scoring clip at each spot, and a clip alone at its spot keeps the crown whatever it scores.');
    return box;
  }
  function card(entry, rank) {
    const el = document.createElement('article');
    el.className = 'crown-run';
    el.innerHTML = '<div class="crown-run-head"><strong></strong><span class="crown-real">Reviewed</span><span class="crown-run-points"></span></div><video controls playsinline preload="none"></video>';
    const s = entry.standing;
    el.querySelector('strong').textContent = (s ? (s.rank ? '#' + s.rank : 'Unranked') : '#' + rank) + ' ' + entry.skater;
    if (s?.status === 'crown') el.querySelector('.crown-real').textContent = 'Crown';
    showScore(el, entry);

    const player = el.querySelector('video');
    if (entry.trick) {
      const line = document.createElement('p');
      line.className = 'crown-line';
      line.textContent = entry.trick;
      player.before(line);
    }
    if (s) player.before(voteStatus(entry), voteMath(entry));
    player.src = endpoint + '/media/' + entry.clipId;
    player.setAttribute('aria-label', 'Reviewed clip by ' + entry.skater);
    return el;
  }
  return {board, form, card, sync, showScore, newestFirst, standingOrder, profiles, votesEndpoint, voteURL};
})();
