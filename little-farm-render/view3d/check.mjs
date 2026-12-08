import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Programmatic model/layout tests with an inert DOM; this does not substitute for browser playtesting.
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const vendor=read('./three-farm.js'),math=read('./view-math.js'),view=read('./farm-3d.js');
new vm.Script(view);new vm.Script(math);
function harness(width,height,rows=2,greenhouse=false,reducedMotion=true){
  const ids=new Map(),callbacks=new Map(),queue=[],waterCalls=[];let clock=0;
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
  const S={day:1,field:greenhouse?'greenhouse':'outdoor',weather:'sunny',rows,smart:false,decor:Array(10).fill(null),plots:Array.from({length:12},plot),greenhousePlots:Array.from({length:6},plot)};
  const crops=['lettuce','carrot','tomato','strawberry','sunflower','paprika'];
  const storage=new Map();
  const context=vm.createContext({console,document,innerWidth:width,innerHeight:height,devicePixelRatio:1,performance:{now:()=>clock},location:{search:''},URLSearchParams,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},matchMedia:()=>({matches:reducedMotion}),S,CROPS:Object.fromEntries(crops.map(k=>[k,{stages:4}])),careMode:false,popAnchor:null,sheetOpen:false,rand:seed=>()=>((seed=seed*16807%2147483647)-1)/2147483646,fieldRows:()=>S.field==='greenhouse'?2:S.rows,fieldPlots:()=>S.field==='greenhouse'?S.greenhousePlots:S.plots,plotCount:()=>(S.field==='greenhouse'?2:S.rows)*3,requestAnimationFrame:fn=>(queue.push(fn),queue.length),addEventListener:(k,f)=>callbacks.set(k,f),layout(){},renderAll(){},renderPlot(){},renderDecor(){},applyWeather(){},renderCarePlot(){},positionPopover(){},water(index){waterCalls.push(index);Object.assign((S.field==='greenhouse'?S.greenhousePlots:S.plots)[index],{wet:true,watered:true});context.renderPlot(index);},plant(){},harvest(){},clearIssue(){}});
  context.window=context;
  vm.runInContext(vendor,context);vm.runInContext(math,context);vm.runInContext(view,context);
  const flush=(time=clock)=>{clock=time;for(const fn of queue.splice(0))fn(time);};
  flush();
  return {context,S,plots,body,flush,storage,view:context.FarmView,ids,waterCalls};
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
