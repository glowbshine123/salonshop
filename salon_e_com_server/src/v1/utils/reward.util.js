export const successfulRewardPaymentFilter = {
    $or: [
        { paymentStatus: 'PAID' },
        { paymentMethod: { $in: ['COD', 'POSTPAID'] } }
    ]
};

export const isSuccessfulRewardOrder = ({ status, paymentStatus, paymentMethod }) => {
    if (!['DELIVERED', 'COMPLETED'].includes(status)) return false;
    if (paymentStatus === 'PAID') return true;
    return ['COD', 'POSTPAID'].includes(String(paymentMethod || '').toUpperCase());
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
