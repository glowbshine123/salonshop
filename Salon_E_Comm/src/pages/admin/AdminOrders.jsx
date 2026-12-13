import React, { useState, useEffect, useCallback } from 'react';
import { cn } from '@/lib/utils';
import {
    Search,
    Filter,
    Eye,
    UserPlus,
    Clock,
    CheckCircle2,
    Truck,
    AlertCircle,
    Loader2,
    MoreVertical,
    Calendar,
    Hash,
    User as UserIcon,
    Briefcase,
    IndianRupee,
    ChevronLeft,
    ChevronRight,
} from 'lucide-react';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "../../components/ui/select";
import { orderAPI, paymentAPI, userAPI } from '../../services/apiService';
import { useLoading } from '../../context/LoadingContext';
import { useSocket } from '../../context/SocketContext';
import { toast } from 'react-hot-toast';
import { Skeleton } from "@/components/ui/skeleton";
import TableRowSkeleton from '../../components/dashboard/TableRowSkeleton';
import OrderInvoiceModal from '../../components/admin/OrderInvoiceModal';
import { Button } from '@/components/ui/button';

export default function AdminOrders() {
    const { setUnreadOrderCount } = useSocket();
    const [orders, setOrders] = useState([]);
    const [agents, setAgents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('All');
    const [activeActionId, setActiveActionId] = useState(null);
    const [assigningOrderId, setAssigningOrderId] = useState(null);
    const [selectedOrder, setSelectedOrder] = useState(null);
    const [isInvoiceOpen, setIsInvoiceOpen] = useState(false);
    const [currentPage, setCurrentPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [totalResults, setTotalResults] = useState(0);
    const { finishLoading } = useLoading();
    const limit = 10;


    useEffect(() => {
        const handleClickOutside = (event) => {
            if (activeActionId && !event.target.closest('.action-menu-container')) {
                setActiveActionId(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [activeActionId]);

    const fetchData = useCallback(async () => {
        try {
            setLoading(true);
            const params = {
                page: currentPage,
                limit: limit,
                search: searchTerm,
                status: statusFilter === 'All' ? undefined : statusFilter
            };
            const [orderRes, agentRes] = await Promise.all([
                orderAPI.getAll(params),
                userAPI.getAgents()
            ]);

            const orders = orderRes.data?.allOrders || orderRes.data?.orders || orderRes.data?.items || [];
            const totalCount = orderRes.data?.count || orderRes.data?.pagination?.total || orders.length;

            setOrders(orders);
            setTotalResults(totalCount);
            setTotalPages(Math.ceil((totalCount || 0) / limit));
            setAgents(agentRes.data.users || []);
        } catch (error) {
            console.error('[AdminOrders] Fetch failed:', error);
            toast.error('Failed to fetch orders: ' + (error.response?.data?.message || error.message));
        } finally {
            setLoading(false);
            finishLoading();
        }
    }, [currentPage, limit, searchTerm, statusFilter, finishLoading]);

    useEffect(() => {
        fetchData();

        // Mark orders as viewed when admin opens this tab
        const markAsViewed = async () => {
            try {
                await orderAPI.markAsViewed();
                setUnreadOrderCount(0);
                // Dispatch event to update sidebar count
                window.dispatchEvent(new CustomEvent('ordersViewed'));
            } catch (err) {
                console.error('Failed to mark orders as viewed:', err);
            }
        };
        markAsViewed();
    }, [currentPage, searchTerm, statusFilter, fetchData, setUnreadOrderCount]);

    const handleAssignAgent = async (orderId, agentId) => {
        if (!agentId) return;
        try {
            await orderAPI.assignAgent(orderId, agentId);
            setAssigningOrderId(null);
            toast.success('Agent executive assigned to shipment');
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to assign agent.');
        }
    };

    const handleUpdateStatus = async (orderId, newStatus) => {
        try {
            await orderAPI.updateStatus(orderId, newStatus);
            toast.success(`Order status updated to ${newStatus}`);
            setActiveActionId(null); // Close dropdown
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to update order status.');
        }
    };

    const handleReopenOrder = async (order) => {
        if (!window.confirm(`Reopen order ${order.orderNumber}? Stock and payment history will be checked.`)) return;
        try {
            await orderAPI.reopen(order._id);
            toast.success('Order reopened using its prior valid status.');
            setActiveActionId(null);
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to reopen order.');
        }
    };

    const handleConfirmCodCollection = async (order) => {
        if (!window.confirm(`Confirm that COD payment for order ${order.orderNumber} was collected and verified?`)) return;
        try {
            await orderAPI.confirmCodCollection(order._id);
            toast.success('COD collection verified.');
            setActiveActionId(null);
            fetchData();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to confirm COD collection.');
        }
    };

    const handleRefund = async (order) => {
        if (!window.confirm(`Submit a full refund for order ${order.orderNumber}?`)) return;
        try {
            await paymentAPI.refund(order._id);
            toast.success('Full refund request submitted.');
            setActiveActionId(null);
            fetchData();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to submit refund.');
        }
    };

    const handlePageChange = (newPage) => {
        if (newPage >= 1 && newPage <= totalPages) {
            setCurrentPage(newPage);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    };


    const getStatusBadge = (status) => {
        const styles = {
            'PENDING': 'bg-amber-50 text-amber-700 border-amber-200/50',
            'PAID': 'bg-primary/10 text-primary border-primary-muted',
            'PROCESSING': 'bg-blue-50 text-blue-700 border-blue-200/50',
            'SHIPPED': 'bg-indigo-50 text-indigo-700 border-indigo-200/50',
            'DELIVERED': 'bg-primary/10 text-primary border-primary-muted',
            'COMPLETED': 'bg-primary text-white border-primary',
            'CANCELLED': 'bg-rose-50 text-rose-700 border-rose-200/50',
        };
        return (
            <span className={cn(
                "px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-widest border shadow-sm",
                styles[status] || styles['PENDING']
            )}>
                {status}
            </span>
        );
    };

    const getAvailableTransitions = (order) => {
        const transitions = {
            PAYMENT_PENDING: ['CANCELLED'],
            PENDING: ['PAID', 'PROCESSING', 'CANCELLED'],
            PAID: ['PROCESSING', 'CANCELLED'],
            PROCESSING: ['SHIPPED', 'CANCELLED'],
            SHIPPED: ['DELIVERED'],
            DELIVERED: ['COMPLETED']
        };
        return (transitions[order.status] || []).filter(
            (status) => status !== 'PAID' || order.paymentStatus === 'PAID'
        );
    };

    return (
        <>
            <div className="animate-in fade-in duration-500 pb-20 max-w-[1600px] mx-auto px-4 print:hidden">
                {/* Header Section */}
                <div className="pb-6 rounded-lg relative overflow-hidden print:hidden">
                    <div className="absolute top-0 right-0 w-48 h-48 bg-primary/5 rounded-full -mr-24 -mt-24 blur-3xl"></div>
                    <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                        <div>
                            <h1 className="text-2xl lg:text-3xl font-black text-neutral-900 tracking-tighter uppercase">Orders</h1>
                            <p className="text-sm font-medium text-neutral-500">Manage your orders</p>
                        </div>
                        <div className="flex flex-col sm:flex-row items-center gap-3 w-full md:w-auto">
                            <div className="h-11 md:h-10 px-4 bg-neutral-50 rounded-lg flex items-center gap-2.5 border border-neutral-100 w-full sm:min-w-[280px] group focus-within:border-primary/50 transition-all shadow-sm">
                                <Search className="w-4 h-4 text-neutral-400 group-focus-within:text-primary" />
                                <input
                                    type="text"
                                    placeholder="SEARCH LEDGER..."
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    className="bg-transparent border-none outline-none text-[10px] font-black uppercase tracking-widest w-full text-neutral-600"
                                />
                            </div>
                            <div className="flex items-center gap-2 w-full sm:w-auto">
                                <Select value={statusFilter} onValueChange={setStatusFilter}>
                                    <SelectTrigger className="h-11 md:h-10 px-4 bg-white border border-neutral-200 rounded-lg text-neutral-600 shadow-sm w-full sm:w-[140px] focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all">
                                        <div className="flex items-center gap-2">
                                            <Filter size={14} className="text-neutral-400 shrink-0" />
                                            <SelectValue placeholder="Status" />
                                        </div>
                                    </SelectTrigger>
                                    <SelectContent className="bg-white border border-neutral-100 rounded-lg shadow-xl">
                                        <SelectItem value="All" className="text-[10px] font-black uppercase tracking-widest cursor-pointer">All Status</SelectItem>
                                        {['PENDING', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED'].map(s => (
                                            <SelectItem key={s} value={s} className="text-[10px] font-black uppercase tracking-widest cursor-pointer">
                                                {s}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                    </div>
                </div>


                <div className="bg-white rounded-lg border border-neutral-100 shadow-sm print:hidden overflow-hidden">
                    <div className="overflow-x-auto custom-scrollbar">
                        <table className="w-full text-left border-collapse min-w-[1000px]">
                            <thead>
                                <tr className="bg-neutral-50/50 border-b border-neutral-100 uppercase">
                                    <th className="px-6 py-4 text-[11px] font-black text-neutral-400 tracking-widest whitespace-nowrap">Orders</th>
                                    <th className="px-6 py-4 text-[11px] font-black text-neutral-400 tracking-widest whitespace-nowrap">Salon Owner</th>
                                    <th className="px-6 py-4 text-[11px] font-black text-neutral-400 tracking-widest whitespace-nowrap">Assigned Agent</th>
                                    <th className="px-6 py-4 text-[11px] font-black text-neutral-400 tracking-widest text-center whitespace-nowrap">Price</th>
                                    <th className="px-6 py-4 text-[11px] font-black text-neutral-400 tracking-widest text-center whitespace-nowrap">Status</th>
                                    <th className="px-6 py-4 text-[11px] font-black text-neutral-400 tracking-widest text-right whitespace-nowrap">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-50">
                                {loading ? (
                                    Array.from({ length: 5 }).map((_, i) => (
                                        <TableRowSkeleton key={i} cellCount={6} />
                                    ))
                                ) : orders.length === 0 ? (
                                    <tr>
                                        <td colSpan="6" className="px-8 py-32 text-center text-neutral-400 font-black uppercase tracking-widest italic">
                                            No matching shipments in registry.
                                        </td>
                                    </tr>
                                ) : (
                                    orders.map((order) => (
                                        <tr key={order._id} className="hover:bg-neutral-50/50 transition-all duration-300 group relative">
                                            <td className="px-6 py-5">
                                                <div className="flex items-center gap-2">
                                                    {/* <div className="w-8 h-8 bg-transparent rounded-lg border border-neutral-800 flex items-center justify-center text-emerald-500 shadow-xl shadow-neutral-900/10 shrink-0 group-hover:scale-105 transition-transform">
                                                        <Hash size={16} strokeWidth={2.5} />
                                                    </div> */}
                                                    <div className="flex flex-col">
                                                        <span className="text-base font-bold text-neutral-900 tracking-tight">#{order.orderNumber?.split('-')[2] || order._id.slice(-6).toUpperCase()}</span>
                                                        <span className="text-xs font-bold text-neutral-400 uppercase tracking-wide flex items-center gap-1 opacity-80 mt-0.5">
                                                            <Calendar size={10} />
                                                            {new Date(order.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                                                        </span>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-2">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-8 h-8 bg-primary/10 rounded-md flex items-center justify-center text-primary border border-primary-muted shrink-0 capitalize text-[12px] font-black shadow-sm">
                                                        {order.customerId?.firstName?.charAt(0)}
                                                    </div>
                                                    <div className="flex flex-col">
                                                        <span className="text-sm font-black text-neutral-900 uppercase tracking-tight leading-tight">{order.customerId?.firstName} {order.customerId?.lastName}</span>
                                                        <span className="text-[10px] font-bold text-neutral-400 lowercase italic opacity-80 leading-none mt-0.5">{order.customerId?.email}</span>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-3 py-2">
                                                {order.agentId ? (
                                                    <div className="flex items-center gap-2.5 px-3 py-2 bg-transparent rounded-md w-fit group/agent hover:border-primary/50 transition-all">
                                                        <div className="w-5 h-5 rounded-lg bg-primary/10 flex items-center justify-center">
                                                            <Briefcase size={12} className="text-primary/70" />
                                                        </div>
                                                        <span className="text-base font-bold text-neutral-900 capitalize tracking-tight">
                                                            {order.agentId.firstName} {order.agentId.lastName}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <div className="relative">
                                                        {agents && agents.length === 0 ? (
                                                            <span className="text-[10px] font-bold text-rose-500 uppercase tracking-widest italic opacity-60">
                                                                No Agent
                                                            </span>
                                                        ) : assigningOrderId === order._id ? (
                                                            <select
                                                                className="text-[8px] font-black uppercase tracking-widest bg-white border border-primary rounded-md px-2 py-1.5 outline-none animate-in fade-in slide-in-from-top-1 shadow-md"
                                                                onChange={(e) => handleAssignAgent(order._id, e.target.value)}
                                                                onBlur={() => setAssigningOrderId(null)}
                                                                autoFocus
                                                            >
                                                                <option value="">ASSIGN...</option>
                                                                {agents.map(agent => (
                                                                    <option key={agent._id} value={agent._id}>{agent.firstName.toUpperCase()} {agent.lastName.toUpperCase()}</option>
                                                                ))}
                                                            </select>
                                                        ) : (
                                                            <button
                                                                onClick={() => setAssigningOrderId(order._id)}
                                                                className="flex items-center gap-1.5 px-3 py-1.5 bg-neutral-50 hover:bg-neutral-900 border border-neutral-100 hover:border-neutral-900 text-neutral-400 hover:text-white rounded-md transition-all group/btn"
                                                            >
                                                                <UserPlus size={12} />
                                                                <span className="text-[8px] font-black uppercase tracking-widest">Assign</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="px-6 py-5">
                                                <div className="flex flex-col text-center">
                                                    <div className="flex items-center justify-center gap-1">
                                                        <span className="text-xs font-black text-primary">₹</span>
                                                        <span className="text-base font-black text-neutral-900 tracking-tighter">
                                                            {(order.total || 0).toLocaleString()}
                                                        </span>
                                                    </div>
                                                    <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest mt-0.5">{order.paymentMethod}</span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-5">
                                                <div className="flex flex-col items-center gap-1.5">
                                                    {getStatusBadge(order.status)}
                                                    <span className="text-[9px] font-bold uppercase tracking-wider text-neutral-400">
                                                        Payment: {order.paymentStatus || 'UNPAID'}
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-5 text-right">
                                                <div className="flex items-center justify-end gap-1.5 action-menu-container">
                                                    <button
                                                        onClick={() => {
                                                            setSelectedOrder(order);
                                                            setIsInvoiceOpen(true);
                                                        }}
                                                        className="p-2.5 bg-neutral-50 hover:bg-white border border-neutral-100 hover:border-primary-muted text-neutral-400 hover:text-primary rounded-md transition-all active:scale-95 shadow-sm group/btn"
                                                    >
                                                        <Eye className="w-4 h-4 group-hover/btn:scale-110 transition-transform" />
                                                    </button>

                                                    <div className="relative">
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setActiveActionId(activeActionId === order._id ? null : order._id);
                                                            }}
                                                            className={cn(
                                                                "p-2.5 shadow-sm border rounded-md transition-all active:scale-95",
                                                                activeActionId === order._id ? "bg-neutral-900 text-white border-neutral-900" : "bg-neutral-50 border-neutral-100 text-neutral-400 hover:text-neutral-900 hover:border-neutral-200"
                                                            )}
                                                        >
                                                            <MoreVertical className="w-4 h-4" />
                                                        </button>

                                                        {activeActionId === order._id && (
                                                            <div className="absolute right-0 top-full mt-2 w-40 bg-white rounded-lg shadow-2xl border border-neutral-100 p-1.5 z-100 animate-in zoom-in-95 origin-top-right">
                                                                <div className="px-3 py-1.5 text-[7px] font-black text-neutral-400 uppercase tracking-[0.2em] border-b border-neutral-50 mb-1">
                                                                    Transition Phase
                                                                </div>
                                                                <div className="max-h-48 overflow-y-auto custom-scrollbar">
                                                                    {['PAID', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus) && (
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleRefund(order);
                                                                            }}
                                                                            className="w-full text-left px-3 py-2 rounded-lg text-[8px] font-bold uppercase tracking-widest text-rose-600 hover:bg-rose-50 transition-all mb-1"
                                                                        >
                                                                            Refund Payment
                                                                        </button>
                                                                    )}
                                                                    {order.status === 'CANCELLED' && (
                                                                        <button
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleReopenOrder(order);
                                                                            }}
                                                                            className="w-full text-left px-3 py-2 rounded-lg text-[8px] font-bold uppercase tracking-widest text-primary hover:bg-primary/10 transition-all mb-1"
                                                                        >
                                                                            Reopen / Reactivate
                                                                        </button>
                                                                    )}
                                                                    {order.paymentMethod === 'COD' &&
                                                                        ['DELIVERED', 'COMPLETED'].includes(order.status) &&
                                                                        order.paymentStatus === 'UNPAID' && (
                                                                            <button
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    handleConfirmCodCollection(order);
                                                                                }}
                                                                                className="w-full text-left px-3 py-2 rounded-lg text-[8px] font-bold uppercase tracking-widest text-emerald-700 hover:bg-emerald-50 transition-all mb-1"
                                                                            >
                                                                                Confirm COD Collected
                                                                            </button>
                                                                        )}
                                                                    {getAvailableTransitions(order).map(s => (
                                                                        <button
                                                                            key={s}
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleUpdateStatus(order._id, s);
                                                                            }}
                                                                            className={cn(
                                                                                "w-full text-left px-3 py-2 rounded-lg text-[8px] font-bold uppercase tracking-widest transition-all mb-0.5 last:mb-0 flex items-center justify-between",
                                                                                order.status === s ? "text-primary bg-primary/10" : "text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900"
                                                                            )}
                                                                        >
                                                                            {s}
                                                                            {order.status === s && <CheckCircle2 size={10} />}
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Pagination Controls */}
                {totalPages > 1 && (
                    <div className="mt-6 flex items-center justify-between p-6 bg-white border border-neutral-100 rounded-lg shadow-sm">
                        <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">
                            Page {currentPage} of {totalPages} — {totalResults} Shipments Recorded
                        </span>
                        <div className="flex items-center gap-2">
                            <Button
                                onClick={() => handlePageChange(currentPage - 1)}
                                disabled={currentPage === 1}
                                variant="outline"
                                className="h-8 w-8 p-0 bg-white rounded-md border-neutral-200"
                            >
                                <ChevronLeft size={16} />
                            </Button>
                            <Button
                                onClick={() => handlePageChange(currentPage + 1)}
                                disabled={currentPage === totalPages}
                                variant="outline"
                                className="h-8 w-8 p-0 bg-white rounded-md border-neutral-200"
                            >
                                <ChevronRight size={16} />
                            </Button>
                        </div>
                    </div>
                )}
            </div>

            {/* Order Invoice/Manifest Modal */}
            <OrderInvoiceModal
                isOpen={isInvoiceOpen}
                onClose={() => {
                    setIsInvoiceOpen(false);
                    setSelectedOrder(null);
                }}
                order={selectedOrder}
            />
        </>
    );
}
