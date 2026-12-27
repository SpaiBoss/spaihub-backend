import prisma from '../utils/prisma.js';
import {
  FREE_TRIAL_MINUTES,
  FREE_TRIAL_PROFILE_NAME,
  FREE_TRIAL_RISK_VERSION,
} from '../config/freeTrialConfig.js';

export async function queueFreeTrialForLocation(locationId, enabled) {
  const routers = await prisma.router.findMany({
    where: { locationId, isActive: true },
    select: { id: true, status: true },
  });

  if (!routers.length) {
    return { commandsQueued: 0, routersPending: 0 };
  }

  await Promise.all(
    routers.map((router) =>
      prisma.routerCommand.create({
        data: {
          routerId: router.id,
          type: 'UPDATE_FREE_TRIAL',
          payload: { enabled: Boolean(enabled) },
        },
      })
    )
  );

  const routersPending = routers.filter((r) => r.status !== 'ONLINE').length;
  return { commandsQueued: routers.length, routersPending };
}

export async function countPendingFreeTrialCommands(locationId) {
  return prisma.routerCommand.count({
    where: {
      type: 'UPDATE_FREE_TRIAL',
      status: 'PENDING',
      router: { locationId, isActive: true },
    },
  });
}

export function freeTrialFieldsForOwner(location) {
  return {
    freeTrialEnabled: Boolean(location.freeTrialEnabled),
    freeTrialEnabledAt: location.freeTrialEnabledAt,
    freeTrialRiskVersion: location.freeTrialRiskVersion,
  };
}

export async function applyFreeTrialToggle(location, enabled, { confirmed } = {}) {
  const turningOn = enabled === true && !location.freeTrialEnabled;
  const turningOff = enabled === false && location.freeTrialEnabled;

  if (turningOn) {
    if (confirmed !== true) {
      return { error: 'Confirm the free trial risks before enabling', status: 400 };
    }
    const now = new Date();
    const updated = await prisma.location.update({
      where: { id: location.id },
      data: {
        freeTrialEnabled: true,
        freeTrialEnabledAt: now,
        freeTrialRiskAcceptedAt: now,
        freeTrialRiskVersion: FREE_TRIAL_RISK_VERSION,
      },
    });
    const queue = await queueFreeTrialForLocation(location.id, true);
    return { location: updated, ...queue };
  }

  if (turningOff) {
    const updated = await prisma.location.update({
      where: { id: location.id },
      data: { freeTrialEnabled: false },
    });
    const queue = await queueFreeTrialForLocation(location.id, false);
    return { location: updated, ...queue };
  }

  if (enabled === true && location.freeTrialEnabled) {
    const queue = await queueFreeTrialForLocation(location.id, true);
    return { location, ...queue, alreadyEnabled: true };
  }

  return { location, commandsQueued: 0, routersPending: 0 };
}

export { FREE_TRIAL_MINUTES, FREE_TRIAL_RISK_VERSION, FREE_TRIAL_PROFILE_NAME };