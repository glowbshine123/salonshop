import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRefundAmountPaise } from '../src/v1/controllers/payment.controller.js';

test('full refund defaults to the remaining refundable amount', () => {
    assert.equal(calculateRefundAmountPaise(100000, 0, null), 100000);
    assert.equal(calculateRefundAmountPaise(100000, 40000, null), 60000);
});

test('refund amount rejects invalid and over-refund values', () => {
    assert.equal(calculateRefundAmountPaise(100000, 40000, 70000), null);
    assert.equal(calculateRefundAmountPaise(100000, 40000, 0), null);
    assert.equal(calculateRefundAmountPaise(100000, 40000, -1), null);
    assert.equal(calculateRefundAmountPaise(100000, 100000, null), null);
});

test('partial refund accepts a valid remaining amount', () => {
    assert.equal(calculateRefundAmountPaise(100000, 40000, 25000), 25000);
});
