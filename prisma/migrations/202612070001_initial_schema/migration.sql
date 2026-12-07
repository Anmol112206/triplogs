-- TripSplit Initial Schema (Postgres / Supabase)
-- Enforce minor-unit integer money, strict RLS, append-only audit log,
-- and mutual opt-in live location visibility.

create extension if not exists "pgcrypto";

-- ============================================================================
-- TABLES
-- ============================================================================

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  origin text not null check (char_length(trim(origin)) between 1 and 120),
  destination text not null check (char_length(trim(destination)) between 1 and 120),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  currency text not null default 'INR' check (currency in ('INR', 'USD', 'EUR', 'GBP', 'JPY', 'THB', 'AED', 'SGD')),
  timezone text not null default 'Asia/Kolkata',
  join_code text not null unique check (char_length(join_code) between 4 and 16),
  status text not null default 'active' check (status in ('active', 'closed')),
  budget_minor bigint null check (budget_minor is null or budget_minor > 0),
  is_demo boolean not null default false,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  closed_at timestamptz null
);

create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid null references auth.users(id),
  display_name text not null check (char_length(trim(display_name)) between 1 and 60),
  role text not null default 'member' check (role in ('admin', 'member')),
  upi_id_masked text null,
  joined_at timestamptz not null default now(),
  eligible_from timestamptz null, -- null means eligible from beginning including advance bookings
  left_at timestamptz null,
  is_active boolean not null default true,
  unique (trip_id, user_id)
);

create index if not exists idx_members_trip on public.members(trip_id);
create index if not exists idx_members_user on public.members(user_id);

-- Private UPI ID table: readable only by owner directly, or by trip members via rpc_get_payee_upi
create table if not exists public.member_upi_profiles (
  member_id uuid primary key references public.members(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid null references auth.users(id),
  upi_id text not null check (char_length(trim(upi_id)) between 3 and 100),
  updated_at timestamptz not null default now()
);

create table if not exists public.stops (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  order_key double precision not null,
  place text not null check (char_length(trim(place)) between 1 and 160),
  arrival_at timestamptz null,
  departure_at timestamptz null,
  stay_duration text null,
  notes text null,
  lat double precision null,
  lng double precision null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create index if not exists idx_stops_trip_order on public.stops(trip_id, order_key);

create table if not exists public.legs (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  from_stop_id uuid not null references public.stops(id) on delete cascade,
  to_stop_id uuid not null references public.stops(id) on delete cascade,
  travel_mode text not null default 'car' check (travel_mode in ('car', 'bus', 'train', 'flight', 'bike', 'walking')),
  notes text null,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (trip_id, from_stop_id, to_stop_id)
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  client_id text not null,
  title text not null check (char_length(trim(title)) between 1 and 160),
  amount_minor bigint not null check (amount_minor > 0),
  category text not null check (category in ('stay', 'food', 'transport', 'activities', 'shopping', 'other')),
  occurred_at timestamptz not null,
  payer_id uuid not null references public.members(id),
  split_type text not null check (split_type in ('equal', 'exact')),
  is_fixed_cost boolean not null default false,
  notes text null,
  receipt_path text null,
  status text not null default 'active' check (status in ('active', 'void')),
  needs_review boolean not null default false,
  version integer not null default 1,
  created_by_member_id uuid not null references public.members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (trip_id, client_id)
);

create index if not exists idx_expenses_trip_time on public.expenses(trip_id, occurred_at desc);

create table if not exists public.expense_shares (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.expenses(id) on delete cascade,
  member_id uuid not null references public.members(id),
  amount_minor bigint not null check (amount_minor >= 0),
  admin_override boolean not null default false,
  unique (expense_id, member_id)
);

create index if not exists idx_shares_expense on public.expense_shares(expense_id);

create table if not exists public.change_requests (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  expense_id uuid not null references public.expenses(id) on delete cascade,
  requested_by_member_id uuid not null references public.members(id),
  request_type text not null check (request_type in ('edit', 'void', 'restore')),
  reason text null,
  proposed_payload jsonb not null,
  affected_member_ids uuid[] not null,
  worse_off_member_ids uuid[] not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz null
);

create index if not exists idx_cr_trip_status on public.change_requests(trip_id, status);

create table if not exists public.change_request_approvals (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.change_requests(id) on delete cascade,
  member_id uuid not null references public.members(id),
  decision text not null check (decision in ('approve', 'reject')),
  created_at timestamptz not null default now(),
  unique (request_id, member_id)
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  client_id text not null,
  from_member_id uuid not null references public.members(id),
  to_member_id uuid not null references public.members(id),
  amount_minor bigint not null check (amount_minor > 0),
  method text not null check (method in ('upi', 'cash', 'bank_transfer')),
  reference_number text null,
  notes text null,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  created_by_member_id uuid not null references public.members(id),
  confirmed_by_member_id uuid null references public.members(id),
  created_at timestamptz not null default now(),
  confirmed_at timestamptz null,
  check (from_member_id <> to_member_id),
  unique (trip_id, client_id)
);

create unique index if not exists idx_payments_unique_ref
  on public.payments(trip_id, lower(trim(reference_number)))
  where reference_number is not null and length(trim(reference_number)) > 0 and status <> 'rejected';

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  expense_id uuid not null references public.expenses(id) on delete cascade,
  member_id uuid not null references public.members(id),
  body text not null check (char_length(trim(body)) between 1 and 1000),
  is_flagged boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  actor_member_id uuid null references public.members(id),
  action text not null,
  entity_type text not null,
  entity_id text not null,
  old_values jsonb null,
  new_values jsonb null,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_trip_time on public.audit_log(trip_id, created_at desc);

create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  stop_id uuid null references public.stops(id) on delete set null,
  leg_id uuid null references public.legs(id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 140),
  kind text not null check (kind in ('file', 'text')),
  text_content text null,
  storage_path text null,
  mime_type text null,
  size_bytes integer null check (size_bytes is null or size_bytes <= 5242880),
  uploaded_by_member_id uuid not null references public.members(id),
  allowed_member_ids uuid[] null, -- null => everyone travelling that part
  created_at timestamptz not null default now()
);

create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  question text not null check (char_length(trim(question)) between 1 and 240),
  created_by_member_id uuid not null references public.members(id),
  closes_at timestamptz not null,
  is_closed boolean not null default false,
  applied_option_id uuid null,
  applied_at timestamptz null,
  created_at timestamptz not null default now()
);

