"use strict";
const NFCClassAccess = (() => {
  const identityColumns = [["grade","학년"],["class_no","반"],["student_id","학번"],["name","이름"]];
  const columns = {
    roster: identityColumns,
    attendance: [["date","날짜"],...identityColumns,["status","등교 상태"],["checked_at","등교 시각"]],
    movements: [["date","날짜"],...identityColumns,["kind","이동"],["happened_at","실제 시각"],["expected_return_at","복귀 예정"],["reason","사유"]],
    sessions: [["date","날짜"],...identityColumns,["title","수업"],["period_label","교시"],["status","출석 상태"],["first_tag_at","첫 태그"]],
  };
  let requestNumber = 0;
  function label(row) {
    return row.school_year+"학년도 "+row.grade+"학년 "+row.class_no+"반";
  }
  function clearReport() {
    requestNumber++;
    $("assignedRows").replaceChildren();
    $("assignedStatus").textContent = "";
  }
  function value(key, row) {
    if (key === "status") return STATUS[row[key]] || row[key];
    if (key === "kind") return MOVE[row[key]] || row[key];
    if (key.endsWith("_at")) return row[key] ? seoulTime(row[key]) : "";
    return row[key] ?? "";
  }
  async function report(toFile = false) {
    clearReport();
    const sequence = requestNumber;
    const kind = $("assignedKind").value;
    const end = $("assignedTo").value;
    const start = kind === "roster" ? end : $("assignedFrom").value;
    if (!start || !end) { $("assignedStatus").textContent = "조회 날짜를 선택하세요."; return; }
    $("assignedStatus").textContent = "조회 중…";
    try {
      const rows = await rpc("nfc_assigned_report", {p_kind:kind,p_from:start,p_to:end});
      if (sequence !== requestNumber || document.hidden) return;
      const cols = columns[kind], headers = cols.map(([,name]) => name);
      const cells = rows.map(row => cols.map(([key]) => value(key,row)));
      $("assignedStatus").textContent = rows.length ? rows.length+"건" : "이 기간에 열람할 수 있는 기록이 없습니다.";
      if (!rows.length) return;
      if (toFile) { downloadCSV("담당반_"+$("assignedKind").selectedOptions[0].text+"_"+start+"_"+end+".csv",[headers,...cells]); return; }
      $("assignedRows").innerHTML = "<table><thead><tr>"+headers.map(h=>"<th scope='col'>"+esc(h)+"</th>").join("")+
        "</tr></thead><tbody>"+cells.map(row=>"<tr>"+row.map(v=>"<td>"+esc(v)+"</td>").join("")+"</tr>").join("")+"</tbody></table>";
    } catch (error) {
      if (sequence === requestNumber) $("assignedStatus").textContent = error.message;
    }
  }
  function showClassLabels(classes) {
    $("assignedClasses").textContent = classes.map(t=>label(t)+" · 배정 "+String(t.assignment_ref||"").slice(0,8)+" ("+t.starts_on+"부터)").join(" · ") || "현재 배정된 학급이 없습니다.";
  }
  async function open() {
    const classes = await rpc("nfc_teacher_class_list");
    if (!classes.length) throw new Error("담당 학급이 배정되지 않은 계정입니다.");
    showClassLabels(classes);
    $("login").classList.add("hidden");
    $("assignedApp").classList.remove("hidden");
    $("btnLogout").classList.remove("hidden");
    const today = seoulDate();
    for (const id of ["assignedFrom","assignedTo"]) {
      $(id).max = today;
      $(id).value = today;
      $(id).onchange = clearReport;
    }
    $("assignedKind").onchange = () => {
      clearReport();
      $("assignedFromLabel").hidden = $("assignedKind").value === "roster";
    };
    $("assignedSearch").onclick = () => report();
    $("assignedExport").onclick = () => report(true);
    document.addEventListener("visibilitychange", clearReport);
    window.addEventListener("pagehide",clearReport);
    await report();
  }
  async function loadAssignments() {
    const list = $("assignmentList");
    list.replaceChildren();
    if (!$("tYear").value) $("tYear").value = yearOf(seoulDate());
    const classes = await rpc("nfc_teacher_class_list");
    if (!classes.length) {list.textContent = "배정된 담당 교사가 없습니다.";return;}
    for (const item of classes) {
      const row = document.createElement("p");
      const caption = label(item)+" · 배정 "+String(item.assignment_ref||"").slice(0,8);
      row.append(document.createTextNode(caption+" "));
      const remove = document.createElement("button");
      remove.className = "btn"; remove.textContent = "배정 해제"; remove.type = "button";
      remove.setAttribute("aria-label",caption+" 배정 해제");
      remove.onclick = () => run(remove,async () => {
        if (!confirm(caption+" 배정을 해제할까요?")) return;
        await rpc("nfc_remove_assignment",{p_ref:item.assignment_ref,p_year:item.school_year,p_grade:item.grade,p_class:item.class_no});
        await loadAssignments();
      });
      row.append(remove);list.append(row);
    }
  }
  async function assign() {
    const email = $("tEmail").value.trim();
    if (!email || !$("tEmail").checkValidity()) throw new Error("교사 이메일을 확인하세요.");
    await rpc("nfc_assign_teacher_class",{p_email:email,p_year:Number($("tYear").value),p_grade:Number($("tGrade").value),p_class:Number($("tClass").value),p_grant:true});
    $("tEmail").value="";await loadAssignments();toast("담당 반을 배정했습니다.");
  }
  return {open,loadAssignments,assign};
})();
