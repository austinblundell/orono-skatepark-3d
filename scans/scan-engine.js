// Shared Three.js LiDAR 3D scan loader, viewport controller, tape measure, and side-by-side sync engine.
// Supports .glb (including meshopt/gzipped), .ply (meshes & LiDAR point clouds), and .obj meshes.
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PLYLoader} from 'three/addons/loaders/PLYLoader.js';
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';

const DEG = Math.PI / 180;

export async function maybeGunzip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw Error('This browser cannot decompress gzipped 3D models.');
    const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(ds).arrayBuffer();
  }
  return arrayBuffer;
}

export async function parseScanModel(arrayBuffer, format) {
  const raw = await maybeGunzip(arrayBuffer);
  const fmt = (format || 'glb').toLowerCase();

  if (fmt === 'glb') {
    const loader = new GLTFLoader();
    if (MeshoptDecoder) {
      try { await MeshoptDecoder.ready; loader.setMeshoptDecoder(MeshoptDecoder); } catch {}
    }
    const gltf = await new Promise((resolve, reject) => loader.parse(raw, '', resolve, reject));
    const root = gltf.scene || gltf.scenes?.[0] || new THREE.Group();
    let isPointCloud = false, vertexCount = 0;
    root.traverse(obj => {
      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        vertexCount += obj.geometry?.attributes?.position?.count || 0;
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m.side = THREE.DoubleSide;
        }
      } else if (obj.isPoints) {
        isPointCloud = true;
        vertexCount += obj.geometry?.attributes?.position?.count || 0;
      }
    });
    return {root, isPointCloud, vertexCount};
  }

  if (fmt === 'ply') {
    const loader = new PLYLoader();
    const geom = loader.parse(raw);
    const hasColor = !!geom.attributes?.color;
    const hasFaces = !!geom.index && geom.index.count >= 3;
    const vertexCount = geom.attributes?.position?.count || 0;
    const group = new THREE.Group();
    if (hasFaces) {
      if (!geom.attributes.normal) geom.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: hasColor,
        color: hasColor ? 0xffffff : 0xc9c6bc,
        roughness: 0.85,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return {root: group, isPointCloud: false, vertexCount};
    }
    // LiDAR point cloud PLY
    const mat = new THREE.PointsMaterial({
      size: 0.045,
      sizeAttenuation: true,
      vertexColors: hasColor,
      color: hasColor ? 0xffffff : 0x3b4d47,
    });
    const points = new THREE.Points(geom, mat);
    group.add(points);
    return {root: group, isPointCloud: true, vertexCount};
  }

  if (fmt === 'obj') {
    const loader = new OBJLoader();
    const text = new TextDecoder().decode(raw);
    const root = loader.parse(text);
    let vertexCount = 0;
    const fallbackMat = new THREE.MeshStandardMaterial({color: 0xc8c5bc, roughness: 0.84, metalness: 0.05, side: THREE.DoubleSide});
    root.traverse(obj => {
      if (obj.isMesh) {
        if (!obj.geometry.attributes.normal) obj.geometry.computeVertexNormals();
        obj.material = fallbackMat;
        obj.castShadow = true;
        obj.receiveShadow = true;
        vertexCount += obj.geometry?.attributes?.position?.count || 0;
      }
    });
    return {root, isPointCloud: false, vertexCount};
  }

  throw Error('Unsupported 3D scan format: ' + fmt);
}

export function disposeObject(obj) {
  if (!obj) return;
  obj.traverse(child => {
    if (child.geometry) child.geometry.dispose();
    const mats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : [];
    for (const m of mats) {
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
        if (m[k]?.dispose) m[k].dispose();
      }
      m.dispose?.();
    }
  });
}

