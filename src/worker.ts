import 'reflect-metadata';
import { createServer } from 'node:http';
import { buildAdapters } from './app.module';
import { loadConfig } from './config';
import { startBullMqWorker } from './queue/bullmq-queue';

/** Delivery worker. Scales horizontally: run as many replicas as the CRM rate limit allows. */
function main() {
  const config = loadConfig();
  if (config.DRIVER !== 'production') {
    throw new Error('The worker only runs with DRIVER=production; memory mode delivers in-process.');
  }
  const { processor, metrics } = buildAdapters(config);
  const worker = startBullMqWorker(config.REDIS_URL, config.MAX_ATTEMPTS, processor.process);

  // Separate metrics port, since the worker has no HTTP API of its own.
  const metricsServer = createServer(async (_req, res) => {
    res.setHeader('content-type', metrics.registry.contentType);
    res.end(await metrics.registry.metrics());
  }).listen(9100);

  const shutdown = async () => {
    // Let in-flight deliveries finish before exiting, so nothing is half-sent.
    await worker.close();
    metricsServer.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  console.log('relay worker started');
}

main();
