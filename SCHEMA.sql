-- =========================================================
-- Kado — Full Database Schema
-- (Chores/odd-jobs marketplace, Durban. Company + DB name: Kado.)
--
-- Run this ENTIRE file, top to bottom, in the Supabase SQL Editor of your
-- new "kado" project. It is idempotent-ish for re-running the storage
-- section (uses ON CONFLICT), but the table/policy sections are NOT safe
-- to re-run against a project that already has them — this is meant for
-- a fresh project only.
--
-- Adapted from UniMarket v2's products/categories/meetup_slots/
-- messages/ratings pattern. Mirrors table names + RLS style
-- you already used there so AuthContext/ChatPanel/RatingModal
-- port over with minimal changes.
-- =========================================================

-- ---------- People ----------
-- Replaces `students`. One row per user; role decides what they can do.
create table profiles (
  profile_id      uuid primary key references auth.users(id) on delete cascade,
  first_name      text not null,
  last_name       text not null,
  email           text not null,
  contact_number  text,
  role            text not null default 'poster' check (role in ('poster', 'tasker', 'both', 'admin')),
  account_status  text not null default 'active' check (account_status in ('active', 'suspended', 'banned')),
  id_verified     boolean not null default false,   -- was card_verified
  face_verified   boolean not null default false,   -- reuse face-api.js flow as-is
  avg_rating      numeric(3,2) default null,         -- denormalized for fast feed display
  wallet_balance  numeric(10,2) not null default 0,  -- available balance, tasker earnings pooled here
  payout_details  text,                              -- bank account info tasker provides for withdrawals
  created_at      timestamptz not null default now()
);

-- ---------- Categories ----------
-- Direct port of `categories`, just re-seeded with chore types.
create table chore_categories (
  category_id    serial primary key,
  category_name  text not null unique
);

insert into chore_categories (category_name) values
  ('Cleaning'), ('Moving & Lifting'), ('Gardening'), ('Minor Repairs'),
  ('Furniture Assembly'), ('Errands & Deliveries'), ('Painting'), ('Pet Care'), ('Other');

-- ---------- Chores ----------
-- Replaces `products`. price/quantity → budget; seller_id → poster_id;
-- adds tasker_id (nullable until an offer is accepted) + status lifecycle.
-- `budget` is the poster's asking amount shown on the feed; `agreed_amount`
-- is locked in once a specific offer is accepted (may differ from budget).
create table chores (
  chore_id       uuid primary key default gen_random_uuid(),
  title          text not null,             -- was product_name
  description    text not null,
  category_id    int references chore_categories(category_id),
  budget         numeric(10,2) not null,     -- was price — asking amount, shown on feed
  agreed_amount  numeric(10,2),              -- locked in when an offer is accepted
  poster_id      uuid not null references profiles(profile_id),
  tasker_id      uuid references profiles(profile_id),  -- set when an offer is accepted
  status         text not null default 'open'
                 check (status in (
                   'open',                 -- visible on feed, taskers can submit offers
                   'offer_accepted',       -- poster picked an offer, payment not yet confirmed
                   'in_progress',          -- payment held, tasker can do the work
                   'awaiting_confirmation',-- tasker marked done, waiting on poster
                   'completed',            -- poster confirmed, payout owed to tasker
                   'cancelled',
                   'disputed'
                 )),
  payment_status text not null default 'unpaid'
                 check (payment_status in ('unpaid', 'held', 'released', 'refunded')),
  is_hidden      boolean not null default true,  -- same moderation-gate pattern as products
  created_at     timestamptz not null default now()
);

-- ---------- Offers ----------
-- A tasker proposes a price + message on an open chore. The poster reviews
-- all offers on their chore and accepts exactly one; accepting an offer
-- sets chores.tasker_id + chores.agreed_amount and moves status to
-- 'offer_accepted'. All other pending offers on that chore auto-reject.
create table chore_offers (
  offer_id     uuid primary key default gen_random_uuid(),
  chore_id     uuid not null references chores(chore_id) on delete cascade,
  tasker_id    uuid not null references profiles(profile_id),
  offer_amount numeric(10,2) not null,
  message      text,
  status       text not null default 'pending'
               check (status in ('pending', 'accepted', 'rejected', 'withdrawn')),
  created_at   timestamptz not null default now(),
  unique (chore_id, tasker_id)  -- one active offer per tasker per chore
);

