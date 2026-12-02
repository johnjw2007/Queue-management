import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'https://lkotkpgwgzmodtikdhxd.supabase.co';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_test_key_placeholder_12345';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_test_key_placeholder_12345';

const { createApp } = await import('../src/app.js');
const { hashDisplayToken } = await import('../src/middleware/auth.js');

const VALID_DISPLAY_RAW = 'qsd_valid_test_token_cam01';
const REVOKED_DISPLAY_RAW = 'qsd_revoked_test_token';
const EXPIRED_DISPLAY_RAW = 'qsd_expired_test_token';

function createMockSupabase(tokensTable) {
  return {
    from(table) {
      let eqFilters = {};
      const builder = {
        select() { return builder; },
        update() { return builder; },
        eq(col, val) { eqFilters[col] = val; return builder; },
        order() { return builder; },
        limit() { return builder; },
        async maybeSingle() {
          if (table === 'display_tokens') {
            return { data: tokensTable.find((t) => t.token_hash === eqFilters.token_hash) || null, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve) {
          if (table === 'cameras') {
            return resolve({ data: [{ id: 'CAM-01', name: 'Cam 1', location: 'Lift 1', is_active: true }], error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };
}

describe('API Security, CORS, RBAC, and Kiosk Display Token Isolation', () => {
  let server;
  let baseUrl;
  let calls = [];

  before(async () => {
    const tokensTable = [
      {
        id: 'tok-1',
        label: 'Lift 1 Monitor',
        camera_id: 'CAM-01',
        token_hash: hashDisplayToken(VALID_DISPLAY_RAW),
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        revoked_at: null,
      },
      {
        id: 'tok-2',
        label: 'Revoked Monitor',
        camera_id: 'CAM-01',
        token_hash: hashDisplayToken(REVOKED_DISPLAY_RAW),
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        revoked_at: new Date().toISOString(),
      },
      {
        id: 'tok-3',
        label: 'Expired Monitor',
        camera_id: 'CAM-01',
        token_hash: hashDisplayToken(EXPIRED_DISPLAY_RAW),
        expires_at: new Date(Date.now() - 3600_000).toISOString(),
        revoked_at: null,
      },
    ];

    const app = createApp({
      allowedOrigins: ['https://queuesense-ai-ten.vercel.app'],
      supabaseAdmin: createMockSupabase(tokensTable),
      verifySession: async (token) => {
        if (token === 'admin-jwt') {
          return {
            user: { id: '11111111-1111-1111-1111-111111111111' },
            profile: { id: '11111111-1111-1111-1111-111111111111', role: 'admin', full_name: 'Admin' },
            error: null,
          };
        }
        if (token === 'student-jwt') {
          return {
            user: { id: '22222222-2222-2222-2222-222222222222' },
            profile: { id: '22222222-2222-2222-2222-222222222222', role: 'student', full_name: 'Student' },
            error: null,
          };
        }
        return { user: null, profile: null, error: 'Invalid token' };
      },
      routerService: {
        async recordViolationUnified(arg) {
          calls.push(['recordViolationUnified', arg]);
          return { violation: { id: 'viol-1' }, student: { id: arg.studentId }, mongoSynced: true };
        },
        async recordTelemetryUnified(arg) {
          calls.push(['recordTelemetryUnified', arg]);
          return { id: 'tel-1', ...arg };
        },
        async collectDbHealth() {
          return { overallStatus: 'healthy' };
        },
        async exportUnifiedBackup() {
          return { exportedAt: new Date().toISOString() };
        },
        async distributeMonthlyRewards({ cycleMonth }) {
          return { cycle_month: cycleMonth, awarded_count: 2 };
        },
      },
    });

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('returns minimal liveness with X-Request-Id and zero DB internals', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('x-request-id'));
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.supabase, undefined);
    assert.equal(body.mongodb, undefined);
  });

  it('denies disallowed CORS origins with 403', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(res.status, 403);
  });

  it('rejects unauthenticated requests across all protected routes with 401', async () => {
    const routes = [
      ['GET', '/api/auth/me'],
      ['POST', '/api/auth/logout'],
      ['GET', '/api/admin/overview'],
      ['GET', '/api/admin/db-health'],
      ['GET', '/api/admin/backup/export'],
      ['GET', '/api/admin/display-tokens'],
      ['POST', '/api/admin/rewards/distribute'],
      ['POST', '/api/admin/departments'],
      ['POST', '/api/admin/perks'],
      ['POST', '/api/admin/notifications/broadcast'],
      ['GET', '/api/student/dashboard'],
      ['POST', '/api/student/appeals'],
      ['GET', '/api/display/feed-config'],
      ['POST', '/api/display/violations'],
    ];

    for (const [method, path] of routes) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : '{}',
      });
      assert.equal(res.status, 401, `${method} ${path} should return 401`);
    }
  });

  it('blocks student JWT from all admin routes with 403', async () => {
    const adminPaths = [
      ['GET', '/api/admin/overview'],
      ['GET', '/api/admin/db-health'],
      ['GET', '/api/admin/backup/export'],
      ['GET', '/api/admin/display-tokens'],
      ['POST', '/api/admin/display-tokens'],
      ['POST', '/api/admin/rewards/distribute'],
      ['GET', '/api/admin/appeals'],
      ['POST', '/api/admin/departments'],
      ['DELETE', '/api/admin/departments/DEPT_CS'],
      ['POST', '/api/admin/perks'],
      ['PATCH', '/api/admin/perks/PRK-001'],
      ['DELETE', '/api/admin/perks/PRK-001'],
      ['POST', '/api/admin/notifications/broadcast'],
      ['POST', '/api/violations'],
    ];

    for (const [method, path] of adminPaths) {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer student-jwt',
        },
        body: method === 'GET' ? undefined : '{}',
      });
      assert.equal(res.status, 403, `Student on ${method} ${path} must receive 403`);
    }
  });

  it('rejects wildcard/injection login identifiers with 400', async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'student', identifier: '%admin%', password: 'secret' }),
    });
    assert.equal(res.status, 400);
  });

  it('enforces camera scope, revocation, expiry, and admin isolation on X-Display-Token', async () => {
    // Valid token for CAM-01 succeeds on display feed-config and violations
    const feedRes = await fetch(`${baseUrl}/api/display/feed-config?cameraId=CAM-01`, {
      headers: { 'X-Display-Token': VALID_DISPLAY_RAW },
    });
    assert.equal(feedRes.status, 200);

    const violRes = await fetch(`${baseUrl}/api/display/violations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Display-Token': VALID_DISPLAY_RAW },
      body: JSON.stringify({
        studentId: '33333333-3333-3333-3333-333333333333',
        cameraId: 'CAM-01',
        reason: 'Crossed line boundary',
      }),
    });
    assert.equal(violRes.status, 201);
    assert.equal(calls.at(-1)[1].displayTokenId, 'tok-1');

    // Scoped to CAM-01, cannot report for CAM-02
    const wrongCam = await fetch(`${baseUrl}/api/display/violations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Display-Token': VALID_DISPLAY_RAW },
      body: JSON.stringify({
        studentId: '33333333-3333-3333-3333-333333333333',
        cameraId: 'CAM-02',
      }),
    });
    assert.equal(wrongCam.status, 403);

    // Revoked & expired tokens rejected with 401
    const revokedRes = await fetch(`${baseUrl}/api/display/feed-config`, {
      headers: { 'X-Display-Token': REVOKED_DISPLAY_RAW },
    });
    assert.equal(revokedRes.status, 401);

    const expiredRes = await fetch(`${baseUrl}/api/display/feed-config`, {
      headers: { 'X-Display-Token': EXPIRED_DISPLAY_RAW },
    });
    assert.equal(expiredRes.status, 401);

    // Display token cannot touch admin routes
    const adminTry = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { 'X-Display-Token': VALID_DISPLAY_RAW },
    });
    assert.equal(adminTry.status, 401);
  });
});
