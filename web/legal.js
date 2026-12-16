/* Terms and privacy pages: fill in the site name and the contact from the shop's settings. */
(function () {
  var cfg = window.BB_CONFIG || {};
  if (!cfg.supabaseUrl || /YOUR-PROJECT/.test(cfg.supabaseUrl)) return;
  fetch(cfg.supabaseUrl + "/rest/v1/settings?select=brick_name,contact&id=eq.1", { headers: { apikey: cfg.supabaseAnonKey, Authorization: "Bearer " + cfg.supabaseAnonKey } })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (rows) {
      var s = rows && rows[0]; if (!s) return;
      if (s.brick_name) document.querySelectorAll("[data-site]").forEach(function (el) { el.textContent = s.brick_name; });
      var c = String(s.contact || "").trim();
      if (c) document.querySelectorAll("[data-contact]").forEach(function (el) {
        el.textContent = "";
        if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c)) { var a = document.createElement("a"); a.href = "mailto:" + c; a.textContent = c; el.appendChild(document.createTextNode("email ")); el.appendChild(a); }
        else el.textContent = c;
        el.appendChild(document.createTextNode(", or use the Feedback tab on the site"));
      });
    })
    .catch(function () {});
})();
