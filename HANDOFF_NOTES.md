# ChoreHub — Fork Handoff Notes

Forked from UniMarket v2. This document tracks exactly what's been ported/adapted
vs. what still needs your review before it's real. Read this before running anything.

## ✅ Done and build-verified (`npm run build` passes clean)

- **SCHEMA.sql — finalized.** Added `admins` design decision (see security
  note below), `face_descriptors`, `disputes`, `chore_offers`, `payments`
  tables. Added `chores.agreed_amount` and `chores.payment_status`. Added
  the `avg_rating` auto-recompute trigger. Added four lifecycle RPC
  functions: `accept_offer`, `mark_chore_done`, `confirm_completion`,
  `raise_dispute` — all SECURITY DEFINER, all validate the current status
  before allowing a transition, so the state machine can't be skipped or
  raced. Run the whole file fresh against a new Supabase project.
- **Security fix, not just a rename**: the old `Login.jsx` admin path
  compared a plaintext `password` column from a custom `admins` table via
  `select('*')`. That's gone. Admins are now just `profiles` rows with
  `role = 'admin'`, authenticated through normal Supabase Auth like
  everyone else. To promote someone: `update profiles set role = 'admin'
  where profile_id = '<uuid>';`
- **RLS on `chores` narrowed.** Posters can only edit basic fields
  (title/description/budget/category) while `status = 'open'`. Nothing
  can set `status`, `tasker_id`, `agreed_amount`, or `payment_status`
  directly from the client anymore — only the RPCs above (and the
  `payfast-notify` Edge Function, via the service role key) can.
- **ChoreDetail.jsx — new page, no UniMarket equivalent.** This is the
  actual accept → pay → complete lifecycle hub, at `/chore/:choreId`:
  - Taskers submit offers (price + message) on open chores.
  - Posters review offers and accept one → `accept_offer` RPC.
  - Poster pays via PayFast → `payfast-notify` webhook flips chore to
    `in_progress` once payment clears.
  - Tasker marks done → `mark_chore_done` RPC.
  - Poster confirms → `confirm_completion` RPC (computes commission +
    payout owed to tasker) — or raises a dispute instead → `raise_dispute`.
  - Chat and rating are wired in once a tasker is assigned / once completed.
- **Rebranded to Kado.** Company/DB name is now Kado — updated the visible
  logo text (Navbar, Signup), page title, and `package.json` name. No
  functional code changed, just naming.
- **Storage bucket — done, closes blocking item #1.** `SCHEMA.sql` now
  creates the `chore-images` bucket (public read) plus its RLS policies
  (public select, authenticated insert, owner-only update/delete) directly
  via SQL — no separate dashboard step needed. Category seeding was already
  in the file from earlier.
- **Second security fix found while finalizing**: `profiles_update_own`
  only checked row ownership, not which columns changed — meaning a client
  could have called `.from('profiles').update({ wallet_balance: 999999 })`
  on their own row and it would have succeeded, since RLS can't express
  "own row, but only these columns" on its own. Added a trigger
  (`guard_profile_protected_columns`) that blocks direct client writes to
  `wallet_balance`, `role`, and `account_status` unless the write comes
  from inside one of the SECURITY DEFINER RPCs (which switch `current_user`
  away from `'authenticated'`) or from an admin acting directly (e.g.
  Admin.jsx's suspend/reactivate, confirmed as the only legitimate
  non-RPC write path before locking this down).
- **Bug found during real signup testing (not caught by `npm run build`,
  since RLS errors only surface at runtime against a real database)**:
  there was no INSERT policy on `profiles` at all. With RLS enabled and no
  INSERT policy, Postgres denies every insert by default — this is what
  caused "new row violates row-level security policy for table profiles"
  on signup. Added `profiles_insert_own`, with a `WITH CHECK` that also
  closes a second gap the missing policy would have opened: without it, a
  raw API call at signup could have set `role = 'admin'` or seeded
  `wallet_balance`/`id_verified`/`face_verified` to anything, since the
  protected-columns trigger above only fires on UPDATE, not INSERT. The
  check now forces `role` to poster/tasker/both, and the four sensitive
  fields to their safe defaults, at insert time.
- **PayFast integration — scaffolded, still not deployed.** `src/utils/payfast.js`
  (client helper) + two Edge Function templates:
  `supabase/functions/create-payfast-payment/index.ts` and
  `supabase/functions/payfast-notify/index.ts`, plus `supabase/config.toml`
  marking the notify function as not requiring JWT verification (PayFast
  calls it directly). **These are templates, not verified working code** —
  I can't deploy or test against a live PayFast sandbox from here. Port
  your already-debugged Spotless passphrase/signature/config.toml fix into
  these rather than trusting the MD5 signature logic here blind.
