(() => {
  "use strict";
  const T = ParkThree;
  const $ = id => document.getElementById(id);
  const {rows, sources, shots, imageSize, modelName="third-lair.glb"} = JSON.parse($("measure-data").textContent);
  const FT = 0.3048;
  const areas = {all:"All terrain",street:"Street course",bowl:"Indoor bowl",mini:"Mini ramp",ditch:"The ditch",yard:"Outdoor bowl"};
  const anchors = {street:[81,1,37],bowl:[158,5,39],mini:[137,1.5,96],ditch:[6.5,1.2,31],yard:[-42,2,121]};
  const offsets = {street:[5,-46],bowl:[9,-27],mini:[18,32],ditch:[-29,-22],yard:[-14,31]};
  let zone = "all", plan = false, labels = true, measuring = false, selection = null;
  let camera, controls, scene, renderer, light, sky, bounce, map, frame = 0;
  let ready = false;
  let lens,atmosphere,ground,mapCamera, videoCamera, activeShot=null, detailRow=null;
  let quality=null, governor=null;
  const yieldMain=()=>new Promise(r=>setTimeout(r,0));
  let custom = [], pointerDown = null, dragMax = 0, moved = false;
  const groups = new Map(), meshLists = new Map(), vertexLists = new Map();
  const labelButtons = new Map();
  const finishes = new Map();
  const datedFeatures = [];
  let streetSetup = location.hash==="#contest-hubba" ? "august" : "december";
  let matchedPlacement=null;
  $("street-setup").value=streetSetup;
  const texturePreference = "third-lair-map-textures";
  let textured = true;
  // Textures are always on now (the toggle is hidden); the saved preference is ignored.
  const ray = new T.Raycaster(), canvas = $("map"), stage = $("view");
  const mapSurface = $("map-surface"), crownLayer = $("crown-layer"), board = $("crown-board");
  // 2026-12-11 (user): the built-in crowns are no longer shown at 3rd Lair; only crowns riders add appear.
  // Their data stays in #crown-data (the clip queue still knows the old ids).
  const {spots: builtInSpots, medals} = JSON.parse($("crown-data").textContent);
  const spots = [];
  const crownPins = new Map(), score = new Intl.NumberFormat("en-US");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const crownPreference = "third-lair-map-crowns";
  let markers, pressedPin, hoveredPin, crownsOn = true, viewDirty = true, spinTimer = 0;
  try { crownsOn = localStorage.getItem(crownPreference)!=="off"; } catch {}
  const vec = (x,y,z) => new T.Vector3(x,y,z);
  const world = a => vec(...a).multiplyScalar(FT);
  const pressed = (el,state) => el.setAttribute("aria-pressed",String(state));
  pressed($("crowns"),crownsOn);
  function buildCrownPins(){
    board.querySelector(".crown-medal").src=medals[0];
    const floorMatrix=datedFeatures.find(feature=>feature.userData.westFloorMatrix)?.userData.westFloorMatrix;
    for(const spot of spots){
      const pin=document.createElement("div"), tether=document.createElement("i"), button=document.createElement("button");
      pin.className="crown-pin";pin.hidden=true;
      tether.className="crown-tether";tether.setAttribute("aria-hidden","true");
      button.className="crown-target";button.type="button";button.dataset.name=spot.name;
      button.setAttribute("aria-haspopup","dialog");button.setAttribute("aria-label",spot.name+" leaderboard");
      // Pointer taps share OrbitControls' drag threshold below. Keyboard activation is a native click.
      button.onclick=event=>{if(event.detail===0)openBoard(button);};
      pin.append(tether,button);crownLayer.append(pin);
      const floorPoint=spot.followsKicker&&floorMatrix
        ?vec(...spot.point).applyMatrix4(new T.Matrix4().fromArray(floorMatrix)).toArray():null;
      crownPins.set(button,{spot,pin,tether,floorPoint});
    }
  }
  let activeBoardSpot=null;
  function showReviewed(){
    if(!activeBoardSpot)return;
    const entries=MobCrownClips.board(activeBoardSpot)?.entries||[];
    const clips=$("reviewed-clips"), record=board.querySelector(".crown-record");
    clips.replaceChildren(...entries.flatMap((entry,i)=>[MobCrownClips.needsVotes(entries,i),MobCrownClips.card(entry,i+1)].filter(Boolean)));
    record.hidden=!entries.length;
    record.querySelector("strong").textContent=entries.length?MobCrownClips.pointsText(entries[0]):"";
  }
  window.addEventListener("orono-clip-scores",showReviewed);
  window.addEventListener("focus",()=>{if(board.open)MobCrownClips.sync();});
  board.addEventListener("close",()=>{
    activeBoardSpot=null;
    $("reviewed-clips").querySelectorAll("video").forEach(video=>video.pause());
  });
  function openBoard(button){
    const {spot}=crownPins.get(button);
    activeBoardSpot=spot;
    board.querySelector(".crown-location").textContent="3rd Lair"+(spot.rider?"":" · "+areas[spot.zone]);
    board.querySelector(".crown-kicker").textContent=spot.rider?"Rider crown":"Spot leaderboard";
    $("crown-title").textContent=spot.name;
    $("crown-upload").replaceChildren(MobCrownClips.form(spot),...(spot.rider&&window.MobRiderCrowns?[MobRiderCrowns.details(spot,{
      onMove:s=>{board.close();startPlacing(s.name,"",s);},onChanged:()=>loadRiders()})]:[]));
    showReviewed();
    // No focus on the crown first: closing the board would hand focus back and draw a ring and name (user, 2026-12-11).
    board.showModal();board.querySelector(".crown-body").scrollTop=0;
    MobCrownClips.sync();
  }
  // Crowns riders add are live on the shared crown board (crowns/rider-crowns.js) under 'third-lair-model'.
  const riderPark="third-lair-model", riderPlace="3rd Lair, Golden Valley, Minnesota";
  let placingRider=null;
  function addPin(spot){
    const pin=document.createElement("div"), tether=document.createElement("i"), button=document.createElement("button");
    pin.className="crown-pin";pin.hidden=true;
    tether.className="crown-tether";tether.setAttribute("aria-hidden","true");
    button.className="crown-target";button.type="button";button.dataset.name=spot.name;
    button.setAttribute("aria-haspopup","dialog");button.setAttribute("aria-label",spot.name+" leaderboard");
    button.onclick=event=>{if(event.detail===0)openBoard(button);};
    pin.append(tether,button);crownLayer.append(pin);
    crownPins.set(button,{spot,pin,tether,floorPoint:null});
    return button;
  }
  const buttonOf=id=>[...crownPins].find(([,entry])=>entry.spot.id===id)?.[0];
  let cachedRiders=null;
  function applyRiders(list){
    if(!Array.isArray(list))return;
    for(const [button,entry] of [...crownPins])if(entry.spot.rider){entry.pin.remove();crownPins.delete(button);}
    for(const crown of list)if(Array.isArray(crown.point))addPin(MobRiderCrowns.spotOf(crown,riderPlace));
    window.__lairPreview?.setSpots([...crownPins.values()].map(e=>e.spot));
    if(markers)invalidate();
    if(board.open&&activeBoardSpot?.rider){const again=buttonOf(activeBoardSpot.id);if(again)openBoard(again);else board.close();}
  }
  async function loadRiders(){
    if(!window.MobRiderCrowns)return;
    let list;
    try{list=await MobRiderCrowns.list(riderPark);}catch{return;}
    cachedRiders=list;
    applyRiders(list);
  }
  const initialRiders=(window.__lairRidersPromise
    ? window.__lairRidersPromise.then(list=>list||(window.MobRiderCrowns?MobRiderCrowns.list(riderPark).catch(()=>null):null))
    : (window.MobRiderCrowns?MobRiderCrowns.list(riderPark).catch(()=>null):Promise.resolve(null)))
    .then(list=>{
      if(!list)return null;
      cachedRiders=list;
      applyRiders(list);
      return list;
    });
  window.__lairPreview?.onCrownClick(s=>{const btn=buttonOf(s.id);if(btn)openBoard(btn);});
  window.__lairPreview?.onLabelClick(id=>selectArea(id));
  function placingNotice(text){
    notice(text);
    const cancel=document.createElement("button");
    cancel.type="button";cancel.textContent="Cancel";
    cancel.onclick=()=>{placingRider=null;canvas.style.cursor="";notice("");};
    $("status").append(" ",cancel);
  }
  function startPlacing(name,by,spot){
    if(measuring)setRuler(false);
    placingRider={name,by,spot};canvas.style.cursor="crosshair";
    placingNotice("Tap the spot for “"+name+"” on the map.");
  }
  async function placeRider(point){
    const {name,by,spot}=placingRider;placingRider=null;canvas.style.cursor="";
    notice((spot?"Moving “":"Placing “")+name+"”…");
    try{
      const id=spot?(await MobRiderCrowns.edit(spot,{point}),spot.id)
        :"board:"+(await MobRiderCrowns.place({park:riderPark,name,by,point})).id;
      notice("");
      await loadRiders();
      const button=buttonOf(id);if(button)openBoard(button);
    }catch(error){notice(error.message);}
  }
  function showAddForm(){
    activeBoardSpot=null;
    board.querySelector(".crown-location").textContent="3rd Lair";
    board.querySelector(".crown-kicker").textContent="New crown";
    $("crown-title").textContent="Add a crown";
    board.querySelector(".crown-record").hidden=true;
    $("crown-upload").replaceChildren(MobRiderCrowns.addForm((name,by)=>{board.close();startPlacing(name,by,null);}));
    $("reviewed-clips").replaceChildren();
    board.showModal();board.querySelector(".crown-body").scrollTop=0;
    board.querySelector("input")?.focus();
  }
  // + Add a crown, Upload a clip and Vote sit under the header from the start.
  const parkActions=window.MobRiderCrowns&&MobRiderCrowns.actions($("park-bar"),{buttonClass:"action",addClass:"action add",
    crowns:()=>[...crownPins.values()].map(({spot})=>({spot,name:spot.name,detail:spot.rider?spot.detail:areas[spot.zone]})),
    add:showAddForm,
    open:spot=>{const button=buttonOf(spot.id);if(button)openBoard(button);}});
  $("browse-crowns").onclick=()=>parkActions.pick(false);
  function layoutCrowns(){
    if(!markers)return;
    const show=crownsOn&&!measuring;
    crownLayer.hidden=!show;
    const empty=!crownPins.size;
    $("crowns").disabled=measuring||empty;
    $("crowns").title=empty?"No crowns at this park yet":"Show or hide spot crowns";
    pressed($("crowns"),!empty&&crownsOn);
    $("browse-crowns").hidden=empty||measuring;
    const visible=[], setup=matchedPlacement?"december":streetSetup;
    for(const {spot,pin,tether,floorPoint} of crownPins.values()){
      const inArea=zone==="all"||spot.rider||spot.zone===zone;
      const point=floorPoint&&matchedPlacement==="west-floor"?floorPoint:spot.point;
      const projection=show&&inArea&&(!spot.setup||spot.setup===setup)
        &&markers.project(point,camera,stage.clientWidth,stage.clientHeight);
      pin.hidden=!projection;
      if(!projection)continue;
      visible.push({point});
      const {x,y,side,depth,anchor}=projection;
      pin.style.transform=`translate(${x}px,${y}px)`;
      pin.style.zIndex=Math.round(100000/depth);
      pin.style.setProperty("--crown-pixels",side+"px");
      tether.hidden=!anchor;
      if(anchor){
        const dx=anchor[0]-x,dy=anchor[1]-y;
        tether.style.width=Math.max(0,Math.hypot(dx,dy)-side*.33)+"px";
        tether.style.transform=`translate(${dx}px,${dy}px) rotate(${Math.atan2(-dy,-dx)}rad)`;
      }
    }
    markers.place(visible);
  }
  $("crowns").onclick=()=>{
    crownsOn=!crownsOn;pressed($("crowns"),crownsOn);
    try { localStorage.setItem(crownPreference,crownsOn?"on":"off"); } catch {}
    window.__lairPreview?.setCrownsVisible(crownsOn);
    invalidate();
  };
  const imperial = metres => {
    const inches = Math.round(Math.abs(metres)*12/FT);
    return Math.floor(inches/12)+"′ "+(inches%12)+"″";
  };
  function videoTime(seconds) {
    const ticks=Math.round(seconds*100),whole=Math.floor(ticks/100);
    const fraction=ticks%100;
    return Math.floor(whole/60)+":"+String(whole%60).padStart(2,"0")+
           (fraction?"."+String(fraction).padStart(2,"0"):"");
  }
  function notice(message="",row) {
    const status=$("status");status.hidden=!message;status.textContent=message;
    if(message && Number.isFinite(row?.seconds)){
      const a=document.createElement("a"),s=row.seconds;
      a.textContent="Video · "+videoTime(s);
      a.href=sources[row.source][1]+"&t="+Math.floor(s)+"s";a.target="_blank";a.rel="noopener";
      status.append(" ",a);
      if(shots[row.cameraKey??s]){
        const match=document.createElement("button");
        match.type="button";match.textContent="Match camera angle";
        match.onclick=()=>matchCamera(row);status.append(" ",match);
      }
    }
    if(message && row?.referenceLink){
      status.append(" ");link(status,row.source);
    }
  }
  function link(parent,key) {
    const [title,url] = sources[key];
    const a=document.createElement("a");
    a.href=url; a.textContent=title; a.target="_blank"; a.rel="noopener";
    parent.append(a);
  }
  for (const key of Object.keys(sources)) link($("references"),key);
  $("sources").onclick=()=>$("evidence").showModal();
  $("open-dims").onclick=()=>$("measure-menu").showModal();
  document.querySelectorAll("dialog").forEach(d=>{
    d.querySelector("button").onclick=()=>d.close();
    d.addEventListener("click",e=>{if(e.target===d){const b=d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)d.close();}});
  });
  for(const [id,name] of Object.entries(areas)){
    const button=document.createElement("button");
    button.textContent=name;button.className="area";button.dataset.zone=id;button.onclick=()=>selectArea(id);
    $("areas").append(button);$("zone-select").add(new Option(name,id));
    if(id==="all")continue;
    const tag=document.createElement("button");
    tag.className="poi";tag.hidden=true;tag.textContent=name;tag.onclick=()=>selectArea(id);
    $("over").append(tag);labelButtons.set(id,tag);
  }
  // The riding areas keep their full, scale-accurate cutaway. Rider views
  // use ordinary perspective cameras and the same measured geometry.
  const rides = {
    drop: ["Street deck", "street", [39.45, 3.6, 20.02], [20.2, 1.2, 9.9], 51],
    line: ["West rail", "street", [13.25, 2.22, 9.8], [24, 1.05, 10.2], 47],
    step: ["Five stair", "street", [24.1, 1.32, 14.4], [28, 0.79, 17.0], 55],
    deep: ["Bowl deck", "bowl", [51.8, 4.02, 19.7], [47.45, 1.18, 10.35], 60],
    carve: ["Deep pocket", "bowl", [48.94, 1.35, 15.9], [46.95, 2.15, 11.7], 57],
    spine: ["Mini ramp lip", "mini", [33.84, 2.21, 26.35], [39.5, 0.37, 29.42], 51],
    ditchline: ["Ditch ledge", "ditch", [0.95, 1.28, 11.24], [2.29, 0.37, 5.36], 53],
    yardline: ["Outdoor roll-in", "yard", [-15.4, 4.25, 24], [-6.3, 1.43, 36.5], 58],
    floor: ["Street floor", "street", [12, 1.6, 16], [27, 1.1, 10], 60],
    waist: ["Bank return", "street", [22.3, 1.48, 14.92], [11.1, 1, 10.5], 52],
  };
  const choices=document.createElement("optgroup");
  choices.label="Rider views";
  for (const [key,[label]] of Object.entries(rides)){
    const button=document.createElement("button");
    button.className="area";button.dataset.ride=key;button.textContent=label;button.disabled=true;
    button.style.setProperty('--row',(-27*choices.children.length)+'px');
    button.onclick=()=>ride(key,true);pressed(button,false);
    $("ride-list").append(button);
    choices.append(new Option(label,"ride:"+key));
  }
  $("zone-select").append(choices);
  $("zone-select").onchange=e=>{
    const key=e.target.value;
    if(key.startsWith("ride:"))ride(key.slice(5),true);
    else selectArea(key);
  };
  function ride(key,link=false) {
    if(!Object.hasOwn(rides,key)||!map||!controls)return;
    const [,area,eye,target]=rides[key];
    plan=false;selectArea(area,true);
    activeShot=key;camera=videoCamera;controls.object=camera;
    camera.position.fromArray(eye);camera.up.set(0,1,0);camera.zoom=1;
    controls.target.fromArray(target);camera.lookAt(controls.target);
    controls.minDistance=.3;controls.maxDistance=65;
    controls.enableRotate=true;controls.minPolarAngle=.025;controls.maxPolarAngle=1.705;
    controls.mouseButtons.LEFT=0;controls.touches.ONE=0;
    controls.update();frameVideo();camera.updateMatrixWorld();
    for(const btn of $("ride-list").children)pressed(btn,btn.dataset.ride===key);
    for(const btn of $("areas").children)pressed(btn,false);
    $("zone-select").value="ride:"+key;
    if(link)history.replaceState(null,"","#ride="+key);
    invalidate();
  }

  function chooseDimension(row){
    if($("measure-menu").open)$("measure-menu").close();
    if(zone!==row.zone)selectArea(row.zone);
    custom=[];measuring=false;pressed($("ruler-button"),false);canvas.style.cursor="";
    selection=selection===row?null:row;
    if(selection?.detail){
      setView(false,selection);
    }else if(detailRow || (activeShot && selection && selection.kickerPlacement!==matchedPlacement && (selection.cameraKey??selection.seconds)!==activeShot) ||
             (selection && plan && Math.hypot(row.a[0]-row.b[0],row.a[2]-row.b[2])<.01)){
      setView(false);
    }
    notice(selection?row.note:"",selection);
    dimensions();invalidate();
  }

  function dimensions(){
    const shown = zone==="all"
      ? [rows.find(r=>r.label==="Euro gap step-up"),rows.find(r=>r.label==="Stair width"),rows.find(r=>r.label==="Deep-end depth"),rows.find(r=>r.zone==="mini"),rows.find(r=>r.label==="North pocket width")]
      : rows.filter(r=>r.zone===zone && (!r.setup||r.setup===(matchedPlacement?"december":streetSetup))
                     && (!r.kickerPlacement||r.kickerPlacement===(matchedPlacement??"euro-deck")));
    $("dimheading").textContent=zone==="all"?"Scale references":"Dimensions";
    for(const id of ["dimensions","mobile-dim-list"]){
      const list=$(id);list.replaceChildren();
      for(const row of shown){
        const btn=document.createElement("button");btn.className="dim";pressed(btn,selection===row);
        const name=document.createElement("span"),value=document.createElement("strong"),basis=document.createElement("small");
        name.textContent=row.label;value.textContent=row.dimension;basis.textContent=(zone==="all"?areas[row.zone]+" · ":"")+row.basis;
        btn.append(name,value,basis);
        btn.onclick=()=>chooseDimension(row);
        list.append(btn);
      }
    }
  }
  function selectArea(id,keepFrameLink=false){
    for(const btn of $("ride-list").children)pressed(btn,false);
    zone=id;selection=null;custom=[];measuring=false;canvas.style.cursor="";
    pressed($("ruler-button"),false);$("zone-select").value=id;
    $("tags").hidden=id!=="all";
    $("street-setups").hidden=id!=="street";
    for(const btn of $("areas").children)pressed(btn,btn.dataset.zone===id);
    for(const [key,obj] of groups)obj.visible=id==="all"||key===id;
    notice();dimensions();if(map)fit(null,keepFrameLink);
  }
  function showSetup(setup,placement=null){
    for(const feature of datedFeatures){
      const show=feature.userData.streetSetup===setup;
      feature.traverse(obj=>{obj.visible=show;});
      if(feature.userData.westFloorMatrix){
        // Both the stock mesh and this placement are in the GLB's Y-up metres.
        feature.matrixAutoUpdate=false;
        if(placement==="west-floor")feature.matrix.fromArray(feature.userData.westFloorMatrix);
        else feature.matrix.identity();
        feature.matrixWorldNeedsUpdate=true;
        feature.updateMatrixWorld(true);
      }
    }
    atmosphere?.setLayout(setup,placement);
    if(light)light.shadow.needsUpdate=true;
    invalidate();
  }
  function showMapSetup(){
    const setup=matchedPlacement?"december":streetSetup;
    $("street-setup").value=setup;
    showSetup(setup,matchedPlacement);
  }
  function leaveMatchedPlacement(){
    if(!matchedPlacement)return;
    matchedPlacement=null;
    if(selection?.setup && selection.setup!==streetSetup){selection=null;notice();}
    showMapSetup();dimensions();
  }
  $("street-setup").onchange=e=>{
    matchedPlacement=null;streetSetup=e.target.value;showMapSetup();
    const hiddenSelection=selection?.setup && selection.setup!==streetSetup;
    if(hiddenSelection)selection=null;
    if(hiddenSelection || activeShot!==null && !Object.hasOwn(rides,activeShot))fit();
    if(measuring||custom.length){setRuler(false);}
    notice(selection?.note||"",selection);dimensions();invalidate();
  };
  function surroundings(){
    const env=new T.Scene();env.background=new T.Color().setRGB(.47,.48,.48);
    const panels=[
      [[-5,6,-3],[8,.2,4],[3.1,2.95,2.7]],
      [[3,5,1],[2,.2,12],[2.3,2.45,2.55]],
      [[-7,1,3],[.1,3,9],[.16,.17,.16]],
      [[6,2,4],[.2,5,9],[1.2,1.20,1.16]]
    ];
    for(const [position,size,color] of panels){
      const panel=new T.Mesh(new T.BoxGeometry(...size),new T.MeshBasicMaterial({color:new T.Color().setRGB(...color)}));
      panel.position.set(...position);env.add(panel);
    }
    const gen=new T.PMREMGenerator(renderer);
    try {
      if (quality.isIOS) {
        // fromScene always renders a 256px cube. These four soft panels need
        // only a small reflection probe, with no persistent depth attachment.
        const cube=new T.WebGLCubeRenderTarget(64,{type:T.HalfFloatType});
        try {
          new T.CubeCamera(.1,60,cube).update(renderer,env);
          scene.environment=gen.fromCubemap(cube.texture).texture;
        } finally { cube.dispose(); }
      } else scene.environment=gen.fromScene(env,.035,.1,60).texture;
    } finally { gen.dispose(); }
    for(const p of env.children){p.geometry.dispose();p.material.dispose();}
    sky=new T.HemisphereLight(0xf1f1ef,0xb0a38d,.76);scene.add(sky);
    light=new T.DirectionalLight(0xfff1dc,2.15);light.castShadow=quality?quality.shadows:true;
    // Geometry, light and setup changes already mark the shadow dirty. Crown spins share its depth.
    light.shadow.autoUpdate=false;
    const shadowSize=quality?quality.shadowMapSize:2048;
    light.shadow.mapSize.set(shadowSize,shadowSize);
    light.shadow.bias=-.000075;light.shadow.normalBias=.006;
    scene.add(light,light.target);
    bounce=new T.DirectionalLight(0xdbe5ec,.45);bounce.position.set(16,22,17);scene.add(bounce);
    ground=new T.Mesh(new T.BoxGeometry(1500,.02,1500),new T.MeshStandardMaterial({color:0xbebcb4,roughness:1,metalness:0}));
    ground.position.y=-.342;ground.receiveShadow=true;scene.add(ground);
  }
  function modelVertices(){
    if(zone==="all")return [...vertexLists.values()];
    return [vertexLists.get(zone)];
  }
  function modelMeshes(){
    const meshes=zone==="all"?[...meshLists.values()].flat():meshLists.get(zone);
    return meshes.filter(mesh=>mesh.visible);
  }
  function fit(detail=null,keepFrameLink=false){
    if (!light || !vertexLists.size) return;
    const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;
    detailRow=detail;
    if(activeShot!==null){
      if(Object.hasOwn(rides,activeShot)){
        for(const btn of $("ride-list").children)pressed(btn,false);
        for(const btn of $("areas").children)pressed(btn,btn.dataset.zone===zone);
        $("zone-select").value=zone;
        controls.minDistance=0;controls.maxDistance=Infinity;
      }
      if(!keepFrameLink && (location.hash==="#frame="+activeShot||location.hash==="#ride="+activeShot))history.replaceState(null,"",location.href.split("#")[0]);
      leaveMatchedPlacement();
      activeShot=null;camera=mapCamera;controls.object=camera;
      pressed($("orbit"),!plan);pressed($("plan"),plan);
      $("gestures").textContent=plan?"Drag to pan · Scroll to zoom":"Drag to orbit · Shift-drag to pan · Scroll to zoom";
      $("bar").parentElement.removeAttribute("title");
    }
    const aspect=w/h;
    const allDirection = aspect<.8?vec(-1.15,1.12,.80):vec(-.47,.91,1);
    const detailDirections={"west-wall":[1,.37,.58],"west-ramps":aspect<.8?[1,.82,1.3]:[1,.46,.26],"ditch-edge":[1,.78,-1.15],shop:[-.68,.74,-1],hip:[.85,.7,-1]};
    const dir = plan?vec(0,1,0):detail?vec(...(detailDirections[detail.detail]||[.91,.75,1])):zone==="all"?allDirection:zone==="yard"?vec(.55,.84,1):vec(.46,.71,1);
    dir.normalize();
    camera.up.set(0,plan?0:1,plan?-1:0);
    camera.position.copy(dir).multiplyScalar(140);
    camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const right=vec(1,0,0).applyQuaternion(camera.quaternion),up=vec(0,1,0).applyQuaternion(camera.quaternion);
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity,d0=Infinity,d1=-Infinity;
    let vertices;
    if(detail?.framePoints){
      vertices=[detail.framePoints.flat().map(v=>v*FT)];
    }else if(detail){
      const nearby=rows.filter(r=>r.detail===detail.detail && (r.detail!=="euro"||["Euro gap step-up","Euro gap opening width","Pole jam length"].includes(r.label)));
      if(detail.detail==="west-ramps")nearby.push(rows.find(r=>r.label==="Southwest hip rise"));
      vertices=[[...nearby,detail].flatMap(r=>[...r.a,...r.b]).map(v=>v*FT)];
    }else{
      vertices=modelVertices();
    }
    for(const points of vertices){
      for(let j=0;j<points.length;j+=3){
        const x=points[j],y=points[j+1],z=points[j+2];
        const u=x*right.x+y*right.y+z*right.z,v=x*up.x+y*up.y+z*up.z,d=x*dir.x+y*dir.y+z*dir.z;
        x0=Math.min(x0,u);x1=Math.max(x1,u);y0=Math.min(y0,v);y1=Math.max(y1,v);d0=Math.min(d0,d);d1=Math.max(d1,d);
      }
    }
    const center=right.clone().multiplyScalar((x0+x1)/2).addScaledVector(up,(y0+y1)/2).addScaledVector(dir,(d0+d1)/2);
    const padding=["west-wall","west-ramps"].includes(detail?.detail)?1.23:1.72;
    const vh=detail?Math.max((x1-x0)/aspect,y1-y0,2.05)*padding:Math.max((x1-x0)/aspect,y1-y0)*1.19;
    camera.left=-vh*aspect/2;camera.right=-camera.left;camera.top=vh/2;camera.bottom=-camera.top;camera.zoom=1;
    camera.position.copy(center).addScaledVector(dir,140);controls.target.copy(center);controls.enableRotate=!plan;
    controls.minPolarAngle=plan?0:.035;controls.maxPolarAngle=plan?0:Math.PI*.486;
    camera.updateProjectionMatrix();controls.update();camera.updateMatrixWorld();
    const span=Math.max(8,x1-x0,y1-y0,d1-d0)*.76;
    light.position.copy(center).add(vec(-24.84,54,-37.26));light.target.position.copy(center);
    Object.assign(light.shadow.camera,{left:-span,right:span,bottom:-span,top:span,near:.1,far:175});
    light.shadow.camera.updateProjectionMatrix();light.shadow.needsUpdate=true;
    invalidate();
  }
  function setView(isPlan,detail=null){
    plan=isPlan;pressed($("plan"),plan);pressed($("orbit"),!plan);
    $("gestures").textContent=plan?"Drag to pan · Scroll to zoom":"Drag to orbit · Shift-drag to pan · Scroll to zoom";
    if(controls){controls.mouseButtons.LEFT=plan?2:0;controls.touches.ONE=plan?1:0;fit(detail);}
  }
  function frameVideo(){
    if(Object.hasOwn(rides,activeShot)){
      camera.aspect=stage.clientWidth/stage.clientHeight;
      camera.fov=rides[activeShot][4]+Math.max(0,Math.min(20,(1.45-camera.aspect)*21));
      camera.updateProjectionMatrix();
      return;
    }
    const [width,height]=shots[activeShot].imageSize??imageSize;
    const aspect=stage.clientWidth/stage.clientHeight;
    const halfHeight=Math.max(height/2,width/(2*aspect));
    camera.aspect=aspect;camera.fov=2*Math.atan(halfHeight/shots[activeShot].focalPx)*180/Math.PI;
    camera.updateProjectionMatrix();
  }
  function matchCamera(row){
    const key=row.cameraKey??row.seconds,pose=shots[key];if(!pose||!map)return;
    detailRow=null;activeShot=key;plan=false;
    camera=videoCamera;controls.object=camera;camera.zoom=1;frameVideo();
    camera.position.copy(world(pose.centerFeet));camera.up.set(...pose.worldToCamera[1]).negate();
    const forward=vec(...pose.worldToCamera[2]).normalize();
    const middle=world(row.a).lerp(world(row.b),.5);
    const distance=Math.max(.6,middle.sub(camera.position).dot(forward));
    controls.target.copy(camera.position).addScaledVector(forward,distance);
    controls.enableRotate=true;controls.minPolarAngle=.025;controls.maxPolarAngle=Math.PI*.486;
    controls.mouseButtons.LEFT=0;controls.touches.ONE=0;
    camera.lookAt(controls.target);controls.update();camera.updateMatrixWorld();
    matchedPlacement=pose.kickerPlacement??null;showMapSetup();dimensions();
    pressed($("plan"),false);pressed($("orbit"),false);
    $("gestures").textContent="Model view · Drag to orbit";
    $("bar").parentElement.title="Scale at the distance of the selected feature";
    invalidate();
  }
  let pendingFrame=location.hash.startsWith("#frame=")?location.hash.slice(7):null;
  function exploreFrame(id){
    const pose=shots[id];
    if(!id?.startsWith("street-")||!pose)return;
    pendingFrame=id;
    if(!map||!controls||!meshLists.has("street"))return;
    pendingFrame=null;
    selectArea("street",true);showSetup("december",pose.kickerPlacement);
    // Use the surface under the lens center as the initial orbit pivot.
    const forward=vec(...pose.worldToCamera[2]).normalize(),eye=world(pose.centerFeet);
    ray.set(eye,forward);
    const hit=ray.intersectObjects(modelMeshes(),false)[0];
    const target=eye.clone().addScaledVector(forward,hit?.distance||8).multiplyScalar(1/FT).toArray();
    matchCamera({cameraKey:id,a:target,b:target});
    canvas.focus({preventScroll:true});
  }
  document.addEventListener("street-camera",e=>exploreFrame(e.detail));
  window.addEventListener("hashchange",()=>{
    if(location.hash.startsWith("#frame="))exploreFrame(location.hash.slice(7));
    else if(location.hash.startsWith("#ride="))ride(location.hash.slice(6));
    else if(matchedPlacement||Object.hasOwn(rides,activeShot))fit();
  });
  document.addEventListener("street-finish",e=>{textured=e.detail;if(map)showFinish();});
  function visibleHeight(){
    if(camera.isOrthographicCamera)return (camera.top-camera.bottom)/camera.zoom;
    return 2*camera.position.distanceTo(controls.target)*Math.tan(camera.getEffectiveFOV()*Math.PI/360);
  }
  $("orbit").onclick=()=>setView(false);$("plan").onclick=()=>setView(true);
  $("tags").onclick=()=>{labels=!labels;pressed($("tags"),labels);window.__lairPreview?.setLabelsVisible(labels);invalidate();};
  function showFinish(){
    for(const [mesh,pair] of finishes){
      const surface=pair.textured;
      mesh.material=textured?surface:pair.plain;
    }
    pressed($("textures"),textured);
    invalidate();
  }
  $("textures").onclick=()=>{
    textured=!textured;
    try { localStorage.setItem(texturePreference,textured?"on":"off"); } catch {}
    showFinish();
  };
  // The corner button fills the screen with the map (the browser's fullscreen where it allows one, such as
  // desktop and Android; iPhone gets the map filling the window instead).
  function setFull(on){
    document.body.classList.toggle("map-full",on);pressed($("fit-view"),on);
    $("fit-view").setAttribute("aria-label",on?"Exit fullscreen":"Fullscreen");
    const root=document.documentElement;
    if(on&&!document.fullscreenElement&&root.requestFullscreen)root.requestFullscreen().catch(()=>{});
    if(!on&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  }
  $("fit-view").onclick=()=>setFull(!document.body.classList.contains("map-full"));
  document.addEventListener("fullscreenchange",()=>{if(!document.fullscreenElement&&document.body.classList.contains("map-full"))setFull(false);});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&document.body.classList.contains("map-full")&&!document.querySelector("dialog[open]"))setFull(false);});
  function zoom(factor){
    if(!camera)return;
    camera.zoom=Math.max(.45,Math.min(32,camera.zoom*factor));camera.updateProjectionMatrix();invalidate();
  }
  $("in").onclick=()=>zoom(1.33);$("out").onclick=()=>zoom(1/1.33);
  function setRuler(active){
    measuring=active;selection=null;custom=[];pressed($("ruler-button"),active);
    canvas.style.cursor=active?"crosshair":"";
    notice(active?"Choose the first point on a riding surface.":"");dimensions();invalidate();
  }
  $("ruler-button").onclick=()=>setRuler(!measuring);
  function hit(event){
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera({x:2*(event.clientX-r.left)/r.width-1,y:1-2*(event.clientY-r.top)/r.height},camera);
    return ray.intersectObjects(modelMeshes(),false)[0];
  }
  function crownAt(e){
    if(!e.target.closest(".crown-target"))return null;
    let nearest=null, distance=Infinity;
    for(const button of document.elementsFromPoint(e.clientX,e.clientY)){
      if(!crownPins.has(button))continue;
      const r=button.getBoundingClientRect(), d=Math.hypot(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2);
      if(d<distance){distance=d;nearest=button;}
    }
    return nearest;
  }
  function hoverCrown(button){
    if(hoveredPin===button)return;
    hoveredPin?.classList.remove("crown-hovered");hoveredPin=button;button?.classList.add("crown-hovered");
  }
  mapSurface.addEventListener("pointerdown",e=>{
    hoverCrown(null);
    if(e.isPrimary){pressedPin=crownAt(e);pointerDown=[e.clientX,e.clientY];dragMax=0;}else moved=true;
  });
  mapSurface.addEventListener("pointermove",e=>{
    if(pointerDown)dragMax=Math.max(dragMax,Math.hypot(e.clientX-pointerDown[0],e.clientY-pointerDown[1]));
    else if(e.pointerType!=="touch")hoverCrown(crownAt(e));
  });
  mapSurface.addEventListener("pointerleave",()=>hoverCrown(null));
  mapSurface.addEventListener("pointercancel",()=>{pointerDown=null;pressedPin=null;moved=false;});
  mapSurface.addEventListener("pointerup",e=>{
    if(!e.isPrimary)return;
    const click=pointerDown&&dragMax<5&&!moved&&e.button===0;
    const button=pressedPin;pressedPin=null;pointerDown=null;moved=false;
    if(!click||!map)return;
    if(placingRider){
      const found=hit(e);
      if(found)placeRider(found.point.toArray());
      else placingNotice("Tap a riding surface for “"+placingRider.name+"”.");
      return;
    }
    if(button&&!crownLayer.hidden&&!button.parentElement.hidden){openBoard(button);return;}
    if(!measuring)return;
    const found=hit(e);if(!found)return;
    if(custom.length===2)custom=[];
    custom.push(found.point.clone());
    if(custom.length===1)notice("Choose the second point.");
    else{
      const delta=custom[1].clone().sub(custom[0]);
      notice("Direct "+imperial(delta.length())+"   ·   Horizontal "+imperial(Math.hypot(delta.x,delta.z))+"   ·   Rise "+(delta.y<-.001?"−":"")+imperial(delta.y));
    }
    invalidate();
  });
  canvas.addEventListener("keydown",e=>{
    if(!map)return;
    if(e.key==="Escape"){setRuler(false);return;}
    if(e.key==="+"||e.key==="=")zoom(1.25);
    else if(e.key==="-")zoom(.8);
    else if(e.key==="Home")fit();
    else if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
      const step=visibleHeight()*.065;
      const dx=e.key==="ArrowLeft"?-1:e.key==="ArrowRight"?1:0;
      const dy=e.key==="ArrowDown"?-1:e.key==="ArrowUp"?1:0;
      const shift=vec(dx*step,dy*step,0).applyQuaternion(camera.quaternion);
      camera.position.add(shift);controls.target.add(shift);controls.update();invalidate();
    }else return;
    e.preventDefault();
  });
  const svg=$("overlay-lines");
  function svgNode(kind,attrs){
    const el=document.createElementNS("http://www.w3.org/2000/svg",kind);
    for(const [key,val] of Object.entries(attrs))el.setAttribute(key,val);svg.append(el);
  }
  function project(v){
    const p=v.clone().project(camera);
    return {x:(p.x+1)*stage.clientWidth/2,y:(1-p.y)*stage.clientHeight/2};
  }
  function overlays(){
    const w=stage.clientWidth,h=stage.clientHeight;
    svg.replaceChildren();
    for(const [id,el] of labelButtons){
      const a=project(world(anchors[id]));
      el.hidden=!(labels&&zone==="all"&&!measuring&&a.x>0&&a.y>20&&a.x<w&&a.y<h-20);
      if(el.hidden)continue;
      const [dx,dy]=offsets[id],f=w<540?.61:1;
      const x=Math.max(el.offsetWidth/2+4,Math.min(w-el.offsetWidth/2-4,a.x+dx*f));
      const y=Math.max(58,Math.min(h-45,a.y+dy*f));
      el.style.left=x+"px";el.style.top=y+"px";
      svgNode("line",{x1:x,y1:y,x2:a.x,y2:a.y,class:"leader"});
      svgNode("circle",{cx:a.x,cy:a.y,r:2.7,class:"pin"});
    }
    const pts=selection?[world(selection.a),world(selection.b)]:custom;
    $("readout").hidden=pts.length!==2;
    const dots=pts.map(project);
    if(dots.length===2){
      const [a,b]=dots;
      if(selection?.path){
        const points=selection.path.map(p=>project(world(p))).map(p=>p.x+","+p.y).join(" ");
        for(const cl of ["ruleroutline","rulerline"])svgNode("polyline",{points,fill:"none",class:cl});
      }else{
        for(const cl of ["ruleroutline","rulerline"])svgNode("line",{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:cl});
      }
      const label=$("readout");
      label.textContent=selection?selection.dimension:imperial(pts[0].distanceTo(pts[1]));
      label.style.left=Math.min(w-39,Math.max(39,(a.x+b.x)/2))+"px";
      label.style.top=Math.min(h-26,Math.max(52,(a.y+b.y)/2-16))+"px";
    }
    for(const p of dots)svgNode("circle",{cx:p.x,cy:p.y,r:4,class:"rulerdot"});
    const feetPerPixel=visibleHeight()/(h*FT);
    const span=[.25,.5,1,2,5,10,20,50,100,200].filter(s=>s/feetPerPixel<=93).pop()||.25;
    $("bar").style.width=span/feetPerPixel+"px";$("scale-text").textContent=span>=1?span+" ft":Math.round(span*12)+" in";
  }
  function invalidate(){
    viewDirty=true;scheduleFrame();
  }
  function scheduleFrame(){
    clearTimeout(spinTimer);
    if(!ready||frame||document.hidden||renderer.getContext().isContextLost())return;
    frame=requestAnimationFrame(draw);
  }
  function present(active,dirty=true){
    atmosphere?.prepare(active,zone,plan);
    if(lens)lens.render(active,dirty,zone!=='yard',false);
    else renderer.render(scene,active);
  }
  function draw(now){
    frame=0;
    const active=camera,refresh=viewDirty;
    if(viewDirty){
      viewDirty=false;active.updateMatrixWorld();
      overlays();
      layoutCrowns();
    }
    const spinning=markers?.spin(now,(quality?quality.spinCrowns:true)&&!reducedMotion.matches&&!document.querySelector("dialog[open]"));
    governor?.beginFrame();
    present(active,refresh);
    markers?.render(renderer,active);
    governor?.endFrame(refresh);
    if(spinning)spinTimer=setTimeout(scheduleFrame,Math.max(0,1000/24-(performance.now()-now)));
  }
  document.addEventListener("visibilitychange",invalidate);
  document.addEventListener("close",invalidate,true);
  reducedMotion.addEventListener("change",invalidate);
  async function readModel(mobile = false) {
    const response=await fetch(mobile ? "terrain-mobile.glb.gz" : "terrain.glb.gz?v=fast1");
    if(!response.ok)throw Error("The terrain is unavailable.");
    return ParkLight.readBinary(response);
  }
  // Avoid pinning a second copy of the GLB for the rarely used download.
  $("download").onclick=async()=>{
    $("download").disabled=true;
    try {
      const url=URL.createObjectURL(new Blob([await readModel()],{type:"model/gltf-binary"}));
      const a=document.createElement("a");a.href=url;a.download=modelName;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch {
      notice("The model couldn’t be downloaded. Try again.");
    } finally { $("download").disabled=false; }
  };
  function resize(){
    renderer.setSize(stage.clientWidth,stage.clientHeight,false);
    if(activeShot!==null){frameVideo();invalidate();}
    else if(map)fit(detailRow);
  }
  async function loadFinishes(gltf){
    const name="KHR_materials_variants",parser=gltf.parser;
    const plainIndex=parser.json.extensions[name].variants.findIndex(v=>v.name==="Plain");
    const plainByName=new Map();
    for(const {primitives} of parser.json.meshes){
      for(const primitive of primitives){
        const target=primitive.extensions?.[name]?.mappings.find(m=>m.variants.includes(plainIndex));
        if(target)plainByName.set(parser.json.materials[primitive.material].name,target.material);
      }
    }
    const materials=[];
    function register(mesh){
      if(!mesh.isMesh)return;
      const material=plainByName.get(mesh.material.name);
      if(material===undefined)return;
      materials.push(parser.getDependency("material",material).then(plain=>{
        plain.envMapIntensity=mesh.material.envMapIntensity;
        finishes.set(mesh,{textured:mesh.material,plain});
      }));
    }
    map.traverse(register);
    await Promise.all(materials);
    $("textures").disabled=!finishes.size;
    showFinish();
  }
  function cacheGeometry(){
    map.updateMatrixWorld(true);
    for(const group of map.children){
      const id=group.userData.area;
      if(!id||!areas[id])continue;
      groups.set(id,group);
      const list=[];let count=0;
      group.traverse(mesh=>{
        if(!mesh.isMesh)return;
        mesh.castShadow=mesh.receiveShadow=true;list.push(mesh);
        count+=mesh.geometry.getAttribute("position").count;
        const aniso=Math.min(Math.min(8,quality?.anisotropy||8),renderer.capabilities.getMaxAnisotropy());
        for(const mat of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
          for(const tx of [mat.map,mat.normalMap,mat.roughnessMap])if(tx)tx.anisotropy=aniso;
          mat.envMapIntensity=.55;
        }
      });
      const joined=new Float32Array(count*3),v=vec(0,0,0);
      let offset=0;
      for(const mesh of list){
        const attr=mesh.geometry.getAttribute("position");
        for(let i=0;i<attr.count;i++){
          v.fromBufferAttribute(attr,i).applyMatrix4(mesh.matrixWorld).toArray(joined,offset);
          offset+=3;
        }
      }
      vertexLists.set(id,joined);meshLists.set(id,list);
    }
  }
  // The mobile GLB has the same meshopt streams with 768² textures. Bound
  // decodes on smaller devices too. Use the parser's texture loader
  // so shared sources, samplers, color spaces and flipY stay under glTF control.
  function sizedTextures(parser) {
    const loader = new T.TextureLoader();
    let pending = Promise.resolve();
    parser.textureLoader = {
      load(url, onLoad, progress, onError) {
        pending = pending.then(async () => {
          const texture = await loader.loadAsync(url, progress);
          const source = texture.image;
          if (await ParkQuality.capTexture(texture, quality.lairMaxGlbTex)) {
            source.removeAttribute("src");
          }
          return texture;
        }).then(onLoad, onError);
      },
    };
    return { name: "LairSizedTextures" };
  }
  async function loadTerrain() {
    const loader = new T.GLTFLoader().setMeshoptDecoder(T.MeshoptDecoder);
    if (quality.lairMaxGlbTex < 1536 && window.ParkQuality?.capTexture) loader.register(sizedTextures);
    const gltf = await loader.parseAsync(await readModel(quality.lairMaxGlbTex <= 768), "");
    map=gltf.scene;scene.add(map);
    const street=map.children.find(group=>group.userData.area==="street");
    const contest=gltf.scenes.find(group=>group.userData.streetSetup==="august");
    const contestStreet=contest?.children.find(group=>group.userData.area==="street");
    for(const feature of [...(contestStreet?.children||[])]){
      if(feature.userData.streetSetup==="august")street.add(feature);
    }
    datedFeatures.push(...street.children.filter(feature=>feature.userData.streetSetup));
    showSetup(streetSetup);
    for(const child of [...map.children])if(child.isLight||child.isCamera)child.removeFromParent();
    await yieldMain();
    cacheGeometry();
    await yieldMain();
    await loadFinishes(gltf);
    $("download").disabled=false;
  }
  async function start(){
    const bowlPlan=location.hash==="#indoor-bowl";
    selectArea(bowlPlan?"bowl":"all");
    await window.__lairPreview?.before3D?.();
    const preQuality=window.ParkQuality
      ? ParkQuality.detect({ parkId: location.pathname })
      : { rank: 0, antialias: true, powerPreference: 'default', pixelRatio: Math.min(devicePixelRatio || 1, 1.5),
          anisotropy: 2, maxTex: 512, maxAtlas: 1024, mobileAssets: true, fullFinishes: false,
          shadowMapSize: 512, shadows: false, ktxWorkers: 1, maxKtx: 512, lairMaxGlbTex: 512 };
    renderer=new T.WebGLRenderer({canvas,antialias:preQuality.antialias,alpha:false,powerPreference:preQuality.powerPreference});
    quality=window.ParkQuality
      ? ParkQuality.detect({ parkId: location.pathname, gl: renderer.getContext() })
      : preQuality;
    window.ParkDiag?.attach({ renderer, park: 'third-lair', quality });
    renderer.setPixelRatio(quality.pixelRatio);
    renderer.outputColorSpace=T.SRGBColorSpace;
    renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1;
    renderer.shadowMap.enabled=quality.shadows;renderer.shadowMap.type=T.PCFSoftShadowMap;
    const loadLighting=()=>WorkshopLight.load(T, quality).catch(error=>{console.warn(error);return null;});
    const lighting=!quality.isIOS && loadLighting();
    scene=new T.Scene();scene.background=new T.Color(0xe4e3db);
    if (!quality.isIOS) surroundings();
    lens=quality.postProcess ? ParkLens.create(T,renderer,scene) : null;
    governor=window.ParkQuality?.createGovernor({
      renderer,
      profile: quality,
      onResize() {
        if (!renderer || !stage.clientWidth || !stage.clientHeight) return;
        renderer.setSize(stage.clientWidth, stage.clientHeight, false);
        invalidate();
      },
      onDropPostProcess() {
        lens?.reset();
        lens = null;
        invalidate();
      },
    }) || null;
    const yard=SkateYard.create(T,scene,renderer,invalidate,quality);
    mapCamera=new T.OrthographicCamera(-1,1,1,-1,.08,420);
    videoCamera=new T.PerspectiveCamera(45,1,.025,420);camera=mapCamera;
    controls=new T.OrbitControls(camera,mapSurface);controls.enableDamping=false;controls.screenSpacePanning=true;
    controls.minZoom=.45;controls.maxZoom=32;controls.zoomSpeed=1.17;
    controls.addEventListener("change",invalidate);
    await loadTerrain();
    if (quality.isIOS) surroundings();
    const atlas=await (lighting || loadLighting());
    if(atlas){
      try { atmosphere=WorkshopLight.install(T,scene,renderer,map,light,sky,bounce,ground,atlas,yard); }
      catch (error) { console.warn("Using standard lighting",error); }
    }
    atmosphere?.setLayout(streetSetup,matchedPlacement);
    markers=HeritageMarkers.create(T,scene,invalidate);buildCrownPins();
    if(cachedRiders)applyRiders(cachedRiders);
    resize();new ResizeObserver(resize).observe(stage);
    // Preview labels can change the selection while the model is decoding.
    if(zone!=="all")selectArea(zone);
    setView(bowlPlan);
    const focus={"#euro-gap":"Euro gap step-up","#shop-ledge":"Shop ledge length","#contest-hubba":"Contest hubba grind length","#ditch-ledge":"Ditch grind edge length","#west-ramps":"Tall west quarter rise","#west-wall":"Full quarter width"};
    if(location.hash==="#street-2026")selectArea("street");
    for(const btn of $("ride-list").children)btn.disabled=false;
    if(pendingFrame)exploreFrame(pendingFrame);
    if(location.hash.startsWith("#ride="))ride(location.hash.slice(6));
    else if($("zone-select").value.startsWith("ride:"))ride($("zone-select").value.slice(5));
    if(focus[location.hash])chooseDimension(rows.find(r=>r.label===focus[location.hash]));
    if (quality.rank < 3) await ParkLight.warmup(T,renderer,scene,camera,quality,atlas);
    ready=true;
    viewDirty=false;camera.updateMatrixWorld();overlays();layoutCrowns();present(camera,true);markers?.render(renderer,camera);
    window.__lairPreview?.dismiss();
    $("loading").hidden=true;
    window.__parkPerf=window.__parkPerf||{};
    window.__parkPerf.first3d=window.__parkPerf.fullReady=Math.round(performance.now());
    canvas.addEventListener("webglcontextlost",event=>{
      event.preventDefault();
      lens?.reset();
      clearTimeout(spinTimer);
      markers?.spin(0,false);
      notice("Restoring graphics…");
    });
    canvas.addEventListener("webglcontextrestored",()=>{
      notice("");
      invalidate();
    });
  }
  start().catch(err=>{
    window.__lairPreview?.dismiss();
    document.documentElement.dataset.streetMap="unavailable";
    document.dispatchEvent(new Event("street-map-unavailable"));
    console.error(err);
    const loading=$("loading");loading.classList.add("error");loading.replaceChildren();
    const msg=document.createElement("p");msg.textContent="The 3D viewer needs WebGL. Try enabling hardware acceleration or reloading this page.";
    const img=document.createElement("img");
    img.alt="An overview of the riding areas";
    img.src="overview.webp";
    loading.append(img,msg);
  });
})();