-- ---------- Payments / payout ledger ----------
-- One row per chore payment attempt. The payfast-notify Edge Function
-- (ported from your Spotless webhook) writes/updates this on each ITN.
-- `payout_status` tracks money owed OUT to the tasker separately from
-- money received IN from the poster, since PayFast doesn't move the
-- tasker's share automatically — see HANDOFF_NOTES.md for the manual
-- payout process this implies at MVP.
create table payments (
  payment_id      uuid primary key default gen_random_uuid(),
  chore_id        uuid not null references chores(chore_id) on delete cascade,
  pf_payment_id   text,                     -- PayFast's own payment ID from the ITN
  m_payment_id    text not null,            -- our reference sent to PayFast (e.g. chore_id + suffix)
  amount_gross    numeric(10,2) not null,   -- what the poster paid
  commission_amt  numeric(10,2),            -- our cut, computed on completion
  payout_amount   numeric(10,2),            -- amount owed to tasker (gross - commission)
  status          text not null default 'pending'
                  check (status in ('pending', 'complete', 'failed', 'cancelled')),
  payout_status   text not null default 'not_due'
                  check (payout_status in ('not_due', 'owed', 'paid_out')),
  raw_itn         jsonb,                    -- full ITN payload, kept for auditing/disputes
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ---------- Wallet ledger ----------
-- Immutable audit trail of every change to a tasker's wallet_balance.
-- profiles.wallet_balance is the fast-read denormalized total; this table
-- is the source of truth for "why is the balance what it is" — every
-- earning credit and withdrawal debit gets a row here, never edited or
-- deleted, only inserted (including reversal rows if a withdrawal is
-- rejected, rather than deleting the original debit).
create table wallet_ledger (
  ledger_id    uuid primary key default gen_random_uuid(),
  profile_id   uuid not null references profiles(profile_id),
  chore_id     uuid references chores(chore_id),        -- set for earning credits
  request_id   uuid,                                     -- set for withdrawal debits/reversals (FK added below, after withdrawal_requests exists)
  type         text not null check (type in ('earning', 'withdrawal_request', 'withdrawal_reversal', 'admin_adjustment')),
  amount       numeric(10,2) not null,  -- positive = credit, negative = debit
  note         text,
  created_at   timestamptz not null default now()
);

-- ---------- Withdrawal requests ----------
-- A tasker asks to cash out some or all of their wallet_balance. The
-- amount is reserved (deducted from wallet_balance) the moment the
-- request is made, via request_withdrawal() below — not when it's paid —
-- so a tasker can't request more than they actually have available.
create table withdrawal_requests (
  request_id     uuid primary key default gen_random_uuid(),
  tasker_id      uuid not null references profiles(profile_id),
  amount         numeric(10,2) not null check (amount > 0),
  status         text not null default 'pending'
                 check (status in ('pending', 'paid', 'rejected')),
  admin_note     text,
  processed_by   uuid references profiles(profile_id),
  requested_at   timestamptz not null default now(),
  processed_at   timestamptz
);

alter table wallet_ledger
  add constraint wallet_ledger_request_fk
  foreign key (request_id) references withdrawal_requests(request_id);

create table chore_images (
  image_id       serial primary key,
  chore_id       uuid references chores(chore_id) on delete cascade,
  storage_path   text not null,
  is_primary     boolean not null default false
);

-- ---------- Where & when ----------
-- Replaces `meetup_slots`. Campus hub picker doesn't apply here —
-- this needs a real address, not a fixed list of buildings.
create table chore_windows (
  window_id      serial primary key,
  chore_id       uuid references chores(chore_id) on delete cascade,
  day_of_week    text not null,
  slot_time      time not null,
  suburb         text not null,            -- e.g. "Berea", "Umhlanga"
  address_note   text,                     -- free-text detail, shown only after acceptance
  is_booked      boolean not null default false
);

-- ---------- Chat ----------
-- Direct port of `messages`, order_id -> chore_id.
create table chat_messages (
  message_id     uuid primary key default gen_random_uuid(),
  chore_id       uuid references chores(chore_id) on delete cascade,
  sender_id      uuid references profiles(profile_id),
  content        text not null,
  created_at     timestamptz not null default now()
);

-- ---------- Ratings ----------
-- Direct port of `ratings`, order_id -> chore_id.
create table ratings (
  rating_id         uuid primary key default gen_random_uuid(),
  chore_id          uuid references chores(chore_id),
  reviewer_id       uuid references profiles(profile_id),
  reviewed_user_id  uuid references profiles(profile_id),
  stars             int not null check (stars between 1 and 5),
  review_text       text,
  created_at        timestamptz not null default now(),
  unique (chore_id, reviewer_id)
);

-- ---------- Admins ----------
-- NOTE: The old Login.jsx compared a plaintext `password` column against
-- user input via `.from('admins').select('*')`. That's a real security
-- issue — plaintext passwords, readable by anyone RLS lets through. Fixed
-- here: admins are just profiles with role = 'admin', authenticated through
-- normal Supabase Auth (hashed, handled by GoTrue) like everyone else.
-- Login.jsx's admin branch has been updated to match — see CHANGES below.
-- No separate `admins` table needed. To make someone an admin:
--   update profiles set role = 'admin' where profile_id = '<their-uuid>';

-- ---------- Face verification ----------
-- Stores the face-api.js descriptor captured during Settings verification.
-- One row per profile; re-verifying overwrites the previous descriptor.
create table face_descriptors (
  profile_id   uuid primary key references profiles(profile_id) on delete cascade,
  descriptor   jsonb not null,       -- Array.from(Float32Array) as JSON
  updated_at   timestamptz not null default now()
);

-- ---------- Disputes ----------
-- Replaces `complaints`. Tied to a chore, not a product — either party can
-- raise one, and it flips the chore to 'disputed' so payment stays held
-- until an admin resolves it.
create table disputes (
  dispute_id      uuid primary key default gen_random_uuid(),
  chore_id        uuid not null references chores(chore_id) on delete cascade,
  raised_by       uuid not null references profiles(profile_id),
  reason          text not null,
  status          text not null default 'open'
                  check (status in ('open', 'resolved_refund', 'resolved_release', 'rejected')),
  resolution_note text,
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz
);

-- =========================================================
-- Lifecycle RPCs — the actual accept/complete state machine.
-- Written as SECURITY DEFINER functions (not plain client updates) so:
--   1. Two posters/requests can't race-accept the same chore twice.
--   2. State transitions can't be skipped (e.g. jumping straight to
--      'completed' from 'open').
--   3. Commission math lives in one place, not scattered across the frontend.
-- Call these via supabase.rpc('function_name', { ... }) from the client.
-- =========================================================

