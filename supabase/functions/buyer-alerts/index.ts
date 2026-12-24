// Emails buyers the alerts they asked for (queue_alerts in round2.sql calls this each minute there's something to send).
// Deploy with --no-verify-jwt: the database calls it with no login. It takes no input: take_alert_emails() decides who gets what,
// hands each alert out once, and holds the limits. Secrets: RESEND_API_KEY. Optional: ALERT_FROM, SITE_URL.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { render } from "./render.js";

const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("ALERT_FROM") ?? "Brick Room <noreply@brickroomhq.com>";
const SITE = (Deno.env.get("SITE_URL") ?? "https://brickroomhq.com").replace(/\/$/, "");
const done = (msg: string, status = 200) => new Response(JSON.stringify({ ok: status === 200, msg }), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return done("POST only", 405);
  if (!RESEND) return done("email not set up");
  const t = await db.rpc("take_alert_emails");
  if (t.error) { console.log("take: " + t.error.message); return done("not sent", 502); }
  let sent = 0;
  for (const m of t.data ?? []) {
    let ok = false;
    try {
      const mail = render(m, SITE);
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json", "Idempotency-Key": "alert-" + m.key },
        body: JSON.stringify({ from: FROM, to: [m.email], subject: mail.subject, html: mail.html, text: mail.text }),
      });
      ok = r.ok; if (!ok) console.log("Resend " + r.status);
    } catch (e) { console.log(String(e)); }
    if (ok) sent++; else await db.rpc("untake_alert_emails", { p_ids: m.ids });
    await new Promise((f) => setTimeout(f, 600));   // Resend allows two emails a second
  }
  return done("sent " + sent);
});