- **Known limitation, by design, not a bug**: PayFast has no split-payout
  API. "Escrow" here means the poster's payment lands in your own PayFast
  merchant account. `confirm_completion` credits the payout straight into
  the tasker's `profiles.wallet_balance` (an internal ledger, not real
  money movement) — the tasker then requests a withdrawal, and an admin
  pays that out via EFT and marks it paid. See Wallet system below.
- **Wallet system — new, closes the "last mile" gap.**
  - `profiles.wallet_balance` — pooled available balance, credited
    automatically by `confirm_completion()`.
  - `profiles.payout_details` — free-text bank info the tasker provides,
    visible only to themselves and admins (RLS-gated).
  - `wallet_ledger` — immutable audit trail; every credit and debit gets a
    row, nothing is ever edited or deleted (rejections insert a reversal
    row rather than undoing the original).
  - `withdrawal_requests` — a tasker's cash-out request. Requesting
    reserves the amount immediately (`request_withdrawal` RPC deducts from
    `wallet_balance` right away), so a tasker can never request more than
    they actually have even with rapid repeated requests.
  - `cancel_withdrawal` (tasker) / `admin_mark_withdrawal_paid` +
    `admin_reject_withdrawal` (admin-only, role-checked inside the
    function) round out the lifecycle.
  - **`Wallet.jsx`** (`/wallet`) — tasker-facing balance, payout details
    form, withdrawal request form, request history, ledger activity feed.
  - **`AdminPayouts.jsx`** (`/admin/payouts`) — the actual queue: every
    pending request with the tasker's bank details shown inline, Mark
    Paid / Reject actions, running total owed, recent history. Built as
    its own page rather than folded into `Admin.jsx`, since that file
    still needs its full rebuild (see below) — link to it from Admin's
    nav once that happens, no need to duplicate this UI.
- **AuthContext.jsx** — points at `profiles` table, checks `id_verified` +
  `face_verified`, handles suspended/banned accounts. Same shape as before.
- **ProtectedRoute.jsx** — session keys renamed (`ch_role` / `ch_admin_id`),
  logic unchanged.
- **App.jsx** — routes renamed/added: `/` ChoreFeed, `/post` PostChore,
  `/chore/:choreId` ChoreDetail (new), `/my-chores` MyChores, `/review`,
  `/settings`, `/admin`.
- **Navbar.jsx** — nav labels renamed (Chore Feed / Post a Chore / My Chores),
  verification badge now checks `id_verified`.
- **ChatPanel.jsx** — fully ported. Table renamed to `chat_messages`,
  `order_id`→`chore_id`, `student_id`→`profile_id`.
- **RatingModal.jsx** — fully ported, field names updated, logic untouched.
- **LocationPicker.jsx** — genuinely rebuilt (suburb dropdown + private
  address note), not renamed — the old campus-hub-list approach doesn't
  apply to chores at people's homes.
- **PostChore.jsx** — rebuilt from `Sell.jsx`. Budget instead of
  price/quantity, time+suburb "windows", writes to `chores` /
  `chore_images` / `chore_windows`.
- **Signup.jsx** — fully rebuilt, open to any Durban resident. Role picker
  at signup (Post chores / Do chores / Both) maps to `profiles.role`.
- **Login.jsx** — fixed the runtime-crashing `student_number` column
  reference, real role read from `profiles.role`, admin path now uses real
  auth (see security fix above).
- **ChoreFeed.jsx — fully rebuilt, no longer a stale placeholder.** Replaces
  UniMarket's buy-it-now catalog logic entirely. Browses open chores
  (`status = 'open'`, `is_hidden = false`), with search + category filter +
  a suburb filter derived from whatever chores are actually on the feed.
  Every card links to `/chore/:choreId`, so the app finally has an entry
  point into `ChoreDetail.jsx` — this was the blocking gap before. Reused
  the existing Spotify-dark card-grid CSS classes from the old catalog
  styles (`product-card`, `product-grid`, etc.) rather than writing new
  ones, so it's visually consistent with the rest of the app despite the
  underlying logic being new.

## ⚠️ Renamed but NOT rebuilt — needs your review before you build on them

These got the same safe find-replace pass (`students`→`profiles`,
`student_id`→`profile_id`, `card_verified`→`id_verified`, session keys) so the
project builds, but their actual business logic still assumes UniMarket's
buy/sell/order model. Treat these as **placeholders occupying the right file
names and routes**, not working chore-marketplace pages yet:

