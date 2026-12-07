import {
  analyzeExpenseChangeImpact,
  checkMemberEligibility,
  computeLeaveResplitPreview,
  evaluateChangeRequestStatus,
  splitEqually,
  validateExactSplit,
} from './money';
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

const STORAGE_KEY = 'tripsplit-sandbox-db-v1';
const USER_KEY = 'tripsplit-sandbox-user-v1';
const CHANNEL_NAME = 'tripsplit-sandbox-sync';

export interface SandboxUser {
  id: string;
  displayName: string;
  isAnonymous: boolean;
  email?: string;
}

export interface SandboxDatabase {
  trips: Trip[];
  members: Member[];
  upiSecrets: Record<string, string>; // memberId -> upiId
  stops: Stop[];
  legs: Leg[];
  expenses: Expense[];
  changeRequests: ExpenseChangeRequest[];
  payments: Payment[];
  comments: ExpenseComment[];
  auditLog: AuditLogEntry[];
  attachments: VaultAttachment[];
  fileBlobs: Record<string, { dataUrl: string; mimeType: string; name: string }>;
  polls: Poll[];
  rallyPins: RallyPin[];
  liveLocations: LiveLocation[];
}

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function maskUpi(upi: string | null | undefined): string | null {
  if (!upi || !upi.trim()) return null;
  const trimmed = upi.trim();
  const at = trimmed.indexOf('@');
  if (at <= 1) return `${trimmed.slice(0, 2)}***`;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at);
  return local.length <= 3
    ? `${local.slice(0, 1)}***${domain}`
    : `${local.slice(0, 3)}***${domain}`;
}

function emptyDb(): SandboxDatabase {
  return {
    trips: [],
    members: [],
    upiSecrets: {},
    stops: [],
    legs: [],
    expenses: [],
    changeRequests: [],
    payments: [],
    comments: [],
    auditLog: [],
    attachments: [],
    fileBlobs: {},
    polls: [],
    rallyPins: [],
    liveLocations: [],
  };
}

function loadDb(): SandboxDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyDb();
    return { ...emptyDb(), ...JSON.parse(raw) } as SandboxDatabase;
  } catch {
    return emptyDb();
  }
}

function broadcastChange(tripId?: string): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage({ tripId: tripId ?? null, at: Date.now() });
      ch.close();
    }
  } catch {
    // ignore
  }
}

function saveDb(db: SandboxDatabase, tripId?: string): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  broadcastChange(tripId);
}

export function getSandboxUser(): SandboxUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as SandboxUser) : null;
  } catch {
    return null;
  }
}

export function setSandboxUser(user: SandboxUser | null): void {
  if (!user) {
    localStorage.removeItem(USER_KEY);
  } else {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  }
}

export function subscribeSandbox(tripId: string, onEvent: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) onEvent();
  };
  window.addEventListener('storage', onStorage);

  let ch: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    ch = new BroadcastChannel(CHANNEL_NAME);
    ch.onmessage = (ev) => {
      if (!ev.data?.tripId || ev.data.tripId === tripId) {
        onEvent();
      }
    };
  }
  return () => {
    window.removeEventListener('storage', onStorage);
    ch?.close();
  };
}

function addAudit(
  db: SandboxDatabase,
  tripId: string,
  actorMemberId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  oldValues: Record<string, unknown> | null = null,
  newValues: Record<string, unknown> | null = null,
) {
  db.auditLog.unshift({
    id: uuid(),
    tripId,
    actorMemberId,
    action,
    entityType,
    entityId,
    oldValues,
    newValues,
    createdAt: new Date().toISOString(),
  });
}

function requireMember(db: SandboxDatabase, tripId: string, userId: string): Member {
  const m = db.members.find((x) => x.tripId === tripId && x.userId === userId);
  if (!m) throw new Error('Access denied: you are not a member of this trip.');
  return m;
}

function requireActiveMember(db: SandboxDatabase, tripId: string, userId: string): Member {
  const m = requireMember(db, tripId, userId);
  if (!m.isActive) throw new Error('Only active members can perform this action.');
  return m;
}

