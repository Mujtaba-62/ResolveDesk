import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { DataSource } from 'typeorm';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { User } from '../../database/entities';
import { AuthUser } from '../../common/request-context';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(@Inject(APP_CONFIG) cfg: AppConfig, private readonly ds: DataSource) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: cfg.jwt.accessSecret,
      issuer: cfg.jwt.issuer,
      audience: cfg.jwt.audience,
      algorithms: ['HS256'],
      ignoreExpiration: false,
    });
  }

  /** Re-checks the user on every request so disabled accounts lose access immediately. */
  async validate(payload: { sub: string }): Promise<AuthUser> {
    const user = await this.ds.getRepository(User).findOne({ where: { id: payload.sub } });
    if (!user || !user.isActive) throw new UnauthorizedException();
    return { id: user.id, email: user.email, name: user.name, isPlatformAdmin: user.isPlatformAdmin };
  }
}
