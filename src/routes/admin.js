import { Router } from 'express';
import { authenticateAdmin } from '../middleware/auth.js';
import {
  getPlatformStats,
  getPlatformRevenueChart,
  getOwners,
  updateOwnerStatus,
  getAllTransactions,
  exportAdminTransactions,
  getWithdrawals,
  processWithdrawal,
  verifyWithdrawalCampay,
  activateOwner,
  setOwnerVouchers,
  patchOwnerPlatformFee,
  reconcilePayment,
  listManagedLocations,
  getManagedLocation,
  updateManagedLocationStatus,
  deleteManagedLocation,
  updateManagedPackageStatus,
  deleteManagedPackage,
} from '../controllers/adminController.js';
import { exportAdminAccountingReport } from '../controllers/reportsController.js';
import {
  listContributors,
  activateContributor,
  updateContributorStatus,
  listContributorLinks,
  createContributorLink,
  updateContributorLink,
  getContributorLink,
  postContributorLinkMeter,
  listContributorWithdrawals,
  processContributorWithdrawal,
  listAdminLocations,
} from '../controllers/adminContributorController.js';
import { getAdminMe } from '../controllers/adminAuthController.js';
import {
  listCapabilityProfiles,
  patchCapabilityProfile,
  patchNodeCapabilities,
  getCapabilityAudit,
} from '../controllers/adminCapabilityController.js';
import { createTotpSecurityHandlers } from '../controllers/totpSecurityController.js';
import {
  adminActivateOwnerAppRelease,
  adminCreateOwnerAppRelease,
  adminListOwnerAppReleases,
} from '../controllers/ownerAppReleaseController.js';
import {
  adminGetPortalPromoSettings,
  adminPatchPortalPromoSettings,
  adminListPlatformPromoItems,
  adminUpsertPlatformPromoItem,
  adminPatchPlatformPromoItem,
  adminDeletePlatformPromoItem,
  adminPostPlatformPromoImage,
  adminListPortalPromoSubscriptions,
  adminGetLocationPortalPromos,
  adminPatchLocationPortalPromos,
  adminPatchLocationAccessEngineering,
  adminListFtaPlaylists,
  adminUpsertFtaPlaylist,
  adminPatchFtaPlaylist,
  adminPortalPromoAnalytics,
  adminRefundPortalPromoCharge,
} from '../controllers/adminPortalPromoController.js';
import rateLimit from 'express-rate-limit';

const totpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

const adminTotp = createTotpSecurityHandlers({
  model: 'admin',
  getUser: (req) => req.admin,
});

const router = Router();

router.use(authenticateAdmin);

router.get('/me', getAdminMe);
router.get('/security', adminTotp.getSecurity);
router.post('/security/totp/start', totpLimiter, adminTotp.start);
router.post('/security/totp/confirm', totpLimiter, adminTotp.confirm);
router.post('/security/totp/disable', totpLimiter, adminTotp.disable);
router.post('/security/backup-codes/regenerate', totpLimiter, adminTotp.regenerateBackupCodes);

router.get('/stats', getPlatformStats);
router.get('/stats/revenue-chart', getPlatformRevenueChart);
router.get('/owners', getOwners);
router.patch('/owners/:id/status', updateOwnerStatus);
router.post('/owners/:id/activate', activateOwner);
router.post('/owners/:id/vouchers', setOwnerVouchers);
router.patch('/owners/:id/platform-fee', patchOwnerPlatformFee);
router.get('/transactions', getAllTransactions);
router.post('/transactions/:id/reconcile', reconcilePayment);
router.get('/transactions/export', exportAdminTransactions);
router.get('/reports/accounting', exportAdminAccountingReport);
router.get('/withdrawals', getWithdrawals);
router.get('/withdrawals/:id/campay-check', verifyWithdrawalCampay);
router.post('/withdrawals/:id/process', processWithdrawal);

router.get('/contributors', listContributors);
router.post('/contributors/:id/activate', activateContributor);
router.patch('/contributors/:id/status', updateContributorStatus);
/** Thin list for contributor-link dropdowns */
router.get('/locations', listAdminLocations);
/** Paginated ops list + detail / status / delete */
router.get('/managed-locations', listManagedLocations);
router.get('/managed-locations/:id', getManagedLocation);
router.patch('/managed-locations/:id/status', updateManagedLocationStatus);
router.delete('/managed-locations/:id', deleteManagedLocation);
router.patch('/packages/:id/status', updateManagedPackageStatus);
router.delete('/packages/:id', deleteManagedPackage);
router.get('/capability-profiles', listCapabilityProfiles);
router.patch('/capability-profiles/:profileId', patchCapabilityProfile);
router.get('/capability-profiles/:profileId/audit', getCapabilityAudit);
router.patch('/routers/:routerId/capabilities', patchNodeCapabilities);
router.get('/contributor-links', listContributorLinks);
router.post('/contributor-links', createContributorLink);
router.get('/contributor-links/:id', getContributorLink);
router.patch('/contributor-links/:id', updateContributorLink);
router.post('/contributor-links/:id/meters', postContributorLinkMeter);
router.get('/contributor-withdrawals', listContributorWithdrawals);
router.post('/contributor-withdrawals/:id/process', processContributorWithdrawal);

router.get('/owner-app/releases', adminListOwnerAppReleases);
router.post('/owner-app/releases', adminCreateOwnerAppRelease);
router.patch('/owner-app/releases/:id/activate', adminActivateOwnerAppRelease);

router.get('/portal-promos/settings', adminGetPortalPromoSettings);
router.patch('/portal-promos/settings', adminPatchPortalPromoSettings);
router.get('/portal-promos/catalog', adminListPlatformPromoItems);
router.post('/portal-promos/catalog', adminUpsertPlatformPromoItem);
router.patch('/portal-promos/catalog/:id', adminPatchPlatformPromoItem);
router.delete('/portal-promos/catalog/:id', adminDeletePlatformPromoItem);
router.post('/portal-promos/catalog/image', adminPostPlatformPromoImage);
router.get('/portal-promos/subscriptions', adminListPortalPromoSubscriptions);
router.get('/portal-promos/analytics', adminPortalPromoAnalytics);
router.post('/portal-promos/refund-charge', adminRefundPortalPromoCharge);
router.get('/managed-locations/:id/portal-promos', adminGetLocationPortalPromos);
router.patch('/managed-locations/:id/portal-promos', adminPatchLocationPortalPromos);
router.patch('/managed-locations/:id/access-engineering', adminPatchLocationAccessEngineering);
router.get('/fta-playlists', adminListFtaPlaylists);
router.post('/fta-playlists', adminUpsertFtaPlaylist);
router.patch('/fta-playlists/:id', adminPatchFtaPlaylist);

export default router;
