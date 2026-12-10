import React from 'react';
import { ArrowRight } from 'lucide-react';

// Classic section heading: small ornamented label, serif title, hairline rule.
const SectionHeader = ({ label, title, actionText, onAction, actionIconColor = 'text-primary' }) => (
    <div className="mb-5 md:mb-7">
        <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
                {label && (
                    <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-primary mb-1.5">
                        <span className="text-pink-300 text-[9px]" aria-hidden="true">◆</span>
                        {label}
                    </p>
                )}
                <h2 className="font-display text-2xl md:text-[2rem] font-semibold text-foreground leading-tight">
                    {title}
                </h2>
            </div>
            {actionText && (
                <button
                    type="button"
                    onClick={onAction}
                    className="group shrink-0 flex items-center gap-1.5 min-h-11 px-1 text-sm font-semibold text-foreground-secondary hover:text-primary cursor-pointer transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary rounded"
                >
                    {actionText}
                    <ArrowRight size={16} className={`transition-transform duration-200 group-hover:translate-x-1 ${actionIconColor}`} />
                </button>
            )}
        </div>
        <div className="mt-3 h-px w-full bg-linear-to-r from-primary/30 via-neutral-200/70 to-transparent" />
    </div>
);

export default SectionHeader;
