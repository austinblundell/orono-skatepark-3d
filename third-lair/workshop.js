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
    vec2 coord = (parkPosition.xz - vec2(5.,0.))*vec2(56./2048.,56./1280.);
    float underneath = dot(texture2D(looseField,coord).rgb,layoutMask)*streetFloor;
    float fill = clamp(transferLight.g,0.,1.)*(1.-.98*underneath);
    float sunPane = mix(sunPatch(parkPosition),1.,outsidePark);
    float sunVisible = transferLight.r * mix(.032,1.,sunPane)*(1.-.85*underneath);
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
  async function load(T) {
    const [atlas,tabletop,loose,maps] = await Promise.all([
      ParkLight.load(T,"../lighting/lair"),
      ParkLight.texture(T,"tabletop.webp"),
      ParkLight.texture(T,"loose.webp"),
      ParkFinish.load(T,"../lighting/","lair")
    ]);
    return {atlas,tabletop,loose,ageing:maps.ageing.value,maps};
  }
  function install(T,scene,renderer,map,sun,sky,bounce,ground,{atlas,tabletop,loose,ageing,maps}) {
    const layout={value:new T.Vector3(1,0,0)};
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
      const kind = ParkFinish.indoor(m);
      if (kind === 'board' && m.clearcoat) {
        m.clearcoat = .25;
        m.clearcoatRoughness = .32;
      }
      ParkLight.patch(m, {
        ...ParkFinish.layer(kind),
        key: 'workshop/'+kind, transfer: atlas.illumination, uniforms: { ...maps,
          outsidePark:{value: Number(yard)},looseField:{value:loose},layoutMask:layout,
          streetFloor:{value: Number(!moving && !yard)}
        },
        declarations: 'uniform float outsidePark,streetFloor;uniform vec3 layoutMask;uniform sampler2D looseField;\n' + openings + ParkFinish.declarations,
        lighting, film
      });
    }
    // Low-contrast tabletop under the cutaway, separate from pickable geometry.
    const section={value:0};
    ground.material.dispose();
    ground.material = new T.ShaderMaterial({
      uniforms:{tabletop:{value:tabletop}, section, ageing:{value:ageing}},
      vertexShader:`
        varying vec2 p;
        void main(){
          vec4 wp = modelMatrix * vec4(position,1.);
          p=wp.xz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader:`
        varying vec2 p;
        uniform sampler2D tabletop,ageing;
        uniform float section;
        void main(){
          vec2 uv=(p+vec2(24.,6.))*vec2(24./2048.,24./1536.);
          vec3 field=texture2D(tabletop,uv).rgb;
          float useSection=section<.5?1.:1.-smoothstep(.05,.75,abs(field.b*(255./32.)-section));
          float occlusion=(1.-.89*field.r*useSection)*(1.-.58*field.g*useSection);
          float halo=1.-smoothstep(3.,57.,length((p-vec2(23.,11.))*vec2(.72,1.)));
          vec3 c=mix(vec3(.043,.055,.068),vec3(.142,.157,.163),halo);
          c*=.972+.065*texture2D(ageing,p*.047).r;
          gl_FragColor=vec4(c*occlusion,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    });
    ground.receiveShadow = false;
    const field = new T.Color(0x515b65);
    scene.background = field;
    const room=SkateHall.create(T,scene,ageing);
    const prepare = (camera,zone,plan) => {
      section.value=['all','street','bowl','mini','ditch','yard'].indexOf(zone);
      room(camera,zone,plan);
    };
    const setLayout = (setup,placement) => {
      if(placement==='west-floor')layout.value.set(0,0,1);
      else if(setup==='august')layout.value.set(0,1,0);
      else layout.value.set(1,0,0);
    };
    return {prepare,setLayout};
  }
  return {install,load};
})();
