import { afterEach, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('../../src/utils/prisma.js', () => ({ default: { transaction: { findMany } } }));

import { getRevenueChart } from '../../src/controllers/statsController.js';

afterEach(() => {
  vi.useRealTimers();
  findMany.mockReset();
});

it('preserves web chart totals while adding owner-scoped payment history for Android', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
  findMany.mockResolvedValue([
    { createdAt: new Date('2026-12-15T07:00:00Z'), amountXaf: 36000, voucherId: null },
    { createdAt: new Date('2026-12-15T09:00:00Z'), amountXaf: 12500, voucherId: 'v1' },
    { createdAt: new Date('2026-12-08T09:00:00Z'), amountXaf: 1500, voucherId: 'too-old' },
  ]);
  const json = vi.fn();
  const next = vi.fn();
  await getRevenueChart({ owner: { id: 'owner-1' }, query: { days: '7' } }, { json }, next);

  expect(next).not.toHaveBeenCalled();
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ ownerId: 'owner-1', status: 'SUCCESS' }),
  }));
  const points = json.mock.calls[0][0];
  expect(points).toHaveLength(7);
  expect(points[0]).toEqual({ date: '2026-12-09', amount: 0, momo: 0, voucher: 0, paidSessions: 0 });
  expect(points.at(-1)).toEqual({ date: '2026-12-15', amount: 48500, momo: 36000, voucher: 12500, paidSessions: 2 });
});
