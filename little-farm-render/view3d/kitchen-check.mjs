import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const recipes=html.split('/* FARM_RECIPES_START */')[1].split('/* FARM_RECIPES_END */')[0];
const state=html.slice(html.indexOf('function emptyPlot(){'),html.indexOf('function legacyFarm(){'));
const saves=[];
const crops=['lettuce','carrot','tomato','strawberry','sunflower','paprika'];
const context=vm.createContext({CROP_ORDER:crops,CROPS:Object.fromEntries(crops.map(crop=>[crop,{stages:4,regrow:crop==='tomato'?3:null}])),DECOR_ORDER:[],TITLE_MAX:100,earnedTitle:()=>null,window:{FarmView:{setCooking(){}}},saveNow(){saves.push(vm.runInContext('JSON.stringify(S)',context));},renderHUD(){},renderSheet(){},htmlText:String});
vm.runInContext(recipes+state,context);
const run=code=>vm.runInContext(code,context);
run("S=restoreState({v:1,day:8,coins:42,basket:{tomato:6},saleMarks:{tomato:[1,4]},plantSales:{tomato:0}})");
assert.equal(run('S.kitchen.eaten'),0,'old saves gain an empty kitchen');
assert.equal(run('S.coins'),42);assert.equal(run('S.basket.tomato'),6);
assert.equal(run("canCook('toString')"),false);
assert.equal(run("cookingStep('tomatoSoup',0)"),true);
run("cookingStep('tomatoSoup',1);cookingStep('tomatoSoup',2);cancelCooking()");
assert.equal(saves.length,0);assert.equal(run('S.basket.tomato'),6,'canceling preparation uses no ingredients');
assert.equal(run("cookingStep('tomatoSoup',3)"),false,'a canceled draft cannot complete');
for(let meal=0;meal<2;meal++)for(let step=0;step<=3;step++)assert.equal(run(`cookingStep('tomatoSoup',${step})`),true);
assert.equal(run('S.basket.tomato'),2);assert.equal(run('S.kitchen.dishes.tomatoSoup'),2);assert.equal(run('S.kitchen.cooked.tomatoSoup'),2);
assert.equal(run("cookingStep('tomatoSoup',3)"),false,'repeated completion cannot charge ingredients or duplicate a dish');
assert.equal(saves.length,2);assert.equal(run('S.plantSales.tomato'),0,'cooking does not grant sale titles');
assert.equal(run('JSON.stringify(S.saleMarks.tomato||[])'),'[]','consumed first-harvest markers do not move onto unrelated crops');
assert.equal(run("tasteMeal('tomatoSoup')"),true);assert.equal(run('S.kitchen.eaten'),1);
const copy=run('JSON.stringify(S)');context.copy=JSON.parse(copy);run('S=restoreState(copy)');
assert.equal(run('S.kitchen.dishes.tomatoSoup'),1);assert.equal(run('S.kitchen.cooked.tomatoSoup'),2);assert.equal(run('S.kitchen.eaten'),1);assert.equal(run('S.basket.tomato'),2);
assert.equal(run("cookingStep('gardenStew',0)"),false,'missing ingredients disable cooking');
run("S.kitchen.dishes.tomatoSoup=0");assert.equal(run("tasteMeal('tomatoSoup')"),false,'an empty dish inventory cannot be eaten');
assert.equal(run("restoreState({v:1,kitchen:{dishes:{unknown:99,tomatoSoup:-1},eaten:Infinity}}).kitchen.eaten"),0);
assert.equal(run("JSON.stringify(restoreState({v:1,kitchen:{dishes:{unknown:99,tomatoSoup:-1}}}).kitchen.dishes)"),'{"tomatoSoup":0}');
console.log('PASS: cooking steps, cancel/replay protection, exact ingredients and dish counts, sale markers, eating and old-save compatibility');

