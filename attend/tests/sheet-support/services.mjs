// Only mock Google services. Every accepted RPC dispatches to in-memory PostgreSQL.
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const source = fs.readFileSync(new URL('../../sheets/Code.gs',import.meta.url),'utf8');
const FIXED_TIME = Date.parse('2026-12-18T00:00:00Z');
class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : [FIXED_TIME])); }
  static now() { return FIXED_TIME; }
}
const clone = value => JSON.parse(JSON.stringify(value));
const HEADERS = ['학번','이름','등록코드','휴대폰','구분','메모','학생 식별자','학년도','재적 상태','시작일','종료일','명단 버전'];
const uid = index => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
function roster({existing=false, year=2026}={}) {
  const result=[];
  for(let cls=1;cls<=13;cls++) for(let no=1;no<=30;no++) {
    const id=`1${String(cls).padStart(2,'0')}${String(no).padStart(2,'0')}`;
    result.push([id,`가상학생_${id}`,'','','','',existing?uid(result.length):'',year,'재적',`${year}-03-01`,'',existing?1:'']);
  }
  return result;
}
function colIndex(str) { return [...str].reduce((v,c)=>v*26+c.charCodeAt(0)-64,0); }
class MockRange {
  constructor(sheet,row,col,numRows,numCols) {
    for(const n of [row,col,numRows,numCols]) assert.ok(Number.isInteger(n)&&n>0,'Invalid mock range bounds');
    this.sheet=sheet;this.row=row;this.col=col;this.numRows=numRows;this.numCols=numCols;
  }
  getFormulas(){return this.getValues().map(row=>row.map(()=>''));}
  getValues() {
    return Array.from({length:this.numRows},(_,r)=>Array.from({length:this.numCols},(_,c)=>this.sheet.data[this.row+r-1]?.[this.col+c-1]??''));
  }
  getDisplayValues(){return this.getValues().map(row=>row.map(v=>v==null?'':String(v)));}
  setValues(rows){
    assert.equal(rows.length,this.numRows,'setValues row shape');
    rows.forEach(row=>assert.equal(row.length,this.numCols,'setValues col shape'));
    if(this.sheet.env.onWrite) this.sheet.env.onWrite(this);
    for(let r=0;r<this.numRows;r++) {
      if(!this.sheet.data[this.row+r-1])this.sheet.data[this.row+r-1]=[];
      for(let c=0;c<this.numCols;c++)this.sheet.data[this.row+r-1][this.col+c-1]=rows[r][c];
    }
    this.sheet.env.writes.push({sheet:this.sheet.name,row:this.row,col:this.col,numRows:this.numRows,numCols:this.numCols});
    return this;
  }
  clearContent(){return this.setValues(Array.from({length:this.numRows},()=>Array(this.numCols).fill('')));}
  setBackground(){return this;} setFontColor(){return this;} setFontWeight(){return this;}
  setNumberFormat(){return this;} setDataValidation(){return this;} setNote(){return this;}
}
class MockSheet {
  constructor(env,name,data=[]){this.env=env;this.name=name;this.data=data;this.maxRows=Math.max(1000,data.length);this.maxColumns=26;}
  getSheetId(){return [...this.env.sheets.keys()].indexOf(this.name)+1;}
  getLastRow(){for(let i=this.data.length-1;i>=0;i--)if(this.data[i]?.some(v=>v!==''&&v!==null&&v!==undefined))return i+1;return 0;}
  getMaxRows(){return this.maxRows;} getMaxColumns(){return this.maxColumns;}
  getRange(row,col,numRows=1,numCols=1){
    if(typeof row==='string'){
      const whole=/^([A-Z]+):([A-Z]+)$/.exec(row),single=/^([A-Z]+)(\d+)$/.exec(row);
      if(whole)return new MockRange(this,1,colIndex(whole[1]),this.maxRows,colIndex(whole[2])-colIndex(whole[1])+1);
      if(single)return new MockRange(this,Number(single[2]),colIndex(single[1]),1,1);
      throw Error('Unsupported mock A1 range '+row);
    }
    return new MockRange(this,row,col,numRows,numCols);
  }
  insertRowsAfter(at,n){this.maxRows+=n;return this;} insertColumnsAfter(at,n){this.maxColumns+=n;return this;}
  setFrozenRows(){return this;} setColumnWidths(){return this;} setColumnWidth(){return this;}
}

