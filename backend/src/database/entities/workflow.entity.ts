import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { MembershipRole, TicketType } from './enums';

export interface DraftStep { name: string; approverRole: MembershipRole; approverDepartmentId: string | null }

@Entity('workflows')
export class Workflow {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column() name: string;
  @Column({ name: 'ticket_type', type: 'enum', enum: TicketType, enumName: 'ticket_type' }) ticketType: TicketType;
  @Column({ name: 'category_id', type: 'uuid', nullable: true }) categoryId: string | null;
  @Column() active: boolean;
  @Column({ name: 'draft_steps', type: 'jsonb' }) draftSteps: DraftStep[];
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;
}

@Entity('workflow_versions')
export class WorkflowVersion {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'workflow_id' }) workflowId: string;
  @Column() version: number;
  @Column({ name: 'ticket_type', type: 'enum', enum: TicketType, enumName: 'ticket_type' }) ticketType: TicketType;
  @Column({ name: 'category_id', type: 'uuid', nullable: true }) categoryId: string | null;
  @Column({ name: 'published_at', type: 'timestamptz' }) publishedAt: Date;
  @Column({ name: 'published_by', type: 'uuid', nullable: true }) publishedBy: string | null;
}

@Entity('workflow_steps')
export class WorkflowStep {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'workflow_version_id' }) workflowVersionId: string;
  @Column() position: number;
  @Column() name: string;
  @Column({ name: 'approver_role', type: 'enum', enum: MembershipRole, enumName: 'membership_role' }) approverRole: MembershipRole;
  @Column({ name: 'approver_department_id', type: 'uuid', nullable: true }) approverDepartmentId: string | null;
}
