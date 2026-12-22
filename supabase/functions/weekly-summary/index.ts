// Emails the weekly summary (queue_weekly_report in weekly_summary.sql calls this every Monday).
// Deploy with --no-verify-jwt: the database calls it with no login. It only takes a weekly_reports id (unguessable),
// builds the numbers itself, and sends each report at most once.
// Secrets: RESEND_API_KEY. Optional: ALERT_FROM, ALERT_TO, SITE_URL (same as notify-seller-application).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { render } from "./render.js";

const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("ALERT_FROM") ?? "Brick Room <noreply@brickroomhq.com>";
const SITE = (Deno.env.get("SITE_URL") ?? "https://brickroomhq.com").replace(/\/$/, "");
const done = (msg: string, status = 200) => new Response(JSON.stringify({ ok: status === 200, msg }), { status, headers: { "Content-Type": "application/json" } });

async function recipients(): Promise<string[]> {
  const to = (Deno.env.get("ALERT_TO") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (to.length) return to;
  const p = await db.from("private_settings").select("alert_users").eq("id", 1).maybeSingle();
  const emails: string[] = [];
  for (const id of p.data?.alert_users ?? []) { const u = await db.auth.admin.getUserById(id); if (u.data?.user?.email) emails.push(u.data.user.email); }
  return emails;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return done("POST only", 405);
  let id = "";
  try { id = String((await req.json()).id ?? ""); } catch { return done("bad body", 400); }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return done("bad id", 400);
  if (!RESEND) return done("email not set up");
  const claim = await db.from("weekly_reports").update({ sent_at: new Date().toISOString() }).eq("id", id).is("sent_at", null).select("*");
  const row = claim.data?.[0];
  if (!row) return done("nothing to send");
  const retry = async (why: string) => { console.log(why); await db.from("weekly_reports").update({ sent_at: null }).eq("id", id); return done("not sent", 502); };
  try {
    const to = await recipients();
    if (!to.length) return await retry("no recipient");
    const s = await db.rpc("weekly_summary", { p_from: row.from_at, p_to: row.to_at });
    if (s.error) return await retry("summary: " + s.error.message);
    const mail = render(s.data, SITE, row.preview);
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json", "Idempotency-Key": "weekly-" + id },
      body: JSON.stringify({ from: FROM, to, subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!r.ok) return await retry("Resend " + r.status + " " + await r.text());
    return done("sent");
  } catch (e) { return await retry(String(e)); }
});
