export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'JPY' | 'THB' | 'AED' | 'SGD';

export type MemberRole = 'admin' | 'member';

export type TripStatus = 'active' | 'closed';

export type TravelMode =
  | 'car'
  | 'bus'
  | 'train'
  | 'flight'
  | 'bike'
  | 'walking';

export type ExpenseCategory =
  | 'stay'
  | 'food'
  | 'transport'
  | 'activities'
  | 'shopping'
  | 'other';

export type SplitType = 'equal' | 'exact';

export type ExpenseStatus = 'active' | 'void';

export type PaymentMethod = 'upi' | 'cash' | 'bank_transfer';

export type PaymentStatus = 'pending' | 'confirmed' | 'rejected';

export type ChangeRequestType = 'edit' | 'void' | 'restore';

export type ChangeRequestStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export interface Trip {
  id: string;
  name: string;
  origin: string;
  destination: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  currency: CurrencyCode;
  timezone: string;
  joinCode: string;
  status: TripStatus;
  budgetMinor: number | null;
  isDemo: boolean;
  createdBy: string;
  createdAt: string;
  closedAt: string | null;
}

export interface Member {
  id: string;
  tripId: string;
  userId: string;
  displayName: string;
  role: MemberRole;
  upiId: string | null;
  joinedAt: string; // ISO timestamp
  eligibleFrom: string | null; // null => eligible from beginning (including advance bookings)
  leftAt: string | null; // null => active
  isActive: boolean;
}

export interface Stop {
  id: string;
  tripId: string;
  orderKey: number;
  place: string;
  arrivalAt: string | null;
  departureAt: string | null;
  stayDuration: string | null;
  notes: string | null;
  lat: number | null;
  lng: number | null;
  version: number;
  updatedAt: string;
}

export interface Leg {
  id: string;
  tripId: string;
  fromStopId: string;
  toStopId: string;
  travelMode: TravelMode;
  notes: string | null;
  version: number;
  updatedAt: string;
}

export interface ExpenseShare {
  id: string;
  expenseId: string;
  memberId: string;
  amountMinor: number;
  adminOverride: boolean;
}

export interface Expense {
  id: string;
  tripId: string;
  clientId: string;
  title: string;
  amountMinor: number;
  category: ExpenseCategory;
  occurredAt: string; // ISO timestamp
  payerId: string;
  splitType: SplitType;
  isFixedCost: boolean;
  notes: string | null;
  receiptPath: string | null;
  status: ExpenseStatus;
  needsReview: boolean;
  version: number;
  createdByMemberId: string;
  createdAt: string;
  updatedAt: string;
  shares: ExpenseShare[];
}

export interface ChangeRequestApproval {
  id: string;
  requestId: string;
  memberId: string;
  decision: 'approve' | 'reject';
  createdAt: string;
}

export interface ExpenseChangeRequest {
  id: string;
  tripId: string;
  expenseId: string;
  requestedByMemberId: string;
  requestType: ChangeRequestType;
  reason: string | null;
  proposedPayload: {
    title?: string;
    amountMinor: number;
    category?: ExpenseCategory;
    occurredAt: string;
    payerId: string;
    splitType: SplitType;
    notes?: string | null;
    shares: Array<{ memberId: string; amountMinor: number; adminOverride?: boolean }>;
  };
  affectedMemberIds: string[];
  worseOffMemberIds: string[];
  status: ChangeRequestStatus;
  createdAt: string;
  resolvedAt: string | null;
  approvals: ChangeRequestApproval[];
}

export interface Payment {
  id: string;
  tripId: string;
  clientId: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  method: PaymentMethod;
  referenceNumber: string | null;
  notes: string | null;
  status: PaymentStatus;
  createdByMemberId: string;
  confirmedByMemberId: string | null;
  createdAt: string;
  confirmedAt: string | null;
}

export interface ExpenseComment {
  id: string;
  tripId: string;
  expenseId: string;
  memberId: string;
  body: string;
  isFlagged: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  tripId: string;
  actorMemberId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  createdAt: string;
}

export interface VaultAttachment {
  id: string;
  tripId: string;
  stopId: string | null;
  legId: string | null;
  title: string;
  kind: 'file' | 'text';
  textContent: string | null;
  storagePath: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  uploadedByMemberId: string;
  allowedMemberIds: string[] | null; // null => everyone travelling that part
  createdAt: string;
}

export interface PollOption {
  id: string;
  pollId: string;
  label: string;
  actionType: 'none' | 'add_stop' | 'set_leg_mode';
  actionPayload: Record<string, unknown> | null;
  sortOrder: number;
}

export interface PollVote {
  id: string;
  pollId: string;
  optionId: string;
  memberId: string;
  createdAt: string;
}

export interface Poll {
  id: string;
  tripId: string;
  question: string;
  createdByMemberId: string;
  closesAt: string;
  isClosed: boolean;
  appliedOptionId: string | null;
  appliedAt: string | null;
  createdAt: string;
  options: PollOption[];
  votes: PollVote[];
}

export interface RallyResponse {
  id: string;
  rallyPinId: string;
  memberId: string;
  status: 'on_my_way' | 'here';
  updatedAt: string;
}

export interface RallyPin {
  id: string;
  tripId: string;
  createdByMemberId: string;
  place: string;
  meetAt: string;
  notes: string | null;
  lat: number | null;
  lng: number | null;
  createdAt: string;
  responses: RallyResponse[];
}

export interface LiveLocation {
  memberId: string;
  tripId: string;
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  updatedAt: string;
}
