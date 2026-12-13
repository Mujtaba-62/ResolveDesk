# Architecture

## System overview

```mermaid
flowchart LR
  B[Browser: React SPA] -- "/api/v1 (JWT bearer + HttpOnly refresh cookie)" --> API
  subgraph API[NestJS API: modular monolith]
    G[Guards: throttle → JWT → tenant → role] --> C[Controllers + DTO validation]
    C --> S[Services: tickets, workflows, assignments, SLA, comments, attachments, feedback, analytics, audit]
    S --> O[(Outbox)]
    W[Outbox worker every 3s] --> O
    W --> AI[AI triage: TicketClassifier adapter → local TF-IDF + logistic regression]
    W --> M[Mailer: SMTP]
    J[Escalation cron every minute + advisory lock]
  end
  S --> PG[(PostgreSQL 16)]
  J --> PG
  AI --> PG
  S --> FS[(Private upload storage)]
  M --> MP[Mailpit / SMTP relay]
```

- **One deployable API, one database.** Background work runs in the same process but is safe with several replicas. The outbox uses `FOR UPDATE SKIP LOCKED` leases, and the escalation scan takes a transaction-level advisory lock.
- **Postgres is the source of truth.** Priority, role, organization, SLA deadlines and ticket state are never accepted from the client.
- **Time:** all timestamps are stored as `timestamptz` (UTC) and displayed in the browser's time zone. Services use an injectable `Clock`, so tests and the seed can simulate time.

## Request pipeline

1. `CorrelationIdMiddleware` assigns or propagates an `X-Request-Id`.
2. `ThrottlerGuard` applies a global limit, with stricter limits on login and register.
3. `JwtAuthGuard` verifies the access token (issuer, audience, expiry) and that the user is still active. Routes marked `@Public` skip it.
4. `TenantGuard` runs on routes with `:orgId`. It loads the active membership. Non-members get **404**, so the API never confirms that another organization's ids exist.
5. `RolesGuard` checks `@Roles(...)` and `@PlatformAdmin()`.
6. A `ValidationPipe` with whitelisting rejects unknown fields (for example `role` or `isPlatformAdmin` at registration).
7. Services repeat resource-level checks: a requester only sees their own tickets, agents and managers only see their departments, and internal notes and files are staff-only.
8. `HttpExceptionFilter` returns `{statusCode, code, message, requestId}`. It maps unique, foreign-key and check violations to 409 or 400 without leaking SQL.

## Ticket lifecycle

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> PENDING_APPROVAL: workflow matches (routing service)
  OPEN --> ASSIGNED: auto or manual assignment
  PENDING_APPROVAL --> ASSIGNED: last step approved
  PENDING_APPROVAL --> REJECTED: any step rejected (reason)
  ASSIGNED --> IN_PROGRESS
  IN_PROGRESS --> WAITING_FOR_REQUESTER
  WAITING_FOR_REQUESTER --> IN_PROGRESS: requester replies / agent resumes
  IN_PROGRESS --> RESOLVED: resolution note
  RESOLVED --> CLOSED: requester confirms or manager closes
  RESOLVED --> IN_PROGRESS: reopen within 7 days (reason)
  OPEN --> CANCELLED: requester (reason)
  PENDING_APPROVAL --> CANCELLED
  CLOSED --> [*]
  REJECTED --> [*]
  CANCELLED --> [*]
```

ASSIGNED, PENDING_APPROVAL and REJECTED can only be reached through the routing, assignment and approval services, never through the generic transition endpoint. Every mutation sends the ticket `version`. A mismatch returns `409 STALE_VERSION`.

## Creation, routing and triage flow

```mermaid
sequenceDiagram
  actor R as Requester
  participant API
  participant DB as PostgreSQL
  participant W as Outbox worker
  participant AI as Classifier
  R->>API: POST /tickets (type, subject, description, category?)
  API->>DB: TX: insert ticket (RD-xxxx), SLA snapshot, timeline, audit, outbox TRIAGE_REQUESTED + EMAIL
  alt category chosen
    API->>DB: route: workflow? → approvals : least-loaded agent
  end
  API-->>R: 201 reference
  W->>DB: claim outbox rows (SKIP LOCKED)
  W->>AI: classify(subject, description) with timeout
  AI-->>W: label + priority + calibrated confidences
  W->>DB: TX: validate against the org allowlist and current ticket version, store prediction
  alt no category, confidence ≥ threshold
    W->>DB: set category, AUTO_ROUTED, route
  else low confidence / OTHER
    W->>DB: NEEDS_REVIEW, notify managers
  end
```

## Use cases

```mermaid
flowchart LR
  Req([Requester]) --- U1[Submit complaint or service request]
  Req --- U2[Track tickets, reply, attach files]
  Req --- U3[Confirm, reopen, rate resolution]
  Ag([Agent]) --- U4[Work assigned tickets: reply, internal notes, status]
  Mgr([Department manager]) --- U5[Triage and override AI, assign, approve or reject]
  Mgr --- U6[Department reports, escalations, audit]
  Adm([Org admin]) --- U7[Departments, categories, members, roles]
  Adm --- U8[Workflows and SLA policies, manual SLA scan]
  PA([Platform admin]) --- U9[Create organizations, view metadata]
