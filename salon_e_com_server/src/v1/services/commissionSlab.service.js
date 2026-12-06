import CommissionSlab from '../models/CommissionSlab.js';

export const getCommissionRate = async (amount) => {
    // Find a slab that matches the amount
    // Case 1: amount is between min and max
    // Case 2: min is null (means up to max)
    // Case 3: max is null (means min and above)
    const slab = await CommissionSlab.findOne({
        isActive: true,
        $and: [
            {
                $or: [
                    { minAmount: { $lte: amount } },
                    { minAmount: { $exists: false } },
                    { minAmount: null }
                ]
            },
            {
                $or: [
                    { maxAmount: { $gte: amount } },
                    { maxAmount: { $exists: false } },
                    { maxAmount: null }
                ]
            }
        ]
    }).sort({ minAmount: -1 }); // Sort by minAmount desc to get the most specific slab if there's overlap

    return slab ? slab.commissionPercentage : 5; // Default 5% if no slab found
};

export const createSlab = async (slabData) => {
    const normalized = validateAndNormalizeSlab(slabData);
    await assertNoOverlap(normalized);
    return await CommissionSlab.create(normalized);
};

export const getAllSlabs = async () => {
    return await CommissionSlab.find().sort({ minAmount: 1 });
};

export const updateSlab = async (id, updateData) => {
    const normalized = validateAndNormalizeSlab(updateData);
    await assertNoOverlap(normalized, id);
    const slab = await CommissionSlab.findByIdAndUpdate(id, normalized, { new: true, runValidators: true });
    if (!slab) {
        const error = new Error('Commission slab not found');
        error.statusCode = 404;
        throw error;
    }
    return slab;
};

export const deleteSlab = async (id) => {
    const slab = await CommissionSlab.findByIdAndDelete(id);
    if (!slab) {
        const error = new Error('Commission slab not found');
        error.statusCode = 404;
        throw error;
    }
    return slab;
};

export const validateAndNormalizeSlab = (slabData) => {
    const minAmount = slabData.minAmount === '' || slabData.minAmount == null ? null : Number(slabData.minAmount);
    const maxAmount = slabData.maxAmount === '' || slabData.maxAmount == null ? null : Number(slabData.maxAmount);
    const commissionPercentage = Number(slabData.commissionPercentage);

    if (minAmount !== null && (!Number.isFinite(minAmount) || minAmount < 0)) {
        throw new Error('Minimum amount must be zero or greater.');
    }
    if (maxAmount !== null && (!Number.isFinite(maxAmount) || maxAmount <= (minAmount ?? 0))) {
        throw new Error('Maximum amount must be greater than the minimum amount.');
    }
    if (!Number.isFinite(commissionPercentage) || commissionPercentage < 0 || commissionPercentage > 100) {
        throw new Error('Commission percentage must be between 0 and 100.');
    }

    return {
        minAmount,
        maxAmount,
        commissionPercentage,
        isActive: slabData.isActive !== false
    };
};

const assertNoOverlap = async (candidate, excludedId = null) => {
    if (!candidate.isActive) return;
    const query = { isActive: true };
    if (excludedId) query._id = { $ne: excludedId };
    const slabs = await CommissionSlab.find(query);

    const candidateMin = candidate.minAmount ?? 0;
    const candidateMax = candidate.maxAmount ?? Number.MAX_SAFE_INTEGER;
    const overlaps = slabs.some(slab => {
        const slabMin = slab.minAmount ?? 0;
        const slabMax = slab.maxAmount ?? Number.MAX_SAFE_INTEGER;
        return candidateMin <= slabMax && candidateMax >= slabMin;
    });
    if (overlaps) throw new Error('This bracket overlaps an existing active commission bracket.');
};
