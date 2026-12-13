# API notes

- **Base URL:** `/api/v1` (health check at `/health`). The interactive OpenAPI documentation is served at **`/docs`** (JSON at `/docs-json`) when Swagger is enabled: on by default in development, off in production unless `SWAGGER=true`. Opening the API root `/` in a browser shows a short HTML page; API errors opened in a browser show a branded HTML page, while the app receives JSON.
- **Auth:** `Authorization: Bearer <accessToken>`. The refresh token is an HttpOnly cookie (`rd_refresh`) sent only to `/api/v1/auth/*`.
- **Errors:** `{ "statusCode": 409, "code": "STALE_VERSION", "message": "…", "requestId": "…" }`. Send `X-Request-Id` to correlate requests with the logs and the audit trail.
- **Pagination:** `?page=1&limit=20` (max 100). Responses look like `{ items: [...], meta: { page, limit, total, totalPages } }`.
- **Concurrency:** every ticket mutation includes the `version` the client last saw. A mismatch returns 409 `STALE_VERSION`.
- **Tenancy:** all organization data lives under `/organizations/:orgId`. Non-members get 404.

## Endpoints

Role notes: *staff* means ORG_ADMIN, DEPT_MANAGER or AGENT. Most endpoints also check access per ticket: requesters see their own tickets, and staff see tickets in their departments (org admins see all).

