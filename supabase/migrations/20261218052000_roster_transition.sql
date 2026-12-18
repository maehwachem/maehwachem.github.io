-- v3.1. Existing sheet credentials keep their year and owner. Old previews
-- have no contract and cannot be applied after the client upgrade.
alter function public.nfc_roster_preview(integer,jsonb,text) rename to _nfc_preview_v3;
alter function public.nfc_roster_apply(uuid,text) rename to _nfc_apply_v3;
revoke all on function public._nfc_preview_v3(integer,jsonb,text),
  public._nfc_apply_v3(uuid,text) from public,anon,authenticated;

alter table public.roster_previews add column contract jsonb;
alter table public.attendance_audit add column roster_batch uuid;
create index nfc_roster_name_normalized on public.enrollments
  (school_year, (normalize(name,NFC))) where state<>'rejected';
create index nfc_roster_audit_by_year on public.attendance_audit
  ((after_value->>'school_year'),id desc) where action='roster';

-- Scope is the previous year's grade or grade and two-digit class.
-- Never expose a prior roster to a key issued for a different year.
create function public._nfc_promotions(p_year integer,p_scope text)
returns table(uid uuid, old_id text, full_name text, old_state text,
              target_id text, duplicate_name boolean)
language sql stable set search_path='' as $$
  with names as (
    select e.student_uid,e.student_id,e.name,e.state,
      count(*) over(partition by normalize(e.name,NFC))>1 as same_name
    from public.enrollments e
    where e.school_year=p_year-1 and e.state<>'rejected'
  )
  select x.student_uid,x.student_id,x.name,x.state,y.student_id,x.same_name
  from names x left join public.enrollments y on y.school_year=p_year
    and y.student_uid=x.student_uid and y.state<>'rejected'
  where p_scope='*' or (length(x.student_id)=5 and
    left(x.student_id,length(p_scope))=p_scope)
$$;
revoke all on function public._nfc_promotions(integer,text) from public,anon,authenticated;

create function public.nfc_promotion_candidates(p_year integer,p_scope text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public._nfc_teacher();
  if p_year is null or p_year not between 2021 and 2100 or
      not coalesce(p_scope ~ '^([1-9]([0-9]{2})?|[*])$',false) then
    raise exception '대상 학년도와 전년도 범위를 확인하세요.';
  end if;
  return jsonb_build_object('school_year',p_year,'scope',p_scope,
    'rows',(select coalesce(jsonb_agg(to_jsonb(c) order by c.old_id),'[]')
      from public._nfc_promotions(p_year,p_scope) c));
end $$;

-- Administrators can review changes without receiving pairing information,
-- registration codes, device information, email or login identifiers.
create function public.nfc_roster_history(p_year integer,p_number text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public._nfc_teacher();
  if p_number<>'' and p_number!~'^[0-9]{3,10}$' then raise exception '학번을 확인하세요.'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(t) order by t.id desc),'[]') from (
    select a.id,a.created_at,left(a.roster_batch::text,8) as batch,
      case when a.sheet_link_id is null then 'web' else 'sheet' end as source,
      a.before_value->>'student_id' as old_id,a.after_value->>'student_id' as new_id,
      a.before_value->>'state' as old_state,a.after_value->>'state' as new_state,
      a.before_value->>'starts_on' as old_start,a.after_value->>'starts_on' as new_start,
      a.before_value->>'ends_on' as old_end,a.after_value->>'ends_on' as new_end,
      a.after_value->>'revision' as revision
    from public.attendance_audit a where a.action='roster' and a.after_value->>'school_year'=p_year::text
      and (p_number='' or a.before_value->>'student_id'=p_number or a.after_value->>'student_id'=p_number)
    order by a.id desc limit 100
  ) t);
end $$;

