import crypto from 'node:crypto';
import { env } from '../config/env.js';

export const SUPABASE_FREE_EGRESS_LIMIT_BYTES = 5905580032; // 5.5 GiB

const responseCache = new Map();
let currentMonthKey = new Date().toISOString().slice(0, 7);
let estimatedSupabaseEgressBytes = 0;
let cacheHits = 0;
let cacheMisses = 0;

function resetIfNewMonth() {
  const nowMonth = new Date().toISOString().slice(0, 7);
  if (nowMonth !== currentMonthKey) {
    currentMonthKey = nowMonth;
    estimatedSupabaseEgressBytes = 0;
    cacheHits = 0;
    cacheMisses = 0;
  }
}

export function trackSupabaseEgress(payload) {
  resetIfNewMonth();
  if (!payload) return 0;
  const bytes = Buffer.byteLength(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  estimatedSupabaseEgressBytes += bytes;
  return bytes;
}

export function getEgressStats() {
  resetIfNewMonth();
  return {
    month: currentMonthKey,
    estimatedBytes: estimatedSupabaseEgressBytes,
    limitBytes: SUPABASE_FREE_EGRESS_LIMIT_BYTES,
    estimatedMb: Number((estimatedSupabaseEgressBytes / (1024 * 1024)).toFixed(3)),
    limitMb: 5632,
    utilizationPct: Number(((estimatedSupabaseEgressBytes / SUPABASE_FREE_EGRESS_LIMIT_BYTES) * 100).toFixed(4)),
    cacheHits,
    cacheMisses,
  };
}

export function getCachedResponse(key) {
  const entry = responseCache.get(key);
  if (!entry) {
    cacheMisses += 1;
    return null;
  }
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    cacheMisses += 1;
    return null;
  }
  cacheHits += 1;
  return entry.value;
}

export function setCachedResponse(key, value, ttlMs = 5000) {
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

export function invalidateCache(prefix = '') {
  if (!prefix) {
    responseCache.clear();
    return;
  }
  for (const k of responseCache.keys()) {
    if (k.startsWith(prefix)) responseCache.delete(k);
  }
}

function getSigningSecret() {
  return process.env.MEDIA_SIGNING_SECRET || env.SUPABASE_SERVICE_ROLE_KEY;
}

/**
 * Create a short-lived HMAC-signed relative URL for /api/media/:ownerId.
 */
export function signMediaUrl(storedPath, ttlSeconds = 3600) {
  if (!storedPath || !storedPath.startsWith('/api/media/')) return storedPath;
  const cleanPart = storedPath.split('?')[0];
  const ownerId = cleanPart.slice('/api/media/'.length);
  if (!ownerId) return storedPath;

  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${ownerId}:${exp}`)
    .digest('hex');

  return `/api/media/${encodeURIComponent(ownerId)}?exp=${exp}&sig=${sig}`;
}

/**
 * Verify an HMAC-signed media URL in constant time.
 */
export function verifyMediaSignature(ownerId, expStr, sigHex) {
  if (!ownerId || !expStr || !sigHex) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const expectedHex = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`${ownerId}:${exp}`)
    .digest('hex');

  const sigBuf = Buffer.from(String(sigHex), 'hex');
  const expBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length !== expBuf.length || sigBuf.length === 0) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}
