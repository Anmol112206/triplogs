import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  IndianRupee,
  MapPin,
  Receipt,
  RefreshCw,
  Shield,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  Badge,
  Button,
  ErrorState,
  LoadingState,
} from '../../components/ui';
import {
  dataService,
  switchSandboxPersona,
  type AppUser,
} from '../../lib/dataService';
import {
  listQueuedExpenses,
  markQueuedExpenseError,
  removeQueuedExpense,
  type QueuedExpense,
} from '../../lib/offlineQueue';
import type { VaultAttachment } from '../../types/domain';
import { BalancesTab } from './BalancesTab';
import { ExpensesTab } from './ExpensesTab';
import { GroupTab, VaultViewerModal } from './GroupTab';
import { RouteTab } from './RouteTab';

type TripTabId = 'route' | 'expenses' | 'balances' | 'group';

export function TripShell({
  user,
  tripId,
  onUserChanged,
  onBack,
}: {
  user: AppUser;
  tripId: string;
  onUserChanged: (u: AppUser) => void;
  onBack: () => void;
}) {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<TripTabId>('expenses');
  const [groupInitialSubTab, setGroupInitialSubTab] = useState<
    'approvals' | 'vault' | 'polls' | 'rally' | 'members'
  >('approvals');
  const [vaultPrefillTarget, setVaultPrefillTarget] = useState<{
    stopId?: string;
    legId?: string;
  } | null>(null);
  const [viewerAttachment, setViewerAttachment] =
    useState<VaultAttachment | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<QueuedExpense[]>([]);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const bundleQuery = useQuery({
    queryKey: ['trip-bundle', tripId, user.id, user.mode],
    queryFn: () => dataService.fetchTripBundle(user, tripId),
  });

  const refresh = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['trip-bundle', tripId] });
  }, [qc, tripId]);

  const reloadQueue = useCallback(async () => {
    const q = await listQueuedExpenses(tripId);
    setOfflineQueue(q);
    return q;
  }, [tripId]);

  const flushOfflineQueue = useCallback(async () => {
    if (!navigator.onLine) return;
    const items = await listQueuedExpenses(tripId);
    if (items.length === 0) return;
    let syncedAny = false;
    for (const item of items) {
      try {
        await dataService.addExpense(user, tripId, {
          clientId: item.clientId,
          title: item.title,
          amountMinor: item.amountMinor,
          category: item.category,
          occurredAt: item.occurredAt,
          payerId: item.payerId,
          splitType: item.splitType,
          isFixedCost: item.isFixedCost,
          notes: item.notes,
          receiptPath: null,
          shares: item.shares,
        });
        await removeQueuedExpense(item.clientId);
        syncedAny = true;
      } catch (err) {
        await markQueuedExpenseError(
          item.clientId,
          err instanceof Error ? err.message : 'Sync failed',
        );
      }
    }
    await reloadQueue();
    if (syncedAny) refresh();
  }, [tripId, user, reloadQueue, refresh]);

  useEffect(() => {
    reloadQueue().then(() => flushOfflineQueue());
    const onOnline = () => {
      setIsOnline(true);
      flushOfflineQueue();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [reloadQueue, flushOfflineQueue]);

  useEffect(() => {
    const unsub = dataService.subscribeTripRealtime(user, tripId, refresh);
    return unsub;
  }, [user, tripId, refresh]);

  if (bundleQuery.isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 p-4">
        <LoadingState message="Loading trip workspace…" />
      </div>
    );
  }

  if (bundleQuery.isError || !bundleQuery.data) {
    return (
      <div className="mx-auto max-w-lg space-y-4 p-4 pt-8">
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          Back to Trips
        </Button>
        <ErrorState
          message={
            bundleQuery.error instanceof Error
              ? bundleQuery.error.message
              : 'Could not load trip.'
          }
          onRetry={refresh}
        />
      </div>
    );
  }

  const bundle = bundleQuery.data;
  const { trip, members, changeRequests, payments, rallyPins, myMemberId } = bundle;
  const pendingApprovals = changeRequests.filter(
    (c) => c.status === 'pending' && c.affectedMemberIds.includes(myMemberId),
  ).length;
  const pendingIncomingPays = payments.filter(
    (p) => p.status === 'pending' && p.toMemberId === myMemberId,
  ).length;

  const latestRally = rallyPins.find(
    (r) => Date.parse(r.meetAt) > Date.now() - 2 * 3600 * 1000,
  );
  const rallyMins = latestRally
    ? Math.round((Date.parse(latestRally.meetAt) - Date.now()) / 60000)
    : 0;
  const myRallyResp = latestRally?.responses.find((r) => r.memberId === myMemberId);

  const navItems: Array<{
    id: TripTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'route', label: 'Route', icon: MapPin },
    {
      id: 'expenses',
      label: 'Expenses',
      icon: Receipt,
      badge: offlineQueue.length || undefined,
    },
    {
      id: 'balances',
      label: 'Balances',
      icon: IndianRupee,
      badge: pendingIncomingPays || undefined,
    },
    {
      id: 'group',
      label: 'Trust & Group',
      icon: Shield,
      badge: pendingApprovals || undefined,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-24 sm:pb-10">
      {/* Top App Bar */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to trips"
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                  {trip.name}
                </h1>
                <Badge tone={trip.status === 'active' ? 'emerald' : 'slate'}>
                  {trip.status}
                </Badge>
              </div>
              <div className="truncate text-[11px] text-slate-500">
                {trip.origin} → {trip.destination} · Code{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {trip.joinCode}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {!isOnline && (
              <Badge tone="amber">
                <WifiOff className="h-3 w-3" />
                Offline
              </Badge>
            )}
            <button
              type="button"
              onClick={() => {
                flushOfflineQueue();
                refresh();
              }}
              aria-label="Refresh trip data"
              className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <RefreshCw
                className={`h-4 w-4 ${bundleQuery.isFetching ? 'animate-spin text-teal-700' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Desktop Tab Bar */}
        <div className="mx-auto hidden max-w-5xl gap-2 px-4 pb-2 sm:flex">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold transition ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active ? 'bg-white text-teal-800' : 'bg-amber-500 text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-3 pt-4 sm:px-4">
        {user.mode === 'sandbox' && (
          <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            <span className="flex items-center gap-1.5">
              <Users className="h-4 w-4 text-amber-700" />
              Sandbox persona: <strong>{user.displayName}</strong>
            </span>
            <div className="flex flex-wrap gap-1">
              {members
                .filter((m) => m.userId)
                .slice(0, 4)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={async () => {
                      const next = await switchSandboxPersona(
                        m.displayName.split(' ')[0],
                      );
                      onUserChanged(next);
                      refresh();
                    }}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium ${
                      m.id === myMemberId
                        ? 'bg-amber-700 text-white'
                        : 'border border-amber-300 bg-white text-amber-900'
                    }`}
                  >
                    {m.displayName}
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* Active Rally Pin Banner */}
        {latestRally && (
          <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-teal-300 bg-teal-50 p-3 text-xs text-teal-950">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 font-bold">
                <MapPin className="h-4 w-4 text-teal-700" />
                Meet Here: {latestRally.place}
                <Badge tone="teal">
                  {rallyMins > 0 ? `${rallyMins}m left` : 'Now'}
                </Badge>
              </div>
              {latestRally.notes && <p className="text-teal-800">{latestRally.notes}</p>}
            </div>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant={myRallyResp?.status === 'on_my_way' ? 'primary' : 'outline'}
                onClick={() =>
                  dataService
                    .respondRallyPin(
                      user,
                      trip.id,
                      myMemberId,
                      latestRally.id,
                      'on_my_way',
                    )
                    .then(refresh)
                }
              >
                On my way
              </Button>
              <Button
                size="sm"
                variant={myRallyResp?.status === 'here' ? 'primary' : 'outline'}
                onClick={() =>
                  dataService
                    .respondRallyPin(
                      user,
                      trip.id,
                      myMemberId,
                      latestRally.id,
                      'here',
                    )
                    .then(refresh)
                }
              >
                I&apos;m here
              </Button>
            </div>
          </div>
        )}

        {activeTab === 'route' && (
          <RouteTab
            user={user}
            bundle={bundle}
            onRefresh={refresh}
            onOpenAttachment={(att) => setViewerAttachment(att)}
            onOpenVaultForTarget={(target) => {
              setVaultPrefillTarget(target);
              setGroupInitialSubTab('vault');
              setActiveTab('group');
            }}
          />
        )}

        {activeTab === 'expenses' && (
          <ExpensesTab
            user={user}
            bundle={bundle}
            offlineQueue={offlineQueue}
            onRefresh={refresh}
            onQueueChanged={reloadQueue}
          />
        )}

        {activeTab === 'balances' && (
          <BalancesTab user={user} bundle={bundle} onRefresh={refresh} />
        )}

        {activeTab === 'group' && (
          <GroupTab
            user={user}
            bundle={bundle}
            initialSubTab={groupInitialSubTab}
            vaultPrefillTarget={vaultPrefillTarget}
            onClearVaultPrefill={() => setVaultPrefillTarget(null)}
            onOpenAttachment={(att) => setViewerAttachment(att)}
            onRefresh={refresh}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Trip sections"
        className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur sm:hidden"
      >
        <div className="grid grid-cols-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                  active ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute top-1.5 right-4 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      <VaultViewerModal
        user={user}
        tripId={trip.id}
        attachment={viewerAttachment}
        onClose={() => setViewerAttachment(null)}
      />
    </div>
  );
}
