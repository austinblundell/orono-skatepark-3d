// Resolve HDR lighting once per camera change. Keep the original scene depth
// on the display so animated crown meshes still pass behind obstacles.
window.ParkLens = (() => {
  'use strict';
  const vertexShader=`
    varying vec2 st;
    void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}
  `;
  const resolve=`
    varying vec2 st;
    uniform mat4 unproject;
    uniform vec2 pixel;
    uniform sampler2D picture,ranges;
    uniform float worldScale,indoors;
    vec3 viewPoint(vec2 uv){
      float depth=texture2D(ranges,uv).x;
      vec4 p=unproject*vec4(uv*2.-1.,depth*2.-1.,1.);
      return p.xyz/p.w;
    }
    vec3 closer(vec3 a,vec3 b){return dot(a,a)<dot(b,b) ? a : b;}
    float contact(vec2 uv){
      vec3 p=viewPoint(uv);
      if(p.z<-100.)return 1.;
      vec3 x=closer(viewPoint(uv+vec2(pixel.x,0.))-p,p-viewPoint(uv-vec2(pixel.x,0.)));
      vec3 y=closer(viewPoint(uv+vec2(0.,pixel.y))-p,p-viewPoint(uv-vec2(0.,pixel.y)));
      vec3 normal=cross(x,y);
      normal*=inversesqrt(max(dot(normal,normal),1.e-20));
      // A short-range contact term for the moving boxes, structural steel,
      // door reveals and lamp bases outside the persistent light field.
      float radius=mix(.722,1.063,indoors);
      float extent=clamp(radius*worldScale/max(.12,-p.z),4.,118.);
      float angle=6.2831853*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));
      vec2 ray=vec2(cos(angle),sin(angle));
      float sum=0.;
      for(int j=0;j<14;j++){
        float dist=(float(j)+.79)/14.;
        vec2 q=uv+pixel*round(ray*(1.81+extent*dist*dist));
        ray=mat2(-.73737,.67549,-.67549,-.73737)*ray;
        vec3 v=viewPoint(q)-p;
        float len2=dot(v,v)+.00002;
        float facing=max(0.,(dot(v,normal)-.004)*inversesqrt(len2)-.095);
        float falloff=max(0.,1.-len2/(radius*radius));
        sum+=facing*falloff;
      }
      return clamp(1.-sum*mix(.135,.182,indoors),.43,1.);
    }
    vec3 high(vec2 uv){
      vec3 colour=max(vec3(0.),texture2D(picture,uv).rgb);
      float e=max(colour.r,max(colour.g,colour.b));
      return colour*min(13.,e)/max(.0001,e)*smoothstep(.68,2.47,e);
    }
    void main(){
      vec2 uv=(floor(st/pixel)+.5)*pixel;
      vec2 offset=pixel*.55;
      vec3 light=high(st+offset)+high(st-offset)+high(st+vec2(offset.x,-offset.y))+high(st+vec2(-offset.x,offset.y));
      gl_FragColor=vec4(light*.25,contact(uv));
    }
  `;
  const diffuse=`
    varying vec2 st;
    uniform sampler2D source;
    uniform vec2 delta;
    void main(){
      vec3 sum=texture2D(source,st).rgb*4.;
      sum+=(texture2D(source,st+vec2(delta.x,0.)).rgb+texture2D(source,st-vec2(delta.x,0.)).rgb
          +texture2D(source,st+vec2(0.,delta.y)).rgb+texture2D(source,st-vec2(0.,delta.y)).rgb)*2.;
      sum+=texture2D(source,st+delta).rgb+texture2D(source,st-delta).rgb+
        texture2D(source,st+vec2(delta.x,-delta.y)).rgb+texture2D(source,st+vec2(-delta.x,delta.y)).rgb;
      gl_FragColor=vec4(sum*.0625,1.);
    }
  `;
  const develop=`
    varying vec2 st;
    uniform vec2 pixel;
    uniform float indoors,night;
    uniform mat4 unproject,eyeTransform;
    uniform sampler2D picture,ranges,coverage,closeGlow,midGlow,farGlow;
    float dither(vec2 q){
      vec3 p=fract(vec3(q.xyx)*vec3(.1031,.103,.0973));
      p+=dot(p,p.yzx+33.33);
      return fract((p.x+p.y)*p.z);
    }
    // A light veil of dust in sunbeams projected through the same roof
    // apertures as the highlights on the deck. Stop at the first surface.
    vec3 airLight(float depth){
      vec4 q=unproject*vec4(st*2.-1.,depth*2.-1.,1.);
      vec3 path=mat3(eyeTransform)*(q.xyz/q.w);
      float distanceM=min(length(path),53.);
      vec3 dir=normalize(path);
      float forward=.5+.5*dot(dir,normalize(vec3(-.46,1.,-.69)));
      float density=.0018+.0068*pow(forward,4.);
      vec3 origin=eyeTransform[3].xyz;
      // Project the camera segment onto the roof grid. Walk the crossed
      // panes and clip the segment to each opening exactly, so distant dark
      // faces don't sparkle and a still camera needs no temporal averaging.
      const vec2 pitch=vec2(8.,6.9);
      const vec2 pane=vec2(2.52,1.32)/pitch;
      vec2 uv=(origin.xz-vec2(.46,.69)*(9.45-origin.y)-vec2(.5,1.2))/pitch;
      vec2 delta=(dir.xz+vec2(.46,.69)*dir.y)*distanceM/pitch;
      vec2 stride=1./max(abs(delta),vec2(.000001));
      vec2 end=(1.-fract(uv*mix(vec2(-1.),vec2(1.),step(vec2(0.),delta))))*stride;
      vec2 nearOffset=stride*(.5+pane),farOffset=stride*(.5-pane);
      float sum=0.;
      for(int j=0;j<16;j++){
        vec2 enter=end-nearOffset,leave=end-farOffset;
        sum+=max(0.,min(1.,min(leave.x,leave.y))-max(0.,max(enter.x,enter.y)));
        if(min(end.x,end.y)>=1.)break;
        if(end.x<end.y)end.x+=stride.x;else end.y+=stride.y;
      }
      return vec3(1.,.896,.753)*sum*(1.-exp(-distanceM*density));
    }
    void main(){
      vec4 original=texture2D(picture,st);
      vec3 colour=max(original.rgb,vec3(0.));
      float occlusion=texture2D(coverage,st).a*.4;
      vec2 stepUV=pixel*1.57;
      occlusion+=.15*(texture2D(coverage,st+stepUV).a+texture2D(coverage,st-stepUV).a+
        texture2D(coverage,st+vec2(stepUV.x,-stepUV.y)).a+texture2D(coverage,st+vec2(-stepUV.x,stepUV.y)).a);
      float intensity=dot(colour,vec3(.2126,.7152,.0722));
      colour*=mix(occlusion,1.,smoothstep(.32,1.95,intensity));
      // Backlit glazing spreads over a larger angle than a small specular
      // peak. Work with their actual radiance before the display curve.
      vec3 glow=.042*texture2D(closeGlow,st).rgb+
        .057*texture2D(midGlow,st).rgb+.055*texture2D(farGlow,st).rgb;
      colour+=glow*mix(.344,1.21,indoors);
      if(indoors>.5)colour+=airLight(texture2D(ranges,st).x);
      vec2 axis=(st-.5)*vec2(1.05,.896);
      float edge=dot(axis,axis);
      colour*=1.-.197*smoothstep(.04,.59,edge);
      colour*=mix(vec3(.963,.984,1.007),vec3(1.041,1.,.958),smoothstep(.026,.574,intensity));
      gl_FragColor=vec4(colour,1.);
      #include <tonemapping_fragment>
      float gray=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
      gl_FragColor.rgb=mix(vec3(gray),gl_FragColor.rgb,1.032);
      gl_FragColor.rgb+=vec3(.0022,.0028,.0047)*(1.-smoothstep(.0,.085,gray))*(1.-night*.38);
      #include <colorspace_fragment>
      gl_FragColor.rgb+=(dither(gl_FragCoord.xy)-.5)*(.86+.54*gray)/255.;
      gl_FragDepth=texture2D(ranges,st).x;
    }
  `;
  function create(T,renderer,scene){
    if(new URLSearchParams(location.search).get('film')==='off'||!renderer.extensions.has('EXT_color_buffer_float'))return null;
    const gl=renderer.getContext();
    const counts=gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES);
    const samples=Array.from(counts||[]).find(x=>x<=4&&x>1);
    if(!samples)return null;
    const frame=new T.WebGLRenderTarget(2,2,{type:T.HalfFloatType,samples,
      depthTexture:new T.DepthTexture(2,2,T.UnsignedIntType)});
    const blur=[2,5,14,42].map(()=>new T.WebGLRenderTarget(2,2,{depthBuffer:false,type:T.HalfFloatType}));
    const screen=new T.Scene(),lens=new T.OrthographicCamera(-1,1,1,-1,0,1);
    const common={picture:{value:frame.texture},ranges:{value:frame.depthTexture},pixel:{value:new T.Vector2()},
      eyeTransform:{value:new T.Matrix4()},unproject:{value:new T.Matrix4()},worldScale:{value:1},indoors:{value:0},night:{value:0}};
    const coverage=new T.ShaderMaterial({vertexShader,fragmentShader:resolve,uniforms:common,depthTest:false,depthWrite:false});
    const fog=new T.ShaderMaterial({vertexShader,fragmentShader:diffuse,depthTest:false,depthWrite:false,
      uniforms:{source:{value:null},delta:{value:new T.Vector2()}}});
    const display=new T.ShaderMaterial({vertexShader,fragmentShader:develop,uniforms:{...common,
      coverage:{value:blur[0].texture},closeGlow:{value:blur[1].texture},midGlow:{value:blur[2].texture},
      farGlow:{value:blur[3].texture}}});
    const quad=new T.Mesh(new T.PlaneGeometry(2,2),display);
    quad.frustumCulled=false;
    screen.add(quad);
    let valid=false,failed=false;
    const size=new T.Vector2();
    function pass(target,material){
      quad.material=material;
      renderer.setRenderTarget(target);
      renderer.render(screen,lens);
    }
    function capture(cam,w,h){
      frame.setSize(w,h);
      for(const [i,k] of [2,5,14,42].entries())blur[i].setSize(Math.ceil(w/k),Math.ceil(h/k));
      renderer.setRenderTarget(frame);
      renderer.render(scene,cam);
      common.pixel.value.set(1./w,1./h);
      common.unproject.value.copy(cam.projectionMatrixInverse);
      common.eyeTransform.value.copy(cam.matrixWorld);
      common.worldScale.value=cam.projectionMatrix.elements[5]*h*.5;
      pass(blur[0],coverage);
      for(let i=1;i<blur.length;i++){
        const input=blur[i-1];
        fog.uniforms.source.value=input.texture;
        fog.uniforms.delta.value.set(1.66/input.width,1.66/input.height);
        pass(blur[i],fog);
      }
    }
    function render(cam,dirty,indoors,night){
      renderer.getDrawingBufferSize(size);
      const w=size.x,h=size.y;
      const direct=failed||cam.isOrthographicCamera||w*h>9000000||
        (matchMedia('(pointer:coarse)').matches&&w*h>1890000);
      if(direct){valid=false;renderer.render(scene,cam);return;}
      try{
        if(dirty||!valid||frame.width!==w||frame.height!==h){
          common.indoors.value=Number(indoors);
          common.night.value=Number(night);
          capture(cam,w,h);
          valid=true;
        }
        pass(null,display);
      }catch(error){
        renderer.setRenderTarget(null);
        failed=true;
        console.warn('Using direct rendering',error);
        renderer.render(scene,cam);
      }
    }
    return {render,reset(){valid=false;}};
  }
  return {create};
})();
