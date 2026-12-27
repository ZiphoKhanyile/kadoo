<div align="center">
<img src="docs/banner.svg" alt="Kado — chores and odd-jobs marketplace. React, Vite, Supabase, Paystack." width="100%">
</div>

**Kado** is a marketplace where people post small jobs (chores, errands, odd jobs) and nearby taskers make offers to do them. Money is handled inside the app: the poster pays up front, and the tasker is paid out after the poster confirms the job is done. If something goes wrong, either side can raise a dispute for an admin to resolve.

## What it does

- **Post a chore** with a description, budget, category, photos and a location, then wait for offers.
- **Offers and acceptance.** Taskers bid with a price and a message. The poster accepts one.
- **Pay, work, confirm.** The poster pays through Paystack. The tasker marks the job done, the poster confirms (or disputes), and the tasker's payout lands in their wallet.
- **Wallet and withdrawals.** Ledger of every movement, withdrawal requests, and a minimum-withdrawal rule.
- **Chat, ratings and notifications** once a tasker is assigned or a job is completed.
- **Face login** (optional) using in-browser face recognition.
- **Admin console** to approve or reject chores, resolve disputes, mark withdrawals paid, and suspend or reactivate accounts.

## Tech

| Layer | Tools |
| :-- | :-- |
| Frontend | React, Vite, React Router, Bootstrap, Tabler icons |
| Backend | Supabase: PostgreSQL with Row Level Security, Auth, Storage, Edge Functions (Deno) |
| Payments | Paystack: payment creation and webhook handling run in Edge Functions |
| In-browser ML | `@vladmandic/face-api` (face login), `tesseract.js` |

## How the job lifecycle is protected

The status of a chore can't be changed from the browser. Every transition goes through a `SECURITY DEFINER` Postgres function that checks the current state first, so steps can't be skipped or raced:

```text
open ──accept_offer──▶ offer_accepted ──Paystack webhook (payment held)──▶ in_progress
     ──mark_chore_done──▶ awaiting_confirmation ──confirm_completion──▶ completed
                                    │                      (payment released, payout owed)
                                    └──raise_dispute──▶ disputed ──admin_resolve_dispute──▶ refund / release
```

New chores are hidden until an admin approves them, and payment is tracked separately as `unpaid → held → released / refunded`.

A trigger also blocks the client from writing `wallet_balance`, `role` or `account_status` on its own profile row. Only the RPCs (or an admin) can change those.

## Project layout

```text
kadoo/
├─ SCHEMA.sql                 tables, RLS policies, RPC functions, storage bucket
├─ src/
│  ├─ pages/                  Landing, Signup, Login, ChoreFeed, PostChore,
│  │                          ChoreDetail, MyChores, Wallet, Settings, Admin
│  ├─ components/             Navbar, ChatPanel, LocationPicker, RatingModal, ...
│  ├─ utils/                  supabaseClient.js, paystack.js
│  └─ styles/                 one stylesheet per page + brand.css
└─ supabase/functions/
   ├─ create-paystack-payment/
   ├─ paystack-notify/
   └─ paystack-webhook/
```

## Run it locally

```bash
git clone https://github.com/ZiphoKhanyile/kadoo.git
cd kadoo
npm install
cp .env.example .env.local     # then fill in the two values below
npm run dev
```

| Variable | Where to find it |
| :-- | :-- |
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API |
| `VITE_SUPABASE_ANON_KEY` | Same page, the **anon / public** key |

**Database:** create a Supabase project and run the whole of `SCHEMA.sql` in the SQL editor against a fresh database.

**Make yourself an admin:**

```sql
update profiles set role = 'admin' where profile_id = '<your-user-uuid>';
```

**Payments (Edge Functions).** Deploy the three functions with the Supabase CLI and set their secrets. Never put these in the frontend or commit them:

```bash
supabase functions deploy create-paystack-payment paystack-notify paystack-webhook
supabase secrets set PAYSTACK_SECRET_KEY=... SITE_URL=https://your-site
```

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions by Supabase itself.

## Status

Working end to end against a real Supabase project: signup, posting, offers, the payment lifecycle, wallet and admin. The project was started from the UniMarket v2 codebase and rebuilt around the chore lifecycle. See `HANDOFF_NOTES.md` for the history of what was ported and why.

<div align="center"><sub>Built by <a href="https://github.com/ZiphoKhanyile">Zipho Khanyile</a> · Durban, South Africa</sub></div>
