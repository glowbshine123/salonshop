import mongoose from 'mongoose';
import Order from '../models/Order.js';
import CommissionTransaction from '../models/CommissionTransaction.js';
import User from '../models/User.js';
import Settlement from '../models/Settlement.js';
import { isSuccessfulRewardOrder } from '../utils/reward.util.js';
import {
    isClosedSettlementMonth,
    roundCurrency,
    deduplicateCommissionEntries,
    summarizePendingCommissionEntries,
    getSettlementEligibleTransactionFilter
} from '../utils/settlement.util.js';
import { withTransaction } from '../utils/transaction.util.js';

const refreshUnclaimedSettlement = async (agentId, month, session) => {
    const settlement = await Settlement.findOne({ agentId, month }).session(session);
    if (!settlement || ['processing', 'paid'].includes(settlement.status)) return;

    const pendingTransactions = await CommissionTransaction.find({
        ...getSettlementEligibleTransactionFilter(agentId, month)
    }).select('amount orderId transactionType').session(session);
    const { amount, totalCommissions, totalOrders } =
        summarizePendingCommissionEntries(pendingTransactions);
    const previousStatus = settlement.status;

    settlement.amount = amount > 0 ? amount : 0;
    settlement.totalCommissions = totalCommissions;
    settlement.totalOrders = totalOrders;
    if (pendingTransactions.length === 0 || amount <= 0) {
        if (settlement.status === 'pending') settlement.status = 'cancelled';
    } else if (settlement.status === 'cancelled') {
        settlement.status = 'pending';
    }
    if (previousStatus !== settlement.status) {
        settlement.statusHistory.push({
            status: settlement.status,
            source: 'system',
            note: 'Settlement snapshot refreshed from the commission ledger.'
        });
    }
    await settlement.save({ session });
};

export const calculateCommission = async (order, existingSession = null) => {
    if (!order.agentId || !isSuccessfulRewardOrder(order)) {
        return null;
    }

    const agent = await User.findById(order.agentId);
    if (!agent || agent.role !== 'AGENT') {
        return null;
    }

    const commissionSlabService = await import('./commissionSlab.service.js');
    const slabRate = await commissionSlabService.getCommissionRate(order.subtotal);
    const amountEarned = order.subtotal * (slabRate / 100);

    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const AgentProfile = (await import('../models/AgentProfile.js')).default;
    let transaction;
    await withTransaction(existingSession, async (session) => {
            const existingTransaction = await CommissionTransaction.findOne({
                orderId: order._id,
                transactionType: { $ne: 'REVERSAL' }
            }).session(session);
            if (existingTransaction) {
                await Order.updateOne(
                    { _id: order._id, commissionCalculated: { $ne: true } },
                    { $set: { commissionCalculated: true } },
                    { session }
                );
                transaction = existingTransaction;
                return;
            }

            const claimedOrder = await Order.findOneAndUpdate(
                {
                    _id: order._id,
                    commissionCalculated: { $ne: true },
                    status: { $in: ['DELIVERED', 'COMPLETED'] },
                    paymentStatus: 'PAID'
                },
                { $set: { commissionCalculated: true } },
                { new: true, session }
            );
            if (!claimedOrder) {
                transaction = await CommissionTransaction.findOne({
                    orderId: order._id,
                    transactionType: { $ne: 'REVERSAL' }
                }).session(session);
                return;
            }

            const [created] = await CommissionTransaction.create([{
                agentId: agent._id,
                orderId: order._id,
                transactionType: 'CREDIT',
                amount: amountEarned,
                pointsCredited: Math.round(amountEarned),
                pointsReversed: 0,
                month,
                status: 'PENDING'
            }], { session });
            transaction = created;

            await AgentProfile.findOneAndUpdate(
                { userId: agent._id },
                {
                    $setOnInsert: { userId: agent._id },
                    $inc: { currentMonthEarnings: amountEarned, points: Math.round(amountEarned) }
                },
                { upsert: true, new: true, setDefaultsOnInsert: true, session }
            );
            await refreshUnclaimedSettlement(agent._id, month, session);
    });

    return transaction;
};

