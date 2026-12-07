// Orono's one-metre crown meshes and screen-space tether, in the surveyed park's metre coordinates.
window.HeritageMarkers = (() => {
  const layer = 1;
  const centerHeight = 1.05;
  const frameFill = 0.9;

  function create(T, scene) {
    const center = new T.Vector3(), anchor = new T.Vector3(), matrix = new T.Matrix4();
    const root = new T.Group();
    root.name = 'Obstacle crowns';
    scene.add(root);
    const families = new Map();
    let phase = 0, previous = null;

    function project(point, camera, width, height) {
      center.fromArray(point);
      center.y += centerHeight;
      center.applyMatrix4(camera.matrixWorldInverse);
      const depth = -center.z;
      if (depth < camera.near || depth > camera.far) return null;
      const focal = height * camera.projectionMatrix.elements[5] / 2;
      const side = focal / frameFill / (camera.isPerspectiveCamera ? depth : 1);
      center.applyMatrix4(camera.projectionMatrix);
      const x = (center.x + 1) * width / 2, y = (1 - center.y) * height / 2;
      if (x + side/2 < 0 || x - side/2 > width || y + side/2 < 0 || y - side/2 > height) return null;
      anchor.fromArray(point).project(camera);
      return { x, y, side, depth, anchor: Math.abs(anchor.z) <= 1
        ? [(anchor.x + 1) * width / 2, (1 - anchor.y) * height / 2] : null };
    }

    function batch(id, count) {
      if (!families.has(id)) {
        const template = MobCrownModels.build(T, id);
        families.set(id, { template, meshes: [], capacity: 0, points: [] });
      }
      const family = families.get(id);
      if (count > family.capacity) {
        for (const mesh of family.meshes) {
          root.remove(mesh);
          mesh.dispose();
        }
        family.capacity = Math.max(count, family.capacity * 2);
        family.meshes = family.template.children.map((part) => {
          const mesh = new T.InstancedMesh(part.geometry, part.material, family.capacity);
          mesh.name = family.template.name;
          mesh.layers.set(layer);
          mesh.frustumCulled = false; // project() already culls each crown against the current camera.
          root.add(mesh);
          return mesh;
        });
        // Every material and the black outline use the same per-crown transforms.
        const transforms = family.meshes[0].instanceMatrix;
        for (const mesh of family.meshes) mesh.instanceMatrix = transforms;
      }
      return family;
    }
    function transform() {
      matrix.makeRotationY(phase);
      for (const { meshes, points } of families.values()) {
        if (!points.length) continue;
        const transforms = meshes[0].instanceMatrix;
        points.forEach(([x, y, z], index) => {
          matrix.setPosition(x, y + centerHeight, z).toArray(transforms.array, index * 16);
        });
        transforms.needsUpdate = true;
      }
    }
    function place(spots) {
      for (const family of families.values()) family.points = [];
      const byModel = new Map();
      for (const spot of spots) {
        const id = spot.edition === 'royal' ? 'realistic-imperial-coping' : 'f31';
        if (!byModel.has(id)) byModel.set(id, []);
        byModel.get(id).push(spot.point);
      }
      for (const [id, points] of byModel) batch(id, points.length).points = points;
      root.visible = spots.length > 0;
      for (const { meshes, points } of families.values()) {
        for (const mesh of meshes) {
          mesh.count = points.length;
          mesh.visible = points.length > 0;
        }
      }
      transform();
    }
    function spin(now, animate) {
      if (!root.visible || !animate) {
        previous = null;
        return false;
      }
      if (previous !== null) {
        phase = (phase + Math.min(now - previous, 100) * 0.00125) % (2 * Math.PI);
        transform();
      }
      previous = now;
      return true;
    }
    return { project, place, spin };
  }
  return { create, layer };
})();
