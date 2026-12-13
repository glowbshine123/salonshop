import mongoose from 'mongoose';

export const withTransaction = async (session, operation) => {
    if (session) return operation(session);

    const ownedSession = await mongoose.startSession();
    try {
        return await ownedSession.withTransaction(() => operation(ownedSession));
    } finally {
        await ownedSession.endSession();
    }
};
