import { describe, it, expect, beforeEach } from 'vitest';
import {
  allowAuthAttempt,
  recordAuthFailure,
  clearAuthFailures,
  _resetAuthThrottleForTests,
} from '../../src/radius/authThrottle.js';

describe('RADIUS authThrottle', () => {
  beforeEach(() => {
    _resetAuthThrottleForTests();
    process.env.RADIUS_AUTH_FAIL_MAX = '3';
  });

  it('blocks after too many failures for the same NAS + username', () => {
    expect(allowAuthAttempt('r1', 'u1')).toBe(true);
    recordAuthFailure('r1', 'u1');
    recordAuthFailure('r1', 'u1');
    recordAuthFailure('r1', 'u1');
    expect(allowAuthAttempt('r1', 'u1')).toBe(false);
    expect(allowAuthAttempt('r1', 'other')).toBe(true);
  });

  it('clears after a successful auth', () => {
    recordAuthFailure('r1', 'u1');
    recordAuthFailure('r1', 'u1');
    recordAuthFailure('r1', 'u1');
    clearAuthFailures('r1', 'u1');
    expect(allowAuthAttempt('r1', 'u1')).toBe(true);
  });
});