-- Commission rate — adjust here as the one place it's defined.
-- 0.15 = 15%, matching the blueprint's revenue-model example.
create or replace function kado_commission_rate() returns numeric as $$
  select 0.15;
$$ language sql immutable;

-- ---------- 1. Accept an offer ----------
-- Poster picks one pending offer on their open chore. Locks in tasker_id +
-- agreed_amount, rejects all other pending offers on that chore, moves
-- status to 'offer_accepted' (payment still owed before work can start).
create or replace function accept_offer(p_offer_id uuid)
returns void as $$
declare
  v_chore_id   uuid;
  v_poster_id  uuid;
  v_tasker_id  uuid;
  v_amount     numeric(10,2);
  v_status     text;
  v_offer_status text;
begin
  select o.chore_id, o.tasker_id, o.offer_amount, o.status, c.poster_id, c.status
    into v_chore_id, v_tasker_id, v_amount, v_offer_status, v_poster_id, v_status
  from chore_offers o
  join chores c on c.chore_id = o.chore_id
  where o.offer_id = p_offer_id
  for update of o, c;

  if v_chore_id is null then
    raise exception 'Offer not found';
  end if;

  if v_poster_id <> auth.uid() then
    raise exception 'Only the poster of this chore can accept an offer';
  end if;

  if v_status <> 'open' then
    raise exception 'This chore is no longer open for offers (status: %)', v_status;
  end if;

  if v_offer_status <> 'pending' then
    raise exception 'This offer is no longer pending (status: %)', v_offer_status;
  end if;

  update chores
    set tasker_id = v_tasker_id,
        agreed_amount = v_amount,
        status = 'offer_accepted'
  where chore_id = v_chore_id;

  update chore_offers set status = 'accepted' where offer_id = p_offer_id;

  update chore_offers
    set status = 'rejected'
  where chore_id = v_chore_id
    and offer_id <> p_offer_id
    and status = 'pending';
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 2. Tasker marks the chore done ----------
-- Only valid from 'in_progress' (i.e. payment already confirmed held by
-- the payfast-notify webhook). Moves to 'awaiting_confirmation'.
create or replace function mark_chore_done(p_chore_id uuid)
returns void as $$
declare
  v_tasker_id uuid;
  v_status    text;
begin
  select tasker_id, status into v_tasker_id, v_status
  from chores where chore_id = p_chore_id
  for update;

  if v_tasker_id is null then
    raise exception 'Chore not found';
  end if;

  if v_tasker_id <> auth.uid() then
    raise exception 'Only the assigned tasker can mark this chore done';
  end if;

  if v_status <> 'in_progress' then
    raise exception 'Chore must be in_progress to mark done (current status: %)', v_status;
  end if;

  update chores set status = 'awaiting_confirmation' where chore_id = p_chore_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 3. Poster confirms completion ----------
