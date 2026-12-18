/** NFC 출석 v3.1 — 이 파일을 기존 출석 시트의 Apps Script에 설치하세요.
 * 명단 원본: 명단 탭. 출석/이동 원본: 서버. 유료 API/자동 예약을 만들지 않습니다.
 * 연결 코드는 사용자 속성에 저장합니다. 시트를 학생에게 공유하지 마세요.
 */
const NFC = {
  originDigest: "/WdEgCkPVWMcQmcJl7/rkIahYLIBiLrhoHophaHZPfQ=",
  roster: [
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
  states: {
    active: "재적",
    pending: "승인 대기",
    inactive: "비활성",
    transferred: "전출",
    graduated: "졸업",
  },
  status: {
    present: "출석",
    late: "지각",
    excused: "인정",
    absent: "결석 확정",
    unconfirmed: "미확인",
  },
  move: { out: "외출", return: "복귀", early: "조퇴", home: "하교", void: "직전 이동 취소" },
};
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("NFC 출석")
    .addItem("처음 준비 · 연결 설정", "nfcSetup")
    .addItem("이 계정의 연결 확인", "nfcCheckAccount")
    .addSeparator()
    .addItem("진급 준비표 만들기", "nfcBuildPromotionDraft")
    .addItem("1. 재학생 진급 미리보기", "nfcPreviewPromotion")
    .addItem("1. 신규·기존 명단 미리보기", "nfcPreview")
    .addItem("2. 미리본 명단 적용", "nfcApply")
    .addItem("서버 명단 확인용 사본 받기", "nfcServerRoster")
    .addSeparator()
    .addItem("기간별 출석·이동 가져오기", "nfcPull")
    .addItem("기간별 수업 출석 가져오기", "nfcPullSessions")
    .addToUi();
}
function nfcProps_() {
  return PropertiesService.getUserProperties();
}
function nfcUi_() {
  SpreadsheetApp.flush();
  return SpreadsheetApp.getUi();
}
function nfcReacquire_() {
  if (!LockService.getDocumentLock().tryLock(1000))
    throw new Error("다른 동기화가 진행 중입니다. 다시 실행하세요.");
}
function nfcToday_() {
  return Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd");
}
function nfcYear_(d) {
  return Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < 3 ? 1 : 0);
}
function nfcPrompt_(title, message, initial) {
  const r = nfcUi_().prompt(
    title,
    message + (initial ? "\n예: " + initial : ""),
    nfcUi_().ButtonSet.OK_CANCEL,
  );
  nfcReacquire_();
  return r.getSelectedButton() === nfcUi_().Button.OK
    ? r.getResponseText().trim()
    : null;
}
function nfcDisplayError_(message) {
  const text = String(message || "");
  if (!text || /@|https?:\/\/|sb_(?:publishable|secret)_|eyJ[\w-]+\.|bearer\s|[A-Za-z0-9_-]{32,}/i.test(text))
    return "요청을 처리하지 못했습니다. 연결과 입력을 확인하세요.";
  return text.slice(0,360);
}
function nfcRun_(fn) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) {
    nfcUi_().alert(
      "다른 동기화 작업이 진행 중입니다. 잠시 후 다시 실행하세요.",
    );
    return;
  }
  try {
    fn();
  } catch (e) {
    nfcUi_().alert("처리하지 못했습니다\n" + nfcDisplayError_(e.message));
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}
function nfcClearPreview_() {
  const props = nfcProps_();
  ["NFC_PREVIEW", "NFC_HASH", "NFC_PLAN", "NFC_DISPLAY", "NFC_SUMMARY"]
    .forEach(k => props.deleteProperty(k));
}
function nfcDigest_(value) {
  return Utilities.base64Encode(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, JSON.stringify(value), Utilities.Charset.UTF_8,
  ));
}
function nfcEndpoint_(cfg) {
  // Pin the public project's origin, never a credential. Reject redirects and
  // untrusted setup URLs before sending the ticket or any spreadsheet data.
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(cfg.url) ||
      nfcDigest_(cfg.url) !== NFC.originDigest ||
      !/^sb_publishable_[a-zA-Z0-9_-]{12,}$/.test(cfg.key))
    throw new Error("공식 교사 화면에서 발급한 연결 코드를 사용하세요.");
}
function nfcSend_(cfg, name, args) {
  nfcEndpoint_(cfg);
  let response, data;
  try {
    response = UrlFetchApp.fetch(cfg.url + "/rest/v1/rpc/" + name, {
      method: "post", contentType: "application/json", headers: { apikey: cfg.key },
      payload: JSON.stringify(args), muteHttpExceptions: true, followRedirects: false,
    });
    data = JSON.parse(response.getContentText());
  } catch (_) {
    throw new Error("서버 응답을 확인할 수 없습니다. 적용 요청을 보냈다면 먼저 서버 명단 사본과 대조하세요.");
  }
  if (!data || response.getResponseCode() >= 300 || data.ok === false) {
    // Do not relay a raw database error, HTML or request payload.
    const message = String((data && data.message) || "");
    if (data && ["P0001", "42501"].includes(data.code) && /^[가-힣]/.test(message))
      throw new Error(message.slice(0, 260));
    throw new Error("서버에서 요청을 처리하지 못했습니다. 연결, 학년도와 서버 버전을 확인하세요.");
  }
  return data;
}
function nfcRpc_(name, args) {
  const p = nfcProps_();
  const secret = p.getProperty("NFC_V3_TOKEN");
  if (!secret) throw new Error("이 계정에서 처음 준비 · 연결 설정을 먼저 실행하세요.");
  const cfg = { url: p.getProperty("NFC_URL"), key: p.getProperty("NFC_PUBLIC") };
  return nfcSend_(cfg, name, Object.assign({}, args, { p_secret: secret }));
}
function nfcCheckAccount() {
  nfcRun_(() => {
    const p = nfcProps_(), year = Number(p.getProperty("NFC_YEAR"));
    const d = nfcRpc_("nfc_sheet_check", {p_year: year});
    if (d.link !== p.getProperty("NFC_LINK") || d.school_year !== year ||
        !Number.isInteger(d.count) || d.count < 0) throw new Error("연결 정보를 다시 확인하세요.");
    nfcUi_().alert(year + "학년도 · 연결 " + d.link.slice(0, 8) +
      " · 명단 " + d.count + "명\n이 계정에 저장된 연결의 권한을 확인했습니다.");
  });
}
function nfcSheet_(name, headers) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  const keepHelpers = name === "명단" && sh && sh.getLastRow() > 0;
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getMaxColumns() < headers.length)
    sh.insertColumnsAfter(
      sh.getMaxColumns(),
      headers.length - sh.getMaxColumns(),
    );
  const heading = (col, cells) => sh.getRange(1, col, 1, cells.length)
    .setValues([cells]).setBackground("#edf1ff").setFontColor("#000000").setFontWeight("bold");
  if (keepHelpers) {
    heading(1, headers.slice(0,2));
    heading(7, headers.slice(6));
  } else heading(1, headers);
  sh.setFrozenRows(1);
  return sh;
}
function nfcSetup() {
  const html = HtmlService.createHtmlOutput(`<!doctype html><html lang="ko">
    <meta charset="utf-8"><style>
    body{font:15px/1.6 sans-serif;color:#21324a}input,button{font:inherit;padding:8px}
    input{width:97%;box-sizing:border-box}button{background:#164888;color:white;border:0;border-radius:5px}
    </style><form id="form">
    <label for="code">교사 화면에서 발급한 일회용 연결 코드를 붙여넣으세요.</label>
    <input id="code" type="password" autocomplete="off" required>
    <p>학년도는 발급 시 선택합니다. 기존 연결은 교사 화면에서 별도로 해제할 수 있습니다.</p>
    <button id="send">이 계정에 연결</button> <span id="result" role="status"></span>
    </form><script>
    const box=document.getElementById("code"), msg=document.getElementById("result"),
      btn=document.getElementById("send");
    document.getElementById("form").onsubmit=function(e){
      e.preventDefault(); const code=box.value; box.value=""; btn.disabled=true; msg.textContent="확인 중…";
      google.script.run.withSuccessHandler(function(text){
        msg.textContent=text; box.disabled=true; btn.hidden=true;
      }).withFailureHandler(function(e){
        msg.textContent=e.message || "연결을 확인하세요."; btn.disabled=false;
      }).nfcPair(code);
    };
    </script></html>`).setWidth(470).setHeight(265);
  nfcUi_().showModalDialog(html, "NFC 출석 · 학년도별 연결");
}
function nfcPair(text) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) throw new Error("다른 동기화가 진행 중입니다.");
  try {
    let cfg;
    try { cfg = JSON.parse(String(text).trim()); } catch (_) {}
    if (!cfg || cfg.version !== 3 || !/^[a-f0-9]{64}$/.test(cfg.ticket) ||
        !Number.isInteger(cfg.year) || cfg.year < 2020 || cfg.year > 2100)
      throw new Error("교사 설정에서 새 일회용 코드를 복사하세요.");
    nfcEndpoint_(cfg);
    const ss = SpreadsheetApp.getActive();
    const sh = ss.getSheetByName("명단");
    if (sh) nfcHeaders_(sh, true);
    const data = nfcSend_(cfg, "nfc_sheet_claim", {p_ticket: cfg.ticket});
    if (!data.ok || data.school_year !== cfg.year || !nfcUuid_(data.link) ||
        !/^[a-f0-9]{64}$/.test(data.credential))
      throw new Error("발급 정보가 일치하지 않습니다. 교사 화면에서 해당 연결을 해제하세요.");
    const props = nfcProps_();
    nfcClearPreview_();
    props.setProperties({NFC_URL:cfg.url, NFC_PUBLIC:cfg.key, NFC_V3_TOKEN:data.credential,
      NFC_LINK:data.link, NFC_YEAR:String(data.school_year)});
    props.deleteProperty("NFC_SECRET");
    ss.setSpreadsheetTimeZone("Asia/Seoul");
    const roster = nfcSheet_("명단", NFC.roster);
    roster.getRange("A:A").setNumberFormat("@");
    roster.getRange("G:G").setNumberFormat("@");
    roster.getRange("J:K").setNumberFormat("yyyy-mm-dd");
    roster.getRange(2,9,roster.getMaxRows()-1,1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(Object.values(NFC.states), true)
        .setAllowInvalid(false).build());
    roster.setColumnWidths(1,12,125);
    roster.getRange("G1").setNote("진급생은 전년도 식별자를 유지합니다. 신규 학생은 비우세요.");
    roster.getRange("H1").setNote("모든 학생 행에 연결과 동일한 학년도를 입력하세요.");
    roster.getRange("K1").setNote("마지막 출석 대상일을 포함합니다. 전출·졸업 날짜를 확인하세요.");
    return data.school_year + "학년도 · 연결 " + data.link.slice(0,8) + " 완료. 창을 닫고 H열을 확인하세요.";
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}
function nfcHeaders_(sh, setup) {
  const h = sh.getRange(1,1,1,Math.min(12,sh.getMaxColumns())).getDisplayValues()[0];
  for (const i of [0,1,6,7,8,9,10,11]) {
    if (h[i] !== NFC.roster[i] && (!setup || h[i]))
      throw new Error("명단 A/B, G~L열의 머리글과 순서를 확인하세요.");
  }
}
function nfcUuid_(v) {
  return typeof v === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
}
function nfcDateCell_(x) {
  if (x instanceof Date) return Utilities.formatDate(x,"Asia/Seoul","yyyy-MM-dd");
  return String(x || "").trim();
}
function nfcValidDate_(d) {
  if (!/^\d{4}-\d\d-\d\d$/.test(d)) return false;
  const value = new Date(d+"T00:00:00Z");
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0,10) === d;
}
const NFC_PROMOTION_HEADERS = NFC.roster.map((h,i) =>
  ["새 학번","이름","전년도 학번","동명이인 이전 학번 확인","전년도 범위","대조 안내"][i] || h);

