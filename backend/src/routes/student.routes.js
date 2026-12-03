import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin as defaultSupabaseAdmin } from '../db/supabase.js';
import { requireAuth as defaultRequireAuth } from '../middleware/auth.js';
import * as defaultRouterService from '../services/unifiedRouter.js';
import { getCachedResponse, setCachedResponse, invalidateCache, trackSupabaseEgress, signMediaUrl } from '../services/egressGuard.js';

const redeemSchema = z.object({
  perkId: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/),
});

const appealSchema = z.object({
  violationId: z.string().uuid(),
  reason: z.string().trim().min(5, 'Please provide at least 5 characters explaining your appeal').max(500),
});

export function createStudentRoutes({
  supabaseAdmin = defaultSupabaseAdmin,
  requireAuth = defaultRequireAuth,
  routerService = defaultRouterService,
} = {}) {
  const router = Router();
  router.use(requireAuth);

  /**
   * Student-scoped dashboard bundle (strictly returns ONLY the authenticated student's records).
   */
  router.get('/dashboard', async (req, res, next) => {
    try {
      if (req.profile.role !== 'student') {
        return res.status(403).json({ error: 'Student portal access only' });
      }

      const studentId = req.user.id;
      const cacheKey = `student:${studentId}:dashboard`;
      const cached = getCachedResponse(cacheKey);
      if (cached) return res.json(cached);

      const [{ data: student }, { data: violations }, { data: notifications }, { data: perks }, { data: redemptions }, { data: appeals }] =
        await Promise.all([
          supabaseAdmin.from('students').select('*, departments(name, code)').eq('id', studentId).maybeSingle(),
          supabaseAdmin
            .from('violations')
            .select('*')
            .eq('student_id', studentId)
            .order('occurred_at', { ascending: false })
            .limit(100),
          supabaseAdmin
            .from('notifications')
            .select('*')
            .or(`student_id.eq.${studentId},student_id.is.null`)
            .order('created_at', { ascending: false })
            .limit(50),
          supabaseAdmin.from('perks').select('*').eq('is_active', true).order('points_cost'),
          supabaseAdmin
            .from('perk_redemptions')
            .select('*')
            .eq('student_id', studentId)
            .order('redeemed_at', { ascending: false }),
          supabaseAdmin
            .from('violation_appeals')
            .select('*')
            .eq('student_id', studentId)
            .order('created_at', { ascending: false }),
        ]);

      const payload = {
        student: student ? { ...student, avatar_url: signMediaUrl(student.avatar_url) } : null,
        violations: violations || [],
        notifications: notifications || [],
        perks: perks || [],
        redemptions: redemptions || [],
        appeals: appeals || [],
      };
      trackSupabaseEgress(payload);
      setCachedResponse(cacheKey, payload, 5000);
      return res.json(payload);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/appeals', async (req, res, next) => {
    try {
      if (req.profile.role !== 'student') {
        return res.status(403).json({ error: 'Student portal access only' });
      }
      const { data, error } = await supabaseAdmin
        .from('violation_appeals')
        .select('*')
        .eq('student_id', req.user.id)
        .order('created_at', { ascending: false });
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ appeals: data || [] });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/appeals', async (req, res, next) => {
    try {
      if (req.profile.role !== 'student') {
        return res.status(403).json({ error: 'Only students can submit violation appeals' });
      }
      const parsed = appealSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid appeal payload' });
      }
      const appeal = await routerService.submitViolationAppeal({
        studentId: req.user.id,
        violationId: parsed.data.violationId,
        reason: parsed.data.reason,
      });
      return res.status(201).json({ appeal });
    } catch (err) {
      return next(err);
    }
  });

  router.patch('/notifications/:id/read', async (req, res, next) => {
    try {
      const { data, error } = await supabaseAdmin
        .from('notifications')
        .update({ is_read: true })
        .eq('id', req.params.id)
        .eq('student_id', req.user.id)
        .select()
        .maybeSingle();

      if (error) return res.status(400).json({ error: error.message });
      if (!data) return res.status(404).json({ error: 'Notification not found' });
      return res.json({ notification: data });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/notifications/read-all', async (req, res, next) => {
    try {
      const { error } = await supabaseAdmin
        .from('notifications')
        .update({ is_read: true })
        .eq('student_id', req.user.id)
        .eq('is_read', false);

      if (error) return res.status(400).json({ error: error.message });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/perks/redeem', async (req, res, next) => {
    try {
      if (req.profile.role !== 'student') {
        return res.status(403).json({ error: 'Only students can redeem perks' });
      }
      const parsed = redeemSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid perk ID' });
      }

      const result = await routerService.redeemPerkUnified({
        studentId: req.user.id,
        perkId: parsed.data.perkId,
      });
      invalidateCache(`student:${req.user.id}`);
      invalidateCache('admin:overview');
      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createStudentRoutes();
