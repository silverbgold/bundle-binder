/* Brick Room — stores in the dashboard.
   "My store" (a store login): the store's name, web address, bio, logo, payment details and the Brick Room fee it owes.
   "Stores" (the owner): the house store's page, every store's sales and fees, and recording fee payments. */
(function () {
  "use strict";
  var X = function () { return window.BBAdmin; };
  var S = { fees: [], stores: [] };
  function esc(s) { return X().esc(s); }
  function money(c) { c = Math.round(c || 0); var n = Math.abs(c); return (c < 0 ? "-" : "") + "$" + Math.floor(n / 100).toLocaleString("en-US") + "." + String(n % 100).padStart(2, "0"); }
  function el(id) { return document.getElementById(id); }
  function toast(m) { X().toast(m); }
  function A() { return X().A; }
  function feePct() { var p = A().me && A().me.fee_pct; return p == null ? 3 : +p; }
  function siteName() { return A().settings.brick_name || "Brick Room"; }
  function pageLink(slug) { return slug ? new URL("s/" + slug, document.baseURI).href : ""; }
  function slugify(t) { return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30); }
  function mono(name) { var w = String(name || "?").replace(/['’]s\b/gi, "").match(/[A-Za-z0-9]+/g) || ["?"]; return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); }
  function logoHTML(path, name) {
    return path ? '<img class="stlogo" src="' + esc(X().imgUrl(path)) + '" alt="">' : '<span class="stlogo mono">' + esc(mono(name)) + '</span>';
  }
  function payLine(p) {
    p = p || {};
    return [p.venmo ? "Venmo @" + String(p.venmo).replace(/^@/, "") : "", p.cashapp ? "Cash App $" + String(p.cashapp).replace(/^\$/, "") : "", p.zelle ? "Zelle " + p.zelle : "", p.paypal ? "PayPal.me/" + p.paypal : ""].filter(Boolean).join(" · ");
  }
  function friendly(err) {
    var m = (err && err.message) || String(err);
    if (/sellers_slug_key|sellers_slug_uidx|duplicate key/.test(m)) return "That web address is taken. Try another.";
    if (/sellers_slug_ok/.test(m)) return "Web address: 2–30 lowercase letters, numbers or dashes.";
    return m;
  }
  var PAY = [["venmo", "Venmo username"], ["cashapp", "Cash App $cashtag"], ["zelle", "Zelle email or phone"], ["paypal", "PayPal.me username or email"], ["other", "Anything else (Apple Cash, check…)"]];

  /* ---------- how buyers pay ---------- */
  function hasPay(p) { return PAY.some(function (x) { return String((p || {})[x[0]] || "").trim(); }); }
  function myPay() { return (A().owner ? A().settings.pay : (A().store || {}).pay) || {}; }
  function payFields(p) { return PAY.map(function (x) { return '<label class="field">' + esc(x[1]) + '<input data-mp="' + x[0] + '" maxlength="200" value="' + esc(p[x[0]] || "") + '"></label>'; }).join(""); }
  function readPay() { var pay = {}; document.querySelectorAll("[data-mp]").forEach(function (i) { if (i.value.trim()) pay[i.getAttribute("data-mp")] = i.value.trim(); }); return pay; }
  // shown on the Stack sales page (open until something is filled in) and, while it's empty, above the new-sale form
  function payBox() {
    var p = myPay(), set = hasPay(p);
    return '<details class="panel paybox"' + (set ? '' : ' open') + '><summary><b>' + (set ? 'How buyers pay you' : 'Add how buyers pay you') + '</b> <span class="note">' + (set ? esc([payLine(p), p.other].filter(Boolean).join(" · ")) + ' · <u>Edit</u>' : 'You need at least one before you can publish a sale.') + '</span></summary>'
      + '<p class="note" style="margin:12px 0">Fill in every one you accept and leave the rest blank. Buyers see these on your invoices and pay you directly.' + (A().owner ? ' These are for ' + esc(siteName()) + '’s own sales. Each other store adds its own.' : '') + '</p><div class="cols">' + payFields(p) + '</div>'
      + '<div style="margin-top:12px"><button class="btn primary" data-st="save-pay">Save payment info</button></div></details>';
  }
  async function savePay() {
    var pay = readPay(), r;
    if (!hasPay(pay)) { toast("Fill in at least one way to pay you."); return; }
    if (A().owner) { r = await X().sb.from("settings").update({ pay: pay }).eq("id", 1); if (!r.error) A().settings.pay = pay; }
    else { r = await X().sb.from("sellers").update({ pay: pay }).eq("id", A().store.id).select().single(); if (!r.error) A().store = r.data; }
    if (r.error) { toast("Didn’t save: " + friendly(r.error)); return; }
    toast("Saved. Buyers see these on your invoices."); window.BBBrickAdmin.paySaved();
  }

  /* ---------- a store's own page ---------- */
  async function renderMine(box) {
    var me = A().store; if (!box || !me) return;
    box.innerHTML = '<p class="note">Loading…</p>';
    var r = await Promise.all([X().sb.from("sellers").select("*").eq("id", me.id).single(), X().sb.rpc("store_fees")]);
    if (r[0].data) { me = A().store = r[0].data; }
    var fee = (r[1].data || []).find(function (f) { return f.seller_id === me.id; }) || { sold_cents: 0, fee_cents: 0, paid_cents: 0, owed_cents: 0, payments: [] };
    var p = me.pay || {}, ownerPay = payLine(A().settings.pay), link = pageLink(me.slug);
    box.innerHTML = '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><div class="stprof">' + logoHTML(me.logo_path, me.name) + '<div><h2>' + esc(me.name) + '</h2>' + (link ? '<a href="' + esc(link) + '" target="_blank" rel="noopener" class="note">' + esc(link) + '</a>' : '') + '</div></div>'
      + '<p class="note">This is your store’s page on ' + esc(siteName()) + '. Buyers can browse every store; yours shows your name, bio and the stack sales you’re running.</p>'
      + '<div class="cols"><label class="field">Store name<input id="ms-name" maxlength="60" value="' + esc(me.name) + '"></label>'
      + '<label class="field">Web address (letters, numbers, dashes)<input id="ms-slug" maxlength="30" value="' + esc(me.slug) + '" placeholder="' + esc(slugify(me.name)) + '"></label>'
      + '<label class="field">X handle (optional)<input id="ms-handle" maxlength="40" value="' + esc(me.handle ? "@" + me.handle : "") + '" placeholder="@yourname"></label>'
      + '<label class="field wide">About your store<textarea id="ms-bio" rows="3" maxlength="400" placeholder="What you sell, where you ship, how fast…">' + esc(me.bio || "") + '</textarea></label>'
      + '<label class="field">Logo or photo<input id="ms-logo" type="file" accept="image/*"></label>' + (me.logo_path ? '<div><button class="btn sm ghost" data-st="rm-logo">Remove logo</button></div>' : '') + '</div>'
      + '<h3>How your buyers pay you</h3><p class="note">These go on your invoices. Buyers pay you directly.</p><div class="cols">'
      + payFields(p) + '</div>'
      + '<div><button class="btn primary" data-st="save-mine">Save store</button></div></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:10px"><h2>' + esc(siteName()) + ' fee</h2>'
      + '<p class="note">' + esc(siteName()) + ' keeps ' + feePct() + '% of the card total on each invoice you send (not shipping or deposits). Pay it to ' + esc(siteName()) + (ownerPay ? ': <b>' + esc(ownerPay) + '</b>' : '') + '. Payments you send show up here once they’re recorded.</p>'
      + '<div class="boxstats"><span><b>' + money(fee.sold_cents) + '</b> invoiced</span><span><b>' + money(fee.fee_cents) + '</b> fee</span><span><b>' + money(fee.paid_cents) + '</b> paid</span><span><b>' + money(Math.max(0, fee.owed_cents)) + '</b> owed</span></div>'
      + (fee.payments.length ? '<ul class="plain">' + fee.payments.map(function (x) { return '<li>' + money(x.cents) + ' · ' + esc(new Date(x.paid_at).toLocaleDateString()) + (x.note ? ' · ' + esc(x.note) : '') + '</li>'; }).join("") + '</ul>' : '')
      + '</section>';
  }
  async function saveMine() {
    var me = A().store, sb = X().sb, slug = slugify(el("ms-slug").value || el("ms-name").value), pay = readPay();
    var patch = { name: el("ms-name").value.trim() || me.name, slug: slug, handle: el("ms-handle").value.trim().replace(/^@/, ""), bio: el("ms-bio").value.trim(), pay: pay };
    var f = el("ms-logo").files[0];
    try { if (f) patch.logo_path = await X().uploadPhoto(f, 600); } catch (e) { toast("Couldn’t upload the logo: " + friendly(e)); return; }
    var r = await sb.from("sellers").update(patch).eq("id", me.id).select().single();
    if (r.error) { toast("Didn’t save: " + friendly(r.error)); return; }
    A().store = r.data; toast("Saved. Your store page is updated."); X().render();
  }

  /* ---------- the owner: every store ---------- */
  async function renderAll(box) {
    if (!box) return;
    box.innerHTML = '<p class="note">Loading…</p>';
    var sb = X().sb, r = await Promise.all([sb.rpc("store_fees"), sb.from("sellers").select("*").order("name"), sb.from("seller_applications").select("*").neq("status", "approved").order("created_at", { ascending: false }), sb.rpc("can_review_apps")]);
    if (r[0].error) { box.innerHTML = '<p class="warn">Couldn’t load stores: ' + esc(r[0].error.message) + '</p>'; return; }
    S.fees = r[0].data || []; S.stores = r[1].data || []; S.apps = r[2].error || r[3].error || !r[3].data ? null : (r[2].data || []);   // only the owner who reviews applications sees them
    var s = A().settings, tot = S.fees.reduce(function (t, f) { t.sold += f.sold_cents; t.fee += f.fee_cents; t.paid += f.paid_cents; t.owed += Math.max(0, f.owed_cents); return t; }, { sold: 0, fee: 0, paid: 0, owed: 0 });
    box.innerHTML = appsHTML() + '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Stores</h2>'
      + '<p class="note">Each store runs its own stack sales, stacks and invoices, and buyers pay the store directly. ' + esc(siteName()) + ' keeps a fee on the card total of every invoice a store sends; stores pay it to you. To add a store, ' + (S.apps ? 'share the registration link above and approve the application, or ' : '') + 'invite someone from Settings → Seller logins.</p>'
      + '<div class="boxstats"><span><b>' + money(tot.sold) + '</b> invoiced by stores</span><span><b>' + money(tot.fee) + '</b> fees</span><span><b>' + money(tot.paid) + '</b> paid to you</span><span><b>' + money(tot.owed) + '</b> owed</span></div>'
      + (S.fees.length ? '<div class="bktable"><table><thead><tr><th>Store</th><th class="r">Invoiced</th><th class="r">Fee</th><th class="r">Paid</th><th class="r">Owed</th><th>Record a payment</th><th>Shown to buyers</th></tr></thead><tbody>'
        + S.fees.map(function (f) {
          var st = S.stores.find(function (x) { return x.id === f.seller_id; }) || {};
          return '<tr><td><b>' + esc(f.name) + '</b>' + (f.slug ? '<br><a class="note" href="' + esc(pageLink(f.slug)) + '" target="_blank" rel="noopener">/s/' + esc(f.slug) + '</a>' : '') + (hasPay(st.pay) ? '' : '<br><span class="chip warn">No payment info yet</span>') + '</td><td class="r mono">' + money(f.sold_cents) + '</td><td class="r mono">' + money(f.fee_cents) + '</td><td class="r mono">' + money(f.paid_cents) + '</td><td class="r mono"><b>' + money(Math.max(0, f.owed_cents)) + '</b></td>'
            + '<td><span class="acts1"><input class="fp-amt" data-id="' + f.seller_id + '" inputmode="decimal" placeholder="$" style="width:70px" value="' + (f.owed_cents > 0 ? (f.owed_cents / 100).toFixed(2) : '') + '"><input class="fp-note" data-id="' + f.seller_id + '" placeholder="note (e.g. Venmo)" style="width:120px"><button class="btn sm" data-st="fee-paid" data-id="' + f.seller_id + '">Record</button></span></td>'
            + '<td><input type="checkbox" data-st="active" data-id="' + f.seller_id + '"' + (st.active !== false ? ' checked' : '') + ' aria-label="Show ' + esc(f.name) + ' to buyers"></td></tr>';
        }).join("") + '</tbody></table></div>' : '<p class="empty">No stores yet. Invite a seller to run their own store from Settings → Seller logins.</p>')
      + '<label class="field" style="max-width:220px">Fee (% of each invoice’s card total)<input id="st-fee" type="number" min="0" max="50" step="0.5" value="' + esc(s.platform_fee_pct != null ? s.platform_fee_pct : 3) + '"></label>'
      + '<p class="note">Changing the fee applies to invoices made from now on; ones already made keep their fee.</p><div><button class="btn sm" data-st="save-fee">Save fee</button></div></section>'
      + '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Your store page</h2><div class="stprof">' + logoHTML(s.house_logo, s.house_name || siteName()) + '<div><h3>' + esc(s.house_name || siteName()) + '</h3>' + (s.house_slug ? '<a class="note" href="' + esc(pageLink(s.house_slug)) + '" target="_blank" rel="noopener">' + esc(pageLink(s.house_slug)) + '</a>' : '') + '</div></div>'
      + '<p class="note">Sales with no store chosen are yours. Buyers see your store first in the store list. It pays no fee.</p>'
      + '<div class="cols"><label class="field">Store name<input id="hs-name" maxlength="60" value="' + esc(s.house_name || "") + '" placeholder="' + esc(siteName()) + '"></label><label class="field">Web address<input id="hs-slug" maxlength="30" value="' + esc(s.house_slug || "") + '"></label>'
      + '<label class="field wide">About your store<textarea id="hs-bio" rows="3" maxlength="400">' + esc(s.house_bio || "") + '</textarea></label><label class="field">Logo or photo<input id="hs-logo" type="file" accept="image/*"></label></div>'
      + '<div><button class="btn primary" data-st="save-house">Save store page</button></div></section>';
  }

  function joinLink() { return location.origin + location.pathname.replace(/[^/]*$/, "") + "join"; }
  function appsHTML() {
    if (!S.apps) return "";   // seller_applications.sql not run yet
    var pend = S.apps.filter(function (x) { return x.status === "pending"; }), dec = S.apps.filter(function (x) { return x.status === "declined"; });
    return '<section class="panel" style="display:flex;flex-direction:column;gap:12px"><h2>Seller applications' + (pend.length ? ' (' + pend.length + ')' : '') + '</h2>'
      + '<p class="note">Share this registration link with sellers. They apply with their name and store name; you approve them here, and their store is made automatically.</p>'
      + '<div class="acts1"><input id="st-join" readonly value="' + esc(joinLink()) + '" style="flex:1;min-width:220px" aria-label="Seller registration link"><button class="btn sm" data-st="copy-join">Copy link</button></div>'
      + (pend.length ? '<div class="bktable"><table><thead><tr><th>Applicant</th><th>Store</th><th>What they sell</th><th>Applied</th><th></th></tr></thead><tbody>'
        + pend.map(function (x) {
          return '<tr><td><b>' + esc(x.name || "—") + '</b><br><span class="note">' + esc(x.email) + '</span></td><td>' + esc(x.store_name) + '</td><td>' + esc(x.about || "") + '</td><td class="note">' + esc(new Date(x.created_at).toLocaleDateString()) + '</td>'
            + '<td><span class="acts1"><button class="btn sm primary" data-st="app-ok" data-id="' + x.id + '">Approve</button><button class="btn sm ghost" data-st="app-no" data-id="' + x.id + '">Decline</button></span></td></tr>';
        }).join("") + '</tbody></table></div>' : '<p class="empty">No applications waiting.</p>')
      + (dec.length ? '<p class="note">Declined: ' + dec.map(function (x) { return esc(x.store_name) + ' (' + esc(x.email) + ') <a href="javascript:void 0" data-st="app-ok" data-id="' + x.id + '">approve</a>'; }).join(" · ") + '</p>' : '')
      + '</section>';
  }

  document.addEventListener("click", async function (e) {
    var t = e.target.closest("[data-st]"); if (!t || !window.BBAdmin) return;
    var a = t.getAttribute("data-st"), id = t.getAttribute("data-id"), sb = X().sb;
    if (a === "copy-join") { var ji = el("st-join"); try { await navigator.clipboard.writeText(ji.value); toast("Link copied."); } catch (er) { ji.select(); toast("Select the link and copy it."); } }
    else if (a === "app-ok" || a === "app-no") {
      var ap = (S.apps || []).find(function (x) { return x.id === id; }) || {};
      if (a === "app-no" && !confirm("Decline " + (ap.store_name || "this application") + "?")) return;
      t.disabled = true;
      var rv = await sb.rpc("review_seller_application", { p_id: id, p_approve: a === "app-ok" });
      if (rv.error) { t.disabled = false; toast("Didn’t save: " + rv.error.message); return; }
      toast(a === "app-ok" ? "Approved. " + (ap.store_name || "The store") + " can sign in now." : "Declined.");
      if (a === "app-ok" && window.BBBrickAdmin) { try { await window.BBBrickAdmin.reloadSellers(); } catch (er) {} }
      renderAll(el("main"));
    }
    else if (a === "save-pay") { t.disabled = true; await savePay(); t.disabled = false; }
    else if (a === "save-mine") { t.disabled = true; await saveMine(); t.disabled = false; }
    else if (a === "rm-logo") { var rl = await sb.from("sellers").update({ logo_path: "" }).eq("id", A().store.id); if (rl.error) toast(rl.error.message); renderMine(el("main")); }
    else if (a === "fee-paid") {
      var amt = X().toCents((document.querySelector('.fp-amt[data-id="' + id + '"]') || {}).value || ""), note = (document.querySelector('.fp-note[data-id="' + id + '"]') || {}).value || "";
      if (!amt) { toast("Type the amount they paid."); return; }
      var rp = await sb.rpc("record_fee_payment", { p_seller: id, p_cents: amt, p_note: note });
      toast(rp.error ? "Didn’t record: " + rp.error.message : "Recorded " + money(amt) + "."); renderAll(el("main"));
    }
    else if (a === "save-fee") { var pct = parseFloat(el("st-fee").value); if (!(pct >= 0 && pct <= 50)) { toast("Fee must be 0–50%."); return; } await X().saveSettings({ platform_fee_pct: pct }); if (A().me) A().me.fee_pct = pct; toast("Fee saved: " + pct + "%."); }
    else if (a === "save-house") {
      var patch = { house_name: el("hs-name").value.trim(), house_slug: slugify(el("hs-slug").value) || "brick", house_bio: el("hs-bio").value.trim() }, f = el("hs-logo").files[0];
      if (S.stores.some(function (x) { return x.slug === patch.house_slug; })) { toast("A store already uses that web address."); return; }
      try { if (f) patch.house_logo = await X().uploadPhoto(f, 600); } catch (er) { toast("Couldn’t upload the logo: " + friendly(er)); return; }
      await X().saveSettings(patch); toast("Saved your store page."); renderAll(el("main"));
    }
  });
  document.addEventListener("change", async function (e) {
    var t = e.target.closest('[data-st="active"]'); if (!t) return;
    var r = await X().sb.from("sellers").update({ active: t.checked }).eq("id", t.getAttribute("data-id"));
    toast(r.error ? "Didn’t save: " + r.error.message : t.checked ? "Store shown to buyers." : "Store hidden from the store list.");
  });

  window.BBStores = { renderMine: renderMine, renderAll: renderAll, payBox: payBox, hasPay: hasPay };
})();
