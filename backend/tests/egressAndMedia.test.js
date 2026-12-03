import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'https://lkotkpgwgzmodtikdhxd.supabase.co';
process.env.SUPABASE_ANON_KEY = 'sb_publishable_test_key_placeholder_12345';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_service_role_test_key_placeholder_12345';

const { createApp } = await import('../src/app.js');
const {
  signMediaUrl,
  verifyMediaSignature,
  getCachedResponse,
  setCachedResponse,
  invalidateCache,
  trackSupabaseEgress,
  getEgressStats,
} = await import('../src/services/egressGuard.js');
const { createUnifiedRouter } = await import('../src/services/unifiedRouter.js');

describe('Egress Guard, Signed Media Offload, and Response Cache', () => {
  let server;
  let baseUrl;
  const mediaStore = new Map();

  before(async () => {
    const samplePngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    mediaStore.set('stu-media-1', {
      owner_id: 'stu-media-1',
      mime_type: 'image/png',
      data_base64: samplePngBase64,
      checksum: 'abc123',
    });

    const app = createApp({
      verifySession: async (token) => {
        if (token === 'valid-jwt') return { user: { id: 'u1' }, profile: { id: 'u1', role: 'student' }, error: null };
        return { user: null, profile: null, error: 'Invalid' };
      },
      routerService: {
        async getMediaByOwnerId(ownerId) {
          return mediaStore.get(ownerId) || null;
        },
        async collectDbHealth() {
          return { overallStatus: 'healthy' };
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

  it('rejects unsigned/unauthenticated media requests with 401 and serves valid signed URLs with ETag caching', async () => {
    const unauth = await fetch(`${baseUrl}/api/media/stu-media-1`);
    assert.equal(unauth.status, 401);

    const signed = signMediaUrl('/api/media/stu-media-1', 300);
    assert.match(signed, /\?exp=\d+&sig=[a-f0-9]+$/);

    const okRes = await fetch(`${baseUrl}${signed}`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'image/png');
    assert.equal(okRes.headers.get('etag'), '"abc123"');

    // ETag conditional request returns 304 Not Modified (0 bytes transferred)
    const notMod = await fetch(`${baseUrl}${signed}`, {
      headers: { 'If-None-Match': '"abc123"' },
    });
    assert.equal(notMod.status, 304);

    // Tampered signature rejected
    const tampered = `${signed.slice(0, -4)}0000`;
    const badRes = await fetch(`${baseUrl}${tampered}`);
    assert.equal(badRes.status, 401);
  });

  it('rejects expired media signatures', () => {
    const expired = signMediaUrl('/api/media/stu-media-1', -60);
    const url = new URL(`http://localhost${expired}`);
    assert.equal(
      verifyMediaSignature('stu-media-1', url.searchParams.get('exp'), url.searchParams.get('sig')),
      false
    );
  });

  it('offloads data:image base64 uploads to MongoDB student_media and returns lightweight /api/media path', async () => {
    const docs = [];
    const registry = [];
    const router = createUnifiedRouter({
      supabaseAdmin: {
        from() {
          return {
            async upsert(row) {
              registry.push(row);
              return { error: null };
            },
          };
        },
      },
      withMongoRecovery: async (fn) => {
        const fakeDb = {
          collection() {
            return {
              async updateOne(_filter, update) {
                docs.push(update.$set);
                return { acknowledged: true };
              },
            };
          },
        };
        return { ok: true, data: await fn(fakeDb), error: null };
      },
    });

    const dataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
    const ref = await router.saveMediaUnified({ ownerId: 'stu-99', ownerType: 'student', dataUrl });
    assert.equal(ref, '/api/media/stu-99');
    assert.equal(docs.length, 1);
    assert.equal(docs[0].owner_id, 'stu-99');
    assert.equal(registry[0].primary_store, 'mongodb');
    assert.equal(registry[0].mongo_collection, 'student_media');

    // Oversized >256KB payload rejected with 413
    const huge = `data:image/jpeg;base64,${'A'.repeat(400000)}`;
    await assert.rejects(
      () => router.saveMediaUnified({ ownerId: 'stu-99', dataUrl: huge }),
      (err) => err.statusCode === 413
    );
  });

  it('caches responses with prefix invalidation and tracks Supabase egress bytes', () => {
    invalidateCache();
    setCachedResponse('admin:overview', { ok: true }, 5000);
    assert.deepEqual(getCachedResponse('admin:overview'), { ok: true });
    invalidateCache('admin:');
    assert.equal(getCachedResponse('admin:overview'), null);

    const beforeBytes = getEgressStats().estimatedBytes;
    trackSupabaseEgress({ sample: '123456' });
    const afterStats = getEgressStats();
    assert.ok(afterStats.estimatedBytes > beforeBytes);
    assert.equal(afterStats.limitMb, 5632);
  });
});
