import type {
  CurrencyCode,
  Expense,
  ExpenseShare,
  Member,
  Payment,
  SplitType,
} from '../types/domain';

/**
 * Minor unit configuration per currency.
 * Most currencies use 100 minor units (paise/cents), JPY uses 1.
 */
export const CURRENCY_META: Record<
  CurrencyCode,
  { symbol: string; decimals: number; minorFactor: number; locale: string }
> = {
  INR: { symbol: '₹', decimals: 2, minorFactor: 100, locale: 'en-IN' },
  USD: { symbol: '$', decimals: 2, minorFactor: 100, locale: 'en-US' },
  EUR: { symbol: '€', decimals: 2, minorFactor: 100, locale: 'en-IE' },
  GBP: { symbol: '£', decimals: 2, minorFactor: 100, locale: 'en-GB' },
  JPY: { symbol: '¥', decimals: 0, minorFactor: 1, locale: 'ja-JP' },
  THB: { symbol: '฿', decimals: 2, minorFactor: 100, locale: 'th-TH' },
  AED: { symbol: 'AED ', decimals: 2, minorFactor: 100, locale: 'en-AE' },
  SGD: { symbol: 'S$', decimals: 2, minorFactor: 100, locale: 'en-SG' },
};

/**
 * Parses a decimal string input (e.g. "123.45") into exact integer minor units
 * without floating-point rounding bugs.
 */
