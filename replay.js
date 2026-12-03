// Replays: a recorded try rebuilt in 3D, a grey rider and a skateboard moving through the park.
// Each track was digitized from one phone video and shares the park model's coordinates: metres, Y up.
// A track holds motion only (joint and deck positions, the filming camera's pose, timestamps), never footage.
import * as THREE from 'three';

// One button per replay, labelled with the rider's name. `key` opens it from the address: ?replay=<key>.
const REPLAYS = [
  { key: 'austin', url: 'replays/night-manual.json', label: "Austin's Replay" },
  { key: 'tom', url: 'replays/tom.json', label: "Tom's Replay" },
];

const T = THREE;
const vec = (...a) => new T.Vector3(...a);
const middle = (a, b) => a.clone().lerp(b, 0.5);
const up = vec(0, 1, 0);
const GAP = 0.12;   // seconds: frames further apart than this are not blended
const mat = (color, metalness = 0, roughness = 0.78) => new T.MeshStandardMaterial({ color, metalness, roughness });

function mesh(group, geometry, material) {
  const part = new T.Mesh(geometry, material);
  part.castShadow = part.receiveShadow = true;
  group.add(part);
  return part;
}

function frameAt(frames, t) {
  let lo = 0, hi = frames.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (frames[m].t <= t + 0.000002) lo = m + 1;
    else hi = m;
  }
  return Math.max(0, lo - 1);
}

function bodyRotation(left, right, pelvis) {
  const y = middle(left, right).sub(pelvis).normalize();
  const z = right.clone().sub(left).cross(y);
  if (z.lengthSq() < 1e-8 || y.lengthSq() < 0.5) return new T.Matrix4();
  z.normalize();
  const x = y.clone().cross(z).normalize();
  return new T.Matrix4().makeBasis(x, y, z);
}

// When the camera crops the upper body, a supported torso is completed from nearby poses, drawn faint.
function completeUpperBody(track, i, pts, seen, scale) {
  const estimated = [];
  if (!seen[23] || !seen[24] || (!seen[11] && !seen[12])) return estimated;
  if (!seen[11] || !seen[12]) {
    const missing = seen[11] ? 12 : 11, other = 23 - missing;
    const lateral = pts[24].clone().sub(pts[23]).normalize();
    pts[missing] = pts[other].clone().addScaledVector(lateral, (missing === 12 ? 1 : -1) * .33 * scale);
    estimated[missing] = true;
  }
  const rotation = bodyRotation(pts[11], pts[12], middle(pts[23], pts[24]));
  const now = track.frames[i].t;
  const nearby = [];
  for (const step of [-1, 1]) {
    for (let k = i + step; k >= 0 && k < track.frames.length; k += step) {
      const frame = track.frames[k], dt = Math.abs(frame.t - now);
      if (!frame.body || dt >= .55 || Math.abs(frame.t - track.frames[k - step].t) > GAP) break;
      const has = j => !(frame.hidden & (1 << track.joints.indexOf(j)));
      if (![11, 12, 23, 24].every(has)) continue;
      const pt = j => vec().fromArray(frame.body, 3 * track.joints.indexOf(j));
      nearby.push({ step, dt, has, pt, toLocal: bodyRotation(pt(11), pt(12), middle(pt(23), pt(24))).invert() });
    }
  }
  const shoulders = middle(pts[11], pts[12]);
  function fill(j, parent, rest) {
    if (seen[j]) return;
    const average = vec();
    let weight = 0, trust = 0;
    for (const step of [-1, 1]) {
      const ref = nearby.find(r => r.step === step && r.has(j) && (parent === null || r.has(parent)));
      if (!ref) continue;
      const start = parent === null ? middle(ref.pt(11), ref.pt(12)) : ref.pt(parent);
      const offset = ref.pt(j).sub(start).applyMatrix4(ref.toLocal);
      const w = (1 - ref.dt / .55) ** 2;
      average.addScaledVector(offset, w);
      weight += w;
      trust = Math.max(trust, w);
    }
    const offset = vec(...rest).multiplyScalar(scale);
    if (weight) offset.lerp(average.divideScalar(weight), trust);
    pts[j] = (parent === null ? shoulders : pts[parent]).clone().add(offset.applyMatrix4(rotation));
    estimated[j] = true;
  }
  fill(7, null, [-.073, .17, 0]);
  fill(8, null, [.073, .17, 0]);
  fill(0, null, [0, .17, .10]);
  for (const side of [0, 1]) {
    const sign = side ? 1 : -1;
    fill(13 + side, 11 + side, [.07 * sign, -.26, .02]);
    fill(15 + side, 13 + side, [.025 * sign, -.21, .12]);
  }
  return estimated;
}

