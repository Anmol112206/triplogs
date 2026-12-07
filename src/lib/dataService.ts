import { isSupabaseConfigured, supabase } from './supabase';
import {
  getSandboxUser,
  sandboxApi,
  setSandboxUser,
  subscribeSandbox,
  type SandboxUser,
} from './localSandbox';
import type {
  AuditLogEntry,
  CurrencyCode,
  Expense,
  ExpenseCategory,
  ExpenseChangeRequest,
  ExpenseComment,
  Leg,
  LiveLocation,
  Member,
  MemberRole,
  Payment,
  PaymentMethod,
  Poll,
  RallyPin,
  SplitType,
  Stop,
  TravelMode,
  Trip,
  VaultAttachment,
} from '../types/domain';

export interface AppUser {
  id: string;
  displayName: string;
  isAnonymous: boolean;
  email?: string;
  mode: 'supabase' | 'sandbox';
}

export interface TripBundle {
  trip: Trip;
  members: Member[];
  stops: Stop[];
  legs: Leg[];
  expenses: Expense[];
  changeRequests: ExpenseChangeRequest[];
  payments: Payment[];
  comments: ExpenseComment[];
  auditLog: AuditLogEntry[];
  attachments: VaultAttachment[];
  polls: Poll[];
  rallyPins: RallyPin[];
  liveLocations: LiveLocation[];
  myMemberId: string;
}

const MODE_KEY = 'tripsplit-auth-mode';

export function isSandboxActive(): boolean {
  if (!isSupabaseConfigured) return true;
  return localStorage.getItem(MODE_KEY) === 'sandbox';
}

export function setAuthMode(mode: 'supabase' | 'sandbox'): void {
  localStorage.setItem(MODE_KEY, mode);
}

// ----------------------------------------------------------------------------
// Auth operations
// ----------------------------------------------------------------------------
export async function getCurrentUser(): Promise<AppUser | null> {
  if (isSandboxActive() || !supabase) {
    const u = getSandboxUser();
    return u ? { ...u, mode: 'sandbox' } : null;
  }
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const meta = data.user.user_metadata ?? {};
  const displayName =
    (meta.display_name as string) ||
    (meta.full_name as string) ||
    (meta.name as string) ||
    data.user.email?.split('@')[0] ||
    'Traveler';
  return {
    id: data.user.id,
    displayName,
    isAnonymous: Boolean(data.user.is_anonymous),
    email: data.user.email,
    mode: 'supabase',
  };
}

export async function signInGuest(displayName: string): Promise<AppUser> {
  const clean = displayName.trim();
  if (!clean) throw new Error('Please enter your name.');

  if (isSandboxActive() || !supabase) {
    const user: SandboxUser = {
      id: `user-${clean.toLowerCase().replace(/[^a-z0-9]/g, '') || 'guest'}-${Date.now().toString(36)}`,
      displayName: clean,
      isAnonymous: true,
    };
    setSandboxUser(user);
    return { ...user, mode: 'sandbox' };
  }

  const { data, error } = await supabase.auth.signInAnonymously({
    options: { data: { display_name: clean } },
  });
  if (error || !data.user) throw error ?? new Error('Anonymous sign-in failed.');
  return {
    id: data.user.id,
    displayName: clean,
    isAnonymous: true,
    mode: 'supabase',
  };
}

export async function switchSandboxPersona(displayName: string): Promise<AppUser> {
  const clean = displayName.trim() || 'Traveler';
  const id =
    clean.toLowerCase() === 'aman'
      ? 'sandbox-aman'
      : clean.toLowerCase() === 'riya'
        ? 'sandbox-riya'
        : clean.toLowerCase() === 'karan'
          ? 'sandbox-karan'
          : `sandbox-${clean.toLowerCase().replace(/[^a-z0-9]/g, '') || 'user'}`;
  const user: SandboxUser = { id, displayName: clean, isAnonymous: true };
  setAuthMode('sandbox');
  setSandboxUser(user);
  return { ...user, mode: 'sandbox' };
}

export async function signInWithGoogle(): Promise<void> {
  if (!supabase) {
    throw new Error('Configure VITE_SUPABASE_ANON_KEY to use Google Sign-In.');
  }
  setAuthMode('supabase');
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin },
  });
  if (error) throw error;
}

export async function linkGoogleAccount(): Promise<void> {
  if (!supabase || isSandboxActive()) {
    throw new Error('Google linking is available when connected to Supabase.');
  }
  const { error } = await supabase.auth.linkIdentity({
    provider: 'google',
    options: { redirectTo: window.location.origin },
  });
  if (error) throw error;
}

