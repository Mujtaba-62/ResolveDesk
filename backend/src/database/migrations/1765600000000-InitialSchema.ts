import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial ResolveDesk schema. Hand-written so that tenant-aware composite
 * foreign keys, CHECK constraints and partial indexes are explicit.
 * Every tenant-owned table carries organization_id, and child rows reference
 * their parent through (organization_id, id) so a row can never point at a
 * record that belongs to a different organization.
 */
export class InitialSchema1765600000000 implements MigrationInterface {
  name = 'InitialSchema1765600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);

    await q.query(`CREATE TYPE membership_role AS ENUM ('ORG_ADMIN','DEPT_MANAGER','AGENT','REQUESTER')`);
    await q.query(`CREATE TYPE ticket_type AS ENUM ('COMPLAINT','SERVICE_REQUEST')`);
    await q.query(`CREATE TYPE ticket_priority AS ENUM ('LOW','MEDIUM','HIGH','URGENT')`);
    await q.query(`CREATE TYPE ticket_status AS ENUM ('OPEN','PENDING_APPROVAL','ASSIGNED','IN_PROGRESS','WAITING_FOR_REQUESTER','RESOLVED','CLOSED','REJECTED','CANCELLED')`);
    await q.query(`CREATE TYPE triage_status AS ENUM ('PENDING','AUTO_ROUTED','NEEDS_REVIEW','CONFIRMED','FAILED','NOT_REQUIRED')`);
    await q.query(`CREATE TYPE approval_state AS ENUM ('PENDING','APPROVED','REJECTED','CANCELLED')`);
    await q.query(`CREATE TYPE visibility AS ENUM ('PUBLIC','INTERNAL')`);
    await q.query(`CREATE TYPE breach_type AS ENUM ('FIRST_RESPONSE','RESOLUTION')`);
    await q.query(`CREATE TYPE outbox_status AS ENUM ('PENDING','PROCESSING','DONE','FAILED')`);

    await q.query(`CREATE SEQUENCE ticket_reference_seq START WITH 1001`);

    await q.query(`CREATE TABLE users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email varchar(254) NOT NULL,
      password_hash varchar(100) NOT NULL,
      name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
      is_active boolean NOT NULL DEFAULT true,
      is_platform_admin boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_users_email UNIQUE (email),
      CONSTRAINT ck_users_email_normalized CHECK (email = lower(trim(email)))
    )`);

    await q.query(`CREATE TABLE organizations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
      slug varchar(60) NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_organizations_slug UNIQUE (slug)
    )`);

    await q.query(`CREATE TABLE memberships (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      user_id uuid NOT NULL REFERENCES users(id),
      role membership_role NOT NULL,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_memberships_org_user UNIQUE (organization_id, user_id),
      CONSTRAINT uq_memberships_org_id UNIQUE (organization_id, id)
    )`);

    await q.query(`CREATE TABLE departments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      name varchar(100) NOT NULL CHECK (length(trim(name)) > 0),
      description varchar(500),
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_departments_org_name UNIQUE (organization_id, name),
      CONSTRAINT uq_departments_org_id UNIQUE (organization_id, id)
    )`);

    await q.query(`CREATE TABLE department_members (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      department_id uuid NOT NULL,
      membership_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_department_members UNIQUE (department_id, membership_id),
      CONSTRAINT fk_dm_department FOREIGN KEY (organization_id, department_id) REFERENCES departments(organization_id, id),
      CONSTRAINT fk_dm_membership FOREIGN KEY (organization_id, membership_id) REFERENCES memberships(organization_id, id)
    )`);

    await q.query(`CREATE TABLE categories (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      department_id uuid NOT NULL,
      name varchar(100) NOT NULL CHECK (length(trim(name)) > 0),
      ai_label varchar(40),
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_categories_org_name UNIQUE (organization_id, name),
      CONSTRAINT uq_categories_org_id UNIQUE (organization_id, id),
      CONSTRAINT fk_categories_department FOREIGN KEY (organization_id, department_id) REFERENCES departments(organization_id, id)
    )`);

