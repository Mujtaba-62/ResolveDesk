import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, loadConfig } from '../../config/configuration';
import { Clock } from '../../common/clock';
import { AuditService } from './audit.service';
import { NotificationsService } from './notifications.service';
import { OutboxService } from './outbox.service';
import { TimelineService } from './timeline.service';
import { Mailer, SmtpMailer } from '../jobs/mailer.service';

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => loadConfig() }, Clock, AuditService, OutboxService, NotificationsService, TimelineService, { provide: Mailer, useClass: SmtpMailer }],
  exports: [APP_CONFIG, Clock, AuditService, OutboxService, NotificationsService, TimelineService, Mailer],
})
export class CoreModule {}
