import Order from '../models/Order.js';
import Product from '../models/Product.js';
import User from '../models/User.js';
import { ObjectId } from 'mongodb';
import * as notificationService from './notification.service.js';
import { canTransitionOrderStatus, getReopenStatus } from '../utils/order.util.js';
import { withTransaction } from '../utils/transaction.util.js';

export const createOrder = async (userId, orderData) => {
    const { items, referralCode, shippingAddress, paymentMethod } = orderData;
    const normalizedPaymentMethod = String(paymentMethod || 'COD').toUpperCase();

    // --- PREVENT STOCK LEAKAGE (Cancel existing pending orders for this user) ---
    const existingPending = await Order.find({ customerId: userId, status: 'PAYMENT_PENDING' });
    for (const oldOrder of existingPending) {
        await cancelPendingOrder(oldOrder._id);
    }

    let subtotal = 0;
    const orderItems = [];

    for (const item of items) {
        let product;

        if (ObjectId.isValid(item.productId) && typeof item.productId === 'string' && item.productId.length === 24) {
            product = await Product.findById(item.productId);
        }

        if (!product) {
            product = await Product.findOne({ slug: item.productId });
        }

        if (!product && !isNaN(item.productId)) {
            product = await Product.findOne({ slug: `product-${item.productId}` });
        }

        if (!product) {
            throw new Error(`Product ${item.productId} not found`);
        }

        const price = product.price;
        subtotal += price * item.quantity;

        // --- ATOMIC STOCK DEDUCTION ---
        const updatedProduct = await Product.findOneAndUpdate(
            { _id: product._id, inventoryCount: { $gte: item.quantity } },
            { $inc: { inventoryCount: -item.quantity } },
            { new: true }
        );

        if (!updatedProduct) {
            // Rollback previously deducted items in this loop
            for (const rollbackItem of orderItems) {
                await Product.findByIdAndUpdate(rollbackItem.productId, { $inc: { inventoryCount: rollbackItem.quantity } });
            }
            throw new Error(`Insufficient stock for product ${product.name}`);
        }

        // Low Stock Alert for Admins
        if (updatedProduct.inventoryCount < 10) {
            await notificationService.notifyAdmins({
                title: 'Low Stock Alert',
                description: `Product "${updatedProduct.name}" is low on stock (${updatedProduct.inventoryCount} remaining).`,
                type: 'SYSTEM',
                priority: 'HIGH',
                metadata: { productId: updatedProduct._id }
            });
        }

        orderItems.push({
            productId: product._id,
            name: product.name,
            quantity: item.quantity,
            priceAtPurchase: price,
            image: product.images?.[0]
        });
    }

    const tax = 0;
    const shippingCost = 0;
    const total = subtotal + tax + shippingCost;

    const SalonOwnerProfile = (await import('../models/SalonOwnerProfile.js')).default;
    const salonOwnerProfile = await SalonOwnerProfile.findOne({ userId });

    let agentId = null;

    if (orderData.agentId) {
        agentId = orderData.agentId;
    } else if (salonOwnerProfile && salonOwnerProfile.agentId) {
        agentId = salonOwnerProfile.agentId;
    } else if (referralCode) {
        const agent = await User.findOne({ 'agentProfile.referralCode': referralCode, role: 'AGENT' });
        if (agent) agentId = agent._id;
    }

    const commissionSlabService = await import('./commissionSlab.service.js');
    const commissionRate = await commissionSlabService.getCommissionRate(subtotal);
    const agentCommissionAmount = agentId ? (subtotal * (commissionRate / 100)) : 0;

    let pointsUsed = 0;
    let finalTotalWithDiscount = total;

    if (orderData.pointsToRedeem && orderData.pointsToRedeem > 0) {
        const rewardService = await import('./reward.service.js');

        // 1. Validate Redemption
        const { pointsToRedeem, error } = await rewardService.validateRedemption(
            userId,
            orderData.pointsToRedeem,
            subtotal, // Validation against subtotal or full total? Prompt: "Max redemption allowed per order = 50% of order price"
            normalizedPaymentMethod
        );

        if (error) {
            throw new Error(error);
        }

        pointsUsed = pointsToRedeem;
        finalTotalWithDiscount = total - pointsUsed;
    }

    const salonRewardPointsAmount = await (async () => {
        const rewardService = await import('./reward.service.js');
        // Preview points (optional, but good to store expected points). 
        // We calculate this for storage in 'earned' but actual crediting happens on delivery.
        return await rewardService.calculatePoints(userId, finalTotalWithDiscount, normalizedPaymentMethod, pointsUsed, null, orderItems);
    })();

    const orderNumber = `ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    const order = await Order.create({
        orderNumber,
        customerId: userId,
        agentId,
        items: orderItems,
        subtotal,
        tax,
        shippingCost,
        total: finalTotalWithDiscount,
        pointsUsed,
        shippingAddress: shippingAddress || null,
        paymentMethod: normalizedPaymentMethod,
        paymentStatus: finalTotalWithDiscount === 0 ? 'PAID' : 'UNPAID',
        status: (finalTotalWithDiscount > 0 && normalizedPaymentMethod !== 'COD') ? 'PAYMENT_PENDING' : (finalTotalWithDiscount === 0 ? 'PAID' : 'PENDING'),
        agentCommission: {
            rate: commissionRate,
            amount: agentCommissionAmount,
            isCredited: false
        },
        salonRewardPoints: {
            earned: salonRewardPointsAmount,
            redeemed: pointsUsed,
            isCredited: false
        },
        timeline: [{ status: (finalTotalWithDiscount > 0 && normalizedPaymentMethod !== 'COD') ? 'PAYMENT_PENDING' : 'PENDING', note: `Order created - ${pointsUsed > 0 ? `Redeemed ${pointsUsed} points. ` : ''}Payment Method: ${normalizedPaymentMethod}` }]
    });

    // NEW LOGIC: Update user profile with this shipping address
    try {
        const user = await User.findById(userId);
        if (user && shippingAddress) {
            if (user.role === 'SALON_OWNER') {
                const SalonOwnerProfile = (await import('../models/SalonOwnerProfile.js')).default;
                let profile = await SalonOwnerProfile.findOne({ userId });
                if (!profile) profile = new SalonOwnerProfile({ userId });

                const newAddr = {
                    street: shippingAddress.street,
                    city: shippingAddress.city,
                    state: shippingAddress.state,
                    zip: shippingAddress.zip,
                    phone: shippingAddress.phone || user.phone,
                    isDefault: true
                };

                if (profile.shippingAddresses && profile.shippingAddresses.length > 0) {
                    // Update the first address (usually default)
                    Object.assign(profile.shippingAddresses[0], newAddr);
                    profile.markModified('shippingAddresses');
                } else {
                    profile.shippingAddresses = [newAddr];
                }
                await profile.save();
            } else if (user.role === 'AGENT') {
                const AgentProfile = (await import('../models/AgentProfile.js')).default;
                await AgentProfile.findOneAndUpdate(
                    { userId },
                    { 
                        $set: { 
                            'address.street': shippingAddress.street,
                            'address.city': shippingAddress.city,
                            'address.state': shippingAddress.state,
                            'address.zip': shippingAddress.zip,
                            'address.country': 'India' 
                        } 
                    },
                    { upsert: true }
                );
            } else if (user.role === 'ADMIN') {
                const AdminProfile = (await import('../models/AdminProfile.js')).default;
                await AdminProfile.findOneAndUpdate(
                    { userId },
                    { 
                        $set: { 
                            'address.street': shippingAddress.street,
                            'address.city': shippingAddress.city,
                            'address.state': shippingAddress.state,
                            'address.zip': shippingAddress.zip,
                            'address.country': 'India' 
                        } 
                    },
                    { upsert: true }
                );
            }
        }
    } catch (profileErr) {
        console.warn('Failed to auto-update profile address:', profileErr.message);
    }

    if (order.status === 'PAYMENT_PENDING') {
        return order;
    }

    if (salonRewardPointsAmount > 0) {
        const rewardService = await import('./reward.service.js');
        await rewardService.lockOrderRewards(order._id);
    }

    // Execute Redemption (Deduct points)
    if (pointsUsed > 0) {
        const rewardService = await import('./reward.service.js');
        await rewardService.executeRedemption(userId, order._id, pointsUsed);
    }

    // Clear Cart (isPurchase = true to keep stock decremented)
    try {
        const cartService = await import('./cart.service.js');
        await cartService.clearCart(userId, true);
    } catch (cartErr) {
        console.warn('Failed to clear cart after order creation:', cartErr.message);
    }

    await notificationService.createNotification({
        userId: userId,
        title: 'Order Created',
        description: `Your order ${order.orderNumber} has been successfully placed.`,
        type: 'ORDER'
    });

    if (agentId) {
        await notificationService.createNotification({
            userId: agentId,
            title: 'New Order Assigned',
            description: `New order ${order.orderNumber} has been placed with your referral code.`,
            type: 'ORDER'
        });
    }

    // Admin Notification for New Order
    await notificationService.notifyAdmins({
        title: 'New Order Received',
        description: `Order ${order.orderNumber} for ₹${order.total} has been placed.`,
        type: 'ORDER',
        priority: 'MEDIUM',
        metadata: { orderId: order._id }
    });

    return order;
};

export const getMyOrders = async (userId, filters = {}) => {
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 20;
    const query = { customerId: userId, status: { $ne: 'PAYMENT_PENDING' } };

    const total = await Order.countDocuments(query);
    const orders = await Order.find(query)
        .populate('agentId', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit);

    return {
        orders: orders, // Harmonized key
        count: total,
        page: page,
        limit: limit
    };
};

export const getMyOrderById = async (userId, orderId) => {
    const order = await Order.findOne({ _id: orderId, customerId: userId })
        .populate('agentId', 'firstName lastName email');
    if (!order) {
        const error = new Error('Order not found');
        error.statusCode = 404;
        throw error;
    }
    return order;
};

export const getAssignedOrders = async (agentId, filters = {}) => {
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 20;
    const query = { agentId, status: { $ne: 'PAYMENT_PENDING' } };

    const total = await Order.countDocuments(query);
    const orders = await Order.find(query)
        .populate('customerId', 'firstName lastName email')
        .populate('agentId', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit);

    return {
        assignedOrders: orders,
        orders: orders, // Harmonized key
        count: total,
        page: page,
        limit: limit
    };
};

export const assignAgent = async (orderId, agentId) => {
    const order = await Order.findById(orderId);
    if (!order) throw new Error('Order not found');

    order.agentId = agentId || null;
    order.timeline.push({ status: 'AGENT_ASSIGNED', note: `Agent assigned: ${agentId}` });
    await order.save();
    return order;
};

export const getAgentOrders = async (agentId) => {
    return await Order.find({ agentId: agentId })
        .populate('customerId', 'firstName lastName email')
        .sort({ createdAt: -1 });
};

export const getAllOrders = async (filters = {}) => {
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 20;

    const query = {};
    if (filters.status && filters.status !== 'All') {
        query.status = filters.status;
    } else {
        query.status = { $ne: 'PAYMENT_PENDING' };
    }
    if (filters.search) {
        query.orderNumber = new RegExp(filters.search, 'i');
    }

    const total = await Order.countDocuments(query);
    const orders = await Order.find(query)
        .populate('customerId', 'firstName lastName email salonOwnerProfile.salonName')
        .populate('agentId', 'firstName lastName email')
        .populate({
            path: 'items.productId',
            select: 'sku hsnCode weight'
        })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit);

    return {
        allOrders: orders,
        orders: orders, // Harmonized key
        count: total,
        page: page,
        limit: limit
    };
};

export const finalizeOrder = async (orderId) => {
    let order;
    await withTransaction(null, async (session) => {
        order = await Order.findById(orderId).session(session);
        if (!order) throw new Error('Order not found');
        if (order.paymentStatus !== 'PAID') return;

        if (order.status === 'PAYMENT_PENDING' || order.status === 'PENDING') {
            order.status = 'PAID';
            order.timeline.push({
                status: 'PAID',
                note: 'Online payment verified. Order finalized.'
            });
            await order.save({ session });
        }
        if (!['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED'].includes(order.status)) return;

        const rewardService = await import('./reward.service.js');
        await rewardService.lockOrderRewards(order._id, session);
        if (order.pointsUsed > 0) {
            await rewardService.executeRedemption(order.customerId, order._id, order.pointsUsed, session);
        }
    });
    if (!order) throw new Error('Order not found');
    if (order.paymentStatus !== 'PAID' ||
        !['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED'].includes(order.status)) {
        return order;
    }

    // Clear Cart
    try {
        const cartService = await import('./cart.service.js');
        await cartService.clearCart(order.customerId, true);
    } catch (cartErr) {
        console.warn('Failed to clear cart after order finalization:', cartErr.message);
    }

    // Notifications
    await notificationService.createNotification({
        userId: order.customerId,
        title: 'Order Confirmed',
        description: `Your order ${order.orderNumber} has been successfully placed and paid.`,
        type: 'ORDER',
        dedupeKey: `order-confirmed:${order._id}:customer`
    });

    if (order.agentId) {
        await notificationService.createNotification({
            userId: order.agentId,
            title: 'New Order Confirmed',
            description: `A new order ${order.orderNumber} has been placed via your referral.`,
            type: 'ORDER',
            dedupeKey: `order-confirmed:${order._id}:agent`
        });
    }

    await notificationService.notifyAdmins({
        title: 'New Online Order Received',
        description: `Order ${order.orderNumber} for ₹${order.total} has been paid and confirmed.`,
        type: 'ORDER',
        priority: 'MEDIUM',
        metadata: { orderId: order._id },
        dedupeKey: `order-confirmed:${order._id}:admin`
    });

    return order;
};

export const cancelPendingOrder = async (orderId) => {
    const order = await Order.findById(orderId);
    if (!order || order.status !== 'PAYMENT_PENDING') return;
    return updateOrderStatus(orderId, 'CANCELLED');
};

export const updateOrderStatus = async (orderId, status, adminId = null) => {
    const allowedStatuses = [
        'PAYMENT_PENDING', 'PENDING', 'PAID', 'PROCESSING', 'SHIPPED',
        'DELIVERED', 'COMPLETED', 'CANCELLED'
    ];
    if (!allowedStatuses.includes(status)) throw new Error('Invalid order status.');

    let order;
    let changed = false;
    await withTransaction(null, async (session) => {
        order = await Order.findById(orderId).session(session);
        if (!order) throw new Error('Order not found');
        if (order.status === status) return;
        if (!canTransitionOrderStatus(order.status, status)) {
            throw new Error(`An order in ${order.status} cannot transition to ${status}.`);
        }
        if (status === 'PAID' && order.paymentStatus !== 'PAID') {
            throw new Error('An order can only enter Paid after its payment is verified.');
        }

        order.status = status;
        order.timeline.push({
            status,
            note: `Status updated to ${status}`,
            ...(adminId ? { actorId: adminId } : {})
        });
        await order.save({ session });
        changed = true;

        if (status === 'DELIVERED' || status === 'COMPLETED') {
            const rewardService = await import('./reward.service.js');
            await rewardService.processOrderDeliveryRewards(order._id, session);
            const commissionService = await import('./commission.service.js');
            await commissionService.calculateCommission(order, session);
        }

        if (status === 'CANCELLED') {
            await reverseOrderFinancialBenefits(order, session);
            if (!order.stockRestored) {
                for (const item of order.items) {
                    const stockRestoration = await Product.updateOne(
                        { _id: item.productId },
                        { $inc: { inventoryCount: item.quantity } },
                        { session }
                    );
                    if (!stockRestoration.modifiedCount) {
                        throw new Error('Could not restore stock for a cancelled order item.');
                    }
                }
                order.stockRestored = true;
                await order.save({ session });
            }
        }
    });

    if (changed) {
        if (status === 'CANCELLED' && order.agentId) {
            const commissionService = await import('./commission.service.js');
            await commissionService.syncAgentStats(order.agentId);
        }
        await notificationService.createNotification({
            userId: order.customerId,
            title: `Order ${status}`,
            description: `Your order ${order.orderNumber} status has been updated to ${status}.`,
            type: 'ORDER',
            dedupeKey: `order-status:${order._id}:${status}:customer`
        });

        if (status === 'CANCELLED' && order.agentId) {
            await notificationService.createNotification({
                userId: order.agentId,
                title: 'Order Cancelled',
                description: `Order ${order.orderNumber} assigned to you has been cancelled.`,
                type: 'ORDER',
                dedupeKey: `order-status:${order._id}:${status}:agent`
            });
        }
    }
    const refreshedOrder = await Order.findById(order._id);
    if (changed && ['DELIVERED', 'COMPLETED'].includes(status) &&
        refreshedOrder?.salonRewardPoints?.isCredited) {
        await notificationService.createNotification({
            userId: refreshedOrder.customerId,
            title: 'Rewards Earned!',
            description: `You've earned ${refreshedOrder.salonRewardPoints.earned} points from your order.`,
            type: 'REWARD',
            dedupeKey: `rewards-earned:${refreshedOrder._id}`
        });
    }
    return refreshedOrder;
};

