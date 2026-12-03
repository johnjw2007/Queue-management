import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin as defaultSupabaseAdmin } from '../db/supabase.js';
import { requireAdminOrDisplayToken as defaultRequireDisplayOrAdmin } from '../middleware/auth.js';
import * as defaultRouterService from '../services/unifiedRouter.js';
import { getCachedResponse, setCachedResponse, invalidateCache, trackSupabaseEgress, signMediaUrl } from '../services/egressGuard.js';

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

export function createDisplayRoutes({
  supabaseAdmin = defaultSupabaseAdmin,
  requireAdminOrDisplayToken = defaultRequireDisplayOrAdmin,
  routerService = defaultRouterService,
} = {}) {
  const router = Router();
  router.use(requireAdminOrDisplayToken);

  /**
   * Scoped camera + biometric descriptor feed for HDMI Monitor 2 (omits emails, phones, and passwords).
   */
  router.get('/feed-config', async (req, res, next) => {
    try {
      const requestedCameraId = req.query.cameraId ? String(req.query.cameraId) : req.displayNode?.camera_id;
      const cacheKey = `display:feed:${requestedCameraId || 'all'}`;
      const cached = getCachedResponse(cacheKey);
      if (cached) return res.json(cached);

      let camQuery = supabaseAdmin.from('cameras').select('*').order('id');
      if (req.displayNode?.camera_id) {
        camQuery = camQuery.eq('id', req.displayNode.camera_id);
      } else if (requestedCameraId) {
        camQuery = camQuery.eq('id', requestedCameraId);
      }

      const [{ data: cameras }, { data: students }, { data: faceData }, { data: violations }] = await Promise.all([
        camQuery,
        supabaseAdmin
          .from('students')
          .select('id, name, register_number, department_id, queue_score, weekly_deduction, current_queue_status'),
        supabaseAdmin.from('face_data').select('student_id, descriptor, photo_path'),
        supabaseAdmin
          .from('violations')
          .select('id, student_name, register_number, camera_id, camera_name, penalty_points, reason, occurred_at')
          .order('occurred_at', { ascending: false })
          .limit(20),
      ]);

      const payload = {
        cameras: cameras || [],
        students: students || [],
        faceData: (faceData || []).map((f) => ({ ...f, photo_path: signMediaUrl(f.photo_path) })),
        violations: violations || [],
        scopedCameraId: req.displayNode?.camera_id || null,
      };
      trackSupabaseEgress(payload);
      setCachedResponse(cacheKey, payload, 5000);
      return res.json(payload);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/violations', async (req, res, next) => {
    try {
      const parsed = violationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid violation payload' });
      }

      const result = await routerService.recordViolationUnified({
        actorId: req.user?.id || null,
        displayTokenId: req.displayNode?.id || null,
        studentId: parsed.data.studentId,
        cameraId: parsed.data.cameraId,
        reason: parsed.data.reason,
        evidence: parsed.data.evidence || {},
      });

      invalidateCache('admin:overview');
      invalidateCache('display:feed');
      invalidateCache(`student:${parsed.data.studentId}`);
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

      const telemetry = await routerService.recordTelemetryUnified({
        ...parsed.data,
        actorId: req.user?.id || null,
        displayTokenId: req.displayNode?.id || null,
      });

      return res.status(201).json({ telemetry });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createDisplayRoutes();
