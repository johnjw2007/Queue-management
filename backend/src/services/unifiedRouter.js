import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { supabaseAdmin as defaultSupabaseAdmin, getSupabaseHealthAndQuota as defaultGetSupabaseHealth } from '../db/supabase.js';
import { withMongoRecovery as defaultWithMongoRecovery, getMongoHealthAndQuota as defaultGetMongoHealth } from '../db/mongodb.js';
import { hashDisplayToken } from '../middleware/auth.js';
import { getEgressStats } from './egressGuard.js';

function sha256(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

function byteSize(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

export function createUnifiedRouter({
  supabaseAdmin = defaultSupabaseAdmin,
  withMongoRecovery = defaultWithMongoRecovery,
  getSupabaseHealthAndQuota = defaultGetSupabaseHealth,
  getMongoHealthAndQuota = defaultGetMongoHealth,
} = {}) {
  async function registerStorageLocation({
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

  async function recordViolationUnified({
    actorId = null,
    displayTokenId = null,
    studentId,
    cameraId,
    reason,
    evidence = {},
  }) {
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

    const evidenceDoc = {
      violation_id: violation.id,
      student_id: student.id,
      register_number: student.register_number,
      camera_id: camera?.id || cameraId,
      penalty_points: penaltyPoints,
      reason: cleanReason,
      evidence,
      recorded_by: actorId,
      display_token_id: displayTokenId,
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

  async function redeemPerkUnified({ studentId, perkId }) {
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

    const originalPoints = Number(student.monthly_reward_points);
    if (originalPoints < perk.points_cost) {
      const err = new Error(`Insufficient points. Required: ${perk.points_cost}, Available: ${originalPoints}`);
      err.statusCode = 400;
      throw err;
    }

    const newBalance = originalPoints - perk.points_cost;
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
      await supabaseAdmin
        .from('students')
        .update({ monthly_reward_points: originalPoints })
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

    return { redemption, newBalance, notification };
  }

  async function submitViolationAppeal({ studentId, violationId, reason }) {
    const { data: violation, error: violErr } = await supabaseAdmin
      .from('violations')
      .select('id, student_id, penalty_points, camera_name')
      .eq('id', violationId)
      .maybeSingle();

    if (violErr || !violation) {
      const err = new Error('Violation record not found');
      err.statusCode = 404;
      throw err;
    }

    if (violation.student_id !== studentId) {
      const err = new Error('Cannot appeal a violation that does not belong to your account');
      err.statusCode = 403;
      throw err;
    }

    const { data: existing } = await supabaseAdmin
      .from('violation_appeals')
      .select('id')
      .eq('violation_id', violationId)
      .maybeSingle();

    if (existing) {
      const err = new Error('An appeal has already been submitted for this violation');
      err.statusCode = 409;
      throw err;
    }

    const { data: appeal, error: insErr } = await supabaseAdmin
      .from('violation_appeals')
      .insert({
        violation_id: violationId,
        student_id: studentId,
        reason: reason.trim(),
        status: 'pending',
      })
      .select()
      .single();

    if (insErr) throw new Error(`Failed to submit appeal: ${insErr.message}`);
    return appeal;
  }

  async function resolveViolationAppeal({ appealId, decision, reviewNote = '', reviewerId }) {
    const { data: appeal, error: appErr } = await supabaseAdmin
      .from('violation_appeals')
      .select('*')
      .eq('id', appealId)
      .maybeSingle();

    if (appErr || !appeal) {
      const err = new Error('Appeal not found');
      err.statusCode = 404;
      throw err;
    }

    if (appeal.status !== 'pending') {
      const err = new Error(`Appeal is already ${appeal.status}`);
      err.statusCode = 409;
      throw err;
    }

    const resolvedAt = new Date().toISOString();
    const { data: updatedAppeal, error: updAppErr } = await supabaseAdmin
      .from('violation_appeals')
      .update({
        status: decision,
        reviewed_by: reviewerId,
        review_note: reviewNote || null,
        reviewed_at: resolvedAt,
      })
      .eq('id', appealId)
      .eq('status', 'pending')
      .select()
      .maybeSingle();

    if (updAppErr || !updatedAppeal) {
      const err = new Error('Appeal resolution conflicted with another update');
      err.statusCode = 409;
      throw err;
    }

    let refundedPoints = 0;
    if (decision === 'approved') {
      const { data: violation } = await supabaseAdmin
        .from('violations')
        .select('penalty_points')
        .eq('id', appeal.violation_id)
        .maybeSingle();

      const { data: student } = await supabaseAdmin
        .from('students')
        .select('id, queue_score, weekly_deduction')
        .eq('id', appeal.student_id)
        .maybeSingle();

      if (violation && student) {
        refundedPoints = Number(violation.penalty_points || 15);
        const restoredScore = Math.min(100, Number(student.queue_score ?? 80) + refundedPoints);
        const reducedDeduction = Math.max(0, Number(student.weekly_deduction ?? 0) - refundedPoints);
        await supabaseAdmin
          .from('students')
          .update({
            queue_score: restoredScore,
            weekly_deduction: reducedDeduction,
            current_queue_status: restoredScore >= 90 ? 'Proper Queue' : 'Cleared Appeal',
          })
          .eq('id', student.id);
      }
    }

    const notifTitle = decision === 'approved' ? 'Violation Appeal Approved' : 'Violation Appeal Rejected';
    const notifMsg =
      decision === 'approved'
        ? `Your appeal was approved. +${refundedPoints} queue score points have been restored.${reviewNote ? ` Note: ${reviewNote}` : ''}`
        : `Your appeal was reviewed and rejected.${reviewNote ? ` Reason: ${reviewNote}` : ''}`;

    await supabaseAdmin.from('notifications').insert({
      student_id: appeal.student_id,
      type: decision === 'approved' ? 'reward' : 'info',
      title: notifTitle,
      message: notifMsg,
      metadata: { appeal_id: appeal.id, decision, refunded_points: refundedPoints },
    });

    const auditDoc = {
      appeal_id: appeal.id,
      violation_id: appeal.violation_id,
      student_id: appeal.student_id,
      decision,
      refunded_points: refundedPoints,
      review_note: reviewNote || null,
      reviewed_by: reviewerId,
      recorded_at: new Date(),
    };

    const mongoRes = await withMongoRecovery((db) =>
      db.collection('appeal_audit_logs').insertOne(auditDoc)
    );

    await registerStorageLocation({
      entityType: 'violation_appeal',
      entityId: appeal.id,
      primaryStore: mongoRes.ok ? 'both' : 'supabase',
      supabaseTable: 'violation_appeals',
      mongoCollection: mongoRes.ok ? 'appeal_audit_logs' : null,
      mongoDocId: mongoRes.ok ? mongoRes.data.insertedId : null,
      payload: { updatedAppeal, auditDoc },
    });

    return { appeal: updatedAppeal, refundedPoints };
  }

  async function distributeMonthlyRewards({ cycleMonth, actorId }) {
    const { data: existingCycle } = await supabaseAdmin
      .from('reward_cycles')
      .select('id')
      .eq('cycle_month', cycleMonth)
      .maybeSingle();

    if (existingCycle) {
      const err = new Error(`Monthly rewards for ${cycleMonth} have already been distributed`);
      err.statusCode = 409;
      throw err;
    }

    const { data: settings } = await supabaseAdmin.from('app_settings').select('*').eq('id', 1).maybeSingle();
    const rewardAmount = Number(settings?.max_monthly_reward ?? 50);
    const minScore = Number(settings?.min_score_for_reward ?? 90);

    const { data: eligibleStudents, error: stuErr } = await supabaseAdmin
      .from('students')
      .select('id, name, monthly_reward_points, queue_score')
      .gte('queue_score', minScore);

    if (stuErr) throw new Error(stuErr.message);

    let awardedCount = 0;
    const mongoLogs = [];
    for (const stu of eligibleStudents || []) {
      const newPoints = Number(stu.monthly_reward_points || 0) + rewardAmount;
      await supabaseAdmin
        .from('students')
        .update({ monthly_reward_points: newPoints })
        .eq('id', stu.id);

      await supabaseAdmin.from('notifications').insert({
        student_id: stu.id,
        type: 'reward',
        title: `Monthly Discipline Reward (${cycleMonth})`,
        message: `Congratulations! You earned +${rewardAmount} reward points for maintaining a Queue Score >= ${minScore}.`,
        metadata: { cycle_month: cycleMonth, points_awarded: rewardAmount },
      });

      mongoLogs.push({
        student_id: stu.id,
        channel: 'monthly_reward_cycle',
        cycle_month: cycleMonth,
        points_awarded: rewardAmount,
        sent_at: new Date(),
      });
      awardedCount += 1;
    }

    if (mongoLogs.length > 0) {
      await withMongoRecovery((db) => db.collection('notification_logs').insertMany(mongoLogs));
    }

    const { data: cycle, error: cycErr } = await supabaseAdmin
      .from('reward_cycles')
      .insert({
        cycle_month: cycleMonth,
        awarded_count: awardedCount,
        points_per_student: rewardAmount,
        min_score_threshold: minScore,
        executed_by: actorId,
      })
      .select()
      .single();

    if (cycErr) throw new Error(cycErr.message);
    return cycle;
  }

  async function createDisplayToken({ label, cameraId, expiresInHours = 24, createdBy }) {
    const rawToken = `qsd_${crypto.randomBytes(24).toString('base64url')}`;
    const tokenHash = hashDisplayToken(rawToken);
    const expiresAt = new Date(Date.now() + expiresInHours * 3600 * 1000).toISOString();

    const { data, error } = await supabaseAdmin
      .from('display_tokens')
      .insert({
        label,
        camera_id: cameraId,
        token_hash: tokenHash,
        created_by: createdBy,
        expires_at: expiresAt,
      })
      .select('id, label, camera_id, expires_at, created_at')
      .single();

    if (error) throw new Error(`Could not create display token: ${error.message}`);
    return { tokenRecord: data, rawToken };
  }

  async function recordTelemetryUnified({ cameraId, queueStatus, peopleCount, faces, actorId = null, displayTokenId = null }) {
    const doc = {
      camera_id: cameraId,
      queue_status: queueStatus,
      people_count: peopleCount,
      faces: faces || [],
      recorded_by: actorId,
      display_token_id: displayTokenId,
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

  async function listTelemetryEvents({ cameraId, limit = 30 } = {}) {
    const res = await withMongoRecovery((db) => {
      const filter = cameraId ? { camera_id: cameraId } : {};
      return db.collection('telemetry_events').find(filter).sort({ recorded_at: -1 }).limit(limit).toArray();
    });
    return res.ok ? res.data : [];
  }

  async function listHealthHistory({ limit = 20 } = {}) {
    const res = await withMongoRecovery((db) =>
      db.collection('system_health_logs').find().sort({ checked_at: -1 }).limit(limit).toArray()
    );
    return res.ok ? res.data : [];
  }

  async function getUnifiedRecord(entityType, entityId) {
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

  async function saveMediaUnified({ ownerId, ownerType = 'student', dataUrl }) {
    if (!dataUrl || typeof dataUrl !== 'string') return null;
    if (!dataUrl.startsWith('data:image/')) {
      return dataUrl; // External HTTPS URL or already an /api/media/ path
    }

    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      const err = new Error('Invalid base64 image format');
      err.statusCode = 400;
      throw err;
    }

    const mimeType = match[1];
    const base64Data = match[2];
    const rawBytes = Buffer.byteLength(base64Data, 'base64');
    if (rawBytes > 262144) {
      const err = new Error('Image exceeds 256 KB compressed limit');
      err.statusCode = 413;
      throw err;
    }

    const checksum = crypto.createHash('sha256').update(base64Data).digest('hex');
    const doc = {
      owner_id: String(ownerId),
      owner_type: ownerType,
      mime_type: mimeType,
      data_base64: base64Data,
      size_bytes: rawBytes,
      checksum,
      updated_at: new Date(),
    };

    const mongoRes = await withMongoRecovery((db) =>
      db.collection('student_media').updateOne(
        { owner_id: String(ownerId) },
        { $set: doc },
        { upsert: true }
      )
    );

    if (!mongoRes.ok) {
      throw new Error(`Failed to store media in MongoDB Atlas: ${mongoRes.error}`);
    }

    await registerStorageLocation({
      entityType: 'media',
      entityId: String(ownerId),
      primaryStore: 'mongodb',
      supabaseTable: null,
      mongoCollection: 'student_media',
      mongoDocId: String(ownerId),
      payload: { owner_id: ownerId, size_bytes: rawBytes, checksum },
    });

    return `/api/media/${encodeURIComponent(String(ownerId))}`;
  }

  async function getMediaByOwnerId(ownerId) {
    const res = await withMongoRecovery((db) =>
      db.collection('student_media').findOne({ owner_id: String(ownerId) })
    );
    return res.ok ? res.data : null;
  }

  async function collectDbHealth({ persistSnapshot = true } = {}) {
    const [supabase, mongodb] = await Promise.all([
      getSupabaseHealthAndQuota(),
      getMongoHealthAndQuota(),
    ]);

    const egress = getEgressStats();
    const supabaseWithEgress = { ...supabase, egress };

    const warnings = [];
    if (supabase.quota && supabase.quota.utilizationPct >= 80) {
      warnings.push(`Supabase DB size at ${supabase.quota.utilizationPct}% of 500 MB`);
    }
    if (egress.utilizationPct >= 75) {
      warnings.push(`Supabase estimated monthly egress at ${egress.utilizationPct}% of 5.5 GB`);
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
      quotaNote: 'Supabase (500 MB DB, 5.5 GB egress) and MongoDB Atlas M0 (512 MB) quotas are tracked independently.',
      warnings,
      supabase: supabaseWithEgress,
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

  async function exportUnifiedBackup(actorId) {
    const [depts, cameras, profiles, students, violations, settings, perks, redemptions, notifications, appeals, cycles, registry] =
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
        supabaseAdmin.from('violation_appeals').select('*').limit(1000),
        supabaseAdmin.from('reward_cycles').select('*').limit(200),
        supabaseAdmin.from('storage_registry').select('*').limit(1000),
      ]);

    const mongoDocs = await withMongoRecovery(async (db) => {
      const [evidence, telemetry, notifLogs, appealLogs, healthLogs] = await Promise.all([
        db.collection('violation_evidence').find().sort({ recorded_at: -1 }).limit(500).toArray(),
        db.collection('telemetry_events').find().sort({ recorded_at: -1 }).limit(500).toArray(),
        db.collection('notification_logs').find().sort({ sent_at: -1 }).limit(500).toArray(),
        db.collection('appeal_audit_logs').find().sort({ recorded_at: -1 }).limit(500).toArray(),
        db.collection('system_health_logs').find().sort({ checked_at: -1 }).limit(100).toArray(),
      ]);
      return {
        violation_evidence: evidence,
        telemetry_events: telemetry,
        notification_logs: notifLogs,
        appeal_audit_logs: appealLogs,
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
        violation_appeals: appeals.data || [],
        reward_cycles: cycles.data || [],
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

  return {
    registerStorageLocation,
    recordViolationUnified,
    redeemPerkUnified,
    submitViolationAppeal,
    resolveViolationAppeal,
    distributeMonthlyRewards,
    createDisplayToken,
    recordTelemetryUnified,
    listTelemetryEvents,
    listHealthHistory,
    getUnifiedRecord,
    saveMediaUnified,
    getMediaByOwnerId,
    collectDbHealth,
    exportUnifiedBackup,
  };
}

const defaultRouter = createUnifiedRouter();
export const {
  registerStorageLocation,
  recordViolationUnified,
  redeemPerkUnified,
  submitViolationAppeal,
  resolveViolationAppeal,
  distributeMonthlyRewards,
  createDisplayToken,
  recordTelemetryUnified,
  listTelemetryEvents,
  listHealthHistory,
  getUnifiedRecord,
  saveMediaUnified,
  getMediaByOwnerId,
  collectDbHealth,
  exportUnifiedBackup,
} = defaultRouter;
