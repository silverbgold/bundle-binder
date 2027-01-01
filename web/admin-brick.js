/* Brick Builder — seller tools inside the dashboard: create stack sales, manage boards and claims,
   the stack dashboard with invoices, buyers and gold star VIPs, packing lists and settings. */
(function () {
  "use strict";
  var X = function () { return window.BBAdmin; };
  var K = { view: "list", sales: [], stats: {}, saleId: null, detail: [], pick: null, wiz: null, stacks: [], filter: "all", stackId: null, stack: null, sel: {}, ask: null, impRows: null, impPlan: null, impText: "", spotLog: [], bounties: [], bt: null, buyers: [], feedback: [], imports: [], sellers: [], events: [], drafts: null };
  var NAT = function (a, b) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }); };
  function esc(s) { return X().esc(s); }
  function money(c) { c = Math.round(c || 0); var n = Math.abs(c); return (c < 0 ? "-" : "") + "$" + Math.floor(n / 100).toLocaleString("en-US") + "." + String(n % 100).padStart(2, "0"); }
  function dollars(c) { return (Math.round(c || 0) / 100).toFixed(2); }
  function el(id) { return document.getElementById(id); }
  function main() { return el("main"); }
  function toast(m) { X().toast(m); }
  function owner() { return X().A.owner !== false; }
  function myStore() { return X().A.store; }
  function houseName() { var st = X().A.settings || {}; return st.house_name || st.brick_name || "Brick Room"; }

  /* ---------- Eastern time ---------- */
  function etParts(d) {
    var f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    var o = {}; f.formatToParts(d).forEach(function (p) { o[p.type] = p.value; }); if (o.hour === "24") o.hour = "00"; return o;
  }
  function isoToET(iso) { var o = etParts(new Date(iso)); return o.year + "-" + o.month + "-" + o.day + "T" + o.hour + ":" + o.minute; }
  function etToISO(local) {
    var m = String(local || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); if (!m) return null;
    var guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    for (var i = 0; i < 2; i++) { var o = etParts(new Date(guess)); var shown = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute); guess += Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - shown; }
    return new Date(guess).toISOString();
  }
  function etLabel(iso) { return new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET"; }
  function defaultTimes() {   // opens at the next full hour; closes 11:59 PM ET on day 3
    var o = etParts(new Date(Date.now() + 3600000)), open = o.year + "-" + o.month + "-" + o.day + "T" + o.hour + ":00";
    var d = new Date(Date.UTC(+o.year, +o.month - 1, +o.day + 2)), close = d.toISOString().slice(0, 10) + "T23:59";
    return { opens: open, closes: close };
  }
  function gridFor(cents) { return cents <= 50 ? 16 : cents <= 200 ? 9 : cents <= 500 ? 4 : 1; }
  function shopUrl(p) { return window.BBCrop.photo(p) || X().imgUrl(p); }   // the copy on this site when there is one
  function colsFor(n) { return n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5; }
  function stateOf(s) { var n = Date.now(); if (!s.published) return "draft"; if (s.status === "closed" || Date.parse(s.closes_at) <= n) return "closed"; if (Date.parse(s.opens_at) > n) return "upcoming"; return "open"; }
  var STATE = { draft: ["Draft", ""], upcoming: ["Scheduled", "acc"], open: ["Live", "ok"], closed: ["Closed", ""] };
  // claim styles. K is the cleanup; "split" is the old A/B/C/D style, kept for finished sales (its C was the cleanup)
  var STYLES = [["full", "Full Price only"], ["ab", "A & B"], ["abc", "A, B & C"], ["abck", "A, B, C and CLEANUP"]];
  function lettersOf(f) { return { full: ["F"], ab: ["A", "B"], abc: ["A", "B", "C"], abck: ["A", "B", "C", "K"] }[f] || ["A", "B", "C", "D"]; }
  function lname(l) { return l === "F" ? "Full" : l === "K" ? "Cleanup" : l === "L" ? "leftover" : l; }
  function lcents(s, l) { return s["price_" + (l === "F" ? "full" : l.toLowerCase()) + "_cents"]; }
  function prices(s) { return s.format === "full" ? money(s.price_full_cents) + " each" : lettersOf(s.format).map(function (l) { return lname(l) + " " + money(lcents(s, l)); }).join(" · "); }

  /* ---------- data ---------- */
  async function loadSales() {
    var sb = X().sb;
    var q = sb.from("sales").select("*").is("removed_at", null).order("opens_at", { ascending: false });
    if (!owner()) q = q.eq("seller_id", myStore().id);   // published sales are public, so a store filters to its own
    var r = await Promise.all([q, sb.rpc("brick_sales"), sb.from("sellers").select("*").order("name"), sb.from("events").select("*").order("starts_at", { ascending: false })]);
    K.sales = r[0].data || []; K.stats = {}; (r[1].data || []).forEach(function (x) { K.stats[x.id] = x; });
    K.sellers = r[2].data || []; K.events = r[3].data || [];
  }

  /* ---------- render entry ---------- */
  function render(tab, box) {
    if (!box) return;
    if (tab === "sales") { box.innerHTML = '<p class="note">Loading…</p>'; X().sb.rpc("close_due_sales").then(function () {}, function () {}); loadSales().then(function () { renderSales(); }); }
    else if (tab === "stacks") { box.innerHTML = '<p class="note">Loading…</p>'; loadStacks().then(renderStacks); }
    else if (tab === "buyers") { box.innerHTML = '<p class="note">Loading…</p>'; loadBuyers().then(renderBuyers); }
  }
  // a sale can't go live until its store has a way to be paid
  function payOf(sellerId) { return !sellerId ? X().A.settings.pay : (myStore() && myStore().id === sellerId ? myStore() : K.sellers.find(function (z) { return z.id === sellerId; }) || {}).pay; }
  function canBePaid(sellerId) {
    if (window.BBStores.hasPay(payOf(sellerId))) return true;
    var mine = owner() ? !sellerId : true, box = document.querySelector(".paybox");
    toast(mine ? "Add how buyers pay you first, then publish." : "That store hasn’t added how buyers pay it yet. Save the sale as a draft for now.");
    if (mine && box) { box.open = true; box.scrollIntoView({ block: "center" }); }
    return false;
  }
  function needPay(sellerId) { return (owner() && sellerId) || window.BBStores.hasPay(payOf(sellerId)) ? '' : window.BBStores.payBox(); }
  function paySaved() { if (K.view === "create") renderWizard(); else if (K.view === "sale") renderSale(); else renderSales(); }
  function renderSales() {
    if (K.view === "create") return renderWizard();
    if (K.view === "sale") return renderSale();
    var m = main(); if (!m) return;
    m.innerHTML = window.BBStores.payBox() + '<section class="panel bkp"><div class="row2"><h2>Stack sales</h2><button class="btn primary big" data-bk="create">+ Create stack sale</button></div>'
      + '<p class="note">Name the sale, set when claims open and close (ET), the claim style and prices and cards per board, then upload your scans. The site numbers the cards, builds the boards and opens them on time.</p>'
      + (K.sales.length ? '<div class="bktable"><table><thead><tr><th>Sale</th><th>Status</th><th>Opens</th><th>Closes</th><th>Prices</th><th class="r">Cards</th><th class="r">Claimed</th><th></th></tr></thead><tbody>'
        + K.sales.map(function (s) { var st = STATE[stateOf(s)], x = K.stats[s.id] || {}; return '<tr><td><b>' + esc(s.name) + '</b>' + (s.seller_id ? '<br><small class="note">' + esc((K.sellers.find(function (z) { return z.id === s.seller_id; }) || {}).name || "") + '</small>' : '') + '</td><td><span class="chip ' + st[1] + '">' + st[0] + '</span></td><td>' + esc(etLabel(s.opens_at)) + '</td><td>' + esc(etLabel(s.closes_at)) + '</td><td class="note">' + prices(s) + '</td><td class="r">' + (x.cards_posted || 0) + '</td><td class="r">' + (x.cards_sold || 0) + '</td>'
          + '<td class="acts1"><button class="btn sm" data-bk="open-sale" data-id="' + s.id + '">Open</button><button class="btn sm ghost" data-bk="dup" data-id="' + s.id + '">Duplicate</button>' + (!s.published || stateOf(s) === "closed" ? '<button class="btn sm ghost danger" data-bk="del-sale" data-id="' + s.id + '">Remove</button>' : '') + '</td></tr>'; }).join("") + '</tbody></table></div>' : '<p class="empty">No stack sales yet. Tap “Create stack sale” to make the first one.</p>')
      + '</section>';
  }

  /* ---------- create stack sale ---------- */
  function newWizard(from) {
    var saved = {}; try { saved = JSON.parse(localStorage.getItem("bk-sale-defaults") || "{}"); } catch (e) {}
    var src = from || saved, t = defaultTimes(), old = src.format === "split";   // an old sale's D (one card) becomes C, and its C (cleanup) becomes Cleanup
    K.wiz = {
      name: from ? from.name + " (copy)" : "", format: src.format === "split" || !src.format ? "abck" : src.format, seller_id: owner() ? (src.seller_id || "") : myStore().id, event_id: src.event_id || "",
      a: src.price_a_cents != null ? src.price_a_cents : 200, b: src.price_b_cents != null ? src.price_b_cents : 100, c: old ? src.price_d_cents : src.price_c_cents != null ? src.price_c_cents : 50, k: old ? Math.min(src.price_c_cents, cheaper(src.price_d_cents)) : src.price_k_cents != null ? src.price_k_cents : cheaper(src.price_c_cents != null ? src.price_c_cents : 50), full: src.price_full_cents != null ? src.price_full_cents : 1000,
      per: src.per_board || 9, opens: t.opens, closes: t.closes, publish: true, pairs: src.pairs != null ? src.pairs : true, files: [], items: [], busy: false, msg: "",
      layout: src.layout || "single", rows: src.rows || 3, cols: src.cols || 3, pages: []
    };
  }
  function cheaper(c) { return Math.max(1, c > 10 ? Math.round(c * .6 / 5) * 5 : Math.round(c * .6)); }   // the suggested cleanup discount
  function preset(cents) {
    var w = K.wiz; w.format = cents >= 1000 ? "full" : w.format === "full" ? "abck" : w.format;
    if (w.format === "full") w.full = cents; else { w.a = cents; w.b = Math.round(cents / 2); w.c = Math.max(5, Math.round(cents / 4 / 5) * 5); w.k = cheaper(w.c); }
    w.per = gridFor(cents);
  }
  function wizItems() {   // fronts and backs, paired in file order (scanner: file 1 front, file 2 back)
    if (K.wiz.layout === "page") { wizPages(); return; }
    var w = K.wiz, files = w.files.slice().sort(function (a, b) { return NAT(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name); }), out = [];
    if (w.pairs) for (var i = 0; i < files.length; i += 2) out.push({ front: files[i], back: files[i + 1] || null });
    else files.forEach(function (f) { out.push({ front: f, back: null }); });
    w.items = out; files.forEach(function (f) { prep(f); });
  }
  /* Phone photos are huge once opened (50 to 190 MB of memory each), and Safari reloads the page when a tab uses too much. So photos are
     opened one at a time, and only two small copies are kept: one to look at and one to upload. */
  var preps = { page: new WeakMap(), single: new WeakMap() }, prepN = 0, prepChain = Promise.resolve(), findChain = Promise.resolve(), BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
  function openPhoto(blob) {
    return new Promise(function (res, rej) { var u = URL.createObjectURL(blob), im = new Image(); im.onload = function () { res({ im: im, done: function () { im.onload = im.onerror = null; im.src = BLANK; URL.revokeObjectURL(u); } }); }; im.onerror = function () { URL.revokeObjectURL(u); rej(new Error("photo")); }; im.src = u; });
  }
  async function smaller(im, max) {
    var W = im.naturalWidth, H = im.naturalHeight, k = Math.min(1, max / Math.max(W, H)), cv = document.createElement("canvas"); cv.width = Math.round(W * k); cv.height = Math.round(H * k);
    cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
    var b = await new Promise(function (r) { cv.toBlob(r, "image/jpeg", 0.78); }), o = { blob: b, W: cv.width, H: cv.height }; cv.width = cv.height = 0; if (!b) throw new Error("photo"); return o;
  }
  function inTurn(fn) { var p = prepChain.then(fn); prepChain = p.catch(function () {}); return p; }
  function prep(file) {   // -> { id, url (small picture), big (blob to upload), W, H, ready }
    var mode = K.wiz && K.wiz.layout === "page" ? "page" : "single", x = preps[mode].get(file); if (x) return x;
    x = { id: ++prepN, url: "", ready: null }; preps[mode].set(file, x);
    x.ready = inTurn(async function () {
      if (!K.wiz || K.wiz.files.indexOf(file) < 0) { preps[mode].delete(file); return; }   // removed, or the form was closed, before its turn
      var o = null;
      try {
        o = await openPhoto(file); var big = await smaller(o.im, mode === "page" ? 2200 : 1100), small = await smaller(o.im, 900);
        x.big = big.blob; x.W = big.W; x.H = big.H; x.small = small.blob; x.url = URL.createObjectURL(small.blob);
        document.querySelectorAll('img[data-ph="' + x.id + '"]').forEach(function (i) { i.src = x.url; });
      } catch (e) { x.err = "Couldn’t open this photo."; }
      if (o) o.done();
    });
    return x;
  }
  function photoTag(file, alt, cls) { var x = prep(file); return '<img data-ph="' + x.id + '" src="' + (x.url || BLANK) + '" loading="lazy" decoding="async" alt="' + alt + '"' + (cls ? ' class="' + cls + '"' : '') + '>'; }
  // upload with a few tries; a photo that already went up isn't sent again if the seller has to press the button twice
  async function send(file) {
    var x = prep(file); if (x.path) return x.path; await x.ready; if (!x.big) throw new Error(x.err || "a photo couldn’t be opened");
    for (var n = 1; ; n++) {
      try { x.path = await X().uploadBlob(x.big); return x.path; }
      catch (e) { if (n >= 4) throw e; await new Promise(function (r) { setTimeout(r, n * 1500); }); }
    }
  }
  // what was typed, kept on this device in case the page reloads before the sale is saved. Photos have to be picked again
  var DRAFT = "bk-wiz-draft", DKEYS = ["name", "format", "a", "b", "c", "k", "full", "per", "opens", "closes", "seller_id", "event_id", "publish", "pairs", "layout", "rows", "cols"];
  function keepDraft() { var w = K.wiz, o = { at: Date.now(), n: w ? w.files.length : 0 }; if (!w) return; DKEYS.forEach(function (k) { o[k] = w[k]; }); try { localStorage.setItem(DRAFT, JSON.stringify(o)); } catch (e) {} }
  function dropDraft() { try { localStorage.removeItem(DRAFT); } catch (e) {} }
  function takeDraft() {
    var d = null; try { d = JSON.parse(localStorage.getItem(DRAFT) || "null"); } catch (e) {}
    if (!d || Date.now() - d.at > 12 * 3600000) return; DKEYS.forEach(function (k) { if (d[k] !== undefined) K.wiz[k] = d[k]; });
    if (!owner()) K.wiz.seller_id = myStore().id;
    toast("Picked up where you left off." + (d.n ? " Add your photos again." : ""));
  }
  /* binder-page photos: each photo is one board, each card on it a spot */
  function wizPages() {
    var w = K.wiz, have = {};
    w.pages.forEach(function (pg) { have[pg.key] = pg; });
    var files = w.files.slice().sort(function (a, b) { return NAT(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name); });
    var keyOf = function (f) { return (f.webkitRelativePath || f.name) + "|" + f.size + "|" + f.lastModified; }, live = {};
    files.forEach(function (f) { live[keyOf(f)] = 1; });
    var kept = w.pages.filter(function (pg) { return live[pg.key]; });   // keep the seller's order, add new photos after
    w.pages = kept.concat(files.filter(function (f) { return !have[keyOf(f)]; }).map(function (f) { return { key: keyOf(f), file: f, boxes: null, W: 0, H: 0, rows: w.rows, cols: w.cols }; }));
    w.pages.forEach(function (pg) { if (!pg.boxes && !pg.loading) findOnPage(pg); });
  }
  async function findOnPage(pg, rows, cols) {
    if (rows) { pg.rows = rows; pg.cols = cols; }
    if (pg.loading) return;   // its turn is still coming, and it will use the grid set by then
    pg.loading = true; var x = prep(pg.file); drawPages();
    await x.ready;
    findChain = findChain.then(async function () {   // the small copies, also one at a time
      var w = K.wiz; pg.loading = false; if (!w || w.pages.indexOf(pg) < 0) return;
      if (!x.small) { pg.boxes = []; pg.err = x.err; } else {
        var o = await openPhoto(x.small), k = x.W / o.im.naturalWidth; pg.W = x.W; pg.H = x.H;
        pg.boxes = window.BBCrop.pageCards(o.im, pg.rows, pg.cols).map(function (b) { return { x: b.x * k, y: b.y * k, w: Math.min(pg.W, b.w * k), h: Math.min(pg.H, b.h * k) }; }); o.done();
      }
    }).catch(function () { pg.boxes = pg.boxes || []; pg.err = "Couldn’t open this photo."; });
    await findChain; drawPages();
  }
  var drawT = 0;
  function drawPages() {   // redraws only the photos that changed, a few times a second at most: typing isn't interrupted and pictures aren't reloaded
    if (drawT) return; drawT = setTimeout(function () {
      drawT = 0; var g = el("pgrid"); if (!g || K.view !== "create" || !K.wiz || K.wiz.layout !== "page") return;
      el("pgtop").innerHTML = pagesTop();
      pageCardHTML().forEach(function (h, i) { if (h !== K.cardHTML[i] && g.children[i]) { g.children[i].outerHTML = h; K.cardHTML[i] = h; } });
    }, 200);
  }
  function gridOpts(x) { return [[2, 2], [2, 3], [3, 3], [3, 4], [4, 4], [4, 5], [5, 5]].map(function (g) { return '<option value="' + g[0] + 'x' + g[1] + '"' + (x.rows === g[0] && x.cols === g[1] ? ' selected' : '') + '>' + g[0] + ' × ' + g[1] + '</option>'; }).join(""); }
  function pagesTop() {
    var w = K.wiz, left = w.pages.filter(function (pg) { return pg.loading; }).length, total = w.pages.reduce(function (t, pg) { return t + (pg.boxes ? pg.boxes.length : 0); }, 0);
    return '<div class="row2"><b>' + w.pages.length + ' photo' + (w.pages.length === 1 ? '' : 's') + ' → ' + w.pages.length + ' board' + (w.pages.length === 1 ? '' : 's') + ', ' + total + ' cards</b><span class="note">Each photo is a board. Check the boxes sit on the cards; numbers follow this order.</span></div>'
      + (left ? '<p class="note" id="pgleft" role="status">Getting photos ready: ' + (w.pages.length - left) + ' of ' + w.pages.length + '. Keep this page open.</p>' : '');
  }
  function pageCardHTML() {   // one string per photo
    var n = 0; return K.wiz.pages.map(function (pg, i) {
        var boxes = pg.boxes || [], start = n; n += boxes.length;
        return '<div class="pgcard"><div class="bpvh">Board ' + (i + 1) + (boxes.length ? ' · cards ' + (start + 1) + '–' + (start + boxes.length) : '') + '</div>'
          + '<div class="pgimg">' + photoTag(pg.file, 'Board ' + (i + 1) + ' photo') + (pg.W ? boxes.map(function (b, k) { return '<span class="pgbox" style="left:' + (b.x / pg.W * 100) + '%;top:' + (b.y / pg.H * 100) + '%;width:' + (b.w / pg.W * 100) + '%;height:' + (b.h / pg.H * 100) + '%"><i>' + (start + k + 1) + '</i></span>'; }).join("") : '') + (pg.loading || !pg.boxes ? '<span class="pgwait">Finding cards…</span>' : '') + '</div>'
          + (pg.err ? '<p class="warn">' + esc(pg.err) + '</p>' : '')
          + '<div class="pbtns"><label class="note">Grid <select data-pg="grid" data-i="' + i + '">' + gridOpts(pg) + '</select></label>'
          + (window.BBSplit ? '<button class="btn sm" data-bk="pg-adjust" data-i="' + i + '">Adjust boxes</button>' : '')
          + '<button class="btn sm" data-bk="pg-mv" data-i="' + i + '" data-d="-1" aria-label="Move earlier">‹</button><button class="btn sm" data-bk="pg-mv" data-i="' + i + '" data-d="1" aria-label="Move later">›</button><button class="btn sm danger" data-bk="pg-rm" data-i="' + i + '" aria-label="Remove">✕</button></div></div>';
    });
  }
  function pagesHTML() {
    K.cardHTML = pageCardHTML(); return '<div id="pgtop">' + pagesTop() + '</div><div class="pgrid" id="pgrid">' + K.cardHTML.join("") + '</div><div id="bk-split"></div>';
  }
  function adjustPage(i) {
    var w = K.wiz, pg = w.pages[i], host = el("bk-split"); if (!pg || !host) return;
    var big = prep(pg.file).big; if (!big) return;
    window.BBSplit.open(new File([big], "page.jpg", { type: "image/jpeg" }), host, async function (files, meta) {
      if (!meta || !meta.boxes || !meta.boxes.length) return;
      var f = Math.min(1, 2400 / Math.max(pg.W, pg.H));
      pg.boxes = meta.boxes.map(function (b) {   // straight box around each (possibly tilted) card
        var c = Math.abs(Math.cos(b.a || 0)), s2 = Math.abs(Math.sin(b.a || 0)), bw = b.w * c + b.h * s2, bh = b.w * s2 + b.h * c;
        return { x: Math.max(0, (b.cx - bw / 2) / f), y: Math.max(0, (b.cy - bh / 2) / f), w: Math.min(pg.W, bw / f), h: Math.min(pg.H, bh / f) };
      });
      renderWizard();
    });
    host.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function renderWizard() {
    var w = K.wiz, m = main(); if (!m) return;
    var pc = function (k, label) { return '<label class="field">' + label + '<input data-wz="' + k + '" inputmode="decimal" value="' + dollars(w[k]) + '"></label>'; };
    m.innerHTML = needPay(w.seller_id) + '<section class="panel bkp"><div class="row2"><button class="btn ghost sm" data-bk="list">← Stack sales</button><h2>Create stack sale</h2></div>'
      + '<div class="wzgrid"><label class="field wide">Sale name<input data-wz="name" value="' + esc(w.name) + '" placeholder="e.g. $2 box · Friday drop" maxlength="80"></label>'
      + '<div class="wide presets"><span class="note">Quick set:</span>' + [[50, "50¢ box"], [100, "$1 box"], [200, "$2 box"], [500, "$5 box"], [1000, "$10+ singles"]].map(function (p) { return '<button class="btn sm" data-bk="preset" data-c="' + p[0] + '">' + p[1] + '</button>'; }).join("") + '</div>'
      + '<label class="field">Claim style<select data-wz="format">' + STYLES.map(function (o) { return '<option value="' + o[0] + '"' + (w.format === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join("") + '</select></label>'
      + (w.format === "full" ? pc("full", "Price per card") : lettersOf(w.format).map(function (l) { return pc(l.toLowerCase(), l === "K" ? "Cleanup price (each)" : l + " price"); }).join(""))
      + (w.layout === "page" ? '' : '<label class="field">Cards per board<select data-wz="per">' + [1, 4, 9, 16, 25].map(function (n) { return '<option value="' + n + '"' + (w.per === n ? ' selected' : '') + '>' + n + (n === 1 ? ' (one per board)' : ' (' + colsFor(n) + '×' + colsFor(n) + ')') + '</option>'; }).join("") + '</select></label>')
      + '<label class="field">Claims open (ET)<input type="datetime-local" data-wz="opens" value="' + esc(w.opens) + '"></label><label class="field">Claims close (ET)<input type="datetime-local" data-wz="closes" value="' + esc(w.closes) + '"></label>'
      + (owner() && K.sellers.length ? '<label class="field">Store<select data-wz="seller_id"><option value="">' + esc(houseName()) + ' (house store)</option>' + K.sellers.map(function (s) { return '<option value="' + s.id + '"' + (w.seller_id === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join("") + '</select></label>' : '')
      + (K.events.length ? '<label class="field">Event<select data-wz="event_id"><option value="">No event</option>' + K.events.map(function (s) { return '<option value="' + s.id + '"' + (w.event_id === s.id ? ' selected' : '') + '>' + esc(s.name) + (s.tag ? ' ' + esc(s.tag) : '') + '</option>'; }).join("") + '</select></label>' : '')
      + '</div>'
      + '<h3>Card photos</h3><div class="seg wide" role="group" aria-label="Photo type"><button data-bk="layout" data-v="single" aria-pressed="' + (w.layout !== "page") + '">One card per photo</button><button data-bk="layout" data-v="page" aria-pressed="' + (w.layout === "page") + '">Binder pages (each photo is a board)</button></div>'
      + (w.layout === "page" ? '<label class="field" style="max-width:320px">Grid for every photo (rows × columns)<select data-pg="grid-all">' + gridOpts(w) + '</select></label>' : '')
      + '<div class="drops"><div class="drop" id="bk-drop" tabindex="0" role="button"><b>Upload a folder or many scans</b><br><span class="note">Drop files here, or choose:</span><span class="dropbtns"><button class="btn sm" data-bk="pick-folder">Choose folder</button><button class="btn sm" data-bk="pick-files">Choose files</button></span></div></div>'
      + '<input type="file" id="bk-folder" webkitdirectory directory multiple hidden><input type="file" id="bk-files" accept="image/*" multiple hidden>'
      + (w.layout === "page" ? '<p class="note">Photograph each binder page or gridded board straight on. Every card on it becomes a spot buyers tap; the photo is the board. If one page is different, change just that one under its photo.</p>'
        + '<div id="pgs">' + (w.pages.length ? pagesHTML() : '<p class="note">No photos yet.</p>') + '</div>'
        : '<label class="autoread"><input type="checkbox" data-wz="pairs"' + (w.pairs ? ' checked' : '') + '> Front and back scans (file 1 front, file 2 back, and so on)</label>'
        + (w.items.length ? itemsHTML() : '<p class="note">No scans yet.</p>'))
      + '<div class="wzfoot"><label class="autoread"><input type="checkbox" data-wz="publish"' + (w.publish ? ' checked' : '') + '> Publish: show it in Upcoming now and open claims at the open time</label>'
      + '<p class="note" id="wz-msg" role="status">' + esc(w.msg) + '</p><div class="acts"><button class="btn ghost" data-bk="list">Cancel</button><button class="btn primary big" data-bk="save-sale"' + (w.busy ? ' disabled' : '') + '>' + (w.busy ? 'Working…' : w.publish ? 'Create and publish' : 'Save as draft') + '</button></div></div></section>';
  }
  function itemsHTML() {
    var w = K.wiz, per = w.per, boards = Math.ceil(w.items.length / per);
    var h = '<div class="row2"><b>' + w.items.length + ' card' + (w.items.length === 1 ? '' : 's') + (w.pairs ? ' (' + w.files.length + ' files, front + back)' : '') + ' on ' + boards + ' board' + (boards === 1 ? '' : 's') + '</b><span class="note">Drag to reorder. Numbers follow this order.</span></div>'
      + (w.pairs && w.files.length % 2 ? '<p class="warn">An odd number of files: the last card has no back. Check the pairs below.</p>' : '')
      + '<div class="pairs">' + w.items.map(function (it, i) {
        return '<div class="pair" draggable="true" data-i="' + i + '"><span class="pnum">' + (i + 1) + '</span>' + photoTag(it.front, 'Front of card ' + (i + 1)) + (w.pairs ? (it.back ? photoTag(it.back, 'Back', 'pback') : '<span class="pback none">no back</span>') : '')
          + '<span class="pbtns">' + (w.pairs ? '<button class="btn sm" data-bk="swap" data-i="' + i + '" title="Swap front and back">⇄</button>' : '') + '<button class="btn sm" data-bk="mv" data-i="' + i + '" data-d="-1" aria-label="Move earlier">‹</button><button class="btn sm" data-bk="mv" data-i="' + i + '" data-d="1" aria-label="Move later">›</button><button class="btn sm danger" data-bk="rm" data-i="' + i + '" aria-label="Remove">✕</button></span></div>';
      }).join("") + '</div>';
    h += '<h3>Boards preview</h3><div class="bprev">';
    for (var b = 0; b < boards; b++) {
      var cs = w.items.slice(b * per, b * per + per);
      h += '<div class="bpv"><div class="bpvh">Board ' + (b + 1) + '</div><div class="bpvg" style="--c:' + colsFor(per) + '">' + cs.map(function (it, k) { return '<span>' + photoTag(it.front, '') + '<i>' + (b * per + k + 1) + '</i></span>'; }).join("") + '</div></div>';
    }
    return h + '</div>';
  }
  async function saveSale() {
    var w = K.wiz, sb = X().sb;
    if (!w.name.trim()) { toast("Name the sale."); return; }
    var opens = etToISO(w.opens), closes = etToISO(w.closes);
    if (!opens || !closes || Date.parse(closes) <= Date.parse(opens)) { toast("Check the open and close times: close must be after open."); return; }
    if (w.publish && !canBePaid((owner() ? w.seller_id : myStore().id) || null)) return;
    if (w.layout === "page") return savePageSale(opens, closes);
    if (!w.items.length) { toast("Add your card scans first."); return; }
    w.busy = true; w.msg = "Uploading photos…"; renderWizard();
    try {
      // upload scans, three at a time
      var paths = new Array(w.items.length), next = 0, done = 0, total = w.items.length;
      async function worker() {
        while (next < total) {
          var k = next++, it = w.items[k];
          paths[k] = { front: await send(it.front), back: it.back ? await send(it.back) : "" };
          done++; var mm = el("wz-msg"); if (mm) mm.textContent = "Uploading scans: " + done + " of " + total + "…";
        }
      }
      await Promise.all([worker(), worker(), worker()]);
      var row = { name: w.name.trim(), format: w.format, price_a_cents: w.a, price_b_cents: w.b, price_c_cents: w.c, price_k_cents: w.k, price_full_cents: w.full, per_board: w.per, opens_at: opens, closes_at: closes, published: false, seller_id: (owner() ? w.seller_id : myStore().id) || null, event_id: w.event_id || null };
      var rs = await sb.from("sales").insert(row).select().single(); if (rs.error) throw rs.error;
      var sale = rs.data, nb = Math.ceil(w.items.length / w.per), brows = [];
      for (var b = 1; b <= nb; b++) brows.push({ sale_id: sale.id, num: b });
      var rb = await sb.from("boards").insert(brows).select(); if (rb.error) throw rb.error;
      var boardId = {}; (rb.data || []).forEach(function (x) { boardId[x.num] = x.id; });
      var cards = w.items.map(function (it, k) { return { sale_id: sale.id, board_id: boardId[Math.floor(k / w.per) + 1], spot: (k % w.per) + 1, num: k + 1, front_path: paths[k].front, back_path: paths[k].back }; });
      for (var i = 0; i < cards.length; i += 200) { var rc = await sb.from("sale_cards").insert(cards.slice(i, i + 200)); if (rc.error) throw rc.error; }
      if (w.publish) await sb.from("sales").update({ published: true }).eq("id", sale.id);
      try { localStorage.setItem("bk-sale-defaults", JSON.stringify({ format: w.format, price_a_cents: w.a, price_b_cents: w.b, price_c_cents: w.c, price_k_cents: w.k, price_full_cents: w.full, per_board: w.per, seller_id: w.seller_id, pairs: w.pairs, layout: "single" })); } catch (e) {}
      toast((w.publish ? "Published " : "Saved ") + sale.name + ": " + cards.length + " card" + (cards.length === 1 ? "" : "s") + " on " + nb + " board" + (nb === 1 ? "" : "s") + ".");
      dropDraft(); K.view = "sale"; K.saleId = sale.id; K.wiz = null; await loadSales(); await loadSaleDetail(); renderSale();
    } catch (e) { w.busy = false; w.msg = "Couldn’t save: " + (e.message || e) + ". Press the button to try again; photos already uploaded won’t be sent twice."; renderWizard(); }
  }

  async function savePageSale(opens, closes) {
    var w = K.wiz, sb = X().sb, pages = w.pages.filter(function (pg) { return pg.boxes && pg.boxes.length; });
    if (w.pages.some(function (pg) { return pg.loading; })) { toast("Still getting your photos ready. Try again in a moment."); return; }
    if (!pages.length) { toast(w.pages.length ? "Still finding the cards: try again in a moment." : "Add your binder page photos first."); return; }
    w.busy = true; w.msg = "Uploading photos…"; renderWizard();
    try {
      var paths = new Array(pages.length), next = 0, done = 0;
      async function worker() {
        while (next < pages.length) { var k = next++; paths[k] = await send(pages[k].file); done++; var mm = el("wz-msg"); if (mm) mm.textContent = "Uploading photos: " + done + " of " + pages.length + "…"; }
      }
      await Promise.all([worker(), worker(), worker()]);
      var per = Math.max.apply(null, pages.map(function (pg) { return pg.boxes.length; }));
      var row = { name: w.name.trim(), format: w.format, price_a_cents: w.a, price_b_cents: w.b, price_c_cents: w.c, price_k_cents: w.k, price_full_cents: w.full, per_board: per, opens_at: opens, closes_at: closes, published: false, seller_id: (owner() ? w.seller_id : myStore().id) || null, event_id: w.event_id || null };
      var rs = await sb.from("sales").insert(row).select().single(); if (rs.error) throw rs.error;
      var sale = rs.data, rb = await sb.from("boards").insert(pages.map(function (_, b) { return { sale_id: sale.id, num: b + 1 }; })).select(); if (rb.error) throw rb.error;
      var boardId = {}; (rb.data || []).forEach(function (x) { boardId[x.num] = x.id; });
      var cards = [], num = 0;
      pages.forEach(function (pg, b) { pg.boxes.forEach(function (bx, k) { num++; cards.push({ sale_id: sale.id, board_id: boardId[b + 1], spot: k + 1, num: num, front_path: window.BBCrop.make(paths[b], bx, pg.W, pg.H), back_path: "" }); }); });
      for (var i = 0; i < cards.length; i += 200) { var rc = await sb.from("sale_cards").insert(cards.slice(i, i + 200)); if (rc.error) throw rc.error; }
      if (w.publish) await sb.from("sales").update({ published: true }).eq("id", sale.id);
      try { localStorage.setItem("bk-sale-defaults", JSON.stringify({ format: w.format, price_a_cents: w.a, price_b_cents: w.b, price_c_cents: w.c, price_k_cents: w.k, price_full_cents: w.full, per_board: w.per, seller_id: w.seller_id, pairs: w.pairs, layout: "page", rows: w.rows, cols: w.cols })); } catch (e) {}
      toast((w.publish ? "Published " : "Saved ") + sale.name + ": " + cards.length + " cards on " + pages.length + " board" + (pages.length === 1 ? "" : "s") + ".");
      dropDraft(); K.view = "sale"; K.saleId = sale.id; K.wiz = null; await loadSales(); await loadSaleDetail(); renderSale();
    } catch (e) { w.busy = false; w.msg = "Couldn’t save: " + (e.message || e) + ". Press the button to try again; photos already uploaded won’t be sent twice."; renderWizard(); }
  }

  /* ---------- one sale ---------- */
  async function loadSaleDetail() {
    var r = await Promise.all([X().sb.rpc("admin_sale_detail", { p_sale: K.saleId }), X().sb.rpc("admin_bounties", { p_sale: K.saleId })]);
    K.detail = r[0].data || []; K.bounties = r[1].data || []; if (!K.bt || K.bt.sale !== K.saleId) K.bt = { sale: K.saleId, how: "random", n: 1, kind: "credit", amt: "5.00", prize: "", shown: null, cards: {} };
    if (!K.ci || K.ci.sale !== K.saleId) K.ci = { sale: K.saleId, text: "", files: [], plan: null, open: false };
  }
  function bountyFor(card) { return K.bounties.find(function (b) { return b.card_id === card; }); }
  function bountyPicked() { return Object.keys(K.bt.cards).filter(function (k) { return K.bt.cards[k]; }); }
  function bountyHTML(s) {
    var t = K.bt, st = stateOf(s), l = K.bounties, seg = function (k, opts) { return '<div class="toolbar" role="group" style="margin:0">' + opts.map(function (o) { return '<button class="btn sm' + (t[k] === o[0] ? ' primary' : '') + '" data-bk="bt-set" data-k="' + k + '" data-v="' + o[0] + '" aria-pressed="' + (t[k] === o[0]) + '">' + o[1] + '</button>'; }).join("") + '</div>'; };
    var n = bountyPicked().length;
    if (st === "closed" && !l.length) return '';
    return '<section class="panel bkp" id="bounties"><div class="row2"><h3>★ Bounty cards' + (l.length ? ' (' + l.length + ')' : '') + '</h3></div><p class="note">Put a prize on a card. Whoever claims it at full price wins the prize about 30 seconds later, once they can’t cancel; otherwise it goes to whoever wins the card when the sale closes. They get an alert.</p>'
      + (l.length ? '<div class="bktable"><table><thead><tr><th>Card</th><th>Prize</th><th>Buyers see it</th><th>Winner</th><th></th></tr></thead><tbody>' + l.map(function (b) {
        return '<tr data-bounty="' + b.id + '"><td><b>#' + b.num + '</b> <small class="note">board ' + b.post + '</small></td><td>' + esc(b.prize) + (b.credit_cents ? '<br><small class="note">' + money(b.credit_cents) + ' off their next invoice' + (b.winner ? b.left_cents <= 0 ? ' · used' : ' · ' + money(b.left_cents) + ' left' : '') + '</small>' : '') + '</td><td>' + (b.shown ? 'Yes' : 'Surprise') + '</td><td>' + (b.winner ? '<b>' + esc(b.winner) + '</b><br><small class="note">' + (b.won_by === "full" ? 'Claimed at full price' : 'Won at the close') + '</small>' : st === "closed" ? 'Nobody' : '—') + '</td><td>'
          + (b.winner ? (b.credit_cents ? '<span class="chip ok">Automatic</span>' : '<label class="autoread"><input type="checkbox" class="btgiven" data-id="' + b.id + '"' + (b.given_at ? ' checked' : '') + '> Prize sent</label>') : st === "open" && b.shown ? '' : st === "closed" ? '' : '<button class="btn sm ghost" data-bk="bt-remove" data-id="' + b.id + '">Remove</button>') + '</td></tr>'; }).join("") + '</tbody></table></div>' : '')
      + (st === "closed" ? '' : '<div class="btform"><h4>Add bounties</h4><b>Which cards?</b>' + seg("how", [["random", "Pick at random"], ["hand", "I’ll tap the cards"]])
        + (t.how === "random" ? '<label class="field" style="max-width:180px">How many<input type="number" min="1" max="500" data-bt="n" value="' + esc(t.n) + '"></label>' : '<p class="note">Tap cards on the boards below. <b>' + n + ' picked</b></p>')
        + '<b>What’s the prize?</b>' + seg("kind", [["credit", "Stack credit"], ["other", "Something else"]])
        + (t.kind === "credit" ? '<label class="field" style="max-width:180px">Credit ($)<input data-bt="amt" inputmode="decimal" value="' + esc(t.amt) + '"></label><p class="note">Comes off the winner’s next invoice by itself. If the invoice is smaller, the rest waits for the one after.</p>'
          : '<label class="field">Prize<input data-bt="prize" maxlength="80" value="' + esc(t.prize) + '" placeholder="Mystery pack, graded card…"></label><p class="note">You send this one yourself. It’s on your packing list until you tick “Prize sent”.</p>')
        + '<b>Can buyers see which cards have a bounty?</b>' + seg("shown", [["yes", "Yes, show a ★ and the prize"], ["no", "No, keep it a surprise"]])
        + (st === "open" && t.shown === "yes" ? '<p class="note">The sale is open, so buyers see it right away and you can’t change or remove it until the sale closes.</p>' : '')
        + '<div class="acts1"><button class="btn primary" data-bk="bt-add">' + (t.how === "random" ? 'Pick ' + (parseInt(t.n, 10) || 0) + ' at random' : 'Add to ' + n + ' card' + (n === 1 ? '' : 's')) + '</button></div></div>') + '</section>';
  }
  async function addBounties() {
    var t = K.bt, cents = X().toCents(t.amt), n = parseInt(t.n, 10), ids = bountyPicked();
    if (t.how === "hand" && !ids.length) { toast("Tap at least one card first."); return; } if (t.how === "random" && !(n > 0)) { toast("How many cards?"); return; }
    if (t.kind === "credit" ? !(cents > 0) : !t.prize.trim()) { toast(t.kind === "credit" ? "Enter the credit in dollars." : "What’s the prize?"); return; }
    if (!t.shown) { toast("Choose whether buyers can see it."); return; }
    var r = await X().sb.rpc("admin_set_bounties", { p_sale: K.saleId, p_cards: t.how === "hand" ? ids : null, p_random: t.how === "random" ? n : null, p_prize: t.kind === "credit" ? "" : t.prize.trim(), p_credit_cents: t.kind === "credit" ? cents : 0, p_shown: t.shown === "yes" });
    if (r.error) { var e = r.error.message, m = /not_enough_cards:(\d+)/.exec(e); toast(m ? "Only " + m[1] + " unclaimed card" + (m[1] === "1" ? " is" : "s are") + " left to pick from." : /already_taken/.test(e) ? "One of those cards is already taken at full price." : /buyers_saw_it/.test(e) ? "Buyers can already see a bounty on one of those cards, so it can’t change now." : /closed/.test(e) ? "This sale has closed." : e); return; }
    toast("Bounty on card" + (r.data.length === 1 ? " " : "s ") + r.data.map(function (x) { return "#" + x; }).join(", ") + "."); t.cards = {}; await loadSaleDetail(); renderSale();
  }
  /* ---------- card details (the i buyers tap) ---------- */
  var INFO = [["player", "Player"], ["year", "Year"], ["set", "Set"], ["number", "Card number"], ["parallel", "Parallel"]];
  function infoKind(h) {   // column names as people and scanning apps write them
    h = h.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (/back/.test(h)) return "back";
    if (/^(board|boardnum|boardnumber|boardno|post|page)$/.test(h)) return "board";
    if (/^(position|cardposition|pos|spot|slot|cardspot)$/.test(h)) return "spot";
    if (/^(player|playername|name|subject|athlete|character)$/.test(h)) return "player";
    if (/^(year|season|releaseyear)$/.test(h)) return "year";
    if (/^(set|setname|product|series|cardset)$/.test(h)) return "set";
    if (/^(cardnumber|number|cardno|cardnum|num|no)$/.test(h)) return "number";
    if (/^(parallel|variation|variant|color|parallelname|foil)$/.test(h)) return "parallel";
    return null;
  }
  function infoCheck() {   // reads the table and matches each row to a card; nothing is saved
    var c = K.ci, rows = splitRows(c.text || ""), kinds = (rows[0] || []).map(infoKind), bad = [], out = [], seen = {}, used = {}, photos = {};
    c.files.forEach(function (f) { photos[f.name.toLowerCase()] = f; photos[f.name.toLowerCase().replace(/\.[a-z0-9]+$/, "")] = f; });
    if (!rows.length) return { error: "Choose a CSV file or paste your rows first." };
    if (kinds.indexOf("board") < 0 || kinds.indexOf("spot") < 0) return { error: "The first row has to name the columns, and two of them have to be “board” and “position”. Tap “Get a blank CSV” for one that’s ready to fill in." };
    if (rows.length < 2) return { error: "There are column names but no rows under them." };
    rows.slice(1).forEach(function (row, n) {
      var g = function (k) { var i = kinds.indexOf(k); return i < 0 ? "" : (row[i] || "").trim(); }, b = parseInt(g("board").replace(/^\D+/, ""), 10), p = parseInt(g("spot").replace(/^\D+/, ""), 10), at = "Row " + (n + 2) + ": ";
      var card = K.detail.find(function (x) { return x.post === b && x.spot === p; }), o = { board: b, spot: p }, any = false;
      INFO.forEach(function (f) { o[f[0]] = g(f[0]); if (o[f[0]]) any = true; if (o[f[0]].length > 120) bad.push(at + f[1].toLowerCase() + " is longer than 120 letters."); });
      var bk = g("back"); if (!any && !bk) return;   // a blank row in the template
      if (!card) { bad.push(at + (g("board") && g("spot") ? "there’s no board " + g("board") + ", position " + g("spot") + " in this sale." : "the board or position is missing.")); return; }
      if (seen[card.card_id]) { bad.push(at + "board " + b + ", position " + p + " is listed twice."); return; } seen[card.card_id] = 1;
      if (bk) { if (/^https:\/\/\S+$/i.test(bk)) o.back = bk; else if (/^http:/i.test(bk)) bad.push(at + "the back photo link has to start with https://."); else { var f = photos[bk.toLowerCase().replace(/^.*[\\/]/, "")]; if (f) { o.file = f; used[f.name] = 1; } else o.missing = bk; } }
      o.num = card.num; o.had = !!card.info; out.push(o);
    });
    if (bad.length) return { error: "Fix these first, then check again. " + bad.slice(0, 8).join(" ") + (bad.length > 8 ? " And " + (bad.length - 8) + " more." : "") };
    if (!out.length) return { error: "None of the rows have any details filled in." };
    return { rows: out, ignored: rows[0].filter(function (h, i) { return h && (!kinds[i] || kinds.indexOf(kinds[i]) !== i); }), extra: c.files.filter(function (f) { return !used[f.name]; }).length };
  }
  function infoPlanHTML() {
    var p = K.ci.plan; if (!p) return ''; if (p.error) return '<p class="err">' + esc(p.error) + '</p>';
    var n = p.rows.length, miss = p.rows.filter(function (r) { return r.missing; }).length, had = p.rows.filter(function (r) { return r.had; }).length;
    return '<div class="askbox"><b>' + n + ' card' + (n === 1 ? '' : 's') + ' matched</b><p class="note">Nothing has changed yet. ' + (had ? had + ' already ' + (had === 1 ? 'has' : 'have') + ' details, which will be replaced. ' : '') + (miss ? miss + ' back photo' + (miss === 1 ? ' isn’t' : 's aren’t') + ' among the files you chose and will be left out. ' : '') + (p.extra ? p.extra + ' chosen photo' + (p.extra === 1 ? ' isn’t' : 's aren’t') + ' named in the CSV. ' : '') + (p.ignored.length ? 'Columns not used: ' + esc(p.ignored.join(", ")) + '.' : '') + '</p>'
      + '<div class="bktable" style="max-height:320px;overflow:auto"><table><thead><tr><th>Card</th>' + INFO.map(function (f) { return '<th>' + f[1] + '</th>'; }).join("") + '<th>Back photo</th></tr></thead><tbody>' + p.rows.map(function (r) { return '<tr><td><b>#' + r.num + '</b> <small class="note">board ' + r.board + ', position ' + r.spot + '</small></td>' + INFO.map(function (f) { return '<td>' + esc(r[f[0]] || "—") + '</td>'; }).join("") + '<td>' + (r.file ? esc(r.file.name) : r.back ? 'Link' : r.missing ? '<span class="chip bad">Missing</span> ' + esc(r.missing) : '—') + '</td></tr>'; }).join("") + '</tbody></table></div>'
      + '<div class="acts1"><button class="btn primary" data-bk="ci-save">Save details on ' + n + ' card' + (n === 1 ? '' : 's') + '</button><button class="btn ghost" data-bk="ci-cancel">Cancel</button></div></div>';
  }
  function infoHTML(s) {
    var have = K.detail.filter(function (c) { return c.info; }).length, c = K.ci;
    return '<section class="panel bkp" id="cardinfo"><div class="row2"><h3>Card details</h3><span class="note">' + have + ' of ' + K.detail.length + ' cards have them</span></div><p class="note">Buyers tap a small <b>i</b> on the card to read the player, year, set, card number and parallel, and see the back. Cards without details don’t show one.'
      + (s.published ? '' : ' Check them here before you publish.') + ' To fix one card, tap it on the boards below.</p>'
      + '<details' + (c.open ? ' open' : '') + ' id="ci-box"><summary>Add details from a CSV</summary><div class="fields1" style="margin-top:10px"><p class="note">One row per card. The first row names the columns: <b>board</b>, <b>position</b> (1 is the top left card, then left to right), <b>player</b>, <b>year</b>, <b>set</b>, <b>card number</b>, <b>parallel</b>, <b>back</b>. The back is a photo’s file name or an https link, and it’s optional.</p>'
      + '<textarea id="ci-text" rows="5" style="width:100%" aria-label="Card details to add" placeholder="board,position,player,year,set,card number,parallel,back&#10;1,1,Mike Trout,2021,Topps Chrome,27,Gold,scan002.jpg">' + esc(c.text) + '</textarea>'
      + '<div class="acts1"><button class="btn sm ghost" data-bk="ci-blank">Get a blank CSV</button><label class="btn sm ghost">Choose a CSV file<input type="file" id="ci-csv" accept=".csv,.txt,.tsv,text/csv,text/plain" hidden></label><label class="btn sm ghost">Choose back photos' + (c.files.length ? ' (' + c.files.length + ')' : '') + '<input type="file" id="ci-backs" accept="image/*" multiple hidden></label><button class="btn primary" data-bk="ci-check">Check rows</button></div></div><div id="ci-plan">' + infoPlanHTML() + '</div></details></section>';
  }
  function drawPlan() { var b = el("ci-plan"); if (b) b.innerHTML = infoPlanHTML(); }
  function blankCSV() {
    var q = function (v) { return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }, lines = ["board,position,player,year,set,card number,parallel,back"].concat(K.detail.slice().sort(function (a, b) { return a.post - b.post || a.spot - b.spot; }).map(function (c) { var i = c.info || {}; return [c.post, c.spot].concat(INFO.map(function (f) { return q(i[f[0]] || ""); }), "").join(","); }));
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv" })); a.download = "card-details.csv"; document.body.appendChild(a); a.click(); a.remove();
  }
  async function sendBack(file) {   // one at a time, made smaller first, like the sale photos
    if (file._path) return file._path;
    var blob = await inTurn(async function () { var o; try { o = await openPhoto(file); } catch (e) { throw new Error(file.name + " couldn’t be opened"); } try { return (await smaller(o.im, 1100)).blob; } finally { o.done(); } });
    for (var n = 1; ; n++) { try { return (file._path = await X().uploadBlob(blob)); } catch (e) { if (n >= 4) throw e; await new Promise(function (r) { setTimeout(r, n * 1500); }); } }
  }
  function infoErr(m) { var x = /(no_card|too_long|bad_back):(\S+) (\S+)/.exec(m); return x ? "Board " + x[2] + ", position " + x[3] + ": " + ({ no_card: "there’s no such card.", too_long: "a detail is too long.", bad_back: "the back photo link doesn’t work." })[x[1]] : m; }
  async function saveInfo(btn) {
    var c = K.ci, rows = c.plan.rows, sale = K.saleId, done = 0, withFile = rows.filter(function (r) { return r.file; });
    try {
      for (var i = 0; i < withFile.length; i++) { btn.textContent = "Uploading back photo " + (i + 1) + " of " + withFile.length + "…"; withFile[i].back = await sendBack(withFile[i].file); }
      btn.textContent = "Saving…";
      var r = await X().sb.rpc("admin_set_card_info", { p_sale: sale, p_rows: rows.map(function (x) { var o = { board: x.board, spot: x.spot, back: x.back || "" }; INFO.forEach(function (f) { o[f[0]] = x[f[0]]; }); return o; }) });
      if (r.error) throw new Error(infoErr(r.error.message)); done = r.data;
    } catch (e) { toast("Couldn’t save: " + (e.message || e) + " Press the button to try again."); btn.disabled = false; btn.textContent = "Try again"; return; }
    K.ci = { sale: sale, text: "", files: [], plan: null, open: false }; toast("Details saved on " + done + " card" + (done === 1 ? "" : "s") + "."); await loadSaleDetail(); if (K.view === "sale" && K.saleId === sale) renderSale();
  }
  function saleRow() { return K.sales.find(function (s) { return s.id === K.saleId; }); }
  function renderSale() {
    var s = saleRow(), m = main(); if (!s || !m) return;
    var st = stateOf(s), per = s.per_board, boards = {};
    K.detail.forEach(function (c) { (boards[c.post] = boards[c.post] || []).push(c); });
    var claimed = K.detail.filter(function (c) { return c.claims.some(function (k) { return k.leading; }) || c.status === "won"; }).length;
    m.innerHTML = (s.published ? '' : needPay(s.seller_id)) + '<section class="panel bkp"><div class="row2"><button class="btn ghost sm" data-bk="list">← Stack sales</button><span class="chip ' + STATE[st][1] + '">' + STATE[st][0] + '</span></div>'
      + '<div class="row2"><div><h2>' + esc(s.name) + '</h2><p class="note">' + prices(s) + ' · ' + K.detail.length + ' cards · ' + Object.keys(boards).length + ' board' + (Object.keys(boards).length === 1 ? '' : 's') + ' of ' + per + ' · ' + claimed + ' claimed</p><p class="note">Opens ' + esc(etLabel(s.opens_at)) + ' · closes ' + esc(etLabel(s.closes_at)) + '</p></div>'
      + '<div class="acts1">' + (s.published ? (st !== "closed" ? '<button class="btn sm" data-bk="unpublish">Unpublish</button>' : '') : '<button class="btn sm primary" data-bk="publish">Publish</button>')
      + '<button class="btn sm" data-bk="edit-sale">Edit</button><button class="btn sm" data-bk="boardimgs">Download board images</button>' + (st === "open" ? '<button class="btn sm danger" data-bk="close-now">Close now</button>' : '') + (!s.published || st === "closed" ? '<button class="btn sm danger" data-bk="del-sale" data-id="' + s.id + '">Remove</button>' : '') + '</div></div>'
      + '<div id="saleedit"></div></section>'
      + bountyHTML(s) + infoHTML(s) + '<div class="salemgr"><section class="panel bkp"><h3>Boards</h3>' + Object.keys(boards).sort(function (a, b) { return a - b; }).map(function (bn) {
        return '<div class="mboard"><div class="bpvh">Board ' + bn + '</div><div class="bpvg" style="--c:' + colsFor(per) + '">' + boards[bn].map(function (c) {
          var lead = c.claims.find(function (k) { return k.leading; }), tag = c.status === "won" ? (lname(c.win_letter) + " " + (c.winner || "")) : c.status === "archive" ? "leftover" : c.status === "archive_sold" ? "sold (leftover)" : lead ? lname(lead.letter) + " @" + lead.handle : "open";
          return '<button class="mcell' + ((K.bt.how === "hand" && st !== "closed" ? K.bt.cards[c.card_id] : K.pick === c.card_id) ? ' on' : '') + (c.status === "won" || lead ? ' taken' : '') + '" data-bk="pick" data-id="' + c.card_id + '">' + (c.front ? window.BBCrop.html(c.front, function (p) { return window.BBCrop.photo(p, true) || X().imgUrl(p); }, "", "cover") : '') + '<i>' + c.num + '</i>' + (bountyFor(c.card_id) ? '<b class="mbty">★</b>' : '') + (c.info ? '<b class="minf">i</b>' : '') + '<em>' + esc(tag) + '</em></button>';
        }).join("") + '</div></div>';
      }).join("") + '</section><section class="panel bkp" id="cardpanel">' + cardPanelHTML(s) + '</section></div>';
  }
  function cardPanelHTML(s) {
    var c = K.detail.find(function (x) { return x.card_id === K.pick; });
    if (!c) return '<h3>Claims by card</h3><p class="note">Tap a card to see every claim on it, ranked (letter first, then the earliest confirm), and to edit its searchable details and storage location.</p>';
    var st = stateOf(s);
    return '<div class="row2"><h3>Card #' + c.num + ' · board ' + c.post + '</h3><button class="btn ghost sm" data-bk="unpick">✕</button></div>'
      + '<div class="cpimgs">' + (c.front ? window.BBCrop.html(c.front, shopUrl, "front") : '') + (c.back ? window.BBCrop.html(c.back, shopUrl, "back") : '') + '</div>'
      + '<p class="note">' + (c.status === "won" ? 'Won by <b>' + esc(c.winner) + '</b> with ' + esc(lname(c.win_letter)) + ' for ' + money(c.win_cents) : c.status === "archive" ? 'Leftover in the archive at ' + money(c.archive_cents) : c.status === "archive_sold" ? 'Sold from the archive to ' + esc(c.winner) : 'Open') + '</p>'
      + (bountyFor(c.card_id) ? '<p class="note">★ Bounty: <b>' + esc(bountyFor(c.card_id).prize) + '</b></p>' : '')
      + '<h4>Claims</h4>' + (c.claims.length ? '<ol class="claimlist">' + c.claims.map(function (k) { return '<li class="' + (k.leading ? 'lead' : '') + '"><b>' + lname(k.letter) + '</b> @' + esc(k.handle) + (k.spot ? ' (' + esc(k.spot) + ')' : '') + ' <small>' + new Date(k.confirmed_at).toLocaleString() + ' · ' + esc(k.status) + (k.leading ? ' · leading' : '') + '</small></li>'; }).join("") + '</ol>' : '<p class="note">No claims.</p>')
      + '<h4>Details</h4><div class="fields1"><p class="note">Buyers see these five, and the back photo, when they tap the i.</p><div class="cinfo2">' + INFO.map(function (f) { return '<label class="field">' + f[1] + '<input id="ci-' + f[0] + '" maxlength="120" value="' + esc((c.info || {})[f[0]] || "") + '"></label>'; }).join("") + '<label class="field">' + (c.back ? 'Change the back photo' : 'Back photo') + '<input type="file" id="ci-back" accept="image/*"></label></div><label class="field">Title (what buyers search for)<input id="cp-title" value="' + esc(c.title) + '" placeholder="e.g. 1983 Topps Nolan Ryan"></label><label class="field">More details (player, year, set, card type)<input id="cp-details" value="' + esc(c.details) + '"></label><label class="field">Storage location (only you see this)<input id="cp-loc" value="' + esc(c.location) + '" placeholder="Box 1, Stack A, Tab 12"></label><button class="btn sm" data-bk="save-card">Save details</button></div>'
      + (st === "closed" && (c.status === "archive") ? '<h4>Late claim</h4><p class="note">Add a claim by hand for this card (nobody won it).</p><div class="toolbar"><select id="lc-user"><option value="">Choose a buyer…</option>' + K.buyers.map(function (b) { return '<option value="' + b.user_id + '">' + esc((b.spot ? b.spot + " · " : "") + b.handle) + '</option>'; }).join("") + '</select><select id="lc-letter">' + lettersOf(s.format).map(function (l) { return '<option value="' + l + '">' + lname(l) + '</option>'; }).join("") + '</select><button class="btn sm primary" data-bk="late-claim">Add late claim</button></div>' : '');
  }
  function editSaleHTML(s) {
    return '<div class="wzgrid editbox"><label class="field wide">Sale name<input id="es-name" value="' + esc(s.name) + '"></label>'
      + (s.format !== "full" ? lettersOf(s.format).map(function (l) { return '<label class="field">' + lname(l) + ' price<input id="es-' + l.toLowerCase() + '" value="' + dollars(lcents(s, l)) + '"></label>'; }).join("") : '<label class="field">Price per card<input id="es-full" value="' + dollars(s.price_full_cents) + '"></label>')
      + '<label class="field">Claims open (ET)<input type="datetime-local" id="es-opens" value="' + isoToET(s.opens_at) + '"></label><label class="field">Claims close (ET)<input type="datetime-local" id="es-closes" value="' + isoToET(s.closes_at) + '"></label>'
      + '<div class="acts wide"><button class="btn ghost sm" data-bk="edit-cancel">Cancel</button><button class="btn sm primary" data-bk="edit-save">Save changes</button></div><p class="note wide">Changing a letter price affects new claims; claims already made keep the price they were made at.</p></div>';
  }
  async function boardImages() {
    var s = saleRow(), per = s.per_board, c = colsFor(per), boards = {};
    K.detail.forEach(function (x) { (boards[x.post] = boards[x.post] || []).push(x); });
    var nums = Object.keys(boards).sort(function (a, b) { return a - b; });
    toast("Making " + nums.length + " board image" + (nums.length === 1 ? "" : "s") + "…");
    for (var i = 0; i < nums.length; i++) {
      var cards = boards[nums[i]], cw = 315, ch = 440, gap = 18, pad = 40, head = 90, rows = Math.ceil(per / c);
      var cv = document.createElement("canvas"); cv.width = pad * 2 + c * cw + (c - 1) * gap; cv.height = head + pad + rows * ch + (rows - 1) * gap + 70;
      var x = cv.getContext("2d"); x.fillStyle = "#0b0c11"; x.fillRect(0, 0, cv.width, cv.height);
      x.fillStyle = "#e3b95b"; x.font = "bold 40px Arial"; x.fillText(s.name + " · Board " + nums[i], pad, 60);
      for (var k = 0; k < cards.length; k++) {
        var cx = pad + (k % c) * (cw + gap), cy = head + Math.floor(k / c) * (ch + gap);
        x.fillStyle = "#1a1d27"; x.fillRect(cx, cy, cw, ch);
        if (cards[k].front) { try { var im = new Image(); im.crossOrigin = "anonymous"; im.src = shopUrl(cards[k].front); await im.decode(); var sr = window.BBCrop.srcRect(cards[k].front, im), sc = Math.min(cw / sr.w, ch / sr.h), iw = sr.w * sc, ih = sr.h * sc; x.drawImage(im, sr.x, sr.y, sr.w, sr.h, cx + (cw - iw) / 2, cy + (ch - ih) / 2, iw, ih); } catch (e) {} }
        x.fillStyle = "rgba(7,8,12,.85)"; x.fillRect(cx + 10, cy + 10, 70, 56); x.fillStyle = "#fff"; x.font = "bold 40px Arial"; x.textAlign = "center"; x.fillText(String(cards[k].num), cx + 45, cy + 52); x.textAlign = "left";
      }
      x.fillStyle = "#9a9789"; x.font = "26px Arial"; x.fillText("Claim on " + location.host + " · " + (s.format === "full" ? money(s.price_full_cents) + " a card" : lettersOf(s.format).map(function (l) { return lname(l) + " " + money(lcents(s, l)); }).join("  ")), pad, cv.height - 28);
      var blob = await new Promise(function (r) { cv.toBlob(r, "image/png"); }), a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = s.name.replace(/[^a-z0-9]+/gi, "-") + "-board-" + nums[i] + ".png"; document.body.appendChild(a); a.click(); a.remove();
      await new Promise(function (r) { setTimeout(r, 400); });
    }
  }

  /* ---------- stacks dashboard ---------- */
  async function loadStacks() {
    var r = await Promise.all([X().sb.rpc("admin_stacks"), X().sb.from("sellers").select("*").order("name"), X().sb.from("stacks").select("id, closed_at").eq("status", "closed")]);
    K.stacks = r[0].data || []; K.sel = {}; K.ask = null;
    var when = {}; (r[2].data || []).forEach(function (x) { when[x.id] = x.closed_at; }); K.stacks.forEach(function (s) { s.closed_at = when[s.stack_id] || null; }); if (r[0].error) toast(r[0].error.message); if (r[1].data) K.sellers = r[1].data;
  }
  var FILTERS = [["all", "All"], ["unpaid", "Unpaid"], ["drafts", "Invoices to send"], ["paid", "Paid"], ["ship", "Requesting shipping"], ["ready", "Ready to ship"], ["open", "Building"], ["closed", "History"]];
  function inFilter(s, f) {
    if (f === "closed") return s.status === "closed"; if (s.status === "closed") return false;   // closed out: only in History
    if (f === "unpaid") return s.owed_cents > 0; if (f === "drafts") return s.drafts > 0; if (f === "paid") return (s.paid > 0 || s.paid_cents > 0) && !s.sent && !s.drafts;
    if (f === "ship") return s.status === "ship_requested"; if (f === "ready") return s.status === "ready" || s.status === "ship_requested"; if (f === "open") return s.status === "open";
    return true;
  }
  function picked() { return K.stacks.filter(function (s) { return K.sel[s.stack_id] && s.status !== "closed"; }); }
  // the bar above the table: what's ticked and what can be done with it, or the question before it runs
  function pickBar() {
    var p = picked(); if (K.filter === "closed") return '<p class="note">Stacks you closed out or forfeited. They no longer count in the totals above. View one to see its cards and invoices.</p>';
    if (!p.length) return '<p class="note">Tick the stacks you’re done with to mark them paid or close them out.</p>';
    var n = p.length, st = n === 1 ? "stack" : "stacks", owed = p.reduce(function (t, s) { return t + Math.max(0, s.owed_cents, s.total_cents - s.paid_cents); }, 0), fs = X().A.settings.free_ship_cents || 7500;
    if (!K.ask) return '<div class="row2"><b>' + n + ' ' + st + ' ticked</b><div class="acts1"><button class="btn sm" data-bk="ask-paid">Mark paid</button><button class="btn sm primary" data-bk="ask-close">Mark paid &amp; close out</button><button class="btn sm ghost" data-bk="unpick">Clear ticks</button></div></div>';
    var close = K.ask === "close", unpaid = p.filter(function (s) { return s.paid_cents < s.total_cents || s.drafts || s.sent; }).length, unshipped = p.filter(function (s) { return s.status !== "shipped"; }), going = unshipped.filter(function (s) { return s.total_cents < fs; }).length;
    var li = [unpaid ? unpaid + ' of them ' + (unpaid === 1 ? 'isn’t' : 'aren’t') + ' paid in full yet' + (owed ? ' (about ' + money(owed) + ')' : '') + '. This records ' + (unpaid === 1 ? 'it' : 'them') + ' as paid. Nobody is emailed.' : 'All of them are already paid.'];
    if (close) {
      li.push('They leave the claimed, paid and owed totals and move to <b>History</b>, with every card and invoice kept.');
      if (going) li.push('<b>' + going + ' ' + (going === 1 ? 'hasn’t' : 'haven’t') + ' shipped and ' + (going === 1 ? 'is' : 'are') + ' under ' + money(fs) + '.</b> Closing ends that buyer’s progress toward free shipping: their next claim starts a new stack at $0. Leave a stack open if you’re still holding it.');
      if (unshipped.length) li.push(unshipped.length + ' ' + (unshipped.length === 1 ? 'isn’t' : 'aren’t') + ' marked shipped, so print the packing list first if you still have to send ' + (unshipped.length === 1 ? 'it' : 'them') + '.');
    }
    return '<div class="askbox" role="alertdialog" aria-label="Please confirm"><b>' + (close ? 'Mark ' + n + ' ' + st + ' paid and close ' + (n === 1 ? 'it' : 'them') + ' out?' : 'Mark ' + n + ' ' + st + ' paid?') + '</b><ul>' + li.map(function (x) { return '<li>' + x + '</li>'; }).join("") + '</ul><div class="acts1"><button class="btn primary" data-bk="do-close">' + (close ? 'Yes, close out ' + n : 'Yes, mark ' + n + ' paid') + '</button><button class="btn ghost" data-bk="ask-no">Cancel</button></div></div>';
  }
  function drawBar() { var b = el("pickbar"); if (b) b.innerHTML = pickBar(); var a = el("pickall"), rows = document.querySelectorAll(".pick"); if (a && rows.length) { var on = picked().length; a.checked = on === rows.length; a.indeterminate = on > 0 && on < rows.length; } }
  async function closeStacks(ids, close) {
    var r = await X().sb.rpc("admin_close_stacks", { p_ids: ids, p_close: close }); if (r.error) { toast(r.error.message); return; }
    var d = r.data || {}, sk = d.skipped || [];
    toast((close ? "Closed out " : "Marked paid: ") + d.done + (d.done === 1 ? " stack." : " stacks.") + (sk.length ? " Left open because they have live claims right now: " + sk.map(function (x) { return x.handle; }).join(", ") + "." : ""));
    await loadStacks(); renderStacks();
  }
  function renderStacks() {
    if (K.stackId) return renderStack();
    if (K.drafts) return renderDrafts();
    var m = main(); if (!m || window.BBAdmin.A.tab !== "stacks") return;
    var list = K.stacks.filter(function (s) { return inFilter(s, K.filter); }), sum = { claimed: 0, paid: 0, owed: 0 }, drafts = K.stacks.reduce(function (t, s) { return t + s.drafts; }, 0), hist = K.filter === "closed";
    K.stacks.filter(function (s) { return s.status !== "closed"; }).forEach(function (s) { sum.claimed += s.total_cents; sum.paid += s.paid_cents; sum.owed += s.owed_cents; });
    m.innerHTML = '<section class="panel bkp"><div class="row2"><h2>Stacks</h2><div class="acts1"><button class="btn sm' + (drafts ? ' primary' : '') + '" data-bk="drafts"' + (drafts ? '' : ' disabled') + '>Review & send ' + drafts + ' invoice' + (drafts === 1 ? '' : 's') + '</button><button class="btn sm" data-bk="packing">Packing list</button><button class="btn sm" data-bk="csv">Export CSV</button></div></div>'
      + '<div class="boxstats"><span><b>' + money(sum.claimed) + '</b> claimed</span><span><b>' + money(sum.paid) + '</b> paid</span><span><b>' + money(sum.owed) + '</b> owed</span><span><b>' + K.stacks.filter(function (s) { return s.status === "ship_requested"; }).length + '</b> requesting shipping</span></div>'
      + '<div class="toolbar" style="margin:12px 0">' + FILTERS.map(function (f) { return '<button class="btn sm' + (K.filter === f[0] ? ' primary' : '') + '" data-bk="sfilter" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join("") + '</div><div id="pickbar" class="pickbar">' + pickBar() + '</div>'
      + (list.length ? '<div class="bktable"><table><thead><tr><th>' + (hist ? '' : '<input type="checkbox" id="pickall" aria-label="Tick every stack shown"> ') + 'Stack #</th><th>Username</th><th class="r">Cards</th><th class="r">Total</th><th>Invoice sent</th><th>Paid</th><th>Requesting shipping</th><th class="r">Owed</th><th></th></tr></thead><tbody>'
        + list.map(function (s) { return '<tr><td style="white-space:nowrap">' + (hist ? '' : '<input type="checkbox" class="pick" data-id="' + s.stack_id + '"' + (K.sel[s.stack_id] ? ' checked' : '') + ' aria-label="Tick stack ' + esc(s.code || "") + ' ' + esc(s.handle || "") + '"> ') + '<b class="mono">' + esc(s.code || "—") + '</b></td><td>' + esc(s.handle || "") + (s.is_vip ? ' <span class="chip acc">★ VIP</span>' : '') + (s.x_handle ? '<br><small class="note">@' + esc(s.x_handle) + '</small>' : '') + (s.blocked ? ' <span class="chip bad">blocked</span>' : '') + '</td><td class="r">' + s.cards + '</td><td class="r mono">' + money(s.total_cents) + '</td>'
          + '<td>' + (s.sent || s.paid ? '✓' : s.drafts ? '<span class="chip warn">draft</span>' : '—') + '</td><td>' + (s.owed_cents ? '<span class="chip bad">' + money(s.owed_cents) + ' due</span>' : s.paid || s.paid_cents ? '<span class="chip ok">Paid</span>' : '—') + '</td><td>' + (s.status === "closed" ? (s.closed_at ? 'Closed ' + new Date(s.closed_at).toLocaleDateString() : 'Forfeited') : s.status === "ship_requested" ? '<span class="chip acc">Yes</span>' : s.status === "ready" ? '<span class="chip">Ready</span>' : s.status === "shipped" ? 'Shipped' : '—') + '</td>'
          + '<td class="r mono">' + money(s.owed_cents) + '</td><td class="acts1"><button class="btn sm" data-bk="stack" data-id="' + s.stack_id + '">View</button>' + (hist ? (s.closed_at ? '<button class="btn sm" data-bk="stack-reopen" data-id="' + s.stack_id + '">Reopen</button>' : '') : s.sent || s.drafts ? '<button class="btn sm primary" data-bk="stack-paid" data-id="' + s.stack_id + '">Mark paid</button>' : '') + '</td></tr>'; }).join("") + '</tbody></table></div>' : '<p class="empty">No stacks here.</p>')
      + '</section>';
  }
  async function renderStack() {
    var m = main(); if (!m) return;
    var r = await X().sb.rpc("admin_stack_detail", { p_stack: K.stackId }); K.stack = r.data; var d = K.stack; if (!d) return;
    var st = d.stack, p = d.profile || {};
    m.innerHTML = '<section class="panel bkp"><div class="row2"><button class="btn ghost sm" data-bk="stacks-back">← All stacks</button><span class="chip">' + esc(st.status) + '</span></div>'
      + '<div class="row2"><div><h2>Stack ' + esc(st.code) + ' · ' + esc(p.handle || "") + (p.is_vip ? ' <span class="chip acc">★ VIP</span>' : '') + '</h2><p class="note">' + esc(p.email || "") + (p.x_handle ? ' · @' + esc(p.x_handle) : '') + ' · total <b>' + money(d.total_cents) + '</b> · ' + st.sales_done + ' sale' + (st.sales_done === 1 ? '' : 's') + (st.imported ? ' · held from X' : '') + ' · started ' + new Date(st.opened_at).toLocaleDateString() + (st.closed_at ? ' · closed out ' + new Date(st.closed_at).toLocaleDateString() : '') + '</p>'
      + '<p class="note">Ship to: ' + (p.ship_address ? esc(p.ship_name) + ', ' + esc(p.ship_address) : '<i>no address yet</i>') + '</p></div>'
      + '<div class="acts1">' + (st.status === "closed" ? '' : '<button class="btn sm" data-bk="make-inv">Make invoice now</button>' + (st.deposit_status === "owed" ? '<button class="btn sm" data-bk="dep-paid">Deposit paid</button>' : '') + '<button class="btn sm" data-bk="shipped">Mark shipped</button><button class="btn sm danger" data-bk="forfeit">Stack ditcher…</button>') + '</div></div>'
      + '<p class="note">Deposit: <b>' + esc(st.deposit_status) + '</b>' + (st.deposit_cents ? ' (' + money(st.deposit_cents) + ')' : '') + '</p>'
      + '<h3>Invoices</h3>' + (d.invoices.length ? d.invoices.map(invEditHTML).join("") : '<p class="note">No invoices yet.</p>')
      + '<h3>Cards (' + d.cards.length + ')</h3>' + (d.cards.length ? '<div class="bktable"><table><thead><tr><th>Sale</th><th>Board</th><th>#</th><th>Letter</th><th class="r">Price</th><th>Location</th></tr></thead><tbody>' + d.cards.map(function (c) { return '<tr><td>' + esc(c.sale) + '</td><td>' + c.post + '</td><td>' + c.num + '</td><td>' + esc(c.letter) + '</td><td class="r mono">' + money(c.cents) + '</td><td class="note">' + esc(c.location || "") + '</td></tr>'; }).join("") + '</tbody></table></div>' : '<p class="note">No won cards yet.</p>')
      + (d.items.length ? '<h3>From X</h3><ul>' + d.items.map(function (i) { return '<li>' + esc(i.label) + ' · ' + money(i.cents) + (i.paid ? ' · already paid' : '') + '</li>'; }).join("") + '</ul>' : '')
      + (d.claims.length ? '<h3>Live claims</h3><ul>' + d.claims.map(function (k) { return '<li>' + esc(k.sale) + ' · board ' + k.post + ' #' + k.num + ' · ' + k.letter + ' ' + money(k.cents) + ' · <b>' + k.state + '</b></li>'; }).join("") + '</ul>' : '')
      + '</section>';
  }
  function invTotal(i) { return Math.max(0, i.cards_cents + i.deposit_cents - i.credit_cents + i.shipping_cents + (i.adjust_cents || 0)); }
  function invEditHTML(i) {
    var st = { draft: "warn", sent: "bad", paid: "ok", void: "" }[i.status];
    return '<div class="invbox" data-inv="' + i.id + '"><div class="row2"><b>' + esc(i.number) + ' <span class="chip ' + st + '">' + (i.status === "sent" ? "sent · unpaid" : i.status) + '</span></b><span class="mono">' + money(i.total_cents) + '</span></div>'
      + '<p class="note">Cards ' + money(i.cards_cents) + (i.deposit_cents ? ' + deposit ' + money(i.deposit_cents) : '') + (i.credit_cents ? ' − deposit credit ' + money(i.credit_cents) : '') + (i.shipping_cents ? ' + shipping ' + money(i.shipping_cents) : '') + ' · ' + (i.cards || []).length + ' line' + ((i.cards || []).length === 1 ? '' : 's') + (i.due_at && i.status === "sent" ? ' · due ' + new Date(i.due_at).toLocaleDateString() : '') + '</p>'
      + (i.status === "draft" || i.status === "sent" ? '<div class="toolbar"><label class="field">Adjustment ($, + or −)<input class="inv-adj" value="' + ((i.adjust_cents || 0) / 100).toFixed(2) + '"></label><label class="field" style="flex:2 1 220px">Note on the invoice<input class="inv-note" value="' + esc(i.note || "") + '"></label><button class="btn sm" data-bk="inv-save" data-id="' + i.id + '">Save</button></div>' : '')
      + '<div class="acts1">' + (i.status === "draft" ? '<button class="btn sm primary" data-bk="inv-send" data-id="' + i.id + '">Send</button>' : '') + (i.status === "sent" || i.status === "draft" ? '<button class="btn sm" data-bk="inv-paid" data-id="' + i.id + '">Mark paid</button><button class="btn sm ghost" data-bk="inv-void" data-id="' + i.id + '">Void</button>' : '')
      + '<button class="btn sm ghost" data-bk="inv-email" data-id="' + i.id + '">Email it</button><button class="btn sm ghost" data-bk="inv-copy" data-id="' + i.id + '">Copy text</button></div></div>';
  }
  function invText(i, p, code) {
    var st = i.seller_id ? (K.sellers.find(function (z) { return z.id === i.seller_id; }) || (myStore() && myStore().id === i.seller_id ? myStore() : null)) : null;
    var pay = (st ? st.pay : X().A.settings.pay) || {}, lines = (i.cards || []).map(function (c) { return (c.post ? "Board " + c.post + " #" + c.num + " " + (c.letter || "") + (c.sale ? " (" + c.sale + ")" : "") : c.title) + "  " + money(c.cents); });
    return "Hi " + (p.handle || "") + "! Here’s your " + (st ? st.name : (X().A.settings.brick_name || "Brick Builder")) + " invoice " + i.number + " for stack " + code + ".\n\n" + lines.join("\n")
      + "\n\nCards: " + money(i.cards_cents) + (i.deposit_cents ? "\nShipping & handling deposit: " + money(i.deposit_cents) : "") + (i.credit_cents ? "\nDeposit credited back: -" + money(i.credit_cents) : "") + (i.shipping_cents ? "\nShipping: " + money(i.shipping_cents) : "") + (i.adjust_cents ? "\nAdjustment: " + money(i.adjust_cents) : "")
      + "\nTotal: " + money(i.total_cents) + (i.note ? "\n\n" + i.note : "") + "\n\nPay with " + [pay.venmo ? "Venmo @" + String(pay.venmo).replace(/^@/, "") : "", pay.zelle ? "Zelle " + pay.zelle : "", pay.cashapp ? "Cash App $" + String(pay.cashapp).replace(/^\$/, "") : "", pay.paypal ? "PayPal " + pay.paypal : "", pay.other || ""].filter(Boolean).join(", ")
      + " and put " + code + " in the payment note. Please pay within " + (X().A.settings.pay_window_days || 7) + " days.\n";
  }
  function renderDrafts() {
    var m = main(); if (!m) return;
    var list = K.drafts;
    m.innerHTML = '<section class="panel bkp"><div class="row2"><button class="btn ghost sm" data-bk="stacks-back">← All stacks</button><h2>Review invoices (' + list.length + ')</h2></div><p class="note">Check and edit each invoice, then send them all. Buyers see them in their account (and you can email each one).</p>'
      + list.map(function (i) { var s = K.stacks.find(function (x) { return x.stack_id === i.stack_id; }) || {}; return '<div class="draftrow"><b class="mono">' + esc(s.code || "") + '</b> ' + esc(s.handle || "") + invEditHTML(i) + '</div>'; }).join("")
      + '<div class="acts"><span></span><button class="btn primary big" data-bk="send-all"' + (list.length ? '' : ' disabled') + '>Send all ' + list.length + '</button></div></section>';
  }
  async function packingList() {
    var rows = K.stacks.filter(function (s) { return s.status === "ready" || s.status === "ship_requested" || (s.status === "open" && s.cards > 0); }).sort(function (a, b) { return NAT(a.code || "", b.code || ""); });
    var details = await Promise.all(rows.map(function (s) { return X().sb.rpc("admin_stack_detail", { p_stack: s.stack_id }).then(function (r) { return r.data; }); })), owe = (await X().sb.rpc("admin_bounties", { p_sale: null })).data || [];
    var w = window.open("", "_blank"); if (!w) { toast("Allow pop-ups to print the packing list."); return; }
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Packing list</title><style>body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px}.st{border-top:2px solid #111;padding:10px 0;page-break-inside:avoid}.st h2{font-size:17px;margin:0 0 4px}.addr{color:#444;margin:0 0 6px}.cards{columns:3;font-family:monospace}.tag{font-size:11px;border:1px solid #999;border-radius:4px;padding:1px 5px;margin-left:6px}</style></head><body><h1>Packing list · ' + new Date().toLocaleDateString() + ' · sorted by stacking spot</h1>'
      + details.map(function (d, k) { var s = rows[k], byPost = {}; (d.cards || []).forEach(function (c) { var key = c.sale + " · board " + c.post; (byPost[key] = byPost[key] || []).push("#" + c.num + (c.location ? " [" + c.location + "]" : "")); });
        return '<div class="st"><h2>' + esc(s.code) + ' · ' + esc(s.handle || "") + (s.is_vip ? '<span class="tag">VIP</span>' : '') + (s.status === "ship_requested" ? '<span class="tag">ship requested</span>' : '') + '</h2><p class="addr">' + esc(s.ship_name || "") + ' ' + esc(s.ship_address || "(no address)") + ' · ' + s.cards + ' cards · ' + money(s.total_cents) + (s.owed_cents ? ' · OWES ' + money(s.owed_cents) : '') + '</p><div class="cards">' + Object.keys(byPost).map(function (kk) { return '<div><b>' + esc(kk) + ':</b> ' + esc(byPost[kk].join(", ")) + '</div>'; }).join("") + (d.items || []).map(function (i) { return '<div>' + esc(i.label) + '</div>'; }).join("") + '</div>' + owe.filter(function (b) { return b.winner_id === s.user_id && (b.seller_id || null) === ((d.stack || {}).seller_id || null); }).map(function (b) { return '<p><b>★ Bounty prize: ' + esc(b.prize) + '</b> (card #' + b.num + ', ' + esc(b.sale) + ')</p>'; }).join("") + '</div>'; }).join("")
      + '<script>window.onload=function(){window.print()}<\/script></body></html>');
    w.document.close();
  }
  async function stacksCSV() {
    var hist = K.filter === "closed", rows = K.stacks.filter(function (s) { return (s.status === "closed") === hist; });   // from History, the export is the history
    var details = await Promise.all(rows.map(function (s) { return X().sb.rpc("admin_stack_detail", { p_stack: s.stack_id }).then(function (r) { return r.data; }); }));
    var cell = function (v) { v = v == null ? "" : String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [["stack", "username", "x_handle", "email", "gold_star_vip", "status", "cards", "cards_by_listing", "total", "paid", "owed", "deposit", "ship_name", "ship_address", "shipping_method"].join(",")];
    rows.forEach(function (s, k) { var d = details[k] || {}, by = {}; (d.cards || []).forEach(function (c) { var key = c.sale + " b" + c.post; (by[key] = by[key] || []).push(c.num); });
      lines.push([s.code, s.handle, s.x_handle, s.email, s.is_vip ? "yes" : "no", s.status, s.cards, Object.keys(by).map(function (kk) { return kk + ": " + by[kk].join(" "); }).join("; "), dollars(s.total_cents), dollars(s.paid_cents), dollars(s.owed_cents), s.deposit_status, s.ship_name, s.ship_address, s.total_cents >= ((X().A.settings.free_ship_cents) || 7500) ? "free shipping" : "standard"].map(cell).join(",")); });
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv" })); a.download = (hist ? "stack-history-" : "stacks-") + new Date().toISOString().slice(0, 10) + ".csv"; document.body.appendChild(a); a.click(); a.remove();
  }

  /* ---------- buyers ---------- */
  async function loadBuyers() {
    var rc = X().sb.rpc("admin_cancels").then(function (r) { K.cancels = r.error ? [] : r.data || []; });
    if (!owner()) { await rc; var rb = await X().sb.rpc("admin_buyers"); K.buyers = rb.data || []; K.feedback = []; K.imports = []; return; }
    var sb = X().sb, r = await Promise.all([sb.rpc("admin_buyers"), sb.from("feedback").select("*").order("created_at", { ascending: false }).limit(200), sb.from("imported_stacks").select("*").order("created_at", { ascending: false }).limit(2000), sb.from("spot_log").select("*").order("id", { ascending: false }).limit(500)]);
    K.buyers = r[0].data || []; K.feedback = r[1].data || []; K.imports = r[2].data || []; K.spotLog = r[3].data || []; await rc;
  }
  function cancelsHTML() {
    var l = K.cancels || [], out = l.filter(function (c) { return c.used >= c.max; }); if (!l.length) return '';
    return '<section class="panel bkp" id="cancels"><h2>Canceled claims</h2><p class="note">Buyers can cancel a claim for 30 seconds after making it, ' + l[0].max + ' times in all.</p>'
      + (out.length ? '<div class="askbox"><b>' + out.map(function (c) { return esc(c.handle); }).join(", ") + (out.length === 1 ? ' has' : ' have') + ' used all ' + l[0].max + ' cancels and can’t cancel any more.</b><p class="note">Talk to them about why.' + (owner() ? ' After that you can start their count over.' : '') + '</p></div>' : '')
      + '<div class="bktable"><table><thead><tr><th>Buyer</th><th>Cancels used</th><th>Last canceled</th>' + (owner() ? '<th></th>' : '') + '</tr></thead><tbody>' + l.map(function (c) {
        return '<tr><td><b>' + esc(c.handle) + '</b></td><td>' + (c.used >= c.max ? '<span class="chip bad">' + c.used + ' of ' + c.max + '</span>' : c.used + ' of ' + c.max) + (c.total > c.used ? '<br><small class="note">' + c.total + ' ever</small>' : '') + '</td><td>' + (c.last ? '<details><summary class="note">' + new Date(c.last[0].at).toLocaleString() + '</summary>' + c.last.map(function (x) { return '<small class="note" style="display:block">#' + x.num + ' ' + esc(lname(x.letter)) + ', ' + esc(x.sale) + ', ' + new Date(x.at).toLocaleString() + '</small>'; }).join("") + '</details>' : '—') + '</td>'
          + (owner() ? '<td>' + (c.used ? '<button class="btn sm" data-bk="cancels-reset" data-id="' + c.user_id + '">Start over at 0</button>' : '') + '</td>' : '') + '</tr>'; }).join("") + '</tbody></table></div></section>';
  }
  function joinHTML() {
    return '<section class="panel bkp"><h2>Buyer registration link</h2><p class="note">Share this with buyers. It opens the “Create free account” form.</p>'
      + '<div class="acts1"><input id="bk-join" readonly value="' + esc(new URL("join", document.baseURI).href) + '" style="flex:1;min-width:0" aria-label="Buyer registration link"><button class="btn sm" data-bk="copy-join">Copy link</button></div></section>';
  }
  /* ---------- stacking spots and the import ---------- */
  function spotsHTML() {
    var n = K.buyers.filter(function (b) { return b.spot; }).length, last = K.spotLog.find(function (l) { return l.action === "erase"; }), none = {};
    K.buyers.forEach(function (b) { if (!b.spot) none[b.user_id] = 1; });
    var undo = last ? K.spotLog.filter(function (l) { return l.batch === last.batch && none[l.user_id]; }).length : 0;
    var word = { erase: "Erased", undo: "Put back", import: "Imported", moved: "Moved for an import", edit: "Changed by hand" };
    return '<section class="panel bkp"><div class="row2"><h2>Stacking spots</h2><span class="note">' + n + ' buyer' + (n === 1 ? ' has' : 's have') + ' one</span></div><p class="note">Change one spot in the table above, or erase them all and import your own list below. Erasing doesn’t touch cards, totals or invoices.</p>'
      + (K.askSpots ? '<div class="askbox" role="alertdialog" aria-label="Please confirm"><b>Erase all ' + n + ' stacking spots?</b><ul><li>Every buyer’s spot and the stack # on their open stack go blank until you import your list.</li><li>A buyer who claims a card before then gets the next free spot. Your import replaces it.</li><li>The old spots are saved below and you can put them back.</li></ul><div class="acts1"><button class="btn danger" data-bk="spots-erase">Yes, erase all ' + n + '</button><button class="btn ghost" data-bk="spots-no">Cancel</button></div></div>'
        : '<div class="acts1"><button class="btn sm danger" data-bk="spots-ask"' + (n ? '' : ' disabled') + '>Erase all spots…</button>' + (undo ? '<button class="btn sm" data-bk="spots-undo">Undo last erase (' + undo + ')</button>' : '') + '</div>')
      + (K.spotLog.length ? '<details><summary class="note">Spot history</summary><div class="bktable"><table><thead><tr><th>When</th><th>Buyer</th><th>What</th><th>Old spot</th><th>New spot</th></tr></thead><tbody>' + K.spotLog.map(function (l) { return '<tr><td class="note">' + new Date(l.at).toLocaleString() + '</td><td>' + esc(l.handle) + (l.x_handle ? ' <small class="note">@' + esc(l.x_handle) + '</small>' : '') + '</td><td>' + word[l.action] + '</td><td class="mono">' + esc(l.old_spot || "—") + '</td><td class="mono">' + esc(l.new_spot || "—") + '</td></tr>'; }).join("") + '</tbody></table></div></details>' : '') + '</section>';
  }
  function importHTML() {
    var fs = X().A.settings.free_ship_cents || 7500, cd = X().A.settings.carry_days || 90;
    return '<section class="panel bkp" id="impbox"><h2>Import spots and held stacks</h2><p class="note">Paste rows from your spreadsheet, or choose a CSV file. Start with a row of column names, in any order. Only <b>x_handle</b> is required:</p>'
      + '<ul class="note implist"><li><b>x_handle</b>: how buyers are matched. Someone who hasn’t signed up yet gets theirs the first time they sign in with X.</li><li><b>spot</b>: replaces the spot they have now.</li><li><b>paid</b>: dollars they’ve paid for the cards you’re holding.</li>'
      + '<li><b>still needed</b>: <b>dollars</b> left to reach ' + money(fs) + ' free shipping, not days. If your list has days left, name the column <b>days left</b> and the start date is worked out from it.</li><li><b>started</b>: the date the stack was started, like 11/3/2026. Buyers get ' + cd + ' days from then; gold star VIPs have no limit.</li></ul>'
      + '<textarea id="imp" rows="6" style="width:100%" aria-label="Rows to import" placeholder="x_handle, spot, paid, still needed, started&#10;brickfan, A1, 42.50, 32.50, 11/3/2026">' + esc(K.impText) + '</textarea><label class="autoread"><input type="checkbox" id="imp-paid"' + (K.impUnpaid ? '' : ' checked') + '> These cards are already paid for (they count toward free shipping and are never invoiced)</label>'
      + '<div class="acts"><label class="btn sm ghost">Choose a CSV file<input type="file" id="imp-file" accept=".csv,.txt,.tsv,text/csv,text/plain" hidden></label><button class="btn primary" data-bk="imp-check">Check rows</button></div><div id="imp-plan">' + planHTML() + '</div>'
      + '<p class="note">' + K.imports.length + ' imported · ' + K.imports.filter(function (i) { return i.linked_user; }).length + ' on an account</p>'
      + (K.imports.length ? '<details><summary class="note">Show imported rows</summary><div class="bktable"><table><thead><tr><th>X handle</th><th>Spot</th><th class="r">Toward free shipping</th><th>Started</th><th>Paid ahead</th><th>Status</th></tr></thead><tbody>' + K.imports.map(function (i) { return '<tr><td>@' + esc(i.x_handle) + '</td><td class="mono">' + esc(i.spot || "—") + '</td><td class="r mono">' + (i.total_cents ? money(i.total_cents) : '—') + '</td><td>' + (i.started_on ? dayLabel(i.started_on) : '—') + '</td><td>' + (i.total_cents ? (i.paid ? 'Yes' : 'No') : '—') + '</td><td>' + (i.linked_user ? '<span class="chip ok">On their account</span>' : '<span class="chip">Waiting for sign-in</span> <button class="btn sm ghost" data-bk="imp-remove" data-id="' + i.id + '">Remove</button>') + '</td></tr>'; }).join("") + '</tbody></table></div></details>' : '') + '</section>';
  }
  function dayLabel(d) { var p = String(d).slice(0, 10).split("-"); return +p[1] + "/" + +p[2] + "/" + p[0]; }
  function planHTML() {
    var p = K.impPlan; if (!p) return ''; if (p.error) return '<p class="err">' + esc(p.error) + '</p>';
    var skip = p.rows.length - p.ready, wait = p.rows.filter(function (r) { return r.state === "wait"; }).length;
    return '<div class="askbox"><b>' + p.ready + ' row' + (p.ready === 1 ? '' : 's') + ' ready' + (skip ? ' · ' + skip + ' will be skipped' : '') + '</b><p class="note">Nothing has changed yet. ' + (wait ? wait + ' ' + (wait === 1 ? 'person hasn’t' : 'people haven’t') + ' signed up with X yet and will wait. ' : '') + (p.ignored.length ? 'Columns not used: ' + esc(p.ignored.join(", ")) + '. ' : '') + 'Columns read: ' + esc(p.cols.join(", ")) + '.</p>'
      + '<div class="bktable"><table><thead><tr><th>X handle</th><th>Buyer</th><th>Spot</th><th class="r">Toward free shipping</th><th class="r">Still needs</th><th>Started</th><th>Carry until</th><th>Notes</th></tr></thead><tbody>'
      + p.rows.map(function (r) { var fs = X().A.settings.free_ship_cents || 7500; return '<tr><td>@' + esc(r.x_handle) + '</td><td>' + (r.state === "skip" ? '<span class="chip bad">Skipped</span>' : r.state === "match" ? esc(r.handle) : '<span class="chip">Not signed up yet</span>') + '</td><td class="mono">' + (r.spot ? (r.old_spot && r.old_spot !== r.spot ? esc(r.old_spot) + ' → ' : '') + '<b>' + esc(r.spot) + '</b>' : esc(r.old_spot || "—")) + '</td><td class="r mono">' + (r.progress_cents != null ? money(r.progress_cents) : '—') + '</td><td class="r mono">' + (r.progress_cents != null ? money(Math.max(0, fs - r.progress_cents)) : '—') + '</td><td>' + (r.started ? dayLabel(r.started) : '—') + '</td><td>' + (r.state === "skip" ? '—' : r.is_vip ? 'No limit' : r.carry_until ? dayLabel(r.carry_until) : '—') + '</td><td class="note">' + (r.notes || []).map(esc).join("<br>") + '</td></tr>'; }).join("")
      + '</tbody></table></div><div class="acts1"><button class="btn primary" data-bk="import"' + (p.ready ? '' : ' disabled') + '>Import ' + p.ready + ' row' + (p.ready === 1 ? '' : 's') + '</button><button class="btn ghost" data-bk="imp-cancel">Cancel</button></div></div>';
  }
  // a pasted or uploaded table: commas or tabs, quotes allowed ("1,200.00")
  function splitRows(text) {
    var first = text.split(/\r?\n/)[0] || "", sep = first.indexOf("\t") >= 0 ? "\t" : ",", rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && !cell.trim()) { q = true; cell = ""; }
      else if (c === sep) { row.push(cell.trim()); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell.trim()); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    row.push(cell.trim()); rows.push(row);
    return rows.filter(function (r) { return r.some(Boolean); });
  }
  function colKind(h) {
    h = h.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (/day|howlong/.test(h) && !/date|start/.test(h)) return "days";
    if (/need|remain|left|togo|until|away/.test(h)) return "needed";
    if (/start|date|open|since|began/.test(h)) return "started";
    if (/spot|stacknum|stackno|location/.test(h) || h === "stack") return "spot";
    if (/paid|total|amount|spent/.test(h)) return "paid";
    if (/handle|username|twitter|buyer/.test(h) || h === "x" || h === "user" || h === "name") return "handle";
    if (/card|item/.test(h)) return "cards";
    return null;
  }
  function toMoney(v) { v = String(v || "").trim(); if (!v || v === "-" || v === "—") return null; if (!/^-?\$?\s*-?[\d,]*\.?\d+$/.test(v)) return NaN; return Math.round(parseFloat(v.replace(/[^0-9.\-]/g, "")) * 100); }
  function todayET() { return isoToET(new Date().toISOString()).slice(0, 10); }
  function toDay(v) {   // 11/3/2026, 11/3/26, 11/3, 2026-11-03, Nov 3, Nov 3 2026
    v = String(v || "").trim(); if (!v || v === "-" || v === "—") return null;
    var now = todayET(), y, mo, d, m;
    if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = v.match(/^(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{4}|\d{2}))?(?:\s.*)?$/))) { mo = +m[1]; d = +m[2]; y = m[3] ? +m[3] + (m[3].length === 2 ? 2000 : 0) : null; }
    else if ((m = v.match(/^(?:[a-z]{3,9},?\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i))) { mo = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(m[1].slice(0, 3).toLowerCase()) / 3 + 1; d = +m[2]; y = m[3] ? +m[3] : null; }
    else return NaN;
    if (mo !== Math.floor(mo) || mo < 1 || mo > 12) return NaN;
    var iso = function (yy) { return yy + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0"); };
    if (y == null) { y = +now.slice(0, 4); if (iso(y) > now) y--; }   // no year: the last time that date came around
    var t = new Date(Date.UTC(y, mo - 1, d)); if (y < 2015 || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return NaN;
    return iso(y);
  }
  function readImport(text, paid) {
    var rows = splitRows(text), cd = X().A.settings.carry_days || 90; if (!rows.length) return { error: "Paste at least one row." };
    var kinds = rows[0].map(colKind), cols, ignored = [], body = rows, names = { handle: "x_handle", spot: "spot", paid: "paid", needed: "still needed ($)", days: "days left", started: "started", cards: "cards" };
    if (rows[0].length > 1 && kinds.indexOf("handle") >= 0 && kinds.filter(Boolean).length > 1) {   // a header row
      cols = kinds.map(function (k, i) { if (!k || kinds.indexOf(k) !== i) { if (rows[0][i]) ignored.push(rows[0][i]); return null; } return k; }); body = rows.slice(1);
    } else {
      cols = ["handle", "spot", "paid"];
      if (rows.some(function (r) { return r.slice(3).join("").indexOf("=") >= 0; })) cols.push("cards"); else cols.push("needed", "started");
      cols = cols.slice(0, Math.max.apply(null, rows.map(function (r) { return r.length; })));
    }
    var bad = [], out = body.map(function (r, n) {
      var g = function (k) { var i = cols.indexOf(k); return i < 0 ? "" : (k === "cards" && i === cols.length - 1 ? r.slice(i).join(",") : r[i] || ""); };
      var o = { x_handle: g("handle").replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").replace(/[\/?].*$/, "").replace(/^@/, "").toLowerCase(), spot: g("spot"), paid: paid }, where = "Row " + (n + 1) + " (" + (g("handle") || "no handle") + "): ";
      var need = g("needed"), days = g("days"); if (/day/i.test(need)) { days = need; need = ""; }
      var pc = toMoney(g("paid")), nc = toMoney(need), dy = String(days).trim() ? parseInt(String(days).replace(/[^0-9]/g, ""), 10) : null, st = toDay(g("started"));
      if (pc !== pc) bad.push(where + "“" + g("paid") + "” isn’t a dollar amount."); if (nc !== nc) bad.push(where + "“" + need + "” isn’t a dollar amount."); if (st !== st) bad.push(where + "“" + g("started") + "” isn’t a date I can read. Try 11/3/2026."); if (dy !== dy || dy > cd) bad.push(where + "“" + days + "” isn’t between 0 and " + cd + " days.");
      if (pc != null) o.paid_cents = pc; if (nc != null) o.needed_cents = nc;
      if (st) o.started = st; else if (dy != null && dy === dy) o.started = new Date(Date.parse(todayET() + "T12:00:00Z") - (cd - dy) * 86400000).toISOString().slice(0, 10);
      if (cols.indexOf("cards") >= 0) o.cards = g("cards").split(";").map(function (c) { var i = c.lastIndexOf("="), l = (i < 0 ? c : c.slice(0, i)).trim(); return l ? { label: l, cents: i < 0 ? 0 : toMoney(c.slice(i + 1)) || 0 } : null; }).filter(Boolean);
      return o;
    });
    if (bad.length) return { error: "Fix these first, then check again. " + bad.slice(0, 8).join(" ") + (bad.length > 8 ? " And " + (bad.length - 8) + " more." : "") };
    if (!out.length) return { error: "There are column names but no rows under them." };
    return { rows: out, ignored: ignored, cols: cols.filter(Boolean).map(function (c) { return names[c]; }) };
  }
  async function checkImport() {
    K.impText = el("imp").value; K.impUnpaid = !el("imp-paid").checked;
    var r = readImport(K.impText, !K.impUnpaid); K.impRows = r.rows || null;
    if (r.error) K.impPlan = { error: r.error };
    else { var d = await X().sb.rpc("admin_import_stacks", { p_rows: r.rows, p_apply: false }); K.impPlan = d.error ? { error: d.error.message } : Object.assign({ ignored: r.ignored, cols: r.cols }, d.data); }
    var b = el("imp-plan"); if (b) b.innerHTML = planHTML();
  }
  function renderBuyers() {
    var m = main(); if (!m || window.BBAdmin.A.tab !== "buyers") return;
    var vips = K.buyers.filter(function (b) { return b.is_vip; }), def = X().A.settings.vip_limit_cents || 20000;
    if (!owner()) {   // a store sees who buys from it; VIP status, limits and blocks are site-wide, so only the owner changes them
      m.innerHTML = joinHTML() + cancelsHTML() + '<section class="panel bkp"><div class="row2"><h2>Your buyers (' + K.buyers.length + ')</h2></div><p class="note">Everyone who has claimed or bought in your store. Gold star VIPs and blocked buyers are set by ' + esc(X().A.settings.brick_name || "the site owner") + ' for the whole site.</p>'
        + (K.buyers.length ? '<div class="bktable"><table><thead><tr><th>Spot</th><th>Buyer</th><th>VIP</th><th class="r">Unpaid</th><th class="r">Paid stacks</th></tr></thead><tbody>'
          + K.buyers.map(function (b) { return '<tr><td class="mono">' + esc(b.spot || "—") + '</td><td><b>' + esc(b.handle) + '</b>' + (b.x_handle ? ' <small class="note">@' + esc(b.x_handle) + '</small>' : '') + '<br><small class="note">' + esc(b.email) + '</small></td><td>' + (b.is_vip ? '<span class="chip acc">★ VIP</span>' : '') + (b.blocked ? ' <span class="chip bad">blocked</span>' : '') + '</td><td class="r mono">' + money(b.unpaid_cents) + '</td><td class="r">' + b.paid_stacks + '</td></tr>'; }).join("") + '</tbody></table></div>'
          : '<p class="empty">No buyers yet. They show up here once they claim a card in one of your sales.</p>') + '</section>';
      return;
    }
    m.innerHTML = joinHTML() + cancelsHTML() + '<section class="panel bkp"><div class="row2"><h2>Buyers (' + K.buyers.length + ')</h2><span class="note">' + vips.length + ' gold star VIP' + (vips.length === 1 ? '' : 's') + '</span></div>'
      + (K.buyers.length ? '<div class="bktable"><table><thead><tr><th>Spot</th><th>Buyer</th><th>★ VIP</th><th class="r">Credit limit</th><th class="r">Using</th><th class="r">Unpaid</th><th class="r">Paid stacks</th><th>Blocked</th></tr></thead><tbody>'
        + K.buyers.map(function (b) { return '<tr data-user="' + b.user_id + '"><td><input class="bspot mono" value="' + esc(b.spot || "") + '" maxlength="8" placeholder="—" style="width:64px" aria-label="Stacking spot for ' + esc(b.handle) + '"></td><td><b>' + esc(b.handle) + '</b>' + (b.x_handle ? ' <small class="note">@' + esc(b.x_handle) + '</small>' : '') + '<br><small class="note">' + esc(b.email) + '</small></td>'
          + '<td><input type="checkbox" class="bvip"' + (b.is_vip ? ' checked' : '') + ' aria-label="Gold star VIP"></td><td class="r"><input class="blim" value="' + dollars(b.vip_limit_cents != null ? b.vip_limit_cents : def) + '" style="width:80px"' + (b.is_vip ? '' : ' disabled') + '></td><td class="r mono">' + (b.is_vip ? money(b.exposure_cents) : '—') + '</td><td class="r mono">' + money(b.unpaid_cents) + '</td><td class="r">' + b.paid_stacks + '</td><td><input type="checkbox" class="bblock"' + (b.blocked ? ' checked' : '') + ' aria-label="Blocked"></td></tr>'; }).join("") + '</tbody></table></div>' : '<p class="empty">No buyers yet.</p>')
      + '</section>'
      + spotsHTML() + importHTML()
      + '<section class="panel bkp"><h2>Feedback (' + K.feedback.filter(function (f) { return !f.done; }).length + ' new)</h2>' + (K.feedback.length ? K.feedback.map(function (f) { return '<div class="fbrow' + (f.done ? ' done' : '') + '"><div><b>' + esc(f.handle || "buyer") + '</b> <small class="note">' + new Date(f.created_at).toLocaleString() + '</small>' + (f.topic ? ' <span class="chip">' + esc(f.topic) + '</span>' : '') + '<p>' + esc(f.message) + '</p></div><button class="btn sm" data-bk="fb-done" data-id="' + f.id + '">' + (f.done ? 'Reopen' : 'Done') + '</button></div>'; }).join("") : '<p class="note">No feedback yet.</p>') + '</section>';
  }

  /* ---------- settings ---------- */
  function afterSettings(box) {
    if (!box || box.querySelector("#bk-settings")) return;
    var s = X().A.settings, sec = document.createElement("div");
    sec.id = "bk-settings";
    var num = function (k, label, money_) { return '<label class="field">' + label + '<input data-bs="' + k + '"' + (money_ ? ' data-money="1"' : '') + ' value="' + (money_ ? dollars(s[k]) : esc(s[k])) + '"></label>'; };
    sec.innerHTML = '<section class="panel" style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px"><h2>What buyers see</h2>'
      + '<div class="modepick">' + [["brick", "Brick Builder", "Stack sales with letter claims (Brick’s spec)."], ["bundles", "Bundle shop", "Buyers pick a bundle and fill it with cards."], ["both", "Let buyers choose", "The home page offers both."]].map(function (o) { return '<label class="modeopt' + (s.shop_mode === o[0] ? ' on' : '') + '"><input type="radio" name="shopmode" value="' + o[0] + '"' + (s.shop_mode === o[0] ? ' checked' : '') + '><b>' + o[1] + '</b><span class="note">' + o[2] + '</span></label>'; }).join("") + '</div></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px"><h2>Brick Builder rules</h2><div class="cols">'
      + '<label class="field">Site name<input data-bs="brick_name" value="' + esc(s.brick_name) + '"></label>' + num("deposit_cents", "Shipping deposit ($)", true) + num("free_ship_cents", "Free shipping at ($)", true) + num("pay_window_days", "Days to pay an invoice")
      + num("vip_limit_cents", "Gold star VIP credit limit ($)", true) + num("vip_after_paid", "Paid stacks to earn VIP (0 = only by hand)") + num("carry_days", "Days a non-VIP can carry a stack") + num("spots_per_letter", "Stacking spots per letter (A1–A20…)")
      + '<label class="field wide">Extra FAQ text<textarea data-bs="brick_faq" rows="3">' + esc(s.brick_faq || "") + '</textarea></label></div><p class="note">Payment handles (Venmo, Zelle, Cash App, PayPal) come from the Payment section below.</p></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px"><h2>Sellers and events</h2><p class="note">For multi-seller events like Hobby’s Christmas: each seller gets their own boards, prices, stacks, invoices and packing lists. Choose the seller and event when you create a stack sale.</p>'
      + '<div class="cols"><div><h3>Sellers</h3><ul class="plain">' + K.sellers.map(function (x) { return '<li>' + esc(x.name) + (x.handle ? ' <small class="note">@' + esc(x.handle) + '</small>' : '') + ' <button class="btn sm ghost" data-bk="del-seller" data-id="' + x.id + '">Remove</button></li>'; }).join("") + '</ul><div class="toolbar"><input id="ns-name" placeholder="Seller name"><input id="ns-handle" placeholder="X handle"><button class="btn sm" data-bk="add-seller">Add</button></div></div>'
      + '<div><h3>Events</h3><ul class="plain">' + K.events.map(function (x) { return '<li>' + esc(x.name) + ' <small class="note">' + esc(x.tag || "") + '</small> <button class="btn sm ghost" data-bk="del-event" data-id="' + x.id + '">Remove</button></li>'; }).join("") + '</ul><div class="toolbar"><input id="ne-name" placeholder="Event name"><input id="ne-tag" placeholder="#HMAS26"><button class="btn sm" data-bk="add-event">Add</button></div></div></div></section>';
    box.insertBefore(sec, box.firstChild);
    if (!K.seLoaded) { K.seLoaded = true; loadSales().then(function () { var old = el("bk-settings"); if (old && (K.sellers.length || K.events.length)) { old.remove(); afterSettings(box); } }); }
  }

  /* ---------- events ---------- */
  var timers = {};
  document.addEventListener("click", async function (e) {
    var t = e.target.closest("[data-bk]"); if (!t || t.disabled) return;
    var a = t.getAttribute("data-bk"), id = t.getAttribute("data-id"), sb = X().sb;
    if (a === "create") { newWizard(); takeDraft(); K.view = "create"; renderWizard(); }
    else if (a === "list") { if (K.view === "create") dropDraft(); K.view = "list"; K.wiz = null; K.pick = null; await loadSales(); renderSales(); }
    else if (a === "dup") { newWizard(K.sales.find(function (s) { return s.id === id; })); K.view = "create"; renderWizard(); }
    else if (a === "preset") { preset(+t.getAttribute("data-c")); keepDraft(); renderWizard(); }
    else if (a === "pick-folder") { el("bk-folder").click(); }
    else if (a === "pick-files") { el("bk-files").click(); }
    else if (a === "swap") { var it = K.wiz.items[+t.getAttribute("data-i")]; if (it.back) { var tmp = it.front; it.front = it.back; it.back = tmp; } renderWizard(); }
    else if (a === "mv") { var i = +t.getAttribute("data-i"), j = i + (+t.getAttribute("data-d")), its = K.wiz.items; if (j >= 0 && j < its.length) { var x = its[i]; its[i] = its[j]; its[j] = x; } renderWizard(); }
    else if (a === "rm") { K.wiz.items.splice(+t.getAttribute("data-i"), 1); renderWizard(); }
    else if (a === "save-sale") saveSale();
    else if (a === "layout") { K.wiz.layout = t.getAttribute("data-v"); wizItems(); keepDraft(); renderWizard(); }
    else if (a === "pg-adjust") adjustPage(+t.getAttribute("data-i"));
    else if (a === "pg-mv") { var pi = +t.getAttribute("data-i"), pj = pi + (+t.getAttribute("data-d")), pgs = K.wiz.pages; if (pj >= 0 && pj < pgs.length) { var px = pgs[pi]; pgs[pi] = pgs[pj]; pgs[pj] = px; } renderWizard(); }
    else if (a === "pg-rm") { var gone = K.wiz.pages.splice(+t.getAttribute("data-i"), 1)[0]; K.wiz.files = K.wiz.files.filter(function (f) { return f !== gone.file; }); renderWizard(); }
    else if (a === "open-sale") { K.saleId = id; K.view = "sale"; K.pick = null; await Promise.all([loadSaleDetail(), K.buyers.length ? null : loadBuyers()]); renderSale(); }
    else if (a === "copy-join") { var ji = el("bk-join"); try { await navigator.clipboard.writeText(ji.value); toast("Link copied."); } catch (er) { ji.select(); toast("Select the link and copy it."); } }
    else if (a === "pick" && K.bt.how === "hand" && stateOf(saleRow()) !== "closed") { K.bt.cards[id] = !K.bt.cards[id]; renderSale(); }   // choosing bounty cards
    else if (a === "pick") { K.pick = id; renderSale(); }
    else if (a === "unpick") { K.pick = null; renderSale(); }
    else if (a === "publish" || a === "unpublish") { if (a === "publish" && !canBePaid((K.sales.find(function (s) { return s.id === K.saleId; }) || {}).seller_id)) return; await sb.from("sales").update({ published: a === "publish" }).eq("id", K.saleId); await loadSales(); renderSale(); toast(a === "publish" ? "Published. Claims open at the open time." : "Unpublished: buyers can’t see it."); }
    else if (a === "close-now") {
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Confirm: close now"; return; }
      await sb.from("sales").update({ closes_at: new Date().toISOString() }).eq("id", K.saleId); await sb.rpc("close_due_sales"); await loadSales(); await loadSaleDetail(); renderSale(); toast("Closed. Winners are set and draft invoices are ready in Stacks.");
    }
    else if (a === "del-sale") { if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Confirm remove"; toast("This takes the sale and its unsold cards off the site. Buyers keep what they already won or bought. Tap again to confirm."); return; }
      t.disabled = true; var rd = await sb.rpc("remove_sale", { p_sale: id });
      if (rd.error) { t.disabled = false; toast(/still_running/.test(rd.error.message) ? "Close or unpublish this sale first." : rd.error.message); return; }
      K.view = "list"; await loadSales(); renderSales(); toast("Sale removed."); }
    else if (a === "edit-sale") { el("saleedit").innerHTML = editSaleHTML(saleRow()); }
    else if (a === "edit-cancel") { el("saleedit").innerHTML = ""; }
    else if (a === "edit-save") {
      var s0 = saleRow(), patch = { name: el("es-name").value.trim() || s0.name, opens_at: etToISO(el("es-opens").value), closes_at: etToISO(el("es-closes").value) };
      if (s0.format !== "full") lettersOf(s0.format).map(function (l) { return l.toLowerCase(); }).forEach(function (l) { patch["price_" + l + "_cents"] = X().toCents(el("es-" + l).value); }); else patch.price_full_cents = X().toCents(el("es-full").value);
      if (!patch.opens_at || !patch.closes_at || Date.parse(patch.closes_at) <= Date.parse(patch.opens_at)) { toast("Close must be after open."); return; }
      var ru = await sb.from("sales").update(patch).eq("id", K.saleId); if (ru.error) { toast(ru.error.message); return; } await loadSales(); renderSale(); toast("Saved.");
    }
    else if (a === "boardimgs") boardImages();
    else if (a === "bt-set") { K.bt[t.getAttribute("data-k")] = t.getAttribute("data-v"); renderSale(); }
    else if (a === "bt-add") { t.disabled = true; await addBounties(); t.disabled = false; }
    else if (a === "bt-remove") { var rbt = await sb.rpc("admin_remove_bounty", { p_id: id }); toast(rbt.error ? (/already_won/.test(rbt.error.message) ? "Someone just won it." : rbt.error.message) : "Bounty removed."); await loadSaleDetail(); renderSale(); }
    else if (a === "ci-blank") blankCSV();
    else if (a === "ci-check") { K.ci.text = el("ci-text").value; K.ci.open = true; K.ci.plan = infoCheck(); drawPlan(); }
    else if (a === "ci-cancel") { K.ci.plan = null; drawPlan(); }
    else if (a === "ci-save") { t.disabled = true; await saveInfo(t); }
    else if (a === "save-card") {
      var cc = K.detail.find(function (x) { return x.card_id === K.pick; }), ro = { board: cc.post, spot: cc.spot, back: "" }, bf = el("ci-back").files[0]; INFO.forEach(function (f) { ro[f[0]] = el("ci-" + f[0]).value.trim(); });
      if (bf || INFO.some(function (f) { return ro[f[0]] !== ((cc.info || {})[f[0]] || ""); })) {
        t.disabled = true; var ttl = el("cp-title").value.trim(), auto = ttl === (cc.title || ""), ri;
        try { if (bf) ro.back = await sendBack(bf); ri = await sb.rpc("admin_set_card_info", { p_sale: K.saleId, p_rows: [ro] }); } catch (er) { ri = { error: er }; }
        t.disabled = false; if (ri.error) { toast(infoErr(ri.error.message || String(ri.error))); return; }
        if (auto) { var r2 = await sb.from("sale_cards").select("title").eq("id", K.pick).single(); if (r2.data && el("cp-title")) el("cp-title").value = r2.data.title; }   // the title follows the details unless it was typed by hand
      }
      var rc = await sb.from("sale_cards").update({ title: el("cp-title").value.trim(), details: el("cp-details").value.trim(), location: el("cp-loc").value.trim() }).eq("id", K.pick); toast(rc.error ? rc.error.message : "Saved."); await loadSaleDetail(); renderSale(); }
    else if (a === "late-claim") { var u = el("lc-user").value; if (!u) { toast("Choose a buyer."); return; } var rl = await sb.rpc("admin_late_claim", { p_card: K.pick, p_user: u, p_letter: el("lc-letter").value }); toast(rl.error ? rl.error.message : "Late claim added. Make their invoice from Stacks."); await loadSaleDetail(); renderSale(); }
    // stacks
    else if (a === "ask-paid" || a === "ask-close") { K.ask = a.slice(4); drawBar(); }
    else if (a === "ask-no") { K.ask = null; drawBar(); }
    else if (a === "unpick") { K.sel = {}; K.ask = null; renderStacks(); }
    else if (a === "do-close") { t.disabled = true; await closeStacks(picked().map(function (s) { return s.stack_id; }), K.ask === "close"); }
    else if (a === "stack-reopen") { var ro = await sb.rpc("admin_reopen_stack", { p_stack: id }); toast(ro.error ? (/has_open_stack/.test(ro.error.message) ? "This buyer already started a new stack, so the old one stays in History." : ro.error.message) : "Reopened. Its invoices stay paid."); await loadStacks(); renderStacks(); }
    else if (a === "sfilter") { K.sel = {}; K.ask = null; K.filter = t.getAttribute("data-f"); renderStacks(); }
    else if (a === "stack") { K.stackId = id; renderStack(); }
    else if (a === "stacks-back") { K.stackId = null; K.drafts = null; await loadStacks(); renderStacks(); }
    else if (a === "stack-paid") await closeStacks([id], false);
    else if (a === "drafts") { var rd = await sb.from("invoices").select("*").eq("status", "draft").order("created_at"); K.drafts = rd.data || []; renderDrafts(); }
    else if (a === "send-all") { var rsa = await sb.rpc("admin_send_invoices", { p_ids: K.drafts.map(function (i) { return i.id; }) }); toast(rsa.error ? rsa.error.message : "Sent " + rsa.data + " invoices. Buyers see them in their account."); K.drafts = null; await loadStacks(); renderStacks(); }
    else if (a === "inv-save") {
      var box = t.closest(".invbox"), inv = findInv(id); if (!inv) return;
      inv.adjust_cents = Math.round(parseFloat(box.querySelector(".inv-adj").value || "0") * 100) || 0; inv.note = box.querySelector(".inv-note").value; inv.total_cents = invTotal(inv);
      var rv = await sb.from("invoices").update({ adjust_cents: inv.adjust_cents, note: inv.note, total_cents: inv.total_cents }).eq("id", id); toast(rv.error ? rv.error.message : "Invoice updated: " + money(inv.total_cents)); refreshInvView();
    }
    else if (a === "inv-send") { await sb.rpc("admin_send_invoices", { p_ids: [id] }); toast("Sent."); refreshInvView(); }
    else if (a === "inv-paid") { await sb.rpc("admin_mark_invoice_paid", { p_id: id }); toast("Marked paid."); refreshInvView(); }
    else if (a === "inv-void") { await sb.from("invoices").update({ status: "void" }).eq("id", id); toast("Voided."); refreshInvView(); }
    else if (a === "inv-email" || a === "inv-copy") {
      var iv = findInv(id), d = K.stack, prof = d && d.profile, srow = K.stacks.find(function (x) { return iv && x.stack_id === iv.stack_id; }) || {};
      var pr = prof || { handle: srow.handle, email: srow.email, invoice_email: srow.email }, txt = invText(iv, pr, (d && d.stack.code) || srow.code || "");
      if (a === "inv-copy") { try { await navigator.clipboard.writeText(txt); toast("Invoice text copied."); } catch (er) { toast("Couldn’t copy."); } }
      else location.href = "mailto:" + encodeURIComponent(pr.invoice_email || pr.email || "") + "?subject=" + encodeURIComponent("Invoice " + iv.number) + "&body=" + encodeURIComponent(txt);
    }
    else if (a === "make-inv") { var rm = await sb.rpc("admin_make_invoice", { p_stack: K.stackId }); toast(rm.error ? rm.error.message : rm.data ? "Draft invoice made." : "Nothing new to invoice."); renderStack(); }
    else if (a === "dep-paid") { await sb.from("stacks").update({ deposit_status: "paid" }).eq("id", K.stackId); toast("Deposit marked paid."); renderStack(); }
    else if (a === "shipped") { await sb.from("stacks").update({ status: "shipped", shipped_at: new Date().toISOString() }).eq("id", K.stackId); toast("Marked shipped."); renderStack(); }
    else if (a === "forfeit") {
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Confirm: forfeit + block"; toast("Forfeit: unpaid invoices are voided, the deposit is kept, cards go back to the archive, and the buyer is blocked."); return; }
      var rf = await sb.rpc("admin_forfeit_stack", { p_stack: K.stackId, p_block: true }); toast(rf.error ? rf.error.message : "Stack forfeited; buyer blocked."); K.stackId = null; await loadStacks(); renderStacks();
    }
    else if (a === "packing") packingList();
    else if (a === "csv") stacksCSV();
    // buyers
    else if (a === "cancels-reset") { t.disabled = true; var rcx = await sb.rpc("admin_reset_cancels", { p_user: id }); toast(rcx.error ? rcx.error.message : "They can cancel again."); await loadBuyers(); renderBuyers(); }
    else if (a === "spots-ask" || a === "spots-no") { K.askSpots = a === "spots-ask"; renderBuyers(); }
    else if (a === "spots-erase") { t.disabled = true; var re = await sb.rpc("admin_clear_spots"); K.askSpots = false; K.impPlan = null; toast(re.error ? re.error.message : "Erased " + re.data + " spots. Import your list below."); await loadBuyers(); renderBuyers(); }
    else if (a === "spots-undo") { t.disabled = true; var ru = await sb.rpc("admin_undo_clear_spots"); toast(ru.error ? ru.error.message : "Put back " + ru.data + " spots."); await loadBuyers(); renderBuyers(); }
    else if (a === "imp-check") { t.disabled = true; await checkImport(); t.disabled = false; }
    else if (a === "imp-cancel") { K.impPlan = null; K.impRows = null; el("imp-plan").innerHTML = ""; }
    else if (a === "import") {
      if (!K.impRows) return; t.disabled = true;
      var rim = await sb.rpc("admin_import_stacks", { p_rows: K.impRows, p_apply: true }); if (rim.error) { toast(rim.error.message); t.disabled = false; return; }
      toast("Imported " + rim.data.ready + (rim.data.ready === 1 ? " row." : " rows.")); K.impPlan = null; K.impRows = null; K.impText = ""; await loadBuyers(); renderBuyers();
    }
    else if (a === "imp-remove") {
      if (t.getAttribute("data-armed") !== "1") { t.setAttribute("data-armed", "1"); t.textContent = "Tap again to remove"; return; }
      var rr = await sb.from("imported_stacks").delete().eq("id", id); toast(rr.error ? rr.error.message : "Removed."); await loadBuyers(); renderBuyers();
    }
    else if (a === "fb-done") { var f = K.feedback.find(function (x) { return x.id === id; }); await sb.from("feedback").update({ done: !f.done }).eq("id", id); await loadBuyers(); renderBuyers(); }
    else if (a === "add-seller") { var nm = el("ns-name").value.trim(); if (!nm) return; await sb.from("sellers").insert({ name: nm, handle: el("ns-handle").value.trim().replace(/^@/, "") }); await loadSales(); var b1 = el("bk-settings"); if (b1) { b1.remove(); afterSettings(main()); } }
    else if (a === "del-seller" || a === "del-event") { await sb.from(a === "del-seller" ? "sellers" : "events").delete().eq("id", id); await loadSales(); var b2 = el("bk-settings"); if (b2) { b2.remove(); afterSettings(main()); } }
    else if (a === "add-event") { var en = el("ne-name").value.trim(); if (!en) return; await sb.from("events").insert({ name: en, tag: el("ne-tag").value.trim() }); await loadSales(); var b3 = el("bk-settings"); if (b3) { b3.remove(); afterSettings(main()); } }
  });
  function findInv(id) { var list = (K.stack && K.stack.invoices) || []; if (K.drafts) list = list.concat(K.drafts); return list.find(function (i) { return i.id === id; }); }
  async function refreshInvView() { if (K.drafts) { var rd = await X().sb.from("invoices").select("*").eq("status", "draft").order("created_at"); K.drafts = rd.data || []; renderDrafts(); } else renderStack(); }
  document.addEventListener("input", function (e) {
    var t = e.target, w = K.wiz, k = t.getAttribute && t.getAttribute("data-wz");
    if (t.getAttribute && t.getAttribute("data-bt")) { K.bt[t.getAttribute("data-bt")] = t.value; var ba = document.querySelector('[data-bk="bt-add"]'); if (ba && K.bt.how === "random") ba.textContent = "Pick " + (parseInt(K.bt.n, 10) || 0) + " at random"; return; }
    if (t.id === "ci-text") { K.ci.text = t.value; K.ci.open = true; if (K.ci.plan) { K.ci.plan = null; drawPlan(); } return; }
    if (t.id === "imp" || t.id === "imp-paid") { K.impText = el("imp").value; K.impUnpaid = !el("imp-paid").checked; K.impPlan = null; K.impRows = null; el("imp-plan").innerHTML = ""; return; }   // changed since the check
    if (k && w) {
      if (["a", "b", "c", "d", "full"].indexOf(k) >= 0) { w[k] = X().toCents(t.value); if (k === "a" || k === "full") { var g = gridFor(w[k]); if (g !== w.per) { w.per = g; var sel = document.querySelector('[data-wz="per"]'); if (sel) sel.value = String(g); } } }
      else if (k === "name" || k === "opens" || k === "closes") w[k] = t.value;
      keepDraft(); return;
    }
    var bs = t.getAttribute && t.getAttribute("data-bs");
    if (bs) { clearTimeout(timers[bs]); timers[bs] = setTimeout(function () { var p = {}; p[bs] = t.getAttribute("data-money") ? X().toCents(t.value) : /cents|days|paid|seconds|letter/.test(bs) ? parseInt(t.value, 10) || 0 : t.value; X().saveSettings(p); }, 500); }
  });
  document.addEventListener("change", async function (e) {
    var t = e.target, w = K.wiz, k = t.getAttribute && t.getAttribute("data-wz");
    if (k && w) {
      if (k === "format" || k === "per" || k === "seller_id" || k === "event_id") { w[k] = k === "per" ? +t.value : t.value; renderWizard(); }
      else if (k === "pairs" || k === "publish") { w[k] = t.checked; if (k === "pairs") wizItems(); renderWizard(); }
      keepDraft(); return;
    }
    if (t.id === "bk-folder" || t.id === "bk-files") { addFiles(t.files); t.value = ""; return; }
    if (t.getAttribute && t.getAttribute("data-pg") === "grid" && w) { var g = t.value.split("x"), pg = w.pages[+t.getAttribute("data-i")]; if (pg) findOnPage(pg, +g[0], +g[1]); return; }
    if (t.getAttribute && t.getAttribute("data-pg") === "grid-all" && w) {   // every photo already added, and any added later. Ones already on this grid keep their adjusted boxes
      var ga = t.value.split("x"); w.rows = +ga[0]; w.cols = +ga[1];
      w.pages.forEach(function (pg) { if (pg.rows !== w.rows || pg.cols !== w.cols) findOnPage(pg, w.rows, w.cols); }); keepDraft(); return;
    }
    if (t.name === "shopmode") { await X().saveSettings({ shop_mode: t.value }); toast(t.value === "brick" ? "Buyers now see Brick Builder." : t.value === "bundles" ? "Buyers now see the bundle shop." : "Buyers choose between Brick Builder and the bundle shop."); X().render(); return; }
    if (t.classList && t.classList.contains("btgiven")) { var bg = await X().sb.rpc("admin_bounty_given", { p_id: t.getAttribute("data-id"), p_given: t.checked }); if (bg.error) { t.checked = !t.checked; toast(bg.error.message); } else toast(t.checked ? "Marked sent. The buyer sees it too." : "Marked not sent."); return; }
    if (t.id === "pickall") { document.querySelectorAll(".pick").forEach(function (c) { c.checked = t.checked; K.sel[c.getAttribute("data-id")] = t.checked; }); K.ask = null; drawBar(); return; }
    if (t.classList && t.classList.contains("pick")) { K.sel[t.getAttribute("data-id")] = t.checked; K.ask = null; drawBar(); return; }
    if (t.id === "ci-csv") { var cf = t.files[0]; if (cf) { K.ci.text = (await cf.text()).replace(/^\uFEFF/, ""); el("ci-text").value = K.ci.text; K.ci.open = true; K.ci.plan = infoCheck(); drawPlan(); } t.value = ""; return; }
    if (t.id === "ci-backs") { K.ci.files = Array.prototype.slice.call(t.files); K.ci.text = el("ci-text").value; K.ci.open = true; if (K.ci.text.trim()) K.ci.plan = infoCheck(); renderSale(); return; }
    if (t.id === "imp-file") { var ff = t.files[0]; if (ff) { el("imp").value = await ff.text(); K.impPlan = null; await checkImport(); } return; }
    var row = t.closest && t.closest("tr[data-user]");
    if (row && t.classList.contains("bspot")) {
      var rs = await X().sb.rpc("admin_set_spot", { p_user: row.getAttribute("data-user"), p_spot: t.value });
      toast(rs.error ? (/spot_taken/.test(rs.error.message) ? "Someone else has that spot." : /bad_spot/.test(rs.error.message) ? "A spot is up to 8 letters and numbers, like B12." : rs.error.message) : "Spot saved."); await loadBuyers(); renderBuyers(); return;
    }
    if (row && (t.classList.contains("bvip") || t.classList.contains("bblock") || t.classList.contains("blim"))) {
      var uid = row.getAttribute("data-user"), patch = {};
      if (t.classList.contains("bvip")) patch.is_vip = t.checked;
      if (t.classList.contains("bblock")) patch.blocked = t.checked;
      if (t.classList.contains("blim")) patch.vip_limit_cents = X().toCents(t.value);
      var r = await X().sb.from("profiles").update(patch).eq("user_id", uid); toast(r.error ? r.error.message : "Saved."); await loadBuyers(); renderBuyers();
    }
  });
  function addFiles(list) {
    var w = K.wiz; if (!w) return;
    Array.prototype.forEach.call(list, function (f) { if (/^image\//.test(f.type)) w.files.push(f); });
    wizItems(); renderWizard();
  }
  // drop scans on the drop zone; drag tiles to reorder
  var dragFrom = null;
  document.addEventListener("dragstart", function (e) { var p = e.target.closest && e.target.closest(".pair"); if (p) { dragFrom = +p.getAttribute("data-i"); e.dataTransfer.effectAllowed = "move"; } });
  document.addEventListener("dragover", function (e) { if ((e.target.closest && e.target.closest("#bk-drop")) || (dragFrom != null && e.target.closest && e.target.closest(".pair"))) e.preventDefault(); });
  document.addEventListener("drop", function (e) {
    var d = e.target.closest && e.target.closest("#bk-drop");
    if (d) { e.preventDefault(); addFiles(e.dataTransfer.files); return; }
    var p = e.target.closest && e.target.closest(".pair");
    if (p && dragFrom != null) { e.preventDefault(); var to = +p.getAttribute("data-i"), its = K.wiz.items, x = its.splice(dragFrom, 1)[0]; its.splice(to, 0, x); dragFrom = null; renderWizard(); }
  });

  window.BBBrickAdmin = { render: render, reloadSellers: loadSales, paySaved: paySaved, afterSettings: afterSettings, _etToISO: etToISO, _isoToET: isoToET };
})();
