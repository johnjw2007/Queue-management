import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { recordViolationUnified, recordTelemetryUnified } from '../services/unifiedRouter.js';

const router = Router();
router.use(requireAuth, requireAdmin);

const violationSchema = z.object({
  studentId: z.string().uuid(),
  cameraId: z.string().trim().min(2).max(30),
  reason: z.string().trim().min(3).max(255).optional(),
  evidence: z.record(z.any()).optional(),
});

const telemetrySchema = z.object({
  cameraId: z.string().trim().min(2).max(30),
  queueStatus: z.string().trim().max(50).default('Proper Queue'),
  peopleCount: z.coerce.number().int().min(0).max(500).default(0),
  faces: z.array(z.record(z.any())).max(50).optional(),
});

router.post('/violations', async (req, res, next) => {
  try {
    const parsed = violationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid violation payload' });
    }

    const result = await recordViolationUnified({
      actorId: req.user.id,
      studentId: parsed.data.studentId,
      cameraId: parsed.data.cameraId,
      reason: parsed.data.reason,
      evidence: parsed.data.evidence || {},
    });

    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
});

router.post('/telemetry', async (req, res, next) => {
  try {
    const parsed = telemetrySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid telemetry payload' });
    }

    const doc = await recordTelemetryUnified({
      ...parsed.data,
      actorId: req.user.id,
    });
    return res.status(201).json({ telemetry: doc });
  } catch (err) {
    return next(err);
  }
});

export default router;