export const syncAgentStats = async (agentId) => {
    const AgentProfile = (await import('../models/AgentProfile.js')).default;
    const agentProfile = await AgentProfile.findOne({ userId: agentId });
    if (!agentProfile) return null;

    const summary = await getCommissionBalanceSummary(agentId);
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const currentMonthTransactions = await CommissionTransaction.find({
        agentId,
        month: currentMonth,
        status: 'PENDING'
    }).select('agentId orderId amount status transactionType').lean();
    const currentMonthEarnings = summarizeCurrentMonthPendingCommissions(currentMonthTransactions);
    agentProfile.currentMonthEarnings = currentMonthEarnings.get(agentId.toString()) || 0;
    agentProfile.totalEarnings = summary.lifetimeCommission;
    agentProfile.points = summary.lifetimePoints;
    agentProfile.totalSettled = summary.lifetimeSettled;

    await agentProfile.save();
    return agentProfile;
};

export const deductCommission = async (order, existingSession = null) => {
    if (!order?.agentId) return;

    let deductionAmount = null;
    let agentToSync = null;
    await withTransaction(existingSession, async (session) => {
            const transaction = await CommissionTransaction.findOne({
                orderId: order._id,
                transactionType: { $ne: 'REVERSAL' },
                status: { $in: ['PENDING', 'PROCESSING', 'SETTLED'] }
            }).session(session);
            if (!transaction) return;
            agentToSync = transaction.agentId;

            const reversalExists = await CommissionTransaction.findOne({
                orderId: order._id,
                transactionType: 'REVERSAL'
            }).session(session);
            if (!reversalExists) {
                const now = new Date();
                const reversalStatus = transaction.status === 'PROCESSING' || transaction.status === 'SETTLED'
                    ? 'PENDING'
                    : 'CANCELLED';
                await CommissionTransaction.create([{
                    agentId: transaction.agentId,
                    orderId: transaction.orderId,
                    transactionType: 'REVERSAL',
                    amount: -transaction.amount,
                    pointsCredited: 0,
                    pointsReversed: transaction.pointsCredited || Math.round(transaction.amount),
                    month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
                    status: reversalStatus
                }], { session });
            }

            if (transaction.status === 'PROCESSING') {
                await CommissionTransaction.updateOne(
                    { _id: transaction._id, status: 'PROCESSING' },
                    { $set: { pointsReversed: transaction.pointsCredited || Math.round(transaction.amount) } },
                    { session }
                );
            } else if (transaction.status === 'PENDING') {
                const updated = await CommissionTransaction.findOneAndUpdate(
                    { _id: transaction._id, status: transaction.status },
                    {
                        $set: {
                            status: 'CANCELLED',
                            pointsReversed: transaction.pointsCredited || Math.round(transaction.amount)
                        }
                    },
                    { new: true, session }
                );
                if (!updated) return;
            }
            deductionAmount = transaction.amount;
            await refreshUnclaimedSettlement(transaction.agentId, transaction.month, session);
            if (transaction.status === 'PROCESSING' || transaction.status === 'SETTLED') {
                const currentMonth = new Date();
                await refreshUnclaimedSettlement(
                    transaction.agentId,
                    `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}`,
                    session
                );
            }
    });

    if (deductionAmount !== null && !existingSession) await syncAgentStats(agentToSync);
    return deductionAmount;
};

export const getCommissionBalanceSummary = async (agentId) => {
    const [transactions, settlements] = await Promise.all([
        CommissionTransaction.find({ agentId })
            .select('agentId orderId amount pointsCredited pointsReversed month status transactionType').lean(),
        Settlement.find({ agentId, status: 'paid' }).select('amount month').lean()
    ]);

    return summarizeCommissionLedger({ agentId, transactions, settlements });
};

export const summarizeCurrentMonthPendingCommissions = (transactions = []) => {
    const earnings = new Map();
    const { transactions: uniqueTransactions } = deduplicateCommissionEntries(transactions);

    for (const transaction of uniqueTransactions) {
        if (transaction.status !== 'PENDING') continue;
        const agentId = transaction.agentId?.toString();
        if (!agentId) continue;

        earnings.set(
            agentId,
            roundCurrency((earnings.get(agentId) || 0) + Number(transaction.amount || 0))
        );
    }

    return earnings;
};

