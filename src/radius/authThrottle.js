/**
 * Soft throttle for RADIUS Access-Request PIN attempts.
 * Keys by NAS router id + username so a leaked shared secret cannot spray PINs unbounded.
 */

const WINDOW_MS = 60_000;

const fails = new Map(); // key → { count, resetAt }

function maxFails() {
  const n = Number(process.env.RADIUS_AUTH_FAIL_MAX || 20);
  return Number.isFinite(n) && n > 0 ? n : 20;
}

function prune(now) {
  if (fails.size < 5000) return;
  for (const [key, row] of fails) {
    if (now > row.resetAt) fails.delete(key);
  }
}

/** @returns {boolean} true if another failed attempt is allowed */
export function allowAuthAttempt(routerId, username) {
  const key = `${routerId}:${String(username || '').toLowerCase()}`;
  const now = Date.now();
  prune(now);
  let row = fails.get(key);
  if (!row || now > row.resetAt) {
    row = { count: 0, resetAt: now + WINDOW_MS };
    fails.set(key, row);
  }
  return row.count < maxFails();
}

export function recordAuthFailure(routerId, username) {
  const key = `${routerId}:${String(username || '').toLowerCase()}`;
  const now = Date.now();
  let row = fails.get(key);
  if (!row || now > row.resetAt) {
    row = { count: 0, resetAt: now + WINDOW_MS };
    fails.set(key, row);
  }
  row.count += 1;
}

export function clearAuthFailures(routerId, username) {
  fails.delete(`${routerId}:${String(username || '').toLowerCase()}`);
}

/** Test helper */
export function _resetAuthThrottleForTests() {
  fails.clear();
}
