import { describe, expect, it } from 'vitest';
import {
  analyzeExpenseChangeImpact,
  calculateMemberLedgers,
  checkMemberEligibility,
  computeLeaveResplitPreview,
  computeMinimumSettlement,
  evaluateChangeRequestStatus,
  formatMinor,
  parseMoneyInputToMinor,
  splitEqually,
  validateExactSplit,
} from './money';
import type { Expense, Member, Payment } from '../types/domain';

describe('Money parsing & formatting', () => {
  it('parses decimal inputs into exact minor units without float error', () => {
    expect(parseMoneyInputToMinor('19.99', 'INR')).toBe(1999);
    expect(parseMoneyInputToMinor('9,000', 'INR')).toBe(900000);
    expect(parseMoneyInputToMinor('33.3', 'INR')).toBe(3330);
    expect(parseMoneyInputToMinor('100.123', 'INR')).toBeNull();
    expect(parseMoneyInputToMinor('500', 'JPY')).toBe(500);
  });

  it('formats minor units properly', () => {
    expect(formatMinor(490000, 'INR', { showSign: true, compactWhole: true })).toBe(
      '+₹4,900',
    );
    expect(formatMinor(-170050, 'INR')).toBe('-₹1,700.50');
  });
});

describe('Equal split & rounding', () => {
  it('splits ₹100 among three to 33.34, 33.33, 33.33 totaling exactly 10000 paise', () => {
    const shares = splitEqually(10000, ['a', 'b', 'c'], 0);
    expect(shares.map((s) => s.amountMinor)).toEqual([3334, 3333, 3333]);
    expect(shares.reduce((acc, s) => acc + s.amountMinor, 0)).toBe(10000);
  });

  it('rotates remainder starting position', () => {
    const shares = splitEqually(10000, ['a', 'b', 'c'], 1);
    expect(shares.map((s) => s.amountMinor)).toEqual([3333, 3334, 3333]);
  });

  it('validates exact splits strictly', () => {
    expect(
      validateExactSplit(5000, [
        { memberId: 'a', amountMinor: 3000 },
        { memberId: 'b', amountMinor: 2000 },
      ]).valid,
    ).toBe(true);

    expect(
      validateExactSplit(5000, [
        { memberId: 'a', amountMinor: 3000 },
        { memberId: 'b', amountMinor: 1999 },
      ]).valid,
    ).toBe(false);
  });
});

describe('Eligibility for late joiners & early leavers', () => {
  it('includes members who joined before start date for advance bookings', () => {
    const member: Pick<Member, 'eligibleFrom' | 'leftAt'> = {
      eligibleFrom: null,
      leftAt: null,
    };
    expect(checkMemberEligibility(member, '2026-11-01T10:00:00Z')).toEqual({
      eligible: true,
      reason: 'ok',
    });
  });

  it('excludes late joiners before their join time and early leavers after exit time', () => {
    const neha: Pick<Member, 'eligibleFrom' | 'leftAt'> = {
      eligibleFrom: '2026-12-10T12:00:00Z',
      leftAt: null,
    };
    expect(checkMemberEligibility(neha, '2026-12-09T20:00:00Z')).toEqual({
      eligible: false,
      reason: 'late_joiner',
    });
    expect(checkMemberEligibility(neha, '2026-12-10T12:00:00Z')).toEqual({
      eligible: true,
      reason: 'ok',
    });

    const karan: Pick<Member, 'eligibleFrom' | 'leftAt'> = {
      eligibleFrom: null,
      leftAt: '2026-12-11T18:00:00Z',
    };
    expect(checkMemberEligibility(karan, '2026-12-11T18:00:00Z')).toEqual({
      eligible: true,
      reason: 'ok',
    });
    expect(checkMemberEligibility(karan, '2026-12-11T18:01:00Z')).toEqual({
      eligible: false,
      reason: 'left_early',
    });
  });
});

