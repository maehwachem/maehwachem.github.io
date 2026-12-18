// Development fallback. In deployment serve the output of runtime-config.mjs
// at this path. Never put credentials or live configuration in this file.
if (!window.ATTEND_CONFIG) {
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.textContent = "출석 연결 설정을 불러오지 못했습니다. 학교 관리자에게 문의하세요.";
  document.body.replaceChildren(message);
  throw new Error("Missing attendance configuration");
}
