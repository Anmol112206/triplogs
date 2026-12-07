import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  History,
  Lock,
  MapPin,
  MessageCircle,
  Navigation,
  Plus,
  Shield,
  Ticket,
  Trash2,
  UserMinus,
  Users,
  Vote,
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
import { buildWhatsAppRallyUrl } from '../../lib/export';
import { computeLeaveResplitPreview, formatMinor } from '../../lib/money';
import type {
  Member,
  TravelMode,
  VaultAttachment,
} from '../../types/domain';

function ageLabel(iso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 1) return 'just now';
  if (mins === 1) return '1m ago';
  return `${mins}m ago`;
}

function LiveLocationMap({
  locations,
  memberById,
}: {
  locations: TripBundle['liveLocations'];
  memberById: Map<string, Member>;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!ref.current || locations.length === 0) return;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }
    const map = L.map(ref.current, { scrollWheelZoom: false });
    mapRef.current = map;
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    const pts: L.LatLngTuple[] = [];
    for (const loc of locations) {
      pts.push([loc.lat, loc.lng]);
      const name = memberById.get(loc.memberId)?.displayName ?? 'Member';
      L.circleMarker([loc.lat, loc.lng], {
        radius: 8,
        color: '#0f766e',
        fillColor: '#14b8a6',
        fillOpacity: 0.9,
      })
        .bindPopup(`${name} (${ageLabel(loc.updatedAt)})`)
        .addTo(map);
    }
    if (pts.length) {
      map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
    }
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [locations, memberById]);

  if (locations.length === 0) return null;
  return <div ref={ref} className="h-48 w-full rounded-xl border border-slate-200 z-0" />;
}

