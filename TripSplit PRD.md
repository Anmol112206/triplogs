# TripSplit PRD

Dec 7, 2026 · @Anmol agarwal

## Overview

TripSplit is a website where a group plans a multi-stop trip, logs shared costs that no single person can quietly change, and settles up with the fewest payments. 

**Problem:** plans sit in chats, costs sit in one person's notes, and settling takes hours. People join late, leave early and skip parts of the trip.

**Users**

- **Trip Admin:** creates the trip, manages members and settings, closes the trip.
- **Member:** edits the route, adds expenses, approves changes, pays and confirms payments.

**Success criteria**

- Every must-have requirement and all nine edge cases work on the public URL.
- A returning member adds an equal-split expense in 4 taps or fewer after typing the amount.
- Split shares always equal the expense total, and all balances sum to zero.
- No expense that involves two or more people can be removed or changed by one person acting alone, apart from the admin membership actions listed under expense protection.

**Out of scope:** moving real money inside the website, multiple currencies in one trip, bill scanning, AI-generated suggestions, background location tracking and push notifications.

## Core requirements

These come from the problem statement and earn the base score, so they are built before any extra.

### Trip and group

- Create a trip with name, origin, destination, start and end dates, and base currency.
- Invite by shareable link or join code.
- Anyone can join an ongoing trip, and the join date and time are recorded.
- A member can be marked as left from a chosen point and is not charged after it.
- Two roles: Trip Admin and Member. A trip always keeps at least one admin.
- All members see the same data, with live sync and refresh as the fallback.

### Route

- Origin, destination and any number of stops in between.
- Add, edit, remove and reorder stops at any time, including inserting in the middle.
- Each pair of consecutive stops has a travel mode: car/cab, bus, train, flight, bike/two-wheeler or walking.
- Each stop holds arrival and departure date and time, duration of stay and notes.

### Expenses

- Fields: title, amount, category (stay, food, transport, activities, shopping, other), date, one payer, and the people sharing it.
- Split types: equal among selected people, or exact amounts per person.
- Late joiners and early leavers are excluded by default. The admin can include them explicitly.
- Fixed costs (hotel, cab, rental, tickets) can be entered up front with the list of people who must pay.
- Shares always add up exactly to the total.

### Balances, analysis and settlement

- Live net balance for each person at any time.
- When the admin closes the trip, show:
  - Total cost and per-person spend
  - Category breakdown chart
  - Day-wise spending trend
  - Amount paid against amount consumed, per person
  - Who pays whom, with the fewest transfers

### Experience and deployment

- One consistent design system, responsive and mobile first.
- Loading, empty and error states on every screen.
- Quick expense entry and easy route editing.
- Live public URL with the GitHub repository linked, and a pre-filled demo trip.

### Edge cases

| Scenario | Required behaviour | How TripSplit handles it |
| --- | --- | --- |
| Joins mid-trip | Not charged for earlier expenses unless included | Shares are saved per expense; joining never rewrites them |
| Leaves early | Not charged after exit | Later expenses are re-split, with a preview first |
| Split among some people | Only they are affected | Balances read only saved shares |
| Payer is in the split | Own share not owed to self | Own share is subtracted from what they paid; only others owe them |
| Uneven division | Totals match exactly | Whole paise, remainder handed out one paisa each |
| Circular debts | Simplified | Netting cancels cycles before settlement |
| Two people edit at once | No loss or corruption | Version checks and atomic database functions |
| Stop inserted in the middle | Order updates for everyone | Order key per stop, synced live |
| Travel mode changed | Saved and shown for that leg | One record per pair of adjacent stops |

## New features

The two lead features are expense protection and a payment tracker, because they address the points where groups lose trust.

