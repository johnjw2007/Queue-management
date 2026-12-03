import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin as defaultSupabaseAdmin } from '../db/supabase.js';
import { requireAuth as defaultRequireAuth, requireAdmin as defaultRequireAdmin } from '../middleware/auth.js';
import * as defaultRouterService from '../services/unifiedRouter.js';
import { getCachedResponse, setCachedResponse, invalidateCache, trackSupabaseEgress, signMediaUrl } from '../services/egressGuard.js';

const ROOT_ADMIN_LOGIN_ID = '212224040141';

const createAdminSchema = z.object({
  loginId: z.string().trim().min(3).max(60).regex(/^[A-Za-z0-9._-]+$/),
  name: z.string().trim().min(1).max(150),
  email: z.string().trim().email().max(150).optional().or(z.literal('')),
  department: z.string().trim().max(150).optional(),
  avatarUrl: z.string().max(500000).optional().nullable(),
  password: z.string().min(6).max(128),
});

const updateAdminSchema = z.object({
  loginId: z.string().trim().min(3).max(60).regex(/^[A-Za-z0-9._-]+$/).optional(),
  name: z.string().trim().min(1).max(150).optional(),
  email: z.string().trim().email().max(150).optional(),
  department: z.string().trim().max(150).optional(),
  avatarUrl: z.string().max(500000).optional().nullable(),
  password: z.string().min(6).max(128).optional(),
});

const createStudentSchema = z.object({
  name: z.string().trim().min(1).max(150),
  registerNumber: z.string().trim().regex(/^[A-Za-z0-9]{4,30}$/, 'Register number must be 4-30 alphanumeric characters'),
  departmentId: z.string().trim().optional(),
  department: z.string().trim().min(2).max(150).optional(),
  email: z.string().trim().email().max(150).optional().or(z.literal('')).nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  username: z.string().trim().min(2).max(60).regex(/^[a-zA-Z0-9._-]+$/).optional(),
  password: z.string().min(6).max(128),
  queueScore: z.coerce.number().int().min(0).max(100).default(80),
  monthlyRewardPoints: z.coerce.number().int().min(0).default(0),
  avatarUrl: z.string().max(500000).optional().nullable(),
  facePhoto: z.string().max(1500000).optional().nullable(),
  faceDescriptor: z.array(z.number()).optional().nullable(),
});

const updateStudentSchema = createStudentSchema.partial().omit({ password: true });

const resetPasswordSchema = z.object({
  newPassword: z.string().min(6).max(128),
});

const settingsSchema = z.object({
  maxMonthlyReward: z.coerce.number().int().min(0).max(1000),
  weeklyDeduction: z.coerce.number().int().min(1).max(100),
  minScoreForReward: z.coerce.number().int().min(0).max(100),
  violationCooldownSec: z.coerce.number().int().min(1).max(300).optional(),
});

const cameraUpdateSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  location: z.string().trim().min(1).max(150).optional(),
  streamType: z.enum(['webcam', 'ip_standby', 'ip', 'remote']).optional(),
  streamUrl: z.string().max(500).optional().nullable(),
  isActive: z.boolean().optional(),
  zoneX: z.coerce.number().int().min(0).max(100).optional(),
  zoneY: z.coerce.number().int().min(0).max(100).optional(),
  zoneWidth: z.coerce.number().int().min(1).max(100).optional(),
  zoneHeight: z.coerce.number().int().min(1).max(100).optional(),
  penaltyPoints: z.coerce.number().int().min(1).max(100).optional(),
  penaltyTime: z.coerce.number().int().min(1).max(120).optional(),
});

const displayTokenSchema = z.object({
  label: z.string().trim().min(2).max(100),
  cameraId: z.string().trim().min(2).max(30),
  expiresInHours: z.coerce.number().int().min(1).max(720).default(24),
});

const resolveAppealSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  reviewNote: z.string().trim().max(500).optional(),
});

const distributeRewardsSchema = z.object({
  cycleMonth: z.string().trim().regex(/^[0-9]{4}-[0-9]{2}$/, 'Cycle month must be YYYY-MM').optional(),
});

