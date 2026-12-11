export const settlementStatuses = ['pending', 'processing', 'paid', 'rejected', 'cancelled'];
export const payoutMethods = ['gpay', 'upi', 'bank_transfer', 'other'];

export const isValidSettlementMonth = (month) => (
    typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
);

export const isValidTransactionId = (transactionId) => (
    typeof transactionId === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._/-]{3,99}$/.test(transactionId.trim())
);

export const isValidPayoutMethod = (payoutMethod) => payoutMethods.includes(payoutMethod);

export const isAutomatedSettlementRetryable = (settlement) => {
    if (settlement?.status === 'pending') return true;
    if (settlement?.status !== 'rejected') return false;

    const lastStatus = settlement.statusHistory?.[settlement.statusHistory.length - 1];
    return lastStatus?.status === 'rejected' &&
        ['system', 'razorpay-webhook'].includes(lastStatus.source);
};

export const canTransitionSettlementStatus = (currentStatus, newStatus, {
    source,
    event,
    hasRazorpayPayoutId = false,
    paymentVerified = false,
    transactionId,
    payoutMethod
} = {}) => {
    if (!settlementStatuses.includes(currentStatus) || !settlementStatuses.includes(newStatus)) {
        return false;
    }
    if (currentStatus === newStatus) return true;

    if (currentStatus === 'paid') {
        return source === 'razorpay-webhook' &&
            event === 'payout.reversed' &&
            newStatus === 'rejected';
    }

    if (newStatus === 'paid') {
        if (source === 'razorpay-webhook') {
            return currentStatus === 'processing' && hasRazorpayPayoutId;
        }
        return source === 'manual' &&
            ['pending', 'rejected', 'cancelled'].includes(currentStatus) &&
            paymentVerified === true &&
            isValidTransactionId(transactionId) &&
            isValidPayoutMethod(payoutMethod);
    }

    if (source === 'admin') {
        return currentStatus === 'pending' && ['rejected', 'cancelled'].includes(newStatus);
    }

    if (source === 'system') {
        return currentStatus === 'pending' && newStatus === 'processing';
    }

    if (source === 'razorpay-webhook') {
        return event !== 'payout.reversed' &&
            currentStatus === 'processing' &&
            newStatus === 'rejected';
    }

    return false;
};

export const roundCurrency = (amount) => Math.round((Number(amount) + Number.EPSILON) * 100) / 100;

export const summarizePendingCommissionEntries = (entries = []) => {
    const credits = entries.filter((entry) => entry.transactionType !== 'REVERSAL');
    return {
        amount: roundCurrency(entries.reduce((sum, entry) => sum + Number(entry.amount || 0), 0)),
        totalCommissions: credits.length,
        totalOrders: new Set(credits.map((entry) => entry.orderId?.toString()).filter(Boolean)).size
    };
};

export const buildUnsettledCommissionSummary = ({ agentId, month, ledger = {}, settlement }) => {
    const amount = roundCurrency(ledger.unsettledAmount || 0);
    const totalEarned = roundCurrency(ledger.totalEarned || 0);
    const totalCommissions = Number(ledger.totalCommissions || 0);
    const totalOrders = Number(ledger.totalOrders || 0);
    const alreadySettledAmount = settlement?.status === 'paid'
        ? roundCurrency(settlement.amount || 0)
        : roundCurrency(ledger.settledCommissionAmount || 0);
    const settledOrProcessing = ['paid', 'processing'].includes(settlement?.status);
    const settlementSnapshotMatches = !settlement || settledOrProcessing || (
        roundCurrency(settlement.amount || 0) === amount &&
        [totalCommissions, Number(ledger.pendingEntryCount || 0)].includes(Number(settlement.totalCommissions || 0)) &&
        [totalOrders, Number(ledger.pendingOrders || 0)].includes(Number(settlement.totalOrders || 0))
    );
    const reconciliationRequired = !settlementSnapshotMatches;
    const canSettle = amount > 0 && !settledOrProcessing && !reconciliationRequired;
    let message = null;
    if (reconciliationRequired) {
        message = 'The commission ledger differs from the settlement record and requires reconciliation.';
    } else if (settlement?.status === 'processing') {
        message = 'A payout is already processing for this month.';
    } else if (settlement?.status === 'paid') {
        message = 'This month has already been settled.';
    } else if (amount <= 0) {
        message = 'This month has no payable commission balance.';
    }

    return {
        agentId,
        month,
        totalEarned,
        totalCommissions,
        totalOrders,
        alreadySettledAmount,
        unsettledAmount: amount,
        availablePayableBalance: canSettle ? amount : 0,
        processingAmount: roundCurrency(ledger.processingAmount || 0),
        amount,
        canSettle,
        reconciliationRequired,
        settlementStatus: settlement?.status || null,
        settledAt: settlement?.settledAt || null,
        transactionId: settlement?.transactionId || null,
        message
    };
};

export const getCurrentSettlementMonth = (date = new Date()) => (
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
);

export const getPreviousSettlementMonth = (date = new Date()) => {
    const previousMonthDate = new Date(date.getFullYear(), date.getMonth() - 1, 1);
    return getCurrentSettlementMonth(previousMonthDate);
};

export const isClosedSettlementMonth = (month, date = new Date()) => (
    isValidSettlementMonth(month) && month < getCurrentSettlementMonth(date)
);

export const getSettlementMonthFilter = (month, year) => {
    const yearValue = year ? String(year) : null;
    if (yearValue && !/^\d{4}$/.test(yearValue)) throw new Error('Year must use YYYY format.');

    if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) {
        if (yearValue && !String(month).startsWith(`${yearValue}-`)) {
            throw new Error('Month and year filters do not match.');
        }
        return { month: String(month) };
    }

    if (month) {
        const monthNames = [
            'january', 'february', 'march', 'april', 'may', 'june',
            'july', 'august', 'september', 'october', 'november', 'december'
        ];
        const value = String(month).trim().toLowerCase();
        const monthIndex = monthNames.indexOf(value);
        const numericMonth = /^\d{1,2}$/.test(value) ? Number(value) - 1 : monthIndex;
        if (numericMonth < 0 || numericMonth > 11) throw new Error('Month filter is invalid.');

        const monthPart = String(numericMonth + 1).padStart(2, '0');
        return { month: yearValue ? `${yearValue}-${monthPart}` : new RegExp(`-${monthPart}$`) };
    }

    if (yearValue) return { month: new RegExp(`^${yearValue}-`) };
    return null;
};