| Priority | Feature | Pain it solves |
| --- | --- | --- |
| P0 | Expense protection | Someone deletes or shrinks a cost and nobody notices |
| P0 | Payment hub and incoming tracker | "I already paid you" arguments |
| P1 | Ticket and booking vault | PNRs and vouchers are scattered across phones at entry gates |
| P1 | In-trip polls tied to the route | Decisions get buried in chat |
| P1 | One-tap WhatsApp reminder | Awkwardness of asking for money |
| P1 | Statement export (CSV and printable PDF) | Members want their own record |
| P1 | "Meet Here" rally pin | Repeated "where are you?" calls |
| P2 | Route map and mutual live location | Friends get separated in markets, stations or traffic |
| P2 | Receipt photo and "Question this" thread | Disputes with no proof |
| P2 | Offline expense entry | No signal on highways and in hills |
| P2 | Trip budget with alerts | Overspending is found too late |

TripSplit also has no daily limit on entries. Splitwise's free tier allows [four new expenses a day](https://apps.apple.com/us/app/splitwise/id458023433), and a [review of it](https://www.moneycrashers.com/splitwise-review/) notes that its groups have no admins, so anyone can edit or delete.

### Expense protection

- Nothing is ever hard deleted. A removed expense stays visible, struck through.
- Any active member can add an expense, and it counts at once.
- Changing the title, category or note applies at once and is logged.
- Changing the amount, payer, date or split, or removing or restoring an expense, creates a change request.
  - Affected people are the payer and everyone in the old or new split, including those who have left.
  - It applies when everyone who would be worse off approves, plus at least one person other than the requester.
  - A rejection from anyone worse off closes the request.
  - If someone stays silent for 24 hours, approval by a majority of affected people is enough.
  - Old values count until the request is approved.
- An expense that affects only its creator can be changed directly. 
- An activity log records who did what, when, with old and new values. No user can edit it.
- The database blocks direct edits and deletes, so the rule holds even if someone bypasses the screen.
- Closing the trip cancels pending requests after a warning, and the original values stand.

**Admin exceptions:** the brief requires the admin to include a late joiner in an earlier expense and to mark people as left. Both apply at once, show a before-and-after preview, are logged and notify those affected, who can raise a question on the expense.

### Payment hub

