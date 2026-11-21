import prisma from '../utils/prisma.js';
import { verifyAgentToken } from '../services/nodeSecrets.js';

/**
 * Authenticate the on-site openNDS (or future) agent.
 * Header: Authorization: Bearer <agent-token>  OR  X-Agent-Token: <agent-token>
 * Optional body/query routerId to disambiguate when testing; production looks up by token hash.
 */
export async function authenticateAgent(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const token = bearer || req.headers['x-agent-token'] || '';
    if (!token) {
      return res.status(401).json({ error: 'Agent token required' });
    }

    // We cannot reverse the hash, so look up candidates by adapter and verify.
    // Agent tokens are unique; store is the sha256 hash in agentTokenRef.
    const { hashAgentToken } = await import('../services/nodeSecrets.js');
    const hash = hashAgentToken(token);
    const router = await prisma.router.findFirst({
      where: { agentTokenRef: hash, isActive: true },
      include: { location: true },
    });

    if (!router || !verifyAgentToken(token, router.agentTokenRef)) {
      return res.status(401).json({ error: 'Invalid agent token' });
    }

    req.router = router;
    req.agentToken = token;
    next();
  } catch {
    return res.status(401).json({ error: 'Authentication failed' });
  }
}
