-- Existing teachers are school administrators. Additional staff receive explicit class grants only.
create table public.nfc_teacher_classes (
  user_id uuid not null references auth.users(id) on delete cascade,
  school_year integer not null check (school_year between 2020 and 2100),
  grade integer not null check (grade between 1 and 12),
  class_no integer not null check (class_no between 1 and 99),
  starts_on date not null,
  primary key (user_id,school_year,grade,class_no)
);
alter table public.nfc_teacher_classes enable row level security;
revoke all on public.nfc_teacher_classes from public,anon,authenticated;

-- Daily attendance does not snapshot class numbers. Never attribute a pre-transfer day
-- (or the mixed transfer day) to the new class. Existing admin history stays available.
create table public.nfc_class_visibility (
  student_uid uuid not null, school_year integer not null, visible_from date not null,
  primary key(student_uid,school_year),
  foreign key(student_uid,school_year) references public.enrollments(student_uid,school_year) on delete cascade
);
alter table public.nfc_class_visibility enable row level security;
revoke all on public.nfc_class_visibility from public,anon,authenticated;
create function public._nfc_new_class_date() returns trigger language plpgsql set search_path='' as $$
declare since_date date := (now() at time zone 'Asia/Seoul')::date;
begin
  if tg_op='UPDATE' then
    if (old.grade,old.class_no) is not distinct from (new.grade,new.class_no) then return null; end if;
    since_date := since_date + 1;
  end if;
  insert into public.nfc_class_visibility(student_uid,school_year,visible_from)
    values(new.student_uid,new.school_year,since_date)
    on conflict (student_uid,school_year) do update set visible_from=excluded.visible_from;
  return null;
end $$;
create trigger nfc_new_class_date after insert or update of grade,class_no on public.enrollments
for each row execute function public._nfc_new_class_date();
revoke all on function public._nfc_new_class_date() from public,anon,authenticated;

-- The school account was provisioned already. Browser users must not bootstrap an administrator.
create or replace function public.claim_first_teacher() returns boolean
language sql stable security definer set search_path='' as $$ select public.is_teacher() $$;
revoke all on function public.add_teacher(text) from public,anon,authenticated;

create function public.nfc_teacher_class_list() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(r) order by r.school_year,r.grade,r.class_no,r.email),'[]') from (
    select t.school_year,t.grade,t.class_no,t.starts_on,
      case when public.is_teacher() then a.email else null end as email
    from public.nfc_teacher_classes t join auth.users a on a.id=t.user_id
    where public.is_teacher() or t.user_id=auth.uid()
  ) r
$$;

create function public.nfc_assign_teacher_class(p_email text,p_year integer,p_grade integer,p_class integer,p_grant boolean)
returns void language plpgsql security definer set search_path='' as $$
declare target_id uuid; today date := (now() at time zone 'Asia/Seoul')::date;
begin
  perform public._nfc_teacher();
  if p_grant is null or p_year is null or p_grade is null or p_class is null or
     p_grade not between 1 and 12 or p_class not between 1 and 99 or p_year not between 2020 and 2100 then
    raise exception '학년도·학년·반을 확인하세요.';
  end if;
  select id into strict target_id from auth.users where lower(email)=lower(trim(p_email));
  if exists(select 1 from public.teachers where user_id=target_id) then
    raise exception '학교 관리자는 담당 반을 배정할 필요가 없습니다.';
  end if;
  if p_grant then
    if p_year not between public.nfc_year(today) and public.nfc_year(today)+1 then
      raise exception '올해 또는 다음 학년도를 선택하세요.';
    end if;
    insert into public.nfc_teacher_classes values
      (target_id,p_year,p_grade,p_class,greatest(today,make_date(p_year,3,1))) on conflict do nothing;
  else
    delete from public.nfc_teacher_classes where user_id=target_id and school_year=p_year and grade=p_grade and class_no=p_class;
  end if;
exception when no_data_found then raise exception '먼저 이 이메일의 교사 로그인 계정을 만들어 주세요.';
end $$;