    await q.query(`CREATE TABLE sla_policies (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      priority ticket_priority NOT NULL,
      response_minutes integer NOT NULL CHECK (response_minutes > 0),
      resolution_minutes integer NOT NULL CHECK (resolution_minutes > 0),
      version integer NOT NULL CHECK (version > 0),
      active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT ck_sla_resolution_after_response CHECK (resolution_minutes >= response_minutes),
      CONSTRAINT uq_sla_org_priority_version UNIQUE (organization_id, priority, version),
      CONSTRAINT uq_sla_org_id UNIQUE (organization_id, id)
    )`);
    await q.query(`CREATE UNIQUE INDEX uq_sla_one_active ON sla_policies (organization_id, priority) WHERE active`);

    await q.query(`CREATE TABLE workflows (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL REFERENCES organizations(id),
      name varchar(120) NOT NULL CHECK (length(trim(name)) > 0),
      ticket_type ticket_type NOT NULL,
      category_id uuid,
      active boolean NOT NULL DEFAULT true,
      draft_steps jsonb NOT NULL DEFAULT '[]'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_workflows_org_id UNIQUE (organization_id, id),
      CONSTRAINT fk_workflows_category FOREIGN KEY (organization_id, category_id) REFERENCES categories(organization_id, id)
    )`);
    // One active workflow per (type, category); NULL category is the type-wide fallback.
    await q.query(`CREATE UNIQUE INDEX uq_workflows_active_match ON workflows (organization_id, ticket_type, COALESCE(category_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE active`);

    await q.query(`CREATE TABLE workflow_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      workflow_id uuid NOT NULL,
      version integer NOT NULL CHECK (version > 0),
      ticket_type ticket_type NOT NULL,
      category_id uuid,
      published_at timestamptz NOT NULL DEFAULT now(),
      published_by uuid REFERENCES users(id),
      CONSTRAINT uq_workflow_versions UNIQUE (workflow_id, version),
      CONSTRAINT uq_workflow_versions_org_id UNIQUE (organization_id, id),
      CONSTRAINT fk_wv_workflow FOREIGN KEY (organization_id, workflow_id) REFERENCES workflows(organization_id, id),
      CONSTRAINT fk_wv_category FOREIGN KEY (organization_id, category_id) REFERENCES categories(organization_id, id)
    )`);

    await q.query(`CREATE TABLE workflow_steps (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      workflow_version_id uuid NOT NULL,
      position integer NOT NULL CHECK (position > 0),
      name varchar(120) NOT NULL,
      approver_role membership_role NOT NULL CHECK (approver_role IN ('ORG_ADMIN','DEPT_MANAGER')),
      approver_department_id uuid,
      CONSTRAINT uq_workflow_steps UNIQUE (workflow_version_id, position),
      CONSTRAINT uq_workflow_steps_org_id UNIQUE (organization_id, id),
      CONSTRAINT fk_ws_version FOREIGN KEY (organization_id, workflow_version_id) REFERENCES workflow_versions(organization_id, id),
      CONSTRAINT fk_ws_department FOREIGN KEY (organization_id, approver_department_id) REFERENCES departments(organization_id, id),
      CONSTRAINT ck_ws_manager_needs_department CHECK (approver_role <> 'DEPT_MANAGER' OR approver_department_id IS NOT NULL)
    )`);

