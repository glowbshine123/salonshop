import mongoose from 'mongoose';
import User from '../models/User.js';
import CommissionTransaction from '../models/CommissionTransaction.js';
import Settlement from '../models/Settlement.js';
import AgentProfile from '../models/AgentProfile.js';
import razorpay from '../../config/razorpay.js';
import * as notificationService from './notification.service.js';

/**
 * Processes monthly settlements for agents.
 * Calculates total pending commissions, creates a settlement record,
 * and initiates a Razorpay payout.
 * 
 * @param {string} [manualMonth] - Optional month in YYYY-MM format.
 */
export const processMonthlySettlement = async (manualMonth = null) => {


    // Determine target month (YYYY-MM)
    let targetMonth = manualMonth;
    if (!targetMonth) {
        const now = new Date();
        const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const year = prevMonthDate.getFullYear();
        const month = String(prevMonthDate.getMonth() + 1).padStart(2, '0');
        targetMonth = `${year}-${month}`;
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
            // 1. Idempotency Check: Skip if settlement already exists for this month
            const existingSettlement = await Settlement.findOne({
                agentId: agent._id,
                month: targetMonth
            });

            if (existingSettlement && existingSettlement.status !== 'rejected') {

                results.skipped++;
                continue;
            }

            const agentProfile = await AgentProfile.findOne({ userId: agent._id });

            // 2. Calculate amount from PENDING transactions
            const pendingTransactions = await CommissionTransaction.find({
                agentId: agent._id,
                month: targetMonth,
                status: 'PENDING'
            });

            if (pendingTransactions.length === 0) {

                results.skipped++;
                continue;
            }

            const amount = pendingTransactions.reduce((sum, t) => sum + t.amount, 0);
            const amountInPaise = Math.round(amount * 100);

            // 3. Create or Reuse Settlement record
            let settlement = existingSettlement;
            if (!settlement) {
                settlement = await Settlement.create({
                    agentId: agent._id,
                    amount: amount,
                    month: targetMonth,
                    status: 'pending',
                    totalOrders: [...new Set(pendingTransactions.map(t => t.orderId.toString()))].length,
                    totalCommissions: pendingTransactions.length
                });
            } else {
                // If we are retrying a FAILED one
                settlement.amount = amount;
                settlement.status = 'pending';
                await settlement.save();
            }

            // 4. Execute Payout
            if (agentProfile && agentProfile.fundAccountId && razorpay.isEnabled) {
                try {
                    const payoutMode = agentProfile.upiId ? 'UPI' : 'IMPS';

                    const payout = await razorpay.payouts.create({
                        account_number: process.env.RAZORPAY_X_ACCOUNT_NUMBER,
                        fund_account_id: agentProfile.fundAccountId,
                        amount: amountInPaise,
                        currency: "INR",
                        mode: payoutMode,
                        purpose: "payout",
                        queue_if_low_balance: true,
                        reference_id: `settlement_${agent._id}_${targetMonth}`,
                        narration: `Monthly commission payout - ${targetMonth}`,
                    });

                    settlement.razorpayPayoutId = payout.id;
                    settlement.status = 'processing';
                    await settlement.save();

                    results.success++;
                    results.totalAmount += amount;

                } catch (payoutError) {
                    console.error(`Razorpay Payout Failed for agent ${agent._id}:`, payoutError);
                    settlement.status = 'rejected';
                    await settlement.save();
                    results.failed++;
                }
            } else {
                console.warn(`Skipping payout for agent ${agent._id}: Missing Fund Account or Razorpay disabled.`);
                settlement.status = 'rejected';
                await settlement.save();
                results.failed++;
            }
        } catch (error) {
            console.error(`Failed to process settlement for agent ${agent._id}:`, error);
            results.failed++;
        }
    }



    // Notify Admin
    await notificationService.notifyAdmins({
        title: 'Payout Batch Completed',
        description: `Batch for ${targetMonth} completed. Success: ${results.success}, Failed: ${results.failed}, Skipped: ${results.skipped}. Total: ₹${results.totalAmount}`,
        type: 'PAYMENT',
        priority: 'MEDIUM'
    });

    return results;
};