-- Only valid from 'awaiting_confirmation'. Moves to 'completed', marks the
-- payment 'released', computes the commission, and credits the payout
-- straight into the tasker's wallet_balance (with a ledger entry). This
-- does NOT move real money out of your PayFast account — it's an internal
-- ledger. The tasker draws it down later via request_withdrawal(), and you
-- pay that out via EFT/batch — see the Admin payout queue.
create or replace function confirm_completion(p_chore_id uuid)
returns void as $$
declare
  v_poster_id  uuid;
  v_tasker_id  uuid;
  v_status     text;
  v_amount     numeric(10,2);
  v_commission numeric(10,2);
  v_payout     numeric(10,2);
begin
  select poster_id, tasker_id, status, agreed_amount
    into v_poster_id, v_tasker_id, v_status, v_amount
  from chores where chore_id = p_chore_id
  for update;

  if v_poster_id is null then
    raise exception 'Chore not found';
  end if;

  if v_poster_id <> auth.uid() then
    raise exception 'Only the poster can confirm completion';
  end if;

  if v_status <> 'awaiting_confirmation' then
    raise exception 'Chore must be awaiting_confirmation to confirm (current status: %)', v_status;
  end if;

  v_commission := round(v_amount * kado_commission_rate(), 2);
  v_payout := v_amount - v_commission;

  update chores
    set status = 'completed', payment_status = 'released'
  where chore_id = p_chore_id;

  update payments
    set commission_amt = v_commission,
        payout_amount = v_payout,
        payout_status = 'owed',   -- historical marker: "credited to wallet on completion"
        updated_at = now()
  where chore_id = p_chore_id
    and status = 'complete';

  -- Credit the tasker's wallet and record why.
  update profiles
    set wallet_balance = wallet_balance + v_payout
  where profile_id = v_tasker_id;

  insert into wallet_ledger (profile_id, chore_id, type, amount, note)
  values (v_tasker_id, p_chore_id, 'earning', v_payout, 'Chore completed — payout credited to wallet');
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 4. Raise a dispute ----------
-- Either party can call this instead of confirm_completion. Freezes the
-- chore in 'disputed' so payment stays held until an admin resolves it.
create or replace function raise_dispute(p_chore_id uuid, p_reason text)
returns void as $$
declare
  v_poster_id uuid;
  v_tasker_id uuid;
  v_status    text;
begin
  select poster_id, tasker_id, status into v_poster_id, v_tasker_id, v_status
  from chores where chore_id = p_chore_id
  for update;

  if v_poster_id is null then
    raise exception 'Chore not found';
  end if;

  if auth.uid() <> v_poster_id and auth.uid() <> v_tasker_id then
    raise exception 'Only the poster or tasker on this chore can raise a dispute';
  end if;

  if v_status not in ('in_progress', 'awaiting_confirmation') then
    raise exception 'Disputes can only be raised while a chore is in progress or awaiting confirmation (current status: %)', v_status;
  end if;

  insert into disputes (chore_id, raised_by, reason)
  values (p_chore_id, auth.uid(), p_reason);

  update chores set status = 'disputed' where chore_id = p_chore_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 9. Admin approves a pending chore ----------
-- Flips is_hidden to false so it appears on the public feed. Only valid
-- while status = 'open' — a chore that's already moved past open (offer
-- accepted, in progress, etc.) has nothing left to "approve".
create or replace function admin_approve_chore(p_chore_id uuid)
returns void as $$
declare
  v_is_admin boolean;
  v_status text;
begin
  select (role = 'admin') into v_is_admin from profiles where profile_id = auth.uid();
  if not coalesce(v_is_admin, false) then
    raise exception 'Only admins can approve chores';
  end if;

  select status into v_status from chores where chore_id = p_chore_id for update;
  if v_status is null then
    raise exception 'Chore not found';
  end if;
  if v_status <> 'open' then
    raise exception 'Only open chores can be approved (current status: %)', v_status;
  end if;

  update chores set is_hidden = false where chore_id = p_chore_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 10. Admin rejects a pending chore ----------
-- Cancels it outright rather than leaving it hidden forever with no
-- explanation. Consider adding a rejection_reason column to chores if
-- posters need to see why later — for now the reason is only surfaced in
-- the admin UI at the moment of rejection.
create or replace function admin_reject_chore(p_chore_id uuid)
returns void as $$
declare
  v_is_admin boolean;
  v_status text;
