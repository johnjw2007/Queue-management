import { Router } from 'express';
import { requireAuth as defaultRequireAuth, requireAdmin as defaultRequireAdmin } from '../middleware/auth.js';
import { recoverMongoConnection as defaultRecoverMongo } from '../db/mongodb.js';
import * as defaultRouterService from '../services/unifiedRouter.js';

export function createHealthRoutes({
  requireAuth = defaultRequireAuth,
  requireAdmin = defaultRequireAdmin,
  recoverMongoConnection = defaultRecoverMongo,
  routerService = defaultRouterService,
} = {}) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'queuesense-backend', timestamp: new Date().toISOString() });
  });

  router.get('/admin/db-health', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const persist = req.query.persist !== 'false';
      const health = await routerService.collectDbHealth({ persistSnapshot: persist });
      res.json(health);
    } catch (err) {
      next(err);
    }
  });

  router.post('/admin/db-health/recover', requireAuth, requireAdmin, async (_req, res, next) => {
    try {
      const db = await recoverMongoConnection();
      const health = await routerService.collectDbHealth({ persistSnapshot: false });
      res.json({ recovered: Boolean(db), health });
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin/backup/export', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const bundle = await routerService.exportUnifiedBackup(req.user.id);
      res.setHeader('Content-Disposition', `attachment; filename="queuesense-backup-${new Date().toISOString().slice(0, 10)}.json"`);
      res.json(bundle);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export default createHealthRoutes();
