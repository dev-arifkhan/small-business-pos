const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" } });
const emailOk = (v) => typeof v === "string" && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const purposes = new Set(["signup", "link", "password_reset"]);
async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function otpDigest(env, code) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.OTP_HASH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(code));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function otpCode() {
  const a = new Uint32Array(1); crypto.getRandomValues(a);
  return String(a[0] % 1000000).padStart(6, "0");
}
async function sendEmail(env, email, code, purpose) {
  const subject = purpose === "password_reset" ? "Reset your POS password" : "Verify your email address";
  const action = purpose === "password_reset" ? "reset your password" : "verify your email address";
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#172033"><h2>Small Business POS</h2><p>Use this one-time code to ${action}:</p><div style="font-size:30px;font-weight:700;letter-spacing:8px;padding:18px;background:#f2f5f9;border-radius:8px;text-align:center">${code}</div><p>This code expires in 5 minutes. If you did not request it, ignore this email.</p></div>`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "authorization": `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.FROM_EMAIL, to: [email], subject, html })
  });
  if (!response.ok) throw new Error("Email provider rejected the message");
}
export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" } });
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const url = new URL(request.url);
    try {
      if (!env.RESEND_API_KEY || !env.FROM_EMAIL || !env.RATE_LIMIT_SECRET || !env.OTP_HASH_SECRET || !env.OTP_DB) {
        return json({ error: "Email OTP service is not fully configured by its administrator." }, 503);
      }
      const body = await request.json();
      const email = String(body.email || "").trim().toLowerCase();
      const purpose = String(body.purpose || "");
      if (!emailOk(email) || !purposes.has(purpose)) return json({ error: "Enter a valid email and supported purpose." }, 400);
      if (url.pathname === "/otp/send") {
        const now = Date.now();
        const ip = request.headers.get("cf-connecting-ip") || "unknown";
        const ipHash = await digest(ip + ":" + (env.RATE_LIMIT_SECRET || "pos-email-otp"));
        const day = new Date(now).toISOString().slice(0, 10);
        const limit = await env.OTP_DB.prepare("INSERT INTO otp_ip_limits(ip_hash,day_key,send_count) VALUES(?,?,1) ON CONFLICT(ip_hash) DO UPDATE SET day_key=excluded.day_key,send_count=CASE WHEN otp_ip_limits.day_key=excluded.day_key THEN otp_ip_limits.send_count+1 ELSE 1 END RETURNING send_count")
          .bind(ipHash, day).first();
        if (limit && limit.send_count > 50) return json({ error: "Daily verification email limit reached for this network. Try again tomorrow." }, 429);
        const global = await env.OTP_DB.prepare("INSERT INTO otp_global_limits(day_key,send_count) VALUES(?,1) ON CONFLICT(day_key) DO UPDATE SET send_count=otp_global_limits.send_count+1 RETURNING send_count")
          .bind(day).first();
        if (global && global.send_count > 80) return json({ error: "The daily verification email allowance has been reached. Try again tomorrow." }, 429);
        await env.OTP_DB.prepare('DELETE FROM email_otps WHERE expires_at < ?').bind(now).run();
        const old = await env.OTP_DB.prepare("SELECT last_sent_at FROM email_otps WHERE email=? AND purpose=?").bind(email, purpose).first();
        if (old && now - old.last_sent_at < 60000) return json({ error: "Please wait before requesting another code." }, 429);
        const code = otpCode();
        await sendEmail(env, email, code, purpose);
        await env.OTP_DB.prepare("INSERT INTO email_otps(email,purpose,code_hash,expires_at,attempts,last_sent_at) VALUES(?,?,?,?,0,?) ON CONFLICT(email,purpose) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0,last_sent_at=excluded.last_sent_at")
          .bind(email, purpose, await otpDigest(env, code), now + 5 * 60 * 1000, now).run();
        return json({ ok: true, message: "Verification code sent. Check your inbox." });
      }
      if (url.pathname === "/otp/verify") {
        const code = String(body.code || "");
        if (!/^\d{6}$/.test(code)) return json({ error: "Enter the 6-digit verification code." }, 400);
        const row = await env.OTP_DB.prepare("SELECT code_hash,expires_at,attempts FROM email_otps WHERE email=? AND purpose=?").bind(email, purpose).first();
        if (!row || row.expires_at < Date.now() || row.attempts >= 5) return json({ error: "Code expired or unavailable. Request a new code." }, 400);
        if (await otpDigest(env, code) !== row.code_hash) {
          await env.OTP_DB.prepare("UPDATE email_otps SET attempts=attempts+1 WHERE email=? AND purpose=?").bind(email, purpose).run();
          return json({ error: "Incorrect verification code." }, 400);
        }
        const consumed = await env.OTP_DB.prepare("DELETE FROM email_otps WHERE email=? AND purpose=? AND code_hash=?").bind(email, purpose, row.code_hash).run();
        if (!consumed.meta || consumed.meta.changes !== 1) return json({ error: "This code has already been used. Request a new code." }, 400);
        return json({ ok: true, verified: true });
      }
      return json({ error: "Not found" }, 404);
    } catch (error) {
      return json({ error: error && error.message === "Email provider rejected the message" ? "Email could not be sent. Check your sender-domain configuration." : "The authentication service is temporarily unavailable." }, 500);
    }
  }
};
