# ResolveDesk

Multi-tenant complaint and service desk platform. Organizations (for example a university and a company) run their own departments, categories, approval workflows, SLAs and agents on one deployment, with strict data isolation between them. A local machine-learning model suggests the category and priority of each new ticket.

- **Frontend:** React 19, TypeScript, Vite 8, React Router 7, TanStack Query 5, react-hook-form + zod, Tailwind CSS 4, Recharts 3, Vitest + Testing Library
- **Backend:** NestJS 11, TypeORM 0.3, PostgreSQL 16, Passport JWT, bcrypt, @nestjs/schedule, Swagger, Jest + Supertest
- **AI:** local TF-IDF + logistic regression written in TypeScript, behind a provider adapter. No API key and no external calls.

Screenshots are in [`docs/screenshots`](docs/screenshots). The requirement-by-requirement evidence is in [`docs/traceability.md`](docs/traceability.md).

## Prerequisites

| Tool | Version used |
|---|---|
| Node.js | 22 LTS (tested with 22.23) |
| npm | 10 |
| PostgreSQL | 16 (via Docker Compose or a local install) |
| Docker + Compose | optional, for Postgres and Mailpit or for the full stack |

## Quick start (no Docker)

This is the main path, tested end to end on a machine with Node 22 and PostgreSQL 16.

```bash
# 1. Database: create the role and the two databases once (psql as the postgres superuser)
psql -U postgres -c "CREATE ROLE resolvedesk LOGIN PASSWORD 'local_dev_only';"
psql -U postgres -c "CREATE DATABASE resolvedesk OWNER resolvedesk;"
psql -U postgres -c "CREATE DATABASE resolvedesk_test OWNER resolvedesk;"   # only needed for e2e tests

# 2. Backend API on http://localhost:3000
cd backend
cp .env.example .env          # then set SMTP_ENABLED=false unless you configure real email (see below)
npm ci
npm run migration:run         # also run this after every update: it applies new migrations only
npm run seed                  # demo data; `npm run seed -- --reset` wipes and reseeds
npm run start:dev

# 3. Frontend on http://localhost:5173 (proxies /api to :3000)
cd ../frontend
cp .env.example .env
npm ci
npm run dev
```

Open http://localhost:5173 and sign in with a demo account below. Demo accounts are already verified, so they need no email code.

With `SMTP_ENABLED=false`, sign-up and password-reset codes are not emailed. In development they are printed in the API console as `[DEV ONLY] VERIFY_EMAIL code for you@example.com: 123456`, and the app tells the user the email could not be sent. In production (`NODE_ENV=production`) codes are never logged.

### With Docker (Postgres + Mailpit)

```bash
docker compose up -d db mailpit   # Postgres on :5432 (plus resolvedesk_test), Mailpit on :1025 / http://localhost:8025
```

Then follow steps 2 and 3 above, keeping `SMTP_ENABLED=true`. Every email, including sign-up codes, appears in Mailpit at http://localhost:8025.

### Full stack in containers

```bash
cp .env.example .env    # set JWT_ACCESS_SECRET to 32+ random characters
docker compose --profile app up -d --build
docker compose exec api npm run seed:prod
```

The app is served on http://localhost:8080. Nginx serves the SPA with an index.html fallback and proxies `/api` to the API container. Migrations run automatically when the API container starts.

### Sending real email (no Docker)

Email works through any SMTP provider. Mailpit is only the local default. For Gmail:

1. Turn on 2-Step Verification for the Google account, then create an **App password** at https://myaccount.google.com/apppasswords. Your normal Gmail password will not work.
2. Put these lines in `backend/.env` (this file is git-ignored; never commit it):

   ```env
   SMTP_ENABLED=true
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=your.address@gmail.com
   SMTP_PASSWORD=your16charapppassword
   SMTP_FROM=ResolveDesk <your.address@gmail.com>
   ```

3. Restart the API (`npm run start:dev`).

Notes:

- When credentials are set, TLS is required. Port 587 must upgrade with STARTTLS, or you can use port 465 with `SMTP_SECURE=true`. Credentials are never sent in clear text.
- With a real relay, mail to the fictional demo addresses (`*.test`, `*.example`) is skipped, so you don't get bounce messages. To receive mail, register an account with a real address, then add it to an organization from **Members** (as `admin@uni-a.test`). Ticket updates for that account will then arrive by email.
- Gmail sends from the authenticated account, so keep `SMTP_FROM` set to that address. Gmail's free sending limit is about 500 messages a day.
- If sending fails (wrong app password, no network), the outbox retries with backoff, and the app keeps working. Check the API log for `Mailer` errors.

