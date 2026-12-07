-- Realtime publication, optimistic-locked route RPCs, poll creation, and demo trip seeder.

do $$
declare
  t text;
  tables text[] := array[
    'trips', 'members', 'stops', 'legs', 'expenses', 'expense_shares',
    'change_requests', 'change_request_approvals', 'payments', 'comments',
    'audit_log', 'attachments', 'polls', 'poll_options', 'poll_votes',
    'rally_pins', 'rally_responses', 'live_locations'
  ];
begin
  foreach t in array tables loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception
      when duplicate_object then null;
      when undefined_object then null;
    end;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- Save Stop (Insert in middle or update with optimistic version lock)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_save_stop(
  p_trip_id uuid,
  p_stop_id uuid default null,
  p_order_key double precision default null,
  p_place text default '',
  p_arrival_at timestamptz default null,
  p_departure_at timestamptz default null,
  p_stay_duration text default null,
  p_notes text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_expected_version integer default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := public.current_member_id(p_trip_id);
  v_stop public.stops;
  v_new_id uuid;
  v_prev public.stops;
  v_next public.stops;
begin
  if not public.is_active_trip_member(p_trip_id) then
    raise exception 'Only active trip members can edit the route';
  end if;

  if p_stop_id is null then
    insert into public.stops (trip_id, order_key, place, arrival_at, departure_at, stay_duration, notes, lat, lng)
    values (p_trip_id, p_order_key, trim(p_place), p_arrival_at, p_departure_at, p_stay_duration, p_notes, p_lat, p_lng)
    returning id into v_new_id;

    select * into v_prev from public.stops
    where trip_id = p_trip_id and order_key < p_order_key
    order by order_key desc limit 1;

    select * into v_next from public.stops
    where trip_id = p_trip_id and order_key > p_order_key
    order by order_key asc limit 1;

    if v_prev.id is not null and v_next.id is not null then
      delete from public.legs
      where trip_id = p_trip_id and from_stop_id = v_prev.id and to_stop_id = v_next.id;
    end if;

    if v_prev.id is not null then
      insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode)
      values (p_trip_id, v_prev.id, v_new_id, 'car')
      on conflict (trip_id, from_stop_id, to_stop_id) do nothing;
    end if;

    if v_next.id is not null then
      insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode)
      values (p_trip_id, v_new_id, v_next.id, 'car')
      on conflict (trip_id, from_stop_id, to_stop_id) do nothing;
    end if;

    insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
    values (p_trip_id, v_actor_id, 'stop_added', 'stop', v_new_id::text, jsonb_build_object('place', p_place, 'order_key', p_order_key));

    return v_new_id;
  else
    select * into v_stop from public.stops where id = p_stop_id and trip_id = p_trip_id for update;
    if v_stop.id is null then raise exception 'Stop not found'; end if;
    if p_expected_version is not null and v_stop.version <> p_expected_version then
      raise exception 'Conflict: another member updated this stop. Please reload and try again.';
    end if;

    update public.stops
    set place = trim(p_place),
        order_key = coalesce(p_order_key, order_key),
        arrival_at = p_arrival_at,
        departure_at = p_departure_at,
        stay_duration = p_stay_duration,
        notes = p_notes,
        lat = coalesce(p_lat, lat),
        lng = coalesce(p_lng, lng),
        version = version + 1,
        updated_at = now()
    where id = p_stop_id;

    insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, old_values, new_values)
    values (p_trip_id, v_actor_id, 'stop_updated', 'stop', p_stop_id::text, jsonb_build_object('place', v_stop.place, 'version', v_stop.version), jsonb_build_object('place', p_place, 'version', v_stop.version + 1));

    return p_stop_id;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- Delete Stop (Preserves vault attachments as Unlinked; repairs adjacent leg)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_delete_stop(p_stop_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stop public.stops;
  v_actor_id uuid;
  v_prev public.stops;
  v_next public.stops;
begin
  select * into v_stop from public.stops where id = p_stop_id for update;
  if v_stop.id is null then raise exception 'Stop not found'; end if;
  if not public.is_active_trip_member(v_stop.trip_id) then raise exception 'Not authorized'; end if;

  v_actor_id := public.current_member_id(v_stop.trip_id);

  select * into v_prev from public.stops
  where trip_id = v_stop.trip_id and order_key < v_stop.order_key
  order by order_key desc limit 1;

  select * into v_next from public.stops
  where trip_id = v_stop.trip_id and order_key > v_stop.order_key
  order by order_key asc limit 1;

  update public.attachments set stop_id = null where stop_id = p_stop_id;
  update public.attachments set leg_id = null
  where leg_id in (select id from public.legs where from_stop_id = p_stop_id or to_stop_id = p_stop_id);

  delete from public.stops where id = p_stop_id;

  if v_prev.id is not null and v_next.id is not null then
    insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode)
    values (v_stop.trip_id, v_prev.id, v_next.id, 'car')
    on conflict (trip_id, from_stop_id, to_stop_id) do nothing;
  end if;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, old_values)
  values (v_stop.trip_id, v_actor_id, 'stop_deleted', 'stop', p_stop_id::text, jsonb_build_object('place', v_stop.place));
