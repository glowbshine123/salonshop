import test from 'node:test';
import assert from 'node:assert/strict';
import { getSettlementStatusForPayoutEvent } from '../src/v1/utils/payoutStatus.util.js';
import { isSuccessfulRewardOrder } from '../src/v1/utils/reward.util.js';

test('reward progress counts only successful delivered orders', () => {
    assert.equal(isSuccessfulRewardOrder({
        status: 'DELIVERED',
        paymentStatus: 'PAID',
        paymentMethod: 'ONLINE'
    }), true);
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
        paymentStatus: 'UNPAID',
        paymentMethod: 'ONLINE'
    }), false);
    assert.equal(isSuccessfulRewardOrder({
        status: 'DELIVERED',
        paymentStatus: 'FAILED',
        paymentMethod: 'ONLINE'
    }), false);
    assert.equal(isSuccessfulRewardOrder({
        status: 'CANCELLED',
        paymentStatus: 'PAID',
        paymentMethod: 'ONLINE'
    }), false);
});

test('Razorpay payout events map to valid settlement states', () => {
    assert.equal(getSettlementStatusForPayoutEvent('payout.processed'), 'paid');
    assert.equal(getSettlementStatusForPayoutEvent('payout.failed'), 'rejected');
    assert.equal(getSettlementStatusForPayoutEvent('payout.rejected'), 'rejected');
    assert.equal(getSettlementStatusForPayoutEvent('payout.reversed'), 'rejected');
    assert.equal(getSettlementStatusForPayoutEvent('payment.captured'), null);
});
