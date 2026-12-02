import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'https://lkotkpgwgzmodtikdhxd.supabase.co';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_test_key_placeholder_12345';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_test_key_placeholder_12345';

const { createUnifiedRouter } = await import('../src/services/unifiedRouter.js');

function createInMemoryStore(seed = {}) {
  const db = {
    app_settings: [{ id: 1, max_monthly_reward: 50, weekly_deduction: 15, min_score_for_reward: 90, violation_cooldown_sec: 12 }],
    cameras: [{ id: 'CAM-01', name: 'Camera 01', location: 'Lift 1', penalty_points: 15 }],
    students: seed.students || [],
    violations: seed.violations || [],
    perks: seed.perks || [{ id: 'PRK-001', title: 'Express Pass', points_cost: 15, is_active: true }],
    perk_redemptions: seed.perk_redemptions || [],
    notifications: [],
    violation_appeals: seed.violation_appeals || [],
    reward_cycles: seed.reward_cycles || [],
    storage_registry: [],
  };

  const mongoCollections = {
    violation_evidence: [],
    notification_logs: [],
    appeal_audit_logs: [],
    system_health_logs: [],
    telemetry_events: [],
  };

  const failRedemptionInsert = Boolean(seed.failRedemptionInsert);

  const supabaseAdmin = {
    from(table) {
      let mode = 'select';
      let payload = null;
      let filters = [];
      let gteFilters = [];
      let orderCol = null;
      let orderAsc = true;

      const applyFilters = (rows) =>
        rows.filter((r) => {
          for (const [k, v] of filters) {
            if (r[k] !== v) return false;
          }
          for (const [k, v] of gteFilters) {
            if (Number(r[k] ?? 0) < Number(v)) return false;
          }
          return true;
        });

      const execute = () => {
        const rows = db[table] || [];
        if (mode === 'insert') {
          if (table === 'perk_redemptions' && failRedemptionInsert) {
            return { data: null, error: { message: 'simulated insert failure' } };
          }
          const items = Array.isArray(payload) ? payload : [payload];
          const inserted = items.map((item, i) => ({
            id: item.id || `${table}-${rows.length + i + 1}`,
            occurred_at: item.occurred_at || new Date().toISOString(),
            ...item,
          }));
          rows.push(...inserted);
          return { data: inserted, error: null };
        }
        if (mode === 'upsert') {
          const item = { id: `${table}-${rows.length + 1}`, ...payload };
          const idx = rows.findIndex((r) => r.entity_type === item.entity_type && r.entity_id === item.entity_id);
          if (idx >= 0) rows[idx] = { ...rows[idx], ...item };
          else rows.push(item);
          return { data: [item], error: null };
        }
        if (mode === 'update') {
          const matched = applyFilters(rows);
          matched.forEach((r) => Object.assign(r, payload));
          return { data: matched, error: null };
        }
        let matched = applyFilters(rows);
        if (orderCol) {
          matched = [...matched].sort((a, b) =>
            orderAsc
              ? String(a[orderCol]).localeCompare(String(b[orderCol]))
              : String(b[orderCol]).localeCompare(String(a[orderCol]))
          );
        }
        return { data: matched, error: null };
      };

      const builder = {
        select() { return builder; },
        insert(data) { mode = 'insert'; payload = data; return builder; },
        upsert(data) { mode = 'upsert'; payload = data; return builder; },
        update(data) { mode = 'update'; payload = data; return builder; },
        eq(k, v) { filters.push([k, v]); return builder; },
        gte(k, v) { gteFilters.push([k, v]); return builder; },
        order(col, opts = {}) { orderCol = col; orderAsc = opts.ascending !== false; return builder; },
        limit() { return builder; },
        async maybeSingle() {
          const res = execute();
          return { data: res.data?.[0] ? { ...res.data[0] } : null, error: res.error };
        },
        async single() {
          const res = execute();
          return { data: res.data?.[0] ? { ...res.data[0] } : null, error: res.error };
        },
        then(resolve) {
          return resolve(execute());
        },
      };
      return builder;
    },
  };

  let mongoCounter = 1;
  const withMongoRecovery = async (fn) => {
    const fakeDb = {
      collection(name) {
        mongoCollections[name] = mongoCollections[name] || [];
        return {
          async insertOne(doc) {
            const id = `mongo-${mongoCounter++}`;
            mongoCollections[name].push({ _id: id, ...doc });
            return { insertedId: id };
          },
          async insertMany(docs) {
            for (const d of docs) {
              mongoCollections[name].push({ _id: `mongo-${mongoCounter++}`, ...d });
            }
            return { insertedCount: docs.length };
          },
          find() {
            return {
              sort() { return this; },
              limit() { return this; },
              async toArray() { return mongoCollections[name]; },
            };
          },
        };
      },
    };
    const data = await fn(fakeDb);
    return { ok: true, data, error: null };
  };

  return { db, mongoCollections, supabaseAdmin, withMongoRecovery };
}