describe('Reference scenario (skill.md & PRD)', () => {
  it('computes exact balances and transfers for Aman, Riya, Karan, and late-joiner Neha', () => {
    const members: Array<Pick<Member, 'id'>> = [
      { id: 'aman' },
      { id: 'riya' },
      { id: 'karan' },
      { id: 'neha' },
    ];

    const hotelShares = splitEqually(900000, ['aman', 'riya', 'karan']);
    const dinnerShares = splitEqually(240000, ['aman', 'riya', 'karan']);
    const scooterShares = splitEqually(120000, ['aman', 'riya', 'karan', 'neha']);

    const expenses: Array<
      Pick<Expense, 'status' | 'payerId' | 'amountMinor' | 'shares'>
    > = [
      {
        status: 'active',
        payerId: 'aman',
        amountMinor: 900000,
        shares: hotelShares.map((s, i) => ({
          id: `h${i}`,
          expenseId: 'hotel',
          memberId: s.memberId,
          amountMinor: s.amountMinor,
          adminOverride: false,
        })),
      },
      {
        status: 'active',
        payerId: 'riya',
        amountMinor: 240000,
        shares: dinnerShares.map((s, i) => ({
          id: `d${i}`,
          expenseId: 'dinner',
          memberId: s.memberId,
          amountMinor: s.amountMinor,
          adminOverride: false,
        })),
      },
      {
        status: 'active',
        payerId: 'karan',
        amountMinor: 120000,
        shares: scooterShares.map((s, i) => ({
          id: `s${i}`,
          expenseId: 'scooter',
          memberId: s.memberId,
          amountMinor: s.amountMinor,
          adminOverride: false,
        })),
      },
    ];

    const ledgers = calculateMemberLedgers(members, expenses, []);
    const byId = Object.fromEntries(ledgers.map((l) => [l.memberId, l]));

    expect(byId.aman.balanceMinor).toBe(490000); // +4,900
    expect(byId.riya.balanceMinor).toBe(-170000); // -1,700
    expect(byId.karan.balanceMinor).toBe(-290000); // -2,900
    expect(byId.neha.balanceMinor).toBe(-30000); // -300

    const sum = ledgers.reduce((acc, l) => acc + l.balanceMinor, 0);
    expect(sum).toBe(0);

    const transfers = computeMinimumSettlement(
      ledgers.map((l) => ({ memberId: l.memberId, balanceMinor: l.balanceMinor })),
    );
    expect(transfers).toHaveLength(3);
    expect(transfers).toEqual(
      expect.arrayContaining([
        { fromMemberId: 'karan', toMemberId: 'aman', amountMinor: 290000 },
        { fromMemberId: 'riya', toMemberId: 'aman', amountMinor: 170000 },
        { fromMemberId: 'neha', toMemberId: 'aman', amountMinor: 30000 },
      ]),
    );
  });

  it('counts only confirmed payments toward balances', () => {
    const members = [{ id: 'aman' }, { id: 'riya' }];
    const expenses = [
      {
        status: 'active' as const,
        payerId: 'aman',
        amountMinor: 2000,
        shares: [
          { id: '1', expenseId: 'e1', memberId: 'aman', amountMinor: 1000, adminOverride: false },
          { id: '2', expenseId: 'e1', memberId: 'riya', amountMinor: 1000, adminOverride: false },
        ],
      },
    ];
    const payments: Array<
      Pick<Payment, 'status' | 'fromMemberId' | 'toMemberId' | 'amountMinor'>
    > = [
      { status: 'pending', fromMemberId: 'riya', toMemberId: 'aman', amountMinor: 1000 },
      { status: 'rejected', fromMemberId: 'riya', toMemberId: 'aman', amountMinor: 1000 },
    ];
    const ledgersBefore = calculateMemberLedgers(members, expenses, payments);
    expect(ledgersBefore.find((l) => l.memberId === 'aman')?.balanceMinor).toBe(1000);

    const ledgersAfter = calculateMemberLedgers(members, expenses, [
      { status: 'confirmed', fromMemberId: 'riya', toMemberId: 'aman', amountMinor: 1000 },
    ]);
    expect(ledgersAfter.find((l) => l.memberId === 'aman')?.balanceMinor).toBe(0);
    expect(ledgersAfter.find((l) => l.memberId === 'riya')?.balanceMinor).toBe(0);
  });
});