function environment({rows=roster()}={}) {
  const env={user:'A',props:{A:{},B:{}},sheets:new Map(),alerts:[],calls:[],writes:[],lockAttempts:[],lockHeld:false,
    lockPlan:[],promptQueue:[],confirmation:'YES',
    onConfirm:null,onRpc:null,onWrite:null,handlers:{},flushes:0};
  env.sheets.set('명단',new MockSheet(env,'명단',[HEADERS.slice(),...rows.map(r=>r.slice())]));

  env.currentProps=()=>env.props[env.user]??(env.props[env.user]={});
  env.roster=()=>env.sheets.get('명단');
  env.countCalls=name=>env.calls.filter(c=>c.name===name).length;
  env.propsFor=user=>clone(env.props[user]||{});
  env.edit=(r,c,value)=>{env.roster().data[r-1][c-1]=value;};
  env.run=name=>vm.runInContext(`${name}()`,env.ctx,{timeout:10000});
  env.eval=expression=>vm.runInContext(expression,env.ctx,{timeout:10000});
  const properties={
    getProperty:key=>env.currentProps()[key]??null,
    setProperties:values=>{Object.assign(env.currentProps(),values);return properties;},
    setProperty:(key,value)=>{env.currentProps()[key]=value;return properties;},
    deleteProperty:key=>{delete env.currentProps()[key];return properties;}
  };
  const lock={tryLock(ms){const allowed=env.lockPlan.length?env.lockPlan.shift():true;env.lockAttempts.push({ms,allowed});if(allowed)env.lockHeld=true;return allowed;},releaseLock(){env.lockHeld=false;}};
  const menu={addItem(){return this;},addSeparator(){return this;},addToUi(){return this;}};
  const ui={Button:{OK:'OK',CANCEL:'CANCEL',YES:'YES',NO:'NO'},ButtonSet:{OK_CANCEL:'OK_CANCEL',YES_NO:'YES_NO'},
    createMenu:()=>menu,
    prompt(title,message,buttons){env.lockHeld=false;const item=env.promptQueue.shift()||{button:'CANCEL',text:''};if(item.hook)item.hook(env);return{getSelectedButton:()=>item.button??'OK',getResponseText:()=>item.text};},
    alert(...args){env.alerts.push(String(args[0]));env.lockHeld=false;if(args.includes('YES_NO')){if(env.onConfirm)env.onConfirm(env);return env.confirmation;}return 'OK';}
  };
  const ss={getSheetByName:name=>env.sheets.get(name)??null,insertSheet(name){const sh=new MockSheet(env,name);env.sheets.set(name,sh);return sh;},
    setActiveSheet(sh){env.activeSheet=sh.name;return ss;},setSpreadsheetTimeZone(tz){env.timeZone=tz;return ss;}};
  const validation={requireValueInList(){return this;},setAllowInvalid(){return this;},build(){return {};}};
  const UrlFetchApp={fetch(_url,options){
    assert.equal(options.followRedirects,false);
    assert.equal(new URL(_url).hostname,'testproject.supabase.co');
    // Parse only the RPC name. The URL is never opened; HTTP libraries are not imported.
    const name=String(_url).split('/').at(-1);const args=JSON.parse(options.payload);
    env.calls.push({name,args:clone(args),user:env.user,network_performed:false});
    if(env.onRpc)env.onRpc(name,args,env);
    if (!Object.hasOwn(env.handlers,name))throw Error("No local SQL handler");
    const response=env.handlers[name](args,env);
    return{getResponseCode:()=>response.status??200,getContentText:()=>typeof response.raw==='string'?response.raw:JSON.stringify(response.data)};
  }};
  env.ctx=vm.createContext({Date:FixedDate,SpreadsheetApp:{getActive:()=>ss,getUi:()=>ui,flush(){env.flushes++;},newDataValidation:()=>validation},
    PropertiesService:{getUserProperties:()=>properties},LockService:{getDocumentLock:()=>lock},UrlFetchApp,
    Utilities:{Charset:{UTF_8:'UTF-8'},DigestAlgorithm:{SHA_256:'SHA_256'},computeDigest(algo,value){assert.equal(algo,'SHA_256');return[...crypto.createHash('sha256').update(value,'utf8').digest()];},base64Encode:bytes=>Buffer.from(bytes).toString('base64'),formatDate(date,tz,format){assert.equal(tz,'Asia/Seoul');const local=new Date(date.getTime()+9*3600000).toISOString();return format==='HH:mm:ss'?local.slice(11,19):local.slice(0,10);}}
  });
  vm.runInContext(source,env.ctx,{filename:'Code.gs',timeout:10000});
  env.eval('NFC.originDigest=nfcDigest_("https://testproject.supabase.co")');
  return env;
}

export {environment};
