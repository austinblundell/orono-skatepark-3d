// Shared clip storage uses the original crown IDs. Only the map's display names and positions change.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const catalog = globalThis.StCloudCrownSpots;
  const oldIds = new Map(catalog.filter((s) => s.redirectTo).map((s) => [s.id, s.redirectTo]));
  function canonical(id) {
    const local = typeof id === 'string' && id.startsWith('st-cloud:') ? id.slice(9) : id;
    return oldIds.get(local) || local;
  }
  const builtIn = catalog.filter((s) => !s.redirectTo);
  const clipStore = window.MobCrownClips;
  const queueId = (id) => 'st-cloud:' + id;
  const queueAliases = (id) => [...oldIds].filter(([, to]) => to === id).map(([from]) => queueId(from));
  const fmt = new Intl.NumberFormat('en-US');
  const idPrefix = 'mob:st-cloud:';
  const movedKey = idPrefix + 'moved-spot:v1:';
  const draftKey = idPrefix + 'suggested-spot:v1:';
  const enabledKey = idPrefix + 'crowns:v2';
  const pinKey = idPrefix + 'pins:v1';
  // Crowns riders add are live on the shared crown board (crowns/rider-crowns.js) under 'st-cloud-model'.
  const riderPark = 'st-cloud-model', riderPlace = 'Heritage Park, St. Cloud, Minnesota';
  const riderShownKey = idPrefix + 'rider-shown:';
  let riders = [];
  const legacyEnabled = read(idPrefix + 'crowns:v1', null);
  const newIds = ['pool-blocks', 'two-stairs', 'stair-bank'];
  const defaults = Array.isArray(legacyEnabled)
    ? [...legacyEnabled.map(canonical), ...(legacyEnabled.length ? newIds : [])]
    : builtIn.map((s) => s.id);
  const enabled = new Set(read(enabledKey, defaults));
  let pinsOn = read(pinKey, true);
  let viewer,
    pendingFocus,
    spots = [],
    ranked = [],
    active,
    opener,
    placing;
  let aimPoint = [0, 0];
  const editions = { standard: 'Obstacle leaderboard', challenge: 'Challenge crown', defended: 'Hard-to-beat crown', royal: 'Park record crown' };
  const medal = (s) => 'crowns/' + (s.edition === 'royal' ? 'imperial.png' : 'f31-gold.png');
  const layer = $('crownLayer'),
    stage = $('stage'),
    viewport = $('viewport');
  const hint = stage.querySelector('.crown-placement'),
    aim = stage.querySelector('.crown-aim');
  const lightbox = document.createElement('dialog');
  lightbox.className = 'crown-dialog';
  lightbox.setAttribute('aria-labelledby', 'crown-title');
  lightbox.innerHTML = `<header class="crown-heading"><div class="crown-tools">
    <button class="crown-back" type="button">‹ All spots</button><span class="crown-location">Heritage Park · St. Cloud</span>
    <button class="crown-close" type="button" aria-label="Close park crowns">×</button></div>
    <div class="crown-title-row"><img class="crown-medal" src="crowns/f31-gold.png" alt="">
    <div><p class="crown-kicker"></p><h2 id="crown-title" tabindex="-1"></h2>
    <p class="crown-record">Crown <strong></strong></p></div></div><p class="crown-detail"></p></header>
    <div class="crown-body"></div>`;
  document.body.append(lightbox);
  const find = (sel) => lightbox.querySelector(sel);
  const body = find('.crown-body'),
    title = find('h2'),
    detail = find('.crown-detail');
  const back = find('.crown-back'),
    record = find('.crown-record');
  const byId = (id) => spots.find((s) => s.id === canonical(id));
  const visible = (s) => (s.suggested || s.rider ? s.onMap : enabled.has(s.id));
  const isPoint = (v, n) =>
    Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x) && Math.abs(x) < 100000);

  function read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
  function remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {}
  }
  function element(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function action(label, fn) {
    const button = element('button', 'crown-suggest-link', label);
    button.type = 'button';
    button.onclick = fn;
    return button;
  }
  function clips(spot) {
    if (!clipStore || spot.suggested) return [];
    if (spot.rider) return clipStore.board({ id: spot.id }, { entries: [] }).entries.sort(clipStore.standingOrder || clipStore.newestFirst);
    return [queueId(spot.id), ...queueAliases(spot.id)]
      .flatMap((id) => clipStore.board({ id }, { entries: [] }).entries)
      .sort(clipStore.standingOrder || clipStore.newestFirst);
  }
  // The old SVG and the survey orthophoto share 1,020 image matches.
  // Keep old saved moves and draft points in their geographic locations.
  const scale = 0.07618,
    a = 1.05900329,
    b = 0.00133003829,
    tx = -42.1130097,
    tz = -250.753775;
  function fromLegacy([x, y]) {
    const wx = (a * x + b * y + tx - 810) * scale,
      wz = (-b * x + a * y + tz - 355) * scale;
    return [wx, viewer?.heightAt(wx, wz) ?? 1, wz];
  }
  function toLegacy([x, , z]) {
    const u = x / scale + 810 - tx,
      v = z / scale + 355 - tz,
      det = a * a + b * b;
    return [(a * u - b * v) / det, (b * u + a * v) / det];
  }
  function readDrafts() {
    let keys;
    try {
      keys = Object.keys(localStorage);
    } catch {
      return [];
    }
    return keys
      .filter((k) => k.startsWith(draftKey))
      .flatMap((k) => {
        const s = read(k, null);
        if (typeof s?.name !== 'string' || !s.name.trim() || !isPoint(s.point, 2)) return [];
        return [
          {
            id: k.slice(draftKey.length),
            name: s.name.trim().slice(0, 60),
            point: isPoint(s.world, 3) ? s.world : fromLegacy(s.point),
            created: s.created || 0,
            onMap: s.onMap !== false,
            suggested: true,
            detail: 'Draft · Saved in this browser',
          },
        ];
      });
  }
  function saveDraft(s) {
    return save(draftKey + s.id, {
      name: s.name,
      point: toLegacy(s.point),
      world: s.point,
      created: s.created,
      onMap: s.onMap,
    });
  }
  function rebuild() {
    const items = builtIn.map((data) => {
      const move = read(movedKey + data.id, null);
      return { ...data, point: isPoint(move, 2) ? fromLegacy(move) : data.point, moved: isPoint(move, 2) };
    });
    const riderSpots = riders
      .filter((c) => isPoint(c.point, 3))
      .map((c) => ({ ...MobRiderCrowns.spotOf(c, riderPlace), onMap: read(riderShownKey + c.id, true) }));
    spots = [...items, ...readDrafts(), ...riderSpots];
    layer.replaceChildren();
    for (const spot of spots) {
      const pin = element('div', 'crown-pin');
      const target = element('button', 'crown-target');
      const tether = element('span', 'crown-tether');
      pin.hidden = true;
      tether.setAttribute('aria-hidden', 'true');
      target.type = 'button';
      target.dataset.spot = spot.id;
      target.onclick = (event) => {
        if (event.detail === 0) show('board', spot, target);
      };
      pin.append(tether, target);
      layer.append(pin);
      Object.assign(spot, { pin, tether, target });
    }
    rank();
    if (active) active = byId(active.id);
    window.__stCloudPreview?.setSpots(spots.filter(visible));
    viewer?.draw();
  }
  function rank() {
    const priority = [
      'bowl',
      'pyramid',
      'six-stair',
      'manual-pad',
      'end-bank',
      'pool-blocks',
      'flat-bar-1',
      'flat-bar-2',
      'corner-quarter',
      'wedge',
    ];
    let winner, best;
    for (const s of spots) {
      s.clips = clips(s);
      for (const entry of s.clips) {
        if (Number.isFinite(entry.points) && (!best || entry.points > best.points ||
            (entry.points === best.points && clipStore.newestFirst(entry, best) < 0))) {
          winner = s;
          best = entry;
        }
      }
    }
    for (const s of spots) {
      s.edition = s === winner ? 'royal' : s.crown?.edition || 'standard';
      s.pin.dataset.edition = s.edition;
      const label = [s.name];
      if (s.edition === 'royal') label.push('Park record');
      else if (!s.clips.length && s.edition !== 'standard') label.push(editions[s.edition]);
      if (s.clips.length) label.push(clipStore.pointsText(s === winner ? best : s.clips[0]));
      s.target.dataset.name = label.join(' · ');
      s.target.setAttribute('aria-label', s.target.dataset.name + ' leaderboard');
    }
    const priorityOf = (s) => {
      const i = priority.indexOf(s.id);
      return i === -1 ? 100 : i;
    };
    ranked = [...spots].sort(
      (l, r) =>
        Number(r === winner) - Number(l === winner) ||
        Number(Boolean(r.clips.length)) - Number(Boolean(l.clips.length)) ||
        priorityOf(l) - priorityOf(r) ||
        l.point[0] - r.point[0] ||
        l.name.localeCompare(r.name),
    );
  }
  function draw() {
    if (!viewer) return;
    layer.hidden = Boolean(!pinsOn || placing || !viewer.showPins());
    const onscreen = [];
    if (!layer.hidden) {
      for (const s of spots) {
        const marker = visible(s) && viewer.projectCrown(s.point);
        s.pin.hidden = !marker;
        if (!marker) continue;
        const { x, y, side, depth, anchor } = marker;
        s.marker = marker;
        s.pin.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`;
        s.pin.style.setProperty('--crown-pixels', side.toFixed(2) + 'px');
        s.pin.style.zIndex = Math.round(100000 / depth);
        s.tether.hidden = !anchor;
        if (anchor) {
          const dx = anchor[0] - x, dy = anchor[1] - y;
          s.tether.style.width = Math.max(0, Math.hypot(dx, dy) - side * 0.33).toFixed(2) + 'px';
          s.tether.style.transform = `translate(${dx.toFixed(2)}px,${dy.toFixed(2)}px) rotate(${Math.atan2(-dy, -dx)}rad)`;
        }
        if (viewer.fallback) {
          if (!s.image) {
            s.image = element('img', 'crown-fallback');
            s.image.alt = '';
            s.target.append(s.image);
          }
          if (s.image.getAttribute('src') !== medal(s)) s.image.src = medal(s);
        }
        onscreen.push(s);
      }
    }
    viewer.placeCrowns(onscreen);
  }
  function exportMarkers(ctx) {
    if (layer.hidden) return;
    for (const s of spots) {
      if (s.pin.hidden || !s.marker) continue;
      const { x, y, side, anchor } = s.marker;
      if (anchor) {
        const dx = x - anchor[0], dy = y - anchor[1];
        const len = Math.hypot(dx, dy);
        if (len > side * 0.33) {
          ctx.beginPath();
          ctx.moveTo(...anchor);
          ctx.lineTo(x - dx / len * side * 0.33, y - dy / len * side * 0.33);
          ctx.lineWidth = 1;
          ctx.strokeStyle = '#ffe5a7';
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(...anchor, 2.5, 0, 2 * Math.PI);
        ctx.fillStyle = getComputedStyle(s.tether, '::before').backgroundColor;
        ctx.fill();
        ctx.strokeStyle = '#342a19';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (s.image?.naturalWidth) ctx.drawImage(s.image, x - side / 2, y - side / 2, side, side);
    }
  }
  function targetAt(event) {
    if (layer.hidden || !event.target.closest('.crown-target')) return null;
    let nearest = null, distance = Infinity;
    for (const target of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (!target.classList.contains('crown-target')) continue;
      const r = target.getBoundingClientRect();
      const d = Math.hypot(event.clientX - r.left - r.width / 2, event.clientY - r.top - r.height / 2);
      if (d < distance) { nearest = target; distance = d; }
    }
    return nearest;
  }
  let hovered;
  function hover(target) {
    if (target === hovered) return;
    hovered?.classList.remove('crown-hovered');
    hovered = target;
    hovered?.classList.add('crown-hovered');
  }
  viewport.addEventListener('pointermove', (e) => {
    if (!e.buttons && e.pointerType !== 'touch') hover(targetAt(e));
  });
  viewport.addEventListener('pointerleave', () => hover(null));
  viewport.addEventListener('pointerdown', () => hover(null));
  function focusSpot(spot) {
    if (viewer) viewer.focus(spot.point, spot.name);
    else pendingFocus = spot.id;
  }
  function directory() {
    body.replaceChildren();
    const head = element('div', 'crown-list-head');
    const count = element('span', 'crown-count');
    const countMap = () => {
      count.textContent = spots.filter(visible).length + ' of ' + spots.length + ' on map';
    };
    head.append(
      action('+ Add a crown', () => show('suggest')),
      count,
    );
    body.append(head);
    countMap();
    for (const s of ranked) {
      const row = element('div', 'crown-list-row'),
        button = element('button', 'crown-list-spot');
      const n = s.clips.length;
      button.append(
        element('strong', '', s.name),
        element(
          'span',
          '',
          n
            ? n + ' clip' + (n === 1 ? '' : 's') + ' · ' + clipStore.pointsText(s.clips[0])
            : s.detail,
        ),
      );
      button.type = 'button';
      button.dataset.board = s.id;
      if (s.edition !== 'standard') {
        const badge = element('small', 'crown-type', editions[s.edition]);
        badge.dataset.edition = s.edition;
        button.firstElementChild.append(badge);
      }
      button.onclick = () => show('board', s);
      const label = element('label', 'crown-check'),
        cb = element('input');
      cb.type = 'checkbox';
      cb.checked = visible(s);
      cb.setAttribute('aria-label', 'Show ' + s.name + ' on map');
      cb.onchange = () => {
        if (s.rider) {
          s.onMap = cb.checked;
          save(riderShownKey + s.sid, cb.checked);
        } else if (s.suggested) {
          s.onMap = cb.checked;
          if (!saveDraft(s)) {
            cb.checked = s.onMap = !cb.checked;
            return;
          }
        } else {
          if (cb.checked) enabled.add(s.id);
          else enabled.delete(s.id);
          save(enabledKey, [...enabled]);
        }
        countMap();
        viewer?.draw();
      };
      label.append(cb);
      row.append(button, label);
      body.append(row);
    }
  }
  function standings(s) {
    const existing = body.querySelector('.crown-clip-box');
    const uploadId = s.rider ? s.id : queueId(s.id);
    const upload =
      !s.suggested &&
      (existing?.dataset.spot === uploadId
        ? existing
        : clipStore?.form(s.rider ? { id: s.id, place: s.place } : { id: queueId(s.id), previousIds: queueAliases(s.id) }));
    // Keep the live file input and in-progress upload attached while the feed refreshes.
    if (upload && existing === upload) {
      while (upload.previousSibling) upload.previousSibling.remove();
      while (upload.nextSibling) upload.nextSibling.remove();
    } else {
      body.replaceChildren();
      if (upload) body.append(upload);
    }
    if (!s.suggested && !upload) body.append(element('p', '', 'Clip uploads are unavailable.'));
    for (const [i, entry] of s.clips.entries()) {
      const heading = clipStore.needsVotes?.(s.clips, i);
      if (heading) body.append(heading);
      body.append(clipStore.card(entry, i + 1));
    }
    const actions = element('div', 'crown-review-actions');
    actions.append(
      action('Find on map', () => {
        lightbox.close();
        focusSpot(s);
      }),
    );
    if (s.rider) {
      body.append(actions);
      body.append(MobRiderCrowns.details(s, { onMove: (spot) => begin(spot.name, spot), onChanged: () => loadRiders() }));
      return;
    }
    actions.append(action(s.suggested ? 'Edit position' : 'Suggest a move', () => begin(s.name, s)));
    if (s.moved)
      actions.append(
        action('Reset position', () => {
          remove(movedKey + s.id);
          rebuild();
          show('board', byId(s.id));
        }),
      );
    if (s.suggested)
      actions.append(
        action('Remove suggestion', () => {
          remove(draftKey + s.id);
          rebuild();
          show('spots');
        }),
      );
    body.append(actions);
    if (s.suggested) {
      body.append(element('p', '', 'This draft is saved in this browser.'));
      return;
    }
    if (s.crown?.goal) body.append(element('p', 'crown-condition', s.crown.goal));
  }
  function suggestion() {
    if (window.MobRiderCrowns) {
      body.replaceChildren(MobRiderCrowns.addForm((name, by) => begin(name, null, by)));
      return;
    }
    body.innerHTML =
      '<form class="crown-suggestion-form"><label>Spot name<input maxlength="60" required></label><p>Name the spot, then tap its surface on the map. Drafts stay in this browser.</p><button type="submit">Choose location</button></form>';
    const form = body.firstElementChild,
      input = form.querySelector('input');
    input.oninput = () => input.setCustomValidity('');
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value.trim()) begin(input.value.trim());
      else {
        input.setCustomValidity('Enter a spot name.');
        input.reportValidity();
      }
    };
  }
  function showEdition(s) {
    lightbox.dataset.edition = s.edition;
    find('.crown-medal').src = medal(s);
    find('.crown-kicker').textContent = s.rider ? 'Rider crown' : s.suggested ? 'Suggested spot' : editions[s.edition];
  }
  let view = 'spots';
  function show(next, s, source, refresh = false) {
    if (placing) endPlace();
    if (!lightbox.open) opener = source || $('parkCrowns');
    view = next;
    active = next === 'board' ? s : null;
    back.hidden = next === 'spots';
    find('.crown-medal').hidden = find('.crown-kicker').hidden = detail.hidden = !active;
    record.hidden = !active || !s?.clips.length;
    if (active) {
      showEdition(s);
      title.textContent = s.name;
      detail.textContent = s.detail;
      record.querySelector('strong').textContent = s.clips.length ? clipStore.pointsText(s.clips[0]) : '';
      standings(s);
    } else {
      delete lightbox.dataset.edition;
      title.textContent = next === 'suggest' ? 'Add a crown' : 'Park crowns';
      if (next === 'suggest') suggestion();
      else directory();
    }
    if (!lightbox.open) {
      lightbox.showModal();
      viewer?.draw();
    }
    if (!refresh) {
      body.scrollTop = 0;
      (next === 'suggest' ? body.querySelector('input') : title).focus({ preventScroll: true });
    }
    if (next !== 'suggest') clipStore?.sync();
  }
  function endPlace() {
    placing = null;
    stage.classList.remove('crown-placing');
    hint.hidden = aim.hidden = true;
    viewer?.draw();
  }
  function begin(name, spot, by = '') {
    if (!viewer) {
      body.append(element('p', '', 'The map is opening. Try again in a moment.'));
      return;
    }
    if (!viewer.showPins()) viewer.overview();
    viewer.stopMeasuring();
    placing = { name, spot, by };
    lightbox.close();
    stage.classList.add('crown-placing');
    hint.hidden = aim.hidden = false;
    hint.firstElementChild.textContent = 'Place “' + name + '” on the map.';
    aimPoint = [viewport.clientWidth / 2, viewport.clientHeight / 2];
    moveAim();
    aim.focus({ preventScroll: true });
    viewer.draw();
  }
  function moveAim() {
    aim.style.left = aimPoint[0] + 'px';
    aim.style.top = aimPoint[1] + 'px';
  }
  function place(hit) {
    if (!placing) return false;
    if (!hit) {
      hint.firstElementChild.textContent = 'Choose a surface inside the map.';
      return true;
    }
    const { name, spot, by } = placing;
    const point = hit.point;
    if (window.MobRiderCrowns && (!spot || spot.rider)) {
      placeRider(name, spot, by, point);
      return true;
    }
    const id = spot?.id || 'suggested-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    const ok =
      spot && !spot.suggested
        ? save(movedKey + id, toLegacy(point))
        : saveDraft({ id, name, point, created: spot?.created || Date.now(), onMap: spot?.onMap !== false });
    if (!ok) {
      hint.firstElementChild.textContent = 'This browser could not save the spot.';
      return true;
    }
    endPlace();
    rebuild();
    show('board', byId(id));
    return true;
  }
  // New crowns and moves of rider crowns go to the shared crown board and are live at once.
  async function placeRider(name, spot, by, point) {
    hint.firstElementChild.textContent = (spot ? 'Moving “' : 'Placing “') + name + '”…';
    try {
      const id = spot
        ? (await MobRiderCrowns.edit(spot, { point }), spot.id)
        : 'board:' + (await MobRiderCrowns.place({ park: riderPark, name, by, point })).id;
      endPlace();
      await loadRiders();
      const placed = byId(id);
      if (placed) show('board', placed);
    } catch (error) {
      hint.firstElementChild.textContent = error.message;
    }
  }
  async function loadRiders() {
    if (!window.MobRiderCrowns) return;
    try {
      riders = await MobRiderCrowns.list(riderPark);
    } catch {
      return;
    }
    rebuild();
    if (lightbox.open && view !== 'suggest') {
      const selected = active && byId(active.id);
      if (active && !selected) show('spots', null, null, true);
      else show(view, selected, null, true);
    }
  }
  hint.querySelector('button').onclick = () => {
    const s = placing?.spot;
    endPlace();
    if (s) show('board', s);
  };
  aim.onkeydown = (e) => {
    const step = e.shiftKey ? 1 : 8;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[
      e.key
    ];
    if (delta) {
      e.preventDefault();
      aimPoint = aimPoint.map((v, i) =>
        Math.max(1, Math.min(v + delta[i], (i ? viewport.clientHeight : viewport.clientWidth) - 1)),
      );
      moveAim();
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      place(viewer.pick(...aimPoint));
    }
    if (e.key === 'Escape') hint.querySelector('button').click();
  };
  function tap(hit) {
    if (placing) return place(hit);
    if (!pinsOn || !hit || !viewer.showPins()) return;
    const named = byId(hit.spot);
    if (named && visible(named) && !named.moved) {
      show('board', named);
      return;
    }
    const [x, y, z] = hit.point;
    const near = spots
      .filter(visible)
      .map((s) => [s, Math.hypot(x - s.point[0], y - s.point[1], z - s.point[2])])
      .filter(([, d]) => d < 0.85)
      .sort((a, b) => a[1] - b[1])[0];
    if (near) show('board', near[0]);
  }
  $('parkCrowns').onclick = () => show('spots', null, $('parkCrowns'));
  $('togglePins').setAttribute('aria-pressed', String(pinsOn));
  $('togglePins').onclick = () => {
    pinsOn = !pinsOn;
    save(pinKey, pinsOn);
    $('togglePins').setAttribute('aria-pressed', String(pinsOn));
    window.__stCloudPreview?.setCrownsVisible(pinsOn);
    viewer?.draw();
  };
  back.onclick = () => show('spots');
  find('.crown-close').onclick = () => lightbox.close();
  lightbox.addEventListener('close', () => {
    viewer?.draw();
    active = null;
    body.querySelectorAll('video').forEach((v) => v.pause());
    // Like Orono: hand focus back only while the Park crowns button shows. On the park page look it is hidden, and a
    // focused crown drew a dark ring and its name over the map after the card closed (user, 2026-12-11).
    if (!placing && $('parkCrowns').getClientRects().length) (opener?.getClientRects().length ? opener : $('parkCrowns')).focus({ preventScroll: true });
  });
  lightbox.addEventListener('click', (e) => {
    if (e.target !== lightbox) return;
    const r = lightbox.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) lightbox.close();
  });
  window.addEventListener('orono-clip-scores', () => {
    const before = active && JSON.stringify(active.clips);
    const edition = active?.edition;
    rank();
    window.__stCloudPreview?.setSpots(spots.filter(visible));
    viewer?.draw();
    if (!lightbox.open || view === 'suggest') return;
    const selected = active && byId(active.id);
    if (!selected || before !== JSON.stringify(selected.clips)) show(view, selected, null, true);
    else if (edition !== selected.edition) showEdition(selected);
  });
  window.addEventListener('focus', () => clipStore?.sync());
  // Park page controls (crowns/park-shell.js): park switcher, Labels (crown names) and Fullscreen.
  if (window.MobParkShell) {
    MobParkShell.picker($('parkPick'), 'st-cloud');
    MobParkShell.toggle($('psLabels'), null, (on) => $('stage').classList.toggle('labels-on', on), false);
    MobParkShell.fullscreen($('psFull'), () => viewer?.draw());
  }
  rebuild();
  // + Add a crown, Upload a clip and Vote sit in the header from the start.
  const top =
    window.MobRiderCrowns &&
    MobRiderCrowns.actions($('park-bar') || $('parkCrowns').parentElement, {
      buttonClass: $('park-bar') ? 'ps-action' : 'park-act',
      addClass: $('park-bar') ? 'ps-action add' : 'park-act',
      crowns: () => ranked.map((s) => ({ spot: s, name: s.name, detail: s.detail })).filter((c) => !c.spot.suggested),
      add: () => show('suggest', null, top.addButton),
      open: (s) => show('board', s, top.upload),
    });
  if (top && !$('park-bar')) $('parkCrowns').after(top.wrap);
  const params = new URLSearchParams(location.search);
  const wanted = byId(params.get('spot') || params.get('reviewSpot'));
  if (wanted) {
    pendingFocus = wanted.id;
    show('board', wanted);
  }
  clipStore?.sync();
  loadRiders().then(() => {
    const crown = byId(params.get('crown'));
    if (crown && !lightbox.open) show('board', crown);
  });
  window.__stCloudPreview?.onCrownClick((s) => {
    const found = byId(s.id);
    if (found) show('board', found);
  });
  window.HeritageCrowns = {
    draw,
    exportMarkers,
    targetAt,
    openSpot(id) {
      const s = byId(id);
      if (s) show('board', s);
    },
    openTarget(target) {
      const s = byId(target?.dataset.spot);
      if (s && !layer.hidden && !s.pin.hidden) show('board', s, s.target);
    },
    get boardOpen() { return lightbox.open; },
    tap,
    get placing() {
      return !!placing;
    },
    attach(map) {
      viewer = map;
      rebuild();
      if (pendingFocus) {
        const s = byId(pendingFocus);
        pendingFocus = null;
        if (s) focusSpot(s);
      }
      viewer.draw();
    },
  };
})();