function nfcBuildPromotionDraft() {
  nfcRun_(()=>{
    nfcClearPreview_();
    const props=nfcProps_(), link=props.getProperty("NFC_LINK"), year=Number(props.getProperty("NFC_YEAR"));
    if (!link || year<2021 || year>2100) throw new Error("새 학년도로 먼저 연결하세요.");
    const scope=nfcPrompt_("진급 준비 · "+(year-1)+" → "+year,
      "명단 탭의 전년도 재적 학생을 가져옵니다. 전년도 학급(101), 학년(1) 또는 전체(*)를 입력하세요.","101");
    if (scope===null) return;
    if (!/^([1-9]([0-9]{2})?|[*])$/.test(scope)) throw new Error("전년도 범위를 확인하세요.");
    if (props.getProperty("NFC_LINK")!==link || Number(props.getProperty("NFC_YEAR"))!==year)
      throw new Error("연결이 바뀌었습니다. 다시 실행하세요.");
    const ss=SpreadsheetApp.getActive(), source=ss.getSheetByName("명단");
    if (ss.getSheetByName("진급 준비"))
      throw new Error("기존 ‘진급 준비’ 탭을 먼저 다른 이름으로 보관하세요. 덮어쓰지 않았습니다.");
    if (!source || source.getLastRow()<2 || source.getLastRow()>5001)
      throw new Error("명단 탭의 전년도 명단과 행 수를 확인하세요.");
    nfcHeaders_(source,false);
    const prev=source.getRange(2,1,source.getLastRow()-1,12).getValues(), names=new Map();
    const nameOf=r=>String(r[1]||"").trim().normalize("NFC");
    for (const r of prev) if (r[0] && Number(r[7])===year-1)
      names.set(nameOf(r),(names.get(nameOf(r))||0)+1);
    const rows=[];
    prev.forEach((r,i)=>{
      const id=String(r[0]||"").trim();
      if ((!id&&!r[1]&&!r[6]) || (scope!=="*"&&!id.startsWith(scope))) return;
      if (Number(r[7])!==year-1) throw new Error((i+2)+"행의 전년도 학년도를 확인하세요.");
      if (!["재적","active"].includes(String(r[8]))) return;
      if (!/^[1-9][0-9]{4}$/.test(id)||!nfcUuid_(r[6])||!nameOf(r))
        throw new Error((i+2)+"행의 학번과 이름, 식별자를 확인하세요.");
      rows.push(["",nameOf(r),id,"",scope,names.get(nameOf(r))>1?"동명이인 · D열 별도 확인":"",
        r[6],year,"재적",year+"-03-01","",""]);
    });
    if (!rows.length) throw new Error("선택한 범위에 전년도 재적 학생이 없습니다.");
    const sh=nfcWrite_("진급 준비",NFC_PROMOTION_HEADERS,rows);
    sh.setColumnWidth(4,200);sh.setColumnWidth(6,195);
    ss.setActiveSheet(sh);
    nfcUi_().alert(year+"학년도 진급 준비 "+rows.length+"명\nA열에 새 학번을 입력하세요. 동명이인은 별도 진급 대조표를 보고 D열에 이전 학번을 입력하세요. 원본은 유지했습니다.");
  });
}

