import { v4 as uuidv4 } from 'uuid';
import prisma from '../utils/prisma.js';
import {
  buildRouterSetup,
  buildCommandsRouterOs,
  buildPreviewPortalUrl,
} from '../services/mikrotikScripts.js';
import { parseChrConfig, parseDeploymentType } from '../utils/chrConfig.js';
import {
  NodeError,
  buildNodeCreateData,
  describeAdapterOptions,
  parseRadiusConnectivityFields,
  rotateNodeSecret,
  sanitizeRouter,
  usesLegacyScriptSetup,
} from '../services/routerNodeService.js';
import { adapterRegistry } from '../adapters/defaultRegistry.js';
import { ADAPTER_IDS } from '../adapters/types.js';

const ONLINE_WINDOW_MS = 2 * 60 * 1000;

async function verifyLocationOwnership(locationId, ownerId) {
  return prisma.location.findFirst({ where: { id: locationId, ownerId } });
}

async function verifyRouter(locationId, routerId, ownerId) {
  const location = await verifyLocationOwnership(locationId, ownerId);
  if (!location) return { error: 'Location not found', status: 404 };

  const router = await prisma.router.findFirst({
    where: { id: routerId, locationId, isActive: true },
  });
  if (!router) return { error: 'Router not found', status: 404 };

  return { location, router };
}

function isRouterOnline(lastSeenAt) {
  if (!lastSeenAt) return false;
  return Date.now() - new Date(lastSeenAt).getTime() < ONLINE_WINDOW_MS;
}

function chrConfigFromQuery(query) {
  if (query.chrConfig) {
    try {
      const parsed = typeof query.chrConfig === 'string'
        ? JSON.parse(query.chrConfig)
        : query.chrConfig;
      return parseChrConfig(parsed);
    } catch {
      return { error: 'Invalid chrConfig JSON in query' };
    }
  }

  const hasFields = ['wanInterface', 'lanInterface', 'bridgeName', 'hotspotName', 'localNetwork', 'gatewayIp', 'dhcpPool']
    .some((key) => query[key] !== undefined);

  if (hasFields) {
    return parseChrConfig({
      wanInterface: query.wanInterface,
      lanInterface: query.lanInterface,
      bridgeName: query.bridgeName,
      hotspotName: query.hotspotName,
      localNetwork: query.localNetwork,
      gatewayIp: query.gatewayIp,
      dhcpPool: query.dhcpPool,
    });
  }

  return null;
}

function resolveSetupOptions(router, req) {
  const override = chrConfigFromQuery(req.query);
  if (override?.error) return { error: override.error };

  const chrConfig = override?.data ?? router.chrConfig ?? null;
  const mode = req.query.mode || req.query.physicalSetupMode || 'create';
  const lanIf = req.query.lanIf || req.query.lanInterface;
  const wanIf = req.query.wanIf || req.query.wanInterface;

  return {
    deploymentType: router.deploymentType,
    chrConfig,
    physicalSetupMode: mode === 'create' ? 'create' : 'existing',
    lanInterface: lanIf || 'ether2',
    wanInterface: wanIf || 'ether1',
  };
}

function withPortalMeta(router) {
  return {
    ...router,
    previewPortalUrl: buildPreviewPortalUrl(router.routerToken),
  };
}

/**
 * Owner-facing router. Secret columns are removed and adapter/capability fields are added. For an
 * existing MikroTik node the only change is the extra fields.
 */
async function presentRouter(router) {
  return withPortalMeta(await sanitizeRouter(router));
}

function sendNodeError(err, res) {
  if (err instanceof NodeError) {
    return res.status(err.statusCode).json({ error: err.message, code: err.code });
  }
  return null;
}

/** GET /api/owner/router-adapters: what the "add router" picker may offer. */
export async function getRouterAdapterOptions(req, res, next) {
  try {
    res.json(await describeAdapterOptions());
  } catch (err) {
    next(err);
  }
}

