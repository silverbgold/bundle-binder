# Bundle Binder (hosted)

A trading card shop with **real cart holds**: when a buyer adds a card, it's reserved for them and other buyers see
*"In someone's cart"* until the timer runs out (15 minutes by default) or they check out. Buyers pay by card (Stripe)
or Cash App / Venmo / PayPal / Zelle, and every order lands in the seller dashboard automatically.

| Part | What it is |
|---|---|
| `web/index.html` | The shop buyers use |
| `web/seller/index.html` | The seller dashboard, at `/seller` (orders, live holds, inventory, settings) |
| `supabase/schema.sql` | The database and all the rules (holds, totals, permissions) |
| `supabase/functions/` | Two small server functions for Stripe card payments |
| `migration/` | Your current inventory exported from the claude.ai shop |

Everything runs on free tiers: **Supabase** (database, logins, photo storage) and **GitHub Pages** (the web pages).
Stripe charges its normal card fees (about 2.9% + 30¢ in the US).

## This shop's live setup

- **Database:** Supabase project `bundle-binder` (`emvggzohvtokuvwzizdr`). The schema, five bundles, the Mystery Mailer and
  the first 8 cards are already loaded, and `web/config.js` already points at it. Both Stripe functions are deployed.
- **Website:** every push to `main` publishes `web/` to GitHub Pages (`.github/workflows/pages.yml`).
  In the repo, set **Settings → Pages → Source** to **GitHub Actions** once.
- Still to do in the dashboard: steps 2 and 3 below, and step 6 if you want card payments (skip the `deploy` commands; just set the secrets).

The full steps below are for setting up a brand-new copy.

---

## Setup (about 30 minutes)

