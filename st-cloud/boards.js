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
  let focusId = '',
    aimPoint = [0, 0];
  const layer = $('crownLayer'),
    leaders = $('leaders'),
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
    <p class="crown-record">Score to beat <strong></strong></p></div></div><p class="crown-detail"></p></header>
    <div class="crown-body"></div><footer class="crown-foot" hidden>Demo standings · Fictional skaters and points</footer>`;
  document.body.append(lightbox);
  const find = (sel) => lightbox.querySelector(sel);
  const body = find('.crown-body'),
    title = find('h2'),
    detail = find('.crown-detail');
  const back = find('.crown-back'),
    record = find('.crown-record'),
    foot = find('.crown-foot');
  const byId = (id) => spots.find((s) => s.id === canonical(id));
  const visible = (s) => (s.suggested ? s.onMap : enabled.has(s.id));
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
    return [queueId(spot.id), ...queueAliases(spot.id)]
      .flatMap((id) => clipStore.board({ id }, { entries: [] }).entries)
      .sort((a, b) => b.points - a.points);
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
            runs: [],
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
    spots = [...items, ...readDrafts()];
    layer.replaceChildren();
    for (const spot of spots) {
      const pin = element('button', 'map-pin');
      pin.type = 'button';
      pin.dataset.spot = spot.id;
      pin.dataset.name = spot.name;
      pin.setAttribute('aria-label', spot.name + ' leaderboard');
      const img = element('img');
      img.src = 'crowns/f31-gold.png';
      img.alt = '';
      pin.append(img, element('span', '', spot.name));
      pin.onclick = () => show('board', spot, pin);
      spot.pin = pin;
      layer.append(pin);
    }
    rank();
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
    for (const s of spots) {
      s.clips = clips(s);
      s.pin.dataset.reviewed = String(s.clips.length > 0);
    }
    const priorityOf = (s) => {
      const i = priority.indexOf(s.id);
      return i === -1 ? 100 : i;
    };
    ranked = [...spots].sort(
      (l, r) =>
        Number(Boolean(r.clips.length)) - Number(Boolean(l.clips.length)) ||
        priorityOf(l) - priorityOf(r) ||
        l.point[0] - r.point[0] ||
        l.name.localeCompare(r.name),
    );
  }
  function draw() {
    if (!viewer) return;
    const hidden = !pinsOn || placing || !viewer.showPins();
    layer.hidden = leaders.hidden = Boolean(hidden);
    if (hidden) return;
    const w = viewport.clientWidth,
      h = viewport.clientHeight;
    const placed = [],
      lines = [],
      dots = [];
    const close = viewer.closeUp();
    const project = viewer.project;
    const named = w < 520 ? 2 : w < 900 ? 4 : 7;
    let labels = 0;
    const blocked = [];
    const bounds = viewport.getBoundingClientRect();
    for (const e of [
      stage.querySelector('.stage-head'),
      stage.querySelector('.north'),
      ...stage.querySelectorAll('.tool-group'),
      $('reference-tools'),
    ]) {
      if (e.hidden) continue;
      const r = e.getBoundingClientRect();
      blocked.push([r.left - bounds.left, r.top - bounds.top, r.right - bounds.left, r.bottom - bounds.top]);
    }
    const rectHits = (r, other) =>
      r[0] < other[2] + 2 && r[2] + 2 > other[0] && r[1] < other[3] + 2 && r[3] + 2 > other[1];
    for (const spot of focusId
      ? [...ranked].sort((l, r) => Number(r.id === focusId) - Number(l.id === focusId))
      : ranked) {
      const pos = visible(spot) && project(spot.point);
      const pin = spot.pin;
      if (!pos || pos[0] < 5 || pos[0] > w - 5 || pos[1] < 5 || pos[1] > h - 5) {
        pin.hidden = true;
        continue;
      }
      const [x, y] = pos;
      const labelWidth = spot.labelWidth;
      const prominent = spot.clips.length || spot.id === focusId;
      let box,
        shape,
        cx = x,
        cy = y;
      const clear = (rect) =>
        rect[0] >= 2 &&
        rect[2] <= w - 2 &&
        rect[1] >= 2 &&
        rect[3] <= h - 2 &&
        !blocked.some((other) => rectHits(rect, other)) &&
        !placed.some((other) => rectHits(rect, other));
      const shapes = labels < named || prominent || close ? ['label', 'badge', 'dot'] : ['badge', 'dot'];
      for (const style of shapes) {
        const width = style === 'label' ? labelWidth : style === 'badge' ? 22 : 10,
          height = style === 'dot' ? 10 : 22;
        const offsets =
          style === 'dot'
            ? [
                [0, 0],
                [-12, 0],
                [12, 0],
                [0, -12],
                [0, 12],
              ]
            : style === 'badge'
              ? [
                  [0, -14],
                  [0, 14],
                  [-19, -12],
                  [19, -12],
                  [-20, 8],
                  [20, 8],
                  [0, 0],
                ]
              : [
                  [0, -20],
                  [0, 20],
                  [width / 2 + 8, -9],
                  [-width / 2 - 8, -9],
                  [0, -34],
                  [0, 34],
                ];
        for (const [dx, dy] of offsets) {
          const rect = [x + dx - width / 2, y + dy - height / 2, x + dx + width / 2, y + dy + height / 2];
          if (clear(rect)) {
            box = rect;
            shape = style;
            cx = x + dx;
            cy = y + dy;
            break;
          }
        }
        if (box) break;
      }
      if (!box) {
        pin.hidden = true;
        continue;
      }
      placed.push(box);
      pin.hidden = false;
      pin.dataset.shape = shape;
      pin.style.left = cx.toFixed(2) + 'px';
      pin.style.top = cy.toFixed(2) + 'px';
      if (shape === 'label') labels++;
      if (Math.hypot(cx - x, cy - y) > 5) {
        dots.push('M' + (x - 2).toFixed(1) + ' ' + y.toFixed(1) + 'a2 2 0 1 0 4 0a2 2 0 1 0 -4 0');
        lines.push('M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'L' + cx.toFixed(1) + ' ' + cy.toFixed(1));
      }
    }
    leaders.firstElementChild.setAttribute('d', lines.join(''));
    leaders.lastElementChild.setAttribute('d', dots.join(''));
  }
  function labelWidths() {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '650 11px ' + getComputedStyle(document.body).fontFamily;
    for (const s of spots) s.labelWidth = Math.ceil(ctx.measureText(s.name).width) + 34;
  }
  function focusSpot(spot) {
    focusId = spot.id;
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
      action('Suggest a spot', () => show('suggest')),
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
            ? n + ' reviewed clip' + (n === 1 ? '' : 's') + ' · ' + fmt.format(s.clips[0].points) + ' pts'
            : s.detail,
        ),
      );
      button.type = 'button';
      button.dataset.board = s.id;
      button.onclick = () => show('board', s);
      const label = element('label', 'crown-check'),
        cb = element('input');
      cb.type = 'checkbox';
      cb.checked = visible(s);
      cb.setAttribute('aria-label', 'Show ' + s.name + ' on map');
      cb.onchange = () => {
        if (s.suggested) {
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
    const upload =
      !s.suggested &&
      (existing?.dataset.spot === queueId(s.id)
        ? existing
        : clipStore?.form({ id: queueId(s.id), previousIds: queueAliases(s.id) }));
    // Keep the live file input and in-progress upload attached while the feed refreshes.
    if (upload && existing === upload) {
      while (upload.previousSibling) upload.previousSibling.remove();
      while (upload.nextSibling) upload.nextSibling.remove();
    } else {
      body.replaceChildren();
      if (upload) body.append(upload);
    }
    if (!s.suggested && !upload) body.append(element('p', '', 'Clip uploads are unavailable.'));
    for (const [i, entry] of s.clips.entries()) body.append(clipStore.card(entry, i + 1));
    const actions = element('div', 'crown-review-actions');
    actions.append(
      action('Find on map', () => {
        lightbox.close();
        focusSpot(s);
      }),
    );
    actions.append(action(s.suggested ? 'Edit position' : 'Suggest a move', () => begin(s.name, s)));
    if (s.moved)
      actions.append(
        action('Reset position', () => {
          remove(movedKey + s.id);
          refreshSpots();
          show('board', byId(s.id));
        }),
      );
    if (s.suggested)
      actions.append(
        action('Remove suggestion', () => {
          remove(draftKey + s.id);
          refreshSpots();
          show('spots');
        }),
      );
    body.append(actions);
    if (s.suggested) {
      body.append(element('p', '', 'This draft is saved in this browser.'));
      return;
    }
    if (s.crown?.goal) body.append(element('p', 'crown-condition', s.crown.goal));
    if (!s.runs?.length) {
      if (!s.clips.length) body.append(element('p', '', 'No reviewed clips yet.'));
      return;
    }
    const table = element('table', 'crown-standings');
    table.createCaption().textContent = 'Demo standings';
    const tr = table.createTHead().insertRow();
    for (const heading of ['Rank', 'Skater / best trick', 'Points']) {
      const th = element('th', '', heading);
      th.scope = 'col';
      tr.append(th);
    }
    const tb = table.createTBody();
    s.runs.forEach(([name, trick, score], i) => {
      const row = tb.insertRow(),
        rankCell = row.insertCell(),
        skater = row.insertCell(),
        pts = row.insertCell();
      rankCell.className = 'crown-rank';
      rankCell.append(element('span', '', String(i + 1).padStart(2, '0')));
      if (i < 3 && !s.clips.length) {
        const img = element('img');
        img.alt = '';
        img.dataset.medal = ['gold', 'silver', 'copper'][i];
        img.src = 'crowns/f31-' + img.dataset.medal + '.png';
        rankCell.append(img);
      }
      skater.append(element('strong', '', name), element('span', '', trick));
      pts.className = 'crown-score';
      pts.textContent = fmt.format(score);
    });
    body.append(table);
  }
  function suggestion() {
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
  let view = 'spots';
  function show(next, s, source, refresh = false) {
    if (placing) endPlace();
    if (!lightbox.open) opener = source || $('parkCrowns');
    view = next;
    active = next === 'board' ? s : null;
    back.hidden = next === 'spots';
    find('.crown-medal').hidden = find('.crown-kicker').hidden = detail.hidden = !active;
    record.hidden = !active || !s?.clips.length;
    foot.hidden = !active || !s.runs?.length;
    if (active) {
      const type = s.crown?.edition || 'standard';
      lightbox.dataset.edition = type;
      find('.crown-kicker').textContent = s.suggested
        ? 'Suggested spot'
        : type === 'challenge'
          ? 'Challenge crown'
          : 'Obstacle leaderboard';
      title.textContent = s.name;
      detail.textContent = s.detail;
      record.querySelector('strong').textContent = s.clips.length ? fmt.format(s.clips[0].points) + ' pts' : '';
      standings(s);
    } else {
      delete lightbox.dataset.edition;
      title.textContent = next === 'suggest' ? 'Suggest a spot' : 'Park crowns';
      if (next === 'suggest') suggestion();
      else directory();
    }
    if (!lightbox.open) lightbox.showModal();
    if (!refresh) {
      body.scrollTop = 0;
      (next === 'suggest' ? body.querySelector('input') : title).focus({ preventScroll: true });
    }
    if (next !== 'suggest') clipStore?.sync();
  }
  function refreshSpots() {
    rebuild();
    labelWidths();
  }
  function endPlace() {
    placing = null;
    stage.classList.remove('crown-placing');
    hint.hidden = aim.hidden = true;
    viewer?.draw();
  }
  function begin(name, spot) {
    if (!viewer) {
      body.append(element('p', '', 'The map is opening. Try again in a moment.'));
      return;
    }
    if (!viewer.showPins()) viewer.overview();
    viewer.stopMeasuring();
    placing = { name, spot };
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
    const { name, spot } = placing;
    const point = hit.point;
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
    refreshSpots();
    focusId = id;
    show('board', byId(id));
    return true;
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
    viewer?.draw();
  };
  back.onclick = () => show('spots');
  find('.crown-close').onclick = () => lightbox.close();
  lightbox.addEventListener('close', () => {
    active = null;
    body.querySelectorAll('video').forEach((v) => v.pause());
    if (!placing) (opener?.getClientRects().length ? opener : $('parkCrowns')).focus({ preventScroll: true });
  });
  lightbox.addEventListener('click', (e) => {
    if (e.target !== lightbox) return;
    const r = lightbox.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) lightbox.close();
  });
  window.addEventListener('orono-clip-scores', () => {
    const before = active && JSON.stringify(active.clips);
    rank();
    viewer?.draw();
    if (!lightbox.open || view === 'suggest') return;
    const selected = active && byId(active.id);
    if (!selected || before !== JSON.stringify(selected.clips)) show(view, selected, null, true);
  });
  window.addEventListener('focus', () => clipStore?.sync());
  $('parkPick').onchange = (e) => {
    location.href = new URL(e.target.value, location.href).href;
  };
  window.addEventListener('pageshow', () => {
    $('parkPick').value = 'st-cloud.html';
  });
  refreshSpots();
  document.fonts?.ready.then(() => {
    labelWidths();
    viewer?.draw();
  });
  const params = new URLSearchParams(location.search);
  const wanted = byId(params.get('spot') || params.get('reviewSpot'));
  if (wanted) {
    pendingFocus = wanted.id;
    show('board', wanted);
  }
  clipStore?.sync();
  window.HeritageCrowns = {
    draw,
    tap,
    get placing() {
      return !!placing;
    },
    attach(map) {
      viewer = map;
      refreshSpots();
      if (pendingFocus) {
        const s = byId(pendingFocus);
        pendingFocus = null;
        if (s) focusSpot(s);
      }
      viewer.draw();
    },
  };
})();
