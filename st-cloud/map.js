'use strict';
(() => {
  const T = window.ParkThree;
  const $ = (id) => document.getElementById(id);
  const path = 'st-cloud/scene/';
  const crowns = window.HeritageCrowns;
  let data;
  const prefersPhone = matchMedia('(max-width:770px), (max-height:520px) and (pointer:coarse)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let quality = null, governor = null;
  const v = (a) => new T.Vector3(...a);
  const world = (u, y, w) => [(u - 810) * 0.07618, y - 324, (w - 355) * 0.07618];
  const views = {
    whole: ['Whole park'],
    skate: ['Across the pyramid', [-10.3,2.05,7], [7,.45,-6], 53],
    landing: ['Stair landing', [13.17,1.27,7.77], [17.34,.93,3.82], 50],
    ground: ['East deck', [21.6,2.55,4.78], [11.58,1,4.13], 46],
    corner: ['At the deep end', [-42.35,2.52,9.7], [-35.3,.4,8.7], 53],
    along: ['Along the plaza', [-21,2.1,-1], [-.4,.38,.6], 49],
    rollout: ['Pyramid roll-out', [3.16,.636,6.31], [-8,1.55,1.53], 62],
    plaza: ['Central plaza', world(685, 332.7, 480), world(875, 324.4, 332), 47],
    bowl: ['West bowl', world(488, 335.0, 570), world(366, 324.1, 419), 48],
    east: ['East court', world(1168, 333.1, 477), world(1347, 325.0, 258), 49],
    pavilion: ['Pavilion', world(344, 328.9, 443), world(205, 325.5, 375), 47],
    wedge: ['North wedge', world(1071, 327.0, 263), world(1135, 325.2, 182), 47],
    mini: ['Mini quarter', world(526, 327.18, 453), world(596, 325.24, 371), 48],
    concrete: ['Concrete detail', world(1399, 327.14, 316), world(1480, 325.15, 261), 47],
    rail: ['Rail detail', [-30.53, 1.85, -7.72], [-28.7, 1.12, -8.87], 43],
    coping: ['Coping detail', [-39.92, 2.36, 9.72], [-42.18, 1.18, 11.6], 46],
    tile: ['Pool tile detail', [-41.31, 1.43, 10.92], [-42.52, 1.18, 10.59], 46],
  };
  let renderer, scene, lens, camera, planCam, model, controls, atmosphere, landscape, sun, hemi;
  let mode = 'orbit',
    current = 'whole',
    shot = null,
    light = 'day',
    scheduled = false,
    isReady = false;
  let measured = false,
    marks = [],
    points = [],
    playFrame = 0,
    playStart = 0;
  let shadowAnchor = null,
    contextMesh = null;
  const ray = T && new T.Raycaster();
  const projected = T && new T.Vector3();
  const storeKey = 'mob:st-cloud:light:v1';
  let fallback = false,
    viewWidth = 1,
    viewHeight = 1;
  const activeCamera = () => (mode === 'aerial' ? planCam : camera);
  let markers, spinTimer, viewDirty = true, contextLost = false;
  function save() {
    try {
      localStorage.setItem(storeKey, light);
    } catch {}
  }
  function options() {
    for (const [key, [label]] of Object.entries(views)) $('area-options').append(new Option(label, key));
    for (const [key, pose] of Object.entries(data.shots).sort((a, b) => a[1].order - b[1].order))
      $('ref-options').append(new Option(pose.title + (pose.photo ? '' : ' · 3D'), 'photo:' + key));
    $('ref-options').append(new Option('Pyramid pass · recorded path', 'film'));
    $('area-options').append(new Option('Aerial alignment', 'aerial'));
  }
  function tune(material) {
    const aniso = Math.min(Math.min(8, quality?.anisotropy || 8), renderer.capabilities.getMaxAnisotropy());
    for (const prop of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
      const t = material[prop];
      if (t) t.anisotropy = aniso;
    }
  }
  let requestedLight=0;
  async function requestLight(id,persist=true){
    if(!Object.hasOwn(HeritageDaylight.presets,id))return;
    if(id==='night'&&!landscape)id='day';
    const ticket=++requestedLight;
    const picker=$('lighting'),status=$('sky-status');
    const assets=[atmosphere?.prepare(id),id==='night'&&landscape?.prepareNight()].filter(Boolean);
    status.hidden=true;
    picker.setAttribute('aria-busy',String(assets.length>0));
    const hint=assets.length?setTimeout(()=>{
      if(ticket!==requestedLight)return;
      status.textContent='Loading lighting…';
      status.hidden=false;
    },210):null;
    try {
      if(assets.length)await Promise.all(assets);
      if(ticket!==requestedLight)return;
      lightScene(id,persist);
      status.hidden=true;
    } catch(error){
      if(ticket!==requestedLight)return;
      console.warn('Could not prepare lighting',error);
      picker.value=light;
      status.textContent='Couldn’t load this light. Try again.';
      status.hidden=false;
      if(!isReady)lightScene('day',false);
    } finally {
      clearTimeout(hint);
      if(ticket===requestedLight)picker.setAttribute('aria-busy','false');
    }
  }
  function lightScene(id, persist = true) {
    if (!sun) return;
    const presets = HeritageDaylight.presets;
    const p = presets[id];
    if (!p) return;
    light = id;
    HeritageDaylight.setLight(id);
    sun.color.setHex(p.colour);
    sun.intensity = p.power;
    sun.userData.direction = v(p.dir).normalize();
    atmosphere?.set(id, sun.userData.direction);
    updateWeather();
    hemi.color.setHex(p.sky);
    hemi.groundColor.setHex(p.ground);
    hemi.intensity = p.fill;
    scene.environmentIntensity = p.env;
    renderer.toneMappingExposure = p.exposure;
    sun.shadow.intensity = id === 'soft' ? 0.48 : 0.91;
    $('lighting').value = id;
    shadowAnchor = null;
    updateShadow();
    if (persist) save();
    draw();
  }
  function updateWeather() {
    const aerial = mode === 'aerial';
    if (atmosphere) atmosphere.dome.visible = !aerial;
    if (landscape) {
      landscape.trees.visible = !aerial;
      landscape.lights.visible = light === 'night' && !aerial;
    }
    scene.background = new T.Color(aerial ? 0xdde3dc : 0xbcd4ea);
    const tint = {day:0xcddce6, late:0xeac9a7, soft:0xc2cbd1, night:0x394253}[light];
    const density = light === 'night' ? .0075 : light === 'soft' ? .00445 : .00385;
    scene.fog = aerial ? null : new T.FogExp2(tint, density);
  }
  function updateShadow() {
    if (!sun?.userData.direction) return;
    const active = camera;
    const distance = mode === 'orbit' ? active.position.distanceTo(controls.target) : mode === 'aerial' ? 100 : 14;
    const span = Math.max(8, Math.min(82, distance * 0.83));
    const c =
      mode === 'aerial'
        ? new T.Vector3()
        : mode === 'orbit'
          ? controls.target.clone()
          : active.position.clone().add(active.getWorldDirection(new T.Vector3()).multiplyScalar(7));
    if (
      shadowAnchor &&
      Math.abs(span - shadowAnchor.span) < span * 0.25 &&
      c.distanceTo(shadowAnchor.c) < span * 0.18
    )
      return;
    shadowAnchor = { span, c: c.clone() };
    sun.target.position.copy(c);
    sun.position.copy(c).addScaledVector(sun.userData.direction, 100);
    const cam = sun.shadow.camera;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 2;
    cam.far = 205;
    cam.updateProjectionMatrix();
    sun.shadow.normalBias = Math.min(0.027, 0.0025 + span * 0.00026);
    renderer.shadowMap.needsUpdate = true;
  }
  // On the photo side of the aerial wipe, the same lit meshes render over the survey image.
  // Both passes share the camera and the WebGL context, including on phones.
  function reflectWetGround(cam) {
    landscape?.mirrors?.update(cam, Boolean(quality?.wetMirrors) && light === 'night' && mode !== 'aerial', prefersPhone.matches);
  }
  function present(cam,refresh=true) {
    if(lens && mode==='orbit')lens.render(cam,refresh,false,light==='night');
    else renderer.render(scene,cam);
  }
  function renderScene(refresh=true) {
    const cam = activeCamera(), photo = $('photo');
    reflectWetGround(cam);
    const split = mode === 'aerial' && !photo.hidden && photo.complete && photo.naturalWidth
      ? Math.round(viewWidth * Number($('wipe').value) / 100) : 0;
    if (split) {
      // The survey photo sits underneath the transparent half of the canvas.
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, split, viewHeight);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      if (split < viewWidth) {
        renderer.setScissor(split, 0, viewWidth - split, viewHeight);
        renderer.render(scene, cam);
      }
      renderer.setScissorTest(false);
    } else {
      present(cam,refresh);
    }
    markers.render(renderer, cam);
  }
  function draw() {
    if (fallback) {
      crowns.draw();
      return;
    }
    viewDirty = true;
    scheduleFrame();
  }
  function scheduleFrame() {
    clearTimeout(spinTimer);
    if (!isReady || !renderer || scheduled || contextLost || document.hidden) return;
    scheduled = true;
    requestAnimationFrame((now) => {
      scheduled = false;
      if (!model || contextLost || document.hidden) return;
      const refresh=viewDirty;
      if (viewDirty) {
        viewDirty = false;
        if (mode === 'orbit' && controls.enabled) controls.update();
        const active = activeCamera();
        active.updateMatrixWorld();
        crowns.draw();
        updateShadow();
        const north = v([-0.5, 0, -0.8660254]);
        const right = v([1, 0, 0]).applyQuaternion(active.quaternion);
        const up = v([0, 1, 0]).applyQuaternion(active.quaternion);
        $('needle').style.transform = 'rotate(' + Math.atan2(north.dot(right), north.dot(up)) + 'rad)';
      }
      const spinning = markers?.spin(now, Boolean(quality?.spinCrowns) && !reducedMotion.matches && !crowns.boardOpen);
      governor?.beginFrame();
      renderScene(refresh);
      governor?.endFrame(refresh);
      if (spinning && !scheduled) spinTimer = setTimeout(scheduleFrame, Math.max(0, 1000 / 24 - (performance.now() - now)));
    });
  }
  function framePark() {
    const aspect = camera.aspect || 1;
    const dir = v(aspect < 0.98 ? [1, 0.94, 0.16] : [-0.17, 0.98, 0.88]).normalize();
    const target = v([0.9, 0.25, 0.05]);
    controls.target.copy(target);
    camera.fov = 39;
    const corners = data.outline.map((q) => v(world(q[0], 325.15, q[1])));
    let low = 18,
      high = 260;
    for (let i = 0; i < 15; i++) {
      const dist = (low + high) / 2;
      camera.position.copy(target).addScaledVector(dir, dist);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const safe = corners.every((p) => {
        const q = p.clone().project(camera);
        return Math.abs(q.x) < 0.9 && Math.abs(q.y) < 0.82;
      });
      if (safe) high = dist;
      else low = dist;
    }
    camera.position.copy(target).addScaledVector(dir, high);
    camera.lookAt(target);
  }
  function pose(p) {
    const R = p.rotation,
      M = new T.Matrix4();
    M.set(
      R[0][0],
      -R[1][0],
      -R[2][0],
      0,
      R[0][1],
      -R[1][1],
      -R[2][1],
      0,
      R[0][2],
      -R[1][2],
      -R[2][2],
      0,
      0,
      0,
      0,
      1,
    );
    camera.quaternion.setFromRotationMatrix(M);
    camera.position.copy(v(p.position));
    camera.fov = (2 * Math.atan(p.height / (2 * p.focal)) * 180) / Math.PI;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  function size() {
    if ((!renderer || !data) && !fallback) return;
    const area = $('stage'),
      vw = area.clientWidth,
      vh = area.clientHeight;
    const aspect =
      fallback || mode === 'aerial'
        ? 1620 / 730
        : mode === 'photo' || mode === 'film'
          ? shot.width / shot.height
          : vw / Math.max(1, vh);
    const w = Math.max(1, Math.round(Math.min(vw, vh * aspect))),
      h = Math.max(1, Math.round(Math.min(vh, vw / aspect)));
    viewWidth = w;
    viewHeight = h;
    $('viewport').style.width = w + 'px';
    $('viewport').style.height = h + 'px';
    if (fallback) {
      crowns.draw();
      return;
    }
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (mode === 'orbit' && current === 'whole' && !camera.userData.moved) framePark();
    draw();
  }
  function compare() {
    const on = mode !== 'orbit' && (mode !== 'photo' || !!shot.photo),
      pct = +$('wipe').value;
    $('viewport').classList.toggle('aerial', mode === 'aerial');
    $('reference-tools').hidden = !on;
    $('photo').hidden = !on || pct === 0;
    $('photo').style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)';
    $('split').hidden = !on || pct === 0 || pct === 100;
    $('split').style.left = pct + '%';
    $('film-tools').hidden = mode !== 'film';
    if (mode === 'aerial') draw();
  }
  function stopFilm() {
    cancelAnimationFrame(playFrame);
    playFrame = 0;
    $('play').textContent = 'Play';
  }
  function filmFrame(i) {
    shot = data.track[i];
    pose(shot);
    $('photo').src = path + shot.photo;
    $('scrub').value = i;
    $('film-time').textContent = shot.seconds.toFixed(2) + ' s';
    draw();
  }
  function runFilm() {
    if (playFrame) {
      stopFilm();
      return;
    }
    let from = +$('scrub').value;
    if (from === data.track.length - 1) from = 0;
    playStart = performance.now() - (from * 1000) / 12;
    $('play').textContent = 'Pause';
    const frame = (now) => {
      const index = Math.min(data.track.length - 1, Math.floor(((now - playStart) * 12) / 1000));
      filmFrame(Math.max(0, index));
      if (index === data.track.length - 1) {
        stopFilm();
        return;
      }
      playFrame = requestAnimationFrame(frame);
    };
    playFrame = requestAnimationFrame(frame);
  }
  function setView(key) {
    if (key === 'spot' && focusPoint) {
      focus(focusPoint, focusName);
      return;
    }
    if (!model || fallback) return;
    stopFilm();
    clearMeasure();
    camera.userData.moved = false;
    current = key;
    // Clear pending orbit inertia before positioning a matched camera.
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = !reducedMotion.matches;
    if (key === 'aerial') {
      mode = 'aerial';
      $('photo').src = path + data.aerial;
      $('wipe-label').textContent = 'Aerial';
    } else if (key.startsWith('photo:')) {
      mode = 'photo';
      shot = data.shots[key.slice(6)];
      pose(shot);
      if (shot.photo) $('photo').src = path + shot.photo;
      else $('photo').removeAttribute('src');
      $('wipe-label').textContent = 'Photo';
    } else if (key === 'film') {
      mode = 'film';
      filmFrame(0);
      $('wipe-label').textContent = 'Video';
    } else {
      mode = 'orbit';
      const view = views[key];
      camera.up.set(0, 1, 0);
      if (key === 'whole') framePark();
      else {
        camera.fov = view[3];
        camera.position.copy(v(view[1]));
        controls.target.copy(v(view[2]));
        camera.lookAt(controls.target);
      }
      camera.updateProjectionMatrix();
      controls.update();
    }
    controls.enabled = mode === 'orbit';
    $('less').disabled = $('more').disabled = !controls.enabled;
    $('views').value = key === 'aerial' ? 'aerial' : key;
    $('view-name').textContent =
      mode === 'aerial'
        ? 'Aerial alignment'
        : mode === 'photo'
          ? shot.photo ? shot.source : shot.title
          : mode === 'film'
            ? 'Recorded pyramid pass'
            : views[key][0];
    $('orbit').setAttribute('aria-pressed', String(mode === 'orbit'));
    $('aerial').setAttribute('aria-pressed', String(mode === 'aerial'));
    if (contextMesh) contextMesh.visible = mode !== 'aerial';
    updateWeather();
    $('wipe').value = 50;
    compare();
    shadowAnchor = null;
    size();
    draw();
  }
  function zoom(factor) {
    if (mode !== 'orbit' || fallback) return;
    camera.userData.moved = true;
    const d = camera.position.clone().sub(controls.target);
    const len = d.length();
    d.multiplyScalar(Math.max(controls.minDistance, Math.min(controls.maxDistance, len * factor)) / len);
    camera.position.copy(controls.target).add(d);
    controls.update();
    draw();
  }
  function clearMeasure() {
    for (const o of marks) {
      scene.remove(o);
      o.geometry.dispose();
      o.material.dispose();
    }
    marks = [];
    points = [];
    measured = false;
    $('measure').setAttribute('aria-pressed', 'false');
    $('measure-result').hidden = true;
  }
  function measurement(on) {
    clearMeasure();
    measured = on;
    $('measure').setAttribute('aria-pressed', String(on));
    $('measure-result').hidden = !on;
    $('measure-result').textContent = 'Tap the first point';
    draw();
  }
  function feet(m) {
    const inch = Math.round(Math.abs(m) / 0.0254);
    return (m < -0.0127 ? '−' : '') + Math.floor(inch / 12) + '′ ' + (inch % 12) + '″';
  }
  function mark(hit) {
    if (!hit) return;
    if (points.length === 2) measurement(true);
    points.push(hit.point.clone());
    function marker(geometry, point) {
      const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ color: 0xc95f33, depthTest: false }));
      mesh.position.copy(point);
      mesh.renderOrder = 5;
      marks.push(mesh);
      scene.add(mesh);
      return mesh;
    }
    marker(new T.SphereGeometry(0.065, 10, 6), hit.point);
    if (points.length === 1) $('measure-result').textContent = 'Tap the second point';
    else {
      const [a, b] = points,
        d = b.clone().sub(a),
        len = d.length();
      if (len > 0.001) {
        const line = marker(new T.CylinderGeometry(0.016, 0.016, len, 8), a.clone().add(b).multiplyScalar(0.5));
        line.quaternion.setFromUnitVectors(v([0, 1, 0]), d.clone().normalize());
      }
      $('measure-result').textContent =
        feet(len) + ' line · ' + feet(Math.hypot(d.x, d.z)) + ' run · ' + feet(d.y) + ' rise';
    }
    draw();
  }
  async function init(surveyReq, modelReq) {
    const preQuality = window.ParkQuality
      ? ParkQuality.detect({ parkId: location.pathname })
      : { tier: 'high', rank: 2, antialias: true, powerPreference: 'high-performance', pixelRatio: Math.min(devicePixelRatio || 1, 2), minPixelRatio: 1.3, maxPixelRatio: Math.min(devicePixelRatio || 1, 2), anisotropy: 8, maxTex: 2048, shadows: true, shadowMapSize: 2048, postProcess: !prefersPhone.matches, mobileAssets: prefersPhone.matches, fullFinishes: true, secondaryKtx: true, wetMirrors: !prefersPhone.matches, spinCrowns: !reducedMotion.matches, ktxWorkers: 2 };
    renderer = new T.WebGLRenderer({
      canvas: $('map'),
      antialias: preQuality.antialias,
      alpha: true,
      powerPreference: preQuality.powerPreference,
    });
    quality = window.ParkQuality
      ? ParkQuality.detect({ parkId: location.pathname, gl: renderer.getContext() })
      : preQuality;
    renderer.setPixelRatio(quality.pixelRatio);
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.NeutralToneMapping;
    renderer.shadowMap.enabled = quality.shadows;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    scene = new T.Scene();
    lens = quality.postProcess ? ParkLens.create(T, renderer, scene) : null;
    governor = window.ParkQuality?.createGovernor({
      renderer,
      profile: quality,
      onResize() {
        if (!renderer || !viewWidth || !viewHeight) return;
        renderer.setSize(viewWidth, viewHeight, false);
        draw();
      },
      onDropPostProcess() {
        lens?.reset();
        lens = null;
        draw();
      },
    }) || null;
    camera = new T.PerspectiveCamera(42, 1, 0.035, 470);
    planCam = new T.OrthographicCamera(
      (-1620 * 0.07618) / 2,
      (1620 * 0.07618) / 2,
      (730 * 0.07618) / 2,
      (-730 * 0.07618) / 2,
      0.05,
      450,
    );
    planCam.position.set(0, 100, 0.7618);
    planCam.up.set(0, 0, -1);
    planCam.lookAt(0, 0, 0.7618);
    planCam.updateMatrixWorld();
    markers = window.HeritageMarkers.create(T, scene, draw);
    controls = new T.OrbitControls(camera, $('viewport'));
    controls.enableDamping = !reducedMotion.matches;
    controls.dampingFactor = 0.14;
    controls.minDistance = 0.26;
    controls.maxDistance = 215;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.screenSpacePanning = false;
    controls.target.set(0, 0.4, 0);
    controls.addEventListener('change', draw);
    controls.addEventListener('start', () => {
      camera.userData.moved = true;
    });
    hemi = new T.HemisphereLight();
    scene.add(hemi);
    sun = new T.DirectionalLight();
    sun.castShadow = quality.shadows;
    sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    sun.shadow.bias = -0.00026;
    scene.add(sun, sun.target);
    const ktx = new T.KTX2Loader()
      .setTranscoderPath(path)
      .setWorkerLimit(quality.ktxWorkers)
      .detectSupport(renderer);
    const loader = new T.GLTFLoader().setKTX2Loader(ktx).setMeshoptDecoder(T.MeshoptDecoder);
    // On low/mid tiers, skip secondary KTX2 transcodes to save startup worker time.
    // ParkFinish still supplies procedural concrete/steel micro-normals on mid+.
    if (!quality.secondaryKtx) loader.register(parser => ({
      name: 'HeritageMobile',
      beforeRoot() {
        for (const material of parser.json.materials) {
          delete material.normalTexture;
          delete material.occlusionTexture;
          if (material.pbrMetallicRoughness) delete material.pbrMetallicRoughness.metallicRoughnessTexture;
        }
      },
    }));
    const skyPromise = ParkSky.create(T, scene, renderer, 'lighting/', {
      mobileAssets: quality.mobileAssets,
      maxDim: quality.maxTex,
    }).catch(error => {
      console.warn('Using a plain sky', error);
      return null;
    });
    lightScene('day', false);
    const lighting = HeritageDaylight.load(T, quality).catch(error => { console.warn(error); return null; });
    const surveyPromise = surveyReq.then((r) => {
      if (!r.ok) throw Error('Survey metadata is unavailable.');
      return r.json();
    });
    const response = await modelReq;
    if (!response.ok) throw Error('Model download failed (' + response.status + ').');
    const packed = new Uint8Array(await response.arrayBuffer());
    const buffer =
      packed[0] === 0x1f && packed[1] === 0x8b
        ? await new Response(
            new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip')),
          ).arrayBuffer()
        : packed.buffer;
    $('load-text').textContent = 'Drawing Heritage Park…';
    const scenePromise = loader.parseAsync(buffer, '').then(gltf => gltf.scene).finally(() => ktx.dispose());
    [model, atmosphere, data] = await Promise.all([scenePromise, skyPromise, surveyPromise]);
    scene.add(model);
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      tune(o.material);
      if (o.material.name.startsWith('Surrounding landscape')) {
        contextMesh = o;
        o.castShadow = false;
      }
      // These continuous riding surfaces receive the cached shadows from rails, ledges and other obstacles.
      // Casting their own nearly coplanar fragments produces diagonal bands at distant viewpoints.
      if (
        /^(Court ·|Bowl · dry|Plaza \||Cut concrete|Landscape · mown|Approach ·|Pavilion · herringbone|Distant building|Neighborhood trees|Landscape · hardwood)/.test(
          o.material.name,
        )
      )
        o.castShadow = false;
      o.material.shadowSide = o.material.side;
      o.userData.sourceParts ||= [];
    });
    const atlas = await lighting;
    if (atlas) {
      try { landscape = HeritageDaylight.install(T, renderer, scene, model, atlas); }
      catch (error) { console.warn('Using live shadows', error); }
    }
    const query=new URLSearchParams(location.search);
    let selected=query.get('light');
    if (!selected) try { selected=localStorage.getItem(storeKey); } catch {}
    $('lighting').querySelector('[value="night"]').disabled=!landscape;
    await requestLight(Object.hasOwn(HeritageDaylight.presets, selected) ? selected : 'day', false);
    document.querySelector('.weather').hidden=false;
    options();
    $('orbit').onclick = () => setView('whole');
    $('aerial').onclick = () => setView('aerial');
    $('views').onchange = (e) => setView(e.target.value);
    $('more').onclick = () => zoom(0.78);
    $('less').onclick = () => zoom(1 / 0.78);
    $('measure').onclick = () => measurement(!measured);
    $('wipe').oninput = compare;
    $('play').onclick = runFilm;
    $('scrub').oninput = (e) => {
      stopFilm();
      filmFrame(+e.target.value);
    };
    $('lighting').onchange = (e) => requestLight(e.target.value);
    $('map').addEventListener('keydown', (e) => {
      if (e.key === '+') zoom(0.8);
      else if (e.key === '-') zoom(1.25);
      else if (e.key === 'Escape') measurement(false);
    });
    $('map').addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      contextLost = true;
      landscape?.mirrors?.clear();
      lens?.reset();
      clearTimeout(spinTimer);
      markers.spin(0, false);
      $('loading').hidden = false;
      $('load-text').textContent = 'Restoring graphics…';
    });
    $('map').addEventListener('webglcontextrestored', () => {
      contextLost = false;
      shadowAnchor = null;
      $('loading').hidden = true;
      draw();
    });
    size();
    const initial=query.get('view');
    setView(Object.hasOwn(views,initial) ? initial : 'whole');
    if (quality.rank < 3) {
      // Warm up programs and upload textures in short slices while the instant
      // preview still handles taps, avoiding a single blocking first frame.
      const textures = new Set();
      model.traverse(o => {
        const m = o.material;
        if (!m) return;
        for (const prop of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
          if (m[prop]) textures.add(m[prop]);
        }
      });
      if (atlas?.atlas?.illumination) textures.add(atlas.atlas.illumination);
      if (atlas?.maps) {
        for (const entry of Object.values(atlas.maps)) {
          if (entry?.value?.isTexture) textures.add(entry.value);
        }
      }
      if (atlas?.grounds) {
        if (atlas.grounds.groundShade?.value?.isTexture) textures.add(atlas.grounds.groundShade.value);
        if (atlas.grounds.turfMap?.value?.isTexture) textures.add(atlas.grounds.turfMap.value);
        if (atlas.grounds.trees?.isTexture) textures.add(atlas.grounds.trees);
      }
      const ready = renderer.compileAsync ? renderer.compileAsync(scene, activeCamera()) : Promise.resolve();
      let started = performance.now();
      for (const texture of textures) {
        renderer.initTexture(texture);
        if (performance.now() - started > 6) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          started = performance.now();
        }
      }
      await ready;
    }
    isReady = true;
    connect();
    viewDirty = false;
    activeCamera().updateMatrixWorld();
    crowns.draw();
    updateShadow();
    renderScene(true);
    window.__stCloudPreview?.dismiss();
    $('loading').hidden = true;
    window.__parkPerf = window.__parkPerf || {};
    window.__parkPerf.first3d = window.__parkPerf.fullReady = Math.round(performance.now());
  }
  const partBoards = [
    ['bank-ledge', ['Bank platform']],
    ['flat-bar-1', ['West flat rail']],
    ['flat-bar-2', ['A-frame rail']],
    ['ledge-4', ['A-frame ledge', 'A-frame coping', 'A-frame curved face']],
    ['rail', ['East bank rail']],
    [
      'six-stair',
      ['Stair handrail', 'Stair tread', 'Stair riser', 'Stair cheek', 'Stair nosing', 'Stair side joint'],
    ],
    ['pyramid', ['Pyramid face']],
    ['box', ['Pyramid granite pad']],
    ['ledge-1', ['West entrance seat']],
    ['bench', ['West coping-side seat']],
    ['ledge-2', ['West ledge one']],
    ['ledge-3', ['West ledge two']],
    ['long-ledge-1', ['West descending ledge']],
    ['long-ledge-2', ['Northeast ledge']],
    ['wedge', ['North wedge', 'Wedge ']],
    ['mini-quarter', ['Mini quarter']],
    ['corner-quarter', ['Southeast quarter']],
    ['end-bank', ['East end quarter', 'End quarter']],
    ['l-ledge', ['L ledge']],
    ['manual-pad', ['Manual pad']],
    ['planter', ['Planter ']],
    ['two-stairs', ['Two-stair', 'Kicker ']],
    [
      'pool-blocks',
      ['Pool coping block', 'Pool block', 'Continuous buff', 'Recessed mortar', 'Raised coping', 'Back strip'],
    ],
    ['bowl', ['Connected shallow', 'Bowl steel coping', 'Deep bowl', 'Bowl shoulder']],
  ];
  // These riding planes share a merged draw call. Pick inside the surveyed X/Z outlines.
  const bankPolygons = {
    'wave-bank': [
      [
        [-11.778, -12.036],
        [-9.87, -12.036],
        [-9.824, -3.308],
        [-11.847, -3.979],
      ],
      [
        [-11.847, -3.979],
        [-9.824, -3.308],
        [-13.98, 1.291],
        [-16.079, 0.558],
      ],
      [
        [-16.079, 0.558],
        [-13.98, 1.291],
        [-14.086, 7.847],
        [-16.223, 7.847],
      ],
    ],
    'bank-2': [
      [
        [11.704, -12.036],
        [13.52, -12.036],
        [13.52, -4.298],
        [11.52, -3.676],
      ],
      [
        [11.52, -3.676],
        [13.52, -4.298],
        [15.3, -2.575],
        [13.946, -1.268],
      ],
    ],
    'bank-1': [
      [
        [-3.773, 8.279],
        [1.315, 7.163],
        [1.232, 9.728],
        [-1.486, 10.349],
      ],
      [
        [1.315, 7.163],
        [5.75, 8.392],
        [4.078, 10.429],
        [1.232, 9.728],
      ],
      [
        [-1.486, 10.349],
        [1.232, 9.728],
        [4.078, 10.429],
        [2.133, 13.332],
        [1.219, 13.332],
      ],
    ],
    'stair-bank': [
      [
        [16.193, 5.085],
        [18.811, 5.085],
        [18.72, 12.57],
        [15.986, 12.57],
      ],
    ],
    'flat-bar-2': [
      [
        [-1.143, -12.036],
        [1.263, -12.036],
        [1.123, -6.841],
        [-1.318, -6.841],
      ],
      [
        [1.263, -12.036],
        [3.666, -12.036],
        [3.561, -6.841],
        [1.123, -6.841],
      ],
    ],
  };
  function inside(x, z, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[i],
        [bx, bz] = ring[j];
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
    }
    return inside;
  }
  function boardAt(hit) {
    const { x, z } = hit.point;
    const range = hit.object.userData.sourceParts?.find(
      ([, start, count]) => hit.faceIndex >= start && hit.faceIndex < start + count,
    );
    if (range) {
      const entry = partBoards.find(([, prefixes]) => prefixes.some((p) => range[0].startsWith(p)));
      if (entry) return entry[0];
    }
    return Object.entries(bankPolygons).find(([, rings]) => rings.some((ring) => inside(x, z, ring)))?.[0];
  }
  function project(point) {
    const w = viewWidth,
      h = viewHeight;
    if (fallback) return [((point[0] / 0.07618 + 810) * w) / 1620, ((point[2] / 0.07618 + 355) * h) / 730];
    projected.fromArray(point).project(activeCamera());
    if (projected.z < -1 || projected.z > 1) return null;
    return [((projected.x + 1) * w) / 2, ((1 - projected.y) * h) / 2];
  }
  function pick(x, y) {
    const view = $('viewport'),
      w = view.clientWidth,
      h = view.clientHeight;
    if (x < 0 || x > w || y < 0 || y > h) return null;
    if (fallback) return { point: [((x / w) * 1620 - 810) * 0.07618, 1, ((y / h) * 730 - 355) * 0.07618] };
    ray.setFromCamera({ x: (x / w) * 2 - 1, y: 1 - (y / h) * 2 }, activeCamera());
    const hit = ray.intersectObject(model, true)[0];
    return hit ? { point: hit.point.toArray(), spot: boardAt(hit) } : null;
  }
  function heightAt(x, z) {
    if (!model || fallback) return 1;
    ray.set(new T.Vector3(x, 40, z), new T.Vector3(0, -1, 0));
    return ray.intersectObject(model, true)[0]?.point.y ?? 1;
  }
  let focusPoint, focusName;
  function focus(point, name) {
    if (fallback) {
      $('view-name').textContent = name;
      draw();
      return;
    }
    focusPoint = point;
    focusName = name;
    setView('whole');
    current = 'spot';
    updateWeather();
    camera.userData.moved = true;
    const t = v(point);
    controls.target.copy(t);
    const offset = v([-0.35, 0.83, 1])
      .normalize()
      .multiplyScalar(name === 'West Bowl' ? 26 : 13);
    camera.position.copy(t).add(offset);
    camera.fov = 42;
    camera.lookAt(t);
    camera.updateProjectionMatrix();
    controls.update();
    activeCamera().updateMatrixWorld();
    $('view-name').textContent = name;
    let option = $('views').querySelector('[value=spot]');
    if (!option) {
      option = new Option(name, 'spot');
      $('area-options').append(option);
    }
    option.textContent = name;
    $('views').value = 'spot';
    shadowAnchor = null;
    draw();
  }
  function connect() {
    const view = {
      focus,
      project,
      heightAt,
      pick,
      draw,
      overview: () => setView('whole'),
      stopMeasuring: () => {
        if (measured) measurement(false);
      },
      showPins: () => !measured && (mode === 'orbit' || mode === 'aerial' || fallback),
      fallback,
      projectCrown(point) {
        if (!fallback) return markers.project(point, activeCamera(), viewWidth, viewHeight);
        const anchor = project(point);
        return { x: anchor[0], y: anchor[1], depth: 100, anchor, side: Math.max(14, viewWidth / (1620 * 0.07618 * 0.9)) };
      },
      placeCrowns(visible) {
        if (!fallback) markers.place(visible);
      },
    };
    window.heritageMap = {
      ...view,
      get ready() {
        return isReady;
      },
      get state() {
        return { mode, view: current, light, measuring: measured, fallback };
      },
      setView,
    };
    crowns.attach(view);
  }
  function showFallback(err) {
    console.warn('Using the survey aerial:', err.message);
    window.__stCloudPreview?.dismiss();
    fallback = true;
    mode = 'aerial';
    isReady = true;
    $('photo').onerror = () => {
      $('loading').hidden = false;
      $('load-text').textContent = 'Map imagery is unavailable. Park crowns are available above.';
    };
    $('photo').src = path + 'references/aerial.jpg';
    $('photo').hidden = false;
    $('photo').style.clipPath = '';
    $('split').hidden = $('reference-tools').hidden = true;
    $('view-name').textContent = 'Survey aerial';
    $('orbit').disabled = true;
    $('orbit').setAttribute('aria-pressed', 'false');
    $('aerial').setAttribute('aria-pressed', 'true');
    $('aerial').onclick = () => {
      $('view-name').textContent = 'Survey aerial';
    };
    $('views').replaceChildren(new Option('Survey aerial', 'aerial'));
    for (const id of ['lighting', 'views', 'measure', 'less', 'more']) $(id).disabled = true;
    $('loading').hidden = true;
    size();
    connect();
  }
  function saveView() {
    const view = $('viewport'),
      canvas = document.createElement('canvas');
    const w = view.clientWidth,
      h = view.clientHeight;
    const ratio = fallback ? 2 : renderer.getPixelRatio();
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    const photo = $('photo');
    function paintPhoto() {
      if (photo.hidden || !photo.complete || !photo.naturalWidth) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w * (fallback ? 1 : Number($('wipe').value) / 100), h);
      ctx.clip();
      ctx.drawImage(photo, 0, 0, w, h);
      ctx.restore();
    }
    if (mode === 'aerial') paintPhoto();
    if (!fallback) {
      renderScene();
      ctx.drawImage($('map'), 0, 0, w, h);
    }
    if (mode !== 'aerial') paintPhoto();
    crowns.exportMarkers(ctx);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a'),
        url = URL.createObjectURL(blob);
      a.href = url;
      a.download = 'heritage-park.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    $('map-options').open = false;
  }
  const pointers = new Map();
  let multitouch = false;
  const surface = $('viewport');
  surface.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, crown: crowns.targetAt(e) });
    if (mode === 'aerial') surface.setPointerCapture(e.pointerId);
    if (pointers.size > 1) multitouch = true;
  }, true);
  surface.addEventListener('pointermove', (e) => {
    const press = pointers.get(e.pointerId);
    if (press && Math.hypot(press.x - e.clientX, press.y - e.clientY) > 7) press.drag = true;
  });
  surface.addEventListener('pointerup', (e) => {
    const press = pointers.get(e.pointerId), multi = multitouch;
    pointers.delete(e.pointerId);
    if (!pointers.size) multitouch = false;
    if (!isReady || multi || !press || press.drag || Math.hypot(press.x - e.clientX, press.y - e.clientY) > 7) return;
    if (press.crown) {
      crowns.openTarget(press.crown);
      return;
    }
    if (!measured && !crowns.placing && !(mode === 'orbit' || mode === 'aerial')) return;
    const r = surface.getBoundingClientRect();
    const hit = pick(e.clientX - r.left, e.clientY - r.top);
    if (measured) {
      if (hit) mark({ point: v(hit.point) });
    } else crowns.tap(hit);
  });
  surface.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) multitouch = false;
  });
  $('photo').addEventListener('load', draw);
  $('save-png').onclick = saveView;
  document.addEventListener('pointerdown', (e) => {
    if (!$('map-options').contains(e.target)) $('map-options').open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (
      document.querySelector('dialog[open]') ||
      e.target.closest('input,select,button,summary') ||
      crowns.placing ||
      !isReady
    )
      return;
    if (e.key.toLowerCase() === 'o' && !fallback) setView('whole');
    if (e.key.toLowerCase() === 'm' && !fallback) measurement(!measured);
    if (e.key === 'Escape') $('map-options').open = false;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(spinTimer);
      markers?.spin(0, false);
      stopFilm();
    } else draw();
  });
  reducedMotion.addEventListener('change', () => {
    if (controls) controls.enableDamping = !reducedMotion.matches;
    draw();
  });
  new ResizeObserver(size).observe($('stage'));
  async function start() {
    if (!T) throw Error('The 3D renderer is unavailable.');
    await window.__stCloudPreview?.before3D?.();
    const surveyReq = fetch(path + 'survey.json?v=studio1');
    const modelReq = fetch(path + 'park.glb.gz');
    await init(surveyReq, modelReq);
  }
  start().catch(showFallback);
})();
