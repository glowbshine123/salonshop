import mongoose from 'mongoose';
import SalonOwnerProfile from '../models/SalonOwnerProfile.js';
import Order from '../models/Order.js';
import RewardLedger from '../models/RewardLedger.js';
import RewardTransaction from '../models/RewardTransaction.js';
import * as notificationService from './notification.service.js';
import SystemSettings from '../models/SystemSettings.js';
import { isSuccessfulRewardOrder, successfulRewardPaymentFilter } from '../utils/reward.util.js';

const getRewardConfig = async () => {
    let settings = await SystemSettings.findOne();
    if (!settings || !settings.rewardConfig) {
        return {
            maxRedemptionPercentage: 50,
            minOrderAmountForRewards: 1000
        };
    }
    return settings.rewardConfig;
};

// --- 8. GET REWARD DATA (API Support) ---
export const syncRewardStats = async (userId) => {
    const profile = await SalonOwnerProfile.findOne({ userId });
    if (!profile) return null;
    const successfulCount = await getSuccessfulOrderCount(userId);
    return {
        lastRedemptionEligibleCount: profile.rewardPoints?.ordersCountAtLastRedemption || 0,
        totalEligible: successfulCount
    };
};

export const getRewardWallet = async (userId) => {
    await processExpiredRewards();
    // Always sync first to ensure accuracy
    await syncRewardStats(userId);

    const profile = await SalonOwnerProfile.findOne({ userId }).select('rewardPoints');
    if (!profile) return null;

    // Get active ledgers for detailed breakdown
    const activeLedgers = await RewardLedger.find({
        userId,
        status: 'ACTIVE',
        pointsRemaining: { $gt: 0 }
    }).sort({ expiresAt: 1 });

    // Check unlocking status
    const isUnlocked = await isRedemptionUnlocked(userId);
    const eligibleCount = await getSuccessfulOrderCount(userId);
    const lastRedemptionCount = profile.rewardPoints?.ordersCountAtLastRedemption || 0;
    const ordersSinceLastRedemption = Math.max(0, eligibleCount - lastRedemptionCount);
    const redeemed = await RewardTransaction.aggregate([
        { $match: { userId: profile.userId, type: 'REWARD_REDEEMED', status: 'COMPLETED' } },
        { $group: { _id: null, amount: { $sum: '$amount' } } }
    ]);
    const expired = await RewardTransaction.aggregate([
        { $match: { userId: profile.userId, type: 'REWARD_EXPIRED', status: 'COMPLETED' } },
        { $group: { _id: null, amount: { $sum: '$amount' } } }
    ]);

    return {
        balance: profile.rewardPoints?.available || 0,
        locked: profile.rewardPoints?.locked || 0,
        lifetimeEarned: profile.rewardPoints?.totalLifetimeEarned || 0,
        redeemed: redeemed[0]?.amount || 0,
        expired: expired[0]?.amount || 0,
        pending: profile.rewardPoints?.locked || 0,
        isUnlocked,
        deliveredOrdersCount: eligibleCount, // Frontend expects this for progress bar
        ordersSinceLastRedemption,
        ordersNeededForUnlock: Math.max(0, 3 - ordersSinceLastRedemption),
        expiringSoon: activeLedgers.slice(0, 3) // Return top 3 expiring batches
    };
};

export const getRewardTransactions = async (userId, page = 1, limit = 20) => {
    const safePage = Number.isInteger(Number(page)) && Number(page) > 0 ? Number(page) : 1;
    const safeLimit = Number.isInteger(Number(limit)) ? Math.min(100, Math.max(1, Number(limit))) : 20;
    const skip = (safePage - 1) * safeLimit;

    // Filter for REWARD types
    const query = {
        userId,
        type: { $in: ['REWARD_EARNED', 'REWARD_REDEEMED', 'REWARD_EXPIRED', 'REWARD_LOCKED', 'REWARD_UNLOCKED'] }
    };

    const total = await RewardTransaction.countDocuments(query);
    const transactions = await RewardTransaction.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .populate('orderId', 'orderNumber total');

    return {
        transactions,
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit))
    };
};

// --- HELPER: Get Delivered Order Count (Any active order - for first order detection) ---
export const getDeliveredOrderCount = async (userId, excludeOrderId = null) => {
    return await getSuccessfulOrderCount(userId, excludeOrderId);
};

