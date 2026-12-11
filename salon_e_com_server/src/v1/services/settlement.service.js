import mongoose from 'mongoose';
import User from '../models/User.js';
import CommissionTransaction from '../models/CommissionTransaction.js';
import Settlement from '../models/Settlement.js';
import AgentProfile from '../models/AgentProfile.js';
import razorpay from '../../config/razorpay.js';
import * as notificationService from './notification.service.js';
import {
    canTransitionSettlementStatus,
    isAutomatedSettlementRetryable,
    isClosedSettlementMonth,
    isValidPayoutMethod,
    isValidSettlementMonth,
    isValidTransactionId,
    getPreviousSettlementMonth,
    roundCurrency,
    summarizePendingCommissionEntries,
    buildUnsettledCommissionSummary
} from '../utils/settlement.util.js';

/**
 * Processes monthly settlements for agents.
 * Calculates total pending commissions, creates a settlement record,
 * and initiates a Razorpay payout.
 * 
 * @param {string} [manualMonth] - Optional month in YYYY-MM format.
 */
export const processMonthlySettlement = async (manualMonth = null) => {
    let targetMonth = manualMonth;
    if (!targetMonth) {
        targetMonth = getPreviousSettlementMonth();
    }
    if (!isValidSettlementMonth(targetMonth)) {
        throw new Error('Settlement month must use YYYY-MM format.');
    }
    if (!isClosedSettlementMonth(targetMonth)) {
        throw new Error('Only closed months can be settled.');
    }

    const agents = await User.find({ role: 'AGENT' });
    const results = {
        success: 0,
        failed: 0,
        totalAmount: 0,
        skipped: 0
    };

    for (const agent of agents) {
        try {
            const pendingTransactions = await CommissionTransaction.find({
                agentId: agent._id,
                month: targetMonth,
                status: 'PENDING'
            }).select('amount orderId transactionType');

            if (pendingTransactions.length === 0) {
                results.skipped++;
                continue;
            }

            const metrics = summarizePendingCommissionEntries(pendingTransactions);
            const amount = metrics.amount;
            if (!Number.isFinite(amount) || amount <= 0) {
                results.failed++;
                continue;
            }
            const settlement = await getOrCreateMonthlySettlement(agent._id, targetMonth, pendingTransactions, amount);

            if (!isAutomatedSettlementRetryable(settlement)) {
                results.skipped++;
                continue;
            }
            if (roundCurrency(settlement.amount) !== amount ||
                ![metrics.totalCommissions, pendingTransactions.length].includes(settlement.totalCommissions)) {
                console.error(`Settlement ledger mismatch for agent ${agent._id}, month ${targetMonth}.`);
                results.failed++;
                continue;
            }

            const claimedSettlement = await claimMonthlySettlement(settlement, pendingTransactions);
            if (!claimedSettlement) {
                results.skipped++;
                continue;
            }

            const agentProfile = await AgentProfile.findOne({ userId: agent._id });
            if (!agentProfile?.fundAccountId || !razorpay.isEnabled) {
                await recordPayoutRejection(claimedSettlement._id, 'Missing fund account or Razorpay is disabled.');
                results.failed++;
                continue;
            }

            try {
                const payoutMode = agentProfile.upiId ? 'UPI' : 'IMPS';
                const payout = await razorpay.payouts.create({
                    account_number: process.env.RAZORPAY_X_ACCOUNT_NUMBER,
                    fund_account_id: agentProfile.fundAccountId,
                    amount: Math.round(amount * 100),
                    currency: 'INR',
                    mode: payoutMode,
                    purpose: 'payout',
                    queue_if_low_balance: true,
                    reference_id: `${claimedSettlement.setid}_${Date.now()}`,
                    narration: `Monthly commission payout - ${targetMonth}`
                });

                if (!payout?.id) throw new Error('Payout provider did not return a payout identifier.');
                const payoutLink = await Settlement.updateOne(
                    {
                        _id: claimedSettlement._id,
                        status: 'processing',
                        $or: [{ razorpayPayoutId: { $exists: false } }, { razorpayPayoutId: null }]
                    },
                    {
                        $set: { razorpayPayoutId: payout.id },
                        $push: {
                            statusHistory: {
                                status: 'processing',
                                source: 'system',
                                note: 'Payout accepted by provider; awaiting webhook confirmation.'
                            }
                        }
                    },
                    { runValidators: true }
                );
                if (!payoutLink.modifiedCount) {
                    throw new Error('Could not link the provider payout; settlement requires reconciliation.');
                }
                results.success++;
                results.totalAmount += amount;
            } catch (payoutError) {
                console.error(`Razorpay payout outcome requires reconciliation for agent ${agent._id}.`);
                await recordPayoutFailure(
                    claimedSettlement._id,
                    'Payout request outcome requires provider reconciliation; automatic retry is disabled.'
                );
                results.failed++;
            }
        } catch (error) {
            console.error(`Failed to process settlement for agent ${agent._id}:`, error);
            results.failed++;
        }
    }

    await notificationService.notifyAdmins({
        title: 'Payout Batch Completed',
        description: `Batch for ${targetMonth} completed. Success: ${results.success}, Failed: ${results.failed}, Skipped: ${results.skipped}. Total: ₹${results.totalAmount}`,
        type: 'PAYMENT',
        priority: 'MEDIUM'
    });

    return results;
};

