import mongoose from 'mongoose';
import SalonOwnerProfile from '../models/SalonOwnerProfile.js';
import Order from '../models/Order.js';
import RewardLedger from '../models/RewardLedger.js';
import RewardTransaction from '../models/RewardTransaction.js';
import * as notificationService from './notification.service.js';
import SystemSettings from '../models/SystemSettings.js';
import {
    isSuccessfulRewardOrder,
    resolveRewardPercentage,
    shouldLockOrderRewards,
    successfulRewardPaymentFilter,
    summarizeRewardWallet
} from '../utils/reward.util.js';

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

const getAvailableLedgerBalance = async (userId, session = null, debtOverride = null) => {
    const balanceQuery = RewardLedger.aggregate([
        { $match: { userId: new mongoose.Types.ObjectId(userId), status: 'ACTIVE', pointsRemaining: { $gt: 0 } } },
        { $group: { _id: null, balance: { $sum: '$pointsRemaining' } } }
    ]);
    if (session) balanceQuery.session(session);
    const [result] = await balanceQuery;
    const profileQuery = SalonOwnerProfile.findOne({ userId }).select('rewardPoints.debt');
    if (session) profileQuery.session(session);
    const profile = await profileQuery;
    return (result?.balance || 0) - (debtOverride ?? profile?.rewardPoints?.debt ?? 0);
};

const getCodOrderIds = async (userId) => (
    Order.find({ customerId: userId, paymentMethod: 'COD' }).distinct('_id')
);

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
    await syncRewardStats(userId);

    const profile = await SalonOwnerProfile.findOne({ userId }).select('rewardPoints');

    // Get active ledgers for detailed breakdown
    const activeLedgers = await RewardLedger.find({
        userId,
        status: 'ACTIVE',
        pointsRemaining: { $gt: 0 }
    }).sort({ expiresAt: 1 }).limit(3);

    // Check unlocking status
    const eligibleCount = await getSuccessfulOrderCount(userId);
    const redemptionProgress = await getRedemptionProgress(userId, profile);
    const isUnlocked = redemptionProgress.ordersSinceLastRedemption >= 3;
    const [availableBalance, transactionTotals, lifetimeTotals] = await Promise.all([
        getAvailableLedgerBalance(userId),
        RewardTransaction.aggregate([
            {
                $match: {
                    userId,
                    type: { $in: ['REWARD_LOCKED', 'REWARD_EARNED', 'REWARD_REDEEMED', 'REWARD_EXPIRED'] },
                    $or: [
                        { type: { $nin: ['REWARD_LOCKED', 'REWARD_UNLOCKED'] } },
                        { orderId: { $nin: await getCodOrderIds(userId) } }
                    ],
                    status: { $in: ['PENDING', 'COMPLETED'] }
                }
            },
            { $group: { _id: { type: '$type', status: '$status' }, amount: { $sum: '$amount' } } }
        ]),
        RewardTransaction.aggregate([
            {
                $match: {
                    userId,
                    type: 'REWARD_EARNED',
                    status: 'COMPLETED',
                    orderId: { $ne: null }
                }
            },
            { $group: { _id: '$orderId', amount: { $max: '$amount' } } },
            { $group: { _id: null, amount: { $sum: '$amount' } } }
        ])
    ]);
    const walletTotals = summarizeRewardWallet({
        availableBalance,
        transactionTotals,
        lifetimeEarned: lifetimeTotals[0]?.amount
    });

    return {
        ...walletTotals,
        isUnlocked,
        deliveredOrdersCount: eligibleCount, // Frontend expects this for progress bar
        ordersSinceLastRedemption: redemptionProgress.ordersSinceLastRedemption,
        ordersNeededForUnlock: Math.max(0, 3 - redemptionProgress.ordersSinceLastRedemption),
        expiringSoon: activeLedgers.slice(0, 3) // Return top 3 expiring batches
    };
};

