import { createClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

/**
 * Privileged service-role client (backend-only, bypasses RLS for verified server routes).
 */
export const supabaseAdmin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

/**
 * Anon/publishable client for verifying user JWTs and executing password sign-ins.
 */
export const supabasePublic = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

/**
 * Verify a Supabase Bearer JWT cryptographically via Supabase Auth and load the authoritative profile.
 */
export async function verifySupabaseSession(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') {
    return { user: null, profile: null, error: 'Missing access token' };
  }

  const { data: userData, error: authError } = await supabasePublic.auth.getUser(accessToken);
  if (authError || !userData?.user) {
    return { user: null, profile: null, error: authError?.message || 'Invalid or expired token' };
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id, role, full_name, email, avatar_url, must_change_password, login_id, department, institution, created_at, updated_at')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return { user: null, profile: null, error: 'User profile not provisioned' };
  }

  return { user: userData.user, profile, error: null };
}

/**
 * Collect PostgreSQL health and free-tier storage utilization (500 MB Supabase Free quota).
 */
export async function getSupabaseHealthAndQuota() {
  const start = Date.now();
  try {
    const { data, error } = await supabaseAdmin.rpc('get_db_storage_metrics');
    const latencyMs = Date.now() - start;

    if (error) {
      return {
        status: 'degraded',
        latencyMs,
        error: error.message,
        quota: null,
      };
    }

    const usedBytes = Number(data?.database_bytes || 0);
    const limitBytes = Number(data?.free_tier_limit_bytes || 524288000); // 500 MB
    return {
      status: 'healthy',
      latencyMs,
      quota: {
        usedBytes,
        limitBytes,
        usedMb: Number((usedBytes / (1024 * 1024)).toFixed(2)),
        limitMb: Number((limitBytes / (1024 * 1024)).toFixed(2)),
        utilizationPct: Number(((usedBytes / limitBytes) * 100).toFixed(2)),
        tables: data?.tables || {},
      },
    };
  } catch (err) {
    return {
      status: 'down',
      latencyMs: Date.now() - start,
      error: err.message,
      quota: null,
    };
  }
}
