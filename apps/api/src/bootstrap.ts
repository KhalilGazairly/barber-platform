import { INestApplication, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as path from 'path';
import express from 'express';
import helmet from 'helmet';
import { requestId } from './common/http/request-id.middleware';
import { getEnv } from './config/env';

/** Shared by main.ts and the integration tests so both run the same pipeline. */
export function configureApp(app: INestApplication): INestApplication {
  const env = getEnv();
  app.use(requestId);
  // Local storage driver (development/tests): serve stored images at /uploads.
  // Helmet's default CORP header would block the apps' <img> from another origin.
  if (env.STORAGE_DRIVER === 'local') {
    app.use('/uploads', helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }), express.static(path.resolve(process.cwd(), env.LOCAL_UPLOAD_DIR), {
      fallthrough: false, immutable: true, maxAge: '365d', dotfiles: 'deny', index: false,
    }));
  }
  app.use(helmet());
  app.enableCors({
    origin: env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',').map((s: string) => s.trim()) : false,
    credentials: false,
  });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  const http = app.getHttpAdapter().getInstance() as { set?: (k: string, v: unknown) => void };
  http.set?.('trust proxy', 1);
  return app;
}

export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Barber Management Platform API')
    .setDescription('Multi-tenant SaaS for barber shops in Egypt. All JSON is snake_case. Business endpoints require `Authorization: Bearer` and `X-Salon-Id`.')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const doc = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, doc, { jsonDocumentUrl: 'api/docs-json' });
}
