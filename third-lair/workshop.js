// An invented industrial lighting rig. No interior photography, wall art, signage or venue design.
window.WorkshopLight = (() => {
  'use strict';
  const openings = `
    float frameGap(float x, float width, float softness){
      return 1. - smoothstep(width-softness, width+softness, abs(x));
    }
    float sunPatch(vec3 p){
      // Project the roof lights and glazing bars onto every surface, including transitions.
      vec2 roof = p.xz + vec2(-.46,-.69)*(9.45-p.y);
      vec2 local = mod(roof - vec2(.5,1.2), vec2(8.,6.9))-vec2(4.,3.45);
      float penumbra = .075 + .012*max(0.,9.45-p.y);
      float pane = frameGap(local.x,2.52,penumbra)*frameGap(local.y,1.32,penumbra);
      pane *= 1.-.66*frameGap(mod(local.x+.63,1.26)-.63,.046,penumbra*.56);
      pane *= 1.-.56*frameGap(local.y,.052,penumbra*.75);
      return pane;
    }
  `;
  const lighting = `
    float fill = clamp(transferLight.g,0.,1.);
    float sunPane = mix(sunPatch(parkPosition),1.,outsidePark);
    float sunVisible = transferLight.r * mix(.032,1.,sunPane);
    vec3 ambientColour = mix(vec3(.78,.91,1.07),vec3(.91,1.04,1.22), outsidePark);
    float occlusion = .036+.964*pow(fill,1.42);
    reflectedLight.indirectDiffuse *= occlusion * ambientColour;
    reflectedLight.indirectSpecular *= mix(.08,1.,smoothstep(.04,.93,fill));
    vec3 lampIrradiance = mix(vec3(1.,.927,.825)*.52*transferLight.b, vec3(.145,.151,.164), outsidePark);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * (1.-metalnessFactor) * lampIrradiance * (.24+.76*fill);
    reflectedLight.directDiffuse *= sunVisible;
    reflectedLight.directSpecular *= sunVisible;
    #ifdef USE_CLEARCOAT
      clearcoatSpecularDirect *= sunVisible;
      clearcoatSpecularIndirect *= occlusion;
    #endif
  `;
  const film = `
    float brightness = dot(gl_FragColor.rgb, vec3(.2126,.7152,.0722));
    gl_FragColor.rgb = mix(vec3(brightness),gl_FragColor.rgb,1.085);
    gl_FragColor.rgb *= mix(vec3(.91,.976,1.066),vec3(1.024,1.,.956),smoothstep(.025,.62,brightness));
  `;
  function install(T,scene,renderer,map,sun,sky,bounce,ground,atlas) {
    const meshes = atlas.bind(map);
    scene.environmentIntensity = .44;
    renderer.toneMappingExposure = .985;
    sky.color.setHex(0xd2e4ff);
    sky.groundColor.setHex(0xe6b382);
    sky.intensity = .54;
    sun.color.setHex(0xffdfb3);
    sun.intensity = 3.93;
    bounce.intensity = 0;
    // The moving parts cast into a small cached depth map. The permanent
    // geometry already has area and solar visibility in its light field.
    sun.shadow.bias = -.000045;
    sun.shadow.normalBias = .0035;
    for (const mesh of meshes) {
      let yard = false, moving = false;
      for (let obj = mesh; obj; obj = obj.parent) {
        yard ||= obj.userData.area === 'yard';
        moving ||= !!obj.userData.streetSetup;
      }
      mesh.castShadow = moving;
      mesh.receiveShadow = true;
      const m = mesh.material = mesh.material.clone();
      m.envMapIntensity = .7;
      m.shadowSide = T.DoubleSide;
      ParkLight.patch(m, {
        key: 'workshop', transfer: atlas.illumination, uniforms: {outsidePark:{value: Number(yard)}},
        declarations: 'uniform float outsidePark;\n' + openings,
        lighting, film
      });
    }
    // Low-contrast tabletop under the cutaway, separate from pickable geometry.
    ground.material.color.setHex(0x687682);
    ground.receiveShadow = false;
    const field = new T.Color(0x515b65);
    scene.background = field;
    const prepare = () => {};
    return {prepare};
  }
  return {install};
})();
