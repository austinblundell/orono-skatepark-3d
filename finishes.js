// Independent of the colour atlas. UV0 follows the material in metres, UV1
// carries the surveyed joints and markings, and the wheel tracks cross pours.
window.OronoFinishes = async function (T, { renderer, rework, sunDir, skyColour }) {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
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
  const [slab, rubber, grounds] = data ? await Promise.all([
    texture(data.slab, true), texture(data.rubber, false, true),
    data.grounds && texture(data.grounds, true)
  ]).catch(error => { console.warn('Using the original concrete', error); return []; }) : [];

  function concrete(mt) {
    if (!slab || !mt.normalMap || !/^(concrete_|buff_|honed top|manual_pad_plinth|pale_precast)/.test(mt.name)) return;
    const riding = mt.name.includes(' / area '), broom = mt.name.startsWith('concrete_broom');
    const honed = /honed|manual_pad/.test(mt.name);
    rework(mt, 'concrete', shader => {
      Object.assign(shader.uniforms, {
        uSlab: { value: slab }, uRubber: { value: rubber },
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

  // The direct term replaces just the default sun's shadow lookup. Diffuse
  // and specular response still use the current camera and the detail normal.
  const bake = window.OronoLightmaps;
  const maps = bake ? await Promise.all(bake.pages.map(url => texture(url)))
    .catch(error => { console.warn('Using live shadows', error); return []; }) : [];
  const enabled = { value: 0 };
  const originalSun = new T.Vector3().fromArray(bake?.sun || [0,0,0]);
  const direct = T.ShaderChunk.lights_fragment_begin.replace(
    /getShadow\( directionalShadowMap\[ i \][^;]+?vDirectionalShadowCoord\[ i \] \)/,
    '(uTrace > .5 ? rays.r : $&)'
  );
  const sky = new T.Vector3().fromArray(bake?.sky || [1,1,1]);
  const gray = sky.dot(new T.Vector3(.2126, .7152, .0722));
  sky.lerp(new T.Vector3(gray, gray, gray), 1 - skyColour).multiplyScalar(1 / Math.PI);

  function lighting(mt) {
    const page = / \/ area (\d+)$/.exec(mt.name);
    const map = page && maps[Number(page[1]) - 1];
    if (!map || !mt.map || mt.map.channel !== 1 || direct === T.ShaderChunk.lights_fragment_begin) return;
    rework(mt, 'irradiance', shader => {
      Object.assign(shader.uniforms, {
        uLightAtlas: { value: map }, uTrace: enabled, uDiffuseSky: { value: sky }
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
    if (!maps.length || !crypto.subtle) return;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== bake.model) return;
    const parts = [];
    root.traverse(part => parts.push(part));
    return allowed => {
      enabled.value = allowed && originalSun.distanceToSquared(sunDir) < 1e-8
        && parts.every(part => part.visible) ? 1 : 0;
      return enabled.value === 1;
    };
  }

  function apply(mt) {
    if (!mt.isMeshStandardMaterial) return;
    concrete(mt);
    lighting(mt);
  }
  return { apply, bind, grounds };
};
