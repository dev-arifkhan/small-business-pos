const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" } });
const emailOk = (v) => typeof v === "string" && v.length <= 254 && /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(v);
const purposes = new Set(["signup", "link", "password_reset"]);

async function callGoogleScript(env, payload) {
  const response = await fetch(env.GOOGLE_APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...payload,
      apiKey: env.GOOGLE_APPS_SCRIPT_API_KEY
    }),
    redirect: "follow"
  });

  let result = {};
  try { result = await response.json(); } catch (_) {}

  if (!response.ok || !result.ok) {
    return json({
      ok: false,
      error: result.error || "Google email service could not complete the request."
    }, response.status >= 400 ? response.status : 502);
  }

  return json(result);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "content-type"
        }
      });
    }

    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

    try {
      if (!env.GOOGLE_APPS_SCRIPT_URL || !env.GOOGLE_APPS_SCRIPT_API_KEY) {
        return json({ error: "Google email service is not configured by the administrator." }, 503);
      }

      const url = new URL(request.url);
      const body = await request.json();
      const email = String(body.email || "").trim().toLowerCase();
      const purpose = String(body.purpose || "");

      if (!emailOk(email) || !purposes.has(purpose)) {
        return json({ error: "Enter a valid email and supported purpose." }, 400);
      }

      if (url.pathname === "/otp/send") {
        return await callGoogleScript(env, { action: "send", email, purpose });
      }

      if (url.pathname === "/otp/verify") {
        const code = String(body.code || "");
        if (!/^\\d{6}$/.test(code)) {
          return json({ error: "Enter the 6-digit verification code." }, 400);
        }
        return await callGoogleScript(env, { action: "verify", email, purpose, code });
      }

      return json({ error: "Not found" }, 404);
    } catch (_) {
      return json({
        error: "The authentication service is temporarily unavailable. Check the Google Apps Script deployment."
      }, 502);
    }
  }
};
