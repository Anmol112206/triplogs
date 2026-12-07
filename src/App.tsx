import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoadingState } from './components/ui';
import { AuthScreen } from './features/auth/AuthScreen';
import { TripShell } from './features/trip/TripShell';
import { TripsHome } from './features/trips/TripsHome';
import { getCurrentUser, type AppUser } from './lib/dataService';
import { supabase } from './lib/supabase';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

function parseInitialRoute(): { joinCode: string | null; tripId: string | null } {
  const path = window.location.pathname;
  const joinMatch = /^\/join\/([A-Za-z0-9]+)/.exec(path);
  if (joinMatch) return { joinCode: joinMatch[1].toUpperCase(), tripId: null };
  const tripMatch = /^\/trip\/([A-Za-z0-9-]+)/.exec(path);
  if (tripMatch) return { joinCode: null, tripId: tripMatch[1] };
  return { joinCode: null, tripId: null };
}

function TripSplitApp() {
  const initial = parseInitialRoute();
  const [user, setUser] = useState<AppUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTripId, setActiveTripId] = useState<string | null>(initial.tripId);
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(initial.joinCode);

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((u) => {
        if (active) setUser(u);
      })
      .finally(() => {
        if (active) setCheckingAuth(false);
      });

    if (supabase) {
      const { data: sub } = supabase.auth.onAuthStateChange(() => {
        getCurrentUser().then((u) => {
          if (active) setUser(u);
        });
      });
      return () => {
        active = false;
        sub.subscription.unsubscribe();
      };
    }
    return () => {
      active = false;
    };
  }, []);

  function openTrip(id: string) {
    setActiveTripId(id);
    setPendingJoinCode(null);
    window.history.replaceState(null, '', `/trip/${id}`);
  }

  function backToTrips() {
    setActiveTripId(null);
    window.history.replaceState(null, '', '/');
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 p-4">
        <LoadingState message="Starting TripSplit…" />
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        pendingJoinCode={pendingJoinCode}
        onAuthenticated={(u) => setUser(u)}
      />
    );
  }

  if (activeTripId) {
    return (
      <TripShell
        user={user}
        tripId={activeTripId}
        onUserChanged={(u) => setUser(u)}
        onBack={backToTrips}
      />
    );
  }

  return (
    <TripsHome
      user={user}
      onUserChanged={(u) => setUser(u)}
      onOpenTrip={openTrip}
      initialJoinCode={pendingJoinCode}
    />
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TripSplitApp />
    </QueryClientProvider>
  );
}
