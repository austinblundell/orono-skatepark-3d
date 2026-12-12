// Original non-survey scenery. All dimensions here describe an invented
// industrial hall, independent of the measured ramps and of the riding mesh.
window.SkateHall = (() => {
  'use strict';
  const boundaries = {
    street:[5.8,45.45,-1.05,24.65], bowl:[41.94,55.08,.05,24.02],
    mini:[31.85,50.04,24.17,33.85], ditch:[-.86,5.55,2.1,13.35]
  };
  const vertexShader = `
    attribute vec4 pigment;
    varying vec3 positionM;
    varying vec3 normalM;
    varying vec4 tint;
    void main(){
      positionM = position; normalM = normal; tint = pigment;
      gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
    }`;
  const fragmentShader = `
    uniform sampler2D ageing;
    uniform vec4 edge;
    varying vec3 positionM;
    varying vec3 normalM;
    varying vec4 tint;
    float band(float t, float h, float smoothness){
      return 1. - smoothstep(h-smoothness,h+smoothness,abs(t));
    }
    float interval(float at, float period, float halfWidth){
      float aa = max(.0007,fwidth(at)*.55);
      return (1.-smoothstep(halfWidth-aa,halfWidth+aa,abs(mod(at+period*.5,period)-period*.5)))
         * (1.-smoothstep(period*.28,period*.62,aa));
    }
    void main(){
      vec3 wp=positionM;
      vec3 unitNormal=normalize(normalM);
      vec3 v=normalize(cameraPosition-wp);
      vec3 n=abs(unitNormal);
      float along = n.x > .5 ? wp.z : wp.x;
      vec2 uv = n.y>.75 ? wp.xz : vec2(along,wp.y);
      float h=wp.y;
      float kind=tint.a;
      vec3 col=tint.rgb;
      float fine=texture2D(ageing,uv*.34).r;
      float cloud=texture2D(ageing,mat2(.074,.03,-.03,.074)*uv).g;
      float scratches=texture2D(ageing,vec2(uv.x*.34,uv.y*.071)).b;
      vec2 nearWall=min(wp.xz-edge.xz,edge.yw-wp.xz);
      float corner=clamp(max(nearWall.x,nearWall.y)*.6,0.,1.);
      float low=smoothstep(.1,4.8,h);
      float rolloff=1.-.56*smoothstep(6.6,9.4,h);
      float fres=pow(1.-abs(dot(v,unitNormal)),3.);
      vec3 sky=vec3(.69,.826,1.04);
      vec3 warm=vec3(1.,.845,.63);
      vec3 ambient=mix(warm*.29, sky*.74,low)*rolloff;
      float weave = 1.+(fine-.5)*.32+(cloud-.5)*.35;
      if(kind<.5){
        // Painted steel. One bright edge and a cool reflected highlight.
        col *= (.108 + .39*max(unitNormal.y,0.) + .24*abs(unitNormal.z)) * weave;
        col += vec3(.024,.031,.042)*(.48+fres) * (.28+.72*low);
        col += vec3(.056,.052,.044)*pow(max(.0,dot(reflect(-v,unitNormal),normalize(vec3(-.35,.91,.28)))),16.);
      }else if(kind<1.5){
        // Painted blockwork with staggered bed and head joints.
        float course=interval(h,.238,.0036);
        float vertical=interval(along+floor(h/.238)*.244,.488,.0033);
        float joint=max(course,vertical);
        float stone=texture2D(ageing,(floor(uv*vec2(2.049,4.201))+.5)*.041).r;
        col *= mix(vec3(.14,.21,.239),vec3(.98,.965,.907),smoothstep(2.51,2.524,h));
        col *= mix(vec3(.50,.61,.646),vec3(1.),smoothstep(.03,1.04,h));
        col *= (1.-.47*joint)*(.86+.29*stone)*weave;
        col *= .78 + .22*corner;
        col *= ambient*(.54+.46*smoothstep(-.05,.29,h));
        col += sky*.05*exp(-abs(h-5.68)*1.59);
      }else if(kind<2.5){
        // Translucent, ribbed clerestory lights in plain steel frames.
        vec2 paneUV=vec2(along*.27,h*.34);
        float seam=interval(along,.085,.0037);
        float mottling=texture2D(ageing,paneUV).g;
        float luminous=.72+.68*mottling+.26*cloud;
        col*=sky*luminous*(1.-.41*seam)*(.58+.61*smoothstep(4.77,6.8,h));
        col*=.67+.33*corner;
      }else if(kind<3.5){
        // Rolled sheet metal, reveal shadows and dirt on vertical siding.
        float bead=interval(along,.185,.013);
        float sheen=interval(along+.019,.185,.007);
        col*=(1.-.35*bead+.29*sheen)*weave*(.79+.42*scratches);
        float lamp=band(mod(along,6.4)-3.2,.85,1.85)*band(h-7.3,.28,1.72);
        col*=ambient*(.56+.44*corner)+lamp*.45*warm;
      }else if(kind<4.5){
        // Decking overhead. Matching raised roof lights and glazing bars.
        vec2 cell=mod(wp.xz-vec2(.50,1.20),vec2(8.,6.9))-vec2(4.,3.45);
        float edgeX=abs(cell.x)-2.52, edgeZ=abs(cell.y)-1.32;
        float aperture=1.-smoothstep(-.016,.016,max(edgeX,edgeZ));
        float bars=max(interval(cell.x,1.26,.041),band(cell.y,.044,.013));
        float rim=1.-smoothstep(.055,.085,abs(max(edgeX,edgeZ)));
        float glow=exp(-max(0.,max(edgeX,edgeZ))*1.15);
        col*=(.082+.12*glow)*(1.-.34*interval(wp.z,.198,.022))*weave;
        col=mix(col,sky*(4.3+(cloud-.5)*1.92)*mix(1.,.008,bars),aperture);
        col=mix(col,vec3(.052,.062,.073),rim*.92);
      }else if(kind<5.5){
        col *= (1.-.48*interval(h,.093,.006)+.18*interval(h+.013,.093,.006))*weave*ambient;
        col *= .42+.58*smoothstep(.12,1.78,h);
      }else if(kind<6.5){
        col *= vec3(1.0,.97,.908)*(6.4+1.7*fine);
      }else if(kind<7.5){
        col *= (weave+.12*(scratches-.5))*(.32+.68*smoothstep(.0,1.8,min(nearWall.x,nearWall.y)));
      }else{
        col *= (.15+.45*low)*weave;
      }
      float dist=distance(cameraPosition,wp);
      col=mix(col,vec3(.36,.417,.485),1.-exp(-dist*.00185));
      gl_FragColor=vec4(col,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  // Merge all the parts of each wall into one draw. The parts are visual
  // scenery only and are never added to the raycast or measurement lists.
  function batch(T,mat) {
    const cube=new T.BoxGeometry(), tube=new T.CylinderGeometry(.5,.5,1,12);
    const coords=[], normals=[], colours=[], indices=[];
    const pos=new T.Vector3(), n=new T.Vector3(), q=new T.Quaternion(), axis=new T.Vector3(0,1,0);
    const c=new T.Color();
    function add(geo, center, scale, colour, kind, direction){
      const offset=coords.length/3, attrib=geo.attributes;
      if (direction) q.setFromUnitVectors(axis,direction);
      else q.identity();
      c.setHex(colour);
      for(let i=0;i<attrib.position.count;i++){
        pos.fromBufferAttribute(attrib.position,i).multiply(scale).applyQuaternion(q).add(center);
        n.fromBufferAttribute(attrib.normal,i).applyQuaternion(q);
        coords.push(pos.x,pos.y,pos.z);
        normals.push(n.x,n.y,n.z);
        colours.push(c.r,c.g,c.b,kind);
      }
      for(let i=0;i<geo.index.count;i++)indices.push(geo.index.getX(i)+offset);
    }
    const vec=(...v)=>new T.Vector3(...v);
    const box=(x,y,z,w,h,d,colour,kind=0)=>add(cube,vec(x,y,z),vec(w,h,d),colour,kind);
    function beam(a,b,width,colour,kind=0,round=false){
      const p=vec(...a),end=vec(...b);
      const dir=end.clone().sub(p);
      add(round?tube:cube, p.lerp(end,.5),vec(width,dir.length(),width),colour,kind,dir.normalize());
    }
    function finish(){
      cube.dispose();tube.dispose();
      const g=new T.BufferGeometry(), f=(a,n)=>new T.Float32BufferAttribute(a,n);
      g.setAttribute('position',f(coords,3));g.setAttribute('normal',f(normals,3));
      g.setAttribute('pigment',f(colours,4));g.setIndex(indices);
      return new T.Mesh(g,mat);
    }
    return {box,beam,finish};
  }
  const steel=0x374249, shoe=0x505a5d, ivory=0xd5d3c9, light=0xf5fbfc;
  function side(T,mat,bounds,sideIndex){
    const [x0,x1,z0,z1]=bounds;
    const turn=sideIndex < 2;
    const start=turn?z0:x0, end=turn?z1:x1, length=end-start, mid=(start+end)*.5;
    const direction=(sideIndex%2===0)?1:-1, at=bounds[sideIndex];
    const layer=batch(T,mat);
    function point(x,y,d){const l=at+d*direction;return turn?[l,y,x]:[x,y,l]}
    function box(x,y,d,w,h,t,c,k=0){
      layer.box(...point(x,y,d),turn?t:w,h,turn?w:t,c,k);
    }
    function pipe(x,y,d,X,Y,D,r,c){
      layer.beam(point(x,y,d),point(X,Y,D),r,c,0,true);
    }
    const bays=Math.max(1,Math.round(length/5.45)), span=length/bays;
    box(mid,2.31,-.092,length+.10,4.92,.17,ivory,1);
    box(mid,8.16,-.088,length+.10,2.63,.16,0xb8bfc1,3);
    box(mid,5.81,-.14,length+.1,2.25,.12,0xadb3b0,3);
    for(const [y,h,depth] of [[.129,.18,.06],[4.64,.17,.14],[6.89,.18,.18],[8.07,.13,.15],[9.27,.22,.15]])
      box(mid,y,.046,length,h,depth,steel);
    for(let i=0;i<bays;i++){
      const center=start+(i+.5)*span;
      if((i+sideIndex)%4!==0 || bays===1) {
        box(center,5.785,.018,span-.39,1.83,.095,light,2);
        for(let j=0;j<=5;j++)box(center+(j/5-.5)*(span-.33),5.785,.09,.056,1.94,.115,steel);
        for(const h of [4.828,5.62,6.73])box(center,h,.102,span-.23,.061,.121,steel);
      } else {
        for(let j=0;j<3;j++){
          const x=center+(j-1)*.96;
          box(x,5.92,.045,.89,.97,.14,0x363f40);
          for(let k=0;k<10;k++)box(x,5.53+k*.085,.14,.78,.046,.09,0x7b8180);
        }
      }
      if(bays>2 && (i+sideIndex*2)%6===1){
        const opening=Math.min(span-.93,3.72);
        box(center,1.84,.053,opening,3.68,.12,0x82898a,5);
        for(const dx of [-.5,.5])box(center+dx*opening,1.89,.135,.139,3.78,.17,shoe);
        box(center,3.86,.17,opening+.32,.35,.37,shoe);
        box(center,.139,.112,opening,.142,.093,0x292829);
        for(let j=-2;j<=2;j++){
          box(center+j*.55,2.45,.129,.48,.27,.048,steel);
          box(center+j*.55,2.45,.152,.409,.185,.025,0x485f66,2);
        }
      }
      else if((sideIndex+i*3)%8===3||bays<=2 && i===0&&sideIndex===1){
        box(center,1.16,.083,1.29,2.32,.15,steel);
        box(center,1.1,.16,1.135,2.20,.088,0x57685e,8);
        box(center,1.68,.215,.341,.52,.036,0x809197,2);
        box(center,1.05,.241,.94,.072,.121,0xbcbcaf);
      }
      pipe(center-span*.43,4.01,.139,center-span*.43,4.63,.139,.026,shoe);
    }
    for(let i=0;i<=bays;i++){
      const x=start+i*span;
      for(const z of [.036,.267])box(x,4.64,z,.192,9.52,.035,steel);
      box(x,4.63,.15,.039,9.51,.202,steel);
      box(x,.52,.162,.285,1.15,.345,0x656254);
      box(x,4.56,.207,.412,.56,.044,shoe);
      for(const h of [2.08,4.06,7.25])box(x,h,.19,.29,.09,.222,shoe);
      pipe(x+.153,1.48,.125,x+.153,4.10,.125,.039,0x798485);
      box(x+.164,1.51,.153,.153,.284,.134,shoe);
    }
    for(let i=0;i<3;i++)pipe(start,4.09+i*.112,.39,end,4.09+i*.112,.39,.057,i===0?0x86533a:0x656d6e);
    for(let x=start+.4;x<end;x+=1.68)box(x,4.19,.397,.036,.402,.117,steel);
    return layer.finish();
  }
  function ceiling(T,mat,bounds){
    const [x0,x1,z0,z1]=bounds, w=x1-x0, d=z1-z0;
    const {box,beam,finish}=batch(T,mat);
    box((x1+x0)*.5,9.51,(z1+z0)*.5,w+.18,.12,d+.21,0xbcc2c3,4);
    const cols=Math.max(2,Math.round(w/5.45)), span=w/cols;
    const n=Math.ceil(d/1.56);
    for(let i=0;i<=cols;i++){
      const x=x0+span*i;
      for(const y of [8.075,9.28]){
        box(x,y,(z1+z0)/2,.13,.18,d,steel);
        box(x,y-.087,(z1+z0)/2,.225,.037,d,shoe);
      }
      for(let j=0;j<n;j++){
        const z=z0+j*d/n;
        const high=j%2===1;
        beam([x,high?9.29:8.07,z],[x,high?8.07:9.29,z+d/n],.074,steel);
        if(high)box(x,8.69,z,.063,1.21,.063,steel);
        box(x,high?9.23:8.13,z,.174,.26,.224,steel);
      }
    }
    for(let z=z0+.39;z<z1;z+=1.6)box((x0+x1)*.5,9.18,z,w,.082,.081,0x6e7578);
    for(const [delta,dia,color] of [[.15,.52,0x858b8b],[1.028,.064,0x995439],[1.17,.055,0x626462]]){
      const z=z0+.47+delta;
      beam([x0,7.46,z],[x1,7.46,z],dia,color,0,true);
      if(dia>.32)for(let x=x0+.31;x<x1;x+=1.3){
        beam([x,7.46,z],[x+.041,7.46,z],dia+.025,0x40484a,0,true);
        box(x,7.846,z,.025,.72,.039,shoe);
      }
    }
    for(let z=2.8;z<z1-.7;z+=5.6)if(z>z0+.7){
      box((x0+x1)/2,8.002,z,w,.068,.11,shoe);
      for(let x=3.2;x<x1-.52;x+=6.4)if(x>x0+.52){
        for(const dx of [-.71,.71])box(x+dx,7.798,z,.016,.755,.016,0x242a2e);
        box(x,7.44,z,1.98,.16,.52,0x767b78);
        box(x,7.372,z,1.91,.048,.49,0xc5c6b9);
        for(const dz of [-.125,0,.125])box(x,7.34,z+dz,1.84,.055,.092,0xfff8eb,6);
      }
    }
    return finish();
  }
  function create(T,scene,ageing){
    const made = new Map();
    function build(zone) {
      const bounds=boundaries[zone];
      const group=new T.Group();
      group.name='Illustrative hall · '+zone;
      const mat=new T.ShaderMaterial({vertexShader,fragmentShader,
        uniforms:{ageing:{value:ageing},edge:{value:new Float32Array(bounds)}}});
      const walls=bounds.map((_,i)=>side(T,mat,bounds,i));
      const lid=ceiling(T,mat,bounds);
      const floor=batch(T,mat), [x0,x1,z0,z1]=bounds;
      floor.box((x0+x1)/2,-.161,(z0+z1)/2,x1-x0,.10,z1-z0,0x626463,7);
      group.add(...walls,lid,floor.finish());
      group.visible=false;
      scene.add(group);
      const room={bounds,group,walls,lid};
      made.set(zone,room);
      return room;
    }
    let current=null;
    return (camera,zone,plan)=>{
      if (current) current.group.visible=false;
      if (plan || camera.isOrthographicCamera || !boundaries[zone]) return;
      const {x,y,z}=camera.position;
      if(y>12.9)return;
      current=made.get(zone)||build(zone);
      const {group,walls,lid,bounds}=current;
      group.visible=true;
      const [x0,x1,z0,z1]=bounds;
      // Open the near wall as the camera orbits through the envelope.
      for(const [i,dist] of [x-x0,x1-x,z-z0,z1-z].entries())walls[i].visible=dist>.43;
      lid.visible=y<7.12;
    };
  }
  return {create,boundaries};
})();
