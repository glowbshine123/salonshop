const payoutEventStatuses = {
    'payout.processed': 'paid',
    'payout.failed': 'rejected',
    'payout.rejected': 'rejected',
    'payout.reversed': 'rejected'
};

export const getSettlementStatusForPayoutEvent = (event) => payoutEventStatuses[event] || null;