export function GroupTab({
  user,
  bundle,
  initialSubTab = 'approvals',
  vaultPrefillTarget,
  onClearVaultPrefill,
  onOpenAttachment,
  onRefresh,
}: {
  user: AppUser;
  bundle: TripBundle;
  initialSubTab?: 'approvals' | 'vault' | 'polls' | 'rally' | 'members';
  vaultPrefillTarget?: { stopId?: string; legId?: string } | null;
  onClearVaultPrefill?: () => void;
  onOpenAttachment: (att: VaultAttachment) => void;
  onRefresh: () => void;
}) {
  const {
    trip,
    members,
    stops,
    legs,
    expenses,
    changeRequests,
    auditLog,
    attachments,
    polls,
    rallyPins,
    liveLocations,
    myMemberId,
  } = bundle;

  const me = members.find((m) => m.id === myMemberId);
  const isAdmin = me?.role === 'admin';
  const canEdit = Boolean(me?.isActive && trip.status === 'active');
  const memberById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );
  const stopById = useMemo(() => new Map(stops.map((s) => [s.id, s])), [stops]);
  const legLabel = (legId: string) => {
    const leg = legs.find((l) => l.id === legId);
    if (!leg) return 'Removed leg';
    return `${stopById.get(leg.fromStopId)?.place ?? '?'} → ${stopById.get(leg.toStopId)?.place ?? '?'}`;
  };

  const [subTab, setSubTab] = useState(initialSubTab);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Profile modal
  const [profileOpen, setProfileOpen] = useState(false);
  const [profName, setProfName] = useState(me?.displayName ?? '');
  const [profUpi, setProfUpi] = useState('');

  // Leave modal
  const [leaveTarget, setLeaveTarget] = useState<Member | null>(null);
  const [leaveAtLocal, setLeaveAtLocal] = useState('');

  // Vault modal
  const [vaultOpen, setVaultOpen] = useState(false);
  const [vTitle, setVTitle] = useState('');
  const [vKind, setVKind] = useState<'text' | 'file'>('text');
  const [vText, setVText] = useState('');
  const [vFile, setVFile] = useState<File | null>(null);
  const [vTargetKey, setVTargetKey] = useState('none');
  const [vRestrict, setVRestrict] = useState(false);
  const [vAllowedIds, setVAllowedIds] = useState<string[]>([]);

  useEffect(() => {
    if (vaultPrefillTarget) {
      setSubTab('vault');
      if (vaultPrefillTarget.stopId) setVTargetKey(`stop:${vaultPrefillTarget.stopId}`);
      else if (vaultPrefillTarget.legId) setVTargetKey(`leg:${vaultPrefillTarget.legId}`);
      else setVTargetKey('none');
      setVaultOpen(true);
      onClearVaultPrefill?.();
    }
  }, [vaultPrefillTarget, onClearVaultPrefill]);

  // Poll modal
  const [pollOpen, setPollOpen] = useState(false);
  const [pQuestion, setPQuestion] = useState('');
  const [pHours, setPHours] = useState('12');
  const [pRouteAction, setPRouteAction] = useState<'none' | 'add_stop' | 'set_leg_mode'>('none');
  const [pAfterStopId, setPAfterStopId] = useState(stops[0]?.id ?? '');
  const [pNewPlace, setPNewPlace] = useState('');
  const [pLegId, setPLegId] = useState(legs[0]?.id ?? '');
  const [pLegMode, setPLegMode] = useState<TravelMode>('train');
  const [pExtraOptions, setPExtraOptions] = useState<string[]>(['Option A', 'Option B']);

  // Rally modal
  const [rallyOpen, setRallyOpen] = useState(false);
  const [rPlace, setRPlace] = useState('');
  const [rMinutes, setRMinutes] = useState('15');
  const [rNotes, setRNotes] = useState('');

  // Live location state (never on by default!)
  const [sharingLoc, setSharingLoc] = useState(
    liveLocations.some((l) => l.memberId === myMemberId),
  );

  useEffect(() => {
    setSharingLoc(liveLocations.some((l) => l.memberId === myMemberId));
  }, [liveLocations, myMemberId]);

  const pendingRequests = changeRequests.filter((c) => c.status === 'pending');

  // Re-split preview when marking a member as left
  const leavePreview = useMemo(() => {
    if (!leaveTarget || !leaveAtLocal) return [];
    const ms = Date.parse(leaveAtLocal);
    if (!Number.isFinite(ms)) return [];
    return computeLeaveResplitPreview(
      expenses,
      leaveTarget.id,
      new Date(ms).toISOString(),
    );
  }, [leaveTarget, leaveAtLocal, expenses]);

  async function handleVoteRequest(reqId: string, decision: 'approve' | 'reject' | null) {
    setError(null);
    setBusy(true);
    try {
      await dataService.voteChangeRequest(user, trip.id, reqId, decision);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record vote.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await dataService.updateMyProfile(user, trip.id, profName, profUpi);
      setProfileOpen(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmLeave() {
    if (!leaveTarget) return;
    setBusy(true);
    setError(null);
    try {
      const iso = new Date(leaveAtLocal).toISOString();
      await dataService.markMemberLeft(user, trip.id, leaveTarget.id, iso);
      setLeaveTarget(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark member as left.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddVault(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const stopId = vTargetKey.startsWith('stop:') ? vTargetKey.slice(5) : null;
      const legId = vTargetKey.startsWith('leg:') ? vTargetKey.slice(4) : null;
      await dataService.addVaultAttachment(user, trip.id, myMemberId, {
        stopId,
        legId,
        title: vTitle,
        kind: vKind,
        textContent: vKind === 'text' ? vText : null,
        file: vKind === 'file' ? vFile : null,
        allowedMemberIds: vRestrict ? vAllowedIds : null,
      });
      setVaultOpen(false);
      setVTitle('');
      setVText('');
      setVFile(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save booking.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePoll(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const closesAt = new Date(
        Date.now() + Math.max(1, Number(pHours) || 12) * 3600 * 1000,
      ).toISOString();

      let options: Array<{
        label: string;
        actionType: 'none' | 'add_stop' | 'set_leg_mode';
        actionPayload: Record<string, unknown> | null;
      }>;

      if (pRouteAction === 'add_stop') {
        options = [
          {
            label: `Add ${pNewPlace.trim() || 'new stop'} after ${stopById.get(pAfterStopId)?.place ?? 'stop'}`,
            actionType: 'add_stop',
            actionPayload: {
              after_stop_id: pAfterStopId,
              place: pNewPlace.trim(),
            },
          },
          { label: 'No change to route', actionType: 'none', actionPayload: null },
        ];
      } else if (pRouteAction === 'set_leg_mode') {
        options = [
          {
            label: `Use ${pLegMode} for ${legLabel(pLegId)}`,
            actionType: 'set_leg_mode',
            actionPayload: { leg_id: pLegId, travel_mode: pLegMode },
          },
          { label: 'No change', actionType: 'none', actionPayload: null },
        ];
      } else {
        options = pExtraOptions
          .filter((o) => o.trim())
          .map((o) => ({ label: o.trim(), actionType: 'none', actionPayload: null }));
      }

      if (options.length < 2 || options.length > 6) {
        throw new Error('Provide between 2 and 6 options.');
      }

      await dataService.createPoll(user, trip.id, {
        question: pQuestion,
        closesAt,
        options,
      });
      setPollOpen(false);
      setPQuestion('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create poll.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRally(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const meetAt = new Date(
        Date.now() + Math.max(1, Number(rMinutes) || 15) * 60 * 1000,
      ).toISOString();
      await dataService.createRallyPin(user, trip.id, myMemberId, {
        place: rPlace,
        meetAt,
        notes: rNotes.trim() || null,
      });
      setRallyOpen(false);
      setRPlace('');
      setRNotes('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post rally pin.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleLiveLocation() {
    setError(null);
    if (sharingLoc) {
      setBusy(true);
      try {
        await dataService.stopLiveLocation(user, trip.id, myMemberId);
        setSharingLoc(false);
        onRefresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not stop sharing.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          await dataService.shareLiveLocation(
            user,
            trip.id,
            myMemberId,
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy ?? null,
          );
          setSharingLoc(true);
          onRefresh();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not publish location.');
        } finally {
          setBusy(false);
        }
      },
      (geoErr) => {
        setBusy(false);
        setError(
          `Location permission denied or unavailable (${geoErr.message}). You can still use Rally Pins without sharing GPS.`,
        );
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  const joinLink = `${window.location.origin}/join/${trip.joinCode}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'approvals', label: `Trust & Log (${pendingRequests.length})`, icon: Shield },
            { id: 'vault', label: `Vault (${attachments.length})`, icon: Ticket },
            { id: 'polls', label: `Polls (${polls.length})`, icon: Vote },
            { id: 'rally', label: 'Rally & Map', icon: Navigation },
            { id: 'members', label: `Members (${members.length})`, icon: Users },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition ${
                subTab === t.id
                  ? 'bg-teal-700 text-white'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {error && <ErrorState message={error} />}

      {/* 1. APPROVALS & AUDIT LOG */}
      {subTab === 'approvals' && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-base font-bold text-slate-900">
              Expense Change Requests
            </h3>
            {changeRequests.length === 0 ? (
              <EmptyState
                title="No change requests"
                description="Edits to amount, payer, date, or splits on shared expenses appear here for affected members to approve."
              />
            ) : (
              <div className="space-y-2.5">
                {changeRequests.map((req) => {
                  const exp = expenses.find((e) => e.id === req.expenseId);
                  const requester = memberById.get(req.requestedByMemberId);
                  const amAffected = req.affectedMemberIds.includes(myMemberId);
                  const myVote = req.approvals.find((a) => a.memberId === myMemberId);
                  const hoursOld =
                    (Date.now() - Date.parse(req.createdAt)) / (1000 * 3600);

                  return (
                    <div
                      key={req.id}
                      className="space-y-2 rounded-xl border border-slate-200 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            tone={
                              req.status === 'approved'
                                ? 'emerald'
                                : req.status === 'rejected' || req.status === 'cancelled'
                                  ? 'red'
                                  : 'amber'
                            }
                          >
                            {req.status}
                          </Badge>
                          <span className="text-sm font-semibold text-slate-900">
                            {req.requestType.toUpperCase()}: {exp?.title ?? 'Expense'}
                          </span>
                        </div>
                        <span className="text-xs text-slate-500">
                          by {requester?.displayName ?? 'Member'}
                        </span>
                      </div>

                      {req.requestType === 'edit' && exp && (
                        <div className="text-xs text-slate-700">
                          {formatMinor(exp.amountMinor, trip.currency)} →{' '}
                          <strong>
                            {formatMinor(req.proposedPayload.amountMinor, trip.currency)}
                          </strong>
                          {' · '}Payer:{' '}
                          {memberById.get(req.proposedPayload.payerId)?.displayName ?? '?'}
                        </div>
                      )}
                      {req.reason && (
                        <p className="text-xs italic text-slate-600">&quot;{req.reason}&quot;</p>
                      )}

                      <div className="flex flex-wrap gap-1 text-[11px] text-slate-600">
                        <span>
                          Worse off:{' '}
                          {req.worseOffMemberIds.length > 0
                            ? req.worseOffMemberIds
                                .map((id) => memberById.get(id)?.displayName ?? id)
                                .join(', ')
                            : 'None'}
                        </span>
                        <span>·</span>
                        <span>
                          Approvals:{' '}
                          {req.approvals.filter((a) => a.decision === 'approve').length}/
                          {req.affectedMemberIds.length}
                        </span>
                        {req.status === 'pending' && hoursOld >= 24 && (
                          <Badge tone="teal">24h majority rule active</Badge>
                        )}
                      </div>

                      {req.status === 'pending' && amAffected && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            size="sm"
                            onClick={() => handleVoteRequest(req.id, 'approve')}
                            loading={busy}
                            variant={myVote?.decision === 'approve' ? 'primary' : 'outline'}
                          >
                            <Check className="h-4 w-4" />
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => handleVoteRequest(req.id, 'reject')}
                            loading={busy}
                          >
                            <X className="h-4 w-4" />
                            Reject
                          </Button>
                          {hoursOld >= 24 && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleVoteRequest(req.id, null)}
                              loading={busy}
                            >
                              <Clock className="h-4 w-4" />
                              Check 24h Majority
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="space-y-3">
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <History className="h-4 w-4 text-teal-700" />
              Immutable Activity Log
            </h3>
            <div className="max-h-80 space-y-1.5 overflow-y-auto">
              {auditLog.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-900">
                      {entry.actorMemberId
                        ? memberById.get(entry.actorMemberId)?.displayName ?? 'Member'
                        : 'System'}
                    </span>{' '}
                    <span className="font-mono text-teal-800">{entry.action}</span>{' '}
                    <span className="text-slate-500">({entry.entityType})</span>
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {new Date(entry.createdAt).toLocaleString([], {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* 2. TICKET & BOOKING VAULT */}
      {subTab === 'vault' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">Ticket &amp; Booking Vault</h3>
              <p className="text-xs text-slate-500">
                Private PNRs, PDFs, and vouchers (5 MB max) with per-booking access control.
              </p>
            </div>
            {canEdit && (
              <Button size="sm" onClick={() => setVaultOpen(true)}>
                <Plus className="h-4 w-4" />
                Add Booking
              </Button>
            )}
          </div>

          {attachments.length === 0 ? (
            <EmptyState
              icon={<Ticket className="h-9 w-9" />}
              title="No bookings saved yet"
              description="Attach train PNRs, flight tickets, or hotel vouchers to stops or travel legs for offline-ready gate access."
            />
          ) : (
            <div className="space-y-2.5">
              {attachments.map((att) => {
                const isUnlinked = !att.stopId && !att.legId;
                const linkedLabel = att.stopId
                  ? `Stop: ${stopById.get(att.stopId)?.place ?? 'Unknown'}`
                  : att.legId
                    ? `Leg: ${legLabel(att.legId)}`
                    : 'Unlinked booking';
                const canDelete =
                  att.uploadedByMemberId === myMemberId || isAdmin;

                return (
                  <Card key={att.id} className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <FileText className="h-4 w-4 text-teal-700" />
                        <span className="text-sm font-semibold text-slate-900">
                          {att.title}
                        </span>
                        <Badge tone={isUnlinked ? 'amber' : 'teal'}>{linkedLabel}</Badge>
                        {att.allowedMemberIds && (
                          <Badge tone="slate">
                            <Lock className="h-3 w-3" />
                            Restricted ({att.allowedMemberIds.length})
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        Uploaded by{' '}
                        {memberById.get(att.uploadedByMemberId)?.displayName ?? 'Member'}
                      </p>
                    </div>

                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenAttachment(att)}
                      >
                        <ExternalLink className="h-4 w-4" />
                        Gate View
                      </Button>
                      {canDelete && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            dataService
                              .deleteVaultAttachment(user, trip.id, att)
                              .then(onRefresh)
                              .catch((e) =>
                                setError(e instanceof Error ? e.message : 'Delete failed'),
                              )
                          }
                        >
                          <Trash2 className="h-4 w-4 text-red-600" />
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 3. IN-TRIP POLLS */}
      {subTab === 'polls' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">In-Trip Polls</h3>
              <p className="text-xs text-slate-500">
                Passes at ≥50% active member votes. Admin applies route winners once.
              </p>
            </div>
            {canEdit && (
              <Button size="sm" onClick={() => setPollOpen(true)}>
                <Plus className="h-4 w-4" />
                New Poll
              </Button>
            )}
          </div>

          {polls.length === 0 ? (
            <EmptyState
              icon={<Vote className="h-9 w-9" />}
              title="No polls yet"
              description="Create a poll to vote on adding a stop, switching travel mode, or dinner plans."
            />
          ) : (
            <div className="space-y-3">
              {polls.map((poll) => {
                const activeCount = members.filter((m) => m.isActive).length;
                const myVote = poll.votes.find((v) => v.memberId === myMemberId);
                const quorumMet = poll.votes.length * 2 >= activeCount;
                const closed =
                  poll.isClosed || Date.now() > Date.parse(poll.closesAt);

                return (
                  <Card key={poll.id} className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h4 className="text-base font-semibold text-slate-900">
                          {poll.question}
                        </h4>
                        <p className="text-xs text-slate-500">
                          {poll.votes.length}/{activeCount} active members voted ·{' '}
                          {closed
                            ? 'Closed'
                            : `Closes ${new Date(poll.closesAt).toLocaleString([], { timeStyle: 'short', dateStyle: 'short' })}`}
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        {quorumMet && <Badge tone="emerald">Quorum met</Badge>}
                        {poll.appliedOptionId && <Badge tone="teal">Applied to route</Badge>}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {poll.options.map((opt) => {
                        const count = poll.votes.filter(
                          (v) => v.optionId === opt.id,
                        ).length;
                        const pct =
                          poll.votes.length > 0
                            ? Math.round((count / poll.votes.length) * 100)
                            : 0;
                        const selected = myVote?.optionId === opt.id;

                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={closed || !me?.isActive}
                            onClick={() =>
                              dataService
                                .votePoll(user, trip.id, myMemberId, poll.id, opt.id)
                                .then(onRefresh)
                                .catch((e) =>
                                  setError(e instanceof Error ? e.message : 'Vote failed'),
                                )
                            }
                            className={`relative flex min-h-11 w-full items-center justify-between overflow-hidden rounded-xl border px-3 text-left text-sm transition ${
                              selected
                                ? 'border-teal-700 bg-teal-50 font-semibold text-teal-950'
                                : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <span className="z-10 flex items-center gap-2">
                              {selected && <Check className="h-4 w-4 text-teal-700" />}
                              {opt.label}
                            </span>
                            <span className="z-10 text-xs font-semibold">
                              {count} ({pct}%)
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {isAdmin && !poll.appliedOptionId && quorumMet && (
                      <Button
                        size="sm"
                        onClick={() =>
                          dataService
                            .applyPollWinner(user, trip.id, poll.id)
                            .then(onRefresh)
                            .catch((e) =>
                              setError(e instanceof Error ? e.message : 'Could not apply winner'),
                            )
                        }
                      >
                        Apply Winning Option to Route (1-Tap)
                      </Button>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 4. RALLY PIN & MUTUAL LIVE LOCATION */}
      {subTab === 'rally' && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  &quot;Meet Here&quot; Rally Pins
                </h3>
                <p className="text-xs text-slate-500">
                  Post a meeting point with countdown, quick replies, and WhatsApp share.
                </p>
              </div>
              {canEdit && (
                <Button size="sm" onClick={() => setRallyOpen(true)}>
                  <MapPin className="h-4 w-4" />
                  Post Rally Pin
                </Button>
              )}
            </div>

            {rallyPins.length === 0 ? (
              <EmptyState
                title="No active rally pins"
                description="Post a meetup spot like 'Jaipur Junction Gate 2 in 15 mins'."
              />
            ) : (
              <div className="space-y-2.5">
                {rallyPins.map((pin) => {
                  const minsLeft = Math.round(
                    (Date.parse(pin.meetAt) - Date.now()) / 60000,
                  );
                  const myResp = pin.responses.find((r) => r.memberId === myMemberId);
                  const waUrl = buildWhatsAppRallyUrl({
                    tripName: trip.name,
                    place: pin.place,
                    meetAtIso: pin.meetAt,
                    notes: pin.notes,
                    tripUrl: window.location.href,
                  });

                  return (
                    <div
                      key={pin.id}
                      className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/50 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold text-slate-900">{pin.place}</div>
                        <Badge tone={minsLeft > 0 ? 'teal' : 'slate'}>
                          {minsLeft > 0 ? `In ${minsLeft} mins` : 'Meet time reached'}
                        </Badge>
                      </div>
                      {pin.notes && <p className="text-xs text-slate-600">{pin.notes}</p>}
                      <div className="flex flex-wrap gap-1.5 text-xs">
                        {pin.responses.map((r) => (
                          <Badge
                            key={r.id}
                            tone={r.status === 'here' ? 'emerald' : 'amber'}
                          >
                            {memberById.get(r.memberId)?.displayName ?? 'Member'}:{' '}
                            {r.status === 'here' ? "I'm here" : 'On my way'}
                          </Badge>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          size="sm"
                          variant={myResp?.status === 'on_my_way' ? 'primary' : 'outline'}
                          onClick={() =>
                            dataService
                              .respondRallyPin(user, trip.id, myMemberId, pin.id, 'on_my_way')
                              .then(onRefresh)
                          }
                        >
                          On my way
                        </Button>
                        <Button
                          size="sm"
                          variant={myResp?.status === 'here' ? 'primary' : 'outline'}
                          onClick={() =>
                            dataService
                              .respondRallyPin(user, trip.id, myMemberId, pin.id, 'here')
                              .then(onRefresh)
                          }
                        >
                          I&apos;m here
                        </Button>
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 text-xs font-medium text-emerald-800"
                        >
                          <MessageCircle className="h-4 w-4" />
                          Share to WhatsApp
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Mutual Live Location */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Mutual Live Location
                </h3>
                <p className="text-xs text-slate-500">
                  Off by default. You only see others while you also share. Positions older than 15 minutes are hidden, no history is kept, and closing the trip erases all positions.
                </p>
              </div>
              {canEdit && (
                <Button
                  size="sm"
                  variant={sharingLoc ? 'danger' : 'primary'}
                  onClick={toggleLiveLocation}
                  loading={busy}
                >
                  <Navigation className="h-4 w-4" />
                  {sharingLoc ? 'Stop Sharing (Erase)' : 'Share My Location'}
                </Button>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600">
              <strong>Browser limit:</strong> A web app cannot reliably update location or send push alerts while closed or in the background. Keep this tab open while coordinating a meetup.
            </div>

            {sharingLoc && (
              <>
                <LiveLocationMap locations={liveLocations} memberById={memberById} />
                <div className="space-y-1.5">
                  {liveLocations.map((loc) => (
                    <div
                      key={loc.memberId}
                      className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs"
                    >
                      <span className="font-semibold text-slate-900">
                        {memberById.get(loc.memberId)?.displayName ?? 'Member'}
                      </span>
                      <span className="text-slate-600">
                        Updated {ageLabel(loc.updatedAt)}
                        {loc.accuracyMeters
                          ? ` (±${Math.round(loc.accuracyMeters)}m)`
                          : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      {/* 5. MEMBERS & INVITE SETTINGS */}
      {subTab === 'members' && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-base font-bold text-slate-900">Invite Friends</h3>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3">
              <div>
                <div className="text-xs text-slate-500">Join Code</div>
                <div className="font-mono text-lg font-bold tracking-widest text-teal-800">
                  {trip.joinCode}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(joinLink);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1500);
                }}
              >
                <Copy className="h-4 w-4" />
                {copiedCode ? 'Link Copied!' : 'Copy Invite Link'}
              </Button>
            </div>
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Trip Members</h3>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setProfName(me?.displayName ?? '');
                  setProfUpi('');
                  setProfileOpen(true);
                }}
              >
                Edit My Name / UPI
              </Button>
            </div>

            <div className="divide-y divide-slate-100">
              {members.map((m) => {
                const canMarkLeft =
                  m.isActive &&
                  trip.status === 'active' &&
                  (m.id === myMemberId || isAdmin);

                return (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-900">
                        {m.displayName}
                        {m.id === myMemberId && <Badge tone="teal">You</Badge>}
                        <Badge tone={m.role === 'admin' ? 'emerald' : 'slate'}>
                          {m.role}
                        </Badge>
                        {!m.isActive && <Badge tone="red">Left</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {m.eligibleFrom
                          ? `Eligible from ${new Date(m.eligibleFrom).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`
                          : 'Eligible from trip start'}
                        {m.leftAt &&
                          ` · Left ${new Date(m.leftAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`}
                        {m.upiId && ` · UPI: ${m.upiId}`}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {isAdmin && m.isActive && m.id !== myMemberId && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            dataService
                              .setMemberRole(
                                user,
                                trip.id,
                                m.id,
                                m.role === 'admin' ? 'member' : 'admin',
                              )
                              .then(onRefresh)
                              .catch((e) =>
                                setError(e instanceof Error ? e.message : 'Role update failed'),
                              )
                          }
                        >
                          {m.role === 'admin' ? 'Make Member' : 'Make Admin'}
                        </Button>
                      )}

                      {canMarkLeft && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const d = new Date();
                            d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
                            setLeaveTarget(m);
                            setLeaveAtLocal(d.toISOString().slice(0, 16));
                          }}
                        >
                          <UserMinus className="h-4 w-4 text-red-600" />
                          {m.id === myMemberId ? 'Leave Trip' : 'Mark Left'}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* Edit Profile Modal */}
      <Modal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="My Trip Profile & UPI"
      >
        <form onSubmit={handleSaveProfile} className="space-y-3">
          <div>
            <InputLabel htmlFor="prof-name">Display name</InputLabel>
            <input
              id="prof-name"
              required
              value={profName}
              onChange={(e) => setProfName(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <InputLabel htmlFor="prof-upi">UPI ID (masked until someone pays you)</InputLabel>
            <input
              id="prof-upi"
              value={profUpi}
              onChange={(e) => setProfUpi(e.target.value)}
              placeholder="name@okaxis"
              className={inputCls}
            />
          </div>
          <Button type="submit" loading={busy} className="w-full">
            Save Profile
          </Button>
        </form>
      </Modal>

      {/* Mark Member Left Preview Modal */}
      <Modal
        open={Boolean(leaveTarget)}
        onClose={() => setLeaveTarget(null)}
        title={
          leaveTarget
            ? `Mark ${leaveTarget.displayName} as Left`
            : 'Mark Member Left'
        }
      >
        {leaveTarget && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              {leaveTarget.displayName} will not be charged for expenses after this time, and live location sharing will be erased.
            </p>
            <div>
              <InputLabel htmlFor="leave-time">Exit date &amp; time</InputLabel>
              <input
                id="leave-time"
                type="datetime-local"
                value={leaveAtLocal}
                disabled={!isAdmin || leaveTarget.id === myMemberId}
                onChange={(e) => setLeaveAtLocal(e.target.value)}
                className={inputCls}
              />
              {(!isAdmin || leaveTarget.id === myMemberId) && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Only another admin can set an earlier exit time.
                </p>
              )}
            </div>

            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-semibold text-slate-800">
                Before &amp; After Re-Split Preview ({leavePreview.length} affected expense(s))
              </div>
              {leavePreview.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No existing expenses after this exit time need re-splitting.
                </p>
              ) : (
                leavePreview.map((item) => (
                  <div
                    key={item.expenseId}
                    className="rounded-lg bg-white p-2 text-xs border border-slate-200"
                  >
                    <div className="font-semibold text-slate-900">
                      {item.title} ({formatMinor(item.amountMinor, trip.currency)})
                    </div>
                    <div className="text-slate-600">
                      New split:{' '}
                      {item.newShares
                        .map(
                          (s) =>
                            `${memberById.get(s.memberId)?.displayName ?? '?'}: ${formatMinor(s.amountMinor, trip.currency)}`,
                        )
                        .join(', ')}
                    </div>
                    {item.needsReview && (
                      <Badge tone="amber">Flagged for review</Badge>
                    )}
                  </div>
                ))
              )}
            </div>

            <Button
              variant="danger"
              onClick={handleConfirmLeave}
              loading={busy}
              className="w-full"
            >
              Confirm Exit &amp; Re-Split
            </Button>
          </div>
        )}
      </Modal>

      {/* Add Vault Booking Modal */}
      <Modal
        open={vaultOpen}
        onClose={() => setVaultOpen(false)}
        title="Add Ticket / Booking to Vault"
      >
        <form onSubmit={handleAddVault} className="space-y-3">
          <div>
            <InputLabel htmlFor="v-title">Booking title</InputLabel>
            <input
              id="v-title"
              required
              value={vTitle}
              onChange={(e) => setVTitle(e.target.value)}
              placeholder="e.g., Shatabdi Express PNR"
              className={inputCls}
            />
          </div>
          <div>
            <InputLabel htmlFor="v-target">Link to stop or leg</InputLabel>
            <select
              id="v-target"
              value={vTargetKey}
              onChange={(e) => setVTargetKey(e.target.value)}
              className={inputCls}
            >
              <option value="none">General / Unlinked</option>
              {stops.map((s) => (
                <option key={s.id} value={`stop:${s.id}`}>
                  Stop: {s.place}
                </option>
              ))}
              {legs.map((l) => (
                <option key={l.id} value={`leg:${l.id}`}>
                  Leg: {legLabel(l.id)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            {(['text', 'file'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setVKind(k)}
                className={`flex-1 min-h-10 rounded-xl text-xs font-semibold ${
                  vKind === k
                    ? 'bg-teal-700 text-white'
                    : 'border border-slate-200 bg-white text-slate-700'
                }`}
              >
                {k === 'text' ? 'PNR / Booking Code' : 'PDF or Image (<= 5 MB)'}
              </button>
            ))}
          </div>
          {vKind === 'text' ? (
            <div>
              <InputLabel htmlFor="v-text">PNR / Voucher details</InputLabel>
              <textarea
                id="v-text"
                required
                rows={3}
                value={vText}
                onChange={(e) => setVText(e.target.value)}
                placeholder="PNR: 28419024 · Coach B4, Seats 12-15"
                className={inputCls}
              />
            </div>
          ) : (
            <div>
              <InputLabel htmlFor="v-file">Select file (PDF or Image, max 5 MB)</InputLabel>
              <input
                id="v-file"
                type="file"
                required
                accept="image/*,.pdf"
                onChange={(e) => setVFile(e.target.files?.[0] ?? null)}
                className={inputCls}
              />
            </div>
          )}

          <div className="space-y-1.5 rounded-xl border border-slate-200 p-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={vRestrict}
                onChange={(e) => {
                  setVRestrict(e.target.checked);
                  if (e.target.checked && vAllowedIds.length === 0) {
                    setVAllowedIds([myMemberId]);
                  }
                }}
                className="h-4 w-4 accent-teal-700"
              />
              Restrict visibility to specific people (default: everyone on trip)
            </label>
            {vRestrict && (
              <div className="flex flex-wrap gap-2 pt-1">
                {members.map((m) => (
                  <label key={m.id} className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={vAllowedIds.includes(m.id)}
                      onChange={() =>
                        setVAllowedIds((prev) =>
                          prev.includes(m.id)
                            ? prev.filter((id) => id !== m.id)
                            : [...prev, m.id],
                        )
                      }
                      className="h-4 w-4 accent-teal-700"
                    />
                    {m.displayName}
                  </label>
                ))}
              </div>
            )}
          </div>

          <Button type="submit" loading={busy} className="w-full">
            Save to Private Vault
          </Button>
        </form>
      </Modal>

      {/* New Poll Modal */}
      <Modal open={pollOpen} onClose={() => setPollOpen(false)} title="Create In-Trip Poll">
        <form onSubmit={handleCreatePoll} className="space-y-3">
          <div>
            <InputLabel htmlFor="p-q">Question</InputLabel>
            <input
              id="p-q"
              required
              value={pQuestion}
              onChange={(e) => setPQuestion(e.target.value)}
              placeholder="e.g., Add Ajmer stop after Jaipur?"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <InputLabel htmlFor="p-type">Poll type</InputLabel>
              <select
                id="p-type"
                value={pRouteAction}
                onChange={(e) =>
                  setPRouteAction(e.target.value as 'none' | 'add_stop' | 'set_leg_mode')
                }
                className={inputCls}
              >
                <option value="none">General group poll</option>
                <option value="add_stop">Route: Add a stop</option>
                <option value="set_leg_mode">Route: Set leg mode</option>
              </select>
            </div>
            <div>
              <InputLabel htmlFor="p-hrs">Closes in (hours)</InputLabel>
              <input
                id="p-hrs"
                type="number"
                min={1}
                max={168}
                value={pHours}
                onChange={(e) => setPHours(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          {pRouteAction === 'add_stop' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <InputLabel htmlFor="p-after">Insert after stop</InputLabel>
                <select
                  id="p-after"
                  value={pAfterStopId}
                  onChange={(e) => setPAfterStopId(e.target.value)}
                  className={inputCls}
                >
                  {stops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.place}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <InputLabel htmlFor="p-newplace">New stop name</InputLabel>
                <input
                  id="p-newplace"
                  required
                  value={pNewPlace}
                  onChange={(e) => setPNewPlace(e.target.value)}
                  placeholder="Ajmer"
                  className={inputCls}
                />
              </div>
            </div>
          )}

          {pRouteAction === 'set_leg_mode' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <InputLabel htmlFor="p-leg">Target leg</InputLabel>
                <select
                  id="p-leg"
                  value={pLegId}
                  onChange={(e) => setPLegId(e.target.value)}
                  className={inputCls}
                >
                  {legs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {legLabel(l.id)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <InputLabel htmlFor="p-mode">Proposed mode</InputLabel>
                <select
                  id="p-mode"
                  value={pLegMode}
                  onChange={(e) => setPLegMode(e.target.value as TravelMode)}
                  className={inputCls}
                >
                  {(['car', 'bus', 'train', 'flight', 'bike', 'walking'] as const).map(
                    (m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>
          )}

          {pRouteAction === 'none' && (
            <div className="space-y-2">
              <InputLabel>Options (2 to 6)</InputLabel>
              {pExtraOptions.map((opt, idx) => (
                <div key={idx} className="flex gap-2">
                  <input
                    required
                    value={opt}
                    onChange={(e) => {
                      const next = [...pExtraOptions];
                      next[idx] = e.target.value;
                      setPExtraOptions(next);
                    }}
                    className={inputCls}
                  />
                  {pExtraOptions.length > 2 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setPExtraOptions((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              {pExtraOptions.length < 6 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPExtraOptions((prev) => [...prev, ''])}
                >
                  + Add Option
                </Button>
              )}
            </div>
          )}

          <Button type="submit" loading={busy} className="w-full">
            Publish Poll
          </Button>
        </form>
      </Modal>

      {/* Post Rally Pin Modal */}
      <Modal
        open={rallyOpen}
        onClose={() => setRallyOpen(false)}
        title="Post 'Meet Here' Rally Pin"
      >
        <form onSubmit={handleCreateRally} className="space-y-3">
          <div>
            <InputLabel htmlFor="r-place">Meeting place</InputLabel>
            <input
              id="r-place"
              required
              value={rPlace}
              onChange={(e) => setRPlace(e.target.value)}
              placeholder="Jaipur Junction Gate 2"
              className={inputCls}
            />
          </div>
          <div>
            <InputLabel htmlFor="r-mins">Meet in (minutes)</InputLabel>
            <input
              id="r-mins"
              type="number"
              min={1}
              max={1440}
              value={rMinutes}
              onChange={(e) => setRMinutes(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <InputLabel htmlFor="r-notes">Notes (optional)</InputLabel>
            <input
              id="r-notes"
              value={rNotes}
              onChange={(e) => setRNotes(e.target.value)}
              placeholder="Near ticket counter"
              className={inputCls}
            />
          </div>
          <Button type="submit" loading={busy} className="w-full">
            Post Rally Banner
          </Button>
        </form>
      </Modal>
    </div>
  );
}

/**
 * Large Gate-View Modal for Ticket & Booking Vault items (shared by Route & Group tabs).
 */
export function VaultViewerModal({
  user,
  tripId,
  attachment,
  onClose,
}: {
  user: AppUser;
  tripId: string;
  attachment: VaultAttachment | null;
  onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setUrl(null);
      setErr(null);
      if (!attachment || attachment.kind !== 'file' || !attachment.storagePath) return;
      try {
        const signed = await dataService.getVaultFileUrl(
          user,
          tripId,
          attachment.storagePath,
        );
        if (active) setUrl(signed);
      } catch (e) {
        if (active) setErr(e instanceof Error ? e.message : 'Failed to load file.');
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [attachment, tripId, user]);

  return (
    <Modal
      open={Boolean(attachment)}
      onClose={onClose}
      title={attachment?.title ?? 'Booking'}
    >
      {attachment && (
        <div className="space-y-4">
          {err && <ErrorState message={err} />}
          {attachment.kind === 'text' ? (
            <div className="rounded-2xl border-2 border-teal-700 bg-teal-50 p-4 font-mono text-base font-bold text-slate-900 select-all">
              {attachment.textContent}
            </div>
          ) : url ? (
            <div className="space-y-3">
              {attachment.mimeType?.startsWith('image/') ? (
                <img
                  src={url}
                  alt={attachment.title}
                  className="max-h-[60vh] w-full rounded-xl border border-slate-200 object-contain"
                />
              ) : (
                <iframe
                  title={attachment.title}
                  src={url}
                  className="h-80 w-full rounded-xl border border-slate-200"
                />
              )}
              <a
                href={url}
                download={attachment.title}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Download className="h-4 w-4" />
                Download for Offline Gate Access
              </a>
            </div>
          ) : (
            !err && <p className="text-sm text-slate-500">Generating short-lived link…</p>
          )}
        </div>
      )}
    </Modal>
  );
}
