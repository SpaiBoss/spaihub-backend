import { Router } from 'express';
import { authenticateAgent } from '../middleware/agentAuth.js';
import {
  getAgentCommands,
  ackAgentCommands,
  agentHeartbeat,
  reportAgentUsage,
} from '../controllers/agentController.js';

const router = Router();

router.use(authenticateAgent);

router.get('/commands', getAgentCommands);
router.post('/commands/ack', ackAgentCommands);
router.post('/heartbeat', agentHeartbeat);
router.post('/usage', reportAgentUsage);

export default router;