export async function signOutUser(): Promise<void> {
  setSandboxUser(null);
  if (supabase && !isSandboxActive()) {
    await supabase.auth.signOut();
  }
}

// ----------------------------------------------------------------------------
// Row mappers for Supabase snake_case -> TypeScript camelCase
// ----------------------------------------------------------------------------
function mapTrip(r: Record<string, unknown>): Trip {
  return {
    id: String(r.id),
    name: String(r.name),
    origin: String(r.origin),
    destination: String(r.destination),
    startDate: String(r.start_date),
    endDate: String(r.end_date),
    currency: r.currency as CurrencyCode,
    timezone: String(r.timezone),
    joinCode: String(r.join_code),
    status: r.status as Trip['status'],
    budgetMinor: r.budget_minor != null ? Number(r.budget_minor) : null,
    isDemo: Boolean(r.is_demo),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    closedAt: r.closed_at ? String(r.closed_at) : null,
  };
}

function mapMember(r: Record<string, unknown>): Member {
  return {
    id: String(r.id),
    tripId: String(r.trip_id),
    userId: r.user_id ? String(r.user_id) : '',
    displayName: String(r.display_name),
    role: r.role as MemberRole,
    upiId: r.upi_id_masked ? String(r.upi_id_masked) : null,
    joinedAt: String(r.joined_at),
    eligibleFrom: r.eligible_from ? String(r.eligible_from) : null,
    leftAt: r.left_at ? String(r.left_at) : null,
    isActive: Boolean(r.is_active),
  };
}

function mapStop(r: Record<string, unknown>): Stop {
  return {
    id: String(r.id),
    tripId: String(r.trip_id),
    orderKey: Number(r.order_key),
    place: String(r.place),
    arrivalAt: r.arrival_at ? String(r.arrival_at) : null,
    departureAt: r.departure_at ? String(r.departure_at) : null,
    stayDuration: r.stay_duration ? String(r.stay_duration) : null,
    notes: r.notes ? String(r.notes) : null,
    lat: r.lat != null ? Number(r.lat) : null,
    lng: r.lng != null ? Number(r.lng) : null,
    version: Number(r.version),
    updatedAt: String(r.updated_at),
  };
}

function mapLeg(r: Record<string, unknown>): Leg {
  return {
    id: String(r.id),
    tripId: String(r.trip_id),
    fromStopId: String(r.from_stop_id),
    toStopId: String(r.to_stop_id),
    travelMode: r.travel_mode as TravelMode,
    notes: r.notes ? String(r.notes) : null,
    version: Number(r.version),
    updatedAt: String(r.updated_at),
  };
}

