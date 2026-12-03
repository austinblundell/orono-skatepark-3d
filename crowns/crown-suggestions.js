// A suggested spot belongs to this browser. Each spot has its own key so that
// placing a crown in one tab doesn't overwrite a suggestion from another.
window.MobCrownSuggestions = (() => {
  const prefix = 'mob:orono:suggested-spot:v1:';
  const maxName = 60;

  const repo = 'austinblundell/orono-skatepark-3d';
  const issuesURL = 'https://github.com/' + repo + '/issues';
  const ownerId = 45920306;
  const marker = '<!-- orono-crown-v1 -->';
  let community = new Map(), loading, lastLoad = 0, loadError = '';
  const visibilityKey = id => 'mob:orono:spot-visible:' + id;

  // GitHub authenticates the author. An approval records the exact coordinates
  // the owner reviewed, so edits to a visitor's issue cannot move a confirmed crown.
  function catalog(issues) {
    const result = new Map();
    for (const issue of issues.sort((a, b) => a.number - b.number)) {
      const body = issue.body?.replace(/\r\n/g, '\n');
      if (issue.pull_request || !body?.startsWith(marker + '\n')) continue;
      const json = body.match(/\n```json\n([^\n]+)\n```/);
      if (!json) continue;
      let data;
      try { data = JSON.parse(json[1]); } catch (_) { continue; }
      if (!data || typeof data.id !== 'string' || !/^suggested-[0-9]+(?:-[0-9]+){3}$/.test(data.id) ||
          typeof data.name !== 'string' || !data.name.trim() || data.name.length > maxName ||
          typeof data.mesh !== 'string' || !data.mesh || data.mesh.length > 512 ||
          !Array.isArray(data.point) || data.point.length !== 3 ||
          !data.point.every(n => Number.isFinite(n) && Math.abs(n) < 1000)) continue;
      const prior = result.get(data.id);
      if (prior?.confirmed) continue;
      if (data.action === 'approve' && issue.user?.id === ownerId &&
          Number.isSafeInteger(data.issue) && data.issue > 0 && data.issue < issue.number) {
        result.set(data.id, {id: data.id, name: data.name, mesh: data.mesh, point: data.point,
          issue: data.issue, confirmed: true, suggested: true});
      } else if (data.action === 'suggest' && !prior) {
        result.set(data.id, {id: data.id, name: data.name, mesh: data.mesh, point: data.point,
          issue: issue.number, closed: issue.state === 'closed', confirmed: false, suggested: true});
      } else if (data.action === 'move' && prior && data.issue === prior.issue && issue.state === 'open') {
        prior.mesh = data.mesh;
        prior.point = data.point;
      }
    }
    return result;
  }

  function sync(force = false) {
    if (loading) return loading;
    if (!force && Date.now() - lastLoad < 60000) return;
    lastLoad = Date.now();
    loading = (async () => {
      try {
        const issues = [];
        for (let page = 1; ; page++) {
          const url = 'https://api.github.com/repos/' + repo + '/issues?state=all&per_page=100&page=' + page;
          const response = await fetch(url, {credentials: 'omit'});
          if (!response.ok) throw Error();
          const batch = await response.json();
          issues.push(...batch);
          if (batch.length < 100) break;
        }
        community = catalog(issues);
        loadError = '';
      } catch (_) { loadError = 'Could not load community spots. Try refreshing.'; }
      finally { loading = null; window.dispatchEvent(new Event('orono-spots-updated')); }
    })();
    return loading;
  }

  function issueURL(spot, action) {
    const data = {action, id: spot.id, name: spot.name, mesh: spot.mesh, point: spot.point};
    if (spot.issue) data.issue = spot.issue;
    const url = new URL(issuesURL + '/new');
    url.searchParams.set('title', ({suggest: 'Suggest spot', move: 'Move spot', approve: 'Approve spot'})[action] + ' · ' + spot.name);
    let body = marker + '\n\n```json\n' + JSON.stringify(data) + '\n```';
    if (action !== 'approve') body += '\n\n[Review this crown on the park map](https://austinblundell.github.io/orono-skatepark-3d/?reviewSpot=' + encodeURIComponent(spot.id) + ').';
    url.searchParams.set('body', body);
    return url.href;
  }

  function link(label, href) {
    const a = document.createElement('a');
    a.textContent = label;
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'crown-suggest-link';
    return a;
  }

  function read() {
    const spots = [];
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix + 'suggested-') || community.has(key.slice(prefix.length))) continue;
        let saved;
        try { saved = JSON.parse(localStorage.getItem(key)); } catch (_) { continue; }
        if (!saved || typeof saved.name !== 'string' || !saved.name.trim() ||
            typeof saved.mesh !== 'string' || !saved.mesh || !Array.isArray(saved.point) ||
            saved.point.length !== 3 || !saved.point.every(Number.isFinite)) continue;
        spots.push({
          id: key.slice(prefix.length), name: saved.name.trim().slice(0, maxName),
          mesh: saved.mesh, point: saved.point, onMap: saved.onMap !== false,
          suggested: true, detail: 'Draft · Saved in this browser'
        });
      }
    } catch (_) { /* Storage is unavailable in some private windows. */ }
    for (const spot of community.values()) {
      if (spot.closed && !spot.confirmed) continue;
      let onMap = true;
      try { onMap = localStorage.getItem(visibilityKey(spot.id)) !== 'false'; } catch (_) {}
      spots.push({...spot, onMap, detail: spot.confirmed ? 'Confirmed spot' : 'Pending approval'});
    }
    return spots;
  }

  function save(spot) {
    if (spot.issue) {
      localStorage.setItem(visibilityKey(spot.id), String(spot.onMap));
      return;
    }
    const {name, mesh, point, onMap} = spot;
    localStorage.setItem(prefix + spot.id, JSON.stringify({name, mesh, point, onMap}));
  }

  function mount(layer, launcher, pickSurface, onPlaced) {
    const surface = layer.parentElement;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = launcher.className;
    button.textContent = 'Suggest a spot';
    button.setAttribute('aria-haspopup', 'dialog');
    button.hidden = true;
    launcher.after(button);

    const hint = document.createElement('div');
    hint.className = 'crown-placement';
    hint.hidden = true;
    hint.innerHTML = '<span role="status"></span><button type="button">Cancel</button>';
    layer.after(hint);
    const message = hint.firstChild, cancel = hint.querySelector('button');
    // The same surface picker serves pointer taps and the keyboard crosshair.
    const aim = document.createElement('button');
    aim.type = 'button';
    aim.className = 'crown-aim';
    aim.setAttribute('aria-label', 'Crown location. Use the arrow keys to move and Enter to place.');
    aim.hidden = true;
    hint.after(aim);
    aim.onclick = () => {
      const r = aim.getBoundingClientRect();
      place(r.left + r.width / 2, r.top + r.height / 2);
    };
    const arrows = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
    aim.onkeydown = event => {
      event.stopPropagation();
      const delta = arrows[event.key];
      if (!delta) return;
      event.preventDefault();
      const r = layer.getBoundingClientRect();
      const step = event.shiftKey ? 1 : 8;
      aim.style.left = Math.max(1, Math.min(r.width - 1, aim.offsetLeft + delta[0] * step)) + 'px';
      aim.style.top = Math.max(1, Math.min(r.height - 1, aim.offsetTop + delta[1] * step)) + 'px';
    };
    // OrbitControls captures the pointer on press, including presses on children.
    hint.addEventListener('pointerdown', event => event.stopPropagation());
    let name = '', editing;
    let online = location.protocol !== 'file:';
    function submissionLink(label, url) {
      const a = link(label, url);
      a.onclick = () => { online = true; lastLoad = 0; };
      return a;
    }
    const reload = () => { if (online && !document.hidden) sync(); };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', reload);
    if (online) sync();

    function reset() {
      hint.querySelector('a')?.remove();
      cancel.textContent = 'Cancel';
      editing = null;
      name = '';
      layer.inert = false;
      surface.classList.remove('crown-placing');
      aim.hidden = hint.hidden = true;
    }
    cancel.onclick = () => { reset(); button.focus({preventScroll: true}); };
    document.addEventListener('keydown', event => {
      if (name && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel.click();
      }
    }, true);

    function begin(dialog, spotName, spot) {
      reset();
      editing = spot;
      name = spotName;
      layer.inert = true;
      surface.classList.add('crown-placing');
      aim.style.left = aim.style.top = '50%';
      aim.hidden = cancel.hidden = hint.hidden = false;
      dialog.close();
      surface.scrollIntoView({block: 'nearest'});
      aim.focus({preventScroll: true});
      message.textContent = aim.matches(':focus-visible')
        ? 'Use the arrow keys, then Enter to position the crown for “' + name + '”.'
        : 'Tap the park to position the crown for “' + name + '”.';
    }

    function form(dialog) {
      const form = document.createElement('form');
      form.className = 'crown-suggestion-form';
      form.innerHTML = `<label>Spot name<input type="text" maxlength="${maxName}" required placeholder="e.g. Picnic Table"></label>
        <p>Place the crown, then submit it as a public GitHub issue for review.</p>
        <button type="submit">Choose location</button>`;
      const input = form.querySelector('input');
      input.oninput = () => input.setCustomValidity('');
      form.onsubmit = event => {
        event.preventDefault();
        if (!input.value.trim()) {
          input.setCustomValidity('Enter a spot name.');
          input.reportValidity();
          return;
        }
        begin(dialog, input.value.trim().slice(0, maxName));
      };
      return form;
    }

    function place(x, y) {
      if (!name) return;
      const hit = pickSurface(x, y);
      let host = hit?.object;
      while (host && !host.name) host = host.parent;
      if (!host) {
        message.textContent = 'Choose a surface on the park model to place “' + name + '”.';
        return;
      }
      const current = editing && read().find(s => s.id === editing.id);
      if (editing && (!current || current.confirmed)) {
        const id = editing.id;
        reset();
        onPlaced(id);
        message.textContent = current ? 'This position has been confirmed.' : 'This suggestion is no longer available.';
        cancel.textContent = 'Done';
        cancel.hidden = hint.hidden = false;
        return;
      }
      const id = current?.id || 'suggested-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
      const spot = {...current, id, name, mesh: host.name, point: hit.point.toArray(), onMap: current?.onMap ?? true};
      if (!spot.issue) {
        try { save(spot); }
        catch (_) { message.textContent = 'Could not save this position. Choose a location to retry.'; return; }
      }
      reset();
      onPlaced(id);
      message.textContent = spot.issue ? 'Submit this position for “' + spot.name + '”.' : 'Draft saved for “' + spot.name + '”.';
      hint.append(submissionLink(spot.issue ? 'Submit move on GitHub' : 'Submit for review on GitHub', issueURL(spot, spot.issue ? 'move' : 'suggest')));
      cancel.textContent = 'Done';
      cancel.hidden = hint.hidden = false;
    }

    function details(body, dialog, spot, refresh) {
      const actions = document.createElement('div');
      actions.className = 'crown-review-actions';
      const action = (label, run) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'crown-suggest-link'; b.textContent = label;
        b.onclick = run;
        actions.append(b);
      };
      if (!spot.confirmed) action('Edit position', () => begin(dialog, spot.name, spot));
      if (spot.issue) {
        actions.append(link('View submission', issuesURL + '/' + spot.issue));
        if (!spot.confirmed && new URLSearchParams(location.search).get('reviewSpot') === spot.id) {
          actions.append(submissionLink('Approve this position on GitHub', issueURL(spot, 'approve')));
        }
      } else {
        actions.append(submissionLink('Submit for review on GitHub', issueURL(spot, 'suggest')));
        action('Remove suggestion', () => {
          try { localStorage.removeItem(prefix + spot.id); refresh(); }
          catch (_) { body.querySelector('p').textContent = 'Could not remove the suggestion.'; }
        });
      }
      body.append(actions);
    }
    function reviewTools(container) {
      const refresh = document.createElement('button');
      refresh.type = 'button'; refresh.className = 'crown-suggest-link';
      refresh.textContent = 'Refresh community spots';
      refresh.onclick = () => { online = true; refresh.disabled = true; sync(true); };
      container.append(refresh);
      if (loadError) container.append(document.createTextNode(loadError));
    }
    return {button, form, reset, place, details, reviewTools, get placing() { return Boolean(name); }};
  }
  return {mount, read, save,
    changed: key => key === null || (key.startsWith(prefix) || key.startsWith('mob:orono:spot-visible:'))};
})();
