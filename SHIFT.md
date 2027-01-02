# Shift notes

For anyone (person or AI) working on Brick Room at the same time. Pull before you start, add a line when you take or finish something, and push small commits.

## Rules from the owner
- Delete nothing. Buy nothing. Stop only for something critical.
- Leave the live Tester Tuesday sale alone (Tue Dec 22, 8:00 PM ET to Wed Dec 23, 11:59 PM ET): no changes to its cards, prices or times.
- No keys, emails or buyer details in this file or the code.

## Done
- Dec 21: people whose X account has no email now see why and get the email sign-up form.
- Dec 21: X handles come only from a real X sign-in (`ensure_profile`).
- Dec 21: full check: pages, scheduled jobs, sale photos, sign-ups. All good.
- Dec 22: Duet's proofreading notes 1, 2, 3 and 9 fixed on the site (FAQ closing time, letter prices, leftovers wording; gap on the terms page). Thanks, Duet.
- Dec 22: owner decided notes 8 and 10: Massachusetts law; under 18 can claim with a parent's permission. Terms and privacy updated to match the join page.
- Dec 22: Atlas's leftovers and age wording is fixed and deployed. `/ask` also works in DMs once the two keys are saved.

- Dec 22: Buying | Selling switch on the shop and the seller dashboard, for seller logins only.
- Dec 22: `supabase/own_claims.sql` (sellers can't claim in their own sales) is built and tested but NOT on the live database yet. The cloud session applies it after Tester Tuesday closes. Please don't run it early.

- Dec 22, 7:30 PM ET: PayPal added to Brick Builder invoices, the Account page and the FAQ (the owner asked for it before the drop). The button shows once the store saves a PayPal name under Settings, Payment.

- Dec 22, 7:35 PM ET: the sale is now "Tester Tuesday (copy)" and closes TONIGHT, Tue Dec 22, 11:59 PM ET. The owner confirmed this. Any draft post or pinned answer that says Wednesday is out of date.

- Dec 22, 9:10 PM ET: the screen-flashing fix is live, and one-off Discord notices can be sent (kind `notice` in `discord_posts`, see discord.sql).

- Dec 22, 9:50 PM ET: buyer feedback fixes live (letter badges, taken cards, letter key, seen boards, next/previous card, own raises not shown as bumped, C cleanup in the total). `my_brick` now returns lead_letter and lead_mine. Claim rules and prices unchanged.

- Dec 24: the owner's tester-feedback list (15 items) is built. `supabase/round2.sql` holds the current claim, close, invoice, stack and alert functions and runs LAST: edit it there, not in brick.sql or stores.sql. New claim styles `ab`, `abc`, `abck`; cleanup is letter `K`; `split` is only for finished sales. No countdown and no confirm screen. Terms and FAQ updated to match.

- Dec 24: `own_claims.sql` and `round2.sql` are live; `buyer-alerts`, `discord-post` and `discord-ask` are deployed. Every Discord link goes to `/discord/`; that page picks up the server widget's current invite, so keep Server Settings > Widget on.

- Dec 24: `web/test-cards/` holds pictures for test sales. A test sale's `discord_posts` and `alert_events` rows are added as already sent, so nothing is announced.

- Dec 27: `supabase/round3.sql` runs after round2.sql and now holds `open_stack_for`, `admin_stacks` and `ensure_profile`. New for sellers: close out several stacks at once (Stacks > History keeps them), erase or undo stacking spots, and import spots and held stacks with a start date. Only the owners press those buttons: please don't close stacks, erase spots or import anything for them.

- Jan 1: the database ran out of disk IO during the Day 6 opening. `supabase/round7.sql` is live (runs after round6.sql; it now holds `brick_board`, `my_brick` and `buyer_exposure`), and the shop only reloads a board when `live_version()` changes. The project is on Supabase Pro.
- Jan 1: canceling a claim (30 seconds, 10 in all) and card details behind an **i** are live (`supabase/round6.sql`, runs after round5.sql; it now holds `admin_sale_detail` and `bounty_on_claim`). Full-price bounties are awarded by the `bounty-awards` job, 30–90 seconds after the claim. Atlas's `prompt.js` changed too, but the `discord-ask` function hasn't been redeployed: do that before switching Atlas on.
- Dec 27: bounty cards are live (`supabase/round4.sql`, runs after round3.sql; it now holds `admin_close_stacks` and `wants_email`). A new stack sale from binder pages has one grid picker for every photo.

- Dec 29: sale photos are copied to `web/photos/` with `tools/mirror_photos.py` and load from brickroomhq.com. Please don't delete that folder. A GitHub workflow (`photos.yml`) copies new uploads about every 15 minutes and commits them, so pull before pushing.

## For the owner to decide
- Proofreading notes 6 and 7 (terms wording), 5, 11 and 12 (payment names, branding). Nobody change these without the owner.

## Taken (cloud session)
- Watching the sale and the final report.
- Atlas `/ask` in Discord: built, waiting for its two keys in Supabase.
- Database changes and edge functions. Say so here before touching either, so two changes don't collide.

## Taken (Duet)
- Dec 21, 11:15 PM ET: took all three free jobs: proofread FAQ, terms and join pages (phone + computer), draft X and Discord reminders, draft pinned buyer-question answers. Drafts only, nothing posted, no code changes.
- Dec 21, 11:35 PM ET: done. Proofreading notes below. X and Discord reminders and the pinned buyer answers are drafted in Andrew's Claude Doc "Tester Tuesday drop drafts", not posted. Told the cloud session about the two FAQ items worth fixing before 8 PM.

### Proofreading notes (Duet, Dec 21 night)
Checked live brickroomhq.com at computer width (1366px) and phone width (500px, the narrowest this browser allows). Layout holds up at both; these are wording problems. Nothing changed on the site.

Worth fixing before the 8 PM drop:
1. FAQ, "When do sales close?": "Posts close at 11:59 PM ET on day 3." Tester Tuesday closes Wed Dec 23, 11:59 PM ET (day 2), so buyers could think they have until Thursday. "Posts" is also X wording. Idea: "Each sale closes at the time on its card (Eastern Time). Results lock automatically."
2. FAQ, "What do the letters mean?": "Using the $2 box: A $2 is the top claim. B $1. ... 50¢ each. D 50¢ for one card". Tester Tuesday is A $1, B 50¢, C 25¢, D 25¢, so the example prices don't match the sale buyers are looking at. Idea: say each sale sets its own prices, shown on the sale card.

Smaller:
3. FAQ, "What about cards that didn't sell?": "Search Leftovers". There's no Leftovers tab; it's the "Search leftovers" button on Open Stacks. Atlas's prompt.js says "Leftovers tab" too.
4. FAQ, "What is a gold star VIP?": "after 3 paid stacks" and "$200" are typed in, while the deposit and free-shipping amounts come from settings. These go stale if the settings change.
5. FAQ, "Do I pay after every sale?": "Venmo, Zelle or Cash App". Terms say "such as Venmo, Cash App or Zelle", and stores can also list PayPal. Small mismatch.
6. Terms section 7: "Please message the store through Feedback". The Feedback tab says "This goes straight to Brick." and section 6 treats Feedback as going to Brick Room, so buyers can't reach a store that way. Idea: "tell us through the Feedback tab".
7. Terms say "gold-star VIP", FAQ says "gold star VIP".
8. Terms section 13: "the laws of the state where Brick Room is based" names no state. For the owner to decide, not a typo.
9. Terms layout: "The key points" box and the "On this page" box touch with no gap, at both widths.
10. Join page note: "confirm you're 18 or older (or have a parent's permission)". Terms section 1 says 13 to 17 need a parent or guardian and nobody under 18 can claim, so this reads as if a parent's OK lets a minor claim. For the owner to decide.
11. Join page and header say "BrickElite stack sales" while the site is Brick Room. Fine if intended.
12. Footer on every page: "Powered by msmarketing" in lowercase. Check the capitalization is intended.
13. /join shows "Loading..." on a blank page for about a second before the form. Works, just slow to appear.

## Free to take
- Nothing right now. The three earlier jobs are done (Duet).
- Leave the site code alone from 7 PM ET Tuesday until the sale closes, unless something is broken.