function nfcInput_(mode="sync",afterWrite=false) {
  const promoting=mode==="promote";
  const sh = SpreadsheetApp.getActive().getSheetByName(promoting?"진급 준비":"명단");
  if (promoting && !sh) throw new Error("진급 준비표를 먼저 만드세요.");
  if (!sh) throw new Error("명단 탭이 없습니다. 연결 설정을 먼저 실행하세요.");
  if (promoting) {
    const headers=sh.getRange(1,1,1,12).getDisplayValues()[0];
    if (NFC_PROMOTION_HEADERS.some((h,i)=>headers[i]!==h))
      throw new Error("진급 준비표의 열 순서를 확인하세요.");
  } else nfcHeaders_(sh,false);
  const n = Math.max(0,sh.getLastRow()-1);
  if (n>5000) throw new Error("명단은 5,000행 이하로 관리하세요.");
  const props = nfcProps_(), year = Number(props.getProperty("NFC_YEAR"));
  const link = props.getProperty("NFC_LINK");
  if (!nfcUuid_(link) || !Number.isInteger(year) || year<2020 || year>2100)
    throw new Error("이 계정에서 연결 설정을 먼저 실행하세요.");
  const values = n ? sh.getRange(2,1,n,12).getValues() : [];
  let scope="";
  const rows=[], positions=[], errors=[], numbers=new Map(), ids=new Map();
  const from=year+"-03-01", until=(year+1)+"-03-01", today=nfcToday_();
  values.forEach((r,i)=>{
    const line=i+2;
    const id=String(r[0] ?? "").trim(), name=String(r[1] ?? "").trim().normalize("NFC");
    const uid=String(r[6] || "").trim().toLowerCase();
    if (!id && !name && !uid && !r[11]) return;
    const fail=message=>errors.push(line+"행 "+message);
    function unique(map,value,label) {
      if (!value) return;
      if (map.has(value)) fail(label+" 중복 ("+map.get(value)+"행과 동일)");
      else map.set(value,line);
    }
    if (!/^\d{3,10}$/.test(id)) fail("A열 학번은 숫자 3~10자리");
    if (Array.from(name).length<2 || Array.from(name).length>40) fail("B열 이름은 2~40자");
    if (uid && !nfcUuid_(uid)) fail("G열 식별자 형식 오류");
    unique(numbers,id,"학번"); unique(ids,uid,"식별자");
    if (String(r[7]).trim()!==String(year)) fail("H열에 연결 학년도 "+year+" 입력 필요");
    const stateText=String(r[8]||"").trim();
    const state=Object.keys(NFC.states).find(k=>NFC.states[k]===stateText || k===stateText)||"";
    if (stateText && !state) fail("I열 재적 상태 확인");
    const start=nfcDateCell_(r[9]), end=nfcDateCell_(r[10]);
    for (const [d,col] of [[start,"J"],[end,"K"]])
      if (d && (!nfcValidDate_(d)||d<from||d>=until)) fail(col+"열 날짜와 학년도 확인");
    if (start && end && start>end) fail("시작일이 종료일보다 늦음");
    if (!start && !uid && today>from) fail("학기 중 신규 등록은 J열 시작일 필수");
    if (["inactive","transferred","graduated"].includes(state) && !end)
      fail("K열 마지막 출석일 필수");
    const rev=String(r[11]??"").trim();
    if (rev && (!uid || !/^[1-9]\d{0,9}$/.test(rev) || Number(rev)>2147483647))
      fail("G열 식별자와 L열 버전 확인");
    const prior={};
    if (promoting) {
      const source=String(r[4]||"").trim();
      if (!scope) scope=source;
      if (!/^([1-9]([0-9]{2})?|[*])$/.test(source)||scope!==source) fail("E열의 전년도 범위 불일치");
      if (!uid || (rev && !afterWrite)) fail("진급 G열 식별자 필수, 진급 전 L열은 공란");
      prior.previous_id=String(r[2]||"").trim();
      prior.confirmed_previous_id=String(r[3]||"").trim();
      if (!/^\d{5}$/.test(prior.previous_id)) fail("C열 전년도 학번 확인");
      if (prior.confirmed_previous_id && prior.confirmed_previous_id!==prior.previous_id) fail("D열 이전 학번 불일치");
    }
    rows.push({...prior,student_id:id,name,student_uid:uid,school_year:year,state,
      starts_on:start,ends_on:end,revision:rev?Number(rev):null});
    positions.push(line);
  });
  if (errors.length) throw new Error("입력 오류 "+errors.length+"건\n"+errors.slice(0,20).join("\n")+
    (errors.length>20?"\n나머지 "+(errors.length-20)+"건은 수정 후 다시 확인하세요.":""));
  if (!rows.length) throw new Error("명단이 비어 있습니다. 서버 명단 사본을 확인하세요.");
  return {sh,year,link,rows,positions,mode,scope};
}
function nfcHash_(input) {
  return nfcDigest_([input.mode,input.scope,input.link,input.year,input.sh.getSheetId(),input.positions,input.rows]);
}
function nfcSafe_(v) {
  const s = String(v === null || v === undefined ? "" : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function nfcWrite_(name, headers, rows) {
  const existing = SpreadsheetApp.getActive().getSheetByName(name);
  if (existing && existing.getLastRow() > 0) {
    const old = existing
      .getRange(1, 1, 1, Math.min(headers.length, existing.getMaxColumns()))
      .getDisplayValues()[0];
    if (old.some((v, i) => v && v !== headers[i]))
      throw new Error(
        name +
          " 탭에 다른 자료가 있습니다. 사본으로 보관한 후 다시 실행하세요.",
      );
  }
  const sh = nfcSheet_(name, headers);
  if (sh.getMaxRows() < rows.length + 1)
    sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  if (sh.getLastRow() > 1)
    sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).clearContent();
  for (let i = 0; i < rows.length; i += 1000) {
    const batch = rows.slice(i, i + 1000).map((r) => r.map(nfcSafe_));
    sh.getRange(i + 2, 1, batch.length, headers.length)
      .setNumberFormat("@")
      .setValues(batch);
  }
  sh.setColumnWidths(1, headers.length, 115);
  return sh;
}
// Store a digest of the exact response approved for each row, in input order.
function nfcPlan_(input, rows) {
  if (!Array.isArray(rows) || rows.length!==input.rows.length)
    throw new Error("서버 응답 인원이 일치하지 않습니다.");
  const seen=new Set();
  const pairs=rows.map((r,i)=>{
    const s=input.rows[i];
    if (!r || r.student_id!==s.student_id || r.name!==s.name || r.school_year!==input.year ||
        !nfcUuid_(r.student_uid) || seen.has(r.student_uid) ||
        (s.student_uid && s.student_uid!==r.student_uid) ||
        !Object.prototype.hasOwnProperty.call(NFC.states,r.state) || (s.state && s.state!==r.state) ||
        !nfcValidDate_(r.starts_on) || !nfcValidDate_(r.ends_on) ||
        (s.starts_on && s.starts_on!==r.starts_on) || (s.ends_on && s.ends_on!==r.ends_on) ||
        r.starts_on<input.year+"-03-01" || r.ends_on>=(input.year+1)+"-03-01" ||
        r.ends_on<r.starts_on || !Number.isInteger(r.revision) || r.revision<1)
      throw new Error(input.positions[i]+"행의 학번·식별자·기간과 응답을 확인하세요.");
    seen.add(r.student_uid);
    return [r.student_id,r.name,r.student_uid,r.school_year,r.state,r.starts_on,r.ends_on,r.revision];
  });
  return nfcDigest_(pairs);
}
function nfcDisplayHash_() {
  const sh=SpreadsheetApp.getActive().getSheetByName("동기화 미리보기");
  const last = sh && sh.getLastRow();
  if (!sh || last<2 || last>25002)
    throw new Error("미리보기 표를 다시 만드세요.");
  const range=sh.getRange(1,1,last,11);
  if (range.getFormulas().some(row=>row.some(Boolean)))
    throw new Error("미리보기 표에서 수식을 발견했습니다. 다시 미리보기하세요.");
  return nfcDigest_([sh.getSheetId(),range.getDisplayValues()]);
}
function nfcPreview() { nfcMakePreview_("sync"); }
function nfcPreviewPromotion() { nfcMakePreview_("promote"); }
function nfcMakePreview_(mode) {
  nfcRun_(()=>{
    nfcClearPreview_();
    const input=nfcInput_(mode), hash=nfcHash_(input);
    const data=nfcRpc_("nfc_roster_preview",{p_year:input.year,p_rows:input.rows,p_options:{mode,scope:input.scope}});
    if (!nfcUuid_(data.preview_id) || data.school_year!==input.year || !Array.isArray(data.changes))
      throw new Error("미리보기 응답과 서버 버전을 확인하세요.");
    const contract=data.contract;
    if (!contract || contract.year!==input.year || contract.count!==input.rows.length ||
        contract.mode!==mode || contract.scope!==input.scope || !contract.digest)
      throw new Error("작업 범위와 서버 버전을 확인하세요.");
    const plan=nfcPlan_(input,data.rows);
    const labels={new:"신규 발급",promote:"진급",change:"변경",missing:"누락 · 유지"};
    const counts={new:0,promote:0,change:0,missing:0};
    let renumber=0;
    const list=data.changes.map(c=>{
      if (!Object.prototype.hasOwnProperty.call(labels,c.type)) throw new Error("변경 유형을 확인하세요.");
      counts[c.type]++;
      const a=c.after||{}, b=c.before||{};
      if (c.type==="change" && a.student_id!==b.student_id) renumber++;
      return [labels[c.type],b.student_id||c.previous_number||"",b.name||"",
        a.student_id||"",a.name||"",NFC.states[b.state]||"",NFC.states[a.state]||"",
        b.starts_on||"",b.ends_on||"",a.starts_on||"",a.ends_on||""];
    });
    const warnings=data.warnings||[];
    warnings.forEach(w=>list.push(["확인 필요","","","",w,"","","","","",""]));
    const purpose=mode==="promote"?(input.year-1)+" → "+input.year+" 진급 · 이전 범위 "+input.scope+
      " · 적용 후 전교 미처리 예상 "+data.remaining_after+"명":"신규·기존 명단";
    const summary=purpose+"\n"+input.year+"학년도 · 연결 "+input.link.slice(0,8)+" · 입력 "+input.rows.length+"명\n"+
      "신규 발급 "+counts.new+"명 · 진급 "+counts.promote+"명 · 변경 "+counts.change+
      "명 (학번 변경 "+renumber+"명) · 누락 유지 "+counts.missing+"명\n확인 필요 "+warnings.length+"건";
    const tag=nfcDigest_(data.preview_id).replace(/[^a-zA-Z0-9]/g,"").slice(0,12);
    list.unshift(["대상",String(input.year)+"학년도","연결",input.link.slice(0,8),"검토 번호",tag,
      "신규 "+counts.new,"진급 "+counts.promote,"변경 "+counts.change,"누락 "+counts.missing,"확인 "+warnings.length]);
    const headers=["처리","기존 학번","기존 이름","새 학번","새 이름","기존 상태","새 상태","기존 시작","기존 종료","새 시작","새 종료"];
    const sh=nfcWrite_("동기화 미리보기",headers,list);
    SpreadsheetApp.flush();
    const display=nfcDisplayHash_();
    const expected=[headers,...list].map(row=>row.map(String));
    if (display!==nfcDigest_([sh.getSheetId(),expected]) || nfcHash_(nfcInput_(mode))!==hash)
      throw new Error("명단 또는 미리보기 표가 바뀌었습니다. 다시 미리보기하세요.");
    nfcProps_().setProperties({NFC_PREVIEW:data.preview_id,NFC_HASH:hash,NFC_PLAN:plan,NFC_DISPLAY:display,
      NFC_SUMMARY:JSON.stringify({summary,renumber,tag,contract})});
    SpreadsheetApp.getActive().setActiveSheet(sh);
    nfcUi_().alert(summary+"\n검토 번호 "+tag+"\n"+warnings.slice(0,3).join("\n")+
      "\n표의 변경·경고를 확인하고 30분 안에 적용하세요. 누락은 삭제되지 않습니다.");
  });
}
function nfcCheckPreview_(id, hash, display, mode) {
  const props=nfcProps_(), input=nfcInput_(mode);
  if (props.getProperty("NFC_PREVIEW")!==id || nfcHash_(input)!==hash || nfcDisplayHash_()!==display)
    throw new Error("명단·연결·미리보기 표가 달라졌습니다. 다시 미리보기하세요.");
  return input;
}
function nfcWriteMetadata_(input,rows) {
  // Leave skipped rows, formulas and all A:F cells alone.
  const values=rows.map(r=>[r.student_uid,r.school_year,NFC.states[r.state],r.starts_on,r.ends_on,r.revision]);
  for (let i=0;i<rows.length;) {
    let j=i+1;
    while (j<rows.length && input.positions[j]===input.positions[j-1]+1) j++;
    input.sh.getRange(input.positions[i],7,j-i,6).setValues(values.slice(i,j));
    i=j;
  }
  SpreadsheetApp.flush();
  const after=nfcInput_(input.mode,true);
  if (after.scope!==input.scope || after.sh.getSheetId()!==input.sh.getSheetId() ||
      JSON.stringify(after.positions)!==JSON.stringify(input.positions) ||
      after.rows.some((s,i)=>{
        const r=rows[i];
        return !r || s.previous_id!==input.rows[i].previous_id || s.confirmed_previous_id!==input.rows[i].confirmed_previous_id || s.student_uid!==r.student_uid || s.student_id!==r.student_id || s.name!==r.name ||
          s.school_year!==r.school_year || s.state!==r.state || s.starts_on!==r.starts_on ||
          s.ends_on!==r.ends_on || s.revision!==r.revision;
      })) throw new Error("행 이동 또는 학생별 기록 불일치가 감지됐습니다.");
}
function nfcApply() {
  nfcRun_(()=>{
    const props=nfcProps_(), id=props.getProperty("NFC_PREVIEW");
    const hash=props.getProperty("NFC_HASH"), display=props.getProperty("NFC_DISPLAY");
    const plan=props.getProperty("NFC_PLAN"), saved=props.getProperty("NFC_SUMMARY");
    if (!id || !plan || !hash || !display || !saved) throw new Error("이 계정에서 먼저 미리보기하세요.");
    const {summary,renumber,tag,contract}=JSON.parse(saved);
    if (!contract) throw new Error("새 버전에서 다시 미리보기하세요.");
    const mode=contract.mode, input=nfcCheckPreview_(id,hash,display,mode);
    const prompt=summary+"\n검토 번호 "+tag+"\n누락 학생은 유지합니다. 표의 내용대로 적용할까요?";
    if (renumber) {
      const typed=nfcPrompt_("기존 학번 변경",prompt+"\n진급이라면 취소하세요. 같은 학년도 정정이면 학년도 네 자리를 입력하세요.");
      if (typed===null) return;
      if (typed!==String(input.year)) throw new Error("학년도가 일치하지 않아 취소했습니다.");
    } else {
      const ui=nfcUi_();
      if (ui.alert(prompt,ui.ButtonSet.YES_NO)!==ui.Button.YES) return;
      nfcReacquire_();
    }
    nfcCheckPreview_(id,hash,display,mode);
    const data=nfcRpc_("nfc_roster_apply",{p_preview:id,p_expected:contract});
    try {
      const latest=nfcCheckPreview_(id,hash,display,mode);
      if (data.count!==input.rows.length || nfcPlan_(input,data.rows)!==plan)
        throw new Error("미리보기와 응답이 일치하지 않습니다.");
      nfcWriteMetadata_(latest,data.rows);
    } catch (err) {
      throw new Error("서버 적용 후 시트 대조에 실패했습니다. 진급·재적용을 중단하고 "+
        input.year+"학년도 서버 명단 사본에서 학생별 학번·식별자를 대조하세요.\n"+err.message);
    } finally {
      nfcClearPreview_();
    }
    nfcUi_().alert(input.year+"학년도 "+data.count+"명의 학생별 기록 대조를 마쳤습니다."+
      (mode==="promote"?"\n교사 웹에서 전년도 미처리 인원을 확인하세요. 기존 명단 탭은 유지했습니다.":""));
  });
}
function nfcServerRoster() {
  nfcRun_(()=>{
    const year=Number(nfcProps_().getProperty("NFC_YEAR"));
    const data=nfcRpc_("nfc_sheet_roster",{p_year:year});
    if (data.school_year!==year || !Array.isArray(data.students) ||
        data.students.some(r=>r.school_year!==year || !nfcUuid_(r.student_uid)))
      throw new Error("서버 사본의 학년도가 일치하지 않습니다.");
    const sh=nfcWrite_("서버 명단",NFC.roster,data.students.map(r=>[
      r.student_id,r.name,"","","","",r.student_uid,year,NFC.states[r.state],
      r.starts_on,r.ends_on,r.revision,
    ]));
    SpreadsheetApp.getActive().setActiveSheet(sh);
    nfcUi_().alert(year+"학년도 서버 사본 "+data.students.length+"명입니다. 등록 코드는 제외했습니다. 명단 원본은 그대로입니다.");
  });
}
function nfcTime_(s) {
  return s ? Utilities.formatDate(new Date(s), "Asia/Seoul", "HH:mm:ss") : "";
}
function nfcMergePeriod_(name, headers, from, to, rows) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  const old =
    sh && sh.getLastRow() > 1
      ? sh
          .getRange(2, 1, sh.getLastRow() - 1, headers.length)
          .getDisplayValues()
      : [];
  const kept = old.filter((r) => r[0] && (r[0] < from || r[0] > to));
  nfcWrite_(
    name,
    headers,
    kept
      .concat(rows)
      .sort(
        (a, b) =>
          String(a[0]).localeCompare(String(b[0])) ||
          String(a[1]).localeCompare(String(b[1])),
      ),
  );
}
function nfcPull() {
  nfcRun_(() => {
    const today = nfcToday_();
    const text = nfcPrompt_(
      "출석·이동 가져오기",
      "시작일과 종료일을 쉼표로 구분하세요. 최대 62일, 더 오래된 정정은 해당 기간을 다시 가져오세요.",
      today.slice(0, 8) + "01," + today,
    );
    if (text === null) return;
    const parts = text.split(",").map((s) => s.trim()),
      from = parts[0],
      to = parts[1];
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
      to < from ||
      new Date(to) - new Date(from) > 61 * 86400000
    )
      throw new Error(
        "yyyy-mm-dd,yyyy-mm-dd 형식과 62일 이하 기간을 확인하세요.",
      );
    nfcPeriod_(from,to);
    const data = nfcRpc_("sync_pull", { p_from: from, p_to: to });
    if (data.version !== 3) throw new Error("서버 버전을 확인하세요.");
    const headers = [
      "날짜",
      "학생 식별자",
      "학년도",
      "학번",
      "이름",
      "대상일",
      "등교 상태",
      "원래 태그 시각",
      "이동 상태",
      "복귀 예정",
      "복귀 지연",
      "처리",
      "최근 이동 시각",
      "이동 기록 방식",
    ];
    nfcMergePeriod_(
      "출석기록 v2",
      headers,
      from,
      to,
      data.attendance.map((r) => [
        r.date,
        r.student_uid,
        r.school_year,
        r.student_id,
        r.name,
        r.eligible ? "대상" : "대상 외",
        NFC.status[r.status],
        nfcTime_(r.checked_at),
        r.whereabouts === "out"
          ? "외출 중"
          : r.whereabouts === "early"
            ? "조퇴"
            : r.whereabouts === "home" ? "하교" : "",
        nfcTime_(r.expected_return_at),
        r.overdue ? "지연" : "",
        r.source === "manual" ? "교사 확인" : "",
        nfcTime_(r.movement_time),
        r.movement_source ? (r.movement_source === "student" ? "학생 태그" : "교사 처리") : "",
      ]),
    );
    const names = {};
    data.attendance.forEach((r) => (names[r.date + "|" + r.student_uid] = r));
    nfcMergePeriod_(
      "이동기록",
      [
        "날짜",
        "학생 식별자",
        "학번",
        "이름",
        "처리",
        "실제 시각",
        "복귀 예정",
        "사유",
        "기록 시각",
        "이동 ID",
        "이동 기록 방식",
      ],
      from,
      to,
      data.movements.map((m) => {
        const s = names[m.att_date + "|" + m.student_uid] || {};
        return [
          m.att_date,
          m.student_uid,
          s.student_id || "",
          s.name || "",
          NFC.move[m.kind],
          nfcTime_(m.happened_at),
          nfcTime_(m.expected_return_at),
          m.reason,
          m.created_at,
          m.id,
          m.source === "student" ? "학생 태그" : "교사 처리",
        ];
      }),
    );
    nfcSummary_();
    nfcUi_().alert(
      "출석 " +
        data.attendance.length +
        "건과 이동 " +
        data.movements.length +
        "건을 가져왔습니다. 해당 기간은 서버 내용으로 갱신했고 다른 기간과 기존 v1 탭은 보존했습니다.",
    );
  });
}
function nfcSummary_() {
  const sh = SpreadsheetApp.getActive().getSheetByName("출석기록 v2");
  const values =
    sh.getLastRow() > 1
      ? sh.getRange(2, 1, sh.getLastRow() - 1, 12).getDisplayValues()
      : [];
  const map = {};
  values.forEach((r) => {
    if (r[5] !== "대상") return;
    const key = r[2] + "|" + r[1];
    if (!map[key]) map[key] = [r[2], r[1], r[3], r[4], 0, 0, 0, 0, 0, 0, 0];
    const x = map[key];
    x[2] = r[3];
    x[3] = r[4];
    const col = { 출석: 4, 지각: 5, 인정: 6, "결석 확정": 7, 미확인: 8 }[r[6]];
    if (col !== undefined) x[col]++;
    if (r[8] === "조퇴") x[9]++;
    x[10]++;
  });
  nfcWrite_(
    "학생별 요약 v2",
    [
      "학년도",
      "학생 식별자",
      "학번",
      "이름",
      "출석",
      "지각",
      "인정",
      "결석 확정",
      "미확인",
      "조퇴일",
      "가져온 대상일 수",
    ],
    Object.values(map),
  );
}


