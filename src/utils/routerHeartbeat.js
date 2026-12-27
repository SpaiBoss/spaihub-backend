/** Parse optional heartbeat POST body from MikroTik (text/plain key=value pairs or JSON). */
export function parseRouterHeartbeatBody(body) {
  if (body == null) return null;
  let raw = '';
  if (typeof body === 'string') {
    raw = body.trim();
  } else if (Buffer.isBuffer(body)) {
    raw = body.toString('utf8').trim();
  } else if (typeof body === 'object' && !Array.isArray(body)) {
    return normalizeHealthSnapshot(body);
  }
  if (!raw) return null;

  if (raw.startsWith('{')) {
    try {
      return normalizeHealthSnapshot(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  const parsed = {};
  for (const part of raw.split(/[,;]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key) parsed[key] = value;
  }
  return normalizeHealthSnapshot(parsed);
}

export function normalizeHealthSnapshot(data) {
  if (!data || typeof data !== 'object') return null;

  const cpu = Number(data.cpu ?? data.cpuLoad);
  const memPct = Number(data.memPct ?? data.freeMemPct);
  const wanRx = Number(data.wanRx ?? data.rx);
  const wanTx = Number(data.wanTx ?? data.tx);

  const snapshot = {
    cpuLoad: Number.isFinite(cpu) ? Math.min(100, Math.max(0, Math.round(cpu))) : null,
    freeMemPct: Number.isFinite(memPct)
      ? Math.min(100, Math.max(0, Math.round(memPct)))
      : null,
    uptime: data.uptime != null ? String(data.uptime) : null,
    wanRxBytes: Number.isFinite(wanRx) && wanRx >= 0 ? Math.floor(wanRx) : null,
    wanTxBytes: Number.isFinite(wanTx) && wanTx >= 0 ? Math.floor(wanTx) : null,
  };

  const hasValue = Object.values(snapshot).some((v) => v != null);
  return hasValue ? snapshot : null;
}