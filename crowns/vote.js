(() => {
  const {profiles, votesEndpoint: api} = window.MobCrownClips;
  const $ = id => document.getElementById(id);
  const videos = () => [...$('pair').querySelectorAll('video')];
  const skipped = [];
  const midnight = () => new Date().setHours(0, 0, 0, 0);
  // This personal goal stays fixed even when an older service reports a smaller daily ask.
  const dailyGoal = $('dailyProgress').max;
  const doneKey = () => 'mob-voting-goal-done/' + dailyGoal + '/' + profiles.active().id;
  const votes = n => n + (n === 1 ? ' vote' : ' votes');
  let current, busy = false, messageTimer, goalDay;
  if (profiles.testers().length) profiles.forgetTesters();
  const hash = new URLSearchParams(location.hash.slice(1));
  let prefer = Number(hash.get('matchup') || hash.get('challenge')) || null;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  $('parkPick').onchange = event => { location.href = event.target.value; };
  $('me').onclick = () => $('account').showModal();

  function say(text, kind = '') {
    clearTimeout(messageTimer);
    $('status').dataset.kind = kind;
    $('status').textContent = text;
    if (text && kind !== 'pending') messageTimer = setTimeout(() => say(''), kind === 'error' ? 5000 : 2300);
  }
  async function post(path, body) {
    let response;
    try {
      response = await fetch(api + path, {method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    } catch { throw Error('Could not reach the voting service. Check your connection.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const error = Error(data.message || 'Voting is busy. Try again.'); error.status = response.status; throw error; }
    return data;
  }
  $('setup').querySelector('form').onsubmit = async event => {
    event.preventDefault();
    const button = event.target.querySelector('button');
    button.disabled = true;
    try {
      const data = await post('/profile', {name: $('name').value.trim()});
      profiles.save({...data.voter, token: data.token});
      if (profiles.active()?.id !== data.voter.id) throw Error('Allow site storage to save your voting profile.');
      await load();
    } catch (error) { say(error.message, 'error'); }
    finally { button.disabled = false; }
  };

  function play(video) {
    video.play().catch(() => {
      // Mobile power saving or autoplay restrictions can require a real tap.
      if (video.isConnected && video.paused && !video.error) video.onpause();
    });
  }
  function playBoth() {
    videos().forEach(video => { video.currentTime = 0; play(video); });
  }
  $('replay').onclick = playBoth;
  function side(letter, entry) {
    const el = $('clip').content.firstElementChild.cloneNode(true);
    const screen = el.querySelector('.screen'), video = el.querySelector('video');
    const label = el.querySelector('.play-state'), sound = el.querySelector('.sound');
    const button = el.querySelector('.primary');
    const trick = entry.trick || 'Unnamed trick';
    el.querySelector('strong').textContent = letter + ' · ' + trick;
    el.querySelector('.info span').textContent = entry.skater ? ' by ' + entry.skater : '';
    el.querySelector('.spot').textContent = entry.spot + ' · ' + entry.park.split(' · ')[0];
    const title = 'clip ' + letter + ', ' + trick;
    video.muted = true;
    video.onloadedmetadata = video.onresize = () => {
      if (!video.isConnected || !video.videoHeight || !video.videoWidth) return;
      const clips = videos();
      const hasWide = clips.some(v => v.videoWidth > v.videoHeight);
      el.classList.toggle('wide', video.videoWidth > video.videoHeight);
      el.style.setProperty('--ratio', video.videoWidth / video.videoHeight);
      $('pair').classList.toggle('stacked', hasWide);
      $('pair').classList.toggle('mixed', hasWide && clips.some(v => v.videoHeight > v.videoWidth));
    };
    video.onloadeddata = enableChoices;
    video.onplaying = () => { label.textContent = ''; screen.setAttribute('aria-label', 'Pause ' + title); };
    video.onpause = () => {
      if (video.error) return;
      label.textContent = '▶ Tap to play';
      screen.setAttribute('aria-label', 'Play ' + title);
    };
    video.onerror = () => {
      enableChoices();
      label.textContent = 'Clip unavailable · Retry';
      screen.setAttribute('aria-label', 'Retry ' + title);
    };
    screen.setAttribute('aria-label', 'Play ' + title);
    screen.onclick = () => {
      if (video.error) video.load();
      if (video.paused) play(video); else video.pause();
    };
    sound.setAttribute('aria-label', 'Sound for clip ' + letter);
    sound.onclick = () => {
      const listen = video.muted;
      for (const v of videos()) {
        v.muted = v !== video || !listen;
        v.closest('.side').querySelector('.sound').setAttribute('aria-pressed', String(!v.muted));
      }
      if (listen && video.paused) play(video);
    };
    video.src = api.replace(/\/votes$/, '/clips/media/') + encodeURIComponent(entry.clip);
    button.disabled = true;
    button.textContent = 'Vote ' + letter;
    button.onclick = () => vote(entry.clip, letter);
    return el;
  }

  function panel(title, detail, buttonLabel, action) {
    const box = $('empty'), heading = document.createElement('h2'), note = document.createElement('p');
    heading.textContent = title;
    note.textContent = detail;
    box.replaceChildren(heading, note);
    if (action) {
      const b = document.createElement('button');
      b.textContent = buttonLabel;
      b.onclick = action;
      box.append(b);
    }
    box.hidden = false;
  }
  function clearPair() {
    current = null;
    videos().forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); });
    $('pair').replaceChildren();
    $('pair').classList.remove('stacked', 'mixed');
    $('ballot').hidden = $('goalDone').hidden = true;
  }
  function showSkipped() {
    skipped.length = 0;
    load();
  }
  function show(data) {
    clearPair();
    $('empty').hidden = true;
    current = data.matchup;
    const {today, counts} = data;
    $('stats').textContent = votes(today) + ' today · ' + votes(counts.voted) + ' on current clips';
    $('goal').textContent = (today <= dailyGoal ? today + '/' + dailyGoal : votes(today)) + ' today';
    $('dailyProgress').value = Math.min(today, dailyGoal);
    const canRevisit = skipped.length > 0 && counts.left > 0;
    if (today === dailyGoal) {
      goalDay = String(midnight());
      let continued = false;
      try { continued = localStorage.getItem(doneKey()) === goalDay; } catch {}
      if (!continued) {
        const more = !!current || canRevisit;
        $('goalText').textContent = votes(today) + ' saved today. Thanks, ' + profiles.active().name + '!';
        $('goalExtra').textContent = more ? 'Extra votes are optional.' : 'You’re all caught up.';
        $('keepGoing').hidden = !more;
        $('keepGoing').textContent = current ? 'Keep voting' : 'Show skipped pairs';
        $('goalDone').hidden = false;
        $('goalTitle').focus();
        return;
      }
    }
    if (!current) {
      if (canRevisit) {
        panel('End of this round', 'You can revisit the pairs you skipped.', 'Show skipped pairs', showSkipped);
      } else {
        panel('You’re caught up', votes(today) + ' today. Check back when more clips are up. Your own clips stay out of your matchups.');
      }
      return;
    }
    drawPair();
  }
  function drawPair() {
    const [left, right] = current.sides;
    $('pair').replaceChildren(side('A', left), side('B', right));
    $('ballot').hidden = false;
    playBoth();
  }
  $('keepGoing').onclick = () => {
    try { localStorage.setItem(doneKey(), goalDay); } catch {}
    $('goalDone').hidden = true;
    if (current) drawPair();
    else showSkipped();
  };
  function enableChoices() {
    const ready = videos().every(v => !v.error && v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
    $('pair').querySelectorAll('.primary').forEach(b => { b.disabled = busy || !ready; });
  }
  function lock(on) {
    busy = on;
    $('ballot').querySelectorAll('button').forEach(b => { b.disabled = on; });
    if (!on) enableChoices();
  }
  function encouragement(today) {
    if (today === 5) return '5 down. Nice start!';
    if (today === 10) return '10 down. Just 5 to go!';
    if (today > dailyGoal && today % 5 === 0) return today + ' today. Thanks!';
    return '';
  }
  async function load({savedVote, skippedPair} = {}) {
    const me = profiles.active();
    $('me').hidden = !me;
    $('setup').hidden = !!me;
    $('empty').hidden = true;
    if (!me) return;
    $('me').textContent = me.name + ' · My votes';
    $('accountName').textContent = me.name;
    lock(true);
    const confirmation = savedVote ? '✓ Vote ' + savedVote + ' saved' : skippedPair ? 'Pair skipped' : '';
    say(confirmation || 'Loading clips…', 'pending');
    try {
      const data = await post('/next', {token: me.token, skip: skipped, prefer, since: midnight()});
      prefer = null;
      show(data);
      const milestone = savedVote && encouragement(data.today);
      const next = confirmation && !$('ballot').hidden ? 'Next pair' : '';
      say([confirmation, milestone || next].filter(Boolean).join(' · '));
    } catch (error) {
      clearPair();
      say('');
      if (error.status === 401) {
        try { localStorage.removeItem('mob-voting-profile'); } catch {}
        profiles.choose(null);
        $('me').hidden = true;
        $('setup').hidden = false;
        say('Voting profile unavailable. Set up your name again.', 'error');
      } else panel(confirmation || 'Couldn’t load the next pair', error.message, 'Retry', () => load({savedVote, skippedPair}));
    } finally { lock(false); }
  }
  async function vote(clip, letter) {
    if (busy || !current) return;
    lock(true);
    say('Saving vote…', 'pending');
    try {
      await post('/ballot', {token: profiles.active().token, matchup: current.id, clip});
      await load({savedVote: letter});
    } catch (error) {
      if ([401, 403, 409].includes(error.status)) await load();
      else lock(false);
      say(error.message, 'error');
    }
  }
  $('skip').onclick = () => {
    if (busy || !current) return;
    skipped.push(current.id);
    load({skippedPair: true});
  };
  load();
})();