export const sandboxApi = {
  listMyTrips(userId: string): Trip[] {
    const db = loadDb();
    const myTripIds = new Set(
      db.members.filter((m) => m.userId === userId).map((m) => m.tripId),
    );
    return db.trips
      .filter((t) => myTripIds.has(t.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  createTrip(
    userId: string,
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
  ): { tripId: string; joinCode: string } {
    const db = loadDb();
    const now = new Date().toISOString();
    const tripId = uuid();
    const joinCode = uuid().replace(/-/g, '').slice(0, 6).toUpperCase();
    const memberId = uuid();
    const s1 = uuid();
    const s2 = uuid();

    db.trips.push({
      id: tripId,
      name: input.name.trim(),
      origin: input.origin.trim(),
      destination: input.destination.trim(),
      startDate: input.startDate,
      endDate: input.endDate,
      currency: input.currency,
      timezone: input.timezone || 'Asia/Kolkata',
      joinCode,
      status: 'active',
      budgetMinor: input.budgetMinor ?? null,
      isDemo: false,
      createdBy: userId,
      createdAt: now,
      closedAt: null,
    });

    db.members.push({
      id: memberId,
      tripId,
      userId,
      displayName: input.displayName.trim(),
      role: 'admin',
      upiId: maskUpi(input.upiId),
      joinedAt: now,
      eligibleFrom: null,
      leftAt: null,
      isActive: true,
    });
    if (input.upiId?.trim()) {
      db.upiSecrets[memberId] = input.upiId.trim();
    }

    db.stops.push(
      {
        id: s1,
        tripId,
        orderKey: 1000,
        place: input.origin.trim(),
        arrivalAt: null,
        departureAt: null,
        stayDuration: null,
        notes: null,
        lat: null,
        lng: null,
        version: 1,
        updatedAt: now,
      },
      {
        id: s2,
        tripId,
        orderKey: 2000,
        place: input.destination.trim(),
        arrivalAt: null,
        departureAt: null,
        stayDuration: null,
        notes: null,
        lat: null,
        lng: null,
        version: 1,
        updatedAt: now,
      },
    );

    db.legs.push({
      id: uuid(),
      tripId,
      fromStopId: s1,
      toStopId: s2,
      travelMode: 'car',
      notes: null,
      version: 1,
      updatedAt: now,
    });

    addAudit(db, tripId, memberId, 'trip_created', 'trip', tripId, null, {
      name: input.name,
      join_code: joinCode,
    });
    saveDb(db, tripId);
    return { tripId, joinCode };
  },

  joinTripByCode(
    userId: string,
    joinCode: string,
    displayName: string,
    upiId?: string,
  ): { tripId: string } {
    const db = loadDb();
    const trip = db.trips.find(
      (t) => t.joinCode.toUpperCase() === joinCode.trim().toUpperCase(),
    );
    if (!trip) throw new Error('Invalid join code.');

    const existing = db.members.find(
      (m) => m.tripId === trip.id && m.userId === userId,
    );
    if (existing) return { tripId: trip.id };

    const now = new Date().toISOString();
    const startMs = Date.parse(`${trip.startDate}T00:00:00`);
    const eligibleFrom = Date.now() <= startMs ? null : now;
    const memberId = uuid();

    db.members.push({
      id: memberId,
      tripId: trip.id,
      userId,
      displayName: displayName.trim(),
      role: 'member',
      upiId: maskUpi(upiId),
      joinedAt: now,
      eligibleFrom,
      leftAt: null,
      isActive: true,
    });
    if (upiId?.trim()) db.upiSecrets[memberId] = upiId.trim();

    addAudit(db, trip.id, memberId, 'member_joined', 'member', memberId, null, {
      display_name: displayName,
      eligible_from: eligibleFrom,
    });
    saveDb(db, trip.id);
    return { tripId: trip.id };
  },

  seedDemoTrip(userId: string, displayName: string): { tripId: string } {
    const db = loadDb();
    const nowMs = Date.now();
    const isoOffset = (days: number, hours = 0) =>
      new Date(nowMs + (days * 24 + hours) * 3600 * 1000).toISOString();
    const dateOffset = (days: number) => isoOffset(days).slice(0, 10);

    const tripId = uuid();
    const joinCode = `DM${uuid().replace(/-/g, '').slice(0, 4).toUpperCase()}`;
    const amanId = uuid();
    const riyaId = uuid();
    const karanId = uuid();
    const nehaId = uuid();

    db.trips.push({
      id: tripId,
      name: 'Rajasthan Road Trip (Demo)',
      origin: 'Jaipur',
      destination: 'Udaipur',
      startDate: dateOffset(-4),
      endDate: dateOffset(2),
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      joinCode,
      status: 'active',
      budgetMinor: 2000000,
      isDemo: true,
      createdBy: userId,
      createdAt: isoOffset(-6),
      closedAt: null,
    });

    db.members.push(
      {
        id: amanId,
        tripId,
        userId,
        displayName: displayName.trim() || 'Aman',
        role: 'admin',
        upiId: 'ama***@okaxis',
        joinedAt: isoOffset(-6),
        eligibleFrom: null,
        leftAt: null,
        isActive: true,
      },
      {
        id: riyaId,
        tripId,
        userId: 'demo-riya',
        displayName: 'Riya',
        role: 'member',
        upiId: 'riy***@okhdfcbank',
        joinedAt: isoOffset(-6),
        eligibleFrom: null,
        leftAt: null,
        isActive: true,
      },
      {
        id: karanId,
        tripId,
        userId: 'demo-karan',
        displayName: 'Karan',
        role: 'member',
        upiId: 'kar***@oksbi',
        joinedAt: isoOffset(-5),
        eligibleFrom: null,
        leftAt: null,
        isActive: true,
      },
      {
        id: nehaId,
        tripId,
        userId: 'demo-neha',
        displayName: 'Neha (Day 4)',
        role: 'member',
        upiId: 'neh***@okicici',
        joinedAt: isoOffset(-1),
        eligibleFrom: isoOffset(-1),
        leftAt: null,
        isActive: true,
      },
    );

    db.upiSecrets[amanId] = 'aman.demo@okaxis';
    db.upiSecrets[riyaId] = 'riya.demo@okhdfcbank';
    db.upiSecrets[karanId] = 'karan.demo@oksbi';
    db.upiSecrets[nehaId] = 'neha.demo@okicici';

    const s1 = uuid();
    const s2 = uuid();
    const s3 = uuid();
    db.stops.push(
      {
        id: s1,
        tripId,
        orderKey: 1000,
        place: 'Jaipur',
        arrivalAt: isoOffset(-4),
        departureAt: isoOffset(-2),
        stayDuration: '2 nights',
        notes: 'Hawa Mahal & Heritage Hotel check-in',
        lat: 26.9124,
        lng: 75.7873,
        version: 1,
        updatedAt: isoOffset(-4),
      },
      {
        id: s2,
        tripId,
        orderKey: 2000,
        place: 'Pushkar',
        arrivalAt: isoOffset(-2),
        departureAt: isoOffset(-1),
        stayDuration: '1 night',
        notes: 'Brahma Temple & sunset cafe',
        lat: 26.4897,
        lng: 74.5511,
        version: 1,
        updatedAt: isoOffset(-2),
      },
      {
        id: s3,
        tripId,
        orderKey: 3000,
        place: 'Udaipur',
        arrivalAt: isoOffset(-1),
        departureAt: isoOffset(2),
        stayDuration: '3 nights',
        notes: 'Lake Pichola boat ride; Neha joins here',
        lat: 24.5854,
        lng: 73.7125,
        version: 1,
        updatedAt: isoOffset(-1),
      },
    );

    db.legs.push(
      {
        id: uuid(),
        tripId,
        fromStopId: s1,
        toStopId: s2,
        travelMode: 'car',
        notes: 'NH48 highway drive (~2.5 hrs)',
        version: 1,
        updatedAt: isoOffset(-4),
      },
      {
        id: uuid(),
        tripId,
        fromStopId: s2,
        toStopId: s3,
        travelMode: 'train',
        notes: 'Morning express to Udaipur',
        version: 1,
        updatedAt: isoOffset(-2),
      },
    );

    const e1 = uuid();
    const e2 = uuid();
    const e3 = uuid();
    db.expenses.push(
      {
        id: e1,
        tripId,
        clientId: `demo-hotel-${tripId}`,
        title: 'Jaipur Heritage Hotel (2 nights)',
        amountMinor: 900000,
        category: 'stay',
        occurredAt: isoOffset(-4),
        payerId: amanId,
        splitType: 'equal',
        isFixedCost: true,
        notes: 'Advance booking before Neha joined',
        receiptPath: null,
        status: 'active',
        needsReview: false,
        version: 1,
        createdByMemberId: amanId,
        createdAt: isoOffset(-4),
        updatedAt: isoOffset(-4),
        shares: splitEqually(900000, [amanId, riyaId, karanId]).map((s) => ({
          id: uuid(),
          expenseId: e1,
          memberId: s.memberId,
          amountMinor: s.amountMinor,
          adminOverride: false,
        })),
      },
      {
        id: e2,
        tripId,
        clientId: `demo-dinner-${tripId}`,
        title: 'Chokhi Dhani Group Dinner',
        amountMinor: 240000,
        category: 'food',
        occurredAt: isoOffset(-3),
        payerId: riyaId,
        splitType: 'equal',
        isFixedCost: false,
        notes: 'Day 2 dinner before Neha joined',
        receiptPath: null,
        status: 'active',
        needsReview: false,
        version: 1,
        createdByMemberId: riyaId,
        createdAt: isoOffset(-3),
        updatedAt: isoOffset(-3),
        shares: splitEqually(240000, [amanId, riyaId, karanId]).map((s) => ({
          id: uuid(),
          expenseId: e2,
          memberId: s.memberId,
          amountMinor: s.amountMinor,
          adminOverride: false,
        })),
      },
      {
        id: e3,
        tripId,
        clientId: `demo-scooter-${tripId}`,
        title: 'Udaipur Scooter Rentals',
        amountMinor: 120000,
        category: 'transport',
        occurredAt: isoOffset(0, -10),
        payerId: karanId,
        splitType: 'equal',
        isFixedCost: false,
        notes: 'Neha joined on Day 4',
        receiptPath: null,
        status: 'active',
        needsReview: false,
        version: 1,
        createdByMemberId: karanId,
        createdAt: isoOffset(0, -10),
        updatedAt: isoOffset(0, -10),
        shares: splitEqually(120000, [amanId, riyaId, karanId, nehaId]).map((s) => ({
          id: uuid(),
          expenseId: e3,
          memberId: s.memberId,
          amountMinor: s.amountMinor,
          adminOverride: false,
        })),
      },
    );

    db.attachments.push({
      id: uuid(),
      tripId,
      stopId: s1,
      legId: null,
      title: 'Heritage Haveli Booking PNR (Demo)',
      kind: 'text',
      textContent: 'PNR: DEMO-JAI-4829 · Check-in 12:00 PM · 2 Deluxe Rooms',
      storagePath: null,
      mimeType: null,
      sizeBytes: null,
      uploadedByMemberId: amanId,
      allowedMemberIds: null,
      createdAt: isoOffset(-4),
    });

    const pollId = uuid();
    db.polls.push({
      id: pollId,
      tripId,
      question: 'Add Ajmer stop between Jaipur and Pushkar?',
      createdByMemberId: amanId,
      closesAt: isoOffset(0, 12),
      isClosed: false,
      appliedOptionId: null,
      appliedAt: null,
      createdAt: isoOffset(0, -1),
      options: [
        {
          id: uuid(),
          pollId,
          label: 'Yes — add Ajmer after Jaipur',
          actionType: 'add_stop',
          actionPayload: {
            after_stop_id: s1,
            place: 'Ajmer',
            notes: 'Dargah Sharif & Ana Sagar Lake',
          },
          sortOrder: 0,
        },
        {
          id: uuid(),
          pollId,
          label: 'No change — drive straight to Pushkar',
          actionType: 'none',
          actionPayload: null,
          sortOrder: 1,
        },
      ],
      votes: [],
    });

    db.rallyPins.push({
      id: uuid(),
      tripId,
      createdByMemberId: amanId,
      place: 'Udaipur City Palace Main Gate',
      meetAt: isoOffset(0, 1),
      notes: 'Meet near ticket counter before boat boarding',
      lat: 24.5764,
      lng: 73.6835,
      createdAt: isoOffset(0, -1),
      responses: [],
    });

    addAudit(db, tripId, amanId, 'demo_trip_seeded', 'trip', tripId, null, {
      join_code: joinCode,
    });
    saveDb(db, tripId);
    return { tripId };
  },

  fetchTripBundle(tripId: string, userId: string) {
    const db = loadDb();
    const trip = db.trips.find((t) => t.id === tripId);
    if (!trip) throw new Error('Trip not found.');
    const myMember = requireMember(db, tripId, userId);

    const members = db.members.filter((m) => m.tripId === tripId);
    const stops = db.stops
      .filter((s) => s.tripId === tripId)
      .sort((a, b) => a.orderKey - b.orderKey);
    const legs = db.legs.filter((l) => l.tripId === tripId);
    const expenses = db.expenses
      .filter((e) => e.tripId === tripId)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    const changeRequests = db.changeRequests
      .filter((c) => c.tripId === tripId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const payments = db.payments
      .filter((p) => p.tripId === tripId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const comments = db.comments
      .filter((c) => c.tripId === tripId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const auditLog = db.auditLog
      .filter((a) => a.tripId === tripId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const attachments = db.attachments.filter(
      (a) =>
        a.tripId === tripId &&
        (a.uploadedByMemberId === myMember.id ||
          myMember.role === 'admin' ||
          a.allowedMemberIds === null ||
          a.allowedMemberIds.includes(myMember.id)),
    );
    const polls = db.polls
      .filter((p) => p.tripId === tripId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const rallyPins = db.rallyPins
      .filter((r) => r.tripId === tripId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const cutoffMs = Date.now() - 15 * 60 * 1000;
    const iAmSharing = db.liveLocations.some(
      (l) => l.tripId === tripId && l.memberId === myMember.id,
    );
    const liveLocations = iAmSharing
      ? db.liveLocations.filter(
          (l) => l.tripId === tripId && Date.parse(l.updatedAt) > cutoffMs,
        )
      : [];

    return {
      trip,
      members,
      stops,
      legs,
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

  updateBudget(tripId: string, userId: string, budgetMinor: number | null) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    if (actor.role !== 'admin') throw new Error('Only admin can update budget.');
    const trip = db.trips.find((t) => t.id === tripId);
    if (!trip) throw new Error('Trip not found.');
    trip.budgetMinor = budgetMinor;
    addAudit(db, tripId, actor.id, 'budget_updated', 'trip', tripId, null, {
      budget_minor: budgetMinor,
    });
    saveDb(db, tripId);
  },

  updateMyProfile(tripId: string, userId: string, displayName: string, upiId?: string) {
    const db = loadDb();
    const m = requireMember(db, tripId, userId);
    m.displayName = displayName.trim();
    m.upiId = maskUpi(upiId);
    if (upiId?.trim()) {
      db.upiSecrets[m.id] = upiId.trim();
    } else {
      delete db.upiSecrets[m.id];
    }
    saveDb(db, tripId);
  },

  setMemberRole(tripId: string, userId: string, targetMemberId: string, role: MemberRole) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    if (actor.role !== 'admin') throw new Error('Only admin can change roles.');
    if (role === 'member') {
      const otherAdmins = db.members.filter(
        (m) =>
          m.tripId === tripId &&
          m.role === 'admin' &&
          m.isActive &&
          m.id !== targetMemberId,
      );
      if (otherAdmins.length === 0) {
        throw new Error('A trip must keep at least one active admin.');
      }
    }
    const target = db.members.find((m) => m.id === targetMemberId && m.tripId === tripId);
    if (!target) throw new Error('Member not found.');
    target.role = role;
    addAudit(db, tripId, actor.id, 'member_role_changed', 'member', targetMemberId, null, {
      role,
    });
    saveDb(db, tripId);
  },

  markMemberLeft(tripId: string, userId: string, targetMemberId: string, leftAtIso: string) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const target = db.members.find((m) => m.id === targetMemberId && m.tripId === tripId);
    if (!target) throw new Error('Target member not found.');

    if (Date.parse(leftAtIso) < Date.now() - 2 * 60 * 1000) {
      if (actor.role !== 'admin' || actor.id === target.id) {
        throw new Error('Only an admin can set an earlier exit time for another member.');
      }
    } else if (actor.id !== target.id && actor.role !== 'admin') {
      throw new Error('Only admin can mark another member as left.');
    }

    if (target.role === 'admin') {
      const otherAdmins = db.members.filter(
        (m) => m.tripId === tripId && m.role === 'admin' && m.isActive && m.id !== target.id,
      );
      if (otherAdmins.length === 0) {
        throw new Error('Trip must keep at least one active admin.');
      }
    }

    target.leftAt = leftAtIso;
    target.isActive = false;
    db.liveLocations = db.liveLocations.filter((l) => l.memberId !== target.id);

    const tripExpenses = db.expenses.filter((e) => e.tripId === tripId);
    const previews = computeLeaveResplitPreview(tripExpenses, target.id, leftAtIso);
    for (const p of previews) {
      const exp = db.expenses.find((e) => e.id === p.expenseId);
      if (!exp) continue;
      exp.shares = p.newShares.map((s) => ({
        id: uuid(),
        expenseId: exp.id,
        memberId: s.memberId,
        amountMinor: s.amountMinor,
        adminOverride: false,
      }));
      if (p.needsReview) exp.needsReview = true;
      exp.version += 1;
      exp.updatedAt = new Date().toISOString();
      addAudit(db, tripId, actor.id, 'expense_resplit_on_leave', 'expense', exp.id, p.oldShares as unknown as Record<string, unknown>, p.newShares as unknown as Record<string, unknown>);
    }

    addAudit(db, tripId, actor.id, 'member_marked_left', 'member', target.id, null, {
      left_at: leftAtIso,
      resplit_count: previews.length,
    });
    saveDb(db, tripId);
    return { resplitCount: previews.length };
  },

  saveStop(
    tripId: string,
    userId: string,
    input: {
      stopId?: string | null;
      orderKey?: number;
      place: string;
      arrivalAt?: string | null;
      departureAt?: string | null;
      stayDuration?: string | null;
      notes?: string | null;
      lat?: number | null;
      lng?: number | null;
      expectedVersion?: number;
    },
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const now = new Date().toISOString();

    if (!input.stopId) {
      const orderKey = input.orderKey ?? 1000;
      const newId = uuid();
      const tripStops = db.stops
        .filter((s) => s.tripId === tripId)
        .sort((a, b) => a.orderKey - b.orderKey);
      const prev = [...tripStops].reverse().find((s) => s.orderKey < orderKey);
      const next = tripStops.find((s) => s.orderKey > orderKey);

      db.stops.push({
        id: newId,
        tripId,
        orderKey,
        place: input.place.trim(),
        arrivalAt: input.arrivalAt ?? null,
        departureAt: input.departureAt ?? null,
        stayDuration: input.stayDuration ?? null,
        notes: input.notes ?? null,
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        version: 1,
        updatedAt: now,
      });

      if (prev && next) {
        db.legs = db.legs.filter(
          (l) => !(l.tripId === tripId && l.fromStopId === prev.id && l.toStopId === next.id),
        );
      }
      if (prev) {
        db.legs.push({
          id: uuid(),
          tripId,
          fromStopId: prev.id,
          toStopId: newId,
          travelMode: 'car',
          notes: null,
          version: 1,
          updatedAt: now,
        });
      }
      if (next) {
        db.legs.push({
          id: uuid(),
          tripId,
          fromStopId: newId,
          toStopId: next.id,
          travelMode: 'car',
          notes: null,
          version: 1,
          updatedAt: now,
        });
      }
      addAudit(db, tripId, actor.id, 'stop_added', 'stop', newId, null, {
        place: input.place,
      });
      saveDb(db, tripId);
      return newId;
    }

    const existing = db.stops.find((s) => s.id === input.stopId && s.tripId === tripId);
    if (!existing) throw new Error('Stop not found.');
    if (
      input.expectedVersion !== undefined &&
      existing.version !== input.expectedVersion
    ) {
      throw new Error(
        'Conflict: another member updated this stop. Please reload and try again.',
      );
    }
    const oldPlace = existing.place;
    existing.place = input.place.trim();
    existing.arrivalAt = input.arrivalAt ?? null;
    existing.departureAt = input.departureAt ?? null;
    existing.stayDuration = input.stayDuration ?? null;
    existing.notes = input.notes ?? null;
    if (input.lat !== undefined) existing.lat = input.lat;
    if (input.lng !== undefined) existing.lng = input.lng;
    existing.version += 1;
    existing.updatedAt = now;
    addAudit(
      db,
      tripId,
      actor.id,
      'stop_updated',
      'stop',
      existing.id,
      { place: oldPlace },
      { place: existing.place },
    );
    saveDb(db, tripId);
    return existing.id;
  },

  deleteStop(tripId: string, userId: string, stopId: string) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const tripStops = db.stops
      .filter((s) => s.tripId === tripId)
      .sort((a, b) => a.orderKey - b.orderKey);
    const idx = tripStops.findIndex((s) => s.id === stopId);
    if (idx === -1) throw new Error('Stop not found.');
    const prev = idx > 0 ? tripStops[idx - 1] : null;
    const next = idx < tripStops.length - 1 ? tripStops[idx + 1] : null;

    const removedLegIds = new Set(
      db.legs
        .filter((l) => l.fromStopId === stopId || l.toStopId === stopId)
        .map((l) => l.id),
    );
    for (const att of db.attachments) {
      if (att.stopId === stopId) att.stopId = null;
      if (att.legId && removedLegIds.has(att.legId)) att.legId = null;
    }

    db.legs = db.legs.filter((l) => !removedLegIds.has(l.id));
    db.stops = db.stops.filter((s) => s.id !== stopId);

    if (prev && next) {
      db.legs.push({
        id: uuid(),
        tripId,
        fromStopId: prev.id,
        toStopId: next.id,
        travelMode: 'car',
        notes: null,
        version: 1,
        updatedAt: new Date().toISOString(),
      });
    }
    addAudit(db, tripId, actor.id, 'stop_deleted', 'stop', stopId, {
      place: tripStops[idx].place,
    });
    saveDb(db, tripId);
  },

  reorderStops(tripId: string, userId: string, orderedStopIds: string[]) {
    const db = loadDb();
    requireActiveMember(db, tripId, userId);
    const now = new Date().toISOString();
    orderedStopIds.forEach((id, idx) => {
      const stop = db.stops.find((s) => s.id === id && s.tripId === tripId);
      if (stop) {
        stop.orderKey = (idx + 1) * 1000;
        stop.version += 1;
        stop.updatedAt = now;
      }
    });

    const oldLegs = db.legs.filter((l) => l.tripId === tripId);
    const newLegs: Leg[] = [];
    for (let i = 0; i < orderedStopIds.length - 1; i += 1) {
      const fromId = orderedStopIds[i];
      const toId = orderedStopIds[i + 1];
      const existing = oldLegs.find(
        (l) => l.fromStopId === fromId && l.toStopId === toId,
      );
      newLegs.push(
        existing ?? {
          id: uuid(),
          tripId,
          fromStopId: fromId,
          toStopId: toId,
          travelMode: 'car',
          notes: null,
          version: 1,
          updatedAt: now,
        },
      );
    }
    const keptIds = new Set(newLegs.map((l) => l.id));
    for (const att of db.attachments) {
      if (att.tripId === tripId && att.legId && !keptIds.has(att.legId)) {
        att.legId = null;
      }
    }
    db.legs = db.legs.filter((l) => l.tripId !== tripId).concat(newLegs);
    saveDb(db, tripId);
  },

  updateLegMode(
    tripId: string,
    userId: string,
    legId: string,
    travelMode: TravelMode,
    expectedVersion?: number,
  ) {
    const db = loadDb();
    requireActiveMember(db, tripId, userId);
    const leg = db.legs.find((l) => l.id === legId && l.tripId === tripId);
    if (!leg) throw new Error('Leg not found.');
    if (expectedVersion !== undefined && leg.version !== expectedVersion) {
      throw new Error('Conflict: travel mode was updated by someone else.');
    }
    leg.travelMode = travelMode;
    leg.version += 1;
    leg.updatedAt = new Date().toISOString();
    saveDb(db, tripId);
  },

  addExpense(
    tripId: string,
    userId: string,
    input: {
      clientId: string;
      title: string;
      amountMinor: number;
      category: ExpenseCategory;
      occurredAt: string;
      payerId: string;
      splitType: SplitType;
      isFixedCost: boolean;
      notes: string | null;
      receiptPath: string | null;
      shares: Array<{ memberId: string; amountMinor: number; adminOverride: boolean }>;
    },
  ): string {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const trip = db.trips.find((t) => t.id === tripId);
    if (trip?.status === 'closed') throw new Error('Trip is closed.');

    const dup = db.expenses.find(
      (e) => e.tripId === tripId && e.clientId === input.clientId,
    );
    if (dup) return dup.id;

    const valid = validateExactSplit(
      input.amountMinor,
      input.shares.map((s) => ({ memberId: s.memberId, amountMinor: s.amountMinor })),
    );
    if (!valid.valid) throw new Error(valid.error);

    for (const s of input.shares) {
      const m = db.members.find((x) => x.id === s.memberId && x.tripId === tripId);
      if (!m) throw new Error('Invalid member in split.');
      const elig = checkMemberEligibility(m, input.occurredAt);
      if (!elig.eligible && !(s.adminOverride && actor.role === 'admin')) {
        throw new Error(`${m.displayName} is not eligible without admin override.`);
      }
    }

    const expenseId = uuid();
    const now = new Date().toISOString();
    db.expenses.push({
      id: expenseId,
      tripId,
      clientId: input.clientId,
      title: input.title.trim(),
      amountMinor: input.amountMinor,
      category: input.category,
      occurredAt: input.occurredAt,
      payerId: input.payerId,
      splitType: input.splitType,
      isFixedCost: input.isFixedCost,
      notes: input.notes,
      receiptPath: input.receiptPath,
      status: 'active',
      needsReview: false,
      version: 1,
      createdByMemberId: actor.id,
      createdAt: now,
      updatedAt: now,
      shares: input.shares.map((s) => ({
        id: uuid(),
        expenseId,
        memberId: s.memberId,
        amountMinor: s.amountMinor,
        adminOverride: s.adminOverride,
      })),
    });

    addAudit(db, tripId, actor.id, 'expense_added', 'expense', expenseId, null, {
      title: input.title,
      amount_minor: input.amountMinor,
    });
    saveDb(db, tripId);
    return expenseId;
  },

  updateExpenseMetadata(
    tripId: string,
    userId: string,
    expenseId: string,
    title: string,
    category: ExpenseCategory,
    notes: string | null,
    expectedVersion: number,
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const exp = db.expenses.find((e) => e.id === expenseId && e.tripId === tripId);
    if (!exp) throw new Error('Expense not found.');
    if (exp.version !== expectedVersion) {
      throw new Error('Conflict: expense changed concurrently. Refresh to see latest.');
    }
    const oldValues = { title: exp.title, category: exp.category, notes: exp.notes };
    exp.title = title.trim();
    exp.category = category;
    exp.notes = notes;
    exp.version += 1;
    exp.updatedAt = new Date().toISOString();
    addAudit(
      db,
      tripId,
      actor.id,
      'expense_metadata_updated',
      'expense',
      expenseId,
      oldValues,
      { title: exp.title, category, notes },
    );
    saveDb(db, tripId);
  },

  adminIncludeInExpense(
    tripId: string,
    userId: string,
    expenseId: string,
    newShares: Array<{ memberId: string; amountMinor: number; adminOverride: boolean }>,
    expectedVersion: number,
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    if (actor.role !== 'admin') throw new Error('Admin only.');
    const exp = db.expenses.find((e) => e.id === expenseId && e.tripId === tripId);
    if (!exp) throw new Error('Expense not found.');
    if (exp.version !== expectedVersion) throw new Error('Conflict: expense changed.');
    const valid = validateExactSplit(
      exp.amountMinor,
      newShares.map((s) => ({ memberId: s.memberId, amountMinor: s.amountMinor })),
    );
    if (!valid.valid) throw new Error(valid.error);

    const oldShares = exp.shares;
    exp.shares = newShares.map((s) => ({
      id: uuid(),
      expenseId: exp.id,
      memberId: s.memberId,
      amountMinor: s.amountMinor,
      adminOverride: s.adminOverride,
    }));
    exp.version += 1;
    exp.updatedAt = new Date().toISOString();
    addAudit(
      db,
      tripId,
      actor.id,
      'admin_included_member',
      'expense',
      expenseId,
      { shares: oldShares },
      { shares: newShares },
    );
    saveDb(db, tripId);
  },

  requestExpenseChange(
    tripId: string,
    userId: string,
    input: {
      expenseId: string;
      requestType: 'edit' | 'void' | 'restore';
      reason: string | null;
      proposedPayload: ExpenseChangeRequest['proposedPayload'];
      expectedVersion: number;
    },
  ): { appliedImmediately: boolean } {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const trip = db.trips.find((t) => t.id === tripId);
    if (trip?.status === 'closed') throw new Error('Trip is closed.');
    const exp = db.expenses.find(
      (e) => e.id === input.expenseId && e.tripId === tripId,
    );
    if (!exp) throw new Error('Expense not found.');
    if (exp.version !== input.expectedVersion) {
      throw new Error('Conflict: expense changed concurrently.');
    }

    const newState =
      input.requestType === 'void'
        ? {
            status: 'void' as const,
            payerId: exp.payerId,
            amountMinor: exp.amountMinor,
            shares: exp.shares,
          }
        : input.requestType === 'restore'
          ? {
              status: 'active' as const,
              payerId: exp.payerId,
              amountMinor: exp.amountMinor,
              shares: exp.shares,
            }
          : {
              status: 'active' as const,
              payerId: input.proposedPayload.payerId,
              amountMinor: input.proposedPayload.amountMinor,
              shares: input.proposedPayload.shares,
            };

    const impact = analyzeExpenseChangeImpact({
      actorMemberId: actor.id,
      oldState: {
        status: exp.status,
        payerId: exp.payerId,
        amountMinor: exp.amountMinor,
        shares: exp.shares,
      },
      newState,
    });

    const reqId = uuid();
    const now = new Date().toISOString();

    if (!impact.requiresApproval) {
      if (input.requestType === 'void') exp.status = 'void';
      else if (input.requestType === 'restore') exp.status = 'active';
      else {
        exp.amountMinor = input.proposedPayload.amountMinor;
        exp.occurredAt = input.proposedPayload.occurredAt;
        exp.payerId = input.proposedPayload.payerId;
        exp.splitType = input.proposedPayload.splitType;
        if (input.proposedPayload.title) exp.title = input.proposedPayload.title;
        if (input.proposedPayload.category) exp.category = input.proposedPayload.category;
        exp.shares = input.proposedPayload.shares.map((s) => ({
          id: uuid(),
          expenseId: exp.id,
          memberId: s.memberId,
          amountMinor: s.amountMinor,
          adminOverride: Boolean(s.adminOverride),
        }));
      }
      exp.version += 1;
      exp.updatedAt = now;
      addAudit(db, tripId, actor.id, `expense_direct_${input.requestType}`, 'expense', exp.id);
      saveDb(db, tripId);
      return { appliedImmediately: true };
    }

    db.changeRequests.push({
      id: reqId,
      tripId,
      expenseId: exp.id,
      requestedByMemberId: actor.id,
      requestType: input.requestType,
      reason: input.reason,
      proposedPayload: input.proposedPayload,
      affectedMemberIds: impact.affectedMemberIds,
      worseOffMemberIds: impact.worseOffMemberIds,
      status: 'pending',
      createdAt: now,
      resolvedAt: null,
      approvals: [
        {
          id: uuid(),
          requestId: reqId,
          memberId: actor.id,
          decision: 'approve',
          createdAt: now,
        },
      ],
    });
    addAudit(db, tripId, actor.id, 'change_request_opened', 'change_request', reqId, null, {
      expense_id: exp.id,
      type: input.requestType,
    });
    saveDb(db, tripId);
    return { appliedImmediately: false };
  },

  voteChangeRequest(
    tripId: string,
    userId: string,
    requestId: string,
    decision: 'approve' | 'reject' | null,
  ): string {
    const db = loadDb();
    const actor = requireMember(db, tripId, userId);
    const req = db.changeRequests.find((c) => c.id === requestId && c.tripId === tripId);
    if (!req) throw new Error('Request not found.');
    if (req.status !== 'pending') return req.status;

    if (decision !== null) {
      if (!req.affectedMemberIds.includes(actor.id)) {
        throw new Error('Only affected members can vote on this request.');
      }
      req.approvals = req.approvals.filter((a) => a.memberId !== actor.id);
      req.approvals.push({
        id: uuid(),
        requestId: req.id,
        memberId: actor.id,
        decision,
        createdAt: new Date().toISOString(),
      });
    }

    const nextStatus = evaluateChangeRequestStatus({
      requestedByMemberId: req.requestedByMemberId,
      affectedMemberIds: req.affectedMemberIds,
      worseOffMemberIds: req.worseOffMemberIds,
      approvals: req.approvals,
      createdAtIso: req.createdAt,
    });

    if (nextStatus === 'rejected') {
      req.status = 'rejected';
      req.resolvedAt = new Date().toISOString();
      addAudit(db, tripId, actor.id, 'change_request_rejected', 'change_request', req.id);
    } else if (nextStatus === 'approved') {
      const exp = db.expenses.find((e) => e.id === req.expenseId);
      if (exp) {
        if (req.requestType === 'void') exp.status = 'void';
        else if (req.requestType === 'restore') exp.status = 'active';
        else {
          exp.amountMinor = req.proposedPayload.amountMinor;
          exp.occurredAt = req.proposedPayload.occurredAt;
          exp.payerId = req.proposedPayload.payerId;
          exp.splitType = req.proposedPayload.splitType;
          if (req.proposedPayload.title) exp.title = req.proposedPayload.title;
          if (req.proposedPayload.category) exp.category = req.proposedPayload.category;
          exp.needsReview = false;
          exp.shares = req.proposedPayload.shares.map((s) => ({
            id: uuid(),
            expenseId: exp.id,
            memberId: s.memberId,
            amountMinor: s.amountMinor,
            adminOverride: Boolean(s.adminOverride),
          }));
        }
        exp.version += 1;
        exp.updatedAt = new Date().toISOString();
      }
      req.status = 'approved';
      req.resolvedAt = new Date().toISOString();
      addAudit(db, tripId, actor.id, `change_request_applied_${req.requestType}`, 'expense', req.expenseId);
    }

    saveDb(db, tripId);
    return req.status;
  },

  addExpenseComment(
    tripId: string,
    userId: string,
    expenseId: string,
    body: string,
    isFlagged: boolean,
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    db.comments.push({
      id: uuid(),
      tripId,
      expenseId,
      memberId: actor.id,
      body: body.trim(),
      isFlagged,
      createdAt: new Date().toISOString(),
    });
    saveDb(db, tripId);
  },

  getPayeeUpi(tripId: string, userId: string, payeeMemberId: string): string | null {
    const db = loadDb();
    requireMember(db, tripId, userId);
    return db.upiSecrets[payeeMemberId] ?? null;
  },

  createPayment(
    tripId: string,
    userId: string,
    input: {
      clientId: string;
      fromMemberId: string;
      toMemberId: string;
      amountMinor: number;
      method: PaymentMethod;
      referenceNumber?: string | null;
      notes?: string | null;
    },
  ) {
    const db = loadDb();
    const actor = requireMember(db, tripId, userId);
    const dup = db.payments.find(
      (p) => p.tripId === tripId && p.clientId === input.clientId,
    );
    if (dup) return dup.id;

    const cleanRef = input.referenceNumber?.trim() || null;
    if (cleanRef) {
      const refDup = db.payments.find(
        (p) =>
          p.tripId === tripId &&
          p.status !== 'rejected' &&
          p.referenceNumber?.trim().toLowerCase() === cleanRef.toLowerCase(),
      );
      if (refDup) {
        throw new Error('A payment with this reference number already exists.');
      }
    }

    const isPayeeRecording = actor.id === input.toMemberId;
    const now = new Date().toISOString();
    const id = uuid();
    db.payments.push({
      id,
      tripId,
      clientId: input.clientId,
      fromMemberId: input.fromMemberId,
      toMemberId: input.toMemberId,
      amountMinor: input.amountMinor,
      method: input.method,
      referenceNumber: cleanRef,
      notes: input.notes ?? null,
      status: isPayeeRecording ? 'confirmed' : 'pending',
      createdByMemberId: actor.id,
      confirmedByMemberId: isPayeeRecording ? actor.id : null,
      createdAt: now,
      confirmedAt: isPayeeRecording ? now : null,
    });
    addAudit(
      db,
      tripId,
      actor.id,
      isPayeeRecording ? 'payment_confirmed' : 'payment_pending',
      'payment',
      id,
      null,
      { amount_minor: input.amountMinor, method: input.method },
    );
    saveDb(db, tripId);
    return id;
  },

  resolvePayment(
    tripId: string,
    userId: string,
    paymentId: string,
    decision: 'confirmed' | 'rejected',
  ) {
    const db = loadDb();
    const actor = requireMember(db, tripId, userId);
    const pay = db.payments.find((p) => p.id === paymentId && p.tripId === tripId);
    if (!pay) throw new Error('Payment not found.');
    if (pay.toMemberId !== actor.id) {
      throw new Error('Only the payee can confirm or reject a payment.');
    }
    if (pay.status !== 'pending') throw new Error('Payment is already resolved.');
    pay.status = decision;
    pay.confirmedByMemberId = actor.id;
    pay.confirmedAt = new Date().toISOString();
    addAudit(db, tripId, actor.id, `payment_${decision}`, 'payment', paymentId);
    saveDb(db, tripId);
  },

  closeTrip(tripId: string, userId: string) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    if (actor.role !== 'admin') throw new Error('Only admin can close trip.');
    const trip = db.trips.find((t) => t.id === tripId);
    if (!trip) throw new Error('Trip not found.');
    const now = new Date().toISOString();
    for (const cr of db.changeRequests) {
      if (cr.tripId === tripId && cr.status === 'pending') {
        cr.status = 'cancelled';
        cr.resolvedAt = now;
      }
    }
    db.liveLocations = db.liveLocations.filter((l) => l.tripId !== tripId);
    trip.status = 'closed';
    trip.closedAt = now;
    addAudit(db, tripId, actor.id, 'trip_closed', 'trip', tripId);
    saveDb(db, tripId);
  },

  reopenTrip(tripId: string, userId: string) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    if (actor.role !== 'admin') throw new Error('Only admin can reopen trip.');
    const trip = db.trips.find((t) => t.id === tripId);
    if (!trip) throw new Error('Trip not found.');
    trip.status = 'active';
    trip.closedAt = null;
    addAudit(db, tripId, actor.id, 'trip_reopened', 'trip', tripId);
    saveDb(db, tripId);
  },

  async addVaultAttachment(
    tripId: string,
    userId: string,
    input: {
      stopId: string | null;
      legId: string | null;
      title: string;
      kind: 'file' | 'text';
      textContent?: string | null;
      file?: File | null;
      allowedMemberIds: string[] | null;
    },
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    let storagePath: string | null = null;
    let mimeType: string | null = null;
    let sizeBytes: number | null = null;

    if (input.kind === 'file' && input.file) {
      if (input.file.size > 5 * 1024 * 1024) {
        throw new Error('File must be 5 MB or smaller.');
      }
      storagePath = `${tripId}/${uuid()}-${input.file.name}`;
      mimeType = input.file.type || 'application/octet-stream';
      sizeBytes = input.file.size;
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(input.file!);
      });
      db.fileBlobs[storagePath] = {
        dataUrl,
        mimeType,
        name: input.file.name,
      };
    }

    const id = uuid();
    db.attachments.push({
      id,
      tripId,
      stopId: input.stopId,
      legId: input.legId,
      title: input.title.trim(),
      kind: input.kind,
      textContent: input.textContent ?? null,
      storagePath,
      mimeType,
      sizeBytes,
      uploadedByMemberId: actor.id,
      allowedMemberIds: input.allowedMemberIds,
      createdAt: new Date().toISOString(),
    });
    saveDb(db, tripId);
  },

  deleteVaultAttachment(tripId: string, userId: string, attachmentId: string) {
    const db = loadDb();
    const actor = requireMember(db, tripId, userId);
    const att = db.attachments.find((a) => a.id === attachmentId && a.tripId === tripId);
    if (!att) throw new Error('Attachment not found.');
    if (att.uploadedByMemberId !== actor.id && actor.role !== 'admin') {
      throw new Error('Only the uploader or admin can remove this booking.');
    }
    db.attachments = db.attachments.filter((a) => a.id !== attachmentId);
    addAudit(db, tripId, actor.id, 'attachment_removed', 'attachment', attachmentId, {
      title: att.title,
    });
    saveDb(db, tripId);
  },

  getVaultFileUrl(tripId: string, userId: string, storagePath: string): string {
    const db = loadDb();
    const actor = requireMember(db, tripId, userId);
    const att = db.attachments.find(
      (a) => a.tripId === tripId && a.storagePath === storagePath,
    );
    if (att) {
      const allowed =
        att.uploadedByMemberId === actor.id ||
        actor.role === 'admin' ||
        att.allowedMemberIds === null ||
        att.allowedMemberIds.includes(actor.id);
      if (!allowed) throw new Error('Access denied for this file.');
    }
    const blob = db.fileBlobs[storagePath];
    if (!blob) throw new Error('File not found.');
    return blob.dataUrl;
  },

  createPoll(
    tripId: string,
    userId: string,
    input: {
      question: string;
      closesAt: string;
      options: Array<{
        label: string;
        actionType: 'none' | 'add_stop' | 'set_leg_mode';
        actionPayload: Record<string, unknown> | null;
      }>;
    },
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const pollId = uuid();
    db.polls.push({
      id: pollId,
      tripId,
      question: input.question.trim(),
      createdByMemberId: actor.id,
      closesAt: input.closesAt,
      isClosed: false,
      appliedOptionId: null,
      appliedAt: null,
      createdAt: new Date().toISOString(),
      options: input.options.map((o, i) => ({
        id: uuid(),
        pollId,
        label: o.label.trim(),
        actionType: o.actionType,
        actionPayload: o.actionPayload,
        sortOrder: i,
      })),
      votes: [],
    });
    saveDb(db, tripId);
  },

  votePoll(tripId: string, userId: string, pollId: string, optionId: string) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const poll = db.polls.find((p) => p.id === pollId && p.tripId === tripId);
    if (!poll) throw new Error('Poll not found.');
    if (poll.isClosed || Date.now() > Date.parse(poll.closesAt)) {
      throw new Error('Poll is closed.');
    }
    poll.votes = poll.votes.filter((v) => v.memberId !== actor.id);
    poll.votes.push({
      id: uuid(),
      pollId,
      optionId,
      memberId: actor.id,
      createdAt: new Date().toISOString(),
    });
    saveDb(db, tripId);
  },

  applyPollWinner(tripId: string, userId: string, pollId: string) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    if (actor.role !== 'admin') throw new Error('Only admin can apply poll result.');
    const poll = db.polls.find((p) => p.id === pollId && p.tripId === tripId);
    if (!poll) throw new Error('Poll not found.');
    if (poll.appliedOptionId) throw new Error('Poll has already been applied.');

    const activeCount = db.members.filter((m) => m.tripId === tripId && m.isActive).length;
    if (poll.votes.length * 2 < activeCount) {
      throw new Error('Quorum not met: at least half of active members must vote.');
    }

    const counts = new Map<string, number>();
    for (const v of poll.votes) counts.set(v.optionId, (counts.get(v.optionId) ?? 0) + 1);
    const maxVotes = Math.max(0, ...counts.values());
    const winners = poll.options.filter((o) => (counts.get(o.id) ?? 0) === maxVotes);
    if (winners.length !== 1) throw new Error('Poll is tied; no single winner.');

    const winner = winners[0];
    if (winner.actionType === 'add_stop' && winner.actionPayload) {
      const afterStopId = String(winner.actionPayload.after_stop_id ?? '');
      const tripStops = db.stops
        .filter((s) => s.tripId === tripId)
        .sort((a, b) => a.orderKey - b.orderKey);
      const afterStop = tripStops.find((s) => s.id === afterStopId);
      if (!afterStop) {
        throw new Error('Route changed: anchor stop no longer exists. No changes applied.');
      }
      const nextStop = tripStops.find((s) => s.orderKey > afterStop.orderKey);
      const orderKey = nextStop
        ? (afterStop.orderKey + nextStop.orderKey) / 2
        : afterStop.orderKey + 1000;
      const newStopId = uuid();
      const now = new Date().toISOString();

      db.stops.push({
        id: newStopId,
        tripId,
        orderKey,
        place: String(winner.actionPayload.place ?? winner.label),
        arrivalAt: null,
        departureAt: null,
        stayDuration: null,
        notes: (winner.actionPayload.notes as string | null) ?? null,
        lat: null,
        lng: null,
        version: 1,
        updatedAt: now,
      });

      if (nextStop) {
        db.legs = db.legs.filter(
          (l) =>
            !(l.tripId === tripId && l.fromStopId === afterStop.id && l.toStopId === nextStop.id),
        );
        db.legs.push(
          {
            id: uuid(),
            tripId,
            fromStopId: afterStop.id,
            toStopId: newStopId,
            travelMode: 'car',
            notes: null,
            version: 1,
            updatedAt: now,
          },
          {
            id: uuid(),
            tripId,
            fromStopId: newStopId,
            toStopId: nextStop.id,
            travelMode: 'car',
            notes: null,
            version: 1,
            updatedAt: now,
          },
        );
      } else {
        db.legs.push({
          id: uuid(),
          tripId,
          fromStopId: afterStop.id,
          toStopId: newStopId,
          travelMode: 'car',
          notes: null,
          version: 1,
          updatedAt: now,
        });
      }
    } else if (winner.actionType === 'set_leg_mode' && winner.actionPayload) {
      const legId = String(winner.actionPayload.leg_id ?? '');
      const leg = db.legs.find((l) => l.id === legId && l.tripId === tripId);
      if (!leg) {
        throw new Error('Route changed: target travel leg no longer exists. No changes applied.');
      }
      leg.travelMode = String(winner.actionPayload.travel_mode) as TravelMode;
      leg.version += 1;
      leg.updatedAt = new Date().toISOString();
    }

    poll.isClosed = true;
    poll.appliedOptionId = winner.id;
    poll.appliedAt = new Date().toISOString();
    addAudit(db, tripId, actor.id, 'poll_winner_applied', 'poll', poll.id, null, {
      label: winner.label,
    });
    saveDb(db, tripId);
  },

  createRallyPin(
    tripId: string,
    userId: string,
    input: { place: string; meetAt: string; notes?: string | null; lat?: number | null; lng?: number | null },
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    db.rallyPins.push({
      id: uuid(),
      tripId,
      createdByMemberId: actor.id,
      place: input.place.trim(),
      meetAt: input.meetAt,
      notes: input.notes ?? null,
      lat: input.lat ?? null,
      lng: input.lng ?? null,
      createdAt: new Date().toISOString(),
      responses: [],
    });
    saveDb(db, tripId);
  },

  respondRallyPin(
    tripId: string,
    userId: string,
    rallyPinId: string,
    status: 'on_my_way' | 'here',
  ) {
    const db = loadDb();
    const actor = requireMember(db, tripId, userId);
    const pin = db.rallyPins.find((r) => r.id === rallyPinId && r.tripId === tripId);
    if (!pin) throw new Error('Rally pin not found.');
    pin.responses = pin.responses.filter((r) => r.memberId !== actor.id);
    pin.responses.push({
      id: uuid(),
      rallyPinId,
      memberId: actor.id,
      status,
      updatedAt: new Date().toISOString(),
    });
    saveDb(db, tripId);
  },

  shareLiveLocation(
    tripId: string,
    userId: string,
    lat: number,
    lng: number,
    accuracyMeters: number | null,
  ) {
    const db = loadDb();
    const actor = requireActiveMember(db, tripId, userId);
    const trip = db.trips.find((t) => t.id === tripId);
    if (trip?.status !== 'active') throw new Error('Trip is closed.');
    db.liveLocations = db.liveLocations.filter((l) => l.memberId !== actor.id);
    db.liveLocations.push({
      memberId: actor.id,
      tripId,
      lat,
      lng,
      accuracyMeters,
      updatedAt: new Date().toISOString(),
    });
    saveDb(db, tripId);
  },

  stopLiveLocation(tripId: string, userId: string) {
    const db = loadDb();
    const actor = requireMember(db, tripId, userId);
    db.liveLocations = db.liveLocations.filter((l) => l.memberId !== actor.id);
    saveDb(db, tripId);
  },
};