async function claimMonthlySettlement(settlement, pendingTransactions) {
    const session = await mongoose.startSession();
    let claimedSettlement;
    try {
        await session.withTransaction(async () => {
            const retryingRejectedSettlement = settlement.status === 'rejected';
            const claimUpdate = {
                $set: { status: 'processing' },
                $push: {
                    statusHistory: {
                        status: 'processing',
                        source: 'system',
                        note: retryingRejectedSettlement
                            ? `Automated payout retry claimed after rejection${settlement.razorpayPayoutId ? ` of provider payout ${settlement.razorpayPayoutId}` : ''}.`
                            : 'Automated payout request claimed.'
                    }
                }
            };
            if (retryingRejectedSettlement) {
                claimUpdate.$unset = { razorpayPayoutId: 1 };
            }
            claimedSettlement = await Settlement.findOneAndUpdate(
                { _id: settlement._id, status: settlement.status },
                claimUpdate,
                { new: true, runValidators: true, session }
            );
            if (!claimedSettlement) return;

            const result = await CommissionTransaction.updateMany(
                {
                    _id: { $in: pendingTransactions.map((transaction) => transaction._id) },
                    status: 'PENDING'
                },
                { $set: { status: 'PROCESSING' } },
                { session }
            );
            if (result.modifiedCount !== pendingTransactions.length) {
                throw new Error('Pending commission ledger changed while claiming settlement.');
            }
        });
        return claimedSettlement;
    } finally {
        await session.endSession();
    }
}

async function getOrCreateMonthlySettlement(agentId, month, pendingTransactions, amount) {
    const settlementId = new mongoose.Types.ObjectId();
    const setid = `SET-${settlementId.toString().slice(-8).toUpperCase()}`;
    const metrics = summarizePendingCommissionEntries(pendingTransactions);
    try {
        return await Settlement.findOneAndUpdate(
            { agentId, month },
            {
                $setOnInsert: {
                    _id: settlementId,
                    setid,
                    agentId,
                    month,
                    amount,
                    status: 'pending',
                    totalOrders: metrics.totalOrders,
                    totalCommissions: metrics.totalCommissions,
                    statusHistory: [{
                        status: 'pending',
                        source: 'system',
                        note: 'Monthly settlement created from pending commission ledger.'
                    }]
                }
            },
            { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
        );
    } catch (error) {
        if (error.code !== 11000) throw error;
        const existingSettlement = await Settlement.findOne({ agentId, month });
        if (!existingSettlement) throw error;
        return existingSettlement;
    }
}

async function recordPayoutFailure(settlementId, note) {
    await Settlement.updateOne(
        { _id: settlementId, status: 'processing' },
        {
            $set: { notes: note },
            $push: {
                statusHistory: {
                    status: 'processing',
                    source: 'system',
                    note
                }
            }
        }
    );
}

async function recordPayoutRejection(settlementId, note) {
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const settlement = await Settlement.findOneAndUpdate(
                { _id: settlementId, status: 'processing' },
                {
                    $set: { status: 'rejected', notes: note },
                    $push: {
                        statusHistory: {
                            status: 'rejected',
                            source: 'system',
                            note
                        }
                    }
                },
                { new: true, session }
            );
            if (!settlement) return;
            await applySettlementAccounting(settlement.agentId, 'released', settlement.month, session);
        });
    } finally {
        await session.endSession();
    }
}

