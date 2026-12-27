import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';

const prisma = vi.hoisted(() => ({
  $transaction: vi.fn(),
  owner: { findUnique: vi.fn() },
  ownerNotification: { findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn() },
  ownerPushDevice: { findUnique: vi.fn(), create: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
}));
vi.mock('../../src/utils/prisma.js', () => ({ default: prisma }));

import ownerRoutes from '../../src/routes/owner.js';

let server;
let base;
const secret = 'fixture-secret';
const token = 'ExponentPushToken[test_123-abc]';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/owner', ownerRoutes);
  server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  base = `http://127.0.0.1:${server.address().port}/api/owner/notifications`;
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('JWT_SECRET', secret);
  prisma.owner.findUnique.mockImplementation(async ({ where: { id } }) => ({ id, status: 'ACTIVE' }));
  prisma.$transaction.mockImplementation(async (op) => op(prisma));
});

afterEach(() => vi.unstubAllEnvs());

function request(path, { method = 'GET', owner = 'owner-a', role = 'owner', body } = {}) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      ...(owner ? { Authorization: `Bearer ${jwt.sign({ id: owner, role }, secret)}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe('owner notification HTTP routes', () => {
  it('requires an authenticated owner for both device methods and the bell', async () => {
    expect((await request('/devices', { owner: null, method: 'POST', body: { token } })).status).toBe(401);
    expect((await request('/devices', { role: 'admin', method: 'DELETE', body: { token } })).status).toBe(401);
    expect((await request('/unread-count', { owner: null })).status).toBe(401);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.ownerPushDevice.deleteMany).not.toHaveBeenCalled();
  });

  it('validates input and binds registration/unregistration to the authenticated owner', async () => {
    expect((await request('/devices', { method: 'POST', body: { token: `${token}\n` } })).status).toBe(400);
    expect((await request('/devices', { method: 'DELETE', body: {} })).status).toBe(400);
    const registered = await request('/devices', { method: 'POST', body: { token, ownerId: 'owner-b' } });
    expect(registered.status).toBe(204);
    expect(await registered.text()).toBe('');
    expect(prisma.ownerPushDevice.create).toHaveBeenCalledExactlyOnceWith({ data: { ownerId: 'owner-a', token } });
    prisma.ownerPushDevice.findUnique.mockResolvedValue({ id: 'existing', ownerId: 'owner-a' });
    expect((await request('/devices', { method: 'POST', body: { token } })).status).toBe(204);
    expect(prisma.ownerPushDevice.create).toHaveBeenCalledTimes(1);
    expect((await request('/devices', { method: 'DELETE', body: { token, ownerId: 'owner-b' } })).status).toBe(204);
    expect(prisma.ownerPushDevice.deleteMany).toHaveBeenCalledExactlyOnceWith({ where: { ownerId: 'owner-a', token } });
  });

  it('replaces an old registration when the same phone signs into a different owner account', async () => {
    prisma.ownerPushDevice.findUnique.mockResolvedValue({ id: 'old-registration', ownerId: 'owner-a' });
    expect((await request('/devices', { owner: 'owner-b', method: 'POST', body: { token } })).status).toBe(204);
    expect(prisma.ownerPushDevice.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: 'old-registration' } });
    expect(prisma.ownerPushDevice.create).toHaveBeenCalledExactlyOnceWith({ data: { ownerId: 'owner-b', token } });
  });

  it('matches the web bell paths and scopes reads and writes to the authenticated owner', async () => {
    prisma.ownerNotification.findMany.mockResolvedValue([]);
    prisma.ownerNotification.count.mockResolvedValue(2);
    prisma.ownerNotification.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 2 });
    expect(await (await request('?limit=20')).json()).toEqual({ notifications: [], nextCursor: null });
    expect(await (await request('/unread-count')).json()).toEqual({ count: 2 });
    expect((await request('/someone-elses-notification/read', { method: 'POST' })).status).toBe(404);
    expect(await (await request('/read-all', { method: 'POST' })).json()).toEqual({ updated: 2 });
    expect(prisma.ownerNotification.findMany.mock.calls[0][0].where).toEqual({ ownerId: 'owner-a' });
    expect(prisma.ownerNotification.count.mock.calls[0][0].where).toEqual({ ownerId: 'owner-a', readAt: null });
    expect(prisma.ownerNotification.updateMany.mock.calls.map(([args]) => args.where)).toEqual([
      { id: 'someone-elses-notification', ownerId: 'owner-a', readAt: null },
      { ownerId: 'owner-a', readAt: null },
    ]);
  });
});
