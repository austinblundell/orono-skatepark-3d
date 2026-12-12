// Physically scaled finish layers shared by the two parks. Baked light stays
// independent of the albedo, and survey markings stay on their original UVs.
window.ParkFinish = (() => {
  'use strict';
  async function load(T, prefix, park, options = {}) {
    const mobileAssets = Boolean(options.mobileAssets);
    const aniso = options.anisotropy || 8;
    const maxDim = options.maxDim || 0;
    const travelUrl = mobileAssets ? prefix + 'mobile/' + park + '-travel.webp' : prefix + park + '-travel.webp';
    const extension = options.ultra ? '.jpg' : '.webp';
    const slabUrl = mobileAssets ? prefix + 'mobile/slab.webp' : prefix + 'slab' + extension;
    const veneerUrl = mobileAssets ? 'veneer-mobile.webp' : 'veneer' + extension;
    const [grain, travel, slab, wood] = await Promise.all([
      ParkLight.texture(T, prefix + 'age' + extension, {tile:true, anisotropy:Math.min(4, aniso), maxDim}),
      ParkLight.texture(T, travelUrl, {anisotropy:aniso, maxDim}),
      ParkLight.texture(T, slabUrl, {tile:true, anisotropy:aniso, maxDim}),
      park === 'lair' ? ParkLight.texture(T, veneerUrl, {tile:true, anisotropy:aniso, maxDim}) : null
    ]);
    return {
      ageing:{value:grain}, wheelMarks:{value:travel}, pores:{value:slab}, veneer:{value:wood},
      travelUV:{value: new Float32Array(park === 'lair' ? [22,4,52/4096,52/3072] : [56,21,36/4096,36/1536])}
    };
  }

  const declarations = `
    uniform sampler2D ageing, wheelMarks, pores, veneer;
    uniform vec4 travelUV;
    float hashPanel(vec2 p){
      vec3 h=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
      h += dot(h,h.yzx+33.33);
      return fract((h.x+h.y)*h.z);
    }
    float groove(float d,float r){
      float w=max(.0001,fwidth(d));
      return (1.-smoothstep(r-.48*w,r+.53*w,d))*min(1.,r*2./w);
    }
  `;
  const base=`
    vec3 Npark = inverseTransformDirection(normalize(vNormal),viewMatrix);
    vec2 along = parkPosition.xz+vec2(.27,-.63)*parkPosition.y;
    vec3 grit = texture2D(ageing,along*.429).rgb-.5;
    vec3 broad = texture2D(ageing,along*.061).rgb-.5;
    float travel = texture2D(wheelMarks,(parkPosition.xz+travelUV.xy)*travelUV.zw).r;
    travel*=smoothstep(.01,.55,abs(Npark.y));
    float abrasion=0.;
  `;
  const ply = `
    // The unwrapped panels span precisely sixteen feet per UV repeat.
    vec2 planks=vMapUv*4.8768;
    vec3 fibre=texture2D(veneer,planks*vec2(.355,.592)).rgb;
    vec2 layoutP = planks / vec2(2.4384,1.2192);
    layoutP.x += mod(floor(layoutP.y),2.)*.5;
    vec2 sizeP = vec2(2.4384,1.2192);
    vec2 edgeP = abs(fract(layoutP+.5)-.5)*sizeP;
    float seam = max(groove(edgeP.x,.0021),groove(edgeP.y,.0021));
    float endGrain = max(groove(edgeP.x,.016),groove(edgeP.y,.012));
    vec2 grid = abs(mod(planks+.1016-.015,.2032)-.1016);
    float d1 = length(vec2(edgeP.y-.015,grid.x));
    float d2 = length(vec2(edgeP.x-.015,grid.y));
    float head=groove(min(d1,d2),.0036);
    float halo=groove(min(d1,d2),.0066);
    float patchTone=hashPanel(floor(layoutP))-.5;
    float grainTone = (fibre.r-.5)*.42 + broad.g*.19 + grit.r*.078;
    float scar = fibre.b*smoothstep(.2,.8,abs(Npark.y));
    abrasion=clamp(1.6*scar+1.85*travel,0.,1.);
    vec3 finishTint=vec3(1.042,.844,.693);
    float aLuma = dot(diffuseColor.rgb,vec3(.299,.587,.114));
    diffuseColor.rgb *= mix(vec3(.81,.88,.94),finishTint,smoothstep(.074,.31,aLuma));
    diffuseColor.rgb *= max(.2,1.+grainTone + patchTone*.16 - .49*seam - .127*endGrain - .64*travel);
    diffuseColor.rgb *= 1.-.4*head-.24*halo;
    diffuseColor.rgb += vec3(.051,.047,.035)*scar;
    diffuseColor.rgb *= mix(.83,1.,smoothstep(.0,.56,transferLight.g));
  `;
  const woodFinish=`
    roughnessFactor=clamp(.544*roughnessFactor+.056+grit.g*.18-.105*abrasion+.16*seam,.218,.73);
    metalnessFactor=max(metalnessFactor,head*.74);
  `;
  const woodNormal=`
    #ifdef USE_NORMALMAP_TANGENTSPACE
      normal=normalize(normal+tbn*vec3(.014*grit.r,(fibre.g-.5)*.068,.0));
    #endif
  `;
  const concrete = `
    vec2 uvStone = parkPosition.xz+vec2(.63,-.44)*parkPosition.y;
    vec3 slab = texture2D(pores,uvStone*.394).rgb-.5;
    vec3 micro = texture2D(pores,mat2(.895,-.516,.516,.895)*uvStone).rgb-.5;
    float grain = slab.b*.97+micro.b*.57+grit.r*.19;
    float mineral = broad.g*.30+grit.g*.16+grit.b*.071;
    abrasion = min(1.,travel*2.);
    float spotted = max(.22,1.+grain+mineral-.72*travel);
    diffuseColor.rgb *= spotted;
    diffuseColor.rgb *= mix(.77,1.,smoothstep(.02,.7,transferLight.g));
  `;
  const stoneFinish=`
    roughnessFactor=clamp(.25+.427*roughnessFactor+.45*slab.b+.16*grit.g-.142*abrasion,.28,.85);
  `;
  const stoneNormal=`
    vec2 teeth=slab.rg*.68+micro.rg*.4+grit.rb*.031;
    vec3 bumps=mat3(viewMatrix)*vec3(teeth.x,.0,teeth.y);
    normal=normalize(normal+bumps*(1.-abrasion*.54));
  `;
  const steel = `
    vec2 axes = vec2(parkPosition.x+.827*parkPosition.z,parkPosition.y+.039*parkPosition.z);
    vec3 brushed = texture2D(ageing,axes*vec2(.37,6.7)).rgb-.5;
    float upward = smoothstep(.42,.95,abs(Npark.y));
    float burnish = smoothstep(.23,.82,.38+2.25*brushed.g+.86*grit.r);
    abrasion=clamp(upward*(.21+.73*burnish+.51*grit.b),.0,1.);
    diffuseColor.rgb = mix(diffuseColor.rgb*.84, vec3(.412,.427,.429),abrasion*.68);
    diffuseColor.rgb*=max(.25,1.+grit.g*.33+brushed.r*.38);
  `;
  const steelFinish = `
    roughnessFactor=clamp(mix(.37,.173,abrasion)+.16*brushed.r+grit.g*.084,.142,.512);
    metalnessFactor=max(.54+.435*abrasion,metalnessFactor);
  `;
  const steelNormal=`
    normal=normalize(normal+mat3(viewMatrix)*vec3(brushed.r*.021,brushed.g*.045,grit.r*.018));
  `;

  function layer(kind) {
    switch(kind) {
      case 'board': return {albedo: base+ply, finish: woodFinish, normals:woodNormal};
      case 'stone': return {albedo: base+concrete, finish: stoneFinish, normals:stoneNormal};
      case 'metal': return {albedo: base+steel, finish: steelFinish, normals:steelNormal};
      default:return {};
    }
  }
  function indoor(m) {
    if (/Sealed concrete/.test(m.name)) return 'stone';
    if (/coping|steel|threshold/i.test(m.name)) return 'metal';
    if (m.map && m.normalMap) return 'board';
    return 'plain';
  }
  return {load, declarations, layer, indoor};
})();
