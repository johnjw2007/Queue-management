import { env } from './config/env.js';
import { connectMongo, closeMongo } from './db/mongodb.js';
import { createApp } from './app.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  console.log(`[QueueSense Backend] Listening on port ${env.PORT} (${env.NODE_ENV})`);
  connectMongo().then((db) => {
    if (db) {
      console.log(`[QueueSense Backend] Connected to MongoDB Atlas (${env.MONGODB_DB_NAME})`);
    } else {
      console.warn('[QueueSense Backend] MongoDB Atlas not connected at startup; automatic recovery remains active.');
    }
  });
});

async function shutdown(signal) {
  console.log(`[QueueSense Backend] Received ${signal}, closing connections...`);
  await closeMongo();
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
