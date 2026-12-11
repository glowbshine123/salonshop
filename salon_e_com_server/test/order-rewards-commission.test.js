import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isSuccessfulRewardOrder,
    isPrepaidRewardProgressOrder,
    shouldLockOrderRewards
} from '../src/v1/utils/reward.util.js';
import { summarizeCommissionLedger } from '../src/v1/services/commission.service.js';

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

    assert.equal(summary.available, 100);
    assert.equal(summary.availablePoints, 100);
    assert.equal(summary.pending, 30);
    assert.equal(summary.pendingPoints, 30);
    assert.equal(summary.settled, 110);
    assert.equal(summary.settledPoints, 110);
    assert.equal(summary.lifetimeCommission, 240);
    assert.equal(summary.lifetimeSettled, 110);
    assert.deepEqual(summary.availableByMonth, [
        { month: '2026-11', amount: 100, points: 100 }
    ]);
});
