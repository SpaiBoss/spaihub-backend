import dgram from 'node:dgram';
import radius from 'radius';
import { decryptNodeSecret } from '../services/nodeSecrets.js';
import logger from '../utils/logger.js';

const DEFAULT_COA_PORT = Number(process.env.RADIUS_COA_PORT || 3799);
const COA_TIMEOUT_MS = Number(process.env.RADIUS_COA_TIMEOUT_MS || 2500);

/**
 * Send RFC 5176 Disconnect-Request. Never logs secrets.
 *
 * @param {{ router: object, username: string, routerSessionId?: string|null, mac?: string|null }} params
 * @returns {Promise<{ ok: boolean, ack?: boolean, reason?: string }>}
 */
export async function sendDisconnect({ router, username, routerSessionId, mac }) {
  if (!router?.radiusSecretRef) {
    return { ok: false, reason: 'no_radius_secret' };
  }

  const host = (router.wireguardTunnelIp || router.radiusClientIp || '').trim();
  if (!host) {
    return { ok: false, reason: 'no_coa_host' };
  }

  let secret;
  try {
    secret = decryptNodeSecret(router.radiusSecretRef);
  } catch {
    return { ok: false, reason: 'secret_decrypt_failed' };
  }

  const attributes = [
    ['User-Name', String(username)],
    ['NAS-Identifier', router.id],
  ];
  if (routerSessionId) {
    attributes.push(['Acct-Session-Id', String(routerSessionId)]);
  }
  if (mac) {
    attributes.push(['Calling-Station-Id', formatCallingStation(mac)]);
  }

  let packet;
  try {
    packet = radius.encode({
      code: 'Disconnect-Request',
      identifier: Math.floor(Math.random() * 256),
      secret,
      attributes,
      add_message_authenticator: true,
    });
  } catch (err) {
    logger.warn({ err: err.message, routerId: router.id }, 'radius: coa encode failed');
    return { ok: false, reason: 'encode_failed' };
  }

  const port = DEFAULT_COA_PORT;
  try {
    const response = await udpExchange(host, port, packet, COA_TIMEOUT_MS);
    if (!response) {
      return { ok: true, ack: false, reason: 'timeout' };
    }
    const preview = radius.decode_without_secret({ packet: response });
    const ack = preview.code === 'Disconnect-ACK';
    return { ok: true, ack, reason: ack ? undefined : preview.code };
  } catch (err) {
    logger.warn({ err: err.message, routerId: router.id }, 'radius: coa send failed');
    return { ok: false, reason: 'send_failed' };
  }
}

function formatCallingStation(mac) {
  const clean = String(mac || '').replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  if (clean.length !== 12) return String(mac);
  return clean.match(/.{2}/g).join('-');
}

function udpExchange(host, port, packet, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    let done = false;

    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.close();
      resolve(value);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    socket.on('error', (err) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        socket.close();
        reject(err);
      }
    });

    socket.on('message', (msg) => finish(msg));

    socket.send(packet, port, host, (err) => {
      if (err) reject(err);
    });
  });
}