const departmentSchema = z.object({
  name: z.string().trim().min(2).max(150),
  code: z.string().trim().min(1).max(20).toUpperCase(),
});

const perkCreateSchema = z.object({
  id: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/).optional(),
  title: z.string().trim().min(2).max(150),
  category: z.string().trim().min(2).max(60),
  description: z.string().trim().min(2).max(500),
  pointsCost: z.coerce.number().int().min(1).max(1000),
  icon: z.string().trim().max(40).default('Gift'),
  isActive: z.boolean().default(true),
});

const perkUpdateSchema = perkCreateSchema.omit({ id: true }).partial();

const broadcastSchema = z.object({
  type: z.enum(['reward', 'alert', 'penalty', 'info']).default('info'),
  title: z.string().trim().min(2).max(150),
  message: z.string().trim().min(2).max(1000),
});

export function createAdminRoutes({
  supabaseAdmin = defaultSupabaseAdmin,
  requireAuth = defaultRequireAuth,
  requireAdmin = defaultRequireAdmin,
  routerService = defaultRouterService,
} = {}) {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  async function ensureDepartment(departmentId, departmentName) {
    if (departmentId) {
      const { data: existing } = await supabaseAdmin.from('departments').select('id').eq('id', departmentId).maybeSingle();
      if (existing) return existing.id;
    }

    const cleanName = (departmentName || 'General').trim();
    const { data: byName } = await supabaseAdmin
      .from('departments')
      .select('id')
      .ilike('name', cleanName)
      .maybeSingle();
    if (byName) return byName.id;

    const code = cleanName.split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 12) || 'DEPT';
    const id = `DEPT_${cleanName.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase().slice(0, 18)}_${Date.now().toString().slice(-4)}`;
    const { error } = await supabaseAdmin.from('departments').insert({ id, name: cleanName, code });
    if (error) throw new Error(`Failed to create department: ${error.message}`);
    return id;
  }

  router.get('/overview', async (_req, res, next) => {
    try {
      const cached = getCachedResponse('admin:overview');
      if (cached) {
        return res.json(cached);
      }

      const [
        { data: departments },
        { data: cameras },
        { data: students },
        { data: faceData },
        { data: violations },
        { data: settings },
        { data: perks },
        { data: admins },
        { data: appeals },
        { data: displayTokens },
        { data: rewardCycles },
      ] = await Promise.all([
        supabaseAdmin.from('departments').select('*').order('name'),
        supabaseAdmin.from('cameras').select('*').order('id'),
        supabaseAdmin.from('students').select('*').order('name'),
        supabaseAdmin.from('face_data').select('student_id, descriptor, photo_path, updated_at'),
        supabaseAdmin.from('violations').select('*').order('occurred_at', { ascending: false }).limit(200),
        supabaseAdmin.from('app_settings').select('*').eq('id', 1).maybeSingle(),
        supabaseAdmin.from('perks').select('*').order('points_cost'),
        supabaseAdmin
          .from('profiles')
          .select('id, role, full_name, email, avatar_url, login_id, department, institution, created_at')
          .eq('role', 'admin')
          .order('created_at'),
        supabaseAdmin.from('violation_appeals').select('*').order('created_at', { ascending: false }).limit(100),
        supabaseAdmin
          .from('display_tokens')
          .select('id, label, camera_id, expires_at, revoked_at, last_used_at, created_at')
          .order('created_at', { ascending: false }),
        supabaseAdmin.from('reward_cycles').select('*').order('executed_at', { ascending: false }).limit(24),
      ]);

      const payload = {
        departments: departments || [],
        cameras: cameras || [],
        students: (students || []).map((s) => ({
          ...s,
          avatar_url: signMediaUrl(s.avatar_url),
        })),
        faceData: (faceData || []).map((f) => ({
          ...f,
          photo_path: signMediaUrl(f.photo_path),
        })),
        violations: violations || [],
        settings: settings || null,
        perks: perks || [],
        admins: (admins || []).map((a) => ({
          ...a,
          avatar_url: signMediaUrl(a.avatar_url),
        })),
        appeals: appeals || [],
        displayTokens: displayTokens || [],
        rewardCycles: rewardCycles || [],
      };

      trackSupabaseEgress(payload);
      setCachedResponse('admin:overview', payload, 5000);
      return res.json(payload);
    } catch (err) {
      return next(err);
    }
  });

  // ─── Admin Roster Management ───────────────────────────────────────────────
  router.post('/admins', async (req, res, next) => {
    try {
      const parsed = createAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid admin payload' });
      }

      const { loginId, name, email, department, avatarUrl, password } = parsed.data;
      const authEmail = (email || `admin.${loginId.toLowerCase()}@queuesense.internal`).toLowerCase();

      const { data: created, error: authErr } = await supabaseAdmin.auth.admin.createUser({
        email: authEmail,
        password,
        email_confirm: true,
        app_metadata: { role: 'admin', login_id: loginId },
        user_metadata: { full_name: name },
      });

      if (authErr || !created?.user) {
        return res.status(409).json({ error: authErr?.message || 'Could not create admin auth user' });
      }

      const storedAvatar = avatarUrl
        ? await routerService.saveMediaUnified({ ownerId: created.user.id, ownerType: 'admin', dataUrl: avatarUrl })
        : null;

      const { data: profile, error: profErr } = await supabaseAdmin
        .from('profiles')
        .insert({
          id: created.user.id,
          role: 'admin',
          full_name: name,
          email: email || authEmail,
          avatar_url: storedAvatar,
          login_id: loginId,
          department: department || 'Campus Security & Discipline',
          institution: 'Saveetha Engineering College',
          must_change_password: false,
        })
        .select('id, role, full_name, email, avatar_url, login_id, department, institution, created_at')
        .single();

      if (profErr) {
        await supabaseAdmin.auth.admin.deleteUser(created.user.id).catch(() => {});
        return res.status(409).json({ error: profErr.message });
      }

      invalidateCache('admin:overview');
      return res.status(201).json({
        admin: { ...profile, avatar_url: signMediaUrl(profile.avatar_url) },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.patch('/admins/:id', async (req, res, next) => {
    try {
      const parsed = updateAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload' });
      }

      const targetId = req.params.id;
      const { loginId, name, email, department, avatarUrl, password } = parsed.data;

      if (password || email) {
        const authUpdates = {};
        if (password) authUpdates.password = password;
        if (email) authUpdates.email = email.toLowerCase();
        const { error: authErr } = await supabaseAdmin.auth.admin.updateUserById(targetId, authUpdates);
        if (authErr) return res.status(400).json({ error: authErr.message });
      }

      const profileUpdates = {};
      if (loginId !== undefined) profileUpdates.login_id = loginId;
      if (name !== undefined) profileUpdates.full_name = name;
      if (email !== undefined) profileUpdates.email = email.toLowerCase();
      if (department !== undefined) profileUpdates.department = department;
      if (avatarUrl !== undefined) {
        profileUpdates.avatar_url = avatarUrl
          ? await routerService.saveMediaUnified({ ownerId: targetId, ownerType: 'admin', dataUrl: avatarUrl })
          : null;
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('profiles')
        .update(profileUpdates)
        .eq('id', targetId)
        .eq('role', 'admin')
        .select('id, role, full_name, email, avatar_url, login_id, department, institution, updated_at')
        .single();

      if (updErr) return res.status(400).json({ error: updErr.message });
      invalidateCache('admin:overview');
      return res.json({ admin: { ...updated, avatar_url: signMediaUrl(updated.avatar_url) } });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/admins/:id', async (req, res, next) => {
    try {
      const targetId = req.params.id;
      const { data: target } = await supabaseAdmin
        .from('profiles')
        .select('id, login_id, role')
        .eq('id', targetId)
        .eq('role', 'admin')
        .maybeSingle();

      if (!target) {
        return res.status(404).json({ error: 'Admin account not found' });
      }
      if (target.login_id === ROOT_ADMIN_LOGIN_ID || target.id === req.user.id) {
        return res.status(403).json({ error: 'Cannot delete the Root Admin or your currently active account' });
      }

      await supabaseAdmin.from('profiles').delete().eq('id', targetId);
      await supabaseAdmin.auth.admin.deleteUser(targetId);
      invalidateCache('admin:overview');
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // ─── Student Management ────────────────────────────────────────────────────
  router.post('/students', async (req, res, next) => {
    try {
      const parsed = createStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid student payload' });
      }

      const d = parsed.data;
      const deptId = await ensureDepartment(d.departmentId, d.department);
      const username = (d.username || d.name.toLowerCase().replace(/[^a-z0-9]+/g, '.')).toLowerCase();
      const authEmail = (d.email || `${d.registerNumber.toLowerCase()}@students.queuesense.internal`).toLowerCase();

      const { data: created, error: authErr } = await supabaseAdmin.auth.admin.createUser({
        email: authEmail,
        password: d.password,
        email_confirm: true,
        app_metadata: { role: 'student', register_number: d.registerNumber },
        user_metadata: { full_name: d.name },
      });

      if (authErr || !created?.user) {
        return res.status(409).json({ error: authErr?.message || 'Failed to create student auth user' });
      }

      const uid = created.user.id;
      const rawMediaInput = d.facePhoto || d.avatarUrl || null;
      const storedMediaRef = rawMediaInput
        ? await routerService.saveMediaUnified({ ownerId: uid, ownerType: 'student', dataUrl: rawMediaInput })
        : null;

      const { error: profErr } = await supabaseAdmin.from('profiles').insert({
        id: uid,
        role: 'student',
        full_name: d.name,
        email: d.email || authEmail,
        avatar_url: storedMediaRef,
        login_id: d.registerNumber,
        department: d.department || deptId,
        must_change_password: true,
      });

      if (profErr) {
        await supabaseAdmin.auth.admin.deleteUser(uid).catch(() => {});
        return res.status(409).json({ error: profErr.message });
      }

      const { data: student, error: stuErr } = await supabaseAdmin
        .from('students')
        .insert({
          id: uid,
          register_number: d.registerNumber,
          username,
          name: d.name,
          department_id: deptId,
          email: d.email ? d.email.toLowerCase() : null,
          phone: d.phone || null,
          avatar_url: storedMediaRef,
          queue_score: d.queueScore,
          monthly_reward_points: d.monthlyRewardPoints,
        })
        .select()
        .single();

      if (stuErr) {
        await supabaseAdmin.from('profiles').delete().eq('id', uid).catch(() => {});
        await supabaseAdmin.auth.admin.deleteUser(uid).catch(() => {});
        return res.status(409).json({ error: stuErr.message });
      }

      if (d.faceDescriptor || storedMediaRef) {
        await supabaseAdmin.from('face_data').upsert({
          student_id: uid,
          descriptor: d.faceDescriptor || [],
          photo_path: storedMediaRef,
        });
      }

      invalidateCache('admin:overview');
      invalidateCache('display:feed');
      return res.status(201).json({ student: { ...student, avatar_url: signMediaUrl(student.avatar_url) } });
    } catch (err) {
      return next(err);
    }
  });

  router.patch('/students/:id', async (req, res, next) => {
    try {
      const parsed = updateStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid student update' });
      }

      const studentId = req.params.id;
      const d = parsed.data;
      const updates = {};
      let storedMediaRef;
      const incomingMedia = d.facePhoto !== undefined ? d.facePhoto : d.avatarUrl;
      if (incomingMedia !== undefined) {
        storedMediaRef = incomingMedia
          ? await routerService.saveMediaUnified({ ownerId: studentId, ownerType: 'student', dataUrl: incomingMedia })
          : null;
        updates.avatar_url = storedMediaRef;
      }
      if (d.name !== undefined) updates.name = d.name;
      if (d.registerNumber !== undefined) updates.register_number = d.registerNumber;
      if (d.username !== undefined) updates.username = d.username.toLowerCase();
      if (d.email !== undefined) updates.email = d.email ? d.email.toLowerCase() : null;
      if (d.phone !== undefined) updates.phone = d.phone;
      if (d.queueScore !== undefined) updates.queue_score = d.queueScore;
      if (d.monthlyRewardPoints !== undefined) updates.monthly_reward_points = d.monthlyRewardPoints;
      if (d.departmentId || d.department) {
        updates.department_id = await ensureDepartment(d.departmentId, d.department);
      }

      const { data: student, error: stuErr } = await supabaseAdmin
        .from('students')
        .update(updates)
        .eq('id', studentId)
        .select()
        .single();

      if (stuErr) return res.status(400).json({ error: stuErr.message });

      if (d.name || d.registerNumber || storedMediaRef !== undefined) {
        const profUpd = {};
        if (d.name) profUpd.full_name = d.name;
        if (d.registerNumber) profUpd.login_id = d.registerNumber;
        if (storedMediaRef !== undefined) profUpd.avatar_url = storedMediaRef;
        await supabaseAdmin.from('profiles').update(profUpd).eq('id', studentId);
      }

      if (d.faceDescriptor !== undefined || storedMediaRef !== undefined) {
        const { data: existingFace } = await supabaseAdmin
          .from('face_data')
          .select('descriptor, photo_path')
          .eq('student_id', studentId)
          .maybeSingle();

        await supabaseAdmin.from('face_data').upsert({
          student_id: studentId,
          descriptor: d.faceDescriptor ?? existingFace?.descriptor ?? [],
          photo_path: storedMediaRef !== undefined ? storedMediaRef : (existingFace?.photo_path ?? null),
        });
      }

      invalidateCache('admin:overview');
      invalidateCache('display:feed');
      invalidateCache(`student:${studentId}`);
      return res.json({ student: { ...student, avatar_url: signMediaUrl(student.avatar_url) } });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/students/:id/reset-password', async (req, res, next) => {
    try {
      const parsed = resetPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password' });
      }

      const { error } = await supabaseAdmin.auth.admin.updateUserById(req.params.id, {
        password: parsed.data.newPassword,
      });
      if (error) return res.status(400).json({ error: error.message });

      await supabaseAdmin
        .from('profiles')
        .update({ must_change_password: true })
        .eq('id', req.params.id);

      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/students/:id', async (req, res, next) => {
    try {
      const studentId = req.params.id;
      await supabaseAdmin.from('students').delete().eq('id', studentId);
      await supabaseAdmin.from('profiles').delete().eq('id', studentId);
      await supabaseAdmin.auth.admin.deleteUser(studentId);
      invalidateCache('admin:overview');
      invalidateCache('display:feed');
      invalidateCache(`student:${studentId}`);
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // ─── Settings & Cameras ────────────────────────────────────────────────────
  router.put('/settings', async (req, res, next) => {
    try {
      const parsed = settingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });
      }
      const d = parsed.data;
      const { data, error } = await supabaseAdmin
        .from('app_settings')
        .update({
          max_monthly_reward: d.maxMonthlyReward,
          weekly_deduction: d.weeklyDeduction,
          min_score_for_reward: d.minScoreForReward,
          ...(d.violationCooldownSec !== undefined ? { violation_cooldown_sec: d.violationCooldownSec } : {}),
          updated_by: req.user.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1)
        .select()
        .single();

      if (error) return res.status(400).json({ error: error.message });
      invalidateCache('admin:overview');
      return res.json({ settings: data });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/cameras/:id', async (req, res, next) => {
    try {
      const parsed = cameraUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid camera payload' });
      }
      const d = parsed.data;
      const updates = {};
      if (d.name !== undefined) updates.name = d.name;
      if (d.location !== undefined) updates.location = d.location;
      if (d.streamType !== undefined) updates.stream_type = d.streamType;
      if (d.streamUrl !== undefined) updates.stream_url = d.streamUrl;
      if (d.isActive !== undefined) updates.is_active = d.isActive;
      if (d.zoneX !== undefined) updates.zone_x = d.zoneX;
      if (d.zoneY !== undefined) updates.zone_y = d.zoneY;
      if (d.zoneWidth !== undefined) updates.zone_width = d.zoneWidth;
      if (d.zoneHeight !== undefined) updates.zone_height = d.zoneHeight;
      if (d.penaltyPoints !== undefined) updates.penalty_points = d.penaltyPoints;
      if (d.penaltyTime !== undefined) updates.penalty_time = d.penaltyTime;

      const { data, error } = await supabaseAdmin
        .from('cameras')
        .update(updates)
        .eq('id', req.params.id)
        .select()
        .single();

      if (error) return res.status(400).json({ error: error.message });
      invalidateCache('admin:overview');
      invalidateCache('display:feed');
      return res.json({ camera: data });
    } catch (err) {
      return next(err);
    }
  });

  // ─── Kiosk Display Tokens ──────────────────────────────────────────────────
  router.get('/display-tokens', async (_req, res, next) => {
    try {
      const { data, error } = await supabaseAdmin
        .from('display_tokens')
        .select('id, label, camera_id, expires_at, revoked_at, last_used_at, created_at')
        .order('created_at', { ascending: false });
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ tokens: data || [] });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/display-tokens', async (req, res, next) => {
    try {
      const parsed = displayTokenSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid display token request' });
      }
      const created = await routerService.createDisplayToken({
        ...parsed.data,
        createdBy: req.user.id,
      });
      return res.status(201).json(created);
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/display-tokens/:id', async (req, res, next) => {
    try {
      const { data, error } = await supabaseAdmin
        .from('display_tokens')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', req.params.id)
        .select('id, revoked_at')
        .maybeSingle();
      if (error) return res.status(400).json({ error: error.message });
      if (!data) return res.status(404).json({ error: 'Display token not found' });
      return res.json({ ok: true, token: data });
    } catch (err) {
      return next(err);
    }
  });

  // ─── Violation Appeals ─────────────────────────────────────────────────────
  router.get('/appeals', async (_req, res, next) => {
    try {
      const { data, error } = await supabaseAdmin
        .from('violation_appeals')
        .select('*, students(name, register_number), violations(camera_name, penalty_points, reason, occurred_at)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ appeals: data || [] });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/appeals/:id/resolve', async (req, res, next) => {
    try {
      const parsed = resolveAppealSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid appeal resolution' });
      }
      const result = await routerService.resolveViolationAppeal({
        appealId: req.params.id,
        decision: parsed.data.decision,
        reviewNote: parsed.data.reviewNote,
        reviewerId: req.user.id,
      });
      invalidateCache('admin:overview');
      invalidateCache('student:');
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  // ─── Monthly Reward Distribution ───────────────────────────────────────────
  router.post('/rewards/distribute', async (req, res, next) => {
    try {
      const parsed = distributeRewardsSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid cycle month' });
      }
      const cycleMonth = parsed.data.cycleMonth || new Date().toISOString().slice(0, 7);
      const cycle = await routerService.distributeMonthlyRewards({
        cycleMonth,
        actorId: req.user.id,
      });
      invalidateCache('admin:overview');
      invalidateCache('student:');
      return res.status(201).json({ cycle });
    } catch (err) {
      return next(err);
    }
  });

  // ─── Departments, Perks & Broadcast Notifications ──────────────────────────
  router.post('/departments', async (req, res, next) => {
    try {
      const parsed = departmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid department' });
      }
      const id = `DEPT_${parsed.data.code.replace(/[^A-Z0-9]/g, '_').slice(0, 20)}`;
      const { data, error } = await supabaseAdmin
        .from('departments')
        .insert({ id, name: parsed.data.name, code: parsed.data.code })
        .select()
        .single();
      if (error) return res.status(409).json({ error: error.message });
      return res.status(201).json({ department: data });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/departments/:id', async (req, res, next) => {
    try {
      const { count } = await supabaseAdmin
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('department_id', req.params.id);
      if ((count || 0) > 0) {
        return res.status(409).json({ error: 'Cannot delete a department with enrolled students' });
      }
      const { error } = await supabaseAdmin.from('departments').delete().eq('id', req.params.id);
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/perks', async (req, res, next) => {
    try {
      const parsed = perkCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid perk payload' });
      }
      const d = parsed.data;
      const id = d.id || `PRK-${Date.now().toString().slice(-6)}`;
      const { data, error } = await supabaseAdmin
        .from('perks')
        .insert({
          id,
          title: d.title,
          category: d.category,
          description: d.description,
          points_cost: d.pointsCost,
          icon: d.icon,
          is_active: d.isActive,
        })
        .select()
        .single();
      if (error) return res.status(409).json({ error: error.message });
      return res.status(201).json({ perk: data });
    } catch (err) {
      return next(err);
    }
  });

  router.patch('/perks/:id', async (req, res, next) => {
    try {
      const parsed = perkUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid perk update' });
      }
      const d = parsed.data;
      const updates = {};
      if (d.title !== undefined) updates.title = d.title;
      if (d.category !== undefined) updates.category = d.category;
      if (d.description !== undefined) updates.description = d.description;
      if (d.pointsCost !== undefined) updates.points_cost = d.pointsCost;
      if (d.icon !== undefined) updates.icon = d.icon;
      if (d.isActive !== undefined) updates.is_active = d.isActive;

      const { data, error } = await supabaseAdmin
        .from('perks')
        .update(updates)
        .eq('id', req.params.id)
        .select()
        .maybeSingle();
      if (error) return res.status(400).json({ error: error.message });
      if (!data) return res.status(404).json({ error: 'Perk not found' });
      return res.json({ perk: data });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/perks/:id', async (req, res, next) => {
    try {
      const { error } = await supabaseAdmin.from('perks').delete().eq('id', req.params.id);
      if (error) return res.status(409).json({ error: error.message });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/notifications/broadcast', async (req, res, next) => {
    try {
      const parsed = broadcastSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid notification payload' });
      }
      const { data, error } = await supabaseAdmin
        .from('notifications')
        .insert({
          student_id: null,
          type: parsed.data.type,
          title: parsed.data.title,
          message: parsed.data.message,
          metadata: { broadcast_by: req.user.id },
        })
        .select()
        .single();
      if (error) return res.status(400).json({ error: error.message });

      await routerService.registerStorageLocation({
        entityType: 'notification',
        entityId: data.id,
        primaryStore: 'supabase',
        supabaseTable: 'notifications',
        payload: data,
      });

      return res.status(201).json({ notification: data });
    } catch (err) {
      return next(err);
    }
  });

  // ─── Unified Storage Registry, Audit Logs & Telemetry ──────────────────────
  router.get('/registry', async (req, res, next) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      let query = supabaseAdmin
        .from('storage_registry')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(limit);

      if (req.query.entityType) query = query.eq('entity_type', String(req.query.entityType));
      if (req.query.primaryStore) query = query.eq('primary_store', String(req.query.primaryStore));

      const { data, error } = await query;
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ entries: data || [] });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/unified/:entityType/:entityId', async (req, res, next) => {
    try {
      const data = await routerService.getUnifiedRecord(req.params.entityType, req.params.entityId);
      return res.json(data);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/audit-logs', async (req, res, next) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const { data, error } = await supabaseAdmin
        .from('audit_log')
        .select('id, at, actor, table_name, op, row_id')
        .order('id', { ascending: false })
        .limit(limit);
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ logs: data || [] });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/telemetry', async (req, res, next) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
      const events = await routerService.listTelemetryEvents({
        cameraId: req.query.cameraId ? String(req.query.cameraId) : undefined,
        limit,
      });
      return res.json({ events });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/health-history', async (req, res, next) => {
    try {
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
      const history = await routerService.listHealthHistory({ limit });
      return res.json({ history });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createAdminRoutes();
