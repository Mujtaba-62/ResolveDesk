# Test results

Recorded on 2026-12-13 with Node 22.23.5 and PostgreSQL 16 (local install), after the final round of fixes. Each block shows the actual summary output. Nothing below is a claim of "no bugs": it is what was tested, what was found, and what was not covered.

## White-box testing (written against the code)

### Backend

```
$ npm run typecheck
> tsc --noEmit -p tsconfig.json
(no errors)

$ npm test                # unit
Test Suites: 9 passed, 9 total
Tests:       120 passed, 120 total

$ npm run test:e2e        # real Postgres (resolvedesk_test), Supertest over HTTP
Test Suites: 3 passed, 3 total
Tests:       71 passed, 71 total

$ npm run build
(exit 0)
```

Unit suites: `ticket-state-machine`, `assignment-policy`, `sla-calculator`, `approval-policy`, `file-validation`, `ai` (model loading, inference, allowlist, output validation, timeouts, tokenizer, metrics), `audit.service` (secret redaction, outbox backoff), `mailer.service` (SMTP auth and TLS options, skipping demo addresses) and `configuration` (Swagger flag, production secret and cookie rules, Google client id, SMTP TLS).

E2E suites:

- `app.e2e-spec.ts`: auth (including email verification on first login and concurrent refresh), tenancy, tickets, comments and attachments, workflows, SLA and escalation, feedback, AI, notifications, analytics, audit, health.
- `ai-failure.e2e-spec.ts`: classifier timeout, invalid output, exceptions, stale predictions, human-priority protection.
- `auth-flows.e2e-spec.ts` (new, 20 tests): self-service sign-up as requester (no admin approval, cannot choose a role, cannot join an inactive org, cannot re-activate a disabled membership), email codes (hash-only storage, expiry, 5-attempt limit, 60 s resend cooldown, older code invalidated, no account enumeration), password reset (signs out other sessions), Google sign-in (disabled without a client id, invalid token, unverified Google email, linking by email, new user joins as requester), platform organization edit/deactivate/reactivate (slug conflict, no delete endpoint, members lose access), browser HTML pages instead of raw JSON, and request body errors (413/400, never 500).

### Frontend

```
$ npm run lint            # oxlint
0 errors (warnings only: React fast-refresh export hints)

$ npm test                # Vitest + Testing Library (jsdom)
Test Files  6 passed (6)
     Tests  30 passed (30)

$ npm run build           # tsc -b && vite build
✓ built
```

New frontend tests: `modal.test.tsx` (focus stays in the field you type in; fails on the old code) and `auth-pages.test.tsx` (sign-up with organization, verification code page, unverified login redirect, "email not sent" message, password reset, Google button hidden without a client id, signed-in users skip the login page, join an organization).

## Black-box testing (from the outside, no knowledge of the code)

### Browser (real Chrome against the running app and a freshly seeded database)

`28 of 28 scenarios passed; page errors: 0`

1. Anonymous user opening an app page is sent to sign-in, and the deep link is kept
2. Login form validation and wrong-password message
3. Register with an organization, enter the emailed code, land in the app as a requester
4. Registering again with the same email is refused
5. Invalid ticket input and a disallowed file type are rejected
6. Requester submits a complaint with an attachment; AI triage runs
7. Requester cannot open manager pages (UI redirect; API returns 403/404)
8. Cross-organization: a University A requester cannot open Company B (UI and API)
9. Session survives a reload; a signed-in user opening `/` or `/login` returns to the app
10. Sign out, then app URLs go to sign-in
11. IT manager triages and assigns the new complaint (or it was auto-routed)
12. Assigned agent: internal note, public reply, start, wait, resume, resolve
13. Requester sees the public reply but not the internal note, then rates 5 stars
14. Service request "Equipment Request" goes to pending approval (2 steps)
15. Approvals are sequential: finance cannot act first; IT then Finance approve; ticket is assigned
16. Rejection requires a reason and closes the request as Rejected
17. Admin: typing in a dialog's second field keeps focus (regression for the reported bug); create department and category
18. Admin: promote the self-registered user to agent and add to a department; deactivate and reactivate
19. Admin: edit a workflow draft (add step); publishing creates a new version
20. Admin: new SLA policy version, manual escalation scan, escalations listed
21. Admin: audit log is readable (no raw JSON) and filterable
22. Reports and dashboard load with data for a manager
23. Ticket list: search, filter and pagination
24. Platform admin renames an org and deactivates/reactivates Company B; members lose and regain access
25. Platform admin cannot read tenant tickets
26. Forgot password with the emailed code; the old password stops working
27. Opening API addresses in a browser shows branded pages, not raw JSON
28. User in two organizations picks one; switching clears data between tenants

