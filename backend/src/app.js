import express from 'express';
import { securityHeaders, createCorsMiddleware, apiRateLimiter, requestContext, errorHandler } from './middleware/security.js';
import { createAuthMiddlewares } from './middleware/auth.js';
import { createUnifiedRouter } from './services/unifiedRouter.js';
import { createHealthRoutes } from './routes/health.routes.js';
import { createAuthRoutes } from './routes/auth.routes.js';
import { createAdminRoutes } from './routes/admin.routes.js';
import { createStudentRoutes } from './routes/student.routes.js';
import { createViolationsRoutes } from './routes/violations.routes.js';
import { createDisplayRoutes } from './routes/display.routes.js';
import { createMediaRoutes } from './routes/media.routes.js';

/**
 * Create the Express application with optional dependency injection for isolated tests.
 */
export function createApp(deps = {}) {
  const app = express();
  app.set('trust proxy', 1);

  const authMiddlewares = createAuthMiddlewares({
    verifySession: deps.verifySession,
    supabaseAdminClient: deps.supabaseAdmin,
  });

  const routerService = deps.routerService || createUnifiedRouter({
    supabaseAdmin: deps.supabaseAdmin,
    withMongoRecovery: deps.withMongoRecovery,
    getSupabaseHealthAndQuota: deps.getSupabaseHealthAndQuota,
    getMongoHealthAndQuota: deps.getMongoHealthAndQuota,
  });

  app.use(securityHeaders);
  app.use(createCorsMiddleware(deps.allowedOrigins));
  app.use(requestContext);
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', apiRateLimiter);

  app.use('/api', createHealthRoutes({
    ...authMiddlewares,
    recoverMongoConnection: deps.recoverMongoConnection,
    routerService,
  }));

  app.use('/api/auth', createAuthRoutes({
    supabaseAdmin: deps.supabaseAdmin,
    supabasePublic: deps.supabasePublic,
    requireAuth: authMiddlewares.requireAuth,
  }));

  app.use('/api/admin', createAdminRoutes({
    supabaseAdmin: deps.supabaseAdmin,
    ...authMiddlewares,
    routerService,
  }));

  app.use('/api/student', createStudentRoutes({
    supabaseAdmin: deps.supabaseAdmin,
    requireAuth: authMiddlewares.requireAuth,
    routerService,
  }));

  app.use('/api/display', createDisplayRoutes({
    supabaseAdmin: deps.supabaseAdmin,
    requireAdminOrDisplayToken: authMiddlewares.requireAdminOrDisplayToken,
    routerService,
  }));

  app.use('/api/media', createMediaRoutes({
    verifySession: deps.verifySession,
    routerService,
  }));

  app.use('/api', createViolationsRoutes({
    ...authMiddlewares,
    routerService,
  }));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  app.use(errorHandler);
  return app;
}
