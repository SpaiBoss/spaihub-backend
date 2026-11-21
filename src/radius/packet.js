import radius from 'radius';
import crypto from 'node:crypto';

/**
 * Low-level RADIUS packet helpers. Secrets are never logged.
 *
 * Access-Request: Message-Authenticator required (Omada / our policy).
 * Accounting-Request: Request-Authenticator verified with MA zeroed (library quirk); MA checked if present.
 */

export function decodeWithoutSecret(buffer) {
  return radius.decode_without_secret({ packet: buffer });
}

export function decodeWithSecret(buffer, secret) {
  return radius.decode({ packet: buffer, secret });
}

function zeroMessageAuthenticatorInPacket(packet) {
  let offset = 20;
  const len = packet.readUInt16BE(2);
  while (offset < len) {
    const type = packet[offset];
    const attrLen = packet[offset + 1];
    if (!attrLen || attrLen < 2) break;
    if (type === 80) {
      packet.fill(0, offset + 2, offset + attrLen);
      break;
    }
    offset += attrLen;
  }
}

/**
 * Decode Accounting-Request. Avoids the node-radius bug where decode() fails when both the
 * accounting Request-Authenticator and Message-Authenticator are present.
 */
export function decodeAccountingRequest(buffer, secret) {
  const buf = Buffer.from(buffer);
  const preview = radius.decode_without_secret({ packet: buf });
  if (preview.code !== 'Accounting-Request') {
    throw new Error(`expected Accounting-Request, got ${preview.code}`);
  }

  const gotAuth = Buffer.alloc(16);
  buf.copy(gotAuth, 0, 4, 20);

  const checkPacket = Buffer.from(buf);
  checkPacket.fill(0, 4, 20);
  zeroMessageAuthenticatorInPacket(checkPacket);

  const sum = crypto.createHash('md5')
    .update(checkPacket.slice(0, preview.length))
    .update(secret)
    .digest();

  if (!sum.equals(gotAuth)) {
    if (!preview.attributes['Message-Authenticator']) {
      return radius.decode({ packet: buf, secret });
    }
    throw new Error('accounting authenticator mismatch');
  }

  if (preview.attributes['Message-Authenticator']) {
    const forMa = Buffer.from(buf);
    zeroMessageAuthenticatorInPacket(forMa);
    const expectedMa = radius.calculate_message_authenticator(forMa.slice(0, preview.length), secret);
    if (!Buffer.from(preview.attributes['Message-Authenticator']).equals(expectedMa)) {
      throw new Error('accounting Message-Authenticator mismatch');
    }
  }

  return preview;
}

export function verifyRequestMessageAuthenticator(rawPacket, secret) {
  try {
    const preview = radius.decode_without_secret({ packet: Buffer.from(rawPacket) });
    if (!preview.attributes?.['Message-Authenticator']) return false;
    radius.decode({ packet: Buffer.from(rawPacket), secret });
    return true;
  } catch {
    return false;
  }
}

export function encodeAccessRequest({ secret, identifier = 1, attributes }) {
  return radius.encode({
    code: 'Access-Request',
    secret,
    identifier,
    attributes,
    add_message_authenticator: true,
  });
}

export function encodeAccountingRequest({ secret, identifier = 1, attributes }) {
  return radius.encode({
    code: 'Accounting-Request',
    secret,
    identifier,
    attributes,
    add_message_authenticator: true,
  });
}

export function encodeResponse({ packet, code, secret, attributes = {} }) {
  const attrs = { ...attributes };
  delete attrs['Message-Authenticator'];
  return radius.encode_response({
    packet,
    code,
    secret,
    attributes: attrs,
  });
}

export function flattenAttributes(attrs = {}) {
  const out = {};
  for (const [key, value] of Object.entries(attrs)) {
    out[key] = Array.isArray(value) ? value[0] : value;
  }
  return out;
}

export function nasKeysFromAttributes(attrs) {
  return {
    nasIdentifier: attrs['NAS-Identifier'] != null ? String(attrs['NAS-Identifier']) : null,
    nasIp: attrs['NAS-IP-Address'] != null ? String(attrs['NAS-IP-Address']) : null,
  };
}

export function hmacMd5(secret, data) {
  return crypto.createHmac('md5', secret).update(data).digest();
}

export { radius };