/**
 * Creates a manual settlement record.
 */
export const createManualSettlement = async (data) => {
    const { agentId, amount, month, payoutMethod, transactionId, notes, status } = data;
    const session = await mongoose.startSession();
    let settlement;
    try {
        await session.withTransaction(async () => {
            [settlement] = await Settlement.create([{
                agentId,
                amount,
                month,
                payoutMethod,
                transactionId,
                notes,
                status,
                settledAt: status === 'paid' ? new Date() : null
            }], { session });

            if (status === 'paid') {
                await applySettlementAccounting(agentId, true, month, false, session);
            }
        });
    } finally {
        await session.endSession();
    }
    return settlement;
};

/**
 * Updates an existing settlement record and handles accounting if status changes to 'paid'.
 */
export const updateSettlementStatus = async (settlementId, updateData) => {
    const session = await mongoose.startSession();
    let updatedSettlement;
    try {
        await session.withTransaction(async () => {
            const settlement = await Settlement.findById(settlementId).session(session);
            if (!settlement) throw new Error('Settlement not found');

            const previousStatus = settlement.status;
            const newStatus = updateData.status;
            if (!['pending', 'processing', 'paid', 'rejected', 'cancelled'].includes(newStatus)) {
                throw new Error('Invalid settlement status.');
            }

            settlement.status = newStatus;
            if (newStatus === 'paid' && previousStatus !== 'paid') {
                settlement.settledAt = new Date();
            } else if (newStatus !== 'paid' && previousStatus === 'paid') {
                settlement.settledAt = null;
            }

            await settlement.save({ session });

            if (newStatus === 'paid' || previousStatus === 'paid') {
                await applySettlementAccounting(
                    settlement.agentId,
                    newStatus === 'paid' && previousStatus !== 'paid',
                    settlement.month,
                    previousStatus === 'paid' && newStatus !== 'paid',
                    session
                );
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
async function applySettlementAccounting(agentId, isMarkingAsPaid = true, month, isRevertingPaid = false, session = null) {
    const agentProfileQuery = AgentProfile.findOne({ userId: agentId });
    if (session) agentProfileQuery.session(session);
    const agentProfile = await agentProfileQuery;
    if (agentProfile) {
        // Recalculate lifetime total earnings from all PAID settlements
        const paidSettlementsQuery = Settlement.find({ agentId, status: 'paid' });
        if (session) paidSettlementsQuery.session(session);
        const paidSettlements = await paidSettlementsQuery;
        const totalLifetimeSettled = paidSettlements.reduce((sum, s) => sum + s.amount, 0);

        agentProfile.totalEarnings = totalLifetimeSettled;

        if (isMarkingAsPaid) {
            agentProfile.lastSettlementDate = new Date();
            await CommissionTransaction.updateMany(
                { agentId, month, status: 'PENDING' },
                { $set: { status: 'SETTLED' } },
                session ? { session } : undefined
            );
        } else if (isRevertingPaid) {
            await CommissionTransaction.updateMany(
                { agentId, month, status: 'SETTLED' },
                { $set: { status: 'PENDING' } },
                session ? { session } : undefined
            );
        }

        const now = new Date();
        const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const currentMonthPendingQuery = CommissionTransaction.aggregate([
            { $match: { agentId, month: currentMonth, status: 'PENDING' } },
            { $group: { _id: null, amount: { $sum: '$amount' } } }
        ]);
        if (session) currentMonthPendingQuery.session(session);
        const currentMonthPending = await currentMonthPendingQuery;
        agentProfile.currentMonthEarnings = currentMonthPending[0]?.amount || 0;
        await agentProfile.save(session ? { session } : undefined);
    }
}