// Exercise real hand gestures through the same controller used by pointer and keyboard input.
run("S=freshState();S.basket={tomato:4,carrot:4,lettuce:4,strawberry:4,paprika:4}");
const gesture=code=>run(code);
const begin=id=>gesture(`cookingStep('${id}',0);var work=createKitchenWork('${id}',step=>cookingStep('${id}',step));`);
const stroke=(a,b)=>{context.a=a;context.b=b;gesture('work.down(a);work.move(b);work.up(b)');};
begin('tomatoSoup');
stroke({x:-1.15,z:-1.4},{x:-1.15,z:-1.4});
assert.equal(gesture('work.cuts'),0,'clicking the knife does not cut');
stroke({x:-1.15,z:-1.4},{x:-1.15,z:-1.2});
assert.equal(gesture('work.cuts'),0,'tiny drags do not cut');
for(let i=0;i<4;i++)stroke({x:-1.15,z:-1.4},{x:-1.15,z:-.1});
assert.equal(gesture('work.phase'),'load');
stroke({x:-1.15,z:-.75},{x:0,z:1.2});
assert.equal(gesture('work.phase'),'load','dropping beside the pot keeps ingredients on the board');
stroke({x:-1.15,z:-.75},{x:1.05,z:-.65});
assert.equal(gesture('work.phase'),'mix');
// Center jitter and back-and-forth movement must not complete stirring.
stroke({x:1.05,z:-.65},{x:1.07,z:-.67});
assert.equal(gesture('work.angle'),0);
gesture('work.down({x:1.55,z:-.65})');
for(let i=0;i<80;i++){const a=(i%2)*.4;context.point={x:1.05+Math.cos(a)*.5,z:-.65+Math.sin(a)*.5};gesture('work.move(point)');}
gesture('work.release()');assert.equal(gesture('work.phase'),'mix','shaking a spoon back and forth is not circular stirring');
for(let i=0;i<=50;i++){const a=i/12*Math.PI;context.point={x:1.05+Math.cos(a)*.5,z:-.65+Math.sin(a)*.5};gesture(i===0?'work.down(point)':'work.move(point)');}
gesture('work.release()');assert.equal(gesture('work.phase'),'plate');
assert.equal(gesture('S.basket.tomato'),4,'ingredients remain until all serving motions finish');
for(let i=0;i<2;i++)stroke({x:1.05,z:-.65},{x:1.05,z:1.05});
assert.equal(gesture('S.basket.tomato'),4);
stroke({x:1.05,z:-.65},{x:1.05,z:1.05});
assert.equal(gesture('work.phase'),'done');assert.equal(gesture('S.basket.tomato'),2);assert.equal(gesture('S.kitchen.dishes.tomatoSoup'),1);
stroke({x:1.05,z:-.65},{x:1.05,z:1.05});assert.equal(gesture('S.kitchen.dishes.tomatoSoup'),1,'extra drags do not duplicate the finished dish');
begin('lettuceSalad');for(let i=0;i<4;i++)stroke({x:-1.15,z:-1.4},{x:-1.15,z:-.1});
stroke({x:-1.15,z:-.75},{x:1.05,z:-.65});assert.equal(gesture('work.raw'),true,'salads use a mixing bowl without heat');
gesture('cancelCooking()');
for(let i=0;i<=50;i++){const a=i/12*Math.PI;context.point={x:1.05+Math.cos(a)*.5,z:-.65+Math.sin(a)*.5};gesture(i===0?'work.down(point)':'work.move(point)');}
assert.equal(gesture('work.phase'),'cancelled');assert.equal(gesture('S.basket.lettuce'),4,'cancelled or stale input cannot consume ingredients');
console.log('PASS: direct cutting strokes, pot drop targets, circular stirring, three ladle transfers, click/jitter rejection and cancelled-gesture protection');

// Reproduce ordinary short strokes on the lettuce, instead of a full-board vertical line.
begin('lettuceSalad');
gesture('work.down({x:-1.45,z:-.85});work.move({x:-1.05,z:-.75})');
assert.equal(gesture('work.cuts'),1,'a short diagonal lettuce cut updates while the finger is still down');
gesture('work.move({x:-.6,z:-.5});work.up({x:-.6,z:-.5})');
assert.equal(gesture('work.cuts'),1,'one held stroke cannot count multiple cuts');
stroke({x:-1.4,z:-.75},{x:-1,z:-.75});
stroke({x:-1.15,z:-.6},{x:-1.15,z:-1});
stroke({x:-1.1,z:-.8},{x:-1.5,z:-.5});
assert.equal(gesture('work.phase'),'load','four short cuts in different directions prepare the lettuce');
assert.equal(gesture('S.basket.lettuce'),4);
for(const id of ['lettuceSalad','tomatoSoup','carrotSoup','gardenStew','strawberryBowl','stuffedPepper']){
  begin(id);gesture('work.down({x:-1.15,z:-.75})');
  for(let i=0;i<40;i++)gesture(`work.move({x:${-1.15+(i%2)*.04},z:-.75})`);
  assert.equal(gesture('work.cuts'),0,'tiny back-and-forth jitter must not count');
  gesture('work.release()');
  for(let i=0;i<4;i++)stroke({x:-1.4,z:-.85},{x:-1,z:-.65});
  assert.equal(gesture('work.phase'),'load',id+' accepts short ingredient strokes');
  gesture('cancelCooking()');
}
console.log('PASS: short lettuce cuts in every direction, immediate feedback, one cut per stroke, jitter rejection and six-recipe cancellation');

begin('stuffedPepper');
for(let i=0;i<4;i++)stroke({x:-1.4,z:-.85},{x:-1,z:-.65});
assert.equal(gesture('work.cutMarks.length'),4,'cut locations are retained for local ingredient splitting');
stroke({x:-1.15,z:-.75},{x:1.05,z:-.65});
assert.equal(gesture('work.fillMode'),true);
const beforeFill=gesture('JSON.stringify(S.basket)');
stroke({x:-1.15,z:-.75},{x:0,z:1});
assert.equal(gesture('work.fills'),0);assert.match(gesture('work.feedback'),/그릇/);
for(let i=0;i<3;i++)stroke({x:-1.15,z:-.75},{x:1.05,z:-.65});
assert.equal(gesture('work.phase'),'plate','pepper preparation requires three actual filling transfers');
assert.equal(gesture('JSON.stringify(S.basket)'),beforeFill,'filling alone never consumes inventory');
for(let i=0;i<3;i++)stroke({x:1.05,z:-.65},{x:1.05,z:1.05});
assert.equal(gesture('work.phase'),'done');assert.equal(gesture('S.kitchen.dishes.stuffedPepper'),1);
console.log('PASS: pepper-specific filling, wrong-target feedback, recorded cut locations and unchanged ingredient accounting');
