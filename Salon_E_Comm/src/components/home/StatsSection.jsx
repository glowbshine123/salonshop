import React, { useState, useEffect } from 'react';
import { statsAPI } from '../../services/apiService';

const StatsSection = () => {
    const [stats, setStats] = useState({
        products: 0,
        agents: 0,
        salons: 0,
        orders: 0
    });
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const fetchStats = async () => {
            try {
                const response = await statsAPI.getPublicStats();
                if (response.data.success) {
                    setStats(response.data.data);
                }
            } catch (error) {
                console.error('Failed to fetch stats:', error);
            } finally {
                setLoading(false);
            }
        };

        fetchStats();
    }, []);

    const formatCount = (value) => {
        if (value === 0) return "0+";
        if (value < 10) return `${value}+`;
        
        let roundedValue = value;
        if (value < 100) {
            roundedValue = Math.floor(value / 10) * 10;
        } else if (value < 500) {
            roundedValue = Math.floor(value / 100) * 100;
        } else if (value < 1000) {
            roundedValue = Math.floor(value / 500) * 500;
        } else if (value < 100000) {
            roundedValue = Math.floor(value / 1000) * 1000;
        } else if (value < 10000000) { // Less than 1 Crore
            roundedValue = Math.floor(value / 100000) * 100000;
        } else {
            roundedValue = Math.floor(value / 10000000) * 10000000;
        }

        // Final formatting with K/L/Cr
        if (roundedValue >= 10000000) return `${roundedValue / 10000000}Cr+`;
        if (roundedValue >= 100000) return `${roundedValue / 100000}L+`;
        if (roundedValue >= 1000) return `${roundedValue / 1000}K+`;
        
        return `${roundedValue}+`;
    };

    const statItems = [
        { value: formatCount(stats.products), label: "Products" },
        { value: formatCount(stats.agents), label: "Agents" },
        { value: formatCount(stats.salons), label: "Salons" },
        { value: formatCount(stats.orders), label: "Orders" }
    ];

    return (
        <section className="py-6 bg-white">
            <div className="max-w-7xl mx-auto px-2 sm:px-4 lg:px-8">
                {/* Soft blush panel with a classic double-rule frame */}
                <div className="relative rounded-lg overflow-hidden border border-primary-muted/70 bg-background-secondary shadow-sm">
                    <div className="absolute inset-2 md:inset-3 rounded-md border border-primary-muted/70 pointer-events-none" aria-hidden="true" />
                    <div className="relative z-10 grid grid-cols-2 lg:grid-cols-4 py-10 md:py-14">
                        {statItems.map((stat, i) => (
                            <div
                                key={stat.label}
                                className={`flex flex-col items-center text-center px-4 py-4 lg:py-0 ${
                                    i % 2 === 1 ? 'border-l border-neutral-200/70' : ''
                                } ${i > 0 ? 'lg:border-l lg:border-neutral-200/70' : ''}`}
                            >
                                <p className="font-display text-5xl md:text-6xl font-semibold text-primary lining-nums tabular-nums leading-none">
                                    {loading ? <span className="inline-block h-12 w-20 rounded bg-primary-muted/50 animate-pulse align-middle" /> : stat.value}
                                </p>
                                <div className="flex items-center gap-2 my-3" aria-hidden="true">
                                    <span className="h-px w-6 bg-primary/40" />
                                    <span className="text-pink-300 text-[8px]">◆</span>
                                    <span className="h-px w-6 bg-primary/40" />
                                </div>
                                <p className="text-foreground font-bold uppercase tracking-[0.2em] text-xs md:text-sm">{stat.label}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </section>
    );
};

export default StatsSection;
