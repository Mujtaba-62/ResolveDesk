import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { TicketPriority } from './enums';

@Entity('sla_policies')
export class SlaPolicy {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ type: 'enum', enum: TicketPriority, enumName: 'ticket_priority' }) priority: TicketPriority;
  @Column({ name: 'response_minutes' }) responseMinutes: number;
  @Column({ name: 'resolution_minutes' }) resolutionMinutes: number;
  @Column() version: number;
  @Column() active: boolean;
  @Column({ name: 'created_by', type: 'uuid', nullable: true }) createdBy: string | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
}
