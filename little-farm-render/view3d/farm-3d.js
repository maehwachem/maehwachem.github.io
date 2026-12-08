/* Three.js r160 scenery. The original game remains the sole owner of play and save state. */
(() => {
  'use strict';
  if(typeof THREE==='undefined'||typeof S==='undefined'){
    const button=document.getElementById('viewModeBtn');if(button)button.hidden=true;return;
  }
  const T=THREE, app=document.getElementById('app');
  // A CPU painter keeps the same models and controls available on computers without WebGL.
  class SoftRenderer{
    constructor(){
      this.domElement=document.createElement('canvas');this.ctx=this.domElement.getContext('2d');
      this.shadowMap={enabled:false,type:0};this.ratio=1;this.soft=true;
      this.a=new T.Vector3();this.b=new T.Vector3();this.c=new T.Vector3();
      this.ab=new T.Vector3();this.ac=new T.Vector3();this.normal=new T.Vector3();
      this.meshCenter=new T.Vector3();this.viewCenter=new T.Vector3();
      this.light=new T.Vector3(-8,16,10).normalize();this.color=new T.Color();
    }
    setPixelRatio(r){this.ratio=Math.min(r,1);}
    setSize(w,h){this.width=w;this.height=h;this.domElement.width=Math.round(w*this.ratio);this.domElement.height=Math.round(h*this.ratio);}
    render(scene,camera){
      const ctx=this.ctx,W=this.width,H=this.height;if(!W||!H)return;
      ctx.setTransform(this.ratio,0,0,this.ratio,0,0);ctx.globalAlpha=1;
      ctx.fillStyle='#'+scene.background.getHexString();ctx.fillRect(0,0,W,H);
      const earth=ctx.createLinearGradient(0,0,0,H);earth.addColorStop(0,'#b1b994');earth.addColorStop(1,'#94a36c');
      ctx.fillStyle=scene.userData.indoor?'#e7ddca':earth;ctx.fillRect(0,0,W,H);
      scene.updateMatrixWorld(true);camera.updateMatrixWorld();
      const faces=[],project=v=>v.project(camera);
      const walk=obj=>{
        if(!obj.visible)return;
        if(obj.userData.groundShadow){
          const [rx,rz]=obj.userData.groundShadow,origin=new T.Vector3();obj.getWorldPosition(origin);
          ctx.beginPath();
          for(let k=0;k<24;k++){
            const t=k/24*Math.PI*2,p=project(new T.Vector3(origin.x+Math.cos(t)*rx+.22,.01,origin.z+Math.sin(t)*rz-.12));
            const x=(p.x+1)*W/2,y=(1-p.y)*H/2;k?ctx.lineTo(x,y):ctx.moveTo(x,y);
          }
          ctx.closePath();ctx.fillStyle='rgba(47,65,35,.12)';ctx.fill();
        }
        if(obj.isMesh&&!(obj.scale.x>80&&obj.scale.z>80)){
          // The expanded landscape is mostly outside the camera. Reject whole
          // meshes before transforming thousands of individual triangles.
          if(!obj.geometry.boundingSphere)obj.geometry.computeBoundingSphere();
          const sphere=obj.geometry.boundingSphere,matrix=obj.matrixWorld.elements;
          this.meshCenter.copy(sphere.center).applyMatrix4(obj.matrixWorld);
          this.viewCenter.copy(this.meshCenter).applyMatrix4(camera.matrixWorldInverse);
          const radius=sphere.radius*Math.max(Math.hypot(matrix[0],matrix[1],matrix[2]),Math.hypot(matrix[4],matrix[5],matrix[6]),Math.hypot(matrix[8],matrix[9],matrix[10]));
          const distance=-this.viewCenter.z,projection=camera.projectionMatrix.elements;
          project(this.meshCenter);
          const rx=radius*Math.abs(projection[0])/Math.max(.01,distance-radius),ry=radius*Math.abs(projection[5])/Math.max(.01,distance-radius);
          if(distance+radius<camera.near||distance-radius>camera.far||this.meshCenter.x+rx< -1||this.meshCenter.x-rx>1||this.meshCenter.y+ry< -1||this.meshCenter.y-ry>1){obj.children.forEach(walk);return;}
          const pos=obj.geometry.attributes.position,ix=obj.geometry.index,material=Array.isArray(obj.material)?obj.material[0]:obj.material;
          if(material.visible===false)return;
          const count=ix?ix.count:pos.count;
          for(let i=0;i<count;i+=3){
            const ids=ix?[ix.getX(i),ix.getX(i+1),ix.getX(i+2)]:[i,i+1,i+2];
            this.a.fromBufferAttribute(pos,ids[0]).applyMatrix4(obj.matrixWorld);
            this.b.fromBufferAttribute(pos,ids[1]).applyMatrix4(obj.matrixWorld);
            this.c.fromBufferAttribute(pos,ids[2]).applyMatrix4(obj.matrixWorld);
            this.ab.subVectors(this.b,this.a);this.ac.subVectors(this.c,this.a);this.normal.crossVectors(this.ab,this.ac).normalize();
            const light=.69+Math.max(0,this.normal.dot(this.light))*.3+Math.max(0,this.normal.y)*.08;
            project(this.a);project(this.b);project(this.c);
            if([this.a,this.b,this.c].some(v=>!Number.isFinite(v.x)||v.z< -1||v.z>1))continue;
            const ax=(this.a.x+1)*W/2,ay=(1-this.a.y)*H/2,bx=(this.b.x+1)*W/2,by=(1-this.b.y)*H/2,cx=(this.c.x+1)*W/2,cy=(1-this.c.y)*H/2;
            if(material.side!==T.DoubleSide&&(bx-ax)*(cy-ay)-(by-ay)*(cx-ax)>=0)continue;
            if(Math.max(ax,bx,cx)<0||Math.min(ax,bx,cx)>W||Math.max(ay,by,cy)<0||Math.min(ay,by,cy)>H)continue;
            this.color.copy(material.color).multiplyScalar(light);
            const base=this.color.getHexString();
            faces.push({xy:[ax,ay,bx,by,cx,cy],z:[this.a.z,this.b.z,this.c.z],depth:(this.a.z+this.b.z+this.c.z)/3,color:'#'+base,alpha:material.opacity??1});
          }
        }
        obj.children.forEach(walk);
      };
      scene.children.forEach(walk);
      // Per-pixel depth prevents long roof, water and wall triangles from painting
      // over nearer geometry when WebGL is unavailable.
      const image=ctx.getImageData(0,0,this.domElement.width,this.domElement.height);
      if(image?.data){
        const width=image.width,height=image.height;
        if(this.depth?.length!==width*height)this.depth=new Float32Array(width*height);
        this.depth.fill(Infinity);
        const paint=(face,opaque)=>FarmViewMath.paintTriangle(image.data,this.depth,width,height,{...face,xy:face.xy.map(v=>v*this.ratio)},opaque);
        for(const face of faces)if(face.alpha>=.99)paint(face,true);
        faces.filter(face=>face.alpha<.99).sort((a,b)=>b.depth-a.depth).forEach(face=>paint(face,false));
        ctx.putImageData(image,0,0);return;
      }
      faces.sort((a,b)=>b.depth-a.depth);
      for(const face of faces){
        const p=face.xy;ctx.globalAlpha=face.alpha;ctx.fillStyle=face.color;
        ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(p[2],p[3]);ctx.lineTo(p[4],p[5]);ctx.closePath();ctx.fill();
        if(face.alpha>.95){ctx.strokeStyle=face.color;ctx.lineWidth=.45;ctx.stroke();}
      }
      ctx.globalAlpha=1;
    }
  }
  let renderer;
  try{
    const canvas=document.createElement('canvas'),options={antialias:true,alpha:false};
    const context=canvas.getContext('webgl2',options)||canvas.getContext('webgl',options);
    renderer=context?new T.WebGLRenderer({canvas,context,antialias:true,alpha:false,powerPreference:'low-power'}):new SoftRenderer();
  }catch(_){renderer=new SoftRenderer();}
  renderer.domElement.className='farm-world';
  renderer.domElement.id='farmWorld3D';
  renderer.domElement.setAttribute('aria-hidden','true');
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.6));
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
  app.prepend(renderer.domElement);
  let active=false,viewYaw=.32,viewTilt=.63,viewZoom=1,hovered=-1,inside=false,outdoorVisit=null,cookingHeat=0;
  let viewPreference='3d';
  try{viewPreference=new URLSearchParams(location.search).get('view')||localStorage.getItem('little-farm-view')||'3d';}catch{}
  const modeButton=document.getElementById('viewModeBtn');
  const controls=document.createElement('div');controls.id='cameraControls';controls.setAttribute('aria-label','농장 시점');
  controls.innerHTML='<span>시점</span><button type="button" data-camera="left" aria-label="왼쪽으로 회전" title="왼쪽으로 회전">↶</button><button type="button" data-camera="right" aria-label="오른쪽으로 회전" title="오른쪽으로 회전">↷</button><button type="button" data-camera="out" aria-label="농장 축소" title="축소">−</button><button type="button" data-camera="in" aria-label="농장 확대" title="확대">＋</button><button type="button" data-camera="reset" aria-label="농장 시점 초기화" title="시점 초기화">⌂</button>';
  app.appendChild(controls);
  const farmerStatus=document.createElement('div');farmerStatus.id='farmerStatus';farmerStatus.hidden=true;
  farmerStatus.setAttribute('role','status');farmerStatus.setAttribute('aria-live','polite');app.appendChild(farmerStatus);
  const moveControls=document.createElement('div');moveControls.id='farmerMove';moveControls.setAttribute('aria-label','농부 이동');
  moveControls.innerHTML='<span>방향키 · 빈 땅을 눌러 산책</span><div><button data-move="up" aria-label="농부 앞으로 이동">↑</button><button data-move="left" aria-label="농부 왼쪽 이동">←</button><button data-move="down" aria-label="농부 뒤로 이동">↓</button><button data-move="right" aria-label="농부 오른쪽 이동">→</button></div>';
  app.appendChild(moveControls);
  const homeButton=document.createElement('button');homeButton.id='homeBtn';homeButton.className='toolchip';homeButton.textContent='🏡 집으로';
  const mapButton=document.createElement('button');mapButton.id='walkMapBtn';mapButton.className='toolchip';mapButton.textContent='🧭 산책 지도';
  document.getElementById('farmTools')?.appendChild(homeButton);document.getElementById('farmTools')?.appendChild(mapButton);
  const homeActions=document.createElement('div');homeActions.id='homeActions';homeActions.hidden=true;
  homeActions.innerHTML='<span>우리 집 · 부엌과 식탁</span><button id="openKitchenBtn">🍳 주방에서 요리하기</button>';app.appendChild(homeActions);
  const walkMap=document.createElement('div');walkMap.id='walkMap';walkMap.hidden=true;walkMap.setAttribute('aria-label','산책 지도');
  walkMap.innerHTML='<strong>어디로 산책할까요?</strong><p>방향키나 빈 땅 클릭으로도 자유롭게 걸어요.</p>'+[['farm','농장으로'],['home','우리 집으로'],['orchard','과수원으로'],['pond','연못 쉼터로'],['meadow','들꽃 들판으로'],['woods','숲길로']].map(([id,name])=>`<button data-walk-place="${id}">${name} 걷기</button>`).join('')+'<button data-walk-place="close">지도 닫기</button>';app.appendChild(walkMap);
  const scene=new T.Scene();scene.background=new T.Color('#b9def0');scene.fog=new T.Fog('#b9def0',32,85);
  const camera=new T.PerspectiveCamera(35,1,.1,140);
  const ambient=new T.HemisphereLight('#e8f3ff','#829050',2.15);scene.add(ambient);
  const sun=new T.DirectionalLight('#fff0d4',2.7);sun.position.set(-8,16,10);
  sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-16,right:16,top:16,bottom:-16,near:1,far:55});
  sun.shadow.bias=-.00045;sun.shadow.normalBias=.035;scene.add(sun);
  const world=new T.Group(),beds=new T.Group(),decor=new T.Group(),plants=new T.Group();
  scene.add(world,beds,decor,plants);
  const mats=new Map(), geo=new Map();
  const mat=(color,extra={})=>{
    const key=color+JSON.stringify(extra);
    if(!mats.has(key))mats.set(key,new T.MeshStandardMaterial({color,roughness:1,metalness:0,flatShading:true,...extra}));
    return mats.get(key);
  };
  function mesh(parent,geometry,color,x=0,y=0,z=0,sx=1,sy=1,sz=1){
    const m=new T.Mesh(geometry,typeof color==='string'?mat(color):color);
    m.position.set(x,y,z);m.scale.set(sx,sy,sz);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
  }
  const boxGeo=new T.BoxGeometry(1,1,1),rockGeo=new T.IcosahedronGeometry(1,0),roundGeo=new T.IcosahedronGeometry(1,1),ripeRingGeo=new T.RingGeometry(.35,.39,28);
  const box=(p,c,x,y,z,w,h,d)=>mesh(p,boxGeo,c,x,y,z,w,h,d);
  const blob=(p,c,x,y,z,w,h=w,d=w,detail=false)=>mesh(p,detail?roundGeo:rockGeo,c,x,y,z,w,h,d);
  function cylinder(p,c,x,y,z,rt,rb,h,n=6){
    const key=[rt,rb,h,n].join(',');if(!geo.has(key))geo.set(key,new T.CylinderGeometry(rt,rb,h,n));
    return mesh(p,geo.get(key),c,x,y,z);
  }
  function beam(p,c,a,b,width=.06){
    const start=new T.Vector3(...a),end=new T.Vector3(...b),d=end.clone().sub(start);
    const m=box(p,c,0,0,0,width,d.length(),width);m.position.copy(start).add(end).multiplyScalar(.5);
    m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),d.normalize());return m;
  }
  function group(p,x=0,y=0,z=0){const g=new T.Group();g.position.set(x,y,z);p.add(g);return g;}
  function turned(p,color,profile,x=0,y=0,z=0,segments=24){
    const key='turned/'+JSON.stringify(profile)+'/'+segments;
    if(!geo.has(key)){
      const positions=[],indices=[];
      for(const [radius,height] of profile)for(let k=0;k<=segments;k++){const a=k/segments*Math.PI*2;positions.push(Math.cos(a)*radius,height,Math.sin(a)*radius);}
      for(let row=0;row<profile.length-1;row++)for(let k=0;k<segments;k++){const a=row*(segments+1)+k,b=a+segments+1;indices.push(a,b,b+1,a,b+1,a+1);}
      const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(positions),3));geometry.setIndex(indices);geometry.computeVertexNormals();geo.set(key,geometry);
    }
    return mesh(p,geo.get(key),color,x,y,z);
  }
  function foodLeaf(parent,color,x=0,y=0,z=0,size=1,angle=0,veins=true){
    if(!geo.has('foodLeaf')){
      const positions=[],indices=[];
      for(let row=0;row<=8;row++){
        const u=row/8,w=Math.pow(Math.sin(u*Math.PI),.65)*(.22+Math.sin(row*2.7)*.025);
        for(const side of [-1,0,1])positions.push(side*w,side?Math.sin(row*2.2)*.026:.045,(u-.5)*.66);
      }
      for(let row=0;row<8;row++)for(let col=0;col<2;col++){const a=row*3+col;indices.push(a,a+3,a+1,a+1,a+3,a+4);}
      const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(positions),3));geometry.setIndex(indices);geometry.computeVertexNormals();geo.set('foodLeaf',geometry);
    }
    const g=group(parent,x,y,z);g.scale.setScalar(size);g.rotation.y=angle;mesh(g,geo.get('foodLeaf'),mat(color,{side:T.DoubleSide}));
    if(veins){beam(g,'#c1d88b',[0,.054,-.27],[0,.054,.26],.012);for(let k=0;k<3;k++)for(const side of [-1,1])beam(g,'#b4ce78',[0,.052,-.16+k*.15],[side*(.12+Math.sin(k)*.04),.025,-.25+k*.16],.009);}
    return g;
  }
  function tree(x,z,s=1){
    const g=group(world,x,0,z);g.scale.setScalar(s);
    g.userData.groundShadow=[s*.95,s*.35];
    cylinder(g,'#80613f',0,.9,0,.13,.2,1.8,5);
    beam(g,'#80613f',[0,1.25,0],[.5,1.9,.1],.15);
    blob(g,'#7c9b4f',0,2.5,0,.92,1.07,.9,true);
    blob(g,'#8ba95b',-.65,2.1,.14,.7,.8,.67,true);
    blob(g,'#6e8c46',.61,2,.05,.73,.85,.73,true);
    blob(g,'#92ac65',.2,3.09,-.15,.58,.6,.61);
    return g;
  }
  const ground=box(world,'#91bc6b',0,-.16,0,110,.3,110);
  ground.receiveShadow=true;ground.castShadow=false;
  const rng=rand(3047);
  for(let i=0;i<13;i++){
    const x=(i-6)*5.2,z=-46-rng()*10;
    const m=blob(world,['#91a99a','#7e9f8b','#9bb09c'][i%3],x,.35,z,7+rng()*6,2+rng()*3,5+rng()*5,true);
    m.castShadow=false;
  }
  [[-7,-5,1.2],[-5,-9,1.1],[8,-7,1.35],[7,0,1.1],[-8,3,1.05],[-11,-3,.9],[12,-11,1.35],[-15,-12,1.3],[3,-14,.8]].forEach(a=>tree(...a));
  // A cream cottage with a terracotta pitched roof.
  function makeHouse(){
    const g=group(world,3.85,0,-5.25);g.scale.setScalar(.78);
    g.userData.groundShadow=[2.2,1.5];
    box(g,'#d6c8a8',0,.16,0,3.7,.32,3.04);
    box(g,'#e8ddc5',0,1.3,0,3.35,2.3,2.65);
    box(g,'#c9b89a',1.69,1.3,0,.04,2.3,2.65);
    // Two roof planes meet at the ridge, with shallow tiled rows.
    for(const side of [-1,1]){
      const roof=box(g,side<0?'#b87754':'#ca8b61',side*.92,2.73,0,2.18,.16,3.1);
      roof.rotation.z=-side*.48;
      for(let r=0;r<4;r++)for(let c=0;c<7;c++){
        const t=(r+.5)/4,xx=side*(.06+t*1.87),yy=3.24-t*.91;
        const tile=box(g,['#bf8058','#c98b62','#b97953'][(r+c)%3],xx,yy+.055,-1.4+c*.46,.49,.09,.44);
        tile.rotation.z=-side*.48;
      }
    }
    const gableGeo=new T.BufferGeometry();
    gableGeo.setAttribute('position',new T.BufferAttribute(new Float32Array([
      -1.675,2.45,-1.325,1.675,2.45,-1.325,0,3.25,-1.325,
      -1.675,2.45,1.325,1.675,2.45,1.325,0,3.25,1.325
    ]),3));
    gableGeo.setIndex([3,4,5,0,2,1,0,1,4,0,4,3,0,3,5,0,5,2,1,2,5,1,5,4]);
    gableGeo.computeVertexNormals();mesh(g,gableGeo,'#e6dac0');
    box(g,'#b9a98e',.82,3.13,-.38,.42,1.2,.45);box(g,'#c9b99e',.82,3.76,-.38,.54,.16,.57);
    box(g,'#8e704d',.33,.88,1.342,.84,1.56,.07);
    blob(g,'#9b805a',.33,1.66,1.343,.42,.27,.045,true);
    box(g,'#b2966e',.33,.85,1.389,.72,1.45,.03);
    blob(g,'#dcc27e',.6,.85,1.426,.045,.045,.03);
    box(g,'#b7aa90',.33,.08,1.72,1.05,.16,.66);
    for(const x of [-1.02,1.15]){
      box(g,'#8c7355',x,1.5,1.357,.66,.79,.07);
      box(g,'#668397',x,1.5,1.405,.53,.66,.03);
      box(g,'#b49b75',x,1.5,1.435,.055,.69,.025);box(g,'#b49b75',x,1.5,1.435,.55,.055,.025);
      box(g,'#99805b',x,1.04,1.55,.83,.24,.34);
      for(let i=0;i<4;i++){blob(g,'#7b9250',x-.27+i*.18,1.23,1.55,.14,.15,.16);blob(g,i%2?'#e7b454':'#cb8268',x-.27+i*.18,1.35,1.58,.07,.09,.065);}
    }
    for(let i=0;i<5;i++){const b=box(g,'#b9b29d',.3,.035,2.16+i*.53,.68,.07,.35);b.rotation.y=(i%2-.5)*.18;}
    cylinder(g,'#b38b63',1.8,.27,1.64,.33,.24,.54,7);
    beam(g,'#6f874b',[1.8,.5,1.64],[1.8,2.25,1.49],.04);
    for(let i=0;i<6;i++)blob(g,i%2?'#829a52':'#738d47',1.8+(i%2?-.17:.16),.7+i*.24,1.55,.21,.11,.14);
    return g;
  }
  const cottage=makeHouse();cottage.scale.setScalar(1.15);cottage.position.x=4.45;
  for(let i=0;i<19;i++){
    const x=-12+i*1.28;if((x>2.1&&x<6.9)||Math.abs(x+4.4)<1.5)continue;
    box(world,'#9c825a',x,.47,-7,.16,.95,.18);
    for(const y of [.27,.65])box(world,'#b09a70',x+.63,y,-7,1.2,.11,.1);
  }
  for(let i=0;i<100;i++){
    const x=(rng()-.5)*35,z=(rng()-.5)*27;
    if(Math.abs(x)<4.5&&z>-5&&z<7)continue;
    const g=group(world,x,.01,z);
    for(let k=0;k<3;k++){const m=blob(g,k%2?'#839a58':'#a0af70',(k-1)*.065,.12+k*.02,0,.055,.18,.035);m.rotation.z=(k-1)*.32;m.castShadow=false;}
  }
  // Articulated limbs and a held can let the farmer walk to the chosen bed.
  const farmer=group(world,-4.3,0,3.5);
  farmer.userData.groundShadow=[.6,.25];
  const legs=[],arms=[];
  const farmerBody=group(farmer,0,.7,0),upper=group(farmerBody,0,-.7,0);
  let wateringCan,spoutTip,handTip,seedPacket,handBasket,basketContents;
  function makeFarmer(){
    for(const x of [-.14,.14]){
      const leg=group(farmer,x,.7,0);box(leg,'#35465a',0,-.31,0,.23,.66,.25);box(leg,'#6b6d65',0,-.625,.07,.26,.15,.42);legs.push(leg);
    }
    box(upper,'#638f64',0,.91,0,.59,.61,.34);
    box(upper,'#e2bd78',0,1.18,.175,.42,.1,.025);
    for(const x of [-.39,.39]){
      const arm=group(upper,x,1.12,.015);box(arm,'#e8bf85',0,-.24,0,.19,.56,.23);blob(arm,'#e5ba96',0,-.55,.04,.105,.13,.105);
      arm.rotation.z=x>0?-.12:.12;arms.push(arm);
    }
    blob(upper,'#d3b48d',0,1.47,0,.3,.35,.28,true);
    cylinder(upper,'#d5ad65',0,1.72,0,.48,.48,.065,12);
    cylinder(upper,'#e0bd7a',0,1.84,0,.26,.3,.23,10);
    cylinder(upper,'#8f6d47',0,1.76,0,.3,.3,.055,10);
    for(const x of [-.105,.105])blob(upper,'#493e32',x,1.49,.265,.023,.033,.012);
    blob(upper,'#c67e66',0,1.36,.268,.045,.018,.015);
    wateringCan=group(upper,.48,.65,.13);
    cylinder(wateringCan,'#698271',0,0,0,.2,.22,.35,8);
    beam(wateringCan,'#657f6f',[.12,.02,.05],[.12,.2,.61],.07);
    const rose=cylinder(wateringCan,'#95b6a1',.12,.2,.65,.12,.1,.08,8);rose.rotation.x=Math.PI/2;
    spoutTip=group(wateringCan,.12,.2,.71);
    if(!geo.has('canHandle'))geo.set('canHandle',new T.TorusGeometry(.14,.035,4,10));
    const h=mesh(wateringCan,geo.get('canHandle'),'#587562',0,.3,0);h.rotation.y=Math.PI/2;
    handTip=group(arms[1],0,-.55,.08);
    seedPacket=group(arms[0],0,-.5,.1);box(seedPacket,'#e9cf92',0,0,0,.24,.3,.09);
    blob(seedPacket,'#679957',-.035,.03,.06,.055,.08,.015);blob(seedPacket,'#79a654',.04,.06,.06,.05,.07,.015);seedPacket.visible=false;
    handBasket=group(arms[0],0,-.62,.12);cylinder(handBasket,'#bd8b55',0,0,0,.3,.23,.28,10);
    const handle=mesh(handBasket,new T.TorusGeometry(.25,.025,4,12,Math.PI),'#946c43',0,.14,0);basketContents=group(handBasket,0,.14,0);handBasket.visible=false;
  }
  makeFarmer();farmer.rotation.y=-.22;
  const pickedItem=group(scene);pickedItem.visible=false;
  const seedBits=Array.from({length:9},(_,i)=>{const seed=blob(scene,'#dfbe78',0,0,0,.025,.038,.023);seed.visible=false;seed.userData.phase=i/9;return seed;});
  // A garden around the playable beds: stones, flowers, a pond and a harvest basket.
  const borderColors=['#efb0a0','#fff1cb','#dec36a','#b5a4d4'];
  for(let i=0;i<42;i++){
    const side=i%2?-1:1,x=side*(5.2+rng()*2.1),z=-4.5+rng()*12;
    const g=group(world,x,0,z),h=.22+rng()*.22;
    beam(g,'#6d954b',[0,0,0],[0,h,0],.023);
    for(let p=0;p<5;p++){const a=p/5*Math.PI*2;blob(g,borderColors[i%4],Math.cos(a)*.075,h,Math.sin(a)*.075,.075,.04,.075);}
    blob(g,'#ddac50',0,h+.035,0,.04,.035,.04);
  }
  for(let i=0;i<8;i++){
    const stone=box(world,i%2?'#d3c7a7':'#c4b894',-4.4+i*.3,.035,5.1+i*.43,.65,.07,.36);stone.rotation.y=(i%3-1)*.2;
  }
  const pond=group(world,-7.7,0,1.8);
  cylinder(pond,'#91a2a2',0,.01,0,1.72,1.75,.12,18);
  cylinder(pond,mat('#7fc8d0',{roughness:.26,transparent:true,opacity:.88}),0,.09,0,1.52,1.52,.06,22);
  for(let i=0;i<11;i++){const a=i/11*Math.PI*2;blob(pond,i%2?'#b5b49a':'#a4a68b',Math.cos(a)*1.62,.16,Math.sin(a)*1.62,.25,.17,.21);}
  for(const [x,z] of [[-.5,.3],[.55,-.4]]){cylinder(pond,'#7aab64',x,.14,z,.3,.3,.025,9);blob(pond,'#f4d1cd',x+.03,.21,z,.1,.07,.1);}
  const harvestBasket=group(world,5.25,0,4.2);
  cylinder(harvestBasket,'#b5834f',0,.24,0,.45,.34,.46,10);
  if(!geo.has('basketHandle'))geo.set('basketHandle',new T.TorusGeometry(.35,.035,4,12,Math.PI));
  const basketHandle=mesh(harvestBasket,geo.get('basketHandle'),'#986c40',0,.45,0);basketHandle.rotation.y=.3;
  for(let i=0;i<5;i++)blob(harvestBasket,i%2?'#df7451':'#98bc65',(i%3-1)*.17,.48,(i%2-.5)*.22,.15,.15,.14);
  const smokeNodes=[];
  for(let i=0;i<3;i++){const puff=blob(world,mat('#f4eddc',{transparent:true,opacity:.35,depthWrite:false}),4.49,3.05+i*.25,-5.55,.2,.23,.2,true);puff.castShadow=false;smokeNodes.push(puff);}
  const cloudGroups=[];
  for(let i=0;i<4;i++){
    const g=group(world,-15+i*11,10+i%2,-19-i*3);
    blob(g,'#e5e8e3',0,0,0,2.1,.57,.8,true);blob(g,'#edf0e9',-.6,.3,-.1,1,.64,.73,true);
    g.children.forEach(m=>{m.castShadow=false;});cloudGroups.push(g);
  }
  // Paths and destinations extend well beyond the original vegetable patch.
  const extraObstacles=[];
  function pathTile(x,z,w=1.7,d=1.6){const stone=box(world,'#c8b993',x,.012,z,w,.028,d);stone.castShadow=false;return stone;}
  for(let i=0;i<19;i++){pathTile(-4.5-i*.72,4+i*.55);pathTile(5.3+i*.62,-3.5-i*.75);}
  for(let i=0;i<19;i++){pathTile(-4.4,-3-i*1.05);pathTile(2+i*.82,6+i*.75);}
  for(let row=0;row<3;row++)for(let col=0;col<4;col++){
    const x=-24+col*3.1,z=-15+row*3.5,g=tree(x,z,.85+(row%2)*.12);
    extraObstacles.push({left:x-.28,right:x+.28,back:z-.28,front:z+.28});
    for(let k=0;k<4;k++)blob(g,k%2?'#d78a58':'#c46d4f',Math.sin(k*1.6)*.65,2.1+k*.16,Math.cos(k*1.6)*.65,.11,.12,.11);
  }
  for(let i=0;i<15;i++){
    const x=13+(i%5)*3.5,z=-26+Math.floor(i/5)*4.1;tree(x,z,.8+(i%3)*.13);
    extraObstacles.push({left:x-.25,right:x+.25,back:z-.25,front:z+.25});
  }
  const restingPond=group(world,-20,0,15);
  cylinder(restingPond,'#99ada3',0,.015,0,4.1,4.2,.16,28);cylinder(restingPond,'#83bec5',0,.12,0,3.85,3.85,.04,28);
  extraObstacles.push({left:-24.25,right:-15.75,back:10.75,front:19.25});
  for(let i=0;i<22;i++){const a=i/22*Math.PI*2;blob(restingPond,'#acae98',Math.cos(a)*4,.14,Math.sin(a)*4,.28,.18,.23);}
  for(let i=0;i<7;i++){const x=-1.8+i*.55,z=(i%3-1)*.85;cylinder(restingPond,'#739c5c',x,.17,z,.36,.36,.02,9);blob(restingPond,'#eedac5',x,.23,z,.1,.07,.1);}
  for(let i=0;i<50;i++){
    const x=12+rng()*14,z=10+rng()*15,g=group(world,x,0,z),h=.24+rng()*.24;
    beam(g,'#74914e',[0,0,0],[0,h,0],.025);
    for(let k=0;k<5;k++){const a=k/5*Math.PI*2;blob(g,borderColors[i%4],Math.cos(a)*.09,h,Math.sin(a)*.09,.085,.05,.08);}
  }
  for(const [x,z] of [[-17,-5],[-13,15],[18,-17],[18,18]]){
    const g=group(world,x,0,z);for(const xx of [-.7,.7])box(g,'#78694e',xx,.22,0,.12,.44,.5);
    box(g,'#b29666',0,.48,0,1.8,.12,.6);box(g,'#a98d60',0,.85,-.25,1.8,.6,.1);
    extraObstacles.push({left:x-1,right:x+1,back:z-.4,front:z+.4});
  }
  // An open-front cutaway room keeps the farmer, stove and table visible.
  const interior=new T.Group();interior.visible=false;scene.add(interior);
  const interiorFloor=box(interior,'#b99772',0,-.11,0,8,.2,8);
  for(let i=0;i<15;i++)box(interior,i%2?'#bf9f79':'#b69a77',0,.003,-3.7+i*.52,7.8,.014,.025);
  box(interior,'#eadcc1',0,1.6,-3.8,8,3.2,.16);box(interior,'#e4d3b6',-3.9,1.6,0,.16,3.2,7.6);
  box(interior,'#9abfc6',.5,1.9,-3.69,2.2,1.45,.04);
  for(const x of [-.65,.5,1.65])box(interior,'#a58b62',x,1.9,-3.63,.07,1.55,.06);
  for(const y of [1.15,1.9,2.65])box(interior,'#a58b62',.5,y,-3.62,2.4,.075,.06);
  box(interior,'#d8c7a5',-1.8,.57,-3.15,3.7,1.14,1.08);box(interior,'#7f8d82',-1.8,1.17,-3.12,3.85,.12,1.2);
  for(const x of [-3.1,-2,-.9]){box(interior,'#bea47a',x,.57,-2.59,.95,1,.04);box(interior,'#73694f',x,.72,-2.54,.25,.045,.045);}
  const stove=group(interior,-2.7,0,-2.8);
  box(stove,'#5a6763',0,1.27,0,1.15,.12,.78);for(const x of [-.3,.3])for(const z of [-.18,.18]){const ring=mesh(stove,new T.TorusGeometry(.15,.025,5,12),'#363f3c',x,1.35,z);ring.rotation.x=Math.PI/2;}
  cylinder(stove,'#c98f5d',0,1.52,.04,.36,.3,.34,12);cylinder(stove,'#ad6549',0,1.7,.04,.32,.32,.025,12);
  for(const x of [-.44,.44])box(stove,'#8d7357',x,1.54,.04,.19,.07,.13);
  box(interior,'#d8dfd3',2.85,1.13,-3.12,1.25,2.26,1.08);box(interior,'#748878',2.32,1.3,-2.53,.05,.55,.05);
  const table=group(interior,.9,0,.3);box(table,'#ac8055',0,.96,0,2.1,.17,1.4);
  for(const x of [-.85,.85])for(const z of [-.5,.5])box(table,'#8e6f4b',x,.45,z,.14,.9,.14);
  const mealPlate=group(table,0,1.08,0);turned(mealPlate,'#f4e8ca',[[0,0],[.2,0],[.33,.075],[.38,.15],[.36,.17],[.32,.14],[.26,.07],[0,.04]],0,0,0,24);const mealFood=cylinder(mealPlate,'#c97e52',0,.09,0,.29,.29,.018,24);const mealDetail=group(mealPlate,0,.1,0);mealDetail.scale.setScalar(.55);let mealLook='';mealPlate.visible=false;
  for(const [x,z] of [[.9,1.6],[.9,-1.1]]){const chair=group(interior,x,0,z);box(chair,'#9c7c55',0,.49,0,.7,.12,.7);box(chair,'#b69569',0,.92,z>0?.3:-.3,.7,.83,.1);}
  box(interior,'#b6be8d',0,.025,2.5,2.8,.04,1.2);box(interior,'#a29272',0,.05,3.65,1.45,.07,.12);
  const steam=Array.from({length:5},(_,i)=>{const puff=blob(interior,mat('#fbf3e3',{transparent:true,opacity:.45,depthWrite:false}),-2.7,2+i*.15,-2.76,.09,.12,.09,true);puff.visible=false;return puff;});
  const spoon=group(arms[1],0,-.55,.16);beam(spoon,'#99734d',[0,0,0],[0,.08,.45],.035);blob(spoon,'#b99a6a',0,.08,.49,.07,.025,.1);spoon.visible=false;
  // The same worktop keeps tools, ingredients and serving vessels in physical contact.
  const cookingBench=group(scene);cookingBench.visible=false;
  box(cookingBench,'#c1aa88',0,-.12,0,12,.2,12);
  box(cookingBench,'#f0e4ca',0,2,-3,9,4,.15);
  box(cookingBench,'#bd9466',0,1.01,0,4.96,.22,3.7);
  box(cookingBench,'#ddc298',0,1.125,0,4.85,.035,3.6);
  box(cookingBench,'#bd9466',0,1.01,-2.1,4.96,.22,.6);box(cookingBench,'#ddc298',0,1.125,-2.1,4.85,.035,.6);
  box(cookingBench,'#9a754f',0,.45,-1.2,4.55,.9,.15);
  for(let row=0;row<3;row++)for(let col=0;col<11;col++)box(cookingBench,(row+col)%3?'#e6d8bd':'#d9d7bb',-2.5+col*.5,1.24+row*.32,-2.91,.48,.3,.035);
  const windowFrame=group(cookingBench,-.5,2.25,-2.88);
  box(windowFrame,'#a0bdaf',0,0,0,2.05,1.05,.05);
  for(const x of [-1.05,0,1.05])box(windowFrame,'#aa865f',x,0,.035,.065,1.16,.08);
  for(const y of [-.56,0,.56])box(windowFrame,'#aa865f',0,y,.035,2.16,.065,.08);
  box(windowFrame,'#ba9b70',0,-.61,.12,2.3,.11,.3);
  for(const [x,z] of [[1.7,-2.15],[-2,-2.12]]){
    const g=group(cookingBench,x,1.16,z);turned(g,'#bc8060',[[0,0],[.16,0],[.22,.27],[.18,.28],[.15,.05],[0,.05]],0,0,0,16);
    for(let k=0;k<5;k++)foodLeaf(g,k%2?'#7d9f5d':'#92af6c',Math.sin(k*2.4)*.06,.3+k*.018,Math.cos(k*2.4)*.07,.35,k*2.4,false);
  }
  const saltJar=group(cookingBench,-2.05,1.16,.75);turned(saltJar,'#f2e7cc',[[0,0],[.12,0],[.14,.25],[.11,.29],[0,.29]],0,0,0,16);cylinder(saltJar,'#af8d5e',0,.31,0,.14,.14,.055,16);
  const towel=group(cookingBench,-1.3,1.17,1.13);box(towel,'#e6e3c5',0,0,0,1.2,.045,.67);
  for(const x of [-.43,-.36,.36,.43])box(towel,'#899d76',x,.025,0,.025,.01,.67);
  for(let i=0;i<12;i++)box(towel,'#dbdabd',-.55+i*.1,-.005,.36,.02,.025,.08);
  const linen=group(cookingBench,1.05,1.155,1.05);box(linen,'#b8c1a0',0,0,0,1.8,.025,1.55);
  for(let i=0;i<11;i++)box(linen,'#d0d4b8',-.8+i*.16,.017,0,.015,.008,1.48);
  for(const [x,z,r] of [[-1.15,-.75,1],[1.05,-.65,.76],[1.05,1.05,.78]]){const shade=cylinder(cookingBench,mat('#795b38',{transparent:true,opacity:.12,depthWrite:false}),x,1.151,z,r,r,.003,28);if(x<0)shade.scale.z=.86;}
  const cuttingBoard=box(cookingBench,'#d8b47a',-1.15,1.18,-.75,1.9,.13,1.85);
  for(let i=0;i<10;i++)box(cookingBench,i%3?'#d0ab73':'#dfbc83',-1.15,1.248,-1.55+i*.17,1.75,.005,.012);
  const boardGrip=mesh(cookingBench,new T.TorusGeometry(.11,.025,5,16),'#a98553',-1.15,1.18,-1.76);boardGrip.rotation.x=Math.PI/2;
  const cookingPieces=group(cookingBench,-1.15,1.3,-.75);
  const cookingPot=group(cookingBench,1.05,1.16,-.65),hotPot=group(cookingPot),coldBowl=group(cookingPot);
  const burner=cylinder(hotPot,'#46524c',0,.02,0,.73,.73,.045,24);
  const cookingFlames=group(hotPot);for(let i=0;i<8;i++){const a=i/8*Math.PI*2;blob(cookingFlames,i%2?'#e3ad57':'#f0cb74',Math.cos(a)*.4,.1,Math.sin(a)*.4,.055,.11,.04);}
  turned(hotPot,'#78918b',[[0,.12],[.47,.12],[.6,.18],[.65,.46],[.62,.48],[.59,.43],[.54,.2],[0,.17]]);
  const potRim=mesh(hotPot,new T.TorusGeometry(.622,.028,6,28),'#a8b5a8',0,.475,0);potRim.rotation.x=Math.PI/2;
  for(const x of [-.77,.77]){const h=mesh(hotPot,new T.TorusGeometry(.135,.04,5,14),'#596e66',x,.32,0);h.rotation.x=Math.PI/2;h.scale.set(1.25,1,.8);}
  turned(coldBowl,'#e9dfc4',[[0,0],[.32,0],[.52,.08],[.67,.29],[.65,.32],[.61,.28],[.49,.12],[.25,.065],[0,.065]]);
  const bowlRim=mesh(coldBowl,new T.TorusGeometry(.648,.02,6,28),'#91a28a',0,.305,0);bowlRim.rotation.x=Math.PI/2;
  const soupSurface=cylinder(cookingPot,'#ca7c54',0,.35,0,.555,.555,.018,28);
  const potFood=group(cookingPot,0,.365,0);
  const cookingDish=group(cookingBench,1.05,1.18,1.05);
  turned(cookingDish,'#f6ecd4',[[0,0],[.4,0],[.58,.09],[.69,.24],[.67,.28],[.62,.25],[.53,.12],[.3,.06],[0,.06]]);
  const dishRim=mesh(cookingDish,new T.TorusGeometry(.664,.018,5,28),'#99a78d',0,.265,0);dishRim.rotation.x=Math.PI/2;
  const servedFood=cylinder(cookingDish,'#ca7c54',0,.17,0,.55,.55,.018,28);
  const plateFood=group(cookingDish,0,.18,0),plateGarnish=group(cookingDish,0,.2,0);
  const kitchenTool=group(cookingBench,-1.15,1.7,-1.4);
  const kitchenKnife=group(kitchenTool);
  box(kitchenKnife,'#b5c8c7',0,.14,0,.58,.22,.035);box(kitchenKnife,'#e4eee7',0,.035,0,.58,.025,.018);
  box(kitchenKnife,'#806047',.43,.2,0,.3,.115,.095);
  for(const x of [.35,.48])blob(kitchenKnife,'#c9be9d',x,.262,0,.013,.009,.013);
  const kitchenLadle=group(kitchenTool);beam(kitchenLadle,'#9a7650',[0,0,0],[.14,.03,.7],.045);
  turned(kitchenLadle,'#b99a6a',[[0,-.04],[.1,-.04],[.17,.03],[.16,.075],[.13,.055],[.07,-.005],[0,-.005]],0,0,0,16);
  const saladTongs=group(kitchenTool);for(const x of [-.075,.075]){beam(saladTongs,'#ab865a',[0,.03,.7],[x,0,0],.045);blob(saladTongs,'#c3a676',x,0,-.02,.07,.025,.16);}
  const servingCarry=group(kitchenTool,0,.085,0);
  const prepTray=group(kitchenTool);box(prepTray,'#c4a16d',0,0,0,1.55,.045,1.18);box(prepTray,'#ad8a5a',0,.05,-.59,1.55,.1,.035);
  beam(prepTray,'#94754e',[.75,0,.2],[1.05,0,.45],.1);
  const hand=group(kitchenTool);blob(hand,'#e7bb94',0,0,0,.13,.08,.13,true);
  for(let i=0;i<4;i++)blob(hand,'#efc7a2',-.085+i*.052,-.015,-.075,.027,.05,.075,true);
  const thumb=blob(hand,'#e4b58c',-.125,.012,.005,.05,.045,.085,true);thumb.rotation.y=.6;
  beam(hand,'#dcae88',[.015,0,.08],[.03,.01,.35],.13);box(hand,'#64865b',.03,.005,.35,.19,.17,.16);hand.visible=false;
  const cutGuide=beam(cookingBench,'#f4e4b7',[-1.15,1.255,-1.05],[-1.15,1.255,-.45],.018);
  const stirGuide=mesh(cookingPot,new T.TorusGeometry(.43,.012,4,24),mat('#f2dcaa',{transparent:true,opacity:.6}),0,.42,0);stirGuide.rotation.x=Math.PI/2;
  const cookingTarget=mesh(cookingBench,new T.RingGeometry(.75,.775,32),mat('#e5c77f',{transparent:true,opacity:.75,side:T.DoubleSide}),1.05,1.21,-.65);cookingTarget.rotation.x=-Math.PI/2;
  const cookingPuffs=Array.from({length:4},()=>blob(cookingBench,mat('#fff5e5',{transparent:true,opacity:.3,depthWrite:false}),0,0,0,.06,.1,.06));
  const cookingBubbles=Array.from({length:7},(_,i)=>{const g=group(cookingPot,Math.cos(i*2.4)*.38,.38,Math.sin(i*2.4)*.35);g.visible=false;cylinder(g,'#e9c594',0,0,0,.022,.022,.012,8);return g;});
  const foodTravel=group(cookingBench);foodTravel.visible=false;
  const cookingHud=document.createElement('section');cookingHud.id='cookingHud';cookingHud.hidden=true;cookingHud.setAttribute('aria-label','직접 요리하기');
  const cookingTitle=document.createElement('h2'),cookingInstruction=document.createElement('p'),cookingProgress=document.createElement('div'),cookingExit=document.createElement('button');
  const cookingDetails=document.createElement('p');cookingDetails.id='cookingDetails';
  const cookingSteps=document.createElement('ol');cookingSteps.id='cookingSteps';
  const stepLabels=['손질','옮기기','섞기','담기'];const stepNodes=stepLabels.map((label,i)=>{const el=document.createElement('li');el.textContent=(i+1)+' '+label;cookingSteps.appendChild(el);return el;});
  cookingInstruction.id='cookingInstruction';cookingInstruction.setAttribute('role','status');cookingInstruction.setAttribute('aria-live','polite');
  cookingProgress.id='cookingProgress';cookingProgress.setAttribute('role','progressbar');cookingProgress.setAttribute('aria-valuemin','0');cookingProgress.setAttribute('aria-valuemax','100');
  cookingExit.id='cookingExit';cookingExit.textContent='요리 그만두기';cookingHud.appendChild(cookingTitle);cookingHud.appendChild(cookingDetails);cookingHud.appendChild(cookingSteps);cookingHud.appendChild(cookingInstruction);cookingHud.appendChild(cookingProgress);cookingHud.appendChild(cookingExit);app.appendChild(cookingHud);
  const cookingSurface=document.createElement('div');cookingSurface.id='cookingSurface';cookingSurface.hidden=true;cookingSurface.tabIndex=0;cookingSurface.setAttribute('role','application');cookingSurface.setAttribute('aria-label','요리 조리대 · 방향키로 손 이동, 스페이스로 잡기와 놓기');cookingSurface.setAttribute('aria-describedby','cookingInstruction');app.appendChild(cookingSurface);
  const kitchenLabels=[['도마',-1.15,.25],['냄비',1.05,-1.7],['담을 그릇',1.05,1.85]].map(([name,x,z])=>{const el=document.createElement('span');el.className='cooking-label';el.textContent=name;el.hidden=true;app.appendChild(el);return {el,point:new T.Vector3(x,1.3,z)};});
  let cookingWork=null,cookingSaved=null,cookingPointer=null,cookingLastPhase='',cookingHandAt=0,cookingFeedbackKey='',cookingPourAt=-Infinity;
  let lastSignature='',lastRows=0,bedCenters=[],slotCenters=[],cropNodes=[],bedNodes=[],selected=-1,actionAt=0,activityAt=0,actionKind='';
  const BED_X=2.8,BED_Z=2.5;
  function bedPosition(i,rows){return [(i%3-1)*BED_X,0,(Math.floor(i/3)-(rows-1)/2)*BED_Z];}
  const farmerHome=new T.Vector3(),pendingActions=[],actionQueue=[];
  let farmerJob=null,motionState=S,motionDay=S.day,motionField=S.field,lastMotionTime=0,roaming=false,hasPosition=false;
  function setFarmerStatus(text=''){
    if(farmerStatus.textContent!==text)farmerStatus.textContent=text;
    farmerStatus.hidden=!text;
  }
  function restPose(){
    farmer.position.y=0;farmerBody.rotation.x=0;legs.forEach(leg=>leg.rotation.x=0);arms.forEach((arm,i)=>{arm.rotation.x=0;arm.rotation.y=0;arm.rotation.z=i?-.12:.12;});
    wateringCan.position.set(.48,.65,.13);wateringCan.rotation.x=0;
  }
  function resetActions(){
    pendingActions.length=0;actionQueue.length=0;farmerJob=null;lastSignature='';restPose();setTools('water');pickedItem.visible=false;seedBits.forEach(seed=>seed.visible=false);setFarmerStatus();
    if(typeof waterDrops!=='undefined')waterDrops.forEach(drop=>drop.visible=false);
  }
  function setTools(kind){wateringCan.visible=!inside&&kind==='water';seedPacket.visible=!inside&&kind==='plant';handBasket.visible=!inside&&kind==='harvest';}
  const jobLabels={plant:'씨앗을 심는 중',water:'물 주는 중',harvest:'수확하는 중'};
  function queueAction(kind,index,before){
    stopManual();roaming=false;
    const job={kind,index,before:{...before},applied:false};pendingActions.push(job);actionQueue.push(job);activityAt=performance.now();
    setFarmerStatus(`${index+1}번 밭 작업 대기 · ${actionQueue.length}개`);resizeView();return job;
  }
  function visualPlot(index){return pendingActions.find(job=>job.index===index&&!job.applied)?.before||fieldPlots()[index];}
  function commitVisual(job){
    job.applied=true;const at=pendingActions.indexOf(job);if(at>=0)pendingActions.splice(at,1);
    lastSignature='';sync();
    if(typeof Snd!=='undefined'){if(job.kind==='plant')Snd.plant();else if(job.kind==='water')Snd.water();else Snd.pop(job.before.crop);}
  }
  function navigation(){
    if(inside)return {bounds:{left:-3.5,right:3.5,back:-3.4,front:3.45},obstacles:[{left:-3.8,right:.2,back:-3.7,front:-2.45},{left:2.15,right:3.6,back:-3.7,front:-2.5},{left:-.25,right:2.05,back:-.5,front:1.1},{left:.45,right:1.35,back:1.2,front:2.05}]};
    const depth=(fieldRows()-1)*BED_Z/2;
    const obstacles=bedCenters.map(c=>({left:c.x-1.06,right:c.x+1.06,back:c.z-.88,front:c.z+.88}));
    if(S.field!=='greenhouse'){
      obstacles.push({left:2.3,right:6.6,back:-depth-6,front:-depth-2.4},{left:-9.5,right:-5.9,back:0,front:3.6},...extraObstacles);
      for(const [x,z] of [[-7,-5],[-5,-9],[8,-7],[7,0],[-8,3],[-11,-3],[12,-11],[-15,-12],[3,-14]])obstacles.push({left:x-.23,right:x+.23,back:z-.23,front:z+.23});
      for(let i=0;i<19;i++){const x=-12+i*1.28;if((x>2.1&&x<6.9)||Math.abs(x+4.4)<1.5)continue;obstacles.push({left:x-.1,right:x+1.27,back:-7.12,front:-6.88});}
    }
    return {obstacles,bounds:{left:S.field==='greenhouse'?-3.8:-34,right:S.field==='greenhouse'?3.8:34,back:S.field==='greenhouse'?-depth-1.3:-depth-30,front:depth+34}};
  }
  function walkingPath(destination){
    const {obstacles,bounds}=navigation();
    return FarmViewMath.walkPath(farmer.position,destination,obstacles,bounds).map(p=>new T.Vector3(p.x,0,p.z));
  }
  function beginFarmerJob(){
    const job=actionQueue.shift(),center=bedCenters[job.index];
    if(!center){const at=pendingActions.indexOf(job);if(at>=0)pendingActions.splice(at,1);return;}
    const stop=new T.Vector3(center.x,0,center.z+BED_Z/2);
    Object.assign(job,{phase:'walk',path:walkingPath(stop),step:0,elapsed:0});farmerJob=job;setTools(job.kind);
    if(job.kind==='harvest')clearChildren(basketContents);
    setFarmerStatus(`${job.index+1}번 밭으로 이동 중`);
  }
  function faceDirection(x,z,dt){
    const target=Math.atan2(x,z),delta=Math.atan2(Math.sin(target-farmer.rotation.y),Math.cos(target-farmer.rotation.y));
    farmer.rotation.y+=delta*Math.min(1,dt*14);
  }
  function moveFarmer(job,dt,t){
    let remaining=reduceMotion?Infinity:dt*3.5;
    while(job.step<job.path.length){
      const point=job.path[job.step],dx=point.x-farmer.position.x,dz=point.z-farmer.position.z,distance=Math.hypot(dx,dz);
      if(distance>.005)faceDirection(dx,dz,reduceMotion?1:dt);
      if(distance<=remaining){farmer.position.x=point.x;farmer.position.z=point.z;remaining-=distance;job.step++;}
      else{farmer.position.x+=dx/distance*remaining;farmer.position.z+=dz/distance*remaining;break;}
    }
    const stride=reduceMotion?0:Math.sin(t*.014)*.38;
    legs.forEach((leg,i)=>leg.rotation.x=(i?1:-1)*stride);arms[0].rotation.x=-stride*.65;
    farmer.position.y=reduceMotion?0:Math.abs(Math.sin(t*.014))*.035;
    wateringCan.rotation.x=reduceMotion?0:Math.sin(t*.014)*.04;
    return job.step>=job.path.length;
  }
  const nozzleWorld=new T.Vector3();
  const handWorld=new T.Vector3(),basketWorld=new T.Vector3();
  function harvestItem(parent,type){
    if(type==='carrot'){
      cylinder(parent,'#ed973c',0,0,0,.085,.005,.38,6);
      for(let k=0;k<3;k++){const m=blob(parent,'#6e9e45',(k-1)*.06,.23,0,.045,.13,.055);m.rotation.z=(k-1)*.45;}
    }else if(type==='lettuce'){
      for(let k=0;k<5;k++)blob(parent,k%2?'#8fb854':'#78a14a',Math.cos(k*2.4)*.09,.02+Math.sin(k)*.03,Math.sin(k*2.4)*.09,.14,.13,.13);
    }else if(type==='sunflower'){
      for(let k=0;k<8;k++)blob(parent,'#e6c353',Math.cos(k*Math.PI/4)*.16,.03+Math.sin(k*Math.PI/4)*.16,0,.09,.12,.05);
      blob(parent,'#806542',0,.03,.03,.11,.11,.05);
    }else{
      for(const x of [-.1,.1]){blob(parent,type==='paprika'?'#e4ae4c':type==='strawberry'?'#d56d62':'#d98054',x,.02,0,.12,.15,.12);blob(parent,'#6c954a',x,.17,0,.08,.035,.07);}
    }
  }
  function finishJob(){
    restPose();pickedItem.visible=false;seedBits.forEach(seed=>seed.visible=false);farmerJob=null;
    if(!actionQueue.length){farmerJob={phase:'return',path:walkingPath(farmerHome),step:0};setFarmerStatus('농장 일을 마치고 돌아가는 중');}
  }
  function animateHandWork(job,dt,t){
    job.elapsed+=dt;const center=bedCenters[job.index];if(!center){resetActions();return;}
    faceDirection(center.x-farmer.position.x,center.z-farmer.position.z,dt);
    const duration=job.phase==='sow'?1.9:1.55;
    if(job.phase==='sow'||job.phase==='pick'){
      const bend=reduceMotion?.45:Math.sin(Math.min(1,job.elapsed/duration)*Math.PI);
      farmerBody.rotation.x=bend*.72;arms[1].rotation.x=-.9-bend*.35;arms[0].rotation.x=-.35;
      farmer.updateMatrixWorld(true);handTip.getWorldPosition(handWorld);
      if(job.phase==='sow'){
        if(job.elapsed>=.65&&!job.applied)commitVisual(job);
        if(job.elapsed>=.25&&job.elapsed<1.25)seedBits.forEach(seed=>{
          const u=reduceMotion?.6:(job.elapsed*1.8+seed.userData.phase)%1;
          seed.visible=true;seed.position.set(handWorld.x+(center.x+(seed.userData.phase-.5)*.9-handWorld.x)*u,handWorld.y+(.36-handWorld.y)*u*u,handWorld.z+(center.z+.15-handWorld.z)*u);
        });
        if(job.elapsed>=duration)finishJob();
      }else{
        if(job.elapsed>=.65&&!job.applied){clearChildren(pickedItem);harvestItem(pickedItem,job.before.crop);pickedItem.visible=true;commitVisual(job);}
        if(pickedItem.visible)pickedItem.position.copy(handWorld);
        if(job.elapsed>=duration){job.phase='basket';job.elapsed=0;job.release=pickedItem.position.clone();restPose();setFarmerStatus(`${job.index+1}번 밭 수확물을 바구니에 담는 중`);}
      }
    }else{
      const u=Math.min(1,job.elapsed/.8);arms[1].rotation.x=-.8;arms[1].rotation.z=-u*.9;arms[0].rotation.x=-.45;
      farmer.updateMatrixWorld(true);basketContents.getWorldPosition(basketWorld);
      pickedItem.position.copy(job.release).lerp(basketWorld,u);pickedItem.position.y+=Math.sin(u*Math.PI)*.18;
      if(u>=1&&pickedItem.visible){pickedItem.visible=false;clearChildren(basketContents);harvestItem(basketContents,job.before.crop);basketContents.scale.setScalar(.85);}
      if(job.elapsed>=1.15)finishJob();
    }
  }
  const movementKeys=new Set();
  function stopManual(){movementKeys.clear();if(farmerJob?.phase==='roam'){farmerJob=null;restPose();}}
  function doorPoint(){return new T.Vector3(4.85,0,-(fieldRows()-1)*BED_Z/2-1.7);}
  function currentRegion(){
    if(inside)return '우리 집';const {x,z}=farmer.position;
    return x< -12&&z<0?'과수원':x< -12&&z>7?'연못 쉼터':x>11&&z>7?'들꽃 들판':x>10&&z< -10?'숲길':'농장';
  }
  function visitHome(){
    if(inside){leaveHome();return;}
    walkMap.hidden=true;walkTo(doorPoint(),enterHome);setFarmerStatus('우리 집 현관으로 걸어가는 중');
  }
  function enterHome(){
    if(inside)return;
    outdoorVisit={position:farmer.position.clone(),yaw:viewYaw,tilt:viewTilt,zoom:viewZoom,roaming};
    resetActions();stopManual();inside=true;roaming=false;
    world.remove(farmer);scene.add(farmer);farmer.position.set(-1.25,0,2.65);farmer.rotation.y=Math.PI;farmer.scale.setScalar(.92);
    world.visible=false;beds.visible=false;decor.visible=false;plants.visible=false;interior.visible=true;scene.userData.indoor=true;
    viewYaw=.12;viewTilt=.65;viewZoom=1;homeButton.textContent='🚪 농장으로 나가기';homeActions.hidden=false;walkMap.hidden=true;
    document.body.classList.add('farm-inside');setTools('none');setCooking(0,S.kitchen?.lastRecipe||'');scene.background.set('#e7ddca');sun.intensity=2.1;ambient.intensity=2.4;activityAt=performance.now();resizeView();
    setFarmerStatus('우리 집에 왔어요 · 부엌에서 수확물로 요리해 보세요');
  }
  function leaveHome(){
    if(!inside)return;
    if(cookingWork)endCooking();
    if(sheetOpen==='kitchen'&&typeof closeSheet==='function')closeSheet();
    resetActions();stopManual();inside=false;cookingHeat=0;spoon.visible=false;steam.forEach(puff=>puff.visible=false);
    scene.remove(farmer);world.add(farmer);world.visible=true;beds.visible=true;decor.visible=true;plants.visible=true;interior.visible=false;scene.userData.indoor=false;
    farmer.position.copy(outdoorVisit?.position||doorPoint());viewYaw=outdoorVisit?.yaw??.32;viewTilt=outdoorVisit?.tilt??.63;viewZoom=outdoorVisit?.zoom??1;roaming=outdoorVisit?.roaming??false;
    homeButton.textContent='🏡 집으로';homeActions.hidden=true;document.body.classList.remove('farm-inside');setTools('water');activityAt=performance.now();lastSignature='';resizeView();
  }
  function visitKitchen(){
    if(!inside)return;
    walkTo(new T.Vector3(-2.65,0,-1.65),()=>{if(inside&&typeof openSheet==='function')openSheet('kitchen');});setFarmerStatus('조리대 앞으로 걸어가는 중');
  }
  function setCooking(step,id=''){
    cookingHeat=inside&&step===2?(['lettuceSalad','strawberryBowl'].includes(id)?1:2):0;activityAt=performance.now();
    const color=id==='carrotSoup'?'#dfa151':id==='lettuceSalad'?'#8eaf5c':id==='strawberryBowl'?'#cf7a70':'#c98658';mealFood.material=mat(color);
    mealPlate.visible=inside&&Object.values(S.kitchen?.dishes||{}).some(n=>n>0);
    const last=S.kitchen?.lastRecipe||id;
    if(Object.hasOwn(MEAL_RECIPES,last)&&mealLook!==last){
      mealLook=last;clearChildren(mealDetail);mealFood.visible=!['lettuceSalad','strawberryBowl','stuffedPepper'].includes(last);
      const types=Object.keys(MEAL_RECIPES[last].ingredients);
      if(last==='stuffedPepper'){for(let i=0;i<3;i++){const a=i/3*Math.PI*2;pepperCup(mealDetail,Math.cos(a)*.27,Math.sin(a)*.27,true);}}
      else{const n=['tomatoSoup','carrotSoup'].includes(last)?3:12;for(let i=0;i<n;i++){const a=i*2.39996,r=Math.sqrt((i+.5)/n)*.4;const m=cookingFood(mealDetail,types[i%types.length],Math.cos(a)*r,(i%3)*.025,Math.sin(a)*r,true);m.rotation.y=a;}garnish(mealDetail,last);}
    }
  }
  function startCooking(id){
    if(!inside||!active||typeof createKitchenWork!=='function'||!Object.hasOwn(MEAL_RECIPES,id))return false;
    if(cookingWork)endCooking();
    cookingSaved={position:farmer.position.clone(),rotation:farmer.rotation.y};resetActions();stopManual();
    cookingWork=createKitchenWork(id,step=>cookingStep(id,step));cookingLastPhase='';cookingPointer=null;
    interior.visible=false;cookingBench.visible=true;farmer.position.set(-.8,0,2.55);farmer.rotation.y=Math.PI;farmer.scale.setScalar(.85);setTools('none');
    cookingHud.hidden=false;cookingSurface.hidden=false;document.body.classList.add('farm-cooking');
    cookingTitle.textContent=MEAL_RECIPES[id].name;cookingExit.textContent='요리 그만두기';
    cookingPot.scale.setScalar(1);hotPot.visible=!cookingWork.raw;coldBowl.visible=cookingWork.raw;burner.visible=!cookingWork.raw;
    potFood.position.y=cookingWork.raw?.15:.365;stirGuide.position.y=cookingWork.raw?.32:.43;cookingVisualKey='';cookingFeedbackKey='';cookingPourAt=-Infinity;
    const color=id==='carrotSoup'?'#e0a251':id==='lettuceSalad'?'#91b75d':id==='strawberryBowl'?'#d56d65':'#c98257';
    soupSurface.material=mat(color);servedFood.material=mat(color);kitchenLabels[1].el.textContent=cookingWork.raw?'섞을 그릇':'냄비';
    kitchenLabels.forEach(({el})=>el.hidden=false);updateCookingWork();resizeView();cookingSurface.focus?.({preventScroll:true});return true;
  }
  function endCooking(showRecipes=false){
    if(!cookingWork)return;
    const done=cookingWork.phase==='done';cookingWork=null;cookingPointer=null;
    if(typeof cancelCooking==='function')cancelCooking();
    cookingBench.visible=false;foodTravel.visible=false;interior.visible=inside;cookingHud.hidden=true;cookingSurface.hidden=true;
    kitchenLabels.forEach(({el})=>el.hidden=true);document.body.classList.remove('farm-cooking');
    if(cookingSaved){farmer.position.copy(cookingSaved.position);farmer.rotation.y=cookingSaved.rotation;}cookingSaved=null;
    restPose();setCooking(0,S.kitchen?.lastRecipe||'');resizeView();
    setFarmerStatus(done?'직접 만든 요리를 식탁에 놓았어요':'요리를 멈췄어요 · 재료는 그대로예요');
    if(showRecipes&&inside&&typeof openSheet==='function')openSheet('kitchen');
  }
  function cookingFood(parent,type,x=0,y=0,z=0,small=false){
    const g=group(parent,x,y,z);g.userData.crop=type;g.userData.sliced=small;
    if(type==='lettuce'){
      foodLeaf(g,small?'#81aa51':'#83ad53',0,.02,0,small?.42:.85,x*2.7,true);
      if(!small)foodLeaf(g,'#a0be68',.05,.04,-.025,.7,-.25,true);
    }else if(type==='tomato'){
      if(small){
        cylinder(g,'#be634b',0,.025,0,.14,.14,.05,14);cylinder(g,'#e7946c',0,.052,0,.12,.12,.006,14);
        for(let k=0;k<3;k++){const a=k/3*Math.PI*2;blob(g,'#cf7250',Math.cos(a)*.064,.058,Math.sin(a)*.064,.036,.006,.029);blob(g,'#f0d49b',Math.cos(a+.2)*.075,.065,Math.sin(a+.2)*.075,.009,.005,.018);}
      }else{
        blob(g,'#ce7653',0,.15,0,.18,.17,.18,true);
        for(let k=0;k<5;k++)foodLeaf(g,'#668b47',0,.3,0,.16,k/5*Math.PI*2,false);
        cylinder(g,'#67894a',0,.325,0,.018,.024,.06,6);
      }
    }else if(type==='carrot'){
      if(small){
        cylinder(g,'#ce853b',0,.026,0,.125,.125,.055,14);cylinder(g,'#edb55f',0,.056,0,.108,.108,.008,14);cylinder(g,'#dc9b49',0,.062,0,.045,.045,.004,12);
      }else{
        const root=cylinder(g,'#df9a47',0,.12,0,.11,.015,.55,10);root.rotation.x=-Math.PI/2;
        for(let k=0;k<3;k++)foodLeaf(g,k%2?'#84a856':'#6c944b',(k-1)*.035,.14,-.32,.31,(k-1)*.6,false);
        for(let k=0;k<3;k++)box(g,'#c8873e',0,.22,-.16+k*.13,.095,.008,.013);
      }
    }else if(type==='strawberry'){
      blob(g,'#cc6d61',0,small?.06:.16,0,small?.14:.16,small?.065:.19,small?.115:.15,true);
      if(small)blob(g,'#edb7a0',0,.12,.01,.1,.008,.075);
      for(let k=0;k<5;k++){const a=k*2.4;blob(g,'#edce91',Math.cos(a)*.1,small?.11:.21+Math.sin(k)*.06,Math.sin(a)*.085,.009,.008,.014);}
      if(!small)for(let k=0;k<4;k++)foodLeaf(g,'#729748',0,.33,0,.2,k/4*Math.PI*2,false);
    }else if(type==='paprika'){
      if(small){if(!geo.has('pepperSlice'))geo.set('pepperSlice',new T.TorusGeometry(.1,.032,5,12));const ring=mesh(g,geo.get('pepperSlice'),'#dbaf56',0,.045,0);ring.rotation.x=Math.PI/2;blob(g,'#efcf8e',.07,.042,0,.025,.016,.04);}
      else{for(let k=0;k<4;k++){const a=k/4*Math.PI*2;blob(g,k%2?'#e1b65d':'#cf9c48',Math.cos(a)*.075,.18,Math.sin(a)*.075,.11,.19,.12,true);}cylinder(g,'#72894a',0,.4,0,.025,.04,.12,6);}
    }
    return g;
  }
  function pepperCup(parent,x,z,filled=true){
    const g=group(parent,x,.02,z);turned(g,'#d7a650',[[0,0],[.1,0],[.17,.08],[.19,.2],[.16,.21],[.13,.1],[0,.065]],0,0,0,16);
    if(filled)for(let k=0;k<3;k++){const food=cookingFood(g,'tomato',Math.sin(k*2.4)*.055,.17,Math.cos(k*2.4)*.055,true);food.scale.setScalar(.55);}
    return g;
  }
  function garnish(parent,id){
    if(['tomatoSoup','carrotSoup','gardenStew'].includes(id)){
      for(let k=0;k<3;k++)foodLeaf(parent,'#799e50',.05+k*.035,.025,-.05,.2,k*2.2,false);
      if(id!=='gardenStew'){const swirl=mesh(parent,new T.TorusGeometry(.23,.013,4,22),'#e9cb96',0,.013,0);swirl.rotation.x=Math.PI/2;swirl.scale.x=1.3;}
    }
  }
  let cookingVisualKey='';
  function updateCookingWork(){
    const w=cookingWork;if(!w)return;activityAt=performance.now();
    const count=Math.min(2,Math.floor(Math.abs(w.angle)/Math.PI/2+.0001));
    const messages={cut:`재료 위를 짧게 그어 썰어요 · 어느 방향이든 좋아요 · ${w.cuts}/4번`,load:`손질한 재료를 받쳐 ${w.raw?'오른쪽 그릇':'냄비'} 안으로 옮겨요`,mix:w.fillMode?`도마의 토마토 속을 파프리카 안에 채워요 · ${w.fills}/3번`:`${w.raw?'그릇':'냄비'} 가장자리를 따라 크게 두 바퀴 ${w.raw?'섞어요':'저어요'} · ${count}/2바퀴`,plate:`${w.raw||w.fillMode?'집게로 음식을':'국자로 요리를'} 떠서 앞쪽 그릇에 옮겨요 · ${w.portions}/3번`,done:'따뜻한 식탁에 놓을 요리 한 접시가 완성됐어요.',cancelled:'요리를 이어갈 수 없어요. 재료를 확인해 주세요.'};
    const text=w.feedback||messages[w.phase];if(cookingInstruction.textContent!==text)cookingInstruction.textContent=text;
    cookingInstruction.classList.toggle('cooking-feedback',!!w.feedback);
    cookingDetails.textContent=Object.entries(MEAL_RECIPES[w.id].ingredients).map(([crop,n])=>`${CROPS[crop].name||crop} ${n}개`).join(' · ');
    cookingSurface.setAttribute('aria-label',`요리 조리대 · ${text} · 방향키로 손 이동, 스페이스로 잡기와 놓기`);
    const progress={cut:w.cuts/4*25,load:25,mix:40+(w.fillMode?w.fills/3:Math.min(1,Math.abs(w.angle)/(Math.PI*4)))*30,plate:70+w.portions/3*30,done:100,cancelled:0}[w.phase];
    cookingProgress.style.setProperty?.('--cooking-progress',progress+'%');cookingProgress.setAttribute('aria-valuenow',String(Math.round(progress)));cookingProgress.setAttribute('aria-label','요리 진행');
    cookingExit.textContent=w.phase==='done'?'식탁으로 돌아가기':'요리 그만두기';
    const stepIndex={cut:0,load:1,mix:2,plate:3,done:4}[w.phase]??0;
    stepNodes.forEach((el,i)=>{el.classList.toggle('active',i===stepIndex);el.classList.toggle('done',i<stepIndex);});stepNodes[2].textContent='3 '+(w.fillMode?'속 채우기':w.raw?'섞기':'끓이기');
    kitchenLabels.forEach(({el},i)=>el.classList.toggle('active',w.phase==='cut'?i===0:w.phase==='plate'?i===2:i===1));
    if(w.phase!==cookingLastPhase){
      if(cookingLastPhase==='load'&&w.phase==='mix'){
        clearChildren(foodTravel);for(let i=0;i<5;i++){const m=cookingFood(foodTravel,Object.keys(MEAL_RECIPES[w.id].ingredients)[i%Object.keys(MEAL_RECIPES[w.id].ingredients).length],Math.sin(i*2.4)*.18,0,Math.cos(i*2.4)*.18,true);m.scale.setScalar(.7);}cookingPourAt=performance.now();foodTravel.visible=true;
      }
      cookingLastPhase=w.phase;cookingSurface.dataset.phase=w.phase;
    }
    const key=[w.id,w.cuts,w.phase,w.fills,w.portions,w.grab?.phase||''].join('/');
    if(key!==cookingVisualKey){
      cookingVisualKey=key;clearChildren(cookingPieces);clearChildren(potFood);clearChildren(plateFood);clearChildren(plateGarnish);clearChildren(servingCarry);
      const types=Object.keys(MEAL_RECIPES[w.id].ingredients),remaining=Math.max(0,3-w.portions-(w.phase==='plate'&&w.grab?1:0));
      if(w.fillMode&&w.phase==='mix'){
        for(let i=0;i<(3-w.fills-(w.grab?1:0))*3;i++){const m=cookingFood(cookingPieces,'tomato',(i%3-1)*.28,.02,(Math.floor(i/3)-1)*.2,true);m.scale.setScalar(.8);}
      }else{
        const items=[[-.42,-.3],[.37,-.27],[-.34,.3],[.38,.28]],split=new Map();
        for(const mark of w.cutMarks){let nearest=-1,best=Infinity;items.forEach(([x,z],i)=>{const d=Math.hypot(x-(mark.x+1.15),z-(mark.z+.75));if(!split.has(i)&&d<best){best=d;nearest=i;}});if(nearest>=0)split.set(nearest,mark.angle);}
        items.forEach(([x,z],i)=>{
          if(!split.has(i)){const item=cookingFood(cookingPieces,types[i%types.length],x,.02,z,false);item.scale.setScalar(.85);return;}
          const angle=split.get(i);for(let k=0;k<4;k++){const a=angle+k*Math.PI/2,r=.105+(k%2)*.025;const item=cookingFood(cookingPieces,types[i%types.length],x+Math.cos(a)*r,.02,z+Math.sin(a)*r,true);item.rotation.y=angle+k*.16;item.scale.setScalar(.78);}
        });
      }
      if(w.fillMode){
        for(let i=0;i<remaining;i++){const a=i/3*Math.PI*2;pepperCup(potFood,Math.cos(a)*.28,Math.sin(a)*.28,w.phase!=='mix'||i<w.fills);}
        for(let i=0;i<w.portions;i++){const a=i/3*Math.PI*2;pepperCup(plateFood,Math.cos(a)*.27,Math.sin(a)*.27,true);}
        if(w.phase==='mix'){for(let i=0;i<3;i++){const m=cookingFood(servingCarry,'tomato',Math.sin(i*2.4)*.1,.02,Math.cos(i*2.4)*.1,true);m.scale.setScalar(.7);}}else pepperCup(servingCarry,0,0,true);servingCarry.scale.setScalar(.8);
      }else{
        for(let i=0;i<remaining*4;i++){const a=i*2.39996,r=Math.sqrt((i+.5)/12)*.39;const m=cookingFood(potFood,types[i%types.length],Math.cos(a)*r,.015+(i%3)*.025,Math.sin(a)*r,true);m.rotation.y=a;}
        const pureSoup=['tomatoSoup','carrotSoup'].includes(w.id),n=pureSoup?Math.min(3,w.portions):w.portions*4;
        for(let i=0;i<n;i++){const a=i*2.39996,r=Math.sqrt((i+.5)/Math.max(1,n))*.4;const m=cookingFood(plateFood,types[i%types.length],Math.cos(a)*r,.015+(i%3)*.025,Math.sin(a)*r,true);m.rotation.y=a;m.scale.setScalar(pureSoup?.6:1);}
        servingCarry.scale.setScalar(1);for(let i=0;i<3;i++){const m=cookingFood(servingCarry,types[i%types.length],Math.sin(i*2.4)*.075,0,Math.cos(i*2.4)*.075,true);m.scale.setScalar(.6);}
      }
      if(!w.raw&&!w.fillMode)cylinder(servingCarry,soupSurface.material,0,.005,0,.135,.135,.009,14);
      if(w.phase==='done')garnish(plateGarnish,w.id);
    }
    const fillCarrying=w.fillMode&&w.phase==='mix'&&!!w.grab,loading=w.phase==='load'&&!!w.grab;
    cookingPieces.visible=['cut','load'].includes(w.phase)||w.fillMode&&w.phase==='mix';potFood.visible=['mix','plate','done'].includes(w.phase)&&w.portions<3;
    soupSurface.visible=potFood.visible&&!w.raw&&!w.fillMode&&potFood.children.length>0;soupSurface.position.y=.2+.15*(3-w.portions-(w.phase==='plate'&&w.grab?1:0))/3;
    servedFood.visible=w.portions>0&&!w.raw&&!w.fillMode;servedFood.scale.setScalar(.45+w.portions/3*.55);plateFood.visible=w.portions>0;
    cookingFlames.visible=!w.raw&&(!w.fillMode||w.fills>=3)&&['mix','plate'].includes(w.phase)&&potFood.children.length>0;
    cutGuide.visible=w.phase==='cut'&&w.cuts===0;stirGuide.visible=w.phase==='mix'&&!w.fillMode;cookingTarget.visible=['load','mix','plate'].includes(w.phase);
    cookingTarget.position.z=w.phase==='plate'?1.05:-.65;
    kitchenKnife.visible=w.phase==='cut';kitchenLadle.visible=w.phase==='mix'&&!w.fillMode||w.phase==='plate'&&!w.raw&&!w.fillMode;
    saladTongs.visible=w.phase==='plate'&&(w.raw||w.fillMode);prepTray.visible=loading||fillCarrying;
    servingCarry.visible=(w.phase==='plate'||w.phase==='mix'&&w.fillMode)&&!!w.grab;hand.visible=['cut','mix','plate'].includes(w.phase)||loading;
    if(loading)cookingPieces.position.set(w.cursor.x,1.63,w.cursor.z);else cookingPieces.position.set(-1.15,1.3,-.75);
    kitchenTool.visible=['cut','load','mix','plate'].includes(w.phase);kitchenTool.position.set(w.cursor.x,w.phase==='cut'?(w.grab?1.24:1.4):(w.grab?1.55:1.7),w.cursor.z);
    // Either blade orientation cuts the same line. Keep the grip toward the farmer.
    kitchenTool.rotation.y=w.phase==='cut'?(Math.sin(w.cutAngle)>0?w.cutAngle-Math.PI:w.cutAngle):0;
    kitchenKnife.rotation.z=0;
    hand.position.set(w.phase==='cut'?.53:loading||fillCarrying?1:.13,w.phase==='cut'?.27:.1,w.phase==='cut'?0:(loading||fillCarrying)?.4:.65);
    if(w.grab){cookingHandAt=performance.now();farmerBody.rotation.x=.2;arms[1].rotation.x=-1.6;arms[1].rotation.z=(w.cursor.x+.8)*-.18;arms[0].rotation.x=-.7;}
    potFood.rotation.y=w.fillMode?0:w.angle*.6;
    const feedbackKey=[w.cuts,w.phase,w.fills,w.portions].join('/');
    if(feedbackKey!==cookingFeedbackKey){if(cookingFeedbackKey&&typeof Snd!=='undefined')Snd.kitchen?.(w.phase==='done'?'done':w.phase==='cut'?'cut':'place');cookingFeedbackKey=feedbackKey;}
    if(w.phase==='cancelled')endCooking(true);
  }
  const cookingRay=new T.Raycaster(),cookingHit=new T.Vector3();
  function cookingPoint(event){
    cookingRay.setFromCamera(new T.Vector2(event.clientX/innerWidth*2-1,1-event.clientY/innerHeight*2),camera);
    const ray=cookingRay.ray,distance=(1.35-ray.origin.y)/ray.direction.y;
    if(!Number.isFinite(distance)||distance<0)return null;
    cookingHit.copy(ray.direction).multiplyScalar(distance).add(ray.origin);return {x:cookingHit.x,z:cookingHit.z};
  }
  cookingSurface.addEventListener('pointerdown',event=>{
    if(!cookingWork||cookingPointer!==null||event.button>0)return;
    event.preventDefault();event.stopPropagation();
    if(cookingWork.down(cookingPoint(event))){cookingPointer=event.pointerId;cookingSurface.setPointerCapture?.(event.pointerId);}updateCookingWork();
  });
  cookingSurface.addEventListener('pointermove',event=>{
    if(!cookingWork||event.pointerId!==cookingPointer)return;
    event.preventDefault();event.stopPropagation();cookingWork.move(cookingPoint(event));updateCookingWork();
  });
  cookingSurface.addEventListener('pointerup',event=>{
    if(!cookingWork||event.pointerId!==cookingPointer)return;
    event.preventDefault();event.stopPropagation();cookingWork.up(cookingPoint(event));cookingPointer=null;updateCookingWork();
  });
  const releaseCooking=()=>{cookingWork?.release();cookingPointer=null;};
  cookingSurface.addEventListener('pointercancel',releaseCooking);cookingSurface.addEventListener('lostpointercapture',releaseCooking);addEventListener('blur',releaseCooking);
  cookingSurface.addEventListener('keydown',event=>{
    const w=cookingWork;if(!w)return;
    if(event.key==='Escape'){event.preventDefault();endCooking(true);return;}
    if(event.key===' '){event.preventDefault();if(event.repeat)return;w.grab?w.up(w.cursor):w.down(w.cursor);updateCookingWork();return;}
    const delta={ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowUp:[0,-.2],ArrowDown:[0,.2]}[event.key];
    if(delta){event.preventDefault();event.stopPropagation();w.move({x:Math.max(-2.3,Math.min(2.3,w.cursor.x+delta[0])),z:Math.max(-1.65,Math.min(1.8,w.cursor.z+delta[1]))});updateCookingWork();}
  });
  cookingExit.addEventListener('click',()=>endCooking(cookingWork?.phase!=='done'));
  function animateKitchen(t){
    if(cookingWork){
      const w=cookingWork;
      const hot=!w.raw&&(!w.fillMode||w.fills>=3)&&['mix','plate','done'].includes(w.phase);
      cookingFlames.visible=hot&&w.phase!=='done'&&potFood.children.length>0;
      cookingPuffs.forEach((puff,i)=>{puff.visible=hot&&(w.phase==='done'||potFood.children.length>0);if(puff.visible){const u=(t*.0005+i/4)%1;puff.position.set(1.05+Math.sin(i*2)*u*.17,1.62+u*.55,w.phase==='done'?1.05:-.65);puff.scale.set(.055,.08,.055).multiplyScalar(.5+u);}});
      cookingBubbles.forEach((bubble,i)=>{bubble.visible=hot&&!w.fillMode&&w.phase!=='done'&&soupSurface.visible;if(bubble.visible){const u=(t*.0012+i*.17)%1;bubble.position.y=soupSurface.position.y+.01;bubble.scale.setScalar(.6+Math.sin(u*Math.PI)*.7);}});
      const pour=(t-cookingPourAt)/500;foodTravel.visible=pour>=0&&pour<1;
      if(foodTravel.visible){foodTravel.position.set(1.05,1.9-Math.min(1,pour)*.43,-.65);foodTravel.rotation.z=Math.sin(pour*Math.PI)*.2;foodTravel.scale.setScalar(1-pour*.3);}
      spoon.visible=false;
      if(t-cookingHandAt>300&&!w.grab){arms[1].rotation.x=-.6;farmerBody.rotation.x=.07;}
      return !!w.grab||foodTravel.visible||hot;
    }
    steam.forEach((puff,i)=>{puff.visible=inside&&cookingHeat===2;if(puff.visible){const u=(t*.00065+i/5)%1;puff.position.set(-2.7+Math.sin(i*2)*u*.15,1.8+u*.9,-2.76);puff.scale.set(.07,.1,.07).multiplyScalar(.5+u);}});
    spoon.visible=inside&&cookingHeat===2;
    if(inside){mealPlate.visible=Object.values(S.kitchen?.dishes||{}).some(n=>n>0);if(cookingHeat){farmer.rotation.y=Math.PI;arms[1].rotation.x=-2;arms[1].rotation.y=Math.sin(t*.004)*.2;spoon.rotation.x=2.6;farmerBody.rotation.x=.1;}else{arms[1].rotation.y=0;if(!farmerJob&&!movementKeys.size)restPose();}}
    return inside&&cookingHeat>0;
  }
  homeButton.addEventListener('click',visitHome);mapButton.addEventListener('click',()=>{walkMap.hidden=!walkMap.hidden;});
  homeActions.addEventListener('click',event=>{if(event.target.closest('#openKitchenBtn'))visitKitchen();});
  walkMap.addEventListener('click',event=>{
    const id=event.target.closest('[data-walk-place]')?.dataset.walkPlace;if(!id)return;walkMap.hidden=true;
    if(id==='close')return;if(id==='home'){visitHome();return;}
    const places={farm:[-4.3,3.3,'농장'],orchard:[-18,-9,'과수원'],pond:[-13,18,'연못 쉼터'],meadow:[20,17,'들꽃 들판'],woods:[18,-19,'숲길']},place=places[id];
    if(place){walkTo(new T.Vector3(place[0],0,place[1]),()=>setFarmerStatus(`${place[2]}에 도착했어요 · 자유롭게 둘러보세요`));setFarmerStatus(`${place[2]}${['농장','과수원','들꽃 들판'].includes(place[2])?'으로':'로'} 걸어가는 중`);}
  });
  function walkTo(point,onArrive=null){
    if(!active||sheetOpen||popAnchor||cookingWork)return;
    resetActions();stopManual();roaming=true;lastSignature='';sync();
    const path=walkingPath(point);if(!path.length){setFarmerStatus('이곳으로는 갈 수 없어요');return;}
    farmerJob={kind:'manual',phase:'roam',path,step:0,onArrive};setTools('water');setFarmerStatus('산책 중 · 밭을 누르면 농장 일을 해요');activityAt=performance.now();
  }
  function advanceManual(dt,t){
    if(sheetOpen||popAnchor){stopManual();return false;}
    if(movementKeys.size){
      const inputX=(movementKeys.has('right')?1:0)-(movementKeys.has('left')?1:0),inputZ=(movementKeys.has('down')?1:0)-(movementKeys.has('up')?1:0),length=Math.hypot(inputX,inputZ)||1;
      const dx=(Math.cos(viewYaw)*inputX+Math.sin(viewYaw)*inputZ)/length*dt*3.1,dz=(-Math.sin(viewYaw)*inputX+Math.cos(viewYaw)*inputZ)/length*dt*3.1;
      const {obstacles,bounds}=navigation(),next=farmer.position.clone();
      const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.12));
      for(let step=0;step<steps;step++){
        if(FarmViewMath.walkable(next.x+dx/steps,next.z,obstacles,bounds))next.x+=dx/steps;
        if(FarmViewMath.walkable(next.x,next.z+dz/steps,obstacles,bounds))next.z+=dz/steps;
      }
      moveFarmer({path:[next],step:0},dt,t);return true;
    }
    if(farmerJob?.phase==='roam'){
      if(moveFarmer(farmerJob,dt,t)){const arrived=farmerJob.onArrive;farmerJob=null;restPose();setFarmerStatus();if(arrived)arrived();}return true;
    }
    return false;
  }
  function animateFarmer(t){
    const dt=Math.max(0,Math.min(.75,(t-lastMotionTime)/1000));lastMotionTime=t;
    if(cookingWork)return false;
    waterDrops.forEach(drop=>drop.visible=false);seedBits.forEach(seed=>seed.visible=false);
    if(advanceManual(dt,t))return true;
    if(!farmerJob&&actionQueue.length)beginFarmerJob();
    const job=farmerJob;
    if(!job)return false;
    if(job.phase==='walk'||job.phase==='return'){
      if(moveFarmer(job,dt,t)){
        restPose();
        if(job.phase==='return'){farmerJob=null;farmer.rotation.y=-.22;setTools('water');setFarmerStatus();return false;}
        job.phase=job.kind==='water'?'pour':job.kind==='plant'?'sow':'pick';job.elapsed=0;setFarmerStatus(`${job.index+1}번 밭에서 ${jobLabels[job.kind]}`);
      }
    }
    if(job.phase==='pour'){
      job.elapsed+=dt;
      const center=bedCenters[job.index];if(!center){resetActions();return false;}
      faceDirection(center.x-farmer.position.x,center.z-farmer.position.z,dt);
      const pose=Math.min(1,job.elapsed/.3,Math.max(0,(1.85-job.elapsed)/.3));
      arms[1].rotation.x=-pose*1.3;arms[0].rotation.x=-pose*.25;
      wateringCan.position.set(.45,.65+pose*.35,.13+pose*.25);wateringCan.rotation.x=pose*.55;
      if(job.elapsed>=.3&&!job.applied)commitVisual(job);
      farmer.updateMatrixWorld(true);spoutTip.getWorldPosition(nozzleWorld);
      if(job.elapsed>=.3&&job.elapsed<1.55){
        const landX=center.x+Math.sin(t*.004)*.25,landZ=center.z+.25+Math.cos(t*.004)*.18;
        waterDrops.forEach(drop=>{
          const u=reduceMotion?.55:(t*.0017+drop.userData.phase)%1;
          drop.visible=true;
          drop.position.set(nozzleWorld.x+(landX-nozzleWorld.x)*u+Math.sin(drop.userData.angle)*u*.07,
            nozzleWorld.y+(.36-nozzleWorld.y)*u*u,nozzleWorld.z+(landZ-nozzleWorld.z)*u);
        });
      }
      if(job.elapsed>=1.85)finishJob();
    }
    if(job.phase==='sow'||job.phase==='pick'||job.phase==='basket')animateHandWork(job,dt,t);
    return true;
  }
  function clearChildren(g){while(g.children.length)g.remove(g.children[g.children.length-1]);}
  function leaf(p,x,y,z,s,angle=0,color='#739f43'){
    const m=blob(p,color,x,y,z,s*.38,s*.09,s*.8);m.rotation.z=angle;m.rotation.y=angle*.45;return m;
  }
  function seedling(g,scale){
    cylinder(g,'#6b8e3f',0,.12,0,.022,.026,.25,5);
    leaf(g,-.12,.22,0,.23,.5,'#86ae56');leaf(g,.12,.25,0,.25,-.5,'#729f43');g.scale.setScalar(scale);
  }
  function crop(g,type,stage){
    const max=CROPS[type].stages,ratio=stage/max,ripe=stage>=max;
    if(stage===0){for(const x of [-.43,0,.43])blob(g,'#8d704b',x,.07,0,.18,.075,.13);return;}
    if(ratio<.4){for(const x of [-.4,0,.4]){const s=group(g,x,0,0);seedling(s,.8+ratio);}return;}
    const scale=.53+ratio*.47;
    const leafCols=['#8eb454','#719c43','#a4c66a','#7faa48'];
    if(type==='lettuce'){
      for(const [x,z] of [[-.4,.15],[.4,.15],[0,-.3]]){
        const h=group(g,x,0,z);h.scale.setScalar(scale);
        for(let j=0;j<7;j++){const a=j/7*Math.PI*2;blob(h,leafCols[j%4],Math.cos(a)*.18,.25+(j%2)*.04,Math.sin(a)*.16,.24,.25,.22,true);}
        blob(h,'#a5c867',0,.38,0,.25,.26,.25,true);
      }
    }else if(type==='carrot'){
      for(const [x,z] of [[-.42,.2],[.38,.2],[0,-.3]]){
        const h=group(g,x,0,z);h.scale.setScalar(scale);
        if(ratio>.65)cylinder(h,ripe?'#e1943b':'#c2934b',0,.11,0,.16,.12,.2,6);
        for(let j=0;j<5;j++){const a=j/5*Math.PI*2;beam(h,'#59834d',[0,.16,0],[Math.cos(a)*.18,.5+(j%2)*.13,Math.sin(a)*.18],.035);leaf(h,Math.cos(a)*.14,.48,Math.sin(a)*.14,.25,a,'#648d4e');}
      }
    }else if(type==='tomato'||type==='paprika'){
      const h=group(g,0,0,0);h.scale.setScalar(scale);
      beam(h,'#a28561',[-.47,0,-.3],[-.47,1.45,-.3],.065);beam(h,'#a28561',[.47,0,-.3],[.47,1.45,-.3],.065);beam(h,'#aa8e6a',[-.55,1.45,-.3],[.55,1.45,-.3],.06);
      beam(h,'#577f3d',[0,0,0],[.05,1.32,0],.05);
      for(let j=0;j<7;j++){const side=j%2?1:-1,y=.3+j*.145;beam(h,'#5a833e',[0,y,0],[side*.32,y+.13,.02],.025);leaf(h,side*.29,y+.15,.02,.31,side*.48,leafCols[j%4]);}
      if(ratio>.6){
        for(const [x,y,z] of [[-.23,.6,.16],[.22,.87,.12],[-.18,1.08,.12],[.25,.43,.09]]){
          const c=ripe?(type==='tomato'?'#ce5e3c':'#d7a14b'):'#82a74b';
          if(type==='paprika')for(let j=0;j<3;j++)blob(h,c,x+(j-1)*.065,y,z,.11,.17,.13,true);
          else blob(h,c,x,y,z,.15,.15,.15,true);
          leaf(h,x,y+.14,z,.09,0,'#60843c');
        }
      }
    }else if(type==='strawberry'){
      for(let j=0;j<7;j++){const a=j/7*Math.PI*2;leaf(g,Math.cos(a)*.25,.23,Math.sin(a)*.24,.32*scale,a,leafCols[j%4]);}
      if(ratio>.6)for(const [x,z] of [[-.32,.22],[.24,.24],[.15,-.21]]){
        const c=ripe?'#c95345':'#e4d9ad';const b=blob(g,c,x,.22,z,.13,.17,.13,true);b.rotation.z=.2;
        if(ripe)for(let k=0;k<3;k++)blob(g,'#e9c78a',x+(k-1)*.05,.24+(k%2)*.06,z+.115,.011,.016,.01);
      }
    }else if(type==='sunflower'){
      const h=group(g,0,0,0);h.scale.setScalar(scale);
      beam(h,'#6a8c3d',[0,0,0],[0,1.6,0],.065);
      for(let j=0;j<4;j++)leaf(h,(j%2?1:-1)*.22,.45+j*.23,0,.35,j%2?.5:-.5,leafCols[j]);
      if(ratio>.68){
        const flower=group(h,0,1.56,.04);flower.rotation.y=.2;
        for(let j=0;j<11;j++){const a=j/11*Math.PI*2;const p=blob(flower,ripe?'#eac45b':'#a7b35e',Math.cos(a)*.32,Math.sin(a)*.32,0,.15,.22,.07);p.rotation.z=a-Math.PI/2;}
        blob(flower,'#806341',0,0,.04,.25,.25,.08,true);
      }else blob(h,'#6e9748',0,1.47,0,.19,.22,.17);
    }
  }
  function makeBed(i,rows){
    const [x,,z]=bedPosition(i,rows),g=group(beds,x,0,z);
    g.userData.groundShadow=[1.2,.8];
    g.userData.plotIndex=i;
    const soil=box(g,'#ad7c4b',0,.18,0,1.8,.29,1.43);
    const wetMat=mat('#6b492e');soil.userData={dry:soil.material,wet:wetMat};
    g.userData.ridges=[];
    for(const z of [-.4,0,.4]){const ridge=box(g,'#b98b57',0,.332,z,1.66,.03,.055);g.userData.ridges.push(ridge);}
    box(g,'#a4875f',0,.16,.79,2.02,.32,.13);box(g,'#b4976d',0,.2,-.79,2.02,.4,.13);
    for(const side of [-1,1]){
      box(g,side<0?'#b49a74':'#967c56',side*.98,.18,0,.13,.36,1.56);
      for(const zz of [-.61,.61])box(g,'#88714f',side*.98,.19,zz,.16,.4,.12);
    }
    // Flat matte soil keeps the low-poly bed clear at every zoom level.
    const outline=group(g);outline.visible=false;
    for(const z of [-.87,.87])box(outline,'#fff0a1',0,.41,z,2.12,.035,.045);
    for(const xx of [-1.06,1.06])box(outline,'#fff0a1',xx,.41,0,.045,.035,1.78);
    g.userData.outline=outline;
    const cg=group(plants,x,.335,z);cg.userData.plotIndex=i;cropNodes.push(cg);bedNodes.push(g);bedCenters.push(new T.Vector3(x,.31,z));
    return g;
  }
  function decoration(g,type){
    if(type==='bench'){
      for(const x of [-.37,.37])box(g,'#76634e',x,.19,0,.09,.38,.4);
      for(let i=0;i<3;i++)box(g,'#b39266',0,.42,-.17+i*.16,.98,.08,.13);
      box(g,'#ab8c63',0,.76,-.25,1,.28,.08);return;
    }
    if(type==='lantern'){
      cylinder(g,'#5b6554',0,.58,0,.045,.045,1.15,6);box(g,'#ffe1a1',0,1.2,0,.27,.34,.27);
      for(const x of [-.145,.145])for(const z of [-.145,.145])box(g,'#526450',x,1.2,z,.035,.39,.035);
      cylinder(g,'#5d7058',0,1.44,0,0,.25,.2,4);return;
    }
    if(type==='birdhouse'){
      cylinder(g,'#9b805c',0,.6,0,.055,.065,1.2,6);box(g,'#c8a36f',0,1.31,0,.42,.39,.35);
      for(const side of [-1,1]){const b=box(g,'#997752',side*.13,1.56,0,.34,.06,.47);b.rotation.z=-side*.55;}
      blob(g,'#5e5b43',0,1.32,.18,.075,.08,.01);return;
    }
    cylinder(g,'#b18b62',0,.16,0,.27,.19,.32,7);
    if(type==='pot'){for(let j=0;j<6;j++){const a=j/6*Math.PI*2;leaf(g,Math.cos(a)*.17,.4,Math.sin(a)*.17,.29,a);}return;}
    const colors={tulip:'#cc8276',daisy:'#ede5c8',lavender:'#9c91b1'};
    for(let j=0;j<5;j++){
      const a=j/5*Math.PI*2,x=Math.cos(a)*.16,z=Math.sin(a)*.16,h=.5+(j%2)*.15;
      beam(g,'#6a8749',[x,.23,z],[x,h,z],.025);leaf(g,x-.08,.35,z,.14,-.4);
      if(type==='lavender')for(let k=0;k<3;k++)blob(g,colors[type],x,h+k*.06,z,.055,.08,.05);
      else{for(let k=0;k<5;k++){const t=k/5*Math.PI*2;blob(g,colors[type]||'#d4a275',x+Math.cos(t)*.06,h+Math.sin(t)*.06,z,.065,.08,.04);}blob(g,'#d7b557',x,h,z+.04,.036,.04,.03);}
    }
  }
  let greenhouseNode=null;
  function makeGreenhouse(rows){
    const g=group(beds,0,0,0),depth=rows*BED_Z+.5;
    const glass=mat('#d4e5df',{transparent:true,opacity:.15,depthWrite:false});
    for(const x of [-4.15,4.15]){
      box(g,glass,x,1.2,0,.03,2.4,depth);
      for(const z of [-depth/2,depth/2])box(g,'#a09a7e',x,1.25,z,.06,2.5,.06);
      box(g,'#a09a7e',x,2.48,0,.06,.06,depth);
    }
    for(const z of [-depth/2,depth/2]){
      beam(g,'#a09a7e',[-4.15,2.5,z],[0,3.3,z],.07);beam(g,'#a09a7e',[0,3.3,z],[4.15,2.5,z],.07);
    }
    box(g,'#a09a7e',0,3.3,0,.06,.06,depth);return g;
  }
  function rebuildBeds(){
    const rows=fieldRows();clearChildren(beds);clearChildren(plants);bedNodes=[];cropNodes=[];bedCenters=[];
    for(let i=0;i<plotCount();i++)makeBed(i,rows);
    greenhouseNode=S.field==='greenhouse'?makeGreenhouse(rows):null;
    lastRows=rows;lastSignature='';rebuildDecor();
  }
  function rebuildDecor(){
    clearChildren(decor);slotCenters=[];const rows=fieldRows(),end=(rows-1)*BED_Z/2+1.65;
    for(let k=0;k<10;k++){
      const x=(k%5-2)*1.62,z=k<5?-end:end;
      slotCenters.push(new T.Vector3(x,.1,z));
      if(S.field!=='greenhouse'&&S.decor[k])decoration(group(decor,x,0,z),S.decor[k]);
    }
  }
  function sync(){
    if(motionState!==S||motionDay!==S.day||motionField!==S.field){if(inside)leaveHome();resetActions();stopManual();roaming=false;hasPosition=false;motionState=S;motionDay=S.day;motionField=S.field;}
    const signature=JSON.stringify([S.field,S.weather,S.rows,S.smart,S.decor,fieldPlots().slice(0,plotCount()),careMode]);
    if(signature===lastSignature)return;
    if(lastRows!==fieldRows()||bedNodes.length!==plotCount()||Boolean(greenhouseNode)!==(S.field==='greenhouse'))rebuildBeds();
    lastSignature=signature;rebuildDecor();
    fieldPlots().slice(0,plotCount()).forEach((saved,i)=>{
      const p=visualPlot(i);
      const g=cropNodes[i];clearChildren(g);if(p.crop)crop(g,p.crop,p.stage);
      const wet=p.wet,soil=bedNodes[i].children[0];soil.material=wet?soil.userData.wet:soil.userData.dry;
      for(const ridge of bedNodes[i].userData.ridges)ridge.material=mat(wet?'#765238':'#b98b57');
      if(p.crop&&p.stage>=CROPS[p.crop].stages){
        const ring=mesh(g,ripeRingGeo,mat('#e1c86f',{side:T.DoubleSide}),0,.012,0);ring.rotation.x=-Math.PI/2;ring.castShadow=false;
      }
      if(p.issue==='weed')for(let k=0;k<4;k++)leaf(g,-.65+k*.07,.14,.45,.18,k*.5,'#536f38');
      if(p.issue==='pest')for(let k=0;k<4;k++)blob(g,'#afb756',-.4+k*.08,.17,.5,.07,.07,.065);
      const bed=bedNodes[i];
      if(S.smart&&!bed.userData.pipe)bed.userData.pipe=box(bed,'#557b78',-.8,.37,.1,.045,.04,1.25);
      if(bed.userData.pipe)bed.userData.pipe.visible=!!S.smart;
    });
    const rain=S.weather==='rain',cloud=S.weather==='cloudy';
    scene.background.set(rain?'#92a9b4':cloud?'#bbcbd1':'#b9def0');
    scene.fog.color.copy(scene.background);sun.intensity=rain?1.2:cloud?2:2.7;ambient.intensity=rain?1.65:2.15;
    sun.shadow.mapSize.set(innerWidth<650?512:1024,innerWidth<650?512:1024);
    if(inside){scene.background.set('#e7ddca');scene.fog.color.copy(scene.background);sun.intensity=2.1;ambient.intensity=2.4;}
    resizeView();
  }
  const v=new T.Vector3();
  function screen(point){v.copy(point).project(camera);return {x:(v.x+1)*innerWidth/2,y:(1-v.y)*innerHeight/2};}
  function boundsFor(i){
    const c=bedCenters[i];return [[-1.05,-.87],[1.05,-.87],[1.05,.87],[-1.05,.87]].map(([x,z])=>screen(new T.Vector3(c.x+x,.37,c.z+z)));
  }
  function positionControls(){
    if(inside)return;
    const grid=document.getElementById('grid');
    bedCenters.forEach((c,i)=>{
      const el=grid.children[i];if(!el)return;
      const b=FarmViewMath.polygonBounds(boundsFor(i));if(!b)return;
      el.style.left=b.left+'px';el.style.top=b.top+'px';el.style.width=b.width+'px';el.style.height=b.height+'px';
      el.style.clipPath='polygon('+b.clip+')';el.style.zIndex=String(10+Math.round(b.top/10));
      el.style.visibility=b.left+b.width<0||b.left>innerWidth||b.top+b.height<0||b.top>innerHeight?'hidden':'';
    });
    document.querySelectorAll('.decor-row .slot').forEach((el,i)=>{
      const p=slotCenters[i]&&screen(slotCenters[i]);if(!p)return;
      const size=Math.max(30,Math.min(66,innerWidth/16));
      el.style.left=(p.x-size/2)+'px';el.style.top=(p.y-size*.8)+'px';el.style.width=size+'px';el.style.height=size+'px';
      el.style.zIndex=i<5?'8':'19';
    });
  }
  let resizePending=false;
  const cameraFocus=new T.Vector3(0,.3,0);let cameraDistance=20;
  function updateFollowCamera(force=false){
    if(cookingWork)return;
    const goal=new T.Vector3(!inside&&roaming?farmer.position.x:0,inside?.7:.3,!inside&&roaming?farmer.position.z:0);
    if(!force&&cameraFocus.distanceTo(goal)<.002)return;
    if(force)cameraFocus.copy(goal);else cameraFocus.lerp(goal,.15);
    const direction=FarmViewMath.direction(viewYaw,viewTilt);
    camera.position.set(cameraFocus.x+direction.x*cameraDistance,cameraFocus.y+direction.y*cameraDistance,cameraFocus.z+direction.z*cameraDistance);
    camera.lookAt(cameraFocus);camera.updateMatrixWorld();positionControls();
  }
  function resizeView(){
    if(resizePending||!active)return;resizePending=true;
    requestAnimationFrame(()=>{
      resizePending=false;if(!active)return;
      const W=innerWidth,H=innerHeight,stage=document.getElementById('stage').getBoundingClientRect();
      renderer.setSize(W,H,false);camera.aspect=W/H;
      if(cookingWork){
        const top=H<500?112:185,bottom=H-45,left=18,right=W-18;
        camera.setViewOffset(W,H,0,H/2-(top+bottom)/2,W,H);
        const target=new T.Vector3(0,1.1,0),direction=new T.Vector3(0,.84,.54).normalize();let distance=7;
        for(let n=0;n<70;n++){
          camera.position.copy(direction).multiplyScalar(distance).add(target);camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld();
          const points=[];for(const x of [-2.6,2.6])for(const z of [-2,2.8])for(const y of [1,2.1])points.push(screen(new T.Vector3(x,y,z)));
          if(points.every(p=>p.x>=left&&p.x<=right&&p.y>=top&&p.y<=bottom))break;distance*=1.035;
        }
        kitchenLabels.forEach(({el,point})=>{const p=screen(point);el.style.left=p.x+'px';el.style.top=p.y+'px';});renderFrame();return;
      }
      const area=FarmViewMath.viewArea(stage,W);
      const center={x:(area.left+area.right)/2,y:(area.top+area.bottom)/2+8};
      camera.setViewOffset(W,H,W/2-center.x,H/2-center.y,W,H);
      let distance=10;const target=new T.Vector3(0,.3,0),d=FarmViewMath.direction(viewYaw,viewTilt),dir=new T.Vector3(d.x,d.y,d.z);
      const rows=fieldRows(),depth=(rows-1)*BED_Z/2+1.1;
      for(let n=0;n<45;n++){
        camera.position.copy(dir).multiplyScalar(distance).add(target);camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld();
        const points=[];
        for(const x of inside?[-4.3,4.3]:[-4.7,4.7])for(const z of inside?[-4.1,4.1]:[-depth,depth+1.1])for(const y of inside?[0,3.2]:[0,1.9])points.push(screen(new T.Vector3(x,y,z)));
        if(points.every(p=>p.x>=area.left&&p.x<=area.right&&p.y>=area.top&&p.y<=area.bottom))break;
        distance*=1.045;
      }
      camera.position.copy(dir).multiplyScalar(distance/viewZoom).add(target);camera.lookAt(target);camera.updateMatrixWorld();
      cameraDistance=distance/viewZoom;
      farmerHome.set(-4.3,0,depth+.35);farmer.scale.setScalar(inside?1.08:W<650?.72:.86);
      if(!hasPosition&&!inside){farmer.position.copy(farmerHome);hasPosition=true;}
      cottage.position.z=-(rows-1)*BED_Z/2-4;
      farmerStatus.style.bottom=(H-stage.bottom+133)+'px';moveControls.style.bottom=(H-stage.bottom+10)+'px';
      controls.style.bottom=(H-stage.bottom+10)+'px';
      // Keep the cottage above the beds while retaining its quiet place in the landscape.
      cottage.visible=S.field!=='greenhouse';homeButton.hidden=!active||S.field==='greenhouse';mapButton.hidden=!active||inside||S.field==='greenhouse';updateFollowCamera(true);positionControls();renderFrame();
    });
  }
  function renderFrame(){renderer.render(scene,camera);}
  const styleProperties=['left','top','width','height','zIndex','clipPath','visibility'];
  function setMode(enabled,remember=true){
    activityAt=performance.now();
    if(!enabled){if(inside)leaveHome();resetActions();stopManual();roaming=false;}
    active=!!enabled;document.body.classList.toggle('farm-3d',active);renderer.domElement.hidden=!active;controls.hidden=!active;moveControls.hidden=!active;homeButton.hidden=!active||S.field==='greenhouse';mapButton.hidden=!active||inside||S.field==='greenhouse';
    modeButton.textContent=active?'3D 보기':'2D 보기';modeButton.setAttribute('aria-pressed',String(active));
    modeButton.setAttribute('aria-label',active?'평면 농장 보기로 전환':'입체 농장 보기로 전환');
    if(!active)document.querySelectorAll('.plot,.slot').forEach(el=>styleProperties.forEach(key=>el.style[key]=''));
    if(remember)try{localStorage.setItem('little-farm-view',active?'3d':'2d');}catch{}
    originalLayout();if(active){lastSignature='';sync();resizeView();}
    if(popAnchor)requestAnimationFrame(positionPopover);
  }
  modeButton.addEventListener('click',()=>setMode(!active));
  function changeCamera(action){
    if(!active||cookingWork)return;
    if(action==='left')viewYaw=FarmViewMath.clamp(viewYaw-.16,-.8,1.15);
    if(action==='right')viewYaw=FarmViewMath.clamp(viewYaw+.16,-.8,1.15);
    if(action==='in')viewZoom=FarmViewMath.clamp(viewZoom+.1,.8,1.5);
    if(action==='out')viewZoom=FarmViewMath.clamp(viewZoom-.1,.8,1.5);
    if(action==='reset'){viewYaw=.32;viewTilt=.63;viewZoom=1;roaming=false;}
    resizeView();if(popAnchor)requestAnimationFrame(positionPopover);
  }
  controls.addEventListener('click',event=>{const action=event.target.closest('[data-camera]')?.dataset.camera;if(action)changeCamera(action);});
  const keyDirections={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',w:'up',s:'down',a:'left',d:'right'};
  function startDirection(direction){
    if(!active||sheetOpen||popAnchor||cookingWork)return;
    if(!movementKeys.size){resetActions();farmerJob=null;roaming=true;lastSignature='';sync();}
    movementKeys.add(direction);setFarmerStatus('산책 중 · 밭을 누르면 농장 일을 해요');activityAt=performance.now();
  }
  addEventListener('keydown',event=>{
    const direction=keyDirections[event.key];
    if(!direction||!active||sheetOpen||popAnchor||cookingWork||event.target?.closest('input,textarea,select,[contenteditable="true"]'))return;
    event.preventDefault();startDirection(direction);
  });
  addEventListener('keyup',event=>{const direction=keyDirections[event.key];if(direction){movementKeys.delete(direction);if(!movementKeys.size){restPose();setFarmerStatus();}}});
  let movePressedAt=0;
  moveControls.addEventListener('pointerdown',event=>{const direction=event.target.closest('[data-move]')?.dataset.move;if(direction){movePressedAt=performance.now();startDirection(direction);}});
  moveControls.addEventListener('click',event=>{
    const direction=event.target.closest('[data-move]')?.dataset.move;
    if(!direction||performance.now()-movePressedAt>230)return;
    const x=(direction==='right'?1:0)-(direction==='left'?1:0),z=(direction==='down'?1:0)-(direction==='up'?1:0);
    walkTo({x:farmer.position.x+(Math.cos(viewYaw)*x+Math.sin(viewYaw)*z)*.85,z:farmer.position.z+(-Math.sin(viewYaw)*x+Math.cos(viewYaw)*z)*.85});
  });
  const releaseMovement=()=>{movementKeys.clear();if(!farmerJob){restPose();setFarmerStatus();}};
  addEventListener('pointerup',releaseMovement);addEventListener('pointercancel',releaseMovement);
  let drag=null,suppressClickUntil=0;
  const touches=new Map();
  const sceneTarget=target=>!target.closest('button,input,select,label,.sheet,#popover,#hud,#farmTools,#bar,#cameraControls,#walkMap,#homeActions,.slot');
  app.addEventListener('pointerdown',event=>{
    if(!active||sheetOpen||popAnchor||cookingWork||!sceneTarget(event.target))return;
    touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(touches.size===1)drag={id:event.pointerId,x:event.clientX,y:event.clientY,yaw:viewYaw,tilt:viewTilt,moved:false};
    else if(touches.size===2){const [a,b]=[...touches.values()];drag={pinch:true,distance:Math.hypot(a.x-b.x,a.y-b.y),zoom:viewZoom,moved:true};}
  });
  app.addEventListener('pointermove',event=>{
    if(!active||!touches.has(event.pointerId)||!drag)return;
    touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(drag.pinch&&touches.size===2){const [a,b]=[...touches.values()];viewZoom=FarmViewMath.clamp(drag.zoom*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(1,drag.distance),.8,1.5);}
    else if(drag.id===event.pointerId){
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(!drag.moved&&Math.hypot(dx,dy)<8)return;drag.moved=true;
      viewYaw=FarmViewMath.clamp(drag.yaw-dx*.004,-.8,1.15);viewTilt=FarmViewMath.clamp(drag.tilt+dy*.002,.48,.95);
    }else return;
    event.preventDefault();suppressClickUntil=performance.now()+300;resizeView();
  },{passive:false});
  const endPointer=event=>{if(drag?.moved)suppressClickUntil=performance.now()+300;touches.delete(event.pointerId);if(touches.size<2)drag=null;};
  addEventListener('pointerup',endPointer);addEventListener('pointercancel',endPointer);addEventListener('blur',()=>{touches.clear();drag=null;stopManual();});
  app.addEventListener('click',event=>{if(active&&performance.now()<suppressClickUntil&&sceneTarget(event.target)){event.preventDefault();event.stopImmediatePropagation();}},{capture:true});
  const raycaster=new T.Raycaster(),pointer=new T.Vector2();
  function pickPlot(event){
    pointer.set(event.clientX/innerWidth*2-1,1-event.clientY/innerHeight*2);raycaster.setFromCamera(pointer,camera);
    const hits=raycaster.intersectObjects([...beds.children,...plants.children],true);
    for(const hit of hits){let node=hit.object;while(node&&!Number.isInteger(node.userData.plotIndex))node=node.parent;
      if(node)return node.userData.plotIndex;}
    return -1;
  }
  renderer.domElement.addEventListener('click',event=>{
    if(!active||sheetOpen||popAnchor||cookingWork||performance.now()<suppressClickUntil)return;
    if(inside){pointer.set(event.clientX/innerWidth*2-1,1-event.clientY/innerHeight*2);raycaster.setFromCamera(pointer,camera);if(raycaster.intersectObject(stove,true).length){visitKitchen();return;}const floorHit=raycaster.intersectObject(interiorFloor)[0];if(floorHit)walkTo(floorHit.point);return;}
    const index=pickPlot(event);if(raycaster.intersectObject(cottage,true).length){visitHome();return;}if(index>=0)document.getElementById('grid').children[index]?.click();
    else{const hit=raycaster.intersectObject(ground)[0];if(hit)walkTo(hit.point);}
  });
  app.addEventListener('click',event=>{
    if(!active||!event.isTrusted||sheetOpen||popAnchor||!event.target.closest('.plot')||performance.now()<suppressClickUntil)return;
    const index=pickPlot(event),target=event.target.closest('.plot');
    if(index>=0&&index!==Number(target.dataset.i)){event.preventDefault();event.stopImmediatePropagation();document.getElementById('grid').children[index]?.click();}
  },{capture:true});
  // Let the established game own all state changes; refresh only their representation.
  const wrap=name=>{
    const old=window[name];if(typeof old!=='function')return;
    window[name]=function(...args){const result=old.apply(this,args);sync();return result;};
  };
  ['renderAll','renderPlot','renderDecor','applyWeather','renderCarePlot'].forEach(wrap);
  const originalLayout=layout;
  layout=function(...args){const r=originalLayout.apply(this,args);resizeView();return r;};
  const plotGrid=document.getElementById('grid');
  plotGrid.addEventListener('click',event=>{const el=event.target.closest('.plot');if(el)selected=Number(el.dataset.i);activityAt=performance.now();});
  plotGrid.addEventListener('pointerover',event=>{const el=event.target.closest('.plot');hovered=el?Number(el.dataset.i):-1;activityAt=performance.now();});
  plotGrid.addEventListener('pointerleave',()=>{hovered=-1;activityAt=performance.now();});
  plotGrid.addEventListener('focusin',()=>{activityAt=performance.now();});
  for(const [name,kind] of [['plant','plant'],['water','water'],['harvest','harvest'],['clearIssue','care']]){
    const original=window[name];if(typeof original!=='function')continue;
    window[name]=function(index,...args){
      selected=index;actionKind=kind;actionAt=performance.now();
      const plot=fieldPlots()[index],before=plot&&{...plot};
      const candidate=active&&before&&((kind==='plant'&&!before.crop)||(kind==='water'&&before.crop&&!before.watered)||(kind==='harvest'&&before.crop&&before.stage>=CROPS[before.crop].stages));
      const job=candidate?queueAction(kind,index,before):null;
      try{
        const result=original.call(this,index,...args);
        if(job&&JSON.stringify(before)===JSON.stringify(fieldPlots()[index])){
          pendingActions.splice(pendingActions.indexOf(job),1);actionQueue.splice(actionQueue.indexOf(job),1);lastSignature='';sync();
          if(!farmerJob&&!actionQueue.length)setFarmerStatus();
        }
        return result;
      }catch(error){if(job)resetActions();throw error;}
    };
  }
  addEventListener('resize',resizeView);
  renderer.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();setMode(false);modeButton.disabled=true;modeButton.title='입체 화면을 다시 열려면 새로고침해 주세요';
  });
  const waterDrops=Array.from({length:22},(_,i)=>{
    const drop=blob(scene,mat('#a7e7f7',{roughness:.2}),0,0,0,.025,.07,.025);
    drop.visible=false;drop.castShadow=false;drop.userData={phase:i/22,angle:i*2.39996};return drop;
  });
  const reduceMotion=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lastTick=0;
  function tick(t){
    requestAnimationFrame(tick);if(document.hidden||!active){lastMotionTime=t;return;}if(t-lastTick<(renderer.soft?66:32))return;lastTick=t;
    sync();const moving=animateFarmer(t),cooking=animateKitchen(t);updateFollowCamera();
    if(renderer.soft&&!moving&&!cooking&&t-Math.max(actionAt,activityAt)>1350)return;
    if(!moving)farmer.position.y=reduceMotion?0:Math.sin(t*.0017)*.012;
    if(!inside)cloudGroups.forEach((g,i)=>{if(!reduceMotion)g.position.x=Math.sin(t*.000018+i)*2-15+i*11;});
    cropNodes.forEach((node,i)=>{node.rotation.z=reduceMotion?0:Math.sin(t*.0014+i)*.014;
      const el=plotGrid.children[i];bedNodes[i].userData.outline.visible=hovered===i||document.activeElement===el||!!el?.classList.contains('care-selected');});
    if(!inside)smokeNodes.forEach((node,i)=>{const phase=(t*.00012+i/3)%1;node.position.set(cottage.position.x+.64+phase*.22,2.95+phase*1.4,cottage.position.z-.3);node.scale.setScalar(.65+phase*.6);node.visible=!reduceMotion&&S.weather!=='rain';});
    renderFrame();
  }
  window.FarmView={setMode,changeCamera,visitHome,enterHome,leaveHome,visitKitchen,startCooking,endCooking,setCooking,navigation,walkTo,getDiagnostics:()=>({active,inside,cookingHeat,cooking:cookingWork?{phase:cookingWork.phase,cuts:cookingWork.cuts,angle:cookingWork.angle,portions:cookingWork.portions,tool:{...cookingWork.cursor},visual:{cookware:hotPot.visible?'pot':'bowl',heating:cookingFlames.visible,potPieces:potFood.children.length,platePieces:plateFood.children.length,carrying:servingCarry.visible,fills:cookingWork.fills},knife:{angle:kitchenTool.rotation.y,edgeY:kitchenTool.position.y+.0225,upright:kitchenKnife.children[0].scale.y>kitchenKnife.children[0].scale.z},pieces:cookingPieces.children.length,points:[[-1.15,1.35,-1.4],[-1.15,1.35,-.1],[1.05,1.35,-.65],[1.05,1.35,1.05],[-1.45,1.35,-.85],[-1.05,1.35,-.75],[-1.1,1.35,-.75],[-1.1,1.35,-.35]].map(p=>screen(new T.Vector3(...p)))}:null,region:currentRegion(),renderer:renderer.soft?'software':'webgl',plots:bedNodes.length,rows:lastRows,yaw:viewYaw,tilt:viewTilt,zoom:viewZoom,bounds:bedCenters.map((_,i)=>boundsFor(i)),farmer:{x:farmer.position.x,z:farmer.position.z,phase:farmerJob?.phase||'idle',kind:farmerJob?.kind||null,roaming,carrying:pickedItem.visible,seedsVisible:seedBits.some(seed=>seed.visible),visualPlots:bedCenters.map((_,i)=>({...visualPlot(i)})),houseScale:cottage.scale.x,target:farmerJob?.index??null,queued:actionQueue.length,pending:pendingActions.map(job=>job.index),waterVisible:waterDrops.some(drop=>drop.visible),nozzle:{x:nozzleWorld.x,y:nozzleWorld.y,z:nozzleWorld.z}}})};
  rebuildBeds();setMode(viewPreference!=='2d',false);requestAnimationFrame(tick);
})();
