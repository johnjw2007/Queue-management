import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

export const securityHeaders = helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

export const strictCors = cors({
  origin(origin, callback) {
    // Allow same-origin / server-to-server / curl (no Origin header) and explicitly allowed origins
    if (!origin || env.ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by CORS policy'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
});

export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again shortly.' },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait 15 minutes.' },
});

/**
 * Centralized error handler that prevents leaking internal stack traces or DB secrets.
 */
export function errorHandler(err, _req, res, _next) {
  if (err?.message === 'Origin not allowed by CORS policy') {
    return res.status(403).json({ error: 'CORS origin denied' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON payload' });
  }

  const status = err?.statusCode || err?.status || 500;
  if (status >= 500) {
    console.error('[QueueSense Backend Error]', err?.message || err);
  }

  return res.status(status).json({
    error: status >= 500 && env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err?.message || 'Request failed',
  });
}
