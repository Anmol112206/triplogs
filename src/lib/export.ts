import {
  calculateMemberLedgers,
  computeMinimumSettlement,
  formatMinor,
  minorToDecimalString,
} from './money';
import type { Expense, Member, Payment, Trip } from '../types/domain';

function csvEscape(value: string | number | null | undefined): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildTripCsv(
  trip: Trip,
  members: Member[],
  expenses: Expense[],
  payments: Payment[],
): string {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const ledgers = calculateMemberLedgers(members, expenses, payments);
  const transfers = computeMinimumSettlement(
    ledgers.map((l) => ({ memberId: l.memberId, balanceMinor: l.balanceMinor })),
  );

  const lines: string[] = [];
  lines.push(['TripSplit Statement', trip.name, `${trip.origin} -> ${trip.destination}`, `${trip.startDate} to ${trip.endDate}`, trip.currency].map(csvEscape).join(','));
  lines.push('');
  lines.push('MEMBER SUMMARY');
  lines.push(['Member', 'Role', 'Status', 'Paid', 'Consumed', 'Payments Sent', 'Payments Received', 'Net Balance'].map(csvEscape).join(','));

  for (const ledger of ledgers) {
    const m = memberById.get(ledger.memberId);
    lines.push(
      [
        m?.displayName ?? ledger.memberId,
        m?.role ?? 'member',
        m?.isActive ? 'Active' : 'Left',
        minorToDecimalString(ledger.paidMinor, trip.currency),
        minorToDecimalString(ledger.consumedMinor, trip.currency),
        minorToDecimalString(ledger.paymentsSentMinor, trip.currency),
        minorToDecimalString(ledger.paymentsReceivedMinor, trip.currency),
        (ledger.balanceMinor < 0 ? '-' : '') + minorToDecimalString(ledger.balanceMinor, trip.currency),
      ]
        .map(csvEscape)
        .join(','),
    );
  }

  lines.push('');
  lines.push('SUGGESTED SETTLEMENT TRANSFERS');
  lines.push(['From', 'To', 'Amount'].map(csvEscape).join(','));
  for (const t of transfers) {
    lines.push(
      [
        memberById.get(t.fromMemberId)?.displayName ?? t.fromMemberId,
        memberById.get(t.toMemberId)?.displayName ?? t.toMemberId,
        minorToDecimalString(t.amountMinor, trip.currency),
      ]
        .map(csvEscape)
        .join(','),
    );
  }

  lines.push('');
  lines.push('EXPENSE LEDGER');
  lines.push(['Date', 'Title', 'Category', 'Status', 'Paid By', 'Total', 'Split Type', 'Shares'].map(csvEscape).join(','));
  for (const e of expenses) {
    const shareText = e.shares
      .map((s) => `${memberById.get(s.memberId)?.displayName ?? s.memberId}: ${minorToDecimalString(s.amountMinor, trip.currency)}`)
      .join(' | ');
    lines.push(
      [
        e.occurredAt,
        e.title,
        e.category,
        e.status,
        memberById.get(e.payerId)?.displayName ?? e.payerId,
        minorToDecimalString(e.amountMinor, trip.currency),
        e.splitType,
        shareText,
      ]
        .map(csvEscape)
        .join(','),
    );
  }

  lines.push('');
  lines.push('SETTLEMENT PAYMENTS LOG');
  lines.push(['Date', 'From', 'To', 'Amount', 'Method', 'Reference', 'Status'].map(csvEscape).join(','));
  for (const p of payments) {
    lines.push(
      [
        p.createdAt,
        memberById.get(p.fromMemberId)?.displayName ?? p.fromMemberId,
        memberById.get(p.toMemberId)?.displayName ?? p.toMemberId,
        minorToDecimalString(p.amountMinor, trip.currency),
        p.method,
        p.referenceNumber ?? '',
        p.status,
      ]
        .map(csvEscape)
        .join(','),
    );
  }

  return lines.join('\r\n');
}

export function downloadCsvFile(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildWhatsAppReminderUrl(params: {
  tripName: string;
  debtorName: string;
  creditorName: string;
  amountMinor: number;
  currency: Trip['currency'];
  tripUrl: string;
}): string {
  const amountText = formatMinor(params.amountMinor, params.currency, { compactWhole: true });
  const text = `Hi ${params.debtorName}, friendly TripSplit reminder for "${params.tripName}": please settle ${amountText} to ${params.creditorName}. View breakdown & mark paid here: ${params.tripUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function buildWhatsAppRallyUrl(params: {
  tripName: string;
  place: string;
  meetAtIso: string;
  notes?: string | null;
  tripUrl: string;
}): string {
  const when = new Date(params.meetAtIso).toLocaleString([], {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const noteLine = params.notes ? `\nNote: ${params.notes}` : '';
  const text = `📍 Meet Here (${params.tripName}): ${params.place} at ${when}.${noteLine}\nRespond on TripSplit: ${params.tripUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
