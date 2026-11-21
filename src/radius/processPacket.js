import logger from '../utils/logger.js';
import { lookupNas } from './nasLookup.js';
import { handleAccessRequest } from './authHandler.js';
import { handleAccountingRequest } from './accountingHandler.js';
import {
  decodeWithoutSecret,
  decodeWithSecret,
  decodeAccountingRequest,
  encodeResponse,
  flattenAttributes,
  nasKeysFromAttributes,
} from './packet.js';
import { isRadiusClientIpAllowed } from './clientAllowlist.js';

/**
 * Process one inbound UDP RADIUS datagram.
 * @returns {Promise<Buffer|null>} response bytes, or null to drop silently
 */
export async function processRadiusPacket(rawPacket, { sourceIp = null } = {}) {
  const buf = Buffer.from(rawPacket);

  let preview;
  try {
    preview = decodeWithoutSecret(buf);
  } catch (err) {
    logger.warn({ err: err.message }, 'radius: undecodable packet');
    return null;
  }

  const flatPreview = flattenAttributes(preview.attributes || {});
  const keys = nasKeysFromAttributes(flatPreview);
  const nas = await lookupNas(keys);
  if (!nas) {
    logger.warn({ nasIdentifier: keys.nasIdentifier }, 'radius: unknown NAS');
    return null;
  }

  if (sourceIp && !(await isRadiusClientIpAllowed(nas.router.id, sourceIp))) {
    logger.warn({ routerId: nas.router.id, sourceIp }, 'radius: client ip not allowed');
    return null;
  }

  const code = preview.code;

  try {
    if (code === 'Access-Request') {
      if (!flatPreview['Message-Authenticator']) {
        logger.warn({ routerId: nas.router.id }, 'radius: Access-Request missing Message-Authenticator');
        return null;
      }
      let decoded;
      try {
        decoded = decodeWithSecret(buf, nas.secret);
      } catch (err) {
        logger.warn({ err: err.message, routerId: nas.router.id }, 'radius: invalid Access-Request');
        return null;
      }
      const result = await handleAccessRequest({
        router: nas.router,
        attributes: flattenAttributes(decoded.attributes || {}),
      });
      return encodeResponse({
        packet: decoded,
        code: result.code,
        secret: nas.secret,
        attributes: result.attributes,
      });
    }

    if (code === 'Accounting-Request') {
      let decoded;
      try {
        decoded = decodeAccountingRequest(buf, nas.secret);
      } catch (err) {
        logger.warn({ err: err.message, routerId: nas.router.id }, 'radius: invalid Accounting-Request');
        return null;
      }
      await handleAccountingRequest({
        router: nas.router,
        attributes: flattenAttributes(decoded.attributes || {}),
      });
      return encodeResponse({
        packet: decoded,
        code: 'Accounting-Response',
        secret: nas.secret,
        attributes: {},
      });
    }

    logger.warn({ code, routerId: nas.router.id }, 'radius: unsupported packet code');
    return null;
  } catch (err) {
    logger.error({ err: err.message, routerId: nas.router.id, code }, 'radius: handler error');
    return null;
  }
}
