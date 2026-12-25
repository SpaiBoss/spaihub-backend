import bcrypt from 'bcryptjs';
import prisma from '../utils/prisma.js';
import { isPreferredLocale } from '../utils/locale.js';
import { consumeTotpOrBackup, isTotpEnabled, totpErrorPayload } from '../services/totp.js';
import { resolvePlatformFeePercent } from '../utils/platformConfig.js';

export async function getMe(req, res, next) {
  try {
    const owner = req.owner;
    res.json({
      id: owner.id,
      name: owner.name,
      email: owner.email,
      status: owner.status,
      emailVerified: owner.emailVerified,
      totpEnabled: Boolean(owner.totpEnabledAt),
      preferredLocale: owner.preferredLocale || 'en',
      vouchersEnabled: owner.vouchersEnabled === true,
      voucherAccessRequestedAt: owner.voucherAccessRequestedAt || null,
      platformFeePercent: resolvePlatformFeePercent(owner),
      platformFeePercentOverride: owner.platformFeePercent ?? null,
    });
  } catch (err) {
    next(err);
  }
}

export async function requestVoucherAccess(req, res, next) {
  try {
    if (req.body?.confirmed !== true) {
      return res.status(400).json({ error: 'Confirm the voucher warning before requesting access' });
    }
    const owner = await prisma.owner.findUnique({
      where: { id: req.owner.id },
      select: { vouchersEnabled: true, voucherAccessRequestedAt: true },
    });
    if (owner?.vouchersEnabled) {
      return res.json({ vouchersEnabled: true, pending: false });
    }
    if (owner?.voucherAccessRequestedAt) {
      return res.json({ vouchersEnabled: false, pending: true, voucherAccessRequestedAt: owner.voucherAccessRequestedAt });
    }
    const updated = await prisma.owner.update({
      where: { id: req.owner.id },
      data: { voucherAccessRequestedAt: new Date() },
      select: { vouchersEnabled: true, voucherAccessRequestedAt: true },
    });
    res.json({
      vouchersEnabled: false,
      pending: true,
      voucherAccessRequestedAt: updated.voucherAccessRequestedAt,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateMe(req, res, next) {
  try {
    const { name, preferredLocale } = req.body;
    const data = {};
    if (typeof name === 'string' && name.trim()) data.name = name.trim();
    if (isPreferredLocale(preferredLocale)) data.preferredLocale = preferredLocale;
    if (!Object.keys(data).length) {
      return res.status(400).json({ error: 'Nothing to update' });
    }

    const updated = await prisma.owner.update({
      where: { id: req.owner.id },
      data,
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        emailVerified: true,
        totpEnabledAt: true,
        preferredLocale: true,
      },
    });

    res.json({
      ...updated,
      totpEnabled: Boolean(updated.totpEnabledAt),
    });
  } catch (err) {
    next(err);
  }
}

export async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters' });
    }

    const valid = await bcrypt.compare(currentPassword, req.owner.passwordHash);
    if (!valid) {
      return res.status(403).json({ error: 'Current password is incorrect' });
    }

    if (isTotpEnabled(req.owner)) {
      try {
        await consumeTotpOrBackup(prisma, 'owner', req.owner, {
          totpCode: req.body?.totpCode,
          backupCode: req.body?.backupCode,
        });
      } catch (err) {
        const mapped = totpErrorPayload(err);
        if (mapped) return res.status(mapped.status).json(mapped.body);
        throw err;
      }
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.owner.update({
      where: { id: req.owner.id },
      data: { passwordHash },
    });

    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    next(err);
  }
}
