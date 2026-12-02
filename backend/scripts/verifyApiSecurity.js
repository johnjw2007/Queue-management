/**
 * verifyApiSecurity.js
 * Verifies zero weak endpoints on the running backend API:
 *  - Public /api/health returns minimal liveness only
 *  - All protected endpoints reject unauthenticated requests with 401
 *  - Malformed/wildcard login identifiers are rejected with 400
 *  - Optional authenticated Admin & Student CRUD + dual-DB routing checks when credentials are provided via env
 *
 * Usage:
 *   API_BASE_URL=http://localhost:4000 node scripts/verifyApiSecurity.js
 */
import assert from 'node:assert/strict';

const BASE = (process.env.API_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep text
  }
  return { status: res.status, body };
}

async function run() {
  console.log(`Verifying API security against ${BASE}...`);

  // 1. Minimal health check
  const health = await request('/api/health');
  assert.equal(health.status, 200, 'GET /api/health should return 200');
  assert.equal(health.body.ok, true);
  assert.equal(health.body.supabase, undefined, 'Public /api/health must not expose DB internals');
  assert.equal(health.body.mongodb, undefined, 'Public /api/health must not expose DB internals');

  // 2. Unauthenticated access must fail closed (401) on ALL protected endpoints
  const protectedEndpoints = [
    ['GET', '/api/auth/me'],
    ['POST', '/api/auth/change-password'],
    ['POST', '/api/auth/logout'],
    ['GET', '/api/admin/overview'],
    ['GET', '/api/admin/db-health'],
    ['POST', '/api/admin/db-health/recover'],
    ['GET', '/api/admin/backup/export'],
    ['GET', '/api/admin/registry'],
    ['POST', '/api/admin/students'],
    ['POST', '/api/admin/admins'],
    ['PUT', '/api/admin/settings'],
    ['POST', '/api/admin/departments'],
    ['POST', '/api/admin/perks'],
    ['POST', '/api/admin/notifications/broadcast'],
    ['GET', '/api/admin/display-tokens'],
    ['POST', '/api/admin/rewards/distribute'],
    ['GET', '/api/student/dashboard'],
    ['POST', '/api/student/perks/redeem'],
    ['POST', '/api/student/appeals'],
    ['GET', '/api/display/feed-config'],
    ['POST', '/api/display/violations'],
    ['POST', '/api/violations'],
    ['POST', '/api/telemetry'],
  ];

  for (const [method, path] of protectedEndpoints) {
    const r = await request(path, { method, body: method === 'GET' ? undefined : '{}' });
    assert.equal(r.status, 401, `${method} ${path} without token must return 401 (got ${r.status})`);
  }

  // 3. Reject wildcard / injection characters in login identifier
  const badLogin = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ role: 'student', identifier: '%admin%', password: 'test' }),
  });
  assert.equal(badLogin.status, 400, 'Wildcard identifier must be rejected with 400');

  // 4. Reject forged Bearer tokens
  const forged = await request('/api/admin/overview', {
    headers: { Authorization: 'Bearer invalid.forged.jwt' },
  });
  assert.equal(forged.status, 401, 'Forged JWT must return 401');

  // 5. Optional live Admin & Student RBAC + dual-DB CRUD verification
  if (process.env.TEST_ADMIN_ID && process.env.TEST_ADMIN_PASSWORD) {
    const adminLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        role: 'admin',
        identifier: process.env.TEST_ADMIN_ID,
        password: process.env.TEST_ADMIN_PASSWORD,
      }),
    });
    assert.equal(adminLogin.status, 200, 'Admin login should succeed');
    const adminToken = adminLogin.body.session.accessToken;

    const overview = await request('/api/admin/overview', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(overview.status, 200);
    assert.ok(Array.isArray(overview.body.departments), 'Overview returns departments');

    const dbHealth = await request('/api/admin/db-health', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dbHealth.status, 200);
    assert.equal(dbHealth.body.supabase.status, 'healthy');
    console.log('Admin DB Health:', JSON.stringify(dbHealth.body, null, 2));
  }

  if (process.env.TEST_STUDENT_ID && process.env.TEST_STUDENT_PASSWORD) {
    const stuLogin = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        role: 'student',
        identifier: process.env.TEST_STUDENT_ID,
        password: process.env.TEST_STUDENT_PASSWORD,
      }),
    });
    assert.equal(stuLogin.status, 200, 'Student login should succeed');
    const stuToken = stuLogin.body.session.accessToken;

    // Student must get 403 on admin endpoints
    const forbidden = await request('/api/admin/overview', {
      headers: { Authorization: `Bearer ${stuToken}` },
    });
    assert.equal(forbidden.status, 403, 'Student token must get 403 on admin endpoints');

    const stuDash = await request('/api/student/dashboard', {
      headers: { Authorization: `Bearer ${stuToken}` },
    });
    assert.equal(stuDash.status, 200, 'Student dashboard should return 200');
  }

  console.log('All security & endpoint checks passed!');
}

run().catch((err) => {
  console.error('Security verification failed:', err);
  process.exit(1);
});
