export type Role = 'ORG_ADMIN' | 'DEPT_MANAGER' | 'AGENT' | 'REQUESTER'
export type TicketType = 'COMPLAINT' | 'SERVICE_REQUEST'
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
export type TicketStatus = 'OPEN' | 'PENDING_APPROVAL' | 'ASSIGNED' | 'IN_PROGRESS' | 'WAITING_FOR_REQUESTER' | 'RESOLVED' | 'CLOSED' | 'REJECTED' | 'CANCELLED'
export type TriageStatus = 'PENDING' | 'AUTO_ROUTED' | 'NEEDS_REVIEW' | 'CONFIRMED' | 'FAILED' | 'NOT_REQUIRED'
export type Visibility = 'PUBLIC' | 'INTERNAL'
export type SlaState = 'MET' | 'BREACHED' | 'PENDING' | 'OVERDUE' | 'N/A'

export const PRIORITIES: Priority[] = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
export const STATUSES: TicketStatus[] = ['OPEN', 'PENDING_APPROVAL', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_REQUESTER', 'RESOLVED', 'CLOSED', 'REJECTED', 'CANCELLED']
export const ROLES: Role[] = ['ORG_ADMIN', 'DEPT_MANAGER', 'AGENT', 'REQUESTER']

export interface Page<T> { items: T[]; meta: { page: number; limit: number; total: number; totalPages: number } }
export interface Me { id: string; email: string; name: string; isPlatformAdmin: boolean; memberships: { id: string; role: Role; organization: { id: string; name: string; slug: string } }[] }
export interface Ref { id: string; name: string | null }

export interface TicketListItem {
  id: string; reference: string; type: TicketType; subject: string; priority: Priority; status: TicketStatus; triageStatus: TriageStatus; version: number
  createdAt: string; updatedAt: string; firstResponseDueAt: string; resolutionDueAt: string; escalationLevel: number
  department: Ref | null; category: Ref | null; requester: Ref; assignee: Ref | null
  sla: { firstResponse: SlaState; resolution: SlaState }
}

export interface Approval { id: string; position: number; state: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; reason: string | null; decidedAt: string | null; stepName: string; approverRole: Role; approverDepartmentName: string | null; decidedByName: string | null }
export interface AiPrediction { id: string; predictedLabel: string | null; predictedCategoryId: string | null; predictedPriority: Priority | null; categoryConfidence: number | null; priorityConfidence: number | null; modelVersion: string; status: string; rationale: string | null; error: string | null; overrideReason: string | null; createdAt: string; latencyMs: number | null }

export interface TicketDetail {
  id: string; reference: string; type: TicketType; subject: string; description: string; priority: Priority; prioritySource: 'DEFAULT' | 'AI' | 'HUMAN'
  status: TicketStatus; triageStatus: TriageStatus; version: number; createdAt: string; updatedAt: string
  department: Ref | null; category: Ref | null; requester: Ref; assignee: Ref | null
  sla: { policyVersion: number; responseMinutes: number; resolutionMinutes: number; firstResponseDueAt: string; resolutionDueAt: string; firstResponseAt: string | null; resolvedAt: string | null; firstResponse: SlaState; resolution: SlaState; escalationLevel: number }
  resolutionNote: string | null; assignedAt: string | null; lastResolvedAt: string | null; closedAt: string | null; reopenCount: number
  approvals: Approval[]; feedback: { rating: number; comment: string | null; createdAt: string } | null; aiPrediction: AiPrediction | null
  permissions: {
    canView: boolean; canManage: boolean; isStaff: boolean; isRequester: boolean; isAssignee: boolean; isApprover: boolean
    transitions: { to: TicketStatus; label: string; reasonRequired: boolean }[]; canDecideApprovalId: string | null
    canTriage: boolean; canAssign: boolean; canComment: boolean; canAddInternalNote: boolean; canGiveFeedback: boolean
  }
}

export type HistoryItem =
  | { kind: 'event'; id: string; type: string; visibility: Visibility; data: Record<string, unknown>; createdAt: string; actorName: string | null }
  | { kind: 'comment'; id: string; body: string; visibility: Visibility; createdAt: string; actorName: string; actorRole: Role; isMine: boolean; byRequester: boolean; attachments: { id: string; originalName: string; sizeBytes: number; mimeType: string }[] }

export interface Attachment { id: string; originalName: string; mimeType: string; sizeBytes: number; visibility: Visibility; commentId: string | null; createdAt: string; uploaderName: string }
export interface Category { id: string; name: string; departmentId: string; departmentName: string; aiLabel: string | null; active: boolean }
export interface DepartmentMemberInfo { membershipId: string; name: string; email: string; role: Role; active: boolean; activeTickets: number }
export interface Department { id: string; name: string; description: string | null; active: boolean; openTickets: number; members: DepartmentMemberInfo[] }
export interface MembershipRow { id: string; role: Role; active: boolean; createdAt: string; userId: string; email: string; name: string; userActive: boolean; departments: { id: string; name: string }[]; activeTickets: number }
export interface WorkflowStep { name: string; approverRole: Role; approverDepartmentId: string | null; approverDepartmentName?: string | null; position?: number }
export interface Workflow { id: string; name: string; ticketType: TicketType; categoryId: string | null; categoryName: string | null; active: boolean; draftSteps: WorkflowStep[]; versions: { id: string; version: number; publishedAt: string; steps: WorkflowStep[] }[] }
export interface PendingApproval { id: string; ticketId: string; position: number; stepName: string; reference: string; subject: string; type: TicketType; priority: Priority; version: number; createdAt: string; requesterName: string; categoryName: string | null; totalSteps: number }
export interface SlaPolicy { id: string; priority: Priority; responseMinutes: number; resolutionMinutes: number; version: number; active: boolean; createdAt: string }
export interface EscalationRow { id: string; breachType: 'FIRST_RESPONSE' | 'RESOLUTION'; dueAt: string; level: number; detectedAt: string; ticketId: string; reference: string; subject: string; priority: Priority; status: TicketStatus; departmentName: string | null }
export interface Notification { id: string; ticketId: string | null; type: string; message: string; readAt: string | null; createdAt: string }
export interface AuditRow { id: string; action: string; entityType: string; entityId: string | null; changes: Record<string, unknown>; correlationId: string | null; createdAt: string; actorName: string | null; actorEmail: string | null }
export interface Overview {
  range: { from: string; to: string }
  kpis: { totalTickets: number; openBacklog: number; resolutionRate: number | null; avgFirstResponseMinutes: number | null; avgResolutionMinutes: number | null; slaResponseCompliance: number | null; slaResolutionCompliance: number | null; csat: number | null; csatResponses: number }
  sla: { obligation: string; met: number; breached: number }[]
  statusDistribution: { status: TicketStatus; count: number }[]
  priorityDistribution: { priority: Priority; count: number }[]
  ratingDistribution: { rating: number; count: number }[]
  agentWorkload: { membershipId: string; name: string; activeTickets: number }[]
}
export interface TrendPoint { date: string; created: number; resolved: number }
export interface DepartmentPerf { id: string; name: string; total: number; resolved: number; open: number; avgResponseMinutes: number | null; avgResolutionMinutes: number | null; resolutionMet: number; resolutionBreached: number; avgRating: number | null; ratings: number }
export interface OrgSummary { id: string; name: string; slug: string; isActive: boolean; createdAt: string; memberCount?: number; departmentCount?: number }
export interface AuthConfig { googleClientId: string | null; emailVerification: boolean }
export interface PublicOrg { name: string; slug: string }
export interface TokenResponse { accessToken: string; expiresIn: number; user: { id: string; email: string; name: string } }