/** 수업 출석은 별도 탭에만 기록하며 명단과 등교·이동 기록을 수정하지 않습니다. */
function nfcPullSessions() {
  nfcRun_(() => {
    const today = nfcToday_();
    const text = nfcPrompt_("수업 출석 가져오기", "시작일,종료일을 입력하세요. 최대 62일. 휴강·대상 제외 기록도 구분하여 보존합니다.", today.slice(0, 8) + "01," + today);
    if (text === null) return;
    const parts = text.split(",").map(s => s.trim()), from=parts[0], to=parts[1];
    if (parts.length !== 2 || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to)) || to < from || new Date(to)-new Date(from)>61*86400000) throw new Error("yyyy-mm-dd,yyyy-mm-dd 형식과 62일 이하 기간을 확인하세요.");
    nfcPeriod_(from,to);
    const data=nfcRpc_("sync_pull_sessions",{p_from:from,p_to:to});
    const headers=["날짜","회차 식별자","수업","교시","회차 상태","학번","이름","학생 식별자","대상 여부","수업 출석","첫 태그","교사 확인","처리 방식","사유"];
    const states={open:"출석 접수",closed:"마감",cancelled:"휴강"};
    nfcMergePeriod_("수업 출석",headers,from,to,data.rows.map(r=>[r.att_date,r.session_id,r.title,r.period_label,states[r.session_state],r.student_id,r.name,r.student_uid,r.enrolled?"대상":"제외",NFC.status[r.status],nfcTime_(r.first_tag_at),nfcTime_(r.corrected_at),r.source||"",r.note||""]));
    nfcUi_().alert("수업 출석 "+data.rows.length+"건을 가져왔습니다. 등교·이동과 별도 기록입니다.");
  });
}

function nfcPeriod_(from,to) {
  const year=Number(nfcProps_().getProperty("NFC_YEAR"));
  if (!nfcValidDate_(from) || !nfcValidDate_(to) || nfcYear_(from)!==year || nfcYear_(to)!==year)
    throw new Error("연결한 "+year+"학년도 범위 안에서 날짜를 선택하세요.");
}
