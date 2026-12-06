import mongoose from 'mongoose';

const settlementSchema = new mongoose.Schema({
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    month: { type: String, required: true }, // YYYY-MM
    amount: { type: Number, required: true },
    totalOrders: { type: Number, default: 0 },
    totalCommissions: { type: Number, default: 0 },
    razorpayPayoutId: { type: String },
    setid: { type: String },
    settledAt: { type: Date },
    payoutMethod: {
        type: String,
        enum: ["gpay", "upi", "bank_transfer", "other"]
    },
    transactionId: { type: String },
    notes: { type: String },
    paymentVerifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    paymentVerifiedAt: { type: Date },
    statusHistory: [{
        status: {
            type: String,
            enum: ['pending', 'processing', 'paid', 'rejected', 'cancelled'],
            required: true
        },
        changedAt: { type: Date, default: Date.now },
        source: { type: String, enum: ['system', 'admin', 'manual', 'razorpay-webhook'], required: true },
        actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        transactionId: String,
        note: String
    }],
    status: {
        type: String,
        enum: ['pending', 'processing', 'paid', 'rejected', 'cancelled'],
        default: 'pending'
    }
}, { timestamps: true });

// Pre-save hook to generate setid if not present
settlementSchema.pre('save', function (next) {
    if (!this.setid && this._id) {
        this.setid = `SET-${this._id.toString().slice(-8).toUpperCase()}`;
    }
    next();
});

// Ensure idempotency: one agent per month
settlementSchema.index({ agentId: 1, month: 1 }, { unique: true });

export default mongoose.models.Settlement || mongoose.model('Settlement', settlementSchema);