    await q.query(`CREATE TABLE tickets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      reference varchar(20) NOT NULL,
      requester_membership_id uuid NOT NULL,
      department_id uuid,
      category_id uuid,
      assignee_membership_id uuid,
      type ticket_type NOT NULL,
      subject varchar(150) NOT NULL CHECK (length(trim(subject)) >= 5),
      description text NOT NULL CHECK (length(description) BETWEEN 10 AND 5000),
      priority ticket_priority NOT NULL DEFAULT 'MEDIUM',
      priority_source varchar(10) NOT NULL DEFAULT 'DEFAULT' CHECK (priority_source IN ('DEFAULT','AI','HUMAN')),
      status ticket_status NOT NULL DEFAULT 'OPEN',
      triage_status triage_status NOT NULL DEFAULT 'PENDING',
      version integer NOT NULL DEFAULT 1,
      workflow_version_id uuid,
      sla_policy_id uuid NOT NULL,
      first_response_due_at timestamptz NOT NULL,
      resolution_due_at timestamptz NOT NULL,
      first_response_at timestamptz,
      assigned_at timestamptz,
      resolved_at timestamptz,
      last_resolved_at timestamptz,
      closed_at timestamptz,
      resolution_note text,
      escalation_level integer NOT NULL DEFAULT 0,
      reopen_count integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_tickets_org_reference UNIQUE (organization_id, reference),
      CONSTRAINT uq_tickets_org_id UNIQUE (organization_id, id),
      CONSTRAINT fk_tickets_requester FOREIGN KEY (organization_id, requester_membership_id) REFERENCES memberships(organization_id, id),
      CONSTRAINT fk_tickets_assignee FOREIGN KEY (organization_id, assignee_membership_id) REFERENCES memberships(organization_id, id),
      CONSTRAINT fk_tickets_department FOREIGN KEY (organization_id, department_id) REFERENCES departments(organization_id, id),
      CONSTRAINT fk_tickets_category FOREIGN KEY (organization_id, category_id) REFERENCES categories(organization_id, id),
      CONSTRAINT fk_tickets_workflow_version FOREIGN KEY (organization_id, workflow_version_id) REFERENCES workflow_versions(organization_id, id),
      CONSTRAINT fk_tickets_sla FOREIGN KEY (organization_id, sla_policy_id) REFERENCES sla_policies(organization_id, id),
      CONSTRAINT ck_tickets_deadlines CHECK (resolution_due_at >= first_response_due_at)
    )`);
    await q.query(`CREATE INDEX ix_tickets_org_status_created ON tickets (organization_id, status, created_at)`);
    await q.query(`CREATE INDEX ix_tickets_org_dept_status ON tickets (organization_id, department_id, status)`);
    await q.query(`CREATE INDEX ix_tickets_org_assignee_status ON tickets (organization_id, assignee_membership_id, status)`);
    await q.query(`CREATE INDEX ix_tickets_org_requester_created ON tickets (organization_id, requester_membership_id, created_at)`);
    await q.query(`CREATE INDEX ix_tickets_open_response_due ON tickets (first_response_due_at) WHERE first_response_at IS NULL AND status NOT IN ('REJECTED','CANCELLED')`);
    await q.query(`CREATE INDEX ix_tickets_open_resolution_due ON tickets (resolution_due_at) WHERE resolved_at IS NULL AND status NOT IN ('REJECTED','CANCELLED')`);
    await q.query(`CREATE INDEX ix_tickets_search ON tickets USING gin (to_tsvector('simple', subject || ' ' || description))`);

    await q.query(`CREATE TABLE ticket_approvals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      ticket_id uuid NOT NULL,
      workflow_step_id uuid NOT NULL,
      position integer NOT NULL,
      state approval_state NOT NULL DEFAULT 'PENDING',
      decided_by uuid,
      reason varchar(1000),
      decided_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_ticket_approvals UNIQUE (ticket_id, workflow_step_id),
      CONSTRAINT fk_ta_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id),
      CONSTRAINT fk_ta_step FOREIGN KEY (organization_id, workflow_step_id) REFERENCES workflow_steps(organization_id, id),
      CONSTRAINT fk_ta_decider FOREIGN KEY (organization_id, decided_by) REFERENCES memberships(organization_id, id),
      CONSTRAINT ck_ta_decision CHECK ((state IN ('APPROVED','REJECTED')) = (decided_at IS NOT NULL AND decided_by IS NOT NULL) OR state = 'CANCELLED')
    )`);
    await q.query(`CREATE INDEX ix_ta_pending ON ticket_approvals (organization_id, state) WHERE state = 'PENDING'`);

