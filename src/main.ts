import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, buildAdapters } from './app.module';
import { loadConfig } from './config';

async function bootstrap() {
  const config = loadConfig();
  const adapters = buildAdapters(config);
  // rawBody keeps the exact bytes the provider signed; the JSON parser still runs.
  const app = await NestFactory.create(AppModule.forRoot(config, adapters), { rawBody: true });
  app.enableShutdownHooks();
  await app.listen(config.PORT);
  console.log(`relay listening on :${config.PORT} (driver=${config.DRIVER})`);
}

void bootstrap();
