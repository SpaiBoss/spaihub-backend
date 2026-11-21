/**
 * Router-agnostic mode is opt-in. While the flag is off the platform behaves exactly as it did when
 * MikroTik was the only router: every node is a MikroTik node and no adapter UI is shown.
 *
 * The flag is read at call time so tests (and a restart with a new env) take effect immediately.
 */
export function isRouterAgnosticEnabled(env = process.env) {
  const raw = String(env.ROUTER_AGNOSTIC_ENABLED ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}
