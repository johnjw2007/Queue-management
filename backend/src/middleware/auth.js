import crypto from 'node:crypto';
import { verifySupabaseSession, supabaseAdmin } from '../db/supabase.js';

export function hashDisplayToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

/**
 * Factory creating auth & display middlewares (allows injecting a test verifier in unit tests).
 */
export function createAuthMiddlewares({
  verifySession = verifySupabaseSession,
  supabaseAdminClient = supabaseAdmin,
} = {}) {
  async function requireAuth(req, res, next) {
    try {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      const token = authHeader.slice(7).trim();
      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      const { user, profile, error } = await verifySession(token);
      if (error || !user || !profile) {
        return res.status(401).json({ error: 'Invalid or expired session' });
      }

      req.user = user;
      req.profile = profile;
      req.accessToken = token;
      return next();
    } catch (err) {
      return next(err);
    }
  }

  function requireAdmin(req, res, next) {
    if (!req.profile || req.profile.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator privileges required' });
    }
    return next();
  }

  /**
   * Allow either an authenticated Admin JWT OR a revocable, camera-scoped X-Display-Token.
   */
  async function requireAdminOrDisplayToken(req, res, next) {
    try {
      const authHeader = req.headers.authorization || '';
      if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        const { user, profile, error } = await verifySession(token);
        if (!error && user && profile?.role === 'admin') {
          req.user = user;
          req.profile = profile;
          return next();
        }
        return res.status(401).json({ error: 'Invalid administrator token' });
      }

      const rawDisplayToken = req.headers['x-display-token'];
      if (!rawDisplayToken || typeof rawDisplayToken !== 'string') {
        return res.status(401).json({ error: 'Admin session or display token required' });
      }

      const tokenHash = hashDisplayToken(rawDisplayToken.trim());
      const { data: tokenRow, error: lookupErr } = await supabaseAdminClient
        .from('display_tokens')
        .select('id, label, camera_id, expires_at, revoked_at')
        .eq('token_hash', tokenHash)
        .maybeSingle();

      if (lookupErr || !tokenRow || tokenRow.revoked_at) {
        return res.status(401).json({ error: 'Invalid or revoked display token' });
      }

      if (new Date(tokenRow.expires_at).getTime() <= Date.now()) {
        return res.status(401).json({ error: 'Display token expired' });
      }

      const requestedCamId = req.body?.cameraId || req.query?.cameraId || req.params?.cameraId;
      if (requestedCamId && requestedCamId !== tokenRow.camera_id) {
        return res.status(403).json({ error: `Display token is scoped to camera ${tokenRow.camera_id}` });
      }

      req.displayNode = tokenRow;
      await supabaseAdminClient
        .from('display_tokens')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', tokenRow.id);

      return next();
    } catch (err) {
      return next(err);
    }
  }

  return { requireAuth, requireAdmin, requireAdminOrDisplayToken };
}

const defaults = createAuthMiddlewares();
export const { requireAuth, requireAdmin, requireAdminOrDisplayToken } = defaults;
