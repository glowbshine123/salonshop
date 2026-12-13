import test from 'node:test';
import assert from 'node:assert/strict';
import {
    isSuccessfulRewardOrder,
    isPrepaidRewardProgressOrder,
    shouldLockOrderRewards,
    getRewardReversalPlan
} from '../src/v1/utils/reward.util.js';
import { canTransitionOrderStatus, getReopenStatus } from '../src/v1/utils/order.util.js';
import {
    summarizeCommissionLedger,
    summarizeCurrentMonthPendingCommissions
} from '../src/v1/services/commission.service.js';

test('all delivered rewards require verified payment, including COD', () => {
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
    }), false);
    assert.equal(isSuccessfulRewardOrder({
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        paymentMethod: 'COD'
    }), true);
    assert.equal(isSuccessfulRewardOrder({
        status: 'DELIVERED',
        paymentStatus: 'REFUNDED',
        paymentMethod: 'COD'
    }), false);
});

test('COD and prepaid rewards remain locked until their eligibility conditions are satisfied', () => {
    assert.equal(shouldLockOrderRewards({ paymentMethod: 'COD' }), true);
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

test('cancellation reverses only unspent points from its own reward batch', () => {
    const spentPointsPlan = getRewardReversalPlan({
        earnedPoints: 2,
        remainingPoints: 0
    });
    assert.deepEqual(spentPointsPlan, {
        pointsRemovedFromBalance: 0,
        pointsAlreadySpent: 2
    });
    assert.equal(64 + 0 - spentPointsPlan.pointsRemovedFromBalance, 64);

    const unspentPointsPlan = getRewardReversalPlan({
        earnedPoints: 2,
        remainingPoints: 2
    });
    assert.equal(64 + 2 - unspentPointsPlan.pointsRemovedFromBalance, 64);
});

test('order transitions do not permit Pending to jump to Completed', () => {
    assert.equal(canTransitionOrderStatus('PENDING', 'COMPLETED'), false);
    assert.equal(canTransitionOrderStatus('PENDING', 'PROCESSING'), true);
    assert.equal(canTransitionOrderStatus('CANCELLED', 'PAID'), false);
});

test('reopening requires an eligible prior state and rejects refunds or shipped orders', () => {
    assert.equal(getReopenStatus({
        status: 'CANCELLED',
        paymentStatus: 'UNPAID',
        timeline: [{ status: 'PENDING' }, { status: 'PROCESSING' }, { status: 'CANCELLED' }]
    }), 'PROCESSING');
    assert.throws(() => getReopenStatus({
        status: 'CANCELLED',
        paymentStatus: 'REFUNDED',
        timeline: [{ status: 'PENDING' }, { status: 'CANCELLED' }]
    }), /refunded/);
    assert.throws(() => getReopenStatus({
        status: 'CANCELLED',
        paymentStatus: 'PAID',
        timeline: [{ status: 'PENDING' }, { status: 'SHIPPED' }, { status: 'CANCELLED' }]
    }), /shipped or delivered/);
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

test('current-month agent earnings come from pending ledger credits, not stale profile totals', () => {
    const earnings = summarizeCurrentMonthPendingCommissions([
        { agentId: 'agent-1', amount: 20.25, status: 'PENDING' },
        { agentId: 'agent-1', amount: 4.5, status: 'PENDING', transactionType: 'CREDIT' },
        { agentId: 'agent-1', amount: 100, status: 'SETTLED', transactionType: 'CREDIT' },
        { agentId: 'agent-1', amount: -10, status: 'PENDING', transactionType: 'REVERSAL' },
        { agentId: 'agent-2', amount: 50, status: 'CANCELLED', transactionType: 'CREDIT' }
    ]);

    assert.equal(earnings.get('agent-1'), 14.75);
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

test('settled commission remains historical while cancellation is recorded as a pending adjustment', () => {
    const summary = summarizeCommissionLedger({
        agentId: 'agent-1',
        asOf: new Date('2026-12-13T00:00:00Z'),
        transactions: [
            {
                agentId: 'agent-1',
                orderId: 'order-1',
                amount: 100,
                pointsCredited: 100,
                month: '2026-11',
                status: 'SETTLED',
                transactionType: 'CREDIT'
            },
            {
                agentId: 'agent-1',
                orderId: 'order-1',
                amount: -100,
                pointsReversed: 100,
                month: '2026-12',
                status: 'PENDING',
                transactionType: 'REVERSAL'
            }
        ],
        settlements: [{ amount: 100, month: '2026-11' }]
    });

    assert.equal(summary.settled, 100);
    assert.equal(summary.pending, -100);
    assert.equal(summary.lifetimeCommission, 0);
    assert.equal(summary.lifetimeSettled, 100);
});
