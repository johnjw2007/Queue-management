import { MongoClient } from 'mongodb';
import { env } from '../config/env.js';

const FREE_TIER_LIMIT_BYTES = 536870912; // 512 MB Atlas M0 Free Tier
const THIRTY_DAYS_SECONDS = 2592000;

let client = null;
let db = null;
let connectingPromise = null;
let lastError = null;
let reconnectAttempts = 0;
let indexesEnsured = false;

/**
 * Ensure TTL and query indexes exist so M0 512 MB free-tier storage stays bounded.
 */
async function ensureMongoIndexes(database) {
  if (indexesEnsured) return;
  try {
    await Promise.all([
      database.collection('telemetry_events').createIndex(
        { recorded_at: 1 },
        { expireAfterSeconds: THIRTY_DAYS_SECONDS, background: true, name: 'ttl_telemetry_30d' }
      ),
      database.collection('system_health_logs').createIndex(
        { checked_at: 1 },
        { expireAfterSeconds: THIRTY_DAYS_SECONDS, background: true, name: 'ttl_health_30d' }
      ),
      database.collection('appeal_audit_logs').createIndex(
        { appeal_id: 1, recorded_at: -1 },
        { background: true, name: 'idx_appeal_time' }
      ),
      database.collection('student_media').createIndex(
        { owner_id: 1 },
        { unique: true, background: true, name: 'idx_media_owner_unique' }
      ),
    ]);
    indexesEnsured = true;
  } catch (err) {
    console.warn('[MongoDB] Index initialization warning:', err.message);
  }
}

/**
 * Connect to MongoDB Atlas with retry & exponential backoff for free-tier resilience.
 */
export async function connectMongo(maxRetries = 3) {
  if (!env.MONGODB_URI) {
    lastError = 'MONGODB_URI is not configured';
    return null;
  }

  if (db) return db;
  if (connectingPromise) return connectingPromise;

  connectingPromise = (async () => {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        if (client) {
          await client.close().catch(() => {});
        }
        client = new MongoClient(env.MONGODB_URI, {
          maxPoolSize: 10, // Conservative for M0 100-connection limit
          minPoolSize: 1,
          serverSelectionTimeoutMS: 5000,
          socketTimeoutMS: 15000,
        });

        await client.connect();
        await client.db(env.MONGODB_DB_NAME).command({ ping: 1 });

        db = client.db(env.MONGODB_DB_NAME);
        lastError = null;
        reconnectAttempts = 0;
        await ensureMongoIndexes(db);
        return db;
      } catch (err) {
        lastError = err.message;
        reconnectAttempts = attempt;
        client = null;
        db = null;
        indexesEnsured = false;
        if (attempt < maxRetries) {
          const backoffMs = Math.min(4000, 500 * Math.pow(2, attempt - 1));
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    }
    return null;
  })();

  try {
    return await connectingPromise;
  } finally {
    connectingPromise = null;
  }
}

/**
 * Reset and reconnect MongoDB connection cleanly.
 */
export async function recoverMongoConnection() {
  if (client) {
    await client.close().catch(() => {});
  }
  client = null;
  db = null;
  indexesEnsured = false;
  return connectMongo(3);
}

/**
 * Execute a MongoDB operation with automatic one-shot connection recovery on transient failures.
 */
export async function withMongoRecovery(operation) {
  const database = await connectMongo();
  if (!database) {
    return { ok: false, data: null, error: lastError || 'MongoDB not connected' };
  }

  try {
    const result = await operation(database);
    return { ok: true, data: result, error: null };
  } catch (err) {
    lastError = err.message;
    const recoveredDb = await recoverMongoConnection();
    if (!recoveredDb) {
      return { ok: false, data: null, error: err.message };
    }
    try {
      const retryResult = await operation(recoveredDb);
      return { ok: true, data: retryResult, error: null };
    } catch (retryErr) {
      lastError = retryErr.message;
      return { ok: false, data: null, error: retryErr.message };
    }
  }
}

/**
 * Collect MongoDB Atlas health, latency, and M0 storage utilization (512 MB limit).
 */
export async function getMongoHealthAndQuota() {
  if (!env.MONGODB_URI) {
    return {
      status: 'unconfigured',
      latencyMs: null,
      error: 'MONGODB_URI not set in server environment',
      quota: null,
    };
  }

  const start = Date.now();
  const res = await withMongoRecovery(async (database) => {
    await database.command({ ping: 1 });
    const stats = await database.stats();
    const collections = await database.listCollections().toArray();
    return { stats, collectionNames: collections.map((c) => c.name) };
  });

  const latencyMs = Date.now() - start;
  if (!res.ok) {
    return {
      status: 'down',
      latencyMs,
      reconnectAttempts,
      error: res.error,
      quota: null,
    };
  }

  const { stats, collectionNames } = res.data;
  const usedBytes = Number(stats.storageSize || 0) + Number(stats.indexSize || 0);
  const dataSizeBytes = Number(stats.dataSize || 0);

  return {
    status: 'healthy',
    latencyMs,
    reconnectAttempts,
    quota: {
      usedBytes,
      dataSizeBytes,
      storageSizeBytes: Number(stats.storageSize || 0),
      indexSizeBytes: Number(stats.indexSize || 0),
      limitBytes: FREE_TIER_LIMIT_BYTES,
      usedMb: Number((usedBytes / (1024 * 1024)).toFixed(3)),
      limitMb: 512,
      utilizationPct: Number(((usedBytes / FREE_TIER_LIMIT_BYTES) * 100).toFixed(3)),
      collections: collectionNames,
      objects: Number(stats.objects || 0),
    },
  };
}

export async function closeMongo() {
  if (client) {
    await client.close().catch(() => {});
    client = null;
    db = null;
    indexesEnsured = false;
  }
}
