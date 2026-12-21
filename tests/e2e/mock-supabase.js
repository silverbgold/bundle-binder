// Test-only stand-in for supabase-js. Every call is forwarded to window.__sb (provided by the test runner),
// which runs it against a real Postgres loaded with schema.sql, as the signed-in user.
(function () {
  function uid() { return localStorage.getItem("mock-uid"); }
  function claims() {
    var md = {}; try { md = JSON.parse(localStorage.getItem("mock-meta") || "{}"); } catch (e) {}
    return { email: localStorage.getItem("mock-email") || "", is_anonymous: localStorage.getItem("mock-anon") === "1", user_metadata: md.user_metadata || {}, app_metadata: md.app_metadata || {} };
  }
  function call(p) { p.uid = uid(); p.claims = claims(); return window.__sb(p); }
  function users() { try { return JSON.parse(localStorage.getItem("mock-users") || "{}"); } catch (e) { return {}; } }
  function login(u, email, meta) { localStorage.setItem("mock-uid", u); localStorage.setItem("mock-anon", "0"); localStorage.setItem("mock-email", email || ""); localStorage.setItem("mock-meta", JSON.stringify(meta || {})); }
  function builder(table) {
    var q = { kind: "from", table: table, action: "select", columns: "*", filters: [], order: null, limit: null, single: false, values: null, returning: false };
    var b = {
      select: function (cols) { if (q.action === "select") q.columns = cols || "*"; else q.returning = true; return b; },
      eq: function (c, v) { q.filters.push({ op: "eq", col: c, val: v }); return b; },
      is: function (c, v) { q.filters.push({ op: "is", col: c, val: v }); return b; },
      neq: function (c, v) { q.filters.push({ op: "neq", col: c, val: v }); return b; },
      gt: function (c, v) { q.filters.push({ op: "gt", col: c, val: v }); return b; },
      in: function (c, v) { q.filters.push({ op: "in", col: c, val: v }); return b; },
      order: function (c, o) { q.order = { col: c, asc: !o || o.ascending !== false }; return b; },
      limit: function (n) { q.limit = n; return b; },
      single: function () { q.single = true; return b; },
      maybeSingle: function () { q.single = "maybe"; return b; },
      update: function (v) { q.action = "update"; q.values = v; return b; },
      insert: function (v) { q.action = "insert"; q.values = v; return b; },
      delete: function () { q.action = "delete"; return b; },
      then: function (res, rej) { return call(q).then(res, rej); }
    };
    return b;
  }
  var client = {
    auth: {
      getSession: async function () { var u = uid(); return { data: { session: u ? { user: { id: u, is_anonymous: localStorage.getItem("mock-anon") === "1", email: localStorage.getItem("mock-email"), user_metadata: (JSON.parse(localStorage.getItem("mock-meta") || "{}").user_metadata) || {} } } : null } }; },
      signInAnonymously: async function () { var u = crypto.randomUUID(); localStorage.setItem("mock-uid", u); localStorage.setItem("mock-anon", "1"); return { data: { user: { id: u } }, error: null }; },
      signInWithPassword: async function (c) {
        if (c.email === "seller@example.com" && c.password === "test-password") { login("00000000-0000-0000-0000-00000000000a", c.email); return { data: {}, error: null }; }
        var u = users()[c.email];
        if (u && u.pw === c.password) { login(u.id, c.email, { user_metadata: u.meta || {} }); return { data: { session: { user: { id: u.id } } }, error: null }; }
        return { data: null, error: { message: "Invalid login credentials" } };
      },
      signUp: async function (c) {
        var all = users(); if (all[c.email]) return { data: null, error: { message: "User already registered" } };
        var id = crypto.randomUUID(); all[c.email] = { id: id, pw: c.password, meta: (c.options && c.options.data) || {} }; localStorage.setItem("mock-users", JSON.stringify(all));
        if (localStorage.getItem("mock-confirm") === "1") return { data: { session: null, user: { id: id } }, error: null };
        login(id, c.email, { user_metadata: all[c.email].meta }); return { data: { session: { user: { id: id } }, user: { id: id } }, error: null };
      },
      // "Continue with X": the test sets mock-x to the X handle it wants to sign in as
      signInWithOAuth: async function () {
        var h = localStorage.getItem("mock-x"); if (!h) return { data: null, error: { message: "provider is not enabled" } };
        login(localStorage.getItem("mock-x-id") || crypto.randomUUID(), h.toLowerCase() + "@x.example", { app_metadata: { provider: "twitter" }, user_metadata: { user_name: h } });
        location.reload(); return { data: {}, error: null };
      },
      resetPasswordForEmail: async function (em) { localStorage.setItem("mock-reset", em); return { data: {}, error: null }; },
      resend: async function (c) { localStorage.setItem("mock-resent", (c && c.email) || ""); return { data: {}, error: null }; },
      updateUser: async function (c) {
        var all = users(), em = localStorage.getItem("mock-email");
        if (c.password && all[em]) { all[em].pw = c.password; localStorage.setItem("mock-users", JSON.stringify(all)); }
        return { data: { user: { id: localStorage.getItem("mock-uid") } }, error: null };
      },
      onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; },
      signOut: async function () { localStorage.removeItem("mock-uid"); localStorage.removeItem("mock-meta"); return { error: null }; }
    },
    from: builder,
    rpc: function (name, args) { return call({ kind: "rpc", name: name, args: args || {} }); },
    storage: { from: function () { return { upload: async function (path, blob) {
      // keep the bytes so the page can load the photo back (served by the test runner)
      if (blob && blob.arrayBuffer && window.__store) { var u8 = new Uint8Array(await blob.arrayBuffer()), bin = ""; for (var i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); await window.__store(path, btoa(bin)); }
      return { data: { path: path }, error: null };
    } }; } },
    functions: { invoke: function (name, opts) { return call({ kind: "fn", name: name, args: (opts && opts.body) || {} }); } }
  };
  window.supabase = { createClient: function () { return client; } };
})();