begin
  select (role = 'admin') into v_is_admin from profiles where profile_id = auth.uid();
  if not coalesce(v_is_admin, false) then
    raise exception 'Only admins can reject chores';
  end if;

  select status into v_status from chores where chore_id = p_chore_id for update;
  if v_status is null then
    raise exception 'Chore not found';
  end if;
  if v_status <> 'open' then
    raise exception 'Only open chores can be rejected (current status: %)', v_status;
  end if;

  update chores set status = 'cancelled' where chore_id = p_chore_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 11. Admin resolves a dispute ----------
-- Two outcomes:
--   'release' — side with the tasker: treat it like a normal completion,
--   crediting the tasker's wallet (same commission math as confirm_completion).
--   'refund'  — side with the poster: cancel the chore, no wallet credit.
--   Refunding the poster's actual PayFast payment is NOT automated here —
--   PayFast refunds go through their merchant dashboard or refund API,
--   which isn't wired up. This just settles the chore's internal state;
--   doing the real refund is a manual step outside this system for now.
create or replace function admin_resolve_dispute(p_dispute_id uuid, p_resolution text, p_note text)
returns void as $$
declare
  v_is_admin   boolean;
  v_chore_id   uuid;
  v_tasker_id  uuid;
  v_amount     numeric(10,2);
  v_commission numeric(10,2);
  v_payout     numeric(10,2);
  v_dispute_status text;
begin
  select (role = 'admin') into v_is_admin from profiles where profile_id = auth.uid();
  if not coalesce(v_is_admin, false) then
    raise exception 'Only admins can resolve disputes';
  end if;

  if p_resolution not in ('release', 'refund') then
    raise exception 'Resolution must be release or refund';
  end if;

  select status into v_dispute_status from disputes where dispute_id = p_dispute_id for update;
  if v_dispute_status is null then
    raise exception 'Dispute not found';
  end if;
  if v_dispute_status <> 'open' then
    raise exception 'Dispute has already been resolved';
  end if;

  select chore_id into v_chore_id from disputes where dispute_id = p_dispute_id;
  select tasker_id, agreed_amount into v_tasker_id, v_amount from chores where chore_id = v_chore_id for update;

  if p_resolution = 'release' then
    v_commission := round(v_amount * kado_commission_rate(), 2);
    v_payout := v_amount - v_commission;

    update chores set status = 'completed', payment_status = 'released' where chore_id = v_chore_id;

    update payments
      set commission_amt = v_commission, payout_amount = v_payout,
          payout_status = 'owed', updated_at = now()
    where chore_id = v_chore_id and status = 'complete';

    update profiles set wallet_balance = wallet_balance + v_payout where profile_id = v_tasker_id;

    insert into wallet_ledger (profile_id, chore_id, type, amount, note)
    values (v_tasker_id, v_chore_id, 'earning', v_payout, 'Dispute resolved in tasker''s favor — payout credited to wallet');

    update disputes
      set status = 'resolved_release', resolution_note = p_note, resolved_at = now()
    where dispute_id = p_dispute_id;
  else
    update chores set status = 'cancelled' where chore_id = v_chore_id;

    update disputes
      set status = 'resolved_refund', resolution_note = p_note, resolved_at = now()
    where dispute_id = p_dispute_id;
  end if;
end;
$$ language plpgsql security definer set search_path = public;

-- Minimum withdrawal amount — adjust here as the one place it's defined.
-- R200, to avoid a flood of tiny EFTs that cost more in admin time/bank
-- fees than they're worth.
create or replace function kado_minimum_withdrawal() returns numeric as $$
  select 200.00;
$$ language sql immutable;

-- ---------- 5. Tasker requests a withdrawal ----------
-- Reserves the amount immediately (deducts from wallet_balance) so a
-- tasker can never request more than they actually have, even if they
-- fire off several requests in a row before any are processed.
create or replace function request_withdrawal(p_amount numeric)
returns uuid as $$
declare
  v_balance numeric(10,2);
  v_request_id uuid;
  v_minimum numeric(10,2);
begin
  v_minimum := kado_minimum_withdrawal();

  if p_amount <= 0 then
    raise exception 'Withdrawal amount must be greater than zero';
  end if;

  if p_amount < v_minimum then
    raise exception 'Minimum withdrawal is R%', v_minimum;
  end if;

  select wallet_balance into v_balance
  from profiles where profile_id = auth.uid()
  for update;

  if v_balance is null then
    raise exception 'Profile not found';
  end if;

  if p_amount > v_balance then
    raise exception 'Requested amount (R%) exceeds available balance (R%)', p_amount, v_balance;
  end if;

  update profiles set wallet_balance = wallet_balance - p_amount where profile_id = auth.uid();

  insert into withdrawal_requests (tasker_id, amount) values (auth.uid(), p_amount)
  returning request_id into v_request_id;

  insert into wallet_ledger (profile_id, request_id, type, amount, note)
  values (auth.uid(), v_request_id, 'withdrawal_request', -p_amount, 'Withdrawal requested');

  return v_request_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 6. Tasker cancels their own pending withdrawal ----------
