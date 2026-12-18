-- NFC Sheets v3. Replace the shared sheet credential with one grant per
-- pairing and school year. The web administrator remains authenticated by JWT.
-- Install the matching sheet and admin clients together. No roster data is rewritten.
create table public.nfc_sheet_links (
  id uuid primary key default gen_random_uuid(),
  issuer uuid not null,
  school_year integer not null check (school_year between 2020 and 2100),
  ticket_hash bytea unique,
  credential_hash bytea unique,
  issued_at timestamptz not null default now(),
  claimed_at timestamptz,
  revoked_at timestamptz,
  check (ticket_hash is null or credential_hash is null)
);
alter table public.nfc_sheet_links enable row level security;
revoke all on public.nfc_sheet_links from public, anon, authenticated;
alter table public.roster_previews
  add column sheet_link_id uuid references public.nfc_sheet_links(id),
  add column prior_hash text,
  add column applied_hash text;
alter table public.attendance_audit
  add column sheet_link_id uuid references public.nfc_sheet_links(id);
create index nfc_roster_previews_expiry on public.roster_previews(created_at);
create index nfc_enrollments_year_name on public.enrollments(school_year,name);

-- Codes are single use. A copied, already redeemed code cannot pair another account.
create function public.nfc_sheet_issue(p_year integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ticket text; link uuid;
begin
  perform public._nfc_teacher();
  if p_year is null or p_year not between 2020 and 2100 then raise exception '학년도를 확인하세요.'; end if;
  ticket := encode(extensions.gen_random_bytes(32),'hex');
  insert into public.nfc_sheet_links(issuer,school_year,ticket_hash)
  values(auth.uid(),p_year,extensions.digest(ticket,'sha256')) returning id into link;
  return jsonb_build_object('id',link,'school_year',p_year,'ticket',ticket);
end $$;

create function public.nfc_sheet_links_list() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public._nfc_teacher();
  return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'school_year',school_year,
    'issued_at',issued_at,'claimed_at',claimed_at) order by issued_at desc),'[]'::jsonb)
    from public.nfc_sheet_links where revoked_at is null
      and (claimed_at is not null or issued_at>now()-interval '10 minutes'));
end $$;