[NPCI's September 2026 circular](https://www.npci.org.in/uploads/UPI_Consolidated_Circular_f9c023a0ef.pdf) (clause 7.9) says person-to-person UPI intent payments are not allowed. The app therefore has no "open UPI app" button, and it never claims to verify a payment.

- **Pay any member**, during or after the trip, in full or in part.
  - Show the payee's name, UPI ID and amount, each with a copy button.
  - Show a UPI QR code to scan from the payer's phone when both are together.
  - Allow cash and bank transfer as methods.
- **Mark as paid** with an optional UPI reference number. The payment shows as pending.
- **Payee confirms or rejects.** Only confirmed payments change balances.
- **Incoming tab** for each person: expected, awaiting my confirmation, received, with totals and history.
- The payee can record money received directly.
- A repeated reference number or a double tap cannot create a second payment.

### Other extras

- **Offline entry:** new expenses queue on the phone and sync once, with a "waiting to sync" badge.
- **Receipts and questions:** attach a photo; any member can flag an expense and comment on it.
- **Reminder:** opens a ready-written message with the amount and trip link.
- **Export:** each person's paid, consumed and settled lines.
- **Budget:** trip total with warnings at 80% and 100%.
- **Map:** stops joined in order, with place lookup only when a stop is saved. The route list works if the map fails.

### Ticket and booking vault

- Attach a PDF, image or text (PNR, booking code) to a stop or travel leg, with a title.
- By default, everyone travelling that part of the trip can see it. The uploader can narrow the list.
- Open from the route screen in two taps, with a large view for showing at a gate.
- A download button saves the file to the phone for places with no signal.
- Files are private, limited to 5 MB, and opened through short-lived links.
- Only the uploader or admin can remove one, and removal is logged.
- If a stop or leg is removed or split, its files move to an "Unlinked bookings" list and are not lost.

### In-trip polls

- Any active member creates a poll with 2 to 6 options and a closing time.
- One vote per member, changeable until the poll closes.
- A route poll carries the actual change: add a stop at a chosen position, or set the mode for a leg. "No change" can be an option.
- A poll passes when at least half of active members vote and one option has the most votes.
- The admin applies the winner to the route with one tap. It can be applied only once.
- If the route has changed so the option no longer fits, the app says so and changes nothing.

### Rally point and live location

**Rally pin**

- Any active member posts a meeting place and time, for example "Jaipur Junction Gate 2 in 15 mins".
- Everyone sees a banner with a countdown and can answer "On my way" or "I'm here".
- A map point is optional, and a share button sends the pin to WhatsApp.

**Mutual live location**

- Off by default. Each person switches it on themselves.
- You see another member only while both of you are sharing. The database enforces this.
- Only the latest position is stored, with no history, and it shows how old it is.
- A position older than 15 minutes is hidden.
- Sharing stops and positions are erased when the user switches off, leaves, or the trip closes.
- Reopening the trip does not switch sharing back on.

**Browser limit:** a web app cannot be relied on to track location or alert people while it is closed or in the background. The screen says so, and background tracking and push alerts are out of scope.

## Money logic

All money is calculated by deterministic code and stored as whole minor units (paise for INR), never as decimals.

### Who is charged

- A person who joins before the start date is eligible from the beginning, including advance bookings.
- A person who joins later is eligible from their join time.
- A person who leaves is eligible up to their exit time.
- An expense has a date and time. Today's date defaults to now; other dates default to 12:00 and can be changed.
- The expense form preselects eligible people and greys out the rest with the reason.
- Shares are saved when the expense is created, so a later joiner is never added automatically.
- Marking someone as left re-splits their later expenses. For exact splits, their amount is divided equally among the rest and flagged for review. If nobody else is on the expense, it moves to the payer.
- A member can leave from now. Only the admin can set an earlier exit time, and never their own.

### Rounding

Each person gets the total divided by the head count, rounded down. The leftover paise go one each, starting at a position that rotates per expense. ₹100 among three becomes 33.34, 33.33 and 33.33.

### Balance

```latex
\text{balance} = \text{paid} - \text{consumed} + \text{payments sent} - \text{payments received}
```

Positive means the person is owed money. Only confirmed payments count.

### Settlement

1. Take every non-zero balance.
2. Find the largest number of separate groups whose balances each sum to zero.
3. Inside each group, match the biggest debtor with the biggest creditor until all are zero.
4. This gives the minimum number of transfers for up to 16 unsettled people. Larger groups use step 3 alone.

### Reference result for the sample scenario

This assumes Aman paid the hotel. It is the first automated test.

| Person | Paid (₹) | Consumed (₹) | Balance (₹) | Settlement |
| --- | --- | --- | --- | --- |
| Aman | 9,000 | 4,100 | +4,900 | Receives three payments |
| Riya | 2,400 | 4,100 | −1,700 | Pays Aman 1,700 |
| Karan | 1,200 | 4,100 | −2,900 | Pays Aman 2,900 |
| Neha | 0 | 300 | −300 | Pays Aman 300 |

## Tech stack and design

Use a React single-page app on Supabase, hosted on Vercel, with no custom server to write or keep running.

| Layer | Choice | Reason |
| --- | --- | --- |
| Frontend | React, Vite, TypeScript | Fast setup; server rendering is not needed |
| Styling | Tailwind CSS | Consistent design tokens, quick responsive work |
| Data fetching | TanStack Query | Loading, error and refetch states built in |
| Database and sync | Supabase Postgres and Realtime | Transactions, row security and live updates in one |
| Sign-in | Supabase anonymous and Google | Join by name in seconds |
| Files | Supabase Storage | Private tickets and receipt photos |
| Charts | Chart.js | Small and covers pie, bar and line |
| QR | qrcode package | Generated in the browser |
| Map and location | Leaflet with OpenStreetMap | No API key; position comes from the browser |
| Offline | IndexedDB queue and PWA plugin | Only expense creation works offline |
| Tests | Vitest, plus two-browser manual runs | Quick to run often |
| Hosting | Vercel | Deploys on every push |

Rejected: Next.js and MERN add server work without helping this app. Firebase can do it, but ledger sums and multi-row rules are simpler in SQL.

**Platform limits**

- Do not use email magic links: Supabase's built-in email sends [2 per hour](https://supabase.com/docs/guides/platform/rate-limits).
- Anonymous sign-ins default to [30 per hour per IP address](https://supabase.com/docs/guides/platform/rate-limits). Offer Google as a second option, which also lets a guest recover their account.
- Free projects [pause after a week of inactivity](https://supabase.com/pricing). Visit the live app regularly until evaluation ends.

### Data model

| Table | Holds |
| --- | --- |
| trips | Name, dates, currency, time zone, join code, status |
| members | User, role, name, UPI ID, join time, eligible-from, left time |
| stops | Order key, place, arrival, departure, stay, notes, version |
| legs | From stop, to stop, travel mode |
| expenses | Title, amount, category, time, payer, split type, status, version |
| expense\_shares | Expense, member, amount, admin override flag |
| change\_requests, approvals | Proposed change and each vote |
| payments | From, to, amount, method, reference, status |
| comments | Questions on an expense |
| audit\_log | Append-only history |
| attachments, attachment\_access | Ticket file or text, its stop or leg, who can see it |
| polls, poll\_options, poll\_votes | Question, proposed route change, one vote per member |
| live\_locations | One latest position per sharing member |
| rally\_pins, rally\_responses | Place, meet time, replies |

### Concurrency and security

- Every money write goes through one database function that runs as a single transaction.
- The function checks that shares equal the total and that each person is eligible or overridden.
- Editable rows carry a version number. A stale save is rejected and the latest data is shown.
- Each new expense and payment carries a client-made ID, so retries never duplicate.
- Row-level security limits every table and file to members of that trip.
- UPI IDs are masked until a payer opens the pay screen.
- Only the public Supabase key reaches the browser. Secrets stay out of the repository, and `.env.example` lists the variables.

## Build tasks

All core requirements are due by 10:00 on 8 December, features freeze at 15:00, and submission is by 17:00. Each phase ends with testing and bug fixing before the next starts.

### Phase 0: Setup (7 Dec, 12:30–14:00)

- [ ] Create the GitHub repo, Vite app, Tailwind theme and `.env.example`
- [ ] Create the Supabase project
- [ ] Deploy an empty app to Vercel to prove the pipeline
- [ ] Test: the public URL loads on a phone and reaches the database

### Phase 1: Trips and members (14:00–17:00)

- [ ] Database
  - [ ] Create all tables and constraints
  - [ ] Write row-level security policies
- [ ] Sign-in: anonymous with display name, and Google
- [ ] Trips
  - [ ] Create-trip form with validation
  - [ ] Join by link and code
  - [ ] Member list, roles, mark as left
- [ ] Test and fix: two browsers join one trip; a non-member cannot read it

### Phase 2: Route (17:00–19:00)

- [ ] Stops
  - [ ] Add, edit, delete, insert between
  - [ ] Reorder with up and down buttons and drag
  - [ ] Arrival, departure, stay and notes
- [ ] Travel mode picker for each leg
- [ ] Live sync of route changes
- [ ] Test and fix: insert Ajmer between Jaipur and Pushkar while a second user watches

### Phase 3: Expenses (19:00–00:30)

- [ ] Money engine
  - [ ] Equal split with rounding
  - [ ] Exact split validation
  - [ ] Eligibility for joiners and leavers
  - [ ] Unit tests for each
- [ ] Database functions
  - [ ] Add expense
  - [ ] Admin include
  - [ ] Mark left and re-split
- [ ] Screens
  - [ ] Quick-add sheet with smart defaults
  - [ ] Fixed-cost option
  - [ ] Expense list with filters
  - [ ] Live balances
- [ ] Test and fix: sample scenario matches the reference result

### Phase 4: Close and settle (8 Dec, 07:00–10:00)

- [ ] Settlement algorithm with tests
- [ ] Close and reopen trip (admin only, logged)
- [ ] Analysis screen
  - [ ] Totals and per-person spend
  - [ ] Category and day-wise charts
  - [ ] Paid against consumed
  - [ ] Transfer list
- [ ] Seed a demo trip each evaluator can copy and try safely
- [ ] Test and fix: run all nine edge cases on the live site

### Phase 5: Expense protection (10:00–11:30)

- [ ] Change requests
  - [ ] Request, approve and reject functions
  - [ ] 24-hour majority rule, checked when a request is opened or voted on
  - [ ] Approval inbox and pending badges
- [ ] Void and restore
- [ ] Activity log screen
- [ ] Test and fix: one user cannot remove a shared expense, through the screen or the API

### Phase 6: Payment hub (11:30–13:00)

- [ ] Pay screen with copy buttons and QR
- [ ] Mark paid, confirm, reject
- [ ] Incoming tab and history
- [ ] Test and fix: scan the QR with two real phones; only confirmed payments move balances

### Phase 7: Extras (13:00–15:00)

This phase is overbooked: the vault, polls, rally pin and live location alone need about 4 hours by estimate. Build in this order, drop whatever is unfinished at 15:00, and list only working features in the README.

- [ ] Ticket and booking vault
  - [ ] Private bucket and access rules
  - [ ] Attach to stop or leg; view and download
- [ ] In-trip polls
  - [ ] Create, vote and close
  - [ ] Admin applies a route winner
- [ ] WhatsApp reminder and CSV/PDF export
- [ ] Rally pin with countdown and replies
- [ ] Route map and live location
  - [ ] Map with stops in order
  - [ ] Share toggle and mutual visibility rule
  - [ ] Auto-off on leave and trip close
- [ ] Receipt photo and question thread
- [ ] Offline expense queue
  - [ ] Save locally with a client ID
  - [ ] Sync on reconnect and show failures
- [ ] Budget alerts
- [ ] Test and fix: each extra on the live site, then re-run core tests

### Phase 8: Polish and submit (15:00–17:00)

- [ ] Check loading, empty and error states at 360 px width
- [ ] Final regression run and bug fixes
- [ ] README
  - [ ] Overview, features, stack, setup and environment variables
  - [ ] Late-joiner and settlement logic
  - [ ] Extras list, declared libraries and screenshots
- [ ] Optional 2-minute demo video
- [ ] Check the repo for secrets and submit

## Testing and delivery

Test after every feature, not only at the end.

### Regular test and fix loop

1. After each feature, run unit tests and a type check.
2. Push, then try the feature on the live URL with two users.
3. Log any bug as a GitHub issue with steps to reproduce.
4. Fix money, data-loss and access bugs before writing anything new.
5. Add a test for each money bug fixed.
6. At each phase end, re-run the sample scenario.

### Checks that must pass

- [ ] Neha, joining on Day 4, is not charged for the hotel or dinner
- [ ] A member marked as left is not charged for later expenses
- [ ] ₹100 among three adds up to exactly ₹100
- [ ] A→B→C→A debts of equal value produce no transfers
- [ ] Two users saving the same stop: the second sees a conflict message
- [ ] A double tap on save creates one expense
- [ ] A direct API delete on an expense is refused
- [ ] A rejected payment leaves balances unchanged
- [ ] A person not given access to a ticket cannot open it, even with its path
- [ ] A winning route poll applied twice adds one stop
- [ ] A user who is not sharing cannot read anyone's location
- [ ] Closing the trip erases all live positions

### Deliverables

- Deployed URL with a demo trip
- GitHub repository with source, README, screenshots and `.env.example`
- Optional demo video: multi-stop trip, late joiner, expenses, settlement

### Risks

| Risk | Response |
| --- | --- |
| Scope too large for the time left | Cut P2, then P1; never cut core or testing |
| Row security errors block features | Test with a second user from Phase 1 |
| A UPI app refuses the QR | Keep copy-UPI-ID and amount as the main path |
| Anonymous user clears the browser | Prompt to link Google |
| Approval rule slows a quick typo fix | Show a confirm step before saving a new expense |
| Location permission denied or inaccurate | Rally pin works without location; show accuracy and age |
| Tickets expose personal details | Private files, access list, short-lived links; demo trip uses dummy files |

### Open questions for the organisers

- Until which date must the deployment stay live? The brief leaves it blank.
- Is the coding window 7 Dec 09:00 to 8 Dec 18:00? The rules section leaves it blank, though the timeline gives these times.
- Must AI coding tools be declared? The brief only mentions declaring libraries and boilerplate.
