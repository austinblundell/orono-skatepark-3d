export const votingScript = String.raw`(() => {
  const $ = id => document.getElementById(id);
  const viewer = $('viewer'), detail = $('detail'), results = $('results'), search = $('search');
  const pageSize = 12;
  let data, votes, clips, profiles, view = 'votes', selected = null, clipId = null, limit = pageSize;
  const number = n => n.toLocaleString();
  const count = (n, unit) => number(n) + ' ' + unit + (n === 1 ? '' : 's');
  const points = n => number(n) + ' pts';
  const date = t => new Date(t).toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'});
  const clock = new Intl.DateTimeFormat(undefined, {hour:'numeric', minute:'2-digit'});
  const videoURL = id => '/review/media/' + encodeURIComponent(id);
  const title = c => c.trick || 'Unnamed trick';
  const place = c => [c.spot, c.park?.split(' · ')[0]].filter(Boolean).join(' · ');
  const other = key => key === 'a' ? 'b' : 'a';
  const picks = (m, key) => m.ballots.filter(b => b.pick === key).length;

  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function button(cls, label, action) {
    const el = node('button', cls);
    el.setAttribute('aria-label', label);
    el.onclick = action;
    return el;
  }
  function icon(path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const line = document.createElementNS(svg.namespaceURI, 'path');
    line.setAttribute('d', path);
    svg.append(line);
    return svg;
  }
  function timestamp(t, full = false) {
    const text = new Date(t).toLocaleString();
    const el = node('time', '', full ? text : clock.format(t));
    el.dateTime = new Date(t).toISOString();
    el.title = text;
    return el;
  }
  function mark(label) {
    const el = node('span', 'choice');
    el.append(icon('m5 12 4.5 4.5L19 7'), label);
    return el;
  }
  function meter(n, max) {
    const el = node('span', 'meter'), bar = node('i');
    bar.style.width = Math.min(100, n * 100 / max) + '%';
    el.setAttribute('aria-hidden','true');
    el.append(bar);
    return el;
  }

  function index(report) {
    data = report;
    clips = new Map(data.clips.map(c => [c.id, c]));
    // Names aren't unique. Number only duplicates, in join order, and always filter by profile ID.
    const totals = new Map(), seen = new Map();
    for (const v of data.voters) totals.set(v.name, (totals.get(v.name) || 0) + 1);
    profiles = new Map();
    for (const v of data.voters.slice().reverse()) {
      const n = (seen.get(v.name) || 0) + 1;
      seen.set(v.name, n);
      v.label = v.name + (totals.get(v.name) > 1 ? ' #' + n : '') + (v.tester ? ' (test)' : '');
      v.tone = 'tone' + profiles.size % 5;
      profiles.set(v.id, v);
    }
    votes = [];
    for (const m of data.matchups) {
      for (const key of ['a','b']) {
        m[key + 'Clip'] = clips.get(m[key]) || {
          trick: m[key + 'TrickNow'] || m[key + 'Trick'] || 'Removed clip',
          skater: m[key + 'SkaterNow'] || m[key + 'Skater'], spot: m[key + 'SpotNow'] || m[key + 'Spot']
        };
      }
      for (const ballot of m.ballots) votes.push({m, ballot});
    }
    votes.sort((a, b) => b.ballot.created - a.ballot.created);
    if (!profiles.has(selected)) selected = null;
    if (!clips.has(clipId)) clipId = null;
    $('vote-count').textContent = number(votes.length);
    $('matchup-count').textContent = number(data.matchups.length);
    $('clip-count').textContent = number(clips.size);
    $('rules').textContent = 'Scores go public at ' + data.rules.scoredAt + ' votes and settle at ' + data.rules.settledAt + '.';
    renderProfiles();
  }

  function avatar(v) {
    const el = node('span', 'initial ' + (v?.tone || ''));
    el.setAttribute('aria-hidden','true');
    el.textContent = v ? v.name.trim().split(/\s+/).slice(0, 2).map(s => Array.from(s)[0]).join('').toUpperCase() : '?';
    return el;
  }
  function selectVoter(id) {
    if (viewer.open) viewer.close();
    changeView('votes',id);
    const active = $('voters').querySelector('[aria-pressed=true]');
    if (active) active.scrollIntoView({block:'nearest', inline:'nearest'});
  }
  function profileButton(v) {
    const id = v?.id || null, name = v?.label || 'All voters', n = v ? v.ballots : votes.length;
    const el = button('person', name + ', ' + count(n, 'vote'), () => selectVoter(id));
    el.dataset.id = id || '';
    const badge = avatar(v);
    if (!v) {
      badge.classList.add('all');
      badge.replaceChildren(icon('M2 20v-2c0-3 2.5-5 6-5s6 2 6 5v2M8 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7M16 4a3 3 0 0 1 0 6m1 3q5 1 5 6'));
    }
    el.append(badge, node('span', 'name', name), node('span', 'count', number(n)));
    return el;
  }
  function renderProfiles() {
    const list = [...profiles.values()].sort((a,b) => b.ballots - a.ballots || b.created - a.created);
    const active = list.filter(v => v.ballots), inactive = list.filter(v => !v.ballots);
    $('active-count').textContent = number(active.length) + ' active';
    $('profiles').replaceChildren(profileButton(null), ...active.map(profileButton));
    $('inactive').hidden = !inactive.length;
    $('inactive').querySelector('summary').textContent = 'No votes (' + number(inactive.length) + ')';
    $('inactive').querySelector('div').replaceChildren(...inactive.map(profileButton));
    if (inactive.some(v => v.id === selected)) $('inactive').open = true;
  }
  function voterLink(ballot, withAvatar) {
    const v = profiles.get(ballot.voter);
    if (!v) return node('b', '', ballot.name || 'Deleted profile');
    const el = button('named', 'See votes from ' + v.label, () => selectVoter(v.id));
    if (withAvatar) el.append(avatar(v));
    el.append(node('b', '', v.label));
    return el;
  }

  // Several votes can feature the same clip. Decode one small still per visible clip,
  // then release the video instead of keeping dozens of players alive on a phone.
  const frames = new Map();
  function frameFor(id) {
    if (frames.has(id)) return frames.get(id);
    const preview = new Promise(resolve => {
      const video = node('video');
      video.playsInline = video.muted = true;
      video.preload = 'metadata';
      const timeout = setTimeout(() => finish(null), 15000);
      function finish(frame) {
        clearTimeout(timeout);
        video.onerror = video.onseeked = video.onloadedmetadata = null;
        video.removeAttribute('src');
        video.load();
        if (!frame) frames.delete(id);
        resolve(frame);
      }
      video.onerror = () => finish(null);
      video.onloadedmetadata = () => {
        if (Number.isFinite(video.duration)) video.currentTime = video.duration * 0.45;
      };
      video.onseeked = () => {
        const canvas = node('canvas');
        const scale = 360 / Math.max(video.videoWidth,video.videoHeight);
        canvas.width = Math.round(scale * video.videoWidth);
        canvas.height = Math.round(scale * video.videoHeight);
        const ctx = canvas.getContext('2d');
        if (!ctx || !canvas.width || !canvas.height) return finish(null);
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        finish(canvas);
      };
      video.src = videoURL(id);
    });
    if (frames.size >= 64) frames.delete(frames.keys().next().value);
    frames.set(id,preview);
    return preview;
  }
  const previews = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      previews.unobserve(target);
      frameFor(target.dataset.id).then(frame => {
        if (!frame || !target.isConnected) return;
        const copy = frame.cloneNode();
        const ctx = copy.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(frame,0,0);
        target.prepend(copy);
      });
    }
  }, {rootMargin:'140px'});
  function preview(c, play) {
    if (!c.id) return node('span', 'preview unavailable', 'No video');
    const el = button('preview', 'Play ' + title(c) + ' · ' + (c.skater || '') + ' · ' + place(c), play);
    const playIcon = node('span','play');
    el.dataset.id = c.id;
    previews.observe(el);
    playIcon.append(icon('M6 3v18l15-9Z'));
    el.append(playIcon);
    return el;
  }
  function caption(c, full = false) {
    const text = node('div','caption');
    text.append(node('span','trick', title(c)));
    const location = full ? [c.spot, c.park].filter(Boolean).join(' · ') : c.spot;
    text.append(node('small','',[c.skater, location].filter(Boolean).join(' · ')));
    return text;
  }
  function tally(m, key) {
    const n = picks(m,key);
    const el = node('div', 'tally' + (n > m.ballots.length / 2 ? ' lead' : ''));
    el.append(count(n,'vote'), meter(n, m.ballots.length));
    return el;
  }
  function openButton(label, action) {
    const el = button('open', label, action);
    el.append(icon('m9 5 7 7-7 7'));
    return el;
  }
  function entry(m, ballot) {
    const el = node('article','entry'), heading = node('div','meta'), pair = node('div','duel');
    const name = 'Matchup ' + m.id, first = ballot?.pick || 'a';
    if (ballot) heading.append(voterLink(ballot,true));
    else heading.append(node('b','',name), node('small','', '· ' + count(m.ballots.length,'vote')));
    heading.append(timestamp(ballot?.created || m.latest), openButton('View ' + name, () => showPair(m, ballot)));
    for (const key of [first,other(first)]) {
      const clip = m[key + 'Clip'], side = node('div','clip'), text = caption(clip);
      if (ballot && key === first) text.prepend(mark('Picked'));
      if (!ballot) text.append(tally(m,key));
      side.append(preview(clip, () => showPair(m, ballot, key)), text);
      if (key !== first) pair.append(node('span','versus',ballot ? 'over' : 'vs'));
      pair.append(side);
    }
    el.append(heading,pair);
    return el;
  }
  function scoreRow(c) {
    const row = node('article','score'), clip = node('div','clip');
    const {scoredAt, settledAt} = data.rules;
    const published = c.votes >= scoredAt, settled = c.votes >= settledAt;
    const progress = node('div','value progress'), score = node('div','value points');
    clip.append(preview(c, () => showClip(c,true)), caption(c,true));
    progress.append(node('span','',count(c.votes,'vote')), meter(c.votes, published ? settledAt : scoredAt));
    score.append(node('b','',points(c.points)), node('small', settled ? 'lead' : '', settled ? 'Settled' : published ? 'Public' : 'Estimate'));
    row.append(clip,progress,score,openButton('View score for ' + title(c), () => showClip(c)));
    return row;
  }

  function changeView(next, voter = null, clip = null) {
    selected = voter;
    clipId = clip;
    search.value = '';
    view = next;
    for (const tab of document.querySelectorAll('nav button')) tab.setAttribute('aria-pressed', tab.dataset.view === view);
    search.placeholder = 'Search ' + view;
    search.setAttribute('aria-label', search.placeholder);
    $('workspace').classList.toggle('with-voters', view === 'votes');
    $('voters').hidden = view !== 'votes';
    $('clip-tools').hidden = view !== 'clips';
    render();
  }
  function render(extend = false) {
    if (!extend) {
      previews.disconnect();
      results.replaceChildren();
      limit = pageSize;
    }
    const voter = profiles.get(selected), info = $('profile-info');
    for (const b of $('voters').querySelectorAll('.person')) b.setAttribute('aria-pressed', b.dataset.id === (selected || ''));
    info.hidden = !voter;
    if (voter) info.replaceChildren(node('b','',voter.label), ' · ' + count(voter.ballots,'vote') + ' · Joined ' + date(voter.created));
    $('clip-filter').hidden = !clipId;
    if (clipId) $('clip-filter').querySelector('b').textContent = 'Votes on ' + title(clips.get(clipId)) + ' · ' + clips.get(clipId).spot;
    const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = parts => {
      const text = parts.join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    };
    const fields = c => [c.trick,c.skater,c.spot,c.park];
    const pairFields = m => ['#' + m.id, ...fields(m.aClip), ...fields(m.bClip)];
    const name = b => profiles.get(b.voter)?.label || b.name;
    let rows;
    if (view === 'clips') {
      const sort = $('sort').value;
      rows = data.clips.filter(c => matches(fields(c))).sort((a,b) =>
        sort === 'points' ? b.points - a.points : sort === 'fewest' ? a.votes - b.votes : b.votes - a.votes);
    } else if (view === 'matchups') {
      rows = data.matchups.filter(m => !terms.length || matches([...pairFields(m),...m.ballots.map(name)]));
    } else {
      rows = votes.filter(({m,ballot}) => (!selected || ballot.voter === selected) && (!clipId || m.a === clipId || m.b === clipId) &&
        (!terms.length || matches([...pairFields(m),name(ballot)])));
    }
    const from = extend ? limit : 0;
    if (extend) limit += pageSize;
    const more = $('more');
    more.hidden = rows.length <= limit;
    more.textContent = 'Show more ' + view + ' (' + number(rows.length - Math.min(rows.length, limit)) + ' left)';
    if (!rows.length) {
      const message = terms.length ? 'No matching ' + view + '.' : view === 'clips' ? 'No published clips yet.' :
        voter ? voter.label + ' hasn’t voted yet.' : 'No votes yet.';
      const empty = node('p','block empty',message);
      if (terms.length) {
        const clear = button('link','Clear search', () => { search.value = ''; render(); search.focus(); });
        clear.textContent = 'Clear search';
        empty.append(clear);
      }
      results.append(empty);
      return;
    }
    let group = results.lastElementChild;
    for (const row of rows.slice(from,limit)) {
      const day = view === 'clips' ? '' : date(row.ballot?.created ?? row.latest);
      if (!group || group.dataset.day !== day) {
        if (day) {
          const label = node('div','date');
          label.append(node('h2','', day === date(Date.now()) ? 'Today' : day));
          if (day === date(Date.now())) label.append(node('small','',day));
          results.append(label);
        }
        group = node('div','block');
        group.dataset.day = day;
        results.append(group);
      }
      group.append(view === 'clips' ? scoreRow(row) : view === 'votes' ? entry(row.m,row.ballot) : entry(row));
    }
  }

  function player(c) {
    const wrap = node('div','player');
    if (c.id) {
      const video = node('video'), message = node('p','retry');
      video.controls = video.playsInline = video.loop = true;
      video.preload = 'metadata';
      video.setAttribute('aria-label', title(c) + ' · ' + (c.skater || '') + ' · ' + place(c));
      video.src = videoURL(c.id);
      video.onplay = () => {
        for (const v of detail.querySelectorAll('video')) if (v !== video) v.pause();
      };
      message.hidden = true;
      video.onerror = () => { message.hidden = false; };
      video.onloadeddata = () => { message.hidden = true; };
      const retry = button('link','Retry video', () => { message.hidden = true; video.load(); video.play().catch(() => {}); });
      retry.textContent = 'Retry';
      message.append('Video unavailable.',retry);
      wrap.append(video,message);
    } else wrap.append(node('p','empty','Video unavailable'));
    wrap.append(caption(c,true));
    return wrap;
  }
  function openViewer(label, play) {
    $('title').textContent = label;
    viewer.showModal();
    viewer.scrollTop = 0;
    play?.querySelector('video')?.play().catch(() => {}); // Native controls remain available if playback needs another tap.
  }
  function showPair(m, selectedVote, playKey) {
    detail.replaceChildren();
    const pair = node('div','compare');
    // Present the selected trick first, regardless of the randomized A/B order the voter saw.
    const first = selectedVote?.pick || 'a';
    // Repeated tricks can even share the same skater and spot. Give those videos distinct labels.
    const prefix = key => title(m.aClip) === title(m.bClip) ? key.toUpperCase() + ' · ' : '';
    let play;
    for (const key of [first,other(first)]) {
      const side = player(m[key + 'Clip']);
      side.querySelector('.trick').prepend(prefix(key));
      if (selectedVote) side.prepend(key === first ? mark('Picked') : node('small','','Other clip'));
      side.append(tally(m,key));
      pair.append(side);
      if (key === playKey) play = side;
    }
    detail.append(pair,node('h3','',count(m.ballots.length,'vote')));
    for (const b of m.ballots.slice().reverse()) {
      const row = node('div','audit' + (b === selectedVote ? ' selected' : ''));
      const who = node('div','who'), choice = m[b.pick + 'Clip'];
      who.append(voterLink(b,false),'picked ',node('b','',prefix(b.pick) + title(choice)));
      row.append(avatar(profiles.get(b.voter)),who,timestamp(b.created,true));
      detail.append(row);
    }
    if (!m.aClip.id || !m.bClip.id) detail.append(node('p','notes','This matchup no longer counts toward scores because a clip is unavailable.'));
    openViewer('Matchup ' + m.id,play);
  }
  function showClip(c, play = false) {
    const {scoredAt,settledAt,votesPerClipEach} = data.rules;
    const start = c.start, published = c.votes >= scoredAt;
    const won = votes.filter(({m,ballot}) => m.aClip.id && m.bClip.id && m[ballot.pick] === c.id).length;
    const media = player(c), metrics = node('div','metrics');
    for (const [label,value] of [[published ? 'Score' : 'Estimate',points(c.points)],['Picked',won + ' of ' + number(c.votes)],['Start',points(start.points)]]) {
      const stat = node('div');
      stat.append(node('small','',label),node('b','',value));
      metrics.append(stat);
    }
    const progress = !published ? count(scoredAt - c.votes,'vote') + ' until the score goes public.' :
      c.votes < settledAt ? count(settledAt - c.votes,'vote') + ' until the score settles.' : 'Score settled.';
    const basis = start.from === 'reviewer' ? 'your starting score' : start.from === 'trick' ?
      count(start.clips,'other clip') + ' of this trick' : 'the site average';
    const notes = node('p','notes',progress + ' The estimate starts from ' + basis + '. Each profile can vote on this clip up to ' + votesPerClipEach + ' times.');
    detail.replaceChildren(media,metrics,notes);
    if (published) detail.append(node('p','notes','Likely range (80%) · ' + number(c.low) + '–' + points(c.high)));
    if (votes.some(({m}) => m.a === c.id || m.b === c.id)) {
      const link = button('link','View votes on this clip', () => {
        viewer.close();
        changeView('votes',null,c.id);
        $('clip-filter').scrollIntoView({block:'nearest'});
      });
      link.id = 'clip-votes';
      link.textContent = 'View votes on this clip';
      detail.append(link);
    }
    openViewer('Clip details',play ? media : null);
  }

  async function request(path, body) {
    const response = await fetch('/review/voting/' + path, body ? {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
    } : {cache:'no-store'});
    if (response.status === 401) throw Error('Your session expired. Open Clip review to sign in again.');
    if (!response.ok) throw Error((await response.json().catch(() => ({}))).message || 'Could not load voting data.');
    return response.json();
  }
  async function load(reset = false) {
    const status = $('status');
    $('refresh').disabled = $('reset').disabled = true;
    status.className = '';
    status.textContent = reset ? 'Resetting votes…' : 'Loading votes…';
    try {
      if (reset) {
        await request('reset',{confirm:'reset'});
        $('report').hidden = true;
        selected = clipId = null;
        search.value = '';
      }
      index(await request('list'));
      render();
      $('report').hidden = false;
      status.textContent = reset ? 'All votes reset.' : '';
    } catch (error) {
      status.className = 'error';
      status.textContent = error.message;
    } finally {
      $('refresh').disabled = $('reset').disabled = false;
    }
  }
  for (const tab of document.querySelectorAll('nav button')) tab.onclick = () => changeView(tab.dataset.view);
  search.oninput = $('sort').onchange = () => render();
  $('more').onclick = () => render(true);
  $('clear-clip').onclick = () => { clipId = null; render(); };
  $('refresh').onclick = () => load();
  $('close').onclick = () => viewer.close();
  viewer.onclick = e => { if (e.target === viewer) viewer.close(); };
  viewer.onclose = () => {
    for (const video of detail.querySelectorAll('video')) video.pause();
    detail.replaceChildren();
  };
  $('reset').onclick = () => {
    if (confirm('Delete every vote and matchup? All clips will be unscored. This cannot be undone.')) load(true);
  };
  load();
})();`;
