import express from 'express';
import * as adminController from '../controllers/admin.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';

const router = express.Router();

router.use(protect);
router.use(authorize('ADMIN'));

router.get('/settlements/unsettled', adminController.getUnsettledCommissionSummary);
router.get('/settlements/balances', adminController.getCommissionBalances);
router.get('/settlements', adminController.getAllSettlements);
router.get('/settlements/stats', adminController.getSettlementStats);
router.post('/settlements', adminController.createManualSettlement);
router.patch('/settlements/:id', adminController.updateSettlement);
router.post('/settlements/trigger-auto', adminController.triggerAutoDisbursement);
router.get('/payouts', adminController.getAllSettlements);
router.patch('/payouts/:id/status', adminController.updateSettlement);

router.get('/commission-slabs', adminController.getSlabs);
router.put('/commission-slabs/:id', adminController.updateSlab);
router.delete('/commission-slabs/:id', adminController.deleteSlab);
router.post('/commission-slabs', adminController.createSlab);

// Dashboard Stats
router.get('/dashboard-stats', adminController.getDashboardStats);

// System Settings
router.get('/settings', adminController.getSystemSettings);
router.put('/settings', adminController.updateSystemSettings);

export default router;
