// Rider crowns on the hand-built park pages (Orono, St. Cloud, 3rd Lair), and the buttons every park page shows at
// the top: + Add a crown, Upload a clip and Vote.
//
// A rider crown lives on the shared crown board (submission-worker/crown-board.mjs) under the park id
// '<park>-model'. It is live for everyone as soon as it is placed, takes clips as 'board:<crown id>', and riders
// can flag it: three flags from different riders take it down (no owner review). It carries its spot on the page's 3D
// model ({point, mesh}) instead of a map position. The phone that placed it keeps an edit key, so it can rename,
// move or remove it; the Google 3D page (crowns-3d/) uses the same keys and the same "credit to" name.
window.MobRiderCrowns = (() => {
  const endpoint = (['localhost', '127.0.0.1'].includes(location.hostname) && window.MobLidarScans?.crownsEndpoint)
    || 'https://orono-crown-submissions.submission-worker.workers.dev/crowns';
  const byKey = 'mob:g3d:by';
  const editorKey = id => 'mob:g3d:editor:c-' + id;
  const flaggedKey = 'mob:rider-crowns:flagged';
  const inSub = /\/(third-lair|crowns-3d)\//.test(location.pathname);
  const rootPrefix = inSub ? '../' : '';
  const voteURL = new URL(rootPrefix + 'vote.html', location.href).href;
  const scansURL = () => {
    const p = location.pathname;
    if (p.endsWith('/orono.html')) return new URL('scan.html?id=builtin:orono&compare=pick', location.href).href;
    if (p.endsWith('/st-cloud.html')) return new URL('scan.html?id=builtin:st-cloud&compare=pick', location.href).href;
    if (p.includes('/third-lair/')) return new URL('../scan.html?id=builtin:third-lair&compare=pick', location.href).href;
    const park = new URLSearchParams(location.search).get('park');
    return new URL(rootPrefix + 'scans.html' + (park ? '?upload=1&park=' + encodeURIComponent(park) : ''), location.href).href;
  };
  const FLAGS = [['not-an-obstacle', 'Not a real obstacle'], ['duplicate', 'Duplicate'], ['wrong-spot', 'Wrong spot'], ['bad-name', 'Bad name']];
  const store = {
    get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
    drop(key) { try { localStorage.removeItem(key); } catch {} },
  };
  function el(tag, attrs = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) node[k] = v;
      else if (k === 'class') node.className = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...kids.flat().filter(k => k != null && k !== false));
    return node;
  }
  async function call(path, options) {
    let response;
    try { response = await fetch(endpoint + path, {credentials: 'omit', cache: 'no-store', ...options}); }
    catch { throw Error('Could not reach the crown board. Check your connection and try again.'); }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(body.message || 'The crown board is busy. Try again in a minute.');
    return body;
  }
  const post = (path, data) => call(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});

  // A board crown as a spot the park pages can draw, list and send clips to.
  function spotOf(crown, place) {
    return {id: 'board:' + crown.id, sid: crown.id, name: crown.name, by: crown.by, created: crown.created,
      point: crown.point, mesh: crown.mesh, rider: true, place,
      detail: 'Placed by ' + (crown.by || 'a rider')};
  }
  async function list(park) { return (await call('?park=' + encodeURIComponent(park))).crowns || []; }
  async function place({park, name, by, point, mesh}) {
    store.set(byKey, by || '');
    const body = await post('', {park, name, by: by || '', point, ...(mesh ? {mesh} : {})});
    if (body.editKey) store.set(editorKey(body.crown.id), body.editKey);
    return body.crown;
  }
  const canEdit = spot => !!store.get(editorKey(spot.sid), '');
  async function edit(spot, changes) {
    return (await post('/edit', {id: spot.sid, editKey: store.get(editorKey(spot.sid), ''), action: 'save', ...changes})).crown;
  }
  async function remove(spot) {
    await post('/edit', {id: spot.sid, editKey: store.get(editorKey(spot.sid), ''), action: 'delete'});
    store.drop(editorKey(spot.sid));
  }

  // "Crown name" and "Credit to" before the rider taps the model.
  function addForm(onChoose, {cls = 'crown-suggestion-form', intro = 'Name the obstacle, then tap its spot on the 3D map.'} = {}) {
    const name = el('input', {type: 'text', maxlength: 60, required: true, placeholder: 'e.g. Hubba ledge'});
    const by = el('input', {type: 'text', maxlength: 40, autocomplete: 'nickname', placeholder: 'Your skater name', value: store.get(byKey, '')});
    const form = el('form', {class: cls},
      el('label', {}, 'Crown name', name), el('label', {}, 'Credit to', by), el('p', {}, intro),
      el('button', {type: 'submit'}, 'Choose the spot'));
    name.oninput = () => name.setCustomValidity('');
    form.onsubmit = e => {
      e.preventDefault();
      if (!name.value.trim()) { name.setCustomValidity('Name the crown.'); name.reportValidity(); return; }
      store.set(byKey, by.value.trim());
      onChoose(name.value.trim().slice(0, 60), by.value.trim().slice(0, 40));
    };
    return form;
  }

  // Credit line, owner tools (rename, move, remove) and the flag button for one rider crown.
  function details(spot, {onMove, onChanged, linkClass = 'crown-suggest-link'}) {
    const box = el('div', {class: 'rider-crown'});
    const when = spot.created ? ' on ' + new Date(spot.created).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'}) : '';
    box.append(el('p', {class: 'rider-crown-credit'}, 'Placed by ' + (spot.by || 'a rider') + when + '.'));
    const status = el('p', {class: 'rider-crown-status', role: 'status'});
    const action = (label, run) => el('button', {type: 'button', class: linkClass, onclick: run}, label);
    if (canEdit(spot)) {
      const tools = el('div', {class: 'crown-review-actions'},
        action('Rename', () => {
          const input = el('input', {type: 'text', maxlength: 60, value: spot.name, 'aria-label': 'Crown name'});
          const form = el('form', {class: 'rider-crown-rename', onsubmit: async e => {
            e.preventDefault();
            if (!input.value.trim()) return;
            try { await edit(spot, {name: input.value.trim()}); onChanged?.(); }
            catch (err) { status.textContent = err.message; }
          }}, input, el('button', {type: 'submit', class: linkClass}, 'Save'));
          tools.replaceWith(form); input.focus();
        }),
        action('Move', () => onMove?.(spot)),
        action('Remove', async e => {
          if (!confirm('Remove “' + spot.name + '” for everyone?')) return;
          e.currentTarget.disabled = true;
          try { await remove(spot); onChanged?.(); }
          catch (err) { status.textContent = err.message; e.currentTarget.disabled = false; }
        }));
      box.append(tools);
    }
    const flagged = new Set(store.get(flaggedKey, []));
    if (flagged.has(spot.sid)) box.append(el('p', {class: 'rider-crown-credit'}, 'You flagged this crown. Three flags from different riders take a crown off the map.'));
    else {
      const flag = el('div', {class: 'crown-review-actions'});
      const open = action('Flag this crown', () => flag.replaceChildren(el('span', {}, 'What’s wrong? '),
        ...FLAGS.map(([reason, label]) => action(label, async () => {
          try {
            await post('/flag', {id: spot.sid, reason});
            store.set(flaggedKey, [...flagged, spot.sid]);
            flag.replaceChildren(el('span', {}, 'Thanks. Three flags from different riders take a crown off the map.'));
            onChanged?.('flagged');
          } catch (err) { status.textContent = err.message; }
        })), action('Cancel', () => flag.replaceChildren(open))));
      flag.append(open);
      box.append(flag);
    }
    box.append(status);
    return box;
  }

  // ---------- the buttons at the top of every park page ----------
  const css = `.mob-park-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.mob-park-actions a{text-decoration:none;color:inherit}
dialog.mob-clip-pick{width:min(420px,94vw);max-height:min(80dvh,640px);padding:0;border:1px solid #4a4b45;border-radius:14px;background:#1f201d;color:#f4f2e9;font:15px/1.45 system-ui,-apple-system,sans-serif;box-shadow:0 20px 80px #0009}
dialog.mob-clip-pick::backdrop{background:#0d0e0c99}
.mob-clip-pick header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px 10px;border-bottom:1px solid #3a3b37}
.mob-clip-pick h2{margin:0;font-size:18px}
.mob-clip-pick header button{border:0;background:none;color:inherit;font-size:24px;line-height:1;cursor:pointer;padding:2px 6px}
.mob-clip-pick .mob-pick-body{padding:10px 16px 16px;overflow:auto;max-height:calc(min(80dvh,640px) - 60px)}
.mob-clip-pick p{margin:0 0 10px;color:#aeaea5;font-size:13.5px}
.mob-clip-pick input[type=search]{width:100%;box-sizing:border-box;margin:0 0 8px;padding:9px 11px;border:1px solid #5a5b54;border-radius:9px;background:#151613;color:inherit;font:inherit}
.mob-clip-pick .mob-pick-row{display:block;width:100%;padding:10px 12px;margin:0 0 6px;border:1px solid #45463f;border-radius:10px;background:#2a2b27;color:inherit;text-align:left;font:inherit;cursor:pointer}
.mob-clip-pick .mob-pick-row:hover{border-color:#f9d375}
.mob-clip-pick .mob-pick-row small{display:block;color:#aeaea5;font-size:12.5px}
.rider-crown{margin:12px 0 4px}.rider-crown-credit{margin:0 0 8px;font-size:13px;opacity:.85}
.rider-crown-status{margin:6px 0 0;font-size:13px}.rider-crown-status:empty{display:none}
.rider-crown-rename{display:flex;gap:8px;align-items:center;margin:0 0 8px}.rider-crown-rename input{flex:1;min-width:0;padding:7px 9px;border-radius:8px;border:1px solid #777;font:inherit}
.mob-clip-pick .mob-pick-add{padding:10px 14px;border:0;border-radius:10px;background:#f9d375;color:#2a2210;font:700 15px/1.2 system-ui,sans-serif;cursor:pointer}`;
  function styles() {
    if (document.getElementById('mob-park-actions-css')) return;
    document.head.append(el('style', {id: 'mob-park-actions-css'}, css));
  }
  // container: where the buttons go. crowns(): the park's crowns as [{spot, name, detail}].
  // add(): start placing a crown. open(spot): show that crown's board with its upload form.
  function actions(container, {crowns, add, open, buttonClass = '', addClass = buttonClass, voteClass = buttonClass}) {
    styles();
    const wrap = el('div', {class: 'mob-park-actions'});
    const addButton = el('button', {type: 'button', class: addClass, onclick: () => add()}, '+ Add a crown');
    const upload = el('button', {type: 'button', class: buttonClass, 'aria-haspopup': 'dialog', onclick: () => pick()}, 'Upload a clip');
    const vote = el('a', {class: voteClass, href: voteURL, title: 'Compare clips from all parks'}, 'Vote on clips');
    const isBuiltInPark = /\/(orono\.html|st-cloud\.html|third-lair\/)/.test(location.pathname);
    const scans = el('a', {class: voteClass, href: scansURL(), title: isBuiltInPark ? 'Compare this park side-by-side with LiDAR scans' : 'Upload or browse LiDAR 3D scans'},
      isBuiltInPark ? 'Compare 3D / LiDAR' : 'LiDAR scan');
    wrap.append(addButton, upload, vote, scans);
    container.append(wrap);
    const dialog = el('dialog', {class: 'mob-clip-pick', 'aria-labelledby': 'mob-pick-title'});
    const body = el('div', {class: 'mob-pick-body'});
    dialog.append(el('header', {}, el('h2', {id: 'mob-pick-title'}, 'Upload a clip'),
      el('button', {type: 'button', 'aria-label': 'Close', onclick: () => dialog.close()}, '×')), body);
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
    document.body.append(dialog);
    function pick(uploading = true) {
      dialog.querySelector('h2').textContent = uploading ? 'Upload a clip' : 'Crowns & clips';
      const all = crowns();
      const search = el('input', {type: 'search', placeholder: 'Find a crown', 'aria-label': 'Find a crown'});
      const rows = el('div');
      const draw = () => {
        const q = search.value.trim().toLowerCase();
        rows.replaceChildren(...all.filter(c => !q || c.name.toLowerCase().includes(q)).map(c =>
          el('button', {type: 'button', class: 'mob-pick-row', onclick: () => {
            dialog.close();
            open(c.spot);
            if (!uploading) return;
            // Open the file picker while the browser still recognizes the rider’s tap.
            const input = [...document.querySelectorAll('.crown-clip-box input[type=file]')].find(i => i.getClientRects().length);
            input?.click();
          }}, c.name, c.detail ? el('small', {}, c.detail) : null)));
      };
      search.oninput = draw;
      draw();
      body.replaceChildren(...(all.length
        ? [uploading && el('p', {}, 'Which crown is your clip from? Clips are 30 seconds and 50 MB at most, and they go live as soon as they upload.'),
          all.length > 6 ? search : null, rows].filter(Boolean)
        : [el('p', {}, 'No crowns at this park yet. Add one for the obstacle first, then upload your clip to it.'),
          el('button', {type: 'button', class: 'mob-pick-add', onclick: () => { dialog.close(); add(); }}, '+ Add a crown')]));
      dialog.showModal();
    }
    return {wrap, addButton, upload, vote, scans, pick};
  }
  if (document.head) styles(); else document.addEventListener('DOMContentLoaded', styles);
  return {list, place, edit, remove, canEdit, spotOf, addForm, details, actions, voteURL, credit: () => store.get(byKey, '')};
})();
