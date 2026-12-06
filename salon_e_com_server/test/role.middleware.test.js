import test from 'node:test';
import assert from 'node:assert/strict';
import { authorize } from '../src/v1/middleware/role.middleware.js';
import { validateAndNormalizeSlab } from '../src/v1/services/commissionSlab.service.js';

test('role middleware rejects ADMIN and AGENT from customer-only routes', () => {
    for (const role of ['ADMIN', 'AGENT']) {
        const middleware = authorize('SALON_OWNER');
        let statusCode;
        let nextCalled = false;
        middleware(
            { user: { role } },
            { status(code) { statusCode = code; return { json() {} }; } },
            () => { nextCalled = true; }
        );
        assert.equal(statusCode, 403);
        assert.equal(nextCalled, false);
    }
});

test('role middleware allows a SALON_OWNER on customer routes', () => {
    const middleware = authorize('SALON_OWNER');
    let nextCalled = false;
    middleware(
        { user: { role: 'SALON_OWNER' } },
        { status() { return { json() {} }; } },
        () => { nextCalled = true; }
    );
    assert.equal(nextCalled, true);
});

test('commission slab validation rejects invalid ranges and percentages', () => {
    assert.throws(
        () => validateAndNormalizeSlab({ minAmount: 100, maxAmount: 50, commissionPercentage: 5 }),
        /Maximum amount/
    );
    assert.throws(
        () => validateAndNormalizeSlab({ minAmount: 0, maxAmount: 100, commissionPercentage: 101 }),
        /Commission percentage/
    );
});

test('commission slab validation normalizes valid input', () => {
    assert.deepEqual(
        validateAndNormalizeSlab({ minAmount: '100', maxAmount: '', commissionPercentage: '7.5', isActive: true }),
        { minAmount: 100, maxAmount: null, commissionPercentage: 7.5, isActive: true }
    );
});
