"use strict";
const CFG = window.ATTEND_CONFIG;
if (!window.supabase?.createClient) {
  document.getElementById("btnLogin").disabled = true;
  document.getElementById("loginMsg").textContent = "연결에 필요한 파일을 불러오지 못했습니다. 인터넷 연결을 확인하고 새로고침하세요.";
  throw new Error("출결 모듈을 불러오지 못했습니다.");
}
const sb = supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const seoulDate = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(d);
const seoulTime = (iso) =>
  iso
    ? new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(new Date(iso))
    : "";
const yearOf = (d) =>
  Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < 3 ? 1 : 0);
const STATUS = {
  present: "출석",
  late: "지각",
  excused: "인정",
  absent: "결석 확정",
  unconfirmed: "미확인",
};
const STATE = {
  active: "재적",
  pending: "승인 대기",
  inactive: "비활성",
  transferred: "전출",
  graduated: "졸업",
};
const MOVE = {
  out: "외출",
  return: "복귀",
  early: "조퇴",
  home: "하교",
  void: "직전 이동 취소",
};
let students = [],
  dayRows = [],
  refreshTimer,
  schoolName = "",
  preview = null,
  editSubmit = null,
  loadSequence = 0;
const classKey = (s) =>
  s.grade && s.class_no ? `${s.grade}-${s.class_no}` : "기타";
