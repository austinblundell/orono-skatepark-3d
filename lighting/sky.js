// Pure-sky HDR lighting. The visible sun and the radiance map are rotated to
// the same bearing as the direct light and the offline visibility integral.
window.ParkSky = (() => {
  'use strict';
  const vertexShader=`
    varying vec3 rayDir;
    void main(){
      rayDir=position;
      vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
      gl_Position=clip.xyww;
    }`;
  const fragmentShader=`
    varying vec3 rayDir;
    uniform sampler2D skyData;
    uniform float turn, sunHeight, sourceHeight, lateLight, overcast, night;
    uniform vec3 sunDirection;
    void main(){
      vec3 dir=normalize(rayDir);
      float az=atan(dir.z,dir.x);
      float el=asin(clamp(dir.y,-1.,1.));
      float elevation=max(.0,el);
      float h=elevation < sunHeight ? elevation*(sourceHeight/sunHeight)
         : sourceHeight + (elevation-sunHeight)*(1.5707963-sourceHeight)/(1.5707963-sunHeight);
      vec2 uv=vec2((az+turn)*.159154943+.5,1.-h*.63661977);
      vec3 coded=pow(texture2D(skyData,vec2(uv.x,clamp(uv.y,.00056,.9994))).rgb,vec3(2.2));
      vec3 radiance=coded/max(vec3(.007),vec3(1.)-coded);
      float sunAngle=acos(clamp(dot(dir,sunDirection),-1.,1.));
      vec3 haze=mix(vec3(.475,.585,.725),vec3(.91,.50,.241),lateLight);
      vec3 rayleigh=mix(vec3(.47,.716,1.094),vec3(.665,.785,1.0),lateLight);
      vec3 rayColour=mix(rayleigh,vec3(1.037,1.022,1.027),overcast);
      vec3 sky=radiance*mix(rayColour,vec3(1.),smoothstep(.65,1.9,radiance.g)*.86);
      float sunset=(1.-smoothstep(0.,.394,elevation))*lateLight;
      sky*=mix(vec3(1.),vec3(1.63,1.09,.664),sunset);
      sky=mix(sky,haze,.27*(1.-smoothstep(.0,.19,elevation)));
      sky+=vec3(1.,.932,.792)*(1.-overcast)*(.12*exp(-sunAngle*8.)+6.*exp(-sunAngle*88.));
      float cloud=smoothstep(.31,1.32,radiance.g);
      vec3 cloudNight=mix(vec3(.009,.019,.048),vec3(.039,.056,.088),cloud);
      cloudNight*=.72+.18*cos(az-.95)+.35*exp(-elevation*3.6);
      cloudNight+=vec3(.063,.048,.037)*exp(-elevation*10.2)*(.82+.18*cos(az*5.));
      sky=mix(sky,cloudNight,night);
      gl_FragColor=vec4(sky,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  async function create(T,scene,renderer,path,options={}){
    const mobileAssets=Boolean(options.mobileAssets);
    const maxDim=options.maxDim||0;
    const skies={},pending={};
    async function load(id){
      const skyUrl=mobileAssets ? path+'mobile/'+id+'.webp' : path+id+(options.ultra?'.jpg':'.webp');
      const [t,hdr]=await Promise.all([ParkLight.texture(T,skyUrl,{maxDim}),
        new T.RGBELoader().loadAsync(path+id+'.hdr')]);
      t.wrapS=T.RepeatWrapping;
      hdr.mapping=T.EquirectangularReflectionMapping;
      const gen=new T.PMREMGenerator(renderer);
      try {
        skies[id]={texture:t,probe:gen.fromEquirectangular(hdr)};
      } finally {
        hdr.dispose();
        gen.dispose();
      }
    }
    function prepare(style){
      const id=style==='night'?'soft':style;
      if(skies[id])return;
      return pending[id]??=load(id).finally(()=>{delete pending[id];});
    }
    await prepare('day');
    const u={skyData:{value:null},turn:{value:0},sourceHeight:{value:.83},sunHeight:{value:.83},
      sunDirection:{value:new T.Vector3()},lateLight:{value:0},overcast:{value:0},night:{value:0}};
    const dome=new T.Mesh(new T.SphereGeometry(1,56,36),
      new T.ShaderMaterial({uniforms:u,vertexShader,fragmentShader,side:T.BackSide,depthWrite:false}));
    dome.name='Distant sky';dome.frustumCulled=false;dome.renderOrder=800;dome.visible=false;
    scene.add(dome);
    function set(id,dir){
      const key=id==='night'?'soft':id;
      const meta=ParkSolar[key]||ParkSolar.day;
      const view=skies[key]||skies.day;
      u.skyData.value=id==='night'?skies.day.texture:view.texture;
      u.turn.value=meta.azimuth-Math.atan2(dir.z,dir.x);
      u.sourceHeight.value=id==='night'?ParkSolar.day.elevation:meta.elevation;
      u.sunHeight.value=id==='night'?u.sourceHeight.value:Math.asin(dir.y);
      u.sunDirection.value.copy(dir);
      u.lateLight.value=Number(id==='late');
      u.overcast.value=Number(key==='soft');
      u.night.value=Number(id==='night');
      scene.environment=view.probe.texture;
      scene.environmentRotation.y=u.turn.value;
    }
    return {dome,set,prepare};
  }
  return {create};
})();