export const getSuccessfulOrderCount = async (userId, excludeOrderId = null, session = null) => {
    const query = {
        customerId: userId,
        status: { $in: ['DELIVERED', 'COMPLETED'] },
        ...successfulRewardPaymentFilter
    };
    if (excludeOrderId) {
        query._id = { $ne: excludeOrderId };
    }
    const countQuery = Order.countDocuments(query);
    if (session) countQuery.session(session);
    return await countQuery;
};

export const getEligibleOrderCount = async (userId) => {
    return await getSuccessfulOrderCount(userId);
};

// --- 1. CALCULATE POINTS (Preview) ---
export const calculatePoints = async (userId, orderTotal, paymentMethod, pointsRedeemed = 0, currentOrderId = null, items = []) => {
    // Global Rule: No Rewards if Points were Redeemed
    if (pointsRedeemed > 0) return 0;

    const deliveredCount = await getDeliveredOrderCount(userId, currentOrderId);
    const isFirstOrder = deliveredCount === 0;

    const normalizedPaymentMethod = (paymentMethod || '').toUpperCase();
    const isCodOrPostPaid = normalizedPaymentMethod === 'COD' || normalizedPaymentMethod === 'POSTPAID' || normalizedPaymentMethod === 'POST PAID';
    const isPrepaid = !isCodOrPostPaid;

    const config = await getRewardConfig();
    const defaultRewardPercentage = config.defaultRewardPercentage || 10;

    // Fetch items from order if not provided but orderId exists
    let calculationItems = items || [];
    if (calculationItems.length === 0 && currentOrderId) {
        const order = await Order.findById(currentOrderId).populate('items.productId');
        if (order) {
            calculationItems = order.items;
        }
    }

    if (calculationItems && calculationItems.length > 0) {
        let totalPoints = 0;

        for (const item of calculationItems) {
            const product = item.productId && item.productId.name ? item.productId : await import('../models/Product.js').then(m => m.default.findById(item.productId));

            const itemRewardPercentage = (product && product.rewardPercentage !== undefined)
                ? product.rewardPercentage
                : defaultRewardPercentage;

            const itemTotal = (item.priceAtPurchase || item.price || 0) * (item.quantity || 1);

            let pointsForItem = 0;
            if (isFirstOrder) {
                pointsForItem = Math.floor(itemTotal * (itemRewardPercentage / 100));
            } else if (orderTotal >= config.minOrderAmountForRewards && isPrepaid) {
                pointsForItem = Math.floor(itemTotal * (itemRewardPercentage / 100));
            }

            totalPoints += pointsForItem;
        }
        return totalPoints;
    }

    if (isFirstOrder) {
        return Math.floor(orderTotal * (defaultRewardPercentage / 100));
    }

    if (orderTotal >= config.minOrderAmountForRewards && isPrepaid) {
        return Math.floor(orderTotal * (defaultRewardPercentage / 100));
    }

    return 0;
};

// --- 1.5 LOCK POINTS (On Checkout) ---
export const lockOrderRewards = async (orderId) => {
    const order = await Order.findById(orderId);
    if (!order || !order.customerId || !order.salonRewardPoints || order.salonRewardPoints.earned <= 0) return;

    const pointsToLock = order.salonRewardPoints.earned;
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const existing = await RewardTransaction.findOne({
                orderId: order._id,
                type: { $in: ['REWARD_EARNED', 'REWARD_LOCKED'] }
            }).session(session);
            if (existing) return;

            await SalonOwnerProfile.findOneAndUpdate(
                { userId: order.customerId },
                { $inc: { 'rewardPoints.locked': pointsToLock } },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );
            await RewardTransaction.create([{
                userId: order.customerId,
                orderId: order._id,
                type: 'REWARD_LOCKED',
                amount: pointsToLock,
                status: 'PENDING',
                description: `Rewards locked pending delivery for order #${order.orderNumber}`,
                timeline: [{ status: 'PENDING', note: 'Rewards Locked' }]
            }], { session });
        });
    } finally {
        await session.endSession();
    }
};

