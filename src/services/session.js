import * as routerAccess from './routerAccess.js';
import { generateHotspotPin, normalizeHotspotUsername } from '../utils/hotspotCredentials.js';
import { resolvePackageAccessLimits } from '../utils/packageAccess.js';
import { recordLedgerEntry } from './walletLedger.js';
import { enforcementModeForCapabilities } from './entitlementService.js';
import { MIKROTIK_CAPABILITIES } from '../adapters/mikrotik/capabilities.js';
import { ADAPTER_IDS } from '../adapters/types.js';

export async function completePaidSession(tx, { transaction, pkg, routerId, location }) {
  const now = new Date();
  const sessionEnd = new Date(now.getTime() + pkg.durationMinutes * 60 * 1000);
  const hotspotUsername = normalizeHotspotUsername(transaction.subscriberPhone);
  const hotspotPin = generateHotspotPin();

  if (!hotspotUsername) {
    throw Object.assign(new Error('Invalid subscriber phone for hotspot login'), { statusCode: 400 });
  }

  const access = resolvePackageAccessLimits(pkg);
  const bindMac =
    access.sharedUsers === 1 && transaction.subscriberMac
      ? transaction.subscriberMac
      : null;

  // Existing MikroTik nodes: adapterType defaults to mikrotik and enforcement stays ROUTER.
  const router = await tx.router.findUnique({
    where: { id: routerId },
    select: { adapterType: true, capabilities: true },
  });
  const adapterType = router?.adapterType || ADAPTER_IDS.MIKROTIK;
  const capabilities = router?.capabilities || MIKROTIK_CAPABILITIES;
  const enforcementMode = enforcementModeForCapabilities(capabilities);

  const claimed = await tx.transaction.updateMany({
    where: { id: transaction.id, status: 'PENDING' },
    data: {
      status: 'SUCCESS',
      sessionStart: now,
      sessionEnd,
      entitlementEndsAt: sessionEnd,
      hotspotUsername,
      hotspotPin,
      macBindCount: bindMac ? 1 : 0,
      adapterType,
      enforcementMode,
    },
  });

  if (claimed.count === 0) {
    return null;
  }

  await tx.owner.update({
    where: { id: transaction.ownerId },
    data: { walletBalance: { increment: transaction.ownerCreditXaf } },
  });

  await recordLedgerEntry(tx, {
    ownerId: transaction.ownerId,
    type: 'PAYMENT_CREDIT',
    amountXaf: transaction.ownerCreditXaf,
    referenceId: transaction.id,
    note: `Payment ${transaction.campayReference || transaction.id}`,
  });

  await routerAccess.grantAccess({
    adapterType,
    sessionId: transaction.id,
    routerId,
    username: hotspotUsername,
    password: hotspotPin,
    sessionMinutes: access.sessionMinutes,
    packageType: access.packageType,
    dataCapMb: access.applyByteLimit ? access.dataCapMb : null,
    uploadSpeedMbPerSec: access.uploadSpeedMbPerSec,
    downloadSpeedMbPerSec: access.downloadSpeedMbPerSec,
    sharedUsers: access.sharedUsers,
    macCookieMinutes: access.macCookieMinutes,
    macAddress: bindMac,
  });

  return { sessionStart: now, sessionEnd, hotspotUsername, hotspotPin };
}
