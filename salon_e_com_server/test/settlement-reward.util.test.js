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
    roundCurrency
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
