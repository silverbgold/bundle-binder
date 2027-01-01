// Turns weekly_summary()'s numbers into the email.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (c) => "$" + (Number(c || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (t, o) => new Date(t).toLocaleString("en-US", Object.assign({ timeZone: "America/New_York", month: "short", day: "numeric" }, o || {}));
const cut = (s, n) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const people = (n) => n + (n === 1 ? " person" : " people");

export const KPIS = [["new_buyers", "New buyers"], ["active_buyers", "Buyers who claimed"], ["claims", "Claims"], ["sales_closed", "Stack sales closed"], ["cards_sold", "Cards sold"],
  ["invoiced_cents", "Invoiced", 1], ["paid_cents", "Payments received", 1], ["fee_cents", "Your store fees", 1], ["applications", "Seller applications"], ["feedback", "Feedback messages"]];

// visitors each day: a device counts once a day. Days before counting began are blank.
const has = (x) => x !== null && x !== undefined, avg = (l) => { const v = (l || []).filter((x) => has(x.visitors)); return v.length ? Math.round(v.reduce((t, x) => t + Number(x.visitors), 0) / v.length) : null; };
const date = (s) => new Date(s + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

export function render(d, site, preview) {
  const range = day(d.from) + " – " + day(new Date(new Date(d.to).getTime() - 1));
  const val = (o, k) => k[2] ? money(o[k[0]]) : String(o[k[0]] ?? 0);
  const change = (k) => { const x = Number(d.week[k[0]] || 0) - Number(d.before[k[0]] || 0); return !x ? "same" : (x > 0 ? "▲ " : "▼ ") + (k[2] ? money(Math.abs(x)) : Math.abs(x)); };
  const color = (k) => { const x = Number(d.week[k[0]] || 0) - Number(d.before[k[0]] || 0); return x > 0 ? "#1B7F4B" : x < 0 ? "#B3372F" : "#777"; };
  const n = d.now, fb = d.feedback || [], shown = fb.slice(0, 15);
  const vis = (d.visits || []).some((v) => has(v.visitors) || has(v.home_views)) ? d.visits : [], a = avg(d.visits), b = avg(d.visits_before);
  const visLine = a === null ? "" : `Average ${a} a day` + (b === null ? "." : `, compared with ${b} the week before.`);
  const todo = [];
  if (n.pending_applications) todo.push(n.pending_applications + " seller application" + (n.pending_applications === 1 ? "" : "s") + " waiting for you");
  if (n.unpaid) todo.push(n.unpaid + " unpaid invoice" + (n.unpaid === 1 ? "" : "s") + " (" + money(n.unpaid_cents) + ")" + (n.overdue ? ", " + n.overdue + " overdue" : ""));
  const h2 = (t) => `<h2 style="font-size:16px;margin:28px 0 8px">${t}</h2>`, td = "padding:8px 0;border-bottom:1px solid #E6E8EE;font-size:14px;";
  const meta = (f) => [f.topic, f.new_this_week ? f.new_this_week + " new this week" : "", (f.handles || []).slice(0, 5).join(", ") + ((f.handles || []).length > 5 ? "…" : "")].filter(Boolean).join(" · ");
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;color:#151A2D;padding:8px">
<h1 style="font-size:22px;margin:0">Brick Room weekly summary</h1><p style="margin:4px 0 0;color:#666">${esc(range)}${preview ? " · preview" : ""}</p>
<table role="presentation" width="100%" style="border-collapse:collapse;margin-top:16px"><tr><th align="left" style="${td}color:#666">This week</th><th align="right" style="${td}"></th><th align="right" style="${td}color:#666">Week before</th><th align="right" style="${td}color:#666">Change</th></tr>
${KPIS.map((k) => `<tr><td style="${td}">${k[1]}</td><td align="right" style="${td}font-weight:700">${val(d.week, k)}</td><td align="right" style="${td}color:#666">${val(d.before, k)}</td><td align="right" style="${td}color:${color(k)}">${change(k)}</td></tr>`).join("\n")}</table>
<p style="font-size:14px;color:#444">In total: <b>${n.buyers}</b> buyers and <b>${n.stores}</b> seller store${n.stores === 1 ? "" : "s"}.</p>
${vis.length ? h2("Visitors each day") + `<table role="presentation" width="100%" style="border-collapse:collapse"><tr><th align="left" style="${td}color:#666">Day</th><th align="right" style="${td}color:#666">Visitors</th><th align="right" style="${td}color:#666">Home page views</th></tr>${vis.map((v) => `<tr><td style="${td}">${esc(date(v.day))}</td><td align="right" style="${td}font-weight:700">${has(v.visitors) ? Number(v.visitors) : "–"}</td><td align="right" style="${td}color:#666">${has(v.home_views) ? Number(v.home_views) : "–"}</td></tr>`).join("")}</table><p style="font-size:12px;color:#777">${visLine} Each phone or computer counts once a day. A dash means that day wasn’t counted.</p>` : ""}
${todo.length ? h2("Needs your attention") + `<ul style="font-size:14px;padding-left:20px;margin:0">${todo.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
${h2("What people are asking for")}
${shown.length ? `<table role="presentation" width="100%" style="border-collapse:collapse">${shown.map((f) => `<tr><td valign="top" width="84" style="${td}font-weight:700">${people(f.people)}</td><td style="${td}">${esc(cut(f.message, 280))}<br><span style="color:#777;font-size:12px">${esc(meta(f))}</span></td></tr>`).join("")}</table><p style="font-size:12px;color:#777">${fb.length > 15 ? (fb.length - 15) + " more in your dashboard. " : ""}Similar messages are grouped by the words they share, so check the full list under Buyers → Feedback. Marking one Done removes it from here.</p>` : `<p style="font-size:14px;color:#666">No open feedback.</p>`}
${d.stores.length ? h2("Sales by store") + `<table role="presentation" width="100%" style="border-collapse:collapse">${d.stores.map((s) => `<tr><td style="${td}">${esc(s.name)}</td><td align="right" style="${td}color:#666">${s.invoices} invoice${s.invoices === 1 ? "" : "s"}</td><td align="right" style="${td}font-weight:700">${money(s.invoiced_cents)}</td></tr>`).join("")}</table>` : ""}
${d.upcoming.length ? h2("Open now or coming up") + `<ul style="font-size:14px;padding-left:20px;margin:0">${d.upcoming.map((s) => `<li><b>${esc(s.name)}</b>: ${esc(day(s.opens_at, { hour: "numeric", minute: "2-digit" }))} to ${esc(day(s.closes_at, { hour: "numeric", minute: "2-digit" }))} ET</li>`).join("")}</ul>` : ""}
<p style="margin:28px 0"><a href="${esc(site)}/seller/" style="background:#D9A93E;color:#151A2D;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Open your dashboard</a></p></div>`;
  const text = ["Brick Room weekly summary", range, "", ...KPIS.map((k) => `${k[1]}: ${val(d.week, k)} (week before: ${val(d.before, k)})`), "", `In total: ${n.buyers} buyers, ${n.stores} seller stores`,
    ...(vis.length ? ["", "Visitors each day", ...vis.map((v) => `- ${date(v.day)}: ${has(v.visitors) ? v.visitors : "not counted"}`), ...(visLine ? [visLine] : [])] : []),
    ...(todo.length ? ["", "Needs your attention", ...todo.map((t) => "- " + t)] : []), "", "What people are asking for", ...(shown.length ? shown.map((f) => `- ${people(f.people)}: ${cut(f.message, 280)}`) : ["No open feedback."]),
    ...(d.stores.length ? ["", "Sales by store", ...d.stores.map((s) => `- ${s.name}: ${money(s.invoiced_cents)}`)] : []), "", site + "/seller/"].join("\n");
  return { subject: `${preview ? "Preview: " : ""}Brick Room week in review, ${range}`, html, text };
}
