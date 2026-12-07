-- TripSplit Transactional RPCs
-- Every money write, trip join/create, membership exit, change request,
-- payment confirmation, and route poll application runs atomically in Postgres.

create or replace function public.mask_upi_id(p_upi text)
returns text
language plpgsql
immutable
as $$
declare
  at_pos integer;
  local_part text;
  domain_part text;
begin
  if p_upi is null or length(trim(p_upi)) = 0 then
    return null;
  end if;
  at_pos := position('@' in p_upi);
  if at_pos <= 1 then
    return left(p_upi, 2) || '***';
  end if;
  local_part := left(p_upi, at_pos - 1);
  domain_part := substring(p_upi from at_pos);
  if length(local_part) <= 3 then
    return left(local_part, 1) || '***' || domain_part;
  end if;
  return left(local_part, 3) || '***' || domain_part;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. Create Trip (also seeds Origin & Destination stops and creator as Admin)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_create_trip(
  p_name text,
  p_origin text,
  p_destination text,
  p_start_date date,
  p_end_date date,
  p_currency text,
  p_timezone text,
  p_display_name text,
  p_upi_id text default null,
  p_budget_minor bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_trip_id uuid;
  v_member_id uuid;
  v_stop1_id uuid;
  v_stop2_id uuid;
  v_join_code text;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  v_join_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.trips (name, origin, destination, start_date, end_date, currency, timezone, join_code, budget_minor, created_by)
  values (trim(p_name), trim(p_origin), trim(p_destination), p_start_date, p_end_date, p_currency, coalesce(nullif(trim(p_timezone), ''), 'Asia/Kolkata'), v_join_code, p_budget_minor, v_user_id)
  returning id into v_trip_id;

  insert into public.members (trip_id, user_id, display_name, role, upi_id_masked, joined_at, eligible_from, is_active)
  values (v_trip_id, v_user_id, trim(p_display_name), 'admin', public.mask_upi_id(p_upi_id), now(), null, true)
  returning id into v_member_id;

  if p_upi_id is not null and length(trim(p_upi_id)) > 0 then
    insert into public.member_upi_profiles (member_id, trip_id, user_id, upi_id)
    values (v_member_id, v_trip_id, v_user_id, trim(p_upi_id));
  end if;

  insert into public.stops (trip_id, order_key, place)
  values (v_trip_id, 1000, trim(p_origin))
  returning id into v_stop1_id;

  insert into public.stops (trip_id, order_key, place)
  values (v_trip_id, 2000, trim(p_destination))
  returning id into v_stop2_id;

  insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode)
  values (v_trip_id, v_stop1_id, v_stop2_id, 'car');

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (v_trip_id, v_member_id, 'trip_created', 'trip', v_trip_id::text, jsonb_build_object('name', p_name, 'join_code', v_join_code));

  return jsonb_build_object('trip_id', v_trip_id, 'member_id', v_member_id, 'join_code', v_join_code);
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Join Trip by Join Code
-- ----------------------------------------------------------------------------
create or replace function public.rpc_join_trip(
  p_join_code text,
  p_display_name text,
  p_upi_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_trip public.trips;
  v_existing public.members;
  v_member_id uuid;
  v_eligible_from timestamptz;
  v_start_ts timestamptz;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  select * into v_trip from public.trips
  where upper(join_code) = upper(trim(p_join_code))
  limit 1;

  if v_trip.id is null then
    raise exception 'Invalid join code';
  end if;

  select * into v_existing from public.members
  where trip_id = v_trip.id and user_id = v_user_id;

  if v_existing.id is not null then
    return jsonb_build_object('trip_id', v_trip.id, 'member_id', v_existing.id, 'already_member', true);
  end if;

  v_start_ts := (v_trip.start_date::timestamp at time zone v_trip.timezone);
  if now() <= v_start_ts then
    v_eligible_from := null; -- Joined before start date: eligible from beginning
  else
    v_eligible_from := now(); -- Late joiner: eligible from join time
  end if;

  insert into public.members (trip_id, user_id, display_name, role, upi_id_masked, joined_at, eligible_from, is_active)
  values (v_trip.id, v_user_id, trim(p_display_name), 'member', public.mask_upi_id(p_upi_id), now(), v_eligible_from, true)
  returning id into v_member_id;

  if p_upi_id is not null and length(trim(p_upi_id)) > 0 then
    insert into public.member_upi_profiles (member_id, trip_id, user_id, upi_id)
    values (v_member_id, v_trip.id, v_user_id, trim(p_upi_id));
  end if;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (v_trip.id, v_member_id, 'member_joined', 'member', v_member_id::text, jsonb_build_object('display_name', p_display_name, 'eligible_from', v_eligible_from));

  return jsonb_build_object('trip_id', v_trip.id, 'member_id', v_member_id, 'already_member', false);
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Update own profile (display name & UPI ID)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_update_member_profile(
  p_trip_id uuid,
  p_display_name text,
  p_upi_id text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.members;
begin
  select * into v_member from public.members
  where trip_id = p_trip_id and user_id = auth.uid();

  if v_member.id is null then
    raise exception 'Not a trip member';
  end if;

  update public.members
  set display_name = trim(p_display_name),
      upi_id_masked = public.mask_upi_id(p_upi_id)
  where id = v_member.id;

  if p_upi_id is not null and length(trim(p_upi_id)) > 0 then
    insert into public.member_upi_profiles (member_id, trip_id, user_id, upi_id, updated_at)
    values (v_member.id, p_trip_id, auth.uid(), trim(p_upi_id), now())
    on conflict (member_id) do update set upi_id = excluded.upi_id, updated_at = now();
  else
    delete from public.member_upi_profiles where member_id = v_member.id;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Reveal Payee UPI ID only on Pay screen (trip members only)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_get_payee_upi(
  p_trip_id uuid,
  p_payee_member_id uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_upi text;
begin
  if not public.is_trip_member(p_trip_id) then
    raise exception 'Not authorized';
  end if;

  select upi_id into v_upi from public.member_upi_profiles
  where trip_id = p_trip_id and member_id = p_payee_member_id;

  return v_upi;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Promote / Demote member role (trip must always keep at least one admin)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_set_member_role(
  p_trip_id uuid,
  p_target_member_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := public.current_member_id(p_trip_id);
  v_admin_count integer;
begin
  if not public.is_trip_admin(p_trip_id) then
    raise exception 'Only an admin can change roles';
  end if;
  if p_role not in ('admin', 'member') then
    raise exception 'Invalid role';
  end if;

  if p_role = 'member' then
    select count(*) into v_admin_count from public.members
    where trip_id = p_trip_id and role = 'admin' and is_active = true and id <> p_target_member_id;
    if v_admin_count < 1 then
      raise exception 'A trip must keep at least one active admin';
    end if;
  end if;

  update public.members set role = p_role where id = p_target_member_id and trip_id = p_trip_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (p_trip_id, v_actor_id, 'member_role_changed', 'member', p_target_member_id::text, jsonb_build_object('role', p_role));
end;
$$;

-- ----------------------------------------------------------------------------
-- 6. Add Expense (idempotent by client_id, checks share sum & eligibility)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_add_expense(
  p_trip_id uuid,
  p_client_id text,
  p_title text,
  p_amount_minor bigint,
  p_category text,
  p_occurred_at timestamptz,
  p_payer_id uuid,
  p_split_type text,
  p_is_fixed_cost boolean,
  p_notes text,
  p_receipt_path text,
  p_shares jsonb -- array of { "member_id": uuid, "amount_minor": bigint, "admin_override": boolean }
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.members;
  v_existing_id uuid;
  v_expense_id uuid;
  v_share_sum bigint := 0;
  v_item jsonb;
  v_member public.members;
  v_override boolean;
  v_share_amt bigint;
  v_is_admin boolean;
begin
  select * into v_actor from public.members
  where trip_id = p_trip_id and user_id = auth.uid() and is_active = true;

  if v_actor.id is null then
    raise exception 'Only active trip members can add expenses';
  end if;

  if exists (select 1 from public.trips where id = p_trip_id and status = 'closed') then
    raise exception 'Trip is closed';
  end if;

  -- Idempotency check
  select id into v_existing_id from public.expenses
  where trip_id = p_trip_id and client_id = p_client_id;
  if v_existing_id is not null then
    return v_existing_id;
  end if;

  if p_amount_minor <= 0 then
    raise exception 'Amount must be positive';
  end if;

  v_is_admin := (v_actor.role = 'admin');

  for v_item in select * from jsonb_array_elements(p_shares)
  loop
    v_share_amt := (v_item->>'amount_minor')::bigint;
    v_override := coalesce((v_item->>'admin_override')::boolean, false);
    if v_share_amt < 0 then
      raise exception 'Share cannot be negative';
    end if;
    v_share_sum := v_share_sum + v_share_amt;

    select * into v_member from public.members
    where id = (v_item->>'member_id')::uuid and trip_id = p_trip_id;
    if v_member.id is null then
      raise exception 'Invalid member in split';
    end if;

    if (v_member.eligible_from is not null and p_occurred_at < v_member.eligible_from)
       or (v_member.left_at is not null and p_occurred_at > v_member.left_at) then
      if not (v_override and v_is_admin) then
        raise exception 'Member % is not eligible at expense timestamp without admin override', v_member.display_name;
      end if;
    end if;
  end loop;

  if v_share_sum <> p_amount_minor then
    raise exception 'Shares (%) do not equal expense total (%)', v_share_sum, p_amount_minor;
  end if;

  insert into public.expenses (
    trip_id, client_id, title, amount_minor, category, occurred_at,
    payer_id, split_type, is_fixed_cost, notes, receipt_path, created_by_member_id
  ) values (
    p_trip_id, p_client_id, trim(p_title), p_amount_minor, p_category, p_occurred_at,
    p_payer_id, p_split_type, coalesce(p_is_fixed_cost, false), p_notes, p_receipt_path, v_actor.id
  )
  returning id into v_expense_id;

  insert into public.expense_shares (expense_id, member_id, amount_minor, admin_override)
  select
    v_expense_id,
    (elem->>'member_id')::uuid,
    (elem->>'amount_minor')::bigint,
    coalesce((elem->>'admin_override')::boolean, false)
  from jsonb_array_elements(p_shares) as elem;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (
    p_trip_id, v_actor.id, 'expense_added', 'expense', v_expense_id::text,
    jsonb_build_object('title', p_title, 'amount_minor', p_amount_minor, 'payer_id', p_payer_id, 'shares', p_shares)
  );

  return v_expense_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Update Expense Non-Money Metadata (title, category, notes) - immediate + logged
-- ----------------------------------------------------------------------------
create or replace function public.rpc_update_expense_metadata(
  p_expense_id uuid,
  p_title text,
  p_category text,
  p_notes text,
  p_expected_version integer
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exp public.expenses;
  v_actor_id uuid;
  v_new_ver integer;
begin
  select * into v_exp from public.expenses where id = p_expense_id for update;
  if v_exp.id is null then raise exception 'Expense not found'; end if;

  v_actor_id := public.current_member_id(v_exp.trip_id);
  if not public.is_active_trip_member(v_exp.trip_id) then
    raise exception 'Only active members can edit';
  end if;
  if v_exp.version <> p_expected_version then
    raise exception 'Conflict: expense was updated by someone else. Refresh to see latest.';
  end if;

  v_new_ver := v_exp.version + 1;
  update public.expenses
  set title = trim(p_title), category = p_category, notes = p_notes, version = v_new_ver, updated_at = now()
  where id = p_expense_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, old_values, new_values)
  values (
    v_exp.trip_id, v_actor_id, 'expense_metadata_updated', 'expense', p_expense_id::text,
    jsonb_build_object('title', v_exp.title, 'category', v_exp.category, 'notes', v_exp.notes),
    jsonb_build_object('title', trim(p_title), 'category', p_category, 'notes', p_notes)
  );

  return v_new_ver;
end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Admin Exception: Include late joiner or re-split an existing expense immediately
-- ----------------------------------------------------------------------------
create or replace function public.rpc_admin_include_in_expense(
  p_expense_id uuid,
  p_new_shares jsonb,
  p_expected_version integer
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exp public.expenses;
  v_actor_id uuid;
  v_old_shares jsonb;
  v_sum bigint := 0;
  v_item jsonb;
  v_new_ver integer;
begin
  select * into v_exp from public.expenses where id = p_expense_id for update;
  if v_exp.id is null then raise exception 'Expense not found'; end if;
  if not public.is_trip_admin(v_exp.trip_id) then
    raise exception 'Only trip admin can override eligibility on an existing expense';
  end if;
  if v_exp.version <> p_expected_version then
    raise exception 'Conflict: expense changed concurrently';
  end if;

  v_actor_id := public.current_member_id(v_exp.trip_id);
  for v_item in select * from jsonb_array_elements(p_new_shares)
  loop
    v_sum := v_sum + (v_item->>'amount_minor')::bigint;
  end loop;
  if v_sum <> v_exp.amount_minor then
    raise exception 'Shares must equal expense total';
  end if;

  select jsonb_agg(jsonb_build_object('member_id', member_id, 'amount_minor', amount_minor))
  into v_old_shares from public.expense_shares where expense_id = p_expense_id;

  delete from public.expense_shares where expense_id = p_expense_id;
  insert into public.expense_shares (expense_id, member_id, amount_minor, admin_override)
  select
    p_expense_id,
    (elem->>'member_id')::uuid,
    (elem->>'amount_minor')::bigint,
    coalesce((elem->>'admin_override')::boolean, true)
  from jsonb_array_elements(p_new_shares) as elem;

  v_new_ver := v_exp.version + 1;
  update public.expenses set version = v_new_ver, updated_at = now() where id = p_expense_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, old_values, new_values)
  values (
    v_exp.trip_id, v_actor_id, 'admin_included_member', 'expense', p_expense_id::text,
    jsonb_build_object('shares', v_old_shares),
    jsonb_build_object('shares', p_new_shares)
  );

  return v_new_ver;
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. Mark Member Left + Atomic Re-Split of Later Expenses + Erase Live Location
-- ----------------------------------------------------------------------------
create or replace function public.rpc_mark_member_left(
  p_trip_id uuid,
  p_target_member_id uuid,
  p_left_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.members;
  v_target public.members;
  v_admin_count integer;
  v_exp record;
  v_leaver_share bigint;
  v_remaining uuid[];
  v_rem_count integer;
  v_base bigint;
  v_rem bigint;
  v_idx integer;
  v_mid uuid;
  v_resplit_count integer := 0;
  v_old_shares jsonb;
  v_new_shares jsonb;
begin
  select * into v_actor from public.members where trip_id = p_trip_id and user_id = auth.uid() and is_active = true;
  if v_actor.id is null then raise exception 'Not an active member'; end if;

  select * into v_target from public.members where id = p_target_member_id and trip_id = p_trip_id;
  if v_target.id is null then raise exception 'Target member not found'; end if;

  if p_left_at < now() - interval '2 minutes' then
    if v_actor.role <> 'admin' or v_actor.id = v_target.id then
      raise exception 'Only an admin can set an earlier exit time for another member';
    end if;
  elsif v_actor.id <> v_target.id and v_actor.role <> 'admin' then
    raise exception 'Only admin can mark another member as left';
  end if;

  if v_target.role = 'admin' then
    select count(*) into v_admin_count from public.members
    where trip_id = p_trip_id and role = 'admin' and is_active = true and id <> v_target.id;
    if v_admin_count < 1 then
      raise exception 'Cannot leave: trip must keep at least one active admin';
    end if;
  end if;

  update public.members set left_at = p_left_at, is_active = false where id = v_target.id;
  delete from public.live_locations where member_id = v_target.id;

  -- Re-split active expenses strictly after p_left_at that include v_target.id
  for v_exp in
    select e.* from public.expenses e
    join public.expense_shares es on es.expense_id = e.id
    where e.trip_id = p_trip_id
      and e.status = 'active'
      and e.occurred_at > p_left_at
      and es.member_id = v_target.id
    for update of e
  loop
    select amount_minor into v_leaver_share from public.expense_shares
    where expense_id = v_exp.id and member_id = v_target.id;

    select jsonb_agg(jsonb_build_object('member_id', member_id, 'amount_minor', amount_minor))
    into v_old_shares from public.expense_shares where expense_id = v_exp.id;

    select array_agg(member_id order by member_id) into v_remaining
    from public.expense_shares
    where expense_id = v_exp.id and member_id <> v_target.id;

    v_rem_count := coalesce(array_length(v_remaining, 1), 0);

    delete from public.expense_shares where expense_id = v_exp.id and member_id = v_target.id;

    if v_rem_count = 0 then
      insert into public.expense_shares (expense_id, member_id, amount_minor, admin_override)
      values (v_exp.id, v_exp.payer_id, v_exp.amount_minor, false);
      update public.expenses set needs_review = true, version = version + 1, updated_at = now() where id = v_exp.id;
    elsif v_exp.split_type = 'equal' then
      v_base := v_exp.amount_minor / v_rem_count;
      v_rem := v_exp.amount_minor % v_rem_count;
      delete from public.expense_shares where expense_id = v_exp.id;
      v_idx := 0;
      foreach v_mid in array v_remaining loop
        insert into public.expense_shares (expense_id, member_id, amount_minor, admin_override)
        values (v_exp.id, v_mid, v_base + (case when v_idx < v_rem then 1 else 0 end), false);
        v_idx := v_idx + 1;
      end loop;
      update public.expenses set version = version + 1, updated_at = now() where id = v_exp.id;
    else
      -- Exact split: divide leaver's share equally among remaining and flag needs_review
      v_base := v_leaver_share / v_rem_count;
      v_rem := v_leaver_share % v_rem_count;
      v_idx := 0;
      foreach v_mid in array v_remaining loop
        update public.expense_shares
        set amount_minor = amount_minor + v_base + (case when v_idx < v_rem then 1 else 0 end)
        where expense_id = v_exp.id and member_id = v_mid;
        v_idx := v_idx + 1;
      end loop;
      update public.expenses set needs_review = true, version = version + 1, updated_at = now() where id = v_exp.id;
    end if;

    select jsonb_agg(jsonb_build_object('member_id', member_id, 'amount_minor', amount_minor))
    into v_new_shares from public.expense_shares where expense_id = v_exp.id;

    insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, old_values, new_values)
    values (p_trip_id, v_actor.id, 'expense_resplit_on_leave', 'expense', v_exp.id::text, v_old_shares, v_new_shares);

    v_resplit_count := v_resplit_count + 1;
  end loop;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (p_trip_id, v_actor.id, 'member_marked_left', 'member', v_target.id::text, jsonb_build_object('left_at', p_left_at, 'resplit_count', v_resplit_count));

  return jsonb_build_object('resplit_count', v_resplit_count);
end;
$$;

-- ----------------------------------------------------------------------------
-- 10. Expense Protection: Request Change / Void / Restore & Vote
-- ----------------------------------------------------------------------------
create or replace function public.rpc_apply_change_request_internal(p_request_id uuid, p_actor_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.change_requests;
  v_exp public.expenses;
  v_old_snap jsonb;
  v_payload jsonb;
begin
  select * into v_req from public.change_requests where id = p_request_id for update;
  select * into v_exp from public.expenses where id = v_req.expense_id for update;

  select jsonb_build_object(
    'status', v_exp.status, 'amount_minor', v_exp.amount_minor, 'payer_id', v_exp.payer_id,
    'occurred_at', v_exp.occurred_at, 'split_type', v_exp.split_type,
    'shares', (select jsonb_agg(jsonb_build_object('member_id', member_id, 'amount_minor', amount_minor)) from public.expense_shares where expense_id = v_exp.id)
  ) into v_old_snap;

  v_payload := v_req.proposed_payload;

  if v_req.request_type = 'void' then
    update public.expenses set status = 'void', version = version + 1, updated_at = now() where id = v_exp.id;
  elsif v_req.request_type = 'restore' then
    update public.expenses set status = 'active', version = version + 1, updated_at = now() where id = v_exp.id;
  else
    update public.expenses
    set amount_minor = (v_payload->>'amount_minor')::bigint,
        occurred_at = (v_payload->>'occurred_at')::timestamptz,
        payer_id = (v_payload->>'payer_id')::uuid,
        split_type = v_payload->>'split_type',
        title = coalesce(nullif(trim(v_payload->>'title'), ''), title),
        category = coalesce(nullif(v_payload->>'category', ''), category),
        notes = coalesce(v_payload->>'notes', notes),
        needs_review = false,
        version = version + 1,
        updated_at = now()
    where id = v_exp.id;

    delete from public.expense_shares where expense_id = v_exp.id;
    insert into public.expense_shares (expense_id, member_id, amount_minor, admin_override)
    select v_exp.id, (elem->>'member_id')::uuid, (elem->>'amount_minor')::bigint, coalesce((elem->>'admin_override')::boolean, false)
    from jsonb_array_elements(v_payload->'shares') as elem;
  end if;

  update public.change_requests set status = 'approved', resolved_at = now() where id = v_req.id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, old_values, new_values)
  values (v_exp.trip_id, p_actor_id, 'change_request_applied_' || v_req.request_type, 'expense', v_exp.id::text, v_old_snap, v_payload);
end;
$$;

create or replace function public.rpc_request_expense_change(
  p_expense_id uuid,
  p_request_type text,
  p_reason text,
  p_proposed_payload jsonb,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exp public.expenses;
  v_actor_id uuid;
  v_affected uuid[];
  v_worse_off uuid[];
  v_m uuid;
  v_old_net bigint;
  v_new_net bigint;
  v_share record;
  v_item jsonb;
  v_req_id uuid;
  v_share_sum bigint := 0;
begin
  select * into v_exp from public.expenses where id = p_expense_id for update;
  if v_exp.id is null then raise exception 'Expense not found'; end if;
  if not public.is_active_trip_member(v_exp.trip_id) then raise exception 'Only active members can request changes'; end if;
  if exists (select 1 from public.trips where id = v_exp.trip_id and status = 'closed') then raise exception 'Trip is closed'; end if;
  if v_exp.version <> p_expected_version then raise exception 'Conflict: expense changed concurrently'; end if;

  v_actor_id := public.current_member_id(v_exp.trip_id);

  if p_request_type = 'edit' then
    for v_item in select * from jsonb_array_elements(p_proposed_payload->'shares') loop
      v_share_sum := v_share_sum + (v_item->>'amount_minor')::bigint;
    end loop;
    if v_share_sum <> (p_proposed_payload->>'amount_minor')::bigint then
      raise exception 'Proposed shares do not equal proposed amount';
    end if;
  end if;

  -- Gather affected members (old + new payers & split members)
  select array_agg(distinct m_id) into v_affected from (
    select v_exp.payer_id as m_id
    union
    select member_id as m_id from public.expense_shares where expense_id = v_exp.id
    union
    select (p_proposed_payload->>'payer_id')::uuid as m_id where p_request_type = 'edit'
    union
    select (elem->>'member_id')::uuid as m_id
    from jsonb_array_elements(coalesce(p_proposed_payload->'shares', '[]'::jsonb)) as elem
    where p_request_type = 'edit'
  ) t where m_id is not null;

  -- Compute worse-off members (new_net < old_net)
  v_worse_off := array[]::uuid[];
  foreach v_m in array v_affected loop
    v_old_net := 0;
    if v_exp.status = 'active' then
      if v_exp.payer_id = v_m then v_old_net := v_old_net + v_exp.amount_minor; end if;
      select coalesce(sum(amount_minor), 0) into v_share from public.expense_shares where expense_id = v_exp.id and member_id = v_m;
      v_old_net := v_old_net - coalesce(v_share.sum, 0);
    end if;

    v_new_net := 0;
    if p_request_type = 'restore' then
      if v_exp.payer_id = v_m then v_new_net := v_new_net + v_exp.amount_minor; end if;
      select coalesce(sum(amount_minor), 0) into v_share from public.expense_shares where expense_id = v_exp.id and member_id = v_m;
      v_new_net := v_new_net - coalesce(v_share.sum, 0);
    elsif p_request_type = 'edit' then
      if (p_proposed_payload->>'payer_id')::uuid = v_m then
        v_new_net := v_new_net + (p_proposed_payload->>'amount_minor')::bigint;
      end if;
      select coalesce(sum((elem->>'amount_minor')::bigint), 0) into v_share
      from jsonb_array_elements(p_proposed_payload->'shares') as elem
      where (elem->>'member_id')::uuid = v_m;
      v_new_net := v_new_net - coalesce(v_share.sum, 0);
    end if;

    if v_new_net < v_old_net then
      v_worse_off := array_append(v_worse_off, v_m);
    end if;
  end loop;

  insert into public.change_requests (
    trip_id, expense_id, requested_by_member_id, request_type, reason,
    proposed_payload, affected_member_ids, worse_off_member_ids
  ) values (
    v_exp.trip_id, v_exp.id, v_actor_id, p_request_type, p_reason,
    p_proposed_payload, v_affected, v_worse_off
  ) returning id into v_req_id;

  -- Solo expense affecting only creator applies immediately
  if array_length(v_affected, 1) = 1 and v_affected[1] = v_actor_id then
    perform public.rpc_apply_change_request_internal(v_req_id, v_actor_id);
    return jsonb_build_object('request_id', v_req_id, 'status', 'approved', 'applied_immediately', true);
  end if;

  insert into public.change_request_approvals (request_id, member_id, decision)
  values (v_req_id, v_actor_id, 'approve');

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (v_exp.trip_id, v_actor_id, 'change_request_opened', 'change_request', v_req_id::text, jsonb_build_object('expense_id', v_exp.id, 'type', p_request_type));

  return jsonb_build_object('request_id', v_req_id, 'status', 'pending', 'applied_immediately', false);
end;
$$;

create or replace function public.rpc_vote_change_request(
  p_request_id uuid,
  p_decision text default null -- null re-evaluates 24h timeout without voting
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.change_requests;
  v_actor_id uuid;
  v_has_other_approval boolean;
  v_all_worse_approved boolean;
  v_affected_approvals integer;
  v_worse_rejected boolean;
begin
  select * into v_req from public.change_requests where id = p_request_id for update;
  if v_req.id is null then raise exception 'Request not found'; end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object('status', v_req.status);
  end if;

  v_actor_id := public.current_member_id(v_req.trip_id);
  if v_actor_id is null then raise exception 'Not a trip member'; end if;

  if p_decision is not null then
    if p_decision not in ('approve', 'reject') then raise exception 'Invalid decision'; end if;
    if not (v_actor_id = any(v_req.affected_member_ids)) then
      raise exception 'Only affected members can vote on this request';
    end if;
    insert into public.change_request_approvals (request_id, member_id, decision)
    values (p_request_id, v_actor_id, p_decision)
    on conflict (request_id, member_id) do update set decision = excluded.decision, created_at = now();
  end if;

  select exists (
    select 1 from public.change_request_approvals
    where request_id = p_request_id and decision = 'reject' and member_id = any(v_req.worse_off_member_ids)
  ) into v_worse_rejected;

  if v_worse_rejected then
    update public.change_requests set status = 'rejected', resolved_at = now() where id = p_request_id;
    insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id)
    values (v_req.trip_id, v_actor_id, 'change_request_rejected', 'change_request', p_request_id::text);
    return jsonb_build_object('status', 'rejected');
  end if;

  select exists (
    select 1 from public.change_request_approvals
    where request_id = p_request_id and decision = 'approve' and member_id <> v_req.requested_by_member_id
  ) into v_has_other_approval;

  if not v_has_other_approval then
    return jsonb_build_object('status', 'pending');
  end if;

  select not exists (
    select 1 from unnest(v_req.worse_off_member_ids) as w_id
    where not exists (
      select 1 from public.change_request_approvals
      where request_id = p_request_id and member_id = w_id and decision = 'approve'
    )
  ) into v_all_worse_approved;

  if v_all_worse_approved then
    perform public.rpc_apply_change_request_internal(p_request_id, v_actor_id);
    return jsonb_build_object('status', 'approved');
  end if;

  -- 24-hour silence majority rule
  if now() - v_req.created_at >= interval '24 hours' then
    select count(*) into v_affected_approvals
    from public.change_request_approvals
    where request_id = p_request_id and decision = 'approve' and member_id = any(v_req.affected_member_ids);

    if v_affected_approvals * 2 > array_length(v_req.affected_member_ids, 1) then
      perform public.rpc_apply_change_request_internal(p_request_id, v_actor_id);
      return jsonb_build_object('status', 'approved');
    end if;
  end if;

  return jsonb_build_object('status', 'pending');
end;
$$;

-- ----------------------------------------------------------------------------
-- 11. Payments (create idempotent + payee-only confirm/reject)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_create_payment(
  p_trip_id uuid,
  p_client_id text,
  p_from_member_id uuid,
  p_to_member_id uuid,
  p_amount_minor bigint,
  p_method text,
  p_reference_number text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := public.current_member_id(p_trip_id);
  v_existing_id uuid;
  v_payment_id uuid;
  v_status text;
  v_confirmed_by uuid := null;
  v_confirmed_at timestamptz := null;
begin
  if not public.is_trip_member(p_trip_id) then raise exception 'Not a trip member'; end if;
  if p_amount_minor <= 0 then raise exception 'Amount must be positive'; end if;
  if p_from_member_id = p_to_member_id then raise exception 'Payer and payee cannot be the same'; end if;

  select id into v_existing_id from public.payments where trip_id = p_trip_id and client_id = p_client_id;
  if v_existing_id is not null then
    return v_existing_id;
  end if;

  -- If the payee directly records receiving money, confirm immediately; otherwise pending payee confirmation
  if v_actor_id = p_to_member_id then
    v_status := 'confirmed';
    v_confirmed_by := v_actor_id;
    v_confirmed_at := now();
  elsif v_actor_id = p_from_member_id or public.is_trip_admin(p_trip_id) then
    v_status := 'pending';
  else
    raise exception 'Only the payer or payee can record this payment';
  end if;

  insert into public.payments (
    trip_id, client_id, from_member_id, to_member_id, amount_minor,
    method, reference_number, notes, status, created_by_member_id, confirmed_by_member_id, confirmed_at
  ) values (
    p_trip_id, p_client_id, p_from_member_id, p_to_member_id, p_amount_minor,
    p_method, nullif(trim(p_reference_number), ''), p_notes, v_status, v_actor_id, v_confirmed_by, v_confirmed_at
  ) returning id into v_payment_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (p_trip_id, v_actor_id, 'payment_' || v_status, 'payment', v_payment_id::text, jsonb_build_object('from', p_from_member_id, 'to', p_to_member_id, 'amount_minor', p_amount_minor, 'method', p_method));

  return v_payment_id;
end;
$$;

create or replace function public.rpc_resolve_payment(
  p_payment_id uuid,
  p_decision text -- 'confirmed' or 'rejected'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.payments;
  v_actor_id uuid;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if v_pay.id is null then raise exception 'Payment not found'; end if;
  if v_pay.status <> 'pending' then raise exception 'Payment is already resolved'; end if;

  v_actor_id := public.current_member_id(v_pay.trip_id);
  if v_actor_id <> v_pay.to_member_id then
    raise exception 'Only the payee can confirm or reject a payment';
  end if;
  if p_decision not in ('confirmed', 'rejected') then raise exception 'Invalid decision'; end if;

  update public.payments
  set status = p_decision, confirmed_by_member_id = v_actor_id, confirmed_at = now()
  where id = p_payment_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (v_pay.trip_id, v_actor_id, 'payment_' || p_decision, 'payment', p_payment_id::text, jsonb_build_object('amount_minor', v_pay.amount_minor));
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. Close / Reopen Trip (cancels pending change requests, erases live locations)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_close_trip(p_trip_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := public.current_member_id(p_trip_id);
begin
  if not public.is_trip_admin(p_trip_id) then raise exception 'Only admin can close trip'; end if;

  update public.change_requests
  set status = 'cancelled', resolved_at = now()
  where trip_id = p_trip_id and status = 'pending';

  delete from public.live_locations where trip_id = p_trip_id;

  update public.trips set status = 'closed', closed_at = now() where id = p_trip_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id)
  values (p_trip_id, v_actor_id, 'trip_closed', 'trip', p_trip_id::text);
end;
$$;

create or replace function public.rpc_reopen_trip(p_trip_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_id uuid := public.current_member_id(p_trip_id);
begin
  if not public.is_trip_admin(p_trip_id) then raise exception 'Only admin can reopen trip'; end if;

  update public.trips set status = 'active', closed_at = null where id = p_trip_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id)
  values (p_trip_id, v_actor_id, 'trip_reopened', 'trip', p_trip_id::text);
end;
$$;

-- ----------------------------------------------------------------------------
-- 13. Apply Winning Route Poll (single transaction, applied at most once)
-- ----------------------------------------------------------------------------
create or replace function public.rpc_apply_poll_winner(p_poll_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_poll public.polls;
  v_actor_id uuid;
  v_active_count integer;
  v_total_votes integer;
  v_winner public.poll_options;
  v_top_votes integer;
  v_tie_count integer;
  v_after_stop public.stops;
  v_next_stop public.stops;
  v_new_order double precision;
  v_new_stop_id uuid;
  v_leg public.legs;
begin
  select * into v_poll from public.polls where id = p_poll_id for update;
  if v_poll.id is null then raise exception 'Poll not found'; end if;
  if not public.is_trip_admin(v_poll.trip_id) then raise exception 'Only admin can apply poll result'; end if;
  if v_poll.applied_option_id is not null then raise exception 'Poll has already been applied'; end if;

  v_actor_id := public.current_member_id(v_poll.trip_id);

  select count(*) into v_active_count from public.members where trip_id = v_poll.trip_id and is_active = true;
  select count(*) into v_total_votes from public.poll_votes where poll_id = p_poll_id;

  if v_total_votes * 2 < v_active_count then
    raise exception 'Poll has not reached quorum (at least half of active members must vote)';
  end if;

  select max(cnt) into v_top_votes from (
    select count(*) as cnt from public.poll_votes where poll_id = p_poll_id group by option_id
  ) t;

  select count(*) into v_tie_count from (
    select option_id from public.poll_votes where poll_id = p_poll_id group by option_id having count(*) = v_top_votes
  ) t;

  if v_tie_count <> 1 then
    raise exception 'Poll is tied and has no single winner';
  end if;

  select po.* into v_winner from public.poll_options po
  join public.poll_votes pv on pv.option_id = po.id
  where po.poll_id = p_poll_id
  group by po.id
  order by count(*) desc
  limit 1;

  if v_winner.action_type = 'add_stop' then
    select * into v_after_stop from public.stops
    where id = (v_winner.action_payload->>'after_stop_id')::uuid and trip_id = v_poll.trip_id;
    if v_after_stop.id is null then
      raise exception 'Route changed: anchor stop no longer exists. No changes applied.';
    end if;

    select * into v_next_stop from public.stops
    where trip_id = v_poll.trip_id and order_key > v_after_stop.order_key
    order by order_key asc limit 1;

    if v_next_stop.id is null then
      v_new_order := v_after_stop.order_key + 1000;
    else
      v_new_order := (v_after_stop.order_key + v_next_stop.order_key) / 2.0;
    end if;

    insert into public.stops (trip_id, order_key, place, notes)
    values (v_poll.trip_id, v_new_order, v_winner.action_payload->>'place', v_winner.action_payload->>'notes')
    returning id into v_new_stop_id;

    if v_next_stop.id is not null then
      delete from public.legs where trip_id = v_poll.trip_id and from_stop_id = v_after_stop.id and to_stop_id = v_next_stop.id;
      insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode)
      values (v_poll.trip_id, v_after_stop.id, v_new_stop_id, 'car'),
             (v_poll.trip_id, v_new_stop_id, v_next_stop.id, 'car');
    else
      insert into public.legs (trip_id, from_stop_id, to_stop_id, travel_mode)
      values (v_poll.trip_id, v_after_stop.id, v_new_stop_id, 'car');
    end if;
  elsif v_winner.action_type = 'set_leg_mode' then
    select * into v_leg from public.legs
    where id = (v_winner.action_payload->>'leg_id')::uuid and trip_id = v_poll.trip_id;
    if v_leg.id is null then
      raise exception 'Route changed: target travel leg no longer exists. No changes applied.';
    end if;
    update public.legs
    set travel_mode = v_winner.action_payload->>'travel_mode', version = version + 1, updated_at = now()
    where id = v_leg.id;
  end if;

  update public.polls set is_closed = true, applied_option_id = v_winner.id, applied_at = now() where id = p_poll_id;

  insert into public.audit_log (trip_id, actor_member_id, action, entity_type, entity_id, new_values)
  values (v_poll.trip_id, v_actor_id, 'poll_winner_applied', 'poll', p_poll_id::text, jsonb_build_object('option_id', v_winner.id, 'label', v_winner.label));

  return jsonb_build_object('applied_option_id', v_winner.id, 'action_type', v_winner.action_type);
end;
$$;
