import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, ArrowRight } from 'lucide-react';
import SectionHeader from './SectionHeader';

const CategoriesSection = ({ categories, loading, onAction }) => {
    const navigate = useNavigate();

    if (loading && categories.length === 0) {
        return (
            <section className="py-6 border-b border-neutral-100 bg-white">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex items-end justify-between mb-8 md:mb-12">
                        <div className="space-y-3">
                            <div className="h-4 w-32 bg-neutral-100 animate-pulse rounded-full" />
                            <div className="h-10 w-64 bg-neutral-100 animate-pulse rounded-lg" />
                        </div>
                        <div className="h-10 w-24 bg-neutral-100 animate-pulse rounded-lg hidden md:block" />
                    </div>
                    <div className="flex gap-4 md:gap-6 overflow-x-auto pb-4 md:pb-0 scrollbar-hide -mx-4 px-4 md:mx-0 md:px-0">
                        {[...Array(6)].map((_, i) => (
                            <div key={i} className="shrink-0 w-[110px] md:w-[130px] aspect-square bg-neutral-50 animate-pulse rounded-lg" />
                        ))}
                    </div>
                </div>
            </section>
        );
    }

    if (categories.length === 0 && !loading) return null;

    return (
        <section className="py-8 md:py-10 bg-white overflow-hidden">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <SectionHeader
                    icon={Sparkles}
                    iconColor="text-emerald-500"
                    label="Professional Grade"
                    title="Shop by Category"
                    actionText="View All"
                    onAction={onAction}
                />

                <div className="flex items-start gap-3 md:gap-5 overflow-x-auto scrollbar-hide pb-2">
                    {categories.map((cat, i) => (
                        <button
                            key={i}
                            type="button"
                            onClick={() => cat.onSelect()}
                            className="shrink-0 w-[110px] md:w-[130px] flex flex-col self-start group text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-primary rounded-lg"
                        >
                            {/* Framed tile, like a classic photo mat */}
                            <div className="rounded-lg bg-white p-1.5 border border-primary-muted/60 shadow-sm group-hover:shadow-md group-hover:border-primary/40 transition-[box-shadow,border-color] duration-200">
                                <div className="relative aspect-square rounded-md overflow-hidden bg-background-secondary">
                                    <img
                                        src={cat.image || 'https://images.unsplash.com/photo-1560066984-138dadb4c035?w=200&auto=format&fit=crop&q=60'}
                                        alt={cat.name}
                                        loading="lazy"
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 motion-reduce:transition-none"
                                    />
                                    <div className="absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t from-black/45 to-transparent" />
                                    <span className="absolute bottom-2 left-0 right-0 text-center text-white text-[9px] font-bold uppercase tracking-[0.2em]">
                                        Explore
                                    </span>
                                </div>
                            </div>
                            <h3 className="font-display mt-2 text-sm md:text-base font-semibold text-foreground group-hover:text-primary transition-colors duration-200 text-center capitalize line-clamp-2">
                                {cat.name}
                            </h3>
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={() => navigate(`/products`)}
                        className="shrink-0 w-[110px] md:w-[130px] flex flex-col self-start group cursor-pointer focus-visible:outline-2 focus-visible:outline-primary rounded-lg"
                    >
                        <div className="rounded-lg border border-dashed border-primary/40 bg-background-secondary/60 p-1.5 group-hover:bg-background-secondary transition-colors duration-200">
                        <div className="aspect-square flex flex-col items-center justify-center gap-2">
                            <span className="w-10 h-10 rounded-full bg-white border border-primary-muted flex items-center justify-center text-primary shadow-sm group-hover:bg-primary group-hover:text-white transition-colors duration-200">
                                <ArrowRight size={18} />
                            </span>
                            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-foreground-secondary">All Products</span>
                        </div>
                        </div>
                    </button>
                </div>
            </div>
        </section>
    );
};

export default CategoriesSection;