/** POST /locations/:locationId/routers/:routerId/rotate-secret  { kind: 'agent' | 'radius' } */
export async function rotateRouterSecret(req, res, next) {
  try {
    const { locationId, routerId } = req.params;
    const verified = await verifyRouter(locationId, routerId, req.owner.id);
    if (verified.error) {
      return res.status(verified.status).json({ error: verified.error });
    }
    const { kind } = req.body ?? {};
    if (kind !== 'agent' && kind !== 'radius') {
      return res.status(400).json({ error: 'kind must be "agent" or "radius"' });
    }
    const secrets = await rotateNodeSecret(verified.router, kind);
    // Shown once. Never logged.
    res.setHeader('Cache-Control', 'no-store');
    res.json({ secrets });
  } catch (err) {
    if (sendNodeError(err, res)) return;
    next(err);
  }
}

export async function getRouters(req, res, next) {
  try {
    const { locationId } = req.params;
    const location = await verifyLocationOwnership(locationId, req.owner.id);
    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    const routers = await prisma.router.findMany({
      where: { locationId, isActive: true },
      orderBy: { createdAt: 'desc' },
    });

    res.json(await Promise.all(routers.map(presentRouter)));
  } catch (err) {
    next(err);
  }
}

export async function addRouter(req, res, next) {
  try {
    const { locationId } = req.params;
    const {
      name,
      deploymentType: deploymentTypeRaw,
      chrConfig: chrConfigRaw,
      adapterType,
      vendorProfile,
    } = req.body;

    const location = await verifyLocationOwnership(locationId, req.owner.id);
    if (!location) {
      return res.status(404).json({ error: 'Location not found' });
    }

    if (!name?.trim()) {
      return res.status(400).json({ error: 'Router name is required' });
    }

    // MikroTik (or no adapter chosen) returns empty data here and follows the original path below.
    const node = await buildNodeCreateData({ adapterType, vendorProfile });
    const isMikrotik = !node.data.adapterType;

    const deployment = isMikrotik
      ? parseDeploymentType(deploymentTypeRaw)
      : { data: 'PHYSICAL' };
    if (deployment.error) {
      return res.status(400).json({ error: deployment.error });
    }

    let chrConfig = null;
    if (deployment.data === 'CHR') {
      const parsed = parseChrConfig(chrConfigRaw);
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error });
      }
      chrConfig = parsed.data;
    }

    const routerToken = uuidv4();
    const connectivity = isMikrotik ? {} : parseRadiusConnectivityFields(req.body);

    const router = await prisma.router.create({
      data: {
        locationId,
        name: name.trim(),
        routerToken,
        deploymentType: deployment.data,
        chrConfig,
        ...node.data,
        ...connectivity,
      },
    });

    if (isMikrotik) {
      return res.status(201).json({
        ...(await presentRouter(router)),
        ...buildRouterSetup(routerToken, location, {
          deploymentType: router.deploymentType,
          chrConfig: router.chrConfig,
        }),
      });
    }

    // Non-MikroTik node: the adapter produces its own setup guide. Secrets are shown once.
    const adapter = adapterRegistry.forNode(router);
    const setup = adapter.provisionNodeConfig({ ...router, location, secrets: node.secrets });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      ...(await presentRouter(router)),
      secrets: node.secrets,
      setup,
    });
  } catch (err) {
    if (sendNodeError(err, res)) return;
    next(err);
  }
}

export async function updateRouter(req, res, next) {
  try {
    const { locationId, routerId } = req.params;
    const { name, chrConfig: chrConfigRaw } = req.body;

    const verified = await verifyRouter(locationId, routerId, req.owner.id);
    if (verified.error) {
      return res.status(verified.status).json({ error: verified.error });
    }

    const data = {};
    if (name !== undefined) {
      if (!name?.trim()) {
        return res.status(400).json({ error: 'Router name is required' });
      }
      data.name = name.trim();
    }

    if (chrConfigRaw !== undefined) {
      const parsed = parseChrConfig(chrConfigRaw);
      if (parsed.error) {
        return res.status(400).json({ error: parsed.error });
      }
      data.chrConfig = parsed.data;
    }

    const adapterType = verified.router.adapterType || ADAPTER_IDS.MIKROTIK;
    if (adapterType === ADAPTER_IDS.RADIUS_GENERIC) {
      Object.assign(data, parseRadiusConnectivityFields(req.body));
    }

    const router = await prisma.router.update({
      where: { id: routerId },
      data,
    });

    if (!usesLegacyScriptSetup(router)) {
      // Secrets are never re-sent. The guide uses placeholders for them.
      const setup = adapterRegistry.forNode(router).provisionNodeConfig({ ...router, location: verified.location });
      return res.json({ ...(await presentRouter(router)), setup });
    }

    res.json({
      ...(await presentRouter(router)),
      ...buildRouterSetup(router.routerToken, verified.location, {
        deploymentType: router.deploymentType,
        chrConfig: router.chrConfig,
      }),
    });
  } catch (err) {
    next(err);
  }
}