### Google sign-in (optional)

The "Sign in with Google" button appears only when `GOOGLE_CLIENT_ID` is set. To turn it on:

1. Open https://console.cloud.google.com, create or pick a project, and configure the **OAuth consent screen** (External, add your address as a test user).
2. Go to **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**.
3. Under **Authorized JavaScript origins** add `http://localhost:5173` (and your production URL later). No redirect URI is needed.
4. Copy the client ID (it ends in `.apps.googleusercontent.com`) into `backend/.env` as `GOOGLE_CLIENT_ID=...` and restart the API. No client secret is needed or stored.

The browser gets a signed Google ID token, and the API verifies its signature, audience and issuer with `google-auth-library`. Accounts are linked by Google's verified email: if `you@gmail.com` already has a ResolveDesk account, Google sign-in opens that account. A new Google user picks an organization to join as a requester, the same as email sign-up.

## Accounts, sign-up and roles

- **Self-service sign-up:** anyone can register, choose an organization from the list, and becomes a **Requester** there immediately. No admin approval is needed to submit tickets. Users can never choose their own role.
- **Staff roles** (agent, department manager, org admin) are given by an org admin from **Members**.
- **Email verification:** a new account gets a 6-digit code by email and must enter it before the first sign-in. Codes expire after 10 minutes, allow 5 attempts, can be resent after 60 seconds, and only a hash of each code is stored. A new code cancels the previous one.
- **Forgot password:** "Forgot password?" on the sign-in page sends a reset code. Resetting signs out every other session. The responses never reveal whether an email is registered.
- **Joining later:** a signed-in user with no organization (or who wants another one) can join from the organization picker, again as a requester.
- **Session and URLs:** after sign-in, opening `http://localhost:5173/` takes you to your dashboard, and a reload keeps you signed in (the refresh cookie restores the session). Signed-out users who open any app page are sent to sign-in, then back to the page they asked for. Signing out from the menu ends the session.

## Demo accounts

All demo accounts use the password **`ResolveDesk!2026`**. These are fictional, local-only accounts.

| Email | Organization | Role |
|---|---|---|
| platform@resolvedesk.test | (platform) | Platform admin: create, rename and deactivate organizations; no ticket access |
| admin@uni-a.test | University A | Org admin |
| it.manager@uni-a.test | University A | Dept manager (IT) |
| finance.manager@uni-a.test | University A | Dept manager (Finance) |
| facilities.manager@uni-a.test | University A | Dept manager (Facilities) |
| services.manager@uni-a.test | University A | Dept manager (HR, Administration, Security) |
| it.agent1@uni-a.test, it.agent2@uni-a.test | University A | Agent (IT) |
| facilities.agent@uni-a.test | University A | Agent (Facilities) |
| finance.agent@uni-a.test | University A | Agent (Finance) |
| hr.agent@uni-a.test | University A | Agent (HR and Administration) |
| security.agent@uni-a.test | University A | Agent (Security) |
| student@uni-a.test, lecturer@uni-a.test, researcher@uni-a.test | University A | Requester |
| contractor@resolvedesk.test | University A **and** Company B | Requester in both (shows the org switcher) |
| admin@company-b.test | Company B | Org admin |
| ops.manager@company-b.test | Company B | Dept manager (IT, Operations) |
| it.agent@company-b.test, ops.agent@company-b.test | Company B | Agent |
| employee@company-b.test | Company B | Requester |

The seed runs the real services against a simulated clock, so the data has realistic history: about 95 tickets over 45 days in every status, SLA breaches and escalations, two-step equipment approvals (approved, rejected and pending), workflow version 1 and version 2, feedback ratings, notifications, AI predictions and audit records. One URGENT ticket ("Exam portal down before online exam") is overdue, so the escalation views have live data.

**Suggested demo path:** sign in as `student@uni-a.test` and submit a ticket without a category. Then sign in as `it.manager@uni-a.test` to see the AI triage panel, assign, reply and resolve. Sign back in as the student to rate it. Use `researcher@uni-a.test` with category "Equipment Request" to trigger the two-step approval (IT manager, then finance manager).

## Scripts

