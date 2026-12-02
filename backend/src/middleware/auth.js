import { verifySupabaseSession } from '../db/supabase.js';

/**
 * Extract Bearer token and cryptographically verify Supabase Auth session + profile.
 */
export async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { user, profile, error } = await verifySupabaseSession(token);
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

/**
 * Enforce Admin role strictly from verified database profile (never client claims).
 */
export function requireAdmin(req, res, next) {
  if (!req.profile || req.profile.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator privileges required' });
  }
  return next();
}