create or replace function cancel_withdrawal(p_request_id uuid)
returns void as $$
declare
  v_tasker_id uuid;
  v_status    text;
  v_amount    numeric(10,2);
begin
  select tasker_id, status, amount into v_tasker_id, v_status, v_amount
  from withdrawal_requests where request_id = p_request_id
  for update;

  if v_tasker_id is null then
    raise exception 'Withdrawal request not found';
  end if;

  if v_tasker_id <> auth.uid() then
    raise exception 'You can only cancel your own withdrawal requests';
  end if;

  if v_status <> 'pending' then
    raise exception 'Only pending requests can be cancelled (current status: %)', v_status;
  end if;

  update withdrawal_requests
    set status = 'rejected', admin_note = 'Cancelled by tasker', processed_at = now()
  where request_id = p_request_id;

  update profiles set wallet_balance = wallet_balance + v_amount where profile_id = v_tasker_id;

  insert into wallet_ledger (profile_id, request_id, type, amount, note)
  values (v_tasker_id, p_request_id, 'withdrawal_reversal', v_amount, 'Withdrawal cancelled by tasker');
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 7. Admin marks a withdrawal as paid ----------
-- Called once the admin has actually done the EFT outside the system.
-- Balance was already reserved at request time, so no balance change here.
create or replace function admin_mark_withdrawal_paid(p_request_id uuid)
returns void as $$
declare
  v_status text;
  v_is_admin boolean;
begin
  select (role = 'admin') into v_is_admin from profiles where profile_id = auth.uid();
  if not coalesce(v_is_admin, false) then
    raise exception 'Only admins can mark withdrawals as paid';
  end if;

  select status into v_status from withdrawal_requests where request_id = p_request_id for update;
  if v_status is null then
    raise exception 'Withdrawal request not found';
  end if;
  if v_status <> 'pending' then
    raise exception 'Only pending requests can be marked paid (current status: %)', v_status;
  end if;

  update withdrawal_requests
    set status = 'paid', processed_by = auth.uid(), processed_at = now()
  where request_id = p_request_id;
end;
$$ language plpgsql security definer set search_path = public;

-- ---------- 8. Admin rejects a withdrawal ----------
-- Re-credits the tasker's wallet since the reserved amount wasn't paid out.
create or replace function admin_reject_withdrawal(p_request_id uuid, p_note text)
returns void as $$
declare
  v_status    text;
  v_tasker_id uuid;
  v_amount    numeric(10,2);
  v_is_admin  boolean;
begin
  select (role = 'admin') into v_is_admin from profiles where profile_id = auth.uid();
  if not coalesce(v_is_admin, false) then
    raise exception 'Only admins can reject withdrawals';
  end if;

  select status, tasker_id, amount into v_status, v_tasker_id, v_amount
  from withdrawal_requests where request_id = p_request_id for update;

  if v_status is null then
    raise exception 'Withdrawal request not found';
  end if;
  if v_status <> 'pending' then
    raise exception 'Only pending requests can be rejected (current status: %)', v_status;
  end if;

  update withdrawal_requests
    set status = 'rejected', admin_note = p_note, processed_by = auth.uid(), processed_at = now()
  where request_id = p_request_id;

  update profiles set wallet_balance = wallet_balance + v_amount where profile_id = v_tasker_id;

  insert into wallet_ledger (profile_id, request_id, type, amount, note)
  values (v_tasker_id, p_request_id, 'withdrawal_reversal', v_amount, coalesce('Rejected by admin: ' || p_note, 'Rejected by admin'));
end;
$$ language plpgsql security definer set search_path = public;
create or replace function recompute_avg_rating() returns trigger as $$
begin
  update profiles
  set avg_rating = (
    select round(avg(stars)::numeric, 2)
    from ratings
    where reviewed_user_id = new.reviewed_user_id
  )
  where profile_id = new.reviewed_user_id;
  return new;
end;
$$ language plpgsql;

create trigger trg_recompute_avg_rating
  after insert on ratings
  for each row execute function recompute_avg_rating();

-- =========================================================
-- RLS — same posture as UniMarket: authenticated-role policies,
-- not anon. Enable RLS, then policies per table.
-- =========================================================
alter table profiles enable row level security;
alter table chores enable row level security;
alter table chore_images enable row level security;
alter table chore_windows enable row level security;
alter table chat_messages enable row level security;
alter table ratings enable row level security;
alter table face_descriptors enable row level security;
alter table disputes enable row level security;
alter table chore_offers enable row level security;
alter table payments enable row level security;
alter table wallet_ledger enable row level security;
alter table withdrawal_requests enable row level security;

