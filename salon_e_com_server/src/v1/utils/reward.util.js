export const successfulRewardPaymentFilter = {
    paymentStatus: 'PAID'
};

export const shouldLockOrderRewards = () => true;

export const isPrepaidRewardProgressOrder = ({ status, paymentStatus, paymentMethod }) => (
    ['DELIVERED', 'COMPLETED'].includes(status) &&
    paymentStatus === 'PAID' &&
    !['COD', 'POSTPAID'].includes(String(paymentMethod || '').toUpperCase())
);

// Turns a product's stored/submitted reward % into a number, or undefined when
// it is blank (null, '', 'null', 'undefined') so the global default applies.
export const normalizeRewardPercentage = (value) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '' || trimmed === 'null' || trimmed === 'undefined') return undefined;
    }
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 100) return undefined;
    return n;
};

export const resolveRewardPercentage = (productPercentage, defaultPercentage) => {
    const normalized = normalizeRewardPercentage(productPercentage);
    return normalized === undefined ? defaultPercentage : normalized;
};

export const isSuccessfulRewardOrder = ({ status, paymentStatus, paymentMethod }) => {
    if (!['DELIVERED', 'COMPLETED'].includes(status)) return false;
    if (paymentStatus !== 'PAID') return false;
    return !['FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'CANCELLED'].includes(paymentStatus);
};

export const getRewardReversalPlan = ({ earnedPoints, remainingPoints, expiredPoints = 0 }) => {
    const earned = Math.max(0, Number(earnedPoints) || 0);
    const remaining = Math.min(earned, Math.max(0, Number(remainingPoints) || 0));
    const expired = Math.min(earned - remaining, Math.max(0, Number(expiredPoints) || 0));

    return {
        pointsRemovedFromBalance: remaining,
        pointsAlreadySpent: Math.max(0, earned - remaining - expired)
    };
};

export const summarizeRewardWallet = ({ availableBalance, transactionTotals, lifetimeEarned }) => {
    const getTotal = (type, status) => transactionTotals.find(
        (total) => total._id.type === type && total._id.status === status
    )?.amount || 0;
    const pending = getTotal('REWARD_LOCKED', 'PENDING') + getTotal('REWARD_EARNED', 'PENDING');

    return {
        balance: availableBalance || 0,
        locked: pending,
        lifetimeEarned: lifetimeEarned || 0,
        redeemed: getTotal('REWARD_REDEEMED', 'COMPLETED'),
        expired: getTotal('REWARD_EXPIRED', 'COMPLETED'),
        pending
    };
};
