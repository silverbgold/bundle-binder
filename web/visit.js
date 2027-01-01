// Adds one to today's visitor total the first time this browser opens the site each day (supabase/page_views.sql).
// Only the date is kept, in this browser; nothing about the visitor is sent. The total shows up in the owners' weekly summary, not on the site.
(function () {
  var c = window.BB_CONFIG || {}, KEY = "bb_visit";
  if (!/(^|\.)brickroomhq\.com$/.test(location.hostname) || navigator.webdriver) return;
  function count() {
    if (document.visibilityState !== "visible") return;
    try {
      var day = new Date().toLocaleDateString("en-US", { timeZone: "America/New_York" });
      if (localStorage.getItem(KEY) === day) return;
      localStorage.setItem(KEY, day);
    } catch (e) { return; }
    fetch(c.supabaseUrl + "/rest/v1/rpc/count_visitor", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", apikey: c.supabaseAnonKey }, body: "{}" }).catch(function () {});
  }
  count();
  document.addEventListener("visibilitychange", count);   // a tab left open overnight counts when it's looked at again
})();