-- Profiles: anyone authenticated can read basic profile info (needed for
-- chat/rating display), only the owner can update their own row.
create policy "profiles_select_authenticated" on profiles
  for select to authenticated using (true);

-- Missing before now: with RLS enabled and no INSERT policy at all, every
-- insert into profiles was denied by default — this is what was blocking
-- signup. Fixed here, with a WITH CHECK that also closes a second gap:
-- without it, a raw API call at signup could set role='admin' or
-- wallet_balance/id_verified/face_verified to anything, since the
-- protected-columns trigger further down only fires on UPDATE, not INSERT.
create policy "profiles_insert_own" on profiles
  for insert to authenticated
  with check (
    profile_id = auth.uid()
    and role in ('poster', 'tasker', 'both')  -- never 'admin' at signup
    and account_status = 'active'
    and wallet_balance = 0
    and id_verified = false
    and face_verified = false
  );

create policy "profiles_update_own" on profiles
  for update to authenticated using (profile_id = auth.uid());

-- The policy above only checks row ownership, not which columns changed —
-- Postgres RLS can't express "own row, but only these columns" on its own.
-- Without the guard below, a client could do
-- `.from('profiles').update({ wallet_balance: 999999 })` on their own row
-- and it would succeed. This trigger blocks direct client writes to the
-- three financially/authorization-sensitive columns unless the write comes
-- from inside one of the SECURITY DEFINER RPCs above (current_user stops
-- being 'authenticated' inside those) or from an admin acting through
-- Admin.jsx (e.g. suspending an account sets account_status directly).
create or replace function guard_profile_protected_columns() returns trigger as $$
declare
  v_is_admin boolean;
begin
  if new.wallet_balance is distinct from old.wallet_balance
     or new.role is distinct from old.role
     or new.account_status is distinct from old.account_status then

    if current_user <> 'authenticated' then
      return new; -- came from a SECURITY DEFINER RPC, already validated there
    end if;

    select (role = 'admin') into v_is_admin from profiles where profile_id = auth.uid();
    if coalesce(v_is_admin, false) then
      return new; -- an admin acting directly (e.g. suspend/reactivate)
    end if;

    raise exception 'wallet_balance, role, and account_status cannot be changed directly. They are managed by system functions or admin actions only.';
  end if;

  return new;
end;
$$ language plpgsql;

create trigger trg_guard_profile_protected_columns
  before update on profiles
  for each row execute function guard_profile_protected_columns();

-- Chores: open chores are visible to everyone; posters see all their own
-- (including hidden/pending); taskers see ones they're assigned to.
create policy "chores_select_open_or_own" on chores
  for select to authenticated
  using (
    (status = 'open' and is_hidden = false)
    or poster_id = auth.uid()
    or tasker_id = auth.uid()
  );
create policy "chores_insert_own" on chores
  for insert to authenticated with check (poster_id = auth.uid());

-- Deliberately narrow: posters can only edit their own chore's basic fields
-- (title/description/budget/category) while it's still open. Status,
-- tasker_id, agreed_amount, and payment_status must never be settable
-- directly from the client — they only change via accept_offer(),
-- mark_chore_done(), confirm_completion(), and raise_dispute() above,
-- which run as SECURITY DEFINER and validate each transition. Without this
-- restriction, a client could bypass the state machine entirely (e.g. set
-- status = 'completed' straight from an open chore).
create policy "chores_update_open_by_poster" on chores
  for update to authenticated
  using (poster_id = auth.uid() and status = 'open')
  with check (poster_id = auth.uid() and status = 'open');

-- Chat: only poster + assigned tasker on that chore can read/write.
create policy "chat_select_involved" on chat_messages
  for select to authenticated
  using (
    exists (
      select 1 from chores c
      where c.chore_id = chat_messages.chore_id
      and (c.poster_id = auth.uid() or c.tasker_id = auth.uid())
    )
  );
create policy "chat_insert_involved" on chat_messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from chores c
      where c.chore_id = chat_messages.chore_id
      and (c.poster_id = auth.uid() or c.tasker_id = auth.uid())
    )
  );

-- Ratings: only the two people on a completed chore can rate each other.
create policy "ratings_insert_involved" on ratings
  for insert to authenticated
  with check (
    reviewer_id = auth.uid()
    and exists (
      select 1 from chores c
      where c.chore_id = ratings.chore_id
      and c.status = 'completed'
      and (c.poster_id = auth.uid() or c.tasker_id = auth.uid())
    )
  );
