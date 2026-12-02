import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { recoverMongoConnection } from '../db/mongodb.js';
import { collectDbHealth, exportUnifiedBackup } from '../services/unifiedRouter.js';

const router = Router();

/**
 * Public minimal liveness check (exposes no internal DB stats or secrets).
 */
router.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'queuesense-backend', timestamp: new Date().toISOString() });
});

/**
 * Admin-only detailed dual-database health, latency, and independent free-tier quota metrics.
 */
router.get('/admin/db-health', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const persist = req.query.persist !== 'false';
    const health = await collectDbHealth({ persistSnapshot: persist });
    res.json(health);
  } catch (err) {
    next(err);
  }
});

/**
 * Admin-only connection recovery trigger for MongoDB Atlas.
 */
router.post('/admin/db-health/recover', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const db = await recoverMongoConnection();
    const health = await collectDbHealth({ persistSnapshot: false });
    res.json({ recovered: Boolean(db), health });
  } catch (err) {
    next(err);
  }
});

/**
 * Admin-only unified JSON backup export across Supabase & MongoDB Atlas.
 */
router.get('/admin/backup/export', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const bundle = await exportUnifiedBackup(req.user.id);
    res.setHeader('Content-Disposition', `attachment; filename="queuesense-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(bundle);
  } catch (err) {
    next(err);
  }
});

export default router;
