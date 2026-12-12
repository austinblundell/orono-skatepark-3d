// These cutouts are renders of original branching models. They carry sky
// visibility in red and two directional visibility integrals in green/blue.
window.ParkCanopy = (() => {
  'use strict';
  const vertexShader=`
    attribute vec4 species;
    uniform vec3 sunVector;
    varying vec2 card;
    varying vec4 crown;
    varying float eyeDistance;
    void main(){
      vec3 toEye=cameraPosition-position;
      eyeDistance=length(toEye);
      vec3 forward=toEye/max(.001,eyeDistance);
      vec3 right=normalize(vec3(viewMatrix[0].x,0.,viewMatrix[2].x)+vec3(.0001,0.,0.));
      vec3 up=normalize(cross(forward,right));
      vec3 stem=mix(vec3(0.,1.,0.),up,.78*smoothstep(.10,.91,forward.y));
      // Keep the bottom of each trunk embedded in its own ground sample.
      vec3 pos=position+right*(uv.x-.5)*species.x*1.055+stem*(uv.y*1.055-.032)*species.y;
      float tile=species.z;
      vec2 origin=vec2(mod(tile,3.),floor(tile/3.));
      float inverseX=step(1.,species.w);
      card=(origin+vec2(mix(uv.x,1.-uv.x,inverseX),1.-uv.y))/vec2(3.,2.);
      crown=vec4(mix(1.,-1.,inverseX)*dot(right,sunVector),species.w,uv.y,tile);
      gl_Position=projectionMatrix*viewMatrix*vec4(pos,1.);
    }`;
  const fragmentShader=`
    uniform sampler2D canopy;
    uniform float lateSun,diffuseSky,afterDark;
    varying vec2 card;
    varying vec4 crown;
    varying float eyeDistance;
    void main(){
      vec4 shade=texture2D(canopy,card,-.38);
      float edge=smoothstep(.26,.60,shade.a);
      if(edge<.02)discard;
      vec3 visibility=shade.rgb/max(.65,shade.a);
      float wood=smoothstep(.816,.947,visibility.r)*smoothstep(.43,.93,shade.a);
      float sky=mix(visibility.r,.27,wood);
      float beam=mix(visibility.g,visibility.b,smoothstep(-.86,.86,crown.x));
      float scale=crown.y;
      vec3 mixedLeaf=mix(vec3(.066,.139,.055),vec3(.185,.213,.055),smoothstep(.77,1.22,scale));
      mixedLeaf=mix(mixedLeaf,vec3(.048,.103,.061),step(3.5,crown.w)*.85);
      vec3 body=mix(mixedLeaf,vec3(.083,.057,.034),wood);
      vec3 amb=vec3(.61,.81,1.)*(.137+.895*sky)*mix(1.,1.29,diffuseSky);
      vec3 sun=mix(vec3(1.,.941,.646),vec3(1.24,.65,.252),lateSun);
      vec3 col=body*(amb+sun*pow(max(.0,beam),1.15)*1.46*(1.-diffuseSky*.93));
      col*=smoothstep(.0,.36,crown.z)*.53+.47;
      col*=mix(.97,1.12,scale-.76);
      col*=mix(vec3(1.),vec3(.102,.128,.218),afterDark);
      float haze=1.-exp(-pow(eyeDistance*mix(.0034,.0048,diffuseSky),2.));
      vec3 air=mix(vec3(.44,.53,.64),vec3(.69,.458,.26),lateSun);
      col=mix(col,mix(air,vec3(.023,.023,.03),afterDark),haze*.79);
      gl_FragColor=vec4(col,edge);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  function build(T,trees,texture,weather) {
    const base=[],look=[],uvs=[],index=[];
    for(const [x,y,z,width,height,tile,seed] of trees){
      const offset=base.length/3;
      for(let j=0;j<4;j++){
        base.push(x,y,z); look.push(width,height,tile,seed);
        uvs.push(j&1,j>>1);
      }
      index.push(offset,offset+1,offset+2,offset+1,offset+3,offset+2);
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(base,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
    g.setAttribute('species',new T.Float32BufferAttribute(look,4));g.setIndex(index);
    const m=new T.ShaderMaterial({uniforms:{...weather,canopy:{value:texture}},vertexShader,fragmentShader,
      side:T.DoubleSide,alphaToCoverage:true});
    const mesh=new T.Mesh(g,m);
    mesh.name='Surrounding tree line';
    mesh.frustumCulled=false;
    return mesh;
  }
  return {build};
})();
