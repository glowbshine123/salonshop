import mongoose from 'mongoose';

let isConnected = false;

const connectDB = async () => {
    mongoose.set('strictQuery', true);

    if (isConnected) return;

    try {
        const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/salon_e_com';

        if (process.env.NODE_ENV === 'production' && !process.env.MONGO_URI) {
            throw new Error('MONGO_URI is required in production');
        }

        await mongoose.connect(mongoUri, {
            dbName: "salon_e_com"
        });

        isConnected = true;
    } catch (err) {
        console.error('❌ Database connection error:', err.message);
        if (process.env.NODE_ENV === 'production') {
            throw err;
        }
    }
};

export default connectDB;
