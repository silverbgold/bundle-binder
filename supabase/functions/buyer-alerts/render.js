// One email with everything new for one buyer.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function render(m, site) {
  const a = m.alerts, stop = `${site}/brick.html?stopalerts=${m.token}`, one = a.length === 1;
  const subject = (one ? a[0].title : `${a.length} updates from Brick Room`).replace(/[\r\n]+/g, " ").slice(0, 150);
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1a1a1a"><h2 style="margin:0 0 16px">Brick Room</h2>`
    + a.map((x) => `<div style="padding:12px 0;border-bottom:1px solid #ddd"><b>${esc(x.title)}</b><br>${esc(x.body)}</div>`).join("")
    + `<p style="margin:20px 0"><a href="${site}" style="background:#e3b95b;color:#14100a;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Open Brick Room</a></p>`
    + `<p style="font-size:12px;color:#666">You chose these emails in your Alerts tab. <a href="${esc(stop)}" style="color:#666">Stop these emails</a></p></div>`;
  const text = a.map((x) => x.title + "\n" + x.body).join("\n\n") + `\n\nOpen Brick Room: ${site}\nStop these emails: ${stop}`;
  return { subject, html, text };
}