    await q.query(`CREATE TABLE escalations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      ticket_id uuid NOT NULL,
      breach_type breach_type NOT NULL,
      due_at timestamptz NOT NULL,
      level integer NOT NULL CHECK (level IN (1,2)),
      detected_at timestamptz NOT NULL DEFAULT now(),
      notified_membership_ids uuid[] NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_escalations_dedupe UNIQUE (ticket_id, breach_type, due_at, level),
      CONSTRAINT fk_escalations_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id)
    )`);
    await q.query(`CREATE INDEX ix_escalations_org_created ON escalations (organization_id, created_at)`);

    await q.query(`CREATE TABLE comments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      ticket_id uuid NOT NULL,
      author_membership_id uuid NOT NULL,
      body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 5000),
      visibility visibility NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_comments_org_id UNIQUE (organization_id, id),
      CONSTRAINT fk_comments_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id),
      CONSTRAINT fk_comments_author FOREIGN KEY (organization_id, author_membership_id) REFERENCES memberships(organization_id, id)
    )`);
    await q.query(`CREATE INDEX ix_comments_ticket ON comments (ticket_id, created_at)`);

    await q.query(`CREATE TABLE attachments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      ticket_id uuid NOT NULL,
      comment_id uuid,
      uploader_membership_id uuid NOT NULL,
      storage_key varchar(100) NOT NULL,
      original_name varchar(255) NOT NULL,
      mime_type varchar(100) NOT NULL,
      size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
      visibility visibility NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_attachments_storage_key UNIQUE (storage_key),
      CONSTRAINT fk_attachments_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id),
      CONSTRAINT fk_attachments_comment FOREIGN KEY (organization_id, comment_id) REFERENCES comments(organization_id, id),
      CONSTRAINT fk_attachments_uploader FOREIGN KEY (organization_id, uploader_membership_id) REFERENCES memberships(organization_id, id)
    )`);
    await q.query(`CREATE INDEX ix_attachments_ticket ON attachments (ticket_id)`);

    await q.query(`CREATE TABLE feedback (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      ticket_id uuid NOT NULL,
      requester_membership_id uuid NOT NULL,
      rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment varchar(2000),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_feedback_ticket UNIQUE (ticket_id),
      CONSTRAINT fk_feedback_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id),
      CONSTRAINT fk_feedback_requester FOREIGN KEY (organization_id, requester_membership_id) REFERENCES memberships(organization_id, id)
    )`);

    await q.query(`CREATE TABLE notifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      recipient_membership_id uuid NOT NULL,
      ticket_id uuid,
      type varchar(40) NOT NULL,
      message varchar(500) NOT NULL,
      dedupe_key varchar(200),
      read_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_notifications_dedupe UNIQUE (dedupe_key),
      CONSTRAINT fk_notifications_recipient FOREIGN KEY (organization_id, recipient_membership_id) REFERENCES memberships(organization_id, id),
      CONSTRAINT fk_notifications_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id)
    )`);
    await q.query(`CREATE INDEX ix_notifications_unread ON notifications (recipient_membership_id, created_at DESC) WHERE read_at IS NULL`);
    await q.query(`CREATE INDEX ix_notifications_recipient ON notifications (recipient_membership_id, created_at DESC)`);

    await q.query(`CREATE TABLE outbox (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid REFERENCES organizations(id),
      event_type varchar(40) NOT NULL,
      payload jsonb NOT NULL,
      dedupe_key varchar(200) NOT NULL,
      status outbox_status NOT NULL DEFAULT 'PENDING',
      attempts integer NOT NULL DEFAULT 0,
      last_error varchar(500),
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      lease_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      processed_at timestamptz,
      CONSTRAINT uq_outbox_dedupe UNIQUE (dedupe_key)
    )`);
    await q.query(`CREATE INDEX ix_outbox_due ON outbox (status, next_attempt_at) WHERE status IN ('PENDING','PROCESSING')`);

