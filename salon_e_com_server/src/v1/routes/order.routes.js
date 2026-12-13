// src/v1/routes/order.routes.js
import express from 'express';
import * as orderController from '../controllers/order.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';

const router = express.Router();

// Public/User routes
// Public/User routes
router.post('/', protect, authorize('SALON_OWNER'), orderController.createOrder);
router.get('/me', protect, orderController.getMyOrders);
// Agent assigned orders
router.get('/assigned', protect, authorize('AGENT'), orderController.getAssignedOrders);

// Agent routes
router.get('/agent', protect, authorize('AGENT'), orderController.getAgentOrders);
router.get('/:id', protect, authorize('SALON_OWNER'), orderController.getMyOrderById);
router.post('/:id/cancel', protect, authorize('SALON_OWNER'), orderController.cancelOrder);

// Admin routes
router.get('/', protect, authorize('ADMIN'), orderController.getAllOrders);
router.get('/unread-count', protect, authorize('ADMIN'), orderController.getUnreadOrdersCount);
router.patch('/mark-as-viewed', protect, authorize('ADMIN'), orderController.markOrdersAsViewed);
router.patch('/:id/status', protect, authorize('ADMIN'), orderController.updateStatus);
// Alias for PUT as requested
router.put('/:id/status', protect, authorize('ADMIN'), orderController.updateStatus);
router.post('/:id/reopen', protect, authorize('ADMIN'), orderController.reopenOrder);
router.post('/:id/cod-collection', protect, authorize('ADMIN'), orderController.confirmCodCollection);
// Admin assign agent to order
router.patch('/:id/assign-agent', protect, authorize('ADMIN'), orderController.assignAgent);

export default router;