```

## Entity relationship diagram

All tenant tables carry `organization_id`. Relationships between tenant tables use composite foreign keys `(organization_id, x_id) → (organization_id, id)`, so a row can never point at another organization's data.

```mermaid
erDiagram
  users ||--o{ memberships : has
  users ||--o{ refresh_sessions : has
  organizations ||--o{ memberships : has
  organizations ||--o{ departments : has
  organizations ||--o{ sla_policies : has
  organizations ||--o{ workflows : has
  organizations ||--o{ audit_logs : records
  organizations ||--o{ outbox : queues
  departments ||--o{ department_members : has
  memberships ||--o{ department_members : joins
  departments ||--o{ categories : owns
  workflows ||--o{ workflow_versions : publishes
  workflow_versions ||--o{ workflow_steps : contains
  departments ||--o{ workflow_steps : "approver dept"
  categories ||--o{ workflows : "matches"
  memberships ||--o{ tickets : "requester / assignee"
  departments ||--o{ tickets : routes
  categories ||--o{ tickets : classifies
  sla_policies ||--o{ tickets : "snapshot"
  workflow_versions ||--o{ tickets : "pinned version"
  tickets ||--o{ ticket_approvals : requires
  workflow_steps ||--o{ ticket_approvals : "step"
  tickets ||--o{ comments : has
  tickets ||--o{ attachments : has
  comments ||--o{ attachments : "attached to"
  tickets ||--o| feedback : "rated by"
  tickets ||--o{ escalations : breaches
  tickets ||--o{ ticket_events : timeline
  tickets ||--o{ ai_predictions : predictions
  tickets ||--o{ notifications : about
  memberships ||--o{ notifications : receives

  users { uuid id PK; string email UK; string password_hash; bool is_active; bool is_platform_admin }
  organizations { uuid id PK; string name; string slug UK; bool is_active }
  memberships { uuid id PK; uuid organization_id FK; uuid user_id FK; enum role; bool active }
  departments { uuid id PK; uuid organization_id FK; string name; bool active }
  categories { uuid id PK; uuid department_id FK; string name; string ai_label; bool active }
  sla_policies { uuid id PK; enum priority; int response_minutes; int resolution_minutes; int version; bool active }
  workflows { uuid id PK; string name; enum ticket_type; uuid category_id FK; jsonb draft_steps; bool active }
  workflow_versions { uuid id PK; uuid workflow_id FK; int version; timestamptz published_at }
  workflow_steps { uuid id PK; uuid workflow_version_id FK; int position; enum approver_role; uuid approver_department_id FK }
  tickets { uuid id PK; string reference UK; enum type; enum status; enum priority; enum triage_status; int version; timestamptz first_response_due_at; timestamptz resolution_due_at; int escalation_level }
  ticket_approvals { uuid id PK; uuid ticket_id FK; int position; enum state; string reason }
  comments { uuid id PK; uuid ticket_id FK; text body; enum visibility }
  attachments { uuid id PK; uuid ticket_id FK; uuid comment_id FK; string storage_key; string mime_type; int size_bytes; enum visibility }
  feedback { uuid id PK; uuid ticket_id FK "unique"; smallint rating "1-5" }
  escalations { uuid id PK; uuid ticket_id FK; enum breach_type; timestamptz due_at; int level }
  ticket_events { uuid id PK; uuid ticket_id FK; string type; enum visibility; jsonb data }
  ai_predictions { uuid id PK; uuid ticket_id FK; string predicted_label; numeric category_confidence; string model_version; string status }
  notifications { uuid id PK; uuid recipient_membership_id FK; string type; string dedupe_key UK; timestamptz read_at }
  outbox { uuid id PK; string event_type; jsonb payload; enum status; int attempts; timestamptz next_attempt_at }
  audit_logs { uuid id PK; uuid actor_user_id FK; string action; string entity_type; jsonb safe_changes }
  refresh_sessions { uuid id PK; uuid user_id FK; string token_hash; uuid family_id; timestamptz revoked_at }
```

### Notable constraints

- `CHECK` constraints include: rating between 1 and 5; positive SLA minutes, with resolution ≥ response; resolution due ≥ first-response due; attachment size > 0 and ≤ 10 MB; subject ≥ 5 and description 10 to 5000 characters; escalation level 1 or 2; a DEPT_MANAGER approval step must name a department; decided approvals must record who decided and when; lowercase emails; and a valid slug format.
- Unique constraints and partial unique indexes: one active SLA policy per (org, priority); one active workflow per (org, type, category or fallback); one feedback per ticket; department and category names unique per org; ticket reference unique per org; one approval per (ticket, step).
- `escalations` is unique on (ticket, breach_type, due_at, level). `notifications.dedupe_key` and `outbox.dedupe_key` are unique. Together these make the background jobs idempotent.
- `audit_logs` has a trigger that rejects `UPDATE` and `DELETE`, so it is append-only.
- A GIN full-text index (`to_tsvector('simple', subject || ' ' || description)`) powers search, together with matching on the reference.

## Frontend structure

- `app/App.tsx`: providers (QueryClient, Router, Auth, Toasts) and lazy-loaded routes. Role gates in `ProtectedRoute` are for UX only; the API enforces everything.
- `api/client.ts`: the access token is kept in memory. On a 401, one shared refresh call runs and the request is retried once. A failed refresh signs the user out. The query cache is cleared on logout and on organization switch, so data never leaks between tenants.
- Server state is held in TanStack Query with keys prefixed by `orgId`. Forms use react-hook-form and zod schemas that mirror the backend DTO limits.
- Accessibility: labelled inputs, `aria-invalid`, focus-trapped dialogs, status badges that show text as well as colour, and `aria-live` toasts.
