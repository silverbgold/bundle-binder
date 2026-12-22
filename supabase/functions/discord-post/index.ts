// Posts waiting items (discord.sql) to Discord. Called by the database every minute when something is waiting.
// Deploy with --no-verify-jwt: it takes no input, so calling it can only send what is already queued, once each.
// Secrets: DISCORD_DROPS_WEBHOOK (public channel), DISCORD_OWNER_WEBHOOK (private channel). Optional: SITE_URL.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { render } from "./render.js";

const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
const SITE = (Deno.env.get("SITE_URL") ?? "https://brickroomhq.com").replace(/\/$/, "");
const hook = (name: string) => { const u = (Deno.env.get(name) ?? "").trim(); return /^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(u) ? u : ""; };
const DROPS = ["scheduled", "opened", "last_call", "test_drops"];

Deno.serve(async (req) => {
  const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST") return reply({ ok: false }, 405);
  const drops = hook("DISCORD_DROPS_WEBHOOK"), owner = hook("DISCORD_OWNER_WEBHOOK");
  let sent = 0, failed = 0;
  if (drops || owner) {
    const q = await db.rpc("discord_pending");
    if (q.error) { console.log(q.error.message); return reply({ ok: false }, 500); }
    for (const p of q.data ?? []) {
      const url = DROPS.includes(p.kind) ? drops : owner; if (!url) continue;
      const msg = render(p.kind, p.data, SITE); if (!msg) continue;
      const claim = await db.from("discord_posts").update({ sent_at: new Date().toISOString() }).eq("id", p.id).is("sent_at", null).select("id");
      if (!claim.data?.length) continue;
      let ok = false;
      try {
        // no pings: a sale name or feedback can't mention @everyone
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "Brick Room", allowed_mentions: { parse: [] }, ...msg }) });
        ok = r.ok; if (!ok) console.log("Discord answered " + r.status + " for " + p.kind);
      } catch { console.log("Discord could not be reached for " + p.kind); }
      if (ok) sent++; else { failed++; await db.from("discord_posts").update({ sent_at: null }).eq("id", p.id); }
    }
  }
  return reply({ ok: true, drops: !!drops, owner: !!owner, sent, failed });
});