export async function getRouterSetupScript(req, res, next) {
  try {
    const { locationId, routerId } = req.params;

    const verified = await verifyRouter(locationId, routerId, req.owner.id);
    if (verified.error) {
      return res.status(verified.status).json({ error: verified.error });
    }

    if (!usesLegacyScriptSetup(verified.router)) {
      const guide = adapterRegistry
        .forNode(verified.router)
        .provisionNodeConfig({ ...verified.router, location: verified.location });
      return res.json({ router: await presentRouter(verified.router), setup: guide });
    }

    const options = resolveSetupOptions(verified.router, req);
    if (options.error) {
      return res.status(400).json({ error: options.error });
    }

    const setup = buildRouterSetup(verified.router.routerToken, verified.location, options);
    if (setup.error) {
      return res.status(400).json({ error: setup.error });
    }

    res.json({
      router: await presentRouter(verified.router),
      ...setup,
    });
  } catch (err) {
    next(err);
  }
}

export async function getRouterOnboardingStatus(req, res, next) {
  try {
    const { locationId, routerId } = req.params;

    const verified = await verifyRouter(locationId, routerId, req.owner.id);
    if (verified.error) {
      return res.status(verified.status).json({ error: verified.error });
    }

    let router = verified.router;
    const online = isRouterOnline(router.lastSeenAt);

    if (online && !router.onboardingCompletedAt) {
      router = await prisma.router.update({
        where: { id: router.id },
        data: { onboardingCompletedAt: new Date() },
      });
    }

    res.json({
      status: router.status,
      lastSeenAt: router.lastSeenAt,
      isOnline: online,
      onboardingCompletedAt: router.onboardingCompletedAt,
      deploymentType: router.deploymentType,
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteRouter(req, res, next) {
  try {
    const { locationId, routerId } = req.params;

    const verified = await verifyRouter(locationId, routerId, req.owner.id);
    if (verified.error) {
      return res.status(verified.status).json({ error: verified.error });
    }

    const now = new Date();
    const activeSessions = await prisma.transaction.count({
      where: {
        routerId,
        status: 'SUCCESS',
        sessionEnd: { gt: now },
      },
    });

    if (activeSessions > 0) {
      return res.status(400).json({ error: 'Cannot delete router with active sessions' });
    }

    await prisma.router.update({
      where: { id: routerId },
      data: { isActive: false, status: 'OFFLINE' },
    });

    res.json({ message: 'Router deactivated successfully' });
  } catch (err) {
    next(err);
  }
}

export async function routerHeartbeat(req, res, next) {
  try {
    const { applyRouterHeartbeat } = await import('../services/routerHeartbeatUpdate.js');
    const result = await applyRouterHeartbeat(req.router.id, req.body);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function getRouterCommands(req, res, next) {
  try {
    const { fetchPendingCommands } = await import('../services/routerCommandService.js');
    const commands = await fetchPendingCommands(req.router.id);
    const script = buildCommandsRouterOs(commands);

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(script);
  } catch (err) {
    next(err);
  }
}

export async function ackRouterCommands(req, res, next) {
  try {
    const { acknowledgeCommands } = await import('../services/routerCommandService.js');
    const { success = true, error, commandIds } = req.body ?? {};
    const count = await acknowledgeCommands(req.router.id, {
      success: Boolean(success),
      error,
      commandIds: Array.isArray(commandIds) ? commandIds : undefined,
    });
    res.json({ acknowledged: count });
  } catch (err) {
    next(err);
  }
}
