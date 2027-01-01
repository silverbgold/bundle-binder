// The hidden visitor counter (web/visit.js) and its table in the weekly email. Needs no database: node tests/e2e/visit_run.js
const { chromium } = require("playwright"), fs = require("fs"), path = require("path");
let bad = 0; const ok = (c, l) => { console.log((c ? "ok   " : "FAIL ") + l); if (!c) bad++; };
(async () => {
  const js = fs.readFileSync(path.join(__dirname, "../../web/visit.js"), "utf8"), b = await chromium.launch(); let hits = [];
  const ctx = await b.newContext(); await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  await ctx.route("**/*", (r) => { const u = r.request().url(); if (/count_visitor/.test(u)) { if (r.request().method() === "POST") hits.push(r.request().postData()); return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } }); }
    r.fulfill({ contentType: "text/html", body: `<script>window.BB_CONFIG={supabaseUrl:"https://db.test",supabaseAnonKey:"k"}</script><script>${js}</script>` }); });
  const p = await ctx.newPage(), go = async (u) => { await p.goto(u); await p.waitForTimeout(250); };
  await go("https://brickroomhq.com/brick.html"); await go("https://brickroomhq.com/brick.html"); await go("https://brickroomhq.com/shop.html");
  ok(hits.length === 1 && hits[0] === "{}", "a browser counts once a day however many pages it opens, and sends nothing about itself");
  await p.evaluate(() => localStorage.setItem("bb_visit", "1/1/2020")); await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await p.waitForTimeout(250);
  ok(hits.length === 2, "the next day it counts again, even in a tab left open");
  await go("https://preview.test/brick.html"); ok(hits.length === 2, "test copies of the site aren't counted"); await b.close();
  const { render } = await import("data:text/javascript," + encodeURIComponent(fs.readFileSync(path.join(__dirname, "../../supabase/functions/weekly-summary/render.js"), "utf8")));
  const d = { from: "2026-12-28T05:00:00Z", to: "2027-01-04T05:00:00Z", week: {}, before: {}, now: { buyers: 1, stores: 0 }, stores: [], upcoming: [], feedback: [] };
  const v = [{ day: "2026-12-31", visitors: null, home_views: 23 }, { day: "2027-01-01", visitors: 40, home_views: 8 }, { day: "2027-01-02", visitors: 61, home_views: 0 }];
  const m = render({ ...d, visits: v, visits_before: [{ day: "2026-12-27", visitors: null, home_views: null }] }, "https://x.test");
  ok(/Fri, Jan 1<\/td><td[^>]*>40<\/td><td[^>]*>8</.test(m.html) && /Thu, Dec 31<\/td><td[^>]*>–<\/td><td[^>]*>23</.test(m.html) && m.html.includes("Average 51 a day.") && m.text.includes("- Sat, Jan 2: 61"), "the email lists visitors for each day");
  ok(render({ ...d, visits: v, visits_before: [{ day: "2026-12-27", visitors: 20 }] }, "").html.includes("compared with 20 the week before"), "and compares with the week before once there is one");
  ok(!/Visitors each day|undefined|NaN/.test(render(d, "").html), "and the section is left out when there's nothing to show");
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, m.html);
  console.log(bad ? bad + " FAILED" : "ALL VISITOR TESTS PASSED"); process.exit(bad ? 1 : 0);
})();