describe('Unified Multi-DB Router Business Logic', () => {
  it('records violation across Supabase + MongoDB + storage_registry and enforces cooldown', async () => {
    const store = createInMemoryStore({
      students: [{ id: 'stu-1', name: 'Alice', register_number: '2024CS01', department_id: 'DEPT_CS', queue_score: 10, weekly_deduction: 0 }],
    });
    const router = createUnifiedRouter({
      supabaseAdmin: store.supabaseAdmin,
      withMongoRecovery: store.withMongoRecovery,
    });

    const first = await router.recordViolationUnified({
      actorId: 'adm-1',
      studentId: 'stu-1',
      cameraId: 'CAM-01',
      reason: 'Cut in line',
      evidence: { confidence: 0.99 },
    });

    // Score clamped at 0 (10 - 15 -> 0)
    assert.equal(first.student.queue_score, 0);
    assert.equal(first.mongoSynced, true);
    assert.equal(store.mongoCollections.violation_evidence.length, 1);
    assert.equal(store.db.notifications.length, 1);
    assert.equal(store.db.storage_registry.filter((r) => r.entity_type === 'violation')[0].primary_store, 'both');

    // Immediate replay blocked by 12s cooldown (429)
    await assert.rejects(
      () => router.recordViolationUnified({ actorId: 'adm-1', studentId: 'stu-1', cameraId: 'CAM-01' }),
      (err) => err.statusCode === 429
    );
  });

  it('redeems perks atomically and compensates balance if redemption insert fails', async () => {
    const store = createInMemoryStore({
      students: [{ id: 'stu-1', name: 'Alice', email: 'a@b.c', monthly_reward_points: 20 }],
      failRedemptionInsert: true,
    });
    const router = createUnifiedRouter({
      supabaseAdmin: store.supabaseAdmin,
      withMongoRecovery: store.withMongoRecovery,
    });

    await assert.rejects(() => router.redeemPerkUnified({ studentId: 'stu-1', perkId: 'PRK-001' }));
    // Compensation restored points to 20
    assert.equal(store.db.students[0].monthly_reward_points, 20);
  });

  it('handles violation appeal submission and approval point refund', async () => {
    const store = createInMemoryStore({
      students: [{ id: 'stu-1', name: 'Alice', queue_score: 75, weekly_deduction: 15 }],
      violations: [{ id: 'viol-1', student_id: 'stu-1', penalty_points: 15, camera_name: 'Camera 01' }],
    });
    const router = createUnifiedRouter({
      supabaseAdmin: store.supabaseAdmin,
      withMongoRecovery: store.withMongoRecovery,
    });

    // Wrong student cannot appeal
    await assert.rejects(
      () => router.submitViolationAppeal({ studentId: 'stu-other', violationId: 'viol-1', reason: 'Not me' }),
      (err) => err.statusCode === 403
    );

    const appeal = await router.submitViolationAppeal({
      studentId: 'stu-1',
      violationId: 'viol-1',
      reason: 'False positive detection at turnstile',
    });
    assert.equal(appeal.status, 'pending');

    const resolved = await router.resolveViolationAppeal({
      appealId: appeal.id,
      decision: 'approved',
      reviewNote: 'Verified manually',
      reviewerId: 'adm-1',
    });
    assert.equal(resolved.refundedPoints, 15);
    assert.equal(store.db.students[0].queue_score, 90);
    assert.equal(store.db.students[0].weekly_deduction, 0);
    assert.equal(store.mongoCollections.appeal_audit_logs.length, 1);
  });

  it('distributes monthly rewards idempotently per cycleMonth', async () => {
    const store = createInMemoryStore({
      students: [
        { id: 'stu-1', name: 'Alice', queue_score: 95, monthly_reward_points: 10 },
        { id: 'stu-2', name: 'Bob', queue_score: 80, monthly_reward_points: 0 },
      ],
    });
    const router = createUnifiedRouter({
      supabaseAdmin: store.supabaseAdmin,
      withMongoRecovery: store.withMongoRecovery,
    });

    const cycle = await router.distributeMonthlyRewards({ cycleMonth: '2026-12', actorId: 'adm-1' });
    assert.equal(cycle.awarded_count, 1);
    assert.equal(store.db.students[0].monthly_reward_points, 60);
    assert.equal(store.db.students[1].monthly_reward_points, 0);

    await assert.rejects(
      () => router.distributeMonthlyRewards({ cycleMonth: '2026-12', actorId: 'adm-1' }),
      (err) => err.statusCode === 409
    );
  });

  it('tracks Supabase and MongoDB quotas independently and flags >= 80% warnings', async () => {
    const store = createInMemoryStore();
    const router = createUnifiedRouter({
      supabaseAdmin: store.supabaseAdmin,
      withMongoRecovery: store.withMongoRecovery,
      getSupabaseHealthAndQuota: async () => ({
        status: 'healthy',
        latencyMs: 25,
        quota: { usedMb: 420, limitMb: 500, utilizationPct: 84 },
      }),
      getMongoHealthAndQuota: async () => ({
        status: 'healthy',
        latencyMs: 30,
        quota: { usedMb: 12, limitMb: 512, utilizationPct: 2.34 },
      }),
    });

    const health = await router.collectDbHealth({ persistSnapshot: true });
    assert.equal(health.overallStatus, 'healthy');
    assert.equal(health.warnings.length, 1);
    assert.match(health.warnings[0], /84%/);
    assert.equal(store.mongoCollections.system_health_logs.length, 1);
  });
});
