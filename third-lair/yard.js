// Generic outdoor setting for the yard ramps. No site photography, logos,
// addresses, architectural elevations or inferred neighbouring buildings.
window.SkateYard = (() => {
  'use strict';
  const grass = `
    // A compacted apron softens into turf at the perimeter.
    vec2 groundPos = p - vec2(-8.27,35.20);
    vec2 edge = abs(groundPos)-vec2(11.25,15.08);
    float outside = length(max(edge,0.))+min(0.,max(edge.x,edge.y));
    vec3 grass1=texture2D(outfield,p*.27).rgb-.5;
    vec3 grass2=texture2D(outfield,mat2(.63,.57,-.57,.63)*p).rgb-.5;
    vec3 soil=texture2D(ageing,p*.031).rgb-.5;
    float wear=smoothstep(.24,1.96,outside+grass1.g*.53+soil.r*.48);
    float fade=clamp(.24+soil.g*1.26+grass1.g*1.14+grass2.g*.49,0.,1.);
    vec3 green=mix(vec3(.075,.146,.037),vec3(.235,.212,.065),fade)
      *max(.28,1.+grass1.r*.956+grass2.r*.57+soil.g*.56);
    vec3 path=vec3(.134,.125,.114)*max(.28,1.+grass1.b*.9+grass2.b*.56+soil.b*.35);
    float shadow=clamp(.2+soil.g*2.1+grass1.r,0.,1.)*smoothstep(5.,14.,outside);
    vec3 surface=mix(path,green,wear)*(1.-shadow*.64)*1.11;
    float shade=texture2D(treeShadows,groundPos/100.+.5).a;
    vec2 border=abs(groundPos-vec2(.92,1.38))-vec2(15.,18.75);
    float rail=1.-smoothstep(.026,.072,abs(max(border.x,border.y)));
    surface*=mix(vec3(1.),vec3(.31,.407,.526),max(.46*rail,shade));
    surface*=1.-.48*exp(-abs(outside)*1.85);
    float distant=1.-exp(-.000028*dot(groundPos,groundPos));
    c=mix(surface,vec3(.434,.579,.71),distant);
  `;
  function treeLine(){
    let n=72938;
    function rand(){n=Math.imul(n,1664525)+1013904223>>>0; return n/4294967296;}
    const trees=[];
    for(let i=0;i<244;i++){
      const a=i*2.39996323,r=24+rand()*59;
      const h=(5+rand()*12)*(.79+r*.0026);
      trees.push([-8.27+Math.cos(a)*r,-.5,35.2+Math.sin(a)*r*1.17,h*(.75+rand()*.43),
        h,Math.floor(rand()*5.1),.78+rand()*.45]);
    }
    return trees;
  }
  function shadows(T,trees,texture,size){
    // Cast the silhouettes onto the grass using the same projection as the
    // wood's baked sunlight. The second, soft lobe sits under the trunk.
    const c=document.createElement('canvas');
    c.width=c.height=size;
    const ctx=c.getContext('2d');
    if (!ctx) return null;
    const scale=size/1024;
    const tile=texture.image.width/3;
    for(const [x,,z,w,h,id] of trees){
      const cx=512+(x+8.27)*10.24,cy=512+(z-35.2)*10.24;
      ctx.setTransform(scale,0,0,scale,cx*scale,cy*scale);
      const contact=ctx.createRadialGradient(0,0,0,0,0,w*4.1);
      contact.addColorStop(0,'rgba(0,0,0,.83)');
      contact.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=contact;ctx.globalAlpha=1;
      ctx.fillRect(-w*4.1,-w*4.1,8.2*w,8.2*w);
      ctx.setTransform(.832*scale,-.555*scale,-.46*scale,-.69*scale,cx*scale,cy*scale);
      ctx.globalAlpha=.857;
      ctx.drawImage(texture.image,(id%3)*tile,Math.floor(id/3)*tile,tile,tile,-w*5.12,-h*10.24,w*10.24,h*10.24);
    }
    const shadow=new T.CanvasTexture(c);
    shadow.flipY=false;
    return shadow;
  }
  function fence(T){
    // Filter the diamond mesh analytically to avoid moire from fine wires.
    const vertexShader=`
      varying vec2 meshPos;
      void main(){
        meshPos=position.xy+vec2(0.,1.0);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`;
    const fragmentShader=`
      varying vec2 meshPos;
      float line(float x,float period,float radius){
        float aa=max(.001,.52*fwidth(x));
        float dist=abs(mod(x+period*.5,period)-period*.5);
        float fine=(1.-smoothstep(radius-aa,radius+aa,dist))*min(1.,radius/aa);
        return mix(fine,2.*radius/period,smoothstep(period*.22,period*.49,aa));
      }
      void main(){
        float x=meshPos.x,y=meshPos.y;
        float wire=max(line(x+y*.705,.097,.0023),line(x-y*.705,.097,.0023));
        float pipe=max(line(x,2.5,.031),line(y-.075,1.885,.024));
        float rim=line(x-.018,2.5,.007);
        vec3 steel=mix(vec3(.084,.094,.106),vec3(.265,.294,.31),rim);
        steel*=.36+.85*smoothstep(-.25,1.7,y);
        gl_FragColor=vec4(steel,max(wire*.87,pipe));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;
    const mat=new T.ShaderMaterial({vertexShader,fragmentShader,side:T.DoubleSide,transparent:true,depthWrite:false});
    const panels=new T.Group();
    for(const [x,z,w,angle] of [[-15,0,37.5,Math.PI/2],[15,0,37.5,Math.PI/2],[0,18.75,30,0],[0,-18.75,30,0]]){
      const f=new T.Mesh(new T.PlaneGeometry(w,2),mat);
      f.position.set(x-8.27,.667,z+35.2);
      f.rotation.y=angle;
      panels.add(f);
    }
    return panels;
  }
  async function load(T,scene,renderer,uniforms,quality={}){
    const mobileAssets=Boolean(quality.mobileAssets);
    const maxDim=quality.maxTex||0;
    const aniso=Math.min(4,quality.anisotropy||4);
    const ultra=quality.rank===3;
    const [sky,leaves,grassMap]=await Promise.all([
      ParkSky.create(T,scene,renderer,'../lighting/',{mobileAssets,maxDim,ultra}),
      ParkLight.texture(T,mobileAssets?'../lighting/mobile/canopy.webp':'../lighting/canopy.webp',{maxDim}),
      ParkLight.texture(T,ultra?'../lighting/grounds.jpg':mobileAssets?'../lighting/mobile/grounds.webp':'../lighting/grounds.webp',{tile:true,anisotropy:aniso,maxDim})
    ]);
    const sun=new T.Vector3(-.46,1,-.69).normalize();
    const weather={sunVector:{value:sun},afterDark:{value:0},lateSun:{value:0},diffuseSky:{value:0}};
    const line=treeLine();
    const trees=ParkCanopy.build(T,line,leaves,weather);
    const {treeShadows,yard,outfield}=uniforms;
    outfield.value=grassMap;
    const props=new T.Group();
    props.add(trees,fence(T));
    props.visible=false;
    scene.add(props);
    const inside=scene.environment;
    function prepare(camera,zone,plan){
      const show=zone==='yard'&&!plan&&camera.isPerspectiveCamera&&camera.position.y<16;
      if(show===props.visible)return;
      props.visible=sky.dome.visible=show;
      yard.value=Number(show);
      if(show){
        treeShadows.value??=shadows(T,line,leaves,quality.isIOS?512:1024);
        sky.set('day',sun);
        scene.environmentIntensity=.613;
      }else{
        scene.environment=inside;
        scene.environmentRotation.y=0;
        scene.environmentIntensity=.44;
      }
    }
    return prepare;
  }
  // Avoid allocating the outdoor sky and turf for indoor-only sessions.
  function create(T,scene,renderer,invalidate,quality={}){
    const uniforms={yard:{value:0},outfield:{value:null},treeShadows:{value:null}};
    let pending,show;
    function ensure(){
      return pending??=load(T,scene,renderer,uniforms,quality).then(prepare=>{
        show=prepare;
        invalidate();
      }).catch(error=>console.warn('Yard lighting unavailable',error));
    }
    function prepare(camera,zone,plan){
      if(show)show(camera,zone,plan);
      else if(zone==='yard'&&!plan&&camera.isPerspectiveCamera)ensure();
    }
    return {uniforms,prepare,ensure};
  }
  return {create,grass};
})();
