// Planar water reflections at the four distinct riding levels. Only draw the
// planes covering most of the view, and cache them across crown animation.
window.HeritageMirrors = (() => {
  'use strict';
  // Survey metres. Each candidate has an elevation and one or two footprint
  // rectangles used for visibility only. The material controls the wet edge.
  const levels=[
    [.168,[-17.,17.9,-11.8,8.7]],
    [.966,[-48.,-11.,-12.2,14.],[17.6,51.,-13.1,1.2]],
    [-.83,[-41.3,-30.5,6.,13.]],
    [1.286,[18.2,34.,.6,9.7]]
  ];
  const uniformGLSL=`
    uniform vec2 wetHeight;
    uniform mat4 projectA,projectB;
    uniform sampler2D mirrorA,mirrorB;
  `;
  const mixGLSL=`
    if(pool>.003 && wetHeight.x>-5.){
      vec2 offset=abs(parkPosition.y-wetHeight);
      bool first=offset.x<=offset.y;
      float error=min(offset.x,offset.y);
      float level=first?wetHeight.x:wetHeight.y;
      vec4 imagePos=vec4(parkPosition.x,level,parkPosition.z,1.);
      vec4 clip=first ? projectA*imagePos : projectB*imagePos;
      vec2 st=.5+.5*clip.xy/max(.0001,clip.w);
      st+=vec2(grit.r*.0042,grit.b*.0066)*(.73+1.-pool);
      float border=min(min(st.x,1.-st.x),min(st.y,1.-st.y));
      float coverage=pool*(1.-smoothstep(.024,.097,error))*smoothstep(.0,.017,border)*step(.001,clip.w);
      float reflectionBlur=.71+(1.-pool)*1.9;
      vec3 image=first ? textureLod(mirrorA,st,reflectionBlur).rgb : textureLod(mirrorB,st,reflectionBlur).rgb;
      float fresnel=.021+.979*pow(1.-clamp(v.y,.0,1.),5.);
      float reflected=coverage*fresnel;
      reflectedLight.indirectDiffuse*=1.-reflected;
      reflectedLight.directDiffuse*=1.-reflected;
      reflectedLight.indirectSpecular=mix(reflectedLight.indirectSpecular,image,reflected);
    }
  `;
  function create(T,renderer,scene){
    const up=new T.Vector3(0,1,0),normal=new T.Vector3(),dir=new T.Vector3();
    const eye=new T.PerspectiveCamera();
    const last=new T.Matrix4(),lens=new T.Matrix4(),size=new T.Vector2();
    const height=new T.Vector2(-20,-20);
    const levelsDrawn=[{value:null},{value:null}];
    const projections=[new T.Matrix4(),new T.Matrix4()];
    const uniforms={wetHeight:{value:height},mirrorA:levelsDrawn[0],mirrorB:levelsDrawn[1],
      projectA:{value:projections[0]},projectB:{value:projections[1]}};
    const targets=[];
    let ready=false;
    const supportsHDR=renderer.extensions.has('EXT_color_buffer_float');
    // Estimate which levels are visible by walking a low resolution screen
    // grid. A near-level surface can cover the image even when all four of
    // its corners are off screen.
    function rank(cam){
      const scores=levels.map(()=>0);
      const pos=cam.position;
      for(let j=-10;j<=8;j++){
        for(let i=-13;i<=13;i++){
          dir.set(i/13,j/10,.5).unproject(cam).sub(pos).normalize();
          if(dir.y>=-.027)continue;
          for(let k=0;k<levels.length;k++){
            const level=levels[k];
            const distance=pos.y-level[0];
            if(distance<=.068)continue;
            const t=-distance/dir.y;
            if(t>61.)continue;
            const x=pos.x+dir.x*t,z=pos.z+dir.z*t;
            for(let a=1;a<level.length;a++){
              const b=level[a];
              if(x>b[0]&&x<b[1]&&z>b[2]&&z<b[3]){
                scores[k]+=1./(1.+t*.043);
                break;
              }
            }
          }
        }
      }
      return levels.map((l,i)=>({y:l[0],score:scores[i]})).filter(o=>o.score>1.)
        .sort((a,b)=>b.score-a.score);
    }
    function aim(cam,level,matrix){
      eye.position.copy(cam.position);
      eye.position.y=2*level-cam.position.y;
      eye.up.copy(up).applyQuaternion(cam.quaternion).reflect(up);
      eye.lookAt(cam.getWorldDirection(dir).reflect(up).add(eye.position));
      eye.updateMatrixWorld();
      eye.projectionMatrix.copy(cam.projectionMatrix);
      // Replace the near plane with a plane just above the water. Underlying
      // triangles and other levels must not obscure the visible reflection.
      normal.copy(up).transformDirection(eye.matrixWorldInverse);
      const w=eye.position.y-level-.049;
      const m=eye.projectionMatrix.elements;
      const x=(Math.sign(normal.x)+m[8])/m[0], y=(Math.sign(normal.y)+m[9])/m[5];
      const k=2/(x*normal.x+y*normal.y-normal.z+w*(1+m[10])/m[14]);
      m[2]=k*normal.x;m[6]=k*normal.y;m[10]=k*normal.z+1;m[14]=k*w;
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
      matrix.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse);
    }
    function reset(){
      height.set(-20,-20);
      for(const item of levelsDrawn)item.value=null;
      ready=false;
    }
    function clear(){
      reset();
      for(const target of targets)target.dispose();
      targets.length=0;
    }
    function update(cam,enabled,phone){
      if(!enabled||!cam.isPerspectiveCamera||cam.position.y>19.5){
        if(ready||targets.length)clear();
        return;
      }
      cam.updateMatrixWorld();
      renderer.getDrawingBufferSize(size);
      const ratio=Math.min(.575,(phone?758:1664)/Math.max(size.x,size.y));
      const w=Math.max(1,Math.round(size.x*ratio)),h=Math.max(1,Math.round(size.y*ratio));
      if(ready&&last.equals(cam.matrixWorld)&&lens.equals(cam.projectionMatrix)&&
        targets[0]?.width===w&&targets[0]?.height===h)return;
      last.copy(cam.matrixWorld);lens.copy(cam.projectionMatrix);
      reset();
      const chosen=rank(cam).slice(0,phone?1:2);
      const previous=renderer.getRenderTarget();
      try{
        for(const [i,slot] of chosen.entries()){
          const target=targets[i]??=new T.WebGLRenderTarget(w,h,{
            type:supportsHDR?T.HalfFloatType:T.UnsignedByteType,
            generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter});
          target.setSize(w,h);
          aim(cam,slot.y,projections[i]);
          renderer.setRenderTarget(target);
          renderer.render(scene,eye);
        }
      }finally{
        renderer.setRenderTarget(previous);
      }
      for(const [i,slot] of chosen.entries()){
        height.setComponent(i,slot.y);
        levelsDrawn[i].value=targets[i].texture;
      }
      ready=true;
    }
    return {uniforms,update,clear};
  }
  return {create,uniformGLSL,mixGLSL};
})();
