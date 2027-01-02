// End-to-end test of Brick Builder: real pages in a browser, real Postgres with schema.sql + brick.sql.
// Usage: PGHOST=<socket dir> PGPORT=<port> node brick_run.js
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs"), os = require("os");
const { execFileSync } = require("child_process");
const DB = "bb_brick_e2e";
const H = require("./harness")(DB);
const { pool, serve, newBuyer, q1, ok } = H;
const ADMIN = "00000000-0000-0000-0000-00000000000a";
const SALE = "5a1e0000-0000-0000-0000-0000000000e1";

function psql(args, input) { return execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-q", ...args], { input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }); }
function setupDb() {
  psql(["-d", "postgres", "-c", `drop database if exists ${DB}`, "-c", `create database ${DB}`]);
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/tests/stubs.sql")]);
  psql(["-d", DB], "grant all on all tables in schema public to anon, authenticated, service_role; alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant usage on sequences to anon, authenticated;");
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/schema.sql")]);
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/brick.sql")]);
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/seller_invites.sql")]);
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/stores.sql")]);
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/seller_applications.sql")]);
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/page_views.sql")]);
  psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/weekly_summary.sql")]);
  for (const f of ["discord", "ask", "own_claims", "round2", "round3", "round4", "round5", "round6", "round7"]) psql(["-d", DB, "-f", path.join(H.ROOT, "supabase/" + f + ".sql")]);
  psql(["-d", DB], `
    grant usage on all sequences in schema public to anon, authenticated;
    insert into admins values ('${ADMIN}');
    update settings set shop_mode = 'brick', brick_name = 'Brick Builder', pay = '{"venmo":"brick-elite","cashapp":"brickelite","other":"Cash at the card show","zelle":"brick@example.com","paypal":"paypal.me/brickelite"}';
    insert into sales (id, name, format, per_board, opens_at, closes_at, published) values ('${SALE}', '$2 box · Friday', 'abck', 9, now() - interval '1 hour', now() + interval '3 days', true);
    insert into boards (id, sale_id, num) values ('b0a20000-0000-0000-0000-0000000000e1', '${SALE}', 1), ('b0a20000-0000-0000-0000-0000000000e2', '${SALE}', 2);
    insert into sale_cards (id, sale_id, board_id, spot, num, front_path, back_path, title)
      select ('c0000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, '${SALE}',
             case when n <= 9 then 'b0a20000-0000-0000-0000-0000000000e1'::uuid else 'b0a20000-0000-0000-0000-0000000000e2'::uuid end,
             case when n <= 9 then n else n - 9 end, n, 'https://cards.test/f' || n || '.svg', 'https://cards.test/b' || n || '.svg', 'Test card ' || n
        from generate_series(1, 12) n;
    insert into sales (name, format, opens_at, closes_at, published) values ('Sunday 50¢ drop', 'abck', now() + interval '2 days', now() + interval '5 days', true);
    insert into imported_stacks (x_handle, spot, cards, total_cents, paid) values ('danx', 'B7', '[{"label": "1983 Topps Nolan Ryan", "cents": 500}]', 500, true);`);
}
function svg(n, back) {
  const hue = (n * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="315" height="440"><rect width="315" height="440" rx="14" fill="#111"/><rect x="10" y="10" width="295" height="420" rx="10" fill="hsl(${hue} 55% ${back ? 25 : 45}%)"/>`
    + `<text x="157" y="230" font-family="Arial" font-size="${back ? 34 : 64}" font-weight="700" fill="#fff" text-anchor="middle">${back ? "BACK " + n : "#" + n}</text></svg>`;
}
async function buyer(browser, base, mock, opts) {
  const page = await newBuyer(browser, base, mock, Object.assign({ path: "/brick.html" }, opts || {}));
  await page.context().route("https://cards.test/**", (r) => { const m = r.request().url().match(/\/(f|b)(\d+)\.svg/); return r.fulfill({ contentType: "image/svg+xml", body: svg(+m[2], m[1] === "b") }); });
  return page;
}
async function signUp(page, email, handle) {
  await page.waitForSelector("#authform");
  await page.click('[data-act="auth-mode"][data-m="up"]');
  await page.fill("#a-email", email); await page.fill("#a-pass", "secret-pass"); await page.fill("#a-handle", handle);
  await page.click('#authform button[type="submit"]');
  await page.waitForSelector(".bk-tabs");
}
async function Jx(browser, base, mock, tok) { const p = await buyer(browser, base, mock, { path: "/brick.html?stopalerts=" + tok }); await p.waitForFunction(() => /Alert emails are off/.test((document.getElementById("toast") || {}).textContent || "")); await p.context().close(); }
const gotIt = (page) => page.waitForSelector(".gotit .gt", { timeout: 8000 }).then(() => true, () => false);

(async () => {
  setupDb();
  const { srv, port, mock } = await serve();
  const base = "http://127.0.0.1:" + port;
  const browser = await chromium.launch();

  // Ann (computer): sign up, open the sale, zoom a board, claim card 3 with B
  const A = await buyer(browser, base, mock);
  await A.waitForSelector("#authform");
  ok(!(await A.textContent("body")).includes("Continue with X") && (await A.$("#authform")) !== null, "landing asks buyers to sign in by email; Continue with X stays hidden until it's switched on");
  await signUp(A, "ann@example.com", "ann");
  ok((await q1("select handle, spot from profiles where email = 'ann@example.com'")).handle === "ann", "signing up makes Ann's profile");
  ok((await A.locator(".bk-tabs button").allTextContents()).join("|").replace(/\s+/g, " ").trim() === "Upcoming|Open Stacks|Stores|My Stack|Alerts|FAQ / Help|Account|Feedback", "eight tabs: Upcoming, Open Stacks, Stores, My Stack, Alerts, FAQ / Help, Account, Feedback");
  await A.click('[data-act="tab"][data-tab="upcoming"]');
  ok((await A.textContent("#main")).includes("Sunday 50¢ drop") && (await A.locator("#main [data-countdown]").count()) === 1, "Upcoming Releases shows the next drop with a countdown");
  await A.click('[data-act="tab"][data-tab="open"]');
  await A.click('[data-act="sale"]'); await A.waitForSelector(".bthumb");
  ok((await A.locator(".bthumb").count()) === 2, "the sale shows its board thumbnails");
  await A.click('.bthumb >> nth=0'); await A.waitForSelector(".zoom .ctile");
  ok((await A.locator(".zoom .ctile").count()) === 9, "a computer starts with the full 3×3 board");
  await A.click('.ctile[data-card="c0000000-0000-0000-0000-000000000003"] .cimg'); await A.waitForSelector(".mcard .lbtn");
  ok((await A.locator(".mcard .lbtn").allTextContents()).map((t) => t.trim()).join("|") === "A$2.00|B$1.00|C$0.50|Cleanup$0.15 eachAll 9 cards left on this board, up to $1.35", "tapping a card opens it bigger with A $2 / B $1 / C 50¢ / Cleanup 15¢ each, and how many cards the cleanup would cover");
  ok((await q1("select count(*)::int n from claims")).n === 0, "opening a card doesn't claim it");
  await A.click('.mcard [data-act="flip"]');
  ok(await A.locator(".flipper.flipped").count() === 1, "Flip to back turns the card over");
  await A.click('.mcard [data-act="flip"]');
  await A.evaluate(() => { const m = document.querySelector('.ctile[data-card="c0000000-0000-0000-0000-000000000003"] .cimg'); document.querySelector('.mcard [data-act="mclose"]').click(); m.click(); document.querySelector('.lbtn[data-l="B"]').click(); });
  await A.waitForTimeout(400);
  ok((await q1("select count(*)::int n from claims")).n === 0, "a double tap on a card doesn't claim the letter that lands under the finger");
  await A.screenshot({ path: path.join(__dirname, "shot-brick-card.png") });
  await A.click('.lbtn[data-l="B"]');
  ok(await gotIt(A), "tapping a letter claims at once: YOU GOT IT!, with no confirm screen and no countdown");
  ok((await A.locator(".confirm, #cdown, .mcard").count()) === 0, "nothing else to tap");
  await A.waitForTimeout(600);
  ok((await A.textContent("#side .big")) === "$0.00" && (await A.textContent("#side .pend")) === "Pending if these hold: $1.00", "a B isn't certain yet, so the total stays $0.00 with $1.00 pending under it");
  await A.screenshot({ path: path.join(__dirname, "shot-brick-board.png") });

  // Bob (phone): sees B @ann on card 3, tops it with A; Ann gets an outbid alert
  const Bp = await buyer(browser, base, mock, { context: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } });
  await signUp(Bp, "bob@example.com", "bob");
  await Bp.click('[data-act="sale"]'); await Bp.waitForSelector(".bthumb"); await Bp.click('.bthumb >> nth=0'); await Bp.waitForSelector(".zoom .ctile");
  ok((await Bp.locator(".zoom .ctile").count()) === 4, "a phone starts with 4 cards at a time");
  ok((await Bp.textContent('.ctile[data-card="c0000000-0000-0000-0000-000000000003"] .cstate')).includes("B @ann"), "card 3 shows the top letter and who holds it (B @ann)");
  await Bp.waitForTimeout(450); await Bp.screenshot({ path: path.join(__dirname, "shot-brick-phone.png") });
  await Bp.click('.ctile[data-card="c0000000-0000-0000-0000-000000000003"] .cimg'); await Bp.waitForSelector(".mcard .lbtn");
  await Bp.waitForTimeout(400);
  ok(await Bp.locator('.lbtn[data-l="B"]').isDisabled() && await Bp.locator('.lbtn[data-l="C"]').isDisabled() && await Bp.locator('.lbtn[data-l="K"]').isDisabled() && !(await Bp.locator('.lbtn[data-l="A"]').isDisabled()), "only letters that can beat B are offered (A)");
  await Bp.click('.lbtn[data-l="A"]');
  ok(await gotIt(Bp), "Bob's A: YOU GOT IT!");
  ok((await Bp.textContent("#topbar .tb-total")).includes("$2.00") && !(await Bp.textContent("#topbar")).includes("pending"), "an A counts in the total right away, because nobody can beat it");
  await A.waitForFunction(() => /Outbid!/.test((document.getElementById("toast") || {}).textContent || ""), null, { timeout: 12000 }).then(() => ok(true, "Ann gets an outbid alert"), () => ok(false, "Ann gets an outbid alert"));
  ok((await A.textContent("#side .big")) === "$0.00" && (await A.locator("#side .pend").count()) === 0, "the bumped claim comes off Ann's running total");
  await A.click('[data-act="unzoom"]');
  await A.click('[data-act="tab"][data-tab="stack"]');
  ok((await A.textContent("#main")).includes("Taken by someone else (1)") && !(await A.textContent("#main")).includes("Raise") && (await A.locator("#main .crow.bumped").count()) === 1, "My Stack says the card is taken, with no Raise button, because nothing beats an A");
  const stackWith = async (rows) => { for (const [who, letter, cents] of rows) await pool.query("insert into claims (sale_id, board_id, card_id, user_id, letter, cents, confirmed_at, locks_at) select c.sale_id, c.board_id, c.id, p.user_id, $2, $3, clock_timestamp() - interval '9 seconds', now() - interval '6 seconds' from sale_cards c, profiles p where c.id = 'c0000000-0000-0000-0000-000000000006' and p.handle = $1", [who, letter, cents]); await A.waitForTimeout(6600); return A.textContent("#main"); };
  const st1 = await stackWith([["ann", "C", 50], ["ann", "B", 100]]);
  ok(!st1.includes("Bumped (") && st1.includes("Leading now (1)"), "raising your own claim from C to B shows it once, as leading");
  await pool.query("delete from claims where card_id = 'c0000000-0000-0000-0000-000000000006'");
  const st2 = await stackWith([["ann", "C", 50], ["bob", "B", 100]]);
  ok(st2.includes("Bumped (1)") && (await A.locator('#main .crow.bumped [data-act="goto"]:has-text("Raise")').count()) === 1 && st2.includes("You still have a chance"), "a card topped with a B is bumped, says there's still a chance, and has a Raise button");
  const stF = await stackWith([["ann", "A", 200]]);
  ok(stF.includes("Full claim (1)") && !stF.includes("Bumped (") && (await A.textContent("#main .crow .chip.bad")) === "Full claim", "once raised to an A it leaves the Bumped list and shows as a Full claim, in red");
  await pool.query("delete from claims where card_id = 'c0000000-0000-0000-0000-000000000006' and letter in ('A', 'B', 'C')");
  await pool.query("delete from claims where card_id = 'c0000000-0000-0000-0000-000000000006'");
  const st3 = await stackWith([["ann", "K", 15]]);
  const nC = +(/(\d+) cards so far/.exec(st3) || [])[1];
  ok(nC > 1 && (await A.textContent(".stackhead .pend")).includes("$" + (nC * 0.15).toFixed(2)), "the cleanup cards count as pending");
  await pool.query("delete from claims where card_id = 'c0000000-0000-0000-0000-000000000006'");
  await A.click('[data-act="tab"][data-tab="open"]'); await A.click('[data-act="sale"]'); await A.waitForSelector(".bthumb");
  await A.screenshot({ path: path.join(__dirname, "shot-letters.png") });
  ok((await A.textContent(".salehead .lkey")).includes("Nobody can beat it") && (await A.locator(".salehead .lkey li").count()) === 4 && (await A.textContent(".salehead .lkey")).includes("Cleanup 15¢ each"), "the sale page explains each letter next to its price");
  ok((await A.locator(".bthumb >> nth=0").locator(".bl.t-full").count()) === 1 && (await A.locator(".st-taken").count()) === 1, "on the board list an A is blacked out with an X");
  ok((await A.locator(".bthumb >> nth=0").locator(".eye").count()) === 1 && (await A.locator(".bthumb >> nth=1").locator(".eye").count()) === 0, "a board you opened gets the eye");
  await A.click('[data-act="unseen"][data-v="1"]');
  ok((await A.locator(".bthumb").count()) === 1 && (await A.textContent(".bthumb")).includes("Board 2"), "Not viewed yet leaves only the other board");
  await A.click('[data-act="unseen"][data-v="0"]');
  await A.check('.bwrap >> nth=1 >> [data-done]');
  ok((await A.locator(".bwrap.done").count()) === 1 && (await A.textContent('[data-act="unseen"][data-v="1"]')).includes("(0)") && (await A.locator(".zoom").count()) === 0, "Mark as viewed grays the board out without opening it");
  await A.screenshot({ path: path.join(__dirname, "shot-viewed.png") });
  await A.uncheck('.bwrap >> nth=1 >> [data-done]');
  // borders: B orange, C green, cleanup purple, no claim plain; and the cleanup strip
  await pool.query("insert into claims (sale_id, board_id, card_id, user_id, letter, cents, confirmed_at, locks_at) select c.sale_id, c.board_id, c.id, p.user_id, v.l, v.p, now() - interval '9 seconds', now() - interval '9 seconds' from (values (1, 'B', 100), (2, 'C', 50), (4, 'K', 15)) v(n, l, p) join sale_cards c on c.num = v.n and c.sale_id = $1 join profiles p on p.handle = 'bob'", [SALE]);
  await A.waitForSelector(".bthumb .kstrip");
  const look = await A.evaluate(() => [...document.querySelectorAll(".bthumb")[0].querySelectorAll(".bcell")].map((x) => (x.className.match(/\bt-(\w+)/) || ["", "plain"])[1] + (x.querySelector(".bl") ? x.querySelector(".bl").textContent : "")).join(","));
  ok(look === "bB,cC,full✕,k,k,k,k,k,k" && (await A.locator(".bthumb >> nth=1").locator(".t-b,.t-c,.t-k,.t-full,.kstrip").count()) === 0, "B, C, X and cleanup each look different; an unclaimed board stays plain");
  ok((await A.textContent(".bthumb .kstrip")) === "CLEANUP INITIATED", "the board list says CLEANUP INITIATED");
  await A.click(".bthumb >> nth=0"); await A.waitForSelector(".zoom .kstrip");
  const clear = await A.evaluate(() => { const k = document.querySelector(".zoom .lkey").getBoundingClientRect(), s = document.querySelector(".zoom .kstrip").getBoundingClientRect(); return [...document.querySelectorAll(".zoom .cimg")].every((c) => { const r = c.getBoundingClientRect(); return (r.right <= k.left || r.bottom <= k.top) && r.top >= s.bottom; }); });
  ok(clear, "on an open board the letter key sits beside the cards and the strip above them, covering nothing");
  await A.waitForTimeout(400); await A.screenshot({ path: path.join(__dirname, "shot-cleanup.png") });
  await Bp.waitForSelector(".zoom .kstrip"); await Bp.waitForTimeout(500); await Bp.screenshot({ path: path.join(__dirname, "shot-cleanup-phone.png") });
  await A.click('[data-act="unzoom"]');
  await pool.query("delete from claims where card_id <> 'c0000000-0000-0000-0000-000000000003'"); await A.waitForSelector(".bthumb .kstrip", { state: "detached" });
  await A.screenshot({ path: path.join(__dirname, "shot-brick-stack.png"), fullPage: true });

  // swiping, and nothing to cancel
  await Bp.keyboard.press("ArrowRight"); await Bp.waitForTimeout(300);
  ok((await Bp.locator(".zoom .ctile").first().getAttribute("data-card")) === "c0000000-0000-0000-0000-000000000005", "swiping (or →) shows the next cards on the board");
  await Bp.click('.ctile[data-card="c0000000-0000-0000-0000-000000000005"] .cimg'); await Bp.waitForSelector(".mcard");
  await Bp.click('[data-act="cnext"]');
  ok((await Bp.textContent(".mcard .row2 b")).includes("Card #6"), "the arrow on an open card goes to the next card");
  await Bp.screenshot({ path: path.join(__dirname, "shot-card-nav.png") });
  await Bp.evaluate(() => { const m = document.querySelector(".mcard"), t = (type, x) => { const o = new Touch({ identifier: 1, target: m, clientX: x, clientY: 300 }); m.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === "touchstart" ? [o] : [], changedTouches: [o] })); }; t("touchstart", 100); t("touchend", 250); });
  ok((await Bp.textContent(".mcard .row2 b")).includes("Card #5"), "and a swipe goes back");
  await Bp.keyboard.press("ArrowLeft"); await Bp.keyboard.press("ArrowLeft");
  ok((await Bp.textContent(".mcard .row2 b")).includes("Card #3") && (await Bp.locator('.lbtn[data-l="K"]:not([disabled])').count()) === 0, "a cleanup can't be started from a card that already has an A");
  await Bp.keyboard.press("ArrowRight"); await Bp.keyboard.press("ArrowRight");
  ok((await Bp.textContent(".mcard .row2 b")).includes("Card #5"), "arrow keys move between cards too");
  await Bp.click('.mcard [data-act="mclose"]');

  // the buyer registration link
  const Jn = await buyer(browser, base, mock, { path: "/join" });
  await Jn.waitForSelector("#a-handle");
  ok(new URL(Jn.url()).pathname === "/brick.html" && (await Jn.textContent("#authform")).includes("Create free account"), "/join opens the buyer “Create free account” form");
  await Jn.evaluate(() => localStorage.setItem("bk-browse", "1")); await Jn.goto(base + "/register"); await Jn.waitForSelector("#a-handle");
  ok(true, "/register works too, even for someone who was browsing");
  await Jn.fill("#a-email", "joiner@example.com"); await Jn.fill("#a-pass", "secret-pass"); await Jn.fill("#a-handle", "joiner"); await Jn.click('#authform button[type="submit"]'); await Jn.waitForSelector(".bk-tabs");
  ok((await q1("select handle from profiles where email = 'joiner@example.com'")).handle === "joiner", "signing up through the link makes the buyer's account");
  await Jn.goto(base + "/join"); await Jn.waitForSelector(".bk-tabs");
  ok((await Jn.locator("#authform").count()) === 0, "a signed-in buyer who opens the link goes to the shop");
  await Jn.context().close();
  await pool.query("delete from profiles where email = 'joiner@example.com'");

  // X sign-in: an open stack from Brick's X sales is already waiting
  const D = await buyer(browser, base, mock);
  const danX = require("crypto").randomUUID(); await pool.query(`insert into auth.identities (user_id, provider, identity_data) values ('${danX}', 'x', '{"user_name": "DanX"}')`);
  await D.evaluate((id) => { localStorage.setItem("mock-x", "DanX"); localStorage.setItem("mock-x-id", id); localStorage.setItem("mock-xlogin", "1"); }, danX);
  const dUrl = D.url().replace(/[?#].*$/, "");
  await D.goto(dUrl + "?error=server_error&error_code=unexpected_failure&error_description=Error+getting+user+email+from+external+provider#error=server_error"); await D.waitForSelector("#x-fail");
  ok((await D.textContent("#x-fail")).includes("didn’t share an email") && (await D.$("#a-handle")) !== null && !D.url().includes("error"), "when X shares no email, the buyer is told and sees the email sign-up form");
  await D.goto(dUrl + "?error=access_denied&error_description="); await D.waitForSelector("#x-fail");
  ok((await D.textContent("#x-fail")).includes("canceled"), "backing out of X says so");
  await D.goto(dUrl + "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"); await D.reload(); await D.waitForSelector("#toast:not([hidden])");
  ok((await D.textContent("#toast")).includes("email link") && (await D.$("#x-fail")) === null, "an expired email link still says that");
  await D.goto(dUrl); await D.waitForSelector('[data-act="x-login"]');
  await D.click('[data-act="x-login"]'); await D.waitForSelector(".bk-tabs", { timeout: 10000 });
  await D.click('[data-act="tab"][data-tab="stack"]');
  ok((await D.textContent(".paidahead")).includes("$5.00") && (await D.textContent(".paidahead")).includes("won’t be billed") && (await D.textContent(".stackinfo")).includes("You can carry this stack until"), "a paid-ahead X stack shows its balance, and how long the stack can be carried");
  ok((await D.textContent("#main")).includes("B7") && (await D.textContent("#main")).includes("1983 Topps Nolan Ryan") && (await D.textContent("#side .big")).includes("$5.00"), "Continue with X finds Dan's open X stack: spot B7, $5.00 running total");
  ok((await D.textContent("#main")).includes("No shipping deposit"), "imported X stacks skip the deposit");

  // feedback goes to Brick
  await D.click('[data-act="tab"][data-tab="feedback"]'); await D.fill("#fb", "Love the new site!"); await D.click('[data-act="feedback"]'); await D.waitForTimeout(500);
  ok((await q1("select handle, message from feedback")).message === "Love the new site!", "Feedback reaches Brick");
  ok((await D.locator("#fb2").count()) === 0, "the Feedback tab shows one box, not two");
  for (const tb of ["upcoming", "open", "stores", "stack", "alerts", "faq", "account"]) { await D.click('.bk-tabs [data-tab="' + tb + '"]'); if ((await D.locator("#fb2").count()) !== 1) ok(false, "feedback box at the end of " + tb); }
  await D.selectOption("#fb2-topic", "Payments"); await D.fill("#fb2", "Please add PayPal"); await D.click('.bk-tabs [data-tab="faq"]');
  ok((await D.inputValue("#fb2")) === "Please add PayPal", "the box at the end of the page keeps what you typed when you switch tabs");
  await D.click('[data-act="feedback"]'); await D.waitForFunction(() => document.getElementById("fb2").value === "");
  ok((await q1("select topic from feedback where message = 'Please add PayPal'")).topic === "Payments", "the feedback box at the end of every page sends too, with its topic");
  // nothing open: the next drop counts down with a button to Upcoming; closed sales show whole cards and price pills
  await D.click('.bk-tabs [data-tab="open"]');
  ok((await D.locator(".salecard .sc-card").count()) >= 1 && (await D.locator(".salecard .pill").count()) >= 4, "sale cards show whole cards and price pills");
  ok(await D.evaluate(() => { const n = document.querySelector(".bk-tabs").getBoundingClientRect(), l = document.querySelector(".bk-layout").getBoundingClientRect(); return Math.abs(n.left - l.left) < 2 && Math.abs(n.right - l.right) < 2; }), "the menu lines up with the content and the sidebar");
  await D.screenshot({ path: path.join(__dirname, "shot-open-stacks.png"), fullPage: true });
  await D.setViewportSize({ width: 390, height: 844 }); await D.locator("#fbfoot").scrollIntoViewIfNeeded();
  ok(await D.evaluate(() => document.documentElement.scrollWidth <= 391), "the feedback box fits a phone screen");
  await D.screenshot({ path: path.join(__dirname, "shot-feedback-foot.png") }); await D.setViewportSize({ width: 1280, height: 1000 });

  // close the sale: Bob wins card 3, leftovers land in the archive; Ann buys one
  await pool.query(`update claims set confirmed_at = confirmed_at - interval '1 minute'; update sales set closes_at = now() - interval '1 second' where id = '${SALE}'`);
  await A.click('[data-act="tab"][data-tab="open"]'); await A.click('[data-act="tab"][data-tab="archive"]');
  await A.waitForSelector(".atile");
  ok((await q1(`select status from sales where id = '${SALE}'`)).status === "closed" && (await q1("select h.handle from sale_cards c join profiles h on h.user_id = c.winner where c.num = 3")).handle === "bob", "the sale closed on time by itself; Bob won card 3");
  ok((await A.locator(".atile").count()) === 11, "the 11 unclaimed cards are searchable leftovers");
  await A.click('.bk-tabs [data-tab="open"]');
  ok((await A.locator(".nodrop .btn.primary").count()) === 1 && !(await A.textContent("#main")).includes("No sales are open"), "with nothing open, the box shows what's next and a button");
  await A.click('#main .row2 [data-tab="archive"]'); await A.waitForSelector(".atile");
  await A.fill("#aq", "card 12"); await A.waitForTimeout(700);
  ok((await A.locator(".atile").count()) === 1, "searching the archive finds one card");
  await A.click('.atile [data-act="buy"][data-ship="0"]'); await A.waitForTimeout(800);
  ok((await q1("select status from sale_cards where num = 12")).status === "archive_sold", "Ann adds a leftover to her Brick");

  // alerts: what happened shows on the site; emails are off until ticked
  await A.click('.bk-tabs [data-tab="alerts"]'); await A.waitForSelector(".alertlist li");
  ok((await A.textContent(".alertlist")).includes("You were outbid on card #3") && (await A.locator("[data-alert]").count()) === 4 && (await A.locator("[data-alert]:checked").count()) === 0, "the Alerts tab lists Ann's outbid and offers four email choices, all off");
  await A.check('[data-alert="new_sale"]'); await A.check('[data-alert="claims"]'); await A.waitForTimeout(400);
  ok(JSON.stringify((await q1("select prefs->'alerts' a from profiles where handle = 'ann'")).a) === JSON.stringify({ soon: false, claims: true, invoice: false, new_sale: true }), "ticked choices are saved");
  await A.screenshot({ path: path.join(__dirname, "shot-alerts.png") });
  const tok = (await q1("select alert_token t from profiles where handle = 'ann'")).t;
  await Jx(browser, base, mock, tok); ok(JSON.stringify((await q1("select prefs->'alerts' a from profiles where handle = 'ann'")).a) === "{}", "the Stop these emails link works without signing in");
  await A.click('.bk-tabs [data-tab="open"]');

  // invoices: Bob's arrives after the seller sends it
  await pool.query(`select set_config('request.jwt.claim.sub', '${ADMIN}', false); select admin_send_invoices(array(select id from invoices))`);
  await Bp.reload(); await Bp.waitForSelector(".bk-tabs"); await Bp.click('[data-act="tab"][data-tab="account"]');
  await Bp.waitForSelector(".inv");
  ok((await Bp.textContent(".inv")).includes("$12.00") && (await Bp.textContent(".inv")).includes("Unpaid"), "Bob sees his invoice: $2 card + $10 deposit, unpaid");
  await Bp.click(".inv summary");
  ok((await Bp.locator('.inv a[href*="venmo.com/brick-elite"]').count()) === 1 && (await Bp.textContent(".inv")).includes("Cash at the card show") && (await Bp.textContent(".inv")).includes("stack number"), "the invoice lists Brick's Venmo / Cash App / Zelle and asks for the stack number in the note");
  ok(/paypalme\/brickelite\/\d+\.\d\d$/.test(await Bp.getAttribute('.inv a[href*="paypal.com"]', "href")), "the invoice has a PayPal button for the exact amount, even when the seller typed a full paypal.me link");
  ok((await Bp.evaluate(() => document.documentElement.scrollWidth)) <= 390, "fits a phone screen");

  /* ---------------- seller side ---------------- */
  const S = await buyer(browser, base, mock, { path: "/seller/" });
  await S.waitForSelector("#login"); await S.fill("#login input[type=email]", "seller@example.com"); await S.fill("#login input[type=password]", "test-password"); await S.click("#login button[type=submit]");
  await S.waitForSelector('[data-act="tab"][data-tab="sales"]');
  ok((await S.getAttribute('[data-act="tab"][data-tab="sales"]', "aria-pressed")) === "true" && (await S.locator('[data-act="tab"][data-tab="orders"]').count()) === 0, "in Brick mode the dashboard opens on Stack sales (bundle orders tab hidden)");
  await S.waitForSelector('[data-bk="create"]');
  ok((await S.textContent("#main")).includes("$2 box · Friday"), "the sales list shows the existing sale");

  // Create stack sale: one button, name, times (ET), prices, cards per board, a folder of front/back scans
  const scans = [];
  for (let n = 1; n <= 6; n++) {
    const p = path.join(__dirname, `shot-scan-${String(n).padStart(2, "0")}.png`);
    const url = await S.evaluate((n) => { const c = document.createElement("canvas"); c.width = 315; c.height = 440; const x = c.getContext("2d"); x.fillStyle = n % 2 ? "#2a6" : "#555"; x.fillRect(0, 0, 315, 440); x.fillStyle = "#fff"; x.font = "bold 60px Arial"; x.fillText((n % 2 ? "F" : "B") + Math.ceil(n / 2), 90, 240); return c.toDataURL("image/png"); }, n);
    require("fs").writeFileSync(p, Buffer.from(url.split(",")[1], "base64")); scans.push(p);
  }
  await S.click('[data-bk="create"]'); await S.waitForSelector('[data-wz="name"]');
  await S.fill('[data-wz="name"]', "Seller test drop");
  await S.click('[data-bk="preset"][data-c="200"]');
  ok((await S.inputValue('[data-wz="a"]')) === "2.00" && (await S.inputValue('[data-wz="b"]')) === "1.00" && (await S.inputValue('[data-wz="c"]')) === "0.50" && (await S.inputValue('[data-wz="per"]')) === "9", "the $2 box preset sets A $2 · B $1 · C 50¢ and a 3×3 board");
  ok((await S.locator('[data-wz="format"] option').allTextContents()).join("|") === "Full Price only|A & B|A, B & C|A, B, C and CLEANUP", "the claim style dropdown has the four options");
  const boxes = async (f) => { await S.selectOption('[data-wz="format"]', f); return S.evaluate(() => ["full", "a", "b", "c", "k"].filter((x) => document.querySelector('[data-wz="' + x + '"]')).join("")); };
  ok([await boxes("full"), await boxes("ab"), await boxes("abc"), await boxes("abck")].join("|") === "full|ab|abc|abck" && +(await S.inputValue('[data-wz="k"]')) < +(await S.inputValue('[data-wz="c"]')), "each style asks only for its own prices, and cleanup starts out cheaper than C");
  const openET = await S.evaluate(() => window.BBBrickAdmin._isoToET(new Date(Date.now() - 5 * 60000).toISOString()));
  await S.fill('[data-wz="opens"]', openET);
  await S.setInputFiles("#bk-files", scans);
  await S.waitForSelector(".pair");
  ok((await S.locator(".pair").count()) === 3 && (await S.textContent(".wzgrid ~ .row2, #main")).includes("3 cards (6 files, front + back)"), "6 scans pair up into 3 cards (file 1 front, file 2 back)");
  await S.click('[data-bk="swap"][data-i="2"]');
  await S.click('[data-bk="mv"][data-i="1"][data-d="-1"]');
  ok((await S.locator(".bpv").count()) === 1 && (await S.locator(".bpv .bpvg span").count()) === 3, "the boards preview shows one board with the 3 numbered cards");
  await S.click('[data-bk="save-sale"]');
  await S.waitForFunction(() => /Published Seller test drop: 3 cards on 1 board\./.test((document.getElementById("toast") || {}).textContent || ""), null, { timeout: 20000 });
  const made = await pool.query("select c.num, c.front_path <> '' f, c.back_path <> '' b, s.published, s.price_a_cents, s.per_board from sale_cards c join sales s on s.id = c.sale_id where s.name = 'Seller test drop' order by c.num");
  ok(made.rows.length === 3 && made.rows.every((r) => r.f && r.b && r.published && r.price_a_cents === 200 && r.per_board === 9), "publishing saved 3 numbered cards with fronts and backs, A $2, 9 per board");
  ok(Math.abs(Date.parse((await q1("select opens_at from sales where name = 'Seller test drop'")).opens_at) - (Date.now() - 5 * 60000)) < 120000, "the open time entered in ET is stored correctly");
  await A.click('[data-act="tab"][data-tab="open"]'); await A.waitForTimeout(400);
  await A.evaluate(() => location.reload()); await A.waitForSelector(".bk-tabs"); await A.click('[data-act="tab"][data-tab="open"]');
  ok((await A.textContent("#main")).includes("Seller test drop"), "buyers see the new sale live in Open Stacks");
  await S.screenshot({ path: path.join(__dirname, "shot-seller-sale.png"), fullPage: true });

  // Binder pages: each photo is a board, each card on it a spot
  const pagePhotos = [], drawn = [];
  for (let n = 1; n <= 2; n++) {
    const p = path.join(__dirname, `shot-page-${n}.png`);
    const res = await S.evaluate((n) => {
      const W = 848, H = 1100, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
      x.fillStyle = "#ecebe6"; x.fillRect(0, 0, W, H); x.strokeStyle = "#333"; x.lineWidth = 4;
      for (let i = 1; i < 3; i++) { x.beginPath(); x.moveTo(i * W / 3 + 6, 0); x.lineTo(i * W / 3 - 4, H); x.stroke(); x.beginPath(); x.moveTo(0, i * H / 3 - 5); x.lineTo(W, i * H / 3 + 3); x.stroke(); }
      const boxes = [];
      for (let k = 0; k < 9; k++) {
        const cw = 190, ch = 265, cx = (k % 3) * W / 3 + (W / 3 - cw) / 2 + ((k * 7) % 11) - 5, cy = Math.floor(k / 3) * H / 3 + (H / 3 - ch) / 2 + 10;
        x.fillStyle = `hsl(${(k * 40 + n * 20) % 360} 60% 40%)`; x.fillRect(cx, cy, cw, ch);
        x.fillStyle = "#fff"; x.font = "bold 70px Arial"; x.fillText(String(k + 1), cx + 70, cy + 160); boxes.push([cx / W, cy / H, cw / W, ch / H]);
      }
      return { url: c.toDataURL("image/png"), boxes };
    }, n);
    require("fs").writeFileSync(p, Buffer.from(res.url.split(",")[1], "base64")); pagePhotos.push(p); drawn.push(res.boxes);
  }
  await S.click('[data-bk="list"]'); await S.waitForSelector('[data-bk="create"]');
  await S.click('[data-bk="create"]'); await S.waitForSelector('[data-wz="name"]');
  await S.fill('[data-wz="name"]', "Page test drop"); await S.fill('[data-wz="opens"]', openET);
  await S.click('[data-bk="layout"][data-v="page"]');
  ok((await S.locator('[data-wz="per"]').count()) === 0 && (await S.locator('[data-wz="pairs"]').count()) === 0, "binder-page mode hides cards-per-board and front/back pairing");
  { // many full-size phone photos at once: Safari reloads the page if they are all open together, so only one may be open at a time
    const N = +(process.env.PHOTOS || 8), big = path.join(os.tmpdir(), "bk-big"); fs.mkdirSync(big, { recursive: true });
    const jpg = await S.evaluate(() => { const c = document.createElement("canvas"); c.width = 4032; c.height = 3024; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 4032, 3024); for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) { x.fillStyle = "hsl(" + (r * 4 + k) * 22 + " 70% 40%)"; x.fillRect(k * 1008 + 200, r * 756 + 80, 600, 600); } return c.toDataURL("image/jpeg", .8).split(",")[1]; });
    const list = []; for (let i = 0; i < N; i++) { list.push(path.join(big, i + ".jpg")); fs.writeFileSync(list[i], Buffer.from(jpg, "base64")); }
    await S.evaluate(() => { const D = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src"), live = new Set(); window.__peak = 0; Object.defineProperty(HTMLImageElement.prototype, "src", { configurable: true, get: D.get, set(v) { live.delete(this); this.addEventListener("load", () => { if (this.naturalWidth > 3000) { live.add(this); window.__peak = Math.max(window.__peak, live.size); } }, { once: true }); D.set.call(this, v); } }); });
    await S.selectOption('[data-pg="grid-all"]', "4x4"); const t0 = Date.now(); await S.setInputFiles("#bk-files", list);
    await S.click('[data-wz="name"]'); await S.keyboard.type(" kept", { delay: 60 });
    await S.waitForFunction((n) => document.querySelectorAll(".pgcard").length === n && document.querySelectorAll(".pgbox").length === n * 16 && !document.querySelector("#pgleft"), N, { timeout: 90000 });
    const m = await S.evaluate(() => ({ peak: window.__peak, shown: Math.max(...[...document.querySelectorAll("#pgrid img")].map((i) => i.naturalWidth)) }));
    console.log("     " + N + " photos of 12 MP: " + (Date.now() - t0) + " ms, most open at once " + m.peak + ", widest picture on the page " + m.shown);
    ok(m.peak === 1 && m.shown <= 900, "full-size photos are opened one at a time and only small copies are shown");
    ok((await S.inputValue('[data-wz="name"]')) === "Page test drop kept" && (await S.evaluate(() => document.activeElement.getAttribute("data-wz"))) === "name", "typing isn't interrupted while photos load");
    await S.reload(); await S.waitForSelector('[data-bk="create"]'); await S.click('[data-bk="create"]'); await S.waitForSelector('[data-wz="name"]');
    ok((await S.inputValue('[data-wz="name"]')) === "Page test drop kept" && (await S.inputValue('[data-pg="grid-all"]')) === "4x4" && (await S.inputValue('[data-wz="opens"]')) === openET, "if the page reloads, the form comes back as it was");
    await S.fill('[data-wz="name"]', "Page test drop"); fs.rmSync(big, { recursive: true });
  }
  const grids = () => S.$$eval('[data-pg="grid"]', (l) => l.map((x) => x.value).join()), settled = () => S.waitForFunction(() => document.querySelectorAll(".pgcard").length === 2 && !document.querySelector(".pgwait"), null, { timeout: 15000 });
  await S.selectOption('[data-pg="grid-all"]', "4x4"); await S.setInputFiles("#bk-files", pagePhotos); await settled();
  ok((await grids()) === "4x4,4x4", "a grid chosen before uploading is used on every photo");
  await S.selectOption('[data-pg="grid"][data-i="1"]', "2x2"); await S.waitForTimeout(300); await settled();
  ok((await grids()) === "4x4,2x2" && (await S.inputValue('[data-pg="grid-all"]')) === "4x4", "one photo can still have its own grid");
  { const was = S.viewportSize(); await S.setViewportSize({ width: 390, height: 844 }); await S.locator('[data-pg="grid-all"]').scrollIntoViewIfNeeded(); await S.waitForTimeout(200); await S.screenshot({ path: path.join(__dirname, "shot-grid-phone.png") }); await S.setViewportSize(was); }
  await S.selectOption('[data-pg="grid-all"]', "3x3"); await S.waitForTimeout(300); await settled(); ok((await grids()) === "3x3,3x3", "changing it after uploading updates them all at once");
  await S.waitForFunction(() => document.querySelectorAll(".pgbox").length === 18 && !document.querySelector(".pgwait"), null, { timeout: 15000 });
  ok((await S.textContent("#main")).includes("2 photos → 2 boards, 18 cards"), "two page photos become 2 boards of 9 cards, numbered 1–18 on the photos");
  { const U = await S.evaluateHandle(() => window.BBAdmin); await S.evaluate((A) => { const real = A.uploadBlob; let n = 0; window.__sends = 0; A.uploadBlob = async (x) => { if (++n === 1) throw new Error("network"); window.__sends++; return real(x); }; }, U); }
  await S.click('[data-bk="save-sale"]');
  await S.waitForFunction(() => /Published Page test drop: 18 cards on 2 boards\./.test((document.getElementById("toast") || {}).textContent || ""), null, { timeout: 20000 });
  const pg = await pool.query("select c.num, c.spot, b.num as board, c.front_path, s.per_board from sale_cards c join boards b on b.id = c.board_id join sales s on s.id = c.sale_id where s.name = 'Page test drop' order by c.num");
  const fr = pg.rows.map((r) => { const m = /^(.*)#box=([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)$/.exec(r.front_path); return m && { src: m[1], b: [+m[2], +m[3], +m[4], +m[5]] }; });
  ok(pg.rows.length === 18 && fr.every(Boolean) && pg.rows[9].board === 2 && pg.rows[9].spot === 1 && pg.rows[0].per_board === 9 && fr[0].src === fr[8].src && fr[0].src !== fr[9].src, "each card points at its board's one photo plus its box (card 10 is spot 1 on board 2)");
  const err = Math.max(...fr.map((f, i) => { const d = drawn[Math.floor(i / 9)][i % 9]; return Math.max(Math.abs(f.b[0] + f.b[2] / 2 - (d[0] + d[2] / 2)), Math.abs(f.b[1] + f.b[3] / 2 - (d[1] + d[3] / 2)), Math.abs(f.b[2] - d[2]) / 2, Math.abs(f.b[3] - d[3]) / 2); }));
  ok(err < 0.03, "the card finder boxes each card on the page (worst miss " + (err * 100).toFixed(1) + "% of the photo)");
  // the buyer side (same browser profile, so the uploaded photos load)
  const P = await S.context().newPage();
  await P.goto(base + "/brick.html"); await P.waitForSelector('.bk-tabs, #auth, .auth', { timeout: 15000 });
  if (await P.getByText("Browse the boards").count()) await P.getByText("Browse the boards").click();
  await P.click('[data-act="tab"][data-tab="open"]');
  await P.click('.salecard:has-text("Page test drop")'); await P.waitForSelector(".bphoto");
  ok((await P.locator(".bthumb .bphoto").count()) === 2 && (await P.locator(".bspot").count()) === 18, "buyers see each board as the photo itself, with all 18 cards marked on it");
  await P.evaluate(() => { document.querySelectorAll(".bphoto img").forEach((i) => { i._kept = true; }); });
  await P.waitForTimeout(3600);
  ok(await P.evaluate(() => { const l = Array.from(document.querySelectorAll(".bphoto img")); return l.length === 2 && l.every((i) => i._kept); }), "board photos stay in place when the sale refreshes, so the screen doesn't blink");
  await P.waitForFunction(() => [...document.querySelectorAll(".bphoto img")].every((i) => i.complete && i.naturalWidth > 0));
  await P.click(".bthumb >> nth=1"); await P.waitForSelector(".zphoto");
  ok((await P.locator(".zspot").count()) === 9 && (await P.textContent(".ztitle")).includes("Board 2"), "tapping a board opens its photo with 9 tappable cards");
  await P.screenshot({ path: path.join(__dirname, "shot-page-board.png") });
  await P.click('.zspot:has(.cnum:text-is("12"))'); await P.waitForSelector(".face.front svg.crop");
  ok((await P.locator(".face.front svg.crop image").getAttribute("href")).includes(fr[11].src.split("/").pop()), "tapping card 12 on the photo zooms in on just that card");
  await P.screenshot({ path: path.join(__dirname, "shot-page-card.png") });
  await P.keyboard.press("Escape"); await P.waitForTimeout(300);
  if (await P.locator(".modal, [data-act=\"close\"]").count()) await P.evaluate(() => { const b = document.querySelector('[data-act="close"]'); if (b) b.click(); });
  await P.click('[data-act="zmode"][data-m="cards"]'); await P.waitForSelector(".zgrid .ctile svg.crop");
  ok((await P.locator(".zgrid .ctile").count()) >= 4, "“Cards” shows the same board as separate card tiles cut from the photo");
  await P.close();

  // Seller logins: invite a new seller with a one-time link
  await S.click('[data-act="tab"][data-tab="settings"]'); await S.waitForSelector("#logins .loginlist");
  ok((await S.textContent("#logins")).includes("seller@example.com") || (await S.locator("#logins .loginlist li").count()) >= 1, "Settings lists the seller logins");
  ok((await S.getAttribute('[data-act="inv-kind"][data-k="store"]', "aria-pressed")) === "true", "invites default to “Runs their own store”");
  await S.fill("#inv-name", "Jordan"); await S.fill("#inv-email", "Jordan@Example.com"); await S.fill("#inv-store-name", "Jordan's Cards"); await S.click('[data-act="mk-invite"]');
  await S.waitForSelector("#inv-link");
  const link = await S.inputValue("#inv-link"), code = new URL(link).searchParams.get("invite");
  ok(/\/seller\/\?invite=[0-9a-f]{64}$/.test(link) && (await S.textContent("#logins")).includes("Open invites"), "“Create invite link” makes a one-time link and lists it under open invites");
  // someone else with the link can't use an invite locked to Jordan's email
  const Wr = await newBuyer(browser, base, mock, { path: "/seller/?invite=" + code });
  await Wr.waitForSelector("#invite"); await Wr.fill("#i-email", "mallory@example.com"); await Wr.fill("#i-pass", "password123"); await Wr.fill("#i-pass2", "password123"); await Wr.click('#invite button[type="submit"]');
  await Wr.waitForSelector("text=Invite didn’t work");
  ok((await Wr.textContent("body")).includes("This invite is for jordan@example.com"), "an invite for Jordan's email can't be used by a different email");
  await Wr.context().close();
  // old links to admin.html (and invites sent before the move) land on /seller with the invite kept
  const J = await newBuyer(browser, base, mock, { path: "/admin.html?invite=" + code });
  await J.waitForURL(/\/seller\/\?invite=/);
  ok(new URL(J.url()).pathname === "/seller/" && new URL(J.url()).searchParams.get("invite") === code, "an old admin.html invite link forwards to /seller with the invite kept");
  await J.waitForSelector("#invite");
  ok((await J.textContent("#invite")).includes("Create your seller account"), "the invite link opens “Create your seller account”");
  await J.fill("#i-email", "jordan@example.com"); await J.fill("#i-pass", "password123"); await J.fill("#i-pass2", "password124"); await J.click('#invite button[type="submit"]');
  ok((await J.textContent("#i-msg")).includes("don’t match"), "mismatched passwords are caught");
  await J.fill("#i-pass2", "password123"); await J.click('#invite button[type="submit"]');
  await J.waitForSelector('[data-act="tab"][data-tab="mystore"]');
  const jid = await J.evaluate(() => localStorage.getItem("mock-uid"));
  await pool.query("insert into auth.users (id, email) values ($1, 'jordan@example.com') on conflict do nothing", [jid]);
  ok(!!(await q1("select 1 from admins where user_id = '" + jid + "'")) && !(await J.evaluate(() => location.search.includes("invite"))), "the new seller lands in the dashboard as a seller (invite removed from the address)");
  ok(!!(await q1("select 1 from seller_invites where code = '" + code + "' and used_by = '" + jid + "'")), "the invite is marked used by the new seller");
  const JS = await q1("select s.* from admins a join sellers s on s.id = a.seller_id where a.user_id = '" + jid + "'");
  ok(JS && JS.name === "Jordan's Cards" && JS.slug === "jordan-s-cards", "the invite made Jordan's Cards and tied Jordan's login to it");
  ok((await J.locator('[data-act="tab"][data-tab="settings"]').count()) === 0 && (await J.locator('[data-act="tab"][data-tab="orders"]').count()) === 0 && (await J.textContent("header h1")).includes("Jordan's Cards"), "Jordan's dashboard is his store: no Settings or Orders, his store name on top");
  await J.waitForSelector('[data-bk="create"]');
  await J.click('.modeswitch a:has-text("Buying")'); await J.waitForSelector(".bk-tabs");
  ok(new URL(J.url()).pathname === "/brick.html" && (await J.textContent('.modeswitch [aria-current]')) === "Buying" && (await J.$("#authform")) === null, "a seller switches to Buying without signing in again");
  if (process.env.SHOTS) { await J.screenshot({ path: process.env.SHOTS + "/sw-buy.png" }); await J.setViewportSize({ width: 390, height: 844 }); await J.screenshot({ path: process.env.SHOTS + "/sw-buy-m.png" }); }
  await J.click('.modeswitch a:has-text("Selling")'); await J.waitForSelector('[data-bk="create"]');
  ok(new URL(J.url()).pathname === "/seller/" && (await J.textContent('.modeswitch [aria-current]')) === "Selling", "and back to Selling");
  if (process.env.SHOTS) { await J.screenshot({ path: process.env.SHOTS + "/sw-sell-m.png" }); await J.setViewportSize({ width: 1280, height: 900 }); await J.screenshot({ path: process.env.SHOTS + "/sw-sell.png" }); }
  await J.click('[data-act="tab"][data-tab="sales"]'); await J.waitForSelector(".paybox[open]");
  ok((await J.textContent(".paybox")).includes("Add how buyers pay you") && !(await J.textContent(".paybox")).includes("brick-elite"), "a new store is asked for its own payment info, and doesn't get the owner's");
  await pool.query("insert into sales (seller_id, name, opens_at, closes_at) values ($1, 'Jordan draft', now() + interval '1 day', now() + interval '2 days')", [JS.id]);
  await J.click('[data-act="tab"][data-tab="stacks"]'); await J.click('[data-act="tab"][data-tab="sales"]'); await J.click('tr:has-text("Jordan draft") [data-bk="open-sale"]'); await J.click('[data-bk="publish"]'); await J.waitForTimeout(300);
  ok(!(await q1("select published from sales where name = 'Jordan draft'")).published && (await J.$(".paybox[open]")) !== null, "a sale can't be published until the store has a way to be paid");
  await J.fill('.paybox [data-mp="paypal"]', "jordan@example.com"); await J.fill('.paybox [data-mp="other"]', "Apple Cash 555-0100"); await J.screenshot({ path: path.join(__dirname, "shot-paybox.png") }); await J.click('[data-st="save-pay"]'); await J.waitForSelector(".paybox", { state: "detached" });
  await J.click('[data-bk="publish"]'); await J.waitForSelector('[data-bk="unpublish"]');
  ok((await q1("select published from sales where name = 'Jordan draft'")).published && (await q1("select pay from sellers where id = '" + JS.id + "'")).pay.other === "Apple Cash 555-0100" && (await q1("select pay from settings")).pay.other === "Cash at the card show", "saving payment info fills in that store only, and the sale can go live");
  await J.click('[data-bk="list"]'); await J.waitForSelector(".paybox:not([open])");
  ok((await J.textContent(".paybox summary")).includes("Apple Cash"), "the Stack sales page shows the store's saved payment info");
  await pool.query("delete from sales where name = 'Jordan draft'");
  ok((await A.$(".bk-tabs")) !== null && (await A.$(".modeswitch")) === null, "a buyer without a store doesn't see the switch");
  ok(!(await J.textContent("#main")).includes("Friday") && !(await J.textContent("#main")).includes("Page test drop"), "Jordan doesn't see the owner's stack sales");
  await J.click('[data-act="tab"][data-tab="stacks"]'); await J.waitForSelector("#main .boxstats, #main .empty");
  ok(!(await J.textContent("#main")).includes("@bob") && !(await J.textContent("#main")).includes("ann"), "Jordan doesn't see the owner's stacks or buyers");
  await J.click('[data-act="tab"][data-tab="mystore"]'); await J.waitForSelector("#ms-name");
  ok((await J.textContent("#main")).includes("keeps 3%"), "My store explains the 3% fee");
  await J.fill("#ms-name", "Jordan's Card Room"); await J.fill("#ms-slug", "jordans-room"); await J.fill("#ms-bio", "Vintage football and baseball. Ships Mondays.");
  await J.fill('[data-mp="venmo"]', "@jordan-cards"); await J.click('[data-st="save-mine"]');
  await J.waitForFunction(() => document.querySelector("header h1").textContent.includes("Card Room"));
  const JS2 = await q1("select * from sellers where id = '" + JS.id + "'");
  await J.screenshot({ path: path.join(__dirname, "shot-my-store.png"), fullPage: true });
  ok(JS2.name === "Jordan's Card Room" && JS2.slug === "jordans-room" && JS2.bio.includes("Ships Mondays") && JS2.pay.venmo === "@jordan-cards", "Jordan renames his store and sets its web address, bio and Venmo");
  // Jordan's live sale, seen by buyers through the Stores tab
  const js = (await pool.query("insert into sales (seller_id, name, opens_at, closes_at, published) values ($1, 'Jordan football drop', now() - interval '1 hour', now() + interval '1 day', true) returning id", [JS.id])).rows[0].id;
  const jb = (await pool.query("insert into boards (sale_id, num) values ($1, 1) returning id", [js])).rows[0].id;
  await pool.query("insert into sale_cards (sale_id, board_id, spot, num, title) values ($1, $2, 1, 1, 'Joe Montana')", [js, jb]);
  const V = await newBuyer(browser, base, mock, { path: "/brick.html" });
  await V.waitForSelector('.bk-tabs, #auth, .auth'); if (await V.getByText("Browse the boards").count()) await V.getByText("Browse the boards").click();
  await V.click('[data-act="tab"][data-tab="stores"]'); await V.waitForSelector(".storecard");
  const cardsText = await V.locator(".storecard").allTextContents();
  await V.screenshot({ path: path.join(__dirname, "shot-stores.png") });
  ok(cardsText.length >= 2 && cardsText.some((t) => t.includes("Jordan's Card Room") && t.includes("1 live")), "the Stores tab lists every store, with Jordan's showing 1 live sale");
  await V.click('.storecard:has-text("Jordan\'s Card Room")'); await V.waitForSelector(".storehead");
  ok((await V.textContent(".storehead")).includes("Ships Mondays") && (await V.locator('.salecard:has-text("Jordan football drop")').count()) === 1 && (await V.locator('.salecard:has-text("Page test drop")').count()) === 0 && new URL(V.url()).searchParams.get("store") === "jordans-room",
    "Jordan's store page shows his bio and only his sales, at ?store=jordans-room");
  await V.screenshot({ path: path.join(__dirname, "shot-store-page.png") });
  await V.setViewportSize({ width: 390, height: 844 }); await V.waitForTimeout(200);
  ok(await V.evaluate(() => document.documentElement.scrollWidth <= 391), "a store page fits a phone screen");
  await V.screenshot({ path: path.join(__dirname, "shot-store-phone.png") }); await V.setViewportSize({ width: 1280, height: 1000 });
  await V.click('.salecard:has-text("Jordan football drop")'); await V.waitForSelector(".salehead");
  ok((await V.textContent(".salehead")).includes("by Jordan's Card Room"), "a sale says which store it's from");
  await V.click('[data-act="back"]'); await V.waitForSelector(".storehead");
  ok(true, "back from the sale returns to the store page");
  await V.goto(base + "/s/jordans-room"); await V.waitForSelector(".storehead");
  ok(new URL(V.url()).pathname === "/brick.html" && (await V.textContent(".storehead h2")).includes("Jordan's Card Room"), "the short link /s/jordans-room opens Jordan's store page");
  await V.context().close();
  // the owner sees Jordan's store under Stores
  await S.click('[data-act="tab"][data-tab="stores"]'); await S.waitForSelector("#st-fee");
  await S.screenshot({ path: path.join(__dirname, "shot-owner-stores.png"), fullPage: true });
  const vp = S.viewportSize(); await S.setViewportSize({ width: 390, height: 844 });
  await S.click('[data-act="tab"][data-tab="settings"]'); await S.waitForSelector("#logins");
  const menu = await S.evaluate(() => { const b = document.querySelector(".tabs"), r = b.getBoundingClientRect(), on = b.querySelector('[aria-pressed="true"]').getBoundingClientRect(); return { rows: new Set([...b.children].map((x) => Math.round(x.getBoundingClientRect().top))).size, seen: on.left >= r.left - 1 && on.right <= r.right + 1, bar: r.right <= innerWidth, page: document.documentElement.scrollWidth, scrolls: b.scrollWidth > b.clientWidth }; });
  ok(menu.rows === 1 && menu.seen && menu.bar && menu.scrolls, "on a phone the dashboard menu is one swipeable row with the current tab in view " + JSON.stringify(menu));
  await S.screenshot({ path: path.join(__dirname, "shot-phone-menu.png") });
  await S.click('[data-act="tab"][data-tab="stores"]'); await S.waitForSelector("#st-fee"); await S.setViewportSize(vp);
  ok((await S.textContent("#main")).includes("Jordan's Card Room"), "the owner's Stores tab lists Jordan's store with its fees");
  // the seller registration link: Pat applies, the owner approves, Pat's store opens
  ok((await S.inputValue("#st-join")) === base + "/seller/join", "the Stores tab shows the seller registration link to share");
  const Pt = await newBuyer(browser, base, mock, { path: "/seller/join" });
  await Pt.waitForSelector("#join");
  ok(new URL(Pt.url()).search === "?join" && (await Pt.textContent("#join")).includes("Apply to open a store"), "/seller/join opens “Apply to open a store”");
  await Pt.fill("#j-name", "Pat"); await Pt.fill("#j-store", "Pat Pulls"); await Pt.fill("#j-about", "Vintage baseball, mostly 80s");
  await Pt.fill("#j-email", "pat@example.com"); await Pt.fill("#j-pass", "password123"); await Pt.fill("#j-pass2", "password123"); await Pt.click('#join button[type="submit"]');
  await Pt.waitForSelector("text=Application sent");
  const pid = await Pt.evaluate(() => localStorage.getItem("mock-uid"));
  ok((await q1("select status, store_name, about from seller_applications where user_id = '" + pid + "'")).store_name === "Pat Pulls" && !(await q1("select 1 from admins where user_id = '" + pid + "'")), "applying saves Pat's application as pending, with no dashboard access yet");
  await S.click('[data-act="tab"][data-tab="sales"]'); await S.click('[data-act="tab"][data-tab="stores"]'); await S.waitForSelector('[data-st="app-ok"]');
  ok((await S.textContent("#main")).includes("Seller applications (1)") && (await S.textContent("#main")).includes("Vintage baseball, mostly 80s"), "the owner sees Pat's application in the Stores tab");
  await S.screenshot({ path: path.join(__dirname, "shot-applications.png"), fullPage: true });
  await S.click('tr:has-text("Pat Pulls") [data-st="app-ok"]');
  await S.waitForFunction(() => !document.querySelector('[data-st="app-ok"]') && document.getElementById("main").textContent.includes("No applications waiting"));
  const PS = await q1("select s.name, s.slug from admins a join sellers s on s.id = a.seller_id where a.user_id = '" + pid + "'");
  ok(PS && PS.name === "Pat Pulls" && PS.slug === "pat-pulls", "Approve makes the Pat Pulls store and Pat's store login");
  await Pt.click("#j-recheck"); await Pt.waitForSelector('[data-act="tab"][data-tab="mystore"]');
  ok((await Pt.textContent("header h1")).includes("Pat Pulls") && (await Pt.locator('[data-act="tab"][data-tab="settings"]').count()) === 0, "once approved, Pat gets their own store dashboard");
  await Pt.context().close();
  await pool.query("delete from admins where user_id = $1", [pid]);
  const K2 = await newBuyer(browser, base, mock, { path: "/seller/?invite=" + code });
  await K2.waitForSelector("#invite"); await K2.fill("#i-email", "jordan2@example.com"); await K2.fill("#i-pass", "password123"); await K2.fill("#i-pass2", "password123"); await K2.click('#invite button[type="submit"]');
  await K2.waitForSelector("text=Invite didn’t work");
  ok((await K2.textContent("body")).includes("already been used"), "a used invite link can't be used again");
  await K2.context().close();
  await S.click('[data-act="tab"][data-tab="sales"]'); await S.click('[data-act="tab"][data-tab="settings"]'); await S.waitForFunction(() => (document.getElementById("logins") || {}).textContent && document.getElementById("logins").textContent.includes("jordan@example.com"));
  ok((await S.textContent("#logins")).includes("Jordan") && !(await S.textContent("#logins")).includes("Open invites"), "the first seller now sees Jordan in Seller logins and no open invite");
  await S.click('#logins li:has-text("jordan@example.com") [data-act="rm-seller"]'); await S.click('#logins li:has-text("jordan@example.com") [data-act="rm-seller"]');
  await S.waitForFunction(() => !document.getElementById("logins").textContent.includes("jordan@example.com"));
  ok(!(await q1("select 1 from admins where user_id = '" + jid + "'")), "Remove takes away Jordan's seller access");
  await pool.query("delete from sales where id = $1", [js]);
  await J.reload(); await J.waitForSelector("text=Not a seller account");
  ok(true, "after removal Jordan's dashboard shows “Not a seller account”");
  await J.context().close();
  await S.click('[data-act="tab"][data-tab="sales"]'); await S.waitForSelector('[data-bk="list"]');

  // manage a closed sale: claims by card, late claim on a leftover
  await S.click('[data-bk="list"]'); await S.waitForSelector('[data-bk="open-sale"]');
  await S.click(`tr:has-text("$2 box · Friday") [data-bk="open-sale"]`); await S.waitForSelector(".mcell");
  await S.click('.mcell:has(i:text-is("3"))'); await S.waitForSelector(".claimlist");
  ok((await S.textContent(".claimlist")).includes("@bob") && (await S.textContent(".claimlist")).includes("@ann") && (await S.textContent(".claimlist li.lead")).includes("@bob"), "claims by card: card 3 lists Bob's A (winner) above Ann's B");
  await S.click('.mcell:has(i:text-is("11"))'); await S.waitForSelector("#lc-user");
  const annId = (await q1("select user_id from profiles where handle = 'ann'")).user_id;
  await S.selectOption("#lc-user", annId); await S.selectOption("#lc-letter", "B"); await S.click('[data-bk="late-claim"]'); await S.waitForTimeout(800);
  ok((await q1("select winner, win_letter from sale_cards where num = 11 and sale_id = '" + SALE + "'")).winner === annId, "a late claim by hand gives leftover card 11 to Ann");

  // stack dashboard: rows, make invoice, review & send, mark paid
  await S.click('[data-act="tab"][data-tab="stacks"]'); await S.waitForSelector(".bktable");
  const heads = (await S.locator(".bktable th").allTextContents()).map((x) => x.trim()).join("|");
  ok(heads.startsWith("Stack #|Username|Cards|Total|Invoice sent|Paid|Requesting shipping"), "stack dashboard columns: stack #, username, cards, total, invoice sent, paid, requesting shipping");
  ok((await S.textContent(".bktable")).includes("B7") && (await S.textContent(".bktable")).includes("bob"), "every stack has a row (Dan's imported B7, Bob…)");
  await S.click(`tr:has-text("ann") [data-bk="stack"]`); await S.waitForSelector('[data-bk="make-inv"]');
  await S.click('[data-bk="make-inv"]'); await S.waitForSelector(".invbox");
  ok((await S.textContent(".invbox")).includes("draft"), "Make invoice now drafts Ann's invoice");
  { const was = S.viewportSize(); await S.setViewportSize({ width: 390, height: 844 }); await S.locator(".invbox").first().scrollIntoViewIfNeeded(); await S.waitForTimeout(300);
    const adj = await S.locator(".invbox .inv-adj").first().boundingBox(), note = await S.locator(".invbox .inv-note").first().boundingBox();
    ok(adj.height < 60 && note.height < 60 && note.width > 200, "the invoice boxes are normal size on a phone");
    await S.screenshot({ path: path.join(__dirname, "shot-invoice-phone.png") }); await S.setViewportSize(was); }
  await S.click('[data-bk="stacks-back"]'); await S.waitForSelector('[data-bk="drafts"]:not([disabled])');
  await S.click('[data-bk="drafts"]'); await S.waitForSelector('[data-bk="send-all"]');
  await S.fill(".invbox .inv-adj", "-1.00"); await S.fill(".invbox .inv-note", "Thanks Ann!"); await S.click('.invbox [data-bk="inv-save"]'); await S.waitForTimeout(600);
  await S.click('[data-bk="send-all"]'); await S.waitForTimeout(800);
  const annInv = await q1(`select status, adjust_cents, note, total_cents, cards_cents, deposit_cents from invoices where user_id = '${annId}' order by created_at desc limit 1`);
  ok(annInv.status === "sent" && annInv.adjust_cents === -100 && annInv.note === "Thanks Ann!" && annInv.total_cents === annInv.cards_cents + annInv.deposit_cents - 100, "the seller edits an invoice (−$1, note) and sends it");
  await S.click(`tr:has-text("ann") [data-bk="stack-paid"]`); await S.waitForTimeout(800);
  ok((await q1(`select status from invoices where user_id = '${annId}' order by created_at desc limit 1`)).status === "paid", "Mark paid on the stack row");
  await S.screenshot({ path: path.join(__dirname, "shot-seller-stacks.png"), fullPage: true });

  // buyers: gold star VIP and limit, import X stacks, feedback inbox
  await S.click('[data-act="tab"][data-tab="buyers"]'); await S.waitForSelector("tr[data-user]");
  ok((await S.inputValue("#bk-join")) === base + "/join", "the Buyers tab shows the buyer registration link to share");
  await S.check('tr:has-text("bob") .bvip'); await S.waitForTimeout(700);
  await S.fill('tr:has-text("bob") .blim', "150.00"); await S.press('tr:has-text("bob") .blim', "Tab"); await S.waitForTimeout(700);
  const bobP = await q1("select is_vip, vip_limit_cents from profiles where handle = 'bob'");
  ok(bobP.is_vip && bobP.vip_limit_cents === 15000, "the seller makes Bob a gold star VIP with a $150 limit");
  ok((await S.textContent("#main")).includes("Love the new site!"), "feedback shows up in the seller's inbox");
  const imp = (h) => q1(`select spot, total_cents, cards, started_on::text as started, paid from imported_stacks where x_handle = '${h}' order by created_at desc limit 1`);
  const check = async (text) => { await S.fill("#imp", text); await S.click('[data-bk="imp-check"]'); await S.waitForSelector("#imp-plan > *"); return S.textContent("#imp-plan"); };
  await check("newfan, C3, 12.00, 1990 Upper Deck=12"); ok(!(await imp("newfan")), "checking rows changes nothing");
  await S.click('[data-bk="import"]'); await S.waitForTimeout(700);
  ok((await imp("newfan")).total_cents === 1200 && (await imp("newfan")).cards[0].cents === 1200, "pasting a tracker row imports an open X stack");
  let plan = await check('Buyer name,Started,Stack spot,"What they paid","Still needed for free shipping"\n@HeldFan,11/3/2026,c9,"$42.50",$32.50\nhttps://x.com/OtherFan,Nov 5 2026,C10,"1,000.00",0');
  ok(plan.includes("2 rows ready") && plan.includes("$42.50") && plan.includes("$32.50") && plan.includes("11/3/2026") && plan.includes("2/1/2027"), "a held-stack list with its own column names and order is read, with what's left and the last day");
  await S.screenshot({ path: path.join(__dirname, "shot-import-check.png"), fullPage: true });
  await S.click('[data-bk="import"]'); await S.waitForTimeout(700);
  ok((await imp("heldfan")).spot === "C9" && (await imp("heldfan")).total_cents === 4250 && (await imp("heldfan")).started === "2026-11-03" && (await imp("otherfan")).total_cents === 100000, "held stacks keep their spot, amount and start date");
  plan = await check("x_handle\tspot\tpaid\tdays left\ndayfan\tD1\t20\t60");
  ok(plan.includes("$55.00") && plan.includes("1 row ready"), "a days-left column becomes a start date, never dollars");
  ok((await check("x_handle, paid, started\nabc, forty, 13/45/2026")).includes("isn’t a dollar amount"), "typos are pointed out before anything runs");
  ok((await check("x_handle, spot, still needed\nabc, D2, 88")).includes("Is that days instead of dollars?"), "a number too big to be dollars is questioned");
  // spots: by hand, erase, undo, import onto existing buyers
  const bobSpot = async () => (await q1("select spot from profiles where handle = 'bob'")).spot, wasBob = await bobSpot();
  await S.fill('tr:has-text("bob") .bspot', "q7"); await S.press('tr:has-text("bob") .bspot', "Tab"); await S.waitForTimeout(700); ok((await bobSpot()) === "Q7", "a buyer's spot can be changed by hand");
  await S.click('[data-bk="spots-ask"]'); ok((await S.textContent(".askbox")).includes("Erase all") && (await bobSpot()) === "Q7", "erasing spots asks first");
  await S.click('[data-bk="spots-erase"]'); await S.waitForTimeout(700);
  ok((await q1("select count(*)::int as n from profiles where spot is not null")).n === 0 && (await q1("select count(*)::int as n from stacks where status = 'open' and code <> ''")).n === 0, "erase clears every spot and the stack # on open stacks");
  await S.click('[data-bk="spots-undo"]'); await S.waitForTimeout(700); ok((await bobSpot()) === "Q7", "the last erase can be undone");
  await check("x_handle, spot\ndanx, R2"); await S.click('[data-bk="import"]'); await S.waitForTimeout(700);
  ok((await q1("select spot from profiles where x_handle = 'danx'")).spot === "R2" && (await q1("select s.code from stacks s join profiles p using (user_id) where p.x_handle = 'danx' and s.status = 'open'")).code === "R2", "importing a spot moves a buyer who already has an account");
  { const was = S.viewportSize(); await S.setViewportSize({ width: 390, height: 844 }); await S.waitForTimeout(200); ok(await S.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "the Buyers tab fits a phone"); await S.locator("#impbox").scrollIntoViewIfNeeded(); await S.screenshot({ path: path.join(__dirname, "shot-import-phone.png") }); await S.setViewportSize(was); }

  // closing out finished stacks
  await S.click('[data-act="tab"][data-tab="stacks"]'); await S.waitForSelector(".pick");
  const count0 = await S.locator(".pick").count(), money0 = await S.textContent(".boxstats"), inv0 = (await q1("select count(*)::int as n from invoices")).n;
  await S.check("#pickall"); ok((await S.textContent("#pickbar")).includes(count0 + " stack"), "one tick selects every stack shown");
  await S.click('[data-bk="ask-close"]'); ok((await S.textContent(".askbox")).includes("close them out?") && (await q1("select count(*)::int as n from stacks where status = 'closed'")).n === 0, "closing out asks first");
  await S.screenshot({ path: path.join(__dirname, "shot-closeout.png"), fullPage: true });
  await S.click('[data-bk="ask-no"]'); await S.uncheck("#pickall"); await S.check('tr:has-text("ann") .pick'); await S.click('[data-bk="ask-close"]'); await S.click('[data-bk="do-close"]'); await S.waitForTimeout(800);
  const annClosed = (await q1(`select count(*)::int as n from stacks where user_id = '${annId}' and status = 'closed'`)).n;
  ok(annClosed === 1 ? (await S.locator(".pick").count()) === count0 - 1 && (await S.textContent(".boxstats")) !== money0 : (await S.locator(".pick").count()) === count0, "a closed stack leaves the list and the totals (a buyer with live claims is left open)");
  await q1("update claims set status = 'lost' where status = 'active' returning 1 as x");
  await S.check("#pickall"); await S.click('[data-bk="ask-close"]'); await S.click('[data-bk="do-close"]'); await S.waitForTimeout(900);
  ok((await S.locator(".pick").count()) === 0 && /^\$0\.00 claimed\$0\.00 paid\$0\.00 owed/.test(await S.textContent(".boxstats")), "closing them all takes the totals to zero");
  ok((await q1("select count(*)::int as n from invoices")).n >= inv0 && (await q1("select count(*)::int as n from invoices where status in ('draft','sent')")).n === 0, "every invoice is kept, marked paid");
  await S.click('[data-bk="sfilter"][data-f="closed"]'); ok((await S.locator('[data-bk="stack-reopen"]').count()) === count0, "History lists every closed stack");
  await S.click(`tr:has-text("ann") [data-bk="stack"]`); await S.waitForSelector(".invbox"); ok((await S.textContent("#main")).includes("closed out") && (await S.locator('[data-bk="forfeit"]').count()) === 0, "a closed stack still opens with its cards and invoices");
  await S.click('[data-bk="stacks-back"]'); await S.waitForSelector('[data-bk="stack-reopen"]'); await S.click(`tr:has-text("ann") [data-bk="stack-reopen"]`); await S.waitForTimeout(700);
  ok((await q1(`select status from stacks where user_id = '${annId}'`)).status === "open", "a stack closed by mistake can be reopened");

  // settings: choose what buyers see
  await S.click('[data-act="tab"][data-tab="settings"]'); await S.waitForSelector('input[name="shopmode"][value="both"]');
  await S.check('input[name="shopmode"][value="both"]'); await S.waitForTimeout(700);
  ok((await q1("select shop_mode from settings")).shop_mode === "both", "the seller can switch what buyers see (Brick Builder, bundle shop, or both)");
  const home = await buyer(browser, base, mock, { path: "/" });
  await home.waitForSelector(".opt");
  ok((await home.locator('.opt[href="brick.html"]').count()) === 1 && (await home.locator('.opt[href="shop.html"]').count()) === 1, "with “Let buyers choose”, the home page offers Brick Builder and the bundle shop");
  await pool.query("update settings set shop_mode = 'brick'");
  await home.goto(base + "/"); await home.waitForURL(/brick\.html/);
  ok(true, "with Brick Builder chosen, the home page opens Brick Builder");

  // sign-up and password emails
  const M = await buyer(browser, base, mock, { path: "/brick.html" });
  await M.evaluate(() => localStorage.setItem("mock-confirm", "1")); await M.reload();
  await M.waitForSelector("#authform"); await M.click('[data-act="auth-mode"][data-m="up"]');
  await M.fill("#a-email", "mia@example.com"); await M.fill("#a-pass", "first-pass"); await M.fill("#a-handle", "mia"); await M.click('#authform button[type="submit"]');
  await M.waitForSelector("#a-resend");
  ok((await M.textContent("#a-err")).includes("emailed mia@example.com a link to confirm"), "with email confirmation on, signing up says to check your email");
  await M.click("#a-resend"); await M.waitForFunction(() => document.getElementById("a-err").textContent.includes("Sent again"));
  ok((await M.evaluate(() => localStorage.getItem("mock-resent"))) === "mia@example.com", "“Send the confirmation email again” resends it");
  await M.evaluate(() => localStorage.removeItem("mock-confirm"));
  await M.click('[data-act="auth-mode"][data-m="in"]'); await M.fill("#a-email", "mia@example.com");
  const [RT] = await Promise.all([M.context().waitForEvent("page"), M.click("#a-forgot")]);
  await RT.waitForSelector("#resetform");
  ok((await RT.textContent(".auth")).includes("Reset your password") && (await RT.inputValue("#r-email")) === "mia@example.com", "Forgot password opens a new tab with the email already filled in");
  await RT.fill("#r-email", ""); await RT.click('#resetform button[type="submit"]');
  ok((await RT.locator("#r-msg").isHidden()) && (await RT.evaluate(() => localStorage.getItem("mock-reset"))) === null, "the reset tab won't send without an email");
  await RT.fill("#r-email", "mia@example.com"); await RT.click('#resetform button[type="submit"]'); await RT.waitForSelector("#r-msg:not([hidden])");
  ok((await RT.textContent("#r-msg")).includes("reset link is on its way") && (await RT.evaluate(() => localStorage.getItem("mock-reset"))) === "mia@example.com", "Send reset link emails a reset link");
  await RT.close();
  await M.fill("#a-email", "mia@example.com"); await M.fill("#a-pass", "first-pass"); await M.click('#authform button[type="submit"]');
  await M.waitForSelector(".bk-tabs");
  await M.goto(base + "/brick.html?from=email#access_token=x&refresh_token=y&type=recovery"); await M.waitForSelector("#newpass");
  ok((await M.textContent(".auth")).includes("Choose a new password"), "a password-reset link opens “Choose a new password”");
  await M.fill("#np1", "second-pass"); await M.fill("#np2", "second-pas"); await M.click('#newpass button[type="submit"]');
  ok((await M.textContent("#np-err")).includes("don’t match"), "mismatched new passwords are caught");
  await M.fill("#np2", "second-pass"); await M.click('#newpass button[type="submit"]'); await M.waitForSelector(".bk-tabs");
  ok(!M.url().includes("type=recovery") && (await M.evaluate(() => JSON.parse(localStorage.getItem("mock-users"))["mia@example.com"].pw)) === "second-pass", "saving changes the password and goes back to the shop");
  await M.context().close();
  const SR = await buyer(browser, base, mock, { path: "/seller/" });
  await SR.waitForSelector("#l-forgot"); await SR.fill("#l-email", "seller@example.com");
  const [ST] = await Promise.all([SR.context().waitForEvent("page"), SR.click("#l-forgot")]);
  await ST.waitForSelector("#resetform");
  ok((await ST.textContent("#resetform")).includes("Reset your password") && (await ST.inputValue("#r-email")) === "seller@example.com", "seller Forgot password opens a new tab with the email filled in");
  await ST.click('#resetform button[type="submit"]'); await ST.waitForSelector("#r-msg:not([hidden])");
  ok((await ST.textContent("#r-msg")).includes("reset link is on its way") && (await ST.evaluate(() => localStorage.getItem("mock-reset"))) === "seller@example.com", "seller Send reset link emails a reset link");
  await ST.close();
  await SR.fill("#l-pass", "test-password"); await SR.click('#login button[type="submit"]'); await SR.waitForSelector('[data-act="tab"]');
  await SR.goto(base + "/seller/?from=email#access_token=x&type=recovery"); await SR.waitForSelector("#newpass");
  ok(true, "a seller's reset link opens “Choose a new password” in the dashboard");
  await SR.context().close();

  // bounty cards: a seller sets prizes, buyers win them
  const BS = "5a1e0000-0000-0000-0000-0000000000b9", bc = (n) => "c0000000-0000-0000-0000-0000000009" + String(n).padStart(2, "0");
  await pool.query(`insert into sales (id, name, format, per_board, opens_at, closes_at, published) values ('${BS}', 'Bounty night', 'ab', 9, now() - interval '1 hour', now() + interval '2 days', true)`);
  await pool.query(`insert into boards (id, sale_id, num) values ('b0a20000-0000-0000-0000-0000000000b9', '${BS}', 1)`);
  await pool.query(`insert into sale_cards (id, sale_id, board_id, spot, num, front_path) select ('c0000000-0000-0000-0000-0000000009' || lpad(n::text, 2, '0'))::uuid, '${BS}', 'b0a20000-0000-0000-0000-0000000000b9', n, n, 'https://cards.test/f' || n || '.svg' from generate_series(1, 9) n`);
  await S.click('[data-act="tab"][data-tab="sales"]'); await S.waitForSelector('[data-bk="open-sale"], [data-bk="list"]'); if (await S.locator('[data-bk="list"]').count()) await S.click('[data-bk="list"]');
  await S.click(`[data-bk="open-sale"][data-id="${BS}"]`); await S.waitForSelector("#bounties");
  await S.click('[data-bk="bt-add"]'); await S.waitForTimeout(300); ok((await q1("select count(*)::int n from bounties")).n === 0, "the seller has to choose whether buyers see a bounty");
  await S.click('[data-bk="bt-set"][data-v="hand"]'); await S.click(`.mcell[data-id="${bc(1)}"]`); await S.click('[data-bk="bt-set"][data-v="yes"]'); await S.click('[data-bk="bt-add"]'); await S.waitForSelector("[data-bounty]");
  ok((await q1(`select prize, credit_cents, shown from bounties where card_id = '${bc(1)}'`)).credit_cents === 500, "a $5 stack credit on a card tapped by hand");
  await S.click('[data-bk="bt-set"][data-v="random"]'); await S.fill('[data-bt="n"]', "2"); await S.click('[data-bk="bt-set"][data-v="other"]'); await S.fill('[data-bt="prize"]', "Mystery pack"); await S.click('[data-bk="bt-set"][data-v="no"]');
  ok((await S.textContent('[data-bk="bt-add"]')) === "Pick 2 at random" && (await S.inputValue('[data-bt="prize"]')) === "Mystery pack", "the form keeps what was typed");
  await S.click('[data-bk="bt-add"]'); await S.waitForFunction(() => document.querySelectorAll("[data-bounty]").length === 3);
  ok((await S.locator(".mbty").count()) === 3, "two more at random, starred on the seller's boards");
  await S.screenshot({ path: path.join(__dirname, "shot-bounties.png"), fullPage: true });
  { const was = S.viewportSize(); await S.setViewportSize({ width: 390, height: 844 }); await S.waitForTimeout(200); ok(await S.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "the bounty panel fits a phone"); await S.locator("#bounties").screenshot({ path: path.join(__dirname, "shot-bounties-phone.png") }); await S.setViewportSize(was); }
  const Z = await buyer(browser, base, mock, { context: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } });
  await Z.click('[data-act="tab"][data-tab="account"]').catch(() => {}); await signUp(Z, "zoe@example.com", "zoe");
  await Z.click('[data-act="tab"][data-tab="open"]'); await Z.click(`[data-act="sale"][data-id="${BS}"]`); await Z.waitForSelector(".bthumb"); await Z.waitForTimeout(600);
  ok((await Z.locator(".bthumb .bty").count()) === 1, "buyers see a star on the shown bounty only, not the surprises");
  await Z.click(".bthumb"); await Z.waitForSelector(".zoom"); await Z.click(`.zoom [data-act="card"][data-id="${bc(1)}"]`); await Z.waitForSelector(".btyline");
  ok((await Z.textContent(".btyline")).includes("$5 stack credit"), "the card says what the prize is"); await Z.waitForTimeout(400); await Z.screenshot({ path: path.join(__dirname, "shot-bounty-buyer.png") });
  await Z.click('.lbtn[data-l="A"]'); await gotIt(Z); await pool.query("select award_due_bounties()"); ok((await q1("select count(*)::int n from bounties where winner is not null")).n === 0, "the prize waits until the claim can't be canceled");
  await pool.query(`update claims set confirmed_at = confirmed_at - interval '40 seconds' where card_id = '${bc(1)}'`); await pool.query("select award_due_bounties()"); await Z.waitForFunction(() => /You won a bounty/.test((document.getElementById("toast") || {}).textContent || ""), null, { timeout: 9000 }).then(() => ok(true, "claiming it at full price pops up the prize"), () => ok(false, "claiming it at full price pops up the prize"));
  const hid = (await q1(`select card_id from bounties where sale_id = '${BS}' and not shown limit 1`)).card_id;
  const zoe = (await q1("select user_id from profiles where handle = 'zoe'")).user_id;
  await pool.query(`insert into claims (sale_id, board_id, card_id, user_id, letter, cents, confirmed_at, locks_at) values ('${BS}', 'b0a20000-0000-0000-0000-0000000000b9', '${hid}', '${zoe}', 'B', 100, now() - interval '1 minute', now())`);
  await pool.query(`update sales set closes_at = now() where id = '${BS}'`); await pool.query("select close_due_sales()");
  await Z.evaluate(() => { document.getElementById("toast").textContent = ""; });
  ok(await Z.waitForFunction(() => /Mystery pack/.test((document.getElementById("toast") || {}).textContent || ""), null, { timeout: 12000 }).then(() => true, () => false), "a surprise bounty won at the close pops up too");
  await Z.click('[data-act="unzoom"]').catch(() => {}); await Z.click('[data-act="tab"][data-tab="stack"]'); await Z.waitForTimeout(300);
  ok((await Z.textContent("#main")).includes("Bounties you won (2)") && (await Z.textContent("#main")).includes("Used on your invoice"), "My Stack lists the prizes and what happened to them"); await Z.screenshot({ path: path.join(__dirname, "shot-bounty-stack.png") });
  await Z.click('[data-act="tab"][data-tab="alerts"]'); await Z.waitForFunction(() => /You won a bounty: Mystery pack/.test(document.getElementById("main").textContent), null, { timeout: 4000 }).then(() => ok(true, "and it's in Alerts"), () => ok(false, "and it's in Alerts"));
  const zi = await q1(`select total_cents, cards_cents, deposit_cents, adjust_cents from invoices where user_id = '${zoe}'`); ok(zi.adjust_cents === -500 && zi.total_cents === zi.cards_cents + zi.deposit_cents - 500, "the credit is already off the invoice");
  await S.click('[data-bk="list"]'); await S.click(`[data-bk="open-sale"][data-id="${BS}"]`); await S.waitForSelector(".btgiven"); await S.check(".btgiven"); await S.waitForTimeout(500);
  ok((await q1("select count(*)::int n from bounties where given_at is not null")).n === 1 && (await S.textContent("#bounties")).includes("Nobody"), "the seller sees the winners and ticks a prize off as sent");
  await Z.context().close();

  // card details from a CSV, and canceling a claim
  const CS = "5a1e0000-0000-0000-0000-0000000000c9", cc = (n) => "c0000000-0000-0000-0000-0000000008" + String(n).padStart(2, "0"), toastHas = (p, re) => p.waitForFunction((x) => new RegExp(x).test((document.getElementById("toast") || {}).textContent || ""), re, { timeout: 8000 }).then(() => true, () => false);
  await pool.query(`insert into sales (id, name, format, per_board, opens_at, closes_at, published) values ('${CS}', 'Scanned cards', 'abck', 9, now() - interval '1 hour', now() + interval '2 days', false)`);
  await pool.query(`insert into boards (id, sale_id, num) values ('b0a20000-0000-0000-0000-0000000000c9', '${CS}', 1)`);
  await pool.query(`insert into sale_cards (id, sale_id, board_id, spot, num, front_path) select ('c0000000-0000-0000-0000-0000000008' || lpad(n::text, 2, '0'))::uuid, '${CS}', 'b0a20000-0000-0000-0000-0000000000c9', n, n, 'https://cards.test/f' || n || '.svg#box=' || ((n - 1) % 3) / 3.0 || ',' || ((n - 1) / 3) / 3.0 || ',0.32,0.32,0.72' from generate_series(1, 9) n`);
  await pool.query(`update sale_cards set front_path = regexp_replace(front_path, 'f[0-9]+', 'f1') where sale_id = '${CS}'`);
  await S.click('[data-act="tab"][data-tab="sales"]'); await S.waitForSelector('[data-bk="open-sale"], [data-bk="list"]'); if (await S.locator('[data-bk="list"]').count()) await S.click('[data-bk="list"]');
  await S.click(`[data-bk="open-sale"][data-id="${CS}"]`); await S.waitForSelector("#cardinfo"); await S.click("#ci-box summary");
  { const [dl] = await Promise.all([S.waitForEvent("download"), S.click('[data-bk="ci-blank"]')]); const t = fs.readFileSync(await dl.path(), "utf8"); ok(/^\uFEFFboard,position,player,year,set,card number,parallel,back\r\n1,1,,,,,,\r\n1,2,/.test(t) && t.split("\r\n").length === 10, "the blank CSV has a row ready for every card"); }
  await S.fill("#ci-text", "board,position,player\n1,12,Nobody"); await S.click('[data-bk="ci-check"]'); ok((await S.textContent("#ci-plan")).includes("no board 1, position 12"), "a row for a card that isn't there is pointed out");
  const back = await S.evaluate(() => { const c = document.createElement("canvas"); c.width = 1500; c.height = 2000; const x = c.getContext("2d"); x.fillStyle = "#264"; x.fillRect(0, 0, 1500, 2000); return c.toDataURL("image/jpeg").split(",")[1]; });
  await S.setInputFiles("#ci-backs", [{ name: "scan002.JPG", mimeType: "image/jpeg", buffer: Buffer.from(back, "base64") }]); await S.waitForTimeout(200);
  await S.setInputFiles("#ci-csv", { name: "x.csv", mimeType: "text/csv", buffer: Buffer.from('Board #,Position,Player,Year,Set Name,Card Number,Parallel,Back,Score\n1,1,Mike Trout,2021,"Topps, Chrome",27,Gold,scan002.jpg,0.9\n1,2,<b>Ohtani</b>,2018,Topps,700,,missing.jpg,0.8\n1,3,,,,,,,\n') });
  await S.waitForSelector('[data-bk="ci-save"]'); { const t = await S.textContent("#ci-plan"); ok(t.includes("2 cards matched") && t.includes("Columns not used: Score") && t.includes("Missing missing.jpg") && (await q1("select count(*)::int n from sale_cards where info is not null")).n === 0, "choosing a CSV shows what matched, what's missing and what's ignored, and saves nothing yet"); }
  await S.screenshot({ path: path.join(__dirname, "shot-cardinfo-seller.png"), fullPage: true });
  await S.click('[data-bk="ci-save"]'); ok(await toastHas(S, "Details saved on 2 cards"), "then they're saved");
  { const x = await q1(`select info, back_path, title from sale_cards where id = '${cc(1)}'`); ok(x.info.set === "Topps, Chrome" && /^cards\/.+\.jpg$/.test(x.back_path) && x.title === "2021 Topps, Chrome Mike Trout #27 Gold", "with the back photo uploaded and a title buyers can search for"); }
  await S.click('[data-bk="bt-set"][data-v="random"]').catch(() => {}); await S.click(`.mcell[data-id="${cc(1)}"]`); await S.fill("#ci-year", "2022"); await S.click('[data-bk="save-card"]'); await S.waitForTimeout(700);
  { const x = await q1(`select info, back_path, title from sale_cards where id = '${cc(1)}'`); ok(x.info.year === "2022" && x.title.startsWith("2022 Topps") && /^cards/.test(x.back_path), "one wrong detail can be corrected before publishing, and the back stays"); }
  { const was = S.viewportSize(); await S.setViewportSize({ width: 390, height: 844 }); await S.waitForTimeout(200); ok(await S.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "the card details panel fits a phone"); await S.setViewportSize(was); }
  await S.click('[data-bk="publish"]'); await S.waitForSelector('[data-bk="unpublish"]');

  const Q = await buyer(browser, base, mock, { context: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } });
  await Q.click('[data-act="tab"][data-tab="account"]').catch(() => {}); await signUp(Q, "quinn@example.com", "quinn");
  await Q.click('[data-act="tab"][data-tab="open"]'); await Q.click(`[data-act="sale"][data-id="${CS}"]`); await Q.waitForSelector(".bthumb"); await Q.click(".bthumb"); await Q.waitForSelector(".zoom .ibtn");
  ok((await Q.locator(".zoom .zspot").count()) === 9 && (await Q.locator(".zoom .ibtn").count()) === 2, "only cards with details have an i, on the board photo");
  await Q.click(`.zoom .ibtn[data-id="${cc(1)}"]`); await Q.waitForSelector("#cinfo .ibox");
  { const t = await Q.textContent("#cinfo"); ok(["Mike Trout", "2022", "Topps, Chrome", "27", "Gold"].every((w) => t.includes(w)) && (await Q.locator("#cinfo img").count()) === 1 && (await Q.locator(".mcard").count()) === 0 && (await q1(`select count(*)::int n from claims where sale_id = '${CS}'`)).n === 0, "tapping it shows the details and the back, and never claims or opens the card"); }
  await Q.waitForTimeout(300); await Q.screenshot({ path: path.join(__dirname, "shot-cardinfo-buyer.png") });
  await Q.click('#cinfo .ibox [data-act="iclose"]'); await Q.click(`.zoom .ibtn[data-id="${cc(2)}"]`); ok((await Q.textContent("#cinfo")).includes("<b>Ohtani</b>") && !(await Q.textContent("#cinfo")).includes("Parallel"), "text from the CSV is shown as text, and empty details are left out"); await Q.click('#cinfo .ibox [data-act="iclose"]');
  await Q.click('[data-act="zmode"][data-m="cards"]'); await Q.waitForSelector(".ctile"); ok((await Q.locator(".ctile .ibtn").count()) === 2, "and in card view"); await Q.screenshot({ path: path.join(__dirname, "shot-cardinfo-tiles.png") }); await Q.click('[data-act="zmode"][data-m="photo"]');

  await pool.query(`insert into claims (sale_id, board_id, card_id, user_id, letter, cents, confirmed_at, locks_at) values ('${CS}', 'b0a20000-0000-0000-0000-0000000000c9', '${cc(5)}', '${zoe}', 'C', 50, now() - interval '5 minutes', now())`);
  const take = async (p, n, l) => { await p.click(`.zoom [data-act="card"][data-id="${cc(n)}"]`); await p.waitForSelector(".mcard .lbtn"); await p.waitForTimeout(400); await p.click(`.lbtn[data-l="${l}"]`); await p.waitForSelector("#undo"); };
  await take(Q, 5, "B"); { const t = await Q.textContent("#undo"); ok(/Card #5 · B/.test(t) && /Cancels used: 0 of 10/.test(t) && /Cancel claim \((2\d|30)\)/.test(t), "right after a claim there's a Cancel button with a countdown and the tally"); }
  await Q.evaluate(() => document.querySelector("#undo button").click()); await Q.waitForTimeout(300); ok((await q1(`select count(*)::int n from claims where card_id = '${cc(5)}' and status = 'active'`)).n === 2, "a double tap on a letter doesn't cancel it");
  await Q.waitForTimeout(1800); await Q.screenshot({ path: path.join(__dirname, "shot-cancel.png") });
  await Q.click(`.zoom [data-act="card"][data-id="${cc(6)}"]`); await Q.waitForSelector(".mcard .lbtn"); await Q.waitForTimeout(300);
  ok(await Q.evaluate(() => { const u = document.getElementById("undo").getBoundingClientRect(); return [...document.querySelectorAll(".lbtn")].every((b) => b.getBoundingClientRect().top >= u.bottom); }), "with another card open the bar moves off the letters"); await Q.screenshot({ path: path.join(__dirname, "shot-cancel-modal.png") }); await Q.click('.mcard [data-act="mclose"]');
  await Q.click("#undo button"); ok(await toastHas(Q, "Claim canceled. Cancels used: 1 of 10"), "canceling says so and counts it");
  ok((await q1(`select (card_leader('${cc(5)}')).user_id u`)).u === zoe && (await Q.locator("#undo").count()) === 0, "the card goes back to the buyer who led before"); await Q.waitForTimeout(600); ok((await Q.textContent("#topbar .tb-total")).includes("$0.00") && !(await Q.textContent("#topbar")).includes("pending"), "and comes off the total");
  await take(Q, 6, "A"); ok((await Q.textContent("#undo")).includes("1 of 10"), "the tally shows on the next claim"); await pool.query(`update claims set confirmed_at = now() - interval '35 seconds' where card_id = '${cc(6)}'`); await Q.waitForTimeout(800); await Q.click("#undo button"); ok(await toastHas(Q, "Too late to cancel"), "after the time is up the server says no");
  await pool.query(`insert into claim_cancels (claim_id, user_id, sale_id, card_id, letter) select gen_random_uuid(), (select user_id from profiles where handle = 'quinn'), '${CS}', '${cc(7)}', 'C' from generate_series(1, 9)`);
  await Q.reload(); await Q.waitForSelector(".bk-tabs"); await Q.click('[data-act="tab"][data-tab="open"]'); await Q.click(`[data-act="sale"][data-id="${CS}"]`); await Q.waitForSelector(".bthumb"); await Q.click(".bthumb"); await Q.waitForSelector(".zoom .zspot");
  await Q.click(`.zoom [data-act="card"][data-id="${cc(8)}"]`); await Q.waitForSelector(".mcard .lbtn"); ok((await Q.textContent(".mcard")).includes("used all 10 of your cancels"), "at 10 the card says so before they claim"); await Q.waitForTimeout(400); await Q.click('.lbtn[data-l="C"]'); await gotIt(Q); await Q.waitForTimeout(500); ok((await Q.locator("#undo").count()) === 0, "and there's no Cancel button any more");
  await S.click('[data-act="tab"][data-tab="buyers"]'); await S.waitForSelector("#cancels"); { const t = await S.textContent("#cancels"); ok(t.includes("quinn has used all 10 cancels") && t.includes("10 of 10"), "the seller sees who hit the limit"); } await S.locator("#cancels").screenshot({ path: path.join(__dirname, "shot-cancels-seller.png") });
  await S.click('[data-bk="cancels-reset"]'); await S.waitForFunction(() => /\D0 of 10/.test(document.getElementById("cancels").textContent)); ok((await S.textContent("#cancels")).includes("10 ever"), "and can start the count over once they've talked");
  await Q.context().close();

  // sale photos served from this site, with Supabase as the fallback
  { const [id, id2] = fs.readdirSync(path.join(H.WEB, "photos/s")).map((x) => x.replace(".webp", "")), F = await buyer(browser, base, mock), asked = [];
    await F.context().route("**/storage/v1/object/public/card-photos/**", (r) => { asked.push(r.request().url()); return r.fulfill({ contentType: "image/svg+xml", body: svg(1, false) }); });
    await F.waitForFunction(() => window.BBCrop);
    const u = await F.evaluate(async (id) => { const P = "cards/" + id + ".jpg#box=0,0,0.5,0.5,0.75", w = (p, s) => new Promise((r) => { const i = new Image(); i.onload = () => r([i.naturalWidth, i.src]); i.onerror = () => {}; i.src = BBCrop.photo(p, s); document.body.append(i); }); return { small: await w(P, true), big: await w(P), other: BBCrop.photo("cards/00000000-0000-0000-0000-000000000000.jpg"), logo: BBCrop.photo("logos/x.jpg") }; }, id);
    ok(u.small[1] === base + "/photos/s/" + id + ".webp" && u.small[0] < u.big[0] && u.big[0] > 1200 && u.other === "" && u.logo === "" && !asked.length, "copied photos load from this site, small for previews and large for reading; others still come from Supabase");
    await F.route("**/photos/**/*.webp", (r) => r.fulfill({ status: 404, body: "" })); await F.route("**/photos/*.webp", (r) => r.fulfill({ status: 404, body: "" }));
    await F.evaluate((id) => { const d = document.createElement("div"); d.id = "fb"; d.innerHTML = '<img src="' + BBCrop.photo("cards/" + id + ".jpg", true) + '">' + BBCrop.html("cards/" + id + ".jpg#box=0,0,0.5,0.5,0.75", (p) => BBCrop.photo(p)); document.body.append(d); }, id2);
    ok(await F.waitForFunction(() => /\/storage\/v1\//.test(document.querySelector("#fb img").src) && /\/storage\/v1\//.test(document.querySelector("#fb image").getAttribute("href")), null, { timeout: 5000 }).then(() => true, () => false), "a copy that doesn't load falls back to the original, for whole photos and single cards");
    await F.context().close(); }

  // remove an old sale from the list
  await S.click('[data-act="tab"][data-tab="sales"]'); await S.waitForSelector('[data-bk="open-sale"], [data-bk="list"]'); if (await S.locator('[data-bk="list"]').count()) await S.click('[data-bk="list"]');
  await S.waitForSelector(`[data-bk="del-sale"][data-id="${SALE}"]`); const RM = S.locator(`[data-bk="del-sale"][data-id="${SALE}"]`);
  await RM.click(); ok((await RM.textContent()) === "Confirm remove", "Remove asks once more before doing anything");
  await RM.click(); await S.waitForFunction((x) => !document.querySelector(`[data-bk="open-sale"][data-id="${x}"]`), SALE);
  ok((await q1(`select removed_at is not null r from sales where id = '${SALE}'`)).r && (await q1("select count(*)::int n from sale_cards where winner is not null")).n > 0, "a removed sale leaves the list and buyers keep their cards");
  await browser.close(); srv.close(); await pool.end();
  console.log(H.failures ? `\n${H.failures} FAILED` : "\nALL BRICK END-TO-END TESTS PASSED");
  process.exit(H.failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
