import test from 'node:test';
import assert from 'node:assert/strict';
import {
    canTransitionSettlementStatus,
    getCurrentSettlementMonth,
    getSettlementMonthFilter,
    getPreviousSettlementMonth,
    isAutomatedSettlementRetryable,
    isClosedSettlementMonth,
    isValidPayoutMethod,
    isValidSettlementMonth,
    isValidTransactionId,
    roundCurrency,
    summarizeCommissionMonth,
    summarizePendingCommissionEntries,
    getSettlementEligibleTransactionFilter,
    buildUnsettledCommissionSummary
} from '../src/v1/utils/settlement.util.js';
import { summarizeRewardWallet } from '../src/v1/utils/reward.util.js';

test('settlement validation accepts supported month, reference, and payout method values', () => {
    assert.equal(isValidSettlementMonth('2026-12'), true);
    assert.equal(isValidSettlementMonth('2026-13'), false);
    assert.equal(isValidSettlementMonth('2026-2'), false);
    assert.equal(isValidTransactionId('UTR-20261206-1234'), true);
    assert.equal(isValidTransactionId(''), false);
    assert.equal(isValidPayoutMethod('upi'), true);
    assert.equal(isValidPayoutMethod('cash'), false);
    assert.equal(roundCurrency(12.345), 12.35);
});

test('settlement filters match the YYYY-MM month field', () => {
    assert.deepEqual(getSettlementMonthFilter('December', '2026'), { month: '2026-12' });
    assert.deepEqual(getSettlementMonthFilter('2026-12'), { month: '2026-12' });
    assert.equal(getSettlementMonthFilter('December').month.test('2026-12'), true);
    assert.equal(getSettlementMonthFilter(undefined, '2026').month.test('2026-12'), true);
    assert.throws(() => getSettlementMonthFilter('NotAMonth', '2026'), /Month filter is invalid/);
    assert.throws(() => getSettlementMonthFilter('2025-12', '2026'), /do not match/);
});

test('only closed settlement months are eligible for payout clearance', () => {
    const date = new Date(2026, 11, 6);
    assert.equal(getCurrentSettlementMonth(date), '2026-12');
    assert.equal(getPreviousSettlementMonth(date), '2026-11');
    assert.equal(isClosedSettlementMonth('2026-11', date), true);
    assert.equal(isClosedSettlementMonth('2026-12', date), false);
});

test('settlement state transitions require verified manual proof or provider confirmation', () => {
    assert.equal(canTransitionSettlementStatus('pending', 'paid', { source: 'admin' }), false);
    assert.equal(canTransitionSettlementStatus('pending', 'paid', {
        source: 'manual',
        paymentVerified: true,
        transactionId: 'UTR-20261206-1234',
        payoutMethod: 'upi'
    }), true);
    assert.equal(canTransitionSettlementStatus('processing', 'paid', {
        source: 'razorpay-webhook',
        hasRazorpayPayoutId: true
    }), true);
    assert.equal(canTransitionSettlementStatus('paid', 'pending', { source: 'admin' }), false);
    assert.equal(canTransitionSettlementStatus('paid', 'rejected', {
        source: 'razorpay-webhook',
        event: 'payout.reversed'
    }), true);
    assert.equal(canTransitionSettlementStatus('pending', 'cancelled', { source: 'admin' }), true);
});

test('automated settlements retry confirmed failures but not admin rejections or ambiguous states', () => {
    assert.equal(isAutomatedSettlementRetryable({ status: 'pending' }), true);
    assert.equal(isAutomatedSettlementRetryable({
        status: 'rejected',
        statusHistory: [{ status: 'rejected', source: 'razorpay-webhook' }]
    }), true);
    assert.equal(isAutomatedSettlementRetryable({
        status: 'rejected',
        statusHistory: [{ status: 'rejected', source: 'system' }]
    }), true);
    assert.equal(isAutomatedSettlementRetryable({
        status: 'rejected',
        statusHistory: [{ status: 'rejected', source: 'admin' }]
    }), false);
    assert.equal(isAutomatedSettlementRetryable({ status: 'processing' }), false);
    assert.equal(isAutomatedSettlementRetryable({ status: 'paid' }), false);
});

test('commission settlement metrics count credits and orders without counting reversals', () => {
    assert.deepEqual(summarizePendingCommissionEntries([
        { amount: 120, orderId: 'order-1', transactionType: 'CREDIT', status: 'PENDING' },
        { amount: 80, orderId: 'order-2', transactionType: 'CREDIT', status: 'PENDING' },
        { amount: -80, orderId: 'order-2', transactionType: 'REVERSAL', status: 'PENDING' }
    ]), {
        amount: 120,
        totalCommissions: 2,
        totalOrders: 2,
        duplicateCommissionEntries: 0
    });
});

test('settlements carry pending reversal adjustments forward without re-settling old credits', () => {
    const filter = getSettlementEligibleTransactionFilter('agent-1', '2026-12');
    assert.deepEqual(filter, {
        agentId: 'agent-1',
        status: 'PENDING',
        $or: [
            { month: '2026-12', transactionType: { $ne: 'REVERSAL' } },
            { month: { $lte: '2026-12' }, transactionType: 'REVERSAL' }
        ]
    });
});

