(function(root){
'use strict';
const LIMIT=100000;
const META={TA1:['외부 온도 1','°C','temperature'],TA2:['외부 온도 2','°C','temperature'],T:['보드 온도','°C','temperature'],RH:['습도','%','humidity'],LX:['조도','lx','sun'],L:['상대 밝기','0–255','sun'],P:['기압','hPa','pressure'],C:['이산화탄소','ppm','co2'],A:['아날로그 입력','ADC','analog'],V:['전압','V','voltage']};
const ALIASES=new Map([['t','T'],['temp','T'],['temperature','T'],['온도','T'],['ta','TA1'],['ta1','TA1'],['외부온도','TA1'],['ta2','TA2'],['rh','RH'],['humidity','RH'],['습도','RH'],['l','L'],['light','L'],['lx','LX'],['lux','LX'],['조도','L'],['p','P'],['pressure','P'],['c','C'],['co2','C'],['co₂','C'],['a','A'],['센서값','A'],['v','V']]);
const number=s=>typeof s==='string'&&s.trim()!==''&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s.trim())&&Number.isFinite(Number(s))?Number(s):null;
const meta=key=>Object.hasOwn(META,key)?META[key]:[key,'단위 미지정','analog'];
function reading(key,raw,value=raw,quality='정상'){return{key,raw,value,unit:meta(key)[1],quality};}
function parseFrame(line,protocol){
 if(typeof line!=='string'||line.length>2048)return{error:'한 줄이 너무 길거나 문자열이 아닙니다.'};
 const original=line.trim();if(!original)return null;
 let clean=original,board=null;
 if(clean.startsWith('@MB1:')){
  const m=clean.match(/^@MB1:(-?\d{1,10}):(\d{1,2}):([a-z0-9]{5});(.*)$/i);
  if(!m||protocol!=='named')return{error:'보드 식별 형식과 선택한 기록기 형식이 맞지 않습니다.'};
  board={id:m[1],number:Number(m[2]),code:m[3]};clean=m[4];
  if(!clean)return{board,deviceMs:null,readings:[],rawLine:original};
 }
 const parts=clean.split(',').map(v=>v.trim());let readings=[],deviceMs=null;
 if(protocol==='temp'){
  if(parts.length!==4||parts[0]!=='T'||number(parts[1])===null||number(parts[1])<0)return{error:'온도 기록기 형식은 T,시간(ms),센서1×100,센서2×100 입니다.'};
  deviceMs=number(parts[1]);
  for(let i=2;i<4;i++){
   const key='TA'+(i-1),raw=parts[i]==='x'?null:number(parts[i]);
   if(raw===null&&parts[i]!=='x')return{error:'온도 숫자 또는 결측 표시 x가 필요합니다.'};
   const v=raw===null?null:raw/100;
   readings.push(reading(key,raw,v,v===null?'결측':v< -55||v>125?'범위 확인':v===85?'85℃ 확인 필요':'정상'));
  }
 }else if(protocol==='voltage'){
  if(parts.length!==4||parts.some(v=>number(v)===null))return{error:'전압 기록기 형식은 시간(ms),P1합,P2합,횟수 입니다.'};
  const [t,s1,s2,n]=parts.map(Number);
  if(t<0||!Number.isInteger(n)||n<1||s1<0||s2<0||s1/n>1023||s2/n>1023)return{error:'전압 입력의 시간·ADC·횟수를 확인하세요.'};
  deviceMs=t;readings=[reading('V',s1/n,s1/n/1023*3.3,'3.3V 기준 환산·보정 전')];
 }else if(protocol==='named'){
  const chunks=clean.split(/[,;\t]+/).map(v=>v.trim());const used=new Set();
  if(chunks.length>16)return{error:'한 줄에 최대 16개 채널을 보낼 수 있습니다.'};
  for(const chunk of chunks){
   const m=chunk.match(/^([^=:]{1,40})\s*[=:]\s*(.+)$/);if(!m)return{error:'이름=값 형식이 필요합니다. 숫자만 있는 줄은 기록기 형식을 확인하세요.'};
   const label=m[1].trim(),key=ALIASES.get(label.toLowerCase())||label;
   if(used.has(key))return{error:'같은 채널 이름이 한 줄에 중복되었습니다.'};used.add(key);
   const v=m[2].trim()==='x'?null:number(m[2]);
   if(v===null&&m[2].trim()!=='x')return{error:'값은 유한한 숫자 또는 x여야 합니다.'};
   const quality=v===null?'결측':key==='L'&&(v<0||v>255)?'범위 확인':key==='RH'&&(v<0||v>100)?'범위 확인':key==='V'?'전송값':'정상';
   readings.push(reading(key,v,v,quality));
  }
 }else return{error:'기록기 형식을 선택하세요.'};
 return{board,deviceMs,readings,rawLine:original};
}
// Each connection owns its decoder and unfinished line. Long lines are discarded as a whole.
function lineReceiver(onLine,onError=()=>{}){
 const decoder=new TextDecoder();let buffer='',dropping=false;
 return bytes=>{
  const text=typeof bytes==='string'?bytes:decoder.decode(bytes,{stream:true});
  for(const ch of text){
   if(ch==='\n'){if(!dropping&&buffer.trim())onLine(buffer.replace(/\r$/,''));buffer='';dropping=false;}
   else if(!dropping){buffer+=ch;if(buffer.length>2048){buffer='';dropping=true;onError('한 줄이 너무 길어 제외했습니다.');}}
  }
 };
}
function continuous(points,start=0,end=Infinity){
 const runs=[];let run=[],last=null;
 for(const p of points){
  if(p.t<start||p.t>end)continue;
  const good=p.value!==null&&Number.isFinite(p.value)&&!['범위 확인','85℃ 확인 필요'].includes(p.quality);
  if(!good||last&&(p.segment!==last.segment||p.t-last.t>Math.max(5,(p.interval||1)*3))){if(run.length)runs.push(run);run=[];}
  if(good){run.push(p);last=p;}else last=null;
 }
 if(run.length)runs.push(run);return runs;
}
function fit(points,start=0,end=Infinity){
 const runs=continuous(points,start,end);
 let best=[];for(const run of runs)if(run.length>best.length)best=run;
 if(best.length<2)return null;
 const n=best.length,xm=best.reduce((s,p)=>s+p.t,0)/n,ym=best.reduce((s,p)=>s+p.value,0)/n;
 let xx=0,xy=0,yy=0;for(const p of best){xx+=(p.t-xm)**2;xy+=(p.t-xm)*(p.value-ym);yy+=(p.value-ym)**2;}
 if(xx===0)return null;const slope=xy/xx;
 return{n,slope,slopePerMinute:slope*60,r2:yy===0?null:Math.min(1,Math.max(0,xy*xy/(xx*yy))),start:best[0].t,end:best.at(-1).t,segment:best[0].segment};
}
function endpointRate(points,start=0,end=Infinity){
 const runs=continuous(points,start,end);if(runs.length!==1||runs[0].length<2)return null;
 const a=runs[0][0],b=runs[0].at(-1);if(b.t<=a.t)return null;
 return{start:a.t,end:b.t,startValue:a.value,endValue:b.value,delta:b.value-a.value,perMinute:(b.value-a.value)/(b.t-a.t)*60};
}
function stats(points,start=0,end=Infinity){
 const valid=points.filter(p=>p.t>=start&&p.t<=end&&p.value!==null&&Number.isFinite(p.value)&&!['범위 확인','85℃ 확인 필요'].includes(p.quality));
 if(!valid.length)return null;
 let lo=Infinity,hi=-Infinity,sum=0;for(const p of valid){lo=Math.min(lo,p.value);hi=Math.max(hi,p.value);sum+=p.value;}
 return{n:valid.length,first:valid[0].value,last:valid.at(-1).value,min:lo,max:hi,delta:valid.at(-1).value-valid[0].value,mean:sum/valid.length,fit:fit(points,start,end),rate:endpointRate(points,start,end)};
}
function cooling(t,initial,ambient,tau){return ambient+(initial-ambient)*Math.exp(-t/tau);}
function sampleTime(clock,deviceMs,hostElapsed){
 if(deviceMs===null)return hostElapsed;
 if(clock.anchorDeviceMs===null||clock.anchorDeviceMs===undefined){clock.anchorDeviceMs=deviceMs;clock.anchorT=hostElapsed;}
 return clock.anchorT+(deviceMs-clock.anchorDeviceMs)/1000;
}
function demoFrame(t,options){
 const {initial1=65,initial2=65,ambient=23,tau1=240,tau2=480}=options;
 return{deviceMs:Math.round(t*1000),rawLine:'가상 냉각 모델',readings:[reading('TA1',cooling(t,initial1,ambient,tau1)),reading('TA2',cooling(t,initial2,ambient,tau2))]};
}
function csvCell(v){let s=v===null||v===undefined?'':String(v);if(typeof v==='string'&&(/^[=+\-@\t\r]/.test(s)||/^\s+[=+\-@]/.test(s)))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
function toCsv(project){
 const rows=[['실험','조건','출처','경과 시간(초)','수신 시각','기기 경과시간(ms)','기기','채널','이름','단위','값','원시값','구간','품질','원문']];
 for(const row of project.rows){const channel=project.channels.find(c=>c.id===row.channelId);rows.push([project.experiment,project.condition,row.source,row.t.toFixed(3),row.receivedAt,row.deviceMs,row.deviceName,row.key,channel?.name||meta(row.key)[0],row.unit,row.value,row.raw,row.segment,row.quality,row.rawLine]);}
 return '\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n');
}
function validateSettings(value){
 if(!value||typeof value!=='object'||!Array.isArray(value.channels)||value.channels.length>64||!value.panels||typeof value.panels!=='object')throw Error('화면 설정 형식을 확인하세요.');
 const channels=value.channels.map(c=>{if(!c||typeof c.id!=='string'||c.id.length>100||typeof c.name!=='string'||c.name.length>40||!/^#[0-9a-f]{6}$/i.test(c.color)||!['thermometer','number','gauge'].includes(c.view))throw Error('센서 이름·색상·표시 설정을 확인하세요.');return{id:c.id,name:c.name,color:c.color,view:c.view,visible:c.visible!==false};});
 const panels={};for(const p of ['apparatus','graph','cards','analysis','table'])panels[p]=value.panels[p]!==false;
 if(!Object.values(panels).some(Boolean))throw Error('화면에는 한 개 이상 표시해야 합니다.');
 return{channels,panels};
}
function validateProject(p){
 if(!p||p.kind!=='kong-science-dashboard'||p.version!==1||!Array.isArray(p.rows)||p.rows.length>LIMIT||!Array.isArray(p.channels)||p.channels.length>64)throw Error('이 대시보드의 기록 파일이 아닙니다.');
 const settings=validateSettings({channels:p.channels,panels:p.panels});
 const ids=new Set();for(const c of p.channels){if(ids.has(c.id)||typeof c.key!=='string'||typeof c.unit!=='string'||c.key.length>40||c.unit.length>30)throw Error('채널 정보가 잘못되었습니다.');ids.add(c.id);}
 const sourceSet=new Set(p.rows.map(r=>r?.source));if(sourceSet.size>1)throw Error('하나의 기록 파일에는 같은 출처의 자료만 있어야 합니다.');
 const rows=p.rows.map(r=>{
  if(!r||!ids.has(r.channelId)||!Number.isFinite(r.t)||r.t<0||r.t>1e8||!(r.value===null||Number.isFinite(r.value))||!(r.raw===null||Number.isFinite(r.raw))||!(r.deviceMs===null||Number.isFinite(r.deviceMs))||!['실제 측정','가상 체험','수동 입력'].includes(r.source)||typeof r.segment!=='string'||r.segment.length>100||typeof r.key!=='string'||typeof r.unit!=='string'||typeof r.deviceName!=='string'||r.deviceName.length>100||typeof r.receivedAt!=='string'||!Number.isFinite(Date.parse(r.receivedAt))||typeof r.quality!=='string'||r.quality.length>80||typeof r.rawLine!=='string'||r.rawLine.length>2048)throw Error('기록의 값·시간·출처를 확인하세요.');
  const ch=p.channels.find(c=>c.id===r.channelId);if(ch.key!==r.key||ch.unit!==r.unit)throw Error('채널의 물리량·단위가 기록과 맞지 않습니다.');
  return{channelId:r.channelId,t:r.t,value:r.value,raw:r.raw,deviceMs:r.deviceMs,interval:Number.isFinite(r.interval)&&r.interval>0?r.interval:1,source:r.source,segment:r.segment,key:r.key,unit:r.unit,deviceName:r.deviceName,receivedAt:r.receivedAt,quality:r.quality,rawLine:r.rawLine};});
 rows.sort((a,b)=>a.t-b.t);
 const source=rows[0]?.source||p.source;if(!['실제 측정','가상 체험','수동 입력'].includes(source))throw Error('기록 출처를 확인하세요.');
 return{kind:'kong-science-dashboard',version:1,source,rows,ambient:Number.isFinite(p.ambient)&&p.ambient>=-50&&p.ambient<=100?p.ambient:23,channels:p.channels.map(c=>({...settings.channels.find(s=>s.id===c.id),key:c.key,unit:c.unit,icon:meta(c.key)[2]})),panels:settings.panels,condition:String(p.condition||'').slice(0,160),experiment:p.experiment==='common'?'common':'cooling',marks:Array.isArray(p.marks)?p.marks.filter(m=>m&&Number.isFinite(m.t)&&m.t>=0&&typeof m.label==='string').slice(0,1000).map(m=>({t:m.t,label:m.label.slice(0,80)})):[]};
}
const api={LIMIT,META,meta,parseFrame,lineReceiver,continuous,fit,endpointRate,stats,cooling,sampleTime,demoFrame,csvCell,toCsv,validateSettings,validateProject};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DashCore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