create function public.nfc_sheet_revoke(p_link uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public._nfc_teacher();
  update public.nfc_sheet_links set revoked_at=now(),ticket_hash=null,credential_hash=null
    where id=p_link and revoked_at is null;
  return jsonb_build_object('ok',true);
end $$;

create function public.nfc_sheet_claim(p_ticket text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare token text; link public.nfc_sheet_links%rowtype;
begin
  token:=encode(extensions.gen_random_bytes(32),'hex');
  update public.nfc_sheet_links l
    set ticket_hash=null,credential_hash=extensions.digest(token,'sha256'),claimed_at=now()
    where l.ticket_hash=extensions.digest(p_ticket,'sha256')
      and l.issued_at>now()-interval '10 minutes' and l.claimed_at is null and l.revoked_at is null
      and exists(select 1 from public.teachers t where t.user_id=l.issuer)
    returning * into link;
  if not found then raise exception '이미 사용했거나 만료된 연결 코드입니다. 새로 발급하세요.'; end if;
  return jsonb_build_object('ok',true,'link',link.id,'school_year',link.school_year,'credential',token);
end $$;

-- Hold the grant during a request so revocation cannot race an in-flight write.
create function public._nfc_sheet_link(p_secret text,p_year integer) returns uuid
language plpgsql set search_path='' as $$
declare link uuid;
begin
  select l.id into link from public.nfc_sheet_links l
    join public.teachers t on t.user_id=l.issuer
    where l.credential_hash=extensions.digest(p_secret,'sha256') and l.revoked_at is null
      and l.school_year=p_year and l.claimed_at is not null for share of l,t;
  if link is null then raise exception '연결 권한과 학년도를 확인하세요.' using errcode='42501'; end if;
  return link;
end $$;
revoke all on function public._nfc_sheet_link(text,integer) from public,anon,authenticated;

create function public.nfc_sheet_check(p_year integer,p_secret text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare link uuid;
begin
  link:=public._nfc_sheet_link(p_secret,p_year);
  return jsonb_build_object('ok',true,'link',link,'school_year',p_year,'count',
    (select count(*) from public.enrollments where school_year=p_year and state<>'rejected'));
end $$;

create function public.nfc_sheet_roster(p_year integer,p_secret text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public._nfc_sheet_link(p_secret,p_year);
  return jsonb_build_object('ok',true,'school_year',p_year,'students',
    (select coalesce(jsonb_agg(to_jsonb(r) order by r.student_id),'[]'::jsonb)
      from (select student_uid,school_year,student_id,name,state,starts_on,ends_on,revision
        from public.enrollments where school_year=p_year and state<>'rejected') r));
end $$;

-- Reports no longer return an unused copy of all registration codes.
create or replace function public.sync_pull(p_secret text,p_from date,p_to date)
returns json language plpgsql security definer set search_path='' as $$
begin
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>61 or
    public.nfc_year(p_from)<>public.nfc_year(p_to) then
    raise exception '같은 학년도 안에서 최대 62일까지 조회하세요.';
  end if;
  perform public._nfc_sheet_link(p_secret,public.nfc_year(p_to));
  return json_build_object('ok',true,'version',3,
    'attendance',(select coalesce(jsonb_agg(x-'device_bound_at' order by x->>'date',x->>'student_id'),'[]')
      from jsonb_array_elements(public._nfc_report(p_from,p_to)) x),
    'movements',(select coalesce(jsonb_agg(to_jsonb(m) order by att_date,seq),'[]')
      from public.movements m where att_date between p_from and p_to));
end $$;

create or replace function public.sync_pull_sessions(p_secret text,p_from date,p_to date)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_from is null or p_to is null or public.nfc_year(p_from)<>public.nfc_year(p_to) then
    raise exception '같은 학년도 안에서 조회하세요.';
  end if;
  perform public._nfc_sheet_link(p_secret,public.nfc_year(p_to));
  return jsonb_build_object('ok',true,'rows',public._nfc_session_report(p_from,p_to));
end $$;

-- Teacher web requests use the signed-in teacher. Sheet requests use an
-- individual, year-scoped grant. Do not accept the old school-wide secret.
create or replace function public.nfc_roster_preview(p_year integer,p_rows jsonb,p_secret text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  link uuid; web_actor uuid; plan uuid; r jsonb; proposed jsonb; oldrow jsonb;
  e public.enrollments%rowtype; prior public.enrollments%rowtype;
  uid uuid; sid text; nm text; st text; d1 date; d2 date; kind text;
  normalized jsonb[]:='{}'; delta jsonb[]:='{}'; warnings text[]:='{}';
  missing jsonb; duplicates text; base text; prior_base text;
  today date:=(now() at time zone 'Asia/Seoul')::date;
begin
  if p_secret is null then
    perform public._nfc_teacher();
    web_actor:=auth.uid();
  else
    link:=public._nfc_sheet_link(p_secret,p_year);
  end if;
  if p_year is null or p_year not between 2020 and 2100 or
      jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception '명단은 1~5,000명까지 입력하세요.';
  end if;
  perform pg_advisory_xact_lock(7212026);
  base:=public._nfc_roster_hash(p_year);
  if link is not null then prior_base:=public._nfc_roster_hash(p_year-1); end if;
  -- Only transient plans are pruned. Enrollment, audit and attendance data stay intact.
  delete from public.roster_previews where sheet_link_id is not null and created_at<now()-interval '24 hours';
  for r in select value from jsonb_array_elements(p_rows) loop
    sid:=trim(r->>'student_id');
    nm:=normalize(trim(r->>'name'),NFC);
    if sid is null or sid!~'^[0-9]{3,10}$' or nm is null or length(nm) not between 2 and 40 then
      raise exception '학번(3~10자리)과 이름을 확인하세요.';
    end if;
    if link is not null and r->>'school_year' is distinct from p_year::text then
      raise exception 'H열 학년도와 연결 학년도를 확인하세요. 학번 %',sid;
    end if;
    uid:=nullif(r->>'student_uid','')::uuid;
    e:=null; prior:=null;
    if uid is not null then
      if not exists(select 1 from public.students where student_uid=uid)
         or exists(select 1 from public.enrollments where student_uid=uid and state='rejected') then
        raise exception '학생 식별자가 없습니다. 학번 %',sid;
      end if;
      select * into e from public.enrollments where student_uid=uid and school_year=p_year;
      if e.student_uid is null then
        select * into prior from public.enrollments where student_uid=uid and school_year=p_year-1;
        if link is not null then
          if prior.student_uid is null or prior.state<>'active' or normalize(prior.name,NFC)<>nm
             or (length(prior.student_id)=5 and length(sid)=5 and
                 left(sid,1)::int<>left(prior.student_id,1)::int+1) then
            raise exception '전년도 학생과 일치하지 않습니다. G열과 진급 학번을 대조하세요. 학번 %',sid;
          end if;
          if exists(select 1 from public.enrollments other
               where other.school_year=p_year-1 and other.student_uid<>uid and other.name=nm
                 and other.state<>'rejected') then
            warnings:=array_append(warnings,sid||' 전년도 동명이인입니다. 기존 학번 '||prior.student_id||'을 대조하세요.');
          end if;
          if nullif(r->>'revision','') is not null then
            raise exception '진급 시 이전 학년도의 L열 버전을 비우세요. 학번 %',sid;
          end if;
        elsif prior.student_uid is not null and normalize(prior.name,NFC)<>nm then
          raise exception '전년도 학생 이름과 식별자를 확인하세요. 학번 %',sid;
        end if;
      elsif link is not null then
        if normalize(e.name,NFC)<>nm then
          raise exception '이름과 식별자가 다릅니다. 개명은 교사 화면에서 먼저 확인하세요. 학번 %',sid;
        end if;
        if length(sid)=5 and length(e.student_id)=5 and left(sid,1)<>left(e.student_id,1) then
          raise exception '동일 학년도 학년 변경을 중단했습니다. 진급 대상 학년도를 확인하세요. 학번 %',sid;
        end if;
      end if;
    else
      select * into e from public.enrollments
        where school_year=p_year and student_id=sid and state<>'rejected';
      if e.student_uid is not null then
        if normalize(e.name,NFC)<>nm then
          if e.state='pending' then raise exception '학번 %의 승인 대기 이름을 확인하세요. 잘못된 자가가입은 승인 거절 후 다시 시도하세요.',sid; end if;
          raise exception '같은 학번의 이름이 다릅니다. 학생 식별자를 확인하세요. 학번 %',sid;
        end if;
        uid:=e.student_uid;
      else
        if link is not null and nullif(r->>'revision','') is not null then
          raise exception '식별자 없이 이전 버전이 남았습니다. G열과 L열을 확인하세요. 학번 %',sid;
        end if;
        uid:=gen_random_uuid();
        if link is not null and exists(select 1 from public.enrollments y
          where y.school_year=p_year-1 and y.state='active' and y.name=nm) then
          warnings:=array_append(warnings,sid||' 전년도에 같은 이름이 있습니다. 진급이면 G열을 확인하세요.');
        end if;
      end if;
    end if;
    if exists(select 1 from public.enrollments where school_year=p_year and student_id=sid
        and student_uid<>uid and state<>'rejected') then
      raise exception '학번이 다른 학생에게 사용 중입니다. 학번 %',sid;
    end if;
    st:=coalesce(nullif(r->>'state',''),e.state,'active');
    d1:=coalesce(nullif(r->>'starts_on','')::date,e.starts_on,make_date(p_year,3,1));
    d2:=coalesce(nullif(r->>'ends_on','')::date,e.ends_on,make_date(p_year+1,3,1)-1);
    if st not in ('active','pending','inactive','transferred','graduated')
       or d1>d2 or d1<make_date(p_year,3,1) or d2>=make_date(p_year+1,3,1) then
      raise exception '재적 상태와 기간을 확인하세요. 학번 %',sid;
    end if;
    if link is not null and e.student_uid is null and today>make_date(p_year,3,1)
        and nullif(r->>'starts_on','') is null then
      raise exception '학기 중 추가하는 학생의 시작일을 J열에 입력하세요. 학번 %',sid;
    end if;
    if st in ('inactive','transferred','graduated') and e.state is distinct from st then
      if nullif(r->>'ends_on','') is null then raise exception '재적 종료일을 명시하세요. 학번 %',sid; end if;
      if link is not null and st='transferred' and e.ends_on=d2 and d2>today then
        raise exception '기존 종료일이 남아 있습니다. K열에 마지막 출석일을 입력하거나 교사 화면에서 처리하세요. 학번 %',sid;
      end if;
      warnings:=array_append(warnings,sid||' 마지막 출석 대상일은 '||d2||'입니다. 종료일까지 포함합니다.');
    end if;
    if e.state='pending' and st='active' then
      if nullif(r->>'starts_on','') is null then raise exception '승인 대기 학생의 출석 시작일을 명시하세요. 학번 %',sid; end if;
      warnings:=array_append(warnings,sid||' 승인 전 태그는 출석 확정이 아닙니다. 시작일 '||d1||'부터 대상입니다.');
    end if;
    proposed:=jsonb_build_object('student_uid',uid,'school_year',p_year,'revision',coalesce(e.revision,1),
      'student_id',sid,'name',nm,'state',st,'starts_on',d1,'ends_on',d2,
      'grade',coalesce(case when link is null then nullif(r->>'grade','')::smallint end,
        case when length(sid)=5 then substr(sid,1,1)::smallint end),
      'class_no',coalesce(case when link is null then nullif(r->>'class_no','')::smallint end,
        case when length(sid)=5 then substr(sid,2,2)::smallint end),
      'number',coalesce(case when link is null then nullif(r->>'number','')::smallint end,
        case when length(sid)=5 then substr(sid,4,2)::smallint end));
    oldrow:=case when e.student_uid is not null then to_jsonb(e) end;
    if oldrow is not null and oldrow is distinct from proposed then
      if coalesce((r->>'revision')::integer,0)<>e.revision then
        raise exception '명단 버전이 다릅니다. 서버 명단 사본과 대조하세요. 학번 %',sid;
      end if;
      proposed:=jsonb_set(proposed,'{revision}',to_jsonb(e.revision+1));
    end if;
    normalized:=array_append(normalized,proposed);
    if oldrow is distinct from proposed then
      kind:=case when oldrow is not null then 'change'
        when link is not null and prior.student_uid is not null then 'promote' else 'new' end;
      delta:=array_append(delta,jsonb_build_object('type',kind,'before',oldrow,'after',proposed,
        'previous_number',case when kind='promote' then prior.student_id end));
    end if;
  end loop;
  -- Compare the normalized identifiers once, including UIDs resolved from school numbers.
  select string_agg(sid_value,', ') into duplicates from (
    select v->>'student_id' sid_value,count(*) over(partition by v->>'student_id') ns,
      count(*) over(partition by v->>'student_uid') nu from unnest(normalized) v
  ) a where ns>1 or nu>1;
  if duplicates is not null then raise exception '중복 학번 또는 학생 식별자가 있습니다. %',left(duplicates,160); end if;
  select coalesce(jsonb_agg(jsonb_build_object('type','missing','before',to_jsonb(y)) order by y.student_id),'[]')
    into missing from public.enrollments y
    left join unnest(normalized) v on (v->>'student_uid')::uuid=y.student_uid
    where y.school_year=p_year and y.state<>'rejected' and v is null;
  if base<>public._nfc_roster_hash(p_year) or prior_base<>public._nfc_roster_hash(p_year-1) then
    raise exception '명단이 바뀌었습니다. 다시 미리보기하세요.';
  end if;
  insert into public.roster_previews(school_year,rows,base_hash,actor,sheet_link_id,prior_hash)
    values(p_year,to_jsonb(normalized),base,web_actor,link,prior_base) returning id into plan;
  return jsonb_build_object('ok',true,'preview_id',plan,'school_year',p_year,
    'changes',to_jsonb(delta)||missing,'rows',to_jsonb(normalized),'expires_minutes',30,'warnings',warnings);
end $$;

create or replace function public.nfc_roster_apply(p_preview uuid,p_secret text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.roster_previews%rowtype; e public.enrollments%rowtype;
  r jsonb; uid uuid; link uuid; current_hash text; result_data jsonb;
begin
  if p_secret is null then perform public._nfc_teacher(); end if;
  perform pg_advisory_xact_lock(7212026);
  select * into p from public.roster_previews where id=p_preview for update;
  if not found then raise exception '미리보기를 다시 실행하세요.'; end if;
  if p.sheet_link_id is not null then
    link:=public._nfc_sheet_link(p_secret,p.school_year);
    if link<>p.sheet_link_id then raise exception '미리보기를 만든 연결에서만 적용할 수 있습니다.'; end if;
  else
    perform public._nfc_teacher();
    if p_secret is not null or p.actor is null or p.actor is distinct from auth.uid() then
      raise exception '미리보기를 만든 계정으로 다시 확인하세요.';
    end if;
  end if;
  -- Protect both the source cohort and the target during the write.
  perform 1 from public.enrollments where school_year=p.school_year
    or (link is not null and school_year=p.school_year-1)
    order by school_year,student_uid for update;
  current_hash:=public._nfc_roster_hash(p.school_year);
  if p.result is not null then
    if p.applied_hash is distinct from current_hash then
      raise exception '적용 이후 명단이 바뀌었습니다. 최신 서버 명단 사본과 대조하세요.';
    end if;
    return p.result;
  end if;
  if p.created_at<now()-interval '30 minutes' or p.base_hash<>current_hash or
     (link is not null and p.prior_hash is distinct from public._nfc_roster_hash(p.school_year-1)) then
    raise exception '명단이 바뀌었거나 미리보기가 만료되었습니다. 다시 확인하세요.';
  end if;
  for r in select value from jsonb_array_elements(p.rows) loop
    uid:=(r->>'student_uid')::uuid;
    select * into e from public.enrollments where student_uid=uid and school_year=p.school_year;
    if e.student_uid is not null and to_jsonb(e)=r then continue; end if;
    if e.student_uid is null then
      insert into public.students(student_uid,student_id,name,grade,class_no,number,self_registered)
      values(uid,r->>'student_id',r->>'name',(r->>'grade')::smallint,(r->>'class_no')::smallint,
             (r->>'number')::smallint,r->>'state'='pending') on conflict(student_uid) do nothing;
      insert into public.enrollments select * from jsonb_populate_record(null::public.enrollments,r);
    else
      update public.enrollments set student_id=r->>'student_id',name=r->>'name',
        grade=(r->>'grade')::smallint,class_no=(r->>'class_no')::smallint,number=(r->>'number')::smallint,
        starts_on=(r->>'starts_on')::date,ends_on=(r->>'ends_on')::date,
        state=r->>'state',revision=(r->>'revision')::int
        where student_uid=uid and school_year=p.school_year and revision=(r->>'revision')::int-1;
      if not found then raise exception '명단 버전이 다릅니다. 다시 미리보기하세요.'; end if;
    end if;
    if e.state='pending' and r->>'state'='active' then
      update public.students set self_registered=false where student_uid=uid;
    end if;
    insert into public.attendance_audit(student_uid,action,before_value,after_value,reason,actor,sheet_link_id)
      values(uid,'roster',case when e.student_uid is not null then to_jsonb(e) end,r,
             '명단 미리보기 적용',p.actor,link);
  end loop;
  result_data:=jsonb_build_object('ok',true,'count',jsonb_array_length(p.rows),'rows',p.rows);
  update public.roster_previews set result=result_data,applied_hash=public._nfc_roster_hash(p.school_year)
    where id=p_preview;
  return result_data;
end $$;

revoke all on function public.create_sync_secret(),public._sync_ok(text),public.sync_status()
  from public,anon,authenticated;
revoke all on function public.nfc_sheet_issue(integer),public.nfc_sheet_links_list(),public.nfc_sheet_revoke(uuid)
  from public,anon,authenticated;
grant execute on function public.nfc_sheet_issue(integer),public.nfc_sheet_links_list(),public.nfc_sheet_revoke(uuid)
  to authenticated;
revoke all on function public.nfc_sheet_claim(text),public.nfc_sheet_check(integer,text),
  public.nfc_sheet_roster(integer,text), public.sync_pull(text,date,date),public.sync_pull_sessions(text,date,date),
  public.nfc_roster_preview(integer,jsonb,text),public.nfc_roster_apply(uuid,text)
  from public,anon,authenticated;
grant execute on function public.nfc_sheet_claim(text),public.nfc_sheet_check(integer,text),
  public.nfc_sheet_roster(integer,text),public.sync_pull(text,date,date),public.sync_pull_sessions(text,date,date),
  public.nfc_roster_preview(integer,jsonb,text),public.nfc_roster_apply(uuid,text)
  to anon,authenticated;

notify pgrst,'reload schema';
