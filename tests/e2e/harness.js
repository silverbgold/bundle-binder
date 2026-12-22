// Shared test harness: serves web/, swaps supabase-js for mock-supabase.js, and runs every call against a real Postgres
// as the signed-in user (with Supabase's JWT claims), so row-level security and the database rules are the real thing.
const { Pool } = require("pg");
const http = require("http");
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const WEB = path.join(ROOT, "web");
const SERVICE = "service";
const H = { failures: 0 };
module.exports = function (DB) {
const pool = new Pool({ database: DB, max: 8 });
const procSet = {};
async function returnsSet(c, name) { if (!(name in procSet)) procSet[name] = (await c.query("select bool_or(proretset) s from pg_proc where proname = $1", [name])).rows[0].s; return procSet[name]; }
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error("bad identifier " + s); return s; };
const isId = (x) => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const val = (v) => (Array.isArray(v) && v.length && v.every(isId) ? v : v !== null && typeof v === "object" ? JSON.stringify(v) : v);   // uuid[] stays a list; everything else is JSON
function splitTop(s) { const out = []; let d = 0, cur = ""; for (const ch of s) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; }

async function asUser(uid, fn, claims) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    if (uid === SERVICE) { await c.query("select set_config('request.jwt.claim.role','service_role',true)"); await c.query("set local role service_role"); }
    else if (uid) { await c.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claim.role','authenticated',true), set_config('request.jwt.claims',$2,true)", [uid, JSON.stringify(Object.assign({ sub: uid }, claims || {}))]); await c.query("set local role authenticated"); }
    else await c.query("set local role anon");
    const out = await fn(c);
    await c.query("commit");
    return { data: out, error: null };
  } catch (e) { await c.query("rollback").catch(() => {}); return { data: null, error: { message: e.message } }; }
  finally { c.release(); }
}
async function rpc(c, name, args) {
  const keys = Object.keys(args || {}), params = keys.map((k) => val(args[k]));
  const call = `public.${ident(name)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ")})`;
  if (await returnsSet(c, name)) return (await c.query(`select * from ${call}`, params)).rows;
  return (await c.query(`select ${call} as r`, params)).rows[0].r;
}
async function table(c, q) {
  const t = ident(q.table), params = [];
  const cond = (f) => f.op === "is" ? `${ident(f.col)} is null`
    : f.op === "in" ? (params.push(f.val), `${ident(f.col)}::text = any($${params.length}::text[])`)
    : (params.push(val(f.val)), `${ident(f.col)} ${f.op === "gt" ? ">" : f.op === "neq" ? "<>" : "="} $${params.length}`);
  const whereSql = () => { const w = q.filters.map(cond); return w.length ? " where " + w.join(" and ") : ""; };
  const W = q.action === "select" || q.action === "delete" ? whereSql() : "";
  let rows;
  if (q.action === "select") {
    const parts = splitTop(q.columns || "*"), base = [], nested = [];
    parts.forEach((p) => { const m = p.match(/^(\w+)\((.*)\)$/); if (m) nested.push({ rel: m[1], cols: m[2] }); else base.push(p === "*" ? "*" : ident(p)); });
    if (!base.length) base.push("*");
    if (!base.includes("*")) { if (nested.some((n) => n.rel === "order_items")) base.push("id"); if (nested.some((n) => n.rel === "cards")) base.push("card_id"); }
    let sql = `select ${base.join(", ")} from public.${t}${W}`;
    if (q.order) sql += ` order by ${ident(q.order.col)} ${q.order.asc ? "asc" : "desc"}`;
    if (q.limit) sql += ` limit ${parseInt(q.limit, 10)}`;
    rows = (await c.query(sql, params)).rows;
    for (const r of rows) for (const n of nested) {
      const cols = n.cols.trim() === "*" ? "*" : splitTop(n.cols).map(ident).join(", ");
      if (n.rel === "order_items") r.order_items = (await c.query(`select ${cols} from public.order_items where order_id = $1`, [r.id])).rows;
      if (n.rel === "cards") r.cards = (await c.query(`select ${cols} from public.cards where id = $1`, [r.card_id])).rows[0] || null;
    }
  } else if (q.action === "update") {
    const keys = Object.keys(q.values), set = keys.map((k) => (params.push(val(q.values[k])), `${ident(k)} = $${params.length}`));
    const W2 = q.filters.map(cond).join(" and ");
    rows = (await c.query(`update public.${t} set ${set.join(", ")}${W2 ? " where " + W2 : ""} returning *`, params)).rows;
  } else if (q.action === "insert") {
    const list = Array.isArray(q.values) ? q.values : [q.values], keys = [...new Set(list.flatMap(Object.keys))];
    const tuples = list.map((r) => "(" + keys.map((k) => (params.push(val(r[k] === undefined ? null : r[k])), `$${params.length}`)).join(", ") + ")");
    const cols = keys.map(ident).join(", ");
    rows = (await c.query(`insert into public.${t} (${cols}) values ${tuples.join(", ")} returning *`, params)).rows;
  } else if (q.action === "delete") {
    rows = (await c.query(`delete from public.${t}${W} returning *`, params)).rows;
  }
  if (q.single === "maybe") { if (rows.length > 1) throw new Error("JSON object requested, multiple rows returned"); return rows[0] || null; }
  if (q.single) { if (rows.length !== 1) throw new Error("JSON object requested, multiple (or no) rows returned"); return rows[0]; }
  return rows;
}
async function handle(p) {
  if (p.kind === "rpc") return asUser(p.uid, (c) => rpc(c, p.name, p.args), p.claims);
  if (p.kind === "from") return asUser(p.uid, (c) => table(c, p), p.claims);
  if (p.kind === "fn" && p.name === "create-checkout") {
    const { return_url, ...orderArgs } = p.args;
    const r = await asUser(p.uid, (c) => rpc(c, "place_order", { ...orderArgs, p_method: "card" }));
    if (r.error) return { data: { error: r.error.message }, error: null };
    return { data: { url: "/index.html?paid=" + r.data.code, code: r.data.code }, error: null };
  }
  return { data: null, error: { message: "unknown call" } };
}

