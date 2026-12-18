// Server-side module only. Mount on GET /attend/config.js instead of the
// fallback file. Only a publishable browser key can cross this boundary.
export async function attendanceConfig(env) {
  const url = String(env.NFC_PUBLIC_ORIGIN || "").replace(/\/$/, "");
  const key = String(env.NFC_PUBLIC_CLIENT_KEY || "");
  const headers = {
    "Content-Type":"application/javascript; charset=utf-8",
    "Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff"
  };
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) ||
      !/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key)) {
    return new Response("throw new Error('Missing public attendance settings');", {status:503,headers});
  }
  const cfg=JSON.stringify({SUPABASE_URL:url,SUPABASE_KEY:key});
  return new Response("window.ATTEND_CONFIG=Object.freeze("+cfg+");", {headers});
}

// Fetch-compatible handler for a route mounted before static file serving.
export default {
  async fetch(request,env) {
    if (new URL(request.url).pathname!=="/attend/config.js")
      return new Response(null,{status:404});
    if (request.method!=="GET")
      return new Response(null,{status:405,headers:{Allow:"GET"}});
    return attendanceConfig(env);
  }
};
