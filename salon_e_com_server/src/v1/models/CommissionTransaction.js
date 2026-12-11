import mongoose from 'mongoose';

const commissionTransactionSchema = new mongoose.Schema({
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    transactionType: { type: String, enum: ['CREDIT', 'REVERSAL'], default: 'CREDIT' },
    amount: { type: Number, required: true },
    pointsCredited: { type: Number, default: 0 },
    pointsReversed: { type: Number, default: 0 },
    month: { type: String, required: true }, // YYYY-MM
    status: {
        type: String,
        enum: ['PENDING', 'PROCESSING', 'SETTLED', 'CANCELLED'],
        default: 'PENDING'
    }
}, { timestamps: true });

commissionTransactionSchema.index(
    { orderId: 1, transactionType: 1 },
    {
        unique: true,
        partialFilterExpression: { transactionType: { $type: 'string' } },
        name: 'unique_commission_type_per_order'
    }
);

export default mongoose.models.CommissionTransaction || mongoose.model('CommissionTransaction', commissionTransactionSchema);
