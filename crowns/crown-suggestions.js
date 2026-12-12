// A suggested spot belongs to this browser. Each spot has its own key so that
// placing a crown in one tab doesn't overwrite a suggestion from another.
window.MobCrownSuggestions = (() => {
  const prefix = 'mob:orono:suggested-spot:v1:';
  const {repo, maxName, catalog, issueFields} = OronoSpotRecords;
  const issuesURL = 'https://github.com/' + repo + '/issues';
  const endpoint = 'https://orono-crown-submissions.submission-worker.workers.dev/submissions';
  let community = new Map(), loading, lastLoad = 0, loadError = '';
  // Crowns riders add now go straight onto the shared crown board (rider-crowns.js), live for everyone.
  // Suggestions sent to GitHub before that still load from the issues.
  const riderPark = 'orono-model', riderPlace = 'Orono Park, Elk River, Minnesota';
  let riders = [];
  // Owner review of spots is off: no GitHub suggestions, move proposals or approval links are shown, and old
  // browser drafts stay hidden. Rider crowns are live at once. Set true to bring the GitHub review flow back.
  const reviewSpots = false;
  const visibilityKey = id => 'mob:orono:spot-visible:' + id;

  function sync(force = false) {
    if (loading) return loading;
    if (!force && Date.now() - lastLoad < 60000) return;
    lastLoad = Date.now();
    loading = (async () => {
      const riderLoad = window.MobRiderCrowns ? MobRiderCrowns.list(riderPark).then(list => { riders = list; }, () => {}) : null;
      try {
        const issues = [];
        for (let page = 1; ; page++) {
          const url = 'https://api.github.com/repos/' + repo + '/issues?state=all&per_page=100&page=' + page;
          const response = await fetch(url, {credentials: 'omit', cache: 'no-store'});
          if (!response.ok) throw Error();
          const batch = await response.json();
          issues.push(...batch);
          if (batch.length < 100) break;
        }
        community = catalog(issues);
        loadError = '';
      } catch (_) { loadError = 'Could not load community spots. Try refreshing.'; }
      finally { await riderLoad; loading = null; window.dispatchEvent(new Event('orono-spots-updated')); }
    })();
    return loading;
  }

  // Reload only the rider crowns, so an edit shows at once without waiting on GitHub or an older load.
  async function refreshRiders() {
    try { riders = await MobRiderCrowns.list(riderPark); } catch (_) {}
    window.dispatchEvent(new Event('orono-spots-updated'));
  }

  function approvalURL(spot, action = 'approve') {
    const url = new URL(issuesURL + '/new');
    url.search = new URLSearchParams(issueFields(spot, action));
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
      for (const key of reviewSpots ? Object.keys(localStorage) : []) {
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
      if (!spot.suggested) continue;
      if (spot.closed && !spot.confirmed) continue;
      let onMap = true;
      try { onMap = localStorage.getItem(visibilityKey(spot.id)) !== 'false'; } catch (_) {}
      spots.push({...spot, onMap, detail: spot.confirmed ? 'Confirmed spot' : reviewSpots ? 'Pending approval' : 'Rider spot'});
    }
    for (const crown of riders) {
      if (!crown.mesh || !Array.isArray(crown.point)) continue;
      const spot = MobRiderCrowns.spotOf(crown, riderPlace);
      let onMap = true;
      try { onMap = localStorage.getItem(visibilityKey(spot.id)) !== 'false'; } catch (_) {}
      spots.push({...spot, suggested: true, onMap});
    }
    return spots;
  }

  function save(spot) {
    if (spot.issue || spot.rider) {
      localStorage.setItem(visibilityKey(spot.id), String(spot.onMap));
      return;
    }
    const {name, mesh, point, onMap} = spot;
    localStorage.setItem(prefix + spot.id, JSON.stringify({name, mesh, point, onMap}));
  }

  function mount(layer, launcher, pickSurface, onPlaced, previewLocation, openBoard) {
    const surface = layer.parentElement;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = launcher.className;
    button.textContent = '+ Add a crown';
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
    let name = '', editing, previewId, credit = '';
    let online = location.protocol !== 'file:';
    function submissionLink(label, url) {
      const a = link(label, url);
      a.onclick = () => { online = true; lastLoad = 0; };
      return a;
    }
    const reload = () => { if (online && !document.hidden) sync(new URLSearchParams(location.search).has('reviewSpot')); };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', reload);
    if (online) sync();

    function reset() {
      hint.querySelector('.crown-submit')?.remove();
      cancel.textContent = 'Cancel';
      if (previewId) previewLocation(previewId, null);
      previewId = null;
      editing = null;
      name = '';
      layer.inert = false;
      surface.classList.remove('crown-placing');
      aim.hidden = hint.hidden = true;
    }
    cancel.onclick = () => {
      const id = previewId;
      reset();
      if (id) openBoard(id);
      else button.focus({preventScroll: true});
    };
    document.addEventListener('keydown', event => {
      if ((name || previewId) && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel.click();
      }
    }, true);

    function begin(dialog, spotName, spot, by = '') {
      reset();
      editing = spot;
      name = spotName;
      credit = by;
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
      if (window.MobRiderCrowns) return MobRiderCrowns.addForm((spotName, by) => begin(dialog, spotName, null, by));
      const form = document.createElement('form');
      form.className = 'crown-suggestion-form';
      form.innerHTML = `<label>Spot name<input type="text" maxlength="${maxName}" required placeholder="e.g. Picnic Table"></label>
        <p>Place the crown, then submit it for public review. No account needed.</p>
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
      if (window.MobRiderCrowns && (!editing || editing.rider)) return placeRider(host.name, hit.point.toArray());
      const current = editing && (read().find(s => s.id === editing.id) ||
        (!editing.suggested && (community.get(editing.id) || editing)));
      const relocation = editing && (!editing.suggested || editing.confirmed);
      if (editing && (!current || (current.confirmed && !relocation))) {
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
      if (!relocation && !spot.issue) {
        try { save(spot); }
        catch (_) { message.textContent = 'Could not save this position. Choose a location to retry.'; return; }
      }
      reset();
      onPlaced(id);
      message.textContent = relocation || spot.issue ? 'Submit this position for “' + spot.name + '”.' : 'Draft saved for “' + spot.name + '”.';
      hint.append(submitButton(spot, relocation ? 'relocate' : undefined));
      cancel.textContent = 'Done';
      cancel.hidden = hint.hidden = false;
    }

    // New crowns and moves of rider crowns go to the shared crown board and are live at once.
    async function placeRider(mesh, point) {
      const spotName = name, moving = editing, by = credit;
      reset();
      message.textContent = (moving ? 'Moving “' : 'Placing “') + spotName + '”…';
      cancel.hidden = true; hint.hidden = false;
      try {
        const id = moving ? (await MobRiderCrowns.edit(moving, {point, mesh}), moving.id)
          : 'board:' + (await MobRiderCrowns.place({park: riderPark, name: spotName, by, point, mesh})).id;
        await refreshRiders();
        hint.hidden = true;
        onPlaced(id);
        openBoard(id);
      } catch (error) {
        message.textContent = error.message;
        cancel.textContent = 'Done';
        cancel.hidden = false;
      }
    }

    function submitButton(spot, action = spot.issue ? 'move' : 'suggest') {
      const box = document.createElement('span');
      box.className = 'crown-submit';
      const send = document.createElement('button'), status = document.createElement('span');
      send.type = 'button';
      send.className = 'crown-suggest-link';
      send.textContent = action === 'suggest' ? 'Submit for review' : 'Submit move';
      status.setAttribute('role', 'status');
      box.append(send, status);
      send.onclick = async () => {
        send.disabled = true;
        status.textContent = ' Sending…';
        try {
          const response = await fetch(endpoint, {
            method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({action, id: spot.id,
              name: spot.name, mesh: spot.mesh, point: spot.point, issue: action === 'move' ? spot.issue : undefined})
          });
          if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            status.textContent = ' ' + (error.message || 'Could not submit. Try again.');
            send.disabled = false;
            return;
          }
          send.hidden = true;
          status.textContent = action === 'relocate' ? ' Move submitted for owner approval.' : ' Submitted for review.';
          online = true;
          await sync(true);
        } catch (_) {
          send.disabled = false;
          status.textContent = ' Could not reach the submission service. Try again.';
        }
      };
      return box;
    }

    function details(body, dialog, spot, refresh) {
      if (spot.rider) {
        body.append(MobRiderCrowns.details(spot, {onMove: s => begin(dialog, s.name, s), onChanged: refreshRiders}));
        return;
      }
      if (!reviewSpots) return;
      const actions = document.createElement('div');
      actions.className = 'crown-review-actions';
      const action = (label, run) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'crown-suggest-link'; b.textContent = label;
        b.onclick = run;
        actions.append(b);
      };
      const established = !spot.suggested || spot.confirmed;
      action(established ? 'Suggest a move' : 'Edit position', () => begin(dialog, spot.name, spot));
      if (established && new URLSearchParams(location.search).get('reviewSpot') === spot.id) {
        const requested = new URLSearchParams(location.search).get('move');
        const moves = (spot.moves || []).filter(move => !requested || OronoSpotRecords.positionKey(move) === requested);
        if (requested && !moves.length && community.has(spot.id)) {
          actions.append(document.createTextNode('This move is no longer awaiting approval.'));
        }
        for (const move of moves) {
          action('Preview move #' + move.number, () => {
            reset();
            previewId = spot.id;
            previewLocation(spot.id, move);
            dialog.close();
            message.textContent = 'Previewing move #' + move.number + ' for “' + spot.name + '”.';
            cancel.textContent = 'Back to review';
            hint.hidden = cancel.hidden = false;
            cancel.focus({preventScroll: true});
          });
          actions.append(submissionLink('Approve move #' + move.number + ' on GitHub',
            approvalURL({...spot, ...move, proposal: move.number}, 'approve-move')));
        }
      }
      if (spot.issue) {
        actions.append(link('View submission', issuesURL + '/' + spot.issue));
        if (!spot.confirmed && new URLSearchParams(location.search).get('reviewSpot') === spot.id) {
          actions.append(submissionLink('Approve this position on GitHub', approvalURL(spot)));
        }
      } else if (!established) {
        actions.append(submitButton(spot));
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
      refresh.onclick = () => { online = true; refresh.disabled = true; sync(true); MobCrownClips.sync(true); };
      container.append(refresh);
      if (loadError) container.append(document.createTextNode(loadError));
    }
    return {button, form, reset, place, details, reviewTools, get placing() { return Boolean(name); }};
  }
  return {mount, read, save, current: spot => community.get(spot.id) || spot,
    changed: key => key === null || (key.startsWith(prefix) || key.startsWith('mob:orono:spot-visible:'))};
})();
