import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isSuccessfulRewardOrder,
    isPrepaidRewardProgressOrder,
    shouldLockOrderRewards
} from '../src/v1/utils/reward.util.js';
import {
    summarizeCommissionLedger,
    summarizeCurrentMonthPendingCommissions
} from '../src/v1/services/commission.service.js';

test('prepaid rewards require successful payment while COD earns directly after delivery', () => {
    assert.equal(isSuccessfulRewardOrder({
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        paymentMethod: 'ONLINE'
    }), true);
    assert.equal(isSuccessfulRewardOrder({
        status: 'COMPLETED',
        paymentStatus: 'UNPAID',
        paymentMethod: 'ONLINE'
    }), false);
    assert.equal(isSuccessfulRewardOrder({
        status: 'DELIVERED',
        paymentStatus: 'UNPAID',
        paymentMethod: 'COD'
    }), true);
    assert.equal(isSuccessfulRewardOrder({
        status: 'DELIVERED',
        paymentStatus: 'REFUNDED',
        paymentMethod: 'COD'
    }), false);
});

test('COD rewards bypass locking while prepaid rewards keep the lock path', () => {
    assert.equal(shouldLockOrderRewards({ paymentMethod: 'COD' }), false);
    assert.equal(shouldLockOrderRewards({ paymentMethod: 'ONLINE' }), true);
    assert.equal(shouldLockOrderRewards({ paymentMethod: 'UPI' }), true);
    assert.equal(isPrepaidRewardProgressOrder({
        status: 'DELIVERED',
        paymentStatus: 'UNPAID',
        paymentMethod: 'COD'
    }), false);
    assert.equal(isPrepaidRewardProgressOrder({
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        paymentMethod: 'ONLINE'
    }), true);
});

test('commission balances separate available, pending, settled, reversed, and lifetime ledger totals', () => {
    const summary = summarizeCommissionLedger({
        agentId: 'agent-1',
        asOf: new Date(2026, 11, 11),
        transactions: [
            { amount: 100, pointsCredited: 100, month: '2026-11', status: 'PENDING', transactionType: 'CREDIT' },
            { amount: 50, pointsCredited: 50, month: '2027-01', status: 'PENDING', transactionType: 'CREDIT' },
            { amount: 70, pointsCredited: 70, month: '2026-12', status: 'SETTLED', transactionType: 'CREDIT' },
            { amount: 40, pointsCredited: 40, month: '2026-10', status: 'PENDING', transactionType: 'CREDIT' },
            { orderId: 'reversed-order', amount: -20, pointsReversed: 20, month: '2027-01', status: 'PENDING', transactionType: 'REVERSAL' },
            { orderId: 'cancelled-order', amount: 20, pointsCredited: 20, pointsReversed: 20, month: '2026-10', status: 'CANCELLED', transactionType: 'CREDIT' }
        ],
        settlements: [
            { amount: 40, month: '2026-10' },
            { amount: 70, month: '2026-12' }
        ]
    });

    assert.equal(summary.available, 140);
    assert.equal(summary.availablePoints, 140);
    assert.equal(summary.pending, 30);
    assert.equal(summary.pendingPoints, 30);
    assert.equal(summary.settled, 70);
    assert.equal(summary.settledPoints, 70);
    assert.equal(summary.lifetimeCommission, 240);
    assert.equal(summary.lifetimeSettled, 110);
    assert.deepEqual(summary.availableByMonth, [
        { month: '2026-10', amount: 40, points: 40 },
        { month: '2026-11', amount: 100, points: 100 }
    ]);
});

test('a paid settlement does not hide later pending commissions in the same open month', () => {
    const summary = summarizeCommissionLedger({
        agentId: 'agent-1',
        asOf: new Date(2026, 11, 11),
        transactions: [
            { amount: 277, pointsCredited: 277, month: '2026-12', status: 'SETTLED', transactionType: 'CREDIT' },
            { amount: 60.9, pointsCredited: 61, month: '2026-12', status: 'PENDING', transactionType: 'CREDIT' }
        ],
        settlements: [{ amount: 277, month: '2026-12' }]
    });

    assert.equal(summary.pending, 60.9);
    assert.equal(summary.available, 0);
    assert.equal(summary.settled, 277);
    assert.equal(summary.lifetimeSettled, 277);
});

test('current-month agent earnings come from pending ledger credits, not stale profile totals', () => {
    const earnings = summarizeCurrentMonthPendingCommissions([
        { agentId: 'agent-1', amount: 20.25, status: 'PENDING' },
        { agentId: 'agent-1', amount: 4.5, status: 'PENDING', transactionType: 'CREDIT' },
        { agentId: 'agent-1', amount: 100, status: 'SETTLED', transactionType: 'CREDIT' },
        { agentId: 'agent-1', amount: 10, status: 'PENDING', transactionType: 'REVERSAL' },
        { agentId: 'agent-2', amount: 50, status: 'CANCELLED', transactionType: 'CREDIT' }
    ]);

    assert.equal(earnings.get('agent-1'), 24.75);
    assert.equal(earnings.has('agent-2'), false);
});

test('commission ledger and current-month earnings do not count duplicate order credits twice', () => {
    const duplicateCredits = [
        {
            agentId: 'agent-1',
            orderId: 'order-1',
            amount: 2,
            pointsCredited: 2,
            month: '2026-12',
            status: 'PENDING',
            transactionType: 'CREDIT'
        },
        {
            agentId: 'agent-1',
            orderId: 'order-1',
            amount: 2,
            pointsCredited: 2,
            month: '2026-12',
            status: 'PENDING',
            transactionType: 'CREDIT'
        }
    ];

    const summary = summarizeCommissionLedger({
        agentId: 'agent-1',
        asOf: new Date(2026, 11, 11),
        transactions: duplicateCredits,
        settlements: []
    });
    assert.equal(summary.pending, 2);
    assert.equal(summary.pendingPoints, 2);
    assert.equal(summary.lifetimeCommission, 2);

    const earnings = summarizeCurrentMonthPendingCommissions(duplicateCredits);
    assert.equal(earnings.get('agent-1'), 2);
});