export const summarizeCommissionLedger = ({ agentId, transactions, settlements, asOf = new Date() }) => {
    const { transactions: uniqueTransactions } = deduplicateCommissionEntries(transactions);
    const summary = {
        agentId,
        available: 0,
        availablePoints: 0,
        pending: 0,
        pendingPoints: 0,
        processing: 0,
        settled: 0,
        settledPoints: 0,
        lifetimeCommission: 0,
        lifetimePoints: 0,
        lifetimeSettled: roundCurrency(settlements.reduce((sum, settlement) => sum + settlement.amount, 0)),
        availableByMonth: []
    };
    const byMonth = new Map();
    const settledMonths = new Set(settlements.map((settlement) => settlement.month).filter(Boolean));
    const activeReversalOrderIds = new Set(uniqueTransactions
        .filter((transaction) => transaction.transactionType === 'REVERSAL' && transaction.status !== 'CANCELLED')
        .map((transaction) => transaction.orderId?.toString()));

    for (const transaction of uniqueTransactions) {
        const points = transaction.transactionType === 'REVERSAL'
            ? -(transaction.pointsReversed || Math.round(Math.abs(transaction.amount)))
            : transaction.pointsCredited || Math.round(transaction.amount);
        if (transaction.status === 'PENDING') {
            if (settledMonths.has(transaction.month)) {
                summary.settled += transaction.amount;
                summary.settledPoints += points;
            } else if (isClosedSettlementMonth(transaction.month, asOf)) {
                summary.available += transaction.amount;
                summary.availablePoints += points;
                const monthSummary = byMonth.get(transaction.month) || { month: transaction.month, amount: 0, points: 0 };
                monthSummary.amount += transaction.amount;
                monthSummary.points += points;
                byMonth.set(transaction.month, monthSummary);
            } else {
                summary.pending += transaction.amount;
                summary.pendingPoints += points;
            }
        } else if (transaction.status === 'PROCESSING') {
            summary.processing += transaction.amount;
        } else if (transaction.status === 'SETTLED') {
            summary.settled += transaction.amount;
            summary.settledPoints += points;
        }

        const hasActiveReversal = activeReversalOrderIds.has(transaction.orderId?.toString());
        if (transaction.status !== 'CANCELLED' || (
            transaction.transactionType !== 'REVERSAL' && hasActiveReversal
        )) {
            summary.lifetimeCommission += transaction.amount;
            summary.lifetimePoints += points;
        }
    }

    summary.available = roundCurrency(summary.available);
    summary.pending = roundCurrency(summary.pending);
    summary.processing = roundCurrency(summary.processing);
    summary.settled = roundCurrency(summary.settled);
    summary.lifetimeCommission = roundCurrency(summary.lifetimeCommission);
    summary.availableByMonth = Array.from(byMonth.values())
        .map((item) => ({ ...item, amount: roundCurrency(item.amount) }))
        .filter((item) => item.amount > 0)
        .sort((a, b) => a.month.localeCompare(b.month));

    return summary;
};

export const listCommissions = async (userId, role, filters = {}) => {
    const query = {};
    if (role === 'AGENT') {
        query.agentId = userId;
    }
    if (filters.month) {
        query.month = filters.month;
    }

    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 20;

    const total = await CommissionTransaction.countDocuments(query);
    const commissions = await CommissionTransaction.find(query)
        .populate('orderId', 'orderNumber total')
        .populate('agentId', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit);

    return { commissions, count: total, page, limit };
};

export const approveCommission = async (orderId) => {
    const Commission = (await import('../models/Commission.js')).default;
    const commission = await Commission.findOne({ orderId });
    if (commission && commission.status === 'PENDING') {
        commission.status = 'SETTLED'; // Mapping APPROVED to SETTLED as CommissionTransaction only has PENDING/SETTLED
        await commission.save();
    }
};
