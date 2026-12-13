import {provisionalPoints} from './clip-http.mjs';

export const reviewPage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Crown clip review · Orono Park</title>
<style>
:root{color-scheme:dark;font:16px/1.45 system-ui,sans-serif;background:#161815;color:#f4f4ed}
body{max-width:48rem;margin:2rem auto;padding:0 1rem}h1{font-size:2rem;margin-bottom:.5rem}h2{font-size:1.28rem}
header,form,.tools{display:flex;align-items:center;flex-wrap:wrap;gap:.65rem}header{justify-content:space-between}
article{border-top:1px solid #50554a;padding:.6rem 0 1.4rem}video{display:block;width:min(100%,34rem);max-height:50vh;background:#10110f;margin:.6rem 0}
button,input{font:inherit;padding:.45rem .7rem;border:1px solid #85897b;border-radius:.35rem}button{cursor:pointer}
button[type=submit]{background:#f6cd64;color:#211c10;border-color:#f6cd64}
form{align-items:end}form label{display:grid;gap:.25rem}input{box-sizing:border-box;width:8rem}input[name=trick]{width:min(18rem,100%)}
#status{color:#f6cd64;min-height:1.5em}summary{cursor:pointer}small{color:#cbd0c4}
</style><main><header><h1>Crown clip review</h1><div class="tools">
<a href="/review/voting" style="color:#f6cd64">Crown voting</a>
<a href="/review/crowns" style="color:#f6cd64">Crowns</a>
<a href="/review/scans" style="color:#f6cd64">LiDAR scans</a>
<button id="refresh">Refresh</button><button id="intake" disabled></button></div></header>
<p id="status" role="status">Loading clips…</p><section aria-label="Score pending review" id="pending"></section>
<details><summary>Published clips</summary><section id="scored"></section></details></main>
<script src="/review/app.js" defer></script></html>`;

export const reviewScript = `(() => {
  const $ = id => document.getElementById(id);
  let paused = false;
  async function request(path, data) {
    const response = await fetch('/review/' + path, data === undefined ? {cache: 'no-store'} : {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
    });
    if (!response.ok) throw Error((await response.json().catch(() => ({}))).message || 'Could not reach the review queue.');
    return response.json();
  }
  function card(clip) {
    const item = document.createElement('article');
    item.innerHTML = '<h2></h2><small></small><p class="suggestions"></p><video controls playsinline preload="none"></video><form></form>';
    item.querySelector('h2').textContent = clip.spotName + ' · ' + clip.skater;
    item.querySelector('small').textContent = [new Date(clip.created).toLocaleString(), clip.duration.toFixed(1) + ' s',
      clip.state === 'pending' ? 'Score pending review' : clip.trick,
      clip.state === 'scored' ? clip.points.toLocaleString() + ' pts' : '',
      clip.provisional ? 'Provisional score, awaiting votes' : '',
      clip.state === 'pending' ? (clip.notified ? 'Email sent' : 'Email queued') : '',
      clip.state === 'hidden' ? 'Hidden by ' + clip.flags + ' rider flags' : clip.flags ? clip.flags + (clip.flags === 1 ? ' flag' : ' flags') : ''].filter(Boolean).join(' · ');
    item.querySelector('video').src = '/review/media/' + clip.id;
    const form = item.querySelector('form');
    const pending = clip.state === 'pending';
    item.querySelector('.suggestions').textContent = 'Submitted trick: ' + (clip.submittedTrick ?? 'Not provided') +
      ' · Suggested score: ' + (clip.suggestedPoints == null ? 'Not provided' : clip.suggestedPoints.toLocaleString() + ' pts');
    form.innerHTML = '<label>Trick name<input name="trick" type="text" maxlength="80"></label><label>Score (pts)<input name="points" type="number" inputmode="numeric" required min="0" step="1" max="99999999"></label><button type="submit"></button><button type="button"></button>';
    form.elements.trick.value = (pending ? clip.submittedTrick : clip.trick) ?? '';
    form.elements.trick.required = clip.submittedTrick != null || clip.trick != null;
    form.elements.points.value = pending ? ${provisionalPoints} : clip.points;
    form.querySelector('[type=submit]').textContent = pending ? 'Publish score & clip' : 'Save changes';
    form.querySelector('[type=button]').textContent = pending ? 'Reject clip' : 'Remove published clip';
    async function decide(data) {
      const buttons = form.querySelectorAll('button');
      buttons.forEach(b => { b.disabled = true; });
      try { await request('decision/' + clip.id, data); await load(); }
      catch (error) { $('status').textContent = error.message; buttons.forEach(b => { b.disabled = false; }); }
    }
    form.onsubmit = event => {
      event.preventDefault();
      const trick = form.elements.trick.value.trim();
      if (!trick && form.elements.trick.required) {
        $('status').textContent = 'Enter a trick name before publishing.';
        form.elements.trick.focus();
        return;
      }
      decide({action: pending ? 'score' : 'edit', trick: trick || undefined, points: form.elements.points.valueAsNumber});
    };
    if (clip.state === 'hidden') {
      // Flagged off by riders: put it back (later flags will not hide it again) or delete it for good.
      form.replaceChildren();
      for (const [label, action] of [['Restore clip', 'restore'], ['Delete clip', 'remove']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.onclick = () => { if (action === 'restore' || confirm('Delete this clip for good?')) decide({action}); };
        form.append(button);
      }
      return item;
    }
    form.querySelector('[type=button]').onclick = () => {
      if (confirm('Remove this clip and its score from ' + clip.spotName + '?')) decide({action: clip.state === 'pending' ? 'reject' : 'remove'});
    };
    return item;
  }
  async function load() {
    try {
      const data = await request('list');
      paused = data.paused;
      $('intake').disabled = false;
      $('intake').textContent = paused ? 'Resume uploads' : 'Pause uploads';
      const queue = data.clips.filter(c => c.state === 'pending');
      $('pending').replaceChildren(...queue.map(card));
      $('scored').replaceChildren(...data.clips.filter(c => c.state === 'hidden').map(card), ...data.clips.filter(c => c.state === 'scored').map(card));
      $('status').textContent = (queue.length ? queue.length + (queue.length === 1 ? ' clip' : ' clips') + ' waiting for review.' : 'No clips waiting for review.') + (paused ? ' Uploads are paused.' : '');
    } catch (error) { $('status').textContent = error.message; }
  }
  $('intake').onclick = async () => {
    $('intake').disabled = true;
    try { await request('intake', {paused: !paused}); await load(); }
    catch (error) { $('status').textContent = error.message; $('intake').disabled = false; }
  };
  $('refresh').onclick = load;
  load();
})();`;

export const signInPage = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Open crown review · Orono Park</title>
<style>:root{color-scheme:dark;font:16px/1.5 system-ui,sans-serif;background:#161815;color:#f4f4ed}
main{max-width:32rem;margin:12vh auto;padding:0 1.2rem}h1{font-size:2rem;line-height:1.15}
button{font:inherit;font-weight:650;padding:.7rem 1rem;background:#f6cd64;color:#211c10;border:0;border-radius:.4rem;cursor:pointer}a{color:#f6cd64}
</style><main><h1>Crown clip review</h1><p id="message" role="status">Open the private link in your most recent crown review email to sign in on this device.</p>
<button type="button" hidden>Open review queue</button><p><a href="/review/password">Use owner password</a></p></main>
<script src="/review/sign-in.js" defer></script></html>`;

export const signInScript = `(() => {
  const token = location.hash.slice(1);
  if (token) history.replaceState(null, '', location.pathname);
  if (!/^[a-f0-9]{64}$/.test(token)) return;
  const open = document.querySelector('button'), message = document.querySelector('#message');
  open.hidden = false;
  message.textContent = 'Use your email link to sign in on this device.';
  // Email scanners and link previews can open the page without redeeming the link.
  open.onclick = async () => {
    open.disabled = true;
    try {
      const response = await fetch('/review/session', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({token})});
      if (!response.ok) throw Error((await response.json()).message);
      location.replace('/review');
    } catch (error) { message.textContent = error.message || 'Could not sign in. Open the link again.'; open.disabled = false; }
  };
})();`;
