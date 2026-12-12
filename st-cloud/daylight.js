// The light from the sky, reflected ground and sun are independent. Under the
// diffuse sky the two baked solar directions drop out, leaving soft occlusion.
window.HeritageDaylight = (() => {
  'use strict';
  const presets = {
    day: {
      dir: [.551, .789334, .270], colour: 0xffe6c9, power: 3.24,
      sky: 0xdceaff, ground: 0xd6ba99, fill: .713, env: .654, exposure: .936,
    },
    late: {
      dir: [.90, .31, -.32], colour: 0xffba76, power: 4.16,
      sky: 0xd7e5ff, ground: 0xd5a684, fill: .58, env: .51, exposure: 1.00,
    },
    night: {
      dir: [.28, 1.48, -.55], colour: 0xa3b7ed, power: .036,
      sky: 0x9abaff, ground: 0x727496, fill: .122, env: .044, exposure: 1.18,
    },
    soft: {
      dir: [.28, 1.48, -.55], colour: 0xfff6ea, power: .39,
      sky: 0xe5efff, ground: 0xd4bea4, fill: 1.16, env: .82, exposure: 1.02,
    },
  };
  const uniforms = {lateSun:{value:0}, diffuseSky:{value:0},afterDark:{value:0},sunVector:{value:new ParkThree.Vector3()}};
  const film = `
    float lumaPark = dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
    gl_FragColor.rgb = mix(vec3(lumaPark), gl_FragColor.rgb, 1.105);
    gl_FragColor.rgb *= mix(vec3(.915,.972,1.08),vec3(1.021,1.002,.96),smoothstep(.05,.72,lumaPark));
  `;
  const lighting = `
    float sunVisibility = mix(transferLight.r,transferLight.b,lateSun);
    float contact = smoothstep(0.,1.,transferLight.g);
    float skyVisibility = .048+.952*pow(transferLight.g,1.62);
    float direct = mix(sunVisibility, mix(.27,1.,contact),diffuseSky);
    vec3 skylight = mix(vec3(.925,.964,1.04),vec3(.945,.948,1.08),lateSun);
    // The ground returns warm light, even on vertical cuts hidden from the sky.
    reflectedLight.indirectDiffuse *= skyVisibility * mix(skylight,vec3(.925,.97,1.055),diffuseSky);
    reflectedLight.indirectSpecular *= mix(.12,1.,skyVisibility);
    reflectedLight.directDiffuse *= direct;
    reflectedLight.directSpecular *= direct;
    #ifdef USE_CLEARCOAT
      clearcoatSpecularDirect *= direct;
      clearcoatSpecularIndirect *= skyVisibility;
    #endif
  `;
  function setLight(id) {
    uniforms.sunVector.value.fromArray(presets[id].dir).normalize();
    uniforms.afterDark.value = Number(id === 'night');
    uniforms.lateSun.value = Number(id === 'late');
    uniforms.diffuseSky.value = Number(id === 'soft');
  }
  // Preserve measured court boundaries. The pink, sand and untinted panels
  // already have separate survey colours, so classify before lighting.
  const tint=`
    vec3 ink = diffuseColor.rgb;
    float pink = smoothstep(.17,.34,1.-ink.g/max(ink.r,.001));
    float warm = smoothstep(.04,.125,1.-ink.b/max(ink.r,.001));
    vec3 natural = vec3(.785,.769,.747);
    vec3 sand = vec3(.87,.793,.69);
    vec3 brick = vec3(.819,.561,.394);
    diffuseColor.rgb *= mix(mix(natural,sand,warm),brick,pink);
  `;
  const tintClay=`
    diffuseColor.rgb *= vec3(.873,.518,.37);
  `;
  function coat(m) {
    const name=m.name;
    if (/^(Brushed steel|Coping ·|Rail ·|Graphite enamel|Black plate)/.test(name)) return 'metal';
    if (/^(Rose stamped)/.test(name)) return 'terracotta';
    if (/^(Court ·|Bowl · dry|Plaza \||Cut concrete|Transition \|)/.test(name)) return 'trowel';
    if (/^(Form-cast|Exposed aggregate|Formwork|Grey granite|Pool · site|Pool · plaster|Seat ·|West |Pavilion · herringbone|Pool · chalked)/.test(name)) return 'stone';
    return 'plain';
  }
  async function load(T, quality = {}) {
    const q = typeof quality === 'boolean'
      ? { fullFinishes: !quality, mobileAssets: quality, anisotropy: quality ? 4 : 8, maxTex: quality ? 2048 : 4096, rank: quality ? 0 : 3 }
      : quality;
    const mobileAssets = Boolean(q.mobileAssets);
    const fullFinishes = q.fullFinishes !== false;
    const aniso = Math.min(8, q.anisotropy || 8);
    const atlasMax = q.maxAtlas || (q.rank === 0 ? 1024 : Math.max(2048, q.maxTex || 2048));
    const atlasUrl = mobileAssets ? 'st-cloud/daylight-mobile.webp' : 'lighting/cloud-light.webp';
    // The small canopy replaces 109,364 survey vertices, saving more buffer
    // space than its texture costs. Keep the survey trees as an offline fallback.
    if (!fullFinishes) {
      const atlas = await ParkLight.load(T, 'lighting/cloud', atlasUrl, { maxDim: atlasMax });
      const trees = q.isIOS && await ParkLight.texture(T, 'lighting/mobile/canopy.webp', { maxDim: q.maxTex })
        .catch(() => null);
      return {
        lightOnly: true,
        mobileAssets: true,
        atlas, grounds: trees ? { trees } : null,
      };
    }
    const surfaces = { mobileAssets, anisotropy: aniso, maxDim: q.maxTex || 0, ultra: q.rank === 3 };
    const [atlas, maps, grounds] = await Promise.all([
      ParkLight.load(T, 'lighting/cloud', atlasUrl, { maxDim: atlasMax }),
      ParkFinish.load(T, 'lighting/', 'cloud', surfaces),
      HeritageGrounds.load(T, surfaces),
    ]);
    maps.floodMap = { value: null };
    if (!q.isIOS) maps.fieldLamp = { value: new Float32Array(HeritageLamps.flat()) };
    return { atlas, maps, grounds, mobileAssets, simpleRain: q.isIOS };
  }
  const lampLight=`
    if (afterDark>.5) {
      vec3 lamp=textureLod(floodMap,parkUV,mip).rgb;
      reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(1.,.94,.84)*lamp.r*lamp.r*2.65;
    }
  `;
  // Keep baked sun, contact shading, the survey textures and all four times
  // of day without the extra surface maps, reflections or dynamic shadows.
  function installMobile(T,scene,meshes,atlas,grounds) {
    const floodMap={value:null};
    const lights=HeritageRain.glow(T);
    scene.add(lights);
    const surveyTrees=meshes.filter(o=>/^(Neighborhood trees|Landscape · hardwood)/.test(o.material.name));
    const landscape=grounds ? HeritageGrounds.install(T,scene,meshes,grounds,uniforms)
      : {trees:{set visible(on){for(const tree of surveyTrees)tree.visible=on;}}};
    for (const mesh of meshes) {
      const m=mesh.material;
      if (!m.isMeshStandardMaterial || !mesh.geometry.attributes.transferUV) continue;
      const kind=coat(m);
      const albedo=kind==='trowel'?tint:kind==='terracotta'?tintClay:'';
      ParkLight.patch(m,{
        key:'heritage/mobile/'+(albedo?kind:'plain'),transfer:atlas.illumination,
        uniforms:{...uniforms,floodMap},
        declarations:'uniform float lateSun, diffuseSky, afterDark; uniform sampler2D floodMap;',
        albedo,lighting:lighting+lampLight,film
      });
    }
    let pending;
    return {
      trees:landscape.trees,
      lights,
      prepareNight(){
        if(floodMap.value)return;
        return pending??=ParkLight.texture(T,'st-cloud/flood-mobile.webp')
          .then(t=>{floodMap.value=t;}).finally(()=>{pending=null;});
      }
    };
  }
  function install(T,renderer,scene,model,{atlas,maps,grounds,lightOnly,mobileAssets,simpleRain}) {
    const meshes = atlas.bind(model);
    renderer.toneMapping = T.ACESFilmicToneMapping;
    if(lightOnly)return installMobile(T,scene,meshes,atlas,grounds);
    const landscape=HeritageGrounds.install(T,scene,meshes,grounds,uniforms);
    let floodPending;
    landscape.prepareNight=()=>{
      if(maps.floodMap.value)return;
      const floodUrl=mobileAssets?'st-cloud/flood-mobile.webp':'st-cloud/flood.webp';
      return floodPending??=ParkLight.texture(T,floodUrl)
        .then(t=>{maps.floodMap.value=t;}).finally(()=>{floodPending=null;});
    };
    // Disabling the reflection draw alone still links both mirror samplers
    // and the nine-lamp specular loop into every daytime program.
    const rainDeclarations = simpleRain ? 'uniform sampler2D floodMap;'
      : HeritageRain.declarations+HeritageMirrors.uniformGLSL;
    if (!simpleRain) {
      landscape.mirrors=HeritageMirrors.create(T,renderer,scene);
      Object.assign(maps,landscape.mirrors.uniforms);
    }
    landscape.lights=HeritageRain.glow(T);
    scene.add(landscape.lights);
    for (const mesh of meshes) {
      const m = mesh.material;
      const surface = !!mesh.geometry.attributes.transferUV;
      if (surface) {
        mesh.receiveShadow = false;
        m.aoMapIntensity = .12;
      }
      if (!m.isMeshStandardMaterial) continue;
      const scenery=HeritageGrounds.patch(m.name);
      const kind=scenery?.key || coat(m);
      const layer=ParkFinish.layer(kind==='trowel'||kind==='terracotta'?'stone':kind);
      if(kind==='trowel')layer.albedo=tint+layer.albedo;
      if(kind==='terracotta')layer.albedo=tintClay+layer.albedo;
      if(scenery)layer.albedo=scenery.albedo;
      const flood=!surface?'':simpleRain?lampLight:HeritageRain.apply(layer,kind,m.name.startsWith('Lighting · opal'));
      if (simpleRain && surface && layer.finish && kind !== 'metal') {
        layer.finish+='roughnessFactor=mix(roughnessFactor,.21,afterDark);';
        layer.albedo+='diffuseColor.rgb*=mix(1.,.58,afterDark);';
      }
      ParkLight.patch(m, {
        ...layer,
        key:'heritage/'+kind+(m.name.startsWith('Lighting · opal')?'/lens':''), transfer:surface ? atlas.illumination : null,
        uniforms:{...uniforms,...maps,groundShade:grounds.groundShade,turfMap:grounds.turfMap},
        declarations:'uniform float lateSun, diffuseSky;'+ParkFinish.declarations+HeritageGrounds.declarations+rainDeclarations,
        lighting:(surface ? lighting : '')+(scenery?.lighting||'')+flood, film
      });
    }
    return landscape;
  }
  return {load, install, setLight, presets};
})();
