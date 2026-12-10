import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Auto-playing image carousel with timed dash pagination.
 * - Slides move in horizontally; the active dash fills over `interval` ms.
 * - Pauses on hover/focus and while the tab is hidden.
 * - Reduced motion: no auto-advance and no slide movement.
 * The image area fills its parent (parent controls the size).
 */
export default function HeroCarousel({ images, interval = 5000, className = '' }) {
    const [{ index, prev, dir }, setState] = useState({ index: 0, prev: null, dir: 1 });
    const [hovered, setHovered] = useState(false);
    const [tabHidden, setTabHidden] = useState(false);
    const [reducedMotion] = useState(
        () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    );
    const touchStartX = useRef(null);
    const count = images.length;
    const paused = hovered || tabHidden || reducedMotion || count < 2;

    const goTo = useCallback((next, direction) => {
        if (count < 2) return;
        setState((s) => {
            const target = ((next % count) + count) % count;
            if (target === s.index) return s;
            return { index: target, prev: s.index, dir: direction ?? (target > s.index ? 1 : -1) };
        });
    }, [count]);

    useEffect(() => {
        const onVisibility = () => setTabHidden(document.hidden);
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);

    const onKeyDown = (e) => {
        if (e.key === 'ArrowRight') { e.preventDefault(); goTo(index + 1, 1); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(index - 1, -1); }
    };
    const onTouchStart = (e) => { touchStartX.current = e.touches[0].clientX; };
    const onTouchEnd = (e) => {
        if (touchStartX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchStartX.current;
        if (Math.abs(dx) > 40) goTo(index + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
        touchStartX.current = null;
    };

    // Active slide moves in, the previous one moves out; the rest stay hidden
    const slideClass = (i) => {
        if (i === index) {
            if (prev === null) return 'z-[2]';
            return `z-[2] ${dir > 0 ? 'hero-slide-in-right' : 'hero-slide-in-left'}`;
        }
        if (i === prev) return `z-[1] ${dir > 0 ? 'hero-slide-out-left' : 'hero-slide-out-right'}`;
        return 'z-0 invisible';
    };

    if (count === 0) {
        return <div className={`bg-background-secondary animate-pulse ${className}`} aria-hidden="true" />;
    }

    return (
        <div
            role="region"
            aria-roledescription="carousel"
            aria-label="Featured products"
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onFocus={() => setHovered(true)}
            onBlur={() => setHovered(false)}
            onKeyDown={onKeyDown}
            className="flex flex-col md:block md:relative md:h-full"
        >
            {/* Slides */}
            <div
                className={`relative overflow-hidden bg-background-secondary ${className}`}
                onTouchStart={onTouchStart}
                onTouchEnd={onTouchEnd}
            >
                {images.map((img, i) => (
                    <img
                        key={img.src}
                        src={img.src}
                        alt={img.alt || 'Glow B Shine products'}
                        loading={i === 0 ? 'eager' : 'lazy'}
                        aria-hidden={i !== index}
                        className={`absolute inset-0 w-full h-full object-cover object-center ${slideClass(i)}`}
                    />
                ))}
                {/* Soft fade so the dashes stay readable on desktop */}
                {count > 1 && (
                    <div className="hidden md:block absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-black/25 to-transparent z-[3] pointer-events-none" />
                )}
            </div>

            {/* Dash pagination: below the image on mobile, over the image on desktop */}
            {count > 1 && (
                <div className="flex items-center justify-center gap-1 mt-1.5 px-6 md:gap-1.5 md:mt-0 md:absolute md:bottom-3 md:inset-x-0 md:z-[4] md:px-10">
                    {images.map((img, i) => (
                        <button
                            key={img.src}
                            type="button"
                            onClick={() => goTo(i)}
                            aria-label={`Go to slide ${i + 1} of ${count}`}
                            aria-current={i === index}
                            className={`h-5 flex items-center cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-primary transition-[width] duration-300 ${
                                i === index ? 'w-12 md:w-14' : 'w-6 md:w-8'
                            }`}
                        >
                            <span className="relative block w-full h-[3px] rounded-full overflow-hidden bg-primary-muted md:bg-white/55">
                                {i === index && (
                                    <span
                                        key={`${index}-${prev}`}
                                        className="hero-progress absolute inset-0 bg-primary md:bg-white origin-left"
                                        style={{
                                            animationDuration: `${interval}ms`,
                                            animationPlayState: paused ? 'paused' : 'running'
                                        }}
                                        onAnimationEnd={() => goTo(index + 1, 1)}
                                    />
                                )}
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
