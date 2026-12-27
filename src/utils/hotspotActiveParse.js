/**
 * Parse hotspot-active POST body.
 * Legacy: `user,mac;` per entry.
 * v2: `user,mac,bytesIn,bytesOut,uptimeSec;`
 */
export function parseHotspotActiveBody(body) {
  let raw = '';
  if (typeof body === 'string') {
    raw = body;
  } else if (Buffer.isBuffer(body)) {
    raw = body.toString('utf8');
  } else if (body && typeof body === 'object') {
    raw = Object.keys(body).join(';');
  }

  const entries = [];
  for (const part of String(raw).split(/[;\n\r]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const fields = trimmed.split(',').map((s) => s.trim());
    if (fields.length < 2) continue;
    const username = fields[0];
    const mac = fields[1] || null;
    if (!username) continue;
    const entry = { username, mac: mac || null };
    if (fields.length >= 4) {
      entry.bytesIn = parseNonNegInt(fields[2]);
      entry.bytesOut = parseNonNegInt(fields[3]);
      entry.uptimeSec = fields[4] != null ? parseNonNegInt(fields[4]) : null;
    }
    entries.push(entry);
  }
  return entries;
}

function parseNonNegInt(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}