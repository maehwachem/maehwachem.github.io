import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';

const db=new PGlite({extensions:{pgcrypto}});
const query=async(sql,args=[]) => (await db.query(sql,args)).rows;
const scalar=async(sql,args=[]) => Object.values((await query(sql,args))[0])[0];
const call=(fn,args=[]) => scalar('select public.'+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+')',args);
const read=path=>readFile(new URL(path,import.meta.url),'utf8');
const owner=crypto.randomUUID(), teacherA=crypto.randomUUID(), teacherB=crypto.randomUUID(), other=crypto.randomUUID();
async function signIn(id) {
  await query('reset role');
  await query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
  await query('set role authenticated');
}
try {
  for (const f of ['baseline.sql','baseline-functions.sql',...(await readdir(new URL('../../supabase/migrations/',import.meta.url))).sort().map(n=>'../../supabase/migrations/'+n)]) {
    await db.exec(await read(f));
  }
  for (const [id,email] of [[owner,'owner'],[teacherA,'one'],[teacherB,'two'],[other,'unassigned']])
    await query('insert into auth.users(id,email) values($1,$2)',[id,email+'@example.invalid']);
  await query('insert into teachers(user_id,email) values($1,$2)',[owner,'owner@example.invalid']);
  await signIn(owner);
  const today=await scalar("select (now() at time zone 'Asia/Seoul')::date::text"),year=await call('nfc_year',[today]);
  const yesterday=await scalar('select ($1::date-1)::text',[today]);
  const assign=(person,room,enable=true) => call('nfc_assign_teacher_class',[person+'@example.invalid',year,3,room,enable]);
  await assign('one',1); await assign('two',2); await assign('one',1);
  const assignments=await call('nfc_teacher_class_list');
  assert.equal(assignments.length,2);
  assert(assignments.every(t=>t.email===null&&t.assignment_ref));
  assert(!JSON.stringify(assignments).includes('@'));
  const ref=assignments.find(t=>t.class_no===1).assignment_ref;
  await assert.rejects(()=>call('nfc_remove_assignment',[ref,year,3,2]),/배정/);
  await call('nfc_calendar',[today,today,0,true,'검증']);
  const plan=await call('nfc_roster_preview',[year,[{student_id:'30101',name:'가학생'},{student_id:'30201',name:'나학생'}].map(row=>({...row,school_year:year})),{mode:'register'}]);
  await call('nfc_roster_apply',[plan.preview_id,plan.contract]);
  const both=await call('nfc_roster',[year]);
  const ticket=await call('nfc_sheet_issue',[year]);
  const sheetKey=(await call('nfc_sheet_claim',[ticket.ticket])).credential;
  assert.equal((await call('nfc_sheet_roster',[year,sheetKey])).students.length,2);
  assert.equal((await call('sync_pull',[sheetKey,today,today])).attendance.length,2);
  assert.equal((await call('sync_pull_sessions',[sheetKey,today,today])).ok,true);
  const session=crypto.randomUUID();
  await query('reset role');
  await query("insert into class_sessions(id,att_date,title,period_label,opens_at,late_at,closes_at) values($1,$2,'혼합 수업','2교시',now(),now(),now()+interval '1 hour')",[session,today]);
  for (const s of both) {
    await query("insert into class_records(session_id,student_uid,student_id,name,grade,class_no,number) values($1,$2,$3,$4,$5,$6,$7)",[session,s.student_uid,s.student_id,s.name,s.grade,s.class_no,s.number]);
    await query("insert into movements(id,student_uid,att_date,kind,happened_at,reason,actor) values($1,$2,$3,'early',now(),'옛 상세 입력',$4)",[crypto.randomUUID(),s.student_uid,today,owner]);
  }
  const records=(type,start=today,end=today)=>call('nfc_assigned_report',[type,start,end]);
  for (const [teacher,number] of [[teacherA,'30101'],[teacherB,'30201']]) {
    await signIn(teacher);
    for(const kind of ['roster','attendance','movements','sessions']) {
      const rows=await records(kind);
      assert.deepEqual(rows.map(s=>s.student_id),[number],kind);
      assert(!('reg_code' in rows[0]) && !('student_uid' in rows[0]) && !('note' in rows[0]));
      if (kind==='movements') assert.equal(rows[0].reason,'기타 승인 사유');
      assert.deepEqual(await records(kind,yesterday,yesterday),[]);
    }
    assert.equal((await call('nfc_teacher_class_list')).length,1);
    assert.equal((await call('nfc_teacher_class_list'))[0].email,null);
    assert.equal(await call('claim_first_teacher'),false);
    await assert.rejects(()=>call('nfc_report',[today,today]),/교사 권한/);
    await assert.rejects(()=>call('nfc_session_detail',[session]),/교사 권한/);
    await assert.rejects(()=>assign('one',2),/교사 권한/);
    await assert.rejects(()=>call('add_teacher',['one@example.invalid']),/permission denied/);
    await assert.rejects(()=>call('create_sync_secret'),/permission denied/);
    await assert.rejects(()=>call('nfc_sheet_issue',[year]),/교사 권한/);
    await assert.rejects(()=>call('sync_pull',['',today,today]),/연결 권한/);
    assert.equal((await query('select student_uid from enrollments')).length,0);
    await assert.rejects(()=>query('select * from nfc_teacher_classes'),/permission denied/);
  }
  await signIn(other); await assert.rejects(()=>records('attendance'),/배정/);
  await assert.rejects(()=>call('nfc_remove_assignment',[ref,year,3,1]),/교사 권한/);
  await assert.rejects(()=>call('nfc_promotion_candidates',[year+1,'*']),/교사 권한/);
  await assert.rejects(()=>call('nfc_roster_history',[year,'']),/교사 권한/);
  await signIn(owner); await call('nfc_remove_assignment',[ref,year,3,1]);
  await assert.rejects(()=>call('nfc_remove_assignment',[ref,year,3,1]),/배정/);
  await signIn(teacherA); await assert.rejects(()=>records('roster'),/배정/);
  await query('reset role');
  await query('update enrollments set class_no=2 where student_id=$1',['30101']);
  await signIn(teacherB);
  for (const kind of ['roster','attendance','movements','sessions']) assert.deepEqual((await records(kind)).map(s=>s.student_id),['30201']);
  await query('reset role'); await query('set role anon');
  await assert.rejects(()=>records('attendance'),/permission denied/);
  console.log('PASS owner, two assigned classes, unassigned/anonymous, mixed session, date boundaries, transfer, revocation, CSV source and school sheet');
} finally {await db.close();}