export const getUnsettledCommissionSummary = async (agentId, month = getPreviousSettlementMonth()) => {
    if (!mongoose.isValidObjectId(agentId)) throw new Error('A valid agent ID is required.');
    if (!isValidSettlementMonth(month)) throw new Error('Settlement month must use YYYY-MM format.');
    if (!isClosedSettlementMonth(month)) throw new Error('Only closed months can be settled.');

    const agent = await User.findOne({ _id: agentId, role: 'AGENT' }).select('_id').lean();
    if (!agent) throw new Error('Agent not found.');

    const [ledger = {}] = await CommissionTransaction.aggregate([
        { $match: { agentId: new mongoose.Types.ObjectId(agentId), month } },
        {
            $group: {
                _id: null,
                unsettledAmount: {
                    $sum: { $cond: [{ $eq: ['$status', 'PENDING'] }, '$amount', 0] }
                },
                processingAmount: {
                    $sum: { $cond: [{ $eq: ['$status', 'PROCESSING'] }, '$amount', 0] }
                },
                settledCommissionAmount: {
                    $sum: {
                        $cond: [{
                            $and: [
                                { $eq: ['$status', 'SETTLED'] },
                                { $ne: [{ $ifNull: ['$transactionType', 'CREDIT'] }, 'REVERSAL'] }
                            ]
                        }, '$amount', 0]
                    }
                },
                totalEarned: {
                    $sum: {
                        $cond: [{
                            $and: [
                                { $in: ['$status', ['PENDING', 'PROCESSING', 'SETTLED']] },
                                { $ne: [{ $ifNull: ['$transactionType', 'CREDIT'] }, 'REVERSAL'] }
                            ]
                        }, '$amount', 0]
                    }
                },
                totalCommissions: {
                    $sum: {
                        $cond: [{
                            $and: [
                                { $in: ['$status', ['PENDING', 'PROCESSING', 'SETTLED']] },
                                { $ne: [{ $ifNull: ['$transactionType', 'CREDIT'] }, 'REVERSAL'] }
                            ]
                        }, 1, 0]
                    }
                },
                orderIds: {
                    $addToSet: {
                        $cond: [{
                            $and: [
                                { $in: ['$status', ['PENDING', 'PROCESSING', 'SETTLED']] },
                                { $ne: [{ $ifNull: ['$transactionType', 'CREDIT'] }, 'REVERSAL'] }
                            ]
                        }, '$orderId', null]
                    }
                },
                pendingEntryCount: {
                    $sum: { $cond: [{ $eq: ['$status', 'PENDING'] }, 1, 0] }
                },
                pendingOrderIds: {
                    $addToSet: {
                        $cond: [{ $eq: ['$status', 'PENDING'] }, '$orderId', null]
                    }
                }
            }
        },
        {
            $project: {
                unsettledAmount: 1,
                processingAmount: 1,
                settledCommissionAmount: 1,
                totalEarned: 1,
                totalCommissions: 1,
                pendingEntryCount: 1,
                totalOrders: { $size: { $setDifference: ['$orderIds', [null]] } },
                pendingOrders: { $size: { $setDifference: ['$pendingOrderIds', [null]] } }
            }
        }
    ]);
    const settlement = await Settlement.findOne({ agentId, month }).select(
        'amount totalCommissions totalOrders status settledAt transactionId'
    ).lean();
    return buildUnsettledCommissionSummary({
        agentId: agent._id,
        month,
        ledger,
        settlement
    });
};

/**
 * Creates a manual settlement record.
 */
