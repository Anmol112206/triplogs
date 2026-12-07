# TripSplit

TripSplit is a collaborative, mobile-first multi-stop trip planner and shared expense ledger with tamper-resistant expense protection, minimum-transfer settlement, and payment confirmation tracking.

## Features Implemented

### Core Requirements
- **Trips & Group Membership**: Create trips with origin, destination, dates, currency, and optional budget; invite by shareable `/join/:code` link or 6-character code; anonymous guest sign-in with display name + Google sign-in & account linking.
- **Late Joiners & Early Leavers**: Members joining before the trip start date are eligible from the beginning (including advance bookings); later joiners are eligible from their join timestamp; members marked as left are not charged after their exit time, and later expenses are re-split atomically with a before-and-after preview.
- **Multi-Stop Route & Travel Modes**: Add, edit, delete, reorder (drag-and-drop and up/down buttons), and insert stops anywhere in the middle via `order_key`; optimistic `version` locking prevents concurrent overwrite loss; per-leg travel modes (`car`, `bus`, `train`, `flight`, `bike`, `walking`).
- **Quick-Add Expenses**: Mobile-first quick-add sheet with smart defaults (today → now, other dates → 12:00, payer → current user, eligible members preselected, ineligible members greyed out with reason), upfront fixed-cost flag, equal & exact splits, and category/status filters.
- **Live Balances, Close & Analysis**: Live net balances, admin trip close/reopen, Chart.js category breakdown, day-wise spending trend, paid-vs-consumed chart, and minimum-transfer settlement.

### P0 Trust & Payment Features
- **Expense Protection**: Direct edits and hard deletes on money tables are blocked by Postgres RLS. Non-money edits (title, category, notes) apply immediately and log; edits to amount, payer, date, or split—or removing/restoring a shared expense—open a change request requiring approval from everyone worse off (plus one non-requester), with a 24-hour majority rule and an immutable append-only `audit_log`.
- **Payment Hub & Incoming Tracker**: Reveal payee UPI ID only when opening the Pay screen (masked everywhere else), copy buttons for name/UPI ID/amount, browser-generated UPI QR code (`qrcode`), cash/bank transfer methods, idempotent `client_id` and duplicate reference checks, and payee-only confirmation before balances change. (No `upi://` intent buttons, per NPCI Sept 2026 clause 7.9.)

### P1 & P2 Extras
- **Ticket & Booking Vault**: Private `trip-vault` storage bucket and PNR/text notes (≤ 5 MB) linked to stops or legs, per-attachment member access rules, 2-tap Gate View, offline download button, and automatic preservation as "Unlinked bookings" if a stop/leg is removed.
- **In-Trip Polls Tied to Route**: 2–6 option polls with closing time, changeable single vote per member, ≥50% quorum check, and one-tap single-use admin route application (`add_stop` / `set_leg_mode`) with stale-route safety.
- **One-Tap WhatsApp Reminders & Exports**: Pre-filled `wa.me` settlement reminders and rally shares, plus CSV and printable PDF statements.
- **Meet Here Rally Pin & Mutual Live Location**: Countdown meetup banner with "On my way" / "I'm here" replies, plus opt-in mutual live location enforced by Postgres RLS (off by default, 15-minute expiry, no history, erased on switch-off/leave/close).
- **Route Map, Receipt Photos, Question Threads, Offline Queue & Budget Alerts**: Leaflet + OpenStreetMap route map (with list fallback), receipt attachments, "Question this" expense threads, IndexedDB offline expense queue with "Waiting to sync" badge, and 80% / 100% trip budget alerts.

## Money & Settlement Logic
- **Integer Minor Units**: All amounts are stored and computed in integer minor units (e.g. paise for INR).
- **Rounding**: Equal splits compute `floor(total / n)` and distribute `total % n` extra minor units one each from a deterministic per-expense rotation offset so shares always sum strictly to the total.
- **Net Balance**: `balance = paid - consumed + paymentsSent - paymentsReceived` (active expenses and confirmed payments only). All member balances always sum to `0`.
- **Minimum-Transfer Settlement**: For up to 16 unsettled members, bitmask dynamic programming finds the maximum partition into zero-sum subgroups (guaranteeing global minimum transfers = `n - maxGroups`), then matches biggest debtor with biggest creditor inside each group (greedy matching directly for `n > 16`).

## Tech Stack & Open-Source Libraries
- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS v4, TanStack Query, Lucide React
- **Backend / Database / Auth / Storage**: Supabase (Postgres, Row-Level Security, SECURITY DEFINER RPCs, Realtime, Storage) + Prisma CLI (`prisma/schema.prisma` & `prisma/migrations/`) for database schema and migrations
- **Charts, QR, Maps, Offline**: `chart.js` + `react-chartjs-2`, `qrcode`, `leaflet` (OpenStreetMap tiles & Nominatim geocoding on stop save), `idb`
- **Testing**: Vitest (`src/lib/money.test.ts`, `src/lib/localSandbox.test.ts`)

## Setup & Environment Variables

1. Copy `.env.example` values into:
   - `.env.local` (frontend Vite variables — safe public anon key only):
     ```env
     VITE_SUPABASE_URL=https://phzwjqjxraqarclzkwya.supabase.co
     VITE_SUPABASE_ANON_KEY=your-public-anon-key
     ```
   - `.env` (Prisma CLI variables — local only, never commit):
     ```env
     DATABASE_URL="postgresql://postgres.phzwjqjxraqarclzkwya:YOUR_DB_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true"
     DIRECT_URL="postgresql://postgres.phzwjqjxraqarclzkwya:YOUR_DB_PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"
     ```
   *(Verify your exact pooler host & port in Supabase Dashboard → Project Settings → Database → Connect → ORMs → Prisma.)*
2. Deploy all tables, constraints, RLS policies, private storage bucket, Realtime publication, and RPC functions to Supabase Postgres using Prisma:
   ```bash
   npm run db:validate
   npm run db:deploy
   ```
   Optional Prisma tools:
   ```bash
   npm run db:status
   npm run db:studio
   ```
3. In Supabase Authentication settings, enable **Anonymous Sign-Ins** and **Google** provider (do not use email magic links).
4. Run locally:
   ```bash
   npm install
   npm run typecheck
   npm test
   npm run build
   npm run dev
   ```
   *(If `VITE_SUPABASE_ANON_KEY` is blank, the app offers a Local Interactive Sandbox mode backed by `localStorage` + `BroadcastChannel` for instant single-browser/multi-tab testing.)*
