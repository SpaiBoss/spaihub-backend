import dgram from 'node:dgram';
import logger from '../utils/logger.js';
import { processRadiusPacket } from './processPacket.js';

/**
 * UDP RADIUS server. Run on a host that exposes UDP (not Render's web service).
 *
 * Env:
 *   RADIUS_AUTH_PORT   default 1812
 *   RADIUS_ACCT_PORT   default 1813 (if same as auth, one socket; else two)
 *   RADIUS_BIND        default 0.0.0.0
 */

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = Number(process.env.RADIUS_RATE_MAX || 120);

export function createRadiusServer({
  authPort = Number(process.env.RADIUS_AUTH_PORT || 1812),
  acctPort = Number(process.env.RADIUS_ACCT_PORT || 1813),
  bind = process.env.RADIUS_BIND || '0.0.0.0',
  processPacket = processRadiusPacket,
} = {}) {
  const sockets = [];
  const hits = new Map(); // key → { count, resetAt }

  function allow(key) {
    const now = Date.now();
    let row = hits.get(key);
    if (!row || now > row.resetAt) {
      row = { count: 0, resetAt: now + RATE_WINDOW_MS };
      hits.set(key, row);
    }
    row.count += 1;
    return row.count <= RATE_MAX;
  }

  async function onMessage(msg, rinfo, socket) {
    const key = `${rinfo.address}:${rinfo.port}`;
    if (!allow(key)) {
      logger.warn({ address: rinfo.address }, 'radius: rate limited');
      return;
    }
    try {
      const response = await processPacket(msg, { sourceIp: rinfo.address });
      if (response) socket.send(response, rinfo.port, rinfo.address);
    } catch (err) {
      logger.error({ err: err.message }, 'radius: unhandled packet error');
    }
  }

  function listen(port) {
    const socket = dgram.createSocket('udp4');
    socket.on('message', (msg, rinfo) => onMessage(msg, rinfo, socket));
    socket.on('error', (err) => logger.error({ err: err.message }, 'radius: socket error'));
    return new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(port, bind, () => {
        socket.removeListener('error', reject);
        logger.info({ port, bind }, 'radius: listening');
        resolve(socket);
      });
    });
  }

  return {
    async start() {
      if (authPort === acctPort) {
        sockets.push(await listen(authPort));
      } else {
        sockets.push(await listen(authPort));
        sockets.push(await listen(acctPort));
      }
      return this;
    },
    async stop() {
      await Promise.all(sockets.map((s) => new Promise((resolve) => s.close(resolve))));
      sockets.length = 0;
    },
  };
}