Screenshots from this run are in `screenshots/final-*.png`.

### API (hostile and malformed input)

`20 of 20 checks passed` (19 of 20 on the first run; the failure became defect D4 below)

Malformed and unknown ids (404), malformed JSON (400), field length limits (400), oversized body (413), client cannot set priority or status, SQL-like search text is harmless and stays inside the user's own tickets, unknown sort field and oversized page size rejected, analytics range over 366 days rejected, HTML in ticket text stored and shown as text (no script runs), registration cannot set `isPlatformAdmin`, 5-digit codes rejected, joining without a token is 401, refresh from a foreign origin is 403, an `alg=none` token is rejected, and no error response contains a stack trace.

### Production mode

The compiled API was started with `NODE_ENV=production`, `SMTP_ENABLED=false` and a random 32+ character secret:

- `/docs` returns 404 (Swagger off)
- the API root and unknown addresses show branded HTML pages to browsers
- sign-up and password reset still answer normally, report `emailDelivered: false`, and the codes are **not** written to the log (only "was not emailed; check the SMTP settings")
- login is rate limited: 10 wrong attempts return 401, the 11th and 12th return 429
- malformed JSON returns a 400 JSON error with no stack trace

## Defects found and fixed in this round

| # | Found by | Defect | Fix | Regression test |
|---|---|---|---|---|
| D1 | User report | Typing in a second field of any dialog moved focus back to the first field after each keystroke (dialog focus effect re-ran because callers pass a new onClose on every render) | Modal keeps onClose in a ref; focus runs only when the dialog opens | frontend `tests/modal.test.tsx` (fails on old code) |
| D2 | White-box (new e2e) | Wrong verification/reset code attempts were rolled back with the failed request, so the 5-attempt limit never triggered | Attempt counter is committed before the error is returned; success work runs in the same transaction as consuming the code | `auth-flows.e2e-spec.ts` "limits wrong attempts" |
| D3 | Black-box (browser) | Two refreshes of the session at the same moment (a page reload while a refresh was in flight, or two tabs) were treated as token theft, revoking the session and signing the user out | 20-second grace window for a just-rotated refresh token while the session family is still live; older reuse still revokes the whole family | `app.e2e-spec.ts` "rotates refresh tokens, detects reuse…" (concurrent refresh succeeds; reuse after 21 s revokes) |
| D4 | Black-box (API) | Oversized JSON body (>100 KB) returned 500 instead of 413; malformed body errors from the body parser were treated as unexpected | Exception filter now maps body-parser errors to 413 PAYLOAD_TOO_LARGE / 400 MALFORMED_BODY | e2e "request body errors (D4)" |

Each fix was followed by a rerun of the full backend unit and e2e suites, the frontend suite, and both black-box runs.

## Not covered

- Google sign-in against real Google accounts. The token check was replaced by a stand-in in tests, because it needs your own OAuth client id. The server code uses Google's official library to verify the signature, audience and issuer.
- Real email delivery through Gmail or another provider (no credentials in the build environment). Codes and messages were checked through a captured mailer, and the SMTP options by unit tests.
- `docker compose` and the Dockerfiles (no Docker daemon in the build environment).
- The GitHub Actions workflow has not run on GitHub yet.
- Load, performance and accessibility audits, and browsers other than Chrome.
- Mobile layouts were checked by eye only, not by automated tests.
