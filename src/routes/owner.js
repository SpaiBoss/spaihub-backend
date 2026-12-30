import { Router } from 'express';
import { authenticateOwner } from '../middleware/auth.js';
import {
  getLocations,
  createLocation,
  updateLocation,
  setLocationFreeTrial,
} from '../controllers/locationController.js';
import {
  getRouters,
  getRouterAdapterOptions,
  rotateRouterSecret,
  addRouter,
  updateRouter,
  deleteRouter,
  getRouterSetupScript,
  getRouterOnboardingStatus,
} from '../controllers/routerController.js';
import {
  getPackages,
  getPackageGating,
  createPackage,
  updatePackage,
  setPackageActive,
  deactivatePackage,
} from '../controllers/packageController.js';
import {
  getOwnerStats,
  getRevenueChart,
  getRouterStatus,
  getOwnerAnalytics,
} from '../controllers/statsController.js';
import {
  getTransactions,
  exportTransactions,
} from '../controllers/transactionController.js';
import { getWallet, requestWithdrawal } from '../controllers/walletController.js';
import { getOwnerContributorLinks } from '../controllers/ownerContributorController.js';
import {
  createVouchers,
  provisionUnusedVouchers,
  getVouchers,
  revokeVoucher,
  exportVouchers,
  getVoucherStats,
  exportVouchersPdf,
} from '../controllers/voucherController.js';
import {
  getBranding,
  updateBranding,
  uploadBrandingLogo,
  removeBrandingLogo,
} from '../controllers/brandingController.js';
import {
  getPortalPromosOverview,
  getLocationPortalPromos,
  patchLocationPortalPromos,
  postLocationPortalPromosSubscribe,
  postLocationPortalPromosCancel,
  postLocationPortalPromoImage,
} from '../controllers/portalPromoOwnerController.js';
import { getOwnerPortalPromoAnalytics } from '../controllers/portalPromoEventController.js';
import { exportOwnerAccountingReport } from '../controllers/reportsController.js';
import { getMe, updateMe, changePassword, requestVoucherAccess } from '../controllers/ownerController.js';
import { getActiveSessions, kickSession } from '../controllers/sessionController.js';
import { createTotpSecurityHandlers } from '../controllers/totpSecurityController.js';
import {
  getNotificationPrefs,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  registerPushDevice,
  unreadNotificationCount,
  unregisterPushDevice,
  updateNotificationPrefs,
} from '../controllers/notificationController.js';
import rateLimit from 'express-rate-limit';

const totpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

const ownerTotp = createTotpSecurityHandlers({
  model: 'owner',
  getUser: (req) => req.owner,
});

const router = Router();

router.use(authenticateOwner);

router.get('/me', getMe);
router.patch('/me', updateMe);
router.post('/voucher-access', requestVoucherAccess);
router.post('/change-password', changePassword);

router.get('/security', ownerTotp.getSecurity);
router.post('/security/totp/start', totpLimiter, ownerTotp.start);
router.post('/security/totp/confirm', totpLimiter, ownerTotp.confirm);
router.post('/security/totp/disable', totpLimiter, ownerTotp.disable);
router.post('/security/backup-codes/regenerate', totpLimiter, ownerTotp.regenerateBackupCodes);

router.get('/sessions', getActiveSessions);
router.post('/sessions/:transactionId/kick', kickSession);

router.get('/notifications', listNotifications);
router.get('/notifications/unread-count', unreadNotificationCount);
router.post('/notifications/read-all', markAllNotificationsRead);
router.get('/notifications/preferences', getNotificationPrefs);
router.patch('/notifications/preferences', updateNotificationPrefs);
router.post('/notifications/devices', registerPushDevice);
router.delete('/notifications/devices', unregisterPushDevice);
router.post('/notifications/:id/read', markNotificationRead);

router.get('/locations', getLocations);
router.post('/locations', createLocation);
router.patch('/locations/:id', updateLocation);
router.post('/locations/:id/free-trial', setLocationFreeTrial);

router.get('/router-adapters', getRouterAdapterOptions);
router.get('/locations/:locationId/routers', getRouters);
router.post('/locations/:locationId/routers/:routerId/rotate-secret', rotateRouterSecret);
router.post('/locations/:locationId/routers', addRouter);
router.patch('/locations/:locationId/routers/:routerId', updateRouter);
router.get('/locations/:locationId/routers/:routerId/setup', getRouterSetupScript);
router.get('/locations/:locationId/routers/:routerId/onboarding-status', getRouterOnboardingStatus);
router.delete('/locations/:locationId/routers/:routerId', deleteRouter);

router.get('/locations/:locationId/packages', getPackages);
router.get('/locations/:locationId/package-gating', getPackageGating);
router.post('/locations/:locationId/packages', createPackage);
router.patch('/locations/:locationId/packages/:packageId', updatePackage);
router.patch('/locations/:locationId/packages/:packageId/status', setPackageActive);
router.delete('/locations/:locationId/packages/:packageId', deactivatePackage);

router.get('/stats', getOwnerStats);
router.get('/stats/revenue-chart', getRevenueChart);
router.get('/stats/analytics', getOwnerAnalytics);
router.get('/stats/routers', getRouterStatus);

router.get('/transactions', getTransactions);
router.get('/transactions/export', exportTransactions);
router.get('/reports/accounting', exportOwnerAccountingReport);

router.get('/wallet', getWallet);
router.post('/wallet/withdraw', requestWithdrawal);
router.get('/contributor-links', getOwnerContributorLinks);

router.get('/vouchers', getVouchers);
router.get('/vouchers/stats', getVoucherStats);
router.get('/vouchers/export', exportVouchers);
router.get('/vouchers/export/pdf', exportVouchersPdf);
router.post('/locations/:locationId/vouchers', createVouchers);
router.post('/locations/:locationId/vouchers/sync', provisionUnusedVouchers);
router.post('/vouchers/:id/revoke', revokeVoucher);

router.get('/branding', getBranding);
router.patch('/branding', updateBranding);
router.post('/branding/logo', uploadBrandingLogo);
router.delete('/branding/logo', removeBrandingLogo);

router.get('/portal-promos/overview', getPortalPromosOverview);
router.get('/locations/:locationId/portal-promos', getLocationPortalPromos);
router.patch('/locations/:locationId/portal-promos', patchLocationPortalPromos);
router.post('/locations/:locationId/portal-promos/subscribe', postLocationPortalPromosSubscribe);
router.post('/locations/:locationId/portal-promos/cancel', postLocationPortalPromosCancel);
router.post('/locations/:locationId/portal-promos/image', postLocationPortalPromoImage);
router.get('/locations/:locationId/portal-promos/analytics', getOwnerPortalPromoAnalytics);

export default router;