export function parseMoneyInputToMinor(
  input: string,
  currency: CurrencyCode = 'INR',
): number | null {
  const cleaned = input.trim().replace(/,/g, '');
  if (!cleaned) return null;
  const meta = CURRENCY_META[currency];
  const regex =
    meta.decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${meta.decimals}})?$`);
  if (!regex.test(cleaned)) return null;

  if (meta.decimals === 0) {
    const val = Number.parseInt(cleaned, 10);
    return Number.isSafeInteger(val) ? val : null;
  }

  const [wholePart, fracPart = ''] = cleaned.split('.');
  const paddedFrac = fracPart.padEnd(meta.decimals, '0');
  const minor =
    Number.parseInt(wholePart, 10) * meta.minorFactor + Number.parseInt(paddedFrac, 10);
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * Formats integer minor units for display.
 */
export function formatMinor(
  minor: number,
  currency: CurrencyCode = 'INR',
  options?: { showSign?: boolean; compactWhole?: boolean },
): string {
  const meta = CURRENCY_META[currency];
  const sign = minor < 0 ? '-' : options?.showSign && minor > 0 ? '+' : '';
  const abs = Math.abs(Math.round(minor));

  if (meta.decimals === 0) {
    return `${sign}${meta.symbol}${abs.toLocaleString(meta.locale)}`;
  }

  const whole = Math.floor(abs / meta.minorFactor);
  const frac = abs % meta.minorFactor;
  if (options?.compactWhole && frac === 0) {
    return `${sign}${meta.symbol}${whole.toLocaleString(meta.locale)}`;
  }
  const fracStr = String(frac).padStart(meta.decimals, '0');
  return `${sign}${meta.symbol}${whole.toLocaleString(meta.locale)}.${fracStr}`;
}

/**
 * Formats integer minor units as a plain decimal string (e.g. "1234.50") for UPI QR / forms.
 */
export function minorToDecimalString(
  minor: number,
  currency: CurrencyCode = 'INR',
): string {
  const meta = CURRENCY_META[currency];
  const abs = Math.abs(Math.round(minor));
  if (meta.decimals === 0) return String(abs);
  const whole = Math.floor(abs / meta.minorFactor);
  const frac = String(abs % meta.minorFactor).padStart(meta.decimals, '0');
  return `${whole}.${frac}`;
}

export interface EligibilityResult {
  eligible: boolean;
  reason: 'ok' | 'late_joiner' | 'left_early';
}

/**
 * Determines whether a member is eligible for an expense at `occurredAt`.
 * - Joins before trip start => eligibleFrom is null (eligible from the beginning, including advance bookings).
 * - Joins later => eligible from joinedAt (`occurredAt >= eligibleFrom`).
 * - Leaves => eligible up to exit time (`occurredAt <= leftAt`).
 */
export function checkMemberEligibility(
  member: Pick<Member, 'eligibleFrom' | 'leftAt'>,
  occurredAtIso: string,
): EligibilityResult {
  const expMs = Date.parse(occurredAtIso);
  if (member.eligibleFrom) {
    const fromMs = Date.parse(member.eligibleFrom);
    if (expMs < fromMs) {
      return { eligible: false, reason: 'late_joiner' };
    }
  }
  if (member.leftAt) {
    const leftMs = Date.parse(member.leftAt);
    if (expMs > leftMs) {
      return { eligible: false, reason: 'left_early' };
    }
  }
  return { eligible: true, reason: 'ok' };
}

/**
 * Computes a deterministic non-negative rotation offset from an ID string.
 */
export function rotationFromKey(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export interface SplitAllocation {
  memberId: string;
  amountMinor: number;
}

/**
 * Splits `totalMinor` equally among `memberIds` using whole minor units.
 * Leftover minor units are distributed one each starting at `rotationOffset % n`.
 */
export function splitEqually(
  totalMinor: number,
  memberIds: string[],
  rotationOffset = 0,
): SplitAllocation[] {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) {
    throw new Error('Total must be a non-negative integer in minor units.');
  }
  if (memberIds.length === 0) {
    throw new Error('At least one member is required for a split.');
  }
  const uniqueIds = Array.from(new Set(memberIds));
  if (uniqueIds.length !== memberIds.length) {
    throw new Error('Duplicate member IDs in split.');
  }

  const n = uniqueIds.length;
  const base = Math.floor(totalMinor / n);
  const remainder = totalMinor % n;
  const start = ((rotationOffset % n) + n) % n;

  const amounts = new Array<number>(n).fill(base);
  for (let i = 0; i < remainder; i += 1) {
    const idx = (start + i) % n;
    amounts[idx] += 1;
  }

  return uniqueIds.map((memberId, idx) => ({
    memberId,
    amountMinor: amounts[idx],
  }));
}

/**
 * Validates an exact split: all shares are non-negative integers and sum strictly to totalMinor.
 */
export function validateExactSplit(
  totalMinor: number,
  shares: SplitAllocation[],
): { valid: boolean; sumMinor: number; diffMinor: number; error?: string } {
  if (!Number.isInteger(totalMinor) || totalMinor <= 0) {
    return {
      valid: false,
      sumMinor: 0,
      diffMinor: totalMinor,
      error: 'Expense total must be greater than zero.',
    };
  }
  if (shares.length === 0) {
    return {
      valid: false,
      sumMinor: 0,
      diffMinor: totalMinor,
      error: 'Select at least one person to split with.',
    };
  }
  const seen = new Set<string>();
  let sum = 0;
  for (const s of shares) {
    if (seen.has(s.memberId)) {
      return {
        valid: false,
        sumMinor: sum,
        diffMinor: totalMinor - sum,
        error: 'Duplicate member in split.',
      };
    }
    seen.add(s.memberId);
    if (!Number.isInteger(s.amountMinor) || s.amountMinor < 0) {
      return {
        valid: false,
        sumMinor: sum,
        diffMinor: totalMinor - sum,
        error: 'Shares must be non-negative whole minor units.',
      };
    }
    sum += s.amountMinor;
  }

  if (sum !== totalMinor) {
    return {
      valid: false,
      sumMinor: sum,
      diffMinor: totalMinor - sum,
      error: `Shares sum to ${sum} instead of ${totalMinor}.`,
    };
  }

  return { valid: true, sumMinor: sum, diffMinor: 0 };
}

export interface ResplitPreviewItem {
  expenseId: string;
  title: string;
  occurredAt: string;
  amountMinor: number;
  splitType: SplitType;
  oldShares: SplitAllocation[];
  newShares: SplitAllocation[];
  needsReview: boolean;
  movedToPayer: boolean;
}

/**
 * Computes the re-split preview when `leavingMemberId` leaves at `leftAtIso`.
 * - Affects active expenses strictly after `leftAtIso` where the member currently has a share.
 * - Equal splits: re-split equally among remaining members.
 * - Exact splits: leaving member's share is divided equally among remaining members and flagged for review.
 * - If nobody else is on the expense, it moves to the payer and is flagged for review.
 */
export function computeLeaveResplitPreview(
  expenses: Expense[],
  leavingMemberId: string,
  leftAtIso: string,
): ResplitPreviewItem[] {
  const leftMs = Date.parse(leftAtIso);
  const results: ResplitPreviewItem[] = [];

  for (const exp of expenses) {
    if (exp.status !== 'active') continue;
    if (Date.parse(exp.occurredAt) <= leftMs) continue;

    const leaverShare = exp.shares.find((s) => s.memberId === leavingMemberId);
    if (!leaverShare) continue;

    const remaining = exp.shares.filter((s) => s.memberId !== leavingMemberId);
    const oldShares = exp.shares.map((s) => ({
      memberId: s.memberId,
      amountMinor: s.amountMinor,
    }));

    if (remaining.length === 0) {
      results.push({
        expenseId: exp.id,
        title: exp.title,
        occurredAt: exp.occurredAt,
        amountMinor: exp.amountMinor,
        splitType: exp.splitType,
        oldShares,
        newShares: [{ memberId: exp.payerId, amountMinor: exp.amountMinor }],
        needsReview: true,
        movedToPayer: true,
      });
      continue;
    }

    if (exp.splitType === 'equal') {
      const newShares = splitEqually(
        exp.amountMinor,
        remaining.map((r) => r.memberId),
        rotationFromKey(exp.clientId || exp.id),
      );
      results.push({
        expenseId: exp.id,
        title: exp.title,
        occurredAt: exp.occurredAt,
        amountMinor: exp.amountMinor,
        splitType: exp.splitType,
        oldShares,
        newShares,
        needsReview: false,
        movedToPayer: false,
      });
    } else {
      // Exact split: divide leaver's share equally among remaining members and flag for review
      const extraShares = splitEqually(
        leaverShare.amountMinor,
        remaining.map((r) => r.memberId),
        rotationFromKey(exp.clientId || exp.id),
      );
      const extraMap = new Map(extraShares.map((e) => [e.memberId, e.amountMinor]));
      const newShares = remaining.map((r) => ({
        memberId: r.memberId,
        amountMinor: r.amountMinor + (extraMap.get(r.memberId) ?? 0),
      }));
      results.push({
        expenseId: exp.id,
        title: exp.title,
        occurredAt: exp.occurredAt,
        amountMinor: exp.amountMinor,
        splitType: exp.splitType,
        oldShares,
        newShares,
        needsReview: true,
        movedToPayer: false,
      });
    }
  }

  return results;
}

export interface MemberLedger {
  memberId: string;
  paidMinor: number;
  consumedMinor: number;
  paymentsSentMinor: number;
  paymentsReceivedMinor: number;
  /** balance = paid - consumed + paymentsSent - paymentsReceived. Positive => owed money. */
  balanceMinor: number;
}

/**
 * Calculates live ledger balances for all members.
 * Only active expenses and confirmed payments count.
 * All balances always sum to 0.
 */
export function calculateMemberLedgers(
  members: Array<Pick<Member, 'id'>>,
  expenses: Array<Pick<Expense, 'status' | 'payerId' | 'amountMinor' | 'shares'>>,
  payments: Array<Pick<Payment, 'status' | 'fromMemberId' | 'toMemberId' | 'amountMinor'>>,
): MemberLedger[] {
  const map = new Map<string, MemberLedger>();
  for (const m of members) {
    map.set(m.id, {
      memberId: m.id,
      paidMinor: 0,
      consumedMinor: 0,
      paymentsSentMinor: 0,
      paymentsReceivedMinor: 0,
      balanceMinor: 0,
    });
  }

  const ensure = (id: string): MemberLedger => {
    let row = map.get(id);
    if (!row) {
      row = {
        memberId: id,
        paidMinor: 0,
        consumedMinor: 0,
        paymentsSentMinor: 0,
        paymentsReceivedMinor: 0,
        balanceMinor: 0,
      };
      map.set(id, row);
    }
    return row;
  };

  for (const exp of expenses) {
    if (exp.status !== 'active') continue;
    ensure(exp.payerId).paidMinor += exp.amountMinor;
    for (const share of exp.shares) {
      ensure(share.memberId).consumedMinor += share.amountMinor;
    }
  }

  for (const pay of payments) {
    if (pay.status !== 'confirmed') continue;
    ensure(pay.fromMemberId).paymentsSentMinor += pay.amountMinor;
    ensure(pay.toMemberId).paymentsReceivedMinor += pay.amountMinor;
  }

  const result: MemberLedger[] = [];
  for (const row of map.values()) {
    row.balanceMinor =
      row.paidMinor -
      row.consumedMinor +
      row.paymentsSentMinor -
      row.paymentsReceivedMinor;
    result.push(row);
  }
  return result;
}

export interface SettlementTransfer {
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
}

/**
 * Greedily settles a zero-sum list of balances by matching biggest debtor with biggest creditor.
 */
function settleGroupGreedy(
  entries: Array<{ memberId: string; balanceMinor: number }>,
): SettlementTransfer[] {
  const debtors = entries
    .filter((e) => e.balanceMinor < 0)
    .map((e) => ({ memberId: e.memberId, remaining: -e.balanceMinor }));
  const creditors = entries
    .filter((e) => e.balanceMinor > 0)
    .map((e) => ({ memberId: e.memberId, remaining: e.balanceMinor }));

  const transfers: SettlementTransfer[] = [];

  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort((a, b) => b.remaining - a.remaining);
    creditors.sort((a, b) => b.remaining - a.remaining);

    const debtor = debtors[0];
    const creditor = creditors[0];
    const transferMinor = Math.min(debtor.remaining, creditor.remaining);

    if (transferMinor > 0) {
      transfers.push({
        fromMemberId: debtor.memberId,
        toMemberId: creditor.memberId,
        amountMinor: transferMinor,
      });
    }

    debtor.remaining -= transferMinor;
    creditor.remaining -= transferMinor;

    if (debtor.remaining === 0) debtors.shift();
    if (creditor.remaining === 0) creditors.shift();
  }

  return transfers;
}

/**
 * Computes minimum-transfer settlement:
 * 1. Filters to non-zero balances.
 * 2. For up to 16 unsettled people, finds the maximum partition into zero-sum groups
 *    (which guarantees the global minimum number of transfers = n - maxGroups).
 * 3. Inside each group (and directly for n > 16), matches biggest debtor with biggest creditor.
 */
export function computeMinimumSettlement(
  balances: Array<{ memberId: string; balanceMinor: number }>,
): SettlementTransfer[] {
  const nonZero = balances.filter((b) => b.balanceMinor !== 0);
  const n = nonZero.length;
  if (n === 0) return [];

  const totalCheck = nonZero.reduce((acc, b) => acc + b.balanceMinor, 0);
  if (totalCheck !== 0) {
    throw new Error(`Balances must sum to 0, got ${totalCheck}`);
  }

  if (n > 16) {
    return settleGroupGreedy(nonZero);
  }

  const totalMasks = 1 << n;
  const maskSum = new Int32Array(totalMasks);
  const vals = nonZero.map((b) => b.balanceMinor);

  for (let mask = 1; mask < totalMasks; mask += 1) {
    const lsb = mask & -mask;
    const bitIdx = Math.clz32(lsb) ^ 31;
    maskSum[mask] = maskSum[mask ^ lsb] + vals[bitIdx];
  }

  const dp = new Int8Array(totalMasks);
  const bestSub = new Int32Array(totalMasks);

  for (let mask = 1; mask < totalMasks; mask += 1) {
    if (maskSum[mask] !== 0) continue;
    dp[mask] = 1;
    bestSub[mask] = mask;

    const lsb = mask & -mask;
    // Iterate submasks containing lsb to avoid duplicate symmetric splits
    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if ((sub & lsb) === 0) continue;
      if (maskSum[sub] !== 0) continue;
      const other = mask ^ sub;
      if (dp[sub] > 0 && dp[other] > 0) {
        const candidate = dp[sub] + dp[other];
        if (candidate > dp[mask]) {
          dp[mask] = candidate;
          bestSub[mask] = sub;
        }
      }
    }
  }

  // Reconstruct disjoint zero-sum groups
  const groups: Array<Array<{ memberId: string; balanceMinor: number }>> = [];
  const stack: number[] = [totalMasks - 1];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const sub = bestSub[cur];
    if (sub === cur) {
      const group: Array<{ memberId: string; balanceMinor: number }> = [];
      for (let i = 0; i < n; i += 1) {
        if ((cur & (1 << i)) !== 0) {
          group.push(nonZero[i]);
        }
      }
      groups.push(group);
    } else {
      stack.push(sub, cur ^ sub);
    }
  }

  const transfers: SettlementTransfer[] = [];
  for (const group of groups) {
    transfers.push(...settleGroupGreedy(group));
  }
  return transfers;
}

export interface ChangeImpactAnalysis {
  affectedMemberIds: string[];
  worseOffMemberIds: string[];
  requiresApproval: boolean;
}

/**
 * Analyzes an expense change / void / restore to determine:
 * - affectedMemberIds: union of old & new payers and split members
 * - worseOffMemberIds: anyone whose net balance impact decreases
 * - requiresApproval: false only when the sole affected person is the requester
 */
export function analyzeExpenseChangeImpact(params: {
  actorMemberId: string;
  oldState: {
    status: 'active' | 'void';
    payerId: string;
    amountMinor: number;
    shares: Array<Pick<ExpenseShare, 'memberId' | 'amountMinor'>>;
  } | null;
  newState: {
    status: 'active' | 'void';
    payerId: string;
    amountMinor: number;
    shares: Array<Pick<ExpenseShare, 'memberId' | 'amountMinor'>>;
  } | null;
}): ChangeImpactAnalysis {
  const affected = new Set<string>();
  const oldImpact = new Map<string, number>();
  const newImpact = new Map<string, number>();

  if (params.oldState) {
    affected.add(params.oldState.payerId);
    for (const s of params.oldState.shares) affected.add(s.memberId);
    if (params.oldState.status === 'active') {
      oldImpact.set(
        params.oldState.payerId,
        (oldImpact.get(params.oldState.payerId) ?? 0) + params.oldState.amountMinor,
      );
      for (const s of params.oldState.shares) {
        oldImpact.set(s.memberId, (oldImpact.get(s.memberId) ?? 0) - s.amountMinor);
      }
    }
  }

  if (params.newState) {
    affected.add(params.newState.payerId);
    for (const s of params.newState.shares) affected.add(s.memberId);
    if (params.newState.status === 'active') {
      newImpact.set(
        params.newState.payerId,
        (newImpact.get(params.newState.payerId) ?? 0) + params.newState.amountMinor,
      );
      for (const s of params.newState.shares) {
        newImpact.set(s.memberId, (newImpact.get(s.memberId) ?? 0) - s.amountMinor);
      }
    }
  }

  const affectedMemberIds = Array.from(affected);
  const worseOffMemberIds: string[] = [];

  for (const memberId of affectedMemberIds) {
    const before = oldImpact.get(memberId) ?? 0;
    const after = newImpact.get(memberId) ?? 0;
    if (after < before) {
      worseOffMemberIds.push(memberId);
    }
  }

  const requiresApproval = !(
    affectedMemberIds.length === 1 && affectedMemberIds[0] === params.actorMemberId
  );

  return {
    affectedMemberIds,
    worseOffMemberIds,
    requiresApproval,
  };
}

/**
 * Evaluates whether a pending change request passes, is rejected, or remains pending.
 * Rules:
 * - A rejection from anyone worse off closes the request as 'rejected'.
 * - Normal rule: everyone worse off approves AND at least one person other than requester approves.
 * - 24h silent rule: if >= 24 hours elapsed since createdAt, no worse-off rejection,
 *   majority (> 50%) of affected members approved, AND at least one person other than requester approved.
 */
export function evaluateChangeRequestStatus(params: {
  requestedByMemberId: string;
  affectedMemberIds: string[];
  worseOffMemberIds: string[];
  approvals: Array<{ memberId: string; decision: 'approve' | 'reject' }>;
  createdAtIso: string;
  nowIso?: string;
}): 'pending' | 'approved' | 'rejected' {
  const worseOffSet = new Set(params.worseOffMemberIds);
  const approvedSet = new Set<string>();

  for (const vote of params.approvals) {
    if (vote.decision === 'reject' && worseOffSet.has(vote.memberId)) {
      return 'rejected';
    }
    if (vote.decision === 'approve') {
      approvedSet.add(vote.memberId);
    }
  }

  const hasNonRequesterApproval = Array.from(approvedSet).some(
    (id) => id !== params.requestedByMemberId,
  );
  if (!hasNonRequesterApproval) {
    return 'pending';
  }

  const allWorseOffApproved = params.worseOffMemberIds.every((id) =>
    approvedSet.has(id),
  );
  if (allWorseOffApproved) {
    return 'approved';
  }

  const nowMs = Date.parse(params.nowIso ?? new Date().toISOString());
  const createdMs = Date.parse(params.createdAtIso);
  const hoursElapsed = (nowMs - createdMs) / (1000 * 60 * 60);

  if (hoursElapsed >= 24) {
    const affectedApproveCount = params.affectedMemberIds.filter((id) =>
      approvedSet.has(id),
    ).length;
    if (affectedApproveCount * 2 > params.affectedMemberIds.length) {
      return 'approved';
    }
  }

  return 'pending';
}
