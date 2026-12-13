import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { EscalationJob } from './escalation.job';
import { OutboxWorker } from './outbox.worker';
import { JobsController } from './jobs.controller';

@Module({ imports: [AiModule], controllers: [JobsController], providers: [EscalationJob, OutboxWorker], exports: [EscalationJob, OutboxWorker] })
export class JobsModule {}
