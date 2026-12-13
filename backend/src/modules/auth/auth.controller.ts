import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { CorrelationId, CurrentUser, Public } from '../../common/decorators';
import { AppRequest, AuthUser } from '../../common/request-context';
import { AuthService } from './auth.service';
import { EmailDto, GoogleLoginDto, JoinOrganizationDto, LoginDto, RegisterWithOrgDto, ResetPasswordDto, VerifyEmailDto } from './dto/auth.dto';

export const REFRESH_COOKIE = 'rd_refresh';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {}

  private setCookie(res: Response, token: string) {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true, secure: this.cfg.cookieSecure, sameSite: 'strict', path: '/api/v1/auth', maxAge: this.cfg.jwt.refreshTtlDays * 86400_000,
    });
  }

  /** CSRF defense for cookie-authenticated endpoints: if an Origin header is sent it must be allowlisted. */
  private checkOrigin(req: AppRequest) {
    const origin = req.header('origin');
    if (origin && !this.cfg.frontendOrigins.includes(origin)) throw new ForbiddenException({ statusCode: 403, code: 'BAD_ORIGIN', message: 'Origin not allowed' });
  }

  /** Public settings the sign-in page needs (no secrets). */
  @Public() @Get('config')
  config() { return { googleClientId: this.cfg.googleClientId, emailVerification: true }; }

  /** Organizations open for self-service sign-up as a requester (name and code only). */
  @Public() @Get('organizations') @Throttle({ default: { limit: 30, ttl: 60_000 } })
  organizations() { return this.auth.publicOrganizations(); }

  @Public() @Post('register') @Throttle({ default: { limit: 5, ttl: 60_000 } })
  register(@Body() dto: RegisterWithOrgDto, @CorrelationId() cid: string) { return this.auth.register(dto, cid); }

  @Public() @Post('verify-email') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyEmail(@Body() dto: VerifyEmailDto, @Res({ passthrough: true }) res: Response, @CorrelationId() cid: string) {
    const { refreshToken, ...rest } = await this.auth.verifyEmail(dto, cid);
    this.setCookie(res, refreshToken);
    return rest;
  }

  @Public() @Post('resend-verification') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  resend(@Body() dto: EmailDto) { return this.auth.resendVerification(dto.email); }

  @Public() @Post('password/forgot') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  forgot(@Body() dto: EmailDto, @CorrelationId() cid: string) { return this.auth.forgotPassword(dto.email, cid); }

  @Public() @Post('password/reset') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  reset(@Body() dto: ResetPasswordDto, @CorrelationId() cid: string) { return this.auth.resetPassword(dto, cid); }

  @Public() @Post('google') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async google(@Body() dto: GoogleLoginDto, @Res({ passthrough: true }) res: Response, @CorrelationId() cid: string) {
    const { refreshToken, ...rest } = await this.auth.googleLogin(dto, cid);
    this.setCookie(res, refreshToken);
    return rest;
  }

  /** Join an organization as a requester (self-service). */
  @ApiBearerAuth() @Post('join') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  join(@Body() dto: JoinOrganizationDto, @CurrentUser() user: AuthUser, @CorrelationId() cid: string) { return this.auth.joinOrganization(user.id, dto.organizationSlug, cid); }

  @Public() @Post('login') @HttpCode(200) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response, @CorrelationId() cid: string) {
    const { refreshToken, ...rest } = await this.auth.login(dto, cid);
    this.setCookie(res, refreshToken);
    return rest;
  }

  @Public() @Post('refresh') @HttpCode(200) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response, @CorrelationId() cid: string) {
    this.checkOrigin(req);
    const { refreshToken, ...rest } = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], cid);
    this.setCookie(res, refreshToken);
    return rest;
  }

  @Public() @Post('logout') @HttpCode(204)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response, @CorrelationId() cid: string) {
    this.checkOrigin(req);
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE], cid);
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  }

  @ApiBearerAuth() @Get('me')
  me(@CurrentUser() user: AuthUser) { return this.auth.me(user.id); }
}
