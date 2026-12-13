import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { loadConfig } from './config/configuration';

/** Shared HTTP setup for main.ts and e2e tests. */
export function configureApp(app: INestApplication, opts: { swagger?: boolean } = {}) {
  const cfg = loadConfig();
  const swagger = opts.swagger ?? cfg.swagger;
  app.setGlobalPrefix('api/v1', { exclude: ['health', '/'] });
  app.use(helmet());
  app.use(json({ limit: '100kb' }));
  app.use(urlencoded({ extended: false, limit: '100kb' }));
  app.use(cookieParser());
  app.enableCors({ origin: cfg.frontendOrigins, credentials: true }); // never wildcard with credentials
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  if (swagger) {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('ResolveDesk API').setDescription('Complaint, service desk and workflow automation platform').setVersion('1.0').addBearerAuth().build());
    SwaggerModule.setup('docs', app, doc);
  }
  return cfg;
}