| Where | Command | What it does |
|---|---|---|
| backend | `npm run start:dev` | API with watch mode (loads `.env`) |
| backend | `npm run build` / `npm start` | Compile to `dist/` / run compiled API |
| backend | `npm run migration:run` / `migration:revert` | Apply / roll back migrations |
| backend | `npm run seed` (`-- --reset`) | Seed demo data (wipe first with `--reset`) |
| backend | `npm test` | Unit tests (state machine, SLA, assignment, approvals, file validation, AI, audit) |
| backend | `npm run test:e2e` | API integration tests against `resolvedesk_test` (resets that DB) |
| backend | `npm run test:all` | Unit and e2e tests together |
| backend | `npm run typecheck` | TypeScript check |
| backend | `npm run ai:dataset` / `npm run ai:train` | Regenerate the dataset / retrain and re-evaluate the model |
| frontend | `npm run dev` | Vite dev server |
| frontend | `npm test` | Vitest component and unit tests |
| frontend | `npm run build` | Typecheck and production build |
| frontend | `npm run lint` | oxlint |

## Architecture

```
resolvedesk/
  compose.yaml, .env.example, .github/workflows/ci.yml
  docs/                      traceability, architecture and ERD, API notes, AI evaluation, test results, screenshots
  backend/
    src/common/              guards (JWT, tenant, roles), filters, pagination, clock, correlation ids
    src/config/              typed configuration from environment variables
    src/database/            entities, hand-written migration, seed
    src/modules/             auth, organizations, tickets, workflows, assignments, sla, comments,
                             attachments, feedback, notifications, analytics, audit, ai, jobs, core
    test/                    e2e tests (Supertest against a real Postgres)
    ai/                      dataset (JSONL) and evaluation output
  frontend/
    src/app/                 router, providers, query client
    src/api/                 typed HTTP client with coordinated token refresh
    src/components/          UI kit (buttons, dialogs, badges, tables, toasts)
    src/layouts/             app shell with role-aware navigation, auth layout
    src/features/            auth, tickets, approvals, notifications, analytics, audit, admin, platform
    tests/                   Vitest tests
```

