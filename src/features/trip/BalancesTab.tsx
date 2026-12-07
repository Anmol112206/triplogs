import React, { useEffect, useMemo, useState } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  Copy,
  Download,
  IndianRupee,
  Lock,
  MessageCircle,
  Printer,
  QrCode,
  RefreshCw,
  Send,
  Unlock,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InputLabel,
  Modal,
  inputCls,
} from '../../components/ui';
import { dataService, type AppUser, type TripBundle } from '../../lib/dataService';
import {
  buildTripCsv,
  buildWhatsAppReminderUrl,
  downloadCsvFile,
} from '../../lib/export';
import {
  calculateMemberLedgers,
  computeMinimumSettlement,
  formatMinor,
  minorToDecimalString,
  parseMoneyInputToMinor,
} from '../../lib/money';
import type { PaymentMethod } from '../../types/domain';

ChartJS.register(
  ArcElement,
  BarElement,
  CategoryScale,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
  Legend,
);

export function BalancesTab({
  user,
  bundle,
  onRefresh,
}: {
  user: AppUser;
  bundle: TripBundle;
  onRefresh: () => void;
}) {
  const { trip, members, expenses, payments, changeRequests, myMemberId } = bundle;
  const me = members.find((m) => m.id === myMemberId);
  const isAdmin = me?.role === 'admin';
  const memberById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const [subView, setSubView] = useState<'balances' | 'incoming' | 'analysis'>(
    trip.status === 'closed' ? 'analysis' : 'balances',
  );
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Pay modal state
  const [payOpen, setPayOpen] = useState(false);
  const [payDirection, setPayDirection] = useState<'send' | 'receive'>('send');
  const [fromId, setFromId] = useState(myMemberId);
  const [toId, setToId] = useState('');
  const [payAmountStr, setPayAmountStr] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('upi');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payClientId, setPayClientId] = useState('');
  const [revealedUpi, setRevealedUpi] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  // Close trip confirm modal
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);

  // Budget edit modal
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [budgetStr, setBudgetStr] = useState(
    trip.budgetMinor ? minorToDecimalString(trip.budgetMinor, trip.currency) : '',
  );

  const ledgers = useMemo(
    () => calculateMemberLedgers(members, expenses, payments),
    [members, expenses, payments],
  );
  const ledgerById = useMemo(
    () => new Map(ledgers.map((l) => [l.memberId, l])),
    [ledgers],
  );
  const transfers = useMemo(
    () =>
      computeMinimumSettlement(
        ledgers.map((l) => ({ memberId: l.memberId, balanceMinor: l.balanceMinor })),
      ),
    [ledgers],
  );

  const activeExpenses = useMemo(
    () => expenses.filter((e) => e.status === 'active'),
    [expenses],
  );
  const totalCostMinor = activeExpenses.reduce((acc, e) => acc + e.amountMinor, 0);
  const activeMemberCount = Math.max(1, members.filter((m) => m.isActive).length);
  const pendingChangeCount = changeRequests.filter((c) => c.status === 'pending').length;

  // Incoming tracker totals for current user
  const incomingSummary = useMemo(() => {
    const myExpected = transfers
      .filter((t) => t.toMemberId === myMemberId)
      .reduce((acc, t) => acc + t.amountMinor, 0);
    const awaitingMyConfirm = payments.filter(
      (p) => p.toMemberId === myMemberId && p.status === 'pending',
    );
    const receivedConfirmed = payments.filter(
      (p) => p.toMemberId === myMemberId && p.status === 'confirmed',
    );
    return {
      expectedMinor: myExpected,
      awaitingMinor: awaitingMyConfirm.reduce((a, p) => a + p.amountMinor, 0),
      receivedMinor: receivedConfirmed.reduce((a, p) => a + p.amountMinor, 0),
      awaitingList: awaitingMyConfirm,
    };
  }, [transfers, payments, myMemberId]);

  // Reveal Payee UPI & generate QR whenever payee or amount changes in Pay modal
  useEffect(() => {
    let active = true;
    async function loadPayeeDetails() {
      if (!payOpen || !toId || payDirection !== 'send') {
        setRevealedUpi(null);
        setQrDataUrl(null);
        return;
      }
      try {
        const upi = await dataService.getPayeeUpi(user, trip.id, toId);
        if (!active) return;
        setRevealedUpi(upi);
        const amtMinor = parseMoneyInputToMinor(payAmountStr, trip.currency);
        if (upi && amtMinor && amtMinor > 0) {
          const payeeName = memberById.get(toId)?.displayName ?? 'Friend';
          const upiPayload = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(payeeName)}&am=${minorToDecimalString(amtMinor, trip.currency)}&cu=${trip.currency}&tn=${encodeURIComponent(trip.name)}`;
          const dataUrl = await QRCode.toDataURL(upiPayload, { width: 220, margin: 1 });
          if (active) setQrDataUrl(dataUrl);
        } else {
          setQrDataUrl(null);
        }
      } catch {
        if (active) {
          setRevealedUpi(null);
          setQrDataUrl(null);
        }
      }
    }
    loadPayeeDetails();
    return () => {
      active = false;
    };
  }, [payOpen, toId, payAmountStr, payDirection, trip.id, trip.currency, trip.name, user, memberById]);

  function openPayModal(params: {
    direction: 'send' | 'receive';
    from: string;
    to: string;
    amountMinor?: number;
  }) {
    setPayDirection(params.direction);
    setFromId(params.from);
    setToId(params.to);
    setPayAmountStr(
      params.amountMinor
        ? minorToDecimalString(params.amountMinor, trip.currency)
        : '',
    );
    setPayMethod('upi');
    setPayRef('');
    setPayNotes('');
    setPayClientId(crypto.randomUUID());
    setError(null);
    setPayOpen(true);
  }

  async function copyText(key: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const amtMinor = parseMoneyInputToMinor(payAmountStr, trip.currency);
    if (!amtMinor || amtMinor <= 0) {
      setError('Enter a valid positive amount.');
      return;
    }
    if (!fromId || !toId || fromId === toId) {
      setError('Choose two different members.');
      return;
    }

    setBusy(true);
    try {
      await dataService.createPayment(user, trip.id, {
        clientId: payClientId,
        fromMemberId: fromId,
        toMemberId: toId,
        amountMinor: amtMinor,
        method: payMethod,
        referenceNumber: payRef.trim() || null,
        notes: payNotes.trim() || null,
      });
      setPayOpen(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolvePayment(
    paymentId: string,
    decision: 'confirmed' | 'rejected',
  ) {
    setError(null);
    setBusy(true);
    try {
      await dataService.resolvePayment(user, trip.id, paymentId, decision);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update payment.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseTrip() {
    setBusy(true);
    setError(null);
    try {
      await dataService.closeTrip(user, trip.id);
      setCloseConfirmOpen(false);
      setSubView('analysis');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close trip.');
    } finally {
      setBusy(false);
    }
  }

  async function handleReopenTrip() {
    setBusy(true);
    setError(null);
    try {
      await dataService.reopenTrip(user, trip.id);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reopen trip.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveBudget(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const minor = budgetStr.trim()
        ? parseMoneyInputToMinor(budgetStr, trip.currency)
        : null;
      if (budgetStr.trim() && (!minor || minor <= 0)) {
        throw new Error('Enter a valid positive budget or leave blank to remove.');
      }
      await dataService.updateBudget(user, trip.id, minor);
      setBudgetOpen(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update budget.');
    } finally {
      setBusy(false);
    }
  }

  // Charts data
  const categoryData = useMemo(() => {
    const totals: Record<string, number> = {};
    for (const e of activeExpenses) {
      totals[e.category] = (totals[e.category] ?? 0) + e.amountMinor;
    }
    const labels = Object.keys(totals);
    const values = labels.map((l) => totals[l] / (trip.currency === 'JPY' ? 1 : 100));
    return {
      labels: labels.map((l) => l.charAt(0).toUpperCase() + l.slice(1)),
      datasets: [
        {
          data: values,
          backgroundColor: [
            '#0f766e',
            '#0284c7',
            '#d97706',
            '#7c3aed',
            '#db2777',
            '#64748b',
          ],
        },
      ],
    };
  }, [activeExpenses, trip.currency]);

  const dailyData = useMemo(() => {
    const byDay = new Map<string, number>();
    for (const e of activeExpenses) {
      const day = e.occurredAt.slice(0, 10);
      byDay.set(day, (byDay.get(day) ?? 0) + e.amountMinor);
    }
    const days = Array.from(byDay.keys()).sort();
    const factor = trip.currency === 'JPY' ? 1 : 100;
    return {
      labels: days,
      datasets: [
        {
          label: `Spend (${trip.currency})`,
          data: days.map((d) => (byDay.get(d) ?? 0) / factor),
          borderColor: '#0f766e',
          backgroundColor: 'rgba(15, 118, 110, 0.15)',
          tension: 0.25,
        },
      ],
    };
  }, [activeExpenses, trip.currency]);

  const paidVsConsumedData = useMemo(() => {
    const factor = trip.currency === 'JPY' ? 1 : 100;
    return {
      labels: members.map((m) => m.displayName),
      datasets: [
        {
          label: 'Paid',
          data: members.map((m) => (ledgerById.get(m.id)?.paidMinor ?? 0) / factor),
          backgroundColor: '#0f766e',
        },
        {
          label: 'Consumed',
          data: members.map((m) => (ledgerById.get(m.id)?.consumedMinor ?? 0) / factor),
          backgroundColor: '#94a3b8',
        },
      ],
    };
  }, [members, ledgerById, trip.currency]);

  const budgetPct = trip.budgetMinor
    ? Math.round((totalCostMinor / trip.budgetMinor) * 100)
    : null;

  const otherMembers = members.filter((m) => m.id !== myMemberId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'balances', label: 'Balances & Pay' },
              {
                id: 'incoming',
                label: `Incoming (${incomingSummary.awaitingList.length})`,
              },
              { id: 'analysis', label: 'Analysis & Export' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubView(tab.id)}
              className={`min-h-10 rounded-xl px-3 text-xs font-semibold transition ${
                subView === tab.id
                  ? 'bg-teal-700 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {isAdmin && (
          <div className="flex gap-1.5">
            {trip.status === 'active' ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCloseConfirmOpen(true)}
              >
                <Lock className="h-4 w-4" />
                Close Trip
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={handleReopenTrip} loading={busy}>
                <Unlock className="h-4 w-4" />
                Reopen Trip
              </Button>
            )}
          </div>
        )}
      </div>

      {error && <ErrorState message={error} />}

      {/* Budget Alert Card */}
      {(trip.budgetMinor || isAdmin) && (
        <Card className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Trip Budget
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setBudgetOpen(true)}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                {trip.budgetMinor ? 'Edit budget' : '+ Set budget'}
              </button>
            )}
          </div>
          {trip.budgetMinor ? (
            <>
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-bold text-slate-900">
                  {formatMinor(totalCostMinor, trip.currency, { compactWhole: true })} spent
                </span>
                <span className="text-slate-500">
                  of {formatMinor(trip.budgetMinor, trip.currency, { compactWhole: true })} ({budgetPct}%)
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full transition-all ${
                    (budgetPct ?? 0) >= 100
                      ? 'bg-red-600'
                      : (budgetPct ?? 0) >= 80
                        ? 'bg-amber-500'
                        : 'bg-teal-600'
                  }`}
                  style={{ width: `${Math.min(100, budgetPct ?? 0)}%` }}
                />
              </div>
              {(budgetPct ?? 0) >= 100 && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
                  <AlertTriangle className="h-4 w-4" />
                  Budget exceeded (100%+ reached)
                </div>
              )}
              {(budgetPct ?? 0) >= 80 && (budgetPct ?? 0) < 100 && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                  <AlertTriangle className="h-4 w-4" />
                  Approaching budget limit (80%+ spent)
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-500">No budget cap set yet.</p>
          )}
        </Card>
      )}

      {subView === 'balances' && (
        <div className="space-y-4">
          {/* Live Member Balances */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Live Net Balances</h3>
              <span className="text-xs text-slate-500">Confirmed payments only</span>
            </div>
            <div className="divide-y divide-slate-100">
              {ledgers.map((l) => {
                const m = memberById.get(l.memberId);
                return (
                  <div
                    key={l.memberId}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                        {m?.displayName ?? l.memberId}
                        {l.memberId === myMemberId && <Badge tone="teal">You</Badge>}
                        {m && !m.isActive && <Badge tone="slate">Left</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        Paid {formatMinor(l.paidMinor, trip.currency, { compactWhole: true })} · Share{' '}
                        {formatMinor(l.consumedMinor, trip.currency, { compactWhole: true })}
                      </div>
                    </div>
                    <div
                      className={`text-base font-bold ${
                        l.balanceMinor > 0
                          ? 'text-emerald-600'
                          : l.balanceMinor < 0
                            ? 'text-red-600'
                            : 'text-slate-500'
                      }`}
                    >
                      {l.balanceMinor === 0
                        ? 'Settled'
                        : formatMinor(l.balanceMinor, trip.currency, {
                            showSign: true,
                            compactWhole: true,
                          })}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Minimum-Transfer Settlement Plan */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Who Pays Whom (Minimum Transfers)
                </h3>
                <p className="text-xs text-slate-500">
                  Circular debts are cancelled before matching debtors &amp; creditors.
                </p>
              </div>
              {otherMembers.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    openPayModal({
                      direction: 'send',
                      from: myMemberId,
                      to: otherMembers[0].id,
                    })
                  }
                >
                  <Send className="h-4 w-4" />
                  Pay Any Member
                </Button>
              )}
            </div>

            {transfers.length === 0 ? (
              <EmptyState
                title="Everyone is settled!"
                description="All balances are currently zero."
              />
            ) : (
              <div className="space-y-2">
                {transfers.map((t, i) => {
                  const fromName = memberById.get(t.fromMemberId)?.displayName ?? 'Member';
                  const toName = memberById.get(t.toMemberId)?.displayName ?? 'Member';
                  const waUrl = buildWhatsAppReminderUrl({
                    tripName: trip.name,
                    debtorName: fromName,
                    creditorName: toName,
                    amountMinor: t.amountMinor,
                    currency: trip.currency,
                    tripUrl: window.location.href,
                  });

                  return (
                    <div
                      key={`${t.fromMemberId}-${t.toMemberId}-${i}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 text-sm">
                        <span className="font-semibold text-slate-900">{fromName}</span>
                        <ArrowRight className="h-4 w-4 text-slate-400" />
                        <span className="font-semibold text-slate-900">{toName}</span>
                        <span className="ml-1 font-bold text-teal-800">
                          {formatMinor(t.amountMinor, trip.currency, { compactWhole: true })}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {t.fromMemberId === myMemberId && (
                          <Button
                            size="sm"
                            onClick={() =>
                              openPayModal({
                                direction: 'send',
                                from: t.fromMemberId,
                                to: t.toMemberId,
                                amountMinor: t.amountMinor,
                              })
                            }
                          >
                            <QrCode className="h-4 w-4" />
                            Pay / Mark Paid
                          </Button>
                        )}
                        {t.toMemberId === myMemberId && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              openPayModal({
                                direction: 'receive',
                                from: t.fromMemberId,
                                to: t.toMemberId,
                                amountMinor: t.amountMinor,
                              })
                            }
                          >
                            <IndianRupee className="h-4 w-4" />
                            Record Received
                          </Button>
                        )}
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                        >
                          <MessageCircle className="h-4 w-4" />
                          WhatsApp Remind
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {subView === 'incoming' && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <Card className="p-3 text-center">
              <div className="text-[11px] font-medium text-slate-500">Expected</div>
              <div className="mt-0.5 text-sm font-bold text-slate-900">
                {formatMinor(incomingSummary.expectedMinor, trip.currency, { compactWhole: true })}
              </div>
            </Card>
            <Card className="p-3 text-center">
              <div className="text-[11px] font-medium text-amber-700">Awaiting You</div>
              <div className="mt-0.5 text-sm font-bold text-amber-700">
                {formatMinor(incomingSummary.awaitingMinor, trip.currency, { compactWhole: true })}
              </div>
            </Card>
            <Card className="p-3 text-center">
              <div className="text-[11px] font-medium text-emerald-700">Received</div>
              <div className="mt-0.5 text-sm font-bold text-emerald-700">
                {formatMinor(incomingSummary.receivedMinor, trip.currency, { compactWhole: true })}
              </div>
            </Card>
          </div>

          {otherMembers.length > 0 && (
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  openPayModal({
                    direction: 'receive',
                    from: otherMembers[0].id,
                    to: myMemberId,
                  })
                }
              >
                <IndianRupee className="h-4 w-4" />
                Record Money Received
              </Button>
            </div>
          )}

          <Card className="space-y-3">
            <h3 className="text-base font-bold text-slate-900">
              Payment Tracker &amp; Confirmations
            </h3>
            {payments.length === 0 ? (
              <EmptyState
                title="No payments recorded yet"
                description="When someone pays by UPI, cash, or bank transfer and marks it paid, it appears here for the payee to confirm."
              />
            ) : (
              <div className="space-y-2">
                {payments.map((p) => {
                  const fromName = memberById.get(p.fromMemberId)?.displayName ?? '?';
                  const toName = memberById.get(p.toMemberId)?.displayName ?? '?';
                  const canConfirm = p.status === 'pending' && p.toMemberId === myMemberId;

                  return (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 text-sm">
                          <span className="font-semibold">{fromName}</span>
                          <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                          <span className="font-semibold">{toName}</span>
                          <span className="font-bold text-slate-900">
                            {formatMinor(p.amountMinor, trip.currency, { compactWhole: true })}
                          </span>
                          <Badge
                            tone={
                              p.status === 'confirmed'
                                ? 'emerald'
                                : p.status === 'rejected'
                                  ? 'red'
                                  : 'amber'
                            }
                          >
                            {p.status}
                          </Badge>
                        </div>
                        <div className="text-xs text-slate-500">
                          {p.method.toUpperCase()}
                          {p.referenceNumber ? ` · Ref: ${p.referenceNumber}` : ''}
                          {' · '}
                          {new Date(p.createdAt).toLocaleString([], {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </div>
                      </div>

                      {canConfirm && (
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            onClick={() => handleResolvePayment(p.id, 'confirmed')}
                            loading={busy}
                          >
                            <Check className="h-4 w-4" />
                            Confirm
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => handleResolvePayment(p.id, 'rejected')}
                            loading={busy}
                          >
                            <X className="h-4 w-4" />
                            Reject
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {subView === 'analysis' && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <BarChart3 className="h-5 w-5 text-teal-700" />
                  Trip Spend Analysis
                </h3>
                <p className="text-xs text-slate-500">
                  {trip.status === 'closed'
                    ? 'Trip is closed. Export statements or review settlements below.'
                    : 'Live analytics preview (close the trip when finished).'}
                </p>
              </div>
              <div className="no-print flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const csv = buildTripCsv(trip, members, expenses, payments);
                    downloadCsvFile(
                      `${trip.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-statement.csv`,
                      csv,
                    );
                  }}
                >
                  <Download className="h-4 w-4" />
                  Export CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Print / PDF
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-3">
                <div className="text-xs text-slate-500">Total Trip Cost</div>
                <div className="text-lg font-bold text-slate-900">
                  {formatMinor(totalCostMinor, trip.currency, { compactWhole: true })}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <div className="text-xs text-slate-500">Avg per Active Member</div>
                <div className="text-lg font-bold text-slate-900">
                  {formatMinor(
                    Math.round(totalCostMinor / activeMemberCount),
                    trip.currency,
                    { compactWhole: true },
                  )}
                </div>
              </div>
              <div className="col-span-2 rounded-xl bg-slate-50 p-3 sm:col-span-1">
                <div className="text-xs text-slate-500">Transfers to Settle</div>
                <div className="text-lg font-bold text-teal-800">{transfers.length}</div>
              </div>
            </div>
          </Card>

          {activeExpenses.length === 0 ? (
            <EmptyState
              title="No active expenses to chart"
              description="Add expenses first to see category, daily trend, and paid-vs-consumed charts."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Card className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-900">Category Breakdown</h4>
                <div className="mx-auto max-w-[260px]">
                  <Doughnut data={categoryData} />
                </div>
              </Card>

              <Card className="space-y-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  Paid vs Consumed per Person
                </h4>
                <Bar
                  data={paidVsConsumedData}
                  options={{ responsive: true, plugins: { legend: { position: 'bottom' } } }}
                />
              </Card>

              <Card className="space-y-2 md:col-span-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  Day-wise Spending Trend
                </h4>
                <Line
                  data={dailyData}
                  options={{ responsive: true, plugins: { legend: { display: false } } }}
                />
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Pay / Record Payment Modal */}
      <Modal
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title={payDirection === 'send' ? 'Pay a Member' : 'Record Money Received'}
      >
        <form onSubmit={handleSubmitPayment} className="space-y-3">
          {error && <ErrorState message={error} />}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <InputLabel htmlFor="pay-from">From (Payer)</InputLabel>
              <select
                id="pay-from"
                value={fromId}
                disabled={payDirection === 'send'}
                onChange={(e) => setFromId(e.target.value)}
                className={inputCls}
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <InputLabel htmlFor="pay-to">To (Payee)</InputLabel>
              <select
                id="pay-to"
                value={toId}
                disabled={payDirection === 'receive'}
                onChange={(e) => setToId(e.target.value)}
                className={inputCls}
              >
                {members
                  .filter((m) => m.id !== fromId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div>
            <InputLabel htmlFor="pay-amt">Amount ({trip.currency})</InputLabel>
            <div className="flex gap-2">
              <input
                id="pay-amt"
                required
                inputMode="decimal"
                value={payAmountStr}
                onChange={(e) => setPayAmountStr(e.target.value)}
                placeholder="0.00"
                className={inputCls}
              />
              {payAmountStr && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => copyText('amt', payAmountStr)}
                >
                  <Copy className="h-4 w-4" />
                  {copiedKey === 'amt' ? 'Copied' : 'Copy'}
                </Button>
              )}
            </div>
          </div>

          {payDirection === 'send' && (
            <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">Payee Name</span>
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <span>{memberById.get(toId)?.displayName ?? 'Member'}</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyText('name', memberById.get(toId)?.displayName ?? '')
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
                  >
                    {copiedKey === 'name' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">Payee UPI ID</span>
                {revealedUpi ? (
                  <div className="flex items-center gap-2 font-mono font-semibold text-slate-900">
                    <span>{revealedUpi}</span>
                    <button
                      type="button"
                      onClick={() => copyText('upi', revealedUpi)}
                      className="rounded-lg border border-teal-300 bg-teal-50 px-2 py-1 text-[11px] font-sans font-semibold text-teal-800"
                    >
                      {copiedKey === 'upi' ? 'Copied!' : 'Copy UPI ID'}
                    </button>
                  </div>
                ) : (
                  <span className="text-slate-500">Not added by payee (use Cash / Bank)</span>
                )}
              </div>

              {qrDataUrl && (
                <div className="flex flex-col items-center gap-1.5 pt-2">
                  <img
                    src={qrDataUrl}
                    alt="UPI Payment QR Code"
                    className="h-44 w-44 rounded-xl border border-slate-200 bg-white p-2"
                  />
                  <p className="text-center text-[11px] text-slate-500">
                    Scan from your UPI app when together, or copy the UPI ID above. Payee must confirm below before balances update.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <InputLabel htmlFor="pay-method">Method</InputLabel>
              <select
                id="pay-method"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                className={inputCls}
              >
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank transfer</option>
              </select>
            </div>
            <div>
              <InputLabel htmlFor="pay-ref">Reference / UTR (optional)</InputLabel>
              <input
                id="pay-ref"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="e.g., 432198765432"
                className={inputCls}
              />
            </div>
          </div>

          <Button type="submit" loading={busy} className="w-full">
            {payDirection === 'send'
              ? 'Mark as Paid (Pending Payee Confirmation)'
              : 'Record Confirmed Payment'}
          </Button>
        </form>
      </Modal>

      {/* Close Trip Warning Modal */}
      <Modal
        open={closeConfirmOpen}
        onClose={() => setCloseConfirmOpen(false)}
        title="Close Trip & Finalize Settlement?"
      >
        <div className="space-y-3 text-sm text-slate-700">
          {pendingChangeCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              <strong>Warning:</strong> There {pendingChangeCount === 1 ? 'is' : 'are'}{' '}
              {pendingChangeCount} pending expense change request(s). Closing the trip will cancel pending requests and keep original values.
            </div>
          )}
          <p>
            Closing the trip locks new expenses, erases all live location positions, and opens the final spend analysis &amp; settlement summary. You can reopen the trip later if needed.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setCloseConfirmOpen(false)} className="flex-1">
              Cancel
            </Button>
            <Button variant="danger" onClick={handleCloseTrip} loading={busy} className="flex-1">
              Close Trip
            </Button>
          </div>
        </div>
      </Modal>

      {/* Budget Modal */}
      <Modal
        open={budgetOpen}
        onClose={() => setBudgetOpen(false)}
        title="Trip Budget Alert Cap"
      >
        <form onSubmit={handleSaveBudget} className="space-y-3">
          <div>
            <InputLabel htmlFor="trip-budget">Budget ({trip.currency})</InputLabel>
            <input
              id="trip-budget"
              inputMode="decimal"
              value={budgetStr}
              onChange={(e) => setBudgetStr(e.target.value)}
              placeholder="Leave empty to clear budget"
              className={inputCls}
            />
            <p className="mt-1 text-xs text-slate-500">
              TripSplit alerts the group at 80% and 100% of this budget.
            </p>
          </div>
          <Button type="submit" loading={busy} className="w-full">
            <RefreshCw className="h-4 w-4" />
            Save Budget
          </Button>
        </form>
      </Modal>
    </div>
  );
}
