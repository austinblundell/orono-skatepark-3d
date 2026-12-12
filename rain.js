// A shower has passed. The level plaza is y = 0 in the survey. Only that
// plane gets a mirror image. Banks and transitions get a damp finish.
// `eager` builds the wet shader into the concrete up front (the film path, as before). Without it the
// concrete keeps its dry shader until After rain is first switched on (arm), and can be put back (disarm)
// if a graphics chip cannot compile the wet one, so a failure never costs the dry park.
window.OronoRain = function (T, { renderer, scene, rework, unrework, creaseShade, eager = true }) {
  const mirror = new T.PerspectiveCamera();
  const mirrorMatrix = new T.Matrix4();
  const up = new T.Vector3(0, 1, 0), direction = new T.Vector3();
  const water = new T.Plane(), clip = new T.Vector4(), corner = new T.Vector4();
  const lastView = new T.Matrix4(), lastProjection = new T.Matrix4();
  const size = new T.Vector2();
  const uniform = {
    uRain: { value: false }, uMirror: { value: null },
    uProject: { value: mirrorMatrix }, uPooling: { value: null },
  };
  let image;

  function field() {
    // Filtered noise at several world-space scales for irregular drying
    // fronts. The seed is stable across visits and camera movement.
    let seed = 90123;
    const data = new Uint8Array(256 * 256);
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      data[i] = seed >>> 24;
    }
    const t = new T.DataTexture(data, 256, 256, T.RedFormat);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.magFilter = T.LinearFilter;
    t.minFilter = T.LinearMipmapLinearFilter;
    t.generateMipmaps = t.needsUpdate = true;
    return t;
  }

  function aim(camera) {
    mirror.position.copy(camera.position).reflect(up);
    mirror.up.copy(up).applyQuaternion(camera.quaternion).reflect(up);
    camera.getWorldDirection(direction).reflect(up);
    mirror.lookAt(direction.add(mirror.position));
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    // Make the water surface the near clip plane in reflected camera space.
    // Geometry below the slab must not occlude lamps, trees or the sky.
    water.set(up, -.004).applyMatrix4(mirror.matrixWorldInverse);
    clip.set(water.normal.x, water.normal.y, water.normal.z, water.constant);
    const p = mirror.projectionMatrix.elements;
    corner.set((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    clip.multiplyScalar(2 / clip.dot(corner));
    p[2] = clip.x; p[6] = clip.y; p[10] = clip.z + 1; p[14] = clip.w;
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    mirrorMatrix.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse);
  }

  function update(camera, enabled, dirty) {
    if (!armed || !enabled || camera.position.y < .045) {
      uniform.uRain.value = false;
      uniform.uMirror.value = null;
      image?.dispose(); image = null;
      return;
    }
    camera.updateMatrixWorld();
    renderer.getDrawingBufferSize(size);
    const scale = Math.min(.57, 1920 / Math.max(size.x, size.y));
    const w = Math.max(1, Math.round(size.x * scale)), h = Math.max(1, Math.round(size.y * scale));
    if (image && image.width === w && image.height === h && !dirty &&
      lastView.equals(camera.matrixWorld) && lastProjection.equals(camera.projectionMatrix)) return;
    lastView.copy(camera.matrixWorld);
    lastProjection.copy(camera.projectionMatrix);
    if (!image) image = new T.WebGLRenderTarget(w, h, {
      type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
    });
    image.setSize(w, h);
    uniform.uPooling.value ??= field();
    aim(camera);
    const previous = renderer.getRenderTarget(), creases = creaseShade.uCreaseOn;
    const saved = creases.value;
    // The screen-space map belongs to the real camera. Never read a texture
    // while rendering to it, including in the shader's disabled wet branch.
    uniform.uRain.value = false;
    uniform.uMirror.value = null;
    creases.value = 0;
    try {
      renderer.setRenderTarget(image);
      renderer.render(scene, mirror);
    } finally {
      renderer.setRenderTarget(previous);
      creases.value = saved;
      uniform.uMirror.value = image.texture;
      uniform.uRain.value = true;
    }
  }

  const targets = new Set();
  let armed = eager;
  function apply(mt) {
    if (!/^concrete_(broom|tinted|trowel) \/ area /.test(mt.name)) return;
    targets.add(mt);
    if (armed) wet(mt);
  }
  function arm() {
    if (armed) return [...targets];
    armed = true;
    for (const mt of targets) wet(mt);
    return [...targets];
  }
  function disarm() {
    armed = false;
    uniform.uRain.value = false;
    uniform.uMirror.value = null;
    image?.dispose(); image = null;
    for (const mt of targets) unrework?.(mt, 'rain');
  }
  function wet(mt) {
    rework(mt, 'rain', shader => {
      Object.assign(shader.uniforms, uniform);
      shader.vertexShader = 'varying vec3 vPool;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvPool = (modelMatrix * vec4(position, 1.)).xyz;');
      shader.fragmentShader = `
        varying vec3 vPool;
        uniform bool uRain;
        uniform mat4 uProject;
        uniform sampler2D uMirror, uPooling;
        float moisture(vec2 p, float metres) {
          return texture2D(uPooling, p / (256. * metres)).r - .5;
        }
      ` + shader.fragmentShader
        .replace('#include <lights_physical_fragment>', `
          float standing = 0., damp = 0.;
          if (uRain) {
            vec2 p = vPool.xz;
            float level = .86 * moisture(p, 2.85) + .57 * moisture(p, 1.36)
                        + .24 * moisture(p, .43) + .084 * moisture(p, .135) + .042 * moisture(p, .035);
            float levelArea = smoothstep(.977,.999, inverseTransformDirection(nonPerturbedNormal, viewMatrix).y);
            float plaza = 1. - smoothstep(.004,.035,abs(vPool.y));
            float edge = max(.018, 1.1 * fwidth(level));
            standing = levelArea * plaza * smoothstep(.125 - edge, .125 + edge, level);
            damp = (.39 + .61 * smoothstep(-.31,.15,level)) * (.72 + .28 * levelArea);
            diffuseColor.rgb *= mix(vec3(1.), vec3(.375,.359,.33), damp);
            roughnessFactor = mix(roughnessFactor, .32, damp);
            roughnessFactor = mix(roughnessFactor, .112, standing);
            normal = normalize(mix(normal,nonPerturbedNormal,standing * .92));
          }
          #include <lights_physical_fragment>`)
        .replace('#include <opaque_fragment>', `
          if (uRain && standing > .001) {
            vec4 projector = uProject * vec4(vPool.x,0.,vPool.z,1.);
            vec2 p = vPool.xz;
            vec2 wave = vec2(moisture(p,.070), moisture(p+.57,.091));
            vec2 st = projector.xy / projector.w * .5 + .5 + wave * .003;
            float rim = min(min(st.x,1.-st.x), min(st.y,1.-st.y));
            float angle = max(0., normalize(cameraPosition - vPool).y);
            float fresnel = .0204 + .9796 * pow(1. - angle, 5.);
            vec3 reflected = textureLod(uMirror, st, .72 + 1.7 * (1. - standing)).rgb;
            float coverage = standing * smoothstep(.0,.013,rim);
            // Replace the dry specular lobe with the dielectric air-water
            // interface. A steep viewpoint sees through to the dark cement.
            vec3 through = outgoingLight - coverage * reflectedLight.indirectSpecular;
            outgoingLight = mix(through, reflected, coverage * fresnel);
          }
          #include <opaque_fragment>`);
    });
  }
  return { apply, update, arm, disarm, get armed() { return armed; }, materials: () => [...targets] };
};
