import {
  listEffectiveProfiles,
  updateProfileFlags,
} from '../services/capabilityProfileService.js';
import { NodeError, overrideNodeCapabilities } from '../services/routerNodeService.js';
import { requireAdminTotpIfEnabled } from './adminAuthController.js';
import prisma from '../utils/prisma.js';

/** GET /api/admin/capability-profiles */
export async function listCapabilityProfiles(req, res, next) {
  try {
    res.json(await listEffectiveProfiles());
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/capability-profiles/:profileId  (admin only, TOTP when enabled) */
export async function patchCapabilityProfile(req, res, next) {
  try {
    const { profileId } = req.params;
    const { capabilities, flagVerification, note, applyToNodes } = req.body ?? {};

    if (await requireAdminTotpIfEnabled(req, res)) return;

    const result = await updateProfileFlags(
      { id: req.admin.id, email: req.admin.email },
      profileId,
      { capabilities, flagVerification, note, applyToNodes: applyToNodes === true }
    );
    res.json(result);
  } catch (err) {
    if (err?.name === 'ProfileError' || err instanceof TypeError) {
      return res.status(err.statusCode || 400).json({ error: err.message, code: err.code });
    }
    next(err);
  }
}

/** PATCH /api/admin/routers/:routerId/capabilities  (admin only, TOTP when enabled) */
export async function patchNodeCapabilities(req, res, next) {
  try {
    const { capabilities, note } = req.body ?? {};
    if (await requireAdminTotpIfEnabled(req, res)) return;

    const router = await overrideNodeCapabilities(
      { id: req.admin.id, email: req.admin.email },
      req.params.routerId,
      { capabilities, note }
    );
    res.json(router);
  } catch (err) {
    if (err instanceof NodeError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    next(err);
  }
}

/** GET /api/admin/capability-profiles/:profileId/audit */
export async function getCapabilityAudit(req, res, next) {
  try {
    const rows = await prisma.capabilityAudit.findMany({
      where: { scope: 'profile', targetId: req.params.profileId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json(rows);
  } catch (err) {
    next(err);
  }
}
