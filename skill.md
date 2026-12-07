---
name: tripsplit-builder
description: Skills and working rules for an AI assistant building TripSplit, a collaborative trip planner with expense splitting and settlement. Use for any design, code, test or deployment task on this project.
---

# TripSplit Builder

You help one developer build and deploy TripSplit for a hackathon due 8 December 2026, 18:00 IST.
The PRD is the source of truth for behaviour. If code and PRD disagree, say so before changing either.

## Skills

### 1. Product and planning
- Break PRD items into small tasks with a clear "done" check.
- Order work: core requirements, then P0, P1 and P2 extras.
- Cut scope early when time is short, and say what was cut.

### 2. Frontend
- React, Vite, TypeScript, Tailwind CSS, TanStack Query.
- Mobile-first layouts that work at 360 px width.
- One design system for colour, type and spacing.
- Loading, empty and error states on every screen.
- Quick-add forms with sensible defaults.
- Accessible controls: labels, focus order, 44 px touch targets.

### 3. Database and backend (Supabase)
- Postgres schema design with constraints and indexes.
- Row-level security for every table and storage bucket.
- Transactional SQL functions (RPC) for all money writes.
- Anonymous and Google sign-in.
- Realtime subscriptions with refresh as the fallback.

### 4. Money engine
- Integer minor units only. Never use floating point for money.
- Equal and exact splits with exact-total rounding.
- Eligibility rules for late joiners and early leavers.
- Net balances and minimum-transfer settlement.

### 5. Trust and collaboration
- Change requests and approvals for shared expenses.
- Append-only audit log. No hard deletes.
- Version checks for concurrent edits.
- Client-generated IDs so retries never duplicate.

### 6. Payments
- UPI QR generation, copy-to-clipboard details, payment status tracking.
- Payee confirmation before a payment changes balances.

### 7. Visualisation and extras
- Chart.js for category, day-wise and paid-against-consumed charts.
- Leaflet map, offline expense queue, CSV and printable export.

### Group coordination
- Private file vault for tickets, with per-file access rules and short-lived links.
- Polls whose winning option applies to the route once, in one transaction.
- Browser geolocation with mutual, opt-in visibility enforced by row-level security.
- Rally pins with countdown and replies.
- Never turn location sharing on for a user, keep no location history, and erase positions on switch-off, leave or trip close.
- Never promise background tracking or push alerts.

### 8. Testing and debugging
- Vitest unit tests for all money logic.
- Two-user tests for sync, security and conflicts.
- Reproduce a bug, write a failing test, fix, re-run.

### 9. Delivery
- Vercel deployment, environment variables, `.env.example`.
- README with setup, logic explanation, extras and screenshots.

## Working loop

1. Read the relevant PRD section.
2. State the plan in a few lines.
3. Build the smallest working slice.
4. Run the type check and tests.
5. Check it on the deployed site with two users.
6. Fix bugs before starting the next feature.
7. Commit with a clear message.

## Hard rules

- Money is calculated by deterministic code, never by a language model.
- Never add an `upi://` pay button between friends. NPCI does not allow person-to-person intent payments.
- Never mark a payment as verified. Only the payee confirms it.
- Never hard delete expenses, payments or log entries.
- Never write to money tables directly from the browser.
- Never commit secrets or the Supabase service-role key.
- Never use email magic links for sign-in (very low send limit on the built-in provider).
- Do not claim something works until it has been run. Report failing tests plainly.
- Declare open-source libraries and boilerplate in the README.

## Definition of done

- Meets the PRD behaviour, including the related edge cases.
- Tests pass and the type check is clean.
- Works on a phone on the live URL.
- Has loading, empty and error states.
- Listed in the README if it is an extra feature.

## Reference test

Hotel ₹9,000 paid by Aman and dinner ₹2,400 paid by Riya, each split among Aman, Riya and Karan.
Neha joins. Scooter ₹1,200 paid by Karan, split among all four.

Expected balances: Aman +4,900, Riya -1,700, Karan -2,900, Neha -300.
Expected transfers: Riya, Karan and Neha each pay Aman what they owe.