test('duplicate commission entries are counted once and block settlement pending reconciliation', () => {
    const ledger = summarizeCommissionMonth([
        {
            agentId: 'agent-1',
            orderId: 'order-1',
            amount: 2,
            status: 'PENDING',
            createdAt: new Date('2026-12-01T10:00:00Z')
        },
        {
            agentId: 'agent-1',
            orderId: 'order-1',
            amount: 2,
            status: 'PENDING',
            createdAt: new Date('2026-12-01T10:01:00Z')
        },
        {
            agentId: 'agent-1',
            orderId: 'order-2',
            amount: -5,
            status: 'PENDING',
            transactionType: 'REVERSAL'
        }
    ]);

    assert.equal(ledger.unsettledAmount, -3);
    assert.equal(ledger.totalCommissions, 1);
    assert.equal(ledger.totalOrders, 1);
    assert.equal(ledger.duplicateCommissionEntries, 1);

    const summary = buildUnsettledCommissionSummary({
        agentId: 'agent-1',
        month: '2026-12',
        ledger,
        asOf: new Date(2026, 11, 11)
    });
    assert.equal(summary.reconciliationRequired, true);
    assert.equal(summary.availablePayableBalance, 0);
    assert.equal(summary.canSettle, false);
    assert.equal(
        summary.message,
        'Duplicate commission entries were found and require reconciliation. Commissions for 2026-12 are not payable until the month closes.'
    );
});

test('commission summary reports earned and settled ledger amounts without making them payable twice', () => {
    const summary = buildUnsettledCommissionSummary({
        agentId: 'agent-1',
        month: '2026-11',
        ledger: {
            totalEarned: 1500,
            totalCommissions: 3,
            totalOrders: 3,
            unsettledAmount: 1000,
            settledCommissionAmount: 500,
            pendingEntryCount: 2,
            pendingOrders: 2
        },
        settlement: { status: 'pending', amount: 1000, totalCommissions: 2, totalOrders: 2 }
    });
    assert.equal(summary.totalEarned, 1500);
    assert.equal(summary.alreadySettledAmount, 500);
    assert.equal(summary.unsettledAmount, 1000);
    assert.equal(summary.availablePayableBalance, 1000);
    assert.equal(summary.canSettle, true);

    const paidSummary = buildUnsettledCommissionSummary({
        agentId: 'agent-1',
        month: '2026-11',
        ledger: {
            totalEarned: 1500,
            totalCommissions: 3,
            totalOrders: 3,
            settledCommissionAmount: 1500
        },
        settlement: { status: 'paid', amount: 1500 }
    });
    assert.equal(paidSummary.alreadySettledAmount, 1500);
    assert.equal(paidSummary.availablePayableBalance, 0);
    assert.equal(paidSummary.canSettle, false);
});

test('commission summary identifies stale settlement snapshots and processing payouts', () => {
    const stale = buildUnsettledCommissionSummary({
        agentId: 'agent-1',
        month: '2026-11',
        ledger: { unsettledAmount: 100, pendingEntryCount: 1, totalCommissions: 1, totalOrders: 1 },
        settlement: { status: 'pending', amount: 150, totalCommissions: 1, totalOrders: 1 }
    });
    assert.equal(stale.reconciliationRequired, true);
    assert.equal(stale.availablePayableBalance, 0);

    const processing = buildUnsettledCommissionSummary({
        agentId: 'agent-1',
        month: '2026-11',
        ledger: { processingAmount: 100 },
        settlement: { status: 'processing', amount: 100 }
    });
    assert.equal(processing.processingAmount, 100);
    assert.equal(processing.availablePayableBalance, 0);
    assert.equal(processing.message, 'A payout is already processing for this month.');
});

test('commission summary explains when the selected month has no eligible entries', () => {
    const summary = buildUnsettledCommissionSummary({
        agentId: 'agent-1',
        month: '2026-11',
        ledger: {}
    });

    assert.equal(summary.totalEarned, 0);
    assert.equal(summary.totalCommissions, 0);
    assert.equal(summary.availablePayableBalance, 0);
    assert.equal(summary.message, 'No eligible commission entries were found for 2026-11.');
});

test('open-month commissions are visible but not payable until the month closes', () => {
    const summary = buildUnsettledCommissionSummary({
        agentId: 'agent-1',
        month: '2026-12',
        ledger: {
            totalEarned: 60.9,
            totalCommissions: 14,
            totalOrders: 14,
            unsettledAmount: 60.9,
            pendingEntryCount: 14,
            pendingOrders: 14
        },
        asOf: new Date(2026, 11, 11)
    });

    assert.equal(summary.totalEarned, 60.9);
    assert.equal(summary.unsettledAmount, 60.9);
    assert.equal(summary.availablePayableBalance, 0);
    assert.equal(summary.canSettle, false);
    assert.equal(summary.message, 'Commissions for 2026-12 are not payable until the month closes.');
});

test('reward wallet totals use ledger-derived and transaction-derived values', () => {
    assert.deepEqual(summarizeRewardWallet({
        availableBalance: 75,
        lifetimeEarned: 120,
        transactionTotals: [
            { _id: { type: 'REWARD_LOCKED', status: 'PENDING' }, amount: 8 },
            { _id: { type: 'REWARD_REDEEMED', status: 'COMPLETED' }, amount: 25 },
            { _id: { type: 'REWARD_EXPIRED', status: 'COMPLETED' }, amount: 12 }
        ]
    }), {
        balance: 75,
        locked: 8,
        lifetimeEarned: 120,
        redeemed: 25,
        expired: 12,
        pending: 8
    });
});
