import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronLeft,
  ChevronRight,
  Quote,
  ShieldCheck,
  Star,
} from 'lucide-react';

export interface StudentReviewItem {
  name: string;
  detail: string;
  quote: string;
}

interface StudentReviewCarouselProps {
  reviews: StudentReviewItem[];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '4U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const StudentReviewCarousel: React.FC<StudentReviewCarouselProps> = ({ reviews }) => {
  const { t, i18n } = useTranslation();
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [slideEpoch, setSlideEpoch] = useState(0);
  const dragStartXRef = useRef<number | null>(null);

  const count = reviews.length;
  const isRtl = i18n.dir() === 'rtl';

  useEffect(() => {
    if (activeIndex >= count && count > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, count]);

  useEffect(() => {
    if (count <= 1 || isPaused) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % count);
      setSlideEpoch((n) => n + 1);
    }, 5200);
    return () => window.clearInterval(timer);
  }, [count, isPaused, slideEpoch]);

  if (count === 0) return null;

  const goToSlide = (nextIdx: number) => {
    setActiveIndex(((nextIdx % count) + count) % count);
    setSlideEpoch((n) => n + 1);
  };

  const handlePrev = () => goToSlide(activeIndex - 1);
  const handleNext = () => goToSlide(activeIndex + 1);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartXRef.current = e.clientX;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartXRef.current === null || count <= 1) return;
    const delta = e.clientX - dragStartXRef.current;
    dragStartXRef.current = null;
    if (Math.abs(delta) < 40) return;
    if (delta < 0) {
      isRtl ? handlePrev() : handleNext();
    } else {
      isRtl ? handleNext() : handlePrev();
    }
  };

  const translatePercent = isRtl ? activeIndex * 100 : -activeIndex * 100;

  return (
    <div
      className="review-neon-box"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocusCapture={() => setIsPaused(true)}
      onBlurCapture={() => setIsPaused(false)}
      aria-roledescription="carousel"
      aria-label={t('stories.title')}
    >
      <div className="relative rounded-[1rem] bg-white text-slate-900 overflow-hidden">
        {/* Auto-advance subtle progress rail */}
        {count > 1 && (
          <div className="h-[3px] w-full bg-slate-100 overflow-hidden">
            <div
              key={`${activeIndex}-${slideEpoch}-${isPaused ? 'p' : 'r'}`}
              className={`h-full w-full bg-gradient-to-r from-[#1D4ED8] via-[#38BDF8] to-[#F97316] ${
                isPaused ? 'opacity-40' : 'review-progress-bar'
              }`}
            />
          </div>
        )}

        {/* Top Meta Bar */}
        <div className="px-5 sm:px-7 pt-5 pb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-0.5" aria-label="5 out of 5 stars">
            {[0, 1, 2, 3, 4].map((starIdx) => (
              <Star
                key={starIdx}
                className="w-4 h-4 fill-[#F97316] text-[#F97316]"
              />
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1 font-semibold text-[#08388C]">
              <ShieldCheck className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
              <span>{t('stories.verifiedStudent')}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-nums font-semibold text-slate-600">
              {String(activeIndex + 1).padStart(2, '0')} / {String(count).padStart(2, '0')}
            </span>
          </div>
        </div>

        {/* Horizontal Sliding Track */}
        <div
          className="overflow-hidden touch-pan-y cursor-grab active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragStartXRef.current = null;
          }}
        >
          <div
            className="flex transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ transform: `translateX(${translatePercent}%)` }}
            aria-live="polite"
          >
            {reviews.map((rev, idx) => (
              <article
                key={`${idx}-${rev.name}`}
                className="w-full shrink-0 px-5 sm:px-7 pb-5 flex flex-col justify-between gap-4 select-none"
                aria-hidden={idx !== activeIndex}
              >
                <div className="flex items-start gap-3">
                  <Quote
                    aria-hidden="true"
                    className="w-6 h-6 text-[#F97316]/60 shrink-0 mt-0.5"
                  />
                  <blockquote className="text-sm sm:text-base md:text-lg font-medium text-slate-800 leading-relaxed max-w-3xl">
                    “{rev.quote}”
                  </blockquote>
                </div>

                <div className="flex items-center gap-3 pt-3 border-t border-slate-100">
                  <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#08388C] to-[#1D4ED8] text-white font-display font-bold text-xs flex items-center justify-center shrink-0">
                    {getInitials(rev.name)}
                  </div>
                  <div className="min-w-0">
                    <div className="font-display font-bold text-sm text-[#08388C] truncate">
                      {rev.name}
                    </div>
                    <div className="text-xs text-slate-500 truncate">{rev.detail}</div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>

        {/* Bottom Navigation Bar */}
        {count > 1 && (
          <div className="px-5 sm:px-7 py-3 bg-[#F8FAFC] border-t border-slate-100 flex items-center justify-between gap-3">
            <div
              className="flex items-center gap-1.5"
              role="tablist"
              aria-label={t('stories.eyebrow')}
            >
              {reviews.map((rev, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={rev.name}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`${rev.name} (${idx + 1}/${count})`}
                    onClick={() => goToSlide(idx)}
                    className={`h-2 rounded-full transition-all duration-300 ${
                      isActive
                        ? 'w-7 bg-[#F97316]'
                        : 'w-2 bg-slate-300 hover:bg-slate-400'
                    }`}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrev}
                aria-label={t('stories.prevReview')}
                className="w-9 h-9 rounded-lg bg-white hover:bg-[#08388C] border border-slate-200 hover:border-[#08388C] text-[#08388C] hover:text-white inline-flex items-center justify-center transition-colors"
              >
                <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label={t('stories.nextReview')}
                className="w-9 h-9 rounded-lg bg-white hover:bg-[#08388C] border border-slate-200 hover:border-[#08388C] text-[#08388C] hover:text-white inline-flex items-center justify-center transition-colors"
              >
                <ChevronRight className="w-4 h-4 rtl:rotate-180" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
