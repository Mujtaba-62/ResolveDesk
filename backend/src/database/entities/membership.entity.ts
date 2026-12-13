import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { MembershipRole } from './enums';
import { Organization } from './organization.entity';
import { User } from './user.entity';

@Entity('memberships')
export class Membership {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'user_id' }) userId: string;
  @Column({ type: 'enum', enum: MembershipRole, enumName: 'membership_role' }) role: MembershipRole;
  @Column() active: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' }) updatedAt: Date;

  @ManyToOne(() => User, { createForeignKeyConstraints: false }) @JoinColumn({ name: 'user_id' }) user?: User;
  @ManyToOne(() => Organization, { createForeignKeyConstraints: false }) @JoinColumn({ name: 'organization_id' }) organization?: Organization;
}
