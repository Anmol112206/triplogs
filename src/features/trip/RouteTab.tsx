import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowDown,
  ArrowUp,
  Bike,
  Bus,
  Car,
  Edit2,
  Footprints,
  GripVertical,
  Map as MapIcon,
  MapPin,
  Paperclip,
  Plane,
  Plus,
  Train,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  InputLabel,
  Modal,
  inputCls,
} from '../../components/ui';
import { dataService, type AppUser, type TripBundle } from '../../lib/dataService';
import type { Stop, TravelMode, VaultAttachment } from '../../types/domain';

const TRAVEL_MODES: Array<{
  id: TravelMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'car', label: 'Car / Cab', icon: Car },
  { id: 'bus', label: 'Bus', icon: Bus },
  { id: 'train', label: 'Train', icon: Train },
  { id: 'flight', label: 'Flight', icon: Plane },
  { id: 'bike', label: 'Bike', icon: Bike },
  { id: 'walking', label: 'Walk', icon: Footprints },
];

async function geocodePlaceOnce(place: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(place)}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const arr = (await res.json()) as Array<{ lat: string; lon: string }>;
    if (!arr.length) return null;
    const lat = Number.parseFloat(arr[0].lat);
    const lng = Number.parseFloat(arr[0].lon);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  } catch {
    return null;
  }
}

function RouteLeafletMap({ stops }: { stops: Stop[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [mapError, setMapError] = useState(false);

  const coordsStops = stops.filter(
    (s): s is Stop & { lat: number; lng: number } =>
      s.lat !== null && s.lng !== null,
  );

  useEffect(() => {
    if (!containerRef.current || coordsStops.length === 0) return;
    try {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      const map = L.map(containerRef.current, { scrollWheelZoom: false });
      mapRef.current = map;
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);

      const latLngs: L.LatLngTuple[] = coordsStops.map((s) => [s.lat, s.lng]);
      coordsStops.forEach((s, idx) => {
        L.circleMarker([s.lat, s.lng], {
          radius: 7,
          color: '#0f766e',
          fillColor: '#14b8a6',
          fillOpacity: 0.9,
        })
          .bindPopup(`${idx + 1}. ${s.place}`)
          .addTo(map);
      });
      if (latLngs.length >= 2) {
        L.polyline(latLngs, { color: '#0f766e', weight: 3, dashArray: '6 4' }).addTo(map);
      }
      map.fitBounds(L.latLngBounds(latLngs), { padding: [24, 24], maxZoom: 11 });
    } catch {
      setMapError(true);
    }

    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [stops]);

  if (mapError) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
        Map unavailable right now — your route list below still works offline and online.
      </div>
    );
  }
  if (coordsStops.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
        Save stops to look up coordinates and display the route map.
      </div>
    );
  }
  return <div ref={containerRef} className="h-56 w-full rounded-xl border border-slate-200 z-0" />;
}