export const getRewardTransactions = async (userId, page = 1, limit = 20) => {
    const safePage = Number.isInteger(Number(page)) && Number(page) > 0 ? Number(page) : 1;
    const safeLimit = Number.isInteger(Number(limit)) ? Math.min(100, Math.max(1, Number(limit))) : 20;
    const skip = (safePage - 1) * safeLimit;

    // Filter for REWARD types
    const codOrderIds = await getCodOrderIds(userId);
    const query = {
        userId,
        type: {
            $in: [
                'REWARD_EARNED',
                'REWARD_REDEEMED',
                'REWARD_REDEMPTION_REFUNDED',
                'REWARD_REVERSED',
                'REWARD_EXPIRED',
                'REWARD_LOCKED',
                'REWARD_UNLOCKED'
            ]
        },
        $or: [
            { type: { $nin: ['REWARD_LOCKED', 'REWARD_UNLOCKED'] } },
            { orderId: { $nin: codOrderIds } }
        ]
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

export const getPrepaidSuccessfulOrderCount = async (userId, excludeOrderId = null, session = null) => {
    const query = {
        customerId: userId,
        status: { $in: ['DELIVERED', 'COMPLETED'] },
        paymentStatus: 'PAID',
        paymentMethod: { $nin: ['COD', 'POSTPAID'] }
    };
    if (excludeOrderId) query._id = { $ne: excludeOrderId };
    const countQuery = Order.countDocuments(query);
    if (session) countQuery.session(session);
    return countQuery;
};

const getRedemptionProgress = async (userId, profile = null, session = null) => {
    let profileQuery;
    if (!profile) {
        profileQuery = SalonOwnerProfile.findOne({ userId }).select('rewardPoints');
        if (session) profileQuery.session(session);
        profile = await profileQuery;
    }

    const currentCount = await getPrepaidSuccessfulOrderCount(userId, null, session);
    let lastRedemptionCount = profile?.rewardPoints?.prepaidOrdersCountAtLastRedemption;
    if (lastRedemptionCount === undefined || lastRedemptionCount === null) {
        lastRedemptionCount = profile?.rewardPoints?.ordersCountAtLastRedemption ? currentCount : 0;
        if (profile?.rewardPoints?.ordersCountAtLastRedemption) {
            profile.rewardPoints.prepaidOrdersCountAtLastRedemption = currentCount;
            await profile.save(session ? { session } : undefined);
        }
    }

    return {
        currentCount,
        lastRedemptionCount,
        ordersSinceLastRedemption: Math.max(0, currentCount - lastRedemptionCount)
    };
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

            // A blank (null/'') product reward % must fall back to the default, not count as 0%.
            const itemRewardPercentage = resolveRewardPercentage(product?.rewardPercentage, defaultRewardPercentage);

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
    if (!order || !order.customerId || !order.salonRewardPoints ||
        order.salonRewardPoints.earned <= 0 || !shouldLockOrderRewards(order)) return;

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
            const profile = await SalonOwnerProfile.findOneAndUpdate(
                { userId: order.customerId },
                { $setOnInsert: { userId: order.customerId } },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );
            if (!profile.rewardPoints) profile.rewardPoints = {};
            const debtOffset = Math.min(pointsToEarn, profile.rewardPoints.debt || 0);
            profile.rewardPoints.debt = Math.max(0, (profile.rewardPoints.debt || 0) - debtOffset);
            const pointsRemaining = pointsToEarn - debtOffset;
            await RewardLedger.create([{
                userId: order.customerId,
                orderId: order._id,
                pointsEarned: pointsToEarn,
                pointsRemaining,
                status: pointsRemaining > 0 ? 'ACTIVE' : 'FULLY_REDEEMED',
                expiresAt: expiryDate,
                activatedAt: new Date()
            }], { session });

            if (shouldLockOrderRewards(order)) {
                profile.rewardPoints.locked = Math.max(0, (profile.rewardPoints?.locked || 0) - pointsToEarn);
            }
            profile.rewardPoints.available = await getAvailableLedgerBalance(
                order.customerId,
                session,
                profile.rewardPoints.debt || 0
            );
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
                transaction.timeline.push({ status: 'COMPLETED', note: 'Rewards credited' });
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
                    timeline: [{ status: 'COMPLETED', note: 'Rewards credited' }]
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
    const progress = await getRedemptionProgress(userId);
    return progress.ordersSinceLastRedemption >= 3;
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

    const availableBalance = await getAvailableLedgerBalance(userId);
    if (availableBalance < pointsRequested) {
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

            const profile = await SalonOwnerProfile.findOneAndUpdate(
                { userId },
                { $setOnInsert: { userId } },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );
            const availableBalance = await getAvailableLedgerBalance(userId, session);
            if (availableBalance < pointsUsed) {
                throw new Error('Insufficient reward balance.');
            }

            const progress = await getRedemptionProgress(userId, profile, session);
            const currentEligibleCount = progress.currentCount;
            const previousCount = progress.lastRedemptionCount;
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

            profile.rewardPoints.available = availableBalance - pointsUsed;
            profile.rewardPoints.ordersCountAtLastRedemption = currentEligibleCount;
            profile.rewardPoints.prepaidOrdersCountAtLastRedemption = currentEligibleCount;
            await profile.save({ session });

            await Order.findByIdAndUpdate(orderId, {
                'salonRewardPoints.currentOrdersCountAtLastRedemption': currentEligibleCount,
                'salonRewardPoints.previousOrdersCountAtLastRedemption': previousCount,
                'salonRewardPoints.currentPrepaidOrdersCountAtLastRedemption': currentEligibleCount,
                'salonRewardPoints.previousPrepaidOrdersCountAtLastRedemption': previousCount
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

export const reverseOrderRewards = async (orderId) => {
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const order = await Order.findById(orderId).session(session);
            if (!order || !order.customerId || !order.salonRewardPoints || order.salonRewardPoints.earned <= 0) return;

            const transaction = await RewardTransaction.findOne({
                orderId: order._id,
                type: { $in: ['REWARD_EARNED', 'REWARD_LOCKED'] },
                status: { $ne: 'CANCELLED' }
            }).session(session);
            if (!transaction) return;

            const profile = await SalonOwnerProfile.findOneAndUpdate(
                { userId: order.customerId },
                { $setOnInsert: { userId: order.customerId } },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );
            if (profile) {
                if (!profile.rewardPoints) profile.rewardPoints = {};
                if (transaction.type === 'REWARD_LOCKED' && transaction.status === 'PENDING') {
                    profile.rewardPoints.locked = Math.max(
                        0,
                        (profile.rewardPoints.locked || 0) - transaction.amount
                    );
                }

                if (transaction.type === 'REWARD_EARNED' && transaction.status === 'COMPLETED') {
                    const ledger = await RewardLedger.findOne({
                        userId: order.customerId,
                        orderId: order._id,
                        pointsEarned: transaction.amount
                    }).session(session);
                    if (ledger && ledger.status !== 'CANCELLED' && ledger.status !== 'EXPIRED') {
                        const expiredTransaction = await RewardTransaction.findOne({
                            userId: order.customerId,
                            orderId: order._id,
                            type: 'REWARD_EXPIRED',
                            status: 'COMPLETED'
                        }).session(session);
                        let pointsToClawBack = Math.max(0,
                            transaction.amount - ledger.pointsRemaining - (expiredTransaction?.amount || 0));
                        ledger.pointsRemaining = 0;
                        ledger.status = 'CANCELLED';
                        await ledger.save({ session });

                        const otherLedgers = await RewardLedger.find({
                            userId: order.customerId,
                            orderId: { $ne: order._id },
                            status: 'ACTIVE',
                            pointsRemaining: { $gt: 0 }
                        }).sort({ expiresAt: 1 }).session(session);
                        for (const otherLedger of otherLedgers) {
                            if (pointsToClawBack <= 0) break;
                            const deduction = Math.min(otherLedger.pointsRemaining, pointsToClawBack);
                            otherLedger.pointsRemaining -= deduction;
                            if (otherLedger.pointsRemaining === 0) otherLedger.status = 'FULLY_REDEEMED';
                            await otherLedger.save({ session });
                            pointsToClawBack -= deduction;
                        }
                        profile.rewardPoints.debt = (profile.rewardPoints.debt || 0) + pointsToClawBack;
                    }
                    profile.rewardPoints.totalLifetimeEarned = Math.max(
                        0,
                        (profile.rewardPoints.totalLifetimeEarned || 0) - transaction.amount
                    );
                }

                transaction.status = 'CANCELLED';
                transaction.timeline.push({
                    status: 'CANCELLED',
                    note: 'Order cancelled or refunded; rewards reversed'
                });
                await transaction.save({ session });

                await RewardTransaction.create([{
                    userId: order.customerId,
                    orderId: order._id,
                    type: 'REWARD_REVERSED',
                    amount: transaction.amount,
                    status: 'COMPLETED',
                    description: `Rewards reversed for order #${order.orderNumber}`,
                    timeline: [{ status: 'COMPLETED', note: 'Order rewards reversed' }]
                }], { session });

                profile.rewardPoints.available = await getAvailableLedgerBalance(
                    order.customerId,
                    session,
                    profile.rewardPoints.debt || 0
                );
                await profile.save({ session });
            }
        });
    } finally {
        await session.endSession();
    }
};

export const reverseLockedRewards = reverseOrderRewards;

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

            await RewardLedger.create([{
                userId: order.customerId,
                orderId: order._id,
                pointsEarned: pointsToRefund,
                pointsRemaining: pointsToRefund,
                status: 'ACTIVE',
                expiresAt: expiryDate,
                activatedAt: new Date()
            }], { session });
            const availableBalance = await getAvailableLedgerBalance(order.customerId, session);
            await SalonOwnerProfile.findOneAndUpdate(
                { userId: order.customerId },
                { $set: { 'rewardPoints.available': availableBalance } },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );

            transaction.status = 'CANCELLED';
            transaction.timeline.push({ status: 'CANCELLED', note: 'Order Cancelled - Points Refunded' });
            await transaction.save({ session });
            await RewardTransaction.create([{
                userId: order.customerId,
                orderId: order._id,
                type: 'REWARD_REDEMPTION_REFUNDED',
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
                    if (
                        order.salonRewardPoints.previousPrepaidOrdersCountAtLastRedemption !== undefined &&
                        profile.rewardPoints.prepaidOrdersCountAtLastRedemption ===
                            order.salonRewardPoints.currentPrepaidOrdersCountAtLastRedemption
                    ) {
                        profile.rewardPoints.prepaidOrdersCountAtLastRedemption =
                            order.salonRewardPoints.previousPrepaidOrdersCountAtLastRedemption;
                    }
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
                const availableBalance = await getAvailableLedgerBalance(ledger.userId, session);
                await SalonOwnerProfile.findOneAndUpdate(
                    { userId: ledger.userId },
                    { $set: { 'rewardPoints.available': availableBalance } },
                    { upsert: true, new: true, setDefaultsOnInsert: true, session }
                );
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
