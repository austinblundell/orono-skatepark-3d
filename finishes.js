// Independent of the colour atlas. UV0 follows the material in metres, UV1
// carries the surveyed joints and markings, and the wheel tracks cross pours.
// Supports progressive loading: neutral 1x1 uniforms compile once upfront, then
// real surface textures and traced lightmaps swap in seamlessly with zero stutter.
window.OronoFinishes = function (T, { renderer, rework, sunDir, skyColour, canFilm, mobile = false, quality = null, onUpgrade }) {
  const useMobileAssets = quality ? quality.mobileAssets : mobile;
  const allowCapture = quality ? quality.oronoCaptureLight : !mobile;
  const concurrencyLimit = quality ? Math.min(4, Math.max(1, quality.texConcurrency || 2)) : (mobile ? 2 : 4);
  const maxAniso = Math.min(quality ? Math.min(8, quality.anisotropy || 8) : (mobile ? 4 : 8), renderer.capabilities.getMaxAnisotropy());
  function placeholder(rgba, repeat = false, mono = false) {
    const data = mono ? new Uint8Array([rgba[0]]) : new Uint8Array(rgba);
    const t = new T.DataTexture(data, 1, 1, mono ? T.RedFormat : T.RGBAFormat);
    t.flipY = false;
    if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  }
  async function texture(url, repeat = false, mono = false) {
    const t = await new T.TextureLoader().loadAsync(url);
    // These are linear data channels with a top-left origin, like glTF.
    t.flipY = false;
    if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
    if (mono) t.format = T.RedFormat;
    t.anisotropy = maxAniso;
    return t;
  }

  const data = window.OronoSurfaces;
  const bake = window.OronoLightmaps;
  const uSlab = { value: placeholder([128, 128, 128, 255], true) };
  const uRubber = { value: placeholder([0], false, true) };
  const pageUniforms = (bake?.pages || []).map(() => ({ value: placeholder([255, 255, 255, 255]) }));
  const enabled = { value: 0 };
  const originalSun = new T.Vector3().fromArray(bake?.sun || [0, 0, 0]);
  const direct = T.ShaderChunk.lights_fragment_begin.replace(
    /getShadow\( directionalShadowMap\[ i \][^;]+?vDirectionalShadowCoord\[ i \] \)/,
    '(uTrace > .5 ? rays.r : $&)'
  );
  const sky = new T.Vector3().fromArray(bake?.sky || [1, 1, 1]);
  const gray = sky.dot(new T.Vector3(.2126, .7152, .0722));
  sky.lerp(new T.Vector3(gray, gray, gray), 1 - skyColour).multiplyScalar(1 / Math.PI);

  let mapsReady = false;
  let groundsTex = null;
  let deferredPromise = null;

  const yieldTick = () => new Promise(r => setTimeout(r, 0));

  function loadDeferred() {
    if (deferredPromise) return deferredPromise;
    const surfSrc = (useMobileAssets && data?.mobile) ? data.mobile : data;
    const lmPages = (useMobileAssets && bake?.mobilePages?.length) ? bake.mobilePages : (bake?.pages || []);

    const tasks = [];
    if (surfSrc) {
      tasks.push(async () => {
        try {
          const slab = await texture(surfSrc.slab, true);
          uSlab.value.dispose(); uSlab.value = slab;
        } catch (error) { console.warn('Using the original concrete slab', error); }
      });
      tasks.push(async () => {
        try {
          const rubber = await texture(surfSrc.rubber, false, true);
          uRubber.value.dispose(); uRubber.value = rubber;
        } catch (error) { console.warn('Using the original concrete tracks', error); }
      });
      if (surfSrc.grounds) {
        tasks.push(async () => {
          try {
            const grounds = await texture(surfSrc.grounds, true);
            groundsTex = grounds;
            onUpgrade?.({ grounds });
          } catch (error) { console.warn('Using the original grounds', error); }
        });
      }
    }

    let lmLoaded = 0;
    let lmFailed = false;
    lmPages.forEach((url, idx) => {
      tasks.push(async () => {
        try {
          const t = await texture(url);
          pageUniforms[idx].value.dispose();
          pageUniforms[idx].value = t;
          lmLoaded++;
          if (lmLoaded === lmPages.length && !lmFailed) {
            mapsReady = true;
            onUpgrade?.({ lightmaps: true });
          }
        } catch (error) {
          lmFailed = true;
          console.warn('Using live shadows', error);
        }
      });
    });

    const concurrency = concurrencyLimit;
    let cursor = 0;
    const worker = async () => {
      while (cursor < tasks.length) {
        const fn = tasks[cursor++];
        await fn();
        await yieldTick();
      }
    };
    deferredPromise = Promise.all(
      Array.from({ length: Math.min(concurrency, tasks.length) }, worker)
    ).then(() => {
      if (surfSrc) onUpgrade?.({});
    });
    return deferredPromise;
  }

  function concrete(mt) {
    if (!data || !mt.normalMap || !/^(concrete_|buff_|honed top|manual_pad_plinth|pale_precast)/.test(mt.name)) return;
    const riding = mt.name.includes(' / area '), broom = mt.name.startsWith('concrete_broom');
    const honed = /honed|manual_pad/.test(mt.name);
    rework(mt, 'concrete', shader => {
      Object.assign(shader.uniforms, {
        uSlab, uRubber,
        // Metres of base material per repeat, rubber transfer, finish roughness and tooth.
        uFinish: { value: new T.Vector4(riding ? 3 : 1, riding && !broom ? 1 : 0,
          honed ? .49 : broom ? .85 : riding ? .65 : .78, honed ? .29 : broom ? .83 : .53) },
        uTrackScale: { value: 1 / data.extent }
      });
      shader.vertexShader = 'varying vec2 vSlabXZ;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vSlabXZ = (modelMatrix * vec4(position, 1.)).xz;`);
      shader.fragmentShader = `
        varying vec2 vSlabXZ;
        uniform sampler2D uSlab, uRubber;
        uniform vec4 uFinish;
        uniform float uTrackScale;
      ` + shader.fragmentShader
        .replace('#include <color_fragment>', `
          #include <color_fragment>
          // Rotate the second sample to break up repeats in the grind marks.
          vec2 slabUV = vNormalMapUv * uFinish.x;
          vec3 pores = texture2D(uSlab, slabUV / 2.04).rgb - .5;
          mat2 turnGrain = mat2(.8,.6,-.6,.8);
          vec3 mottle = texture2D(uSlab, turnGrain * slabUV / 5.83).rgb - .5;
          float grit = .79 * pores.b + .54 * mottle.b;
          float track = uFinish.y * texture2D(uRubber, vSlabXZ * uTrackScale + .5).r;
          // Old rubber darkens and smooths the cement paste between grains.
          diffuseColor.rgb *= (1. + grit) * (1. - .82 * track);
          diffuseColor.rgb *= mix(vec3(1.), vec3(.94,.915,.885), uFinish.y);`)
        .replace('#include <metalnessmap_fragment>', `
          #include <metalnessmap_fragment>
          float polish = clamp(1.5 * track - .18 * mottle.b, 0., 1.);
          roughnessFactor = clamp(mix(roughnessFactor, uFinish.z, .64) - .24 * polish - .18 * grit, .34, .94);`)
        .replace('#include <normal_fragment_maps>', `
          #include <normal_fragment_maps>
          #ifdef USE_NORMALMAP_TANGENTSPACE
            vec2 slope = (pores.rg + .28 * (mottle.rg * turnGrain)) * uFinish.w;
            normal = normalize(normal + tbn * vec3(slope * (1. - .55 * polish), 0.));
          #endif`);
    });
  }

  function lighting(mt) {
    const page = / \/ area (\d+)$/.exec(mt.name);
    const uniform = page && pageUniforms[Number(page[1]) - 1];
    if (!uniform || !mt.map || mt.map.channel !== 1 || direct === T.ShaderChunk.lights_fragment_begin) return;
    rework(mt, 'irradiance', shader => {
      Object.assign(shader.uniforms, {
        uLightAtlas: uniform, uTrace: enabled, uDiffuseSky: { value: sky }
      });
      shader.fragmentShader = `
        uniform sampler2D uLightAtlas;
        uniform vec3 uDiffuseSky;
        uniform float uTrace;
      ` + shader.fragmentShader
        .replace('#include <lights_fragment_begin>', `
          vec3 rays = texture2D(uLightAtlas, vMapUv).rgb;
          ${direct}`)
        .replace('#include <lights_fragment_end>', `
          #include <lights_fragment_end>
          if (uTrace > .5) {
            vec3 fill = rays.g * uDiffuseSky + .5 * rays.b * vec3(1.075, 1., .90);
            reflectedLight.indirectDiffuse = material.diffuseColor * fill;
            reflectedLight.indirectSpecular *= mix(.38, 1., rays.g);
          }`)
        // The observed horizon already includes contact occlusion. Keep
        // only a small screen-space term for sub-texel cracks and creases.
        .replace(').r, uCreaseOn );', ').r, uCreaseOn * (1. - .78 * uTrace) );');
    });
  }

  // Check the actual GLB before using its unwrap. Keep interactive shadows
  // whenever the model, displayed parts or light differ from the bake.
  async function bind(root, bytes) {
    if (!pageUniforms.length || !crypto.subtle) return;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== bake.model) return;
    const parts = [];
    root.traverse(part => parts.push(part));
    return (allowed, exterior) => {
      enabled.value = mapsReady && allowed && originalSun.distanceToSquared(sunDir) < 1e-8
        && parts.every(part => part.visible) ? 1 : 0;
      probes.uLocalLight.value = !!(enabled.value && exterior && probes.uSouthProbe.value);
      return enabled.value === 1;
    };
  }

  // Two local radiance probes, sampled at the height of the skater. Capture
  // the park once, before the crown markers are mounted. Orbiting only
  // changes the lookup direction. Moving the sun restores the live sky.
  const probes = {
    uSouthProbe: { value: null }, uNorthProbe: { value: null },
    uSouthEye: { value: new T.Vector3(-3.6, 1.19, 8.0) },
    uNorthEye: { value: new T.Vector3(-4.35, 1.42, -11.5) },
    uLocalLight: { value: false },
  };
  function capture(scene) {
    // Match the 256-pixel faces of the existing sky's PMREM. This lets
    // three.js filter the reflections using exactly the same roughness.
    if (!allowCapture || !enabled.value || !canFilm || scene.environment?.image?.height !== 1024) return;
    const cube = new T.WebGLCubeRenderTarget(256, { type: T.HalfFloatType });
    const camera = new T.CubeCamera(.045, 300, cube);
    const filter = new T.PMREMGenerator(renderer);
    function sample(position) {
      camera.position.copy(position);
      camera.update(renderer, scene);
      return filter.fromCubemap(cube.texture);
    }
    let south;
    try {
      renderer.shadowMap.needsUpdate = true;
      south = sample(probes.uSouthEye.value);
      const north = sample(probes.uNorthEye.value);
      probes.uSouthProbe.value = south.texture;
      probes.uNorthProbe.value = north.texture;
      probes.uLocalLight.value = true;
    } catch (error) {
      south?.dispose();
      console.warn('Using the sky for steel reflections', error);
    } finally {
      cube.dispose();
      filter.dispose();
    }
  }

  function steel(mt) {
    if (!mt.normalMap || !/^(steel_|rubbed black steel|honed top and wax)/.test(mt.name)) return;
    const contact = /coping_contact|rail_crown|steel_worn/.test(mt.name);
    const plate = /pad_fascia|galvanized/.test(mt.name);
    const wax = mt.name.startsWith('honed');
    rework(mt, 'metal', shader => {
      Object.assign(shader.uniforms, probes, {
        uSteel: { value: new T.Vector4(contact ? .65 : plate ? .84 : .9, contact ? .15 : .22,
          /coping/.test(mt.name) ? 4 : /pad_fascia/.test(mt.name) ? 2 : 1, wax ? 0 : 1) },
      });
      shader.vertexShader = 'varying vec3 vGrind;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvGrind = (modelMatrix * vec4(position,1.)).xyz;');
      const imageLight = T.ShaderChunk.envmap_physical_pars_fragment.replace(
        'vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );', `
          if (uLocalLight) {
            // Parallax correction for the slab below the rail and the tree
            // belt outside it. Keep distant clouds at infinity.
            float ground = max(.15, vGrind.y + .08) / max(.0001, -reflectVec.y);
            vec3 hit = vGrind + reflectVec * min(ground, 36.);
            float sky = smoothstep(.055,.42,reflectVec.y);
            vec3 ds = mix(normalize(hit - uSouthEye), reflectVec, sky);
            vec3 dn = mix(normalize(hit - uNorthEye), reflectVec, sky);
            return mix(textureCubeUV(uSouthProbe, ds, roughness).rgb,
                       textureCubeUV(uNorthProbe, dn, roughness).rgb,
                       1. - smoothstep(-8., 2., vGrind.z));
          }
          vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );`);
      shader.fragmentShader = `
        uniform sampler2D uSouthProbe, uNorthProbe;
        uniform vec3 uSouthEye, uNorthEye;
        uniform vec4 uSteel;
        uniform bool uLocalLight;
        varying vec3 vGrind;
      ` + shader.fragmentShader
        .replace('#include <envmap_physical_pars_fragment>', imageLight)
        .replace('#include <metalnessmap_fragment>', `
          #include <metalnessmap_fragment>
          // The U axis follows the grind. Preserve the mapped runs of paint,
          // wax and exposed metal, adding fine longitudinal scoring at contact.
          vec2 brushUV = vNormalMapUv * vec2(.57 * uSteel.z, 5.67);
          vec2 scratch = texture2D(normalMap, brushUV).rg - .5;
          float exposed = smoothstep(.08,.79,metalnessFactor);
          float bare = exposed * uSteel.w;
          float polished = mix(.97, uSteel.x, bare);
          roughnessFactor = clamp(roughnessFactor * polished + scratch.y * .46 * bare, uSteel.y, .76);
          metalnessFactor = mix(metalnessFactor, 1., .61 * bare);
          diffuseColor.rgb *= mix(vec3(1.), vec3(.91,.97,1.07), uSteel.w * (1. - bare));
          diffuseColor.rgb *= 1. + bare * (.048 + .87 * scratch.x);`)
        .replace('#include <normal_fragment_maps>', `
          #include <normal_fragment_maps>
          #ifdef USE_NORMALMAP_TANGENTSPACE
            normal = normalize(normal + tbn * vec3(scratch * vec2(.09,.54) * bare, 0.));
          #endif`);
    });
  }

  function apply(mt) {
    if (!mt.isMeshStandardMaterial) return;
    concrete(mt);
    lighting(mt);
    steel(mt);
  }
  return {
    apply,
    bind,
    capture,
    loadDeferred,
    get grounds() { return groundsTex; },
  };
};
