export const ORDER_STATUS_TRANSITIONS = Object.freeze({
    PAYMENT_PENDING: ['CANCELLED'],
    PENDING: ['PAID', 'PROCESSING', 'CANCELLED'],
    PAID: ['PROCESSING', 'CANCELLED'],
    PROCESSING: ['SHIPPED', 'CANCELLED'],
    SHIPPED: ['DELIVERED'],
    DELIVERED: ['COMPLETED'],
    COMPLETED: [],
    CANCELLED: [],
    REFUNDED: []
});

export const canTransitionOrderStatus = (currentStatus, nextStatus) => (
    currentStatus === nextStatus ||
    (ORDER_STATUS_TRANSITIONS[currentStatus] || []).includes(nextStatus)
);

export const getReopenStatus = (order) => {
    if (!order || order.status !== 'CANCELLED') {
        throw new Error('Only cancelled orders can be reopened.');
    }
    if (['REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELLED'].includes(order.paymentStatus)) {
        throw new Error('A refunded or cancelled payment cannot be reactivated.');
    }

    const timeline = Array.isArray(order.timeline) ? order.timeline : [];
    const cancellationIndex = timeline.map((event) => event.status).lastIndexOf('CANCELLED');
    if (cancellationIndex < 1) {
        throw new Error('Order history is incomplete; this order cannot be safely reopened.');
    }

    const previousStatus = timeline
        .slice(0, cancellationIndex)
        .reverse()
        .find((event) => Object.prototype.hasOwnProperty.call(ORDER_STATUS_TRANSITIONS, event.status))?.status;
    if (!['PAYMENT_PENDING', 'PENDING', 'PAID', 'PROCESSING'].includes(previousStatus)) {
        throw new Error('Orders that were shipped or delivered require a separate recovery workflow.');
    }

    return previousStatus;
};
