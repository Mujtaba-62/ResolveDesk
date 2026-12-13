export * from './enums';
export * from './user.entity';
export * from './organization.entity';
export * from './membership.entity';
export * from './department.entity';
export * from './category.entity';
export * from './sla-policy.entity';
export * from './workflow.entity';
export * from './ticket.entity';
export * from './ticket-children.entity';
export * from './system.entity';
import { AuthCode, User } from './user.entity';
import { Organization } from './organization.entity';
import { Membership } from './membership.entity';
import { Department, DepartmentMember } from './department.entity';
import { Category } from './category.entity';
import { SlaPolicy } from './sla-policy.entity';
import { Workflow, WorkflowStep, WorkflowVersion } from './workflow.entity';
import { Ticket } from './ticket.entity';
import { AiPrediction, Attachment, Comment, Escalation, Feedback, TicketApproval, TicketEvent } from './ticket-children.entity';
import { AuditLog, Notification, OutboxEvent, RefreshSession } from './system.entity';

export const ALL_ENTITIES = [
  User, Organization, Membership, Department, DepartmentMember, Category, SlaPolicy, Workflow, WorkflowVersion, WorkflowStep,
  Ticket, TicketApproval, Escalation, Comment, Attachment, Feedback, TicketEvent, AiPrediction, AuditLog, Notification, OutboxEvent, RefreshSession, AuthCode,
];