describe('Settlement edge cases', () => {
  it('cancels circular debts A->B->C->A of equal value to zero transfers', () => {
    const members = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
    const expenses = [
      {
        status: 'active' as const,
        payerId: 'A',
        amountMinor: 1000,
        shares: [{ id: '1', expenseId: 'e1', memberId: 'B', amountMinor: 1000, adminOverride: false }],
      },
      {
        status: 'active' as const,
        payerId: 'B',
        amountMinor: 1000,
        shares: [{ id: '2', expenseId: 'e2', memberId: 'C', amountMinor: 1000, adminOverride: false }],
      },
      {
        status: 'active' as const,
        payerId: 'C',
        amountMinor: 1000,
        shares: [{ id: '3', expenseId: 'e3', memberId: 'A', amountMinor: 1000, adminOverride: false }],
      },
    ];
    const ledgers = calculateMemberLedgers(members, expenses, []);
    const transfers = computeMinimumSettlement(
      ledgers.map((l) => ({ memberId: l.memberId, balanceMinor: l.balanceMinor })),
    );
    expect(transfers).toEqual([]);
  });

  it('finds optimal subgroup partition yielding fewer transfers than greedy alone', () => {
    // Subgroup 1: (+10, -10) and Subgroup 2: (+7, -4, -3)
    // Greedy alone could match +10 with -4, -3, -3? No, +10 with -10.
    // Consider: (+10, -6, -4) and (+9, -9) -> greedy could pick +10 and -9 first if we didn't partition!
    // Optimal partition: 2 groups => 5 - 2 = 3 transfers. Greedy without partition: +10->-9 (1), +10? wait +9->-6 (3), +9->-4? No: +10->-9, +9->-6, +9->-3, +1->-4 => 4 transfers!
    const balances = [
      { memberId: 'c1', balanceMinor: 1000 },
      { memberId: 'c2', balanceMinor: 900 },
      { memberId: 'd1', balanceMinor: -900 },
      { memberId: 'd2', balanceMinor: -600 },
      { memberId: 'd3', balanceMinor: -400 },
    ];
    const transfers = computeMinimumSettlement(balances);
    expect(transfers).toHaveLength(3);
  });
});

describe('Leave early re-split preview', () => {
  it('re-splits later equal and exact expenses and moves solo expenses to payer', () => {
    const baseExpense = {
      tripId: 't1',
      clientId: 'c1',
      category: 'food' as const,
      isFixedCost: false,
      notes: null,
      receiptPath: null,
      status: 'active' as const,
      needsReview: false,
      version: 1,
      createdByMemberId: 'aman',
      createdAt: '2026-12-07T00:00:00Z',
      updatedAt: '2026-12-07T00:00:00Z',
    };
    const expenses: Expense[] = [
      {
        ...baseExpense,
        id: 'e_before',
        title: 'Lunch before exit',
        amountMinor: 3000,
        occurredAt: '2026-12-08T12:00:00Z',
        payerId: 'aman',
        splitType: 'equal',
        shares: [
          { id: '1', expenseId: 'e_before', memberId: 'aman', amountMinor: 1500, adminOverride: false },
          { id: '2', expenseId: 'e_before', memberId: 'karan', amountMinor: 1500, adminOverride: false },
        ],
      },
      {
        ...baseExpense,
        id: 'e_after_exact',
        title: 'Exact dinner after exit',
        amountMinor: 3000,
        occurredAt: '2026-12-08T20:00:00Z',
        payerId: 'aman',
        splitType: 'exact',
        shares: [
          { id: '3', expenseId: 'e_after_exact', memberId: 'aman', amountMinor: 1000, adminOverride: false },
          { id: '4', expenseId: 'e_after_exact', memberId: 'riya', amountMinor: 1000, adminOverride: false },
          { id: '5', expenseId: 'e_after_exact', memberId: 'karan', amountMinor: 1000, adminOverride: false },
        ],
      },
      {
        ...baseExpense,
        id: 'e_after_solo',
        title: 'Karan solo ticket after exit',
        amountMinor: 5000,
        occurredAt: '2026-12-09T09:00:00Z',
        payerId: 'aman',
        splitType: 'equal',
        shares: [
          { id: '6', expenseId: 'e_after_solo', memberId: 'karan', amountMinor: 5000, adminOverride: false },
        ],
      },
    ];

    const preview = computeLeaveResplitPreview(
      expenses,
      'karan',
      '2026-12-08T15:00:00Z',
    );
    expect(preview).toHaveLength(2);
    expect(preview[0].expenseId).toBe('e_after_exact');
    expect(preview[0].needsReview).toBe(true);
    expect(preview[0].newShares).toEqual([
      { memberId: 'aman', amountMinor: 1500 },
      { memberId: 'riya', amountMinor: 1500 },
    ]);
    expect(preview[1].expenseId).toBe('e_after_solo');
    expect(preview[1].movedToPayer).toBe(true);
    expect(preview[1].newShares).toEqual([{ memberId: 'aman', amountMinor: 5000 }]);
  });
});

