import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { ApprovalState, BreachType, TicketPriority, Visibility } from './enums';

@Entity('ticket_approvals')
export class TicketApproval {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'ticket_id' }) ticketId: string;
  @Column({ name: 'workflow_step_id' }) workflowStepId: string;
  @Column() position: number;
  @Column({ type: 'enum', enum: ApprovalState, enumName: 'approval_state' }) state: ApprovalState;
  @Column({ name: 'decided_by', type: 'uuid', nullable: true }) decidedBy: string | null;
  @Column({ type: 'varchar', nullable: true }) reason: string | null;
  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true }) decidedAt: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('escalations')
export class Escalation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'ticket_id' }) ticketId: string;
  @Column({ name: 'breach_type', type: 'enum', enum: BreachType, enumName: 'breach_type' }) breachType: BreachType;
  @Column({ name: 'due_at', type: 'timestamptz' }) dueAt: Date;
  @Column() level: number;
  @Column({ name: 'detected_at', type: 'timestamptz' }) detectedAt: Date;
  @Column({ name: 'notified_membership_ids', type: 'uuid', array: true }) notifiedMembershipIds: string[];
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('comments')
export class Comment {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'ticket_id' }) ticketId: string;
  @Column({ name: 'author_membership_id' }) authorMembershipId: string;
  @Column({ type: 'text' }) body: string;
  @Column({ type: 'enum', enum: Visibility, enumName: 'visibility' }) visibility: Visibility;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('attachments')
export class Attachment {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'ticket_id' }) ticketId: string;
  @Column({ name: 'comment_id', type: 'uuid', nullable: true }) commentId: string | null;
  @Column({ name: 'uploader_membership_id' }) uploaderMembershipId: string;
  @Column({ name: 'storage_key', select: false }) storageKey: string;
  @Column({ name: 'original_name' }) originalName: string;
  @Column({ name: 'mime_type' }) mimeType: string;
  @Column({ name: 'size_bytes' }) sizeBytes: number;
  @Column({ type: 'enum', enum: Visibility, enumName: 'visibility' }) visibility: Visibility;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('feedback')
export class Feedback {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'ticket_id' }) ticketId: string;
  @Column({ name: 'requester_membership_id' }) requesterMembershipId: string;
  @Column({ type: 'smallint' }) rating: number;
  @Column({ type: 'varchar', nullable: true }) comment: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('ticket_events')
export class TicketEvent {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'ticket_id' }) ticketId: string;
  @Column({ name: 'actor_membership_id', type: 'uuid', nullable: true }) actorMembershipId: string | null;
  @Column() type: string;
  @Column({ type: 'enum', enum: Visibility, enumName: 'visibility' }) visibility: Visibility;
  @Column({ type: 'jsonb' }) data: Record<string, unknown>;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}

@Entity('ai_predictions')
export class AiPrediction {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'ticket_id' }) ticketId: string;
  @Column({ name: 'predicted_category_id', type: 'uuid', nullable: true }) predictedCategoryId: string | null;
  @Column({ name: 'predicted_label', type: 'varchar', nullable: true }) predictedLabel: string | null;
  @Column({ name: 'predicted_priority', type: 'enum', enum: TicketPriority, enumName: 'ticket_priority', nullable: true }) predictedPriority: TicketPriority | null;
  @Column({ name: 'category_confidence', type: 'numeric', precision: 5, scale: 4, nullable: true, transformer: { to: (v) => v, from: (v) => (v == null ? null : Number(v)) } }) categoryConfidence: number | null;
  @Column({ name: 'priority_confidence', type: 'numeric', precision: 5, scale: 4, nullable: true, transformer: { to: (v) => v, from: (v) => (v == null ? null : Number(v)) } }) priorityConfidence: number | null;
  @Column({ name: 'model_version' }) modelVersion: string;
  @Column() status: 'SUGGESTED' | 'APPLIED' | 'ADVISORY' | 'STALE' | 'FAILED' | 'OVERRIDDEN' | 'ACCEPTED';
  @Column({ type: 'varchar', nullable: true }) rationale: string | null;
  @Column({ name: 'latency_ms', type: 'int', nullable: true }) latencyMs: number | null;
  @Column({ type: 'varchar', nullable: true }) error: string | null;
  @Column({ name: 'ticket_version' }) ticketVersion: number;
  @Column({ name: 'override_by', type: 'uuid', nullable: true }) overrideBy: string | null;
  @Column({ name: 'override_reason', type: 'varchar', nullable: true }) overrideReason: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