### 1. Create the database
1. Make a free account at [supabase.com](https://supabase.com) and create a new project. Save the database password somewhere.
2. Open **SQL Editor → New query**, paste the whole of `supabase/schema.sql`, and click **Run**.
   It creates the tables, the hold rules, a public `card-photos` storage bucket, and your five bundles plus the Mystery Mailer.

### 2. Turn on buyer carts
Buyers get an invisible "guest" login so their cart can be held.
**Authentication → Sign In / Providers → Anonymous sign-ins → turn on.**
(Optional but recommended: **Authentication → Attack Protection → CAPTCHA** to stop bots from holding cards.)

### 3. Create the seller account
1. **Authentication → Users → Add user → Create new user**. Enter the seller's email and a password, tick *Auto confirm*.
2. Copy that user's **UID**, then in the SQL Editor run:
   ```sql
   insert into admins values ('PASTE-THE-UID-HERE');
   ```
   That's only needed for the very first seller.
3. Run `supabase/seller_invites.sql` in the SQL Editor too. After that, add more sellers from the dashboard:
   **Settings → Seller logins → Create invite link**, and send them the link. They open it, choose an email
   and password, and become a seller. Each link works once and expires after 7 days. If you fill in their
   email, only that email can use it. **Remove** takes a seller's access away.
4. Run `supabase/stores.sql` after `seller_invites.sql` to give each seller their own store (see **Stores** below).

### 4. Connect the pages
In Supabase open **Project Settings → API** and copy the **Project URL** and the **anon public** key into `web/config.js`.
(The anon key is meant to be public; the database rules protect everything.)

### 5. Put the site online
Easiest: go to [app.netlify.com/drop](https://app.netlify.com/drop) and drag the **`web` folder** onto the page.
You get an address like `https://your-shop.netlify.app`. (You can connect your own domain later in Netlify.)

- The shop is that address. The seller dashboard is that address + `/seller`.
- Sign in to the dashboard, open **Settings**, and fill in your shop name, contact, payment usernames, bundles and add-ons.
- Add cards in **Inventory** (drop photos, or import `migration/inventory-from-claude-shop.csv`).

At this point the shop works with Cash App / Venmo / PayPal / Zelle payments. Card payments are step 6.

### 6. Card payments with Stripe (optional)
1. Create a [Stripe](https://stripe.com) account and finish its business setup. Copy your **Secret key** (Developers → API keys).
2. Install the [Supabase CLI](https://supabase.com/docs/guides/cli), then from this folder:
   ```bash
   supabase login
   ```
   ```bash
   supabase link --project-ref YOUR-PROJECT-REF
   ```
   ```bash
   supabase secrets set STRIPE_SECRET_KEY=sk_live_... SITE_URL=https://your-shop.netlify.app STRIPE_CURRENCY=usd
   ```
   ```bash
   supabase functions deploy create-checkout
   ```
   ```bash
   supabase functions deploy stripe-webhook --no-verify-jwt
   ```
3. In Stripe: **Developers → Webhooks → Add endpoint**
   - URL: `https://YOUR-PROJECT-REF.supabase.co/functions/v1/stripe-webhook`
   - Events: `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`
   - Copy the **Signing secret** and run:
   ```bash
   supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_...
   ```
4. In the seller dashboard → **Settings → Payment**, tick **Card payments through Stripe**.

Tip: do a test run first with Stripe's *test mode* keys (`sk_test_...`) and card number `4242 4242 4242 4242`.

---

## Brick Builder (stack sales with A–D claims)

Built from Brick's spec. Buyers build one **Brick** (their stack) at card prices: no bundles. Choose what buyers see in
**Settings → What buyers see**: Brick Builder, the bundle shop, or a home page that offers both. Brick Builder lives at
`/brick.html`; the bundle shop at `/shop.html`; the home page sends buyers to the one you chose.

**Database:** run `supabase/brick.sql` after `schema.sql` (safe to run again).

**Buyers** (`web/brick.html`, `brick.js`): sign in with X or email → Upcoming Releases (countdowns), Open Stacks (board
thumbnails → zoomed board → tap a card → tap Full / A / B / C / Cleanup, which claims it right away → "YOU GOT IT!"), My Stack (leading / bumped / won, running total, free-shipping bar, VIP credit, deposit, ship my
Brick, public or private), FAQ / Help, Account (address, payment methods, invoice delivery, invoices with Venmo / Cash App /
Zelle buttons), Feedback, and Leftovers (searchable archive: add to my Brick or ship now). The running total is always on
screen (sidebar on computers, top bar on phones). Boards refresh every 3 seconds; outbid alerts pop up on the page (and as a
browser notification if allowed). Buyers pick 4 / 6 / 9 / 16 cards per screen; swipe between pages and boards; flip a card to
see its back; optional quick claim buttons on big cards.

**Rules (all enforced in the database; `supabase/round2.sql` to `round7.sql` hold the current versions and run last, in order):** claim styles are
Full, A & B, A B & C, or A B C and Cleanup. A > B > C > Cleanup; same letter → earliest claim. Cleanup (letter `K`) covers every
card on the board without an A, B or C at close. Claims lock right away and can be outbid until close. The old `split` style
(C = cleanup, D = one card) stays for finished sales. Sales close at their close time by themselves (11:59 PM ET on day 3 by default): winners are set,
unclaimed cards go to the archive at the box price, and a draft invoice is made for every buyer: cards + $10 deposit (non-VIP,
first invoice), deposit credited back at $75, a VIP stack that ships under $75 pays $10 shipping. Non-VIPs carry a stack for 90 days, VIPs with no limit. Non-VIPs with an unpaid
invoice can't claim; VIPs can't go past their credit limit. Deposit, threshold, pay window, VIP limit, VIP-after-N-paid-stacks
and carry days are in Settings.

**Seller** (dashboard tabs Stack sales · Stacks · Buyers): Create stack sale (name, open/close times in ET, A–D or full
price, cards per board, folder / multi-file / phone upload, front-back pairing in scanner order with swap / reorder / remove,
boards preview, publish now or save draft, duplicate a sale, download board images for X), claims by card with a late claim
for unwon cards, archive details + private storage location per card; the stack dashboard (stack #, username, cards, total,
invoice sent, paid, requesting shipping, owed; filters), review / edit / send invoices, mark paid, deposit paid, mark shipped,
stack-ditcher forfeit (voids invoices, keeps the deposit, returns cards to the archive, blocks the buyer), printable packing
list by stacking spot, CSV export; buyers with gold star VIP toggle and limit, block, editable stacking spots, and the feedback inbox. Tick several stacks (or all)
to mark them paid or mark paid and close out; closed stacks leave the totals and stay under Stacks > History, where they can be reopened.
Owners can erase every stacking spot (with undo and a history) and import spots and held stacks by X handle: columns `x_handle`, `spot`,
`paid`, `still needed` (dollars, not days), `days left`, `started`, `cards` (`label=price; …`), in any order, checked before anything changes.
Importing a handle again replaces its amount. A column that isn't in the list is left alone. Sellers and events (multi-seller sales) are in Settings.

**Things to set up in your accounts** (not code):
1. **Email sign-up:** Supabase's built-in email sender only sends a few emails an hour. Either set up your own SMTP
   (Authentication → Emails → SMTP settings) or turn off **Confirm email** (Authentication → Sign In / Providers → Email).
2. **Continue with X:** create an app at developer.x.com (callback URL `https://<project-ref>.supabase.co/auth/v1/callback`),
   then paste its API key and secret into Supabase → Authentication → Sign In / Providers → **X / Twitter (OAuth 2.0)** (use its OAuth 2.0 Client ID and Secret).
   The button is hidden while `xLogin` is false in `web/config.js`.
3. **Auth URLs:** Supabase → Authentication → URL Configuration: Site URL = your site; add `https://brickroomhq.com/**` and
   `https://silverbgold.github.io/bundle-binder/**` as redirect URLs.
4. **brickroomhq.com:** in Squarespace DNS add the four A records (185.199.108.153, .109.153, .110.153, .111.153) and a
   CNAME `www → silverbgold.github.io`. Once DNS resolves, set the custom domain in GitHub → Settings → Pages and tick
   Enforce HTTPS. Update the Stripe `SITE_URL` secret to the new address.
5. **Invoice emails:** invoices appear in each buyer's account; the dashboard's **Email it** button opens your mail app with
   the invoice filled in. Automatic emails need an email service (for example Resend) and can be added later.

## Stores (one marketplace, a store per seller)

Run `supabase/stores.sql` (after `seller_invites.sql`). Then:

- **Buyer registration link.** Share `https://brickroomhq.com/join`: it opens the “Create free account” form. It's also under **Buyers** in the dashboard.
- **Seller registration link.** Run `supabase/seller_applications.sql` too. Share `https://brickroomhq.com/seller/join`:
  sellers apply with their name, store name and a password, and you approve or decline them under **Stores → Seller applications**.
  Approving makes their store and their store login.
  Only owner logins in `private_settings.applications_reviewers` see and review applications (empty = every owner);
  `alert_users` get the emails (empty = every reviewer).
- **Application emails.** Deploy `supabase/functions/notify-seller-application` with `--no-verify-jwt` and add the
  `RESEND_API_KEY` secret (Edge Functions → Secrets). Each new application emails that owner once.
- **Discord posts.** Run `supabase/discord.sql` (after `weekly_summary.sql`) and deploy `supabase/functions/discord-post` with
  `--no-verify-jwt`. Save channel webhook URLs as the Edge Function secrets `DISCORD_DROPS_WEBHOOK` (new drops, openings, last
  calls) and `DISCORD_OWNER_WEBHOOK` (applications, feedback, weekly summary). Test with
  `insert into discord_posts (kind) values ('test_drops'), ('test_owner');`; it posts within a minute.
- **Sellers can't claim in their own sales.** Run `supabase/own_claims.sql` last. A store login is blocked in its own store's sales; an owner login in Brick Room's own sales.
- **Sale photos on this site.** `python3 tools/mirror_photos.py cards/<id>.jpg …` copies photos from Supabase to `web/photos/` as smaller
  files; push to publish. Buyers then load them from brickroomhq.com instead of using up Supabase's monthly download allowance (5 GB on
  the Free plan). Photos without a copy, or whose copy fails, load from Supabase. `.github/workflows/photos.yml` does this by itself about every
  15 minutes for new uploads (`--new`). It stops with an error before the site reaches GitHub's 1 GB limit.
- **Speed.** Run `supabase/round7.sql` after `round6.sql`. It works out every card's leader in one pass (`sale_leaders`, `user_leaders`) instead of calling `card_leader()` per card,
  and the shop asks `live_version()` whether anything changed before loading a board again. If `card_leader()` ever changes, change those two with it; `round7_test.sql` compares them.
- **Canceling a claim.** Run `supabase/round6.sql` after `round5.sql`. A buyer can cancel a claim for 30 seconds, 10 times in all (`cancel_rules()` holds both numbers;
  the FAQ, terms and Atlas's prompt repeat them). Sellers see the tally under Buyers, and an owner can start someone's count over. A bounty won at full price is awarded once the
  claim can't be canceled (the `bounty-awards` job, every minute), so nobody can claim, peek at a hidden prize and cancel.
- **Card details.** On a sale's page, *Card details* takes a CSV with one row per card (board, position, player, year, set, card number, parallel, back) plus the back photos it names.
  Nothing is saved until the seller checks the matches. Buyers get an **i** on cards that have details, once the sale is open.
- **Bounty cards.** Run `supabase/round4.sql` after `round3.sql`. On a sale's page a seller puts a prize on cards, picked by hand or at
  random, and chooses whether buyers see it. An A or full claim wins it at once; otherwise the card's winner gets it at the close.
  Winners get an alert. Stack credit comes off the next invoice by itself (a void invoice gives it back); other prizes stay on the
  packing list until marked sent.
- **Buyer alerts.** Run `supabase/round2.sql` (after `own_claims.sql`) and deploy `supabase/functions/buyer-alerts` with
  `--no-verify-jwt`. Alerts always show on the site; each buyer picks which are also emailed. At most 60 alert emails a day, so
  sign-up emails keep their share of the Resend limit (`take_alert_emails()`).
- **Atlas, the `/ask` command in Discord.** Run `supabase/ask.sql` (after `discord.sql`) and deploy `supabase/functions/discord-ask`
  with `--no-verify-jwt`. Save the Edge Function secrets `ANTHROPIC_API_KEY` and `DISCORD_BOT_TOKEN`, choose a model with
  `update ask_settings set model = '<model id>', setup_requested = true;`, then send a POST to the function with `?setup`.
  `select setup_note from ask_settings;` says `ready` or what's missing. The bot sees only public settings and published sales
  (`ask_facts()`). Limits, an on/off switch and extra notes for it (`extra`) are in `ask_settings`; its knowledge is in `prompt.js`,
  so update that when the FAQ or terms change. Test with `node tests/ask/ask_run.mjs`.
- **Home page views.** Run `supabase/page_views.sql`. The home page adds one to a daily total, with no cookies or visitor details; section 4 of the privacy policy describes it.
  The same file holds the hidden daily visitor count: `web/visit.js` adds one the first time a browser opens the shop each day, and only the weekly summary shows it. Run it before `weekly_summary.sql`.
- **Weekly summary email.** Run `supabase/weekly_summary.sql` (after `seller_applications.sql`) and deploy
  `supabase/functions/weekly-summary` with `--no-verify-jwt`. Every Monday at 13:00 UTC it emails the `alert_users` last week's
  numbers next to the week before, and open feedback grouped by request, most people first. It uses the same `RESEND_API_KEY`.
  `select queue_weekly_report(true);` in the SQL editor sends a preview now. Feedback marked Done drops out.

- **Two kinds of login.** *Owners* see and run everything. *Store sellers* see only their own store's stack sales,
  stacks, invoices and buyers, plus a **My store** tab. Invite either kind from **Settings → Seller logins**; a store invite
  can make a new store (you type its name) or join an existing one.
- **How buyers pay you:** at the top of every seller's Stack sales page. Each store fills in its own Venmo, Cash App, Zelle, PayPal
  or anything else; a sale can't be published until there's at least one. The owner's is for Brick Room's own sales.
- **My store:** the seller sets the store name, web address, X handle, bio, logo and how buyers pay them (Venmo, Cash App,
  Zelle, PayPal). Their invoices use those payment details, so buyers pay the store directly.
- **Buyers** get a **Stores** tab: every store as a profile card, and each store's page shows its live, upcoming and past
  sales. Each store has a short link, `brickroomhq.com/s/<web address>` (handled by `404.html`). One buyer account works
  in every store; each store keeps its own stacks and invoices.
- **The fee:** every invoice a store sends records the site fee (default 3% of the card total, not shipping or deposits).
  The owner's **Stores** tab shows each store's invoiced total, fee, paid and owed, records fee payments, hides or shows a
  store, changes the fee rate (applies to new invoices), and edits the owner's own store page (the "house" store, which pays
  no fee; sales with no store chosen belong to it). A store can't change its own fee or settings, and the database enforces
  all of this, not only the dashboard.

## Sign-up and password emails

Supabase's built-in email only sends to members of your Supabase team, so buyers need a real email service.
These steps use Resend (free tier); any SMTP service works.

1. **Resend:** create an account at resend.com → **Domains → Add domain** → `brickroomhq.com`. It lists a few DNS records
   (an MX and a TXT on `send`, and a DKIM TXT on `resend._domainkey`). Add each one in Squarespace → Domains →
   brickroomhq.com → DNS → Custom records, then press **Verify** in Resend.
2. **Resend → API Keys → Create** (sending access). Copy it; it's the SMTP password. Don't put it in this repo.
3. **Supabase → Authentication → Emails → SMTP Settings → Enable custom SMTP:** sender email `noreply@brickroomhq.com`,
   sender name `Brick Room`, host `smtp.resend.com`, port `465`, username `resend`, password = the API key. Save.
4. **Supabase → Authentication → Rate Limits:** raise "emails sent per hour" from 30 to what you need (for example 100).
5. **Supabase → Authentication → Emails → Templates:** paste each file from `supabase/email-templates/`:
   Confirm signup → `confirm-signup.html` (subject "Confirm your Brick Room account"), Reset password →
   `reset-password.html` ("Reset your Brick Room password"), Change email address → `change-email.html`
   ("Confirm your new email"), Magic link → `magic-link.html` ("Your Brick Room sign-in link").
6. **Supabase → Authentication → URL Configuration:** Site URL `https://brickroomhq.com`; Redirect URLs
   `https://brickroomhq.com/**`. Without this the links in the emails go to the wrong address.
7. **Supabase → Authentication → Sign In / Providers → Email:** turn **Confirm email** on.

The site handles the links: confirming signs the buyer in, a reset link opens "Choose a new password" (shop and seller
dashboard), and buyers can ask for the confirmation email again.

## How holds work

- **Adding a card** reserves one copy for that buyer. Other buyers see *"In someone's cart"* and can't add it.
  Cards with several copies stay available until every copy is held.
- **The whole cart shares one timer** (Settings → *Cart holds cards for*, default 15 minutes). When it ends, the cards go back to the shop.
- **Paying by card:** cards stay held for 35 minutes while the buyer is on Stripe. Paid → the cards come off the shelf automatically.
  Backed out → the cards go back into their cart.
- **Pay later (Cash App, Venmo, etc.):** the order is saved and its cards stay held for 24 hours (changeable). The seller taps
  **Mark paid** when the money arrives. If the hold runs out first, the order shows as *Expired* and the cards return to the shop;
  marking it paid then checks the cards are still free.
- Two buyers tapping **Add** on the last copy at the same moment can't both get it: the database handles them one at a time.
- Buyers can't change prices, totals or holds by tampering with the page; all of it is checked in the database.

## Seller dashboard

- **Orders:** to-do list of orders awaiting payment and paid-to-ship, with buyer details, shipping address, a pull list
  with box locations, and buttons for *Mark paid*, *Mark shipped*, *Copy address* and *Cancel*. Also shows which cards are
  sitting in carts right now and how long is left.
- **Inventory:** drop photos to add cards in bulk (one card per photo, or one photo of many cards that gets split into separate listings), straighten or re-crop any photo with **Adjust** (auto-fits the card; re-crops from the original photo when there is one) or turn it with **Rotate**, read card names and numbers from the photos for free (in the browser, no account needed), export everything to a CSV, import a spreadsheet, and edit name, set, number, game, condition, price,
  quantity, status and box. Changes save as you type.
- **Settings:** shop details, hold times, payment usernames, card payments, bundles and add-ons.

## Not in this version yet

These are still in the claude.ai version, which you can keep using alongside this one, or ask Claude to bring over:
Claude reading cards from photos, market prices,
and buyer stack-code logins.

## Tests

- `supabase/tests/` — the hold, order, Brick Builder and store rules (each store sees only its own data; the 3% fee), run against a real Postgres 16 (`./supabase/tests/run_tests.sh`).
- `tests/e2e/` — the real shop and dashboard in a browser with two buyers and a seller, against a real Postgres
  (`cd tests/e2e && npm install && node run.js`, with `PGHOST`/`PGPORT` pointing at a Postgres 16 server).