// --- 2. EARN POINTS (On Delivery) ---
export const processOrderDeliveryRewards = async (orderId) => {
    const session = await mongoose.startSession();
    let rewardNotice;
    try {
        await session.withTransaction(async () => {
            const order = await Order.findById(orderId).session(session);
            if (!order || !order.customerId || !isSuccessfulRewardOrder(order)) return;
            if (order.salonRewardPoints?.isCredited) return;
            if (!order.salonRewardPoints) order.salonRewardPoints = { earned: 0, isCredited: false };

            const existingLedger = await RewardLedger.findOne({ orderId: order._id }).session(session);
            if (existingLedger) {
                order.salonRewardPoints.isCredited = true;
                await order.save({ session });
                return;
            }

            const pointsToEarn = Number(order.salonRewardPoints?.earned || 0);
            if (pointsToEarn <= 0) {
                order.salonRewardPoints.isCredited = true;
                await order.save({ session });
                return;
            }

            const expiryDate = new Date();
            expiryDate.setMonth(expiryDate.getMonth() + 4);
            await RewardLedger.create([{
                userId: order.customerId,
                orderId: order._id,
                pointsEarned: pointsToEarn,
                pointsRemaining: pointsToEarn,
                status: 'ACTIVE',
                expiresAt: expiryDate,
                activatedAt: new Date()
            }], { session });

            const profile = await SalonOwnerProfile.findOneAndUpdate(
                { userId: order.customerId },
                { $setOnInsert: { userId: order.customerId } },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );
            if (!profile.rewardPoints) profile.rewardPoints = {};
            profile.rewardPoints.locked = Math.max(0, (profile.rewardPoints?.locked || 0) - pointsToEarn);
            profile.rewardPoints.available = (profile.rewardPoints?.available || 0) + pointsToEarn;
            profile.rewardPoints.totalLifetimeEarned = (profile.rewardPoints?.totalLifetimeEarned || 0) + pointsToEarn;
            await profile.save({ session });

            let transaction = await RewardTransaction.findOne({
                orderId: order._id,
                type: { $in: ['REWARD_EARNED', 'REWARD_LOCKED'] }
            }).session(session);
            if (transaction) {
                transaction.type = 'REWARD_EARNED';
                transaction.status = 'COMPLETED';
                transaction.expiresAt = expiryDate;
                transaction.description = `Earned rewards for order #${order.orderNumber}`;
                transaction.timeline.push({ status: 'COMPLETED', note: 'Rewards Earned and Unlocked' });
                await transaction.save({ session });
            } else {
                await RewardTransaction.create([{
                    userId: order.customerId,
                    orderId: order._id,
                    type: 'REWARD_EARNED',
                    amount: pointsToEarn,
                    status: 'COMPLETED',
                    expiresAt: expiryDate,
                    description: `Earned rewards for order #${order.orderNumber}`,
                    timeline: [{ status: 'COMPLETED', note: 'Rewards Earned and Unlocked' }]
                }], { session });
            }

            order.salonRewardPoints.isCredited = true;
            await order.save({ session });
            rewardNotice = { userId: order.customerId, pointsToEarn, orderId: order._id };
        });
    } finally {
        await session.endSession();
    }

    if (rewardNotice) {
        await notificationService.createNotification({
            userId: rewardNotice.userId,
            title: 'Rewards Earned!',
            description: `You've earned ${rewardNotice.pointsToEarn} points from your recent order. They will expire in 4 months.`,
            type: 'REWARD',
            metadata: { orderId: rewardNotice.orderId }
        });
    }
};

// --- 3. CHECK UNLOCK STATUS ---
export const isRedemptionUnlocked = async (userId) => {
    const profile = await SalonOwnerProfile.findOne({ userId }).select('rewardPoints');
    if (!profile) return false;

    const successfulCount = await getSuccessfulOrderCount(userId);
    const lastRedemptionCount = profile.rewardPoints?.ordersCountAtLastRedemption || 0;

    // Exactly three successful subsequent orders are required after each redemption.
    const ordersSinceLastRedemption = Math.max(0, successfulCount - lastRedemptionCount);
    return ordersSinceLastRedemption >= 3;
};

