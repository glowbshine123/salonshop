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

const commissionStatusPriority = {
    CANCELLED: 0,
    PENDING: 1,
    PROCESSING: 2,
    SETTLED: 3
};

export const deduplicateCommissionEntries = (transactions = []) => {
    const entriesByOrder = new Map();

    transactions.forEach((transaction, index) => {
        const orderId = transaction.orderId?.toString();
        const agentId = transaction.agentId?.toString() || '';
        const type = transaction.transactionType === 'REVERSAL' ? 'REVERSAL' : 'CREDIT';
        const identity = orderId
            ? `${agentId}:${orderId}:${type}`
            : `${agentId}:transaction:${transaction._id?.toString() || index}`;
        const entries = entriesByOrder.get(identity) || [];
        entries.push(transaction);
        entriesByOrder.set(identity, entries);
    });

    const uniqueEntries = [];
    let duplicateCommissionEntries = 0;

    for (const entries of entriesByOrder.values()) {
        duplicateCommissionEntries += entries.length - 1;
        const [canonicalEntry] = entries.sort((left, right) => {
            const priorityDifference =
                (commissionStatusPriority[right.status] || 0) -
                (commissionStatusPriority[left.status] || 0);
            if (priorityDifference !== 0) return priorityDifference;

            const leftCreatedAt = left.createdAt ? new Date(left.createdAt).getTime() : 0;
            const rightCreatedAt = right.createdAt ? new Date(right.createdAt).getTime() : 0;
            return leftCreatedAt - rightCreatedAt;
        });
        uniqueEntries.push(canonicalEntry);
    }

    return { transactions: uniqueEntries, duplicateCommissionEntries };
};

export const summarizeCommissionMonth = (transactions = []) => {
    const { transactions: uniqueTransactions, duplicateCommissionEntries } =
        deduplicateCommissionEntries(transactions);
    const summary = {
        unsettledAmount: 0,
        processingAmount: 0,
        settledCommissionAmount: 0,
        totalEarned: 0,
        totalCommissions: 0,
        pendingEntryCount: 0,
        totalOrders: 0,
        pendingOrders: 0,
        duplicateCommissionEntries
    };

    for (const transaction of uniqueTransactions) {
        const amount = Number(transaction.amount || 0);
        if (transaction.transactionType === 'REVERSAL') {
            if (transaction.status === 'PENDING') summary.unsettledAmount += amount;
            if (transaction.status === 'PROCESSING') summary.processingAmount += amount;
            continue;
        }

        if (!['PENDING', 'PROCESSING', 'SETTLED'].includes(transaction.status)) continue;
        summary.totalEarned += amount;
        summary.totalCommissions += 1;
        summary.totalOrders += 1;

        if (transaction.status === 'PENDING') {
            summary.unsettledAmount += amount;
            summary.pendingEntryCount += 1;
            summary.pendingOrders += 1;
        } else if (transaction.status === 'PROCESSING') {
            summary.processingAmount += amount;
        } else if (transaction.status === 'SETTLED') {
            summary.settledCommissionAmount += amount;
        }
    }

    for (const key of [
        'unsettledAmount',
        'processingAmount',
        'settledCommissionAmount',
        'totalEarned'
    ]) {
        summary[key] = roundCurrency(summary[key]);
    }

    return summary;
};

export const getSettlementEligibleTransactionFilter = (agentId, month, status = 'PENDING') => ({
    agentId,
    status,
    $or: [
        { month, transactionType: { $ne: 'REVERSAL' } },
        { month: { $lte: month }, transactionType: 'REVERSAL' }
    ]
});

export const summarizePendingCommissionEntries = (entries = []) => {
    const summary = summarizeCommissionMonth(entries);
    return {
        amount: summary.unsettledAmount,
        totalCommissions: summary.totalCommissions,
        totalOrders: summary.totalOrders,
        duplicateCommissionEntries: summary.duplicateCommissionEntries
    };
};

export const buildUnsettledCommissionSummary = ({
    agentId,
    month,
    ledger = {},
    settlement,
    asOf = new Date()
}) => {
    const amount = roundCurrency(ledger.unsettledAmount || 0);
    const totalEarned = roundCurrency(ledger.totalEarned || 0);
    const totalCommissions = Number(ledger.totalCommissions || 0);
    const totalOrders = Number(ledger.totalOrders || 0);
    const duplicateCommissionEntries = Number(ledger.duplicateCommissionEntries || 0);
    const alreadySettledAmount = settlement?.status === 'paid'
        ? roundCurrency(settlement.amount || 0)
        : roundCurrency(ledger.settledCommissionAmount || 0);
    const settledOrProcessing = ['paid', 'processing'].includes(settlement?.status);
    const settlementSnapshotMatches = !settlement || settledOrProcessing || (
        roundCurrency(settlement.amount || 0) === amount &&
        [totalCommissions, Number(ledger.pendingEntryCount || 0)].includes(Number(settlement.totalCommissions || 0)) &&
        [totalOrders, Number(ledger.pendingOrders || 0)].includes(Number(settlement.totalOrders || 0))
    );
    const monthClosed = isClosedSettlementMonth(month, asOf);
    const reconciliationRequired = duplicateCommissionEntries > 0 || !settlementSnapshotMatches;
    const canSettle = amount > 0 && monthClosed && !settledOrProcessing && !reconciliationRequired;
    let message = null;
    if (duplicateCommissionEntries > 0) {
        message = 'Duplicate commission entries were found and require reconciliation.';
        if (!monthClosed) {
            message += ` Commissions for ${month} are not payable until the month closes.`;
        }
    } else if (reconciliationRequired) {
        message = 'The commission ledger differs from the settlement record and requires reconciliation.';
    } else if (settlement?.status === 'processing') {
        message = 'A payout is already processing for this month.';
    } else if (settlement?.status === 'paid') {
        message = 'This month has already been settled.';
    } else if (!monthClosed) {
        message = `Commissions for ${month} are not payable until the month closes.`;
    } else if (amount <= 0) {
        message = totalCommissions === 0
            ? `No eligible commission entries were found for ${month}.`
            : 'This month has no payable commission balance.';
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
        duplicateCommissionEntries,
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
