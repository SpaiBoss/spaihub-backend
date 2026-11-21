import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { omadaBrowserAuth } from '../controllers/omadaPortalController.js';

const router = Router();

const browserAuthLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

// Omada external portal browserauth (and a stable alias).
router.get('/radius/browserauth', browserAuthLimiter, omadaBrowserAuth);
router.post('/radius/browserauth', browserAuthLimiter, omadaBrowserAuth);
router.get('/omada/browserauth', browserAuthLimiter, omadaBrowserAuth);
router.post('/omada/browserauth', browserAuthLimiter, omadaBrowserAuth);

export default router;
