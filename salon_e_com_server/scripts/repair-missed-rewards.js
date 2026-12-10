// One-time repair: credit reward points to delivered/completed orders that were
// saved with 0 points because the product's reward % was stored as null.
//
// Dry run (default, writes nothing):  node scripts/repair-missed-rewards.js
// Apply:                              node scripts/repair-missed-rewards.js --apply
//
// Rules used (same as calculatePoints, with the null fix):
//   - Orders that used points earn nothing.
//   - A customer's first order (no other successful order delivered/completed
//     before it was placed) earns the reward % on every item.
//   - Later orders earn only if total >= minOrderAmountForRewards and prepaid
//     (not COD/POSTPAID).
// Uses the current reward settings and current product reward %.
import dns from 'node:dns';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config();
if (!process.env.VERCEL) dns.setServers(['8.8.8.8', '1.1.1.1']);

const APPLY = process.argv.includes('--apply');

const { default: Order } = await import('../src/v1/models/Order.js');
const { default: Product } = await import('../src/v1/models/Product.js');
const { default: SystemSettings } = await import('../src/v1/models/SystemSettings.js');
const { default: RewardLedger } = await import('../src/v1/models/RewardLedger.js');
const { isSuccessfulRewardOrder, resolveRewardPercentage } = await import('../src/v1/utils/reward.util.js');
const rewardService = await import('../src/v1/services/reward.service.js');

await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/salon_e_com', { dbName: 'salon_e_com' });

const deliveredAt = (order) => {
    const entry = (order.timeline || []).find((t) => ['DELIVERED', 'COMPLETED'].includes(t.status));
    return entry?.timestamp || order.updatedAt;
};

try {
    const settings = await SystemSettings.findOne().lean();
    const config = {
        minOrderAmountForRewards: settings?.rewardConfig?.minOrderAmountForRewards ?? 1000,
        defaultRewardPercentage: settings?.rewardConfig?.defaultRewardPercentage || 10
    };
    console.log(`Mode: ${APPLY ? 'APPLY (writing to database)' : 'DRY RUN (no writes)'}`);
    console.log('Reward config used:', config, '\n');

    const allSuccessful = (await Order.find({ status: { $in: ['DELIVERED', 'COMPLETED'] } }).lean())
        .filter(isSuccessfulRewardOrder);

    const candidates = allSuccessful.filter((o) =>
        o.customerId && !(o.pointsUsed > 0) && !(Number(o.salonRewardPoints?.earned) > 0)
    );

    const productCache = new Map();
    const getProduct = async (id) => {
        const key = String(id);
        if (!productCache.has(key)) productCache.set(key, await Product.findById(id).select('rewardPercentage').lean());
        return productCache.get(key);
    };

    const toCredit = [];
    const skipped = [];
    for (const order of candidates.sort((a, b) => a.createdAt - b.createdAt)) {
        if (await RewardLedger.exists({ orderId: order._id })) {
            skipped.push({ order, reason: 'already has a reward ledger' });
            continue;
        }

        const isFirstOrder = !allSuccessful.some((other) =>
            String(other.customerId) === String(order.customerId) &&
            String(other._id) !== String(order._id) &&
            deliveredAt(other) < order.createdAt
        );
        const method = String(order.paymentMethod || '').toUpperCase();
        const isPrepaid = !['COD', 'POSTPAID', 'POST PAID'].includes(method);
        const qualifies = isFirstOrder || (order.total >= config.minOrderAmountForRewards && isPrepaid);
        if (!qualifies) {
            skipped.push({
                order,
                reason: !isPrepaid ? `not first order and ${method} (only prepaid earns)` : `not first order and total < ${config.minOrderAmountForRewards}`
            });
            continue;
        }

        let points = 0;
        for (const item of order.items || []) {
            const product = await getProduct(item.productId);
            const pct = resolveRewardPercentage(product?.rewardPercentage, config.defaultRewardPercentage);
            points += Math.floor((item.priceAtPurchase || 0) * (item.quantity || 1) * (pct / 100));
        }
        if (points <= 0) {
            skipped.push({ order, reason: 'qualifies but rounds to 0 points' });
            continue;
        }
        toCredit.push({ order, points, isFirstOrder });
    }

    console.log(`Successful orders: ${allSuccessful.length}, with 0 points saved: ${candidates.length}\n`);
    console.log(`WILL CREDIT (${toCredit.length}):`);
    console.table(toCredit.map(({ order, points, isFirstOrder }) => ({
        order: order.orderNumber, customer: String(order.customerId), total: order.total,
        payment: order.paymentMethod, firstOrder: isFirstOrder, points
    })));
    console.log(`Total points to credit: ${toCredit.reduce((s, x) => s + x.points, 0)}\n`);
    console.log(`SKIPPED (${skipped.length}):`);
    console.table(skipped.map(({ order, reason }) => ({
        order: order.orderNumber, total: order.total, payment: order.paymentMethod, reason
    })));

    if (APPLY) {
        for (const { order, points } of toCredit) {
            await Order.updateOne(
                { _id: order._id, 'salonRewardPoints.earned': { $in: [0, null] } },
                { $set: { 'salonRewardPoints.earned': points, 'salonRewardPoints.isCredited': false } }
            );
            // Creates the ledger, the REWARD_EARNED history entry, updates the
            // wallet and notifies the customer. Points expire 4 months from now.
            await rewardService.processOrderDeliveryRewards(order._id);
            console.log(`Credited ${points} points for ${order.orderNumber}`);
        }
        console.log('\nDone.');
    } else {
        console.log('Dry run only. Re-run with --apply to credit these points.');
    }
} finally {
    await mongoose.disconnect();
}
