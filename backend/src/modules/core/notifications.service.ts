import { Injectable } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { DepartmentMember, Membership, MembershipRole, Notification } from '../../database/entities';
import { OUTBOX_EMAIL, OutboxService } from './outbox.service';
import { Clock } from '../../common/clock';

export interface NotifyInput {
  organizationId: string;
  recipientMembershipIds: string[];
  ticketId?: string | null;
  type: string;
  message: string;
  /** Optional dedupe key prefix; recipient id is appended. */
  dedupeKey?: string;
  email?: boolean;
}

/**
 * In-app notifications are authoritative. Email is queued through the outbox
 * and never contains complaint text, only a short message and a link.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly outbox: OutboxService, private readonly clock: Clock) {}

  async notify(em: EntityManager, n: NotifyInput): Promise<string[]> {
    const ids = [...new Set(n.recipientMembershipIds.filter(Boolean))];
    if (ids.length === 0) return [];
    // Recipients must be active members of the same organization.
    const valid = await em.getRepository(Membership).find({ where: { id: In(ids), organizationId: n.organizationId, active: true }, relations: { user: true } });
    const created: string[] = [];
    for (const m of valid) {
      const dedupeKey = n.dedupeKey ? `${n.dedupeKey}:${m.id}` : null;
      const res = await em.createQueryBuilder().insert().into(Notification)
        .values({ organizationId: n.organizationId, recipientMembershipId: m.id, ticketId: n.ticketId ?? null, type: n.type, message: n.message.slice(0, 500), dedupeKey, createdAt: this.clock.now() })
        .orIgnore().returning(['id']).execute();
      const inserted = res.raw?.length > 0;
      if (!inserted) continue;
      created.push(m.id);
      if (n.email !== false && m.user?.isActive) {
        await this.outbox.enqueue(em, n.organizationId, OUTBOX_EMAIL, {
          to: m.user.email, subject: `[ResolveDesk] ${n.message.slice(0, 120)}`, organizationId: n.organizationId, ticketId: n.ticketId ?? null, type: n.type, message: n.message.slice(0, 300),
        }, `email:${res.raw[0].id}`);
      }
    }
    return created;
  }

  async departmentManagers(em: EntityManager, organizationId: string, departmentId: string | null): Promise<string[]> {
    if (!departmentId) return [];
    const rows = await em.getRepository(DepartmentMember).createQueryBuilder('dm')
      .innerJoin(Membership, 'm', 'm.id = dm.membership_id AND m.organization_id = dm.organization_id')
      .where('dm.organization_id = :o AND dm.department_id = :d AND m.role = :r AND m.active = true', { o: organizationId, d: departmentId, r: MembershipRole.DEPT_MANAGER })
      .select('m.id', 'id').getRawMany<{ id: string }>();
    return rows.map((r) => r.id);
  }

  async orgAdmins(em: EntityManager, organizationId: string): Promise<string[]> {
    const rows = await em.getRepository(Membership).find({ where: { organizationId, role: MembershipRole.ORG_ADMIN, active: true }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  /** Department managers, falling back to org admins when the department has none. */
  async managersOrAdmins(em: EntityManager, organizationId: string, departmentId: string | null): Promise<string[]> {
    const managers = await this.departmentManagers(em, organizationId, departmentId);
    return managers.length > 0 ? managers : this.orgAdmins(em, organizationId);
  }
}