describe('Expense protection rules', () => {
  it('identifies worse-off members and evaluates approvals including 24h majority', () => {
    const impact = analyzeExpenseChangeImpact({
      actorMemberId: 'riya',
      oldState: {
        status: 'active',
        payerId: 'aman',
        amountMinor: 9000,
        shares: [
          { memberId: 'aman', amountMinor: 3000 },
          { memberId: 'riya', amountMinor: 3000 },
          { memberId: 'karan', amountMinor: 3000 },
        ],
      },
      newState: {
        status: 'void',
        payerId: 'aman',
        amountMinor: 9000,
        shares: [
          { memberId: 'aman', amountMinor: 3000 },
          { memberId: 'riya', amountMinor: 3000 },
          { memberId: 'karan', amountMinor: 3000 },
        ],
      },
    });

    expect(impact.requiresApproval).toBe(true);
    expect(impact.worseOffMemberIds).toEqual(['aman']);

    // Riya alone approving is not enough
    expect(
      evaluateChangeRequestStatus({
        requestedByMemberId: 'riya',
        affectedMemberIds: impact.affectedMemberIds,
        worseOffMemberIds: impact.worseOffMemberIds,
        approvals: [{ memberId: 'riya', decision: 'approve' }],
        createdAtIso: '2026-12-07T00:00:00Z',
        nowIso: '2026-12-07T01:00:00Z',
      }),
    ).toBe('pending');

    // Aman rejecting closes the request
    expect(
      evaluateChangeRequestStatus({
        requestedByMemberId: 'riya',
        affectedMemberIds: impact.affectedMemberIds,
        worseOffMemberIds: impact.worseOffMemberIds,
        approvals: [{ memberId: 'aman', decision: 'reject' }],
        createdAtIso: '2026-12-07T00:00:00Z',
        nowIso: '2026-12-07T01:00:00Z',
      }),
    ).toBe('rejected');

    // After 24h silent by Aman, majority of affected (Riya + Karan = 2 of 3) passes
    expect(
      evaluateChangeRequestStatus({
        requestedByMemberId: 'riya',
        affectedMemberIds: impact.affectedMemberIds,
        worseOffMemberIds: impact.worseOffMemberIds,
        approvals: [
          { memberId: 'riya', decision: 'approve' },
          { memberId: 'karan', decision: 'approve' },
        ],
        createdAtIso: '2026-12-07T00:00:00Z',
        nowIso: '2026-12-08T01:00:00Z',
      }),
    ).toBe('approved');
  });

  it('allows direct change when only creator is affected', () => {
    const impact = analyzeExpenseChangeImpact({
      actorMemberId: 'aman',
      oldState: {
        status: 'active',
        payerId: 'aman',
        amountMinor: 500,
        shares: [{ memberId: 'aman', amountMinor: 500 }],
      },
      newState: {
        status: 'active',
        payerId: 'aman',
        amountMinor: 800,
        shares: [{ memberId: 'aman', amountMinor: 800 }],
      },
    });
    expect(impact.requiresApproval).toBe(false);
  });
});
