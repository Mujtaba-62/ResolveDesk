import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { AuthCodeService } from './auth-code.service';
import { GoogleIdTokenVerifier, GoogleVerifier } from './google-verifier';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      inject: [APP_CONFIG],
      useFactory: (cfg: AppConfig) => ({ secret: cfg.jwt.accessSecret, signOptions: { issuer: cfg.jwt.issuer, audience: cfg.jwt.audience, algorithm: 'HS256' } }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, AuthCodeService, { provide: GoogleVerifier, useClass: GoogleIdTokenVerifier }],
  exports: [AuthService],
})
export class AuthModule {}
