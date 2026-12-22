// Handles what Discord sends. Everything outside (database, Claude, Discord) comes in through `d`, so tests can stand in for it.
import { request, answerText, post, SORRY } from "./prompt.js";

const hex = (s) => (/^([0-9a-f]{2})+$/i.test(s || "") ? Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16)) : null);
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const quiet = (content) => json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });   // only the asker sees it
const WAIT = {
  slow: "You’re asking quickly! Give it a few minutes, then ask again.",
  user_day: "That’s all the questions I can take from you today. The Feedback tab on brickroomhq.com reaches a person.",
  full: "I’ve answered all the questions I can today. The Feedback tab on brickroomhq.com reaches a person.",
  off: "I’m not taking questions right now. The Feedback tab on brickroomhq.com reaches a person."
};
export const COMMAND = {
  name: "ask", type: 1, description: "Ask Atlas a question about Brick Room", contexts: [0, 1], integration_types: [0],
  options: [{ type: 3, name: "question", description: "For example: how does shipping work?", required: true, min_length: 3, max_length: 300 }]
};

// Discord signs every request; anything unsigned, altered or old is refused
export async function signed(req, body, publicKey, now = Date.now()) {
  const sig = hex(req.headers.get("x-signature-ed25519")), ts = req.headers.get("x-signature-timestamp") || "", key = hex(publicKey);
  if (!sig || sig.length !== 64 || !key || key.length !== 32 || !/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  try {
    const k = await crypto.subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, k, sig, new TextEncoder().encode(ts + body));
  } catch { return false; }
}

export async function handle(req, d) {
  if (req.method !== "POST") return json({ ok: false }, 405);
  if (new URL(req.url).searchParams.has("setup")) return json(await setup(d));
  const body = await req.text(), s = await d.settings();
  if (!(await signed(req, body, s.public_key))) return new Response("invalid request signature", { status: 401 });
  const i = JSON.parse(body);
  if (i.type === 1) return json({ type: 1 });
  const question = String(i.data?.options?.find((o) => o.name === "question")?.value ?? "").trim().slice(0, 300);
  const user = i.member?.user?.id ?? i.user?.id;
  if (i.type !== 2 || i.data?.name !== "ask" || !question || !user) return quiet("Try /ask with a question about Brick Room.");
  let ok = "off";
  try { if (d.hasKey()) ok = await d.allow(user); } catch (e) { d.log("limit check failed: " + e.message); return quiet(SORRY); }
  if (ok !== "ok") return quiet(WAIT[ok] ?? WAIT.off);
  d.later(answer(d, s, i, question));   // Discord wants a reply within 3 seconds, so it shows "thinking" while Claude writes
  return json({ type: 5 });
}

async function answer(d, s, i, question) {
  let text = SORRY;
  try { text = answerText(await d.claude(request(await d.facts(), s.model, question))); }
  catch (e) { d.log("no answer: " + (e.status ?? "") + " " + (e.name ?? "error")); }
  try {
    const r = await d.discord("PATCH", `/webhooks/${i.application_id}/${i.token}/messages/@original`, post(question, text), false);
    if (!r.ok) d.log("Discord answered " + r.status);
  } catch { d.log("Discord could not be reached"); }
}

// Names only, never values. A key pasted into the name box has dots or dashes, so it is not repeated.
export const nearNames = (names) => names.filter((n) => /discord|bot|token|anthropic|claude|atlas|api_?key/i.test(n) || !/^\w+$/.test(n)).map((n) => (/^\w{1,40}$/.test(n) ? n : "(a name with odd characters)")).join(", ");

// Reads the app's id and public key, adds /ask, and points Discord at this function. Runs only after an owner asks (ask_settings.setup_requested).
async function setup(d) {
  if (!(await d.takeSetup())) return { ok: false };
  const note = async (ok, setup_note) => { await d.save({ setup_note }); return { ok }; };
  if (!d.hasBot()) return note(false, "DISCORD_BOT_TOKEN is not saved. Similar names: " + (nearNames(d.names()) || "none"));
  const me = await d.discord("GET", "/applications/@me"); if (!me.ok) return note(false, "bot token refused: " + me.status);
  const app = await me.json();
  if (app.interactions_endpoint_url && app.interactions_endpoint_url !== d.url) return note(false, "the app already sends commands somewhere else");
  await d.save({ app_id: app.id, public_key: app.verify_key });
  const c = await d.discord("POST", `/applications/${app.id}/commands`, COMMAND); if (!c.ok) return note(false, "command refused: " + c.status);
  const u = await d.discord("PATCH", "/applications/@me", { interactions_endpoint_url: d.url }); if (!u.ok) return note(false, "address refused: " + u.status);
  return note(true, "ready" + (d.hasKey() ? "" : ", but ANTHROPIC_API_KEY is not saved"));
}
