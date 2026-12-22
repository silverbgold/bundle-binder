// Atlas: answers /ask in Discord. Deploy with --no-verify-jwt: Discord signs its requests, and handler.js refuses any that aren't.
// Secrets: ANTHROPIC_API_KEY, and DISCORD_BOT_TOKEN (used only by setup).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import { handle } from "./handler.js";

// a name saved with a stray space or in lower case still counts
const env = (n: string) => (Deno.env.get(n) ?? Object.entries(Deno.env.toObject()).find(([k]) => k.trim().toUpperCase() === n)?.[1] ?? "").trim();
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
const rpc = async (fn: string, args = {}) => { const r = await db.rpc(fn, args); if (r.error) throw new Error(r.error.message); return r.data; };

const deps = {
  url: env("SUPABASE_URL") + "/functions/v1/discord-ask",
  hasKey: () => !!env("ANTHROPIC_API_KEY"), hasBot: () => !!env("DISCORD_BOT_TOKEN"),
  names: () => Object.keys(Deno.env.toObject()),
  settings: async () => { const r = await db.from("ask_settings").select("model, public_key").eq("id", 1).single(); if (r.error) throw new Error(r.error.message); return r.data; },
  save: async (v: Record<string, string>) => { const r = await db.from("ask_settings").update(v).eq("id", 1); if (r.error) throw new Error(r.error.message); },
  allow: (user: string) => rpc("ask_allow", { p_user: user }), facts: () => rpc("ask_facts"), takeSetup: () => rpc("ask_setup_take"),
  claude: (params: unknown) => new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), timeout: 40_000, maxRetries: 1 }).beta.messages.create(params as never),
  discord: (method: string, path: string, body?: unknown, bot = true) => fetch("https://discord.com/api/v10" + path, {
    method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/json", "User-Agent": "DiscordBot (https://discord.com, 1.0)", ...(bot ? { Authorization: "Bot " + env("DISCORD_BOT_TOKEN") } : {}) } }),
  // @ts-ignore: EdgeRuntime is provided by Supabase
  later: (p: Promise<unknown>) => EdgeRuntime.waitUntil(p),
  log: (m: string) => console.log(m)
};
Deno.serve(async (req) => { try { return await handle(req, deps); } catch (e) { console.log((e as Error).message); return new Response("error", { status: 500 }); } });