create function public._nfc_assigned_students(p_date date)
returns table (uid uuid,student_id text,name text,grade smallint,class_no smallint)
language sql stable set search_path='' as $$
  select e.student_uid,e.student_id,e.name,e.grade,e.class_no
  from public.nfc_teacher_classes t join public.enrollments e
    on (e.school_year,e.grade,e.class_no)=(t.school_year,t.grade,t.class_no)
  left join public.nfc_class_visibility v on (v.student_uid,v.school_year)=(e.student_uid,e.school_year)
  where t.user_id=auth.uid() and t.school_year=public.nfc_year(p_date)
    and (now() at time zone 'Asia/Seoul')::date < make_date(t.school_year+1,3,1)
    and p_date>=t.starts_on and p_date>=coalesce(v.visible_from,t.starts_on) and p_date between e.starts_on and e.ends_on
    and e.state not in ('pending','rejected')
$$;

create function public.nfc_assigned_report(p_kind text,p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if auth.uid() is null or not exists(select 1 from public.nfc_teacher_classes where user_id=auth.uid()) then
    raise exception '담당 학급 배정이 필요합니다.' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to<p_from or p_to-p_from>61 or p_to>today then
    raise exception '오늘까지 최대 62일 이내로 조회 기간을 선택하세요.';
  end if;
  if p_kind='roster' then
    select jsonb_agg(to_jsonb(r) order by r.grade,r.class_no,r.student_id) into result from (
      select s.grade,s.class_no,s.student_id,s.name from public._nfc_assigned_students(p_to) s
    ) r;
  elsif p_kind='attendance' then
    select jsonb_agg(to_jsonb(r) order by r.date,r.grade,r.class_no,r.student_id) into result from (
      select (p_from+i) as date,s.grade,s.class_no,s.student_id,s.name,coalesce(a.status,'unconfirmed') as status,a.checked_at
      from generate_series(0,p_to-p_from) i cross join lateral public._nfc_assigned_students(p_from+i) s
      left join public.attendance a on a.student_uid=s.uid and a.att_date=p_from+i
      where a.id is not null or public._nfc_school_day(p_from+i,s.grade)
    ) r;
  elsif p_kind='movements' then
    select jsonb_agg(to_jsonb(r)-'seq' order by r.date,r.seq) into result from (
      select m.att_date as date,s.grade,s.class_no,s.student_id,s.name,m.kind,m.happened_at,m.expected_return_at,
        public.nfc_movement_reason(m.kind,m.reason) as reason,m.seq
      from generate_series(0,p_to-p_from) i cross join lateral public._nfc_assigned_students(p_from+i) s
      join public.movements m on m.student_uid=s.uid and m.att_date=p_from+i
    ) r;
  elsif p_kind='sessions' then
    select jsonb_agg(to_jsonb(r) order by r.date,r.period_label,r.title,r.student_id) into result from (
      select c.att_date as date,s.grade,s.class_no,s.student_id,s.name,c.title,c.period_label,
        cr.status,cr.first_tag_at
      from public.class_sessions c cross join lateral public._nfc_assigned_students(c.att_date) s
      join public.class_records cr on cr.session_id=c.id and cr.student_uid=s.uid
        and (cr.grade,cr.class_no)=(s.grade,s.class_no) and cr.enrolled
      where c.att_date between p_from and p_to and c.state<>'cancelled'
    ) r;
  else raise exception '조회 종류를 확인하세요.';
  end if;
  return coalesce(result,'[]');
end $$;

revoke all on function public._nfc_assigned_students(date),
  public.nfc_teacher_class_list(),public.nfc_assign_teacher_class(text,integer,integer,integer,boolean),
  public.nfc_assigned_report(text,date,date) from public,anon,authenticated;
grant execute on function public.nfc_teacher_class_list(),public.nfc_assign_teacher_class(text,integer,integer,integer,boolean),
  public.nfc_assigned_report(text,date,date) to authenticated;
notify pgrst,'reload schema';