create function public.nfc_roster_preview(p_year integer,p_rows jsonb,p_options jsonb,p_secret text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  mode text:=p_options->>'mode'; scope text:=coalesce(p_options->>'scope','');
  r jsonb; old public.enrollments%rowtype; current_row public.enrollments%rowtype;
  sid text; nm text; uid uuid; pos integer:=0; link uuid; plan jsonb; contract_value jsonb; plan_changes jsonb;
  failures text[]:='{}'; problem text; in_scope integer;
  previous_hash text; expected integer; remaining integer; total integer; collisions integer:=0;
begin
  if p_secret is null then perform public._nfc_teacher();
  else link:=public._nfc_sheet_link(p_secret,p_year); end if;
  if p_year is null or p_year not between 2020 and 2100 or jsonb_typeof(p_rows) is distinct from 'array'
      or jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception '학년도와 명단 인원(1~5,000명)을 확인하세요.';
  end if;
  total:=jsonb_array_length(p_rows);
  if mode is null or mode not in ('register','edit','sync','promote') or
     (mode='sync' and link is null) or (mode='edit' and total<>1) or
     (mode='promote' and (p_year<2021 or scope!~'^([1-9]([0-9]{2})?|[*])$')) or
     (mode<>'promote' and scope<>'') then raise exception '작업 종류와 전년도 범위를 확인하세요.'; end if;
  perform pg_advisory_xact_lock(7212026);
  previous_hash:=public._nfc_roster_hash(p_year-1);
  -- Expiration is 30 minutes. Retain idempotent results for at most the next
  -- cleanup after 24 hours. No attendance or enrollment rows are removed.
  delete from public.roster_previews where created_at<now()-interval '24 hours';
  if mode='promote' then
    select count(*) filter(where old_state='active' and target_id is null)
      into expected from public._nfc_promotions(p_year,scope);
    if expected<>total then
      raise exception '전년도 범위 %의 미처리 학생은 %명, 입력은 %명입니다. 누락·중복·전출·졸업을 확인하세요.',scope,expected,total;
    end if;
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    pos:=pos+1; problem:=null; old:=null; current_row:=null;
    sid:=trim(r->>'student_id'); nm:=normalize(trim(r->>'name'),NFC);
    if r->>'school_year' is distinct from p_year::text then
      raise exception '입력 %번의 H열 학년도와 대상 학년도를 확인하세요.',pos;
    end if;
    if coalesce(r->>'student_uid','')<>'' and r->>'student_uid' !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then raise exception '입력 %번의 식별자 형식을 확인하세요.',pos; end if;
    uid:=nullif(r->>'student_uid','')::uuid;
    if uid is not null then
      select * into current_row from public.enrollments e where e.school_year=p_year and e.student_uid=uid;
    end if;
    if mode='promote' then
      select * into old from public.enrollments e where e.student_uid=uid and e.school_year=p_year-1;
      if uid is null or old.student_uid is null or old.state<>'active' or current_row.student_uid is not null or
         old.student_id is distinct from r->>'previous_id' or normalize(old.name,NFC) is distinct from nm or
         old.student_id !~ '^[1-9][0-9]{4}$' or sid !~ '^[1-9][0-9]{4}$' or
         (scope<>'*' and left(old.student_id,length(scope))<>scope) or
         left(sid,1)::int<>left(old.student_id,1)::int+1 or
         nullif(r->>'revision','') is not null or coalesce(nullif(r->>'state',''),'active')<>'active' then
        problem:='전년도 학번·식별자·재적 상태와 진급 학년을 확인하세요.';
      elsif exists(select 1 from public.enrollments e where e.school_year=p_year-1
        and e.state<>'rejected' and e.student_uid<>uid and normalize(e.name,NFC)=nm)
        and r->>'confirmed_previous_id' is distinct from old.student_id then
        problem:='동명이인입니다. 진급 대조표에서 이전 학번을 직접 확인하세요.';
      end if;
    elsif uid is not null then
      if mode='register' or current_row.student_uid is null or current_row.state='rejected' then
        problem:='전년도 식별자는 재학생 진급으로 처리하세요.';
      elsif length(current_row.student_id)=5 and length(sid)=5 and left(current_row.student_id,1)<>left(sid,1) then
        problem:='동일 학년도 학년 변경은 불가합니다. 진급 연도를 확인하세요.';
      elsif r->>'state'='transferred' and current_row.state<>'transferred' and
          current_row.ends_on::text=r->>'ends_on' and current_row.ends_on>(now() at time zone 'Asia/Seoul')::date then
        problem:='기존 종료일이 남았습니다. 전출 마지막 대상일을 확인하세요.';
      end if;
    elsif mode='edit' or nullif(r->>'revision','') is not null then
      problem:='정정할 학생의 식별자와 버전을 확인하세요.';
    elsif exists(select 1 from public.enrollments e where e.school_year=p_year and e.student_id=sid and e.state<>'rejected') then
      problem:='등록된 학번입니다. 서버 명단 사본에서 식별자를 복구하세요.';
    elsif exists(select 1 from public.enrollments e where e.school_year in (p_year,p_year-1)
        and e.state<>'rejected' and normalize(e.name,NFC)=nm) then
      collisions:=collisions+1;
      if not (link is null and mode='register' and total=1 and coalesce(p_options->>'new_confirmation','')='신규 '||sid) then
        problem:='동일 이름이 있습니다. 진급은 이전 학번으로, 별개의 신규 학생은 관리 화면에서 개별 확인하세요.';
      end if;
    end if;
    if problem is not null then failures:=array_append(failures,pos||'번 '||problem); end if;
  end loop;
  if cardinality(failures)>0 then
    raise exception '미확정 %건. %',cardinality(failures),array_to_string(failures[1:3],' / ');
  end if;
  plan:=public._nfc_preview_v3(p_year,p_rows,p_secret);
  if previous_hash<>public._nfc_roster_hash(p_year-1) then raise exception '전년도 명단이 변경됐습니다. 다시 확인하세요.'; end if;
  if mode='promote' then
    -- Input UIDs are unique (checked by the core). Compare sets as well as counts.
    select count(*) into in_scope from public._nfc_promotions(p_year,scope) c
      join jsonb_array_elements(plan->'rows') x on (x->>'student_uid')::uuid=c.uid
      where c.old_state='active' and c.target_id is null;
    if in_scope<>expected then raise exception '진급 명단이 일치하지 않습니다.'; end if;
    select count(*) into remaining from public._nfc_promotions(p_year,'*') c
      where c.old_state='active' and c.target_id is null;
  end if;
  contract_value:=jsonb_build_object('year',p_year,'mode',mode,'scope',scope,'count',total,
      'digest',encode(extensions.digest((plan->'rows')::text,'sha256'),'hex'));
  update public.roster_previews set contract=contract_value,prior_hash=previous_hash
    where id=(plan->>'preview_id')::uuid;
  if mode='promote' and link is null then
    select jsonb_agg(case when x->>'type'='new' then x||jsonb_build_object('type','promote','previous_number',e.student_id) else x end order by ord)
      into plan_changes from jsonb_array_elements(plan->'changes') with ordinality q(x,ord)
      left join public.enrollments e on e.student_uid=(x#>>'{after,student_uid}')::uuid and e.school_year=p_year-1;
    plan:=jsonb_set(plan,'{changes}',plan_changes);
  end if;
  if collisions=1 and link is null then
    plan:=jsonb_set(plan,'{warnings}',(plan->'warnings')||jsonb_build_array('동명이인 신규 등록을 개별 확인했습니다.'));
  end if;
  if link is null then plan:=plan-'rows'; end if;
  return plan||jsonb_build_object('contract',contract_value,'remaining_after',remaining-expected);
end $$;

create function public.nfc_roster_apply(p_preview uuid,p_expected jsonb,p_secret text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.roster_previews%rowtype; result_data jsonb; link uuid; watermark bigint;
begin
  if p_secret is null then perform public._nfc_teacher(); end if;
  perform pg_advisory_xact_lock(7212026);
  select * into p from public.roster_previews where id=p_preview for update;
  if not found or p.contract is null or p.contract is distinct from p_expected then
    raise exception '미리보기와 학년도·입력 정보가 일치하지 않습니다. 다시 확인하세요.';
  end if;
  if p_secret is null then
    if p.actor is distinct from auth.uid() or p.sheet_link_id is not null then raise exception '미리보기 소유자가 다릅니다.'; end if;
  else
    link:=public._nfc_sheet_link(p_secret,p.school_year);
    if p.sheet_link_id is distinct from link then raise exception '다른 연결의 미리보기입니다.'; end if;
  end if;
  if p.result is null then
    -- Also guard against new rows inserted after the preview by another writer.
    lock table public.enrollments in share row exclusive mode;
    if p.prior_hash is distinct from public._nfc_roster_hash(p.school_year-1) then
      raise exception '전년도 명단이 바뀌었습니다. 다시 미리보기하세요.';
    end if;
    select coalesce(max(id),0) into watermark from public.attendance_audit;
  end if;
  result_data:=public._nfc_apply_v3(p_preview,p_secret);
  if p.result is null then
    update public.attendance_audit a set roster_batch=p.id where a.id>watermark and a.action='roster'
      and a.actor is not distinct from p.actor and a.sheet_link_id is not distinct from link
      and a.after_value->>'school_year'=p.school_year::text;
  end if;
  if link is null then return result_data-'rows'; end if;
  return result_data;
end $$;

revoke all on function public.nfc_promotion_candidates(integer,text),public.nfc_roster_history(integer,text)
  from public,anon,authenticated;
grant execute on function public.nfc_promotion_candidates(integer,text),public.nfc_roster_history(integer,text) to authenticated;
revoke all on function public.nfc_roster_preview(integer,jsonb,jsonb,text),public.nfc_roster_apply(uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function public.nfc_roster_preview(integer,jsonb,jsonb,text),public.nfc_roster_apply(uuid,jsonb,text) to anon,authenticated;
-- Expose a per-assignment reference, never the login address or user ID.
alter table public.nfc_teacher_classes add column assignment_ref uuid not null default gen_random_uuid() unique;
create or replace function public.nfc_teacher_class_list() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.school_year,x.grade,x.class_no,x.assignment_ref),'[]')
    from (select t.school_year,t.grade,t.class_no,t.starts_on,t.assignment_ref,null::text as email
      from public.nfc_teacher_classes t where public.is_teacher() or t.user_id=auth.uid()) x
$$;
create function public.nfc_remove_assignment(p_ref uuid,p_year integer,p_grade integer,p_class integer)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public._nfc_teacher();
  delete from public.nfc_teacher_classes where assignment_ref=p_ref and school_year=p_year and grade=p_grade and class_no=p_class;
  if not found then raise exception '배정이 변경되었습니다. 목록을 새로 고치세요.'; end if;
end $$;
revoke all on function public.nfc_remove_assignment(uuid,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.nfc_remove_assignment(uuid,integer,integer,integer) to authenticated;

notify pgrst,'reload schema';
