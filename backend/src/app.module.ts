import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Controller, Get, Header } from '@nestjs/common';
import { loadConfig } from './config/configuration';
import { htmlPage } from './common/http/html-page';
import { DataSource } from 'typeorm';
import { dataSourceOptions } from './database/data-source';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { TenantGuard } from './common/guards/tenant.guard';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { Public } from './common/decorators';
import { CoreModule } from './modules/core/core.module';
import { AuthModule } from './modules/auth/auth.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { CommentsModule } from './modules/comments/comments.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AuditModule } from './modules/audit/audit.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AiModule } from './modules/ai/ai.module';
import { JobsModule } from './modules/jobs/jobs.module';

@Controller('health')
class HealthController {
  constructor(private readonly ds: DataSource) {}
  @Public() @Get()
  async health() {
    let db = 'ok';
    try { await this.ds.query('SELECT 1'); } catch { db = 'down'; }
    return { status: db === 'ok' ? 'ok' : 'degraded', db };
  }
}

/** Friendly landing page for anyone who opens the API address in a browser. */
@Controller()
class RootController {
  @Public() @Get() @Header('Content-Type', 'text/html; charset=utf-8') @Header('Cache-Control', 'no-store')
  root() { return htmlPage({ title: 'ResolveDesk API', message: 'This is the ResolveDesk server. There is nothing to see here; open the app to sign in.', appUrl: loadConfig().appUrl }); }
}

@Module({
  imports: [
    TypeOrmModule.forRoot({ ...dataSourceOptions(), autoLoadEntities: false }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 300) }], skipIf: () => process.env.THROTTLE_DISABLED === 'true' }),
    CoreModule, AuthModule, OrganizationsModule, TicketsModule, CommentsModule, AttachmentsModule, FeedbackModule,
    NotificationsModule, AuditModule, AnalyticsModule, AiModule, JobsModule,
  ],
  controllers: [HealthController, RootController],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Order matters: rate limit -> JWT -> tenant membership -> role.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) { consumer.apply(CorrelationIdMiddleware).forRoutes('*path'); }
}
