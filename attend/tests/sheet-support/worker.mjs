// Only in-memory PGlite. This process never opens a port or accesses a live DB.
import {parentPort} from 'node:worker_threads';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {readFileSync,readdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const db=new PGlite({extensions:{pgcrypto}});
const migrations=new URL('../../../supabase/migrations/',import.meta.url);
for(const f of [new URL('../baseline.sql',import.meta.url),new URL('../baseline-functions.sql',import.meta.url),
  ...readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort().map(f=>new URL(f,migrations))])
  await db.exec(readFileSync(f,'utf8'));
const q=async (sql,args=[]) => (await db.query(sql,args)).rows;
const admin=randomUUID();
await q("insert into auth.users values($1,'admin@example.invalid')",[admin]);
await q("insert into teachers(user_id,email) values($1,'admin@example.invalid')",[admin]);
const commands={
  nfc_sheet_issue:['integer'],nfc_sheet_revoke:['uuid'],nfc_sheet_links_list:[],
  nfc_sheet_claim:['text'],nfc_sheet_check:['integer','text'],nfc_sheet_roster:['integer','text'],
  nfc_roster_preview:['integer','jsonb','jsonb','text'],nfc_roster_apply:['uuid','jsonb','text'],
  nfc_promotion_candidates:['integer','text'],nfc_roster_history:['integer','text'],
  sync_pull:['text','date','date'],sync_pull_sessions:['text','date','date'],
};
async function handle({name,args,role}){
  if(name==='begin'||name==='rollback'){await db.exec(name);return {};}
  if(name==='inspect')return await q("select school_year,student_uid,student_id,name,revision,state from enrollments order by school_year,student_id");
  if(name==='audit')return await q("select sheet_link_id,count(*)::int as n from attendance_audit group by 1");
  if(name==='expire')return await q("update roster_previews set created_at=now()-interval '31 minutes' where id=$1",args);
  if(name==='expireTicket')return await q("update nfc_sheet_links set issued_at=now()-interval '11 minutes' where id=$1",args);
  if(name==='finish'){await db.close();return {};}
  if(!Object.hasOwn(commands,name))throw Error("Unexpected request");
  await db.exec("savepoint request");
  try{
    await q("select set_config('request.jwt.claim.sub',$1,true)",[role==='admin'?admin:'']);
    await db.exec(role==='admin'?'set local role authenticated':'set local role anon');
    const types=commands[name];
    const stmt=types.map((type,i)=>'$'+(i+1)+'::'+type).join(',');
    const res=await q('select public.'+name+'('+stmt+') as answer',args.map((v,i)=>types[i]==='jsonb'?JSON.stringify(v):v));
    await db.exec('reset role; release savepoint request');
    return {status:200,data:res[0].answer};
  } catch(e){
    await db.exec('rollback to savepoint request; release savepoint request');
    return {status:400,data:{ok:false,message:e.message,code:e.code}};
  }
}
parentPort.on('message',async msg=>{
  const {buffer}=msg, h=new Int32Array(buffer,0,2);
  let result;
  try {result=await handle(msg);}catch(e){result={failure:e.message};}
  const bytes=Buffer.from(JSON.stringify(result));
  if(bytes.length<=buffer.byteLength-8)new Uint8Array(buffer,8,bytes.length).set(bytes);
  Atomics.store(h,1,bytes.length);Atomics.store(h,0,1);Atomics.notify(h,0);
});
parentPort.postMessage('ready');
