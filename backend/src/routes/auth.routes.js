import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin as defaultSupabaseAdmin, supabasePublic as defaultSupabasePublic } from '../db/supabase.js';
import { requireAuth as defaultRequireAuth } from '../middleware/auth.js';
import { authRateLimiter } from '../middleware/security.js';
import { signMediaUrl } from '../services/egressGuard.js';

const loginSchema = z.object({
  role: z.enum(['student', 'admin']),
  identifier: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[A-Za-z0-9@._+-]+$/, 'Invalid identifier characters'),
  password: z.string().min(1).max(128),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

const changePasswordSchema = z.object({
  newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export function createAuthRoutes({
  supabaseAdmin = defaultSupabaseAdmin,
  supabasePublic = defaultSupabasePublic,
  requireAuth = defaultRequireAuth,
} = {}) {
  const router = Router();

  async function resolveAuthEmail(role, identifier) {
    const clean = identifier.trim();

    if (role === 'admin') {
      const { data: byLogin } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('role', 'admin')
        .eq('login_id', clean)
        .maybeSingle();

      let profileId = byLogin?.id;
      if (!profileId && clean.includes('@')) {
        const { data: byEmail } = await supabaseAdmin
          .from('profiles')
          .select('id, role')
          .eq('role', 'admin')
          .ilike('email', clean)
          .maybeSingle();
        profileId = byEmail?.id;
      }

      if (!profileId) return null;
      const { data: authData } = await supabaseAdmin.auth.admin.getUserById(profileId);
      return authData?.user?.email ? { userId: profileId, email: authData.user.email } : null;
    }

    const lower = clean.toLowerCase();
    let studentRow = null;

    const { data: byReg } = await supabaseAdmin
      .from('students')
      .select('id')
      .eq('register_number', clean)
      .maybeSingle();
    studentRow = byReg;

    if (!studentRow) {
      const { data: byUser } = await supabaseAdmin
        .from('students')
        .select('id')
        .eq('username', lower)
        .maybeSingle();
      studentRow = byUser;
    }

    if (!studentRow && clean.includes('@')) {
      const { data: byEmail } = await supabaseAdmin
        .from('students')
        .select('id')
        .eq('email', lower)
        .maybeSingle();
      studentRow = byEmail;
    }

    if (!studentRow) {
      const { data: byProfileLogin } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('role', 'student')
        .eq('login_id', clean)
        .maybeSingle();
      if (byProfileLogin) studentRow = { id: byProfileLogin.id };
    }

    if (!studentRow?.id) return null;
    const { data: authData } = await supabaseAdmin.auth.admin.getUserById(studentRow.id);
    return authData?.user?.email ? { userId: studentRow.id, email: authData.user.email } : null;
  }

  router.post('/login', authRateLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid login payload' });
      }

      const { role, identifier, password } = parsed.data;
      const resolved = await resolveAuthEmail(role, identifier);

      if (!resolved) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const { data: signInData, error: signInErr } = await supabasePublic.auth.signInWithPassword({
        email: resolved.email,
        password,
      });

      if (signInErr || !signInData?.session || !signInData?.user) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('id, role, full_name, email, avatar_url, must_change_password, login_id, department, institution')
        .eq('id', signInData.user.id)
        .maybeSingle();

      if (!profile || profile.role !== role) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      let student = null;
      if (role === 'student') {
        const { data: stu } = await supabaseAdmin
          .from('students')
          .select('*, departments(name, code)')
          .eq('id', signInData.user.id)
          .maybeSingle();
        student = stu || null;
      }

      return res.json({
        session: {
          accessToken: signInData.session.access_token,
          refreshToken: signInData.session.refresh_token,
          expiresAt: signInData.session.expires_at,
        },
        profile: { ...profile, avatar_url: signMediaUrl(profile.avatar_url) },
        student: student ? { ...student, avatar_url: signMediaUrl(student.avatar_url) } : null,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/refresh', authRateLimiter, async (req, res, next) => {
    try {
      const parsed = refreshSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid refresh token payload' });
      }

      const { data, error } = await supabasePublic.auth.refreshSession({
        refresh_token: parsed.data.refreshToken,
      });

      if (error || !data?.session) {
        return res.status(401).json({ error: 'Session refresh failed' });
      }

      return res.json({
        session: {
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
          expiresAt: data.session.expires_at,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      let student = null;
      if (req.profile.role === 'student') {
        const { data: stu } = await supabaseAdmin
          .from('students')
          .select('*, departments(name, code)')
          .eq('id', req.user.id)
          .maybeSingle();
        student = stu || null;
      }

      return res.json({
        profile: { ...req.profile, avatar_url: signMediaUrl(req.profile.avatar_url) },
        student: student ? { ...student, avatar_url: signMediaUrl(student.avatar_url) } : null,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/change-password', requireAuth, async (req, res, next) => {
    try {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password' });
      }

      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
        password: parsed.data.newPassword,
      });
      if (updErr) {
        return res.status(400).json({ error: updErr.message });
      }

      await supabaseAdmin
        .from('profiles')
        .update({ must_change_password: false })
        .eq('id', req.user.id);

      return res.json({ ok: true, message: 'Password updated successfully' });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/logout', requireAuth, async (req, res) => {
    await supabaseAdmin.auth.admin.signOut(req.accessToken).catch(() => {});
    return res.json({ ok: true });
  });

  return router;
}

export default createAuthRoutes();
