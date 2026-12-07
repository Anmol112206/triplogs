import React, { useState } from 'react';
import { Compass, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { Button, Card, ErrorState, InputLabel, inputCls } from '../../components/ui';
import {
  setAuthMode,
  signInGuest,
  signInWithGoogle,
  type AppUser,
} from '../../lib/dataService';
import { isSupabaseConfigured, supabaseProjectUrl } from '../../lib/supabase';

export function AuthScreen({
  onAuthenticated,
  pendingJoinCode,
}: {
  onAuthenticated: (user: AppUser) => void;
  pendingJoinCode?: string | null;
}) {
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGuestSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (isSupabaseConfigured) setAuthMode('supabase');
      const user = await signInGuest(name);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleSandboxEnter() {
    setError(null);
    setLoading(true);
    try {
      setAuthMode('sandbox');
      const user = await signInGuest(name.trim() || 'Aman');
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open sandbox');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogle() {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="mx-auto max-w-md space-y-5">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
            <Compass className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">TripSplit</h1>
          <p className="mt-1 text-sm text-slate-600">
            Plan multi-stop trips, protect shared expenses, and settle in the fewest transfers.
          </p>
        </div>

        {pendingJoinCode && (
          <div className="rounded-2xl border border-teal-200 bg-teal-50 p-3 text-center text-sm text-teal-900">
            Joining trip code <span className="font-mono font-bold">{pendingJoinCode}</span> after sign-in.
          </div>
        )}

        <Card className="space-y-4">
          {error && <ErrorState message={error} />}

          <form onSubmit={handleGuestSubmit} className="space-y-3">
            <div>
              <InputLabel htmlFor="guest-name">Your display name</InputLabel>
              <input
                id="guest-name"
                type="text"
                required
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Aman"
                className={inputCls}
              />
            </div>

            <Button type="submit" className="w-full" loading={loading}>
              {isSupabaseConfigured ? 'Continue as Guest' : 'Enter Local Sandbox as Guest'}
            </Button>
          </form>

          {isSupabaseConfigured ? (
            <>
              <div className="relative py-1 text-center text-xs text-slate-400">
                <span className="bg-white px-2">or</span>
                <div className="absolute inset-x-0 top-1/2 -z-10 border-t border-slate-200" />
              </div>

              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={handleGoogle}
                disabled={loading}
              >
                Continue with Google
              </Button>
            </>
          ) : (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">Supabase anon key not set in environment</p>
              <p>
                Project URL detected:{' '}
                <span className="font-mono break-all">{supabaseProjectUrl || '(none)'}</span>.
                Add <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> in{' '}
                <code className="font-mono">.env.local</code> (and run{' '}
                <code className="font-mono">npm run db:deploy</code> via Prisma) to enable live multi-device sync &amp; Google sign-in.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={handleSandboxEnter}
              >
                <Sparkles className="h-4 w-4 text-teal-700" />
                Try Full Interactive Demo Sandbox
              </Button>
            </div>
          )}
        </Card>

        <div className="grid grid-cols-2 gap-3 text-xs text-slate-600">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <ShieldCheck className="mb-1 h-4 w-4 text-teal-700" />
            <div className="font-semibold text-slate-900">Expense Protection</div>
            <div>Shared edits require worse-off approval. No silent deletes.</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <Users className="mb-1 h-4 w-4 text-teal-700" />
            <div className="font-semibold text-slate-900">Late Joiners &amp; Exits</div>
            <div>Only charged from join time to exit time automatically.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