// One frame's joints, with the faint estimates for a cropped upper body.
function pose(track, i) {
  const row = track.frames[i], pts = [], seen = [];
  track.joints.forEach((j, n) => {
    pts[j] = vec().fromArray(row.body, n * 3);
    seen[j] = !(row.hidden & (1 << n));
  });
  const estimated = row.hidden ? completeUpperBody(track, i, pts, seen, track.stature || 1) : [];
  return { pts, seen, estimated };
}

function mannequin() {
  const group = new T.Group(), ball = new T.SphereGeometry(1, 20, 16);
  const grey = mat(0xb2b3aa), shirt = mat(0x889391), pants = mat(0x556363), shoe = mat(0x353a39);
  for (const cloth of [grey, shirt, pants, shoe]) {
    cloth.emissive.copy(cloth.color);
    cloth.emissiveIntensity = 0.17;
  }
  const part = m => mesh(group, ball, m);
  const head = part(grey), cap = part(pants), brim = part(pants), trunk = part(shirt), hips = part(pants);
  const links = [];
  for (const side of [0, 1]) {
    for (const [a, b, radius, material] of [
      [11, 13, 0.067, shirt], [13, 15, 0.046, grey], [23, 25, 0.094, pants], [25, 27, 0.07, pants], [29, 31, 0.056, shoe],
    ]) links.push({ part: part(material), a: a + side, b: b + side, radius });
    links.push({ part: part(grey), a: 15 + side, b: 15 + side, radius: 0.052 });
  }
  const faint = new Map([grey, shirt, pants, shoe].map(material => {
    const copy = material.clone();
    copy.color.lerp(new T.Color(0xc3c6bd), .35);
    copy.transparent = true;
    copy.opacity = .64;
    copy.depthWrite = false;
    return [material, copy];
  }));
  function shade(part, estimated) {
    const solid = part.userData.solid || (part.userData.solid = part.material);
    part.material = estimated ? faint.get(solid) : solid;
    part.castShadow = !estimated;
  }
  const basis = new T.Matrix4();
  function set(points, scale, seen, estimated) {
    const visible = seen.map((ok, j) => ok || estimated[j]);
    const shoulders = middle(points[11], points[12]), pelvis = middle(points[23], points[24]);
    const y = shoulders.clone().sub(pelvis).normalize();
    const z = points[12].clone().sub(points[11]).add(points[24].clone().sub(points[23])).cross(y);
    if (z.lengthSq() < 1e-8) z.copy(Math.abs(y.x) < 0.8 ? vec(1, 0, 0) : up).cross(y);
    z.normalize();
    basis.makeBasis(y.clone().cross(z).normalize(), y, z);
    const size = (part, center, width, height, depth) => {
      part.position.copy(center);
      part.quaternion.setFromRotationMatrix(basis);
      part.scale.set(width, height, depth).multiplyScalar(scale);
    };
    size(trunk, middle(pelvis, shoulders).lerp(shoulders, 0.15), 0.192, 0.315, 0.128);
    size(hips, pelvis, 0.161, 0.128, 0.118);
    hips.visible = visible[23] || visible[24];
    trunk.visible = hips.visible && (visible[11] || visible[12]);
    head.visible = cap.visible = brim.visible = (visible[7] || visible[8]) && visible[0];
    for (const p of [head, cap, brim]) shade(p, estimated[0] || estimated[7] || estimated[8]);
    const ears = middle(points[7], points[8]);
    size(head, ears, 0.094, 0.123, 0.103);
    size(cap, ears.clone().addScaledVector(y, 0.068 * scale), 0.102, 0.068, 0.112);
    const facing = points[0].clone().sub(ears).normalize();
    size(brim, ears.clone().addScaledVector(y, 0.06 * scale).addScaledVector(facing, 0.09 * scale), 0.086, 0.016, 0.085);
    for (const limb of links) {
      limb.part.visible = visible[limb.a] && visible[limb.b];
      if (limb.a >= 11 && limb.a <= 16 && !trunk.visible) limb.part.visible = false;
      shade(limb.part, estimated[limb.a] || estimated[limb.b]);
      const a = points[limb.a], b = points[limb.b], dir = b.clone().sub(a);
      const radius = limb.radius * scale, length = dir.length();
      limb.part.position.copy(middle(a, b));
      if (length > 0.0001) limb.part.quaternion.setFromUnitVectors(up, dir.normalize());
      limb.part.scale.set(radius, length * 0.5 + radius * 0.68, radius);
    }
  }
  return { group, set };
}

