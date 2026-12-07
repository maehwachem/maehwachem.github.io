-- Keep existing records and retry semantics. Old clients may still send free text.
create function public.nfc_movement_reason(kind text, reason text) returns text
language sql immutable strict set search_path = pg_catalog as $$
  select case
    when kind in ('out', 'early') and trim(reason) in ('개인 용무', '학교 활동', '기타 승인 사유') then trim(reason)
    when kind in ('out', 'early') then '기타 승인 사유'
    when kind = 'home' then '정규 하교'
    when kind = 'return' then '외출 후 복귀'
    when kind = 'void' then '이동 기록 정정'
  end
$$;

CREATE OR REPLACE FUNCTION public.nfc_move(p_uid uuid, p_date date, p_kind text, p_at timestamp with time zone, p_expected timestamp with time zone, p_reason text, p_previous uuid, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m public.movements%rowtype; prev public.movements%rowtype; eff public.movements%rowtype; a public.attendance%rowtype;
begin
 perform public._nfc_teacher(); perform pg_advisory_xact_lock(7212026);
 if p_request is null then raise exception '요청 식별자가 필요합니다'; end if;
 select * into m from public.movements where id=p_request;
 if found then
   if m.student_uid<>p_uid or m.att_date<>p_date or m.kind<>p_kind or m.happened_at<>p_at or m.expected_return_at is distinct from p_expected or (m.reason is distinct from trim(p_reason) and m.reason is distinct from public.nfc_movement_reason(p_kind,p_reason)) then raise exception '요청 식별자 충돌'; end if;
   return jsonb_build_object('ok',true,'already',true);
 end if;
 if p_at is null or p_at>now()+interval '1 minute' or p_date is distinct from (p_at at time zone 'Asia/Seoul')::date then raise exception '이동 날짜와 시각을 확인하세요'; end if;
 if p_kind is null or p_kind not in ('out','return','early','home','void') or length(trim(coalesce(p_reason,''))) not between 1 and 200 then raise exception '이동 종류와 사유를 확인하세요'; end if;
 select * into a from public.attendance where student_uid=p_uid and att_date=p_date;
 if not found or a.status not in ('present','late') then raise exception '먼저 출석 또는 지각을 확인하세요'; end if;
 select * into prev from public.movements where student_uid=p_uid and att_date=p_date order by seq desc limit 1;
 if prev.id is distinct from p_previous then raise exception '이동 상태가 바뀌었습니다. 새로고침하세요'; end if;
 select * into eff from public._nfc_current_move(p_uid,p_date);
 if p_kind<>'void' and a.checked_at is not null and date_trunc('minute',a.checked_at)>p_at then raise exception '등교 시각 이후의 이동을 입력하세요'; end if;
 if p_kind<>'void' and eff.happened_at>p_at then raise exception '이전 이동 이후 시각을 입력하세요'; end if;
 if p_kind<>'void' and eff.kind in ('early','home') then raise exception '조퇴·하교 이후에는 교사가 직전 이동을 취소한 뒤 다시 처리하세요'; end if;
 if p_kind='home' and coalesce(eff.kind,'inside')='out' then raise exception '외출 복귀를 먼저 확인하세요'; end if;
 if p_kind='return' and coalesce(eff.kind,'inside')<>'out' then raise exception '외출 중일 때만 복귀할 수 있습니다'; end if;
 if p_kind='out' and coalesce(eff.kind,'inside') in ('out','early') then raise exception '이미 외출 또는 조퇴 상태입니다'; end if;
 if p_kind='early' and eff.kind='early' then raise exception '이미 조퇴 상태입니다'; end if;
 if p_kind='void' and eff.id is null then raise exception '취소할 이동 기록이 없습니다'; end if;
 if p_kind='out' and (p_expected is null or p_expected<=p_at or (p_expected at time zone 'Asia/Seoul')::date<>p_date) then raise exception '같은 날의 복귀 예정 시각을 입력하세요'; end if;
 if p_kind<>'out' and p_expected is not null then raise exception '외출일 때만 복귀 예정 시각을 입력하세요'; end if;
 p_reason := public.nfc_movement_reason(p_kind,p_reason);
 insert into public.movements(id,student_uid,att_date,kind,happened_at,expected_return_at,reason,actor,voids_id)
 values(p_request,p_uid,p_date,p_kind,p_at,p_expected,trim(p_reason),auth.uid(),case when p_kind='void' then eff.id end) returning * into m;
 insert into public.attendance_audit(student_uid,att_date,action,before_value,after_value,reason,actor)
 values(p_uid,p_date,'movement',case when prev.id is null then null else to_jsonb(prev) end,to_jsonb(m),trim(p_reason),auth.uid());
 return jsonb_build_object('ok',true);
end $function$;

create or replace function public.nfc_student_move(p_token text,p_kind text,p_expected timestamptz,p_reason text,p_previous uuid,p_request uuid,p_lat double precision default null,p_lng double precision default null,p_acc double precision default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare uid uuid; e public.enrollments%rowtype; a public.attendance%rowtype; cfg public.settings%rowtype; m public.movements%rowtype; prev public.movements%rowtype; eff public.movements%rowtype;
 d date:=(now() at time zone 'Asia/Seoul')::date; t time:=(now() at time zone 'Asia/Seoul')::time; dist double precision;
begin
 perform pg_advisory_xact_lock(7212026);
 if p_token is null or length(p_token) not between 32 and 256 then return jsonb_build_object('ok',false,'error','unknown_device'); end if;
 select student_uid into uid from public.students where device_hash=encode(extensions.digest(p_token,'sha256'),'hex');
 if uid is null then return jsonb_build_object('ok',false,'error','unknown_device'); end if;
 select * into e from public.enrollments where student_uid=uid and school_year=public.nfc_year(d);
 if not found or e.state='rejected' or d not between e.starts_on and e.ends_on then return jsonb_build_object('ok',false,'error','inactive'); end if;
 if e.state='pending' then return jsonb_build_object('ok',false,'error','pending'); end if;
 if p_kind is null or p_kind not in ('out','return','early','home') or p_request is null or length(trim(coalesce(p_reason,''))) not between 1 and 200 then return jsonb_build_object('ok',false,'error','bad_input'); end if;
 select * into m from public.movements where id=p_request;
 if found then
  if m.student_uid<>uid or m.att_date<>d or m.kind<>p_kind or m.source<>'student' or (m.reason is distinct from trim(p_reason) and m.reason is distinct from public.nfc_movement_reason(p_kind,p_reason)) or m.expected_return_at is distinct from p_expected then return jsonb_build_object('ok',false,'error','request_conflict'); end if;
  return jsonb_build_object('ok',true,'already',true,'kind',m.kind,'time',to_char(m.happened_at at time zone 'Asia/Seoul','HH24:MI:SS'),'name',e.name,'student_id',e.student_id);
 end if;
 if not public._nfc_school_day(d,e.grade) then return jsonb_build_object('ok',false,'error','not_school_day'); end if;
 select * into a from public.attendance where student_uid=uid and att_date=d;
 if not found or a.status not in ('present','late') then return jsonb_build_object('ok',false,'error','arrival_required'); end if;
 select * into prev from public.movements where student_uid=uid and att_date=d order by seq desc limit 1;
 if prev.id is distinct from p_previous then return jsonb_build_object('ok',false,'error','state_changed'); end if;
 select * into eff from public._nfc_current_move(uid,d);
 if eff.kind in ('early','home') or (p_kind in ('out','home') and eff.kind='out') then return jsonb_build_object('ok',false,'error','movement_locked'); end if;
 if p_kind='return' and coalesce(eff.kind,'inside')<>'out' then return jsonb_build_object('ok',false,'error','not_out'); end if;
 if p_kind='out' and (p_expected is null or p_expected<=now() or (p_expected at time zone 'Asia/Seoul')::date<>d) then return jsonb_build_object('ok',false,'error','expected_return_required'); end if;
 if p_kind<>'out' and p_expected is not null then return jsonb_build_object('ok',false,'error','bad_input'); end if;
 if a.checked_at>now() or eff.happened_at>now() then return jsonb_build_object('ok',false,'error','state_changed'); end if;
 select * into cfg from public.settings where id=1;
 if p_kind='home' then
  if cfg.departure_time is null then return jsonb_build_object('ok',false,'error','departure_not_configured'); end if;
  if t<cfg.departure_time then return jsonb_build_object('ok',false,'error','before_departure','departure_time',to_char(cfg.departure_time,'HH24:MI')); end if;
 end if;
 if cfg.geo_required then
  if cfg.school_lat is null or cfg.school_lng is null then return jsonb_build_object('ok',false,'error','geo_not_configured'); end if;
  if p_lat is null or p_lng is null or not(p_lat between -90 and 90 and p_lng between -180 and 180) or (p_acc is not null and not(p_acc>=0 and p_acc<100000)) then return jsonb_build_object('ok',false,'error','need_location'); end if;
  dist:=6371000*2*asin(sqrt(least(1.0,power(sin(radians(p_lat-cfg.school_lat)/2),2)+cos(radians(cfg.school_lat))*cos(radians(p_lat))*power(sin(radians(p_lng-cfg.school_lng)/2),2))));
  if dist>cfg.radius_m+least(coalesce(p_acc,0),150) then return jsonb_build_object('ok',false,'error','too_far','distance',round(dist)); end if;
 end if;
 p_reason := public.nfc_movement_reason(p_kind,p_reason);
 insert into public.movements(id,student_uid,att_date,kind,happened_at,expected_return_at,reason,actor,source)
 values(p_request,uid,d,p_kind,now(),p_expected,trim(p_reason),null,'student') returning * into m;
 insert into public.attendance_audit(student_uid,att_date,action,before_value,after_value,reason,actor)
 values(uid,d,'movement',case when prev.id is null then null else to_jsonb(prev) end,to_jsonb(m),trim(p_reason),null);
 return jsonb_build_object('ok',true,'already',false,'kind',m.kind,'time',to_char(m.happened_at at time zone 'Asia/Seoul','HH24:MI:SS'),'name',e.name,'student_id',e.student_id);
end $$;