end;
$$;

-- ----------------------------------------------------------------------------
-- Reorder Stops
-- ----------------------------------------------------------------------------
create or replace function public.rpc_reorder_stops(
  p_trip_id uuid,
  p_ordered_stop_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_idx integer;
  v_count integer := array_length(p_ordered_stop_ids, 1);
  v_from uuid;
  v_to uuid;
  v_keep_leg_ids uuid[] := array[]::uuid[];
  v_leg_id uuid;
begin
  if not public.is_active_trip_member(p_trip_id) then raise exception 'Not authorized'; end if;
  if v_count is null or v_count = 0 then return; end if;

  for v_idx in 1..v_count loop
    update public.stops
    set order_key = v_idx * 1000, version = version + 1, updated_at = now()
    where id = p_ordered_stop_ids[v_idx] and trip_id = p_trip_id;
  end loop;

  if v_count >= 2 then
    for v_idx in 1..(v_count - 1) loop
      v_from := p_ordered_stop_ids[v_idx];
      v_to := p_ordered_stop_ids[v_idx + 1];
      select id into v_leg_id from public.legs
      where trip_id = p_trip_id and from_stop_id = v_from and to_stop_id = v_to;
      if v_leg_id is null then
        insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode)
        values (p_trip_id, v_from, v_to, 'car')
        returning id into v_leg_id;
      end if;
      v_keep_leg_ids := array_append(v_keep_leg_ids, v_leg_id);
    end loop;
  end if;

  update public.attachments set leg_id = null
  where trip_id = p_trip_id and leg_id is not null and not (leg_id = any(v_keep_leg_ids));

  delete from public.legs
  where trip_id = p_trip_id and not (id = any(v_keep_leg_ids));
end;
$$;

