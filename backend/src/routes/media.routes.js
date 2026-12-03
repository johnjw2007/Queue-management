import { Router } from 'express';
import { verifyMediaSignature } from '../services/egressGuard.js';
import { verifySupabaseSession } from '../db/supabase.js';
import * as defaultRouterService from '../services/unifiedRouter.js';

export function createMediaRoutes({
  verifySession = verifySupabaseSession,
  routerService = defaultRouterService,
} = {}) {
  const router = Router();

  /**
   * Serve student/admin media stored in MongoDB Atlas `student_media`
   * (0 bytes Supabase egress!). Requires EITHER a valid HMAC signature OR Bearer JWT.
   */
  router.get('/:ownerId', async (req, res, next) => {
    try {
      const ownerId = req.params.ownerId;
      const hasValidSig = verifyMediaSignature(ownerId, req.query.exp, req.query.sig);

      if (!hasValidSig) {
        const authHeader = req.headers.authorization || '';
        if (!authHeader.startsWith('Bearer ')) {
          return res.status(401).json({ error: 'Media authorization required' });
        }
        const { user, error } = await verifySession(authHeader.slice(7).trim());
        if (error || !user) {
          return res.status(401).json({ error: 'Invalid media session' });
        }
      }

      const media = await routerService.getMediaByOwnerId(ownerId);
      if (!media || !media.data_base64) {
        return res.status(404).json({ error: 'Media not found' });
      }

      const etag = `"${media.checksum || ownerId}"`;
      if (req.headers['if-none-match'] === etag) {
        return res.status(304).end();
      }

      const buffer = Buffer.from(media.data_base64, 'base64');
      res.setHeader('Content-Type', media.mime_type || 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('ETag', etag);
      return res.send(buffer);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

export default createMediaRoutes();