The backend is a modular monolith. Every tenant route is `/api/v1/organizations/:orgId/...`. Global guards run in this order: rate limit, JWT, tenant membership (non-members get 404, so other organizations' ids are not revealed), then role. Resource-level checks (requester vs assignee vs department staff) live in `TicketAccessService`. Every tenant table carries `organization_id`, and child rows use composite foreign keys `(organization_id, id)`, so the database itself rejects cross-tenant references.

More detail, with diagrams and the ERD, is in [`docs/architecture.md`](docs/architecture.md). API notes and example requests are in [`docs/api.md`](docs/api.md). The live OpenAPI spec is served at `/docs` in development.

## Decisions and defaults

The spec left these open. The choices made:

- **SLA clock:** calendar hours, 24×7 (no business-hours calendar). Defaults per priority (first response / resolution): LOW 24h / 72h, MEDIUM 8h / 48h, HIGH 2h / 24h, URGENT 30m / 4h. Policies are versioned, and each ticket keeps a snapshot of the version it was created under. A priority change recomputes both deadlines from the creation time. First response is the first *public* staff reply. Requester replies and internal notes do not count.
- **Escalation:** a cron job runs every minute under a Postgres advisory lock. Level 1 is recorded when a deadline passes. Level 2 is recorded `ESCALATION_L2_MINUTES` (120) later. Records are unique per (ticket, obligation, due time, level), so re-runs and multiple replicas never duplicate escalations or notifications. Admins can trigger a scan from the SLA page.
- **Assignment:** route by category, then department. Pick the active agent in that department with the fewest active tickets. Ties go to the agent assigned least recently, then to the lowest id. The department row is locked during selection, so concurrent tickets do not pile onto one agent. If the department has no eligible agent, the ticket stays OPEN and the managers are notified.
- **Approvals:** sequential steps. Each step is approved by a department manager of a named department, or by any org admin. Requesters cannot approve their own tickets. A rejection needs a reason and ends the workflow. A category-specific workflow wins over a type-wide fallback. Publishing creates an immutable version, and existing tickets keep the version they started with.
- **Ticket lifecycle:** OPEN → (PENDING_APPROVAL) → ASSIGNED → IN_PROGRESS (⇄ WAITING_FOR_REQUESTER) → RESOLVED → CLOSED, plus REJECTED (approval) and CANCELLED (from OPEN or PENDING_APPROVAL). A requester can reopen a ticket within 7 days of resolution. Every change uses optimistic locking: a stale `version` returns `409 STALE_VERSION`, and the UI reloads the ticket.
- **Auth:** 15-minute access JWT held in memory only. The 7-day refresh token is stored hashed and sent in an HttpOnly, SameSite=Strict cookie scoped to `/api/v1/auth`. It rotates on every use, and reuse revokes the whole token family. Two refreshes that race (a reload and a second tab) within 20 seconds are allowed, so users are not signed out; any later reuse still revokes the family. Refresh and logout also check the Origin header. Passwords use bcrypt with 12 rounds and need at least 12 characters. Login is limited to 10 attempts per minute and registration to 5. Email codes are HMAC-SHA256 hashed.
- **Attachments:** PDF, PNG, JPEG and TXT only. Each file is limited to 10 MB, with at most 5 per upload. Content is checked with magic bytes, not just the extension. Files are stored outside the web root under random names. Downloads always go through an authenticated endpoint that re-checks ticket access and comment visibility.
- **Notifications:** in-app notifications polled every 30 seconds, plus email through a transactional outbox: written in the same transaction as the change, then delivered by a worker with retry and exponential backoff. WebSockets were not needed.
- **Platform admin:** can create, rename (name and slug) and deactivate or reactivate organizations, and sees organization metadata only. Unless they are also a member, they cannot read any organization's tickets.
- **No permanent delete of organizations:** the audit log is append-only and references the organization, and tickets, files and history belong to it. Deactivating blocks all access immediately (members no longer see it, and every API call for it returns 404) and can be undone. A real purge would be a separate, offline data-retention job.
- **Browser-facing API:** opening the API root or an API address in a browser shows a branded page, not raw JSON. The app itself still talks JSON. Server errors never include stack traces or internal messages, only a request id. Swagger at `/docs` is on in development and off in production unless `SWAGGER=true`.

## AI triage (P09 / C06)

- **Approach:** local TF-IDF (unigrams, bigrams, word prefixes) feeding two softmax logistic regressions, one for the category label (IT, FACILITIES, FINANCE, HR, ADMINISTRATION, SECURITY, OTHER) and one for priority. Confidence is calibrated with temperature scaling. The model is trained on a synthetic, clearly fictional dataset (`backend/ai/dataset/tickets.jsonl`, 847 examples). The split is by seed, so near-duplicate wordings never leak between train and test.
- **Why local:** the brief asked for no paid API key. The `TicketClassifier` adapter lets a hosted LLM replace the local model through configuration without touching callers.
- **Held-out results:** category accuracy 88.7% (macro F1 0.86); 72.7% on the harder hand-written examples. Priority accuracy 68.4% (macro F1 0.63). 11 of 13 urgent tickets were flagged HIGH or URGENT. At the tuned threshold of 0.85, 76.7% of tickets are auto-routed with 96.1% precision. The full report is in [`docs/ai-evaluation.md`](docs/ai-evaluation.md).
- **Safety rules:** the model only picks from the organization's own categories (those with an `ai_label`). Below the threshold, or for OTHER, the ticket goes to manager review instead of being routed. The model never overrides a requester's chosen category or a priority a human set. URGENT suggestions alert managers. Predictions run asynchronously through the outbox with a timeout and bounded retries. A prediction computed against an outdated ticket version stays advisory only. Every prediction, override and override reason is stored.

## Testing (actual results)

See [`docs/test-results.md`](docs/test-results.md) for the commands, output and the defect log.

- Backend unit tests: 9 suites, 120 tests passed
- Backend e2e tests (real Postgres): 3 suites, 71 tests passed
- Frontend Vitest: 6 files, 30 tests passed
- Production builds: backend `tsc` build and frontend `tsc -b && vite build` both succeed; frontend lint has 0 errors
- Black-box UI test (real Chrome against the running app): 28 of 28 scenarios passed, 0 page errors
- Black-box API test (malformed input, injection, token tampering, limits): 20 of 20 checks passed
- Production-mode check: `/docs` is 404, no codes in logs, login rate limit returns 429 after 10 attempts

## Known limitations

- The SLA clock uses calendar hours. Business hours and holidays are not modelled.
- Notifications use polling, not push.
- Google sign-in was tested with a stand-in for Google's token check. It was not tested against real Google accounts in the build environment, because that needs your own client ID.
- Real email delivery through Gmail was not tested in the build environment (no credentials there). Mail building, codes and the SMTP settings were tested with a captured mailer.
- File storage is the local disk (a Docker volume in Compose). Production would use object storage, and there is no virus scanning.
- The AI model is trained on synthetic data, so expect lower accuracy on real complaints, especially for priority. Retrain it with `npm run ai:train` on real, anonymized data.
- Analytics are computed live with SQL. Very large tenants would need materialized views.
- The Docker images and compose file are written but were not run in the build environment (no Docker daemon was available there). The same steps were verified with a local Postgres 16.
- Organizations can be deactivated but not permanently deleted (see above).
