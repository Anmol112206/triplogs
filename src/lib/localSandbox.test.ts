// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { sandboxApi } from './localSandbox';
import { calculateMemberLedgers } from './money';

// Minimal localStorage polyfill for Node test environment
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, v);
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => store.clear(),
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() {
    return store.size;
  },
};

describe('PRD End-to-End Checks (Sandbox API)', () => {
  beforeEach(() => {
    store.clear();
  });

  it('passes Demo Trip reference balances & late-joiner Neha exclusion', () => {
    const { tripId } = sandboxApi.seedDemoTrip('u-aman', 'Aman');
    const bundle = sandboxApi.fetchTripBundle(tripId, 'u-aman');
    const ledgers = calculateMemberLedgers(
      bundle.members,
      bundle.expenses,
      bundle.payments,
    );
    const byName = Object.fromEntries(
      bundle.members.map((m) => [
        m.displayName,
        ledgers.find((l) => l.memberId === m.id)!.balanceMinor,
      ]),
    );
    expect(byName['Aman']).toBe(490000);
    expect(byName['Riya']).toBe(-170000);
    expect(byName['Karan']).toBe(-290000);
    expect(byName['Neha (Day 4)']).toBe(-30000);
  });

  it('rejects stale concurrent stop edits with a conflict error', () => {
    const { tripId } = sandboxApi.createTrip('u-aman', {
      name: 'Concur Trip',
      origin: 'Jaipur',
      destination: 'Udaipur',
      startDate: '2026-12-07',
      endDate: '2026-12-10',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      displayName: 'Aman',
    });
    const b1 = sandboxApi.fetchTripBundle(tripId, 'u-aman');
    const stop = b1.stops[0];

    sandboxApi.saveStop(tripId, 'u-aman', {
      stopId: stop.id,
      place: 'Jaipur Pink City',
      expectedVersion: stop.version,
    });

    expect(() =>
      sandboxApi.saveStop(tripId, 'u-aman', {
        stopId: stop.id,
        place: 'Jaipur Old Town',
        expectedVersion: stop.version,
      }),
    ).toThrow(/Conflict/i);
  });

  it('prevents duplicate expenses on double-tap via clientId idempotency', () => {
    const { tripId } = sandboxApi.createTrip('u-aman', {
      name: 'Idemp Trip',
      origin: 'A',
      destination: 'B',
      startDate: '2026-12-07',
      endDate: '2026-12-10',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      displayName: 'Aman',
    });
    const b = sandboxApi.fetchTripBundle(tripId, 'u-aman');
    const amanId = b.myMemberId;
    const payload = {
      clientId: 'double-tap-123',
      title: 'Coffee',
      amountMinor: 15000,
      category: 'food' as const,
      occurredAt: '2026-12-07T10:00:00Z',
      payerId: amanId,
      splitType: 'equal' as const,
      isFixedCost: false,
      notes: null,
      receiptPath: null,
      shares: [{ memberId: amanId, amountMinor: 15000, adminOverride: false }],
    };

    const id1 = sandboxApi.addExpense(tripId, 'u-aman', payload);
    const id2 = sandboxApi.addExpense(tripId, 'u-aman', payload);
    expect(id1).toBe(id2);
    expect(sandboxApi.fetchTripBundle(tripId, 'u-aman').expenses).toHaveLength(1);
  });

  it('keeps balances unchanged on rejected payment and enforces payee-only confirm', () => {
    const { tripId, joinCode } = sandboxApi.createTrip('u-aman', {
      name: 'Pay Trip',
      origin: 'A',
      destination: 'B',
      startDate: '2026-12-07',
      endDate: '2026-12-10',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      displayName: 'Aman',
    });
    sandboxApi.joinTripByCode('u-riya', joinCode, 'Riya');
    const b = sandboxApi.fetchTripBundle(tripId, 'u-aman');
    const amanId = b.members.find((m) => m.displayName === 'Aman')!.id;
    const riyaId = b.members.find((m) => m.displayName === 'Riya')!.id;

    sandboxApi.addExpense(tripId, 'u-aman', {
      clientId: 'e1',
      title: 'Cab',
      amountMinor: 20000,
      category: 'transport',
      occurredAt: '2026-12-07T10:00:00Z',
      payerId: amanId,
      splitType: 'equal',
      isFixedCost: false,
      notes: null,
      receiptPath: null,
      shares: [
        { memberId: amanId, amountMinor: 10000, adminOverride: false },
        { memberId: riyaId, amountMinor: 10000, adminOverride: false },
      ],
    });

    const payId = sandboxApi.createPayment(tripId, 'u-riya', {
      clientId: 'pay-1',
      fromMemberId: riyaId,
      toMemberId: amanId,
      amountMinor: 10000,
      method: 'upi',
      referenceNumber: 'UTR999',
    });

    // Riya cannot confirm her own payment to Aman
    expect(() =>
      sandboxApi.resolvePayment(tripId, 'u-riya', payId, 'confirmed'),
    ).toThrow(/Only the payee/);

    // Aman rejects it -> balance stays +10000
    sandboxApi.resolvePayment(tripId, 'u-aman', payId, 'rejected');
    const afterReject = sandboxApi.fetchTripBundle(tripId, 'u-aman');
    const ledgers = calculateMemberLedgers(
      afterReject.members,
      afterReject.expenses,
      afterReject.payments,
    );
    expect(ledgers.find((l) => l.memberId === amanId)?.balanceMinor).toBe(10000);
  });

  it('enforces vault access, single-apply poll, mutual live location, and erase on close', () => {
    const { tripId, joinCode } = sandboxApi.createTrip('u-aman', {
      name: 'Coord Trip',
      origin: 'Jaipur',
      destination: 'Udaipur',
      startDate: '2026-12-07',
      endDate: '2026-12-10',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      displayName: 'Aman',
    });
    sandboxApi.joinTripByCode('u-riya', joinCode, 'Riya');
    const b = sandboxApi.fetchTripBundle(tripId, 'u-aman');
    const amanId = b.myMemberId;

    // 1. Vault access restriction (Riya cannot access Aman-only file)
    const raw = JSON.parse(localStorage.getItem('tripsplit-sandbox-db-v1')!);
    raw.attachments.push({
      id: 'att-secret',
      tripId,
      stopId: null,
      legId: null,
      title: 'Private Flight',
      kind: 'file',
      textContent: null,
      storagePath: `${tripId}/secret.pdf`,
      mimeType: 'application/pdf',
      sizeBytes: 100,
      uploadedByMemberId: amanId,
      allowedMemberIds: [amanId],
      createdAt: new Date().toISOString(),
    });
    raw.fileBlobs[`${tripId}/secret.pdf`] = {
      dataUrl: 'data:application/pdf;base64,AA==',
      mimeType: 'application/pdf',
      name: 'secret.pdf',
    };
    localStorage.setItem('tripsplit-sandbox-db-v1', JSON.stringify(raw));

    expect(() =>
      sandboxApi.getVaultFileUrl(tripId, 'u-riya', `${tripId}/secret.pdf`),
    ).toThrow(/Access denied/);

    // 2. Poll winner can only be applied once
    sandboxApi.createPoll(tripId, 'u-aman', {
      question: 'Add Ajmer?',
      closesAt: new Date(Date.now() + 3600_000).toISOString(),
      options: [
        {
          label: 'Add Ajmer',
          actionType: 'add_stop',
          actionPayload: { after_stop_id: b.stops[0].id, place: 'Ajmer' },
        },
        { label: 'No', actionType: 'none', actionPayload: null },
      ],
    });
    const bPoll = sandboxApi.fetchTripBundle(tripId, 'u-aman');
    const poll = bPoll.polls[0];
    sandboxApi.votePoll(tripId, 'u-aman', poll.id, poll.options[0].id);
    sandboxApi.votePoll(tripId, 'u-riya', poll.id, poll.options[0].id);
    sandboxApi.applyPollWinner(tripId, 'u-aman', poll.id);
    expect(sandboxApi.fetchTripBundle(tripId, 'u-aman').stops).toHaveLength(3);
    expect(() =>
      sandboxApi.applyPollWinner(tripId, 'u-aman', poll.id),
    ).toThrow(/already been applied/);

    // 3. Mutual live location & erase on trip close
    sandboxApi.shareLiveLocation(tripId, 'u-aman', 26.9, 75.7, 10);
    // Riya is NOT sharing -> sees 0 locations
    expect(sandboxApi.fetchTripBundle(tripId, 'u-riya').liveLocations).toHaveLength(0);
    // Riya shares -> sees both
    sandboxApi.shareLiveLocation(tripId, 'u-riya', 26.91, 75.71, 10);
    expect(sandboxApi.fetchTripBundle(tripId, 'u-riya').liveLocations).toHaveLength(2);

    // Close trip -> erases all positions; reopen does not bring them back
    sandboxApi.closeTrip(tripId, 'u-aman');
    sandboxApi.reopenTrip(tripId, 'u-aman');
    expect(sandboxApi.fetchTripBundle(tripId, 'u-aman').liveLocations).toHaveLength(0);
  });
});