export const reverseOrderFinancialBenefits = async (order, session = null) => {
    const rewardService = await import('./reward.service.js');
    if (order.pointsUsed > 0) await rewardService.reverseRedemption(order._id, session);
    if (order.salonRewardPoints?.earned > 0) {
        await rewardService.reverseOrderRewards(order._id, session);
    }
    const commissionService = await import('./commission.service.js');
    await commissionService.deductCommission(order, session);
};

export const reopenCancelledOrder = async (orderId, adminId) => {
    let order;
    await withTransaction(null, async (session) => {
        const cancelledOrder = await Order.findById(orderId).session(session);
        if (!cancelledOrder) throw new Error('Order not found.');
        const targetStatus = getReopenStatus(cancelledOrder);
        if (cancelledOrder.pointsUsed > 0) {
            throw new Error('Orders redeemed with reward points require a separate reward recovery workflow.');
        }
        if (targetStatus === 'PAID' && cancelledOrder.paymentStatus !== 'PAID') {
            throw new Error('Payment history does not support reopening this order as Paid.');
        }

        if (cancelledOrder.stockRestored) {
            const quantitiesByProduct = new Map();
            for (const item of cancelledOrder.items) {
                const productId = item.productId.toString();
                quantitiesByProduct.set(
                    productId,
                    (quantitiesByProduct.get(productId) || 0) + item.quantity
                );
            }
            for (const [productId, quantity] of quantitiesByProduct) {
                const stockReservation = await Product.updateOne(
                    { _id: productId, inventoryCount: { $gte: quantity } },
                    { $inc: { inventoryCount: -quantity } },
                    { session }
                );
                if (!stockReservation.modifiedCount) {
                    throw new Error('Insufficient stock is available to reopen this order.');
                }
            }
        }

        order = await Order.findOneAndUpdate(
            { _id: cancelledOrder._id, status: 'CANCELLED', stockRestored: cancelledOrder.stockRestored },
            {
                $set: { status: targetStatus, stockRestored: false },
                $push: {
                    timeline: {
                        status: targetStatus,
                        note: `Order reopened by admin${adminId ? ` ${adminId}` : ''}; restored to its prior ${targetStatus} state.`,
                        ...(adminId ? { actorId: adminId } : {})
                    }
                }
            },
            { new: true, runValidators: true, session }
        );
        if (!order) throw new Error('Order changed concurrently; refresh and try again.');

        const rewardService = await import('./reward.service.js');
        await rewardService.lockOrderRewards(order._id, session);
    });
    return Order.findById(order._id);
};