- **MyChores.jsx** (was Activity.jsx, 775 lines) — still has buyer/seller order
  history logic. Needs: split into "Posted by me" / "Accepted by me" tabs,
  status tracking through the chore lifecycle (open → accepted → in_progress
  → awaiting_confirmation → completed), and the "confirm chore done, release
  payment" action — this is where your Spotless PayFast escrow logic plugs in.
- **Admin.jsx** (1,040 lines) — still references product moderation, not
  chore moderation/disputes. Needs: dispute queue, tasker verification queue,
  chore listing approval.
- **Settings.jsx** (713 lines) — profile info + face verification logic
  carries over fine, but its OCR verification (Tesseract.js) is tuned
  specifically for MUT student cards: it fuzzy-matches student number,
  faculty, and qualification text pulled off the card image. Now that
  signup is open to the general public, this needs to become general
  government-ID / driver's-licence verification instead — different
  document layout, and it should match against an ID number rather than a
  student number. This is genuine new logic, not a rename, and is the
  biggest remaining piece of the trust-and-safety story. Recommend tackling
  this alongside the accept-chore flow, since both gate whether a tasker
  can actually get paid work.
- **Login.jsx / Signup.jsx** — ✅ now open to the general public (see above).
  One loose end: the Face-ID login Edge Function (`face-login`) still needs
  to return the user's `role` in its response — Login.jsx currently falls
  back to `'poster'` if it doesn't, so double-check that function's return
  payload.
- **Decision made: manual review only, no automated moderation.**
  `Review.jsx` (UniMarket's AI-moderation-scanner step) has been deleted
  along with its `/review` route — chores stay `is_hidden = true` until an
  admin approves them (see Admin.jsx gap below; the approval queue itself
  still needs building). `PostChore.jsx` now redirects straight to
  `/chore/:choreId` after posting instead of to a review step, and
  `ChoreDetail.jsx` shows a "pending admin approval" banner to the poster
  while `is_hidden` is true. `MyChores.jsx` also flags pending-approval
  chores in the Posted tab.
- **Decision made: R200 minimum withdrawal.** Enforced in two places —
  `request_withdrawal()` in SQL (the real gate; a new `kado_minimum_withdrawal()`
  function holds the number in one place, same pattern as the commission
  rate) and `Wallet.jsx` client-side (so the person sees the R200 floor
  before submitting, not just after a server rejection).
- **`MyChores.jsx` — rebuilt from scratch, no UniMarket equivalent to
  adapt.** Two tabs (Posted / Accepted), a stats header (active posted,
  active accepted, completed count), and a table linking every row into
  `ChoreDetail.jsx`. Reused the existing Activity-page CSS (hero, tabs,
  data-table, status badges) rather than inventing new classes. Status
  badges map onto the existing colour set: `open`→available (green),
  `offer_accepted`/`awaiting_confirmation`→pending (amber),
  `in_progress`→confirmed (blue), `completed`→completed (green),
  `cancelled`/`disputed`→cancelled (red, since there's no dedicated
  disputed colour and red reads as "needs attention" either way).

## Not addressed yet

- **Kadoo rebrand — foundation done, full-app polish still pending.**
  Brand source: `Kadoo_Brand_Guidelines.docx` v1.0. What's done:
  - `src/index.css` fully rewritten to the Kadoo palette (Cream/Emerald/
    Charcoal/Navy/Gold) and Sora+Inter fonts. This is the master stylesheet
    every page's navbar, buttons, forms, tables, modals, alerts, badges,
    and toasts inherit from via CSS variables — renamed from `--spotify-*`
    to `--kadoo-*` across every file (mechanical, safe rename, verified
    with a full rebuild after).
  - `src/styles/brand.css` — new file, documents the palette/type scale as
    reusable tokens (`--kadoo-emerald` etc.) and utility classes
    (`.kadoo-btn-primary`, `.kadoo-badge-verified`) for new components to
    reach for instead of hardcoding hex values again.
  - Real logo assets copied in (`public/images/kadoo-icon-mark.svg/png`),
    Navbar and Signup now reference them instead of the old placeholder
    SVGs. Fixed the earlier naming mistake: it's **Kadoo**, not Kado (the
    DB/company name you gave me was Kado; the actual brand guidelines say
    Kadoo) — fixed everywhere I could find it.
  - Fixed two now-broken bugs the rebrand surfaced: `.logo-text` in both
    `login.css` and `signup.css` was hardcoded `color: white`, which
    would've been invisible against the new Cream background. Both fixed
    to use the page's `--text` alias and Sora font.
  - `postchore.css` fully rewritten line-by-line to the Kadoo palette
    (it was entirely hardcoded dark-theme hex before, not variable-based).
  - **What's NOT done**: `mychores.css`, `settings.css`, `chat.css`,
    `ratings.css` still carry a meaningful number of standalone hardcoded
    hex values, not all of them caught by the variable rename (some are
    genuinely fine — status badge colors like green/amber/red for
    open/pending/cancelled are functional, not brand-identity colors — but
    some are likely leftover dark-theme remnants I haven't individually
    verified). `chorefeed.css` and `admin.css`(old, now replaced)/`login.css`/
    `signup.css` were already substantially variable-based so they mostly
    inherited the new palette correctly from the `index.css` rewrite, but
    I have not visually rendered every page to confirm — I don't have a
    live Supabase connection or browser here to actually click through it.
    **Recommend a dedicated visual QA pass, page by page, before this goes
    in front of real users.**