export function RouteTab({
  user,
  bundle,
  onRefresh,
  onOpenAttachment,
  onOpenVaultForTarget,
}: {
  user: AppUser;
  bundle: TripBundle;
  onRefresh: () => void;
  onOpenAttachment: (att: VaultAttachment) => void;
  onOpenVaultForTarget: (target: { stopId?: string; legId?: string }) => void;
}) {
  const { trip, stops, legs, attachments, members, myMemberId } = bundle;
  const me = members.find((m) => m.id === myMemberId);
  const canEdit = Boolean(me?.isActive && trip.status === 'active');

  const [showMap, setShowMap] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStop, setEditingStop] = useState<Stop | null>(null);
  const [insertOrderKey, setInsertOrderKey] = useState<number>(1000);
  const [place, setPlace] = useState('');
  const [arrivalAt, setArrivalAt] = useState('');
  const [departureAt, setDepartureAt] = useState('');
  const [stayDuration, setStayDuration] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  function openAddModal(orderKey: number) {
    setEditingStop(null);
    setInsertOrderKey(orderKey);
    setPlace('');
    setArrivalAt('');
    setDepartureAt('');
    setStayDuration('');
    setNotes('');
    setError(null);
    setModalOpen(true);
  }

  function openEditModal(stop: Stop) {
    setEditingStop(stop);
    setInsertOrderKey(stop.orderKey);
    setPlace(stop.place);
    setArrivalAt(stop.arrivalAt ? stop.arrivalAt.slice(0, 16) : '');
    setDepartureAt(stop.departureAt ? stop.departureAt.slice(0, 16) : '');
    setStayDuration(stop.stayDuration ?? '');
    setNotes(stop.notes ?? '');
    setError(null);
    setModalOpen(true);
  }

  async function handleSaveStop(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const geo =
        !editingStop || editingStop.place !== place.trim()
          ? await geocodePlaceOnce(place.trim())
          : null;
      await dataService.saveStop(user, trip.id, {
        stopId: editingStop?.id ?? null,
        orderKey: editingStop ? editingStop.orderKey : insertOrderKey,
        place,
        arrivalAt: arrivalAt ? new Date(arrivalAt).toISOString() : null,
        departureAt: departureAt ? new Date(departureAt).toISOString() : null,
        stayDuration: stayDuration.trim() || null,
        notes: notes.trim() || null,
        lat: geo?.lat ?? editingStop?.lat ?? null,
        lng: geo?.lng ?? editingStop?.lng ?? null,
        expectedVersion: editingStop?.version,
      });
      setModalOpen(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save stop.');
      onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteStop(stop: Stop) {
    setError(null);
    try {
      await dataService.deleteStop(user, trip.id, stop.id);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete stop.');
    }
  }

  async function moveStop(idx: number, dir: -1 | 1) {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= stops.length) return;
    const next = [...stops];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    try {
      await dataService.reorderStops(
        user,
        trip.id,
        next.map((s) => s.id),
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder stops.');
    }
  }

  async function handleDropOnStop(targetId: string) {
    if (!draggedId || draggedId === targetId) return;
    const fromIdx = stops.findIndex((s) => s.id === draggedId);
    const toIdx = stops.findIndex((s) => s.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...stops];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setDraggedId(null);
    try {
      await dataService.reorderStops(
        user,
        trip.id,
        next.map((s) => s.id),
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder stops.');
    }
  }

  async function handleModeChange(legId: string, mode: TravelMode, version: number) {
    setError(null);
    try {
      await dataService.updateLegMode(user, trip.id, legId, mode, version);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update travel mode.');
      onRefresh();
    }
  }

  const lastOrderKey = stops.length ? stops[stops.length - 1].orderKey : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Trip Route</h2>
          <p className="text-xs text-slate-500">
            Insert stops anywhere, drag or tap arrows to reorder, and set travel modes per leg.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowMap((v) => !v)}>
            <MapIcon className="h-4 w-4" />
            {showMap ? 'Hide Map' : 'Show Map'}
          </Button>
          {canEdit && (
            <Button size="sm" onClick={() => openAddModal(lastOrderKey + 1000)}>
              <Plus className="h-4 w-4" />
              Add Stop
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={onRefresh} />}

      {showMap && <RouteLeafletMap stops={stops} />}

      {stops.length === 0 ? (
        <EmptyState
          icon={<MapPin className="h-9 w-9" />}
          title="No stops added"
          description="Add your origin, stops, and destination to build the group route."
          action={
            canEdit && (
              <Button onClick={() => openAddModal(1000)}>
                <Plus className="h-4 w-4" />
                Add First Stop
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-2">
          {stops.map((stop, idx) => {
            const nextStop = stops[idx + 1] ?? null;
            const leg = nextStop
              ? legs.find(
                  (l) => l.fromStopId === stop.id && l.toStopId === nextStop.id,
                )
              : null;
            const stopBookings = attachments.filter((a) => a.stopId === stop.id);
            const legBookings = leg
              ? attachments.filter((a) => a.legId === leg.id)
              : [];

            return (
              <React.Fragment key={stop.id}>
                <div
                  draggable={canEdit}
                  onDragStart={() => setDraggedId(stop.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropOnStop(stop.id)}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      {canEdit && (
                        <div className="mt-1 cursor-grab text-slate-400" title="Drag to reorder">
                          <GripVertical className="h-4 w-4" />
                        </div>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white">
                            {idx + 1}
                          </span>
                          <h3 className="text-base font-semibold text-slate-900">
                            {stop.place}
                          </h3>
                          {idx === 0 && <Badge tone="teal">Origin</Badge>}
                          {idx === stops.length - 1 && stops.length > 1 && (
                            <Badge tone="emerald">Destination</Badge>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
                          {stop.arrivalAt && (
                            <span>
                              Arr: {new Date(stop.arrivalAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                            </span>
                          )}
                          {stop.departureAt && (
                            <span>
                              Dep: {new Date(stop.departureAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                            </span>
                          )}
                          {stop.stayDuration && <span>Stay: {stop.stayDuration}</span>}
                        </div>
                        {stop.notes && (
                          <p className="mt-1.5 text-sm text-slate-700">{stop.notes}</p>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {stopBookings.map((att) => (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() => onOpenAttachment(att)}
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                            >
                              <Paperclip className="h-3.5 w-3.5" />
                              {att.title}
                            </button>
                          ))}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onOpenVaultForTarget({ stopId: stop.id })}
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              <Plus className="h-3 w-3" />
                              Attach ticket
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label="Move stop up"
                          disabled={idx === 0}
                          onClick={() => moveStop(idx, -1)}
                          className="flex min-h-10 min-w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        >
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="Move stop down"
                          disabled={idx === stops.length - 1}
                          onClick={() => moveStop(idx, 1)}
                          className="flex min-h-10 min-w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                        >
                          <ArrowDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="Edit stop"
                          onClick={() => openEditModal(stop)}
                          className="flex min-h-10 min-w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
                        >
                          <Edit2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="Delete stop"
                          onClick={() => handleDeleteStop(stop)}
                          className="flex min-h-10 min-w-10 items-center justify-center rounded-xl text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {nextStop && (
                  <div className="ml-4 flex flex-wrap items-center justify-between gap-2 border-l-2 border-teal-200 pl-4 py-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {TRAVEL_MODES.map((m) => {
                        const Icon = m.icon;
                        const active = (leg?.travelMode ?? 'car') === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            disabled={!canEdit || !leg}
                            onClick={() =>
                              leg && handleModeChange(leg.id, m.id, leg.version)
                            }
                            className={`inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition ${
                              active
                                ? 'bg-teal-700 text-white shadow-xs'
                                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            {m.label}
                          </button>
                        );
                      })}
                      {legBookings.map((att) => (
                        <button
                          key={att.id}
                          type="button"
                          onClick={() => onOpenAttachment(att)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800"
                        >
                          <Paperclip className="h-3 w-3" />
                          {att.title}
                        </button>
                      ))}
                    </div>

                    {canEdit && (
                      <div className="flex gap-1.5">
                        {leg && (
                          <button
                            type="button"
                            onClick={() => onOpenVaultForTarget({ legId: leg.id })}
                            className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-dashed border-slate-300 bg-white px-2.5 text-xs text-slate-600 hover:bg-slate-50"
                          >
                            <Paperclip className="h-3 w-3" />
                            Leg ticket
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            openAddModal((stop.orderKey + nextStop.orderKey) / 2)
                          }
                          className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-teal-300 bg-white px-2.5 text-xs font-medium text-teal-800 hover:bg-teal-50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Insert stop here
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingStop ? `Edit Stop (v${editingStop.version})` : 'Add Route Stop'}
      >
        <form onSubmit={handleSaveStop} className="space-y-3">
          {error && <ErrorState message={error} />}
          <div>
            <InputLabel htmlFor="stop-place">Place / City</InputLabel>
            <input
              id="stop-place"
              required
              value={place}
              onChange={(e) => setPlace(e.target.value)}
              placeholder="e.g., Ajmer"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <InputLabel htmlFor="stop-arr">Arrival date &amp; time</InputLabel>
              <input
                id="stop-arr"
                type="datetime-local"
                value={arrivalAt}
                onChange={(e) => setArrivalAt(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <InputLabel htmlFor="stop-dep">Departure date &amp; time</InputLabel>
              <input
                id="stop-dep"
                type="datetime-local"
                value={departureAt}
                onChange={(e) => setDepartureAt(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>
          <div>
            <InputLabel htmlFor="stop-stay">Duration of stay</InputLabel>
            <input
              id="stop-stay"
              value={stayDuration}
              onChange={(e) => setStayDuration(e.target.value)}
              placeholder="e.g., 4 hours or 2 nights"
              className={inputCls}
            />
          </div>
          <div>
            <InputLabel htmlFor="stop-notes">Notes</InputLabel>
            <textarea
              id="stop-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Hotel name, meetup gate, or tips…"
              className={inputCls}
            />
          </div>
          <Button type="submit" loading={busy} className="w-full">
            {editingStop ? 'Save Stop Changes' : 'Add Stop to Route'}
          </Button>
        </form>
      </Modal>
    </div>
  );
}