const seat = (s) => (s.class_no ? `${s.class_no}-${s.number ?? ""}` : "");
function toast(m) {
  $("toast").textContent = m;
  $("toast").classList.add("on");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $("toast").classList.remove("on"), 5000);
}
function newCode() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1000000).padStart(6, "0");
}
// Only fixed, reviewed messages are suitable for the classroom display.
const attendanceNotices = new Set([
  "같은 날의 복귀 예정 시각을 입력하세요",
  "거절 사유를 입력하세요",
  "교사 권한이 필요합니다",
  "교사 이메일을 확인하세요.",
  "기간·학년을 확인하세요 (최대 371일)",
  "날짜는 바꿀 수 없습니다. 새 회차로 만드세요",
  "날짜를 먼저 선택하세요.",
  "날짜를 확인하세요",
  "다른 변경이 있습니다. 새로고침 후 다시 처리하세요",
  "다른 재적 또는 출석 이력이 있어 거절할 수 없습니다. 명단 수정을 사용하세요",
  "다른 출석 변경이 있습니다. 다시 불러오세요",
  "담당 학급 배정이 필요합니다.",
  "담당 학급이 배정되지 않은 계정입니다.",
  "등교 시각 이후의 이동을 입력하세요",
  "등록 QR의 정보가 올바르지 않아요. 선생님께 새 QR을 요청하거나 직접 입력해 주세요.",
  "먼저 이 이메일의 교사 로그인 계정을 만들어 주세요.",
  "먼저 출석 또는 지각을 확인하세요",
  "명단 버전이 다릅니다. 새로고침하세요",
  "명단 형식을 확인하세요",
  "명단을 입력하세요",
  "명단이 바뀌었거나 미리보기가 만료되었습니다. 다시 확인하세요",
  "미래 날짜는 처리할 수 없습니다",
  "미리보기를 다시 실행하세요",
  "미리보기를 만든 계정으로 적용하세요",
  "사유를 입력하세요",
  "상태와 사유를 확인하세요",
  "상태와 정정 사유를 확인하세요",
  "새 화면에서 출석 시작일과 사유를 확인해 명단을 확정하세요",
  "수강 기간은 시간표 적용 기간 안이어야 합니다",
  "수강생을 1명 이상 선택하세요",
  "수강생을 1명 이상 선택하세요.",
  "수강생을 선택하세요",
  "수강생이 중복되었습니다",
  "수업 날짜에 재적 중인 승인된 학생을 선택하세요",
  "수업 명단에 없는 학생입니다",
  "수업 조회 기간은 최대 62일입니다",
  "수업 회차가 없습니다",
  "수업을 다시 선택하세요",
  "수업이 바뀌었습니다. 다시 불러오세요",
  "승인 대기 학생이 아닙니다. 명단을 새로고침하세요",
  "승인된 학생 명단에서 수강생을 선택하세요",
  "시간표가 바뀌었습니다. 다시 불러오세요",
  "연결 권한을 확인하세요",
  "오늘까지 최대 62일 이내로 조회 기간을 선택하세요.",
  "올해 또는 다음 학년도를 선택하세요.",
  "외출 복귀를 먼저 확인하세요",
  "외출 중일 때만 복귀할 수 있습니다",
  "외출일 때만 복귀 예정 시각을 입력하세요",
  "요일을 선택하세요.",
  "요청 식별자 충돌",
  "요청 식별자가 필요합니다",
  "이 날짜의 출석 대상 학생이 아닙니다",
  "이 회차의 대상 학생이 아닙니다",
  "이동 기록이 있는 날은 출석 또는 지각을 유지하세요",
  "이동 날짜와 시각을 확인하세요",
  "이동 상태가 바뀌었습니다. 새로고침하세요",
  "이동 종류와 사유를 확인하세요",
  "이메일 또는 비밀번호를 확인하세요",
  "이미 외출 또는 조퇴 상태입니다",
  "이미 조퇴 상태입니다",
  "이전 이동 이후 시각을 입력하세요",
  "인쇄할 학생이 없습니다",
  "자가가입 승인 대기 학생만 거절할 수 있습니다",
  "접수 시작 ≤ 지각 시작 < 접수 마감 순서로 설정하세요.",
  "조퇴·하교 이후에는 교사가 직전 이동을 취소한 뒤 다시 처리하세요",
  "조회 종류를 확인하세요.",
  "지원하지 않는 처리입니다",
  "최대 371일 범위를 지정하세요",
  "출석 대상일이 아닙니다",
  "출석 대상일이 아닙니다. 휴업일 수업 허용을 확인하세요",
  "출석 상태와 사유를 입력하세요",
  "출석 시작일을 확인하세요",
  "출석 처리된 회차는 시간을 바꿀 수 없습니다. 휴강 후 별도 회차를 만드세요",
  "취소할 이동 기록이 없습니다",
  "학교 관리자는 담당 반을 배정할 필요가 없습니다.",
  "학년도·학년·반을 확인하세요.",
  "학년도가 다른 시간표는 새로 만드세요",
  "학생을 찾을 수 없습니다",
  "확정 사유를 입력하세요",
  "휴강 회차는 출석을 정정할 수 없습니다",
  "휴강을 해제한 뒤 명단을 조정하세요",
]);
function attendanceNotice(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  if (attendanceNotices.has(message)) return message;
  if (/^[0-9]{1,6}번째 줄의 학번과 이름을 확인하세요$/.test(message)) return message;
  if (/^(중복 학번|같은 학번|명단 버전|승인 대기 학생의|재적 상태|재적 종료일)/.test(message))
    return "학번 중복, 재적 기간과 명단 변경 여부를 확인하고 미리보기를 다시 실행하세요.";
  if (error?.status === 429 || /too many requests/i.test(message))
    return "요청이 많습니다. 잠시 후 다시 시도하세요.";
  if (error?.code === "42501" || /permission denied|row.level security|권한|배정/.test(message))
    return "이 작업을 할 권한이 없습니다. 담당 학급과 계정을 확인하세요.";
  if (error?.status === 401 || /jwt|session expired/i.test(message))
    return "로그인 상태를 확인한 뒤 다시 로그인하세요.";
  if (/failed to fetch|networkerror|timeout/i.test(message))
    return "인터넷 연결을 확인하고 새로고침한 뒤 기록 상태를 확인하세요.";
  return "처리 결과를 확인할 수 없습니다. 새로고침 후 기록을 확인하세요.";
}
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  if (data?.ok === false) throw new Error(data.message || data.error);
  return data;
}
async function run(button, fn) {
  if (button) button.disabled = true;
  try {
    return await fn();
  } catch (e) {
    toast(attendanceNotice(e));
  } finally {
    if (button) button.disabled = false;
  }
}
function bind(id, fn) {
  $(id).onclick = () => run($(id), fn);
}
function matches(s, cls, q) {
  return (
    (!cls || classKey(s) === cls) &&
    (!q || s.name.includes(q) || s.student_id.includes(q))
  );
}
function fillClasses(id, list) {
  const v = $(id).value;
  const keys = [...new Set(list.map(classKey))].sort();
  $(id).innerHTML =
    '<option value="">전체 반</option>' +
    keys
      .map(
        (k) =>
          `<option value="${esc(k)}">${esc(k === "기타" ? k : k.replace("-", "학년 ") + "반")}</option>`,
      )
      .join("");
  if (keys.includes(v)) $(id).value = v;
}
async function fetchAll(factory) {
  const out = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await factory().range(i, i + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}
async function enterApp() {
  if (!(await rpc("claim_first_teacher"))) {
    await NFCClassAccess.open();
    return;
  }
  $("login").classList.add("hidden");
  ["app", "nav", "btnLogout"].forEach((x) => $(x).classList.remove("hidden"));
  const today = seoulDate();
  $("dDate").value = today;
  $("eFrom").value = today.slice(0, 8) + "01";
  $("eTo").value = today;
  $("rYear").value = yearOf(today);
  $("cFrom").value = today;
  $("cTo").value = today;
  $("sDate").value = today;
  $("sFrom").value = today.slice(0,8) + "01";
  $("sTo").value = today;
  await Promise.all([loadStudents(), loadToday()]);
  startAutoRefresh();
}
bind("btnLogin", async () => {
  const { error } = await sb.auth.signInWithPassword({
    email: $("lEmail").value.trim(),
    password: $("lPw").value,
  });
  if (error) throw new Error("이메일 또는 비밀번호를 확인하세요");
  await enterApp();
  $("lPw").value = "";
});
$("lPw").onkeydown = (e) => {
  if (e.key === "Enter") $("btnLogin").click();
};
bind("btnLogout", async () => {
  await sb.auth.signOut();
  location.reload();
});
sb.auth.getSession().then(({ data }) => {
  if (data.session) run(null, enterApp);
});
async function activateTab(tab) {
  document.querySelectorAll("#nav button").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
  ["today","sessions","roster","calendar","settings"].forEach(t=>$("tab-"+t).classList.toggle("hidden",t!==tab));
  if(tab==="today") await loadToday();
  if(tab==="sessions") await window.loadClassDashboard();
  if(tab==="settings") await loadSettings();
  if(tab==="roster") await loadStudents();
  if(tab==="calendar") await loadCalendar();
}
document.querySelectorAll("#nav button").forEach(b=>b.onclick=()=>run(b,()=>activateTab(b.dataset.tab)));
bind("btnTimeSettings",async()=>{await activateTab("settings");$("sDeadline").focus();});
async function loadDashboardTiming() {
  try {
    const data=await rpc("get_public_settings"),short=value=>value?.slice(0,5)||"미설정";
    $("dashboardTimeValues").innerHTML=[
      ["등교 접수 시작",short(data.open_time)],
      ["정상 등교 기준",short(data.deadline)+"까지"],
      ["등교 접수 종료",short(data.close_time)],
      ["하교 기준",data.departure_time?short(data.departure_time)+"부터":"미설정"]
    ].map(([label,value])=>`<span><small>${label}</small><strong>${esc(value)}</strong></span>`).join("");
  } catch(error) {$("dashboardTimeValues").textContent="기준시간을 불러오지 못했습니다. 현황 새로고침 또는 설정에서 확인하세요.";}
}
async function loadStudents() {
  students = await rpc("nfc_roster", { p_year: Number($("rYear").value) });
  fillClasses("rClass", students);
  renderRoster();
}
async function loadToday() {
  const seq = ++loadSequence,
    date = $("dDate").value;
  if (!date) {
    dayRows = [];
    $("dayContent").classList.add("hidden");
    $("dayContent").setAttribute("aria-busy", "false");
    $("dLoadState").textContent = "조회할 날짜를 선택하세요.";
    return;
  }
  $("dayContent").setAttribute("aria-busy", "true");
  $("dLoadState").textContent = "출석 현황을 불러오는 중입니다…";
  try {
    const [rows] = await Promise.all([rpc("nfc_day", { p_date: date }), loadDashboardTiming()]);
    if (seq !== loadSequence) return;
    dayRows = rows;
    fillClasses("dClass", rows);
    renderToday();
    $("dayContent").classList.remove("hidden");
    $("dLoadState").textContent = "";
    $("dUpdated").textContent = "갱신 " + seoulTime(new Date().toISOString());
  } catch (error) {
    if (seq !== loadSequence) return;
    dayRows = [];
    $("dayContent").classList.add("hidden");
    $("dUpdated").textContent = "갱신 실패";
    $("dLoadState").textContent = "현황을 불러오지 못했습니다. 새로고침을 눌러 다시 시도하세요.";
    throw error;
  } finally {
    if (seq === loadSequence) $("dayContent").setAttribute("aria-busy", "false");
  }
}
function startAutoRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (
      !document.hidden &&
      !$("editor").open &&
      !$("tab-today").classList.contains("hidden") &&
      $("dDate").value === seoulDate()
    )
      run(null, loadToday);
    if (!document.hidden && !$("editor").open && !$("tab-sessions").classList.contains("hidden") && $("sDate").value === seoulDate()) run(null, window.loadClassDashboard);
  }, 20000);
}
function selectDayFilter(filter, clearSearch = true) {
  $("dStatus").value = filter;
  if (clearSearch) $("dSearch").value = "";
  renderToday();
  $("listHeading").focus();
}
$("kpis").onclick = (e) => {
  const b = e.target.closest("button[data-filter]");
  if (b) selectDayFilter(b.dataset.filter);
};
$("btnManual").onclick = () => {
  selectDayFilter("unconfirmed");
  $("dSearch").focus();
  toast("이름·학번을 검색한 뒤 ‘교사 출석 확인’을 누르세요. 출석·지각을 선택하고 사유를 저장합니다.");
};
bind("btnToday", async () => {
  $("dDate").value = seoulDate();
  await loadToday();
});
function renderToday() {
  const scope = dayRows.filter((s) => matches(s, $("dClass").value, ""));
  const eligible = scope.filter((s) => s.eligible);
  const records = scope.filter((s) => s.eligible || s.version > 0);
  const candidates = scope.filter((s) => matches(s, "", $("dSearch").value.trim()));
  const list = candidates.filter((s) => s.eligible || s.version > 0);
  const count = (k) => eligible.filter((s) => s.status === k).length;
  const current = $("dStatus").value;
  const kpis = [
    ["대상", eligible.length, "eligible", "출석 대상 학생"],
    ["출석", count("present"), "present", "정상 등교"],
    ["지각", count("late"), "late", "지각 등교"],
    ["미확인", count("unconfirmed"), "unconfirmed", "교사 확인 필요"],
    ["인정", count("excused"), "excused", "교사가 인정 처리"],
    ["결석 확정", count("absent"), "absent", "교사가 확정한 결석"],
    ["외출 중", records.filter((s) => s.whereabouts === "out").length, "out", "이동 기록 기준"],
    ["조퇴", records.filter((s) => s.whereabouts === "early").length, "early", "이동 기록 기준"],
    ["하교", records.filter((s) => s.whereabouts === "home").length, "home", "이동 기록 기준"],
  ];
  $("kpis").innerHTML = kpis
    .map(([l, n, f, hint]) => `<button type="button" class="kpi" data-filter="${f}" aria-pressed="${current === f}" aria-label="${l} ${n}명 · 학생 보기"><b>${n}<span> 명</span></b><span>${l}</span><small>${hint}</small></button>`)
    .join("");
  const confirmed = eligible.length - count("unconfirmed");
  $("dashboardDate").textContent = `${$("dDate").value} · ${$("dClass").selectedOptions[0]?.textContent || "전체 반"} · ${$("dDate").value === seoulDate() ? "20초마다 자동 갱신" : "선택한 날짜의 기록"}`;
  $("dashboardProgress").innerHTML = eligible.length
    ? `<strong>${confirmed} / ${eligible.length}명 확인 완료</strong><progress class="dashboard-meter" value="${confirmed}" max="${eligible.length}" aria-label="출석 상태 확인 진행"></progress><div class="row"><span class="sub">미확인 ${count("unconfirmed")}명 · 출석·지각·인정·결석 확정 포함</span><button class="btn s" data-filter="unconfirmed">미확인 보기</button></div>`
    : '<p class="sub">선택한 날짜·반에 출석 대상 학생이 없습니다. 학생 명단의 재적 기간과 출석 대상일을 확인하세요.</p>';
  const attention = records.filter((s) => s.whereabouts === "out" || (s.eligible && s.status === "unconfirmed"))
    .sort((a,b) => (b.whereabouts === "out" ? (b.overdue ? 3 : 2) : 1) - (a.whereabouts === "out" ? (a.overdue ? 3 : 2) : 1));
  $("dashboardAlerts").innerHTML = attention.slice(0, 5).map((s) => {
    const out = s.whereabouts === "out";
    const actionable = out && ["present", "late"].includes(s.status);
    const detail = out ? `${s.overdue ? "복귀 지연 · " : "외출 중 · "}예정 ${seoulTime(s.expected_return_at) || "미입력"}` : "미확인 · 교사 확인 필요";
    return `<div class="dashboard-alert"><div><strong>${esc(s.student_id)} · ${esc(s.name)}</strong><small class="${s.overdue ? "error" : ""}">${esc(detail)}</small></div><button class="btn s" data-action="${actionable ? "move" : s.eligible ? (s.status === "unconfirmed" ? "manual" : "correct") : "history"}" data-uid="${esc(s.student_uid)}">${actionable ? "이동 처리" : s.eligible ? "교사 확인" : "이력"}</button></div>`;
  }).join("") + (attention.length ? `<p class="sub">확인할 학생 ${attention.length}명${attention.length > 5 ? " 중 5명 표시" : ""} · 복귀 지연 → 외출 → 미확인 순</p><div class="row"><button class="btn s" data-filter="overdue">복귀 지연 보기</button><button class="btn s" data-filter="unconfirmed">미확인 보기</button></div>` : '<p class="sub">미확인 학생과 외출 중인 학생이 없습니다.</p>');
  const f = $("dStatus").value;
  const shown = list.filter(
    (s) =>
      !f ||
      (f === "eligible"
        ? s.eligible
        : f === "overdue"
        ? s.overdue
        : ["out", "early", "home"].includes(f)
          ? s.whereabouts === f
          : s.status === f),
  );
  $("listSummary").textContent = `목록 ${shown.length}명 · ${$("dStatus").selectedOptions[0]?.textContent || "전체 상태"}${$("dSearch").value.trim() ? " · 검색 결과" : ""}`;
  $("todayBody").innerHTML =
    shown
      .map((s) => {
        const wh =
          s.whereabouts === "out"
            ? `외출 중${s.overdue ? " · 복귀 지연" : ""}<br><small>예정 ${esc(seoulTime(s.expected_return_at))}</small>`
            : s.whereabouts === "early"
              ? "조퇴"
              : s.whereabouts === "home" ? "하교" : ["present", "late"].includes(s.status)
                ? "교내"
                : "—";
        return `<tr><td>${esc(seat(s))}</td><td>${esc(s.student_id)} · <b>${esc(s.name)}</b>${!s.eligible ? "<br><small>대상 외 기록</small>" : ""}${s.last_pending_tag ? '<br><small>승인 전 태그 시도 · 출석 미확정 ' + esc(seoulTime(s.last_pending_tag)) + "</small>" : ""}${s.last_exception_tag ? '<br><small class="error">재태그 확인 ' + esc(seoulTime(s.last_exception_tag)) + "</small>" : ""}</td><td><span class="tag t-${s.status}">${STATUS[s.status]}</span>${s.source === "manual" ? `<br><small>교사 확인 ${esc(seoulTime(s.corrected_at))}</small>` : ""}</td><td><span class="tag t-${s.whereabouts}">${wh}</span>${s.movement_time?`<br><small>${esc(seoulTime(s.movement_time))} · ${s.movement_source==="student"?"학생 태그":"교사 처리"}</small>`:""}</td><td class="mono">${esc(seoulTime(s.checked_at) || "—")}</td><td><button class="btn s" data-action="${s.status === "unconfirmed" ? "manual" : "correct"}" data-uid="${s.student_uid}" ${!s.eligible ? "disabled" : ""}>${s.status === "unconfirmed" ? "교사 출석 확인" : "출석 정정"}</button> <button class="btn s" data-action="move" data-uid="${s.student_uid}" ${!["present", "late"].includes(s.status) ? "disabled" : ""}>이동 처리</button> <button class="btn s" data-action="history" data-uid="${s.student_uid}">이력</button></td></tr>`;
      })
      .join("") ||
    '<tr><td colspan="6" style="padding:24px;text-align:center">해당하는 학생이 없습니다.</td></tr>';
  $("eligibilityNote").textContent =
    `재적 기간·출석 대상일에 해당하지 않는 학생 ${candidates.filter((s) => !s.eligible).length}명은 집계에서 제외됩니다.`;
}
["dClass", "dStatus"].forEach((id) => ($(id).onchange = renderToday));
$("dSearch").oninput = renderToday;
$("dDate").onchange = () => run(null, loadToday);
bind("btnRefresh", loadToday);
function field(label, html) {
  return `<div class="field"><label>${label}${html}</label></div>`;
}
function openEditor(title, fields, submit) {
  $("editTitle").textContent = title;
  $("editFields").innerHTML = fields;
  $("editError").textContent = "";
  $("editSave").classList.toggle("hidden", !submit);
  editSubmit = submit;
  $("editor").showModal();
}
$("editCancel").onclick = () => $("editor").close();
$("editForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!editSubmit) return;
  $("editSave").disabled = true;
  $("editError").textContent = "";
  try {
    await editSubmit();
    $("editor").close();
  } catch (e) {
    $("editError").textContent = attendanceNotice(e);
  } finally {
    $("editSave").disabled = false;
  }
};
["dashboardProgress", "dashboardAlerts"].forEach((id) => {
  $(id).onclick = (e) => {
    const filter = e.target.closest("button[data-filter]");
    if (filter) selectDayFilter(filter.dataset.filter);
    else handleDayAction(e);
  };
});
$("todayBody").onclick = handleDayAction;
function handleDayAction(e) {
  const b = e.target.closest("button[data-action]");
  if (!b || b.disabled || $("dayContent").getAttribute("aria-busy") === "true") return;
  const s = dayRows.find((x) => x.student_uid === b.dataset.uid),
    date = $("dDate").value;
  if (!s) return;
  const manual = b.dataset.action === "manual";
  if (b.dataset.action === "correct" || manual)
    openEditor(
      `${s.name} · ${manual ? "교사 출석 확인" : "출석 정정"}`,
      field(
        "상태",
        `<select id="xStatus">${Object.entries(STATUS)
          .map(
            ([k, v]) =>
              `<option value="${k}" ${(manual ? "present" : s.status) === k ? "selected" : ""}>${v}</option>`,
          )
          .join("")}</select>`,
      ) +
        field(
          "정정 사유",
          '<textarea id="xReason" required maxlength="200" placeholder="예: 휴대폰 미지참으로 교사가 확인"></textarea>',
        ) +
        '<p class="sub">휴대폰 없이도 교사가 출석을 확인할 수 있습니다. 지각한 학생은 지각을 선택하세요. 기존 태그 시각은 보존됩니다. 미확인으로 되돌려도 정정 이력은 남습니다.</p>',
      async () => {
        await rpc("nfc_correct", {
          p_uid: s.student_uid,
          p_date: date,
          p_status: $("xStatus").value,
          p_reason: $("xReason").value.trim(),
          p_version: s.version,
        });
        await loadToday();
        toast("정정 이력을 저장했습니다");
      },
    );
  else if (b.dataset.action === "move") {
    const options =
      ["early","home"].includes(s.whereabouts)
        ? ["void"]
        : s.whereabouts === "out"
          ? ["return", "early", "void"]
          : ["out", "early", "home", ...(s.effective_movement_id ? ["void"] : [])];
    const request = crypto.randomUUID();
    openEditor(
      `${s.name} · 이동 처리`,
      field(
        "처리",
        `<select id="xKind">${options.map((k) => `<option value="${k}">${MOVE[k]}</option>`).join("")}</select>`,
      ) +
        field(
          "실제 시각",
          `<input type="time" id="xAt" step="1" required value="${seoulTime(new Date().toISOString())}">`,
        ) +
        field(
          "복귀 예정 (외출일 때 필수)",
          '<input type="time" id="xExpected">',
        ) +
        field(
          "사유",
          '<select id="xReason" required><option value="">사유를 선택하세요</option><option>개인 용무</option><option>학교 활동</option><option>기타 승인 사유</option></select>',
        ) +
        '<p class="sub">교사가 확인한 이동을 기록합니다. 하교·조퇴는 출석·지각을 덮어쓰지 않습니다. 학생 태그와 교사 처리는 구분해 보존합니다. 잘못 누른 이동은 직전 이동 취소로 되돌리세요. 이전 상태로 복원되며 취소 이력이 남습니다. 취소 후 실제 시각으로 다시 입력할 수 있습니다.</p>',
      async () => {
        const kind = $("xKind").value;
        await rpc("nfc_move", {
          p_uid: s.student_uid,
          p_date: date,
          p_kind: kind,
          p_at: `${date}T${$("xAt").value}${$("xAt").value.length===5?":00":""}+09:00`,
          p_expected:
            kind === "out" && $("xExpected").value
              ? `${date}T${$("xExpected").value}:00+09:00`
              : null,
          p_reason: ({home:"정규 하교", return:"외출 후 복귀", void:"이동 기록 정정"})[kind] || $("xReason").value.trim(),
          p_previous: s.movement_id,
          p_request: request,
        });
        await loadToday();
        toast("이동 기록을 저장했습니다");
      },
    );
    const setReasonVisibility = () => {
      const needsReason = ["out", "early"].includes($("xKind").value);
      const reason = $("xReason");
      reason.disabled = !needsReason;
      reason.required = needsReason;
      reason.closest("label").hidden = !needsReason;
    };
    $("xKind").addEventListener("change", setReasonVisibility);
    setReasonVisibility();
  } else
    run(b, async () => {
      const { data, error } = await sb
        .from("attendance_audit")
        .select("action,before_value,after_value,reason,created_at,actor")
        .eq("student_uid", s.student_uid)
        .eq("att_date", date)
        .order("id", { ascending: false })
        .limit(100);
      if (error) throw error;
      openEditor(
        `${s.name} · ${date} 처리 이력`,
        data
          .map(
            (r) =>
              `<div class="history"><b>${esc(seoulTime(r.created_at))} ${r.action === "movement" ? MOVE[r.after_value.kind] : "출석 정정"}</b><br>${r.action === "movement" ? `${esc(seoulTime(r.after_value.happened_at))} · ${r.after_value.source==="student"?"학생 태그":"교사 처리"}` : `${STATUS[r.before_value?.status] || "미확인"} → ${STATUS[r.after_value?.status] || ""}`}<br>${esc(r.reason)}</div><hr>`,
          )
          .join("") || "<p>교사 처리 이력이 없습니다.</p>",
        null,
      );
    });
};
function csvCell(v) {
  const s = String(v ?? "");
  return (
    '"' + (/^[=+\-@\t\r]/.test(s) ? "'" : "") + s.replace(/"/g, '""') + '"'
  );
}
function downloadCSV(name, rows) {
  const u = URL.createObjectURL(
    new Blob(
      ["\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8" },
    ),
  );
  const a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
bind("btnExport", async () => {
  const from = $("eFrom").value,
    to = $("eTo").value;
  const rows = await rpc("nfc_report", { p_from: from, p_to: to });
  downloadCSV(`출석_${from}_${to}.csv`, [
    [
      "날짜",
      "학년도",
      "학번",
      "이름",
      "대상일",
      "등교 상태",
      "태그 시각",
      "이동 상태",
      "최근 이동 시각",
      "이동 기록 방식",
      "복귀 예정",
      "복귀 지연",
      "학생 식별자",
    ],
    ...rows.map((r) => [
      r.date,
      r.school_year,
      r.student_id,
      r.name,
      r.eligible ? "대상" : "대상 외",
      STATUS[r.status],
      seoulTime(r.checked_at),
      r.whereabouts === "out"
        ? "외출 중"
        : r.whereabouts === "early"
          ? "조퇴"
          : r.whereabouts === "home" ? "하교" : "",
      seoulTime(r.movement_time),
      r.movement_source ? (r.movement_source==="student"?"학생 태그":"교사 처리") : "",
      seoulTime(r.expected_return_at),
      r.overdue ? "지연" : "",
      r.student_uid,
    ]),
  ]);
});
function rosterList() {
  return students.filter(
    (s) =>
      matches(s, $("rClass").value, $("rSearch").value.trim()) &&
      (!$("rSelfOnly").checked || s.state === "pending"),
  );
}
function renderRoster() {
  const list = rosterList();
  $("rCount").textContent =
    `${list.length}명 · 승인 대기 ${students.filter((s) => s.state === "pending").length}명`;
  $("rosterBody").innerHTML =
    list
      .map(
        (s) =>
          `<tr><td>${esc(s.student_id)} · <b>${esc(s.name)}</b></td><td>${esc(s.starts_on)} ~ ${esc(s.ends_on)}<br>${STATE[s.state]}${s.last_pending_tag ? `<br><small>승인 전 태그 시도 ${esc(seoulDate(new Date(s.last_pending_tag)))} ${esc(seoulTime(s.last_pending_tag))} · 출석 미확정</small>` : ""}</td><td class="mono">${esc(s.reg_code)} ${s.failed_attempts >= 5 ? "(잠김)" : ""}</td><td>${s.device_bound_at ? "등록됨" : "미등록"}</td><td><button class="btn s" data-act="edit" data-uid="${s.student_uid}">수정</button> ${s.state === "pending" ? `<button class="btn s p" data-act="confirm" data-uid="${s.student_uid}">명단 확정</button> ${s.self_registered ? `<button class="btn s" data-act="reject" data-uid="${s.student_uid}">가입 거절</button>` : ""}` : ""} <button class="btn s" data-act="qr" data-uid="${s.student_uid}">등록 QR</button> <button class="btn s" data-act="reset" data-uid="${s.student_uid}">기기 초기화</button> <button class="btn s" data-act="code" data-uid="${s.student_uid}">코드 재발급</button></td></tr>`,
      )
      .join("") ||
    '<tr><td colspan="5" style="padding:24px">등록된 명단이 없습니다.</td></tr>';
}
["rClass", "rSelfOnly"].forEach((id) => ($(id).onchange = renderRoster));
$("rSearch").oninput = renderRoster;
bind("btnRosterRefresh", loadStudents);
function previewText(c) {
  const a = c.after,
    b = c.before;
  if (c.type === "missing")
    return `${b.student_id} ${b.name}: 이번 입력에 없음 · 기존 명단 유지`;
  if (c.type === "new")
    return `${a.student_id} ${a.name}: 신규 · ${STATE[a.state]} (${a.starts_on} ~ ${a.ends_on})`;
  return `${b.student_id} ${b.name} → ${a.student_id} ${a.name} · ${STATE[b.state]} → ${STATE[a.state]} · 기간 ${b.starts_on}~${b.ends_on} → ${a.starts_on}~${a.ends_on}`;
}
async function makePreview(rows, single = false) {
  preview = await rpc("nfc_roster_preview", {
    p_year: Number($("rYear").value),
    p_rows: rows,
  });
  $("previewBox").classList.remove("hidden");
  $("previewBox").innerHTML =
    '<h3>명단 변경 미리보기</h3><p class="sub">30분 동안 유효합니다. 누락은 유지되며 삭제되지 않습니다.</p>' +
    (preview.warnings || []).map((v) => `<p class="notice">${esc(v)}</p>`).join("") +
    preview.changes.filter(c => !single || c.type !== "missing").map((c) => `<p>${esc(previewText(c))}</p>`).join("");
  $("btnApplyRoster").classList.remove("hidden");
}
function invalidatePreview() {
  preview = null;
  $("previewBox").classList.add("hidden");
  $("btnApplyRoster").classList.add("hidden");
}
$("rPaste").oninput = invalidatePreview;
$("rYear").oninput = invalidatePreview;
bind("btnImport", async () => {
  const lines = $("rPaste").value.trim().split(/\r?\n/).filter(Boolean);
  if (!lines.length) throw new Error("명단을 입력하세요");
  const rows = lines.map((l, i) => {
    const p = l.trim().split(/[\t,]+|\s+/);
    if (p.length < 2 || !/^\d{3,10}$/.test(p[0]))
      throw new Error(`${i + 1}번째 줄의 학번과 이름을 확인하세요`);
    return { student_id: p[0], name: p.slice(1).join(" ").normalize("NFC") };
  });
  await makePreview(rows);
});
bind("btnApplyRoster", async () => {
  if (!preview) return;
  await rpc("nfc_roster_apply", { p_preview: preview.preview_id });
  preview = null;
  $("previewBox").classList.add("hidden");
  $("btnApplyRoster").classList.add("hidden");
  $("rPaste").value = "";
  await Promise.all([loadStudents(), loadToday()]);
  toast("미리본 명단을 적용했습니다");
});
$("rosterBody").onclick = (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const s = students.find((x) => x.student_uid === b.dataset.uid);
  if (!s) return;
  if (b.dataset.act === "qr") {
    run(b, async () => openEditor("학생 기기 등록 QR", registrationSlip(s), null));
  } else if (b.dataset.act === "edit") {
    openEditor(
      `${s.name} · 명단 수정`,
      field(
        "학번",
        `<input id="xId" value="${esc(s.student_id)}" required pattern="[0-9]{3,10}">`,
      ) +
        field(
          "이름",
          `<input id="xName" value="${esc(s.name)}" required maxlength="40">`,
        ) +
        field(
          "재적 상태",
          `<select id="xState">${Object.entries(STATE)
            .map(
              ([k, v]) =>
                `<option value="${k}" ${s.state === k ? "selected" : ""}>${v}</option>`,
            )
            .join("")}</select>`,
        ) +
        field(
          "시작일 (포함)",
          `<input type="date" id="xStart" value="${s.starts_on}" required>`,
        ) +
        field(
          "종료일 (포함)",
          `<input type="date" id="xEnd" value="${s.ends_on}" required>`,
        ) +
        '<p class="sub">시트에도 같은 내용을 반영하세요. 전출·졸업은 종료일까지 출석 대상입니다. 마지막 대상일을 꼭 확인하세요. 학번이 5자리면 학년·반·번호를 다시 계산합니다.</p>',
      async () => {
        await makePreview([
          {
            student_uid: s.student_uid,
            revision: s.revision,
            student_id: $("xId").value.trim(),
            name: $("xName").value.trim().normalize("NFC"),
            state: $("xState").value,
            starts_on: $("xStart").value,
            ends_on: $("xEnd").value,
          },
        ], true);
        toast("미리보기를 확인한 뒤 적용하세요");
      },
    );
  } else if (b.dataset.act === "confirm" || b.dataset.act === "reject") {
    const approving = b.dataset.act === "confirm";
    openEditor(
      `${s.name} · ${approving ? "명단 확정" : "가입 거절"}`,
      (approving ? field("출석 시작일 (포함)", `<input type="date" id="xStart" required value="${seoulDate()}" min="${s.school_year}-03-01" max="${s.ends_on}">`) : "") +
      field("사유", '<textarea id="xReason" required maxlength="200"></textarea>') +
      `<p class="sub">${approving ? "시작일 전은 출석 대상에서 제외합니다. 승인 전 태그는 시도 기록일 뿐 자동으로 출석 처리되지 않습니다. 과거 날짜를 포함하면 해당 날짜의 출석을 따로 확인하세요." : "잘못된 자가가입만 거절합니다. 학번과 기기 연결을 해제하고 가입·태그 시도·거절 이력을 보존합니다. 정식 학생 명단은 다시 미리보기 후 적용하세요."}</p>`,
      async () => {
        const args = {p_uid:s.student_uid,p_year:Number($("rYear").value),p_reason:$("xReason").value.trim(),p_revision:s.revision};
        if (approving) args.p_start = $("xStart").value;
        await rpc(approving ? "nfc_confirm_signup" : "nfc_reject_signup", args);
        invalidatePreview();
        await Promise.all([loadStudents(), loadToday()]);
        toast(approving ? "출석 시작일을 확인해 명단을 확정했습니다" : "가입 거절 이력을 남기고 학번·기기 연결을 해제했습니다");
      },
    );
  } else
    run(b, async () => {
      const label = {
        reset: "기기 등록을 해제",
        code: "등록코드를 재발급",
        confirm: "명단을 확정",
      }[b.dataset.act];
      if (!confirm(`${s.name} 학생의 ${label}할까요?`)) return;
      await rpc("nfc_student_action", {
        p_uid: s.student_uid,
        p_year: Number($("rYear").value),
        p_action: b.dataset.act,
      });
      await loadStudents();
      toast("처리했습니다");
    });
};
bind("btnRejectedHistory", async () => {
  const {data,error} = await sb.from("attendance_audit").select("before_value,reason,created_at").eq("action","student_reject").order("id",{ascending:false}).limit(200);
  if(error) throw error;
  openEditor("최근 가입 거절 이력", data.map(x=>`<div class="history"><b>${esc(x.before_value?.student_id)} ${esc(x.before_value?.name)}</b> · ${esc(x.before_value?.school_year)}학년도<br>${esc(seoulDate(new Date(x.created_at)))} ${esc(seoulTime(x.created_at))}<br>${esc(x.reason)}</div><hr>`).join("") || "<p>가입 거절 이력이 없습니다.</p>",null);
});
bind("btnRosterExport", async () => {
  downloadCSV(`명단_${$("rYear").value}.csv`, [
    [
      "학번",
      "이름",
      "등록코드",
      "휴대폰",
      "구분",
      "메모",
      "학생 식별자",
      "학년도",
      "재적 상태",
      "시작일",
      "종료일",
      "명단 버전",
    ],
    ...students.map((s) => [
      s.student_id,
      s.name,
      s.reg_code,
      s.device_bound_at ? "등록" : "미등록",
      STATE[s.state],
      "",
      s.student_uid,
      s.school_year,
      STATE[s.state],
      s.starts_on,
      s.ends_on,
      s.revision,
    ]),
  ]);
});
function registrationSlip(s) {
  const year = Number(s.school_year || $("rYear").value);
  const url = window.NFCRegistration.url(nfcUrl(), {
    id:s.student_id, name:s.name, code:s.reg_code, year,
  });
  const qr = qrcode(0, "M");
  qr.addData(url, "Byte");
  qr.make();
  const svg = qr.createSvgTag({cellSize:4, margin:16, scalable:true});
  return `<div class="slip"><b>${esc(s.student_id)} ${esc(s.name)}</b><div class="sub">${year}학년도 · 본인 휴대폰·태블릿 최초 등록</div><div class="registration-qr" role="img" aria-label="학생 개인 등록 QR">${svg}</div><p>기본 카메라로 QR을 읽고<br><b>이 기기 등록</b>을 누르세요.<br>NFC·출결용 QR도 등록한<br>같은 기기·브라우저로 열어 주세요.</p><div>직접 입력할 때 등록코드: <span class="code">${esc(s.reg_code)}</span></div><p class="sub">본인에게만 전달하세요. 코드 재발급 시 이 QR도 바뀝니다.</p><small>${esc(nfcUrl())}</small></div>`;
}
bind("btnPrint", async () => {
  const list = rosterList();
  if (!list.length) throw new Error("인쇄할 학생이 없습니다");
  $("printArea").innerHTML = list.map(registrationSlip).join("");
  window.print();
});
window.addEventListener("afterprint", () => $("printArea").replaceChildren());
$("editor").addEventListener("close", () => $("editFields").replaceChildren());
async function loadCalendar() {
  const from = $("cFrom").value.slice(0, 4) + "-01-01",
    to = $("cFrom").value.slice(0, 4) + "-12-31";
  const rows = await fetchAll(() =>
    sb
      .from("school_days")
      .select("*")
      .gte("day", from)
      .lte("day", to)
      .order("day")
      .order("grade"),
  );
  $("calendarList").innerHTML =
    "<h3>올해 개별 설정</h3>" +
    rows
      .map(
        (r) =>
          `<span class="tag ${r.is_school_day ? "t-present" : "t-unconfirmed"}">${esc(r.day)} · ${r.grade ? r.grade + "학년" : "전체"} · ${r.is_school_day ? "대상" : "제외"} ${esc(r.note)}</span> `,
      )
      .join("");
}
bind("btnCalendar", async () => {
  if (
    !confirm(`${$("cFrom").value} ~ ${$("cTo").value} 기간 전체에 적용할까요?`)
  )
    return;
  await rpc("nfc_calendar", {
    p_from: $("cFrom").value,
    p_to: $("cTo").value,
    p_grade: Number($("cGrade").value),
    p_school: $("cSchool").value === "true",
    p_note: $("cNote").value,
  });
  await Promise.all([loadCalendar(), loadToday()]);
  toast("출석 대상일을 저장했습니다");
});
// ---------- 설정 ----------
function nfcUrl() {
  return new URL("index.html", location.href).href;
}
async function loadSettings() {
  $("nfcUrl").value = nfcUrl();
  const { data, error } = await sb
    .from("settings")
    .select("*")
    .eq("id", 1)
    .single();
  if (error) {
    toast("설정을 불러오지 못했어요");
    return;
  }
  $("sOpen").value = data.open_time.slice(0, 5);
  $("sDeadline").value = data.deadline.slice(0, 5);
  $("sClose").value = data.close_time.slice(0, 5);
  $("sDeparture").value = data.departure_time?.slice(0,5) || "";
  schoolName = data.school_name || "";
  $("sSchool").value = schoolName;
  $("sSelf").checked = data.allow_self_signup;
  $("sSignupCode").value = data.signup_code ?? "";
  $("sGeo").checked = data.geo_required;
  $("sLat").value = data.school_lat ?? "";
  $("sLng").value = data.school_lng ?? "";
  $("sRadius").value = data.radius_m;
  loadSyncStatus();
  const { data: t } = await sb.from("teachers").select("email");
  $("teacherList").textContent =
    "학교 관리자: " + (t || []).map((x) => x.email).join(", ");
  await NFCClassAccess.loadAssignments();
}
$("btnSaveSettings").onclick = async () => {
  const lat = parseFloat($("sLat").value),
    lng = parseFloat($("sLng").value);
  if ($("sGeo").checked && (isNaN(lat) || isNaN(lng))) {
    toast("위치 확인을 켜려면 학교 위도·경도가 필요해요");
    return;
  }
  const signupCode = $("sSignupCode").value.trim();
  if ($("sSelf").checked && signupCode.length < 4) {
    toast("추가 등록을 열려면 4자 이상의 추가 등록 코드가 필요해요");
    return;
  }
  if (
    !(
      $("sOpen").value < $("sDeadline").value &&
      $("sDeadline").value < $("sClose").value
    )
  ) {
    toast("등교 접수 시작 < 정상 등교 기준 < 등교 접수 종료 순서인지 확인해 주세요");
    return;
  }
  const { error } = await sb
    .from("settings")
    .update({
      open_time: $("sOpen").value,
      deadline: $("sDeadline").value,
      close_time: $("sClose").value,
      departure_time: $("sDeparture").value || null,
      school_name: $("sSchool").value.trim(),
      allow_self_signup: $("sSelf").checked,
      signup_code: signupCode || null,
      geo_required: $("sGeo").checked,
      school_lat: isNaN(lat) ? null : lat,
      school_lng: isNaN(lng) ? null : lng,
      radius_m: parseInt($("sRadius").value) || 300,
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1);
  if (!error) {schoolName = $("sSchool").value.trim();await loadDashboardTiming();}
  toast(error ? attendanceNotice(error) : "설정을 저장했어요");
};
$("btnGenSignup").onclick = () => {
  $("sSignupCode").value = newCode();
  toast("코드를 만들었어요. 설정 저장을 눌러 주세요");
};
$("btnHere").onclick = () => {
  if (!navigator.geolocation) {
    toast("이 기기는 위치를 지원하지 않아요");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (p) => {
      $("sLat").value = p.coords.latitude.toFixed(6);
      $("sLng").value = p.coords.longitude.toFixed(6);
      toast(
        `현재 위치를 넣었어요 (오차 약 ${Math.round(p.coords.accuracy)}m). 저장을 눌러 주세요`,
      );
    },
    () => toast("위치 권한을 허용해 주세요"),
    { enableHighAccuracy: true, timeout: 10000 },
  );
};
$("btnCopyUrl").onclick = () => {
  navigator.clipboard
    .writeText($("nfcUrl").value)
    .then(() => toast("복사했어요"));
};
$("btnWriteNfc").onclick = async () => {
  if (!("NDEFReader" in window)) {
    toast(
      "이 브라우저는 NFC 쓰기를 지원하지 않아요. NFC Tools 앱을 이용해 주세요",
    );
    return;
  }
  try {
    toast("빈 스티커를 휴대폰 뒷면에 대 주세요");
    await new NDEFReader().write({
      records: [{ recordType: "url", data: nfcUrl() }],
    });
    toast("스티커에 기록했어요! 다음 스티커는 버튼을 다시 누르세요");
  } catch (e) {
    toast("스티커에 기록하지 못했습니다. NFC 권한과 스티커 위치를 확인하세요.");
  }
};
const fmtDT = (v) =>
  v
    ? new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(v))
    : "없음";
async function loadSyncStatus() {
  const { data } = await sb.rpc("sync_status");
  $("syncStatus").innerHTML = !data
    ? ""
    : data.connected
      ? `연결 코드 있음 (${fmtDT(data.created_at)} 발급) · 마지막 가져오기 ${fmtDT(data.last_pull_at)} · 마지막 명단 보내기 ${fmtDT(data.last_push_at)}`
      : "아직 연결 코드가 없어요.";
}
$("btnSyncSecret").onclick = async () => {
  const { data: st } = await sb.rpc("sync_status");
  if (
    st?.connected &&
    !confirm(
      "새 코드를 만들면 지금 시트에 넣어 둔 코드는 더 이상 동작하지 않아요. 계속할까요?",
    )
  )
    return;
  const { data, error } = await sb.rpc("create_sync_secret");
  if (error || !data?.ok) {
    toast("코드를 만들지 못했어요");
    return;
  }
  $("syncSecret").value = data.secret;
  $("syncSecretBox").classList.remove("hidden");
  loadSyncStatus();
};
$("btnCopySecret").onclick = () => {
  navigator.clipboard
    .writeText($("syncSecret").value)
    .then(() => toast("복사했어요"));
};
$("btnAddTeacher").onclick = () => run($("btnAddTeacher"), NFCClassAccess.assign);