export function normalizeModel(rawRoot, transform = {}) {
  const {scale = 1, rotX = 0, rotY = 0, rotZ = 0} = transform || {};
  const wrapper = new THREE.Group();
  const inner = new THREE.Group();
  inner.add(rawRoot);
  inner.rotation.set(rotX * DEG, rotY * DEG, rotZ * DEG);
  inner.scale.setScalar(scale || 1);
  wrapper.add(inner);
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(wrapper);
  if (box.isEmpty()) {
    return {group: wrapper, bounds: {w: 1, d: 1, h: 1}, radius: 1, center: new THREE.Vector3()};
  }
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  // Center XZ on origin and rest the lowest point cleanly at y = 0.
  inner.position.set(-center.x, -box.min.y, -center.z);
  wrapper.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const sphere = new THREE.Sphere();
  finalBox.getBoundingSphere(sphere);

  return {
    group: wrapper,
    bounds: {
      w: Math.max(0.01, +size.x.toFixed(3)),
      d: Math.max(0.01, +size.z.toFixed(3)),
      h: Math.max(0.01, +size.y.toFixed(3)),
    },
    radius: Math.max(0.5, sphere.radius),
    center: sphere.center.clone(),
  };
}

export class ScanViewport {
  constructor(container, options = {}) {
    this.container = container;
    this.options = options;
    this.onCameraChange = options.onCameraChange || null;
    this.onMeasureChange = options.onMeasureChange || null;
    this.onPickPoint = options.onPickPoint || null;
    this.onCrownClick = options.onCrownClick || null;
    this.unitsFn = options.getUnits || (() => window.MobLidarScans?.getUnits() || 'ft');

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(options.background || 0xe7eae4);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 2500);
    this.camera.position.set(10, 8, 12);

    this.renderer = new THREE.WebGLRenderer({antialias: true, preserveDrawingBuffer: !!options.preserveDrawingBuffer, powerPreference: 'high-performance'});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'scan-canvas';
    this.renderer.domElement.tabIndex = 0;

    this.overlay = document.createElement('div');
    this.overlay.className = 'scan-overlay';
    this.crownLayer = document.createElement('div');
    this.crownLayer.className = 'scan-crowns-layer';

    container.append(this.renderer.domElement, this.overlay, this.crownLayer);

