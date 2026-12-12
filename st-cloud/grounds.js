// Landscape shading is separate from the surveyed park and from crown picking.
window.HeritageGrounds = (() => {
  'use strict';
  const declarations=`
    uniform sampler2D turfMap, groundShade;
    uniform float afterDark;
    float panelEdge(float pos, float size, float width) {
      float aa=max(.0001,fwidth(pos));
      return (1.-smoothstep(width-aa*.5,width+aa*.5,abs(mod(pos+size*.5,size)-size*.5)))*min(1.,2.*width/aa);
    }
  `;
  const cover=`
    vec2 earth=parkPosition.xz;
    vec3 layerA=texture2D(turfMap,earth*.279).rgb-.5;
    vec3 layerB=texture2D(turfMap,mat2(.72,.56,-.56,.72)*earth).rgb-.5;
    vec3 slow=texture2D(ageing,mat2(.025,.017,-.017,.025)*earth).rgb-.5;
    float field=layerA.r*.92+layerB.r*.573+slow.g*.51;
    float yellow=clamp(.30+slow.g*1.1+layerA.g*.99+layerB.g*.48,0.,1.);
    float stripe=.035*sin(earth.x*2.3+earth.y*.44);
    vec3 lawn=mix(vec3(.078,.143,.034),vec3(.235,.216,.078),yellow)*max(.24,1.+field+stripe);
    vec3 thickness=texture2D(groundShade,earth/400.+.5).rgb;
    float leafShade=clamp(mix(thickness.g,thickness.b,lateSun)*(1.-diffuseSky),0.,1.);
    vec3 source = diffuseColor.rgb;
  `;
  const local=`
    float lut=clamp(dot(source,vec3(.28,.54,.18)),.04,.78);
    diffuseColor.rgb=lawn*(.856+.68*lut)+.026*source;
  `;
  const surround=`
    // Preserve the survey's paths, ponds and road edges. Reduce flat baked
    // colour in the lawns and add aggregate to the roadway in world metres.
    vec3 saturated=source/max(vec3(.05),vec3(dot(source,vec3(.23,.61,.16))));
    float greens=smoothstep(.018,.23,saturated.g-saturated.b)*smoothstep(-.065,.071,saturated.g-saturated.r);
    // The aerial has cool patches of shade beneath trees. Water only occurs
    // in the two retention basins, well beyond the skating area.
    vec2 shore=earth+layerA.rg*.47+slow.rg*1.15;
    float south=length(mat2(.866,.5,-.5,.866)*(shore-vec2(-20.,61.))/vec2(22.,14.));
    // Three banks: sidewalk, diagonal parking bay and the short return.
    float bank=max(max(shore.y+51.2,-shore.y-.55*shore.x-50.55),shore.x-.44*shore.y-62.95);
    float pond=max(1.-smoothstep(.963,1.04,south),1.-smoothstep(-.5,1.1,bank));
    float meadow=(1.-smoothstep(53.,84.,abs(earth.x)))*smoothstep(13.,19.,earth.y)
      *(1.-smoothstep(45.,56.,earth.y));
    float margin=max(1.-smoothstep(1.1,1.48,south),1.-smoothstep(.8,3.4,bank));
    greens=mix(greens,1.,max(meadow,margin));
    float mineral=layerA.b*.86+layerB.b*.49+slow.g*.31;
    vec3 pavement=source*(.55+mineral)*vec3(.94,.962,.99);
    vec3 fieldColour=mix(source*.61,lawn,.84+.11*meadow);
    vec3 water=vec3(.031,.064,.071)*(.96+.47*layerA.b+.27*slow.g);
    diffuseColor.rgb=mix(mix(pavement,fieldColour,greens),water,pond);
  `;
  const shade=`
    reflectedLight.directDiffuse*=1.-leafShade*.86;
    reflectedLight.indirectDiffuse*=1.-thickness.r*.61;
    reflectedLight.directSpecular*=1.-leafShade;
  `;
  const building=`
    // Anonymous precast panels, base flashing and plain utility doors.
    // No trade dress, shop colours, copy, decals or signs.
    vec3 wallNormal=abs(inverseTransformDirection(normalize(vNormal),viewMatrix));
    float along=wallNormal.x>.83?parkPosition.z:parkPosition.x;
    float h=parkPosition.y;
    float bay=mod(along+5.,12.)-6.;
    float edge=panelEdge(along,3.,.035);
    vec3 stain=texture2D(ageing,vec2(along,h)*vec2(.054,.029)).rgb-.5;
    float variation=hashPanel(vec2(floor(along/3.),.4));
    vec3 wallColour=mix(vec3(.239,.239,.225),vec3(.318,.313,.292),variation*.74);
    wallColour*=1.+stain.g*.23+stain.b*.21-edge*.78;
    wallColour*=.76+.24*smoothstep(.1,1.37,h);
    float plinth=1.-smoothstep(1.19,1.29,h);
    wallColour=mix(wallColour,vec3(.081,.084,.084)*(1.+.42*stain.g),plinth);
    float jamb=1.-smoothstep(1.83,1.95,abs(bay));
    float door=jamb*(1.-smoothstep(4.05,4.18,h))*smoothstep(.77,.92,h);
    wallColour=mix(wallColour,vec3(.077,.084,.09)*(1.-.47*panelEdge(h,.23,.035)),door);
    wallColour*=1.-.58*panelEdge(h-4.39,5.4,.053);
    diffuseColor.rgb=mix(wallColour,vec3(.18,.186,.186),smoothstep(.53,.91,wallNormal.y));
    float lampGlow=exp(-1.78*length(vec2(bay*.62,(h-5.32)*.39)));
    float lamp=(1.-smoothstep(.22,.49,abs(bay)))*(1.-smoothstep(.06,.2,abs(h-5.76)));
    totalEmissiveRadiance+=afterDark*vec3(1.,.869,.69)*(3.8*lamp+.465*lampGlow);
  `;
  async function load(T, options = {}){
    const mobileAssets = Boolean(options.mobileAssets);
    const aniso = options.anisotropy || 8;
    const maxDim = options.maxDim || 0;
    const [groundShade,turfMap,trees]=await Promise.all([
      ParkLight.texture(T, mobileAssets ? 'st-cloud/shade-mobile.webp' : 'st-cloud/shade.webp', {maxDim}),
      ParkLight.texture(T, options.ultra ? 'lighting/grounds.jpg' : mobileAssets ? 'lighting/mobile/grounds.webp' : 'lighting/grounds.webp', {tile:true, anisotropy:aniso, maxDim}),
      ParkLight.texture(T, mobileAssets ? 'lighting/mobile/canopy.webp' : 'lighting/canopy.webp', {maxDim})
    ]);
    return {groundShade:{value:groundShade},turfMap:{value:turfMap},trees};
  }
  function install(T,scene,meshes,grounds,weather){
    const trees=ParkCanopy.build(T,HeritageGrove,grounds.trees,weather);
    scene.add(trees);
    for (const obj of meshes) if (/^(Neighborhood trees|Landscape · hardwood)/.test(obj.material.name)) obj.visible=false;
    return {trees};
  }
  function patch(name){
    if(name.startsWith('Landscape · mown'))return {key:'lawn',albedo:cover+local,lighting:shade};
    if(name.startsWith('Surrounding landscape'))return {key:'context',albedo:cover+surround,lighting:shade};
    if(name.startsWith('Distant building'))return {key:'warehouse',albedo:building};
    return null;
  }
  return {install,load,patch,declarations};
})();
