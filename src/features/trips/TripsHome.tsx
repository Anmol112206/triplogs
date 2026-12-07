import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Calendar,
  Compass,
  LogOut,
  MapPin,
  Plus,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  InputLabel,
  LoadingState,
  Modal,
  inputCls,
} from '../../components/ui';
import {
  dataService,
  linkGoogleAccount,
  signOutUser,
  switchSandboxPersona,
  type AppUser,
} from '../../lib/dataService';
import { parseMoneyInputToMinor } from '../../lib/money';
import type { CurrencyCode } from '../../types/domain';

const CURRENCIES: CurrencyCode[] = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'THB', 'AED', 'SGD'];

export function TripsHome({
  user,
  onUserChanged,
  onOpenTrip,
  initialJoinCode,
}: {
  user: AppUser;
  onUserChanged: (u: AppUser | null) => void;
  onOpenTrip: (tripId: string) => void;
  initialJoinCode?: string | null;
}) {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(Boolean(initialJoinCode));
  const [joinCode, setJoinCode] = useState(initialJoinCode ?? '');
  const [joinName, setJoinName] = useState(user.displayName);
  const [joinUpi, setJoinUpi] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create form state
  const today = new Date().toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 5 * 86400 * 1000).toISOString().slice(0, 10);
  const [tripName, setTripName] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(nextWeek);
  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [creatorName, setCreatorName] = useState(user.displayName);
  const [creatorUpi, setCreatorUpi] = useState('');
  const [budgetStr, setBudgetStr] = useState('');

  useEffect(() => {
    if (initialJoinCode) {
      setJoinCode(initialJoinCode);
      setJoinOpen(true);
    }
  }, [initialJoinCode]);

  const tripsQuery = useQuery({
    queryKey: ['my-trips', user.id, user.mode],
    queryFn: () => dataService.listMyTrips(user),
  });

  async function handleCreateTrip(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    if (endDate < startDate) {
      setActionError('End date must be on or after start date.');
      return;
    }
    const budgetMinor = budgetStr.trim()
      ? parseMoneyInputToMinor(budgetStr, currency)
      : null;
    if (budgetStr.trim() && (budgetMinor === null || budgetMinor <= 0)) {
      setActionError('Enter a valid positive budget amount.');
      return;
    }

    setBusy(true);
    try {
      const { tripId } = await dataService.createTrip(user, {
        name: tripName,
        origin,
        destination,
        startDate,
        endDate,
        currency,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
        displayName: creatorName || user.displayName,
        upiId: creatorUpi,
        budgetMinor,
      });
      await qc.invalidateQueries({ queryKey: ['my-trips'] });
      setCreateOpen(false);
      onOpenTrip(tripId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create trip.');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinTrip(e: React.FormEvent) {
    e.preventDefault();
    setActionError(null);
    setBusy(true);
    try {
      const { tripId } = await dataService.joinTripByCode(
        user,
        joinCode,
        joinName || user.displayName,
        joinUpi,
      );
      await qc.invalidateQueries({ queryKey: ['my-trips'] });
      setJoinOpen(false);
      onOpenTrip(tripId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to join trip.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSeedDemo() {
    setActionError(null);
    setBusy(true);
    try {
      const { tripId } = await dataService.seedDemoTrip(user);
      await qc.invalidateQueries({ queryKey: ['my-trips'] });
      onOpenTrip(tripId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not create demo trip.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePersonaSwitch(persona: string) {
    const next = await switchSandboxPersona(persona);
    onUserChanged(next);
    qc.invalidateQueries({ queryKey: ['my-trips'] });
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-bold text-slate-900">TripSplit</div>
              <div className="text-xs text-slate-500">
                Signed in as <span className="font-medium text-slate-800">{user.displayName}</span>
                {user.mode === 'sandbox' && ' · Sandbox'}
              </div>
            </div>
          </div>

          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              await signOutUser();
              onUserChanged(null);
            }}
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 pt-5">
        {user.isAnonymous && user.mode === 'supabase' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-950">
            <div>
              <span className="font-semibold">Using guest session.</span> Link Google so clearing your browser won&apos;t lose your trips.
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                linkGoogleAccount().catch((e) =>
                  setActionError(e instanceof Error ? e.message : 'Failed to link Google'),
                )
              }
            >
              Link Google
            </Button>
          </div>
        )}

        {user.mode === 'sandbox' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                <strong>Local Sandbox Mode:</strong> switch personas or open two tabs to test approvals &amp; payments.
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['Aman', 'Riya', 'Karan'].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handlePersonaSwitch(p)}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    user.displayName.toLowerCase() === p.toLowerCase()
                      ? 'bg-amber-700 text-white'
                      : 'bg-white text-amber-900 border border-amber-300 hover:bg-amber-100'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {actionError && <ErrorState message={actionError} />}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Button onClick={() => setCreateOpen(true)} className="w-full">
            <Plus className="h-4 w-4" />
            Create New Trip
          </Button>
          <Button variant="outline" onClick={() => setJoinOpen(true)} className="w-full">
            <Users className="h-4 w-4" />
            Join by Code
          </Button>
          <Button variant="secondary" onClick={handleSeedDemo} loading={busy} className="w-full">
            <Sparkles className="h-4 w-4 text-teal-700" />
            Copy Pre-filled Demo Trip
          </Button>
        </div>

        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Your Trips
          </h2>

          {tripsQuery.isLoading && <LoadingState message="Loading your trips…" />}

          {tripsQuery.isError && (
            <ErrorState
              message={
                tripsQuery.error instanceof Error
                  ? tripsQuery.error.message
                  : 'Failed to load trips'
              }
              onRetry={() => tripsQuery.refetch()}
            />
          )}

          {tripsQuery.data && tripsQuery.data.length === 0 && (
            <EmptyState
              icon={<MapPin className="h-10 w-10" />}
              title="No trips yet"
              description="Create your first multi-stop trip, join a friend's trip with a 6-character code, or copy the Rajasthan Demo Trip to explore the ledger."
              action={
                <Button onClick={handleSeedDemo} loading={busy}>
                  <Sparkles className="h-4 w-4" />
                  Launch Demo Trip
                </Button>
              }
            />
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {tripsQuery.data?.map((trip) => (
              <Card
                key={trip.id}
                className="flex flex-col justify-between gap-3 transition hover:border-teal-300"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900">{trip.name}</h3>
                    <div className="flex gap-1.5">
                      {trip.isDemo && <Badge tone="teal">Demo</Badge>}
                      <Badge tone={trip.status === 'active' ? 'emerald' : 'slate'}>
                        {trip.status === 'active' ? 'Active' : 'Closed'}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-sm text-slate-600">
                    <MapPin className="h-4 w-4 shrink-0 text-teal-700" />
                    <span>
                      {trip.origin} → {trip.destination}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Calendar className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {trip.startDate} to {trip.endDate} · {trip.currency} · Code{' '}
                      <span className="font-mono font-semibold text-slate-700">
                        {trip.joinCode}
                      </span>
                    </span>
                  </div>
                </div>
                <Button onClick={() => onOpenTrip(trip.id)} variant="outline" className="w-full">
                  Open Trip
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Card>
            ))}
          </div>
        </section>
      </main>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create a New Trip">
        <form onSubmit={handleCreateTrip} className="space-y-3">
          <div>
            <InputLabel htmlFor="c-name">Trip name</InputLabel>
            <input
              id="c-name"
              required
              value={tripName}
              onChange={(e) => setTripName(e.target.value)}
              placeholder="e.g., Goa Monsoon Escape"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <InputLabel htmlFor="c-origin">Origin</InputLabel>
              <input
                id="c-origin"
                required
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                placeholder="Mumbai"
                className={inputCls}
              />
            </div>
            <div>
              <InputLabel htmlFor="c-dest">Destination</InputLabel>
              <input
                id="c-dest"
                required
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="Goa"
                className={inputCls}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <InputLabel htmlFor="c-start">Start date</InputLabel>
              <input
                id="c-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <InputLabel htmlFor="c-end">End date</InputLabel>
              <input
                id="c-end"
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <InputLabel htmlFor="c-curr">Currency</InputLabel>
              <select
                id="c-curr"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className={inputCls}
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <InputLabel htmlFor="c-budget">Trip budget (optional)</InputLabel>
              <input
                id="c-budget"
                inputMode="decimal"
                value={budgetStr}
                onChange={(e) => setBudgetStr(e.target.value)}
                placeholder="e.g., 25000"
                className={inputCls}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <InputLabel htmlFor="c-me">Your name on trip</InputLabel>
              <input
                id="c-me"
                required
                value={creatorName}
                onChange={(e) => setCreatorName(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <InputLabel htmlFor="c-upi">Your UPI ID (optional)</InputLabel>
              <input
                id="c-upi"
                value={creatorUpi}
                onChange={(e) => setCreatorUpi(e.target.value)}
                placeholder="name@okaxis"
                className={inputCls}
              />
            </div>
          </div>
          <Button type="submit" loading={busy} className="w-full">
            Create Trip
          </Button>
        </form>
      </Modal>

      <Modal open={joinOpen} onClose={() => setJoinOpen(false)} title="Join an Existing Trip">
        <form onSubmit={handleJoinTrip} className="space-y-3">
          <div>
            <InputLabel htmlFor="j-code">6-character Join Code</InputLabel>
            <input
              id="j-code"
              required
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="e.g., DM4A9B"
              className={`${inputCls} font-mono uppercase tracking-wider`}
            />
          </div>
          <div>
            <InputLabel htmlFor="j-name">Your display name</InputLabel>
            <input
              id="j-name"
              required
              value={joinName}
              onChange={(e) => setJoinName(e.target.value)}
              placeholder="Neha"
              className={inputCls}
            />
          </div>
          <div>
            <InputLabel htmlFor="j-upi">Your UPI ID (optional, masked until paid)</InputLabel>
            <input
              id="j-upi"
              value={joinUpi}
              onChange={(e) => setJoinUpi(e.target.value)}
              placeholder="neha@okicici"
              className={inputCls}
            />
          </div>
          <Button type="submit" loading={busy} className="w-full">
            Join Trip
          </Button>
        </form>
      </Modal>
    </div>
  );
}
