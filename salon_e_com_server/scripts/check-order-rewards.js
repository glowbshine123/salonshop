// Read-only diagnostic: why did an order not credit reward points?
// Usage: node scripts/check-order-rewards.js ORD-1796883248685-128
import dns from 'node:dns';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config();
if (!process.env.VERCEL) dns.setServers(['8.8.8.8', '1.1.1.1']);

const orderNumber = process.argv[2];
if (!orderNumber) {
    console.error('Usage: node scripts/check-order-rewards.js <orderNumber>');
    process.exit(1);
}

const { default: Order } = await import('../src/v1/models/Order.js');
const { default: Product } = await import('../src/v1/models/Product.js');
const { default: SystemSettings } = await import('../src/v1/models/SystemSettings.js');
const { default: RewardLedger } = await import('../src/v1/models/RewardLedger.js');
const { default: RewardTransaction } = await import('../src/v1/models/RewardTransaction.js');
const { default: SalonOwnerProfile } = await import('../src/v1/models/SalonOwnerProfile.js');

await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/salon_e_com', { dbName: 'salon_e_com' });

try {
    const order = await Order.findOne({ orderNumber }).lean();
    if (!order) {
        console.log(`Order ${orderNumber} not found.`);
        process.exit(0);
    }

    console.log('\n=== ORDER ===');
    console.log({
        _id: String(order._id),
        customerId: String(order.customerId),
        status: order.status,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        subtotal: order.subtotal,
        tax: order.tax,
        shippingCost: order.shippingCost,
        total: order.total,
        pointsUsed: order.pointsUsed,
        salonRewardPoints: order.salonRewardPoints,
        createdAt: order.createdAt
    });
    console.log('timeline:', order.timeline?.map((t) => `${t.status}: ${t.note || ''}`));

    console.log('\n=== ITEMS (reward % per product) ===');
    for (const item of order.items || []) {
        const product = await Product.findById(item.productId).select('name rewardPercentage').lean();
        console.log({
            product: product?.name,
            rewardPercentage: product?.rewardPercentage ?? '(not set -> uses default)',
            priceAtPurchase: item.priceAtPurchase,
            quantity: item.quantity
        });
    }

    const settings = await SystemSettings.findOne().select('rewardConfig').lean();
    console.log('\n=== REWARD CONFIG ===');
    console.log(settings?.rewardConfig || '(no settings doc -> code defaults: min 1000, 10%)');

    const otherSuccessful = await Order.countDocuments({
        customerId: order.customerId,
        _id: { $ne: order._id },
        status: { $in: ['DELIVERED', 'COMPLETED'] },
        $or: [{ paymentStatus: 'PAID' }, { paymentMethod: { $in: ['COD', 'POSTPAID'] } }]
    });
    console.log('\nOther delivered/completed orders for this customer:', otherSuccessful);

    console.log('\n=== REWARD RECORDS FOR THIS ORDER ===');
    console.log('ledger:', await RewardLedger.find({ orderId: order._id }).lean());
    console.log('transactions:', await RewardTransaction.find({ orderId: order._id }).lean());

    const profile = await SalonOwnerProfile.findOne({ userId: order.customerId }).select('rewardPoints').lean();
    console.log('\n=== CUSTOMER PROFILE rewardPoints ===');
    console.log(profile?.rewardPoints || '(no salon owner profile)');
} finally {
    await mongoose.disconnect();
}
