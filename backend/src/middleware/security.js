import crypto from 'node:crypto';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

export const securityHeaders = helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

export function createCorsMiddleware(allowedOrigins = env.ALLOWED_ORIGINS) {
  return cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by CORS policy'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Display-Token', 'X-Request-Id'],
  });
}

export const strictCors = createCorsMiddleware();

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
 * Attach a correlation X-Request-Id and emit minimal structured logs without PII/secrets.
 */
export function requestContext(req, res, next) {
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();
  req.requestId = String(requestId);
  res.setHeader('X-Request-Id', req.requestId);

  const startedAt = Date.now();
  res.on('finish', () => {
    if (env.NODE_ENV !== 'test') {
      console.log(
        JSON.stringify({
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
        })
      );
    }
  });
  next();
}

/**
 * Centralized error handler that prevents leaking internal stack traces or DB secrets.
 */
export function errorHandler(err, req, res, _next) {
  if (err?.message === 'Origin not allowed by CORS policy') {
    return res.status(403).json({ error: 'CORS origin denied' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON payload' });
  }

  const status = err?.statusCode || err?.status || 500;
  if (status >= 500 && env.NODE_ENV !== 'test') {
    console.error('[QueueSense Backend Error]', {
      requestId: req?.requestId,
      message: err?.message || String(err),
    });
  }

  return res.status(status).json({
    error: status >= 500 && env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err?.message || 'Request failed',
    requestId: req?.requestId,
  });
}
