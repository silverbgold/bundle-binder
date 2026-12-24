// Checks the /ask handler with real signatures and stand-ins for the database, Claude and Discord. Usage: node tests/ask/ask_run.mjs
import assert from "node:assert/strict";
import { COMMAND, handle } from "../../supabase/functions/discord-ask/handler.js";
import { rules, live, post } from "../../supabase/functions/discord-ask/prompt.js";
const { subtle } = crypto, hex = (b) => Buffer.from(b).toString("hex"), ok = (m) => console.log("ok   " + m);
const kp = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]), pub = hex(await subtle.exportKey("raw", kp.publicKey));
const facts = { now: "Mon, Dec 21, 2026, 11:00 PM ET", deposit: 1000, free_ship: 7500, pay_days: 7, vip_limit: 20000, vip_after: 3, fee_pct: 3, faq: "", extra: "",
  sales: [{ name: "Tester", store: "Brick Room", state: "upcoming", opens: "Tue, Dec 22, 8:00 PM ET", closes: "Wed, Dec 23, 11:59 PM ET", cards: 270, format: "abck", full: 200, a: 100, b: 50, c: 25, d: 25, k: 15 }] };
function world(o = {}) {
  const w = { calls: [], asked: [], logs: [], saved: {}, jobs: [] };
  w.d = { url: "https://x/functions/v1/discord-ask", hasKey: () => o.key !== false, hasBot: () => o.bot !== false, names: () => ["HOME", "BOT_TOKEN", "MTU4.abc.def-g"], settings: async () => ({ model: "test-model", public_key: pub }),
    save: async (v) => Object.assign(w.saved, v), allow: async () => o.allow ?? "ok", facts: async () => facts, takeSetup: async () => o.setup ?? false,
    claude: async (p) => { w.asked.push(p); if (o.fail) throw Object.assign(new Error("secret detail"), { status: 529 }); return o.res ?? { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "It’s $10." }] }; },
    discord: async (m, p, b, bot) => { w.calls.push([m, p, b, bot]); return Response.json(p === "/applications/@me" && m === "GET" ? { id: "9", verify_key: pub, interactions_endpoint_url: o.other ?? null } : {}, { status: o.status ?? 200 }); },
    later: (p) => w.jobs.push(p), log: (m) => w.logs.push(m) };
  return w;
}
async function send(w, body, x = {}) {
  const ts = String(Math.floor(Date.now() / 1000) - (x.age ?? 0)), raw = JSON.stringify(body), sig = hex(await subtle.sign({ name: "Ed25519" }, kp.privateKey, new TextEncoder().encode(ts + raw)));
  const r = await handle(new Request("https://x/f", { method: "POST", body: x.body ?? raw, headers: x.none ? {} : { "x-signature-ed25519": sig, "x-signature-timestamp": ts } }), w.d);
  await Promise.all(w.jobs); return r;
}
const ask = (q = "how much is the deposit?") => ({ type: 2, application_id: "9", token: "tok", member: { user: { id: "u" } }, data: { name: "ask", options: [{ name: "question", value: q }] } });
let w = world(), r = await send(w, { type: 1 }); assert.deepEqual(await r.json(), { type: 1 }); ok("answers Discord's check");
for (const [x, m] of [[{ none: true }, "unsigned"], [{ body: JSON.stringify(ask("x")) }, "altered"], [{ age: 900 }, "old"]]) { w = world(); r = await send(w, { type: 1 }, x); assert.equal(r.status, 401); assert.equal(w.asked.length, 0); ok(m + " requests are refused"); }
w = world(); r = await send(w, ask()); assert.equal((await r.json()).type, 5);
assert.equal(w.calls[0][1], "/webhooks/9/tok/messages/@original"); assert.equal(w.calls[0][3], false); assert.match(w.calls[0][2].content, /^> how much is the deposit\?\nIt’s \$10\./); assert.deepEqual(w.calls[0][2].allowed_mentions, { parse: [] }); ok("answers a question, without pings");
const p = w.asked[0]; assert.equal(p.model, "test-model"); assert.equal(p.tools, undefined); assert.equal(p.messages[0].content, "how much is the deposit?"); ok("Claude gets the question and no tools");
for (const a of ["slow", "user_day", "full", "off"]) { w = world({ allow: a }); r = await (await send(w, ask())).json(); assert.equal(r.data.flags, 64); assert.equal(w.asked.length, 0); } ok("over a limit, nothing is spent and only the asker is told");
w = world({ key: false }); r = await (await send(w, ask())).json(); assert.equal(r.data.flags, 64); ok("without a key it says it's off");
w = world({ fail: true }); await send(w, ask()); assert.match(w.calls[0][2].content, /couldn’t answer/); assert.ok(!w.logs.join().includes("secret")); ok("a failure gets an apology, and logs hold no details");
w = world({ res: { stop_reason: "refusal", content: [] } }); await send(w, ask()); assert.match(w.calls[0][2].content, /can’t help with that/); ok("a declined question gets a reply");
assert.ok(post("q".repeat(300), "a".repeat(5000)).content.length <= 2000); ok("long answers fit in Discord");
assert.match(rules(facts), /\$10 shipping/); assert.match(rules(facts), /reaches \$75/); assert.match(live(facts), /A \$1, B 50¢, C 25¢, Cleanup 15¢ each/); ok("prices come from the shop's settings and sales");
const setup = (w) => handle(new Request("https://x/f?setup", { method: "POST" }), w.d).then((r) => r.json());
w = world(); assert.equal((await setup(w)).ok, false); assert.equal(w.calls.length, 0); ok("setup needs an owner to ask first");
w = world({ setup: true }); assert.equal((await setup(w)).ok, true); assert.deepEqual(w.calls.map((c) => c[0] + c[1]), ["GET/applications/@me", "POST/applications/9/commands", "PATCH/applications/@me"]); assert.equal(w.saved.public_key, pub); assert.equal(w.saved.setup_note, "ready"); ok("setup adds the command and the address");
w = world({ setup: true, other: "https://elsewhere" }); assert.equal((await setup(w)).ok, false); assert.equal(w.calls.length, 1); ok("setup won't take over an app that's in use");
w = world({ setup: true, bot: false }); await setup(w); assert.match(w.saved.setup_note, /not saved.*BOT_TOKEN, \(a name/); assert.ok(!w.saved.setup_note.includes("MTU4")); ok("setup says when the token is missing, without repeating a key");
w = world(); await send(w, { ...ask(), member: undefined, user: { id: "dm" } }); assert.equal(w.asked.length, 1); assert.deepEqual(COMMAND.contexts, [0, 1]); ok("/ask works in a direct message too");
console.log("ALL ASK HANDLER TESTS PASSED");
