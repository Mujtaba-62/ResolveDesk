import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  app.set('trust proxy', 1);
  const cfg = configureApp(app);
  app.enableShutdownHooks();
  await app.listen(cfg.port);
  Logger.log(`ResolveDesk API on http://localhost:${cfg.port}/api/v1${cfg.swagger ? ' (API docs: /docs)' : ''}`, 'Bootstrap');
}
bootstrap();
