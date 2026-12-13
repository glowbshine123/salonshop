import * as orderService from '../services/order.service.js';
import * as notificationService from '../services/notification.service.js';

export const createOrder = async (req, res) => {
    try {
        const order = await orderService.createOrder(req.user.id, req.body);
        res.status(201).json(order);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

export const getMyOrders = async (req, res) => {
    try {
        const result = await orderService.getMyOrders(req.user.id, req.query);
        res.json(result);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const getMyOrderById = async (req, res) => {
    try {
        const order = await orderService.getMyOrderById(req.user.id, req.params.id);
        res.json(order);
    } catch (error) {
        res.status(error.statusCode || 500).json({ message: error.message });
    }
};

export const getAgentOrders = async (req, res) => {
    try {
        const orders = await orderService.getAgentOrders(req.user.id);
        res.json(orders);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const getAssignedOrders = async (req, res) => {
    try {
        const result = await orderService.getAssignedOrders(req.user.id, req.query);
        res.json(result);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const assignAgent = async (req, res) => {
    try {
        const { agentId } = req.body;
        const order = await orderService.assignAgent(req.params.id, agentId);
        res.json(order);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

export const getAllOrders = async (req, res) => {
    try {
        const result = await orderService.getAllOrders(req.query);
        res.json(result);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const updateStatus = async (req, res) => {
    try {
        const { status } = req.body;
        const order = await orderService.updateOrderStatus(req.params.id, status, req.user.id);

        // Trigger Notification
        // await notificationService.createNotification({
        //     userId: order.customerId,
        //     title: 'Order Status Updated',
        //     description: `Your order #${order.orderNumber?.split('-')[2] || order._id.slice(-6).toUpperCase()} is now ${status}.`,
        //     type: 'ORDER',
        //     actionText: 'View Order',
        //     actionLink: '/my-orders',
        //     metadata: { orderId: order._id }
        // });

        res.json(order);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

export const reopenOrder = async (req, res) => {
    try {
        const order = await orderService.reopenCancelledOrder(req.params.id, req.user.id);
        res.json(order);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

export const confirmCodCollection = async (req, res) => {
    try {
        const order = await orderService.confirmCodCollection(req.params.id, req.user.id);
        res.json(order);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

export const getUnreadOrdersCount = async (req, res) => {
    try {
        const count = await orderService.getUnreadOrdersCount();
        res.json({ count });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const markOrdersAsViewed = async (req, res) => {
    try {
        await orderService.markOrdersAsViewed();
        res.json({ message: 'Orders marked as viewed' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const cancelOrder = async (req, res) => {
    try {
        await orderService.cancelPendingOrder(req.params.id);
        res.json({ message: 'Order cancelled and stock released' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