function skateboard() {
  const group = new T.Group();
  const grip = mat(0x242929), wood = mat(0xa87043), base = mat(0xc26633);
  const metal = mat(0xc5c8c4, 0.72, 0.32), tire = mat(0xe6dbb7, 0.05, 0.58);
  // Rounded nose and tail, a kick at either end, separate grip, ply edge and underside.
  const outline = [];
  for (const sign of [1, -1]) {
    for (let i = 0; i <= 14; i++) {
      const angle = (i / 14 - 0.5) * Math.PI;
      outline.push([sign * (0.275 + 0.122 * Math.cos(angle)), sign * 0.1015 * Math.sin(angle)]);
    }
  }
  const pos = [], geometry = new T.BufferGeometry();
  const edge = ([x, z], offset) => [x, 0.036 * Math.pow(Math.max(0, (Math.abs(x) - 0.24) / 0.157), 1.5) + offset, z];
  const rings = [];
  for (let i = 0; i <= 36; i++) {
    const x = -0.397 + (0.794 * i) / 36;
    const width = 0.1015 * Math.sqrt(Math.max(0.0001, 1 - Math.pow(Math.max(0, Math.abs(x) - 0.275) / 0.122, 2)));
    rings.push([[x, -width], [x, width]]);
  }
  for (const [layer, height] of [[0, 0], [1, -0.012]]) {
    const start = pos.length / 3;
    for (let i = 1; i < rings.length; i++) {
      const [a, b] = rings[i - 1], [c, d] = rings[i];
      for (const p of [a, b, d, a, d, c]) pos.push(...edge(p, height));
    }
    geometry.addGroup(start, pos.length / 3 - start, layer);
  }
  const start = pos.length / 3;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    for (const [p, h] of [[a, 0], [b, 0], [b, -0.012], [a, 0], [b, -0.012], [a, -0.012]]) pos.push(...edge(p, h));
  }
  geometry.addGroup(start, pos.length / 3 - start, 2);
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geometry.computeVertexNormals();
  const materials = [grip, base, wood];
  for (const m of materials) m.side = T.DoubleSide;
  mesh(group, geometry, materials);
  for (const x of [-0.226, 0.226]) {
    for (const dx of [-0.025, 0.025]) {
      for (const dz of [-0.021, 0.021]) {
        mesh(group, new T.CylinderGeometry(0.005, 0.005, 0.003, 8), x > 0 ? metal : grip).position.fromArray(edge([x + dx, dz], 0.001));
      }
    }
    mesh(group, new T.BoxGeometry(0.072, 0.027, 0.056), metal).position.set(x, -0.024, 0);
    const axle = mesh(group, new T.CylinderGeometry(0.012, 0.015, 0.166, 12), metal);
    axle.rotation.x = Math.PI / 2;
    axle.position.set(x, -0.04, 0);
    for (const z of [-0.084, 0.084]) {
      const wheel = mesh(group, new T.CylinderGeometry(0.026, 0.026, 0.026, 18), tire);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, -0.04, z);
    }
  }
  const basis = new T.Matrix4();
  function set(row) {
    const x = vec(...row.slice(3, 6)).normalize(), z = vec(...row.slice(6, 9)).normalize();
    const y = z.clone().cross(x).normalize();
    group.position.fromArray(row);
    group.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, x.clone().cross(y)));
  }
  return { group, set };
}