// ----------------------------------------------------------------------------
// Data operations
// ----------------------------------------------------------------------------
export const dataService = {
  async listMyTrips(user: AppUser): Promise<Trip[]> {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.listMyTrips(user.id);
    }
    const { data, error } = await supabase
      .from('trips')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []).map((r) => mapTrip(r as Record<string, unknown>));
  },

  async createTrip(
    user: AppUser,
    input: {
      name: string;
      origin: string;
      destination: string;
      startDate: string;
      endDate: string;
      currency: CurrencyCode;
      timezone: string;
      displayName: string;
      upiId?: string;
      budgetMinor?: number | null;
    },
  ): Promise<{ tripId: string }> {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.createTrip(user.id, input);
    }
    const { data, error } = await supabase.rpc('rpc_create_trip', {
      p_name: input.name,
      p_origin: input.origin,
      p_destination: input.destination,
      p_start_date: input.startDate,
      p_end_date: input.endDate,
      p_currency: input.currency,
      p_timezone: input.timezone,
      p_display_name: input.displayName,
      p_upi_id: input.upiId || null,
      p_budget_minor: input.budgetMinor ?? null,
    });
    if (error) throw error;
    return { tripId: String((data as Record<string, unknown>).trip_id) };
  },

  async joinTripByCode(
    user: AppUser,
    joinCode: string,
    displayName: string,
    upiId?: string,
  ): Promise<{ tripId: string }> {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.joinTripByCode(user.id, joinCode, displayName, upiId);
    }
    const { data, error } = await supabase.rpc('rpc_join_trip', {
      p_join_code: joinCode,
      p_display_name: displayName,
      p_upi_id: upiId || null,
    });
    if (error) throw error;
    return { tripId: String((data as Record<string, unknown>).trip_id) };
  },

  async seedDemoTrip(user: AppUser): Promise<{ tripId: string }> {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.seedDemoTrip(user.id, user.displayName);
    }
    const { data, error } = await supabase.rpc('rpc_seed_demo_trip', {
      p_display_name: user.displayName,
    });
    if (error) throw error;
    return { tripId: String((data as Record<string, unknown>).trip_id) };
  },

  async fetchTripBundle(user: AppUser, tripId: string): Promise<TripBundle> {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.fetchTripBundle(tripId, user.id);
    }

    const [
      tripRes,
      membersRes,
      stopsRes,
      legsRes,
      expensesRes,
      crRes,
      paymentsRes,
      commentsRes,
      auditRes,
      attachmentsRes,
      pollsRes,
      rallyRes,
      locRes,
    ] = await Promise.all([
      supabase.from('trips').select('*').eq('id', tripId).single(),
      supabase.from('members').select('*').eq('trip_id', tripId).order('joined_at'),
      supabase.from('stops').select('*').eq('trip_id', tripId).order('order_key'),
      supabase.from('legs').select('*').eq('trip_id', tripId),
      supabase
        .from('expenses')
        .select('*, expense_shares(*)')
        .eq('trip_id', tripId)
        .order('occurred_at', { ascending: false }),
      supabase
        .from('change_requests')
        .select('*, change_request_approvals(*)')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: false }),
      supabase
        .from('payments')
        .select('*')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: false }),
      supabase
        .from('comments')
        .select('*')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: true }),
      supabase
        .from('audit_log')
        .select('*')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: false })
        .limit(200),
      supabase
        .from('attachments')
        .select('*')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: false }),
      supabase
        .from('polls')
        .select('*, poll_options(*), poll_votes(*)')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: false }),
      supabase
        .from('rally_pins')
        .select('*, rally_responses(*)')
        .eq('trip_id', tripId)
        .order('created_at', { ascending: false }),
      supabase.from('live_locations').select('*').eq('trip_id', tripId),
    ]);

    if (tripRes.error) throw tripRes.error;
    if (membersRes.error) throw membersRes.error;

    const members = (membersRes.data ?? []).map((r) =>
      mapMember(r as Record<string, unknown>),
    );
    const myMember = members.find((m) => m.userId === user.id);
    if (!myMember) throw new Error('You are not a member of this trip.');

    const expenses: Expense[] = (expensesRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      const rawShares = (row.expense_shares as Array<Record<string, unknown>>) ?? [];
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        clientId: String(row.client_id),
        title: String(row.title),
        amountMinor: Number(row.amount_minor),
        category: row.category as ExpenseCategory,
        occurredAt: String(row.occurred_at),
        payerId: String(row.payer_id),
        splitType: row.split_type as SplitType,
        isFixedCost: Boolean(row.is_fixed_cost),
        notes: row.notes ? String(row.notes) : null,
        receiptPath: row.receipt_path ? String(row.receipt_path) : null,
        status: row.status as Expense['status'],
        needsReview: Boolean(row.needs_review),
        version: Number(row.version),
        createdByMemberId: String(row.created_by_member_id),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        shares: rawShares.map((s) => ({
          id: String(s.id),
          expenseId: String(s.expense_id),
          memberId: String(s.member_id),
          amountMinor: Number(s.amount_minor),
          adminOverride: Boolean(s.admin_override),
        })),
      };
    });

    const changeRequests: ExpenseChangeRequest[] = (crRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      const approvals =
        (row.change_request_approvals as Array<Record<string, unknown>>) ?? [];
      const payload = (row.proposed_payload as Record<string, unknown>) ?? {};
      const rawShares = (payload.shares as Array<Record<string, unknown>>) ?? [];
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        expenseId: String(row.expense_id),
        requestedByMemberId: String(row.requested_by_member_id),
        requestType: row.request_type as ExpenseChangeRequest['requestType'],
        reason: row.reason ? String(row.reason) : null,
        proposedPayload: {
          title: payload.title ? String(payload.title) : undefined,
          amountMinor: Number(payload.amount_minor ?? 0),
          category: payload.category as ExpenseCategory | undefined,
          occurredAt: String(payload.occurred_at ?? ''),
          payerId: String(payload.payer_id ?? ''),
          splitType: (payload.split_type as SplitType) ?? 'equal',
          notes: payload.notes ? String(payload.notes) : null,
          shares: rawShares.map((s) => ({
            memberId: String(s.member_id),
            amountMinor: Number(s.amount_minor),
            adminOverride: Boolean(s.admin_override),
          })),
        },
        affectedMemberIds: (row.affected_member_ids as string[]) ?? [],
        worseOffMemberIds: (row.worse_off_member_ids as string[]) ?? [],
        status: row.status as ExpenseChangeRequest['status'],
        createdAt: String(row.created_at),
        resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
        approvals: approvals.map((a) => ({
          id: String(a.id),
          requestId: String(a.request_id),
          memberId: String(a.member_id),
          decision: a.decision as 'approve' | 'reject',
          createdAt: String(a.created_at),
        })),
      };
    });

    const payments: Payment[] = (paymentsRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        clientId: String(row.client_id),
        fromMemberId: String(row.from_member_id),
        toMemberId: String(row.to_member_id),
        amountMinor: Number(row.amount_minor),
        method: row.method as PaymentMethod,
        referenceNumber: row.reference_number ? String(row.reference_number) : null,
        notes: row.notes ? String(row.notes) : null,
        status: row.status as Payment['status'],
        createdByMemberId: String(row.created_by_member_id),
        confirmedByMemberId: row.confirmed_by_member_id
          ? String(row.confirmed_by_member_id)
          : null,
        createdAt: String(row.created_at),
        confirmedAt: row.confirmed_at ? String(row.confirmed_at) : null,
      };
    });

    const comments: ExpenseComment[] = (commentsRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        expenseId: String(row.expense_id),
        memberId: String(row.member_id),
        body: String(row.body),
        isFlagged: Boolean(row.is_flagged),
        createdAt: String(row.created_at),
      };
    });

    const auditLog: AuditLogEntry[] = (auditRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        actorMemberId: row.actor_member_id ? String(row.actor_member_id) : null,
        action: String(row.action),
        entityType: String(row.entity_type),
        entityId: String(row.entity_id),
        oldValues: (row.old_values as Record<string, unknown> | null) ?? null,
        newValues: (row.new_values as Record<string, unknown> | null) ?? null,
        createdAt: String(row.created_at),
      };
    });

    const attachments: VaultAttachment[] = (attachmentsRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        stopId: row.stop_id ? String(row.stop_id) : null,
        legId: row.leg_id ? String(row.leg_id) : null,
        title: String(row.title),
        kind: row.kind as 'file' | 'text',
        textContent: row.text_content ? String(row.text_content) : null,
        storagePath: row.storage_path ? String(row.storage_path) : null,
        mimeType: row.mime_type ? String(row.mime_type) : null,
        sizeBytes: row.size_bytes != null ? Number(row.size_bytes) : null,
        uploadedByMemberId: String(row.uploaded_by_member_id),
        allowedMemberIds: (row.allowed_member_ids as string[] | null) ?? null,
        createdAt: String(row.created_at),
      };
    });

    const polls: Poll[] = (pollsRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      const opts = (row.poll_options as Array<Record<string, unknown>>) ?? [];
      const votes = (row.poll_votes as Array<Record<string, unknown>>) ?? [];
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        question: String(row.question),
        createdByMemberId: String(row.created_by_member_id),
        closesAt: String(row.closes_at),
        isClosed: Boolean(row.is_closed),
        appliedOptionId: row.applied_option_id ? String(row.applied_option_id) : null,
        appliedAt: row.applied_at ? String(row.applied_at) : null,
        createdAt: String(row.created_at),
        options: opts
          .map((o) => ({
            id: String(o.id),
            pollId: String(o.poll_id),
            label: String(o.label),
            actionType: o.action_type as 'none' | 'add_stop' | 'set_leg_mode',
            actionPayload: (o.action_payload as Record<string, unknown> | null) ?? null,
            sortOrder: Number(o.sort_order),
          }))
          .sort((a, b) => a.sortOrder - b.sortOrder),
        votes: votes.map((v) => ({
          id: String(v.id),
          pollId: String(v.poll_id),
          optionId: String(v.option_id),
          memberId: String(v.member_id),
          createdAt: String(v.created_at),
        })),
      };
    });

    const rallyPins: RallyPin[] = (rallyRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      const resps = (row.rally_responses as Array<Record<string, unknown>>) ?? [];
      return {
        id: String(row.id),
        tripId: String(row.trip_id),
        createdByMemberId: String(row.created_by_member_id),
        place: String(row.place),
        meetAt: String(row.meet_at),
        notes: row.notes ? String(row.notes) : null,
        lat: row.lat != null ? Number(row.lat) : null,
        lng: row.lng != null ? Number(row.lng) : null,
        createdAt: String(row.created_at),
        responses: resps.map((x) => ({
          id: String(x.id),
          rallyPinId: String(x.rally_pin_id),
          memberId: String(x.member_id),
          status: x.status as 'on_my_way' | 'here',
          updatedAt: String(x.updated_at),
        })),
      };
    });

    const liveLocations: LiveLocation[] = (locRes.data ?? []).map((r) => {
      const row = r as Record<string, unknown>;
      return {
        memberId: String(row.member_id),
        tripId: String(row.trip_id),
        lat: Number(row.lat),
        lng: Number(row.lng),
        accuracyMeters: row.accuracy_meters != null ? Number(row.accuracy_meters) : null,
        updatedAt: String(row.updated_at),
      };
    });

    return {
      trip: mapTrip(tripRes.data as Record<string, unknown>),
      members,
      stops: (stopsRes.data ?? []).map((r) => mapStop(r as Record<string, unknown>)),
      legs: (legsRes.data ?? []).map((r) => mapLeg(r as Record<string, unknown>)),
      expenses,
      changeRequests,
      payments,
      comments,
      auditLog,
      attachments,
      polls,
      rallyPins,
      liveLocations,
      myMemberId: myMember.id,
    };
  },

  subscribeTripRealtime(user: AppUser, tripId: string, onChange: () => void): () => void {
    if (user.mode === 'sandbox' || !supabase) {
      return subscribeSandbox(tripId, onChange);
    }
    const tripScopedTables = [
      'members',
      'stops',
      'legs',
      'expenses',
      'change_requests',
      'payments',
      'comments',
      'audit_log',
      'attachments',
      'polls',
      'rally_pins',
      'live_locations',
    ];
    let channel = supabase.channel(`trip-sync-${tripId}`);
    for (const table of tripScopedTables) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `trip_id=eq.${tripId}` },
        () => onChange(),
      );
    }
    channel = channel
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'trips', filter: `id=eq.${tripId}` },
        () => onChange(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'expense_shares' },
        () => onChange(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'change_request_approvals' },
        () => onChange(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'poll_votes' },
        () => onChange(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rally_responses' },
        () => onChange(),
      )
      .subscribe();
    return () => {
      supabase?.removeChannel(channel);
    };
  },

  async updateMyProfile(user: AppUser, tripId: string, displayName: string, upiId?: string) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.updateMyProfile(tripId, user.id, displayName, upiId);
      return;
    }
    const { error } = await supabase.rpc('rpc_update_member_profile', {
      p_trip_id: tripId,
      p_display_name: displayName,
      p_upi_id: upiId || null,
    });
    if (error) throw error;
  },

  async setMemberRole(user: AppUser, tripId: string, targetMemberId: string, role: MemberRole) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.setMemberRole(tripId, user.id, targetMemberId, role);
      return;
    }
    const { error } = await supabase.rpc('rpc_set_member_role', {
      p_trip_id: tripId,
      p_target_member_id: targetMemberId,
      p_role: role,
    });
    if (error) throw error;
  },

  async markMemberLeft(
    user: AppUser,
    tripId: string,
    targetMemberId: string,
    leftAtIso: string,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.markMemberLeft(tripId, user.id, targetMemberId, leftAtIso);
    }
    const { data, error } = await supabase.rpc('rpc_mark_member_left', {
      p_trip_id: tripId,
      p_target_member_id: targetMemberId,
      p_left_at: leftAtIso,
    });
    if (error) throw error;
    return { resplitCount: Number((data as Record<string, unknown>)?.resplit_count ?? 0) };
  },

  async saveStop(
    user: AppUser,
    tripId: string,
    input: Parameters<typeof sandboxApi.saveStop>[2],
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.saveStop(tripId, user.id, input);
    }
    const { data, error } = await supabase.rpc('rpc_save_stop', {
      p_trip_id: tripId,
      p_stop_id: input.stopId ?? null,
      p_order_key: input.orderKey ?? null,
      p_place: input.place,
      p_arrival_at: input.arrivalAt ?? null,
      p_departure_at: input.departureAt ?? null,
      p_stay_duration: input.stayDuration ?? null,
      p_notes: input.notes ?? null,
      p_lat: input.lat ?? null,
      p_lng: input.lng ?? null,
      p_expected_version: input.expectedVersion ?? null,
    });
    if (error) throw error;
    return String(data);
  },

  async deleteStop(user: AppUser, tripId: string, stopId: string) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.deleteStop(tripId, user.id, stopId);
      return;
    }
    const { error } = await supabase.rpc('rpc_delete_stop', { p_stop_id: stopId });
    if (error) throw error;
  },

  async reorderStops(user: AppUser, tripId: string, orderedStopIds: string[]) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.reorderStops(tripId, user.id, orderedStopIds);
      return;
    }
    const { error } = await supabase.rpc('rpc_reorder_stops', {
      p_trip_id: tripId,
      p_ordered_stop_ids: orderedStopIds,
    });
    if (error) throw error;
  },

  async updateLegMode(
    user: AppUser,
    tripId: string,
    legId: string,
    travelMode: TravelMode,
    expectedVersion?: number,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.updateLegMode(tripId, user.id, legId, travelMode, expectedVersion);
      return;
    }
    const { error } = await supabase.rpc('rpc_update_leg_mode', {
      p_leg_id: legId,
      p_travel_mode: travelMode,
      p_expected_version: expectedVersion ?? null,
    });
    if (error) throw error;
  },

  async addExpense(
    user: AppUser,
    tripId: string,
    input: Parameters<typeof sandboxApi.addExpense>[2],
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.addExpense(tripId, user.id, input);
    }
    const { data, error } = await supabase.rpc('rpc_add_expense', {
      p_trip_id: tripId,
      p_client_id: input.clientId,
      p_title: input.title,
      p_amount_minor: input.amountMinor,
      p_category: input.category,
      p_occurred_at: input.occurredAt,
      p_payer_id: input.payerId,
      p_split_type: input.splitType,
      p_is_fixed_cost: input.isFixedCost,
      p_notes: input.notes,
      p_receipt_path: input.receiptPath,
      p_shares: input.shares.map((s) => ({
        member_id: s.memberId,
        amount_minor: s.amountMinor,
        admin_override: s.adminOverride,
      })),
    });
    if (error) throw error;
    return String(data);
  },

  async updateExpenseMetadata(
    user: AppUser,
    tripId: string,
    expenseId: string,
    title: string,
    category: ExpenseCategory,
    notes: string | null,
    expectedVersion: number,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.updateExpenseMetadata(
        tripId,
        user.id,
        expenseId,
        title,
        category,
        notes,
        expectedVersion,
      );
      return;
    }
    const { error } = await supabase.rpc('rpc_update_expense_metadata', {
      p_expense_id: expenseId,
      p_title: title,
      p_category: category,
      p_notes: notes,
      p_expected_version: expectedVersion,
    });
    if (error) throw error;
  },

  async adminIncludeInExpense(
    user: AppUser,
    tripId: string,
    expenseId: string,
    newShares: Array<{ memberId: string; amountMinor: number; adminOverride: boolean }>,
    expectedVersion: number,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.adminIncludeInExpense(tripId, user.id, expenseId, newShares, expectedVersion);
      return;
    }
    const { error } = await supabase.rpc('rpc_admin_include_in_expense', {
      p_expense_id: expenseId,
      p_new_shares: newShares.map((s) => ({
        member_id: s.memberId,
        amount_minor: s.amountMinor,
        admin_override: s.adminOverride,
      })),
      p_expected_version: expectedVersion,
    });
    if (error) throw error;
  },

  async requestExpenseChange(
    user: AppUser,
    tripId: string,
    input: Parameters<typeof sandboxApi.requestExpenseChange>[2],
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.requestExpenseChange(tripId, user.id, input);
    }
    const { data, error } = await supabase.rpc('rpc_request_expense_change', {
      p_expense_id: input.expenseId,
      p_request_type: input.requestType,
      p_reason: input.reason,
      p_proposed_payload: {
        title: input.proposedPayload.title,
        amount_minor: input.proposedPayload.amountMinor,
        category: input.proposedPayload.category,
        occurred_at: input.proposedPayload.occurredAt,
        payer_id: input.proposedPayload.payerId,
        split_type: input.proposedPayload.splitType,
        notes: input.proposedPayload.notes,
        shares: input.proposedPayload.shares.map((s) => ({
          member_id: s.memberId,
          amount_minor: s.amountMinor,
          admin_override: Boolean(s.adminOverride),
        })),
      },
      p_expected_version: input.expectedVersion,
    });
    if (error) throw error;
    return {
      appliedImmediately: Boolean((data as Record<string, unknown>)?.applied_immediately),
    };
  },

  async voteChangeRequest(
    user: AppUser,
    tripId: string,
    requestId: string,
    decision: 'approve' | 'reject' | null,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.voteChangeRequest(tripId, user.id, requestId, decision);
    }
    const { data, error } = await supabase.rpc('rpc_vote_change_request', {
      p_request_id: requestId,
      p_decision: decision,
    });
    if (error) throw error;
    return String((data as Record<string, unknown>)?.status ?? 'pending');
  },

  async addExpenseComment(
    user: AppUser,
    tripId: string,
    myMemberId: string,
    expenseId: string,
    body: string,
    isFlagged: boolean,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.addExpenseComment(tripId, user.id, expenseId, body, isFlagged);
      return;
    }
    const { error } = await supabase.from('comments').insert({
      trip_id: tripId,
      expense_id: expenseId,
      member_id: myMemberId,
      body: body.trim(),
      is_flagged: isFlagged,
    });
    if (error) throw error;
  },

  async getPayeeUpi(user: AppUser, tripId: string, payeeMemberId: string): Promise<string | null> {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.getPayeeUpi(tripId, user.id, payeeMemberId);
    }
    const { data, error } = await supabase.rpc('rpc_get_payee_upi', {
      p_trip_id: tripId,
      p_payee_member_id: payeeMemberId,
    });
    if (error) throw error;
    return data ? String(data) : null;
  },

  async createPayment(
    user: AppUser,
    tripId: string,
    input: Parameters<typeof sandboxApi.createPayment>[2],
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.createPayment(tripId, user.id, input);
    }
    const { data, error } = await supabase.rpc('rpc_create_payment', {
      p_trip_id: tripId,
      p_client_id: input.clientId,
      p_from_member_id: input.fromMemberId,
      p_to_member_id: input.toMemberId,
      p_amount_minor: input.amountMinor,
      p_method: input.method,
      p_reference_number: input.referenceNumber ?? null,
      p_notes: input.notes ?? null,
    });
    if (error) throw error;
    return String(data);
  },

  async resolvePayment(
    user: AppUser,
    tripId: string,
    paymentId: string,
    decision: 'confirmed' | 'rejected',
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.resolvePayment(tripId, user.id, paymentId, decision);
      return;
    }
    const { error } = await supabase.rpc('rpc_resolve_payment', {
      p_payment_id: paymentId,
      p_decision: decision,
    });
    if (error) throw error;
  },

  async closeTrip(user: AppUser, tripId: string) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.closeTrip(tripId, user.id);
      return;
    }
    const { error } = await supabase.rpc('rpc_close_trip', { p_trip_id: tripId });
    if (error) throw error;
  },

  async reopenTrip(user: AppUser, tripId: string) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.reopenTrip(tripId, user.id);
      return;
    }
    const { error } = await supabase.rpc('rpc_reopen_trip', { p_trip_id: tripId });
    if (error) throw error;
  },

  async updateBudget(user: AppUser, tripId: string, budgetMinor: number | null) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.updateBudget(tripId, user.id, budgetMinor);
      return;
    }
    const { error } = await supabase.rpc('rpc_update_trip_budget', {
      p_trip_id: tripId,
      p_budget_minor: budgetMinor,
    });
    if (error) throw error;
  },

  async addVaultAttachment(
    user: AppUser,
    tripId: string,
    myMemberId: string,
    input: Parameters<typeof sandboxApi.addVaultAttachment>[2],
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      await sandboxApi.addVaultAttachment(tripId, user.id, input);
      return;
    }
    let storagePath: string | null = null;
    let mimeType: string | null = null;
    let sizeBytes: number | null = null;
    if (input.kind === 'file' && input.file) {
      if (input.file.size > 5 * 1024 * 1024) {
        throw new Error('File must be 5 MB or smaller.');
      }
      storagePath = `${tripId}/${crypto.randomUUID()}-${input.file.name}`;
      mimeType = input.file.type || 'application/octet-stream';
      sizeBytes = input.file.size;
      const { error: upErr } = await supabase.storage
        .from('trip-vault')
        .upload(storagePath, input.file, { upsert: false });
      if (upErr) throw upErr;
    }
    const { error } = await supabase.from('attachments').insert({
      trip_id: tripId,
      stop_id: input.stopId,
      leg_id: input.legId,
      title: input.title.trim(),
      kind: input.kind,
      text_content: input.textContent ?? null,
      storage_path: storagePath,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      uploaded_by_member_id: myMemberId,
      allowed_member_ids: input.allowedMemberIds,
    });
    if (error) throw error;
  },

  async deleteVaultAttachment(user: AppUser, tripId: string, attachment: VaultAttachment) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.deleteVaultAttachment(tripId, user.id, attachment.id);
      return;
    }
    if (attachment.storagePath) {
      await supabase.storage.from('trip-vault').remove([attachment.storagePath]);
    }
    const { error } = await supabase.from('attachments').delete().eq('id', attachment.id);
    if (error) throw error;
  },

  async getVaultFileUrl(user: AppUser, tripId: string, storagePath: string): Promise<string> {
    if (user.mode === 'sandbox' || !supabase) {
      return sandboxApi.getVaultFileUrl(tripId, user.id, storagePath);
    }
    const { data, error } = await supabase.storage
      .from('trip-vault')
      .createSignedUrl(storagePath, 120);
    if (error || !data?.signedUrl) throw error ?? new Error('Could not generate signed link.');
    return data.signedUrl;
  },

  async uploadReceiptFile(user: AppUser, tripId: string, file: File): Promise<string> {
    if (file.size > 5 * 1024 * 1024) throw new Error('Receipt must be 5 MB or smaller.');
    if (user.mode === 'sandbox' || !supabase) {
      // Reuse vault blob store for receipt preview in sandbox
      const key = `${tripId}/receipt-${Date.now()}-${file.name}`;
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new Error('Read failed'));
        r.readAsDataURL(file);
      });
      const raw = localStorage.getItem('tripsplit-sandbox-db-v1');
      if (raw) {
        const db = JSON.parse(raw);
        db.fileBlobs[key] = { dataUrl, mimeType: file.type, name: file.name };
        localStorage.setItem('tripsplit-sandbox-db-v1', JSON.stringify(db));
      }
      return key;
    }
    const path = `${tripId}/receipts/${crypto.randomUUID()}-${file.name}`;
    const { error } = await supabase.storage.from('trip-vault').upload(path, file);
    if (error) throw error;
    return path;
  },

  async createPoll(
    user: AppUser,
    tripId: string,
    input: Parameters<typeof sandboxApi.createPoll>[2],
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.createPoll(tripId, user.id, input);
      return;
    }
    const { error } = await supabase.rpc('rpc_create_poll', {
      p_trip_id: tripId,
      p_question: input.question,
      p_closes_at: input.closesAt,
      p_options: input.options.map((o) => ({
        label: o.label,
        action_type: o.actionType,
        action_payload: o.actionPayload,
      })),
    });
    if (error) throw error;
  },

  async votePoll(
    user: AppUser,
    tripId: string,
    myMemberId: string,
    pollId: string,
    optionId: string,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.votePoll(tripId, user.id, pollId, optionId);
      return;
    }
    const { error } = await supabase.from('poll_votes').upsert(
      { poll_id: pollId, option_id: optionId, member_id: myMemberId },
      { onConflict: 'poll_id,member_id' },
    );
    if (error) throw error;
  },

  async applyPollWinner(user: AppUser, tripId: string, pollId: string) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.applyPollWinner(tripId, user.id, pollId);
      return;
    }
    const { error } = await supabase.rpc('rpc_apply_poll_winner', { p_poll_id: pollId });
    if (error) throw error;
  },

  async createRallyPin(
    user: AppUser,
    tripId: string,
    myMemberId: string,
    input: Parameters<typeof sandboxApi.createRallyPin>[2],
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.createRallyPin(tripId, user.id, input);
      return;
    }
    const { error } = await supabase.from('rally_pins').insert({
      trip_id: tripId,
      created_by_member_id: myMemberId,
      place: input.place.trim(),
      meet_at: input.meetAt,
      notes: input.notes ?? null,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
    });
    if (error) throw error;
  },

  async respondRallyPin(
    user: AppUser,
    tripId: string,
    myMemberId: string,
    rallyPinId: string,
    status: 'on_my_way' | 'here',
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.respondRallyPin(tripId, user.id, rallyPinId, status);
      return;
    }
    const { error } = await supabase.from('rally_responses').upsert(
      { rally_pin_id: rallyPinId, member_id: myMemberId, status, updated_at: new Date().toISOString() },
      { onConflict: 'rally_pin_id,member_id' },
    );
    if (error) throw error;
  },

  async shareLiveLocation(
    user: AppUser,
    tripId: string,
    myMemberId: string,
    lat: number,
    lng: number,
    accuracyMeters: number | null,
  ) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.shareLiveLocation(tripId, user.id, lat, lng, accuracyMeters);
      return;
    }
    const { error } = await supabase.from('live_locations').upsert(
      {
        member_id: myMemberId,
        trip_id: tripId,
        lat,
        lng,
        accuracy_meters: accuracyMeters,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'member_id' },
    );
    if (error) throw error;
  },

  async stopLiveLocation(user: AppUser, tripId: string, myMemberId: string) {
    if (user.mode === 'sandbox' || !supabase) {
      sandboxApi.stopLiveLocation(tripId, user.id);
      return;
    }
    const { error } = await supabase
      .from('live_locations')
      .delete()
      .eq('member_id', myMemberId);
    if (error) throw error;
  },
};
