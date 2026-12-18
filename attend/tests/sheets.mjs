// Run the actual Apps Script against the SQL migrations. No network or student data.
import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {environment} from './sheet-support/services.mjs';
const worker=new Worker(new URL('./sheet-support/worker.mjs',import.meta.url));
await once(worker,'message');
const buffer=new SharedArrayBuffer(2**23);
function rpc(name,args=[],role='anon'){
  const h=new Int32Array(buffer,0,2);h.fill(0);
  worker.postMessage({name,args,role,buffer});
  if(Atomics.wait(h,0,0,12000)==='timed-out')throw Error('SQL worker timeout');
  const n=Atomics.load(h,1);assert(n>0&&n<=buffer.byteLength-8);
  const data=JSON.parse(Buffer.from(buffer,8,n).toString());
  if(data.failure)throw Error(data.failure);
  return data;
}
function admin(name,...args){
  const r=rpc(name,args,'admin');assert.equal(r.status,200,r.data.message);return r.data;
}
const contracts=new Map();
function client(){
  const e=environment({configured:false});
  e.handlers={
    nfc_sheet_claim:x=>rpc('nfc_sheet_claim',[x.p_ticket]),
    nfc_sheet_check:x=>rpc('nfc_sheet_check',[x.p_year,x.p_secret]),
    nfc_sheet_roster:x=>rpc('nfc_sheet_roster',[x.p_year,x.p_secret]),
    nfc_roster_preview:x=>{
      const response=rpc('nfc_roster_preview',[x.p_year,x.p_rows,x.p_options,x.p_secret]);
      if(response.status===200) contracts.set(response.data.preview_id,response.data.contract);
      return response;
    },
    nfc_roster_apply:x=>rpc('nfc_roster_apply',[x.p_preview,x.p_expected,x.p_secret]),
    sync_pull:x=>rpc('sync_pull',[x.p_secret,x.p_from,x.p_to]),
    sync_pull_sessions:x=>rpc('sync_pull_sessions',[x.p_secret,x.p_from,x.p_to]),
  };
  return e;
}
const links=(e)=>e.currentProps(),sheet=e=>e.roster().data;
const data=e=>sheet(e).slice(1);
const alert=e=>e.alerts.at(-1);
function ticket(year=2026){
  const t=admin('nfc_sheet_issue',year);
  return {version:3,year,url:'https://testproject.supabase.co',
    key:'sb_publishable_'+'synthetic'.repeat(3),ticket:t.ticket,id:t.id};
}
function pair(e,t=ticket()){
  e.ctx.code=JSON.stringify(t);e.eval('nfcPair(code)');delete e.ctx.code;
  assert.equal(links(e).NFC_LINK,t.id);assert.equal(links(e).NFC_YEAR,String(t.year));
}
function preview(e){
  e.run(e.promote?'nfcPreviewPromotion':'nfcPreview');assert(links(e).NFC_PREVIEW,alert(e));return links(e).NFC_PREVIEW;
}
function apply(e){
  e.run('nfcApply');assert.match(alert(e),/학생별 기록 대조를 마쳤/);
}
function save(e){preview(e);apply(e);}
function blocked(e,re){
  e.run(e.promote?'nfcPreviewPromotion':'nfcPreview');assert(!links(e).NFC_PREVIEW);assert.match(alert(e),re);
}
function seeded(){const e=client();pair(e);save(e);return e;}
function advance(e,scope='*'){
  pair(e,ticket(2027));e.promptQueue=[{text:scope}];e.run('nfcBuildPromotionDraft');
  const draft=e.sheets.get('진급 준비');assert(draft,alert(e));e.promote=true;
  for(const r of draft.data.slice(1))r[0]='2'+r[2].slice(1);
  return draft.data;
}
function copy(e){
  e.run('nfcServerRoster');
  const grid=e.sheets.get('서버 명단').data;
  assert.equal(grid.length,391);
  e.roster().data=structuredClone(grid);
}
let passed=0;
function test(name,fn){
  rpc('begin');
  try{fn();console.log("PASS",name);passed++;}finally{rpc('rollback');}
}
try{
  test('390 students, one metadata write, NFC normalization, revision and same-year correction',()=>{
    const e=client();pair(e);
    sheet(e)[1][1]='가상학생'.normalize('NFD');
    const id=preview(e);
    assert.equal(e.calls.at(-1).args.p_rows[0].name,'가상학생');
    assert.match(alert(e),/신규 발급 390명/);
    apply(e);
    assert.equal(e.writes.filter(w=>w.sheet==='명단'&&w.row>1&&w.col===7).length,1);
    const db=rpc('inspect');assert.equal(db.length,390);
    assert.equal(new Set(db.map(r=>r.student_uid)).size,390);
    assert.deepEqual(rpc('audit'),[{sheet_link_id:links(e).NFC_LINK,n:390}]);
    assert.equal(rpc('nfc_roster_apply',[id,contracts.get(id),links(e).NFC_V3_TOKEN]).status,200);
    assert.equal(rpc('audit')[0].n,390);
    sheet(e)[1][0]='10131';preview(e);e.promptQueue=[{text:'2027'}];e.run('nfcApply');
    assert.match(alert(e),/취소/);assert.deepEqual(rpc('inspect'),db);
    e.promptQueue=[{text:'2026'}];apply(e);assert.equal(sheet(e)[1][11],2);
  });
  test('one-use tickets, expiration, no automatic account inheritance, origin and grant scope',()=>{
    const e=client(),t=ticket();pair(e,t);const a=links(e).NFC_V3_TOKEN;
    const id=preview(e);e.user='B';e.run('nfcApply');assert.match(alert(e),/미리보기/);
    e.run('nfcCheckAccount');assert.match(alert(e),/연결 설정/);
    assert.throws(()=>pair(e,t),/이미 사용/);
    const expired=ticket();rpc('expireTicket',[expired.id]);
    assert.throws(()=>pair(e,expired),/만료/);
    const n=e.calls.length;assert.throws(()=>pair(e,{...t,url:'https://example.invalid'}),/공식/);
    assert.equal(e.calls.length,n);assert.deepEqual(e.propsFor('B'),{});
    pair(e);const b=links(e).NFC_V3_TOKEN;assert.notEqual(a,b);
    assert.equal(rpc('nfc_roster_apply',[id,contracts.get(id),b]).status,400);
    assert.equal(rpc('nfc_roster_apply',[id,contracts.get(id),null],'admin').status,400);
    assert.equal(rpc('nfc_sheet_roster',[2027,b]).status,400);
    assert.equal(rpc('sync_pull',[b,'2027-02-28','2027-03-01']).status,400);
    assert.equal(rpc('sync_pull_sessions',[b,'2027-03-01','2027-03-02']).status,400);
    assert.equal(rpc('nfc_sheet_issue',[2026]).status,400);
    assert.equal(rpc('nfc_sheet_links_list').status,400);
    assert(!JSON.stringify(admin('nfc_sheet_links_list')).includes('hash'));
    admin('nfc_sheet_revoke',links(e).NFC_LINK);
    assert.equal(rpc('nfc_sheet_check',[2026,b]).status,400);
    e.user='A';apply(e);assert.equal(rpc('inspect').length,390);
  });
  test('two users, overwritten shared table, manual edit, prompt race and new preview rejection',()=>{
    const e=client();pair(e);preview(e);
    e.user='B';pair(e);preview(e);e.user='A';e.run('nfcApply');
    assert.match(alert(e),/미리보기 표/);assert.equal(e.countCalls('nfc_roster_apply'),0);
    preview(e);e.sheets.get('동기화 미리보기').data[2][3]='11330';e.run('nfcApply');
    assert.match(alert(e),/미리보기 표/);
    preview(e);e.onConfirm=()=>{sheet(e)[1][1]='수정학생';};e.run('nfcApply');
    assert.match(alert(e),/달라졌/);assert.equal(e.countCalls('nfc_roster_apply'),0);
    e.onConfirm=null;preview(e);sheet(e)[1][1]='검증다시';e.run('nfcApply');
    assert.match(alert(e),/달라졌/);
    sheet(e)[1][7]='';blocked(e,/H열/);e.run('nfcApply');assert.match(alert(e),/먼저 미리보기/);
    assert.equal(rpc('inspect').length,0);
  });
  test('wrong-year 390-row promotion rejected with blank or explicitly incorrect year',()=>{
    const e=seeded(), db=rpc('inspect');
    for(const r of data(e)){r[0]='2'+r[0].slice(1);r[7]='';r[9]='';r[10]='';}
    blocked(e,/390건/);for(const r of data(e))r[7]=2026;
    blocked(e,/동일 학년도/);assert.deepEqual(rpc('inspect'),db);
    const token=links(e).NFC_V3_TOKEN;
    assert.equal(rpc('nfc_roster_preview',[2026,[],{mode:'sync'},token]).status,400);
    assert.equal(rpc('nfc_roster_preview',[2026,[{student_id:'10101',name:'가상학생'}],{mode:'sync'},token]).status,400);
  });
  test('proper promotion, retained dates blocked, target-year copy, no registration fields',()=>{
    const e=seeded(), prior=rpc('inspect');pair(e,ticket(2027));blocked(e,/H열/);
    for(const r of data(e))r[7]=2027;
    blocked(e,/날짜/);for(const r of data(e))r[7]=2026;advance(e);preview(e);assert.match(alert(e),/진급 390명/);apply(e);
    const all=rpc('inspect');assert.equal(all.length,780);assert.deepEqual(all.slice(0,390),prior);
    assert.equal(new Set(all.map(r=>r.student_uid)).size,390);
    for(const [i,r] of all.slice(390).entries())assert.equal(r.student_uid,prior[i].student_uid);
    const token=links(e).NFC_V3_TOKEN;
    const check=rpc('nfc_sheet_check',[2027,token]).data;
    assert.deepEqual(Object.keys(check).sort(),['count','link','ok','school_year']);assert.equal(check.count,390);
    const snapshot=rpc('nfc_sheet_roster',[2027,token]).data;
    assert(snapshot.students.every(r=>!('reg_code' in r)&&!('device_bound_at' in r)));
    copy(e);assert(data(e).every(r=>r[7]==='2027' && r[2]==='' && r[3]===''));
  });
  test('identity carry-over blocked, new person ID issued, swapped UIDs blocked',()=>{
    const e=seeded(),old=rpc('inspect');const draft=advance(e);
    const x=draft[1],y=draft[2];[x[6],y[6]]=[y[6],x[6]];
    blocked(e,/전년도/);[x[6],y[6]]=[y[6],x[6]];
    x[0]='10101';x[1]='가상신입생';blocked(e,/전년도/);
    x[6]='';blocked(e,/식별자/);
    e.promote=false;e.roster().data=[sheet(e)[0],['10101','가상신입생','','','','','',2027,'재적','2027-03-01','','']];
    save(e);assert.notEqual(sheet(e)[1][6],old[0].student_uid);
    assert.deepEqual(rpc('inspect').slice(0,390),old);
  });
  test('empty, whitespace, multiple duplicates, preserved missing row and skipped helper cells',()=>{
    const e=seeded(),db=rpc('inspect'),original=sheet(e);
    e.roster().data=original.slice(0,1);blocked(e,/비어/);
    e.roster().data.push(['  ',' ']);blocked(e,/비어/);
    e.roster().data=original;sheet(e)[2][0]='10101';sheet(e)[390][0]='11329';sheet(e)[3][6]=sheet(e)[1][6];
    blocked(e,/2행과 동일/);assert.match(alert(e),/390행/);assert.match(alert(e),/식별자 중복/);
    copy(e);sheet(e).splice(5,1,['','','','','','메모 전용']);
    preview(e);assert.match(alert(e),/누락 유지 1명/);sheet(e)[1][5]='보존';apply(e);
    assert.equal(sheet(e)[5][5],'메모 전용');assert.equal(sheet(e)[5][6],undefined);
    assert.equal(sheet(e)[1][5],'보존');assert.deepEqual(rpc('inspect'),db);
  });
  test('late entrant, terminal dates, missing or carried-over end, warnings, inclusive last day',()=>{
    const e=client();pair(e);sheet(e)[1][9]='';blocked(e,/시작일/);
    sheet(e)[1][9]='2026-12-01';save(e);const key=links(e).NFC_V3_TOKEN;
    const day=d=>rpc('sync_pull',[key,d,d]).data.attendance.map(r=>r.student_id);
    assert(!day('2026-09-01').includes('10101'));assert(day('2026-12-01').includes('10101'));
    const x=sheet(e)[1],y=sheet(e)[2];x[8]='전출';y[8]='졸업';y[10]='';blocked(e,/마지막 출석일/);
    y[10]='2026-12-17';x[10]='2027-02-28';blocked(e,/기존 종료일/);
    x[10]='2026-12-17';preview(e);assert.match(alert(e),/마지막 출석 대상일/);
    const grid=e.sheets.get('동기화 미리보기');assert.equal(grid.data[grid.getLastRow()-1][0],'확인 필요');apply(e);
    assert.equal(day('2026-12-17').length,390);assert.equal(day('2026-12-18').length,388);
  });
  test('last-moment sort detected after one write and blocked at next-year preview',()=>{
    const e=client();pair(e);preview(e);
    e.onWrite=r=>{if(r.sheet.name==='명단' && r.col===7){
      const d=sheet(e);[d[1],d[2]]=[d[2],d[1]];e.onWrite=null;
    }};
    e.run('nfcApply');assert.match(alert(e),/서버 적용 후 시트 대조에 실패/);assert(!links(e).NFC_PREVIEW);
    advance(e);blocked(e,/전년도/);assert.equal(rpc('inspect').length,390);
  });
  test('late response, stale retry and audit preservation',()=>{
    const a=client(),b=client();pair(a);const id=preview(a),key=links(a).NFC_V3_TOKEN;
    a.onRpc=name=>{if(name==='nfc_roster_apply')sheet(a)[1][1]='가상수정';};
    a.run('nfcApply');assert.match(alert(a),/서버 적용 후/);assert(!links(a).NFC_PREVIEW);
    assert(data(a).every(r=>!r[6]));pair(b);copy(b);sheet(b)[1][9]='2026-03-04';save(b);
    assert.equal(rpc('nfc_roster_apply',[id,contracts.get(id),key]).status,400);
    assert.equal(rpc('inspect')[0].revision,2);
  });
  test('expired, revoked or stale server plans cannot apply, and prior-year changes invalidate promotions',()=>{
    const a=client(),b=client();pair(a);pair(b);const key=links(b).NFC_V3_TOKEN;
    const old=preview(a);rpc('expire',[old]);a.run('nfcApply');assert.match(alert(a),/만료/);
    preview(b);save(a);b.run('nfcApply');assert.match(alert(b),/바뀌었/);
    copy(b);const id=preview(b);admin('nfc_sheet_revoke',links(b).NFC_LINK);
    assert.equal(rpc('nfc_roster_apply',[id,contracts.get(id),key]).status,400);
    pair(b);copy(b);advance(b);preview(b);
    sheet(a)[1][9]='2026-03-05';save(a);
    b.run('nfcApply');assert.match(alert(b),/바뀌었/);assert.equal(rpc('inspect').length,390);
  });
  for(const mode of ['reverse','short','extra','wrongUid','count']){
    test('damaged response '+mode+' rejected before any UID write',()=>{
      const e=client();pair(e);preview(e);const dispatch=e.handlers.nfc_roster_apply;
      e.handlers.nfc_roster_apply=x=>{
        const d=dispatch(x),r=d.data.rows;
        if(mode==='reverse')r.reverse();
        if(mode==='short')r.pop();
        if(mode==='extra')r.push(r[0]);
        if(mode==='wrongUid')r[0].student_uid=crypto.randomUUID();
        if(mode==='count')d.data.count--;
        return d;
      };
      e.run('nfcApply');assert.match(alert(e),/서버 적용 후/);assert(data(e).every(r=>!r[6]));
    });
  }
  test('cancelled session, 62-day limit, home movement and source survive sheet export',()=>{
    const e=client();pair(e);const d='2026-11-03';
    e.handlers.sync_pull_sessions=()=>({data:{ok:true,rows:[{att_date:d,session_id:'s',title:'화학',
      period_label:'1교시',session_state:'cancelled',student_id:'10101',name:'가상학생',student_uid:'u',
      enrolled:false,status:'present'}]}});
    e.promptQueue=[{text:d+','+d}];e.run('nfcPullSessions');
    const session=e.sheets.get('수업 출석').data[1];assert.equal(session[4],'휴강');assert.equal(session[8],'제외');
    e.promptQueue=[{text:'2026-01-01,2026-12-31'}];e.run('nfcPullSessions');assert.match(alert(e),/62일/);
    e.handlers.sync_pull=()=>({data:{version:3,attendance:[{date:d,student_uid:'u',student_id:'10101',
      school_year:2026,name:'가상학생',eligible:true,status:'present',whereabouts:'home',movement_source:'student'}],
      movements:[{att_date:d,student_uid:'u',kind:'home',id:'m',source:'student'}]}});
    e.promptQueue=[{text:d+','+d}];e.run('nfcPull');
    assert.equal(e.sheets.get('출석기록 v2').data[1][8],'하교');
    assert.equal(e.sheets.get('이동기록').data[1][4],'하교');
    assert.equal(e.sheets.get('이동기록').data[1].at(-1),'학생 태그');
  });
  // Exercise the actual admin DOM and the password dialog with synthetic local adapters.
  {
    rpc('begin');
    const dom=new JSDOM(readFileSync(new URL('../admin.html',import.meta.url),'utf8'),
      {url:'https://example.invalid/attend/admin.html',runScripts:'outside-only'});
    const w=dom.window, el=id=>w.document.getElementById(id);
    const e=client();
    let copied='',modal,issued;
    w.ATTEND_CONFIG={SUPABASE_URL:'https://testproject.supabase.co',SUPABASE_KEY:'sb_publishable_'+'synthetic'.repeat(3)};
    w.confirm=()=>true;
    Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async v=>{copied=v;}}});
    w.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},
      rpc:async(name,args)=>{
        const data=admin(name,...Object.values(args||{}));
        if(name==='nfc_sheet_issue')issued=data;
        return {data,error:null};
      }})};
    try{
      w.eval(readFileSync(new URL('../admin.js',import.meta.url),'utf8'));
      el('syncYear').value='2027';await el('btnSyncSecret').onclick();
      assert(issued && el('syncStatus').textContent.includes('사용 대기'));
      assert(!w.document.body.innerHTML.includes(issued.ticket));
      await el('btnCopySecret').onclick();
      assert.equal(JSON.parse(copied).year,2027);assert(el('syncSecretBox').classList.contains('hidden'));
      e.ctx.HtmlService={createHtmlOutput:html=>({html,setWidth(){return this;},setHeight(){return this;}})};
      e.ctx.SpreadsheetApp.getUi().showModalDialog=box=>{modal=box.html;};
      e.run('nfcSetup');
      const form=new JSDOM(modal,{runScripts:'outside-only'}),m=form.window;
      try{
        const field=m.document.getElementById('code');
        assert.equal(field.type,'password');field.value=copied;
        m.google={script:{run:{
          withSuccessHandler(f){this.done=f;return this;},withFailureHandler(f){this.fail=f;return this;},
          nfcPair(code){e.ctx.packet=code;this.done(e.eval('nfcPair(packet)'));delete e.ctx.packet;}
        }}};
        m.eval(m.document.querySelector('script').textContent);
        m.document.getElementById('form').onsubmit({preventDefault(){}});
        assert.equal(field.value,'');assert.equal(links(e).NFC_LINK,issued.id);
        assert(m.document.getElementById('result').textContent.includes('2027학년도'));
      }finally{m.close();}
      await el('btnRefreshLinks').onclick();
      assert.match(el('syncStatus').textContent,/연결 완료/);
      e.run('nfcCheckAccount');assert.match(alert(e),/2027학년도/);
      await el('syncStatus').querySelector('button').onclick();
      e.run('nfcCheckAccount');assert.match(alert(e),/연결 권한/);
      console.log('PASS admin issue, clipboard, masked pairing, status and revoke through SQL');passed++;
    }finally{dom.window.close();rpc('rollback');}
  }
  test('different school years and a shared sheet with blank H cannot authorize the wrong cohort',()=>{
    const e=client();pair(e);
    for(const r of data(e)){r[7]='';r[9]='';}
    blocked(e,/H열/);
    e.user='B';pair(e,ticket(2027));blocked(e,/H열/);
    assert.equal(e.countCalls('nfc_roster_preview'),0);
    assert.equal(rpc('inspect').length,0);
  });
  test('reacquiring lock, cancelled confirmation, stale form and unchanged output',()=>{
    const e=client();pair(e);preview(e);
    e.confirmation='NO';e.run('nfcApply');
    e.confirmation='YES';e.lockPlan=[true,false];e.run('nfcApply');
    assert.match(alert(e),/다른 동기화/);
    assert.equal(e.countCalls('nfc_roster_apply'),0);
    const d=sheet(e);[d[1],d[2]]=[d[2],d[1]];
    e.run('nfcApply');assert.match(alert(e),/달라졌/);
    assert.equal(rpc('inspect').length,0);
  });
  test('same-name promotions keep two identities, warn and preserve C:F headers',()=>{
    const e=client();sheet(e)[0][5]='교사 메모';sheet(e)[2][1]=sheet(e)[1][1];
    pair(e);save(e);const d=advance(e);blocked(e,/동명이인/);
    d[1][3]='10101';d[2][3]='10102';preview(e);
    assert.match(alert(e),/전년도 동명이인/);apply(e);
    assert.notEqual(sheet(e)[1][6],sheet(e)[2][6]);assert.equal(sheet(e)[0][5],'교사 메모');
    assert.equal(rpc('inspect').length,780);
  });
  test('G and L omitted, either year blocked on the sheet with no writes',()=>{
    const e=seeded(), before=rpc('inspect');
    for(const r of data(e)){r[0]='2'+r[0].slice(1);r[6]='';r[11]='';}
    blocked(e,/미확정 390건/);
    pair(e,ticket(2027));
    for(const r of data(e)){r[7]=2027;r[9]='2027-03-01';r[10]='';}
    blocked(e,/미확정 390건/);assert.deepEqual(rpc('inspect'),before);
  });
  test('388 of 390 blocked and all 13 classes must be accounted for',()=>{
    const e=seeded();const d=advance(e);d.splice(1,2);blocked(e,/390명.*388명/);
    assert.equal(rpc('inspect').length,390);
    assert.equal(admin('nfc_promotion_candidates',2027,'*').rows.filter(r=>!r.target_id).length,390);
    assert.equal(rpc('nfc_promotion_candidates',[2027,'*']).status,400);
    assert.equal(rpc('nfc_roster_history',[2026,'']).status,400);
  });
  test('scope of 30, changes to review columns, wrong scope, class remains after reload',()=>{
    const e=seeded(), initial=structuredClone(sheet(e)), d=advance(e,'101');
    assert.equal(d.length,31);assert.deepEqual(initial,sheet(e));
    preview(e);assert.match(alert(e),/미처리 예상 360명/);
    d[1][2]='10102';e.run('nfcApply');assert.match(alert(e),/달라졌/);
    d[1][2]='10101';for(const r of d.slice(1))r[4]='102';
    blocked(e,/전년도/);for(const r of d.slice(1))r[4]='101';
    save(e);assert.equal(rpc('inspect').length,420);
    assert.equal(admin('nfc_promotion_candidates',2027,'101').rows.filter(r=>r.target_id).length,30);
    e.promptQueue=[{text:'102'}];e.run('nfcBuildPromotionDraft');assert.match(alert(e),/덮어쓰지/);
    assert.equal(e.sheets.get('진급 준비').data[1][0],'20101');
  });
  test('two swapped matching names blocked even when the copied old number moves too',()=>{
    const e=client();sheet(e)[2][1]=sheet(e)[1][1];pair(e);save(e);const d=advance(e);
    [d[1][6],d[2][6]]=[d[2][6],d[1][6]];blocked(e,/전년도/);
    [d[1][2],d[2][2]]=[d[2][2],d[1][2]];blocked(e,/동명이인/);
    d[1][3]='10101';d[2][3]='10102';blocked(e,/D열/);
    assert.equal(rpc('inspect').length,390);
  });
  test('allow a real extra grade, never infer identity from the counts',()=>{
    const e=seeded();
    for(const r of data(e)){r[0]='2'+r[0].slice(1);r[1]='다른가상_'+r[0];r[6]='';r[11]='';}
    save(e);const a=rpc('inspect');assert.equal(a.length,780);
    assert.equal(new Set(a.map(r=>r.student_uid)).size,780);
  });
  test('missing or mismatched contract, late retry, audit without registration fields',()=>{
    const e=client();pair(e);const id=preview(e),c=contracts.get(id),key=links(e).NFC_V3_TOKEN;
    for(const expected of [null,{...c,year:2027},{...c,count:1},{...c,digest:'stale'},{...c,mode:'promote'}])
      assert.equal(rpc('nfc_roster_apply',[id,expected,key]).status,400);
    assert.equal(rpc('inspect').length,0);apply(e);
    const history=admin('nfc_roster_history',2026,'10101');
    assert.equal(history.length,1);assert.equal(history[0].batch,id.slice(0,8));
    assert.equal(history[0].source,'sheet');
    assert(!/reg_code|device|email|student_uid|credential/.test(JSON.stringify(history)));
    assert.equal(rpc('nfc_roster_apply',[id,c,key]).status,200);
    assert.equal(admin('nfc_roster_history',2026,'10101').length,1);
  });
  test('legitimate incoming first grade and single, explicit homonym intake',()=>{
    const e=seeded(), prior=new Set(rpc('inspect').map(x=>x.student_uid));
    const intake=data(e).map(r=>({school_year:2027,student_id:r[0],name:'가상입학_'+r[0],starts_on:'2027-03-01'}));
    const p=admin('nfc_roster_preview',2027,intake,{mode:'register'},null);
    assert(!p.rows);admin('nfc_roster_apply',p.preview_id,p.contract,null);
    assert.equal(rpc('inspect').filter(x=>x.school_year===2027&&prior.has(x.student_uid)).length,0);
    const transfer=[{school_year:2027,student_id:'11401',name:data(e)[0][1],starts_on:'2027-08-03'}];
    const args=[2027,transfer,{mode:'register'},null];
    assert.equal(rpc('nfc_roster_preview',args,'admin').status,400);
    args[2].new_confirmation='신규 11401';
    const q=admin('nfc_roster_preview',...args);admin('nfc_roster_apply',q.preview_id,q.contract,null);
    assert.equal(rpc('inspect').length,781);
  });
  async function browserTest(label,fn){
    rpc('begin');
    const dom=new JSDOM(readFileSync(new URL('../admin.html',import.meta.url),'utf8'),
      {url:'https://example.invalid/attend/admin.html',runScripts:'outside-only'});
    const w=dom.window,el=id=>w.document.getElementById(id);
    const t={el,w,applies:0};
    w.confirm=()=>true;
    w.ATTEND_CONFIG={SUPABASE_URL:'mock',SUPABASE_KEY:'test'};
    w.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:null}})},rpc:async(name,a)=>{
      if(t.rawError)return {error:{message:t.rawError}};
      if(name==='nfc_roster_apply')t.applies++;
      if(!['nfc_roster_apply','nfc_roster_preview','nfc_promotion_candidates'].includes(name))return {data:[]};
      const args=Object.values(a);
      if(name!=='nfc_promotion_candidates')args.push(null);
      const response=rpc(name,args,'admin');
      if(t.delay&&name==='nfc_roster_preview')await t.delay;
      return response.status===200?{data:response.data}:{error:response.data};
    }})};
    t.input=(id,value,type='input')=>{el(id).value=value;el(id).dispatchEvent(new w.Event(type,{bubbles:true}));};
    t.ready=()=>!el('btnApplyRoster').classList.contains('hidden');
    try{
      w.eval(readFileSync(new URL('../admin.js',import.meta.url),'utf8'));
      t.input('rYear','2027');
      await fn(t);console.log('PASS '+label);passed++;
    } finally{dom.window.close();rpc('rollback')}
  }
  await browserTest('synthetic address and credential-like messages kept out of admin and sheet alerts',async t=>{
    const e=seeded();
    for(const value of ['test'+'@example.invalid','sb_secret_'+'x'.repeat(25),'a'.repeat(50)]){
      t.rawError='처리 실패 '+value;
      t.input('rMode','register','change');t.input('rStart','2027-03-01');t.input('rPaste','10101 가상학생');
      await t.el('btnImport').onclick();
      for(const id of ['toast','importMsg']){
        assert.match(t.el(id).textContent,/요청을 처리/);assert(!t.el(id).textContent.includes(value));
      }
      e.ctx.nfcRun_(()=>{throw Error(t.rawError);});
      assert.match(alert(e),/요청을 처리/);assert(!alert(e).includes(value));
    }
  });
  await browserTest('admin two-column input rejects 390 mistaken registrations in both years',async t=>{
    const e=seeded(),before=rpc('inspect');
    t.input('rMode','register','change');
    for(const year of [2026,2027]){
      t.input('rYear',String(year));t.input('rStart',year+'-03-01');
      t.input('rPaste',data(e).map(r=>'2'+r[0].slice(1)+'\t'+r[1]).join('\n'));
      await t.el('btnImport').onclick();
      assert.match(t.el('importMsg').textContent,/미확정 390/);
      assert(!t.ready());await t.el('btnApplyRoster').onclick();
    }
    assert.equal(t.applies,0);assert.deepEqual(rpc('inspect'),before);
  });
  await browserTest('admin ignores delayed 2026 response after 2027 change and checks signature again',async t=>{
    t.input('rMode','register','change');t.input('rYear','2026');
    t.input('rStart','2026-03-01');t.input('rPaste','10101 가상입력');
    let release;t.delay=new Promise(done=>release=done);
    const late=t.el('btnImport').onclick();t.input('rYear','2027');t.input('rPaste','20101 가상수정');
    t.input('rStart','2027-03-01');release();await late;assert(!t.ready());
    await t.el('btnApplyRoster').onclick();assert.equal(t.applies,0);
    await t.el('btnImport').onclick();assert(t.ready());
    t.el('rPaste').value='20102 가상다른';await t.el('btnApplyRoster').onclick();
    assert.equal(t.applies,0);assert.equal(rpc('inspect').length,0);
    await t.el('btnImport').onclick();await t.el('btnApplyRoster').onclick();
    assert.equal(rpc('inspect')[0].student_id,'20102');
  });
  await browserTest('admin loads 30, refuses a missing row, checks old numbers, promotes whole class',async t=>{
    const e=client();sheet(e)[2][1]=sheet(e)[1][1];pair(e);save(e);
    const before=rpc('inspect');t.input('priorScope','101');await t.el('loadCohort').onclick();
    for(let i=0;i<29;i++)t.input('promote'+i,'2'+before[i].student_id.slice(1));
    await t.el('btnImport').onclick();assert(!t.ready());
    t.input('promote29','20130');t.input('verify0','10102');t.input('verify1','10101');
    await t.el('btnImport').onclick();assert(!t.ready());
    t.input('verify0','10101');t.input('verify1','10102');
    await t.el('btnImport').onclick();assert(t.ready(),t.el('importMsg').textContent);
    assert.match(t.el('previewBox').textContent,/360명/);
    await t.el('btnApplyRoster').onclick();
    const after=rpc('inspect').slice(390);assert.equal(after.length,30);
    assert(after.every((r,i)=>r.student_uid===before[i].student_uid));
  });
  {
    const {attendanceConfig,default:handler}=await import('../runtime-config.mjs');
    const origin='https://testproject.supabase.co';
    for(const key of ['','invalid','sb_secret_'+'x'.repeat(22)]){
      const response=await attendanceConfig({NFC_PUBLIC_ORIGIN:origin,NFC_PUBLIC_CLIENT_KEY:key});
      assert.equal(response.status,503);
      if(key)assert(!(await response.text()).includes(key));
    }
    const ok=await attendanceConfig({NFC_PUBLIC_ORIGIN:origin,NFC_PUBLIC_CLIENT_KEY:'sb_publishable_'+'x'.repeat(19)});
    assert.equal(ok.status,200);assert.match(ok.headers.get('cache-control'),/no-store/);
    const endpoint='https://example.invalid/attend/config.js',env={NFC_PUBLIC_ORIGIN:origin,NFC_PUBLIC_CLIENT_KEY:'sb_publishable_'+'y'.repeat(20),INTERNAL:'private-test'};
    const served=await handler.fetch(new Request(endpoint),env);
    const source=await served.text();
    assert.equal(served.status,200);assert(source.includes(env.NFC_PUBLIC_CLIENT_KEY));assert(!source.includes(env.INTERNAL));
    assert.equal((await handler.fetch(new Request(endpoint+'/extra'),env)).status,404);
    assert.equal((await handler.fetch(new Request(endpoint,{method:'POST'}),env)).status,405);
    console.log('PASS runtime requires only public client settings and rejects server keys');passed++;
  }

  console.log(passed+' sheet test groups passed');
}finally{rpc('finish');await worker.terminate();}
