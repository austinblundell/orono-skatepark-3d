// Shared by the session viewer and the public park. Only reviewed entries
// are merged into standings. Pending footage is visible in the owner's inbox.
window.MobCrownClips = (() => {
  const endpoint = 'https://orono-crown-submissions.submission-worker.workers.dev/clips';
  const maxMB = 50;
  let entries = new Map(), waiting = new Map(), snapshot = '[]', loading, checked = 0, unavailable = false;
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
    loading = request('', {cache: 'no-store'}).then(data => {
      const next = JSON.stringify(data.scores);
      waiting = new Map(data.pending.map(p => [p.spot, p.count]));
      const scores = new Map();
      for (const clip of data.scores) {
        if (!scores.has(clip.spot)) scores.set(clip.spot, []);
        scores.get(clip.spot).push({clipId: clip.id, skater: clip.skater, trick: clip.trick, points: clip.points,
          created: clip.created, provisional: clip.provisional});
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
  function board(spot, original) {
    const clips = entries.get(spot.id);
    if (!clips?.length) return original;
    return {...original, entries: [...(original?.entries || []), ...clips].sort(newestFirst)};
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
              trick: trickName, suggestedPoints: suggestedPoints.valueAsNumber})});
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
    if (entry.provisional) {
      const note = document.createElement('p');
      note.className = 'crown-score-status';
      note.textContent = 'Provisional score, awaiting votes';
      card.querySelector('.crown-run-head').after(note);
    }
  }
  function card(entry, rank) {
    const el = document.createElement('article');
    el.className = 'crown-run';
    el.innerHTML = '<div class="crown-run-head"><strong></strong><span class="crown-real">Reviewed</span><span class="crown-run-points"></span></div><video controls playsinline preload="none"></video>';
    el.querySelector('strong').textContent = '#' + rank + ' ' + entry.skater;
    showScore(el, entry);
    const player = el.querySelector('video');
    if (entry.trick) {
      const line = document.createElement('p');
      line.className = 'crown-line';
      line.textContent = entry.trick;
      player.before(line);
    }
    player.src = endpoint + '/media/' + entry.clipId;
    player.setAttribute('aria-label', 'Reviewed clip by ' + entry.skater);
    return el;
  }
  return {board, form, card, sync, showScore, newestFirst};
})();
