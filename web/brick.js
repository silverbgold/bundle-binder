/* Brick Builder — stack sales with A–D claims. Every rule (who leads, totals, invoices) is decided by the database. */
(function () {
  "use strict";
  var cfg = window.BB_CONFIG || {};
  var app = document.getElementById("app");
  var LINK = (/[#&?]type=(recovery|signup|email_change|invite|magiclink)/.exec(location.hash + location.search) || [])[1] || "";   // what an emailed link was for
  var RESET = /[?&]reset(=|&|$)/.test(location.search);   // the "Forgot password" tab
  // coming back from X without signing in: "email" = X shared no email address, "cancel" = they backed out (a stale emailed link also says access_denied, with an otp_ code)
  var BACK = location.hash + location.search, X_FAIL = /external(\+|%20|\s)provider/i.test(BACK) ? "email" : /[#&?]error=access_denied/.test(BACK) && !/error_code=(otp_|email_)/.test(BACK) && !/error_description=[^&]*link/i.test(BACK) ? "cancel" : "";
  var LINK_ERR = X_FAIL ? "" : (/error_description=([^&]+)/.exec(location.hash + location.search) || [])[1];
  var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  sb.auth.onAuthStateChange(function (ev) { if (ev === "PASSWORD_RECOVERY") { LINK = "recovery"; if (window.__bkReady) render(); } });
  var LETTERS = ["A", "B", "C", "D"];
  var ERR = {
    not_signed_in: "Sign in to claim cards.",
    account_required: "Sign in or create a free account to claim cards.",
    blocked: "Your account can’t claim right now. Message Brick through Feedback.",
    own_sale: "This is your own store’s sale, so you can’t claim cards in it. You can claim in any other store’s sale.",
    not_open_yet: "This sale hasn’t opened yet.",
    closed: "This board is closed.",
    not_available: "That card isn’t available anymore.",
    bad_letter: "That claim isn’t offered on this board.",
    already_leading: "You’re already leading on that one.",
    c_taken: "Someone already has the C cleanup on this board.",
    unpaid_invoice: "Pay your open invoice first, then you can claim in this sale (Account → Invoices).",
    locked: "Too late to cancel: your claim locked.",
    empty: "Write something first."
  };

  /* ---------- helpers ---------- */
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(c) { c = Math.round(c || 0); var n = Math.abs(c); return (c < 0 ? "-" : "") + "$" + Math.floor(n / 100).toLocaleString("en-US") + "." + String(n % 100).padStart(2, "0"); }
  function cents(c) { return c < 100 && c % 100 ? c + "¢" : money(c).replace(/\.00$/, ""); }
  function imgUrl(p) { if (!p) return ""; p = String(p).replace(/#.*$/, ""); if (/^https?:\/\//.test(p)) return p; return cfg.supabaseUrl + "/storage/v1/object/public/card-photos/" + p.split("/").map(encodeURIComponent).join("/"); }
  function pic(p, alt, fit) { return window.BBCrop ? BBCrop.html(p, imgUrl, alt, fit) : '<img src="' + esc(imgUrl(p)) + '" alt="' + esc(alt || "") + '" loading="lazy">'; }
  function now() { return Date.now() + B.offset; }
  function errText(e) {
    var m = (e && (e.message || e.error_description || e.msg)) || String(e || "");
    var ne = m.match(/not_enough:([A-DF])/); if (ne) return ne[1] === "A" || ne[1] === "F" ? "Someone already has the top claim on this card." : "Someone has " + ne[1] + " on this card. Pick a higher letter to beat it.";
    var vl = m.match(/vip_limit:(\d+)/); if (vl) return "You’ve reached your " + money(+vl[1]) + " credit limit.";
    for (var k in ERR) if (m.indexOf(k) >= 0) return ERR[k];
    return "Something went wrong. Try again.";
  }
  var toastT;
  function toast(msg, kind) {
    var t = document.getElementById("toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.className = "toast" + (kind ? " " + kind : ""); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 4800);
  }
  function fmtLeft(ms) {
    if (ms <= 0) return "0:00";
    var s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    if (d) return d + "d " + h + "h"; if (h) return h + "h " + String(m).padStart(2, "0") + "m"; return m + ":" + String(sec).padStart(2, "0");
  }
  function etTime(iso) { try { return new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET"; } catch (e) { return new Date(iso).toLocaleString(); } }
  function isTop(l) { return l === "A" || l === "F"; }   // nothing beats these
  function isPhone() { return window.matchMedia("(max-width: 720px)").matches; }
  function letterPrice(s, l) { return l === "F" ? s.price_full_cents : s["price_" + l.toLowerCase() + "_cents"]; }
  function letterMeaning(s, l, boardNum, num) {
    if (l === "F") return "You claim card #" + num + " for " + money(s.price_full_cents) + ". First confirmed claim wins it.";
    if (l === "A") return "A is the top claim: card #" + num + " for " + money(s.price_a_cents) + ". Nobody can beat an A.";
    if (l === "B") return "B claims card #" + num + " for " + money(s.price_b_cents) + ". Someone can still beat it with an A until the board closes.";
    if (l === "C") return "C is a cleanup claim: at close you get EVERY card on board " + boardNum + " that nobody claimed with A or B, at " + money(s.price_c_cents) + " each. That can be several cards.";
    return "D claims just card #" + num + " for " + money(s.price_d_cents) + ", and only counts if nobody takes the C cleanup on this board. A, B or C beat it.";
  }

  /* ---------- state ---------- */
  var B = {
    session: null, profile: null, brick: null, settings: null, sales: [], offset: 0,
    tab: ls("bk-tab") || "open", sale: null, cards: [], boards: [], board: null, zoom: false, page: 0, modal: null,
    pending: null, archiveQ: "", archive: [], view: +(ls("bk-view") || 0), zview: ls("bk-zview") || "photo", quick: ls("bk-quick") === "1", flip: {},
    lastStates: {}, authMode: "in", browse: ls("bk-browse") === "1", publicHandle: ""
  };

  /* ---------- data ---------- */
  async function loadSettings() {
    var r = await sb.from("settings").select("shop_name,brick_name,pay,brick_faq,free_ship_cents,deposit_cents,countdown_seconds").eq("id", 1).single();
    B.settings = r.data || { brick_name: "Brick Room", pay: {} };
    document.title = B.settings.brick_name || "Brick Room";
  }
  async function loadStores() {
    var r = await sb.rpc("public_stores");
    if (!r.error) B.stores = r.data || [];
  }
  function storeOf(sellerId) { return (B.stores || []).find(function (x) { return sellerId ? x.id === sellerId : x.house; }) || null; }
  function storeBySlug(slug) { return (B.stores || []).find(function (x) { return x.slug === slug; }) || null; }
  async function loadSales() {
    sb.rpc("close_due_sales").then(function () {}, function () {});
    var both = await Promise.all([sb.rpc("brick_sales"), sb.rpc("sale_covers")]), r = both[0];
    B.covers = {}; ((both[1] && both[1].data) || []).forEach(function (x) { B.covers[x.sale_id] = x.fronts || []; });
    B.sales = r.data || [];
    if (B.sales[0] && B.sales[0].server_now) B.offset = Date.parse(B.sales[0].server_now) - Date.now();
  }
  async function loadMine() {
    if (!B.session) { B.brick = null; return; }
    var r = await sb.rpc("my_brick");
    if (!r.error && r.data) {
      var prev = B.brick; B.brick = r.data; B.profile = r.data.profile;
      // raising your own claim isn't being bumped, and a C covers its whole board, so one card taken from it isn't either
      B.brick.claims = (B.brick.claims || []).filter(function (k) { return k.letter === "C" || k.state !== "bumped" || !k.lead_mine; });
      B.brick.claims.forEach(function (k) { if (k.letter === "C") k.state = "leading"; });
      if (r.data.server_now) B.offset = Date.parse(r.data.server_now) - Date.now();
      detectOutbid(prev, B.brick);
    }
  }
  async function loadBoard() {
    if (!B.sale) return;
    var r = await sb.rpc("brick_board", { p_sale: B.sale.id });
    if (r.error) return;
    B.cards = r.data || [];
    if (B.cards[0]) B.offset = Date.parse(B.cards[0].server_now) - Date.now();
    var map = {}; B.boards = [];
    B.cards.forEach(function (c) { if (!map[c.board_id]) { map[c.board_id] = { id: c.board_id, num: c.board_num, cards: [] }; B.boards.push(map[c.board_id]); } map[c.board_id].cards.push(c); });
    B.boards.sort(function (a, b) { return a.num - b.num; });
    B.boards.forEach(function (b) { b.cards.sort(function (x, y) { return x.spot - y.spot; }); b.photo = window.BBCrop ? BBCrop.boardPhoto(b.cards.map(function (x) { return x.front; })) : null; });
  }
  // a board made from one photo (a binder page): the photo itself, with each card as a tap spot
  function spotStyle(c) { var b = BBCrop.parse(c.front); return 'left:' + (b.x * 100).toFixed(2) + '%;top:' + (b.y * 100).toFixed(2) + '%;width:' + (b.w * 100).toFixed(2) + '%;height:' + (b.h * 100).toFixed(2) + '%'; }
  function photoMode(b) { return !!(b && b.photo) && B.zview !== "cards"; }
  function detectOutbid(prev, next) {
    if (!prev || !next) return;
    var was = {}; (prev.claims || []).forEach(function (k) { was[k.id] = k.state; });
    (next.claims || []).forEach(function (k) {
      if (was[k.id] === "leading" && k.state === "bumped") {
        var msg = "Outbid! Someone topped your " + k.letter + " on card #" + k.num + " (board " + k.post + "). " + (isTop(k.lead_letter) ? "They have the top claim, so it can’t be raised." : "Raise before it closes.");
        toast(msg, "alert"); buzz();
        try { if (window.Notification && Notification.permission === "granted" && document.hidden) new Notification("You got outbid", { body: msg }); } catch (e) {}
      }
    });
  }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate([60, 40, 60]); } catch (e) {} }

  /* ---------- running total ---------- */
  function totals() {
    var b = B.brick, out = { won: 0, leading: 0, cPending: 0, cCards: 0, count: 0, bumped: 0, stack: null };
    if (!b) return out;
    out.stack = (b.stacks || []).find(function (s) { return s.status === "open" || s.status === "ship_requested"; }) || null;
    if (out.stack) out.won = out.stack.won_cents;
    (b.claims || []).forEach(function (k) {
      if (k.state !== "leading") { out.bumped++; return; }
      if (k.letter === "C") { out.cPending += k.cents * k.c_cards; out.cCards += k.c_cards; } else { out.leading += k.cents; out.count++; }
    });
    out.total = out.won + out.leading + out.cPending;
    return out;
  }
  function totalHTML(compact) {
    if (!B.session) return compact ? '<div class="tb-in"><b>Your Brick</b><button class="btn sm primary" data-act="tab" data-tab="account">Sign in</button></div>'
      : '<div class="side-in"><div class="eyebrow">Your Brick</div><p class="note">Sign in to start claiming. Your running total shows up here.</p><button class="btn primary" data-act="tab" data-tab="account">Sign in or create an account</button></div>';
    var t = totals(), fs = (B.brick && B.brick.settings.free_ship_cents) || 7500, left = Math.max(0, fs - t.total), pct = Math.min(100, Math.round(t.total / fs * 100));
    var vip = B.brick && B.brick.vip_limit_cents;
    if (compact) return '<div class="tb-in"><span class="tb-total"><span class="eyebrow">Brick</span> <b class="price">' + money(t.total) + '</b></span>'
      + '<span class="meter"><i style="width:' + pct + '%"></i></span><span class="tb-ship">' + (left ? money(left) + ' to free ship' : 'Free shipping ✓') + '</span></div>';
    return '<div class="side-in"><div class="row2"><div class="eyebrow">Your Brick' + (B.profile && B.profile.spot ? ' · spot ' + esc(B.profile.spot) : '') + '</div>' + (B.profile && B.profile.is_vip ? '<span class="vip">★ VIP</span>' : '') + '</div>'
      + '<div class="big price">' + money(t.total) + '</div>'
      + '<div class="shipgoal"><p class="note">' + (left ? '<b>' + money(left) + '</b> away from free shipping' : '<b>Free shipping unlocked.</b>') + '</p>'
      + '<div class="meter thin" role="progressbar" aria-label="Progress to free shipping" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><i style="width:' + pct + '%"></i></div><p class="goalends"><span>' + money(t.total) + '</span><span>' + money(fs) + '</span></p></div>'
      + '<ul class="kv"><li><span>Leading on</span><b>' + t.count + ' card' + (t.count === 1 ? '' : 's') + ' · ' + money(t.leading) + '</b></li>'
      + (t.cCards ? '<li><span>C cleanup so far</span><b>' + t.cCards + ' card' + (t.cCards === 1 ? '' : 's') + ' · ' + money(t.cPending) + '</b></li>' : '')
      + (t.won ? '<li><span>Already in your Brick</span><b>' + money(t.won) + '</b></li>' : '')
      + (t.bumped ? '<li class="bad"><span>Bumped</span><b>' + t.bumped + '</b></li>' : '')
      + (vip ? '<li><span>VIP credit</span><b>' + money(B.brick.exposure_cents) + ' / ' + money(vip) + '</b></li>' : '') + '</ul>'
      + '<button class="btn goldline" data-act="tab" data-tab="stack">Open My Stack</button></div>';
  }

  /* ---------- page ---------- */
  var TABS = [["upcoming", "Upcoming"], ["open", "Open Stacks"], ["stores", "Stores"], ["stack", "My Stack"], ["faq", "FAQ / Help"], ["account", "Account"], ["feedback", "Feedback"]];
  function render() {
    var s = B.settings || {};
    if (LINK === "recovery" && B.session) { app.innerHTML = newPassHTML(); return; }
    if (RESET && LINK !== "recovery") { if (!document.getElementById("resetform")) app.innerHTML = resetHTML(); return; }
    if (!B.session && !B.browse && !B.publicHandle && !B.storeSlug) { app.innerHTML = authHTML(true); return; }
    var lastCall = B.sales.filter(function (x) { return x.state === "open" && Date.parse(x.closes_at) - now() < 3600000; })[0];
    app.innerHTML = '<div class="topbar" id="topbar">' + totalHTML(true) + '</div>'
      + '<div class="wrap">' + (B.session && B.seller ? '<nav class="modeswitch" aria-label="Switch between buying and selling"><a href="brick.html" aria-current="page">Buying</a><a href="seller/">Selling</a></nav>' : '') + '<header class="top bk-top"><div><div class="eyebrow">BrickElite stack sales</div><h1>' + esc(s.brick_name || "Brick Room") + '</h1><p class="tagline">Build your Brick, one card at a time. Tap, claim and watch your total.</p></div>'
      + '<nav class="tabs bk-tabs" aria-label="Sections">' + TABS.map(function (t) { return '<button data-act="tab" data-tab="' + t[0] + '" aria-pressed="' + (B.tab === t[0]) + '">' + t[1] + (t[0] === "stack" && totals().bumped ? ' <span class="dot"></span>' : '') + '</button>'; }).join("") + '</nav></header>'
      + (lastCall ? '<div class="lastcall">⏰ Last call: <b>' + esc(lastCall.name) + '</b> closes in <b data-countdown="' + esc(lastCall.closes_at) + '">' + fmtLeft(Date.parse(lastCall.closes_at) - now()) + '</b></div>' : '')
      + '<div class="bk-layout"><main id="main" class="bk-main"></main><aside class="bk-side panel" id="side">' + totalHTML(false) + '</aside></div><div id="fbfoot"></div></div>'
      + '<div id="overlay"></div>';
    renderMain();
  }
  function renderSide() { var el = document.getElementById("side"); if (el) el.innerHTML = totalHTML(false); var tb = document.getElementById("topbar"); if (tb) tb.innerHTML = totalHTML(true); }
  // Redraw without blinking: skip it when nothing changed (countdowns tick on their own), and keep the photos already on screen.
  function paint(el, html) {
    var same = html.replace(/(data-countdown="[^"]*">)[^<]*/g, "$1");
    if (el._same === same && el.firstChild && el._first === el.firstChild) return;
    var box = document.createElement("div"), old = {}, key = function (i) { return [i.getAttribute("src"), i.className, i.getAttribute("style"), i.alt].join("|"); };
    el.querySelectorAll("img").forEach(function (i) { (old[key(i)] = old[key(i)] || []).push(i); });
    box.innerHTML = html;
    box.querySelectorAll("img").forEach(function (i) { var o = old[key(i)]; if (o && o.length) i.replaceWith(o.shift()); });
    el.replaceChildren.apply(el, Array.from(box.childNodes));
    el._same = same; el._first = el.firstChild;
  }
  function renderMain() {
    var el = document.getElementById("main"); if (!el) return;
    fbFoot();
    if (B.publicHandle) { el.innerHTML = '<p class="note">Loading…</p>'; showPublic(el); return; }
    if (B.tab === "upcoming") el.innerHTML = upcomingHTML();
    else if (B.sale && (B.tab === "open" || B.tab === "stores")) paint(el, saleHTML());
    else if (B.tab === "open") el.innerHTML = openHTML();
    else if (B.tab === "stores") el.innerHTML = B.storeSlug ? storeHTML() : storesHTML();
    else if (B.tab === "stack") el.innerHTML = B.session ? stackHTML() : authHTML(false);
    else if (B.tab === "faq") el.innerHTML = faqHTML();
    else if (B.tab === "account") el.innerHTML = B.session ? accountHTML() : authHTML(false);
    else if (B.tab === "feedback") el.innerHTML = feedbackHTML();
    else if (B.tab === "archive") el.innerHTML = archiveHTML();
    if (B.tab === "archive") runArchive();
  }

  /* ---------- sign in ---------- */
  function authHTML(full) {
    var h = '<section class="panel auth' + (full ? ' authfull' : '') + '">' + (full ? '<div class="eyebrow">Welcome to the Brick Squad</div><h1 class="authh">' + esc((B.settings && B.settings.brick_name) || "Brick Room") + '</h1><p class="tagline">BrickElite stack sales, right here. No typing claims, no waiting for a like. Just tap, claim and watch your total.</p>' : '<h2>Sign in to claim</h2>')
      + (cfg.xLogin ? '<button class="btn xbtn big" data-act="x-login"><span class="xlogo">𝕏</span> Continue with X</button>'
      + '<div class="or"><span>No X? No problem.</span></div>' : '')
      + (X_FAIL ? '<p class="warn" id="x-fail" role="alert">' + (X_FAIL === "email" ? 'X didn’t share an email address for your account, so we couldn’t sign you in. Create a free account with your email below instead. It works just the same.' : 'X sign-in was canceled. Try again, or use your email below.') + '</p>' : '')
      + '<form id="authform" class="fields1"><label class="field">Email<input id="a-email" type="email" autocomplete="email" required></label><label class="field">Password<input id="a-pass" type="password" autocomplete="' + (B.authMode === "up" ? 'new-password' : 'current-password') + '" minlength="6" required></label>'
      + (B.authMode === "up" ? '<label class="field">Name or handle<input id="a-handle" maxlength="40" placeholder="What other buyers see"></label>' : '')
      + '<button class="btn primary big" type="submit">' + (B.authMode === "up" ? 'Create free account' : 'Sign in') + '</button>'
      + (B.authMode === "up" ? '<p class="note">By creating an account you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a>, and confirm you’re 18 or older (or have a parent’s permission).</p>' : '')
      + '<p class="note">' + (B.authMode === "up" ? 'Have an account? <a href="#" data-act="auth-mode" data-m="in">Sign in</a>' : 'New here? <a href="#" data-act="auth-mode" data-m="up">Create a free account</a>') + ' · <a href="?reset" target="_blank" rel="noopener" id="a-forgot">Forgot password</a></p><p class="warn" id="a-err" hidden></p></form>'
      + (full ? '<button class="btn ghost" data-act="browse">Just looking? Browse the boards</button>' : '') + '</section>';
    return full ? '<div class="wrap authwrap">' + h + '</div>' : h;
  }
  function resetHTML() {
    var em = ""; try { em = new URLSearchParams(location.search).get("email") || ""; } catch (er) {}
    return '<div class="wrap authwrap"><section class="panel auth authfull"><div class="eyebrow">Forgot password</div><h1 class="authh">Reset your password</h1>'
      + '<p class="tagline">Type the email you signed up with and we’ll send you a link to choose a new password.</p>'
      + '<form id="resetform" class="fields1"><label class="field">Email<input id="r-email" type="email" autocomplete="email" required value="' + esc(em) + '"></label>'
      + '<button class="btn primary big" type="submit">Send reset link</button><p class="warn" id="r-msg" role="status" hidden></p></form>'
      + '<p class="note"><a href="' + esc(location.pathname) + '">Back to sign in</a></p></section></div>';
  }
  function newPassHTML() {
    return '<div class="wrap authwrap"><section class="panel auth authfull"><div class="eyebrow">Reset password</div><h1 class="authh">Choose a new password</h1>'
      + '<form id="newpass" class="fields1"><label class="field">New password<input id="np1" type="password" autocomplete="new-password" minlength="8" required></label>'
      + '<label class="field">New password again<input id="np2" type="password" autocomplete="new-password" minlength="8" required></label>'
      + '<button class="btn primary big" type="submit">Save new password</button><p class="warn" id="np-err" hidden></p></form></section></div>';
  }
  async function afterSignIn() {
    var r = await sb.auth.getSession(); B.session = r.data && r.data.session;
    if (B.session && B.session.user && B.session.user.is_anonymous) { await sb.auth.signOut(); B.session = null; }
    if (B.session) {
      var p = await sb.rpc("ensure_profile");
      if (p.error) toast(errText(p.error));
      // sellers get the Buying | Selling switch
      var ma = (await Promise.all([sb.rpc("my_access"), loadMine()]))[0]; B.seller = !!(ma && !ma.error && ma.data);
      var pv = B.profile && B.profile.prefs || {};
      if (pv.view && !ls("bk-view")) B.view = +pv.view;
      if (pv.quick != null && ls("bk-quick") == null) B.quick = !!pv.quick;
    }
  }

  /* ---------- upcoming ---------- */
  function priceLine(s) { return s.format === "full" ? cents(s.price_full_cents) + ' a card' : 'A ' + cents(s.price_a_cents) + ' · B ' + cents(s.price_b_cents) + ' · C ' + cents(s.price_c_cents) + ' · D ' + cents(s.price_d_cents); }
  function pricePills(s) {
    return '<span class="pills">' + (s.format === "full" ? '<span class="pill"><b>' + cents(s.price_full_cents) + '</b> a card</span>'
      : ["a", "b", "c", "d"].map(function (l) { return '<span class="pill">' + l.toUpperCase() + ' <b>' + cents(s["price_" + l + "_cents"]) + '</b></span>'; }).join("")) + '</span>';
  }
  function upcomingHTML() {
    var list = B.sales.filter(function (s) { return s.state === "upcoming"; }).sort(function (a, b) { return Date.parse(a.opens_at) - Date.parse(b.opens_at); });
    return '<h2 class="sec">Upcoming Releases</h2>' + (list.length ? '<div class="salegrid">' + list.map(upCard).join("") + '</div>' : '<p class="empty">Nothing scheduled right now. Check back soon.</p>');
  }
  function byStore(s) {
    var st = storeOf(s.seller_id); if (!st || (B.stores || []).length < 2) return s.seller_name ? '<p class="note">by ' + esc(s.seller_name) + '</p>' : '';
    return '<p class="note">by <a href="?store=' + encodeURIComponent(st.slug) + '" data-act="store" data-slug="' + esc(st.slug) + '">' + esc(st.name) + '</a></p>';
  }
  function upCard(s) {
      return '<article class="salecard up"><div class="sc-top"><span class="chip acc">Drops ' + esc(etTime(s.opens_at)) + '</span>' + (s.event_tag ? '<span class="chip">' + esc(s.event_tag) + '</span>' : '') + '</div><h3>' + esc(s.name) + '</h3>'
        + byStore(s)
        + '<div class="cd"><span class="eyebrow">Opens in</span><b data-countdown="' + esc(s.opens_at) + '">' + fmtLeft(Date.parse(s.opens_at) - now()) + '</b></div>'
        + '<ul class="kv"><li><span>Cards</span><b>' + s.cards_posted + ' on ' + s.boards + ' board' + (s.boards === 1 ? '' : 's') + '</b></li><li><span>Prices</span>' + pricePills(s) + '</li><li><span>Closes</span><b>' + esc(etTime(s.closes_at)) + '</b></li></ul>'
        + '<p class="note">All cards are released at once when it opens.</p></article>';
  }

  /* ---------- open stacks ---------- */
  function openHTML() {
    var list = B.sales.filter(function (s) { return s.state === "open"; });
    var closed = B.sales.filter(function (s) { return s.state === "closed"; }).slice(0, 6);
    return '<div class="row2"><h2 class="sec">Open Stacks</h2><button class="btn sm" data-act="tab" data-tab="archive">Search leftovers</button></div>'
      + (list.length ? '<div class="salegrid">' + list.map(saleCard).join("") + '</div>' : noneOpenHTML())
      + (closed.length ? '<h3 class="sub">Recently closed</h3><div class="salegrid">' + closed.map(saleCard).join("") + '</div>' : '');
  }
  function noneOpenHTML() {
    var next = B.sales.filter(function (s) { return s.state === "upcoming"; }).sort(function (a, b) { return Date.parse(a.opens_at) - Date.parse(b.opens_at); })[0];
    return '<section class="nodrop"><svg class="nd-art" viewBox="0 0 120 96" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><rect x="38" y="14" width="44" height="62" rx="5" transform="rotate(-16 60 82)"/><rect x="38" y="14" width="44" height="62" rx="5" transform="rotate(16 60 82)"/><rect x="38" y="10" width="44" height="62" rx="5" fill="#12141c"/><path d="M60 28l9 13-9 13-9-13z"/></g></svg>'
      + (next ? '<div class="eyebrow">Next drop</div><h3>' + esc(next.name) + '</h3><b class="nd-clock" data-countdown="' + esc(next.opens_at) + '">' + fmtLeft(Date.parse(next.opens_at) - now()) + '</b><p class="note">Opens ' + esc(etTime(next.opens_at)) + ' · ' + next.cards_posted + ' cards</p>'
        + '<button class="btn primary big" data-act="tab" data-tab="upcoming">See upcoming drops</button>'
        : '<h3>No stacks open right now</h3><p class="note">The next drop hasn’t been scheduled yet. Leftovers from past sales are still up for grabs.</p><button class="btn primary big" data-act="tab" data-tab="archive">Search leftovers</button>') + '</section>';
  }
  function coverHTML(s) {
    var f = (B.covers && B.covers[s.id]) || []; if (!f.length && s.cover) f = [s.cover];
    return f.length ? '<span class="sc-art">' + f.map(function (p) { return '<span class="sc-card">' + pic(p, "", "cover") + '</span>'; }).join("") + '</span>' : '';
  }
  function saleCard(s) {
    var closing = Date.parse(s.closes_at) - now();
    return '<button class="salecard" data-act="sale" data-id="' + s.id + '">' + coverHTML(s)
      + '<span class="sc-body"><span class="sc-top">' + (s.state === "open" ? '<span class="chip ok">Live</span>' : '<span class="chip">Closed</span>') + (s.event_tag ? '<span class="chip">' + esc(s.event_tag) + '</span>' : '') + '</span><h3>' + esc(s.name) + '</h3>'
      + (s.state === "open" ? '<span class="cd"><span class="eyebrow">Closes in</span><b data-countdown="' + esc(s.closes_at) + '">' + fmtLeft(closing) + '</b></span>' : '')
      + '<span class="stats"><span><b>' + s.cards_posted + '</b> posted</span><span><b>' + s.cards_sold + '</b> claimed</span><span><b>' + s.cards_left + '</b> left</span></span>'
      + (storeOf(s.seller_id) && (B.stores || []).length > 1 && B.tab !== "stores" ? '<span class="note">by <b>' + esc(storeOf(s.seller_id).name) + '</b></span>' : '')
      + pricePills(s) + '<span class="note">Created ' + new Date(s.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) + '</span></span></button>';
  }
  function cols(n) { return n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : n <= 25 ? 5 : 6; }
  function viewOptions(per) { return [4, 6, 9, 16].filter(function (v) { return v < per; }).concat([per]).filter(function (v, i, a) { return a.indexOf(v) === i; }); }
  function viewSize(per) {
    var v = B.view || (isPhone() ? (per >= 6 ? 4 : per) : per);
    return Math.min(per, viewOptions(per).indexOf(v) >= 0 ? v : per);
  }
  function cardState(c) {
    if (c.status === "won" || c.status === "archive_sold") return c.lead_mine || (B.profile && c.winner_handle === B.profile.handle) ? ["mine", "YOURS · " + (c.win_letter || "")] : ["won", "Won · " + (c.win_letter || "") + " @" + (c.winner_handle || "")];
    if (c.status === "archive") return ["unsold", "Leftover"];
    if (c.lead_mine && c.being_claimed) return ["locking", "Locking…"];
    if (c.lead_mine) return ["mine", "YOURS · " + c.lead_letter];
    if (c.my_bumped && !isTop(c.lead_letter)) return ["bumped", "Bumped · raise?"];
    if (c.being_claimed) return ["claiming", "Being claimed…"];
    if (isTop(c.lead_letter)) return ["taken", "Taken · " + (c.lead_letter === "F" ? "" : "A ") + "@" + (c.lead_handle || "")];
    if (c.lead_letter) return ["led", c.lead_letter + " @" + (c.lead_handle || "")];
    return ["open", "Open"];
  }
  function tileHTML(c, big) {
    var st = cardState(c), s = B.sale, open = s.state === "open";
    var quick = big && B.quick && open && B.session && st[0] !== "mine" && st[0] !== "taken";
    return '<div class="ctile st-' + st[0] + '" data-card="' + c.card_id + '"><button class="cimg" data-act="card" data-id="' + c.card_id + '" aria-label="Card ' + c.num + ', ' + esc(st[1]) + '">'
      + (c.front ? pic(c.front, "", "cover") : '<span class="noimg">#' + c.num + '</span>')
      + '<span class="cnum">' + c.num + '</span><span class="cstate">' + esc(st[1]) + '</span></button>'
      + (quick ? '<div class="qbtns">' + (s.format === "full" ? ['F'] : LETTERS).map(function (l) { return '<button class="qb" data-act="pick" data-id="' + c.card_id + '" data-l="' + l + '"' + (allowed(c, l) ? '' : ' disabled') + '>' + (l === "F" ? "Full" : l) + '<small>' + cents(letterPrice(s, l)) + '</small></button>'; }).join("") + '</div>' : '')
      + '</div>';
  }
  function saleHTML() {
    var s = B.sale, boards = B.boards;
    var h = '<div class="row2"><button class="btn ghost sm" data-act="back">← All sales</button>' + (s.state === "open" ? '<span class="cd inline"><span class="eyebrow">Closes in</span> <b data-countdown="' + esc(s.closes_at) + '">' + fmtLeft(Date.parse(s.closes_at) - now()) + '</b></span>' : '<span class="chip">Closed</span>') + '</div>'
      + '<div class="salehead"><h2>' + esc(s.name) + '</h2>' + byStore(s) + '<p class="note">' + priceLine(s) + ' · ' + s.cards_posted + ' cards · closes ' + esc(etTime(s.closes_at)) + '</p></div>';
    if (s.format !== "full") h += '<ul class="lkey" aria-label="What the letters mean">'
      + [["A", "", "Top claim. Nobody can beat it."], ["B", "", "Beats C and D. Only an A beats it."], ["C", " each", "Cleanup: every card on the board without an A or B when the sale closes."], ["D", "", "Just this card, if nobody takes C on that board."]].map(function (x) { return '<li><em class="bl l-' + x[0] + '">' + x[0] + '</em><span><b>' + cents(letterPrice(s, x[0])) + x[1] + '</b> ' + x[2] + '</span></li>'; }).join("") + '</ul>';
    if (!boards.length) return h + '<p class="empty">' + (s.state === "upcoming" ? 'The cards appear when the sale opens.' : 'Loading boards…') + '</p>';
    var seen = seenBoards(), left = boards.filter(function (b) { return !seen[b.id]; }).length;
    h += '<div class="seenbar"><span class="seg" role="group" aria-label="Which boards to show"><button data-act="unseen" data-v="0" aria-pressed="' + !B.unseen + '">All boards</button><button data-act="unseen" data-v="1" aria-pressed="' + !!B.unseen + '">Not seen yet (' + left + ')</button></span></div>';
    if (B.unseen && !left) h += '<p class="empty">You’ve looked at every board.</p>';
    h += '<div class="boardgrid">' + boards.map(function (b, i) {
      if (B.unseen && seen[b.id]) return "";
      var badge = function (x) { return x.lead_letter ? '<em class="bl l-' + x.lead_letter + '">' + (x.lead_letter === "F" ? "✕" : x.lead_letter) + '</em>' : ''; }, sn = seen[b.id] ? ' · <span class="seen">Seen ✓</span>' : '';
      var c = cols(s.per_board), mine = b.cards.filter(function (x) { return cardState(x)[0] === "mine"; }).length, bumped = b.cards.filter(function (x) { return cardState(x)[0] === "bumped"; }).length;
      if (b.photo) return '<button class="bthumb" data-act="board" data-i="' + i + '"><span class="bphoto" style="aspect-ratio:' + b.photo.r + '"><img src="' + esc(imgUrl(b.photo.src)) + '" alt="Board ' + b.num + ' photo" loading="lazy">'
        + b.cards.map(function (x) { return '<span class="bspot st-' + cardState(x)[0] + '" style="' + spotStyle(x) + '"><i>' + x.num + '</i>' + badge(x) + '</span>'; }).join("") + '</span>'
        + '<span class="blabel">Board ' + b.num + sn + (mine ? ' · <b class="okc">' + mine + ' yours</b>' : '') + (bumped ? ' · <b class="badc">' + bumped + ' bumped</b>' : '') + '</span></button>';
      return '<button class="bthumb" data-act="board" data-i="' + i + '" style="--c:' + c + '"><span class="bgrid">' + b.cards.map(function (x) { var st = cardState(x)[0]; return '<span class="bcell st-' + st + '">' + (x.front ? pic(x.front, "", "cover") : '') + '<i>' + x.num + '</i>' + badge(x) + '</span>'; }).join("") + '</span>'
        + '<span class="blabel">Board ' + b.num + sn + (mine ? ' · <b class="okc">' + mine + ' yours</b>' : '') + (bumped ? ' · <b class="badc">' + bumped + ' bumped</b>' : '') + '</span></button>';
    }).join("") + '</div>';
    return h;
  }

  // boards this visitor has opened, kept on their own device
  function seenKey() { return "bk-seen-" + (B.sale ? B.sale.id : ""); }
  function seenBoards() { var o = {}; (ls(seenKey()) || "").split(",").forEach(function (x) { if (x) o[x] = 1; }); return o; }
  function markSeen(id) { var o = seenBoards(); if (!o[id]) { o[id] = 1; ls(seenKey(), Object.keys(o).join(",")); } }

  /* ---------- zoomed board ---------- */
  function openBoard(i, fromEl) {
    B.board = i; B.page = 0; B.zoom = true; renderZoom(fromEl);
  }
  function renderZoom(fromEl) {
    var ov = document.getElementById("overlay"); if (!ov) return;
    if (!B.zoom || B.board == null || !B.boards[B.board]) { ov.innerHTML = ""; document.body.classList.remove("noscroll"); return; }
    markSeen(B.boards[B.board].id);
    var s = B.sale, b = B.boards[B.board], per = s.per_board, pm = photoMode(b), vs = pm ? b.cards.length : viewSize(per), pages = Math.ceil(b.cards.length / vs);
    if (B.page >= pages) B.page = pages - 1;
    var shown = b.cards.slice(B.page * vs, B.page * vs + vs), c = isPhone() && vs === 6 ? 2 : cols(vs), big = c <= 2;
    var opts = viewOptions(per);
    paint(ov, '<div class="zoom" role="dialog" aria-label="Board ' + b.num + '"><div class="zbar"><button class="btn ghost sm" data-act="unzoom" aria-label="Close board">✕</button><div class="ztitle"><b>Board ' + b.num + '</b> <span class="note">of ' + B.boards.length + (pages > 1 ? ' · cards ' + shown[0].spot + '–' + shown[shown.length - 1].spot + ' of ' + b.cards.length : '') + '</span></div>'
      + (b.photo ? '<span class="seg" role="group" aria-label="Board view"><button data-act="zmode" data-m="photo" aria-pressed="' + pm + '">Photo</button><button data-act="zmode" data-m="cards" aria-pressed="' + !pm + '">Cards</button></span>' : '')
      + (!pm && opts.length > 1 ? '<label class="vsel">Show <select id="viewsize">' + opts.map(function (v) { return '<option value="' + v + '"' + (v === vs ? ' selected' : '') + '>' + v + '</option>'; }).join("") + '</select></label>' : '')
      + '</div><div class="zstage" id="zstage"><button class="znav prev" data-act="zprev" aria-label="Previous"' + (B.board === 0 && B.page === 0 ? ' disabled' : '') + '>‹</button>'
      + (pm ? '<div class="zphoto" style="--r:' + b.photo.r + '"><img src="' + esc(imgUrl(b.photo.src)) + '" alt="Board ' + b.num + ' photo" draggable="false">' + b.cards.map(function (x) {
          var st = cardState(x);
          return '<button class="zspot st-' + st[0] + '" data-act="card" data-id="' + x.card_id + '" style="' + spotStyle(x) + '" aria-label="Card ' + x.num + ', ' + esc(st[1]) + '"><span class="cnum">' + x.num + '</span>' + (st[0] !== "open" ? '<span class="cstate">' + esc(st[1]) + '</span>' : '') + '</button>';
        }).join("") + '</div>'
        : '<div class="zgrid' + (big ? ' big' : '') + '" style="--c:' + c + '">' + shown.map(function (x) { return tileHTML(x, big); }).join("") + '</div>')
      + '<button class="znav next" data-act="znext" aria-label="Next"' + (B.board === B.boards.length - 1 && B.page === pages - 1 ? ' disabled' : '') + '>›</button></div>'
      + (pages > 1 ? '<div class="dots">' + Array.from({ length: pages }, function (_, k) { return '<span class="' + (k === B.page ? 'on' : '') + '"></span>'; }).join("") + '</div>' : '')
      + '<p class="note zhint">' + (s.state === "open" ? (pm ? 'Tap a card on the photo to zoom in and claim it.' : 'Tap a card to claim it.') + ' Swipe for the next ' + (pages > 1 ? 'cards' : 'board') + '.' : 'This sale is closed.') + (big && s.state === "open" ? ' <label class="qtog"><input type="checkbox" id="quick"' + (B.quick ? ' checked' : '') + '> Quick claim buttons</label>' : '') + '</p></div>');
    document.body.classList.add("noscroll");
    var z = ov.querySelector(".zoom");
    if (fromEl && z && z.animate) {
      var r = fromEl.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
      z.animate([{ transform: "translate(" + (r.left + r.width / 2 - vw / 2) + "px," + (r.top + r.height / 2 - vh / 2) + "px) scale(" + Math.max(0.15, r.width / vw) + ")", opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }
  function zoomStep(d) {
    var s = B.sale, b = B.boards[B.board], vsOf = function (x) { return photoMode(x) ? x.cards.length : viewSize(s.per_board); }, pages = Math.ceil(b.cards.length / vsOf(b));
    if (d > 0) { if (B.page < pages - 1) B.page++; else if (B.board < B.boards.length - 1) { B.board++; B.page = 0; } else return; }
    else { if (B.page > 0) B.page--; else if (B.board > 0) { B.board--; B.page = Math.ceil(B.boards[B.board].cards.length / vsOf(B.boards[B.board])) - 1; } else return; }
    renderZoom();
    var g = document.querySelector(".zgrid,.zphoto"); if (g && g.animate) g.animate([{ transform: "translateX(" + (d > 0 ? 40 : -40) + "px)", opacity: 0.3 }, { transform: "none", opacity: 1 }], { duration: 180 });
  }

  /* ---------- card + claim ---------- */
  function cardById(id) { return B.cards.find(function (c) { return c.card_id === id; }); }
  function boardOf(c) { return B.boards.find(function (b) { return b.id === c.board_id; }); }
  function allowed(c, l) {
    // mirrors the server's rule so impossible letters are greyed out (the server still decides)
    var s = B.sale, lead = c.lead_letter, rank = { F: 1, A: 1, B: 2, C: 3, D: 4 };
    if (s.state !== "open" || c.status !== "open") return false;
    var abLead = lead && rank[lead] <= 2 ? lead : null;
    if (l === "A" || l === "B" || l === "F") return !abLead || rank[l] < rank[abLead];
    if (l === "C") return !c.board_c_handle && !abLead;   // start a cleanup from a card it would cover
    return !lead;
  }
  function openCard(id, preset) {
    var c = cardById(id); if (!c) return;
    B.modal = { id: id, letter: preset || null, step: preset ? "confirm" : "pick" };
    if (!B.session && B.sale.state === "open") { B.modal.step = "signin"; }
    renderModal();
  }
  function renderModal() {
    var ov = document.getElementById("modal"); if (!ov) { ov = document.createElement("div"); ov.id = "modal"; document.body.appendChild(ov); }
    if (!B.modal) { ov.innerHTML = ""; return; }
    var c = cardById(B.modal.id), s = B.sale; if (!c) { B.modal = null; ov.innerHTML = ""; return; }
    var st = cardState(c), b = boardOf(c), flipped = !!B.flip[c.card_id], letters = s.format === "full" ? ["F"] : LETTERS;
    var h = '<div class="mback" data-act="mclose"></div><div class="mcard" role="dialog" aria-label="Card ' + c.num + '"><button class="btn ghost sm mx" data-act="mclose" aria-label="Close">✕</button>'
      + '<div class="flipwrap"><div class="flipper' + (flipped ? ' flipped' : '') + '"><div class="face front">' + (c.front ? pic(c.front, "Card " + c.num + " front") : '<span class="noimg">#' + c.num + '</span>') + '</div>'
      + '<div class="face back">' + (c.back ? pic(c.back, "Card " + c.num + " back") : '<span class="noimg">No back photo</span>') + '</div></div><span class="cnum big">' + c.num + '</span>'
      + (B.modal.step === "confirm" ? '' : '<button class="znav cprev" data-act="cprev" aria-label="Previous card"' + (B.cards[0] === c ? ' disabled' : '') + '>‹</button><button class="znav cnext" data-act="cnext" aria-label="Next card"' + (B.cards[B.cards.length - 1] === c ? ' disabled' : '') + '>›</button>') + '</div>'
      + '<div class="minfo"><div class="row2"><b>Card #' + c.num + ' · board ' + b.num + '</b><button class="btn sm" data-act="flip">' + (flipped ? 'Show front' : 'Flip to back') + '</button></div>'
      + (c.title ? '<p class="note">' + esc(c.title) + '</p>' : '')
      + '<p class="leadline st-' + st[0] + '">' + (c.lead_letter ? (c.lead_mine ? 'You’re leading with <b>' + c.lead_letter + '</b>' : 'Top claim: <b>' + c.lead_letter + '</b> by @' + esc(c.lead_handle || "") + (c.being_claimed ? ' (being claimed)' : '')) : 'No claims yet.') + (c.board_c_handle && c.lead_letter !== "C" ? ' · C cleanup on this board: @' + esc(c.board_c_handle) : '') + '</p>';
    if (B.modal.step === "signin") h += '<p class="note">Sign in to claim this card.</p><button class="btn primary big" data-act="tab" data-tab="account">Sign in or create an account</button>';
    else if (s.state !== "open") h += '<p class="note">' + (s.state === "closed" ? 'This sale has closed.' : 'This sale opens ' + esc(etTime(s.opens_at)) + '.') + '</p>';
    else if (B.modal.step === "pick" && st[0] === "taken") h += '<p class="note"><b>This card is taken.</b> Nobody can beat ' + (c.lead_letter === "F" ? 'a full claim' : 'an A') + '. Swipe or use the arrows to see the next card.</p>';
    else if (B.modal.step === "pick") {
      h += '<div class="letters">' + letters.map(function (l) { var ok = allowed(c, l); return '<button class="lbtn' + (ok ? '' : ' off') + '" data-act="letter" data-l="' + l + '"' + (ok ? '' : ' disabled') + '><b>' + (l === "F" ? "Full" : l) + '</b><span>' + money(letterPrice(s, l)) + '</span></button>'; }).join("") + '</div>'
        + '<p class="note">Pick a claim. A tap never claims by itself: you’ll confirm on the next screen.</p>';
    } else {
      var l = B.modal.letter;
      h += '<div class="confirm"><div class="cl"><span class="bigl">' + (l === "F" ? "Full" : l) + '</span><span class="price">' + money(letterPrice(s, l)) + (l === "C" ? ' each' : '') + '</span></div><p>' + esc(letterMeaning(s, l, b.num, c.num)) + '</p></div>'
        + '<div class="acts"><button class="btn ghost" data-act="letter-back">Back</button><button class="btn primary big" data-act="confirm"' + (B.pending ? ' disabled' : '') + '>Confirm ' + (l === "F" ? "claim" : l) + '</button></div><p class="note">After you confirm, you get 3 seconds to cancel.</p>';
    }
    h += '</div>';
    var had = ov.querySelector(".mcard"), top = had ? had.scrollTop : 0;
    paint(ov, h);
    if (had) { var mc = ov.querySelector(".mcard"); mc.style.animation = "none"; if (ov._card === c.card_id) mc.scrollTop = top; }   // slide in only when it opens
    ov._card = c.card_id;
  }
  function cardStep(d) {
    var n = B.cards[B.cards.findIndex(function (x) { return x.card_id === B.modal.id; }) + d]; if (!n || B.pending || B.modal.step === "confirm") return;
    B.modal.id = n.card_id; B.modal.letter = null;
    var i = B.boards.findIndex(function (b) { return b.id === n.board_id; });
    B.board = i; B.page = photoMode(B.boards[i]) ? 0 : Math.floor(B.boards[i].cards.indexOf(n) / viewSize(B.sale.per_board));
    if (B.zoom) renderZoom();
    renderModal();
  }
  async function confirmClaim() {
    var m = B.modal; if (!m || B.pending) return;
    var c = cardById(m.id), l = m.letter;
    B.pending = { card: m.id, letter: l };
    var r = await sb.rpc("claim_card", { p_card: m.id, p_letter: l });
    if (r.error) { B.pending = null; toast(errText(r.error), "alert"); await refreshBoard(); renderModal(); return; }
    var d = r.data; B.offset = Date.parse(d.server_now) - Date.now();
    B.pending = { card: m.id, letter: l, claim: d.claim_id, locks: Date.parse(d.locks_at) };
    B.modal = null; renderModal();
    try { if (window.Notification && Notification.permission === "default") Notification.requestPermission(); } catch (e) {}
    countdown(c);
  }
  function countdown(c) {
    var ov = document.getElementById("cdown"); if (!ov) { ov = document.createElement("div"); ov.id = "cdown"; document.body.appendChild(ov); }
    function draw() {
      var p = B.pending; if (!p) { ov.innerHTML = ""; return; }
      var left = p.locks - now(), n = Math.max(0, Math.ceil(left / 1000));
      if (left <= 0) { ov.innerHTML = ""; land(c, p); return; }
      ov.innerHTML = '<div class="cdbox"><div class="cdnum" key="' + n + '">' + n + '</div><p>Claiming card #' + c.num + ' with <b>' + (p.letter === "F" ? "Full" : p.letter) + '</b></p><button class="btn big" data-act="cancel-claim">Cancel</button></div>';
      setTimeout(draw, Math.min(250, left));
    }
    draw();
  }
  async function cancelPending() {
    var p = B.pending; if (!p || !p.claim) return;
    var r = await sb.rpc("cancel_claim", { p_claim: p.claim });
    B.pending = null; var ov = document.getElementById("cdown"); if (ov) ov.innerHTML = "";
    if (r.error) toast(errText(r.error)); else toast("Claim cancelled.");
    await refreshBoard();
  }
  async function land(c, p) {
    B.pending = null;
    await Promise.all([refreshBoard(), loadMine()]);
    var now2 = cardById(c.card_id);
    if (now2 && now2.lead_mine) { win(now2); } else toast("Someone beat you to it. Try a higher letter.", "alert");
    renderSide();
  }
  function win(c) {
    var ov = document.createElement("div"); ov.className = "gotit"; ov.innerHTML = '<div class="gt">YOU GOT IT!</div><div class="gtsub">Card #' + c.num + ' · ' + c.lead_letter + '</div>';
    document.body.appendChild(ov); buzz();
    // the card slides into your Brick
    var tile = document.querySelector('.ctile[data-card="' + c.card_id + '"] img'), dest = document.querySelector(isPhone() ? "#topbar .tb-total" : "#side .big");
    if (tile && dest && tile.animate) {
      var a = tile.getBoundingClientRect(), z = dest.getBoundingClientRect(), fly = tile.cloneNode(); fly.className = "fly";
      fly.style.cssText = "left:" + a.left + "px;top:" + a.top + "px;width:" + a.width + "px;height:" + a.height + "px"; document.body.appendChild(fly);
      fly.animate([{ transform: "none", opacity: 1 }, { transform: "translate(" + (z.left - a.left) + "px," + (z.top - a.top) + "px) scale(.12)", opacity: .2 }], { duration: 700, easing: "cubic-bezier(.5,0,.3,1)" }).onfinish = function () { fly.remove(); };
    }
    setTimeout(function () { ov.classList.add("out"); setTimeout(function () { ov.remove(); }, 400); }, 1500);
  }
  async function refreshBoard() { await loadBoard(); if (B.zoom) renderZoom(); else if ((B.tab === "open" || B.tab === "stores") && B.sale) renderMain(); if (B.modal) renderModal(); }

  /* ---------- my stack ---------- */
  function stackHTML() {
    var b = B.brick; if (!b) return '<p class="note">Loading…</p>';
    var t = totals(), st = t.stack, fs = b.settings.free_ship_cents, p = B.profile;
    var leading = (b.claims || []).filter(function (k) { return k.state === "leading"; }), bumped = (b.claims || []).filter(function (k) { return k.state === "bumped"; });
    var h = '<h2 class="sec">My Stack</h2><div class="stackhead panel"><div><div class="eyebrow">Stacking spot</div><div class="spot">' + esc(p.spot || "—") + '</div></div><div><div class="eyebrow">Running total</div><div class="big price">' + money(t.total) + '</div></div>'
      + '<div class="grow"><div class="meter"><i style="width:' + Math.min(100, Math.round(t.total / fs * 100)) + '%"></i></div><p class="note">' + (t.total >= fs ? 'Free shipping unlocked.' : money(fs - t.total) + ' away from free shipping') + '</p></div>'
      + (b.vip_limit_cents ? '<div><div class="eyebrow">★ Gold star VIP credit</div><b>' + money(b.exposure_cents) + ' of ' + money(b.vip_limit_cents) + '</b></div>' : '') + '</div>';
    if (st) {
      h += '<div class="panel stackinfo"><div class="row2"><b>Stack ' + esc(st.code) + (st.seller_name ? ' · ' + esc(st.seller_name) : '') + '</b><span class="chip ' + (st.status === "ship_requested" ? "acc" : "ok") + '">' + ({ open: "Building", ship_requested: "Shipping requested", ready: "Ready to ship" }[st.status] || st.status) + '</span></div>'
        + '<p class="note">' + depositNote(st, t.total, fs) + ' Sales in this stack: ' + st.sales_done + ' of 2.' + (st.imported ? ' Carried over from Brick’s X sales.' : '') + '</p>'
        + (st.status === "open" && (st.won_cents > 0) ? '<button class="btn sm" data-act="ship" data-id="' + st.id + '">Ship my Brick now</button>' : '') + '</div>';
    }
    var lost = bumped.filter(function (k) { return isTop(k.lead_letter); }); bumped = bumped.filter(function (k) { return !isTop(k.lead_letter); });
    if (bumped.length) h += '<h3 class="sub bad">Bumped (' + bumped.length + ')</h3><div class="clist2">' + bumped.map(function (k) { return claimRow(k, true); }).join("") + '</div>';
    if (lost.length) h += '<h3 class="sub">Taken by someone else (' + lost.length + ')</h3><p class="note">Someone has the top claim, so these can’t be raised.</p><div class="clist2">' + lost.map(function (k) { return claimRow(k, true); }).join("") + '</div>';
    h += '<h3 class="sub">Leading now (' + leading.length + ')</h3>' + (leading.length ? '<div class="clist2">' + leading.map(function (k) { return claimRow(k, false); }).join("") + '</div>' : '<p class="empty">No live claims. Head to Open Stacks to start building.</p>');
    var won = st ? st.won : [], items = st ? st.items : [];
    if (won.length || items.length) h += '<h3 class="sub">In your Brick (' + (won.length + items.length) + ')</h3><div class="clist2">' + won.map(function (w) { return '<div class="crow"><span class="thumb">' + (w.front ? pic(w.front, "", "cover") : '') + '</span><span class="grow"><b>#' + w.num + (w.title ? ' · ' + esc(w.title) : '') + '</b><small>' + esc(w.sale) + ' · board ' + w.post + '</small></span><span class="chip ok">' + (w.letter === "L" ? "Leftover" : "Won · " + esc(w.letter)) + '</span><span class="price">' + money(w.cents) + '</span></div>'; }).join("")
      + items.map(function (i) { return '<div class="crow"><span class="thumb"></span><span class="grow"><b>' + esc(i.label) + '</b><small>From your X stack</small></span><span class="price">' + money(i.cents) + '</span></div>'; }).join("") + '</div>';
    h += '<div class="panel pubrow"><label class="autoread"><input type="checkbox" id="pubstack"' + (p.public_stack ? ' checked' : '') + '> Make my Brick public</label>' + (p.public_stack ? '<span class="note">Share: <a href="#u=' + encodeURIComponent(p.handle) + '">' + esc(location.origin + location.pathname) + '#u=' + esc(p.handle) + '</a></span>' : '<span class="note">Private: only you can see it.</span>') + '</div>';
    return h;
  }
  function depositNote(st, total, fs) {
    var d = money(st.deposit_cents || (B.brick.settings.deposit_cents));
    if (st.deposit_status === "waived") return "No shipping deposit for this stack.";
    if (st.deposit_status === "credited") return "Your " + d + " deposit is credited back: you reached " + money(fs) + ".";
    if (st.deposit_status === "forfeited") return "The deposit was forfeited.";
    if (st.deposit_status === "paid") return "Deposit " + d + " paid. Reach " + money(fs) + " and it’s credited back; otherwise it covers shipping.";
    return "Shipping deposit " + d + " (on your first invoice, or pay it now with your stack number in the note). Reach " + money(fs) + " and it’s credited back.";
  }
  function claimRow(k, bumped) {
    var cl = k.closes_at ? Date.parse(k.closes_at) - now() : 0, gone = bumped && isTop(k.lead_letter);
    return '<div class="crow' + (bumped ? ' bumped' : '') + '"><span class="thumb">' + (k.front ? pic(k.front, "", "cover") : '') + '</span><span class="grow"><b>#' + k.num + ' · ' + (k.letter === "C" ? "C cleanup (board " + k.post + ")" : k.letter) + (k.title ? ' · ' + esc(k.title) : '') + '</b><small>' + esc(k.sale) + ' · board ' + k.post + ' · closes in ' + fmtLeft(cl) + (k.letter === "C" ? ' · ' + k.c_cards + ' card' + (k.c_cards === 1 ? '' : 's') + ' still unclaimed' : '') + '</small></span>'
      + '<span class="chip ' + (bumped ? 'bad' : 'ok') + '">' + (gone ? 'Taken' : bumped ? 'Bumped' : 'Leading') + '</span><span class="price">' + money(k.letter === "C" ? k.cents * k.c_cards : k.cents) + '</span>'
      + (bumped && !gone ? '<button class="btn sm primary" data-act="goto" data-sale="' + k.sale_id + '" data-card="' + k.card_id + '">Raise</button>' : '<button class="btn sm ghost" data-act="goto" data-sale="' + k.sale_id + '" data-card="' + k.card_id + '">View</button>') + '</div>';
  }

  /* ---------- archive ---------- */
  function archiveHTML() {
    return '<div class="row2"><button class="btn ghost sm" data-act="tab" data-tab="open">← Open Stacks</button></div><h2 class="sec">Leftovers</h2><p class="note">Cards that didn’t sell stay in the archive at their box price. Search for a card, like “1983 Topps Nolan Ryan”.</p>'
      + '<div class="toolbar"><input id="aq" type="search" placeholder="Search player, year, set…" value="' + esc(B.archiveQ) + '"></div><div id="alist" class="archgrid"><p class="note">Searching…</p></div>';
  }
  var aTimer;
  async function runArchive() {
    var r = await sb.rpc("brick_archive", { p_q: B.archiveQ }); B.archive = r.data || [];
    var el = document.getElementById("alist"); if (!el) return;
    el.innerHTML = B.archive.length ? B.archive.map(function (c) {
      return '<article class="atile"><span class="aimg">' + (c.front ? pic(c.front, "", "cover") : '') + '</span><b>' + esc(c.title || ("Card #" + c.num)) + '</b><small>' + esc(c.details || c.sale) + '</small><div class="row2"><span class="price">' + money(c.cents) + '</span>'
        + (B.session ? '<span class="abtns"><button class="btn sm primary" data-act="buy" data-id="' + c.card_id + '" data-ship="0">Add to my Brick</button><button class="btn sm" data-act="buy" data-id="' + c.card_id + '" data-ship="1">Ship it now</button></span>' : '<button class="btn sm" data-act="tab" data-tab="account">Sign in to buy</button>') + '</div></article>';
    }).join("") : '<p class="empty">' + (B.archiveQ ? 'No leftovers match “' + esc(B.archiveQ) + '”.' : 'The archive is empty right now.') + '</p>';
  }

  /* ---------- stores ---------- */
  function monogram(name) { var w = String(name || "?").replace(/['’]s\b/gi, "").match(/[A-Za-z0-9]+/g) || ["?"]; return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); }
  function logoHTML(st, big) { return '<span class="stlogo' + (big ? ' big' : '') + '">' + (st.logo ? '<img src="' + esc(imgUrl(st.logo)) + '" alt="" loading="lazy">' : '<b>' + esc(monogram(st.name)) + '</b>') + '</span>'; }
  function storesHTML() {
    if (!B.stores) { loadStores().then(function () { if (B.tab === "stores" && !B.storeSlug && !B.sale) renderMain(); }); return '<h2 class="sec">Stores</h2><p class="note">Loading…</p>'; }
    return '<h2 class="sec">Stores</h2><p class="note">Every seller on ' + esc((B.settings && B.settings.brick_name) || "Brick Room") + ' has their own store. One account works in all of them; each store sends its own invoice.</p>'
      + '<div class="storegrid">' + B.stores.map(function (st) {
        return '<button class="storecard" data-act="store" data-slug="' + esc(st.slug) + '">' + logoHTML(st) + '<span class="stc-body"><h3>' + esc(st.name) + '</h3>' + (st.handle ? '<span class="note">@' + esc(st.handle) + '</span>' : '')
          + (st.bio ? '<span class="stc-bio">' + esc(st.bio) + '</span>' : '')
          + '<span class="stats">' + (st.live ? '<span class="chip ok">' + st.live + ' live</span>' : '') + (st.upcoming ? '<span class="chip acc">' + st.upcoming + ' upcoming</span>' : '') + '<span><b>' + st.sold + '</b> cards sold</span></span></span></button>';
      }).join("") + '</div>';
  }
  function storeHTML() {
    if (!B.stores) { loadStores().then(function () { if (B.tab === "stores") renderMain(); }); return '<p class="note">Loading…</p>'; }
    var st = storeBySlug(B.storeSlug);
    var back = '<div class="row2"><button class="btn ghost sm" data-act="stores-all">← All stores</button><button class="btn sm" data-act="store-share">Share this store</button></div>';
    if (!st) return back + '<p class="empty">We couldn’t find that store. It may have moved or closed.</p>';
    var mine = B.sales.filter(function (s) { return st.house ? !s.seller_id : s.seller_id === st.id; });
    var live = mine.filter(function (s) { return s.state === "open"; }), up = mine.filter(function (s) { return s.state === "upcoming"; }).sort(function (a, b) { return Date.parse(a.opens_at) - Date.parse(b.opens_at); }), past = mine.filter(function (s) { return s.state === "closed"; });
    return back + '<div class="storehead">' + logoHTML(st, true) + '<div><h2>' + esc(st.name) + '</h2>' + (st.handle ? '<a class="note" href="https://x.com/' + encodeURIComponent(st.handle) + '" target="_blank" rel="noopener">@' + esc(st.handle) + ' on X</a>' : '')
      + (st.bio ? '<p class="stbio">' + esc(st.bio) + '</p>' : '') + '<p class="stats"><span><b>' + st.live + '</b> live</span><span><b>' + st.upcoming + '</b> upcoming</span><span><b>' + st.sold + '</b> cards sold</span></p></div></div>'
      + '<h3 class="sub">Live now</h3>' + (live.length ? '<div class="salegrid">' + live.map(saleCard).join("") + '</div>' : '<p class="empty">Nothing live right now.</p>')
      + (up.length ? '<h3 class="sub">Coming up</h3><div class="salegrid">' + up.map(upCard).join("") + '</div>' : '')
      + (past.length ? '<h3 class="sub">Past sales</h3><div class="salegrid">' + past.slice(0, 12).map(saleCard).join("") + '</div>' : '');
  }
  function storeUrl(slug) { var u = new URL(location.href); u.hash = ""; u.search = slug ? "?store=" + encodeURIComponent(slug) : ""; return u.pathname + u.search; }
  function openStore(slug) { B.tab = "stores"; B.storeSlug = slug || ""; B.sale = null; B.cards = []; B.boards = []; B.publicHandle = ""; closeOverlays(); try { history.replaceState(null, "", storeUrl(B.storeSlug)); } catch (e) {} render(); window.scrollTo(0, 0); }

  /* ---------- account ---------- */
  function payLinks(amount, note, sellerId) {
    var st = sellerId ? storeOf(sellerId) : null;
    var p = (st && st.pay) || (B.brick && B.brick.settings.pay) || (B.settings && B.settings.pay) || {}, amt = (amount / 100).toFixed(2), clean = function (v) { return String(v || "").replace(/^[@$]/, "").trim(); }, out = [];
    if (p.venmo) out.push('<a class="btn sm" target="_blank" rel="noopener" href="https://venmo.com/' + encodeURIComponent(clean(p.venmo)) + '?txn=pay&amount=' + amt + '&note=' + encodeURIComponent(note) + '">Venmo</a>');
    if (p.cashapp) out.push('<a class="btn sm" target="_blank" rel="noopener" href="https://cash.app/$' + encodeURIComponent(clean(p.cashapp)) + '/' + amt + '">Cash App</a>');
    var pp = String(p.paypal || "").trim().replace(/^(https?:\/\/)?(www\.)?(paypal\.me|paypal\.com\/paypalme)\//i, "").replace(/^[@$]/, "").replace(/[\/?].*$/, "");
    if (pp) out.push(pp.indexOf("@") > 0 ? '<span class="note">PayPal: <b>' + esc(pp) + '</b></span>' : '<a class="btn sm" target="_blank" rel="noopener" href="https://www.paypal.com/paypalme/' + encodeURIComponent(pp) + '/' + amt + '">PayPal</a>');
    if (p.zelle) out.push('<span class="note">Zelle: <b>' + esc(p.zelle) + '</b></span>');
    return out.join(" ");
  }
  function invoiceHTML(i) {
    var st = { sent: ["Unpaid", "bad"], paid: ["Paid", "ok"], void: ["Void", ""] }[i.status] || [i.status, ""], code = (B.profile && B.profile.spot) || "";
    return '<details class="inv"><summary><b>' + esc(i.number) + '</b> <span class="chip ' + st[1] + '">' + st[0] + '</span> <span class="price">' + money(i.total_cents) + '</span> <span class="note">' + new Date(i.created_at).toLocaleDateString() + (i.status === "sent" && i.due_at ? ' · due ' + new Date(i.due_at).toLocaleDateString() : '') + '</span></summary>'
      + '<table class="itab"><tbody>' + (i.cards || []).map(function (c) { return '<tr><td>' + (c.post ? 'Board ' + c.post + ' #' + c.num + ' · ' + esc(c.letter || "") : esc(c.title || "")) + (c.sale ? '<small> ' + esc(c.sale) + '</small>' : '') + '</td><td class="r">' + money(c.cents) + '</td></tr>'; }).join("")
      + '<tr class="sumr"><td>Cards</td><td class="r">' + money(i.cards_cents) + '</td></tr>' + (i.deposit_cents ? '<tr><td>Shipping & handling deposit</td><td class="r">' + money(i.deposit_cents) + '</td></tr>' : '')
      + (i.credit_cents ? '<tr><td>Deposit credited back (you reached free shipping)</td><td class="r">−' + money(i.credit_cents) + '</td></tr>' : '') + (i.shipping_cents ? '<tr><td>Shipping</td><td class="r">' + money(i.shipping_cents) + '</td></tr>' : '')
      + (i.adjust_cents ? '<tr><td>Adjustment</td><td class="r">' + money(i.adjust_cents) + '</td></tr>' : '') + '<tr class="tot"><td>Total</td><td class="r">' + money(i.total_cents) + '</td></tr></tbody></table>'
      + (i.note ? '<p class="note">' + esc(i.note) + '</p>' : '')
      + (i.status === "sent" ? '<p class="note">Pay with one of the options below and put <b>' + esc(code) + '</b> (your stack number) in the payment note. ' + (i.seller_id && storeOf(i.seller_id) ? 'This invoice is from <b>' + esc(storeOf(i.seller_id).name) + '</b>: pay them directly. Pay within 7 days, or message ' + (storeOf(i.seller_id).handle ? '@' + esc(storeOf(i.seller_id).handle) + ' on X' : 'the store through Feedback') + ' if you need more time.' : 'Pay within 7 days, or message Brick through Feedback if you need more time.') + '</p><div class="paybtns">' + payLinks(i.total_cents, code + " " + i.number, i.seller_id) + '</div>' : '') + '</details>';
  }
  function accountHTML() {
    var p = B.profile || {}, pm = p.pay_methods || {}, invs = (B.brick && B.brick.invoices) || [];
    return '<h2 class="sec">Account</h2><div class="acct"><section class="panel"><h3>Your details</h3><div class="fields1">'
      + '<label class="field">Name or handle (shown on claims)<input id="p-handle" value="' + esc(p.handle) + '" maxlength="40"></label>'
      + '<label class="field">Email<input value="' + esc(p.email) + '" disabled></label>' + (p.x_handle ? '<p class="note">Signed in with X as <b>@' + esc(p.x_handle) + '</b></p>' : '')
      + '<label class="field">Shipping name<input id="p-shipname" value="' + esc(p.ship_name) + '" autocomplete="name"></label>'
      + '<label class="field">Shipping address<textarea id="p-addr" rows="3" autocomplete="street-address">' + esc(p.ship_address) + '</textarea></label>'
      + '<fieldset class="deliv"><legend>Send my end-of-sale invoice to</legend><label><input type="radio" name="invto" value="email"' + (p.invoice_to !== "site" ? ' checked' : '') + '> Email (recommended)</label><label><input type="radio" name="invto" value="site"' + (p.invoice_to === "site" ? ' checked' : '') + '> Just show it here</label></fieldset>'
      + '<label class="field">Invoice email<input id="p-invemail" type="email" value="' + esc(p.invoice_email || p.email) + '"></label>'
      + '<h3>How you pay</h3><div class="cols3"><label class="field">Venmo<input id="pm-venmo" value="' + esc(pm.venmo || "") + '"></label><label class="field">Zelle<input id="pm-zelle" value="' + esc(pm.zelle || "") + '"></label><label class="field">Cash App<input id="pm-cashapp" value="' + esc(pm.cashapp || "") + '"></label><label class="field">PayPal<input id="pm-paypal" value="' + esc(pm.paypal || "") + '"></label></div>'
      + '<div class="acts"><button class="btn primary" data-act="save-profile">Save</button><button class="btn ghost" data-act="signout">Sign out</button></div></div></section>'
      + '<section class="panel"><h3>Invoices</h3>' + (invs.length ? invs.map(invoiceHTML).join("") : '<p class="note">No invoices yet. You get one after every sale.</p>') + '</section>'
      + '<section class="panel"><h3>Alerts</h3><p class="note">Get a pop-up when you’re outbid or a sale is closing, while this page is open.</p><button class="btn sm" data-act="notify">' + (window.Notification && Notification.permission === "granted" ? 'Alerts are on ✓' : 'Turn on alerts') + '</button></section></div>';
  }

  /* ---------- FAQ + feedback ---------- */
  function faqHTML() {
    var s = B.settings || {}, fs = money(s.free_ship_cents || 7500), dep = money(s.deposit_cents || 1000);
    var q = [
      ["How do I claim?", "Tap a board to zoom in, tap a card to open it bigger, pick Full or A, B, C or D, and confirm. A tap never claims a card by itself. After you confirm, a 3-2-1 countdown runs: cancel during it to undo."],
      ["What do the letters mean?", "A is the top claim, then B. C is cleanup: you get every leftover card on that board at the C price each. D is for one card, and only if nobody claims C. Each sale sets its own price for each letter, and you see it before you confirm. Higher letters beat lower ones; with the same letter, the first confirmed tap wins."],
      ["What if I get outbid?", "Every card shows its top letter and who holds it. If someone tops your letter, you get an outbid alert and that claim comes off your running total. While the board is open you can raise: tap the card, pick a higher letter, confirm."],
      ["When do sales close?", "Each sale has its own closing time, in Eastern Time. While a sale is open, its countdown shows how long is left. Results lock automatically. No replies or likes needed."],
      ["How does shipping work?", "When you start a stack you pay a " + dep + " shipping and handling deposit. If your Brick reaches " + fs + ", the deposit is credited back. If it stays under " + fs + ", it covers shipping. Everyone gets two sales to reach " + fs + ". Gold star VIPs skip the deposit."],
      ["Do I pay after every sale?", "Yes: you get an invoice after every sale. Pay with one of the options on your invoice (such as Venmo, Cash App, Zelle or PayPal) within 7 days and put your stack number in the note. If you’re not a gold star VIP, pay before the next sale to keep claiming."],
      ["What is a gold star VIP?", "Trusted buyers (for example after 3 paid stacks) can carry up to $200 in unpaid claims, skip the deposit and don’t pay between sales. If they don’t reach " + fs + " in two sales, they pay their cards plus " + dep + " shipping."],
      ["I had an open stack on X.", "Sign in with X and your open stack and running total are already waiting. Ship it or keep building. No deposit."],
      ["What about cards that didn’t sell?", "They stay in the archive at their box price. Tap “Search leftovers” on Open Stacks, find a card and add it to your Brick or ship it now."],
      ["Can I choose how many cards I see?", "Yes: 4, 6, 9 or 16 at a time, up to the board’s size. Card numbers never change. With big cards you can turn on quick claim buttons."]
    ];
    return '<h2 class="sec">How it works</h2><div class="faq">' + q.map(function (x) { return '<details class="panel"><summary>' + esc(x[0]) + '</summary><p>' + esc(x[1]) + '</p></details>'; }).join("") + (s.brick_faq ? '<div class="panel"><p>' + esc(s.brick_faq).replace(/\n/g, "<br>") + '</p></div>' : '') + '</div>';
  }
  var FB_TOPICS = ["Idea for the site", "Something’s broken", "Payments", "Shipping", "Cards and sales", "Something else"];
  function fbFields(id, rows) {
    return '<label class="field">What’s it about?<select id="' + id + '-topic">' + FB_TOPICS.map(function (t) { return '<option' + (t === B.fbTopic ? ' selected' : '') + '>' + t + '</option>'; }).join("") + '</select></label>'
      + '<label class="field" style="margin-top:10px">Your message<textarea id="' + id + '" rows="' + rows + '" maxlength="4000" style="width:100%" placeholder="One request per message works best">' + esc(B.fbDraft || "") + '</textarea></label><div class="acts"><span></span><button class="btn primary" data-act="feedback" data-fb="' + id + '">Send</button></div>';
  }
  // the second feedback box, at the end of every page (the Feedback tab has its own)
  function fbFoot() {
    var el = document.getElementById("fbfoot"); if (!el) return;
    if (B.tab === "feedback" && !B.publicHandle) { el.innerHTML = ""; return; }
    if (!document.getElementById("fb2")) el.innerHTML = '<section class="panel" style="margin-top:28px"><h2 class="sec" style="margin-top:0">What should we improve?</h2><p class="note">Tell us what’s missing or not working. The most requested changes go to the top of our list.</p>' + fbFields("fb2", 3) + '</section>';
  }
  function feedbackHTML() {
    return '<h2 class="sec">Feedback</h2><section class="panel"><p class="note">Suggestions, problems, or need more time to pay? This goes straight to Brick.</p>' + fbFields("fb", 5) + '</section>';
  }
  async function showPublic(el) {
    var r = await sb.rpc("public_brick", { p_handle: B.publicHandle }), d = r.data;
    el.innerHTML = '<div class="row2"><button class="btn ghost sm" data-act="leave-public">← Back</button></div>' + (d ? '<h2 class="sec">@' + esc(d.handle) + '’s Brick' + (d.spot ? ' · spot ' + esc(d.spot) : '') + '</h2><div class="archgrid">' + (d.cards || []).map(function (c) { return '<article class="atile"><span class="aimg">' + (c.front ? pic(c.front, "", "cover") : '') + '</span><small>' + esc(c.sale) + ' · #' + c.num + ' · ' + esc(c.letter || "") + '</small></article>'; }).join("") + '</div>' : '<p class="empty">That Brick is private or doesn’t exist.</p>');
  }

  /* ---------- events ---------- */
  // "Forgot password" opens its own tab; carry over the email if one is typed
  document.addEventListener("click", function (e) {
    var f = e.target.closest && e.target.closest("#a-forgot"); if (!f) return;
    var em = ((document.getElementById("a-email") || {}).value || "").trim();
    f.href = "?reset" + (em ? "&email=" + encodeURIComponent(em) : "");
  }, true);
  document.addEventListener("click", async function (e) {
    var t = e.target.closest("[data-act]"); if (!t || t.disabled) return;
    var a = t.getAttribute("data-act"), id = t.getAttribute("data-id");
    if (t.tagName === "A") e.preventDefault();
    if (a === "tab") { B.tab = t.getAttribute("data-tab"); if (t.closest(".bk-tabs") || B.tab === "archive") { B.sale = null; B.cards = []; B.boards = []; } ls("bk-tab", B.tab === "archive" || B.tab === "stores" ? "open" : B.tab); B.publicHandle = ""; if (B.storeSlug || (B.tab === "stores" && location.search)) { B.storeSlug = ""; try { history.replaceState(null, "", storeUrl("")); } catch (er) {} } closeOverlays(); if (!B.session && (B.tab === "account" || B.tab === "stack")) B.browse = true; render(); window.scrollTo(0, 0); }
    else if (a === "browse") { B.browse = true; ls("bk-browse", "1"); render(); }
    else if (a === "auth-mode") { B.authMode = t.getAttribute("data-m"); render(); }
    else if (a === "auth-resend") {
      t.disabled = true; var rs = await sb.auth.resend({ type: "signup", email: B.lastSignup, options: { emailRedirectTo: location.origin + location.pathname } });
      showAuthErr(rs.error ? (/rate|seconds/i.test(rs.error.message) ? "Please wait a minute before asking for another email." : rs.error.message) : "Sent again to " + B.lastSignup + ".");
      setTimeout(function () { t.disabled = false; }, 60000);
    }
    else if (a === "x-login") {
      var rx = await sb.auth.signInWithOAuth({ provider: "x", options: { redirectTo: location.origin + location.pathname } });
      if (rx.error) toast("X sign-in isn’t switched on yet. Use email for now.", "alert");
    }
    else if (a === "signout") { await sb.auth.signOut(); B.session = null; B.brick = null; B.profile = null; B.seller = false; B.browse = false; ls("bk-browse", null); render(); }
    else if (a === "sale") { await openSale(id); }
    else if (a === "store") { openStore(t.getAttribute("data-slug")); }
    else if (a === "stores-all") { openStore(""); }
    else if (a === "store-share") { var su = location.origin + location.pathname.replace(/[^/]*$/, "") + "s/" + encodeURIComponent(B.storeSlug); try { await navigator.clipboard.writeText(su); toast("Store link copied: " + su); } catch (er) { toast(su); } }
    else if (a === "back") { B.sale = null; B.cards = []; B.boards = []; renderMain(); }
    else if (a === "board") { openBoard(+t.getAttribute("data-i"), t); }
    else if (a === "zmode") { B.zview = t.getAttribute("data-m"); ls("bk-zview", B.zview); B.page = 0; renderZoom(); }
    else if (a === "unzoom") { B.zoom = false; renderZoom(); renderMain(); }
    else if (a === "unseen") { B.unseen = t.getAttribute("data-v") === "1"; renderMain(); }
    else if (a === "cprev") cardStep(-1);
    else if (a === "cnext") cardStep(1);
    else if (a === "zprev") zoomStep(-1);
    else if (a === "znext") zoomStep(1);
    else if (a === "card") openCard(id);
    else if (a === "pick") openCard(id, t.getAttribute("data-l"));
    else if (a === "mclose") { B.modal = null; renderModal(); }
    else if (a === "flip") { B.flip[B.modal.id] = !B.flip[B.modal.id]; renderModal(); }
    else if (a === "letter") { B.modal.letter = t.getAttribute("data-l"); B.modal.step = "confirm"; renderModal(); }
    else if (a === "letter-back") { B.modal.step = "pick"; renderModal(); }
    else if (a === "confirm") confirmClaim();
    else if (a === "cancel-claim") cancelPending();
    else if (a === "goto") { B.tab = "open"; ls("bk-tab", "open"); render(); await openSale(t.getAttribute("data-sale")); var c = cardById(t.getAttribute("data-card")); if (c) { var bi = B.boards.findIndex(function (b) { return b.id === c.board_id; }); var vs = viewSize(B.sale.per_board); B.board = bi; B.page = Math.floor((c.spot - 1) / vs); B.zoom = true; renderZoom(); openCard(c.card_id); } }
    else if (a === "ship") { var rs = await sb.rpc("request_shipping", { p_stack: id }); toast(rs.error ? errText(rs.error) : "Shipping requested. Brick will invoice and ship your Brick."); await loadMine(); renderMain(); renderSide(); }
    else if (a === "buy") {
      t.disabled = true; var rb = await sb.rpc("buy_leftover", { p_card: id, p_ship_now: t.getAttribute("data-ship") === "1" });
      if (rb.error) { toast(errText(rb.error), "alert"); t.disabled = false; } else { toast(t.getAttribute("data-ship") === "1" ? "It’s yours. Your invoice " + (rb.data.invoice || "") + " is on its way." : "Added to your Brick."); await loadMine(); renderSide(); runArchive(); }
    }
    else if (a === "save-profile") {
      var g = function (x) { var el = document.getElementById(x); return el ? el.value : ""; }, invto = (document.querySelector('input[name="invto"]:checked') || {}).value || "email";
      var ru = await sb.rpc("update_profile", { p: { handle: g("p-handle"), ship_name: g("p-shipname"), ship_address: g("p-addr"), invoice_to: invto, invoice_email: g("p-invemail"), pay_methods: { venmo: g("pm-venmo"), zelle: g("pm-zelle"), cashapp: g("pm-cashapp"), paypal: g("pm-paypal") } } });
      toast(ru.error ? errText(ru.error) : "Saved."); if (!ru.error) { B.profile = ru.data; if (B.brick) B.brick.profile = ru.data; }
    }
    else if (a === "notify") { try { Notification.requestPermission().then(function () { renderMain(); }); } catch (er) { toast("This browser doesn’t support alerts."); } }
    else if (a === "feedback") {
      var fid = t.getAttribute("data-fb"), msg = ((document.getElementById(fid) || {}).value || "").trim(), topic = (document.getElementById(fid + "-topic") || {}).value || "";
      if (!msg) { toast("Type your message first."); return; }
      if (!B.session) { toast("Sign in to send feedback, so Brick can reply. Your message is kept."); return; }
      t.disabled = true; var rf = await sb.rpc("submit_feedback", { p_message: msg, p_topic: topic }); t.disabled = false;
      if (rf.error) toast(errText(rf.error)); else { toast("Sent to Brick. Thank you!"); B.fbDraft = ""; var fe = document.getElementById(fid); if (fe) fe.value = ""; }
    }
    else if (a === "leave-public") { B.publicHandle = ""; history.replaceState(null, "", location.pathname); render(); }
  });
  document.addEventListener("change", async function (e) {
    var t = e.target;
    if (t.id === "viewsize") { B.view = +t.value; ls("bk-view", String(B.view)); B.page = 0; renderZoom(); if (B.session) sb.rpc("update_profile", { p: { prefs: { view: B.view } } }); }
    if (t.id === "quick") { B.quick = t.checked; ls("bk-quick", t.checked ? "1" : "0"); renderZoom(); if (B.session) sb.rpc("update_profile", { p: { prefs: { quick: B.quick } } }); }
    if (t.id === "pubstack") { var r = await sb.rpc("update_profile", { p: { public_stack: t.checked } }); if (!r.error) { B.profile = r.data; B.brick.profile = r.data; } renderMain(); }
  });
  document.addEventListener("input", function (e) { if (e.target.id === "fb" || e.target.id === "fb2") B.fbDraft = e.target.value; else if (e.target.id === "fb-topic" || e.target.id === "fb2-topic") B.fbTopic = e.target.value; });
  document.addEventListener("input", function (e) { if (e.target.id === "aq") { B.archiveQ = e.target.value; clearTimeout(aTimer); aTimer = setTimeout(runArchive, 300); } });
  document.addEventListener("submit", async function (e) {
    if (e.target.id === "resetform") {
      e.preventDefault();
      var rem = document.getElementById("r-email").value.trim(), msg = document.getElementById("r-msg"), btn = e.target.querySelector("button");
      btn.disabled = true;
      var rr = await sb.auth.resetPasswordForEmail(rem, { redirectTo: location.origin + location.pathname });
      msg.className = rr.error ? "warn" : "note"; msg.hidden = false;
      msg.textContent = rr.error ? (/rate|seconds/i.test(rr.error.message) ? "Please wait a minute before asking for another email." : rr.error.message) : "If " + rem + " has an account, a reset link is on its way. Check your email (and spam), then you can close this tab.";
      setTimeout(function () { btn.disabled = false; }, rr.error ? 0 : 60000); return;
    }
    if (e.target.id === "newpass") {
      e.preventDefault();
      var p1 = document.getElementById("np1").value, p2 = document.getElementById("np2").value, er = document.getElementById("np-err");
      if (p1 !== p2) { er.textContent = "The two passwords don’t match."; er.hidden = false; return; }
      var ru = await sb.auth.updateUser({ password: p1 });
      if (ru.error) { er.textContent = ru.error.message; er.hidden = false; return; }
      LINK = ""; history.replaceState(null, "", location.pathname + location.search); toast("Password changed. You’re signed in."); B.browse = true; render(); return;
    }
    if (e.target.id !== "authform") return; e.preventDefault();
    var em = document.getElementById("a-email").value.trim(), pw = document.getElementById("a-pass").value, r;
    if (B.authMode === "up") {
      var hd = (document.getElementById("a-handle") || {}).value || "";
      r = await sb.auth.signUp({ email: em, password: pw, options: { data: { name: hd }, emailRedirectTo: location.origin + location.pathname } });
      if (!r.error && !r.data.session) { showAuthErr("Almost there: we emailed " + em + " a link to confirm your account. Open it, then you’re in. (Check spam if you don’t see it.)"); B.lastSignup = em; addResend(); return; }
    } else r = await sb.auth.signInWithPassword({ email: em, password: pw });
    if (r.error && /not confirmed/i.test(r.error.message)) { B.lastSignup = em; showAuthErr("Confirm your email first: open the link we emailed to " + em + "."); addResend(); return; }
    if (r.error) { showAuthErr(r.error.message); return; }
    await afterSignIn(); B.browse = true; if (B.tab === "account") B.tab = "open"; render();
  });
  function addResend() {
    var el = document.getElementById("a-err"); if (!el || document.getElementById("a-resend")) return;
    el.insertAdjacentHTML("afterend", '<button type="button" class="btn sm ghost" id="a-resend" data-act="auth-resend">Send the confirmation email again</button>');
  }
  function showAuthErr(m) { var el = document.getElementById("a-err"); if (el) { el.textContent = m; el.hidden = false; } }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if (B.modal) { B.modal = null; renderModal(); } else if (B.zoom) { B.zoom = false; renderZoom(); renderMain(); } }
    if (B.modal) { if (e.key === "ArrowRight") cardStep(1); if (e.key === "ArrowLeft") cardStep(-1); }
    else if (B.zoom) { if (e.key === "ArrowRight") zoomStep(1); if (e.key === "ArrowLeft") zoomStep(-1); }
  });
  // swipe between pages/boards in the zoomed view (one-handed on a phone)
  var sx = null, sy = null;
  document.addEventListener("touchstart", function (e) { if (!e.target.closest || !(B.modal ? e.target.closest(".mcard") : B.zoom && e.target.closest(".zoom"))) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  document.addEventListener("touchend", function (e) {
    if (sx == null) return; var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) (B.modal ? cardStep : zoomStep)(dx < 0 ? 1 : -1);
  }, { passive: true });
  function closeOverlays() { B.zoom = false; B.modal = null; renderModal(); var ov = document.getElementById("overlay"); if (ov) ov.innerHTML = ""; document.body.classList.remove("noscroll"); }
  async function openSale(id) {
    B.sale = B.sales.find(function (s) { return s.id === id; }) || null; if (!B.sale) return;
    B.cards = []; B.boards = []; renderMain(); await loadBoard(); renderMain();
  }

  /* ---------- live updates ---------- */
  setInterval(function () {   // countdowns
    document.querySelectorAll("[data-countdown]").forEach(function (el) { el.textContent = fmtLeft(Date.parse(el.getAttribute("data-countdown")) - now()); });
  }, 1000);
  setInterval(async function () {   // the open board refreshes every few seconds
    if (document.hidden || !B.sale || B.sale.state !== "open" || B.pending) return;
    await loadBoard(); if (B.zoom) { if (!document.querySelector(".zoom select:focus")) renderZoom(); } else if (B.tab === "open" || (B.tab === "stores" && B.sale)) renderMain(); if (B.modal) renderModal();
  }, 3000);
  setInterval(async function () {   // your Brick + outbid alerts
    if (document.hidden || !B.session) return;
    await loadMine(); renderSide();
    if (B.tab === "stack" && !document.activeElement.matches("input,textarea,select")) renderMain();
  }, 6000);
  setInterval(async function () { if (document.hidden) return; var before = B.sales.map(function (s) { return s.id + s.state; }).join(); await loadSales(); if (before !== B.sales.map(function (s) { return s.id + s.state; }).join() && !B.zoom && !B.modal) { if (B.sale) B.sale = B.sales.find(function (s) { return s.id === B.sale.id; }) || B.sale; render(); } }, 30000);

  /* ---------- start ---------- */
  (async function boot() {
    var m = location.hash.match(/#u=([^&]+)/); if (m) B.publicHandle = decodeURIComponent(m[1]);
    var qs = new URLSearchParams(location.search).get("store"); if (qs) { B.storeSlug = qs.toLowerCase(); B.tab = "stores"; }
    // the buyer registration link (/join): open on "Create free account"; someone already signed in just gets the shop
    if (/[?&]join(=|&|$)/.test(location.search)) { B.authMode = "up"; B.browse = false; try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) {} }
    if (X_FAIL) { B.browse = false; if (X_FAIL === "email") B.authMode = "up"; try { history.replaceState(null, "", location.pathname); } catch (e) {} }
    await loadSettings();
    loadStores().then(function () { if (B.tab === "stores" || B.tab === "account") renderMain(); });
    await afterSignIn();
    sb.auth.onAuthStateChange(async function (ev) { if (ev === "SIGNED_IN" && !B.session) { await afterSignIn(); render(); } });
    await loadSales();
    if (B.tab === "archive") B.tab = "open";
    window.__bkReady = true;
    render();
    if (LINK_ERR) toast("That email link didn’t work: " + decodeURIComponent(LINK_ERR.replace(/\+/g, " ")) + ". Ask for a new one.", "alert");
    else if (LINK === "signup" && B.session) toast("Email confirmed. Welcome to " + ((B.settings && B.settings.brick_name) || "Brick Room") + "!");
    else if (LINK === "email_change") toast("Email address updated.");
    if (LINK && LINK !== "recovery") { LINK = ""; history.replaceState(null, "", location.pathname + location.search); }
  })();
})();
