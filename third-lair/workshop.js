// An invented industrial lighting rig. No interior photography, wall art, signage or venue design.
window.WorkshopLight = (() => {
  'use strict';
  const openings = `
    uniform float inRoom;
    uniform vec4 bounds;
    // Approximate the solid angle of a rectangular emitter as seen by a
    // glossy lobe. Keep energy bounded as the highlight gets broader.
    float emitter(vec2 pos, vec2 size, float blur){
      vec2 w=size+blur;
      vec2 b=pos/w;
      vec2 energy=min(vec2(1.),1.46*size/w);
      return exp(-1.22*dot(b,b))*energy.x*energy.y;
    }
    vec3 roomLight(vec3 p,vec3 r,float roughness){
      vec2 hit=(mix(bounds.xz,bounds.yw,step(vec2(0.),r.xz))-p.xz)/max(abs(r.xz),vec2(.0001))*sign(r.xz);
      float wall=max(.05,min(hit.x,hit.y));
      float k=max(.010,roughness*roughness*.76);
      float cosY=max(.002,r.y);
      float toRoof=(9.45-p.y)/cosY;
      float toLamp=(7.34-p.y)/cosY;
      vec2 cell=mod(p.xz+r.xz*toRoof-vec2(.5,1.2),vec2(8.,6.9))-vec2(4.,3.45);
      vec2 box=mod(p.xz+r.xz*toLamp,vec2(6.4,5.6))-vec2(3.2,2.8);
      float roof=emitter(cell,vec2(2.52,1.32),toRoof*k);
      float bulb=emitter(box,vec2(.92,.18),toLamp*k);
      vec3 q=p+r*wall;
      float along=hit.x<hit.y?q.z:q.x;
      float screen=emitter(vec2(mod(along,5.42)-2.71,q.y-5.79),vec2(2.32,.95),wall*k);
      vec3 white=vec3(.79,.893,1.);
      vec3 roofLight=white*roof*2.32;
      vec3 lampLight=vec3(1.,.896,.725)*bulb*7.76;
      float blend=max(.112,wall*k);
      return mix(white*screen*1.105,roofLight,smoothstep(-blend,blend,wall-toRoof))+
        lampLight*smoothstep(-blend,blend,wall-toLamp);
    }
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
    if(inRoom>.5){
      vec3 direction=inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
      vec3 bright=roomLight(parkPosition,direction,material.roughness);
      vec3 response=EnvironmentBRDF(normal,geometryViewDir,material.specularColor,material.specularF90,material.roughness);
      reflectedLight.indirectSpecular=reflectedLight.indirectSpecular*.66+bright*response*(.23+.77*occlusion);
    }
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
  async function load(T, quality = {}) {
    const mobileAssets = Boolean(quality.mobileAssets);
    const aniso = Math.min(8, quality.anisotropy || 8);
    const maxDim = quality.maxTex || 0;
    const atlasMax = quality.maxAtlas || (quality.rank === 0 ? 1024 : Math.max(2048, maxDim || 2048));
    const auxMax = quality.isIOS ? maxDim : quality.rank !== undefined && quality.rank <= 1 ? 1024 : maxDim;
    const atlasUrl = mobileAssets ? "../lighting/mobile/lair-light.webp" : "../lighting/lair-light.webp";
    const [atlas,tabletop,loose,maps] = await Promise.all([
      ParkLight.load(T,"../lighting/lair", atlasUrl, { maxDim: atlasMax }),
      ParkLight.texture(T,"tabletop.webp", { maxDim: auxMax }),
      ParkLight.texture(T,"loose.webp", { maxDim: auxMax }),
      ParkFinish.load(T,"../lighting/","lair", { mobileAssets, anisotropy: aniso, maxDim, ultra: quality.rank === 3 })
    ]);
    return {atlas,tabletop,loose,ageing:maps.ageing.value,maps};
  }
  function install(T,scene,renderer,map,sun,sky,bounce,ground,{atlas,tabletop,loose,ageing,maps},exterior) {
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
    const inRoom={value:0};
    const bounds={value:new Float32Array(4)};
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
        key: 'workshop/'+kind, transfer: atlas.illumination, uniforms: { ...maps,inRoom,bounds,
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
      uniforms:{tabletop:{value:tabletop}, section, ageing:{value:ageing},...exterior?.uniforms},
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
        uniform float section,yard;
        uniform sampler2D outfield,treeShadows;
        void main(){
          vec2 uv=(p+vec2(24.,6.))*vec2(24./2048.,24./1536.);
          vec3 field=texture2D(tabletop,uv).rgb;
          float useSection=section<.5?1.:1.-smoothstep(.05,.75,abs(field.b*(255./32.)-section));
          float occlusion=(1.-.89*field.r*useSection)*(1.-.58*field.g*useSection);
          float halo=1.-smoothstep(3.,57.,length((p-vec2(23.,11.))*vec2(.72,1.)));
          vec3 c=mix(vec3(.043,.055,.068),vec3(.142,.157,.163),halo);
          c*=.972+.065*texture2D(ageing,p*.047).r;
          ${exterior?'if(yard>.5){'+SkateYard.grass+'}':''}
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
      inRoom.value=Number(!plan && camera.isPerspectiveCamera && camera.position.y<12.9 && !!SkateHall.boundaries[zone]);
      if(inRoom.value)bounds.value.set(SkateHall.boundaries[zone]);
      room(camera,zone,plan);
      exterior?.prepare(camera,zone,plan);
    };
    const setLayout = (setup,placement) => {
      if(placement==='west-floor')layout.value.set(0,0,1);
      else if(setup==='august')layout.value.set(0,1,0);
      else layout.value.set(1,0,0);
    };
    return {prepare,setLayout,prepareYard:exterior?.ensure};
  }
  return {install,load};
})();