export const confirmCodCollection = async (orderId, adminId) => {
    let order;
    await withTransaction(null, async (session) => {
        const currentOrder = await Order.findById(orderId).session(session);
        if (!currentOrder) throw new Error('Order not found.');
        if (currentOrder.paymentMethod !== 'COD') {
            throw new Error('Only Cash on Delivery orders can use COD collection confirmation.');
        }
        if (!['DELIVERED', 'COMPLETED'].includes(currentOrder.status)) {
            throw new Error('COD collection can only be confirmed after delivery.');
        }
        if (currentOrder.paymentStatus === 'PAID') {
            order = currentOrder;
            return;
        }
        if (currentOrder.paymentStatus !== 'UNPAID') {
            throw new Error('This COD payment is not in an eligible unpaid state.');
        }

        order = await Order.findOneAndUpdate(
            { _id: currentOrder._id, paymentStatus: 'UNPAID', status: currentOrder.status },
            {
                $set: {
                    paymentStatus: 'PAID',
                    'paymentDetails.codCollectionConfirmedAt': new Date(),
                    'paymentDetails.codCollectionConfirmedBy': adminId
                },
                $push: {
                    timeline: {
                        status: 'COD_PAYMENT_CONFIRMED',
                        note: 'COD collection verified by an admin.',
                        actorId: adminId
                    }
                }
            },
            { new: true, runValidators: true, session }
        );
        if (!order) throw new Error('COD payment changed concurrently; refresh and try again.');

        const rewardService = await import('./reward.service.js');
        await rewardService.processOrderDeliveryRewards(order._id, session);
        const commissionService = await import('./commission.service.js');
        await commissionService.calculateCommission(order, session);
    });
    const refreshedOrder = await Order.findById(order._id);
    if (refreshedOrder?.salonRewardPoints?.isCredited) {
        await notificationService.createNotification({
            userId: refreshedOrder.customerId,
            title: 'Rewards Earned!',
            description: `You've earned ${refreshedOrder.salonRewardPoints.earned} points from your order.`,
            type: 'REWARD',
            dedupeKey: `rewards-earned:${refreshedOrder._id}`
        });
    }
    return refreshedOrder;
};

export const markOrderRefunded = async (orderId) => {
    let order;
    await withTransaction(null, async (session) => {
        order = await Order.findById(orderId).session(session);
        if (!order) throw new Error('Order not found.');
        if (order.paymentStatus !== 'REFUNDED') {
            throw new Error('Order cannot be marked refunded before payment refund confirmation.');
        }
        if (order.status !== 'REFUNDED') {
            order.status = 'REFUNDED';
            order.timeline.push({ status: 'REFUNDED', note: 'Full refund confirmed by payment provider.' });
            await order.save({ session });
        }
        await reverseOrderFinancialBenefits(order, session);
    });
    if (order.agentId) {
        const commissionService = await import('./commission.service.js');
        await commissionService.syncAgentStats(order.agentId);
    }
    return Order.findById(order._id);
};

export const getUnreadOrdersCount = async () => {
    return await Order.countDocuments({ isAdminViewed: false });
};

export const markOrdersAsViewed = async () => {
    return await Order.updateMany({ isAdminViewed: false }, { isAdminViewed: true });
};
