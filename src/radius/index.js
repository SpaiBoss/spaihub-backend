/**
 * SpaiHub RADIUS process entry.
 *
 *   node src/radius/index.js
 *   npm run start:radius
 *
 * Requires DATABASE_URL / DIRECT_URL and NODE_SECRETS_ENCRYPTION_KEY (or TOTP_ENCRYPTION_KEY).
 * Must run on a UDP-capable host — not the Render web service.
 */
import 'dotenv/config';
import { createRadiusServer } from './server.js';
import logger from '../utils/logger.js';

const server = createRadiusServer();

server.start().catch((err) => {
  logger.error({ err: err.message }, 'radius: failed to start');
  process.exit(1);
});

async function shutdown(signal) {
  logger.info({ signal }, 'radius: shutting down');
  try {
    await server.stop();
  } finally {
    process.exit(0);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
