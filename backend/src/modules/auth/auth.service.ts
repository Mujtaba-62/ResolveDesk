import { ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { DataSource, IsNull } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { Clock } from '../../common/clock';
import { badRequest, conflict, forbidden } from '../../common/errors';
import { Membership, MembershipRole, Organization, RefreshSession, User } from '../../database/entities';
import { AuditService } from '../core/audit.service';
import { AuthCodeService } from './auth-code.service';
import { GoogleLoginDto, LoginDto, RegisterWithOrgDto, ResetPasswordDto, VerifyEmailDto } from './dto/auth.dto';
import { GoogleVerifier } from './google-verifier';
import { EntityManager } from 'typeorm';

export const BCRYPT_ROUNDS = 12;
/** Concurrent refreshes (multiple tabs, reloads) within this window are not treated as token theft. */
export const REFRESH_REUSE_GRACE_MS = 20_000;
// Used to equalize timing when the email is unknown.
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-not-a-password', BCRYPT_ROUNDS);

export interface IssuedTokens { accessToken: string; refreshToken: string; expiresIn: number }

@Injectable()
export class AuthService {
  constructor(
    private readonly ds: DataSource,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly codes: AuthCodeService,
    private readonly google: GoogleVerifier,
  ) {}

  static hashToken(token: string) { return createHash('sha256').update(token).digest('hex'); }

  /** Active organizations people can join as requesters (name and slug only). */
  async publicOrganizations() {
    return this.ds.query(`SELECT name, slug FROM organizations WHERE is_active ORDER BY name`);
  }

  private async findJoinableOrg(em: EntityManager, slug?: string) {
    if (!slug) return null;
    const org = await em.getRepository(Organization).findOne({ where: { slug, isActive: true } });
    if (!org) throw badRequest('ORG_NOT_FOUND', 'No active organization with that code');
    return org;
  }

  /** Self-service join: always REQUESTER. Staff roles are only granted by an org admin. */
  private async joinAsRequester(em: EntityManager, userId: string, org: Organization, correlationId?: string) {
    const existing = await em.getRepository(Membership).findOne({ where: { organizationId: org.id, userId } });
    if (existing) {
      // Never reactivate or change a membership an admin has set up or disabled.
      if (!existing.active) throw forbidden('Your access to this organization has been disabled by an administrator');
      throw conflict('ALREADY_MEMBER', `You are already a member of ${org.name}`);
    }
    const m = await em.getRepository(Membership).save(em.getRepository(Membership).create({ organizationId: org.id, userId, role: MembershipRole.REQUESTER, active: true }));
    await this.audit.record(em, { organizationId: org.id, actorUserId: userId, action: 'membership.self_join', entityType: 'membership', entityId: m.id, changes: { role: MembershipRole.REQUESTER }, correlationId });
    return m;
  }

  async register(dto: RegisterWithOrgDto, correlationId?: string) {
    const repo = this.ds.getRepository(User);
    if (await repo.exist({ where: { email: dto.email } })) throw conflict('EMAIL_TAKEN', 'An account with this email already exists. Sign in or reset your password.');
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const user = await this.ds.transaction(async (em) => {
      const org = await this.findJoinableOrg(em, dto.organizationSlug);
      const u = await em.getRepository(User).save(em.getRepository(User).create({ email: dto.email, name: dto.name, passwordHash, isActive: true, isPlatformAdmin: false, emailVerifiedAt: null }));
      if (org) await this.joinAsRequester(em, u.id, org, correlationId);
      await this.audit.record(em, { organizationId: null, actorUserId: u.id, action: 'auth.register', entityType: 'user', entityId: u.id, changes: { organization: org?.slug ?? null }, correlationId });
      return u;
    });
    const sent = await this.codes.issue(user, 'VERIFY_EMAIL');
    return { id: user.id, email: user.email, name: user.name, verificationRequired: true, emailDelivered: sent?.delivered ?? false };
  }

  /** Generic response whether or not the account exists (no account enumeration). */
  async resendVerification(email: string) {
    const user = await this.ds.getRepository(User).findOne({ where: { email } });
    let emailDelivered = true;
    if (user && user.isActive && !user.emailVerifiedAt) {
      const r = await this.codes.issue(user, 'VERIFY_EMAIL');
      if (r) emailDelivered = r.delivered;
    }
    return { ok: true, emailDelivered };
  }

  async verifyEmail(dto: VerifyEmailDto, correlationId?: string) {
    const user = await this.ds.getRepository(User).findOne({ where: { email: dto.email } });
    if (!user || !user.isActive) throw badRequest('CODE_EXPIRED', 'This code has expired or was replaced. Request a new code.');
    if (!user.emailVerifiedAt) {
      await this.codes.consume(user.id, 'VERIFY_EMAIL', dto.code, async (em) => {
        await em.getRepository(User).update({ id: user.id }, { emailVerifiedAt: this.clock.now() });
        await this.audit.record(em, { organizationId: null, actorUserId: user.id, action: 'auth.email_verified', entityType: 'user', entityId: user.id, correlationId });
      });
    } else {
      throw badRequest('ALREADY_VERIFIED', 'This email is already verified. Please sign in.');
    }
    const tokens = await this.issue(user.id, randomUUID());
    return { ...tokens, user: { id: user.id, email: user.email, name: user.name } };
  }

  async forgotPassword(email: string, correlationId?: string) {
    const user = await this.ds.getRepository(User).findOne({ where: { email } });
    let emailDelivered = true;
    if (user && user.isActive) {
      const r = await this.codes.issue(user, 'RESET_PASSWORD');
      if (r) emailDelivered = r.delivered;
      await this.audit.record(this.ds.manager, { organizationId: null, actorUserId: user.id, action: 'auth.password_reset_requested', entityType: 'user', entityId: user.id, correlationId });
    }
    return { ok: true, emailDelivered };
  }

  async resetPassword(dto: ResetPasswordDto, correlationId?: string) {
    const user = await this.ds.getRepository(User).findOne({ where: { email: dto.email } });
    if (!user || !user.isActive) throw badRequest('CODE_EXPIRED', 'This code has expired or was replaced. Request a new code.');
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    await this.codes.consume(user.id, 'RESET_PASSWORD', dto.code, async (em) => {
      // Receiving the code proves the mailbox, so the email counts as verified too.
      await em.getRepository(User).update({ id: user.id }, { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? this.clock.now() });
      await em.getRepository(RefreshSession).update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: this.clock.now() }); // sign out everywhere
      await this.audit.record(em, { organizationId: null, actorUserId: user.id, action: 'auth.password_reset', entityType: 'user', entityId: user.id, correlationId });
    });
    return { ok: true };
  }

  /** Sign in or sign up with a Google ID token. Accounts are linked by verified email. */
  async googleLogin(dto: GoogleLoginDto, correlationId?: string) {
    if (!this.cfg.googleClientId) throw new NotFoundException({ statusCode: 404, code: 'GOOGLE_DISABLED', message: 'Google sign-in is not configured' });
    const id = await this.google.verify(dto.credential);
    if (!id) throw new UnauthorizedException({ statusCode: 401, code: 'GOOGLE_INVALID', message: 'Google sign-in failed. Please try again.' });
    if (!id.emailVerified) throw new UnauthorizedException({ statusCode: 401, code: 'GOOGLE_EMAIL_UNVERIFIED', message: 'Your Google email address is not verified' });
    const result = await this.ds.transaction(async (em) => {
      const repo = em.getRepository(User);
      let user = await repo.createQueryBuilder('u').addSelect('u.googleSub').where('u.google_sub = :sub', { sub: id.sub }).getOne()
        ?? await repo.createQueryBuilder('u').addSelect('u.googleSub').where('u.email = :e', { e: id.email }).setLock('pessimistic_write').getOne();
      let created = false;
      if (user) {
        if (user.googleSub && user.googleSub !== id.sub) throw new UnauthorizedException({ statusCode: 401, code: 'GOOGLE_MISMATCH', message: 'This email is linked to a different Google account' });
        if (!user.isActive) throw new UnauthorizedException({ statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'This account is disabled' });
        await repo.update({ id: user.id }, { googleSub: id.sub, emailVerifiedAt: user.emailVerifiedAt ?? this.clock.now() });
      } else {
        // Random, never-revealed password: this account signs in with Google (or after a password reset).
        const passwordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), BCRYPT_ROUNDS);
        user = await repo.save(repo.create({ email: id.email, name: id.name.slice(0, 120), passwordHash, isActive: true, isPlatformAdmin: false, emailVerifiedAt: this.clock.now(), googleSub: id.sub }));
        created = true;
      }
      const org = await this.findJoinableOrg(em, dto.organizationSlug);
      if (org) {
        const has = await em.getRepository(Membership).exist({ where: { organizationId: org.id, userId: user.id } });
        if (!has) await this.joinAsRequester(em, user.id, org, correlationId);
      }
      await this.audit.record(em, { organizationId: null, actorUserId: user.id, action: created ? 'auth.google_signup' : 'auth.google_login', entityType: 'user', entityId: user.id, correlationId });
      return { id: user.id, email: user.email, name: user.name };
    });
    const tokens = await this.issue(result.id, randomUUID());
    return { ...tokens, user: result };
  }

  async joinOrganization(userId: string, organizationSlug: string, correlationId?: string) {
    return this.ds.transaction(async (em) => {
      const org = (await this.findJoinableOrg(em, organizationSlug))!;
      const m = await this.joinAsRequester(em, userId, org, correlationId);
      return { membershipId: m.id, role: m.role, organization: { id: org.id, name: org.name, slug: org.slug } };
    });
  }

  async login(dto: LoginDto, correlationId?: string): Promise<IssuedTokens & { user: { id: string; email: string; name: string } }> {
    const user = await this.ds.getRepository(User).createQueryBuilder('u').addSelect('u.passwordHash').where('u.email = :e', { e: dto.email }).getOne();
    const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok || !user.isActive) {
      await this.audit.record(this.ds.manager, { organizationId: null, actorUserId: user?.id ?? null, action: 'auth.login_failed', entityType: 'user', entityId: user?.id ?? null, correlationId });
      throw new UnauthorizedException({ statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }
    // Only revealed after a correct password, so it does not leak which emails exist.
    if (!user.emailVerifiedAt) throw new ForbiddenException({ statusCode: 403, code: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email address first. We can send you a new code.' });
    const tokens = await this.issue(user.id, randomUUID());
    await this.audit.record(this.ds.manager, { organizationId: null, actorUserId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, correlationId });
    return { ...tokens, user: { id: user.id, email: user.email, name: user.name } };
  }

  private async issue(userId: string, familyId: string): Promise<IssuedTokens> {
    const accessToken = await this.jwt.signAsync({ sub: userId }, { expiresIn: this.cfg.jwt.accessTtlSeconds });
    const refreshToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(this.clock.now().getTime() + this.cfg.jwt.refreshTtlDays * 86400_000);
    await this.ds.getRepository(RefreshSession).insert({ userId, familyId, tokenHash: AuthService.hashToken(refreshToken), expiresAt });
    return { accessToken, refreshToken, expiresIn: this.cfg.jwt.accessTtlSeconds };
  }

  /** Rotates the refresh token. Reuse of an already-rotated token revokes the whole family. */
  async refresh(token: string | undefined, correlationId?: string): Promise<IssuedTokens> {
    if (!token) throw new UnauthorizedException();
    const hash = AuthService.hashToken(token);
    const result = await this.ds.transaction(async (em) => {
      const repo = em.getRepository(RefreshSession);
      const session = await repo.createQueryBuilder('s').setLock('pessimistic_write').where('s.token_hash = :hash', { hash }).getOne();
      if (!session) throw new UnauthorizedException();
      const now = this.clock.now();
      if (session.revokedAt) {
        // Grace window: two tabs, or a reload while a refresh is in flight, can present the
        // just-rotated token at the same time. Within a few seconds of rotation (and while the
        // family is still alive) that is not theft, so issue another token in the same family.
        const live = session.replacedBy && now.getTime() - session.revokedAt.getTime() <= REFRESH_REUSE_GRACE_MS
          && await repo.exist({ where: { familyId: session.familyId, revokedAt: IsNull() } });
        if (live) {
          const user = await em.getRepository(User).findOne({ where: { id: session.userId } });
          if (!user?.isActive || session.expiresAt <= now) throw new UnauthorizedException();
          const accessToken = await this.jwt.signAsync({ sub: user.id }, { expiresIn: this.cfg.jwt.accessTtlSeconds });
          const refreshToken = randomBytes(32).toString('base64url');
          await repo.insert({ userId: user.id, familyId: session.familyId, tokenHash: AuthService.hashToken(refreshToken), expiresAt: session.expiresAt });
          return { accessToken, refreshToken, expiresIn: this.cfg.jwt.accessTtlSeconds };
        }
        // Reuse of a rotated token: revoke the whole family (committed before we reject).
        await repo.update({ familyId: session.familyId, revokedAt: IsNull() }, { revokedAt: now });
        await this.audit.record(em, { organizationId: null, actorUserId: session.userId, action: 'auth.refresh_reuse_detected', entityType: 'refresh_session', entityId: session.id, correlationId });
        return null;
      }
      if (session.expiresAt <= now) throw new UnauthorizedException();
      const user = await em.getRepository(User).findOne({ where: { id: session.userId } });
      if (!user?.isActive) throw new UnauthorizedException();
      const accessToken = await this.jwt.signAsync({ sub: user.id }, { expiresIn: this.cfg.jwt.accessTtlSeconds });
      const refreshToken = randomBytes(32).toString('base64url');
      const next = await repo.save(repo.create({ userId: user.id, familyId: session.familyId, tokenHash: AuthService.hashToken(refreshToken), expiresAt: session.expiresAt }));
      await repo.update({ id: session.id }, { revokedAt: now, replacedBy: next.id });
      return { accessToken, refreshToken, expiresIn: this.cfg.jwt.accessTtlSeconds };
    });
    if (!result) throw new UnauthorizedException({ statusCode: 401, code: 'REFRESH_REUSED', message: 'Session revoked' });
    return result;
  }

  async logout(token: string | undefined, correlationId?: string) {
    if (!token) return;
    const repo = this.ds.getRepository(RefreshSession);
    const session = await repo.findOne({ where: { tokenHash: AuthService.hashToken(token) } });
    if (!session) return;
    await repo.update({ familyId: session.familyId, revokedAt: IsNull() }, { revokedAt: this.clock.now() });
    await this.audit.record(this.ds.manager, { organizationId: null, actorUserId: session.userId, action: 'auth.logout', entityType: 'user', entityId: session.userId, correlationId });
  }

  async me(userId: string) {
    const user = await this.ds.getRepository(User).findOneOrFail({ where: { id: userId } });
    const memberships = await this.ds.getRepository(Membership).createQueryBuilder('m')
      .innerJoinAndSelect('m.organization', 'o')
      .where('m.user_id = :userId AND m.active = true AND o.is_active = true', { userId })
      .orderBy('o.name', 'ASC').getMany();
    return {
      id: user.id, email: user.email, name: user.name, isPlatformAdmin: user.isPlatformAdmin,
      memberships: memberships.map((m) => ({ id: m.id, role: m.role, organization: { id: m.organizationId, name: (m.organization as Organization).name, slug: (m.organization as Organization).slug } })),
    };
  }
}