    await q.query(`CREATE TABLE audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid REFERENCES organizations(id),
      actor_user_id uuid REFERENCES users(id),
      action varchar(60) NOT NULL,
      entity_type varchar(40) NOT NULL,
      entity_id uuid,
      safe_changes jsonb NOT NULL DEFAULT '{}'::jsonb,
      correlation_id varchar(64),
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await q.query(`CREATE INDEX ix_audit_org_created ON audit_logs (organization_id, created_at DESC)`);
    await q.query(`CREATE INDEX ix_audit_entity ON audit_logs (entity_type, entity_id)`);
    // Append-only: block UPDATE and DELETE at the database level.
    await q.query(`CREATE FUNCTION audit_logs_immutable() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END; $$ LANGUAGE plpgsql`);
    await q.query(`CREATE TRIGGER trg_audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable()`);

    await q.query(`CREATE TABLE ticket_events (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      ticket_id uuid NOT NULL,
      actor_membership_id uuid,
      type varchar(40) NOT NULL,
      visibility visibility NOT NULL,
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_te_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id),
      CONSTRAINT fk_te_actor FOREIGN KEY (organization_id, actor_membership_id) REFERENCES memberships(organization_id, id)
    )`);
    await q.query(`CREATE INDEX ix_ticket_events_ticket ON ticket_events (ticket_id, created_at)`);

    await q.query(`CREATE TABLE ai_predictions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL,
      ticket_id uuid NOT NULL,
      predicted_category_id uuid,
      predicted_label varchar(40),
      predicted_priority ticket_priority,
      category_confidence numeric(5,4),
      priority_confidence numeric(5,4),
      model_version varchar(60) NOT NULL,
      status varchar(20) NOT NULL CHECK (status IN ('SUGGESTED','APPLIED','ADVISORY','STALE','FAILED','OVERRIDDEN','ACCEPTED')),
      rationale varchar(500),
      latency_ms integer,
      error varchar(300),
      ticket_version integer NOT NULL,
      override_by uuid,
      override_reason varchar(500),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_ai_ticket FOREIGN KEY (organization_id, ticket_id) REFERENCES tickets(organization_id, id),
      CONSTRAINT fk_ai_category FOREIGN KEY (organization_id, predicted_category_id) REFERENCES categories(organization_id, id),
      CONSTRAINT fk_ai_override_by FOREIGN KEY (organization_id, override_by) REFERENCES memberships(organization_id, id)
    )`);
    await q.query(`CREATE INDEX ix_ai_predictions_ticket ON ai_predictions (ticket_id, created_at DESC)`);

    await q.query(`CREATE TABLE refresh_sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      token_hash varchar(64) NOT NULL,
      family_id uuid NOT NULL,
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      replaced_by uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_refresh_token_hash UNIQUE (token_hash)
    )`);
    await q.query(`CREATE INDEX ix_refresh_family ON refresh_sessions (family_id)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const t of ['refresh_sessions', 'ai_predictions', 'ticket_events', 'audit_logs', 'outbox', 'notifications', 'feedback', 'attachments', 'comments', 'escalations', 'ticket_approvals', 'tickets', 'workflow_steps', 'workflow_versions', 'workflows', 'sla_policies', 'categories', 'department_members', 'departments', 'memberships', 'organizations', 'users']) {
      await q.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
    }
    await q.query(`DROP FUNCTION IF EXISTS audit_logs_immutable`);
    await q.query(`DROP SEQUENCE IF EXISTS ticket_reference_seq`);
    for (const e of ['outbox_status', 'breach_type', 'visibility', 'approval_state', 'triage_status', 'ticket_status', 'ticket_priority', 'ticket_type', 'membership_role']) {
      await q.query(`DROP TYPE IF EXISTS ${e}`);
    }
  }
}