create table if not exists public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  label text not null check (char_length(trim(label)) between 1 and 160),
  action_type text not null default 'none' check (action_type in ('none', 'add_stop', 'set_leg_mode')),
  action_payload jsonb null,
  sort_order integer not null default 0
);

create table if not exists public.poll_votes (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  member_id uuid not null references public.members(id),
  created_at timestamptz not null default now(),
  unique (poll_id, member_id)
);

create table if not exists public.rally_pins (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  created_by_member_id uuid not null references public.members(id),
  place text not null check (char_length(trim(place)) between 1 and 160),
  meet_at timestamptz not null,
  notes text null,
  lat double precision null,
  lng double precision null,
  created_at timestamptz not null default now()
);

create table if not exists public.rally_responses (
  id uuid primary key default gen_random_uuid(),
  rally_pin_id uuid not null references public.rally_pins(id) on delete cascade,
  member_id uuid not null references public.members(id),
  status text not null check (status in ('on_my_way', 'here')),
  updated_at timestamptz not null default now(),
  unique (rally_pin_id, member_id)
);

create table if not exists public.live_locations (
  member_id uuid primary key references public.members(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  accuracy_meters double precision null,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- HELPER SECURITY FUNCTIONS
-- ============================================================================

create or replace function public.is_trip_member(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members
    where trip_id = p_trip_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_active_trip_member(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members
    where trip_id = p_trip_id and user_id = auth.uid() and is_active = true
  );
$$;

create or replace function public.is_trip_admin(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members
    where trip_id = p_trip_id and user_id = auth.uid() and role = 'admin' and is_active = true
  );
$$;

create or replace function public.current_member_id(p_trip_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.members
  where trip_id = p_trip_id and user_id = auth.uid()
  limit 1;
$$;

create or replace function public.can_access_attachment(p_attachment public.attachments)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members m
    where m.trip_id = p_attachment.trip_id
      and m.user_id = auth.uid()
      and (
        m.id = p_attachment.uploaded_by_member_id
        or m.role = 'admin'
        or p_attachment.allowed_member_ids is null
        or m.id = any(p_attachment.allowed_member_ids)
      )
  );
$$;

-- ============================================================================
-- ROW LEVEL SECURITY
-- ============================================================================

alter table public.trips enable row level security;
alter table public.members enable row level security;
alter table public.member_upi_profiles enable row level security;
alter table public.stops enable row level security;
alter table public.legs enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_shares enable row level security;
alter table public.change_requests enable row level security;
alter table public.change_request_approvals enable row level security;
alter table public.payments enable row level security;
alter table public.comments enable row level security;
alter table public.audit_log enable row level security;
alter table public.attachments enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
alter table public.rally_pins enable row level security;
alter table public.rally_responses enable row level security;
alter table public.live_locations enable row level security;

-- TRIPS: members read; authenticated users create via RPC or directly; admins update non-status fields via RPC
create policy "trips_select_member" on public.trips
  for select using (public.is_trip_member(id));

-- MEMBERS: members read trip roster; self can update display_name/upi_id_masked via RPC
create policy "members_select_member" on public.members
  for select using (public.is_trip_member(trip_id));

-- MEMBER UPI PROFILES: only the owner can read/write directly; payers read via rpc_get_payee_upi
create policy "upi_own_all" on public.member_upi_profiles
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- STOPS & LEGS: active members manage route; members read
create policy "stops_select_member" on public.stops
  for select using (public.is_trip_member(trip_id));
create policy "stops_insert_active" on public.stops
  for insert with check (public.is_active_trip_member(trip_id));
create policy "stops_update_active" on public.stops
  for update using (public.is_active_trip_member(trip_id));
create policy "stops_delete_active" on public.stops
  for delete using (public.is_active_trip_member(trip_id));

create policy "legs_select_member" on public.legs
  for select using (public.is_trip_member(trip_id));
create policy "legs_insert_active" on public.legs
  for insert with check (public.is_active_trip_member(trip_id));
create policy "legs_update_active" on public.legs
  for update using (public.is_active_trip_member(trip_id));
create policy "legs_delete_active" on public.legs
  for delete using (public.is_active_trip_member(trip_id));

-- MONEY TABLES (expenses, expense_shares, change_requests, approvals, payments, audit_log):
-- SELECT ONLY for trip members! All writes MUST go through SECURITY DEFINER RPCs.
create policy "expenses_select_member" on public.expenses
  for select using (public.is_trip_member(trip_id));

create policy "shares_select_member" on public.expense_shares
  for select using (
    exists (select 1 from public.expenses e where e.id = expense_id and public.is_trip_member(e.trip_id))
  );

create policy "cr_select_member" on public.change_requests
  for select using (public.is_trip_member(trip_id));

create policy "cra_select_member" on public.change_request_approvals
  for select using (
    exists (select 1 from public.change_requests cr where cr.id = request_id and public.is_trip_member(cr.trip_id))
  );

create policy "payments_select_member" on public.payments
  for select using (public.is_trip_member(trip_id));

create policy "audit_select_member" on public.audit_log
  for select using (public.is_trip_member(trip_id));

-- COMMENTS: trip members read, active members insert own comment
create policy "comments_select_member" on public.comments
  for select using (public.is_trip_member(trip_id));
create policy "comments_insert_active" on public.comments
  for insert with check (
    public.is_active_trip_member(trip_id)
    and member_id = public.current_member_id(trip_id)
  );

-- ATTACHMENTS (Ticket Vault): per-attachment access rule
create policy "attachments_select_allowed" on public.attachments
  for select using (public.can_access_attachment(attachments));
create policy "attachments_insert_active" on public.attachments
  for insert with check (
    public.is_active_trip_member(trip_id)
    and uploaded_by_member_id = public.current_member_id(trip_id)
  );
create policy "attachments_delete_owner_or_admin" on public.attachments
  for delete using (
    uploaded_by_member_id = public.current_member_id(trip_id)
    or public.is_trip_admin(trip_id)
  );

-- POLLS
create policy "polls_select_member" on public.polls
  for select using (public.is_trip_member(trip_id));
create policy "polls_insert_active" on public.polls
  for insert with check (
    public.is_active_trip_member(trip_id)
    and created_by_member_id = public.current_member_id(trip_id)
  );
create policy "poll_options_select_member" on public.poll_options
  for select using (
    exists (select 1 from public.polls p where p.id = poll_id and public.is_trip_member(p.trip_id))
  );
create policy "poll_options_insert_active" on public.poll_options
  for insert with check (
    exists (
      select 1 from public.polls p
      where p.id = poll_id
        and public.is_active_trip_member(p.trip_id)
        and p.created_by_member_id = public.current_member_id(p.trip_id)
    )
  );
create policy "poll_votes_select_member" on public.poll_votes
  for select using (
    exists (select 1 from public.polls p where p.id = poll_id and public.is_trip_member(p.trip_id))
  );
create policy "poll_votes_upsert_active" on public.poll_votes
  for all using (
    member_id = (
      select public.current_member_id(p.trip_id) from public.polls p where p.id = poll_id
    )
    and exists (
      select 1 from public.polls p
      where p.id = poll_id and p.is_closed = false and now() <= p.closes_at
        and public.is_active_trip_member(p.trip_id)
    )
  )
  with check (
    member_id = (
      select public.current_member_id(p.trip_id) from public.polls p where p.id = poll_id
    )
    and exists (
      select 1 from public.polls p
      where p.id = poll_id and p.is_closed = false and now() <= p.closes_at
        and public.is_active_trip_member(p.trip_id)
    )
  );

-- RALLY PINS
create policy "rally_pins_select_member" on public.rally_pins
  for select using (public.is_trip_member(trip_id));
create policy "rally_pins_insert_active" on public.rally_pins
  for insert with check (
    public.is_active_trip_member(trip_id)
    and created_by_member_id = public.current_member_id(trip_id)
  );
create policy "rally_responses_select_member" on public.rally_responses
  for select using (
    exists (select 1 from public.rally_pins rp where rp.id = rally_pin_id and public.is_trip_member(rp.trip_id))
  );
create policy "rally_responses_own" on public.rally_responses
  for all using (
    member_id = (select public.current_member_id(rp.trip_id) from public.rally_pins rp where rp.id = rally_pin_id)
  )
  with check (
    member_id = (select public.current_member_id(rp.trip_id) from public.rally_pins rp where rp.id = rally_pin_id)
  );

-- LIVE LOCATIONS: mutual opt-in enforced by RLS via SECURITY DEFINER helper (avoids self-referencing RLS recursion); hidden if > 15 minutes old
create or replace function public.is_sharing_live_location(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members me
    join public.live_locations my_loc
      on my_loc.member_id = me.id
     and my_loc.trip_id = p_trip_id
    where me.trip_id = p_trip_id
      and me.user_id = auth.uid()
      and me.is_active = true
  );
$$;

create policy "live_loc_mutual_select" on public.live_locations
  for select using (
    updated_at > (now() - interval '15 minutes')
    and public.is_sharing_live_location(trip_id)
  );

create policy "live_loc_own_upsert" on public.live_locations
  for insert with check (
    member_id = public.current_member_id(trip_id)
    and public.is_active_trip_member(trip_id)
    and exists (select 1 from public.trips t where t.id = trip_id and t.status = 'active')
  );

create policy "live_loc_own_update" on public.live_locations
  for update using (member_id = public.current_member_id(trip_id))
  with check (member_id = public.current_member_id(trip_id));

create policy "live_loc_own_delete" on public.live_locations
  for delete using (member_id = public.current_member_id(trip_id));

-- ============================================================================
-- PRIVATE STORAGE BUCKET FOR TICKETS & RECEIPTS
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('trip-vault', 'trip-vault', false)
on conflict (id) do nothing;

create policy "vault_storage_select" on storage.objects
  for select using (
    bucket_id = 'trip-vault'
    and (
      exists (
        select 1 from public.attachments a
        where a.storage_path = name and public.can_access_attachment(a)
      )
      or exists (
        select 1 from public.expenses e
        where e.receipt_path = name and public.is_trip_member(e.trip_id)
      )
    )
  );

create policy "vault_storage_insert" on storage.objects
  for insert with check (
    bucket_id = 'trip-vault'
    and auth.uid() is not null
    and public.is_active_trip_member((string_to_array(name, '/'))[1]::uuid)
  );

create policy "vault_storage_delete" on storage.objects
  for delete using (
    bucket_id = 'trip-vault'
    and (
      exists (
        select 1 from public.attachments a
        where a.storage_path = name
          and (a.uploaded_by_member_id = public.current_member_id(a.trip_id) or public.is_trip_admin(a.trip_id))
      )
    )
  );
