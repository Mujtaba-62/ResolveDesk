import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import { TicketPriority, TicketStatus, TicketType, TriageStatus } from './enums';
import { Department } from './department.entity';
import { Category } from './category.entity';
import { Membership } from './membership.entity';

@Entity('tickets')
export class Ticket {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column() reference: string;
  @Column({ name: 'requester_membership_id' }) requesterMembershipId: string;
  @Column({ name: 'department_id', type: 'uuid', nullable: true }) departmentId: string | null;
  @Column({ name: 'category_id', type: 'uuid', nullable: true }) categoryId: string | null;
  @Column({ name: 'assignee_membership_id', type: 'uuid', nullable: true }) assigneeMembershipId: string | null;
  @Column({ type: 'enum', enum: TicketType, enumName: 'ticket_type' }) type: TicketType;
  @Column() subject: string;
  @Column({ type: 'text' }) description: string;
  @Column({ type: 'enum', enum: TicketPriority, enumName: 'ticket_priority' }) priority: TicketPriority;
  @Column({ name: 'priority_source' }) prioritySource: 'DEFAULT' | 'AI' | 'HUMAN';
  @Column({ type: 'enum', enum: TicketStatus, enumName: 'ticket_status' }) status: TicketStatus;
  @Column({ name: 'triage_status', type: 'enum', enum: TriageStatus, enumName: 'triage_status' }) triageStatus: TriageStatus;
  @VersionColumn() version: number;
  @Column({ name: 'workflow_version_id', type: 'uuid', nullable: true }) workflowVersionId: string | null;
  @Column({ name: 'sla_policy_id' }) slaPolicyId: string;
  @Column({ name: 'first_response_due_at', type: 'timestamptz' }) firstResponseDueAt: Date;
  @Column({ name: 'resolution_due_at', type: 'timestamptz' }) resolutionDueAt: Date;
  @Column({ name: 'first_response_at', type: 'timestamptz', nullable: true }) firstResponseAt: Date | null;
  @Column({ name: 'assigned_at', type: 'timestamptz', nullable: true }) assignedAt: Date | null;
  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true }) resolvedAt: Date | null;
  @Column({ name: 'last_resolved_at', type: 'timestamptz', nullable: true }) lastResolvedAt: Date | null;
  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true }) closedAt: Date | null;
  @Column({ name: 'resolution_note', type: 'text', nullable: true }) resolutionNote: string | null;
  @Column({ name: 'escalation_level' }) escalationLevel: number;
  @Column({ name: 'reopen_count' }) reopenCount: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;

  @ManyToOne(() => Department, { createForeignKeyConstraints: false }) @JoinColumn({ name: 'department_id' }) department?: Department | null;
  @ManyToOne(() => Category, { createForeignKeyConstraints: false }) @JoinColumn({ name: 'category_id' }) category?: Category | null;
  @ManyToOne(() => Membership, { createForeignKeyConstraints: false }) @JoinColumn({ name: 'requester_membership_id' }) requester?: Membership;
  @ManyToOne(() => Membership, { createForeignKeyConstraints: false }) @JoinColumn({ name: 'assignee_membership_id' }) assignee?: Membership | null;
}