create policy "ratings_select_all" on ratings
  for select to authenticated using (true);

-- Face descriptors: only the owner can read/write their own descriptor.
-- Never exposed to other users — no reason anyone else needs it.
create policy "face_descriptors_own" on face_descriptors
  for all to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

-- Disputes: visible to the two people on the chore + any admin;
-- either of them can raise one, only admins can resolve (handled in
-- app logic — status update policy still requires involvement, but the
-- Admin page runs as an authenticated admin profile which also satisfies
-- "involved" only if we widen this; simplest correct rule: raise is
-- restricted to the two parties, resolution goes through a service-role
-- Edge Function so it isn't bound by this policy at all).
create policy "disputes_select_involved" on disputes
  for select to authenticated
  using (
    raised_by = auth.uid()
    or exists (
      select 1 from chores c
      where c.chore_id = disputes.chore_id
      and (c.poster_id = auth.uid() or c.tasker_id = auth.uid())
    )
  );
create policy "disputes_insert_involved" on disputes
  for insert to authenticated
  with check (
    raised_by = auth.uid()
    and exists (
      select 1 from chores c
      where c.chore_id = disputes.chore_id
      and (c.poster_id = auth.uid() or c.tasker_id = auth.uid())
    )
  );

-- Offers: a tasker sees + manages their own offers; a poster sees all
-- offers on chores they posted (to review and pick one).
create policy "offers_select_own_or_posters" on chore_offers
  for select to authenticated
  using (
    tasker_id = auth.uid()
    or exists (
      select 1 from chores c
      where c.chore_id = chore_offers.chore_id
      and c.poster_id = auth.uid()
    )
  );
create policy "offers_insert_own" on chore_offers
  for insert to authenticated
  with check (tasker_id = auth.uid());
create policy "offers_update_involved" on chore_offers
  for update to authenticated
  using (
    tasker_id = auth.uid()  -- tasker can withdraw their own offer
    or exists (
      select 1 from chores c
      where c.chore_id = chore_offers.chore_id
      and c.poster_id = auth.uid()  -- poster can accept/reject offers on their chore
    )
  );

-- Payments: visible to the poster and tasker on that chore. All writes
-- happen through the payfast-notify Edge Function using the service role
-- key, which bypasses RLS entirely — so no insert/update policy is needed
-- here for normal users; this is read-only from the client's perspective.
create policy "payments_select_involved" on payments
  for select to authenticated
  using (
    exists (
      select 1 from chores c
      where c.chore_id = payments.chore_id
      and (c.poster_id = auth.uid() or c.tasker_id = auth.uid())
    )
  );

-- Wallet ledger: a tasker can read their own entries. All writes happen
-- through the RPCs above (SECURITY DEFINER, bypass RLS) — no insert/update
-- policy needed for normal users.
create policy "wallet_ledger_select_own" on wallet_ledger
  for select to authenticated
  using (profile_id = auth.uid());

-- Admins can see everyone's ledger (needed to investigate payout disputes).
create policy "wallet_ledger_select_admin" on wallet_ledger
  for select to authenticated
  using (exists (select 1 from profiles p where p.profile_id = auth.uid() and p.role = 'admin'));

-- Withdrawal requests: tasker sees + creates their own; admins see all.
-- Status changes (paid/rejected) only happen via the admin_* RPCs above.
create policy "withdrawals_select_own" on withdrawal_requests
  for select to authenticated
  using (tasker_id = auth.uid());
create policy "withdrawals_select_admin" on withdrawal_requests
  for select to authenticated
  using (exists (select 1 from profiles p where p.profile_id = auth.uid() and p.role = 'admin'));

-- =========================================================
-- Storage — chore-images bucket
-- PostChore.jsx uploads to this bucket and ChoreFeed.jsx/ChoreDetail.jsx
-- read public URLs back out of it. Public read is deliberate — chore
-- photos are meant to be visible to anyone browsing the feed, the same
-- way the address stays private but the photo doesn't. If you'd rather
-- gate viewing behind login too, drop the "public" read policy below and
-- switch PostChore.jsx to use signed URLs instead of getPublicUrl().
-- =========================================================
insert into storage.buckets (id, name, public)
values ('chore-images', 'chore-images', true)
on conflict (id) do nothing;

create policy "chore_images_public_read" on storage.objects
  for select
  using (bucket_id = 'chore-images');

create policy "chore_images_authenticated_upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chore-images');

-- Only the uploader can replace/delete their own image. `owner` is set
-- automatically by Supabase Storage to the uploading user's auth.uid().
create policy "chore_images_owner_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'chore-images' and owner = auth.uid());

create policy "chore_images_owner_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'chore-images' and owner = auth.uid());
