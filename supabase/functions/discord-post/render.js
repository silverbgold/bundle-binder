// Turns one waiting item into a Discord message. <t:…> shows the time in each reader's own time zone.
const c = (v) => v < 100 && v % 100 ? v + "¢" : "$" + (v / 100).toFixed(2).replace(/\.00$/, "");
const money = (v) => "$" + (Number(v || 0) / 100).toFixed(2);
const at = (t, f) => "<t:" + Math.floor(new Date(t).getTime() / 1000) + ":" + f + ">";
const txt = (s, n) => { s = String(s ?? "").replace(/([\\*_~`|>\[\]()#])/g, "\\$1").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

export function render(kind, d, site) {
  const drop = (title, lines) => ({ embeds: [{ title: title.slice(0, 250), url: site, color: 0xE3B95B, description: lines.filter(Boolean).join("\n") }] });
  const own = (title, lines) => ({ embeds: [{ title, url: site + "/seller/", color: 0x8E9BFF, description: lines.filter(Boolean).join("\n").slice(0, 3900) }] });
  if (kind === "test_drops") return drop("Brick Room is connected", ["New drops, openings and last calls will show up here."]);
  if (kind === "test_owner") return own("Brick Room owner alerts are connected", ["Seller applications, feedback and the weekly summary will show up here."]);
  if (!d) return null;
  const prices = d.format === "full" ? c(d.full) + " a card" : ["a", "b", "c", "d"].map((l) => l.toUpperCase() + " " + c(d[l] ?? 0)).join(" · "), by = d.store ? "By " + txt(d.store, 100) : "";
  if (kind === "scheduled") return drop("New drop: " + d.name, [by, "Opens " + at(d.opens_at, "F") + " (" + at(d.opens_at, "R") + ")", d.cards + " cards · " + prices, `[Get your account ready](${site})`]);
  if (kind === "opened") return drop("Open now: " + d.name, [by, d.cards + " cards · " + prices, "Closes " + at(d.closes_at, "F"), `[Start claiming](${site})`]);
  if (kind === "last_call") return drop("Last call: " + d.name, [by, "Closes " + at(d.closes_at, "R"), d.left + " cards still unclaimed", `[Claim before it closes](${site})`]);
  if (kind === "application") return own("New seller application", [txt(d.name, 100) + (d.store ? " wants to open " + txt(d.store, 100) : ""), "Review it in your dashboard."]);
  if (kind === "feedback") return own("New feedback" + (d.topic ? ": " + d.topic : ""), [txt(d.message, 1500), d.handle ? "From " + txt(d.handle, 60) : ""]);
  if (kind === "weekly") return own("Weekly summary", [d.week.new_buyers + " new buyers · " + d.week.claims + " claims · " + d.week.cards_sold + " cards sold", money(d.week.invoiced_cents) + " invoiced · " + money(d.week.paid_cents) + " received",
    d.feedback.length ? "\n**Most requested**" : "", ...d.feedback.slice(0, 5).map((f) => f.people + (f.people === 1 ? " person: " : " people: ") + txt(f.message, 200))]);
  return null;
}
