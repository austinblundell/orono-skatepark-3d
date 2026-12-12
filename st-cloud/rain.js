// The wet state is illustrative. Re-use the surveyed lamp positions and the
// occlusion integral from poles.py for a soft pool of light beneath each pair.
window.HeritageRain = (() => {
  'use strict';
  const declarations=`
    uniform vec3 fieldLamp[9];
    uniform sampler2D floodMap;
    // Finite lamp width keeps the GGX peaks stable over moving highlights.
    vec3 fieldReflection(vec3 p,vec3 n,vec3 v,float rough,vec3 f0){
      float nv=clamp(dot(n,v),.008,1.);
      vec3 spec=vec3(0.);
      float alpha=rough*rough;
      for(int i=0;i<9;i++){
        vec3 lightVector=fieldLamp[i]-p;
        float r2=max(.21,dot(lightVector,lightVector));
        vec3 l=lightVector*inversesqrt(r2);
        float nl=max(0.,dot(n,l));
        float strength=78.*(.45+.55*max(0.,l.y))*clamp((1156.-r2)/630.,0.,1.)/r2;
        vec3 h=normalize(v+l);
        float nh=max(0.,dot(n,h)), vh=clamp(dot(v,h),0.,1.);
        float a2=alpha*alpha+.072/r2;
        float denom=(nh*nh)*(a2-1.)+1.;
        float D=a2/(3.141593*denom*denom);
        float G=.5/max(.0001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
        vec3 F=f0+(1.-f0)*pow(1.-vh,5.);
        float t=float(i);
        vec3 tint=mix(vec3(1.,.814,.57),vec3(.654,.871,1.),.45+.425*cos(t*8.1));
        spec+=tint*nl*strength*F*D*G;
      }
      return spec;
    }
  `;
  const damp=`
    float pool=0.;
    float wet=0.;
    if(afterDark>.5){
      vec2 grade=parkPosition.xz;
      vec3 spots=texture2D(ageing,mat2(.13,.029,-.029,.13)*grade).rgb-.5;
      vec3 spots2=texture2D(ageing,grade*.017).rgb-.5;
      vec2 run=mat2(.058,-.021,.021,.058)*grade;
      float filmNoise=1.185*(texture2D(ageing,run*.71+.5).g-.5)+
        .459*spots.g+.574*spots2.g+.063*grit.r+.051*grit.b+.06*grit.g;
      float level=smoothstep(.982,.9985,Npark.y);
      wet=clamp(.68+filmNoise*.91+level*.088,.37,1.);
      float width=max(.014,fwidth(filmNoise)*.78);
      pool=level*smoothstep(.011-width,.011+width,filmNoise);
      diffuseColor.rgb*=mix(vec3(.651,.699,.777),vec3(.369,.398,.457),wet);
      diffuseColor.rgb*=1.-.193*pool;
    }
  `;
  const finish=`
    if(afterDark>.5){
      roughnessFactor=mix(roughnessFactor,clamp(.294+.158*grit.r,.21,.34),wet);
      roughnessFactor=mix(roughnessFactor,.096,pool);
    }
  `;
  const normal=`
    if(afterDark>.5){
      vec3 surfaceNormal=normalize(vNormal);
      normal=normalize(mix(normal,surfaceNormal,wet*.27));
      vec3 levelN=mat3(viewMatrix)*normalize(vec3(.038*grit.r,1.,.027*grit.b));
      normal=normalize(mix(normal,levelN,pool*.926));
    }
  `;
  const illumination=`
    if(afterDark>.5){
      vec3 lamp=textureLod(floodMap,parkUV,mip).rgb;
      float radiosity=lamp.r*lamp.r*2.8;
      float nearby=lamp.b*lamp.b*1.94;
      vec3 warmth=mix(vec3(.785,.888,1.),vec3(1.,.914,.789),smoothstep(.016,.38,nearby));
      reflectedLight.indirectDiffuse+=diffuseColor.rgb*(1.-metalnessFactor)*warmth*radiosity*.946;
  `;
  const highlights=`
      vec3 n=inverseTransformDirection(normal,viewMatrix);
      vec3 v=inverseTransformDirection(geometryViewDir,viewMatrix);
      vec3 f0=mix(vec3(.027),diffuseColor.rgb,metalnessFactor);
      vec3 gloss=fieldReflection(parkPosition,n,v,max(.077,roughnessFactor),f0);
      reflectedLight.indirectSpecular+=gloss*(lamp.g*.96+.04)*1.48;
  `;
  const wetSky=`
      float grazing=pow(1.-clamp(dot(n,v),.0,1.),4.);
      vec3 r=reflect(-v,n);
      vec3 darkSky=mix(vec3(.083,.061,.048),vec3(.012,.024,.056),smoothstep(0.,.32,r.y));
      reflectedLight.indirectSpecular+=darkSky*(.07+.91*grazing)*wet*skyVisibility;
  `;
  function apply(layer,kind,lens){
    const ground=['stone','trowel','terracotta'].includes(kind);
    const gloss=kind==='metal'||ground;
    if(ground){
      layer.albedo+=damp;
      layer.finish+=finish;
      layer.normals+=normal;
    }
    return illumination+(gloss?highlights:'')+(ground?wetSky+HeritageMirrors.mixGLSL:'')+
      (lens?'totalEmissiveRadiance+=vec3(9.7,9.3,8.12);':'')+'}';
  }
  function glow(T){
    const positions=[],uv=[],indices=[];
    for(const [x,y,z] of HeritageLamps){
      for(const dx of [-.302,.302]){
        const base=positions.length/3;
        for(let i=0;i<4;i++){
          positions.push(x+dx,y,z);
          uv.push(i&1,i>>1);
        }
        indices.push(base,base+1,base+2,base+1,base+3,base+2);
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.setIndex(indices);
    const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:`
        varying vec2 ray;
        varying float intensity;
        void main(){
          vec4 p=viewMatrix*vec4(position,1.);
          float d=max(.1,-p.z);
          intensity=.32+.68*clamp((position.y-cameraPosition.y+.38)/2.1,.0,1.);
          intensity*=1.-smoothstep(65.,179.,d);
          ray=uv*2.-1.;
          p.xy+=ray*(2.8+.019*d);
          // A small offset to the lens face still leaves foreground rails
          // and walls in front of the light.
          p.z+=.26;
          gl_Position=projectionMatrix*p;
        }`,fragmentShader:`
        varying vec2 ray;
        varying float intensity;
        void main(){
          float d=length(ray);
          float soft=exp(-d*3.9)*.142+.22*exp(-d*13.3);
          float glass=exp(-d*d*592.)*.776;
          float streak=exp(-abs(ray.x)*5.-abs(ray.y)*211.)*.275;
          float halo=(soft+glass+streak)*(1.-smoothstep(.59,1.,d))*intensity;
          // The display path blends into sRGB, the HDR target into linear
          // light. Deliver the same falloff to both.
          #ifndef TONE_MAPPING
            halo=pow(max(0.,halo),1.62)*.64;
          #endif
          gl_FragColor=vec4(vec3(1.,.947,.864),halo);
        }`
    });
    const group=new T.Mesh(g,mat);
    group.name='Twin floodlights';
    group.visible=false;group.frustumCulled=false;
    return group;
  }
  return {apply,declarations,glow};
})();
