import express from 'express';
import { env } from './config/env.js';
import { connectMongo, closeMongo } from './db/mongodb.js';
import { securityHeaders, strictCors, apiRateLimiter, errorHandler } from './middleware/security.js';
import healthRoutes from './routes/health.routes.js';
import authRoutes from './routes/auth.routes.js';
import adminRoutes from './routes/admin.routes.js';
import studentRoutes from './routes/student.routes.js';
import violationsRoutes from './routes/violations.routes.js';

const app = express();

// Trust Render/Vercel reverse proxy headers for accurate rate-limiting IP
app.set('trust proxy', 1);

app.use(securityHeaders);
app.use(strictCors);
app.use(express.json({ limit: '2mb' }));
app.use('/api', apiRateLimiter);

app.use('/api', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/student', studentRoutes);
app.use('/api', violationsRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

app.use(errorHandler);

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