-- ----------------------------------------------------------------------------
-- Update Travel Mode for a Leg (version-checked)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_update_leg_mode(
  p_leg_id uuid,
  p_travel_mode text,
  p_expected_version integer default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_leg public.legs;
  v_new_ver integer;
begin
  select * into v_leg from public.legs where id = p_leg_id for update;
  if v_leg.id is null then raise exception 'Leg not found'; end if;
  if not public.is_active_trip_member(v_leg.trip_id) then raise exception 'Not authorized'; end if;
  if p_expected_version is not null and v_leg.version <> p_expected_version then
    raise exception 'Conflict: travel mode was updated by someone else';
  end if;

  v_new_ver := v_leg.version + 1;
  update public.legs set travel_mode = p_travel_mode, version = v_new_ver, updated_at = now() where id = p_leg_id;
  return v_new_ver;
end;
$$;

-- ----------------------------------------------------------------------------
-- Create Poll with Options
-- ----------------------------------------------------------------------------
create or replace function public.rpc_create_poll(
  p_trip_id uuid,
  p_question text,
  p_closes_at timestamptz,
  p_options jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := public.current_member_id(p_trip_id);
  v_poll_id uuid;
  v_opt jsonb;
  v_idx integer := 0;
begin
  if not public.is_active_trip_member(p_trip_id) then raise exception 'Not authorized'; end if;
  if jsonb_array_length(p_options) < 2 or jsonb_array_length(p_options) > 6 then
    raise exception 'Polls must have between 2 and 6 options';
  end if;

  insert into public.polls (trip_id, question, created_by_member_id, closes_at)
  values (p_trip_id, trim(p_question), v_actor_id, p_closes_at)
  returning id into v_poll_id;

  for v_opt in select * from jsonb_array_elements(p_options) loop
    insert into public.poll_options (poll_id, label, action_type, action_payload, sort_order)
    values (
      v_poll_id,
      trim(v_opt->>'label'),
      coalesce(v_opt->>'action_type', 'none'),
      v_opt->'action_payload',
      v_idx
    );
    v_idx := v_idx + 1;
  end loop;

  return v_poll_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- Seed Pre-Filled Demo Trip (Jaipur -> Pushkar -> Udaipur, Reference Scenario)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_seed_demo_trip(p_display_name text default 'Aman')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_trip_id uuid;
  v_join_code text;
  v_aman uuid;
  v_riya uuid;
  v_karan uuid;
  v_neha uuid;
  v_s1 uuid;
  v_s2 uuid;
  v_s3 uuid;
  v_e1 uuid;
  v_e2 uuid;
  v_e3 uuid;
  v_poll_id uuid;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;

  v_join_code := 'DM' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));

  insert into public.trips (name, origin, destination, start_date, end_date, currency, timezone, join_code, budget_minor, is_demo, created_by)
  values ('Rajasthan Road Trip (Demo)', 'Jaipur', 'Udaipur', current_date - 4, current_date + 2, 'INR', 'Asia/Kolkata', v_join_code, 2000000, true, v_user_id)
  returning id into v_trip_id;

  insert into public.members (trip_id, user_id, display_name, role, upi_id_masked, joined_at, eligible_from, is_active)
  values (v_trip_id, v_user_id, coalesce(nullif(trim(p_display_name), ''), 'Aman'), 'admin', 'ama***@okaxis', now() - interval '6 days', null, true)
  returning id into v_aman;

  insert into public.member_upi_profiles (member_id, trip_id, user_id, upi_id)
  values (v_aman, v_trip_id, v_user_id, 'aman.demo@okaxis');

  insert into public.members (trip_id, user_id, display_name, role, upi_id_masked, joined_at, eligible_from, is_active)
  values (v_trip_id, null, 'Riya', 'member', 'riy***@okhdfcbank', now() - interval '6 days', null, true)
  returning id into v_riya;

  insert into public.members (trip_id, user_id, display_name, role, upi_id_masked, joined_at, eligible_from, is_active)
  values (v_trip_id, null, 'Karan', 'member', 'kar***@oksbi', now() - interval '5 days', null, true)
  returning id into v_karan;

  insert into public.members (trip_id, user_id, display_name, role, upi_id_masked, joined_at, eligible_from, is_active)
  values (v_trip_id, null, 'Neha (Day 4)', 'member', 'neh***@okicici', now() - interval '1 day', now() - interval '1 day', true)
  returning id into v_neha;

  insert into public.stops (trip_id, order_key, place, arrival_at, departure_at, stay_duration, notes, lat, lng)
  values (v_trip_id, 1000, 'Jaipur', now() - interval '4 days', now() - interval '2 days', '2 nights', 'Hawa Mahal & Heritage Hotel check-in', 26.9124, 75.7873)
  returning id into v_s1;

  insert into public.stops (trip_id, order_key, place, arrival_at, departure_at, stay_duration, notes, lat, lng)
  values (v_trip_id, 2000, 'Pushkar', now() - interval '2 days', now() - interval '1 day', '1 night', 'Brahma Temple & sunset cafe', 26.4897, 74.5511)
  returning id into v_s2;

  insert into public.stops (trip_id, order_key, place, arrival_at, departure_at, stay_duration, notes, lat, lng)
  values (v_trip_id, 3000, 'Udaipur', now() - interval '1 day', now() + interval '2 days', '3 nights', 'Lake Pichola boat ride; Neha joins here', 24.5854, 73.7125)
  returning id into v_s3;

  insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode, notes)
  values (v_trip_id, v_s1, v_s2, 'car', 'NH48 highway drive (~2.5 hrs)'),
         (v_trip_id, v_s2, v_s3, 'train', 'Morning express to Udaipur');

  -- Expense 1: Hotel ₹9,000 paid by Aman, split Aman, Riya, Karan
  insert into public.expenses (trip_id, client_id, title, amount_minor, category, occurred_at, payer_id, split_type, is_fixed_cost, notes, created_by_member_id)
  values (v_trip_id, 'demo-hotel-9000', 'Jaipur Heritage Hotel (2 nights)', 900000, 'stay', now() - interval '4 days', v_aman, 'equal', true, 'Advance booking before Neha joined', v_aman)
  returning id into v_e1;
  insert into public.expense_shares (expense_id, member_id, amount_minor) values
    (v_e1, v_aman, 300000), (v_e1, v_riya, 300000), (v_e1, v_karan, 300000);

  -- Expense 2: Dinner ₹2,400 paid by Riya, split Aman, Riya, Karan
  insert into public.expenses (trip_id, client_id, title, amount_minor, category, occurred_at, payer_id, split_type, notes, created_by_member_id)
  values (v_trip_id, 'demo-dinner-2400', 'Chokhi Dhani Group Dinner', 240000, 'food', now() - interval '3 days', v_riya, 'equal', 'Day 2 dinner before Neha joined', v_riya)
  returning id into v_e2;
  insert into public.expense_shares (expense_id, member_id, amount_minor) values
    (v_e2, v_aman, 80000), (v_e2, v_riya, 80000), (v_e2, v_karan, 80000);

  -- Expense 3: Scooter ₹1,200 paid by Karan, split all 4 after Neha joined
  insert into public.expenses (trip_id, client_id, title, amount_minor, category, occurred_at, payer_id, split_type, notes, created_by_member_id)
  values (v_trip_id, 'demo-scooter-1200', 'Udaipur Scooter Rentals', 120000, 'transport', now() - interval '12 hours', v_karan, 'equal', 'Neha joined on Day 4', v_karan)
  returning id into v_e3;
  insert into public.expense_shares (expense_id, member_id, amount_minor) values
    (v_e3, v_aman, 30000), (v_e3, v_riya, 30000), (v_e3, v_karan, 30000), (v_e3, v_neha, 30000);

  -- Dummy booking vault item
  insert into public.attachments (trip_id, stop_id, title, kind, text_content, uploaded_by_member_id)
  values (v_trip_id, v_s1, 'Heritage Haveli Booking PNR (Demo)', 'text', 'PNR: DEMO-JAI-4829 · Check-in 12:00 PM · 2 Deluxe Rooms', v_aman);

  -- Sample route poll
  insert into public.polls (trip_id, question, created_by_member_id, closes_at)
  values (v_trip_id, 'Add Ajmer stop between Jaipur and Pushkar?', v_aman, now() + interval '12 hours')
  returning id into v_poll_id;

  insert into public.poll_options (poll_id, label, action_type, action_payload, sort_order) values
    (v_poll_id, 'Yes — add Ajmer after Jaipur', 'add_stop', jsonb_build_object('after_stop_id', v_s1, 'place', 'Ajmer', 'notes', 'Dargah Sharif & Ana Sagar Lake'), 0),
    (v_poll_id, 'No change — drive straight to Pushkar', 'none', null, 1);

  -- Sample rally pin
  insert into public.rally_pins (trip_id, created_by_member_id, place, meet_at, notes, lat, lng)
  values (v_trip_id, v_aman, 'Udaipur City Palace Main Gate', now() + interval '45 minutes', 'Meet near the ticket counter before boat boarding', 24.5764, 73.6835);

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (v_trip_id, v_aman, 'demo_trip_seeded', 'trip', v_trip_id::text, jsonb_build_object('join_code', v_join_code));

  return jsonb_build_object('trip_id', v_trip_id, 'member_id', v_aman, 'join_code', v_join_code);
end;
$$;

create or replace function public.rpc_update_trip_budget(
  p_trip_id uuid,
  p_budget_minor bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := public.current_member_id(p_trip_id);
begin
  if not public.is_trip_admin(p_trip_id) then
    raise exception 'Only trip admin can update budget';
  end if;
  update public.trips set budget_minor = p_budget_minor where id = p_trip_id;
  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (p_trip_id, v_actor_id, 'budget_updated', 'trip', p_trip_id::text, jsonb_build_object('budget_minor', p_budget_minor));
end;
$$;