function serve() {
  const mock = fs.readFileSync(path.join(__dirname, "mock-supabase.js"), "utf8");
  return new Promise((res) => {
    const srv = http.createServer((req, resp) => {
      const u = new URL(req.url, "http://x");
      if (u.pathname === "/config.js") { resp.writeHead(200, { "Content-Type": "text/javascript" }); return resp.end('window.BB_CONFIG={supabaseUrl:"http://127.0.0.1:9",supabaseAnonKey:"test",xLogin:localStorage.getItem(\"mock-xlogin\")===\"1\"};'); }
      if (!u.pathname.endsWith("/") && fs.existsSync(path.join(WEB, path.normalize(u.pathname)) + "/index.html")) { resp.writeHead(301, { Location: u.pathname + "/" + u.search }); return resp.end(); }   // folders, like GitHub Pages
      const f = path.join(WEB, path.normalize(u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname));
      if (!f.startsWith(WEB) || !fs.existsSync(f)) { resp.writeHead(404, { "Content-Type": "text/html" }); return fs.createReadStream(path.join(WEB, "404.html")).pipe(resp); }   // like GitHub Pages
      resp.writeHead(200, { "Content-Type": f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : "text/html" });
      fs.createReadStream(f).pipe(resp);
    }).listen(0, () => res({ srv, port: srv.address().port, mock }));
  });
}
async function newBuyer(browser, base, mock, opts) {
  opts = opts || {};
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 1000 } }, opts.context || {}));
  await ctx.exposeFunction("__sb", handle);
  const photos = new Map();
  await ctx.exposeFunction("__store", (p, b64) => { photos.set(p, Buffer.from(b64, "base64")); });
  await ctx.route("http://127.0.0.1:9/storage/v1/object/public/card-photos/**", (r) => {
    const p = decodeURIComponent(new URL(r.request().url()).pathname.replace("/storage/v1/object/public/card-photos/", ""));
    const body = photos.get(p);
    return body ? r.fulfill({ status: 200, contentType: "image/jpeg", body, headers: { "Access-Control-Allow-Origin": "*" } }) : r.fulfill({ status: 404, body: "" });
  });
  await ctx.route("https://cdn.jsdelivr.net/npm/@supabase/**", (r) => r.fulfill({ contentType: "text/javascript", body: mock }));
  await ctx.route("https://fonts.googleapis.com/**", (r) => r.fulfill({ contentType: "text/css", body: "" }));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { H.failures++; console.log("FAIL page error: " + e.message); });
  await page.goto(base + (opts.path || "/index.html"));
  return page;
}
const tileButton = (page, name) => page.locator(".tile", { hasText: name }).locator(".foot button").first();
const q1 = async (sql) => (await pool.query(sql)).rows[0];
  H.pool = pool; H.asUser = asUser; H.rpc = rpc; H.handle = handle; H.serve = serve; H.newBuyer = newBuyer; H.q1 = q1; H.ROOT = ROOT; H.WEB = WEB;
  H.ok = (cond, label) => { if (cond) console.log("ok   " + label); else { H.failures++; console.log("FAIL " + label); } };
  return H;
};
