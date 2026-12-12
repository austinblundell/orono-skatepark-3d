// The light from the sky, reflected ground and sun are independent. Under the
// diffuse sky the two baked solar directions drop out, leaving soft occlusion.
window.HeritageDaylight = (() => {
  'use strict';
  const presets = {
    day: {
      dir: [.551, .789334, .270], colour: 0xffe6c9, power: 3.68,
      sky: 0xbedcff, ground: 0xd6ba99, fill: .62, env: .62, exposure: .985,
    },
    late: {
      dir: [.90, .31, -.32], colour: 0xffad65, power: 4.65,
      sky: 0xb1caff, ground: 0xd5a684, fill: .48, env: .46, exposure: 1.07,
    },
    soft: {
      dir: [.28, 1.48, -.55], colour: 0xfff6ea, power: .39,
      sky: 0xe5efff, ground: 0xd4bea4, fill: 1.16, env: .82, exposure: 1.02,
    },
  };
  const uniforms = {lateSun:{value:0}, diffuseSky:{value:0}};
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
    vec3 skylight = mix(vec3(.78,.91,1.17),vec3(.75,.845,1.12),lateSun);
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
    uniforms.lateSun.value = Number(id === 'late');
    uniforms.diffuseSky.value = Number(id === 'soft');
  }
  function install(T,renderer,model,atlas) {
    const meshes = atlas.bind(model);
    renderer.toneMapping = T.ACESFilmicToneMapping;
    for (const mesh of meshes) {
      const m = mesh.material;
      const surface = !!mesh.geometry.attributes.transferUV;
      if (surface) {
        mesh.receiveShadow = false;
        m.aoMapIntensity = .12;
      }
      if (!m.isMeshStandardMaterial) continue;
      ParkLight.patch(m, {
        key:'heritage', transfer:surface ? atlas.illumination : null,
        uniforms, declarations:'uniform float lateSun, diffuseSky;',
        lighting:surface ? lighting : '', film
      });
    }
  }
  return {install, setLight, presets};
})();
