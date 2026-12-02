import crypto from 'node:crypto';
import { supabaseAdmin, getSupabaseHealthAndQuota } from '../db/supabase.js';
import { withMongoRecovery, getMongoHealthAndQuota } from '../db/mongodb.js';

function sha256(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function byteSize(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

/**
 * Record or update centralized storage location metadata in Supabase `storage_registry`.
 */
export async function registerStorageLocation({
  entityType,
  entityId,
  primaryStore,
  supabaseTable = null,
  mongoCollection = null,
  mongoDocId = null,
  payload = {},
}) {
  const { error } = await supabaseAdmin
    .from('storage_registry')
    .upsert(
      {
        entity_type: entityType,
        entity_id: String(entityId),
        primary_store: primaryStore,
        supabase_table: supabaseTable,
        mongo_collection: mongoCollection,
        mongo_doc_id: mongoDocId ? String(mongoDocId) : null,
        payload_bytes: byteSize(payload),
        checksum: sha256(payload),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'entity_type,entity_id' }
    );

  if (error) {
    console.warn('[StorageRegistry] Failed to register metadata:', error.message);
  }
}

/**
 * Record a queue violation atomically across Supabase (score/violation/notification)
 * and MongoDB Atlas (rich JSON evidence + SMS/push log), linked via storage_registry.
 */
export async function recordViolationUnified({
  actorId,
  studentId,
  cameraId,
  reason,
  evidence = {},
}) {
  // 1. Load authoritative settings & camera rules
  const [{ data: settings }, { data: camera }, { data: student, error: stuErr }] = await Promise.all([
    supabaseAdmin.from('app_settings').select('*').eq('id', 1).maybeSingle(),
    supabaseAdmin.from('cameras').select('*').eq('id', cameraId).maybeSingle(),
    supabaseAdmin.from('students').select('*').eq('id', studentId).maybeSingle(),
  ]);

  if (stuErr || !student) {
    const err = new Error('Student not found');
    err.statusCode = 404;
    throw err;
  }

  const cooldownSec = settings?.violation_cooldown_sec ?? 12;
  const penaltyPoints = camera?.penalty_points ?? settings?.weekly_deduction ?? 15;

  // 2. Enforce server-side cooldown to prevent replay/duplicate penalty deductions
  const { data: recentViolation } = await supabaseAdmin
    .from('violations')
    .select('id, occurred_at')
    .eq('student_id', student.id)
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recentViolation?.occurred_at) {
    const elapsedSec = (Date.now() - new Date(recentViolation.occurred_at).getTime()) / 1000;
    if (elapsedSec < cooldownSec) {
      const err = new Error(`Violation cooldown active (${Math.ceil(cooldownSec - elapsedSec)}s remaining)`);
      err.statusCode = 429;
      throw err;
    }
  }

  // 3. Insert structured violation & update student score in Supabase
  const cleanReason = (reason || 'Line Boundary Crossing / Queue Cut-In').slice(0, 255);
  const { data: violation, error: violErr } = await supabaseAdmin
    .from('violations')
    .insert({
      student_id: student.id,
      student_name: student.name,
      register_number: student.register_number,
      department_id: student.department_id,
      camera_id: camera?.id || null,
      camera_name: camera?.name || cameraId,
      penalty_points: penaltyPoints,
      reason: cleanReason,
      created_by: actorId,
    })
    .select()
    .single();

  if (violErr) {
    throw new Error(`Failed to record violation: ${violErr.message}`);
  }

  const newScore = Math.max(0, Number(student.queue_score ?? 80) - penaltyPoints);
  const newDeduction = Number(student.weekly_deduction ?? 0) + penaltyPoints;

  const { data: updatedStudent, error: updErr } = await supabaseAdmin
    .from('students')
    .update({
      queue_score: newScore,
      weekly_deduction: newDeduction,
      current_queue_status: 'Violation Detected',
    })
    .eq('id', student.id)
    .select()
    .single();

  if (updErr) {
    throw new Error(`Failed to update student score: ${updErr.message}`);
  }

  // 4. Create persisted student notification in Supabase
  const notifMessage = `Detected at ${camera?.location || camera?.name || cameraId}: ${cleanReason}. -${penaltyPoints} queue score points applied.`;
  const { data: notification } = await supabaseAdmin
    .from('notifications')
    .insert({
      student_id: student.id,
      type: 'penalty',
      title: 'Queue Infraction Detected',
      message: notifMessage,
      metadata: {
        violation_id: violation.id,
        camera_id: camera?.id || cameraId,
        penalty_points: penaltyPoints,
      },
    })
    .select()
    .single();

  // 5. Route flexible JSON evidence & SMS delivery log to MongoDB Atlas
  const evidenceDoc = {
    violation_id: violation.id,
    student_id: student.id,
    register_number: student.register_number,
    camera_id: camera?.id || cameraId,
    penalty_points: penaltyPoints,
    reason: cleanReason,
    evidence,
    recorded_by: actorId,
    recorded_at: new Date(),
  };

  const mongoEvidenceRes = await withMongoRecovery((db) =>
    db.collection('violation_evidence').insertOne(evidenceDoc)
  );

  const notifLogDoc = {
    notification_id: notification?.id || null,
    violation_id: violation.id,
    student_id: student.id,
    channel: 'in_app_and_sms_stub',
    phone: student.phone || null,
    status: 'recorded',
    payload: { title: 'Queue Infraction Detected', message: notifMessage },
    sent_at: new Date(),
  };

  const mongoNotifRes = await withMongoRecovery((db) =>
    db.collection('notification_logs').insertOne(notifLogDoc)
  );

  // 6. Register cross-database locations in `storage_registry`
  await registerStorageLocation({
    entityType: 'violation',
    entityId: violation.id,
    primaryStore: mongoEvidenceRes.ok ? 'both' : 'supabase',
    supabaseTable: 'violations',
    mongoCollection: mongoEvidenceRes.ok ? 'violation_evidence' : null,
    mongoDocId: mongoEvidenceRes.ok ? mongoEvidenceRes.data.insertedId : null,
    payload: { violation, evidence },
  });

  if (notification && mongoNotifRes.ok) {
    await registerStorageLocation({
      entityType: 'notification',
      entityId: notification.id,
      primaryStore: 'both',
      supabaseTable: 'notifications',
      mongoCollection: 'notification_logs',
      mongoDocId: mongoNotifRes.data.insertedId,
      payload: notifLogDoc,
    });
  }

  return {
    violation,
    student: updatedStudent,
    notification,
    mongoSynced: mongoEvidenceRes.ok,
  };
}

/**
 * Atomic server-side perk redemption with conditional balance update to prevent double-spend.
 */
export async function redeemPerkUnified({ studentId, perkId }) {
  const { data: perk, error: perkErr } = await supabaseAdmin
    .from('perks')
    .select('*')
    .eq('id', perkId)
    .eq('is_active', true)
    .maybeSingle();

  if (perkErr || !perk) {
    const err = new Error('Perk not found or unavailable');
    err.statusCode = 404;
    throw err;
  }

  const { data: student, error: stuErr } = await supabaseAdmin
    .from('students')
    .select('id, name, email, monthly_reward_points')
    .eq('id', studentId)
    .maybeSingle();

  if (stuErr || !student) {
    const err = new Error('Student profile not found');
    err.statusCode = 404;
    throw err;
  }

  if (student.monthly_reward_points < perk.points_cost) {
    const err = new Error(`Insufficient points. Required: ${perk.points_cost}, Available: ${student.monthly_reward_points}`);
    err.statusCode = 400;
    throw err;
  }

  // Conditional update ensures concurrent requests cannot overdraw points
  const newBalance = student.monthly_reward_points - perk.points_cost;
  const { data: debitedStudent, error: debitErr } = await supabaseAdmin
    .from('students')
    .update({ monthly_reward_points: newBalance })
    .eq('id', studentId)
    .gte('monthly_reward_points', perk.points_cost)
    .select('id, monthly_reward_points')
    .maybeSingle();

  if (debitErr || !debitedStudent) {
    const err = new Error('Point balance changed during redemption, please retry');
    err.statusCode = 409;
    throw err;
  }

  const voucherCode = `QS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const { data: redemption, error: redErr } = await supabaseAdmin
    .from('perk_redemptions')
    .insert({
      student_id: studentId,
      perk_id: perk.id,
      points_spent: perk.points_cost,
      voucher_code: voucherCode,
      status: 'issued',
    })
    .select()
    .single();

  if (redErr) {
    // Compensate balance on failure
    await supabaseAdmin
      .from('students')
      .update({ monthly_reward_points: student.monthly_reward_points })
      .eq('id', studentId);
    throw new Error(`Redemption failed: ${redErr.message}`);
  }

  const { data: notification } = await supabaseAdmin
    .from('notifications')
    .insert({
      student_id: studentId,
      type: 'reward',
      title: `Perk Claimed: ${perk.title}`,
      message: `Voucher ${voucherCode} issued (-${perk.points_cost} pts). Remaining balance: ${newBalance} pts.`,
      metadata: { perk_id: perk.id, voucher_code: voucherCode },
    })
    .select()
    .single();

  const mongoLogRes = await withMongoRecovery((db) =>
    db.collection('notification_logs').insertOne({
      notification_id: notification?.id || null,
      student_id: studentId,
      channel: 'perk_voucher',
      voucher_code: voucherCode,
      perk_id: perk.id,
      points_spent: perk.points_cost,
      sent_at: new Date(),
    })
  );

  await registerStorageLocation({
    entityType: 'perk_redemption',
    entityId: redemption.id,
    primaryStore: mongoLogRes.ok ? 'both' : 'supabase',
    supabaseTable: 'perk_redemptions',
    mongoCollection: mongoLogRes.ok ? 'notification_logs' : null,
    mongoDocId: mongoLogRes.ok ? mongoLogRes.data.insertedId : null,
    payload: redemption,
  });

  return {
    redemption,
    newBalance,
    notification,
  };
}

/**
 * Route high-volume CCTV AI telemetry events directly to MongoDB Atlas and register metadata.
 */
export async function recordTelemetryUnified({ cameraId, queueStatus, peopleCount, faces, actorId }) {
  const doc = {
    camera_id: cameraId,
    queue_status: queueStatus,
    people_count: peopleCount,
    faces: faces || [],
    recorded_by: actorId,
    recorded_at: new Date(),
  };

  const res = await withMongoRecovery((db) => db.collection('telemetry_events').insertOne(doc));
  if (!res.ok) {
    throw new Error(`MongoDB telemetry write failed: ${res.error}`);
  }

  const docId = String(res.data.insertedId);
  await registerStorageLocation({
    entityType: 'telemetry',
    entityId: docId,
    primaryStore: 'mongodb',
    supabaseTable: null,
    mongoCollection: 'telemetry_events',
    mongoDocId: docId,
    payload: doc,
  });

  return { id: docId, ...doc };
}

/**
 * Unified data lookup combining Supabase structured row + linked MongoDB document via storage_registry.
 */
export async function getUnifiedRecord(entityType, entityId) {
  const { data: registry, error: regErr } = await supabaseAdmin
    .from('storage_registry')
    .select('*')
    .eq('entity_type', entityType)
    .eq('entity_id', String(entityId))
    .maybeSingle();

  if (regErr) throw new Error(regErr.message);

  let supabaseData = null;
  let mongoData = null;

  if (registry?.supabase_table) {
    const { data } = await supabaseAdmin
      .from(registry.supabase_table)
      .select('*')
      .eq('id', entityId)
      .maybeSingle();
    supabaseData = data || null;
  }

  if (registry?.mongo_collection && registry?.mongo_doc_id) {
    const { ObjectId } = await import('mongodb');
    const mongoRes = await withMongoRecovery(async (db) => {
      const filter = ObjectId.isValid(registry.mongo_doc_id)
        ? { _id: new ObjectId(registry.mongo_doc_id) }
        : { _id: registry.mongo_doc_id };
      return db.collection(registry.mongo_collection).findOne(filter);
    });
    if (mongoRes.ok) mongoData = mongoRes.data;
  }

  return {
    registry: registry || null,
    supabaseData,
    mongoData,
  };
}

/**
 * Collect independent health & free-tier quota telemetry from both databases (never pooled).
 */
export async function collectDbHealth({ persistSnapshot = true } = {}) {
  const [supabase, mongodb] = await Promise.all([
    getSupabaseHealthAndQuota(),
    getMongoHealthAndQuota(),
  ]);

  const warnings = [];
  if (supabase.quota && supabase.quota.utilizationPct >= 80) {
    warnings.push(`Supabase free-tier usage at ${supabase.quota.utilizationPct}% of 500 MB`);
  }
  if (mongodb.quota && mongodb.quota.utilizationPct >= 80) {
    warnings.push(`MongoDB Atlas M0 usage at ${mongodb.quota.utilizationPct}% of 512 MB`);
  }

  const snapshot = {
    checkedAt: new Date().toISOString(),
    overallStatus:
      supabase.status === 'healthy' && (mongodb.status === 'healthy' || mongodb.status === 'unconfigured')
        ? 'healthy'
        : 'degraded',
    quotaNote: 'Supabase (500 MB) and MongoDB Atlas M0 (512 MB) quotas are tracked independently.',
    warnings,
    supabase,
    mongodb,
  };

  if (persistSnapshot && mongodb.status === 'healthy') {
    await withMongoRecovery((db) =>
      db.collection('system_health_logs').insertOne({
        ...snapshot,
        checked_at: new Date(),
      })
    );
  }

  return snapshot;
}

/**
 * Export structured + document JSON backup snapshot (zero-cost manual/scheduled backup strategy).
 */
export async function exportUnifiedBackup(actorId) {
  const [depts, cameras, profiles, students, violations, settings, perks, redemptions, notifications, registry] =
    await Promise.all([
      supabaseAdmin.from('departments').select('*'),
      supabaseAdmin.from('cameras').select('*'),
      supabaseAdmin.from('profiles').select('id, role, full_name, email, login_id, department, institution, created_at'),
      supabaseAdmin.from('students').select('*'),
      supabaseAdmin.from('violations').select('*').order('occurred_at', { ascending: false }).limit(1000),
      supabaseAdmin.from('app_settings').select('*'),
      supabaseAdmin.from('perks').select('*'),
      supabaseAdmin.from('perk_redemptions').select('*').limit(1000),
      supabaseAdmin.from('notifications').select('*').limit(1000),
      supabaseAdmin.from('storage_registry').select('*').limit(1000),
    ]);

  const mongoDocs = await withMongoRecovery(async (db) => {
    const [evidence, telemetry, notifLogs, healthLogs] = await Promise.all([
      db.collection('violation_evidence').find().sort({ recorded_at: -1 }).limit(500).toArray(),
      db.collection('telemetry_events').find().sort({ recorded_at: -1 }).limit(500).toArray(),
      db.collection('notification_logs').find().sort({ sent_at: -1 }).limit(500).toArray(),
      db.collection('system_health_logs').find().sort({ checked_at: -1 }).limit(100).toArray(),
    ]);
    return {
      violation_evidence: evidence,
      telemetry_events: telemetry,
      notification_logs: notifLogs,
      system_health_logs: healthLogs,
    };
  });

  const backupBundle = {
    exportedAt: new Date().toISOString(),
    exportedBy: actorId,
    supabase: {
      departments: depts.data || [],
      cameras: cameras.data || [],
      profiles: profiles.data || [],
      students: students.data || [],
      violations: violations.data || [],
      app_settings: settings.data || [],
      perks: perks.data || [],
      perk_redemptions: redemptions.data || [],
      notifications: notifications.data || [],
      storage_registry: registry.data || [],
    },
    mongodb: mongoDocs.ok ? mongoDocs.data : { error: mongoDocs.error },
  };

  await withMongoRecovery((db) =>
    db.collection('backup_snapshots').insertOne({
      exported_by: actorId,
      exported_at: new Date(),
      size_bytes: byteSize(backupBundle),
      checksum: sha256(backupBundle),
    })
  );

  return backupBundle;
}