| Method | Path | Who |
|---|---|---|
| GET | `/auth/config` | public (Google client id if configured) |
| GET | `/auth/organizations` | public: names and slugs of active orgs for sign-up (30/min) |
| POST | `/auth/register` | public (5/min); optional `organizationSlug` joins as REQUESTER; sends a verification code |
| POST | `/auth/verify-email` | public (10/min); `{email, code}` → tokens + refresh cookie |
| POST | `/auth/resend-verification` | public (5/min); 60 s cooldown; generic answer |
| POST | `/auth/password/forgot` | public (5/min); generic answer |
| POST | `/auth/password/reset` | public (10/min); `{email, code, password}`; revokes all sessions |
| POST | `/auth/google` | public (10/min); `{credential, organizationSlug?}`; 404 when Google is not configured |
| POST | `/auth/join` | signed in; `{organizationSlug}` → REQUESTER membership |
| POST | `/auth/login` | public (10/min) |
| POST | `/auth/refresh` | refresh cookie + same Origin |
| POST | `/auth/logout` | refresh cookie + same Origin |
| GET | `/auth/me` | signed in |
| GET | `/health` | public |
| POST | `/organizations` | platform admin |
| GET | `/organizations` | signed in (platform admins get metadata for all orgs) |
| PATCH | `/platform/organizations/:id` | platform admin; `{name?, slug?, isActive?}`; deactivate instead of delete (no DELETE endpoint) |
| GET / PATCH | `/organizations/:orgId` | member / ORG_ADMIN |
| GET | `/organizations/:orgId/memberships` | ORG_ADMIN, DEPT_MANAGER |
| POST / PATCH | `/organizations/:orgId/memberships[/:id]` | ORG_ADMIN |
| GET | `/organizations/:orgId/departments` | member |
| POST / PATCH | `/organizations/:orgId/departments[/:id]` | ORG_ADMIN |
| POST / DELETE | `/organizations/:orgId/departments/:id/members/:membershipId` | ORG_ADMIN |
| GET | `/organizations/:orgId/categories[?includeInactive=true]` | member |
| POST / PATCH | `/organizations/:orgId/categories[/:id]` | ORG_ADMIN |
| GET | `/organizations/:orgId/tickets` | member (scoped) |
| POST | `/organizations/:orgId/tickets` | member |
| GET | `/organizations/:orgId/tickets/:id` | ticket access (includes the `permissions` block) |
| GET | `/organizations/:orgId/tickets/:id/history` | ticket access (internal items for staff only) |
| POST | `/organizations/:orgId/tickets/:id/triage` | DEPT_MANAGER of the department, ORG_ADMIN |
| POST | `/organizations/:orgId/tickets/:id/assign` | DEPT_MANAGER of the department, ORG_ADMIN |
| POST | `/organizations/:orgId/tickets/:id/transitions` | per the state machine |
| GET / POST | `/organizations/:orgId/tickets/:ticketId/comments` | ticket access (INTERNAL for staff only) |
| GET / POST | `/organizations/:orgId/tickets/:ticketId/attachments` | ticket access (multipart `files[]`, `visibility`, optional `commentId`) |
| GET | `/organizations/:orgId/tickets/:ticketId/attachments/:attachmentId` | ticket access + visibility |
| POST | `/organizations/:orgId/tickets/:ticketId/feedback` | requester, resolved or closed tickets, once |
| GET | `/organizations/:orgId/tickets/:ticketId/ai-predictions` | staff |
| GET | `/organizations/:orgId/approvals` | current eligible approver |
| POST | `/organizations/:orgId/tickets/:ticketId/approvals/:approvalId/decision` | eligible approver for the current step |
| GET | `/organizations/:orgId/workflows` | ORG_ADMIN, DEPT_MANAGER |
| POST | `/organizations/:orgId/workflows` | ORG_ADMIN |
| PUT | `/organizations/:orgId/workflows/:id/draft` | ORG_ADMIN |
| PATCH | `/organizations/:orgId/workflows/:id` (`{active}`) | ORG_ADMIN |
| POST | `/organizations/:orgId/workflows/:id/publish` | ORG_ADMIN |
| GET | `/organizations/:orgId/sla-policies` | ORG_ADMIN, DEPT_MANAGER |
| POST | `/organizations/:orgId/sla-policies` (new version) | ORG_ADMIN |
| GET | `/organizations/:orgId/escalations` | staff (scoped) |
| POST | `/organizations/:orgId/escalations/scan` | ORG_ADMIN |
| GET | `/organizations/:orgId/notifications[?unreadOnly=true]` | member (own only) |
| GET | `/organizations/:orgId/notifications/unread-count` | member |
| PATCH | `/organizations/:orgId/notifications/:id/read` | recipient |
| POST | `/organizations/:orgId/notifications/read-all` | member |
| GET | `/organizations/:orgId/analytics/overview` `…/trends` `…/departments` | staff (scoped); `from`, `to` (≤ 366 days), `departmentId`, `categoryId`, `priority`, `status` |
| GET | `/organizations/:orgId/audit-logs` | ORG_ADMIN (all), DEPT_MANAGER (their departments' tickets); `action` prefix, `entityType`, `from`, `to` |

### Ticket list query

`q` (reference or full-text), `status` and `priority` (comma-separated), `departmentId`, `categoryId`, `assigneeId` (or `unassigned`), `type`, `from`, `to`, `view` (`all`, `mine`, `assigned`, `queue`, `overdue`), `sortBy` (`createdAt`, `updatedAt`, `priority`, `status`, `reference`, `resolutionDueAt`, `subject`), `sortDir` (`asc` or `desc`), `page`, `limit`.

## Example requests

```bash
API=http://localhost:3000/api/v1

# Sign in (keeps the refresh cookie in cookies.txt)
TOKEN=$(curl -s -c cookies.txt -X POST $API/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"student@uni-a.test","password":"ResolveDesk!2026"}' | jq -r .accessToken)
ORG=$(curl -s $API/auth/me -H "Authorization: Bearer $TOKEN" | jq -r '.memberships[0].organization.id')

# Submit a complaint without a category (the AI triage suggests or routes it)
curl -s -X POST $API/organizations/$ORG/tickets -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"type":"COMPLAINT","subject":"Wi-Fi down in library","description":"No wireless connection on the second floor since 9am."}'

# Search my tickets
curl -s "$API/organizations/$ORG/tickets?q=wifi&status=OPEN,ASSIGNED&sortBy=createdAt&sortDir=desc&page=1&limit=10" \
  -H "Authorization: Bearer $TOKEN"

# Agent: move a ticket forward (version from the last GET)
curl -s -X POST $API/organizations/$ORG/tickets/$TICKET/transitions -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"targetStatus":"RESOLVED","reason":"Access point restarted","version":4}'

# Upload a file with a public reply
curl -s -X POST $API/organizations/$ORG/tickets/$TICKET/attachments -H "Authorization: Bearer $TOKEN" \
  -F visibility=PUBLIC -F files=@screenshot.png

# Approver decision
curl -s -X POST $API/organizations/$ORG/tickets/$TICKET/approvals/$APPROVAL/decision -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"decision":"REJECTED","reason":"No budget this quarter","version":2}'

# Refresh the access token (Origin must match FRONTEND_ORIGIN when sent)
curl -s -b cookies.txt -c cookies.txt -X POST $API/auth/refresh
```

## Error codes added in the final round

`EMAIL_NOT_VERIFIED` (403 on login with the right password), `ALREADY_VERIFIED`, `CODE_EXPIRED`, `INVALID_CODE` (400, says how many attempts are left), `TOO_MANY_ATTEMPTS` (429), `EMAIL_TAKEN` (409), `ORG_NOT_FOUND` (400), `ALREADY_MEMBER` (409), `GOOGLE_DISABLED` (404), `GOOGLE_INVALID` / `GOOGLE_EMAIL_UNVERIFIED` / `GOOGLE_MISMATCH` (401), `SLUG_TAKEN` (409), `PAYLOAD_TOO_LARGE` (413), `MALFORMED_BODY` (400).
