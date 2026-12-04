import 'reflect-metadata';

import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadEnvFiles } from '@truevine/shared';
import express from 'express';

import { AppModule } from './app.module.js';
import { databaseNameOf, loadApiConfig } from './config/api.config.js';

/**
 * API entry point.
 *
 * Boot order matters: environment variables are loaded before any module is
 * instantiated, because configuration is validated eagerly and a missing
 * variable must fail the process instead of surfacing as a confusing runtime
 * error later.
 */
async function bootstrap(): Promise<void> {
  loadEnvFiles();
  const config = loadApiConfig();

  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(express.json({ limit: '600kb', strict: false }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // Lets Nest run onApplicationShutdown hooks, so Prisma and Redis connections
  // are released on SIGTERM/SIGINT.
  app.enableShutdownHooks();

  await app.listen(config.port, config.host);

  const logger = new Logger(config.serviceName);
  logger.log(
    `listening on http://${config.host}:${config.port} ` +
      `(env=${config.environment}, version=${config.version})`,
  );
  // The database name is logged, the connection string never is: it carries the
  // password. An operator needs to be able to tell from the boot log which
  // database this process is serving, because "signed in yesterday, 401 today"
  // is usually the API having started against a different database.
  logger.log(`database: ${databaseNameOf(config.databaseUrl)}`);
  logger.log('health endpoint: GET /health');
}

void bootstrap().catch((error: unknown) => {
  // Nest's static Logger is usable before the DI container exists, so start-up
  // failures are reported through the same structured sink as everything else.
  new Logger('ApiBootstrap').error(
    'failed to start',
    error instanceof Error ? error.stack : String(error),
  );
  process.exit(1);
});
