import mongoose from 'mongoose';

const orderSchema = new mongoose.Schema({
    orderNumber: { type: String, required: true, unique: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    subtotal: { type: Number, required: true },
    tax: { type: Number, default: 0 },
    shippingCost: { type: Number, default: 0 },
    total: { type: Number, required: true },
    pointsUsed: { type: Number, default: 0 },

    currency: { type: String, default: 'INR' },
    paymentStatus: {
        type: String,
        enum: ['UNPAID', 'AUTHORIZED', 'PAID', 'PARTIALLY_REFUNDED', 'FAILED', 'REFUNDED', 'CANCELLED'],
        default: 'UNPAID'
    },
    paymentMethod: {
        type: String,
        enum: ['COD', 'UPI', 'CARD', 'ONLINE', 'POSTPAID'],
        default: 'ONLINE'
    },

    items: [{
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        name: String,
        quantity: { type: Number, required: true },
        priceAtPurchase: { type: Number, required: true },
        image: String
    }],

    status: {
        type: String,
        enum: ['PAYMENT_PENDING', 'PENDING', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'REFUNDED'],
        default: 'PENDING'
    },

    shippingAddress: {
        name: String,
        street: String,
        city: String,
        state: String,
        zip: String,
        phone: String,
        countryCode: { type: String, default: '91' }
    },

    timeline: [{
        status: String,
        timestamp: { type: Date, default: Date.now },
        note: String,
        actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
    }],

    agentCommission: {
        rate: Number,
        amount: { type: Number, default: 0 },
        isCredited: { type: Boolean, default: false }
    },
    salonRewardPoints: {
        earned: { type: Number, default: 0 },
        redeemed: { type: Number, default: 0 },
        isCredited: { type: Boolean, default: false },
        currentOrdersCountAtLastRedemption: { type: Number },
        previousOrdersCountAtLastRedemption: { type: Number },
        currentPrepaidOrdersCountAtLastRedemption: { type: Number },
        previousPrepaidOrdersCountAtLastRedemption: { type: Number }
    },

    commissionCalculated: { type: Boolean, default: false },
    stockRestored: { type: Boolean, default: false },
    isAdminViewed: { type: Boolean, default: false },

    paymentDetails: {
        paymentGatewayOrderId: { type: String, index: true },
        razorpay_order_id: { type: String },
        razorpay_payment_id: { type: String, index: true },
        razorpay_signature: { type: String },
        signatureVerified: { type: Boolean, default: false },
        capturedAt: { type: Date },
        failedAt: { type: Date },
        failureReason: { type: String },
        refundedAmount: { type: Number, default: 0 },
        refundIds: { type: [String], default: [] },
        refundFailureReason: { type: String },
        codCollectionConfirmedAt: { type: Date },
        codCollectionConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
    }

}, { timestamps: true });

export default mongoose.models.Order || mongoose.model('Order', orderSchema);
