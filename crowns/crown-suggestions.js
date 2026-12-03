// A suggested spot belongs to this browser. Each spot has its own key so that
// placing a crown in one tab doesn't overwrite a suggestion from another.
window.MobCrownSuggestions = (() => {
  const prefix = 'mob:orono:suggested-spot:v1:';
  const maxName = 60;

  function read() {
    const spots = [];
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix + 'suggested-')) continue;
        let saved;
        try { saved = JSON.parse(localStorage.getItem(key)); } catch (_) { continue; }
        if (!saved || typeof saved.name !== 'string' || !saved.name.trim() ||
            typeof saved.mesh !== 'string' || !saved.mesh || !Array.isArray(saved.point) ||
            saved.point.length !== 3 || !saved.point.every(Number.isFinite)) continue;
        spots.push({
          id: key.slice(prefix.length), name: saved.name.trim().slice(0, maxName),
          mesh: saved.mesh, point: saved.point, onMap: saved.onMap !== false,
          suggested: true, detail: 'Suggested spot · Saved in this browser'
        });
      }
    } catch (_) { /* Storage is unavailable in some private windows. */ }
    return spots;
  }

  function save(spot) {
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
    let name = '', timer;

    function reset() {
      clearTimeout(timer);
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

    function form(dialog) {
      const form = document.createElement('form');
      form.className = 'crown-suggestion-form';
      form.innerHTML = `<label>Spot name<input type="text" maxlength="${maxName}" required placeholder="e.g. Picnic Table"></label>
        <p>Choose a location on the park map. Your suggestion is saved in this browser.</p>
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
        reset();
        name = input.value.trim().slice(0, maxName);
        layer.inert = true;
        surface.classList.add('crown-placing');
        aim.style.left = aim.style.top = '50%';
        aim.hidden = cancel.hidden = hint.hidden = false;
        dialog.close();
        surface.scrollIntoView({block: 'nearest'});
        aim.focus({preventScroll: true});
        message.textContent = aim.matches(':focus-visible')
          ? 'Use the arrow keys, then Enter to place the crown for “' + name + '”.'
          : 'Tap the park to place the crown for “' + name + '”.';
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
      const id = 'suggested-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
      try { save({id, name, mesh: host.name, point: hit.point.toArray(), onMap: true}); }
      catch (_) {
        message.textContent = 'This browser could not save the spot. Choose a location to retry.';
        return;
      }
      const placedName = name;
      reset();
      onPlaced(id);
      message.textContent = 'Crown placed for “' + placedName + '”.';
      cancel.hidden = true;
      hint.hidden = false;
      timer = setTimeout(() => { hint.hidden = true; }, 3500);
    }
    return {button, form, reset, place, get placing() { return Boolean(name); }};
  }
  return {mount, read, save, remove: id => localStorage.removeItem(prefix + id),
    changed: key => key === null || key.startsWith(prefix)};
})();
