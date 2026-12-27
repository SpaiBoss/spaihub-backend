import prisma from '../utils/prisma.js';
import { parseAccessPolicyInput } from '../services/accessPolicy.js';
import { kickAllActiveSessionsForLocation } from '../services/sessionLifecycle.js';
import { queueAccessPolicyUpdate } from '../services/routerAccess.js';
import {
  applyFreeTrialToggle,
  countPendingFreeTrialCommands,
  freeTrialFieldsForOwner,
  FREE_TRIAL_MINUTES,
  FREE_TRIAL_RISK_VERSION,
} from '../services/freeTrial.js';

async function getActiveSessionCount(locationId) {
  const now = new Date();
  return prisma.transaction.count({
    where: {
      locationId,
      status: 'SUCCESS',
      sessionEnd: { gt: now },
    },
  });
}

export async function getLocations(req, res, next) {
  try {
    const locations = await prisma.location.findMany({
      where: { ownerId: req.owner.id },
      include: {
        _count: { select: { routers: { where: { isActive: true } } } },
        routers: { where: { isActive: true }, select: { status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const result = await Promise.all(
      locations.map(async (loc) => {
        const onlineRouters = loc.routers.filter((r) => r.status === 'ONLINE').length;
        const activeSessions = await getActiveSessionCount(loc.id);
        const { routers, ...rest } = loc;
        const freeTrialPendingCommands = await countPendingFreeTrialCommands(loc.id);
        return {
          ...rest,
          routerCount: loc._count.routers,
          onlineRouters,
          activeSessions,
          freeTrialPendingCommands,
          ...freeTrialFieldsForOwner(loc),
        };
      })
    );

    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function createLocation(req, res, next) {
  try {
    const { name, address } = req.body;
    if (!name?.trim() || !address?.trim()) {
      return res.status(400).json({ error: 'Name and address are required' });
    }

    const location = await prisma.location.create({
      data: {
        ownerId: req.owner.id,
        name: name.trim(),
        address: address.trim(),
      },
    });

    res.status(201).json(location);
  } catch (err) {
    next(err);
  }
}

export async function updateLocation(req, res, next) {
  try {
    const { id } = req.params;
    const { name, address, isActive } = req.body;

    const location = await prisma.location.findFirst({
      where: { id, ownerId: req.owner.id },
    });

    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    if (name !== undefined && !String(name).trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (address !== undefined && !String(address).trim()) {
      return res.status(400).json({ error: 'Address is required' });
    }

    const policy = parseAccessPolicyInput(req.body);
    if (policy.error) {
      return res.status(400).json({ error: policy.error });
    }

    const wasActive = location.isActive;
    const updated = await prisma.location.update({
      where: { id },
      data: {
        ...(name !== undefined && { name: String(name).trim() }),
        ...(address !== undefined && { address: String(address).trim() }),
        ...(isActive !== undefined && { isActive }),
        ...policy.data,
      },
    });

    if (isActive === false && wasActive) {
      await kickAllActiveSessionsForLocation(id);
    }

    if (Object.keys(policy.data).length > 0) {
      await queueAccessPolicyUpdate(id, updated);
    }

    res.json(updated);
  } catch (err) {
    next(err);
  }
}

export async function setLocationFreeTrial(req, res, next) {
  try {
    const { id } = req.params;
    const { enabled, confirmed } = req.body;

    if (enabled !== true && enabled !== false) {
      return res.status(400).json({ error: 'enabled must be true or false' });
    }

    const location = await prisma.location.findFirst({
      where: { id, ownerId: req.owner.id },
    });

    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    const result = await applyFreeTrialToggle(location, enabled, { confirmed });
    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }

    const freeTrialPendingCommands = await countPendingFreeTrialCommands(id);

    res.json({
      ...freeTrialFieldsForOwner(result.location),
      freeTrialEnabledAt: result.location.freeTrialEnabledAt,
      commandsQueued: result.commandsQueued,
      routersPending: result.routersPending,
      freeTrialPendingCommands,
      freeTrialMinutes: FREE_TRIAL_MINUTES,
      freeTrialRiskVersion: FREE_TRIAL_RISK_VERSION,
    });
  } catch (err) {
    next(err);
  }
}
