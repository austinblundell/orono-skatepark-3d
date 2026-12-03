window.MobParkCrowns = (() => {
  const assets = new URL('.', document.currentScript.src);
  const editions = {standard: 'Spot crown', challenge: 'Challenge', defended: 'Hard to beat', royal: 'Park record crown'};
  const podium = ['gold', 'silver', 'copper'];
  const imperial = 'realistic-imperial-coping';
  const thumbnail = (id, metal) => new URL((id === imperial ? 'imperial' : id + '-' + metal) + '.png', assets).href;
  const spots = window.OronoCrownSpots;
  const score = new Intl.NumberFormat('en-US');
  const storageKey = 'mob:orono:crowns:v1';
  const size = 1;
  const frameFill = 0.9;
  const boardOf = spot => MobCrownClips.board(spot, window.MOB_BOARDS?.[spot.id]);
  const judged = spot => spot.judged || Boolean(boardOf(spot)?.entries.length);
  function receipt(entry) {
    if (entry.tries === 1 && entry.sessions === 1) return 'Single clip';
    return 'Taken in ' + score.format(entry.tries) + ' tries over ' + entry.sessions +
      (entry.sessions === 1 ? ' session' : ' sessions');
  }

  function mount(layer, launcher, T, invalidate, pickSurface) {
    const {Vector3} = T;
    const models = new T.Group(), templates = new Map();
    models.name = 'Obstacle crowns';
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let phase = 0, previous = null;
    function tick(now) {
      if (!models.visible || !models.parent || document.hidden || reducedMotion.matches) { previous = null; return false; }
      if (previous !== null) phase = (phase + Math.min(now - previous, 100) * .00125) % (Math.PI * 2);
      previous = now;
      models.children.forEach(m => { m.rotation.y = phase; });
      return true;
    }
    function read() {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey)) || {};
        return { spots: saved.spots };
      } catch (_) { return {}; }
    }
    function save(changes) {
      try { localStorage.setItem(storageKey, JSON.stringify({ ...read(), ...changes })); } catch (_) {}
    }
    const saved = read();
    const enabledIds = ids => new Set(Array.isArray(ids) ? ids : spots.map(s => s.id));
    let enabled = enabledIds(saved.spots), winner;
    const onMap = spot => spot.suggested ? spot.onMap : enabled.has(spot.id);
    const editionOf = spot => spot.id === winner?.spot.id ? 'royal' : spot.crown?.edition || 'standard';
    const surface = layer.parentElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'crown-dialog';
    dialog.setAttribute('aria-labelledby', 'crown-title');
    dialog.innerHTML = `
      <header class="crown-heading">
        <div class="crown-tools"><button type="button" class="crown-back" hidden>‹ All spots</button>
          <span class="crown-location">Orono Park</span>
          <button type="button" class="crown-close" aria-label="Close park crowns">×</button></div>
        <div class="crown-title-row"><img class="crown-medal" alt="" hidden>
          <div><p class="crown-kicker" hidden></p><h2 id="crown-title" tabindex="-1">Park crowns</h2>
            <p class="crown-record" hidden>Score to beat <strong></strong></p></div></div>
        <p class="crown-detail" hidden></p>
      </header>
      <div class="crown-body"></div>
      <footer class="crown-foot" hidden><span>Demo standings · Fictional skaters and points</span></footer>`;
    surface.after(dialog);
    const find = selector => dialog.querySelector(selector);
    const title = find('h2'), body = find('.crown-body');
    const back = find('.crown-back'), close = find('.crown-close'), detail = find('.crown-detail');
    const medal = find('.crown-medal'), kicker = find('.crown-kicker'), record = find('.crown-record');
    let lastCamera, lastRoot, lastWidth, lastHeight, opener;
    let preview;
    const suggestions = MobCrownSuggestions.mount(layer, launcher, pickSurface, id => {
      refreshSuggestions();
      pins.find(p => p.spot.id === id)?.button.focus({preventScroll: true});
    }, (id, position) => {
      preview = position && {id, ...position};
      const pin = pins.find(p => p.spot.id === id);
      if (pin) updatePosition(pin, lastRoot);
      if (lastCamera) project(lastCamera, lastWidth, lastHeight, lastRoot);
      invalidate();
    }, id => {
      const pin = pins.find(p => p.spot.id === id);
      if (pin) show('board', pin.spot, pin.button);
    });
    suggestions.button.onclick = () => show('suggest', null, suggestions.button);

    // OrbitControls captures pointers on the shared surface. Remember a crown
    // press through capture, while leaving drags, wheel and pinches to the camera.
    function targetAt(e) {
      const front = e.target.closest('.crown-target');
      if (!front) return null;
      // Nearby lines can overlap. Give each visible crown the tap closest to its centre.
      let nearest = front, distance = Infinity;
      for (const button of document.elementsFromPoint(e.clientX, e.clientY)) {
        if (!button.classList.contains('crown-target')) continue;
        const r = button.getBoundingClientRect();
        const d = Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
        if (d < distance) { distance = d; nearest = button; }
      }
      return nearest;
    }
    let press, hover;
    function setHover(button) {
      if (hover === button) return;
      hover?.classList.remove('crown-hovered');
      hover = button;
      hover?.classList.add('crown-hovered');
    }
    surface.addEventListener('pointerdown', e => {
      setHover(null);
      const button = targetAt(e);
      const placing = suggestions.placing && e.target.tagName === 'CANVAS';
      press = (button || placing) && e.isPrimary && e.button === 0 ? { button, placing, x: e.clientX, y: e.clientY } : null;
    }, true);
    surface.addEventListener('pointermove', e => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 7) press = null;
      if (!e.buttons && e.pointerType !== 'touch') setHover(targetAt(e));
    });
    surface.addEventListener('pointerleave', () => setHover(null));
    surface.addEventListener('pointercancel', () => { press = null; });
    surface.addEventListener('click', e => {
      if (suggestions.placing) {
        const tap = press;
        press = null;
        if (e.detail && tap?.placing && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= 7) {
          suggestions.place(e.clientX, e.clientY);
        }
        return;
      }
      const button = e.detail ? press?.button : e.target.closest('.crown-target');
      press = null;
      if (button && layer.contains(button) && !layer.hidden && !button.parentElement.hidden) {
        show('board', pins.find(p => p.button === button).spot, button);
      }
    });
    function createPin(spot) {
      const pin = document.createElement('div');
      pin.className = 'crown-pin';
      const edition = editionOf(spot);
      pin.dataset.edition = edition;
      pin.hidden = true;
      pin.innerHTML = '<i class="crown-tether"></i><button type="button" class="crown-target" aria-haspopup="dialog"><span class="crown-sprite" aria-hidden="true"></span></button>';
      const button = pin.querySelector('button');
      button.dataset.name = edition === 'standard' ? spot.name : spot.name + ' · ' + editions[edition];
      if (spot.suggested) button.dataset.name = spot.name + ' · ' + spot.detail.split(' · ')[0];
      button.dataset.spot = spot.id;
      button.setAttribute('aria-label', button.dataset.name + ' leaderboard');
      layer.append(pin);
      return { spot, pin, button, tether: pin.firstChild, point: new Vector3(...spot.point), host: lastRoot?.getObjectByName(spot.mesh) };
    }
    function updatePosition(pin, root) {
      const location = preview?.id === pin.spot.id ? preview : pin.spot;
      pin.point.fromArray(location.point);
      pin.host = root?.getObjectByName(location.mesh);
    }
    const pins = [...spots.map(MobCrownSuggestions.current), ...MobCrownSuggestions.read()].map(createPin);
    let activeSpot;
    let reviewId = new URLSearchParams(location.search).get('reviewSpot');
    function refreshSuggestions() {
      // Keep the built-in markers, including their judged scores and record labels.
      for (const {pin} of pins.splice(spots.length)) pin.remove();
      for (const spot of MobCrownSuggestions.read()) pins.push(createPin(spot));
      for (const pin of pins) {
        if (!pin.spot.suggested) pin.spot = MobCrownSuggestions.current(pin.spot);
        updatePosition(pin, lastRoot);
      }
      updateRecords();
      if (lastCamera) project(lastCamera, lastWidth, lastHeight, lastRoot);
      if (dialog.open && find('.crown-count')) spotList();
      if (dialog.open && activeSpot) {
        const updated = pins.find(p => p.spot.id === activeSpot.id);
        if (updated) show('board', updated.spot);
        else show('spots');
      }
    }
    function updateRecords() {
      winner = null;
      for (const {spot} of pins) for (const entry of boardOf(spot)?.entries || []) {
        if (Number.isFinite(entry.points) && (!winner || entry.points > winner.entry.points)) winner = {spot, entry};
      }
      paintFamily();
      for (const {spot, button} of pins) {
        const leader = boardOf(spot)?.entries[0], edition = editionOf(spot);
        let name = spot.name + (edition === 'standard' ? '' : ' · ' + editions[edition]);
        if (spot.suggested) name = spot.name + ' · ' + spot.detail.split(' · ')[0];
        if (leader) name = spot.name + (edition === 'royal' ? ' · Park record' : '') + ' · ' + score.format(leader.points) + ' pts';
        button.dataset.name = name;
        button.setAttribute('aria-label', name + ' leaderboard');
      }
    }
    function scoresUpdated() {
      updateRecords();
      if (activeSpot && dialog.open) show('board', activeSpot);
      else if (dialog.open && body.querySelector('.crown-check')) spotList();
    }
    window.addEventListener('orono-clip-scores', scoresUpdated);
    window.addEventListener('focus', () => { if (dialog.open) MobCrownClips.sync(); });
    updateRecords();
    MobCrownClips.sync();
    function paintFamily() {
      invalidate();
      models.clear();
      for (const { spot, pin } of pins) {
        pin.dataset.edition = editionOf(spot);
        const record = pin.dataset.edition === 'royal';
        const id = record ? imperial : 'f31';
        if (!templates.has(id)) templates.set(id, MobCrownModels.build(T, id));
        const model = templates.get(id).clone();
        model.rotation.y = phase;
        models.add(model);
        pin.classList.add('crown-modeled');
      }
    }

    const center = new Vector3(), anchor = new Vector3();
    function project(camera, width, height, root) {
      if (root !== lastRoot) {
        for (const pin of pins) updatePosition(pin, root);
        let scene = root;
        while (scene.parent) scene = scene.parent;
        scene.add(models);
        lastRoot = root;
      }
      lastCamera = camera; lastWidth = width; lastHeight = height;
      layer.hidden = launcher.hidden = suggestions.button.hidden = false;
      if (reviewId && !dialog.open) {
        const review = pins.find(p => p.spot.id === reviewId);
        if (review) {
          reviewId = null;
          show('board', review.spot, review.button);
        }
      }
      const focalPixels = height * camera.projectionMatrix.elements[5] / 2;
      models.visible = true;
      for (const [index, { spot, pin, tether, point, host }] of pins.entries()) {
        const model = models.children[index];
        let visible = (preview?.id === spot.id || onMap(spot)) && !!host;
        for (let p = host; p && visible; p = p.parent) visible = p.visible;
        center.copy(point);
        center.y += 0.55 + size / 2;
        model.position.copy(center);
        model.scale.setScalar(size);
        model.visible = visible;
        center.applyMatrix4(camera.matrixWorldInverse);
        const depth = -center.z;
        if (!visible || depth < camera.near || depth > camera.far) {
          pin.hidden = true;
          continue;
        }
        // The same projected width as a camera-facing quad of this size in metres.
        const side = size / frameFill * focalPixels / (camera.isPerspectiveCamera ? depth : 1);
        center.applyMatrix4(camera.projectionMatrix);
        const x = (center.x + 1) * width / 2, y = (1 - center.y) * height / 2;
        const half = side / 2;
        pin.hidden = x + half < 0 || x - half > width || y + half < 0 || y - half > height;
        if (pin.hidden) continue;
        pin.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;
        pin.style.setProperty('--crown-pixels', side.toFixed(2) + 'px');
        pin.style.zIndex = Math.round(100000 / depth);
        anchor.copy(point).project(camera);
        tether.hidden = Math.abs(anchor.z) > 1;
        if (!tether.hidden) {
          const dx = (anchor.x + 1) * width / 2 - x, dy = (1 - anchor.y) * height / 2 - y;
          tether.style.width = Math.max(0, Math.hypot(dx, dy) - side * 0.33).toFixed(2) + 'px';
          tether.style.transform = `translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px) rotate(${Math.atan2(-dy, -dx)}rad)`;
        }
      }
    }
    function hide() {
      models.visible = false; previous = null;
      lastCamera = null;
      press = null;
      setHover(null);
      if (!suggestions.button.hidden) suggestions.reset();
      launcher.hidden = layer.hidden = suggestions.button.hidden = true;
      if (dialog.open) dialog.close();
    }

    function countLabel() {
      return pins.filter(p => onMap(p.spot)).length + ' of ' + pins.length + ' on map';
    }
    function spotList() {
      body.innerHTML = '<div class="crown-list-head"><button class="crown-suggest-link" type="button">Suggest a spot</button><span class="crown-count"></span></div>';
      find('.crown-suggest-link').onclick = () => show('suggest');
      suggestions.reviewTools(find('.crown-list-head'));
      const count = find('.crown-count');
      count.textContent = countLabel();
      for (const {spot} of pins) {
        const row = document.createElement('div');
        row.className = 'crown-list-row';
        row.innerHTML = '<button class="crown-list-spot" type="button"><strong></strong><span></span></button><label class="crown-check"><input type="checkbox"></label>';
        const button = row.querySelector('button'), check = row.querySelector('input');
        check.value = spot.id;
        button.firstChild.textContent = spot.name;
        if (editionOf(spot) !== 'standard') {
          const label = document.createElement('small');
          label.className = 'crown-type'; label.dataset.edition = editionOf(spot);
          label.textContent = editions[editionOf(spot)];
          button.firstChild.append(label);
        }
        button.lastChild.textContent = spot.detail;
        button.setAttribute('aria-label', [spot.name, editionOf(spot) !== 'standard' && editions[editionOf(spot)], 'leaderboard'].filter(Boolean).join(' '));
        button.onclick = () => show('board', spot);
        check.checked = onMap(spot);
        check.setAttribute('aria-label', 'Show ' + spot.name + ' on map');
        check.onchange = () => {
          if (spot.suggested) {
            try { MobCrownSuggestions.save({...spot, onMap: check.checked}); }
            catch (_) {
              check.checked = spot.onMap;
              count.textContent = 'This browser could not save the visibility change.';
              return;
            }
            spot.onMap = check.checked;
          } else {
            if (check.checked) enabled.add(spot.id);
            else enabled.delete(spot.id);
            save({ spots: [...enabled] });
          }
          count.textContent = countLabel();
          if (lastCamera) project(lastCamera, lastWidth, lastHeight, lastRoot);
          invalidate();
        };
        body.append(row);
      }
    }
    function realStandings(spot) {
      const board = boardOf(spot);
      if (!board?.entries.length) {
        const empty = document.createElement('p');
        empty.textContent = board ? 'No landed lines recorded yet.' : 'Session standings unavailable.';
        body.append(empty);
        return;
      }
      for (const [i, entry] of board.entries.entries()) {
        if (entry.clipId) { body.append(MobCrownClips.card(entry, i + 1)); continue; }
        const card = document.createElement('article');
        card.className = 'crown-run';
        card.innerHTML = `<div class="crown-run-head"><strong></strong><span class="crown-real">Real</span>
          <span class="crown-run-points"></span></div>
          <p class="crown-line"></p><p class="crown-receipt"></p>`;
        card.querySelector('strong').textContent = '#' + (i + 1) + ' ' + entry.skater;
        card.querySelector('.crown-run-points').textContent = score.format(entry.points) + ' pts';
        card.querySelector('.crown-line').textContent = entry.tricks.map(t =>
          (t.held == null ? t.name : t.name + ' ' + t.held + ' s') + (t.sure === false ? '?' : '')).join(' › ');
        card.querySelector('.crown-receipt').textContent = receipt(entry);
        const videoChoices = document.createElement('div');
        videoChoices.className = 'crown-video-choices';
        let player;
        for (const [label, file] of [['Raw Video', entry.rawVideo], ['Scored Video', entry.scoredVideo]]) {
          if (!file) continue;
          const link = document.createElement('a');
          link.className = 'crown-watch';
          link.href = new URL(file, assets).href;
          link.textContent = label;
          link.onclick = event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            if (!player) {
              player = document.createElement('video');
              player.controls = true;
              player.playsInline = true;
              card.append(player);
            }
            if (player.src !== link.href) player.src = link.href;
            player.setAttribute('aria-label', spot.name + ', try ' + entry.attempt + ', ' + label);
            for (const choice of videoChoices.children) choice.removeAttribute('aria-current');
            link.setAttribute('aria-current', 'true');
            player.play().catch(() => {}); // Native controls allow another play gesture.
          };
          videoChoices.append(link);
        }
        if (videoChoices.childElementCount) card.append(videoChoices);
        body.append(card);
      }
    }
    function standings(spot) {
      const existing = body.querySelector('.crown-clip-box');
      const keepForm = existing?.dataset.spot === spot.id && existing.dataset.shared === String(Boolean(spot.issue));
      const upload = keepForm ? existing : MobCrownClips.form(spot);
      upload.dataset.shared = String(Boolean(spot.issue));
      body.replaceChildren(upload);
      if (spot.suggested) {
        if (judged(spot)) realStandings(spot);
        else body.insertAdjacentHTML('beforeend', '<p>No scores yet.</p>');
        suggestions.details(body, dialog, spot, refreshSuggestions);
        return;
      }
      suggestions.details(body, dialog, spot, refreshSuggestions);
      if (editionOf(spot) === 'royal') {
        const note = document.createElement('p'); note.className = 'crown-condition';
        note.textContent = winner.entry.skater + ' holds the park record crown for the park’s highest judged score: ' + score.format(winner.entry.points) + ' pts.';
        body.append(note);
      }
      if (spot.crown) {
        const note = document.createElement('p');
        note.className = 'crown-condition';
        const holder = spot.runs[0][0];
        note.textContent = spot.crown.goal || holder + ' has defended this score ' + spot.crown.defenses + ' times.';
        body.append(note);
      }
      if (judged(spot)) realStandings(spot);
      body.insertAdjacentHTML('beforeend', '<table class="crown-standings" aria-label="Obstacle leaderboard"><thead><tr><th scope="col">Rank</th><th scope="col">Skater / best trick</th><th scope="col">Points</th></tr></thead><tbody></tbody></table>');
      const tbody = body.querySelector('tbody');
      if (judged(spot)) {
        const table = tbody.parentElement;
        table.classList.add('crown-demo');
        table.removeAttribute('aria-label');
        table.createCaption().textContent = 'Demo skaters';
      }
      spot.runs.forEach(([name, trick, points], i) => {
        const row = tbody.insertRow();
        row.innerHTML = '<td class="crown-rank"></td><td><strong></strong><span></span></td><td class="crown-score"></td>';
        const rank = document.createElement('span');
        rank.textContent = String(i + 1).padStart(2, '0');
        row.cells[0].append(rank);
        if (podium[i] && !judged(spot)) {
          const img = document.createElement('img');
          img.alt = ''; img.dataset.medal = podium[i];
          img.src = thumbnail('f31', img.dataset.medal);
          row.cells[0].append(img);
        }
        row.cells[1].firstChild.textContent = name;
        row.cells[1].lastChild.textContent = trick;
        row.cells[2].textContent = score.format(points);
      });
    }
    function show(view, spot, source) {
      suggestions.reset();
      if (!dialog.open) opener = source || launcher;
      const board = view === 'board';
      const suggesting = view === 'suggest';
      activeSpot = board ? spot : null;
      back.hidden = !board && !suggesting;

      medal.hidden = kicker.hidden = record.hidden = find('.crown-foot').hidden = detail.hidden = !board;
      title.textContent = suggesting ? 'Suggest a spot' : board ? spot.name : 'Park crowns';
      if (board) {
        const previewEdition = editionOf(spot);
        dialog.dataset.edition = previewEdition;
        medal.dataset.medal = previewEdition;
        medal.src = previewEdition === 'royal' ? thumbnail(imperial, 'gold') : thumbnail('f31', 'gold');
        kicker.textContent = {
          standard: 'Obstacle leaderboard',
          challenge: 'Challenge crown',
          defended: 'Hard-to-beat crown',
          royal: 'Park record crown'
        }[previewEdition];
        const points = judged(spot) ? boardOf(spot)?.entries[0]?.points : spot.runs?.[0]?.[2];
        record.hidden = points == null;
        record.querySelector('strong').textContent = points == null ? '' : score.format(points) + ' pts';
        find('.crown-foot span').textContent = judged(spot) ? 'Demo skaters and their points are fictional.' :
          'Demo standings · Fictional skaters and points';
        detail.textContent = spot.detail;
        if (spot.suggested) {
          kicker.textContent = spot.confirmed ? 'Confirmed spot' : 'Suggested spot';
          detail.hidden = true;
          find('.crown-foot span').textContent = spot.detail;
        }
        standings(spot);
        MobCrownClips.sync();
      }
      else if (suggesting) {
        delete dialog.dataset.edition;
        body.replaceChildren(suggestions.form(dialog));
      }
      else {
        delete dialog.dataset.edition;
        spotList();
      }
      if (!dialog.open) dialog.showModal();
      body.scrollTop = 0;
      if (suggesting) body.querySelector('input').focus({preventScroll: true});
      else title.focus({ preventScroll: true });
    }
    launcher.onclick = () => show('spots', null, launcher);
    back.onclick = () => show('spots');
    close.onclick = () => dialog.close();
    dialog.addEventListener('keydown', e => e.stopPropagation());
    dialog.addEventListener('click', e => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
      body.querySelectorAll('video').forEach(video => video.pause());
      if (!launcher.hidden && !suggestions.placing) (opener?.getClientRects().length ? opener : launcher).focus({ preventScroll: true });
    });
    window.addEventListener('orono-spots-updated', refreshSuggestions);
    window.addEventListener('storage', e => {
      if (MobCrownSuggestions.changed(e.key)) refreshSuggestions();
      if (e.key !== storageKey && e.key !== null) return;
      const next = read();
      enabled = enabledIds(next.spots);
      if (lastCamera) project(lastCamera, lastWidth, lastHeight, lastRoot);
      if (find('.crown-count')) spotList();
      if (activeSpot && dialog.open) show('board', activeSpot);
    });
    return { project, hide, tick };
  }
  return { mount };
})();
