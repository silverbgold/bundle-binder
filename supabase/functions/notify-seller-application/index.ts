// Emails the owner when someone applies to open a store (called by the seller_application_alert trigger).
// Deploy with --no-verify-jwt: the database calls it with no login. It's safe to call by anyone: it only takes an
// application id, looks the application up itself, and emails at most once per application.
// Secrets needed: RESEND_API_KEY. Optional: ALERT_FROM (default "Brick Room <noreply@brickroomhq.com>"),
// ALERT_TO (send here instead of private_settings.alert_users' emails), SITE_URL (default https://brickroomhq.com).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
const RESEND = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("ALERT_FROM") ?? "Brick Room <noreply@brickroomhq.com>";
const SITE = (Deno.env.get("SITE_URL") ?? "https://brickroomhq.com").replace(/\/$/, "");
const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const done = (msg: string, status = 200) => new Response(JSON.stringify({ ok: status === 200, msg }), { status, headers: { "Content-Type": "application/json" } });

async function recipients(): Promise<string[]> {
  const to = (Deno.env.get("ALERT_TO") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (to.length) return to;
  const p = await db.from("private_settings").select("applications_reviewers, alert_users").eq("id", 1).maybeSingle();
  let ids: string[] = p.data?.alert_users?.length ? p.data.alert_users : (p.data?.applications_reviewers ?? []);
  if (!ids.length) ids = ((await db.from("admins").select("user_id").is("seller_id", null)).data ?? []).map((a) => a.user_id);
  const emails: string[] = [];
  for (const id of ids) { const u = await db.auth.admin.getUserById(id); if (u.data?.user?.email) emails.push(u.data.user.email); }
  return emails;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return done("POST only", 405);
  let id = "";
  try { id = String((await req.json()).id ?? ""); } catch { return done("bad body", 400); }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return done("bad id", 400);
  const { data: a } = await db.from("seller_applications").select("*").eq("id", id).maybeSingle();
  if (!a || a.status !== "pending") return done("nothing to send");
  if (a.notified_at && new Date(a.notified_at) >= new Date(a.created_at)) return done("already sent");
  if (!RESEND) { console.log("RESEND_API_KEY not set; no alert sent for", id); return done("email not set up"); }
  // claim it first so two calls can't both send
  let q = db.from("seller_applications").update({ notified_at: new Date().toISOString() }).eq("id", id).eq("status", "pending");
  q = a.notified_at ? q.eq("notified_at", a.notified_at) : q.is("notified_at", null);
  const claim = await q.select("id");
  if (!claim.data?.length) return done("already sent");
  const to = await recipients();
  if (!to.length) return done("no owner email");
  const link = SITE + "/seller/";
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:520px;margin:0 auto;color:#151A2D">
    <h2 style="margin:0 0 12px">New seller application</h2>
    <p><b>${esc(a.name || "Someone")}</b> wants to open <b>${esc(a.store_name)}</b>.</p>
    <table style="border-collapse:collapse;font-size:14px">
      <tr><td style="padding:4px 12px 4px 0;color:#666">Email</td><td>${esc(a.email)}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666">Store</td><td>${esc(a.store_name)}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top">What they sell</td><td>${esc(a.about || "(not filled in)")}</td></tr>
    </table>
    <p style="margin:20px 0"><a href="${link}" style="background:#D9A93E;color:#151A2D;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Review it in Stores → Seller applications</a></p>
    <p style="font-size:12px;color:#888">You get this because you review seller applications for ${esc(SITE.replace(/^https?:\/\//, ""))}.</p></div>`;
  const text = `New seller application\n\n${a.name || "Someone"} wants to open ${a.store_name}.\nEmail: ${a.email}\nWhat they sell: ${a.about || "(not filled in)"}\n\nReview it: ${link} (Stores → Seller applications)`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to, subject: `New seller application: ${a.store_name}`, html, text, reply_to: a.email || undefined }),
  });
  if (!r.ok) {
    console.log("Resend error", r.status, await r.text());
    await db.from("seller_applications").update({ notified_at: null }).eq("id", id);   // let a retry send it
    return done("email failed", 502);
  }
  return done("sent");
});
