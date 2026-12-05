import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, Package, ShoppingBag } from 'lucide-react';
import { orderAPI } from '../../services/apiService';

export default function OrderSuccessPage() {
    const { id } = useParams();
    const location = useLocation();
    const navigate = useNavigate();
    const [order, setOrder] = useState(location.state?.order || null);
    const [error, setError] = useState('');

    useEffect(() => {
        if (order) return;
        orderAPI.getById(id)
            .then(res => setOrder(res.data))
            .catch(err => setError(err.response?.data?.message || 'Unable to load order details.'));
    }, [id, order]);

    return (
        <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
            <div className="w-full max-w-xl bg-card border border-border rounded-lg shadow-sm p-8 text-center">
                <div className="w-16 h-16 mx-auto rounded-full bg-primary/10 flex items-center justify-center">
                    <CheckCircle2 className="text-primary" size={36} />
                </div>
                <h1 className="text-3xl font-black mt-5">Order Confirmed</h1>
                {error ? (
                    <p className="mt-4 text-sm text-destructive">{error}</p>
                ) : order ? (
                    <div className="mt-5 space-y-2">
                        <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">Order number</p>
                        <p className="text-xl font-black">{order.orderNumber}</p>
                        <p className="text-sm text-muted-foreground">
                            {order.paymentMethod === 'COD' ? 'Cash on delivery' : 'Payment confirmed'} · ₹{Number(order.total || 0).toLocaleString('en-IN')}
                        </p>
                    </div>
                ) : (
                    <p className="mt-4 text-sm text-muted-foreground">Loading confirmation...</p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-8">
                    <button
                        onClick={() => navigate(`/my-orders?order=${id}`)}
                        className="h-12 rounded-md border border-border font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2"
                    >
                        <Package size={17} /> View Order
                    </button>
                    <button
                        onClick={() => navigate('/products')}
                        className="h-12 rounded-md bg-primary text-white font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2"
                    >
                        <ShoppingBag size={17} /> Continue Shopping
                    </button>
                </div>
            </div>
        </div>
    );
}
