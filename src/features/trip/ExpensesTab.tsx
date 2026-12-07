import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Edit3,
  Flag,
  MessageSquare,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  UserPlus,
  WifiOff,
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
  analyzeExpenseChangeImpact,
  checkMemberEligibility,
  formatMinor,
  minorToDecimalString,
  parseMoneyInputToMinor,
  rotationFromKey,
  splitEqually,
  validateExactSplit,
} from '../../lib/money';
import { enqueueOfflineExpense, type QueuedExpense } from '../../lib/offlineQueue';
import type { Expense, ExpenseCategory, SplitType } from '../../types/domain';

const CATEGORIES: Array<{ id: ExpenseCategory; label: string }> = [
  { id: 'food', label: 'Food' },
  { id: 'stay', label: 'Stay' },
  { id: 'transport', label: 'Transport' },
  { id: 'activities', label: 'Activities' },
  { id: 'shopping', label: 'Shopping' },
  { id: 'other', label: 'Other' },
];

function localDateTimeNow(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function defaultDateTimeForDateChange(newVal: string, prevDatePart: string): string {
  const nextDatePart = newVal.slice(0, 10);
  const todayPart = localDateTimeNow().slice(0, 10);
  if (nextDatePart !== prevDatePart) {
    return nextDatePart === todayPart ? localDateTimeNow() : `${nextDatePart}T12:00`;
  }
  return newVal;
}

export function ExpensesTab({
  user,
  bundle,
  offlineQueue,
  onRefresh,
  onQueueChanged,
}: {
  user: AppUser;
  bundle: TripBundle;
  offlineQueue: QueuedExpense[];
  onRefresh: () => void;
  onQueueChanged: () => void;
}) {
  const { trip, members, expenses, comments, changeRequests, myMemberId } = bundle;
  const me = members.find((m) => m.id === myMemberId);
  const isAdmin = me?.role === 'admin';
  const canEdit = Boolean(me?.isActive && trip.status === 'active');
  const memberById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'void' | 'review'>('all');
  const [error, setError] = useState<string | null>(null);

  // Add / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [clientId, setClientId] = useState('');
  const [title, setTitle] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('food');
  const [occurredAtLocal, setOccurredAtLocal] = useState(localDateTimeNow());
  const [payerId, setPayerId] = useState(myMemberId);
  const [splitType, setSplitType] = useState<SplitType>('equal');
  const [isFixedCost, setIsFixedCost] = useState(false);
  const [notes, setNotes] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [overrideMemberIds, setOverrideMemberIds] = useState<string[]>([]);
  const [exactInputs, setExactInputs] = useState<Record<string, string>>({});
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [changeReason, setChangeReason] = useState('');
  const [busy, setBusy] = useState(false);

  // Comments & Receipt Modal
  const [threadExpenseId, setThreadExpenseId] = useState<string | null>(null);
  const [commentBody, setCommentBody] = useState('');
  const [flagQuestion, setFlagQuestion] = useState(false);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);

  // Admin Include modal
  const [includeExpense, setIncludeExpense] = useState<Expense | null>(null);
  const [includeMemberIds, setIncludeMemberIds] = useState<string[]>([]);

  function openQuickAdd() {
    const nowLocal = localDateTimeNow();
    const nowIso = new Date(nowLocal).toISOString();
    const eligibleIds = members
      .filter((m) => checkMemberEligibility(m, nowIso).eligible)
      .map((m) => m.id);

    setEditingExpense(null);
    setClientId(crypto.randomUUID());
    setTitle('');
    setAmountStr('');
    setCategory('food');
    setOccurredAtLocal(nowLocal);
    setPayerId(myMemberId);
    setSplitType('equal');
    setIsFixedCost(false);
    setNotes('');
    setSelectedMemberIds(eligibleIds);
    setOverrideMemberIds([]);
    setExactInputs({});
    setReceiptFile(null);
    setChangeReason('');
    setError(null);
    setFormOpen(true);
  }

  function openEditExpense(exp: Expense) {
    const d = new Date(exp.occurredAt);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    const localStr = d.toISOString().slice(0, 16);

    setEditingExpense(exp);
    setClientId(exp.clientId);
    setTitle(exp.title);
    setAmountStr(minorToDecimalString(exp.amountMinor, trip.currency));
    setCategory(exp.category);
    setOccurredAtLocal(localStr);
    setPayerId(exp.payerId);
    setSplitType(exp.splitType);
    setIsFixedCost(exp.isFixedCost);
    setNotes(exp.notes ?? '');
    setSelectedMemberIds(exp.shares.map((s) => s.memberId));
    setOverrideMemberIds(
      exp.shares.filter((s) => s.adminOverride).map((s) => s.memberId),
    );
    const exactMap: Record<string, string> = {};
    for (const s of exp.shares) {
      exactMap[s.memberId] = minorToDecimalString(s.amountMinor, trip.currency);
    }
    setExactInputs(exactMap);
    setReceiptFile(null);
    setChangeReason('');
    setError(null);
    setFormOpen(true);
  }

  const occurredIso = useMemo(() => {
    const parsed = Date.parse(occurredAtLocal);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
  }, [occurredAtLocal]);

  const parsedAmountMinor = useMemo(
    () => parseMoneyInputToMinor(amountStr, trip.currency),
    [amountStr, trip.currency],
  );

  // Sync eligible selection when date changes on new expense
  function handleDateChange(val: string) {
    const nextLocal = defaultDateTimeForDateChange(val, occurredAtLocal.slice(0, 10));
    setOccurredAtLocal(nextLocal);
    if (!editingExpense) {
      const iso = new Date(nextLocal).toISOString();
      const eligibleIds = members
        .filter((m) => checkMemberEligibility(m, iso).eligible)
        .map((m) => m.id);
      setSelectedMemberIds((prev) => {
        const keptOverrides = prev.filter((id) => overrideMemberIds.includes(id));
        return Array.from(new Set([...eligibleIds, ...keptOverrides]));
      });
    }
  }

  function toggleSplitMember(memberId: string, eligible: boolean) {
    if (!eligible && !isAdmin) return;
    setSelectedMemberIds((prev) => {
      const exists = prev.includes(memberId);
      if (exists) {
        setOverrideMemberIds((ov) => ov.filter((id) => id !== memberId));
        return prev.filter((id) => id !== memberId);
      }
      if (!eligible && isAdmin) {
        setOverrideMemberIds((ov) => Array.from(new Set([...ov, memberId])));
      }
      return [...prev, memberId];
    });
  }

  const computedShares = useMemo(() => {
    if (!parsedAmountMinor || parsedAmountMinor <= 0 || selectedMemberIds.length === 0) {
      return [];
    }
    if (splitType === 'equal') {
      return splitEqually(
        parsedAmountMinor,
        selectedMemberIds,
        rotationFromKey(clientId),
      ).map((s) => ({
        memberId: s.memberId,
        amountMinor: s.amountMinor,
        adminOverride: overrideMemberIds.includes(s.memberId),
      }));
    }
    return selectedMemberIds.map((id) => ({
      memberId: id,
      amountMinor: parseMoneyInputToMinor(exactInputs[id] || '0', trip.currency) ?? 0,
      adminOverride: overrideMemberIds.includes(id),
    }));
  }, [
    parsedAmountMinor,
    selectedMemberIds,
    splitType,
    clientId,
    overrideMemberIds,
    exactInputs,
    trip.currency,
  ]);

  const exactValidation = useMemo(() => {
    if (splitType !== 'exact' || !parsedAmountMinor) return null;
    return validateExactSplit(
      parsedAmountMinor,
      computedShares.map((s) => ({ memberId: s.memberId, amountMinor: s.amountMinor })),
    );
  }, [splitType, parsedAmountMinor, computedShares]);

  // Determine whether an edit touches money vs metadata only
  const editMoneyChanged = useMemo(() => {
    if (!editingExpense) return false;
    if (parsedAmountMinor !== editingExpense.amountMinor) return true;
    if (payerId !== editingExpense.payerId) return true;
    if (splitType !== editingExpense.splitType) return true;
    if (
      Math.abs(Date.parse(occurredIso) - Date.parse(editingExpense.occurredAt)) > 60_000
    ) {
      return true;
    }
    const oldMap = new Map(editingExpense.shares.map((s) => [s.memberId, s.amountMinor]));
    if (oldMap.size !== computedShares.length) return true;
    return computedShares.some((s) => oldMap.get(s.memberId) !== s.amountMinor);
  }, [editingExpense, parsedAmountMinor, payerId, splitType, occurredIso, computedShares]);

  const editImpactPreview = useMemo(() => {
    if (!editingExpense || !editMoneyChanged || !parsedAmountMinor) return null;
    return analyzeExpenseChangeImpact({
      actorMemberId: myMemberId,
      oldState: {
        status: editingExpense.status,
        payerId: editingExpense.payerId,
        amountMinor: editingExpense.amountMinor,
        shares: editingExpense.shares,
      },
      newState: {
        status: editingExpense.status,
        payerId,
        amountMinor: parsedAmountMinor,
        shares: computedShares,
      },
    });
  }, [editingExpense, editMoneyChanged, parsedAmountMinor, myMemberId, payerId, computedShares]);

  async function handleSubmitExpense(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return; // Prevent double-tap duplicate
    setError(null);

    if (!parsedAmountMinor || parsedAmountMinor <= 0) {
      setError('Enter a valid positive amount.');
      return;
    }
    if (selectedMemberIds.length === 0) {
      setError('Select at least one person to split with.');
      return;
    }
    if (splitType === 'exact') {
      const check = validateExactSplit(parsedAmountMinor, computedShares);
      if (!check.valid) {
        setError(check.error ?? 'Exact shares do not match total.');
        return;
      }
    }

    setBusy(true);
    try {
      if (!editingExpense) {
        const cleanTitle = title.trim() || `${CATEGORIES.find((c) => c.id === category)?.label ?? 'Trip'} expense`;

        if (!navigator.onLine) {
          await enqueueOfflineExpense({
            clientId,
            tripId: trip.id,
            title: cleanTitle,
            amountMinor: parsedAmountMinor,
            category,
            occurredAt: occurredIso,
            payerId,
            splitType,
            isFixedCost,
            notes: notes.trim() || null,
            shares: computedShares,
            queuedAt: new Date().toISOString(),
            lastError: null,
          });
          onQueueChanged();
          setFormOpen(false);
          return;
        }

        let receiptPath: string | null = null;
        if (receiptFile) {
          receiptPath = await dataService.uploadReceiptFile(user, trip.id, receiptFile);
        }

        await dataService.addExpense(user, trip.id, {
          clientId,
          title: cleanTitle,
          amountMinor: parsedAmountMinor,
          category,
          occurredAt: occurredIso,
          payerId,
          splitType,
          isFixedCost,
          notes: notes.trim() || null,
          receiptPath,
          shares: computedShares,
        });
      } else if (!editMoneyChanged) {
        await dataService.updateExpenseMetadata(
          user,
          trip.id,
          editingExpense.id,
          title.trim() || editingExpense.title,
          category,
          notes.trim() || null,
          editingExpense.version,
        );
      } else {
        await dataService.requestExpenseChange(user, trip.id, {
          expenseId: editingExpense.id,
          requestType: 'edit',
          reason: changeReason.trim() || null,
          proposedPayload: {
            title: title.trim() || editingExpense.title,
            amountMinor: parsedAmountMinor,
            category,
            occurredAt: occurredIso,
            payerId,
            splitType,
            notes: notes.trim() || null,
            shares: computedShares,
          },
          expectedVersion: editingExpense.version,
        });
      }
      setFormOpen(false);
      onRefresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save expense.';
      if (!editingExpense && !navigator.onLine) {
        await enqueueOfflineExpense({
          clientId,
          tripId: trip.id,
          title: title.trim() || 'Offline expense',
          amountMinor: parsedAmountMinor,
          category,
          occurredAt: occurredIso,
          payerId,
          splitType,
          isFixedCost,
          notes: notes.trim() || null,
          shares: computedShares,
          queuedAt: new Date().toISOString(),
          lastError: msg,
        });
        onQueueChanged();
        setFormOpen(false);
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleVoidOrRestore(exp: Expense) {
    setError(null);
    const reqType = exp.status === 'active' ? 'void' : 'restore';
    try {
      await dataService.requestExpenseChange(user, trip.id, {
        expenseId: exp.id,
        requestType: reqType,
        reason: reqType === 'void' ? 'Requested removal' : 'Requested restore',
        proposedPayload: {
          amountMinor: exp.amountMinor,
          occurredAt: exp.occurredAt,
          payerId: exp.payerId,
          splitType: exp.splitType,
          shares: exp.shares.map((s) => ({
            memberId: s.memberId,
            amountMinor: s.amountMinor,
            adminOverride: s.adminOverride,
          })),
        },
        expectedVersion: exp.version,
      });
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit request.');
    }
  }

  function openAdminInclude(exp: Expense) {
    setIncludeExpense(exp);
    setIncludeMemberIds(exp.shares.map((s) => s.memberId));
    setError(null);
  }

  const includePreviewShares = useMemo(() => {
    if (!includeExpense || includeMemberIds.length === 0) return [];
    return splitEqually(
      includeExpense.amountMinor,
      includeMemberIds,
      rotationFromKey(includeExpense.clientId),
    ).map((s) => ({
      memberId: s.memberId,
      amountMinor: s.amountMinor,
      adminOverride:
        !checkMemberEligibility(
          memberById.get(s.memberId) ?? { eligibleFrom: null, leftAt: null },
          includeExpense.occurredAt,
        ).eligible,
    }));
  }, [includeExpense, includeMemberIds, memberById]);

  async function handleConfirmAdminInclude() {
    if (!includeExpense) return;
    setBusy(true);
    setError(null);
    try {
      await dataService.adminIncludeInExpense(
        user,
        trip.id,
        includeExpense.id,
        includePreviewShares,
        includeExpense.version,
      );
      setIncludeExpense(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update split.');
    } finally {
      setBusy(false);
    }
  }

  async function openThread(exp: Expense) {
    setThreadExpenseId(exp.id);
    setCommentBody('');
    setFlagQuestion(false);
    setReceiptPreviewUrl(null);
    if (exp.receiptPath) {
      try {
        const url = await dataService.getVaultFileUrl(user, trip.id, exp.receiptPath);
        setReceiptPreviewUrl(url);
      } catch {
        // ignore preview failure
      }
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!threadExpenseId || !commentBody.trim()) return;
    setBusy(true);
    try {
      await dataService.addExpenseComment(
        user,
        trip.id,
        myMemberId,
        threadExpenseId,
        commentBody,
        flagQuestion,
      );
      setCommentBody('');
      setFlagQuestion(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post comment.');
    } finally {
      setBusy(false);
    }
  }

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (statusFilter === 'active' && e.status !== 'active') return false;
      if (statusFilter === 'void' && e.status !== 'void') return false;
      if (statusFilter === 'review' && !e.needsReview) return false;
      return true;
    });
  }, [expenses, categoryFilter, statusFilter]);

  const activeTotalMinor = expenses
    .filter((e) => e.status === 'active')
    .reduce((acc, e) => acc + e.amountMinor, 0);

  const threadExpense = expenses.find((e) => e.id === threadExpenseId) ?? null;
  const threadComments = comments.filter((c) => c.expenseId === threadExpenseId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Expenses</h2>
          <p className="text-xs text-slate-500">
            Total active spend:{' '}
            <span className="font-semibold text-slate-900">
              {formatMinor(activeTotalMinor, trip.currency, { compactWhole: true })}
            </span>
          </p>
        </div>
        {canEdit && (
          <Button onClick={openQuickAdd}>
            <Plus className="h-4 w-4" />
            Add Expense
          </Button>
        )}
      </div>

      {error && <ErrorState message={error} />}

      {offlineQueue.length > 0 && (
        <Card className="border-amber-200 bg-amber-50">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <WifiOff className="h-4 w-4" />
            {offlineQueue.length} offline expense(s) waiting to sync
          </div>
          <div className="mt-2 space-y-1">
            {offlineQueue.map((q) => (
              <div
                key={q.clientId}
                className="flex items-center justify-between rounded-lg bg-white/80 px-2.5 py-1.5 text-xs"
              >
                <span>
                  {q.title} · {formatMinor(q.amountMinor, trip.currency)}
                </span>
                <Badge tone={q.lastError ? 'red' : 'amber'}>
                  {q.lastError ? 'Sync failed' : 'Waiting to sync'}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-1.5">
        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
        >
          <option value="all">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>

        {(['all', 'active', 'void', 'review'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`min-h-10 rounded-xl px-3 text-xs font-medium transition ${
              statusFilter === st
                ? 'bg-teal-700 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {st === 'all'
              ? 'All'
              : st === 'active'
                ? 'Active'
                : st === 'void'
                  ? 'Removed'
                  : 'Needs Review'}
          </button>
        ))}
      </div>

      {filteredExpenses.length === 0 ? (
        <EmptyState
          title="No matching expenses"
          description="Tap Add Expense to log a shared stay, meal, cab, or fixed booking."
          action={
            canEdit && (
              <Button onClick={openQuickAdd}>
                <Plus className="h-4 w-4" />
                Add First Expense
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filteredExpenses.map((exp) => {
            const payer = memberById.get(exp.payerId);
            const pendingReq = changeRequests.find(
              (cr) => cr.expenseId === exp.id && cr.status === 'pending',
            );
            const expComments = comments.filter((c) => c.expenseId === exp.id);
            const hasFlag = expComments.some((c) => c.isFlagged);

            return (
              <Card
                key={exp.id}
                className={exp.status === 'void' ? 'bg-slate-50 opacity-75' : ''}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3
                        className={`text-base font-semibold text-slate-900 ${
                          exp.status === 'void' ? 'line-through text-slate-500' : ''
                        }`}
                      >
                        {exp.title}
                      </h3>
                      <Badge tone="slate">{exp.category}</Badge>
                      {exp.isFixedCost && <Badge tone="teal">Fixed cost</Badge>}
                      {exp.status === 'void' && <Badge tone="red">Removed</Badge>}
                      {exp.needsReview && (
                        <Badge tone="amber">
                          <AlertTriangle className="h-3 w-3" />
                          Needs review
                        </Badge>
                      )}
                      {pendingReq && (
                        <Badge tone="amber">
                          <Clock className="h-3 w-3" />
                          Change pending
                        </Badge>
                      )}
                      {hasFlag && (
                        <Badge tone="red">
                          <Flag className="h-3 w-3" />
                          Questioned
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">
                      Paid by <span className="font-semibold">{payer?.displayName ?? 'Unknown'}</span>{' '}
                      · {new Date(exp.occurredAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                    </p>
                    <div className="flex flex-wrap gap-1 pt-0.5 text-[11px] text-slate-600">
                      {exp.shares.map((s) => (
                        <span
                          key={s.id}
                          className="rounded-md bg-slate-100 px-2 py-0.5"
                        >
                          {memberById.get(s.memberId)?.displayName ?? '?'}:{' '}
                          {formatMinor(s.amountMinor, trip.currency, { compactWhole: true })}
                          {s.adminOverride ? ' ★' : ''}
                        </span>
                      ))}
                    </div>
                    {exp.notes && <p className="text-xs text-slate-500">{exp.notes}</p>}
                  </div>

                  <div className="text-right">
                    <div
                      className={`text-lg font-bold ${
                        exp.status === 'void' ? 'line-through text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {formatMinor(exp.amountMinor, trip.currency, { compactWhole: true })}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
                  <button
                    type="button"
                    onClick={() => openThread(exp)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Question / Receipt ({expComments.length})
                  </button>

                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditExpense(exp)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </button>

                      {isAdmin && exp.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => openAdminInclude(exp)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 px-2.5 text-xs font-medium text-teal-800 hover:bg-teal-100"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Admin Include
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleVoidOrRestore(exp)}
                        className={`inline-flex min-h-9 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium ${
                          exp.status === 'active'
                            ? 'border-red-200 text-red-700 hover:bg-red-50'
                            : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {exp.status === 'active' ? (
                          <>
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </>
                        ) : (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" />
                            Restore
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Quick-Add / Edit Expense Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingExpense ? 'Edit Expense' : 'Quick Add Expense'}
      >
        <form onSubmit={handleSubmitExpense} className="space-y-3">
          {error && <ErrorState message={error} />}

          <div>
            <InputLabel htmlFor="exp-amount">Amount ({trip.currency})</InputLabel>
            <input
              id="exp-amount"
              autoFocus
              required
              inputMode="decimal"
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="0.00"
              className={`${inputCls} text-lg font-bold`}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <InputLabel htmlFor="exp-title">What was it for?</InputLabel>
              <input
                id="exp-title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Dinner, hotel, cab…"
                className={inputCls}
              />
            </div>
            <div>
              <InputLabel htmlFor="exp-payer">Paid by</InputLabel>
              <select
                id="exp-payer"
                value={payerId}
                onChange={(e) => setPayerId(e.target.value)}
                className={inputCls}
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <InputLabel>Category</InputLabel>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategory(c.id)}
                  className={`min-h-10 rounded-xl px-3 text-xs font-medium ${
                    category === c.id
                      ? 'bg-teal-700 text-white'
                      : 'border border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <InputLabel htmlFor="exp-date">Date &amp; time</InputLabel>
              <input
                id="exp-date"
                type="datetime-local"
                required
                value={occurredAtLocal}
                onChange={(e) => handleDateChange(e.target.value)}
                className={inputCls}
              />
            </div>
            <div className="flex items-end">
              <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={isFixedCost}
                  onChange={(e) => setIsFixedCost(e.target.checked)}
                  className="h-4 w-4 accent-teal-700"
                />
                Upfront fixed cost (hotel / tickets)
              </label>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <InputLabel>Split among</InputLabel>
              <div className="flex gap-1">
                {(['equal', 'exact'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSplitType(st)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                      splitType === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {st === 'equal' ? 'Equal' : 'Exact amounts'}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-slate-200 p-2.5">
              {members.map((m) => {
                const elig = checkMemberEligibility(m, occurredIso);
                const checked = selectedMemberIds.includes(m.id);
                const disabled = !elig.eligible && !isAdmin;
                const share = computedShares.find((s) => s.memberId === m.id);

                return (
                  <div
                    key={m.id}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 ${
                      disabled ? 'opacity-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggleSplitMember(m.id, elig.eligible)}
                        className="h-4 w-4 accent-teal-700"
                      />
                      <span className="font-medium text-slate-800">{m.displayName}</span>
                      {!elig.eligible && (
                        <Badge tone="amber">
                          {elig.reason === 'late_joiner' ? 'Joined later' : 'Left early'}
                          {isAdmin ? ' (Admin can include)' : ''}
                        </Badge>
                      )}
                    </label>

                    {checked && splitType === 'equal' && share && (
                      <span className="text-xs font-semibold text-slate-700">
                        {formatMinor(share.amountMinor, trip.currency)}
                      </span>
                    )}

                    {checked && splitType === 'exact' && (
                      <input
                        inputMode="decimal"
                        aria-label={`Exact share for ${m.displayName}`}
                        value={exactInputs[m.id] ?? ''}
                        onChange={(e) =>
                          setExactInputs((prev) => ({ ...prev, [m.id]: e.target.value }))
                        }
                        placeholder="0.00"
                        className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right text-sm"
                      />
                    )}
                  </div>
                );
              })}

              {splitType === 'exact' && exactValidation && !exactValidation.valid && (
                <p className="pt-1 text-xs font-medium text-red-600">
                  Remaining to allocate:{' '}
                  {formatMinor(exactValidation.diffMinor, trip.currency)}
                </p>
              )}
            </div>
          </div>

          {!editingExpense && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <InputLabel htmlFor="exp-notes">Note (optional)</InputLabel>
                <input
                  id="exp-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional note…"
                  className={inputCls}
                />
              </div>
              <div>
                <InputLabel htmlFor="exp-receipt">Receipt photo (optional)</InputLabel>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 text-xs text-slate-600 hover:bg-slate-50">
                  <Camera className="h-4 w-4 text-teal-700" />
                  <span className="truncate">
                    {receiptFile ? receiptFile.name : 'Attach photo (<= 5 MB)'}
                  </span>
                  <input
                    id="exp-receipt"
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          )}

          {editingExpense && editMoneyChanged && editImpactPreview && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="h-4 w-4 text-amber-700" />
                {editImpactPreview.requiresApproval
                  ? 'Expense Protection: Approval Request Required'
                  : 'Only you are affected — applies immediately'}
              </div>
              {editImpactPreview.requiresApproval && (
                <>
                  <p>
                    Must be approved by everyone worse off:{' '}
                    <span className="font-semibold">
                      {editImpactPreview.worseOffMemberIds.length > 0
                        ? editImpactPreview.worseOffMemberIds
                            .map((id) => memberById.get(id)?.displayName ?? id)
                            .join(', ')
                        : 'At least one affected member'}
                    </span>
                    .
                  </p>
                  <input
                    value={changeReason}
                    onChange={(e) => setChangeReason(e.target.value)}
                    placeholder="Reason for change (shown to group)…"
                    className={inputCls}
                  />
                </>
              )}
            </div>
          )}

          {parsedAmountMinor && computedShares.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-700" />
              <span>
                Confirm: {formatMinor(parsedAmountMinor, trip.currency, { compactWhole: true })} paid by{' '}
                <strong>{memberById.get(payerId)?.displayName}</strong>, split among{' '}
                <strong>{computedShares.length}</strong>{' '}
                {computedShares.length === 1 ? 'person' : 'people'}.
              </span>
            </div>
          )}

          <Button type="submit" loading={busy} className="w-full">
            {!editingExpense
              ? 'Save Expense'
              : editMoneyChanged && editImpactPreview?.requiresApproval
                ? 'Submit Change Request'
                : 'Save Changes'}
          </Button>
        </form>
      </Modal>

      {/* Admin Include Late Joiner Modal */}
      <Modal
        open={Boolean(includeExpense)}
        onClose={() => setIncludeExpense(null)}
        title="Admin Override: Include Members in Expense"
      >
        {includeExpense && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Select everyone who should share{' '}
              <strong>{includeExpense.title}</strong> (
              {formatMinor(includeExpense.amountMinor, trip.currency)}). Before &amp; after shares are previewed below and logged.
            </p>
            <div className="space-y-1.5 rounded-xl border border-slate-200 p-2.5">
              {members.map((m) => {
                const checked = includeMemberIds.includes(m.id);
                const oldShare = includeExpense.shares.find((s) => s.memberId === m.id);
                const newShare = includePreviewShares.find((s) => s.memberId === m.id);
                return (
                  <label
                    key={m.id}
                    className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setIncludeMemberIds((prev) =>
                            prev.includes(m.id)
                              ? prev.filter((id) => id !== m.id)
                              : [...prev, m.id],
                          )
                        }
                        className="h-4 w-4 accent-teal-700"
                      />
                      {m.displayName}
                    </span>
                    <span className="text-xs text-slate-600">
                      {oldShare ? formatMinor(oldShare.amountMinor, trip.currency) : '₹0'} →{' '}
                      <strong>
                        {newShare ? formatMinor(newShare.amountMinor, trip.currency) : '₹0'}
                      </strong>
                    </span>
                  </label>
                );
              })}
            </div>
            <Button
              onClick={handleConfirmAdminInclude}
              loading={busy}
              disabled={includeMemberIds.length === 0}
              className="w-full"
            >
              Apply Override &amp; Notify Group
            </Button>
          </div>
        )}
      </Modal>

      {/* Comments / Question Thread & Receipt Modal */}
      <Modal
        open={Boolean(threadExpense)}
        onClose={() => setThreadExpenseId(null)}
        title={threadExpense ? `Expense Thread: ${threadExpense.title}` : 'Expense Thread'}
      >
        {threadExpense && (
          <div className="space-y-4">
            {receiptPreviewUrl && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-700">Attached Receipt</div>
                <img
                  src={receiptPreviewUrl}
                  alt="Expense receipt"
                  className="max-h-56 w-full rounded-xl border border-slate-200 object-contain bg-slate-50"
                />
              </div>
            )}

            <div className="max-h-60 space-y-2 overflow-y-auto">
              {threadComments.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No questions or comments yet. Flag this expense if something looks off.
                </p>
              ) : (
                threadComments.map((c) => (
                  <div
                    key={c.id}
                    className={`rounded-xl border p-2.5 text-sm ${
                      c.isFlagged
                        ? 'border-red-200 bg-red-50 text-red-950'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">
                        {memberById.get(c.memberId)?.displayName ?? 'Member'}
                      </span>
                      <span>
                        {c.isFlagged && <Badge tone="red">Questioned</Badge>}{' '}
                        {new Date(c.createdAt).toLocaleString([], { timeStyle: 'short', dateStyle: 'short' })}
                      </span>
                    </div>
                    <p className="mt-1">{c.body}</p>
                  </div>
                ))
              )}
            </div>

            {canEdit && (
              <form onSubmit={handleAddComment} className="space-y-2 border-t border-slate-100 pt-3">
                <textarea
                  required
                  rows={2}
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Ask a question or leave a note…"
                  className={inputCls}
                />
                <div className="flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-red-700">
                    <input
                      type="checkbox"
                      checked={flagQuestion}
                      onChange={(e) => setFlagQuestion(e.target.checked)}
                      className="h-4 w-4 accent-red-600"
                    />
                    Flag as &quot;Question this&quot;
                  </label>
                  <Button type="submit" size="sm" loading={busy}>
                    Post
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
