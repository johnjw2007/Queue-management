import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin } from '../db/supabase.js';
import { requireAuth } from '../middleware/auth.js';
import { redeemPerkUnified } from '../services/unifiedRouter.js';

const router = Router();
router.use(requireAuth);

const redeemSchema = z.object({
  perkId: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/),
});

/**
 * Student-scoped dashboard bundle (strictly returns ONLY the authenticated student's records).
 */
router.get('/dashboard', async (req, res, next) => {
  try {
    if (req.profile.role !== 'student') {
      return res.status(403).json({ error: 'Student portal access only' });
    }

    const studentId = req.user.id;
    const [{ data: student }, { data: violations }, { data: notifications }, { data: perks }, { data: redemptions }] =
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
      ]);

    return res.json({
      student: student || null,
      violations: violations || [],
      notifications: notifications || [],
      perks: perks || [],
      redemptions: redemptions || [],
    });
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

    const result = await redeemPerkUnified({
      studentId: req.user.id,
      perkId: parsed.data.perkId,
    });
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
});

export default router;
