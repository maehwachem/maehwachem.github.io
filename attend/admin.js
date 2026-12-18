"use strict";
const CFG = window.ATTEND_CONFIG;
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
function displayError(message) {
  const text = String(message || "");
  if (!text || /@|https?:\/\/|sb_(?:publishable|secret)_|eyJ[\w-]+\.|bearer\s|[A-Za-z0-9_-]{32,}/i.test(text))
    return "요청을 처리하지 못했습니다. 연결과 입력을 확인하세요.";
  return text.slice(0,360);
}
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
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw new Error(displayError(error.message));
  if (data?.ok === false) throw new Error(displayError(data.message || data.error));
  return data;
}
async function run(button, fn) {
  if (button) button.disabled = true;
  try {
    return await fn();
  } catch (e) {
    toast(displayError(e.message));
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
  showRosterMode();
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
  $("lPw").value = "";
  $("lEmail").value = "";
  await enterApp();
});
$("lPw").onkeydown = (e) => {
  if (e.key === "Enter") $("btnLogin").click();
};
bind("btnLogout", async () => {
  clearActivation();
  await sb.auth.signOut();
  location.reload();
});
sb.auth.getSession().then(({ data }) => {
  if (data.session) run(null, enterApp);
});
async function activateTab(tab) {
  document.querySelectorAll("#nav button").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
  ["today","sessions","roster","calendar","settings"].forEach(t=>$("tab-"+t).classList.toggle("hidden",t!==tab));
  if(tab!=="settings") {clearActivation();$("tEmail").value="";}
  if(tab!=="roster")invalidatePreview();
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
  const epoch=++rosterEpoch, year=rosterYear();
  const rows=await rpc("nfc_roster", {p_year:year});
  if(epoch!==rosterEpoch||year!==rosterYear())return;
  students=rows;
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
    $("editError").textContent = displayError(e.message);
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
bind("btnRosterRefresh", async()=>{clearCohort();await loadStudents();});
function previewText(c) {
  const a = c.after,
    b = c.before;
  if (c.type === "promote") return c.previous_number+" → "+a.student_id+" · "+a.name+" · 진급";
  if (c.type === "missing")
    return `${b.student_id} ${b.name}: 이번 입력에 없음 · 기존 명단 유지`;
  if (c.type === "new")
    return `${a.student_id} ${a.name}: 신규 · ${STATE[a.state]} (${a.starts_on} ~ ${a.ends_on})`;
  return `${b.student_id} ${b.name} → ${a.student_id} ${a.name} · ${STATE[b.state]} → ${STATE[a.state]} · 기간 ${b.starts_on}~${b.ends_on} → ${a.starts_on}~${a.ends_on}`;
}
let planEpoch=0, cohortEpoch=0, rosterEpoch=0, historyEpoch=0, cohort=null, committing=false;
const rosterYear=()=>Number($("rYear").value);
const rosterScope=()=>$("priorScope").value.trim();
const rosterMode=()=>$("rMode").value;
const roleLabel={register:"신규 · 전입",promote:"재학생 진급",edit:"기존 명단 정정"};
function invalidatePreview(){
  ++planEpoch;
  preview=null;
  $("previewBox").replaceChildren();
  $("previewBox").classList.add("hidden");
  $("btnApplyRoster").classList.add("hidden");
  $("importMsg").textContent="";
}
function clearCohort(){
  ++cohortEpoch;
  cohort=null;
  $("cohortRows").replaceChildren();
  $("cohortSummary").replaceChildren();
  invalidatePreview();
}
function showRosterMode(){
  const mode=rosterMode(),year=rosterYear();
  clearCohort();
  $("promotionPanel").classList.toggle("hidden",mode!=="promote");
  $("intakePanel").classList.toggle("hidden",mode!=="register");
  $("editPanel").classList.toggle("hidden",mode!=="edit");
  $("btnImport").classList.toggle("hidden",mode==="edit");
  $("promotionTitle").textContent=year>=2021?(year-1)+" → "+year+"학년도 진급 준비":"전년도 명단에서 진급 준비";
}
function invalidateRosterYear(){
  ++rosterEpoch;++historyEpoch;
  students=[];renderRoster();
  $("rNewConfirm").value="";$("rPaste").value="";$("rStart").value="";
  showRosterMode();
}
$("rYear").oninput=invalidateRosterYear;
$("rYear").onchange=()=>run($("btnRosterRefresh"),loadStudents);
$("rMode").onchange=()=>{ $("rNewConfirm").value="";showRosterMode(); };
$("priorScope").oninput=clearCohort;
$("rStart").oninput=invalidatePreview;
$("rNewConfirm").oninput=invalidatePreview;
$("rPaste").oninput=()=>{ $("rNewConfirm").value="";invalidatePreview(); };
$("cohortRows").oninput=invalidatePreview;
function rosterSignature(){
  const fields=[...$("cohortRows").querySelectorAll("input")].map(t=>t.value);
  return JSON.stringify([rosterYear(),rosterMode(),rosterScope(),cohortEpoch,
    $("rPaste").value,$("rStart").value,$("rNewConfirm").value,fields]);
}
function rosterStats(items){
  return '<div class="roster-stats">'+items.map(([label,n,warn])=>
    '<span class="'+(warn&&n?'pending':'')+'">'+esc(label)+' <b>'+Number(n)+'명</b></span>').join("")+'</div>';
}
bind("loadCohort",async()=>{
  clearCohort();
  const epoch=cohortEpoch,year=rosterYear(),scope=rosterScope();
  if (!/^([1-9]([0-9]{2})?|[*])$/.test(scope)) throw new Error("전년도 학급, 학년 또는 *를 입력하세요.");
  const result=await rpc("nfc_promotion_candidates",{p_year:year,p_scope:scope});
  if (epoch!==cohortEpoch||rosterMode()!=="promote"||year!==rosterYear()||scope!==rosterScope()) return;
  if(result.school_year!==year||result.scope!==scope||!Array.isArray(result.rows))throw new Error("다시 불러오세요.");
  const active=result.rows.filter(x=>x.old_state==="active");
  const todo=active.filter(x=>!x.target_id);
  cohort={rows:todo,scope,year};
  $("cohortSummary").innerHTML=rosterStats([["전년도 재적",active.length],["연결됨",active.length-todo.length],
    ["진급 미처리",todo.length,true],["전출·졸업 등 별도 확인",result.rows.length-active.length,true]])+
    '<p class="sub">'+(result.rows.length===0?"해당 범위에 전년도 학생이 없습니다.":todo.length?
    "새 학번은 빠짐없이 입력하세요. 동명이인은 별도 대조표에서 이전 학번을 확인해 직접 입력하세요.":"미처리 재학생이 없습니다. 다른 범위와 별도 확인 학생도 살펴보세요.")+'</p>'+
    (result.rows.length===active.length?"":'<details><summary>별도 확인 명단</summary>'+
      result.rows.filter(x=>x.old_state!=="active").map(x=>'<p>'+esc(x.old_id+" · "+x.full_name+" · "+STATE[x.old_state])+'</p>').join("")+'</details>');
  $("cohortRows").innerHTML=todo.map((r,i)=>
    '<div class="promote-line"><b>'+esc(r.old_id+" · "+r.full_name)+'</b>'+
    '<label>새 학번<input inputmode="numeric" autocomplete="off" maxlength="5" aria-label="'+esc(r.old_id)+' 새 학번" id="promote'+i+'"></label>'+
    (r.duplicate_name?'<label class="verify">동명이인 · 이전 학번 확인<input inputmode="numeric" autocomplete="off" maxlength="5" id="verify'+i+'"></label>':"")+'</div>').join("");
});
function promotionInput(){
  if(!cohort||cohort.year!==rosterYear()||cohort.scope!==rosterScope()||!cohort.rows.length)
    throw new Error("전년도 범위와 진급할 학생을 확인하고 명단을 먼저 불러오세요.");
  const rows=[],missing=[],ids=new Set();
  cohort.rows.forEach((r,i)=>{
    const id=$("promote"+i).value.trim(), verify=$("verify"+i)?.value.trim()||"";
    if(!/^[1-9][0-9]{4}$/.test(id)||Number(id[0])!==Number(r.old_id[0])+1||
       ids.has(id)||(r.duplicate_name&&verify!==r.old_id))missing.push(i+1);
    ids.add(id);
    rows.push({student_id:id,name:r.full_name,student_uid:r.uid,previous_id:r.old_id,
      confirmed_previous_id:verify,starts_on:cohort.year+"-03-01",state:"active"});
  });
  if(missing.length)throw new Error("미확정 "+missing.length+"명 · "+missing.slice(0,10).join(", ")+"번째 입력의 새 학번·중복·동명이인을 확인하세요.");
  return rows;
}
async function makePreview(rows,single=false){
  invalidatePreview();
  const epoch=planEpoch, year=rosterYear(),mode=single?"edit":rosterMode();
  const scope=mode==="promote"?rosterScope():"";
  const signature=rosterSignature();
  if(!Number.isInteger(year)||year<2020||year>2100)throw new Error("대상 학년도를 확인하세요.");
  const options={mode,scope};
  if(mode==="register")options.new_confirmation=$("rNewConfirm").value.trim();
  const result=await rpc("nfc_roster_preview",{
    p_year:year,p_rows:rows.map(r=>({...r,school_year:year})),p_options:options
  });
  if(epoch!==planEpoch||signature!==rosterSignature())return false;
  const expected=result.contract;
  if(!result.preview_id||result.school_year!==year||!expected||expected.year!==year||expected.mode!==mode||
     expected.scope!==scope||expected.count!==rows.length||!expected.digest)throw new Error("작업 범위와 서버 버전을 확인하세요.");
  const count=type=>result.changes.filter(c=>c.type===type).length;
  const stats=[["신규",count("new")],["진급",count("promote")],["변경",count("change")],
    ["입력 밖 유지",count("missing")]];
  if(mode==="promote")stats.push(["적용 후 전교 미처리 예상",result.remaining_after,true]);
  const title=year+"학년도 · "+roleLabel[mode]+(scope?" · 전년도 범위 "+scope:"")+" · "+rows.length+"명";
  $("previewBox").innerHTML="<h3>"+esc(title)+"</h3>"+rosterStats(stats)+
    '<p class="sub">30분 내에 적용하세요. 입력 밖 유지는 대상 학년도 기존 학생만 셉니다.</p>'+
    (result.warnings||[]).map(w=>'<p class="notice">'+esc(w)+'</p>').join("")+
    '<details open><summary>변경 내역</summary>'+
    result.changes.filter(c=>c.type!=="missing").map(c=>'<p>'+esc(previewText(c))+'</p>').join("")+'</details>';
  preview={id:result.preview_id,expected,epoch,signature,title};
  $("previewBox").classList.remove("hidden");
  $("btnApplyRoster").classList.remove("hidden");
  return true;
}
bind("btnImport",async()=>{
  invalidatePreview();
  try{
    if(rosterMode()==="promote")return await makePreview(promotionInput());
    if(rosterMode()!=="register")throw new Error("작업을 선택하세요.");
    const start=$("rStart").value;
    if(!start)throw new Error("첫 출석 대상일을 입력하세요.");
    const lines=$("rPaste").value.trim().split(/\r?\n/).filter(l=>l.trim());
    if(!lines.length)throw new Error("명단을 입력하세요.");
    const rows=lines.map((line,i)=>{
      const values=line.trim().split(/[\t,]+|\s+/);
      if(values.length<2||!/^\d{3,10}$/.test(values[0]))throw new Error((i+1)+"행 학번과 이름을 확인하세요.");
      return {student_id:values[0],name:values.slice(1).join(" ").normalize("NFC"),starts_on:start};
    });
    await makePreview(rows);
  }catch(e){$("importMsg").textContent=displayError(e.message);throw e;}
});
bind("btnApplyRoster",async()=>{
  const current=preview;
  if(committing||!current)return;
  const fresh=()=>current===preview&&current.epoch===planEpoch&&current.signature===rosterSignature();
  if(!fresh()){invalidatePreview();throw new Error("입력이 바뀌었습니다. 다시 미리보기하세요.");}
  if(!confirm(current.title+"\n위 명단을 적용할까요?")||!fresh())return;
  committing=true;
  const controls=[...$("tab-roster").querySelectorAll("input,select,textarea,button")].filter(x=>!x.disabled);
  controls.forEach(x=>x.disabled=true);
  try{
    const saved=await rpc("nfc_roster_apply",{p_preview:current.id,p_expected:current.expected});
    if(saved.count!==current.expected.count||!fresh())throw new Error("저장 후 대조가 필요합니다.");
    if(current.expected.mode==="register"){$("rPaste").value="";$("rNewConfirm").value="";}
    clearCohort();
    await loadStudents();
    $("importMsg").textContent=current.title+" 적용 완료 · 변경 이력과 출석 대상 인원을 대조하세요."+
      (current.expected.mode==="promote"?" 전년도 범위 *로 미처리 학생을 다시 확인하세요.":"");
    await loadToday();
  }catch(e){
    invalidatePreview();
    $("importMsg").textContent="저장 상태를 확인하세요. 반복 적용 전에 명단과 변경 이력을 먼저 대조하세요.";
    throw e;
  }finally{committing=false;controls.forEach(x=>x.disabled=false);}
});
bind("btnRosterHistory",async()=>{
  const year=rosterYear(),epoch=++historyEpoch;
  const number=prompt("변경 이력에서 찾을 학번을 입력하세요. 비우면 최근 100건을 표시합니다.","");
  if(number===null)return;
  const rows=await rpc("nfc_roster_history",{p_year:year,p_number:number.trim()});
  if(year!==rosterYear()||epoch!==historyEpoch)return;
  openEditor(year+"학년도 변경 이력",rows.map(x=>{
    const old=x.old_id?[x.old_id,STATE[x.old_state],x.old_start+" ~ "+x.old_end].join(" · "):"해당 학년도 첫 등록";
    const next=[x.new_id,STATE[x.new_state],x.new_start+" ~ "+x.new_end].join(" · ");
    return '<div class="history"><b>'+esc(fmtDT(x.created_at)+" · "+(x.source==="web"?"교사 웹":"시트")+" · "+(x.batch||"이전 작업"))+
      '</b><p>'+esc(old+" → "+next+" · 버전 "+x.revision)+'</p></div>';
  }).join("")||"<p>최근 변경 내역이 없습니다.</p>",null);
});
$("rosterBody").onclick = (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const s = students.find((x) => x.student_uid === b.dataset.uid);
  if (!s) return;
  if (s.school_year!==rosterYear()){invalidateRosterYear();return toast("해당 학년도 명단을 다시 불러오세요.");}
  invalidatePreview();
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
        if (s.school_year!==rosterYear()) throw new Error("학년도가 바뀌었습니다.");
        const ready=await makePreview([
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
        if(ready)toast("미리보기를 확인한 뒤 적용하세요");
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
      "", // Leave column C empty for sheet compatibility.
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
  $("teacherList").textContent = "학교 관리자 전용 · 이메일은 목록에 표시하지 않습니다.";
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
  toast(error ? "저장 실패: " + displayError(error.message) : "설정을 저장했어요");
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
    toast("기록 실패: " + displayError(e.message));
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
// Never put the activation payload in the DOM, URLs or local storage.
let activation = null, clearActivationTimer, linkRequest = 0;
function clearActivation() {
  activation = null;
  clearTimeout(clearActivationTimer);
  $("syncSecretBox").classList.add("hidden");
  $("syncInstructions").textContent = "";
}
async function loadSyncStatus() {
  const request = ++linkRequest;
  const box = $("syncStatus");
  try {
    const list = await rpc("nfc_sheet_links_list");
    if (request !== linkRequest) return;
    box.replaceChildren();
    if (!list.length) box.textContent = "활성 연결이 없습니다.";
    for (const item of list) {
      const row = document.createElement("div"), button = document.createElement("button");
      const label = item.school_year + "학년도 · " + item.id.slice(0, 8);
      row.className = "row";
      row.textContent = label + " · " + (item.claimed_at ? "연결 완료 " : "사용 대기 ") +
        fmtDT(item.claimed_at || item.issued_at);
      button.className = "btn";
      button.textContent = "해제";
      button.setAttribute("aria-label", label + " 연결 해제");
      button.onclick = () => run(button, async () => {
        if (!confirm(label + " 연결만 해제할까요? 해당 연결의 미리보기는 더 이상 적용할 수 없습니다.")) return;
        await rpc("nfc_sheet_revoke", {p_link:item.id});
        if (activation?.id === item.id) clearActivation();
        await loadSyncStatus();
      });
      row.append(button);
      box.append(row);
    }
  } catch (_) {
    if (request === linkRequest) box.textContent = "연결 목록을 불러오지 못했습니다. 서버 버전과 관리자 권한을 확인하세요.";
  }
}
$("syncYear").value = String(yearOf(seoulDate()));
$("syncYear").oninput = clearActivation;
bind("btnRefreshLinks", loadSyncStatus);
bind("btnSyncSecret", async () => {
  const year = Number($("syncYear").value);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new Error("학년도를 확인하세요.");
  if (!confirm(year + "학년도 전교 명단 편집과 출석 조회용 연결을 발급할까요?")) return;
  clearActivation();
  const item = await rpc("nfc_sheet_issue", {p_year:year});
  if (item.school_year !== year || !item.ticket || !item.id) throw new Error("연결 발급 정보를 확인하세요.");
  activation = {id:item.id, payload:JSON.stringify({
    version:3, year, ticket:item.ticket, url:CFG.SUPABASE_URL.replace(/\/$/,""), key:CFG.SUPABASE_KEY,
  })};
  $("syncInstructions").textContent = year + "학년도 · 연결 " + item.id.slice(0,8);
  $("syncSecretBox").classList.remove("hidden");
  clearActivationTimer = setTimeout(clearActivation, 600000);
  await loadSyncStatus();
});
bind("btnCopySecret", async () => {
  if (!activation) throw new Error("코드를 다시 발급하세요.");
  try {
    await navigator.clipboard.writeText(activation.payload);
  } catch (_) {
    throw new Error("복사 권한과 보안 연결을 확인한 후 다시 시도하세요.");
  }
  clearActivation();
  toast("복사했습니다. 지정한 계정의 시트에 붙여넣으세요.");
});
$("btnClearSecret").onclick = clearActivation;
window.addEventListener("pagehide", clearActivation);
$("btnAddTeacher").onclick = () => run($("btnAddTeacher"), NFCClassAccess.assign);