    // Daylight studio rig
    const hemi = new THREE.HemisphereLight(0xf6f9ff, 0x898476, 1.35);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xfff7ea, 1.65);
    this.sun.position.set(18, 28, 16);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun);
    const fill = new THREE.DirectionalLight(0xd9e8f5, 0.55);
    fill.position.set(-16, 12, -14);
    this.scene.add(fill);

    // Calibrated 1 m / 5 m metric reference grid
    this.gridGroup = new THREE.Group();
    this.scene.add(this.gridGroup);
    this.rebuildGrid(20);
    this.gridVisible = options.grid !== false;
    this.gridGroup.visible = this.gridVisible;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 600;

    this.suppressSync = false;
    this.controls.addEventListener('change', () => {
      this.updateOverlays();
      if (!this.suppressSync && this.onCameraChange) this.onCameraChange(this.getCameraState());
    });

    this.raycaster = new THREE.Raycaster();
    this.modelGroup = null;
    this.rawModel = null;
    this.isPointCloud = false;
    this.bounds = {w: 1, d: 1, h: 1};
    this.radius = 5;
    this.center = new THREE.Vector3(0, 0.5, 0);

    // Measurements state
    this.measureMode = false;
    this.pickMode = false;
    this.pendingPoint = null;
    this.measurements = []; // {id, label, a, b, dist, horiz, vert, saved, group, badgeEl}
    this.savedMeasures = [];
    this.measureGroup = new THREE.Group();
    this.scene.add(this.measureGroup);
    this.pendingGroup = new THREE.Group();
    this.scene.add(this.pendingGroup);

    // 3D Crown markers overlay
    this.crownPins = [];
    this.crownsVisible = true;

    // Pointer interaction for tap-to-measure & tap-to-place-crown
    let down = null;
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      down = {x: e.clientX, y: e.clientY, t: performance.now()};
    });
    dom.addEventListener('pointerup', e => {
      if (!down || e.button !== 0) return;
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const dt = performance.now() - down.t;
      down = null;
      if (dist > 6 || dt > 550) return;
      if (!this.measureMode && !this.pickMode) return;
      const hit = this.raycastClient(e.clientX, e.clientY);
      if (!hit) return;
      if (this.pickMode && this.onPickPoint) {
        this.onPickPoint(hit.point, hit.object?.name || '');
        return;
      }
      if (this.measureMode) this.addMeasurePoint(hit.point);
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.running = true;
    this.animate = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(this.animate);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    this.animate();
  }

  rebuildGrid(extent) {
    while (this.gridGroup.children.length) {
      const c = this.gridGroup.children.pop();
      c.geometry?.dispose?.();
      c.material?.dispose?.();
    }
    const size = Math.max(10, Math.min(200, Math.ceil(extent / 5) * 5 * 2));
    const major = new THREE.GridHelper(size, Math.round(size / 5), 0x6f847c, 0x9aa9a2);
    major.position.y = -0.004;
    major.material.transparent = true;
    major.material.opacity = 0.45;
    const minor = new THREE.GridHelper(size, size, 0xb9c3bd, 0xc8d0cb);
    minor.position.y = -0.006;
    minor.material.transparent = true;
    minor.material.opacity = 0.35;
    this.gridGroup.add(minor, major);
  }

  setGridVisible(on) {
    this.gridVisible = !!on;
    this.gridGroup.visible = this.gridVisible;
  }

  setPointSize(size) {
    if (!this.modelGroup) return;
    this.modelGroup.traverse(o => {
      if (o.isPoints && o.material) { o.material.size = size; o.material.needsUpdate = true; }
    });
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.updateOverlays();
  }

  setParsedModel(parsed, transform = {}, {keepCamera = false} = {}) {
    if (this.modelGroup) {
      this.scene.remove(this.modelGroup);
      // Only dispose if replacing with a brand new rawModel
      if (this.rawModel !== parsed.root) disposeObject(this.modelGroup);
    }
    this.rawModel = parsed.root;
    this.isPointCloud = !!parsed.isPointCloud;
    const norm = normalizeModel(parsed.root, transform);
    this.modelGroup = norm.group;
    this.bounds = norm.bounds;
    this.radius = norm.radius;
    this.center = norm.center;
    this.scene.add(this.modelGroup);

    // Adjust shadow camera and raycast point threshold to model scale
    const span = Math.max(this.bounds.w, this.bounds.d, this.bounds.h, 2);
    this.sun.shadow.camera.left = -span;
    this.sun.shadow.camera.right = span;
    this.sun.shadow.camera.top = span;
    this.sun.shadow.camera.bottom = -span;
    this.sun.shadow.camera.near = 0.5;
    this.sun.shadow.camera.far = span * 6 + 30;
    this.sun.position.set(span * 0.9, span * 1.4 + 4, span * 0.8);
    this.sun.shadow.camera.updateProjectionMatrix();
    this.raycaster.params.Points.threshold = Math.max(0.05, Math.min(0.35, span * 0.015));

    this.rebuildGrid(Math.max(this.bounds.w, this.bounds.d));
    if (!keepCamera) this.setView('orbit');
    this.updateOverlays();
    return this.bounds;
  }

  async loadFromBuffer(arrayBuffer, format, transform = {}) {
    const parsed = await parseScanModel(arrayBuffer, format);
    const bounds = this.setParsedModel(parsed, transform);
    return {parsed, bounds, isPointCloud: parsed.isPointCloud, vertexCount: parsed.vertexCount};
  }

  setView(preset) {
    const r = Math.max(1.5, this.radius);
    const fovRad = this.camera.fov * DEG;
    const dist = Math.max(2.2, (r / Math.sin(fovRad / 2)) * 0.92);
    const target = new THREE.Vector3(0, this.bounds.h * 0.35, 0);
    this.controls.target.copy(target);
    if (preset === 'top') {
      this.camera.position.set(0, Math.max(dist * 1.15, this.bounds.h + 4), 0.01);
    } else if (preset === 'side') {
      this.camera.position.set(dist * 1.05, Math.max(this.bounds.h * 0.45, 1.2), 0);
    } else {
      this.camera.position.set(dist * 0.68, Math.max(dist * 0.52, this.bounds.h + 1.2), dist * 0.72);
    }
    this.controls.update();
    this.updateOverlays();
  }

  getCameraState() {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    return {
      distance: sph.radius,
      phi: sph.phi,
      theta: sph.theta,
      target: this.controls.target.toArray(),
    };
  }

  applyCameraSync(state, {syncDistance = true, syncAngles = true} = {}) {
    const curOffset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(curOffset);
    if (syncDistance && Number.isFinite(state.distance)) sph.radius = Math.max(0.4, Math.min(600, state.distance));
    if (syncAngles) {
      if (Number.isFinite(state.phi)) sph.phi = Math.max(0.05, Math.min(Math.PI * 0.49, state.phi));
      if (Number.isFinite(state.theta)) sph.theta = state.theta;
    }
    const nextOffset = new THREE.Vector3().setFromSpherical(sph);
    this.suppressSync = true;
    this.camera.position.copy(this.controls.target).add(nextOffset);
    this.controls.update();
    this.suppressSync = false;
    this.updateOverlays();
  }

  // Exact ground-plane physical scale bar at the camera's orbit target depth
  computeScaleBar() {
    const h = Math.max(1, this.container.clientHeight);
    const dist = this.camera.position.distanceTo(this.controls.target);
    const visibleH = 2 * Math.tan((this.camera.fov * DEG) / 2) * dist;
    const metresPerPx = visibleH / h;
    const units = this.unitsFn();
    const targetPx = 88;
    if (units === 'm') {
      const steps = [0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
      const raw = metresPerPx * targetPx;
      const span = steps.find(s => s >= raw * 0.7) || steps[steps.length - 1];
      return {px: Math.round(span / metresPerPx), label: span < 1 ? Math.round(span * 100) + ' cm' : span + ' m'};
    }
    const ftSteps = [0.5, 1, 2, 3, 5, 10, 20, 30, 50, 100, 200];
    const rawFt = (metresPerPx * targetPx) / 0.3048;
    const spanFt = ftSteps.find(s => s >= rawFt * 0.7) || ftSteps[ftSteps.length - 1];
    return {
      px: Math.round((spanFt * 0.3048) / metresPerPx),
      label: spanFt < 1 ? Math.round(spanFt * 12) + ' in' : spanFt + ' ft',
    };
  }

  raycastClient(clientX, clientY) {
    if (!this.modelGroup) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.modelGroup, true);
    return hits.find(h => h.object.visible) || null;
  }

  // ---------- 3D Tape Measure ----------
  setMeasureMode(on) {
    this.measureMode = !!on;
    if (on) this.pickMode = false;
    if (!on) this.clearPending();
    this.renderer.domElement.style.cursor = this.measureMode || this.pickMode ? 'crosshair' : '';
  }

  setPickMode(on) {
    this.pickMode = !!on;
    if (on) { this.measureMode = false; this.clearPending(); }
    this.renderer.domElement.style.cursor = this.measureMode || this.pickMode ? 'crosshair' : '';
  }

  clearPending() {
    this.pendingPoint = null;
    while (this.pendingGroup.children.length) {
      const c = this.pendingGroup.children.pop();
      c.geometry?.dispose?.(); c.material?.dispose?.();
    }
  }

  addMeasurePoint(pt) {
    const p = pt.clone();
    const dotSize = Math.max(0.03, Math.min(0.14, this.radius * 0.012));
    if (!this.pendingPoint) {
      this.clearPending();
      this.pendingPoint = p;
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(dotSize, 12, 8),
        new THREE.MeshBasicMaterial({color: 0xd95d2b, depthTest: false})
      );
      dot.position.copy(p);
      dot.renderOrder = 10;
      this.pendingGroup.add(dot);
      this.onMeasureChange?.({pending: p.toArray(), list: this.getMeasurements()});
      return;
    }
    const a = this.pendingPoint;
    this.clearPending();
    this.addMeasurementSegment(a, p, {label: '', saved: false});
  }

  addMeasurementSegment(aVec, bVec, {label = '', saved = false} = {}) {
    const a = aVec instanceof THREE.Vector3 ? aVec.clone() : new THREE.Vector3(...aVec);
    const b = bVec instanceof THREE.Vector3 ? bVec.clone() : new THREE.Vector3(...bVec);
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const dist = Math.hypot(dx, dy, dz);
    const horiz = Math.hypot(dx, dz);
    const vert = Math.abs(dy);
    const angle = horiz > 1e-5 ? Math.atan2(vert, horiz) * (180 / Math.PI) : 90;

    const color = saved ? 0x145c51 : 0xd95d2b;
    const grp = new THREE.Group();
    const dotSize = Math.max(0.03, Math.min(0.14, this.radius * 0.012));
    const dotGeo = new THREE.SphereGeometry(dotSize, 12, 8);
    const dotMat = new THREE.MeshBasicMaterial({color, depthTest: false});
    const mA = new THREE.Mesh(dotGeo, dotMat); mA.position.copy(a); mA.renderOrder = 10;
    const mB = new THREE.Mesh(dotGeo, dotMat); mB.position.copy(b); mB.renderOrder = 10;

    const lineGeo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const lineMat = new THREE.LineBasicMaterial({color, depthTest: false});
    const line = new THREE.Line(lineGeo, lineMat);
    line.renderOrder = 9;
    grp.add(mA, mB, line);

    // Vertical & horizontal rise/run right-triangle guides when both are meaningful
    if (vert > 0.03 && horiz > 0.03) {
      const corner = new THREE.Vector3(b.x, a.y, b.z);
      const guideGeo = new THREE.BufferGeometry().setFromPoints([a, corner, b]);
      const guideMat = new THREE.LineDashedMaterial({color: saved ? 0x2a8878 : 0x456b60, dashSize: 0.14, gapSize: 0.09, depthTest: false});
      const guide = new THREE.Line(guideGeo, guideMat);
      guide.computeLineDistances();
      guide.renderOrder = 8;
      grp.add(guide);
    }

    const badge = document.createElement('div');
    badge.className = 'measure-pill' + (saved ? ' saved' : '');
    this.overlay.append(badge);
    this.measureGroup.add(grp);

    const entry = {
      id: 'm-' + Math.random().toString(36).slice(2, 9),
      label, saved,
      a: a.toArray(), b: b.toArray(),
      mid: a.clone().add(b).multiplyScalar(0.5),
      dist, horiz, vert, angle,
      group: grp, badgeEl: badge,
    };
    this.measurements.push(entry);
    this.refreshMeasureBadges();
    this.updateOverlays();
    this.onMeasureChange?.({pending: null, latest: entry, list: this.getMeasurements()});
    return entry;
  }

  loadSavedMeasurements(list = []) {
    this.clearMeasurements({onlySaved: true});
    for (const m of list || []) {
      if (Array.isArray(m.a) && Array.isArray(m.b)) {
        this.addMeasurementSegment(m.a, m.b, {label: m.label || '', saved: true});
      }
    }
  }

  clearMeasurements({onlySaved = false, onlyUnsaved = false} = {}) {
    this.clearPending();
    const keep = [];
    for (const m of this.measurements) {
      const drop = onlySaved ? m.saved : onlyUnsaved ? !m.saved : true;
      if (drop) {
        this.measureGroup.remove(m.group);
        disposeObject(m.group);
        m.badgeEl.remove();
      } else {
        keep.push(m);
      }
    }
    this.measurements = keep;
    this.onMeasureChange?.({pending: null, list: this.getMeasurements()});
  }

  removeMeasurement(id) {
    const idx = this.measurements.findIndex(m => m.id === id);
    if (idx < 0) return;
    const [m] = this.measurements.splice(idx, 1);
    this.measureGroup.remove(m.group);
    disposeObject(m.group);
    m.badgeEl.remove();
    this.onMeasureChange?.({pending: null, list: this.getMeasurements()});
  }

  focusMeasurement(id) {
    const m = this.measurements.find(x => x.id === id);
    if (!m) return;
    const dist = Math.max(2.2, m.dist * 2.6);
    this.controls.target.copy(m.mid);
    this.camera.position.copy(m.mid).add(new THREE.Vector3(dist * 0.6, dist * 0.45, dist * 0.7));
    this.controls.update();
    this.updateOverlays();
  }

  getMeasurements() {
    return this.measurements.map(({id, label, saved, a, b, dist, horiz, vert, angle}) => ({id, label, saved, a, b, dist, horiz, vert, angle}));
  }

  refreshMeasureBadges() {
    const api = window.MobLidarScans;
    const u = this.unitsFn();
    for (const m of this.measurements) {
      const main = api ? api.fmtDist(m.dist, u, false) : m.dist.toFixed(2) + ' m';
      const subParts = [];
      if (m.vert > 0.025) subParts.push('↑ ' + (api ? api.fmtDist(m.vert, u, false) : m.vert.toFixed(2) + ' m'));
      if (m.horiz > 0.025 && m.vert > 0.025) subParts.push('↔ ' + (api ? api.fmtDist(m.horiz, u, false) : m.horiz.toFixed(2) + ' m'));
      m.badgeEl.replaceChildren();
      if (m.label) {
        const strong = document.createElement('strong');
        strong.textContent = m.label + ' · ';
        m.badgeEl.append(strong);
      }
      const val = document.createElement('span');
      val.textContent = main + (subParts.length ? ' (' + subParts.join(' · ') + ')' : '');
      m.badgeEl.append(val);
    }
  }

  // ---------- 3D Crown Overlay Pins ----------
  setCrowns(spots = []) {
    this.crownLayer.replaceChildren();
    this.crownPins = [];
    for (const spot of spots) {
      if (!Array.isArray(spot.point)) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'scan-crown-pin';
      btn.title = spot.name;
      btn.setAttribute('aria-label', spot.name + ' leaderboard');
      const img = document.createElement('img');
      img.src = 'crowns-3d/media/crowns/gold.png';
      img.alt = '';
      const tag = document.createElement('span');
      tag.textContent = spot.name;
      btn.append(img, tag);
      btn.onclick = () => this.onCrownClick?.(spot);
      this.crownLayer.append(btn);
      this.crownPins.push({spot, el: btn, pos: new THREE.Vector3(...spot.point)});
    }
    this.updateOverlays();
  }

  setCrownsVisible(on) {
    this.crownsVisible = !!on;
    this.crownLayer.hidden = !this.crownsVisible;
  }

  projectPoint(vec3) {
    const p = vec3.clone().project(this.camera);
    if (p.z < -1 || p.z > 1) return null;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    return {x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h};
  }

  updateOverlays() {
    for (const m of this.measurements) {
      const pt = this.projectPoint(m.mid);
      if (!pt) { m.badgeEl.hidden = true; continue; }
      m.badgeEl.hidden = false;
      m.badgeEl.style.left = pt.x + 'px';
      m.badgeEl.style.top = pt.y + 'px';
    }
    for (const c of this.crownPins) {
      const pt = this.projectPoint(c.pos);
      if (!pt) { c.el.hidden = true; continue; }
      c.el.hidden = false;
      c.el.style.left = pt.x + 'px';
      c.el.style.top = pt.y + 'px';
    }
  }

  async captureThumbnail(maxW = 640, maxH = 420) {
    // Render one clean frame without overlay badges
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const ratio = Math.min(maxW / Math.max(src.width, 1), maxH / Math.max(src.height, 1), 1);
    const w = Math.max(1, Math.round(src.width * ratio));
    const h = Math.max(1, Math.round(src.height * ratio));
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(src, 0, 0, w, h);
    const encode = type => new Promise(res => out.toBlob(res, type, 0.82));
    let blob = await encode('image/webp');
    if (!blob || blob.type !== 'image/webp') blob = await encode('image/jpeg');
    return blob;
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    if (this.modelGroup) disposeObject(this.modelGroup);
    this.clearMeasurements();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.overlay.remove();
    this.crownLayer.remove();
  }
}