// --- 4. REDEEM POINTS (Validation & Calculation) ---
export const validateRedemption = async (userId, pointsRequested, orderTotal, paymentMethod) => {
    if (!pointsRequested || pointsRequested <= 0) return { pointsToRedeem: 0, error: null };

    await processExpiredRewards();
    const isUnlocked = await isRedemptionUnlocked(userId);
    if (!isUnlocked) return { pointsToRedeem: 0, error: "Reward redemption is locked until you complete 3 delivered orders." };

    const config = await getRewardConfig();
    const maxRedeemable = Math.floor(orderTotal * (config.maxRedemptionPercentage / 100));
    if (pointsRequested > maxRedeemable) {
        return {
            pointsToRedeem: 0,
            error: `You can only redeem up to ${maxRedeemable} points (${config.maxRedemptionPercentage}% of order value).`
        };
    }

    const profile = await SalonOwnerProfile.findOne({ userId });
    if (!profile || (profile.rewardPoints?.available || 0) < pointsRequested) {
        return { pointsToRedeem: 0, error: "Insufficient reward balance." };
    }

    return { pointsToRedeem: pointsRequested, error: null };
};

// --- 5. FINALIZE REDEMPTION (Execute Deduction) ---
export const executeRedemption = async (userId, orderId, pointsUsed) => {
    if (pointsUsed <= 0) return;

    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const existingTransaction = await RewardTransaction.findOne({
                orderId,
                type: 'REWARD_REDEEMED'
            }).session(session);
            if (existingTransaction?.status === 'COMPLETED') return;
            if (existingTransaction?.status === 'CANCELLED') {
                throw new Error('Redemption for this order has already been reversed.');
            }

            const profile = await SalonOwnerProfile.findOne({ userId }).session(session);
            if (!profile || (profile.rewardPoints?.available || 0) < pointsUsed) {
                throw new Error('Insufficient reward balance.');
            }

            const currentEligibleCount = await getSuccessfulOrderCount(userId, null, session);
            const previousCount = profile.rewardPoints?.ordersCountAtLastRedemption || 0;
            const balanceUpdate = await SalonOwnerProfile.updateOne(
                { userId, 'rewardPoints.available': { $gte: pointsUsed } },
                {
                    $inc: { 'rewardPoints.available': -pointsUsed },
                    $set: { 'rewardPoints.ordersCountAtLastRedemption': currentEligibleCount }
                },
                { session }
            );
            if (!balanceUpdate.modifiedCount) throw new Error('Insufficient reward balance.');

            let remainingToDeduct = pointsUsed;
            const activeLedgers = await RewardLedger.find({
                userId,
                status: 'ACTIVE',
                pointsRemaining: { $gt: 0 }
            }).sort({ expiresAt: 1 }).session(session);

            for (const ledger of activeLedgers) {
                if (remainingToDeduct <= 0) break;
                const deduction = Math.min(ledger.pointsRemaining, remainingToDeduct);
                ledger.pointsRemaining -= deduction;
                if (ledger.pointsRemaining === 0) ledger.status = 'FULLY_REDEEMED';
                await ledger.save({ session });
                remainingToDeduct -= deduction;
            }
            if (remainingToDeduct > 0) throw new Error('Reward ledger balance is inconsistent.');

            await Order.findByIdAndUpdate(orderId, {
                'salonRewardPoints.currentOrdersCountAtLastRedemption': currentEligibleCount,
                'salonRewardPoints.previousOrdersCountAtLastRedemption': previousCount
            }, { session });

            await RewardTransaction.create([{
                userId,
                orderId,
                type: 'REWARD_REDEEMED',
                amount: pointsUsed,
                status: 'COMPLETED',
                description: `Redeemed ${pointsUsed} points for order #${orderId}`,
                timeline: [{ status: 'COMPLETED', note: 'Points Deducted' }]
            }], { session });
        });
    } finally {
        await session.endSession();
    }
};

export const reverseLockedRewards = async (orderId) => {
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const order = await Order.findById(orderId).session(session);
            if (!order || !order.customerId || !order.salonRewardPoints || order.salonRewardPoints.earned <= 0) return;

            const transaction = await RewardTransaction.findOne({
                orderId: order._id,
                type: { $in: ['REWARD_EARNED', 'REWARD_LOCKED'] }
            }).session(session);
            if (!transaction || transaction.status === 'CANCELLED') return;

            const profile = await SalonOwnerProfile.findOne({ userId: order.customerId }).session(session);
            if (profile) {
                profile.rewardPoints.locked = Math.max(
                    0,
                    (profile.rewardPoints?.locked || 0) - order.salonRewardPoints.earned
                );
                await profile.save({ session });
            }
            transaction.status = 'CANCELLED';
            transaction.timeline.push({ status: 'CANCELLED', note: 'Order Cancelled - Rewards Reversed' });
            await transaction.save({ session });
        });
    } finally {
        await session.endSession();
    }
};

