// Orono's one-metre crown meshes and screen-space tether, in the surveyed park's metre coordinates.
window.HeritageMarkers = (() => {
  const layer = 1;
  const centerHeight = 1.05;
  const frameFill = 0.9;

  // Apply the white balance, saturation and highlight tint from Orono's film pass
  // on the crown pixels, before conversion to the display's colour space.
  function filmColour(shader) {
    shader.fragmentShader = shader.fragmentShader.replace('#include <tonemapping_fragment>', `
      gl_FragColor.rgb *= vec3(1.023837, 0.989350, 1.039579);
      #include <tonemapping_fragment>
      float luma = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      gl_FragColor.rgb = mix(vec3(luma), gl_FragColor.rgb, 1.08);
      gl_FragColor.rgb *= mix(vec3(0.97, 1.0, 1.04), vec3(1.03, 1.0, 0.96), smoothstep(0.05, 0.7, luma));`);
  }

  function create(T, park, invalidate) {
    // Orono's Autumn Park probe, concrete bounce and default southwest sun.
    // Give the markers their own lighting while sharing the park's camera and depth buffer.
    const scene = new T.Scene();
    scene.environmentIntensity = 1.36166;
    scene.environmentRotation.y = -1.93767248;
    const sun = new T.DirectionalLight(new T.Color().fromArray([1, 0.9621, 0.7755]), 4.3736);
    sun.position.set(-0.694632, 0.560353, 0.451099);
    sun.layers.set(layer);
    scene.add(sun);
    new T.TextureLoader().load('../crowns/orono-daylight.webp', (texture) => {
      texture.colorSpace = T.SRGBColorSpace;
      texture.mapping = T.EquirectangularReflectionMapping;
      scene.environment = texture;
      invalidate();
    });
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
        for (const part of template.children) {
          if (part.material.isMeshStandardMaterial) part.material.onBeforeCompile = filmColour;
        }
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
    function render(renderer, camera) {
      if (!root.visible) return;
      // The park probe also supplies reflections while the small Orono image is loading.
      scene.environment ||= park.environment;
      const tone = renderer.toneMapping, exposure = renderer.toneMappingExposure;
      const clear = renderer.autoClear, mask = camera.layers.mask;
      try {
        renderer.autoClear = false;
        renderer.toneMapping = T.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        camera.layers.set(layer);
        renderer.render(scene, camera);
      } finally {
        camera.layers.mask = mask;
        renderer.toneMapping = tone;
        renderer.toneMappingExposure = exposure;
        renderer.autoClear = clear;
      }
    }
    return { project, place, spin, render };
  }
  return { create };
})();