// Board rows blend by position and by their two axes; a turn between neighbouring frames is small.
function blendBoard(a, b, k) {
  return a.map((v, n) => v + (b[n] - v) * k);
}

const CSS = `
#replayBox { width: min(560px, calc(100vw - 20px)); }
#replayBox .row { flex-wrap: wrap; }
#replayBox input[type=range] { flex: 1; min-width: 140px; accent-color: var(--accent); }
#replayBox .time { font: 12px var(--mono); color: var(--muted); white-space: nowrap; }
#replayBox .note { font-size: 12px; color: var(--muted); min-height: 1.3em; }
#replayBox .icon { min-width: 30px; }
`;

const viewer = window.__viewer;
while (!viewer.ready && !viewer.error) await new Promise(r => setTimeout(r, 100));
if (viewer.ready) setup();

function setup() {
  const { scene, persp, controls } = viewer;
  const $ = s => document.querySelector(s);
  const rider = mannequin(), board = skateboard();
  const run = new T.Group();
  run.name = 'replay';
  run.add(rider.group, board.group);
  run.visible = false;
  scene.add(run);

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const buttons = REPLAYS.map((r, n) => {
    const b = document.createElement('button');
    b.id = n ? `replayBtn-${r.key}` : 'replayBtn';
    b.className = 'btn';
    b.title = n ? `Play ${r.label}` : 'Play a recorded try in the park (R)';
    b.textContent = r.label;
    return b;
  });
  $('#measureBtn').after(...buttons);
  const box = document.createElement('div');
  box.id = 'replayBox';
  box.className = 'hudbox';
  box.hidden = true;
  box.innerHTML = `
    <div class="row"><b id="replayTitle">Replay</b><span class="spacer"></span>
      <div class="seg" id="replayView" title="Camera">
        <button data-v="follow" title="Follow the rider; drag to orbit">Follow</button>
        <button data-v="free" title="Leave the camera where you put it">Free</button>
        <button data-v="film" title="Where the phone stood">Phone</button>
      </div>
      <button class="btn small" id="replayClose" title="Close the replay (R)">×</button></div>
    <div class="row">
      <button class="btn small icon" id="replayPrev" title="Previous frame (,)">‹</button>
      <button class="btn small icon" id="replayPlay" title="Play or pause (space)">▶</button>
      <button class="btn small icon" id="replayNext" title="Next frame (.)">›</button>
      <input type="range" id="replayScrub" min="0" step="1" aria-label="Frame">
      <span class="time" id="replayTime"></span>
      <div class="seg" id="replaySpeed" title="Speed"><button data-s="1">1×</button><button data-s="0.5">½×</button><button data-s="0.25">¼×</button></div>
    </div>
    <div class="note" id="replayNote"></div>`;
  $('#ctl').prepend(box);

  let track = null, current = 0, open = false, playing = false, speed = 1, view = 'follow';
  let time = 0, last = 0, shown = -1, dirty = true, startAt = 0;
  let follow = vec(), estimatedUpper = false, savedFov = persp.fov;
  let glide = null;   // the follow camera's move from wherever it was to its place behind the rider
  let want = 0, pulledTo = -1;   // the follow distance asked for, and where a wall last pulled the camera in
  const ray = new T.Raycaster();
  ray.firstHitOnly = true;
  const parkRoot = () => (viewer.models.find(m => m.slug === viewer.active) || viewer.models[0] || {}).root;
  const lo = () => track.frames.findIndex(f => f.body && f.board);
  const hi = () => track.frames.length - 1;

  const tracks = [];
  async function load(n) {
    if (!tracks[n]) {
      const res = await fetch(REPLAYS[n].url);
      if (!res.ok) throw new Error(`The replay did not load (${res.status})`);
      tracks[n] = await res.json();
    }
    track = tracks[n];
    current = n;
    $('#replayTitle').textContent = track.title || REPLAYS[n].label;
    $('#replayScrub').max = hi();
    return track;
  }

  // Where the follow camera looks: the hips averaged over a third of a second, steadier than any one frame.
  function followTarget(i) {
    const sum = vec(), hip = track.joints.indexOf(23) * 3, now = track.frames[i].t;
    let weight = 0;
    for (const direction of [-1, 1]) {
      for (let j = i + (direction === 1 ? 1 : 0); j >= 0 && j < track.frames.length; j += direction) {
        const row = track.frames[j], dt = Math.abs(row.t - now);
        if (dt >= 0.32) break;
        if (!row.body) continue;
        const hipsHidden = (row.hidden & (3 << (hip / 3))) === (3 << (hip / 3));
        const center = hipsHidden && row.board
          ? vec().fromArray(row.board).addScaledVector(up, 0.82)
          : middle(vec().fromArray(row.body, hip), vec().fromArray(row.body, hip + 3));
        const w = 1 - dt / 0.32;
        sum.addScaledVector(center, w);
        weight += w;
      }
    }
    if (weight) return sum.multiplyScalar(1 / weight);
    const row = track.frames[i];
    return row.board ? vec().fromArray(row.board).addScaledVector(up, 0.82) : follow.clone();
  }

  // Sets the rider and board for the clip time: the frame on screen at that moment in the video,
  // blended toward the next one when playing slower than the frames arrive.
  function pose_(t, blend) {
    const frames = track.frames, i = frameAt(frames, t), row = frames[i], next = frames[i + 1];
    const k = blend && next && next.t - row.t <= GAP ? Math.min(1, Math.max(0, (t - row.t) / (next.t - row.t))) : 0;
    rider.group.visible = !!row.body;
    board.group.visible = !!row.board;
    estimatedUpper = false;
    if (row.body) {
      const a = pose(track, i);
      if (k > 0 && next.body) {
        const b = pose(track, i + 1);
        for (const j of track.joints) if (a.pts[j] && b.pts[j]) a.pts[j].lerp(b.pts[j], k);
      }
      estimatedUpper = a.estimated.some(Boolean);
      rider.set(a.pts, track.stature || 1, a.seen, a.estimated);
    }
    if (row.board) board.set(k > 0 && next.board ? blendBoard(row.board, next.board, k) : row.board);
    return i;
  }

  function filmCamera(row) {
    const cam = row.camera;
    if (!cam) return;
    const [W, H] = track.size, el = viewer.renderer.domElement;
    const aspect = el.clientWidth / Math.max(1, el.clientHeight);
    // The whole phone frame stays in view: a narrow screen widens the field instead of cropping the sides.
    const half = Math.max(H / 2, W / 2 / aspect) / cam[0];
    persp.fov = (2 * Math.atan(half) * 180) / Math.PI;
    persp.updateProjectionMatrix();
    persp.position.fromArray(cam, 1);
    persp.quaternion.fromArray(cam, 4);
    controls.target.copy(persp.position).add(vec(0, 0, -10).applyQuaternion(persp.quaternion));
  }

  function setView(next) {
    if (view === 'film' && next !== 'film') {
      persp.fov = savedFov;
      persp.updateProjectionMatrix();
      controls.enabled = true;
    }
    if (next === 'film' && view !== 'film') savedFov = persp.fov;
    view = next;
    controls.enabled = view !== 'film';
    for (const b of document.querySelectorAll('#replayView button')) b.classList.toggle('on', b.dataset.v === view);
    if (view === 'follow' && track) {
      const pivot = followTarget(shown < 0 ? lo() : shown), away = persp.position.distanceTo(pivot);
      // From afar it settles a little behind and above the hips, low enough to stay under the shelter roof.
      const dir = away < 9 ? persp.position.clone().sub(controls.target).normalize() : vec(-2.0, 0.55, 3.45).normalize();
      if (dir.y < 0.1) { dir.y = 0.1; dir.normalize(); }
      glide = {
        t0: performance.now(), ms: 650,
        target: controls.target.clone(), offset: persp.position.clone().sub(controls.target),
        to: dir.multiplyScalar(Math.min(Math.max(away, 3), 4.4)),
      };
      startAt = glide.t0 + 700;
    } else glide = null;
    dirty = true;
  }

  function setSpeed(s) {
    speed = s;
    for (const b of document.querySelectorAll('#replaySpeed button')) b.classList.toggle('on', +b.dataset.s === s);
  }
  function setPlaying(p) {
    playing = p && !!track;
    if (playing && time >= track.frames[hi()].t - 1e-6) time = track.frames[lo()].t;
    $('#replayPlay').textContent = playing ? '❚❚' : '▶';
    last = performance.now();
  }
  function seekFrame(i) {
    i = Math.max(0, Math.min(hi(), i));
    setPlaying(false);
    time = track.frames[i].t;
    dirty = true;
  }

  function describe(i) {
    const row = track.frames[i], notes = [];
    if (!row.located) notes.push('Approximate park position');
    if (!row.body) notes.push('Rider untracked');
    else if (!(row.seen & 1)) notes.push('Rider interpolated');
    else if (estimatedUpper) notes.push('Rider partly in view · faint parts are estimated');
    else if (row.hidden) notes.push('Rider partly in view');
    if (!row.board) notes.push('Board untracked');
    else if (!(row.seen & 2)) notes.push('Board interpolated');
    $('#replayNote').textContent = notes.join(' · ') || (view === 'film' ? 'From where the phone stood' : 'Drag to orbit · scroll or pinch to zoom');
    $('#replayTime').textContent = `${row.t.toFixed(2)} s · frame ${i + (track.frame0 || 0)}`;   // as numbered in the source video
    $('#replayScrub').value = i;
  }

  // Called by the viewer once per animation frame, after the orbit controls. True when the picture changed.
  viewer.tick = now => {
    if (!open || !track) return false;
    let changed = dirty;
    if (playing && now >= startAt) {
      time += (Math.min(now - last, 100) / 1000) * speed;
      if (time >= track.frames[hi()].t) { time = track.frames[lo()].t; }
      changed = true;
    }
    last = now;
    if (changed) {
      const i = pose_(time, playing && speed < 1);
      if (view === 'follow') follow = followTarget(i);
      if (i !== shown || dirty) describe(i);
      shown = i;
      dirty = false;
    }
    // Follow: the camera keeps its distance and direction from the rider, so orbiting and zooming still work.
    if (view === 'follow' && (changed || glide)) {
      const offset = persp.position.clone().sub(controls.target);
      if (glide) {
        let k = Math.min(1, (now - glide.t0) / glide.ms);
        k = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        controls.target.lerpVectors(glide.target, follow, k);
        offset.lerpVectors(glide.offset, glide.to, k);
        if (k >= 1) glide = null;
        changed = true;
      } else controls.target.copy(follow);
      // A wall or ledge between the rider and the camera pulls the camera in front of it, as in a game.
      let dist = offset.length();
      if (pulledTo >= 0 && Math.abs(dist - pulledTo) < 1e-3) dist = want;
      else want = dist;
      offset.normalize();
      let d = dist;
      const root = parkRoot();
      if (root) {
        ray.set(controls.target, offset);
        ray.far = dist + 0.3;
        const hit = ray.intersectObject(root, true)[0];
        if (hit) d = Math.max(0.45, Math.min(dist, hit.distance - 0.3));
      }
      pulledTo = d < dist - 1e-4 ? d : -1;
      persp.position.copy(controls.target).addScaledVector(offset, d);
      persp.lookAt(controls.target);
    }
    // The orbit controls level the camera each frame; the phone's own roll is put back before every draw.
    if (view === 'film') filmCamera(track.frames[shown]);
    return changed;
  };

  async function toggle(on = !open, n = current) {
    if (on && open && n !== current) await toggle(false);   // switching riders: close the one playing first
    if (on === open) return;
    const button = buttons[n];
    if (on) {
      button.disabled = true;
      try { await load(n); }
      catch (e) { $('#replayNote').textContent = e.message; box.hidden = false; button.disabled = false; return; }
      button.disabled = false;
      open = true;
      run.visible = true;
      box.hidden = false;
      $('#hud').hidden = true;   // the panel carries its own hint; on a phone the two would overlap
      button.classList.add('on');
      time = track.frames[lo()].t;
      shown = -1;
      setSpeed(speed);
      setView('follow');
      setPlaying(true);
    } else {
      setPlaying(false);
      if (view === 'film') setView('free');
      open = false;
      run.visible = false;
      box.hidden = true;
      $('#hud').hidden = false;
      for (const b of buttons) b.classList.remove('on');
      viewer.invalidate();
    }
  }

  buttons.forEach((b, n) => { b.onclick = () => toggle(!(open && current === n), n); });
  // Framing the whole park hands the camera back.
  $('#overviewBtn').addEventListener('click', () => { if (open && view !== 'free') setView('free'); });
  window.addEventListener('keydown', e => { if (open && e.key.toLowerCase() === 'o' && view !== 'free') setView('free'); }, true);
  $('#replayClose').onclick = () => toggle(false);
  $('#replayPlay').onclick = () => setPlaying(!playing);
  $('#replayPrev').onclick = () => seekFrame((shown < 0 ? lo() : shown) - 1);
  $('#replayNext').onclick = () => seekFrame((shown < 0 ? lo() : shown) + 1);
  $('#replayScrub').oninput = e => seekFrame(+e.target.value);
  for (const b of document.querySelectorAll('#replayView button')) b.onclick = () => setView(b.dataset.v);
  for (const b of document.querySelectorAll('#replaySpeed button')) b.onclick = () => setSpeed(+b.dataset.s);
  window.addEventListener('keydown', e => {
    const typing = e.target && e.target.closest && e.target.closest('input[type=text], textarea, select');
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'r') toggle();
    else if (!open) return;
    else if (k === ' ') { e.preventDefault(); setPlaying(!playing); }
    else if (k === ',' || k === 'arrowleft') { e.preventDefault(); seekFrame(shown - 1); }
    else if (k === '.' || k === 'arrowright') { e.preventDefault(); seekFrame(shown + 1); }
  });
  viewer.replay = {
    toggle, seekFrame, setView, setSpeed, setPlaying,
    get state() { return { replay: REPLAYS[current].key, open, playing, view, speed, frame: shown, time, frames: track && track.frames.length }; },
    get run() { return run; },
  };
  const asked = (location.search.match(/[?&]replay(?:=([\w-]+))?/) || [])[1];
  if (/[?&]replay\b/.test(location.search)) toggle(true, Math.max(0, REPLAYS.findIndex(r => r.key === asked)));
}