// --- 6. REVERSE REDEMPTION (On Refund/Cancel) ---
export const reverseRedemption = async (orderId) => {
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const order = await Order.findById(orderId).session(session);
            if (!order || !order.pointsUsed || order.pointsUsed <= 0) return;

            const transaction = await RewardTransaction.findOne({
                orderId: order._id,
                type: 'REWARD_REDEEMED'
            }).session(session);
            if (!transaction || transaction.status === 'CANCELLED') return;

            const pointsToRefund = transaction.amount;
            const expiryDate = new Date();
            expiryDate.setMonth(expiryDate.getMonth() + 4);

            await SalonOwnerProfile.findOneAndUpdate(
                { userId: order.customerId },
                { $inc: { 'rewardPoints.available': pointsToRefund } },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );
            await RewardLedger.create([{
                userId: order.customerId,
                orderId: order._id,
                pointsEarned: pointsToRefund,
                pointsRemaining: pointsToRefund,
                status: 'ACTIVE',
                expiresAt: expiryDate,
                activatedAt: new Date()
            }], { session });

            transaction.status = 'CANCELLED';
            transaction.timeline.push({ status: 'CANCELLED', note: 'Order Cancelled - Points Refunded' });
            await transaction.save({ session });
            await RewardTransaction.create([{
                userId: order.customerId,
                orderId: order._id,
                type: 'REWARD_EARNED',
                amount: pointsToRefund,
                status: 'COMPLETED',
                expiresAt: expiryDate,
                description: `Points returned from cancelled order #${order.orderNumber}`,
                timeline: [{ status: 'COMPLETED', note: 'Redeemed points returned' }]
            }], { session });

            if (order.salonRewardPoints?.previousOrdersCountAtLastRedemption !== undefined) {
                const profile = await SalonOwnerProfile.findOne({ userId: order.customerId }).session(session);
                if (profile && profile.rewardPoints?.ordersCountAtLastRedemption === order.salonRewardPoints.currentOrdersCountAtLastRedemption) {
                    profile.rewardPoints.ordersCountAtLastRedemption = order.salonRewardPoints.previousOrdersCountAtLastRedemption;
                    await profile.save({ session });
                }
            }
        });
    } finally {
        await session.endSession();
    }
};

// --- 7. EXPIRY CRON LOGIC ---
export const processExpiredRewards = async () => {
    const now = new Date();
    const expiredLedgers = await RewardLedger.find({
        status: 'ACTIVE',
        expiresAt: { $lt: now },
        pointsRemaining: { $gt: 0 }
    }).select('_id');

    let count = 0;
    for (const { _id } of expiredLedgers) {
        const session = await mongoose.startSession();
        let expiryNotice;
        try {
            await session.withTransaction(async () => {
                const ledger = await RewardLedger.findOneAndUpdate(
                    { _id, status: 'ACTIVE', expiresAt: { $lt: now }, pointsRemaining: { $gt: 0 } },
                    { $set: { status: 'EXPIRED' } },
                    { new: true, session }
                );
                if (!ledger) return;

                const amountToExpire = ledger.pointsRemaining;
                ledger.pointsRemaining = 0;
                await ledger.save({ session });
                const profileUpdate = await SalonOwnerProfile.updateOne(
                    { userId: ledger.userId, 'rewardPoints.available': { $gte: amountToExpire } },
                    { $inc: { 'rewardPoints.available': -amountToExpire } },
                    { session }
                );
                if (!profileUpdate.modifiedCount) throw new Error('Reward balance is inconsistent during expiry.');
                await RewardTransaction.create([{
                    userId: ledger.userId,
                    orderId: ledger.orderId,
                    type: 'REWARD_EXPIRED',
                    amount: amountToExpire,
                    status: 'COMPLETED',
                    description: `Points expired from order #${ledger.orderId}`,
                    timeline: [{ status: 'COMPLETED', note: 'Points Expired' }]
                }], { session });
                expiryNotice = { userId: ledger.userId, amountToExpire };
            });
        } finally {
            await session.endSession();
        }

        if (expiryNotice) {
            await notificationService.createNotification({
                userId: expiryNotice.userId,
                title: 'Points Expired',
                description: `Your ${expiryNotice.amountToExpire} reward points expired today.`,
                type: 'REWARD',
                priority: 'HIGH'
            });
            count += 1;
        }
    }
    return count;
};
