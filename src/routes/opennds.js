import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { openNdsFas, openNdsAuthComplete } from '../controllers/openNdsFasController.js';
import { authenticateAgent } from '../middleware/agentAuth.js';

const router = Router();

const fasLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

// FAS is hit by the captive browser — no agent token.
router.get('/fas', fasLimiter, openNdsFas);
router.post('/fas', fasLimiter, openNdsFas);

// Queue status is agent-only (avoids unauthenticated cross-tenant probing).
router.post('/auth-complete', authenticateAgent, openNdsAuthComplete);

export default router;
