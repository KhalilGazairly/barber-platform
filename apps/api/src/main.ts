import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './bootstrap';
import { getEnv } from './config/env';

async function main(): Promise<void> {
  const env = getEnv();
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  configureApp(app);
  if (env.NODE_ENV !== 'production') setupSwagger(app);
  app.enableShutdownHooks();
  await app.listen(env.PORT);
  Logger.log(`API listening on :${env.PORT} (docs: /api/docs)`, 'Bootstrap');
}

void main();
