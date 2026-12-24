// Turns one waiting item into a Discord message. <t:…> shows the time in each reader's own time zone.
const c = (v) => v < 100 && v % 100 ? v + "¢" : "$" + (v / 100).toFixed(2).replace(/\.00$/, "");
const money = (v) => "$" + (Number(v || 0) / 100).toFixed(2);
const at = (t, f) => "<t:" + Math.floor(new Date(t).getTime() / 1000) + ":" + f + ">";
const txt = (s, n) => { s = String(s ?? "").replace(/([\\*_~`|>\[\]()#])/g, "\\$1").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

export function render(kind, d, site) {
  // banner on top, facts in columns, a button, then up to four photos of the boards (embeds that share a url show as one gallery)
  const drop = (title, banner, text, fields, button, photos) => ({
    embeds: [{ title: title.slice(0, 250), url: site, color: { "new-drop": 0xE3B95B, "open-now": 0x3EE58C, "last-call": 0xFF5C5C }[banner], description: text, image: { url: `${site}/discord/${banner}.png` },
      fields: fields.filter((f) => f[1]).map((f) => ({ name: f[0], value: f[1], inline: !f[2] })), footer: { text: "Brick Room · brickroomhq.com", icon_url: `${site}/discord/logo.png` } },
      ...(photos || []).map((u) => ({ url: site + "/#boards", color: 0x3EE58C, image: { url: u } }))],
    components: [{ type: 1, components: [{ type: 2, style: 5, label: button, url: site }] }] });
  const own = (title, lines) => ({ embeds: [{ title, url: site + "/seller/", color: 0x8E9BFF, description: lines.filter(Boolean).join("\n").slice(0, 3900) }] });
  if (kind === "test_drops") return drop("Brick Room is connected", "new-drop", "New drops, openings and last calls will show up here.", [], "Open Brick Room");
  if (kind === "test_owner") return own("Brick Room owner alerts are connected", ["Seller applications, feedback and the weekly summary will show up here."]);
  if (!d) return null;
  if (kind === "notice") return { embeds: [{ title: String(d.title || "Brick Room").slice(0, 250), url: site, color: 0x3EE58C, description: String(d.text || "").slice(0, 1500), footer: { text: "Brick Room · brickroomhq.com", icon_url: `${site}/discord/logo.png` } }],
    components: [{ type: 1, components: [{ type: 2, style: 5, label: String(d.button || "Open Brick Room").slice(0, 80), url: site }] }] };
  const full = d.format === "full", keys = { ab: "ab", abc: "abc", abck: "abck" }[d.format] || "abcd", list = full ? [d.full] : [...keys].map((l) => d[l]), low = c(Math.min(...list));
  const prices = full ? "**" + c(d.full) + "** a card" : [...keys].map((l, i) => (l === "k" ? "Cleanup" : l.toUpperCase()) + " **" + c(list[i]) + "**").join("  ·  "), store = ["🏪 Store", d.store ? txt(d.store, 100) : ""];
  if (kind === "scheduled") return drop("🔥 " + d.name, "new-drop", `**${d.cards} cards** drop all at once, starting at **${low}**. Make your account now so you’re ready to claim.`,
    [["⏰ Opens", at(d.opens_at, "F") + "\n**" + at(d.opens_at, "R") + "**", 1], ["🃏 Cards", "**" + d.cards + "**"], ["💰 Prices", prices], store], "Get ready to claim");
  if (kind === "opened") return drop("🟢 " + d.name + " is live", "open-now", `**${d.cards} cards** are up for grabs, starting at **${low}**. Tap a card, claim it and build your Brick.`,
    [["⏳ Closes", at(d.closes_at, "F") + "\n**" + at(d.closes_at, "R") + "**", 1], ["🃏 Cards", "**" + d.cards + "**"], ["💰 Prices", prices], store], "Start claiming", d.photos);
  if (kind === "last_call") return drop("🚨 Last call: " + d.name, "last-call", `Claims close **${at(d.closes_at, "R")}**. This is your last chance to claim or raise.`,
    [["🃏 Unclaimed", "**" + d.left + "** of " + d.cards], ["💰 Prices", prices], store], "Claim before it closes", d.photos);
  if (kind === "application") return own("New seller application", [txt(d.name, 100) + (d.store ? " wants to open " + txt(d.store, 100) : ""), "Review it in your dashboard."]);
  if (kind === "feedback") return own("New feedback" + (d.topic ? ": " + d.topic : ""), [txt(d.message, 1500), d.handle ? "From " + txt(d.handle, 60) : ""]);
  if (kind === "weekly") return own("Weekly summary", [d.week.new_buyers + " new buyers · " + d.week.claims + " claims · " + d.week.cards_sold + " cards sold", money(d.week.invoiced_cents) + " invoiced · " + money(d.week.paid_cents) + " received",
    d.feedback.length ? "\n**Most requested**" : "", ...d.feedback.slice(0, 5).map((f) => f.people + (f.people === 1 ? " person: " : " people: ") + txt(f.message, 200))]);
  return null;
}
