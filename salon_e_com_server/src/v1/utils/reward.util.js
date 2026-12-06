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