- **Admin — fully rebuilt with a sidebar, not tabs.** New `admin.css`
  (Deep Forest sidebar, per the brand guidelines' dark-mode note — visually
  separates "admin mode" from the Cream public app). Four sections:
  - **Chore Approvals** — the manual-review gate that was completely
    missing before now works: `admin_approve_chore()` / `admin_reject_chore()`
    RPCs added to SCHEMA.sql, both admin-only (checked inside the function).
    This was the most urgent gap flagged last session — chores can now
    actually reach the public feed.
  - **Disputes** — lists open disputes with chore/poster/tasker context,
    resolves via `admin_resolve_dispute()`: siding with the tasker credits
    their wallet (same commission math as a normal completion); siding
    with the poster cancels the chore. Real PayFast refunds are NOT
    automated — that's a manual step outside the system, flagged in the
    SQL comments.
  - **Tasker Verification** — a deliberate manual stopgap: lists
    unverified taskers, lets an admin mark one verified by judgement call.
    This is NOT the real ID verification rework (still pending in
    Settings.jsx) — just a way to unblock testing before that's built.
  - **Payouts** — kept as the existing separate `AdminPayouts.jsx` page
    rather than duplicated; the sidebar item navigates to `/admin/payouts`.
- **PostChore — rebuilt as a real multi-step wizard, not one long page.**
  Four steps (Basics → Description & Photo → When & Where → Review) with
  a progress bar at the top (dots + connecting line, Emerald for
  done/current). Each step validates before advancing (`stepErrors` per
  step key) rather than only validating at final submit. The Review step
  shows a full summary before posting. Same underlying submit logic as
  before — the wizard is a presentation change, not a data-model change.

- ✅ Storage bucket + category seeding — done, now handled entirely inside
  `SCHEMA.sql`. Just run the whole file in your Kado project's SQL Editor.
- ✅ `MyChores.jsx` — done (see above).
- ✅ Withdrawal minimum — done, R200 (see above).
- ✅ Review.jsx decision — resolved, manual only (see above).
- PayFast Edge Functions need real deployment + sandbox testing — see the
  warnings inside both function files. Nothing has been verified against
  a live PayFast account. **This is the one remaining blocker to a fully
  clickable loop.**
- `ChoreFeed.jsx` is done and links into `ChoreDetail.jsx`. No "browse
  chores near me" sort by distance yet, just a suburb dropdown filter.
- `Admin.jsx` still needs three things built, now that manual review is
  the confirmed approach: (1) a chore-approval queue — pending chores
  (`is_hidden = true`, `status = 'open'`) with an approve action that
  flips `is_hidden` to false; (2) the dispute queue — `raise_dispute`
  writes to `disputes` but nothing reviews/resolves one yet; (3) tasker ID
  verification queue, once general ID verification exists in Settings to
  feed it. Once built, add a nav link there to `/admin/payouts` too.
- General ID verification in Settings — still MUT-student-card-specific
  OCR (matches student number, not a real ID). Real trust gate before
  taskers should be handling paid work with strangers' money.
- No payout-frequency limit exists yet (e.g. once a week only) — worth
  deciding once you see real usage; the R200 minimum alone may be enough
  friction for now.

## Suggested order for next session

1. Run the finalized SCHEMA.sql (single file, includes storage bucket +
   seeding + the R200 withdrawal minimum) in your Kado Supabase project.
2. Deploy and sandbox-test the two PayFast Edge Functions — this is the
   one thing standing between "the post → browse → pay → complete → wallet
   loop looks done" and "it actually works end to end."
3. General ID verification in Settings (replaces MUT-card OCR matching) —
   do this before Admin's verification queue, since that queue needs
   something real to review.
4. Admin.jsx: chore-approval queue first (blocks any chore ever reaching
   the public feed right now), then dispute queue, then tasker
   verification queue, then link `/admin/payouts` in from Admin's nav.