export const createManualSettlement = async (data, adminId) => {
    const {
        agentId,
        month,
        payoutMethod,
        transactionId: rawTransactionId,
        notes = '',
        paymentVerified
    } = data;
    const transactionId = typeof rawTransactionId === 'string' ? rawTransactionId.trim() : '';

    if (!mongoose.isValidObjectId(agentId)) throw new Error('A valid agent ID is required.');
    if (!isValidSettlementMonth(month)) throw new Error('Settlement month must use YYYY-MM format.');
    if (!isClosedSettlementMonth(month)) throw new Error('Only closed months can be settled.');
    if (!isValidPayoutMethod(payoutMethod)) throw new Error('Unsupported payout method.');
    if (!isValidTransactionId(transactionId)) throw new Error('A valid payment transaction ID is required.');
    if (paymentVerified !== true) throw new Error('Confirm that the external payment was independently verified.');
    if (typeof notes !== 'string' || notes.length > 1000) throw new Error('Notes must be 1000 characters or fewer.');

    for (let attempt = 0; attempt < 2; attempt++) {
        const session = await mongoose.startSession();
        let settlement;
        try {
            await session.withTransaction(async () => {
                const agent = await User.findOne({ _id: agentId, role: 'AGENT' }).session(session);
                if (!agent) throw new Error('Agent not found.');

                settlement = await Settlement.findOne({ agentId, month }).session(session);
                if (settlement?.status === 'paid') {
                    if (settlement.transactionId === transactionId) return;
                    throw new Error('This monthly settlement has already been paid.');
                }
                const duplicateReference = await Settlement.findOne({ transactionId }).session(session);
                if (duplicateReference && duplicateReference._id.toString() !== settlement?._id.toString()) {
                    throw new Error('This transaction ID is already recorded on another settlement.');
                }

                const pendingTransactions = await CommissionTransaction.find({
                    agentId,
                    month,
                    status: 'PENDING'
                }).select('amount orderId transactionType').session(session);
                if (pendingTransactions.length === 0) {
                    throw new Error('No unsettled commissions exist for this agent and month.');
                }

                const metrics = summarizePendingCommissionEntries(pendingTransactions);
                const amount = metrics.amount;
                if (!Number.isFinite(amount) || amount <= 0) {
                    throw new Error('Pending commission total must be greater than zero.');
                }
                const totalOrders = metrics.totalOrders;

                if (settlement?.status === 'processing') {
                    throw new Error('A provider payout is already processing for this settlement.');
                }

                if (!settlement) {
                    const settlementId = new mongoose.Types.ObjectId();
                    const setid = `SET-${settlementId.toString().slice(-8).toUpperCase()}`;
                    settlement = await Settlement.findOneAndUpdate(
                        { agentId, month },
                        {
                            $setOnInsert: {
                                _id: settlementId,
                                setid,
                                agentId,
                                month,
                                amount,
                                totalOrders,
                                totalCommissions: metrics.totalCommissions,
                                status: 'pending',
                                statusHistory: [{
                                    status: 'pending',
                                    source: 'manual',
                                    actorId: adminId,
                                    note: 'Manual settlement prepared from pending commission ledger.'
                                }]
                            }
                        },
                        { session, upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
                    );
                }

                if (roundCurrency(settlement.amount) !== amount ||
                    ![metrics.totalCommissions, pendingTransactions.length].includes(settlement.totalCommissions) ||
                    ![totalOrders, new Set(pendingTransactions.map((transaction) => transaction.orderId.toString())).size]
                        .includes(settlement.totalOrders)) {
                    throw new Error('The pending commission ledger differs from the existing settlement; reconcile before paying.');
                }
                if (!canTransitionSettlementStatus(settlement.status, 'paid', {
                    source: 'manual',
                    paymentVerified,
                    transactionId,
                    payoutMethod
                })) {
                    throw new Error(`Settlement cannot be manually marked paid from ${settlement.status}.`);
                }

                settlement.payoutMethod = payoutMethod;
                settlement.transactionId = transactionId;
                settlement.notes = notes.trim();
                settlement.status = 'paid';
                settlement.settledAt = new Date();
                settlement.paymentVerifiedBy = adminId;
                settlement.paymentVerifiedAt = new Date();
                settlement.statusHistory.push({
                    status: 'paid',
                    source: 'manual',
                    actorId: adminId,
                    transactionId,
                    note: notes.trim() || 'Manual payment verified by admin.'
                });
                await settlement.save({ session });

                await applySettlementAccounting(agentId, 'paid', month, session);
            });
            return settlement;
        } catch (error) {
            if (error.code === 11000 && attempt === 0) continue;
            throw error;
        } finally {
            await session.endSession();
        }
    }

    throw new Error('Could not safely create or reuse this monthly settlement.');
};

/**
 * Updates an existing settlement record and handles accounting if status changes to 'paid'.
 */
export const updateSettlementStatus = async (settlementId, updateData, context = {}) => {
    const session = await mongoose.startSession();
    let updatedSettlement;
    try {
        await session.withTransaction(async () => {
            const settlement = await Settlement.findById(settlementId).session(session);
            if (!settlement) throw new Error('Settlement not found');

            const previousStatus = settlement.status;
            const newStatus = updateData.status;
            const source = context.source || 'admin';
            const transactionId = typeof updateData.transactionId === 'string'
                ? updateData.transactionId.trim()
                : settlement.transactionId;
            const payoutMethod = updateData.payoutMethod || settlement.payoutMethod;
            const isAllowed = canTransitionSettlementStatus(previousStatus, newStatus, {
                source,
                event: context.event,
                hasRazorpayPayoutId: Boolean(settlement.razorpayPayoutId),
                paymentVerified: updateData.paymentVerified,
                transactionId,
                payoutMethod
            });
            if (!isAllowed) {
                throw new Error(`Settlement cannot transition from ${previousStatus} to ${newStatus}.`);
            }

            if (source === 'admin' && Object.keys(updateData).some((key) => (
                !['status', 'transactionId', 'payoutMethod', 'notes', 'paymentVerified'].includes(key)
            ))) {
                throw new Error('Unsupported settlement update.');
            }
            if (previousStatus === newStatus) {
                updatedSettlement = settlement;
                return;
            }

            settlement.status = newStatus;
            if (newStatus === 'paid') {
                settlement.settledAt = new Date();
                if (source === 'admin') {
                    settlement.transactionId = transactionId;
                    settlement.payoutMethod = payoutMethod;
                    settlement.paymentVerifiedBy = context.adminId;
                    settlement.paymentVerifiedAt = new Date();
                }
            } else if (newStatus === 'rejected' && previousStatus === 'paid') {
                settlement.settledAt = null;
            }
            if (typeof updateData.notes === 'string') settlement.notes = updateData.notes.trim();
            settlement.statusHistory.push({
                status: newStatus,
                source,
                actorId: source === 'admin' ? context.adminId : undefined,
                transactionId: source === 'admin' ? transactionId : undefined,
                note: updateData.notes || context.event || `Settlement status changed to ${newStatus}.`
            });

            await settlement.save({ session });

            if (newStatus === 'paid') {
                const commissionStatus = source === 'razorpay-webhook' ? 'PROCESSING' : 'PENDING';
                await applySettlementAccounting(settlement.agentId, 'paid', settlement.month, session, commissionStatus);
            } else if (previousStatus === 'paid' && newStatus === 'rejected') {
                await applySettlementAccounting(settlement.agentId, 'reversed', settlement.month, session);
            } else if (source === 'razorpay-webhook' && previousStatus === 'processing' && newStatus === 'rejected') {
                await applySettlementAccounting(settlement.agentId, 'released', settlement.month, session);
            }
            updatedSettlement = settlement;
        });
    } finally {
        await session.endSession();
    }
    return updatedSettlement;
};

/**
 * Internal accounting helper for paid settlements.
 */
async function applySettlementAccounting(agentId, action, month, session, commissionStatus = 'PENDING') {
    if (action === 'paid') {
        const pendingTransactions = await CommissionTransaction.find({
            agentId,
            month,
            status: commissionStatus
        }).select('amount').session(session);
        const pendingAmount = roundCurrency(
            pendingTransactions.reduce((sum, transaction) => sum + transaction.amount, 0)
        );
        if (pendingTransactions.length === 0 || !Number.isFinite(pendingAmount)) {
            throw new Error('No pending commission ledger entries are available to settle.');
        }
        const settlement = await Settlement.findOne({ agentId, month, status: 'paid' }).session(session);
        if (!settlement || roundCurrency(settlement.amount) !== pendingAmount) {
            throw new Error('Settlement amount does not match the pending commission ledger.');
        }
        await CommissionTransaction.updateMany(
            {
                agentId,
                month,
                transactionType: { $ne: 'REVERSAL' },
                status: commissionStatus,
                pointsReversed: { $gt: 0 }
            },
            { $set: { status: 'CANCELLED' } },
            { session }
        );
        await CommissionTransaction.updateMany(
            {
                agentId,
                month,
                transactionType: { $ne: 'REVERSAL' },
                status: commissionStatus,
                $or: [{ pointsReversed: 0 }, { pointsReversed: { $exists: false } }]
            },
            { $set: { status: 'SETTLED' } },
            { session }
        );
        await CommissionTransaction.updateMany(
            { agentId, month, transactionType: 'REVERSAL', status: commissionStatus },
            { $set: { status: 'SETTLED' } },
            { session }
        );
    } else if (action === 'reversed') {
        await CommissionTransaction.updateMany(
            { agentId, month, status: 'SETTLED' },
            { $set: { status: 'PENDING' } },
            { session }
        );
    } else if (action === 'released') {
        const cancelledProcessingCredits = await CommissionTransaction.find({
            agentId,
            month,
            transactionType: { $ne: 'REVERSAL' },
            status: 'PROCESSING',
            pointsReversed: { $gt: 0 }
        }).select('orderId').session(session);
        await CommissionTransaction.updateMany(
            {
                agentId,
                month,
                transactionType: { $ne: 'REVERSAL' },
                status: 'PROCESSING',
                pointsReversed: { $gt: 0 }
            },
            { $set: { status: 'CANCELLED' } },
            { session }
        );
        await CommissionTransaction.updateMany(
            {
                agentId,
                month,
                transactionType: { $ne: 'REVERSAL' },
                status: 'PROCESSING',
                $or: [{ pointsReversed: 0 }, { pointsReversed: { $exists: false } }]
            },
            { $set: { status: 'PENDING' } },
            { session }
        );
        if (cancelledProcessingCredits.length) {
            await CommissionTransaction.updateMany(
                {
                    orderId: { $in: cancelledProcessingCredits.map((transaction) => transaction.orderId) },
                    transactionType: 'REVERSAL',
                    status: 'PENDING'
                },
                { $set: { status: 'CANCELLED' } },
                { session }
            );
        }
    }

    const agentProfileQuery = AgentProfile.findOne({ userId: agentId });
    agentProfileQuery.session(session);
    const agentProfile = await agentProfileQuery;
    if (agentProfile) {
        const paidSettlementsQuery = Settlement.find({ agentId, status: 'paid' });
        paidSettlementsQuery.session(session);
        const paidSettlements = await paidSettlementsQuery;
        const commissionTransactionsQuery = CommissionTransaction.find({ agentId })
            .select('amount pointsCredited pointsReversed month status transactionType');
        commissionTransactionsQuery.session(session);
        const commissionTransactions = await commissionTransactionsQuery;
        const { summarizeCommissionLedger } = await import('./commission.service.js');
        const commissionSummary = summarizeCommissionLedger({
            agentId,
            transactions: commissionTransactions,
            settlements: paidSettlements
        });
        agentProfile.totalEarnings = commissionSummary.lifetimeCommission;
        agentProfile.points = commissionSummary.lifetimePoints;
        agentProfile.totalSettled = commissionSummary.lifetimeSettled;

        if (action === 'paid') agentProfile.lastSettlementDate = new Date();

        const now = new Date();
        const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const currentMonthPendingQuery = CommissionTransaction.aggregate([
            { $match: { agentId, month: currentMonth, status: 'PENDING' } },
            { $group: { _id: null, amount: { $sum: '$amount' } } }
        ]);
        currentMonthPendingQuery.session(session);
        const currentMonthPending = await currentMonthPendingQuery;
        agentProfile.currentMonthEarnings = currentMonthPending[0]?.amount || 0;
        await agentProfile.save({ session });
    }
}
