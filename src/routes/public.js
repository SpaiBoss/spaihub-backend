import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { getPublicConfig } from '../controllers/publicConfigController.js';
import {
  downloadPublicOwnerApp,
  getPublicOwnerApp,
} from '../controllers/ownerAppReleaseController.js';

const router = Router();

const ownerAppDownloadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many download attempts. Try again later.' },
});

router.get('/config', getPublicConfig);
router.get('/owner-app', getPublicOwnerApp);
router.get('/owner-app/download', ownerAppDownloadLimiter, downloadPublicOwnerApp);

export default router;
