/* Bundle Binder — seller dashboard: orders, live holds, inventory, settings. */
(function () {
  "use strict";
  var cfg = window.BB_CONFIG || {};
  var app = document.getElementById("app");
  if (!window.supabase || !cfg.supabaseUrl || /YOUR-PROJECT/.test(cfg.supabaseUrl)) {
    app.innerHTML = '<div class="wrap"><div class="panel" style="margin-top:40px"><h2>Almost there</h2><p class="note">Add your Supabase URL and anon key to config.js first.</p></div></div>';
    return;
  }
  var JOIN = /[?&]join(=|&|$)/.test(location.search);   // the seller registration link
  var RESET = /[?&]reset(=|&|$)/.test(location.search);   // the "Forgot password?" tab
  var RECOVERY = /[#&?]type=recovery/.test(location.hash + location.search);   // opened a password-reset email link
  var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  sb.auth.onAuthStateChange(function (ev) { if (ev === "PASSWORD_RECOVERY" && !RECOVERY) { RECOVERY = true; boot(); } });
  var CONDS = [["M", "Mint"], ["NM", "Near Mint"], ["LP", "Lightly Played"], ["MP", "Moderately Played"], ["HP", "Heavily Played"], ["DMG", "Damaged"], ["GR", "Graded"]];
  var STATUS = { awaiting_payment: ["Awaiting payment", "warn"], paid: ["Paid · ship it", "ok"], shipped: ["Shipped", "acc"], cancelled: ["Cancelled", ""], expired: ["Expired", "bad"] };
  var A = { tab: "orders", filter: "open", orders: [], holds: [], cards: [], settings: null, bundles: [], addons: [], q: "", limit: 100, sel: {}, boxes: [], box: null, boxQ: "", mv: {}, msg: "", up: "" };

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(c) { var sym = (A.settings && A.settings.currency_symbol) || "$"; c = Math.round(c || 0); return sym + (Math.floor(c / 100)).toLocaleString("en-US") + "." + String(c % 100).padStart(2, "0"); }
  function toCents(v) { var n = parseFloat(String(v).replace(/[^0-9.]/g, "")); return isFinite(n) ? Math.round(n * 100) : 0; }
  function imgUrl(p) { if (!p) return ""; p = String(p).replace(/#.*$/, ""); if (/^https?:\/\//.test(p)) return p; return cfg.supabaseUrl + "/storage/v1/object/public/card-photos/" + p.split("/").map(encodeURIComponent).join("/"); }
  function toast(m) { var t = document.getElementById("toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; document.body.appendChild(t); } t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { t.hidden = true; }, 4500); }
  function condOpts(sel) { return CONDS.map(function (c) { return '<option value="' + c[0] + '"' + (sel === c[0] ? ' selected' : '') + '>' + c[0] + ' · ' + c[1] + '</option>'; }).join(""); }

  /* ---------- sign in ---------- */
  var INVITE = (new URLSearchParams(location.search).get("invite") || "").trim();
  function dropInvite() { INVITE = ""; try { var u = new URL(location.href); u.searchParams.delete("invite"); history.replaceState(null, "", u.pathname + u.search + u.hash); } catch (e) {} }
  async function boot() {
    if (RESET && !RECOVERY) return resetView();
    var s = await sb.auth.getSession();
    var user = s.data && s.data.session && s.data.session.user;
    if (!user || user.is_anonymous) return INVITE ? inviteView() : JOIN ? joinView() : loginView();
    if (RECOVERY) return newPassView();
    if (INVITE) {
      var ci = await sb.rpc("claim_seller_invite", { p_code: INVITE });
      if (ci.error) {
        app.innerHTML = '<div class="wrap"><div class="panel" style="margin:60px auto;max-width:420px;display:flex;flex-direction:column;gap:10px"><h2>Invite didn’t work</h2><p class="warn">' + esc(ci.error.message) + '</p><p class="note">Signed in as ' + esc(user.email || "") + '.</p><button class="btn" data-act="signout">Sign out and try another account</button></div></div>';
        return;
      }
      dropInvite(); toast("Welcome! Your seller account is ready.");
    }
    var r = await sb.rpc("my_access");
    if (r.error && /my_access/.test(r.error.message || "")) r = await sb.rpc("is_admin").then(function (x) { return { data: x.data ? { owner: true, fee_pct: 0, store: null } : null }; });   // before stores.sql is run
    if (!r.data) return applicantView(user);
    A.me = r.data; A.owner = !!r.data.owner; A.store = r.data.store || null;
    await loadAll();
    if (!A.owner) A.tab = "sales";
    else if (A.settings && A.settings.shop_mode === "brick" && A.tab === "orders") A.tab = "sales";
    render();
    if (A.owner) setInterval(async function () { if (document.hidden) return; if (A.tab === "orders" && !busy()) { await loadOrders(); renderOrders(); } }, 20000);
  }
  function loginView() {
    app.innerHTML = '<div class="wrap"><form class="panel" id="login" style="margin:60px auto;max-width:380px;display:flex;flex-direction:column;gap:12px"><h2>Seller sign in</h2>'
      + '<label class="field">Email<input id="l-email" type="email" autocomplete="username" required></label><label class="field">Password<input id="l-pass" type="password" autocomplete="current-password" required></label>'
      + '<button class="btn primary" type="submit">Sign in</button><p class="warn" id="l-err" hidden></p><p class="note"><a href="' + esc(location.pathname) + '?reset" target="_blank" rel="noopener" id="l-forgot">Forgot password?</a></p><p class="note">New seller? Ask a current seller for an invite link (Settings → Seller logins).</p></form></div>';
    // "Forgot password?" opens its own tab; carry over the email if one is typed
    document.getElementById("l-forgot").addEventListener("click", function () {
      var em = document.getElementById("l-email").value.trim();
      this.href = location.pathname + "?reset" + (em ? "&email=" + encodeURIComponent(em) : "");
    });
    document.getElementById("login").addEventListener("submit", async function (e) {
      e.preventDefault();
      var r = await sb.auth.signInWithPassword({ email: document.getElementById("l-email").value.trim(), password: document.getElementById("l-pass").value });
      if (r.error) { var el = document.getElementById("l-err"); el.textContent = "Couldn’t sign in: " + r.error.message; el.hidden = false; return; }
      boot();
    });
  }

  // opened a password-reset link: choose a new password
  function resetView() {
    var em = ""; try { em = new URLSearchParams(location.search).get("email") || ""; } catch (er) {}
    app.innerHTML = '<div class="wrap"><form class="panel" id="resetform" style="margin:60px auto;max-width:380px;display:flex;flex-direction:column;gap:12px"><h2>Reset your password</h2>'
      + '<p class="note">Type your seller email and we’ll send you a link to choose a new password.</p>'
      + '<label class="field">Email<input id="r-email" type="email" autocomplete="username" required value="' + esc(em) + '"></label>'
      + '<button class="btn primary" type="submit">Send reset link</button><p class="warn" id="r-msg" role="status" hidden></p>'
      + '<p class="note"><a href="' + esc(location.pathname) + '">Back to sign in</a></p></form></div>';
    document.getElementById("resetform").addEventListener("submit", async function (e) {
      e.preventDefault();
      var rem = document.getElementById("r-email").value.trim(), msg = document.getElementById("r-msg"), btn = this.querySelector("button");
      btn.disabled = true;
      var r = await sb.auth.resetPasswordForEmail(rem, { redirectTo: location.origin + location.pathname });
      msg.className = r.error ? "warn" : "note"; msg.hidden = false;
      msg.textContent = r.error ? (/rate|seconds/i.test(r.error.message) ? "Please wait a minute before asking for another email." : "Couldn’t send it: " + r.error.message) : "If " + rem + " has a seller account, a reset link is on its way. Check your email (and spam), then you can close this tab.";
      setTimeout(function () { btn.disabled = false; }, r.error ? 0 : 60000);
    });
  }
  /* ---------- seller registration link (?join): apply, then the owner approves ---------- */
  function panel(h) { return '<div class="wrap"><div class="panel" style="margin:60px auto;max-width:440px;display:flex;flex-direction:column;gap:12px">' + h + '</div></div>'; }
  function joinLink() { return location.origin + location.pathname.replace(/[^/]*$/, "") + "?join"; }
  function storeFields(v) {
    v = v || {};
    return '<label class="field">Your name<input id="j-name" maxlength="60" autocomplete="name" required value="' + esc(v.name || "") + '"></label>'
      + '<label class="field">Store name<input id="j-store" maxlength="60" required placeholder="What buyers will see" value="' + esc(v.store_name || "") + '"></label>'
      + '<label class="field">What do you sell? (optional)<textarea id="j-about" rows="3" maxlength="600" placeholder="e.g. vintage baseball, Pokémon, where you sell now">' + esc(v.about || "") + '</textarea></label>';
  }
  function readStore() { return { name: document.getElementById("j-name").value.trim(), store_name: document.getElementById("j-store").value.trim(), about: document.getElementById("j-about").value.trim() }; }
  function joinView(mode, note) {
    mode = mode || "new";
    app.innerHTML = '<div class="wrap"><form class="panel" id="join" style="margin:60px auto;max-width:440px;display:flex;flex-direction:column;gap:12px"><h2>' + (mode === "new" ? 'Apply to open a store' : 'Sign in to apply') + '</h2>'
      + '<p class="note">Sell your cards on ' + "Brick Room" + ' with your own store page. Fill this in and we’ll review it. Once you’re approved, sign in here to set up your store.</p>'
      + (mode === "new" ? storeFields() : '')
      + '<label class="field">Email<input id="j-email" type="email" autocomplete="username" required></label>'
      + '<label class="field">Password<input id="j-pass" type="password" autocomplete="' + (mode === "new" ? 'new-password' : 'current-password') + '" ' + (mode === "new" ? 'minlength="8" ' : '') + 'required></label>'
      + (mode === "new" ? '<label class="field">Password again<input id="j-pass2" type="password" autocomplete="new-password" minlength="8" required></label>' : '')
      + '<button class="btn primary" type="submit">' + (mode === "new" ? 'Send application' : 'Sign in') + '</button>'
      + '<p class="note">By applying you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> (including the rules for stores) and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a>.</p>'
      + '<p class="' + (note && note.ok ? 'note' : 'warn') + '" id="j-msg" role="status"' + (note ? '' : ' hidden') + '>' + esc(note ? note.text : '') + '</p>'
      + '<p class="note">' + (mode === "new" ? 'Already have an account? <a href="javascript:void 0" id="j-mode" data-m="old">Sign in instead</a>' : 'New here? <a href="javascript:void 0" id="j-mode" data-m="new">Create an account</a>') + '</p></form></div>';
    document.getElementById("j-mode").addEventListener("click", function (e) { e.preventDefault(); joinView(e.target.getAttribute("data-m")); });
    document.getElementById("join").addEventListener("submit", async function (e) {
      e.preventDefault();
      var msg = document.getElementById("j-msg"), btn = e.target.querySelector("button[type=submit]"), email = document.getElementById("j-email").value.trim(), pass = document.getElementById("j-pass").value;
      function say(t, ok) { msg.textContent = t; msg.className = ok ? "note" : "warn"; msg.hidden = false; }
      var st = mode === "new" ? readStore() : null;
      if (mode === "new" && pass !== document.getElementById("j-pass2").value) return say("The two passwords don’t match.");
      btn.disabled = true;
      var r = mode === "new" ? await sb.auth.signUp({ email: email, password: pass, options: { data: { name: st.name, seller_apply: st }, emailRedirectTo: joinLink() } }) : await sb.auth.signInWithPassword({ email: email, password: pass });
      btn.disabled = false;
      if (r.error) return say((mode === "new" ? "Couldn’t create the account: " : "Couldn’t sign in: ") + r.error.message + (/registered|exists/i.test(r.error.message) ? " Tap “Sign in instead”." : ""));
      if (!r.data.session) { joinView("old", { ok: true, text: "Almost there: we emailed " + email + " a link to confirm the address. Open it and your application is sent." }); return; }
      boot();
    });
  }
  async function applicantView(user) {
    var q = await sb.from("seller_applications").select("*").eq("user_id", user.id).maybeSingle(), ap = q.data;
    var pending = (user.user_metadata || {}).seller_apply;
    if (!ap && pending && pending.store_name) {   // signed up through the link and just confirmed the email: send it now
      var ra = await sb.rpc("apply_seller", { p_name: pending.name || "", p_store_name: pending.store_name, p_about: pending.about || "" });
      if (!ra.error) ap = ra.data;
    }
    var who = '<p class="note">Signed in as ' + esc(user.email || "") + '.</p><button class="btn ghost" data-act="signout">Sign out</button>';
    if (ap && ap.status === "pending") {
      app.innerHTML = panel('<h2>Application sent</h2><p class="note">Thanks' + (ap.name ? ', ' + esc(ap.name) : '') + '! Your application for <b>' + esc(ap.store_name) + '</b> is waiting for approval. Once it’s approved, sign in here and your store dashboard opens.</p>'
        + '<button class="btn" id="j-recheck">Check again</button>' + who);
      document.getElementById("j-recheck").addEventListener("click", function () { boot(); });
      return;
    }
    if (ap || JOIN) {
      app.innerHTML = '<div class="wrap"><form class="panel" id="apply" style="margin:60px auto;max-width:440px;display:flex;flex-direction:column;gap:12px"><h2>' + (ap ? 'Application not approved' : 'Apply to open a store') + '</h2>'
        + '<p class="note">' + (ap ? 'Your application for <b>' + esc(ap.store_name) + '</b> wasn’t approved this time. You can add more detail and send it again.' : 'Tell us about your store and we’ll review it.') + '</p>'
        + storeFields(ap || { name: (user.user_metadata || {}).name }) + '<button class="btn primary" type="submit">Send application</button><p class="warn" id="j-msg" hidden></p>' + who + '</form></div>';
      document.getElementById("apply").addEventListener("submit", async function (e) {
        e.preventDefault(); var st = readStore(), btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
        var rr = await sb.rpc("apply_seller", { p_name: st.name, p_store_name: st.store_name, p_about: st.about }); btn.disabled = false;
        if (rr.error) { var m = document.getElementById("j-msg"); m.textContent = rr.error.message; m.hidden = false; return; }
        boot();
      });
      return;
    }
    app.innerHTML = panel('<h2>Not a seller account</h2><p class="note">You’re signed in as ' + esc(user.email || "a buyer") + ', but this account isn’t set up as a seller.</p><a class="btn primary" href="' + esc(location.pathname) + '?join">Apply to open a store</a><button class="btn ghost" data-act="signout">Sign out</button>');
  }

  function newPassView() {
    app.innerHTML = '<div class="wrap"><form class="panel" id="newpass" style="margin:60px auto;max-width:380px;display:flex;flex-direction:column;gap:12px"><h2>Choose a new password</h2>'
      + '<label class="field">New password<input id="np1" type="password" autocomplete="new-password" minlength="8" required></label><label class="field">New password again<input id="np2" type="password" autocomplete="new-password" minlength="8" required></label>'
      + '<button class="btn primary" type="submit">Save new password</button><p class="warn" id="np-err" hidden></p></form></div>';
    document.getElementById("newpass").addEventListener("submit", async function (e) {
      e.preventDefault(); var er = document.getElementById("np-err"), p1 = document.getElementById("np1").value;
      if (p1 !== document.getElementById("np2").value) { er.textContent = "The two passwords don’t match."; er.hidden = false; return; }
      var r = await sb.auth.updateUser({ password: p1 });
      if (r.error) { er.textContent = r.error.message; er.hidden = false; return; }
      RECOVERY = false; history.replaceState(null, "", location.pathname + location.search); toast("Password changed."); boot();
    });
  }

  // a new seller opened an invite link: create the account (or sign in), then the invite makes it a seller
  function inviteView(mode, note) {
    mode = mode || "new";
    app.innerHTML = '<div class="wrap"><form class="panel" id="invite" style="margin:60px auto;max-width:400px;display:flex;flex-direction:column;gap:12px"><h2>' + (mode === "new" ? 'Create your seller account' : 'Sign in to accept the invite') + '</h2>'
      + '<p class="note">You’ve been invited to sell here. ' + (mode === "new" ? 'Choose the email and password you’ll sign in with.' : 'Use the account you already have.') + '</p>'
      + '<label class="field">Email<input id="i-email" type="email" autocomplete="username" required></label>'
      + '<label class="field">Password<input id="i-pass" type="password" autocomplete="' + (mode === "new" ? 'new-password' : 'current-password') + '" ' + (mode === "new" ? 'minlength="8" ' : '') + 'required></label>'
      + (mode === "new" ? '<label class="field">Password again<input id="i-pass2" type="password" autocomplete="new-password" minlength="8" required></label>' : '')
      + '<button class="btn primary" type="submit">' + (mode === "new" ? 'Create seller account' : 'Sign in') + '</button>'
      + '<p class="note">By continuing you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> (including the rules for stores) and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a>.</p>'
      + '<p class="' + (note && note.ok ? 'note' : 'warn') + '" id="i-msg"' + (note ? '' : ' hidden') + '>' + esc(note ? note.text : '') + '</p>'
      + '<p class="note">' + (mode === "new" ? 'Already have an account? <a href="javascript:void 0" data-act="inv-mode" data-m="old">Sign in instead</a>' : 'New here? <a href="javascript:void 0" data-act="inv-mode" data-m="new">Create an account</a>') + '</p></form></div>';
    document.querySelector('[data-act="inv-mode"]').addEventListener("click", function (e) { e.preventDefault(); inviteView(e.target.getAttribute("data-m")); });
    document.getElementById("invite").addEventListener("submit", async function (e) {
      e.preventDefault();
      var msg = document.getElementById("i-msg"), btn = e.target.querySelector("button[type=submit]"), email = document.getElementById("i-email").value.trim(), pass = document.getElementById("i-pass").value;
      function say(t, ok) { msg.textContent = t; msg.className = ok ? "note" : "warn"; msg.hidden = false; }
      if (mode === "new" && pass !== document.getElementById("i-pass2").value) return say("The two passwords don’t match.");
      btn.disabled = true;
      var r = mode === "new" ? await sb.auth.signUp({ email: email, password: pass, options: { emailRedirectTo: location.href } }) : await sb.auth.signInWithPassword({ email: email, password: pass });
      btn.disabled = false;
      if (r.error) return say((mode === "new" ? "Couldn’t create the account: " : "Couldn’t sign in: ") + r.error.message + (/registered|exists/i.test(r.error.message) ? " Tap “Sign in instead”." : ""));
      if (!r.data.session) { inviteView("old", { ok: true, text: "Almost there: we emailed " + email + " a link to confirm the address. Confirm it, then come back to this invite link and sign in." }); return; }
      boot();
    });
  }

  /* ---------- data ---------- */
  async function loadAll() {
    var res = await Promise.all([
      sb.from("settings").select("*").eq("id", 1).single(),
      sb.from("bundles").select("*").order("sort"),
      sb.from("addons").select("*").order("sort")
    ]);
    A.settings = res[0].data; A.bundles = res[1].data || []; A.addons = res[2].data || [];
    if (!A.owner) { A.boxesReady = false; return; }   // a store login runs stack sales only
    await Promise.all([loadOrders(), loadCards(), loadBoxes()]);
  }
  async function loadOrders() {
    await sb.rpc("expire_orders").then(function () {}, function () {});
    var res = await Promise.all([
      sb.from("orders").select("*, order_items(*)").order("created_at", { ascending: false }).limit(300),
      sb.from("holds").select("qty, expires_at, order_id, cards(name)").is("order_id", null).gt("expires_at", new Date().toISOString())
    ]);
    A.orders = res[0].data || []; A.holds = res[1].data || [];
  }
  async function loadCards() {
    var r = await sb.from("cards").select("*").order("created_at", { ascending: false }).limit(5000);
    A.cards = r.data || [];
  }
  async function loadBoxes() {
    var r = await sb.from("boxes").select("*").order("created_at", { ascending: true });
    A.boxes = r.error ? [] : (r.data || []);
    A.boxesReady = !r.error;                       // the boxes table exists (hide box features until it does)
  }
  function busy() { var a = document.activeElement; return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); }

  /* ---------- render ---------- */
  function tabBtn(x) { return '<button data-act="tab" data-tab="' + x[0] + '" aria-pressed="' + (A.tab === x[0]) + '">' + x[1] + '</button>'; }
  // on a phone the menu scrolls sideways: keep the current tab in view
  function centerTab() {
    var bar = document.querySelector(".tabs"), on = bar && bar.querySelector('[aria-pressed="true"]');
    if (on) bar.scrollLeft += on.getBoundingClientRect().left + on.offsetWidth / 2 - bar.getBoundingClientRect().left - bar.clientWidth / 2;
  }
  // a seller login is a buyer login too: same account, same sign-in
  function modeSwitch() { return '<nav class="modeswitch" aria-label="Switch between buying and selling"><a href="' + (A.settings.shop_mode === "brick" ? 'brick.html' : './') + '">Buying</a><a href="seller/" aria-current="page">Selling</a></nav>'; }
  function render() {
    var open = A.orders.filter(function (o) { return o.status === "awaiting_payment" || o.status === "paid"; }).length;
    if (!A.owner) {   // a store login: its own stack sales, stacks, buyers and store page
      if (["sales", "stacks", "buyers", "mystore"].indexOf(A.tab) < 0) A.tab = "sales";
      app.innerHTML = '<div class="wrap">' + modeSwitch() + '<header class="top"><div><div class="eyebrow">Your store on ' + esc(A.settings.brick_name || A.settings.shop_name) + '</div><h1>' + esc(A.store ? A.store.name : "My store") + '</h1></div>'
        + '<div class="tabs">' + [["sales", "Stack sales"], ["stacks", "Stacks"], ["buyers", "Buyers"], ["mystore", "My store"]].map(tabBtn).join("") + '<button data-act="signout">Sign out</button></div></header><div class="adm" id="main"></div></div>';
      centerTab();
      if (A.tab === "mystore") window.BBStores.renderMine(document.getElementById("main")); else window.BBBrickAdmin.render(A.tab, document.getElementById("main"));
      return;
    }
    app.innerHTML = '<div class="wrap">' + modeSwitch() + '<header class="top"><div><div class="eyebrow">Seller dashboard</div><h1>' + esc(A.settings.shop_name) + '</h1></div>'
      + '<div class="tabs">' + (brickOn() ? [["sales", "Stack sales"], ["stacks", "Stacks"], ["buyers", "Buyers"]].concat(window.BBStores ? [["stores", "Stores"]] : []).map(tabBtn).join("") : '') + (A.settings.shop_mode === "brick" ? '' : '<button data-act="tab" data-tab="orders" aria-pressed="' + (A.tab === "orders") + '">Orders' + (open ? ' (' + open + ')' : '') + '</button><button data-act="tab" data-tab="inventory" aria-pressed="' + (A.tab === "inventory") + '">Inventory</button>') + (A.boxesReady ? '<button data-act="tab" data-tab="boxes" aria-pressed="' + (A.tab === "boxes") + '">Boxes</button>' : '') + '<button data-act="tab" data-tab="settings" aria-pressed="' + (A.tab === "settings") + '">Settings</button><button data-act="signout">Sign out</button></div></header>'
      + '<div class="adm" id="main"></div></div>';
    centerTab();
    if (A.tab === "orders") renderOrders(); else if (A.tab === "inventory") renderInventory(); else if (A.tab === "boxes") renderBoxes();
    else if (A.tab === "stores" && window.BBStores) window.BBStores.renderAll(document.getElementById("main"));
    else if (["sales", "stacks", "buyers"].indexOf(A.tab) >= 0 && window.BBBrickAdmin) window.BBBrickAdmin.render(A.tab, document.getElementById("main"));
    else renderSettings();
  }
  // Brick Builder is available once its tables exist (settings.shop_mode)
  function brickOn() { return !!(A.settings && A.settings.shop_mode !== undefined && window.BBBrickAdmin); }
  function renderOrders() {
    var el = document.getElementById("main"); if (!el || A.tab !== "orders") return;
    var f = A.filter, list = A.orders.filter(function (o) { return f === "all" || (f === "open" ? (o.status === "awaiting_payment" || o.status === "paid") : o.status === f); });
    var paidSum = A.orders.filter(function (o) { return o.status === "paid" || o.status === "shipped"; }).reduce(function (t, o) { return t + o.total_cents; }, 0);
    var h = '<div class="row2"><div class="toolbar" style="margin:0">' + [["open", "To do"], ["awaiting_payment", "Awaiting payment"], ["paid", "Paid · to ship"], ["shipped", "Shipped"], ["all", "All"]].map(function (x) { return '<button class="btn sm' + (A.filter === x[0] ? ' primary' : '') + '" data-act="filter" data-f="' + x[0] + '">' + x[1] + '</button>'; }).join("") + '</div><span class="note">' + money(paidSum) + ' paid in total</span></div>';
    h += '<section class="panel"><h2>In carts right now</h2>' + (A.holds.length ? '<ul class="holdlist">' + A.holds.map(function (x) { var m = Math.max(0, Math.round((Date.parse(x.expires_at) - Date.now()) / 60000)); return '<li><span>' + (x.qty > 1 ? x.qty + '× ' : '') + esc(x.cards && x.cards.name) + '</span><span class="note">' + m + ' min left</span></li>'; }).join("") + '</ul>' : '<p class="note">No cards are being held in carts.</p>') + '</section>';
    h += '<div class="olist">' + (list.length ? list.map(orderCard).join("") : '<p class="empty">No orders here.</p>') + '</div>';
    el.innerHTML = h;
  }
  function orderCard(o) {
    var s = STATUS[o.status] || [o.status, ""], items = o.order_items || [];
    var addons = (o.addons || []).map(function (a) { return a.qty + '× ' + esc(a.name); }).join(", ");
    return '<article class="ocard"><div><div class="row2"><h3>' + esc(o.code) + ' · ' + esc(o.buyer_name) + '</h3><span class="chip ' + s[1] + '">' + esc(s[0]) + '</span></div>'
      + '<p class="note">' + new Date(o.created_at).toLocaleString() + ' · ' + esc(o.pay_method || "—") + (o.contact ? ' · ' + esc(o.contact) : '') + '</p>'
      + '<ul>' + items.map(function (i) { return '<li>' + (i.qty > 1 ? i.qty + '× ' : '') + esc(i.name) + (i.set_name ? ' <span class="note" style="display:inline">(' + esc(i.set_name) + (i.number ? ' #' + esc(i.number) : '') + ')</span>' : '') + ' · ' + esc(i.condition) + (i.box ? ' · <b>box: ' + esc(i.box) + '</b>' : '') + '</li>'; }).join("") + (addons ? '<li>Add-ons: ' + addons + '</li>' : '') + '</ul>'
      + (o.note ? '<p class="note">Note: ' + esc(o.note) + '</p>' : '') + '</div>'
      + '<div><p class="note">' + (o.delivery === "stack" ? '<b>Add to stack</b> (ship later)' : '<b>Ship to:</b><br>' + esc(o.address).replace(/\n/g, "<br>")) + '</p>'
      + '<div class="line"><span>' + esc(o.bundle_name || "Cards") + '</span><span class="price">' + money(o.bundle_price_cents || o.card_value_cents) + '</span></div>' + (o.shipping_cents ? '<div class="line"><span>Shipping</span><span class="price">' + money(o.shipping_cents) + '</span></div>' : '') + (o.addons_cents ? '<div class="line"><span>Add-ons</span><span class="price">' + money(o.addons_cents) + '</span></div>' : '')
      + '<div class="total"><span>Total</span><strong class="price" style="font-size:20px">' + money(o.total_cents) + '</strong></div></div>'
      + '<div class="oacts">' + (o.status === "awaiting_payment" || o.status === "expired" ? '<button class="btn primary sm" data-act="paid" data-id="' + o.id + '">Mark paid</button>' : '')
      + (o.status === "paid" ? '<button class="btn primary sm" data-act="shipped" data-id="' + o.id + '">Mark shipped</button>' : '')
      + (o.address && o.delivery === "ship" ? '<button class="btn sm" data-act="copyaddr" data-id="' + o.id + '">Copy address</button>' : '')
      + (o.status === "awaiting_payment" ? '<button class="btn sm danger" data-act="cancel" data-id="' + o.id + '">Cancel order</button>' : '') + '</div></article>';
  }
  function renderInventory() {
    var el = document.getElementById("main"); if (!el || A.tab !== "inventory") return;
    var forSale = A.cards.filter(function (c) { return c.status === "available"; }).length;
    el.innerHTML = '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Add cards</h2>'
      + '<div class="cols"><label class="field">Default price<input id="d-price" value="1.00" inputmode="decimal"></label><label class="field">Default game<input id="d-game" placeholder="e.g. Lorcana"></label><label class="field">Default condition<select id="d-cond">' + condOpts("NM") + '</select></label><label class="field">Box / location<input id="d-box" placeholder="e.g. 50 MLB #3"></label></div>'
      + '<div class="drops"><div class="drop" id="drop" tabindex="0" role="button"><b>One card per photo</b><br><span class="note">Drop or choose as many photos as you like at once. Each photo becomes its own listing.</span><span class="btn sm dropbtn">Choose photos</span></div>'
      + '<div class="drop" id="dropmany" tabindex="0" role="button"><b>Photos of many cards</b><br><span class="note">Binder pages, table spreads or scans: one or several photos at once. Every card gets found, straightened and listed on its own.</span><span class="btn sm dropbtn">Choose photos</span></div></div>'
      + '<label class="autoread"><input type="checkbox" id="autoread"' + (autoRead() ? ' checked' : '') + '> Read card names from new photos automatically <span class="note" style="display:inline">(free; runs on this computer, so it can take a few seconds per card)</span></label><input type="file" id="files" accept="image/*" multiple hidden><input type="file" id="manyfile" accept="image/*" multiple hidden><div id="split-area"></div>'
      + '<details><summary class="note" style="cursor:pointer">Import from a spreadsheet (CSV)</summary><p class="note">Columns: name (required), set, number, game, condition, price, qty, box, status, photo (a web address). A file from Export CSV imports straight back in. Paste from Excel or Google Sheets, or choose a file.</p><textarea id="csv" rows="5" style="width:100%"></textarea><div class="toolbar"><button class="btn sm" data-act="csv">Import rows</button><input type="file" id="csvfile" accept=".csv,.tsv,.txt"></div></details>'
      + '<button class="btn sm" data-act="addblank" style="align-self:flex-start">Add a card without a photo</button><p class="note" id="upmsg" role="status">' + esc(A.up) + '</p></section>'
      + '<section class="panel"><div class="row2"><h2>Inventory <span class="note" style="display:inline">(' + A.cards.length + ' listings, ' + forSale + ' for sale)</span></h2><div class="toolbar" style="margin:0"><button class="btn sm" data-act="export"' + (A.cards.length ? '' : ' disabled') + ' title="Download every card as a spreadsheet (CSV)">Export CSV</button><input id="iq" type="search" placeholder="Filter" value="' + esc(A.q) + '" style="padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface)"></div></div><div id="ibulk" class="ibulk"></div><div class="ilist" id="ilist"></div></section>'
      + '<input type="file" id="onefile" accept="image/*" hidden>';
    renderRows();
  }
  function filtered() { var q = A.q.trim().toLowerCase(); return A.cards.filter(function (c) { return !q || (c.name + " " + c.set_name + " " + c.number + " " + c.game + " " + c.box).toLowerCase().indexOf(q) >= 0; }); }
  function selIds() { var have = {}; A.cards.forEach(function (c) { have[c.id] = 1; }); return Object.keys(A.sel).filter(function (id) { return A.sel[id] && have[id]; }); }
  function renderBulk() {
    var el = document.getElementById("ibulk"); if (!el) return;
    var list = filtered(), ids = selIds(), n = ids.length, inView = list.filter(function (c) { return A.sel[c.id]; }).length;
    var all = list.length > 0 && inView === list.length;
    var h = '<label class="selall"><input type="checkbox" id="selall"' + (all ? ' checked' : '') + (list.length ? '' : ' disabled') + '> Select all' + (A.q.trim() ? ' matching' : '') + ' (' + list.length + ')</label>';
    if (n) h += '<div class="bulkbar" role="region" aria-label="Change selected cards"><b>' + n + ' selected</b>'
      + '<span class="bk"><input id="bk-price" inputmode="decimal" placeholder="Price" aria-label="New price"><button class="btn sm" data-act="bulk" data-k="price_cents">Set price</button></span>'
      + (!A.boxesReady ? '' : '<span class="bk"><select id="bk-movebox" aria-label="Move to box"><option value="">Move to box…</option>' + boxNames().map(function (nm) { return '<option value="' + esc(nm) + '">' + esc(nm) + '</option>'; }).join("") + '<option value="__new">New box…</option><option value="__none">No box</option></select></span>')
      + '<span class="bk"><select id="bk-status" aria-label="New status"><option value="">Status…</option><option value="available">For sale</option><option value="hidden">Hidden</option><option value="sold">Sold</option></select></span>'
      + '<span class="bk"><select id="bk-condition" aria-label="New condition"><option value="">Condition…</option>' + condOpts("") + '</select></span>'
      + '<span class="bk"><input id="bk-game" placeholder="Game" aria-label="New game"><button class="btn sm" data-act="bulk" data-k="game">Set game</button></span>'
      + '<span class="bk"><input id="bk-box" placeholder="Box" aria-label="New box"><button class="btn sm" data-act="bulk" data-k="box">Set box</button></span>'
      + '<span class="bk"><input id="bk-qty" type="number" min="0" placeholder="Qty" aria-label="New quantity" style="width:70px"><button class="btn sm" data-act="bulk" data-k="qty">Set qty</button></span>'
      + '<button class="btn sm" data-act="bulkread" title="Read each selected card’s name and number from its photo">Read names</button>'
      + '<button class="btn sm" data-act="exportsel">Export selected</button>'
      + '<button class="btn sm" data-act="bulkrotate" title="Turn every selected photo a quarter turn clockwise">Rotate selected</button>'
      + '<button class="btn sm danger" data-act="bulkdel">Delete ' + n + '</button><button class="btn sm ghost" data-act="selnone">Clear</button></div>';
    el.innerHTML = h;
    var sa = document.getElementById("selall"); if (sa) sa.indeterminate = inView > 0 && !all;
  }
  async function bulkUpdate(patch, label) {
    var ids = selIds(); if (!ids.length) return;
    for (var i = 0; i < ids.length; i += 150) {
      var chunk = ids.slice(i, i + 150), r = await sb.from("cards").update(patch).in("id", chunk);
      if (r.error) { toast("Didn’t save: " + r.error.message); break; }
    }
    A.cards.forEach(function (c) { if (A.sel[c.id]) Object.assign(c, patch); });
    toast(label + " for " + ids.length + " card" + (ids.length === 1 ? "" : "s") + "."); renderRows();
  }
  function renderRows() {
    var el = document.getElementById("ilist"); if (!el) return;
    var list = filtered();
    renderBulk();
    el.innerHTML = list.slice(0, A.limit).map(function (c) {
      var f = function (k, label, input) { return '<label class="field">' + label + input + '</label>'; };
      return '<div class="irow' + (A.sel[c.id] ? ' sel' : '') + '" data-id="' + c.id + '"><input type="checkbox" class="rowsel" aria-label="Select ' + esc(c.name) + '"' + (A.sel[c.id] ? ' checked' : '') + '><div class="thumbcol"><button class="thumbbtn" data-act="photo" data-id="' + c.id + '">' + (c.image_path ? '<img src="' + esc(imgUrl(c.image_path)) + '" alt="" loading="lazy">' : 'Add photo') + '</button>' + '<button class="tiny" data-act="adjust" data-id="' + c.id + '" title="Straighten or re-crop this photo"' + (c.image_path ? '' : ' aria-disabled="true"') + '>Adjust</button><button class="tiny" data-act="rotate" data-id="' + c.id + '" title="Turn the photo a quarter turn clockwise"' + (c.image_path ? '' : ' aria-disabled="true"') + '>Rotate</button>' + '</div><div class="ifields">'
        + f("name", "Name", '<input data-f="name" value="' + esc(c.name) + '">') + f("set_name", "Set", '<input data-f="set_name" value="' + esc(c.set_name) + '">') + f("number", "No.", '<input data-f="number" value="' + esc(c.number) + '">')
        + f("game", "Game", '<input data-f="game" value="' + esc(c.game) + '">') + f("condition", "Condition", '<select data-f="condition">' + condOpts(c.condition) + '</select>')
        + f("price", "Price", '<input data-f="price_cents" inputmode="decimal" value="' + (c.price_cents / 100).toFixed(2) + '">') + f("qty", "Qty", '<input data-f="qty" type="number" min="0" value="' + c.qty + '">')
        + f("status", "Status", '<select data-f="status"><option value="available"' + (c.status === "available" ? ' selected' : '') + '>For sale</option><option value="hidden"' + (c.status === "hidden" ? ' selected' : '') + '>Hidden</option><option value="sold"' + (c.status === "sold" ? ' selected' : '') + '>Sold</option></select>')
        + f("box", "Box", '<input data-f="box" value="' + esc(c.box) + '">') + '</div><button class="btn sm danger" data-act="del" data-id="' + c.id + '">Delete</button></div>';
    }).join("") + (list.length > A.limit ? '<div class="more"><button class="btn" data-act="more">Show more (' + (list.length - A.limit) + ')</button></div>' : '') + (!list.length ? '<p class="empty">No cards yet.</p>' : '');
  }
  /* ---------- storage boxes ---------- */
  function boxNames() {
    var set = {}, out = [];
    A.boxes.forEach(function (b) { if (!set[b.name]) { set[b.name] = 1; out.push(b.name); } });
    A.cards.forEach(function (c) { var nm = (c.box || "").trim(); if (nm && !set[nm]) { set[nm] = 1; out.push(nm); } });
    return out;
  }
  function boxCards(nm) { return A.cards.filter(function (c) { return (c.box || "").trim() === nm; }); }
  function boxStats(nm) {
    var cs = boxCards(nm), st = { n: cs.length, live: 0, draft: 0, sold: 0, value: 0 };
    cs.forEach(function (c) { if (c.status === "available") { st.live++; st.value += c.price_cents * c.qty; } else if (c.status === "hidden") { st.draft++; st.value += c.price_cents * c.qty; } else st.sold++; });
    st.state = !st.n ? "empty" : st.draft === 0 && st.live ? "live" : st.live === 0 && st.draft ? "unposted" : st.draft ? "partly" : "sold";
    return st;
  }
  var BOX_STATE = { empty: ["Empty", ""], live: ["Posted", "ok"], unposted: ["Not posted", "warn"], partly: ["Partly posted", "warn"], sold: ["Sold out", ""] };
  async function ensureBox(nm) {
    if (A.boxes.some(function (b) { return b.name === nm; })) return true;
    var r = await sb.from("boxes").insert({ name: nm }).select().single();
    if (r.error && !/duplicate/i.test(r.error.message)) { toast("Couldn’t create the box: " + r.error.message); return false; }
    if (r.data) A.boxes.push(r.data);
    return true;
  }
  function renderBoxes() {
    var el = document.getElementById("main"); if (!el || A.tab !== "boxes") return;
    if (A.box) { renderBoxView(el); return; }
    var names = boxNames();
    el.innerHTML = '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><div class="row2"><h2>Storage boxes</h2><span class="note">' + names.length + ' box' + (names.length === 1 ? '' : 'es') + '</span></div>'
      + '<p class="note">Put cards into a box, then <b>Post box</b> to put all of its cards on sale at once. Cards added inside a box wait, unposted, until you post it.</p>'
      + '<div class="toolbar" style="margin:0"><input id="newbox" placeholder="New box name, e.g. 50 MLB #3 or Lorcana Binder A" maxlength="80" style="flex:1 1 260px"><button class="btn primary" data-act="box-new">Create box</button></div>'
      + (names.length ? '<div class="boxgrid">' + names.map(function (nm) {
        var st = boxStats(nm), sl = BOX_STATE[st.state], cover = boxCards(nm).filter(function (c) { return c.image_path; }).slice(0, 3);
        return '<button class="boxtile" data-act="box-open" data-box="' + esc(nm) + '"><span class="boxart">' + (cover.length ? cover.map(function (c) { return '<img src="' + esc(imgUrl(c.image_path)) + '" alt="" loading="lazy">'; }).join("") : '<span class="boxempty">▢</span>') + '</span>'
          + '<span class="boxinfo"><b>' + esc(nm) + '</b><span class="note">' + st.n + ' card' + (st.n === 1 ? '' : 's') + (st.n ? ' · ' + money(st.value) : '') + '</span><span class="chip ' + sl[1] + '">' + sl[0] + (st.state === "partly" ? ' · ' + st.draft + ' waiting' : '') + '</span></span></button>';
      }).join("") + '</div>' : '<p class="empty">No boxes yet. Create one above, or use “Move to box” on the Inventory tab.</p>')
      + '</section>';
  }
  function renderBoxView(el) {
    var nm = A.box, st = boxStats(nm), bx = A.boxes.find(function (b) { return b.name === nm; }) || { note: "" }, sl = BOX_STATE[st.state];
    el.innerHTML = '<section class="panel" style="display:flex;flex-direction:column;gap:12px">'
      + '<div class="row2"><button class="btn ghost sm" data-act="box-back">← All boxes</button><span class="chip ' + sl[1] + '">' + sl[0] + '</span></div>'
      + '<div class="boxhead"><label class="field" style="flex:1 1 240px">Box name<input id="box-name" value="' + esc(nm) + '" maxlength="80"></label><label class="field" style="flex:2 1 300px">Note (where it is, what’s in it)<input id="box-note" value="' + esc(bx.note || "") + '" maxlength="300"></label><button class="btn sm" data-act="box-rename" style="align-self:flex-end">Save name</button></div>'
      + '<div class="boxstats"><span><b>' + st.n + '</b> cards</span><span><b>' + st.live + '</b> on sale</span><span><b>' + st.draft + '</b> waiting to post</span>' + (st.sold ? '<span><b>' + st.sold + '</b> sold</span>' : '') + '<span><b>' + money(st.value) + '</b> value</span></div>'
      + '<div class="toolbar" style="margin:0"><button class="btn primary" data-act="box-post"' + (st.draft ? '' : ' disabled') + '>Post box' + (st.draft ? ' (' + st.draft + ' card' + (st.draft === 1 ? '' : 's') + ')' : '') + '</button>'
      + '<button class="btn" data-act="box-unpost"' + (st.live ? '' : ' disabled') + '>Unpost (hide from shop)</button><button class="btn" data-act="box-print"' + (st.n ? '' : ' disabled') + '>Print contents</button><button class="btn danger" data-act="box-del">Delete box</button></div></section>'
      // add new cards into this box
      + '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Add cards to this box</h2>'
      + '<div class="cols"><label class="field">Default price<input id="d-price" value="1.00" inputmode="decimal"></label><label class="field">Default game<input id="d-game" placeholder="e.g. Lorcana"></label><label class="field">Default condition<select id="d-cond">' + condOpts("NM") + '</select></label><input type="hidden" id="d-box" value="' + esc(nm) + '"></div>'
      + '<div class="drops"><div class="drop" id="drop" tabindex="0" role="button"><b>One card per photo</b><br><span class="note">Drop or choose as many photos as you like.</span><span class="btn sm dropbtn">Choose photos</span></div><div class="drop" id="dropmany" tabindex="0" role="button"><b>Photos of many cards</b><br><span class="note">One or several photos; every card gets found and listed.</span><span class="btn sm dropbtn">Choose photos</span></div></div>'
      + '<label class="autoread"><input type="checkbox" id="d-unposted" checked> Keep new cards off the shop until I post this box</label>'
      + '<label class="autoread"><input type="checkbox" id="autoread"' + (autoRead() ? ' checked' : '') + '> Read card names from new photos automatically</label>'
      + '<input type="file" id="files" accept="image/*" multiple hidden><input type="file" id="manyfile" accept="image/*" multiple hidden><div id="split-area"></div><p class="note" id="upmsg" role="status">' + esc(A.up) + '</p>'
      + '<details' + (A.boxQ ? ' open' : '') + '><summary class="note" style="cursor:pointer">Move cards you already have into this box</summary><div class="toolbar" style="margin:10px 0 6px"><input id="box-q" type="search" placeholder="Search your other cards" value="' + esc(A.boxQ) + '"><button class="btn sm primary" data-act="box-movehere">Move ticked cards here</button></div><div id="mvlist" class="mvlist"></div></details></section>'
      + '<section class="panel"><div class="row2"><h2>In this box</h2><span class="note" id="boxcount">' + st.n + ' card' + (st.n === 1 ? '' : 's') + '</span></div><div id="boxlist" class="boxlist" style="margin-top:10px"></div></section>';
    renderMoveList(); renderBoxContents();
  }
  function renderBoxContents() {
    var el = document.getElementById("boxlist"); if (!el) return;
    var cs = boxCards(A.box), STATUS_TXT = { available: ["On sale", "ok"], hidden: ["Waiting to post", "warn"], sold: ["Sold", ""] };
    el.innerHTML = cs.length ? cs.map(function (c) {
      var stt = STATUS_TXT[c.status] || [c.status, ""];
      return '<div class="brow2"><span class="thumb">' + (c.image_path ? '<img src="' + esc(imgUrl(c.image_path)) + '" alt="" loading="lazy">' : '') + '</span><span class="bname"><b>' + esc(c.name) + '</b><small>' + esc([c.set_name, c.number ? "#" + c.number : "", c.condition].filter(Boolean).join(" · ")) + '</small></span><span class="price">' + money(c.price_cents) + (c.qty > 1 ? ' ×' + c.qty : '') + '</span><span class="chip ' + stt[1] + '">' + stt[0] + '</span><button class="btn sm ghost" data-act="box-take" data-id="' + c.id + '" title="Take this card out of the box (it stays in your inventory)">Take out</button></div>';
    }).join("") : '<p class="empty">This box is empty. Add photos above, or move cards you already have into it.</p>';
    var cnt = document.getElementById("boxcount"); if (cnt) cnt.textContent = cs.length + " card" + (cs.length === 1 ? "" : "s");
  }
  function renderMoveList() {
    var el = document.getElementById("mvlist"); if (!el) return;
    var q = A.boxQ.trim().toLowerCase(), list = A.cards.filter(function (c) { return (c.box || "").trim() !== A.box && c.status !== "sold" && (!q || (c.name + " " + c.set_name + " " + c.number + " " + c.game + " " + (c.box || "")).toLowerCase().indexOf(q) >= 0); });
    el.innerHTML = list.length ? list.slice(0, 200).map(function (c) {
      return '<label class="mvrow"><input type="checkbox" class="mvsel" data-id="' + c.id + '"' + (A.mv[c.id] ? ' checked' : '') + '><span class="thumb">' + (c.image_path ? '<img src="' + esc(imgUrl(c.image_path)) + '" alt="" loading="lazy">' : '') + '</span><span class="bname"><b>' + esc(c.name) + '</b><small>' + esc([c.set_name, c.number ? "#" + c.number : "", c.box ? "now in " + c.box : "no box"].filter(Boolean).join(" · ")) + '</small></span><span class="price">' + money(c.price_cents) + '</span></label>';
    }).join("") + (list.length > 200 ? '<p class="note">Showing 200 of ' + list.length + '. Search to narrow it down.</p>' : '') : '<p class="note">No other cards match.</p>';
  }
  function printBox(nm) {
    var cs = boxCards(nm), st = boxStats(nm), bx = A.boxes.find(function (b) { return b.name === nm; }) || {};
    var w = window.open("", "_blank"); if (!w) { toast("Allow pop-ups for this page to print the contents sheet."); return; }
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + esc(nm) + ' contents</title><style>body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:22px;margin:0 0 4px}p{margin:0 0 14px;color:#555}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #ddd}th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#666}td.r,th.r{text-align:right}tfoot td{font-weight:700;border-top:2px solid #111}</style></head><body>'
      + '<h1>' + esc(nm) + '</h1><p>' + esc(A.settings.shop_name) + (bx.note ? ' · ' + esc(bx.note) : '') + ' · ' + st.n + ' cards · printed ' + new Date().toLocaleDateString() + '</p>'
      + '<table><thead><tr><th>#</th><th>Card</th><th>Set</th><th>No.</th><th>Cond.</th><th class="r">Qty</th><th class="r">Price</th><th>Status</th></tr></thead><tbody>'
      + cs.map(function (c, i) { return '<tr><td>' + (i + 1) + '</td><td>' + esc(c.name) + '</td><td>' + esc(c.set_name) + '</td><td>' + esc(c.number) + '</td><td>' + esc(c.condition) + '</td><td class="r">' + c.qty + '</td><td class="r">' + money(c.price_cents) + '</td><td>' + ({ available: "On sale", hidden: "Not posted", sold: "Sold" }[c.status] || c.status) + '</td></tr>'; }).join("")
      + '</tbody><tfoot><tr><td colspan="6">Total value (unsold)</td><td class="r">' + money(st.value) + '</td><td></td></tr></tfoot></table><script>window.onload=function(){window.print()}<\/script></body></html>');
    w.document.close();
  }

  /* ---------- seller logins: who can use this dashboard, and invite links for new sellers ---------- */
  function inviteLink(code) { return location.origin + location.pathname + "?invite=" + encodeURIComponent(code); }
  async function renderLogins() {
    var el = document.getElementById("main"); if (!el || A.tab !== "settings") return;
    var box = document.getElementById("logins");
    if (!box) { el.insertAdjacentHTML("afterbegin", '<section class="panel" id="logins" style="display:flex;flex-direction:column;gap:12px"><h2>Seller logins</h2><p class="note">Loading…</p></section>'); box = document.getElementById("logins"); }
    var rs = await Promise.all([sb.rpc("seller_logins"), sb.from("sellers").select("id, name").order("name")]), r = rs[0];
    if (r.error) { box.innerHTML = '<h2>Seller logins</h2><p class="warn">Couldn’t load seller logins: ' + esc(r.error.message) + '</p>'; return; }
    var d = r.data || { sellers: [], invites: [] }, fresh = A.newInvite;
    var stores = rs[1].data || [], kind = A.invKind || "store";
    box.innerHTML = '<h2>Seller logins</h2><p class="note"><b>Owners</b> run the whole site: every store, settings and fees. <b>Store sellers</b> run only their own store: its stack sales, stacks, buyers and payment details. To add someone, make an invite link and send it to them (text, email or DM). They open it, choose an email and password, and they’re in. Each link works once and expires in 7 days.</p>'
      + '<ul class="loginlist">' + d.sellers.map(function (x) {
        return '<li><span><b>' + esc(x.email || "(account removed)") + '</b>' + (x.name ? ' <span class="note">· ' + esc(x.name) + '</span>' : '') + (x.owner === false ? ' <span class="chip acc">store: ' + esc(x.store || "?") + '</span>' : ' <span class="chip">owner</span>') + (x.me ? ' <span class="chip ok">you</span>' : '') + '</span>'
          + (x.me ? '' : '<button class="btn sm danger" data-act="rm-seller" data-id="' + esc(x.user_id) + '">Remove</button>') + '</li>';
      }).join("") + '</ul>'
      + '<h3>Invite someone</h3><div class="seg" role="group" aria-label="What they can do"><button data-act="inv-kind" data-k="store" aria-pressed="' + (kind === "store") + '">Runs their own store</button><button data-act="inv-kind" data-k="owner" aria-pressed="' + (kind === "owner") + '">Full owner access</button></div>'
      + '<div class="cols"><label class="field">Their name (just a note)<input id="inv-name" maxlength="80" placeholder="e.g. Jordan"></label><label class="field">Their email (optional: only this email can use the link)<input id="inv-email" type="email" placeholder="leave blank for anyone with the link"></label>'
      + (kind === "store" ? '<label class="field">Store<select id="inv-store"><option value="">A new store…</option>' + stores.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>'; }).join("") + '</select></label><label class="field">New store’s name (they can change it later)<input id="inv-store-name" maxlength="60" placeholder="e.g. Jordan’s Cards"></label>' : '') + '</div>'
      + '<p class="note">' + (kind === "store" ? 'Brick Room keeps ' + ((A.me && A.me.fee_pct) != null ? A.me.fee_pct : 3) + '% of what their buyers pay for cards. They see only their own store.' : 'Owners see and change everything, including fees and other stores.') + '</p>'
      + '<div><button class="btn primary" data-act="mk-invite">Create invite link</button></div>'
      + (fresh ? '<div class="invnew"><b>Send this link to ' + esc(fresh.name || "the new seller") + ':</b><div class="invrow"><input id="inv-link" readonly value="' + esc(inviteLink(fresh.code)) + '"><button class="btn sm" data-act="copy-invite" data-code="' + esc(fresh.code) + '">Copy</button></div><p class="note">Anyone with this link can become a seller until it’s used, so only send it to them.</p></div>' : '')
      + (d.invites.length ? '<h3>Open invites</h3><ul class="loginlist">' + d.invites.map(function (i) {
        return '<li><span>' + esc(i.name || "Invite") + (i.kind === "store" ? ' <span class="chip acc">store: ' + esc(i.store || "new") + '</span>' : ' <span class="chip">owner</span>') + (i.email ? ' <span class="note">· for ' + esc(i.email) + '</span>' : '') + ' <span class="note">· expires ' + esc(new Date(i.expires_at).toLocaleDateString()) + '</span></span><span class="acts1"><button class="btn sm" data-act="copy-invite" data-code="' + esc(i.code) + '">Copy link</button><button class="btn sm ghost" data-act="cancel-invite" data-code="' + esc(i.code) + '">Cancel</button></span></li>';
      }).join("") + '</ul>' : '');
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) {
      var i = document.createElement("textarea"); i.value = t; document.body.appendChild(i); i.select(); var ok = false; try { ok = document.execCommand("copy"); } catch (e2) {} i.remove(); return ok;
    }
  }
  function renderSettings() {
    var el = document.getElementById("main"); if (!el || A.tab !== "settings") return;
    setTimeout(function () { if (brickOn()) window.BBBrickAdmin.afterSettings(el); renderLogins(); }, 0);
    var s = A.settings, p = s.pay || {};
    el.innerHTML = '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Shop</h2><div class="cols">'
      + '<label class="field">Shop name<input data-s="shop_name" value="' + esc(s.shop_name) + '"></label><label class="field">Currency symbol<input data-s="currency_symbol" value="' + esc(s.currency_symbol) + '" maxlength="4"></label>'
      + '<label class="field wide">Note under the shop name<input data-s="tagline" value="' + esc(s.tagline) + '"></label><label class="field wide">How buyers reach you<input data-s="contact" value="' + esc(s.contact) + '"></label></div></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Holds</h2><p class="note">How long cards stay reserved for one buyer. Other buyers can’t add a held card.</p><div class="cols">'
      + '<label class="field">Cart holds cards for (minutes)<input data-s="hold_minutes" data-num="1" type="number" min="1" max="240" value="' + s.hold_minutes + '"></label>'
      + '<label class="field">Unpaid “pay later” orders hold cards for (hours)<input data-s="order_hold_hours" data-num="1" type="number" min="1" max="336" value="' + s.order_hold_hours + '"></label>'
      + '<label class="field">Most cards in one cart<input data-s="max_cart_cards" data-num="1" type="number" min="1" max="500" value="' + s.max_cart_cards + '"></label></div></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Payment</h2><label class="field" style="flex-direction:row;align-items:center;gap:8px;color:var(--ink)"><input type="checkbox" data-s="card_payments"' + (s.card_payments ? ' checked' : '') + '> Card payments through Stripe (turn on after finishing the Stripe steps in the setup guide)</label><div class="cols">'
      + ["cashapp:Cash App $cashtag", "venmo:Venmo username", "paypal:PayPal.me username", "zelle:Zelle email or phone", "other:Other instructions (e.g. cash at pickup)"].map(function (x) { var k = x.split(":")[0]; return '<label class="field">' + esc(x.split(":")[1]) + '<input data-pay="' + k + '" value="' + esc(p[k] || "") + '"></label>'; }).join("") + '</div></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:10px"><h2>Bundles</h2><p class="note">Buyers pick one, then fill it with cards up to its card value. Shipping 0 means free.</p>' + A.bundles.map(function (b) {
        return '<div class="brow" data-bid="' + esc(b.id) + '"><label class="field">Name<input data-b="name" value="' + esc(b.name) + '"></label><label class="field">Buyer pays<input data-b="price_cents" data-money="1" value="' + (b.price_cents / 100).toFixed(2) + '"></label><label class="field">Card value<input data-b="value_cents" data-money="1" value="' + (b.value_cents / 100).toFixed(2) + '"></label><label class="field">Shipping<input data-b="shipping_cents" data-money="1" value="' + (b.shipping_cents / 100).toFixed(2) + '"></label><label class="field">Max cards (0 = any)<input data-b="max_cards" type="number" min="0" value="' + b.max_cards + '"></label><label class="field">Showing<select data-b="active"><option value="true"' + (b.active ? ' selected' : '') + '>Yes</option><option value="false"' + (!b.active ? ' selected' : '') + '>No</option></select></label><button class="btn sm danger" data-act="delbundle" data-id="' + esc(b.id) + '">Remove</button><label class="field" style="grid-column:1/-1">Note<input data-b="note" value="' + esc(b.note) + '"></label></div>';
      }).join("") + '<button class="btn sm" data-act="addbundle" style="align-self:flex-start">Add a bundle</button></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:10px"><h2>Add-ons</h2>' + A.addons.map(function (a) {
        return '<div class="brow" data-aid="' + esc(a.id) + '" style="grid-template-columns:1.6fr 1fr 1fr .8fr auto"><label class="field">Name<input data-a="name" value="' + esc(a.name) + '"></label><label class="field">Price<input data-a="price_cents" data-money="1" value="' + (a.price_cents / 100).toFixed(2) + '"></label><label class="field">Most per order<input data-a="max_qty" type="number" min="1" max="99" value="' + a.max_qty + '"></label><label class="field">Showing<select data-a="active"><option value="true"' + (a.active ? ' selected' : '') + '>Yes</option><option value="false"' + (!a.active ? ' selected' : '') + '>No</option></select></label><button class="btn sm danger" data-act="deladdon" data-id="' + esc(a.id) + '">Remove</button><label class="field" style="grid-column:1/-1">What buyers get<input data-a="description" value="' + esc(a.description) + '"></label></div>';
      }).join("") + '<button class="btn sm" data-act="addaddon" style="align-self:flex-start">Add an add-on</button></section><p class="note">Changes save as you type.</p>';
  }

  /* ---------- saving ---------- */
  var timers = {};
  function later(key, fn) { clearTimeout(timers[key]); timers[key] = setTimeout(fn, 500); }
  async function saveCard(id, patch) { var r = await sb.from("cards").update(patch).eq("id", id); if (r.error) toast("Didn’t save: " + r.error.message); }
  async function saveSettings(patch) { Object.assign(A.settings, patch); var r = await sb.from("settings").update(patch).eq("id", 1); if (r.error) toast("Didn’t save: " + r.error.message); }

  async function resize(file, max) {
    var url = URL.createObjectURL(file), im = new Image();
    await new Promise(function (res, rej) { im.onload = res; im.onerror = rej; im.src = url; });
    var sc = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement("canvas");
    cv.width = Math.round(im.naturalWidth * sc); cv.height = Math.round(im.naturalHeight * sc); cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
    URL.revokeObjectURL(url);
    return await new Promise(function (r) { cv.toBlob(r, "image/jpeg", 0.88); });
  }
  async function uploadBlob(blob) {
    var path = "cards/" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2)) + ".jpg";
    var r = await sb.storage.from("card-photos").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
    if (r.error) throw r.error;
    return path;
  }
  async function fetchPhoto(path) {
    var res = await fetch(imgUrl(path), { cache: "no-store" });
    if (!res.ok) throw new Error("couldn’t load the photo");
    var b = await res.blob();
    return new File([b], "photo.jpg", { type: b.type && /^image\//.test(b.type) ? b.type : "image/jpeg" });
  }
  async function loadImg(file) {
    var url = URL.createObjectURL(file), im = new Image();
    await new Promise(function (res, rej) { im.onload = res; im.onerror = rej; im.src = url; });
    return { im: im, url: url };
  }
  // Adjust photo: re-crop from the original photo (or, for cards without one, from the current photo, auto-fitted)
  async function adjustCard(id, btn) {
    var c = A.cards.find(function (x) { return x.id === id; }), area = document.getElementById("split-area");
    if (!c || !c.image_path || !area || !window.BBSplit) return;
    if (btn) btn.disabled = true;
    try {
      var srcPath = c.src_path || c.image_path, file = await fetchPhoto(srcPath);
      await window.BBSplit.open(file, area, async function (res) {
        var newPath = await uploadBlob(res.blob), patch = { image_path: newPath, src_path: srcPath, src_box: res.box };
        var r = await sb.from("cards").update(patch).eq("id", id); if (r.error) throw r.error;
        Object.assign(c, patch); renderRows(); toast("Photo updated for " + (c.name || "that card") + ".");
        var row = document.querySelector('.irow[data-id="' + id + '"]'); if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
      }, { mode: "adjust", title: c.name, startBox: c.src_path && c.src_box ? c.src_box : null });
    } catch (e) { toast("Couldn’t open that photo: " + (e.message || e)); }
    if (btn) btn.disabled = false;
  }
  async function rotateCard(id, btn, quiet) {
    var c = A.cards.find(function (x) { return x.id === id; }); if (!c || !c.image_path) return false;
    if (btn) { btn.disabled = true; btn.textContent = "Turning…"; }
    try {
      var li = await loadImg(await fetchPhoto(c.image_path)), im = li.im, w = im.naturalWidth, h = im.naturalHeight;
      var cv = document.createElement("canvas"); cv.width = h; cv.height = w;
      var cx = cv.getContext("2d"); cx.translate(h / 2, w / 2); cx.rotate(Math.PI / 2); cx.drawImage(im, -w / 2, -h / 2); URL.revokeObjectURL(li.url);
      var blob = await new Promise(function (r) { cv.toBlob(r, "image/jpeg", 0.9); }), newPath = await uploadBlob(blob);
      var patch = { image_path: newPath };
      if (c.src_path && c.src_box) patch.src_box = Object.assign({}, c.src_box, { r: ((c.src_box.r || 0) + 90) % 360 });
      var r = await sb.from("cards").update(patch).eq("id", id); if (r.error) throw r.error;
      Object.assign(c, patch); if (!quiet) renderRows();
      return true;
    } catch (e) { if (!quiet) toast("Couldn’t turn that photo: " + (e.message || e)); if (btn) { btn.disabled = false; btn.textContent = "Rotate"; } return false; }
  }
  async function uploadPhoto(file, max) {
    var blob = await resize(file, max || 1100), path = "cards/" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2)) + ".jpg";
    var r = await sb.storage.from("card-photos").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000", upsert: false });
    if (r.error) throw r.error;
    return path;
  }
  function defaults() {
    var d = { price_cents: toCents(document.getElementById("d-price").value || "1"), game: document.getElementById("d-game").value.trim(), condition: document.getElementById("d-cond").value, box: document.getElementById("d-box").value.trim() };
    var st = document.getElementById("d-unposted"); if (st && st.checked) d.status = "hidden";   // added inside a box: wait for "Post box"
    return d;
  }
  function refreshTab() { if (A.tab === "boxes") renderBoxes(); else renderInventory(); }
  async function addPhotos(files) {
    files = Array.prototype.filter.call(files, function (f) { return /^image\//.test(f.type); }).sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
    if (!files.length) return;
    var d = defaults(), done = 0, failed = 0, slots = new Array(files.length), next = 0, finished = 0;
    var show = function () { A.up = "Uploading " + finished + " of " + files.length + " photo" + (files.length === 1 ? "" : "s") + "…"; var m = document.getElementById("upmsg"); if (m) m.textContent = A.up; };
    show();
    // three uploads at a time; listings keep the photos' order
    async function worker() {
      while (next < files.length) {
        var k = next++, f = files[k];
        try { var path = await uploadPhoto(f); f.__bbPath = path; slots[k] = Object.assign({ name: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "New card", image_path: path, qty: 1 }, d, f.bbExtra || {}); done++; }
        catch (e) { failed++; }
        finished++; show();
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    var rows = slots.filter(Boolean);
    var created = [];
    if (rows.length) {
      var r = await sb.from("cards").insert(rows).select("id,name,image_path");
      if (r.error) { toast("Couldn’t save the cards: " + r.error.message); failed += rows.length; done = 0; } else created = r.data || [];
    }
    var reading = created.length && autoRead() && window.BBOcr;
    A.up = "Added " + done + " card" + (done === 1 ? "" : "s") + (failed ? ", " + failed + " failed" : "") + "." + (reading ? " Reading names from the photos…" : " Fill in names and prices below.");
    await loadCards(); refreshTab();
    if (reading) {
      var byPath = {}; rows.forEach(function (row, k) { byPath[row.image_path] = files.filter(function (f) { return f.__bbPath === row.image_path; })[0]; });
      readNames(created.map(function (c) { return { id: c.id, file: byPath[c.image_path], onlyIfName: c.name }; }));
    }
    return done;
  }
  /* ---------- free name reading (OCR, in the browser) ---------- */
  function autoRead() { try { return localStorage.getItem("bb-autoread") !== "0"; } catch (e) { return true; } }
  var reader = { busy: false };
  function readMsg(t) { A.up = t; var m = document.getElementById("upmsg"); if (m) m.textContent = t; }
  // items: [{ id, file?, onlyIfName? }]. onlyIfName: only replace the name if it hasn't been edited since upload.
  async function readNames(items) {
    if (!window.BBOcr || !items.length) return { named: 0, total: 0 };
    if (reader.busy) { (reader.pending = reader.pending || []).push.apply(reader.pending, items); return { named: 0, total: 0, queued: true }; }
    reader.busy = true;
    var named = 0, numbered = 0, unsure = 0, failed = 0;
    try {
      readMsg(items.length > 1 ? "Getting the name reader ready (first time only, about 10 MB)…" : "Reading the name…");
      await window.BBOcr.warmUp();
      for (var i = 0; i < items.length; i++) {
        var it = items[i], c = A.cards.find(function (x) { return x.id === it.id; });
        if (!c || !c.image_path) continue;
        readMsg("Reading names " + (i + 1) + " of " + items.length + "…");
        try {
          var res = await window.BBOcr.read(it.file || await fetchPhoto(c.image_path)), patch = {};
          if (res.name && (!it.onlyIfName || c.name === it.onlyIfName)) patch.name = res.name.slice(0, 140);
          if (res.number && !c.number) patch.number = res.number;
          if (patch.name) named++; else unsure++;
          if (patch.number) numbered++;
          if (patch.name || patch.number) {
            var r = await sb.from("cards").update(patch).eq("id", c.id); if (r.error) throw r.error;
            Object.assign(c, patch);
            var row = document.querySelector('.irow[data-id="' + c.id + '"]');
            if (row && !row.contains(document.activeElement)) {
              if (patch.name) { var ni = row.querySelector('[data-f="name"]'); if (ni) ni.value = patch.name; }
              if (patch.number) { var nu = row.querySelector('[data-f="number"]'); if (nu) nu.value = patch.number; }
              row.classList.add("justread"); setTimeout(function (el) { el.classList.remove("justread"); }.bind(null, row), 1600);
            }
          }
        } catch (e) { failed++; if (i === 0 && /download/i.test(e.message || "")) { readMsg(e.message); break; } }
      }
      if (A.tab === "boxes" && A.box) renderBoxContents();
      readMsg("Read " + named + " name" + (named === 1 ? "" : "s") + (numbered ? " and " + numbered + " card number" + (numbered === 1 ? "" : "s") : "") + " from " + items.length + " photo" + (items.length === 1 ? "" : "s") + "."
        + (unsure ? " " + unsure + " couldn’t be read clearly; please fill those in." : "") + (failed ? " " + failed + " failed." : "") + " Check the names and prices below.");
    } catch (e) { readMsg("Couldn’t start the name reader: " + (e.message || e)); }
    reader.busy = false;
    if (reader.pending && reader.pending.length) { var more = reader.pending; reader.pending = []; setTimeout(function () { readNames(more); }, 0); }
    return { named: named, total: items.length };
  }

  /* ---------- export ---------- */
  function csvCell(v) {
    v = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; // stop spreadsheets treating text as a formula
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function exportCards(list, label) {
    var STATUS_TXT = { available: "for sale", hidden: "hidden", sold: "sold" };
    var head = ["name", "set", "number", "game", "condition", "price", "qty", "box", "status", "photo"];
    var lines = [head.join(",")].concat(list.map(function (c) {
      return [c.name, c.set_name, c.number, c.game, c.condition, (c.price_cents / 100).toFixed(2), c.qty, c.box, STATUS_TXT[c.status] || c.status, c.image_path ? imgUrl(c.image_path) : ""].map(csvCell).join(",");
    }));
    var blob = new Blob(["\ufeff" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a"), d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = "cards-" + label + "-" + d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") + ".csv";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast("Exported " + list.length + " card" + (list.length === 1 ? "" : "s") + ". Open it in Excel or Google Sheets, or import it back here.");
  }

  // one photo of many cards → the splitter finds each card, the seller checks the boxes, each crop becomes a listing
  // photos of many cards: check them one after another (or let the rest go through automatically)
  function openMany(photos) {
    photos = (Array.isArray(photos) ? photos : [photos]).filter(function (f) { return f && /^image\//.test(f.type); });
    if (!photos.length || !window.BBSplit) return;
    var at = 0, total = photos.length;
    async function addFrom(files, meta) {
      if (meta && meta.original) {
        try {
          var m = document.getElementById("upmsg"); if (m) m.textContent = "Saving the original photo so you can re-crop later…";
          var orig = await uploadBlob(meta.original);
          files.forEach(function (f, i) { f.bbExtra = { src_path: orig, src_box: meta.boxes[i] }; });
        } catch (e) { /* the cards still get listed; they just can't be re-cropped from the original */ }
      }
      return addPhotos(files);
    }
    function next() {
      if (at >= total) return;
      var area = document.getElementById("split-area"); if (!area) return;
      var photo = photos[at], queue = { index: at + 1, total: total, onSkip: next, onAutoRest: autoRest,
        onStop: function () { var left = total - queue.index + 1; if (left > 0) toast("Stopped. " + left + " photo" + (left === 1 ? " wasn’t" : "s weren’t") + " added."); at = total; } };
      at++;
      window.BBSplit.open(photo, area, async function (files, meta) { await addFrom(files, meta); if (!queue.autoMode) next(); }, { queue: queue })
        .catch(function (e) { toast((photo.name ? photo.name + ": " : "") + (e.message || "That photo couldn’t be opened.")); next(); });
    }
    async function autoRest() {
      var added = 0, empty = 0, start = at;
      while (at < total) {
        var photo = photos[at++];
        readMsg("Finding the cards in photo " + at + " of " + total + "…");
        try {
          var r = await window.BBSplit.autoSplit(photo);
          if (r.files.length) added += (await addFrom(r.files, r.meta)) || 0; else empty++;
        } catch (e) { empty++; }
      }
      toast("Added " + added + " card" + (added === 1 ? "" : "s") + " from " + (total - start) + " more photo" + (total - start === 1 ? "" : "s") + "." + (empty ? " No cards were found in " + empty + "; add those with one card per photo." : ""));
    }
    next();
  }
  function parseCSV(text) {
    text = String(text || "").replace(/^﻿/, "");
    var first = text.split(/\r?\n/)[0] || "", delim = first.split("\t").length > first.split(",").length ? "\t" : ",";
    var rows = [], row = [], f = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; continue; }
      if (ch === '"' && f === "") { q = true; continue; }
      if (ch === delim) { row.push(f); f = ""; continue; }
      if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); f = ""; if (row.some(function (x) { return x.trim(); })) rows.push(row); row = []; continue; }
      f += ch;
    }
    row.push(f); if (row.some(function (x) { return x.trim(); })) rows.push(row);
    return rows;
  }
  function mapCond(v) { var t = String(v || "").trim().toLowerCase(); if (!t) return ""; if (/psa|bgs|cgc|sgc|graded|^\d+(\.\d)?$/.test(t)) return "GR"; if (/^(nm|near)/.test(t)) return "NM"; if (/^(m|mint|gem)/.test(t)) return "M"; if (/^(lp|light|ex)/.test(t)) return "LP"; if (/^(mp|mod|vg|good)/.test(t)) return "MP"; if (/^(hp|heav)/.test(t)) return "HP"; if (/^(dmg|dam|poor)/.test(t)) return "DMG"; return ""; }
  function mapStatus(v) { var t = String(v || "").trim().toLowerCase(); return /^(hid|hidden|off)/.test(t) ? "hidden" : /^sold/.test(t) ? "sold" : "available"; }
  // photos from this shop's own storage go back in as storage paths (so Adjust and Rotate keep working)
  function photoPath(v) {
    v = String(v || "").trim(); if (!/^https?:\/\//.test(v)) return "";
    var mine = cfg.supabaseUrl + "/storage/v1/object/public/card-photos/";
    return v.indexOf(mine) === 0 ? decodeURIComponent(v.slice(mine.length)) : v;
  }
  async function importCSV(text) {
    var rows = parseCSV(text); if (rows.length < 2) { toast("Paste a header row (name, price…) and at least one card."); return; }
    var head = rows[0].map(function (h) { return h.trim().toLowerCase().replace(/[^a-z0-9#]/g, ""); });
    var col = function (names) { for (var i = 0; i < head.length; i++) if (names.indexOf(head[i]) >= 0) return i; return -1; };
    var ix = { name: col(["name", "card", "cardname", "player", "title"]), set: col(["set", "series", "setname", "product"]), number: col(["number", "no", "num", "cardnumber", "#", "card#"]), game: col(["game", "sport", "category"]), cond: col(["condition", "cond", "grade"]), price: col(["price", "value", "askingprice"]), qty: col(["qty", "quantity", "count"]), box: col(["box", "location", "bin"]), status: col(["status"]), photo: col(["photo", "image", "imageurl", "picture"]) };
    if (ix.name < 0) { toast("Couldn’t find a name column."); return; }
    var d = defaults(), get = function (r, k) { return ix[k] >= 0 ? String(r[ix[k]] || "").trim() : ""; };
    var out = rows.slice(1).filter(function (r) { return get(r, "name"); }).map(function (r) {
      return { name: get(r, "name").slice(0, 140), set_name: get(r, "set"), number: get(r, "number").replace(/^#/, ""), game: get(r, "game") || d.game, condition: mapCond(get(r, "cond")) || d.condition, price_cents: get(r, "price") ? toCents(get(r, "price")) : d.price_cents, qty: Math.max(1, parseInt(get(r, "qty"), 10) || 1), box: get(r, "box") || d.box, image_path: photoPath(get(r, "photo")), status: mapStatus(get(r, "status")) };
    });
    for (var i = 0; i < out.length; i += 500) { var r = await sb.from("cards").insert(out.slice(i, i + 500)); if (r.error) { toast("Import stopped: " + r.error.message); break; } }
    A.up = "Imported " + out.length + " cards."; await loadCards(); refreshTab();
  }

  /* ---------- events ---------- */
  app.addEventListener("click", async function (e) {
    var t = e.target.closest("[data-act]"); if (!t) { if (e.target.closest("#split-area")) return; if (e.target.closest("#drop")) document.getElementById("files").click(); else if (e.target.closest("#dropmany")) { var mf = document.getElementById("manyfile"); mf.value = ""; mf.click(); } return; }
    var a = t.getAttribute("data-act"), id = t.getAttribute("data-id");
    if (a === "tab") { A.tab = t.getAttribute("data-tab"); if (A.tab === "orders") await loadOrders(); if (A.tab === "boxes") await loadBoxes(); A.up = ""; render(); }
    else if (a === "mk-invite") {
      var nm = document.getElementById("inv-name").value, em = document.getElementById("inv-email").value, kind = A.invKind || "store";
      var sid = kind === "store" ? document.getElementById("inv-store").value : "", sname = kind === "store" ? document.getElementById("inv-store-name").value.trim() : "";
      if (kind === "store" && !sid && !sname) sname = nm.trim() ? nm.trim() + "’s store" : "";
      if (kind === "store" && !sid && !sname) { toast("Type the new store’s name (or their name)."); return; }
      var ri = await sb.rpc("create_seller_invite", { p_name: nm, p_email: em, p_kind: kind, p_seller: sid || null, p_store_name: sname });
      if (ri.error) { toast("Couldn’t make the invite: " + ri.error.message); return; }
      A.newInvite = { code: ri.data, name: nm.trim() }; await renderLogins();
      toast((await copyText(inviteLink(ri.data))) ? "Invite link made and copied. Send it to the new seller." : "Invite link made. Copy it below and send it to the new seller.");
    }
    else if (a === "inv-kind") { A.invKind = t.getAttribute("data-k"); renderLogins(); }
    else if (a === "copy-invite") { toast((await copyText(inviteLink(t.getAttribute("data-code")))) ? "Invite link copied." : "Couldn’t copy: press and hold the link to copy it."); }
    else if (a === "cancel-invite") { var cc = t.getAttribute("data-code"); await sb.rpc("cancel_seller_invite", { p_code: cc }); if (A.newInvite && A.newInvite.code === cc) A.newInvite = null; renderLogins(); toast("Invite cancelled: that link no longer works."); }
    else if (a === "rm-seller") {
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Confirm remove"; return; }
      var rr = await sb.rpc("remove_seller", { p_user: id }); toast(rr.error ? rr.error.message : "Removed. They can no longer use the seller dashboard."); renderLogins();
    }
    else if (a === "signout") { await sb.auth.signOut(); location.reload(); }
    else if (a === "filter") { A.filter = t.getAttribute("data-f"); renderOrders(); }
    else if (a === "paid") {
      t.disabled = true;
      var r = await sb.rpc("mark_order_paid", { p_order: id, p_method: null, p_force: false });
      if (r.error && /no_longer_available/.test(r.error.message)) {
        var card = r.error.message.split("no_longer_available:")[1] || "a card";
        if (t.getAttribute("data-force") === "1") r = await sb.rpc("mark_order_paid", { p_order: id, p_method: null, p_force: true });
        else { t.disabled = false; t.setAttribute("data-force", "1"); t.textContent = "Mark paid anyway"; toast("This order’s hold ran out and " + card + " went to someone else. Refund that card, or tap again to mark paid anyway."); return; }
      }
      if (r.error) toast("Couldn’t mark paid: " + r.error.message);
      await loadOrders(); renderOrders();
    }
    else if (a === "shipped") { await sb.rpc("mark_order_shipped", { p_order: id }); await loadOrders(); renderOrders(); }
    else if (a === "cancel") {
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Confirm cancel"; return; }
      await sb.rpc("cancel_order", { p_order: id }); await loadOrders(); renderOrders();
    }
    else if (a === "copyaddr") { var o = A.orders.find(function (x) { return x.id === id; }); try { await navigator.clipboard.writeText(o.buyer_name + "\n" + o.address); toast("Address copied."); } catch (er) { toast(o.address); } }
    else if (a === "more") { A.limit += 200; renderRows(); }
    else if (a === "addblank") { var d = defaults(); var r2 = await sb.from("cards").insert(Object.assign({ name: "New card", qty: 1 }, d)); if (r2.error) toast(r2.error.message); await loadCards(); renderRows(); }
    else if (a === "del") {
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Confirm"; return; }
      var r3 = await sb.from("cards").delete().eq("id", id); if (r3.error) toast(r3.error.message); await loadCards(); renderRows();
    }
    else if (a === "selnone") { A.sel = {}; renderRows(); }
    else if (a === "box-new") {
      var inp = document.getElementById("newbox"), nm = (inp.value || "").trim();
      if (!nm) { toast("Type a name for the box."); inp.focus(); return; }
      if (await ensureBox(nm)) { A.box = nm; A.boxQ = ""; A.mv = {}; A.up = ""; renderBoxes(); }
    }
    else if (a === "box-open") { A.box = t.getAttribute("data-box"); A.boxQ = ""; A.mv = {}; A.up = ""; await ensureBox(A.box); renderBoxes(); window.scrollTo(0, 0); }
    else if (a === "box-back") { A.box = null; renderBoxes(); }
    else if (a === "box-post" || a === "box-unpost") {
      var from = a === "box-post" ? "hidden" : "available", to = a === "box-post" ? "available" : "hidden";
      var ids = boxCards(A.box).filter(function (c) { return c.status === from; }).map(function (c) { return c.id; });
      if (!ids.length) return;
      t.disabled = true;
      for (var pi = 0; pi < ids.length; pi += 150) { var rp = await sb.from("cards").update({ status: to }).in("id", ids.slice(pi, pi + 150)); if (rp.error) { toast("Didn’t save: " + rp.error.message); break; } }
      if (a === "box-post") await sb.from("boxes").update({ posted_at: new Date().toISOString() }).eq("name", A.box);
      await Promise.all([loadCards(), loadBoxes()]); renderBoxes();
      toast(a === "box-post" ? "Posted " + A.box + ": " + ids.length + " card" + (ids.length === 1 ? " is" : "s are") + " now on sale." : A.box + " is hidden from the shop.");
    }
    else if (a === "box-print") { printBox(A.box); }
    else if (a === "box-rename") {
      var newName = (document.getElementById("box-name").value || "").trim(), note = (document.getElementById("box-note").value || "").trim(), old = A.box;
      if (!newName) { toast("The box needs a name."); return; }
      if (newName !== old && boxNames().indexOf(newName) >= 0) { toast("There’s already a box called " + newName + "."); return; }
      await ensureBox(old);
      if (newName !== old) {
        var rn = await sb.from("boxes").insert({ name: newName, note: note }); if (rn.error) { toast("Couldn’t rename: " + rn.error.message); return; }
        var mc = await sb.from("cards").update({ box: newName }).eq("box", old); if (mc.error) { toast("Couldn’t move the cards: " + mc.error.message); return; }
        await sb.from("boxes").delete().eq("name", old);
        A.box = newName;
      } else await sb.from("boxes").update({ note: note }).eq("name", old);
      await Promise.all([loadCards(), loadBoxes()]); renderBoxes(); toast("Saved.");
    }
    else if (a === "box-del") {
      var n0 = boxCards(A.box).length;
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = n0 ? "Confirm: delete box, keep its " + n0 + " cards" : "Confirm delete"; return; }
      if (n0) { var cl = await sb.from("cards").update({ box: "" }).eq("box", A.box); if (cl.error) { toast(cl.error.message); return; } }
      await sb.from("boxes").delete().eq("name", A.box);
      toast("Deleted box " + A.box + (n0 ? ". Its cards are still in your inventory, with no box." : "."));
      A.box = null; await Promise.all([loadCards(), loadBoxes()]); renderBoxes();
    }
    else if (a === "box-take") {
      var rt = await sb.from("cards").update({ box: "" }).eq("id", id); if (rt.error) { toast(rt.error.message); return; }
      var tc = A.cards.find(function (x) { return x.id === id; }); if (tc) tc.box = "";
      renderBoxes();
    }
    else if (a === "box-movehere") {
      var mids = Object.keys(A.mv).filter(function (k) { return A.mv[k]; });
      if (!mids.length) { toast("Tick the cards to move first."); return; }
      var patch = { box: A.box }, unposted = (document.getElementById("d-unposted") || {}).checked;
      for (var mi = 0; mi < mids.length; mi += 150) { var rm = await sb.from("cards").update(patch).in("id", mids.slice(mi, mi + 150)); if (rm.error) { toast(rm.error.message); break; } }
      A.cards.forEach(function (c) { if (A.mv[c.id]) c.box = A.box; });
      toast("Moved " + mids.length + " card" + (mids.length === 1 ? "" : "s") + " into " + A.box + "." + (unposted ? " Cards that were already on sale stay on sale." : ""));
      A.mv = {}; renderBoxes();
    }
    else if (a === "bulk") {
      var k = t.getAttribute("data-k"), inp = document.getElementById("bk-" + (k === "price_cents" ? "price" : k)), raw = inp.value.trim();
      if (k === "price_cents") { if (!raw || toCents(raw) <= 0 && raw.replace(/[^0-9]/g, "") === "") { toast("Type a price first."); inp.focus(); return; } bulkUpdate({ price_cents: toCents(raw) }, "Price set to " + money(toCents(raw))); }
      else if (k === "qty") { if (raw === "") { toast("Type a quantity first."); inp.focus(); return; } bulkUpdate({ qty: Math.max(0, parseInt(raw, 10) || 0) }, "Quantity set"); }
      else bulkUpdate((function () { var p = {}; p[k] = raw; return p; })(), (k === "game" ? "Game" : "Box") + (raw ? " set" : " cleared"));
    }
    else if (a === "bulkdel") {
      var ids = selIds();
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Confirm delete " + ids.length; return; }
      t.disabled = true;
      for (var i = 0; i < ids.length; i += 150) { var rd = await sb.from("cards").delete().in("id", ids.slice(i, i + 150)); if (rd.error) { toast(rd.error.message); break; } }
      toast("Deleted " + ids.length + " card" + (ids.length === 1 ? "" : "s") + "."); A.sel = {}; await loadCards(); renderInventory();
    }
    else if ((a === "adjust" || a === "rotate") && t.getAttribute("aria-disabled") === "true") { toast("Add a photo first: tap the empty photo box on this card."); }
    else if (a === "adjust") { adjustCard(id, t); }
    else if (a === "rotate") { rotateCard(id, t); }
    else if (a === "export") { exportCards(A.cards, "all"); }
    else if (a === "exportsel") { var sel = selIds(), set = {}; sel.forEach(function (x) { set[x] = 1; }); exportCards(A.cards.filter(function (c) { return set[c.id]; }), "selected"); }
    else if (a === "bulkread") {
      var targets = selIds().filter(function (sid) { var sc = A.cards.find(function (x) { return x.id === sid; }); return sc && sc.image_path; });
      if (!targets.length) { toast("None of the selected cards have a photo yet."); return; }
      document.getElementById("upmsg").scrollIntoView({ behavior: "smooth", block: "center" });
      var rr = await readNames(targets.map(function (x) { return { id: x }; }));
      if (rr.total) toast("Read " + rr.named + " of " + rr.total + " names. Check them below.");
    }
    else if (a === "bulkrotate") {
      var withPhoto = selIds().filter(function (sid) { var sc = A.cards.find(function (x) { return x.id === sid; }); return sc && sc.image_path; });
      if (!withPhoto.length) { toast("None of the selected cards have a photo yet."); return; }
      t.disabled = true; var turned = 0;
      for (var ri = 0; ri < withPhoto.length; ri++) { t.textContent = "Turning " + (ri + 1) + " of " + withPhoto.length + "…"; if (await rotateCard(withPhoto[ri], null, true)) turned++; }
      renderRows(); toast("Turned " + turned + " photo" + (turned === 1 ? "" : "s") + (turned < withPhoto.length ? "; " + (withPhoto.length - turned) + " couldn’t be turned" : "") + ".");
    }
    else if (a === "photo") { var of = document.getElementById("onefile"); of.dataset.id = id; of.value = ""; of.click(); }
    else if (a === "csv") { importCSV(document.getElementById("csv").value); }
    else if (a === "addbundle") { var nb = { id: "b" + Date.now().toString(36), name: "New Bundle", price_cents: 2000, value_cents: 2000, sort: A.bundles.length + 1 }; var r4 = await sb.from("bundles").insert(nb).select().single(); if (r4.data) A.bundles.push(r4.data); renderSettings(); }
    else if (a === "delbundle") { await sb.from("bundles").delete().eq("id", id); A.bundles = A.bundles.filter(function (b) { return b.id !== id; }); renderSettings(); }
    else if (a === "addaddon") { var na = { id: "a" + Date.now().toString(36), name: "New add-on", price_cents: 500, sort: A.addons.length + 1 }; var r5 = await sb.from("addons").insert(na).select().single(); if (r5.data) A.addons.push(r5.data); renderSettings(); }
    else if (a === "deladdon") { await sb.from("addons").delete().eq("id", id); A.addons = A.addons.filter(function (x) { return x.id !== id; }); renderSettings(); }
  });
  app.addEventListener("input", function (e) {
    var t = e.target;
    if (t.id === "iq") { A.q = t.value; A.limit = 100; renderRows(); return; }
    if (t.id === "box-q") { A.boxQ = t.value; renderMoveList(); return; }
    if (t.id === "newbox" || t.id === "box-name" || t.id === "box-note") return;
    var f = t.getAttribute("data-f");
    if (f) {
      var id = t.closest(".irow").getAttribute("data-id"), c = A.cards.find(function (x) { return x.id === id; });
      var v = f === "price_cents" ? toCents(t.value) : f === "qty" ? Math.max(0, parseInt(t.value, 10) || 0) : t.value;
      c[f] = v; later("c" + id + f, function () { var p = {}; p[f] = v; saveCard(id, p); }); return;
    }
    var sk = t.getAttribute("data-s");
    if (sk && t.type !== "checkbox") { var sv = t.getAttribute("data-num") ? parseInt(t.value, 10) || 1 : t.value; later("s" + sk, function () { var p = {}; p[sk] = sv; saveSettings(p); }); return; }
    var pk = t.getAttribute("data-pay");
    if (pk) { later("pay", function () { var pay = Object.assign({}, A.settings.pay || {}); pay[pk] = t.value.trim(); saveSettings({ pay: pay }); }); return; }
    var bk = t.getAttribute("data-b"), ak = t.getAttribute("data-a");
    if (bk || ak) {
      var tbl = bk ? "bundles" : "addons", key = bk || ak, rid = t.closest(bk ? "[data-bid]" : "[data-aid]").getAttribute(bk ? "data-bid" : "data-aid");
      var val = t.getAttribute("data-money") ? toCents(t.value) : t.type === "number" ? parseInt(t.value, 10) || 0 : t.value;
      later(tbl + rid + key, async function () { var p = {}; p[key] = val; var r = await sb.from(tbl).update(p).eq("id", rid); if (r.error) toast("Didn’t save: " + r.error.message); });
    }
  });
  app.addEventListener("change", async function (e) {
    var t = e.target;
    if (t.tagName === "SELECT" && t.getAttribute("data-f")) { var id = t.closest(".irow").getAttribute("data-id"); var p = {}; p[t.getAttribute("data-f")] = t.value; saveCard(id, p); }
    if (t.type === "checkbox" && t.getAttribute("data-s")) saveSettings({ card_payments: t.checked });
    if (t.tagName === "SELECT" && (t.getAttribute("data-b") || t.getAttribute("data-a"))) { var bk = t.getAttribute("data-b"), tbl = bk ? "bundles" : "addons", rid = t.closest(bk ? "[data-bid]" : "[data-aid]").getAttribute(bk ? "data-bid" : "data-aid"); await sb.from(tbl).update({ active: t.value === "true" }).eq("id", rid); }
    if (t.classList && t.classList.contains("mvsel")) { if (t.checked) A.mv[t.getAttribute("data-id")] = true; else delete A.mv[t.getAttribute("data-id")]; return; }
    if (t.id === "selall") { var vis = filtered(); vis.forEach(function (c) { if (t.checked) A.sel[c.id] = true; else delete A.sel[c.id]; }); renderRows(); return; }
    if (t.classList && t.classList.contains("rowsel")) { var row = t.closest(".irow"), rid2 = row.getAttribute("data-id"); if (t.checked) A.sel[rid2] = true; else delete A.sel[rid2]; row.classList.toggle("sel", t.checked); renderBulk(); return; }
    if (t.id === "bk-movebox" && t.value) {
      var dest = t.value;
      if (dest === "__new") { dest = (prompt("Name of the new box (e.g. 50 MLB #3):") || "").trim(); if (!dest) { t.value = ""; return; } await ensureBox(dest); }
      if (dest === "__none") dest = "";
      bulkUpdate({ box: dest }, dest ? "Moved to " + dest : "Taken out of their box"); return;
    }
    if ((t.id === "bk-status" || t.id === "bk-condition") && t.value) { var key = t.id.slice(3), pv = {}; pv[key] = t.value; var lab = t.options[t.selectedIndex].text; bulkUpdate(pv, (key === "status" ? "Status" : "Condition") + " set to " + lab); return; }
    if (t.id === "files") { addPhotos(t.files); }
    if (t.id === "manyfile" && t.files.length) openMany(Array.prototype.slice.call(t.files));
    if (t.id === "autoread") { try { localStorage.setItem("bb-autoread", t.checked ? "1" : "0"); } catch (e) {} }
    if (t.id === "csvfile" && t.files[0]) { var fr = new FileReader(); fr.onload = function () { importCSV(String(fr.result)); }; fr.readAsText(t.files[0]); }
    if (t.id === "onefile" && t.files[0]) { try { var path = await uploadPhoto(t.files[0]); await saveCard(t.dataset.id, { image_path: path, src_path: "", src_box: null }); await loadCards(); renderRows(); } catch (er) { toast("Photo upload failed: " + (er.message || er)); } }
  });
  app.addEventListener("dragover", function (e) { var d = e.target.closest && e.target.closest("#drop, #dropmany"); if (d) { e.preventDefault(); d.classList.add("over"); } });
  app.addEventListener("dragleave", function (e) { var d = e.target.closest && e.target.closest("#drop, #dropmany"); if (d) d.classList.remove("over"); });
  app.addEventListener("drop", function (e) {
    var d = e.target.closest && e.target.closest("#drop, #dropmany"); if (!d) return;
    e.preventDefault(); d.classList.remove("over");
    if (d.id === "dropmany") { var imgs = Array.prototype.filter.call(e.dataTransfer.files, function (x) { return /^image\//.test(x.type); }); if (imgs.length) openMany(imgs); else toast("Drop photos (JPG, PNG or WebP)."); }
    else addPhotos(e.dataTransfer.files);
  });
  app.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.id === "newbox") { e.preventDefault(); var bn = document.querySelector('[data-act="box-new"]'); if (bn) bn.click(); } });
  app.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && e.target.id && (e.target.id === "drop" || e.target.id === "dropmany")) { e.preventDefault(); e.target.click(); } });

  window.BBAdmin = { sb: sb, A: A, esc: esc, money: money, toCents: toCents, imgUrl: imgUrl, toast: toast, resize: resize, uploadBlob: uploadBlob, uploadPhoto: uploadPhoto, condOpts: condOpts, saveSettings: saveSettings, render: render };
  boot();
})();
