import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Programmatic model/layout tests with an inert DOM; this does not substitute for browser playtesting.
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const vendor=read('./three-farm.js'),math=read('./view-math.js'),view=read('./farm-3d.js');
const source=read('../index.html'),recipes=source.split('/* FARM_RECIPES_START */')[1].split('/* FARM_RECIPES_END */')[0],kitchenWork=source.split('/* FARM_COOKING_WORK_START */')[1].split('/* FARM_COOKING_WORK_END */')[0];
new vm.Script(view);new vm.Script(math);
function harness(width,height,rows=2,greenhouse=false,reducedMotion=true){
  const ids=new Map(),callbacks=new Map(),queue=[],waterCalls=[],actionCalls=[];let clock=0;
  class Element{
    constructor(id=''){this.id=id;this.children=[];this.style={};this.dataset={};this.hidden=false;this.listeners=new Map();this.attrs=new Map();const values=new Set();this.classList={toggle:(s,on)=>{if(on??!values.has(s))values.add(s);else values.delete(s);},contains:s=>values.has(s),add:s=>values.add(s),remove:s=>values.delete(s)};if(id)ids.set(id,this);}
    setAttribute(k,v){this.attrs.set(k,String(v));}
    appendChild(el){this.children.push(el);return el;}
    prepend(el){this.children.unshift(el);}
    addEventListener(k,fn){const f=this.listeners.get(k)||[];f.push(fn);this.listeners.set(k,f);}
    getBoundingClientRect(){const left=width>height?width*.29:0;return {left,right:width,top:width>height?0:145,bottom:height-76,width:width-left,height:height-221};}
    getContext(type){if(type!=='2d')return null;return new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(o,k)=>o[k]??(()=>{})});}
    click(){for(const f of this.listeners.get('click')||[])f({target:this,clientX:0,clientY:0});}
  }
  for(const id of ['app','stage','grid','viewModeBtn'])new Element(id);
  const plots=ids.get('grid');for(let i=0;i<(greenhouse?2:rows)*3;i++){const el=new Element();el.dataset.i=String(i);plots.children.push(el);}
  const slots=Array.from({length:10},()=>new Element()),body=new Element();
  const document={body,hidden:false,activeElement:null,getElementById:id=>ids.get(id),createElement:()=>new Element(),querySelectorAll:s=>s==='.decor-row .slot'?slots:[...plots.children,...slots]};
  const plot=()=>({crop:null,stage:0,wet:false,watered:false,issue:null});
  const S={seeds:{strawberry:0},basket:{},day:1,field:greenhouse?'greenhouse':'outdoor',weather:'sunny',rows,smart:false,decor:Array(10).fill(null),plots:Array.from({length:12},plot),greenhousePlots:Array.from({length:6},plot)};
  const crops=['lettuce','carrot','tomato','strawberry','sunflower','paprika'];
  const storage=new Map();
  const context=vm.createContext({console,document,innerWidth:width,innerHeight:height,devicePixelRatio:1,performance:{now:()=>clock},location:{search:''},URLSearchParams,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},matchMedia:()=>({matches:reducedMotion}),S,CROPS:Object.fromEntries(crops.map(k=>[k,{stages:4}])),careMode:false,popAnchor:null,sheetOpen:false,rand:seed=>()=>((seed=seed*16807%2147483647)-1)/2147483646,fieldRows:()=>S.field==='greenhouse'?2:S.rows,fieldPlots:()=>S.field==='greenhouse'?S.greenhousePlots:S.plots,plotCount:()=>(S.field==='greenhouse'?2:S.rows)*3,requestAnimationFrame:fn=>(queue.push(fn),queue.length),addEventListener:(k,f)=>callbacks.set(k,f),layout(){},renderAll(){},renderPlot(){},renderDecor(){},applyWeather(){},renderCarePlot(){},positionPopover(){},openSheet(kind){context.sheetOpen=kind;},closeSheet(){context.sheetOpen=null;},water(index){waterCalls.push(index);Object.assign((S.field==='greenhouse'?S.greenhousePlots:S.plots)[index],{wet:true,watered:true});context.renderPlot(index);},plant(index,type){
      const p=(S.field==='greenhouse'?S.greenhousePlots:S.plots)[index];if(p.crop||type==='strawberry'&&!S.seeds.strawberry)return;
      actionCalls.push(['plant',index]);Object.assign(p,{crop:type,stage:0,watered:false});context.renderPlot(index);
    },harvest(index){
      const p=(S.field==='greenhouse'?S.greenhousePlots:S.plots)[index];if(!p.crop||p.stage<4)return;
      actionCalls.push(['harvest',index]);S.basket[p.crop]=(S.basket[p.crop]||0)+(p.crop==='tomato'?3:1);
      if(p.crop==='tomato')p.stage=3;else Object.assign(p,{crop:null,stage:0});context.renderPlot(index);
    },clearIssue(){}});
  context.window=context;
  vm.runInContext(recipes+kitchenWork,context);context.cookingSteps=[];context.cookingStep=(id,step)=>{context.cookingSteps.push(step);return true;};
  vm.runInContext(vendor,context);vm.runInContext(math,context);vm.runInContext(view,context);
  const flush=(time=clock)=>{clock=time;for(const fn of queue.splice(0))fn(time);};
  flush();
  return {context,S,plots,body,flush,storage,view:context.FarmView,ids,waterCalls,actionCalls,callbacks};
}
for(const [w,h,rows,inside] of [[390,844,2,false],[360,740,4,false],[1365,768,3,false],[844,390,2,false],[390,844,4,true]]){
  const test=harness(w,h,rows,inside),before=JSON.stringify(test.S);
  assert.equal(test.view.getDiagnostics().active,true);
  assert.equal(test.view.getDiagnostics().plots,inside?6:rows*3);
  for(const action of ['left','right','in','out','reset']){
    test.view.changeCamera(action);test.flush();
    for(const p of test.view.getDiagnostics().bounds.flat())assert(Number.isFinite(p.x)&&Number.isFinite(p.y));
  }
  for(let n=0;n<25;n++)test.view.changeCamera('in');test.flush();assert.equal(test.view.getDiagnostics().zoom,1.5);
  for(let n=0;n<25;n++)test.view.changeCamera('out');test.flush();assert.equal(test.view.getDiagnostics().zoom,.8);
  test.view.changeCamera('reset');test.flush();
  for(const el of test.plots.children){assert.match(el.style.clipPath??'',/^polygon\(/,`${w}x${h}, rows ${rows}, greenhouse ${inside}, plot ${el.dataset.i}`);assert(parseFloat(el.style.width)>0);assert(parseFloat(el.style.height)>0);}
  test.view.setMode(false);test.flush();assert.equal(test.body.classList.contains('farm-3d'),false);
  for(const el of test.plots.children)assert.equal(el.style.clipPath,'');
  test.view.setMode(true);test.flush();assert.equal(test.body.classList.contains('farm-3d'),true);
  assert.equal(JSON.stringify(test.S),before,'View controls must not change a farm or its save data');
  const types=['lettuce','carrot','tomato','strawberry','sunflower','paprika'];
  for(let stage=0;stage<=4;stage++){
    const plots=inside?test.S.greenhousePlots:test.S.plots;
    types.forEach((crop,i)=>Object.assign(plots[i],{crop,stage,wet:stage%2===0,issue:i===0?'weed':i===1?'pest':null}));
    test.context.renderAll();test.flush();assert.equal(test.view.getDiagnostics().plots,inside?6:rows*3);
  }
  test.S.weather='rain';test.S.smart=true;test.context.renderAll();test.flush();
}
const mathContext=vm.createContext({});vm.runInContext(math,mathContext);const M=mathContext.FarmViewMath;
// Walk all rows/columns through the real animation loop without crossing a bed.
const motion=harness(1365,768,2,false,false),order=[0,2,5,3,1,4];
motion.S.plots.slice(0,6).forEach(plot=>plot.crop='lettuce');motion.context.renderAll();motion.flush();
order.forEach(index=>motion.context.water(index));
assert.deepEqual(motion.waterCalls,order,'each input reaches the original watering function exactly once');
const reached=new Set(),phases=new Set();
for(let time=100;time<=32000;time+=100){
  motion.flush(time);const state=motion.view.getDiagnostics().farmer;phases.add(state.phase);
  for(let index=0;index<6;index++){
    const x=(index%3-1)*2.8,z=(Math.floor(index/3)-.5)*2.5;
    assert(!(Math.abs(state.x-x)<1.08&&Math.abs(state.z-z)<.89),'walking route stays outside every raised bed');
  }
  if(state.waterVisible){
    assert.equal(state.phase,'pour');reached.add(state.target);
    assert(Math.hypot(state.nozzle.x-state.x,state.nozzle.z-state.z)<1.5,'water starts at the held can');
    assert(state.nozzle.y>.36,'the nozzle is above the soil');
  }
}
assert.deepEqual([...reached].sort(),[0,1,2,3,4,5]);
assert(phases.has('walk')&&phases.has('pour')&&phases.has('return'));
assert.equal(motion.view.getDiagnostics().farmer.phase,'idle');
assert.equal(motion.view.getDiagnostics().farmer.pending.length,0);
motion.S.plots[0].watered=false;motion.context.water(0);motion.view.setMode(false);motion.flush(32100);
assert.equal(motion.view.getDiagnostics().farmer.queued,0,'2D switch cancels stale visual jobs');
assert.equal(motion.S.plots[0].watered,true,'canceling an animation preserves the original saved action');
motion.view.setMode(true);motion.S.plots[1].watered=false;motion.context.water(1);motion.S.day++;motion.context.renderAll();motion.flush(32200);
assert.equal(motion.view.getDiagnostics().farmer.queued,0,'next day does not replay yesterday’s visual jobs');
console.log('PASS: farmer walks around beds, pours from held can, handles queued watering, and preserves actions on view/day changes');

// Mixed actions on the same plot retain their before-images until the hands act.
const work=harness(1365,768,2,false,false);
Object.assign(work.S.plots[1],{crop:'carrot',stage:4});work.context.renderAll();work.flush();
work.context.plant(0,'lettuce');work.context.water(0);work.context.harvest(1);work.context.plant(1,'tomato');work.context.water(1);
const count=work.view.getDiagnostics().farmer.queued;work.context.plant(4,'strawberry');
assert.equal(work.view.getDiagnostics().farmer.queued,count,'a rejected seed purchase must not enqueue a visual job');
assert.equal(work.view.getDiagnostics().farmer.visualPlots[0].crop,null,'seed remains invisible until sowing');
assert.equal(work.view.getDiagnostics().farmer.visualPlots[1].crop,'carrot','ripe crop stays until it is picked');
const saved=JSON.stringify(work.S),seen=new Set();
for(let time=100;time<=26000;time+=100){
  work.flush(time);const actor=work.view.getDiagnostics().farmer;seen.add(actor.phase);
  if(actor.seedsVisible){seen.add('seeds');assert.equal(actor.phase,'sow');}
  if(actor.carrying){seen.add('carrying');assert(['pick','basket'].includes(actor.phase));}
}
assert(seen.has('sow')&&seen.has('pick')&&seen.has('basket')&&seen.has('seeds')&&seen.has('carrying'));
assert.equal(JSON.stringify(work.S),saved,'animations do not repeat saved actions or inventory rewards');
assert.deepEqual(work.actionCalls,[['plant',0],['harvest',1],['plant',1]]);
assert.equal(work.S.basket.carrot,1);assert.equal(work.view.getDiagnostics().farmer.pending.length,0);
// A regrowing crop is picked once and its live model resumes at its saved stage.
Object.assign(work.S.plots[2],{crop:'tomato',stage:4});work.context.harvest(2);
for(let time=26100;time<=35000;time+=100)work.flush(time);
assert.equal(work.S.basket.tomato,3);assert.equal(work.view.getDiagnostics().farmer.visualPlots[2].stage,3);
// Real key handlers move the farmer while keeping farm/inventory state untouched.
const event=key=>({key,target:{closest:()=>null},preventDefault(){}}),beforeWalk=JSON.stringify(work.S),start=work.view.getDiagnostics().farmer;
work.callbacks.get('keydown')(event('ArrowLeft'));
for(let time=35100;time<=36500;time+=100)work.flush(time);
work.callbacks.get('keyup')(event('ArrowLeft'));
const walked=work.view.getDiagnostics().farmer;assert(Math.hypot(walked.x-start.x,walked.z-start.z)>1);
assert.equal(JSON.stringify(work.S),beforeWalk);assert(walked.houseScale>1.1);
work.view.changeCamera('in');work.flush(36600);assert.equal(work.view.getDiagnostics().farmer.x,walked.x,'camera controls must not reset the free-walk position');
work.context.plant(5,'lettuce');const canceledSave=JSON.stringify(work.S);work.callbacks.get('keydown')(event('ArrowDown'));work.flush(36700);work.callbacks.get('keyup')(event('ArrowDown'));
assert.equal(work.view.getDiagnostics().farmer.pending.length,0);assert.equal(JSON.stringify(work.S),canceledSave,'taking movement control only cancels unfinished visuals');
const navigationBounds={left:-4,right:4,back:-4,front:4},wall=[{left:-.7,right:.7,back:-2,front:2}];
const route=M.walkPath({x:-3,z:0},{x:3,z:0},wall,navigationBounds);assert(route.length>2);
for(let i=1;i<route.length;i++)for(let part=0;part<=20;part++)assert(M.walkable(route[i-1].x+(route[i].x-route[i-1].x)*part/20,route[i-1].z+(route[i].z-route[i-1].z)*part/20,wall,navigationBounds),'tap-to-walk route clears obstacle corners');
console.log('PASS: sowing, picking into basket, mixed job order, regrowth rewards, free movement, camera position and obstacle routes');

const house=harness(1365,768,2,false,true),houseSave=JSON.stringify(house.S),map=house.view.navigation();
assert(map.bounds.right-map.bounds.left>=68&&map.bounds.front-map.bounds.back>=64,'expanded outdoor world exceeds the old area by more than ten times');
assert.equal(M.walkable(-10,-7,map.obstacles,map.bounds),false,'visible fence rails block walking');
assert.equal(M.walkable(-4.4,-7,map.obstacles,map.bounds),true,'the open gate remains passable');
house.view.walkTo({x:-30,z:27});house.flush(100);assert.equal(house.view.getDiagnostics().farmer.x,-30,'the old walking boundary no longer limits exploration');
house.view.visitHome();house.flush(200);assert.equal(house.view.getDiagnostics().inside,true,'walking to the entrance enters the house');
assert(house.view.navigation().bounds.right<4,'the room has its own collision bounds');
house.view.visitKitchen();house.flush(300);assert.equal(house.context.sheetOpen,'kitchen','walking to the stove opens the recipe panel');
house.view.setCooking(2,'tomatoSoup');house.flush(400);assert.equal(house.view.getDiagnostics().cookingHeat,2);
house.view.leaveHome();house.flush(500);assert.equal(house.view.getDiagnostics().inside,false);assert.equal(house.context.sheetOpen,null);assert.equal(house.view.getDiagnostics().cookingHeat,0);
assert.equal(JSON.stringify(house.S),houseSave,'travel and room transitions never change the farm save');
house.view.enterHome();house.S.day++;house.context.renderAll();house.flush(600);assert.equal(house.view.getDiagnostics().inside,false,'changing farm day cannot leave stale indoor state');
console.log('PASS: expanded walking bounds, fence and gate collision, house entrance, indoor stove, exit and unchanged farm data');
const slow=harness(1365,768,2,false,false);slow.view.walkTo({x:-6,z:4});
for(let time=1000;time<=4000;time+=1000)slow.flush(time);
assert.equal(slow.view.getDiagnostics().farmer.x,-6,'low frame rates must not stretch a short walk into a long wait');
const fence=harness(1365,768,2,false,true);fence.view.walkTo({x:-10,z:-6});fence.flush(100);
fence.callbacks.get('keydown')(event('ArrowUp'));fence.flush(1100);fence.callbacks.get('keyup')(event('ArrowUp'));
assert(fence.view.getDiagnostics().farmer.z>=-6.66,'a long frame cannot tunnel through a fence');
console.log('PASS: walking speed across long frames and collision substeps prevent fence tunneling');

for(const [width,height] of [[390,844],[360,740],[1365,768],[844,390]]){
  const cook=harness(width,height),before=JSON.stringify(cook.S);cook.view.enterHome();cook.flush();
  assert.equal(cook.view.startCooking('lettuceSalad'),true);cook.flush();
  const info=()=>cook.view.getDiagnostics().cooking,points=info().points;
  for(const p of points)assert(p.x>10&&p.x<width-10&&p.y>90&&p.y<height-20,`${width}×${height}: cooking actions fit the screen`);
  const surface=cook.ids.get('app').children.find(el=>el.id==='cookingSurface');
  const send=(type,p)=>{for(const fn of surface.listeners.get(type)||[])fn({pointerId:1,button:0,clientX:p.x,clientY:p.y,preventDefault(){},stopPropagation(){}});};
  send('pointerdown',points[0]);send('pointerup',points[0]);assert.equal(info().cuts,0);
  send('pointerdown',points[4]);send('pointermove',points[5]);
  assert.equal(info().cuts,1,'a short stroke over the lettuce responds before release');
  assert(info().knife.upright,'the blade stands upright with its edge pointing down');
  assert(info().knife.edgeY>=1.23&&info().knife.edgeY<1.29,'the cutting edge reaches the board instead of hovering above the ingredients');
  const firstPieces=info().pieces;send('pointerup',points[5]);
  for(let i=0;i<3;i++){send('pointerdown',points[6]);send('pointermove',points[7]);send('pointerup',points[7]);}
  assert(info().pieces>firstPieces,'each cut further divides the food');
  assert.equal(info().phase,'load','screen gestures reach the real cutting board');
  const board={x:(points[0].x+points[1].x)/2,y:(points[0].y+points[1].y)/2};
  send('pointerdown',board);send('pointermove',points[2]);send('pointerup',points[2]);assert.equal(info().phase,'mix','screen drag drops the food into the pot');
  assert.equal(cook.context.cookingSteps[0],1);
  cook.view.leaveHome();cook.flush();assert.equal(cook.view.getDiagnostics().cooking,null);assert.equal(JSON.stringify(cook.S),before,'abandoning the physical kitchen preserves the farm');
}
console.log('PASS: 3D cooking camera and actual pointer projection on phone, desktop and landscape; leaving safely cancels the worktop');

const detail=harness(1365,768);detail.view.enterHome();detail.flush();detail.view.startCooking('lettuceSalad');detail.flush(100);
const detailSurface=detail.ids.get('app').children.find(el=>el.id==='cookingSurface'),detailInfo=()=>detail.view.getDiagnostics().cooking;
const detailSend=(type,p)=>{for(const fn of detailSurface.listeners.get(type)||[])fn({pointerId:1,button:0,clientX:p.x,clientY:p.y,preventDefault(){},stopPropagation(){}});};
const detailStroke=(a,b)=>{detailSend('pointerdown',a);detailSend('pointermove',b);detailSend('pointerup',b);};
const dp=detailInfo().points;
for(let i=0;i<4;i++)detailStroke(dp[4],dp[5]);
detailStroke({x:(dp[0].x+dp[1].x)/2,y:(dp[0].y+dp[1].y)/2},dp[2]);detail.flush(200);
assert.equal(detailInfo().visual.cookware,'bowl');assert.equal(detailInfo().visual.heating,false,'cold food has no burner or steam');
const circleKeys=['ArrowRight','ArrowRight',' ','ArrowDown','ArrowDown',...Array(4).fill('ArrowLeft'),...Array(4).fill('ArrowUp'),...Array(4).fill('ArrowRight'),...Array(4).fill('ArrowDown'),...Array(4).fill('ArrowLeft'),...Array(4).fill('ArrowUp'),...Array(4).fill('ArrowRight'),...Array(4).fill('ArrowDown')];
for(const key of circleKeys)for(const fn of detailSurface.listeners.get('keydown')||[])fn({key,repeat:false,preventDefault(){},stopPropagation(){}});
assert.equal(detailInfo().phase,'plate');assert.equal(detailInfo().visual.potPieces,12);
detailSend('pointerdown',dp[2]);detailSend('pointermove',dp[3]);
assert.equal(detailInfo().visual.carrying,true,'the held utensil visibly carries the food');assert.equal(detailInfo().visual.potPieces,8,'one portion leaves the source bowl while held');
detailSend('pointerup',dp[3]);assert.equal(detailInfo().visual.carrying,false);assert.equal(detailInfo().visual.platePieces,4);
for(let i=0;i<2;i++)detailStroke(dp[2],dp[3]);
assert.equal(detailInfo().phase,'done');assert.equal(detailInfo().visual.potPieces,0,'the original bowl is empty after all transfers');assert.equal(detailInfo().visual.platePieces,12);
console.log('PASS: cold bowl, no heat, visible food in utensils and matched source/serving portions through the complete 3D loop');


assert.equal(M.polygonBounds([{x:NaN,y:0},{x:1,y:1},{x:2,y:0}]),null);
assert.equal(M.polygonBounds([{x:0,y:0},{x:0,y:0},{x:0,y:0}]),null);
// Crossing triangles must resolve by pixel depth, independently of draw order.
const triangle=(color,z,alpha=1)=>({xy:[0,0,8,0,0,8],z,color,alpha});
const near=triangle('#ff0000',[.1,.8,.1]),far=triangle('#0000ff',[.8,.1,.8]);
for(const order of [[near,far],[far,near]]){
  const pixels=new Uint8ClampedArray(8*8*4),depth=new Float32Array(8*8).fill(Infinity);
  for(const face of order)M.paintTriangle(pixels,depth,8,8,face);
  assert.equal(pixels[(1*8+1)*4],255,'near red surface remains visible');
  assert.equal(pixels[(1*8+5)*4+2],255,'near blue surface remains visible');
  M.paintTriangle(pixels,depth,8,8,triangle('#00ff00',[.95,.95,.95],.5),false);
  assert.equal(pixels[(1*8+1)*4+1],0,'transparent surface behind an opaque face is hidden');
  M.paintTriangle(pixels,depth,8,8,triangle('#00ff00',[0,0,0],.5),false);
  assert(pixels[(1*8+1)*4+1]>=127,'front glass blends with the visible surface');
}
console.log('PASS: 3D model stages, responsive camera math, projected hit polygons, rotation/zoom limits, 2D fallback, greenhouse/weather, and unchanged game/save state');
