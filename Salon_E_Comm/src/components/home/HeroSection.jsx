import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '../ui/button';
import { settingsAPI } from '../../services/apiService';
import HeroCarousel from './HeroCarousel';

const FALLBACK_SLIDES = [
    { src: '/images/slider/glowbshine-rice-water-new.jpg', alt: 'Glow B Shine rice water cream, charcoal scrub, and rice gel products' },
    { src: '/images/slider/glowbshine-coffee-new.jpg', alt: 'Glow B Shine coffee scrub, gel, and cream products' },
    { src: '/images/slider/glowbshine-vitamin-c-new.jpeg', alt: 'Glow B Shine vitamin C cream, gel, and scrub products' },
    { src: '/images/slider/glowbshine-d-tan-new.jpeg', alt: 'Glow B Shine D-Tan scrub, gel, and cream products' }
];

const HeroSection = ({ navigate }) => {
    const [sliderImages, setSliderImages] = useState(null);

    useEffect(() => {
        settingsAPI.getSliders()
            .then(res => setSliderImages(Array.isArray(res.data) ? res.data : []))
            .catch(() => setSliderImages([]));
    }, []);

    // null = still loading (carousel shows a placeholder); empty = use built-in images
    const slides = sliderImages === null ? [] : (sliderImages.length > 0 ? sliderImages : FALLBACK_SLIDES);

    return (
        <section className="w-full bg-white pt-3 pb-2">
            <div className="max-w-7xl mx-auto px-2 sm:px-4 lg:px-8">
                {/* Desktop: framed panel, same language as the footer. Height = the image's height.
                    Mobile: no panel, just the rounded image and its dashes. */}
                <div className="relative md:rounded-lg md:overflow-hidden md:border md:border-neutral-100 md:shadow-md md:bg-[url('/bg/b4.png')] md:bg-cover md:bg-center">
                    <div className="hidden md:block absolute inset-0 bg-white/30 pointer-events-none" />

                    <div className="relative z-10 grid grid-cols-1 md:grid-cols-[1fr_1.3fr] items-stretch">
                        {/* Carousel: image on top on mobile, right side on desktop */}
                        <div className="md:order-2">
                            <HeroCarousel
                                key={slides.map((s) => s.src).join('|')}
                                images={slides}
                                interval={5000}
                                className="aspect-[16/9] w-full rounded-lg shadow-sm md:rounded-none md:shadow-none"
                            />
                        </div>

                        {/* Copy */}
                        <div className="hidden md:order-1 md:flex flex-col items-center md:items-start justify-center text-center md:text-left px-5 pt-4 pb-6 md:px-10 lg:px-14 md:py-6">
                            <div className="hidden md:flex items-center gap-3 mb-4" aria-hidden="true">
                                <span className="h-px w-10 bg-primary/40" />
                                <span className="text-pink-300 text-xs">◆</span>
                                <span className="h-px w-10 bg-primary/40" />
                            </div>

                            <h1 className="font-display text-[2.1rem] sm:text-5xl md:text-[2.6rem] lg:text-[3.4rem] xl:text-6xl font-semibold text-foreground leading-[1.08] tracking-tight">
                                <span className="block whitespace-nowrap">Premium beauty</span>
                                <span className="block whitespace-nowrap italic text-primary">Products.</span>
                            </h1>

                            <div className="hidden md:block h-px w-24 bg-neutral-300/70 my-4" />

                            <p className="text-foreground-secondary text-sm md:text-lg font-medium mt-2 md:mt-0">
                                Natural &amp; Salon Quality.
                            </p>

                            <Button
                                size="lg"
                                className="group mt-4 md:mt-6 rounded-md px-8 h-11 md:h-12 font-bold text-base tracking-wide shadow-md shadow-primary/20 bg-primary text-white cursor-pointer transition-colors duration-200 hover:bg-primary-hover"
                                onClick={() => navigate('/products')}
                            >
                                Shop Now
                                <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-1" />
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};

export default HeroSection;
