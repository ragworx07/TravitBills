import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Check, MapPin, Sparkles, X } from 'lucide-react';

import { useAIGuide } from '../../contexts/AIGuideContext';

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

const CARD_WIDTH = 340;
const PADDING = 8;
const GAP = 14;
const VIEWPORT_MARGIN = 16;

export function AIGuideSpotlight() {
  const { activeGuide, dismissGuide } = useAIGuide();
  const titleId = useId();
  const gotItRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [targetEl, setTargetEl] = useState<HTMLElement | null>(null);
  const [cardHeight, setCardHeight] = useState<number>(320);

  // Locate and scroll to the target element once the navigated route mounts.
  useEffect(() => {
    if (!activeGuide) {
      setTargetEl(null);
      setTargetRect(null);
      return;
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (!activeGuide.highlight_selector) {
      setTargetEl(null);
      setTargetRect(null);
      const t = window.setTimeout(() => gotItRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }

    let cancelled = false;
    let attempts = 0;
    let timerId: number | null = null;

    const findTarget = () => {
      if (cancelled) return;
      const el = document.querySelector(activeGuide.highlight_selector!) as HTMLElement | null;
      if (el) {
        setTargetEl(el);
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        const rect = el.getBoundingClientRect();
        setTargetRect({
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        });
        window.setTimeout(() => {
          if (!cancelled) gotItRef.current?.focus({ preventScroll: true });
        }, 120);
        return;
      }
      attempts += 1;
      if (attempts < 25) {
        timerId = window.setTimeout(findTarget, 100);
      } else {
        setTargetEl(null);
        setTargetRect(null);
      }
    };

    timerId = window.setTimeout(findTarget, 80);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeGuide]);

  // Keep spotlight tethered during scroll, resize, or dynamic layout changes.
  useLayoutEffect(() => {
    if (!targetEl || !activeGuide) return;
    let rafId = 0;

    const update = () => {
      rafId = 0;
      const rect = targetEl.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setTargetRect(null);
        return;
      }
      setTargetRect({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      });
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(update);
    };

    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    const interval = window.setInterval(schedule, 300);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.clearInterval(interval);
    };
  }, [targetEl, activeGuide]);

  // Dismiss on Escape and restore focus to target control or previous focus.
  useEffect(() => {
    if (!activeGuide) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        dismissGuide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeGuide, dismissGuide]);

  // Measure actual rendered height so the "Got it" button is never clipped below the fold.
  useLayoutEffect(() => {
    if (!activeGuide || !cardRef.current) return;
    const h = cardRef.current.offsetHeight;
    if (h > 0 && Math.abs(h - cardHeight) > 4) {
      setCardHeight(h);
    }
  }, [activeGuide, cardHeight]);

  const handleClose = () => {
    const returnTo = targetEl || previousFocusRef.current;
    dismissGuide();
    if (returnTo && returnTo.isConnected && typeof returnTo.focus === 'function') {
      window.setTimeout(() => returnTo.focus({ preventScroll: true }), 40);
    }
  };

  if (!activeGuide) return null;

  // Compute tethered popover placement so it stays fully inside the viewport and never clips.
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const maxCardHeight = Math.max(220, vh - VIEWPORT_MARGIN * 2);
  const effectiveHeight = Math.min(cardHeight, maxCardHeight);

  let cardStyle: { top: number; left: number; width: number };
  const width = Math.min(CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);

  const leftSafe = vw >= 1024 ? 276 : VIEWPORT_MARGIN;

  if (targetRect) {
    const spaceRight = vw - (targetRect.left + targetRect.width);
    const spaceBottom = vh - (targetRect.top + targetRect.height);
    const spaceTop = targetRect.top;

    if (spaceBottom >= effectiveHeight + GAP + VIEWPORT_MARGIN) {
      cardStyle = {
        top: Math.min(vh - effectiveHeight - VIEWPORT_MARGIN, targetRect.top + targetRect.height + GAP),
        left: Math.max(leftSafe, Math.min(vw - width - VIEWPORT_MARGIN, targetRect.left)),
        width,
      };
    } else if (spaceTop >= effectiveHeight + GAP + VIEWPORT_MARGIN) {
      cardStyle = {
        top: Math.max(VIEWPORT_MARGIN, targetRect.top - effectiveHeight - GAP),
        left: Math.max(leftSafe, Math.min(vw - width - VIEWPORT_MARGIN, targetRect.left)),
        width,
      };
    } else if (spaceRight >= width + GAP + VIEWPORT_MARGIN) {
      cardStyle = {
        top: Math.max(VIEWPORT_MARGIN, Math.min(vh - effectiveHeight - VIEWPORT_MARGIN, targetRect.top)),
        left: targetRect.left + targetRect.width + GAP,
        width,
      };
    } else {
      cardStyle = {
        top: Math.max(VIEWPORT_MARGIN, vh - effectiveHeight - 20),
        left: leftSafe,
        width,
      };
    }
  } else {
    cardStyle = {
      top: Math.max(VIEWPORT_MARGIN, vh - effectiveHeight - 20),
      left: leftSafe,
      width,
    };
  }

  return (
    <>
      {/* Non-blocking highlight ring over the exact target control */}
      {targetRect ? (
        <div
          aria-hidden="true"
          className="ai-guide-spotlight-ring pointer-events-none fixed z-[45] rounded-2xl border-[3px] border-[#155EEF] transition-all duration-300 ease-out"
          style={{
            top: Math.max(4, targetRect.top - PADDING),
            left: Math.max(4, targetRect.left - PADDING),
            width: Math.max(24, targetRect.width + PADDING * 2),
            height: Math.max(24, targetRect.height + PADDING * 2),
          }}
        >
          <span className="absolute -top-3.5 left-3 inline-flex items-center gap-1 rounded-full bg-[#155EEF] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-md">
            <Sparkles className="h-3 w-3" />
            Here it is
          </span>
        </div>
      ) : null}

      {/* Persistent non-modal guide popover — uses app theme surface tokens, NOT OS dark: */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        className="ai-guide-card fixed z-[46] rounded-2xl border border-[#155EEF]/35 p-4 shadow-[0_20px_56px_rgba(15,23,42,0.28)]"
        style={{
          top: cardStyle.top,
          left: cardStyle.left,
          width: cardStyle.width,
          maxHeight: maxCardHeight,
          overflowY: 'auto',
          backgroundColor: 'rgb(var(--surface-rgb))',
          color: 'rgb(var(--text-main-rgb))',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider text-[#155EEF]">
              <MapPin className="h-3 w-3" />
              Guided Walkthrough
            </p>
            <h2 id={titleId} className="mt-0.5 text-[15px] font-extrabold leading-snug text-graphite">
              {activeGuide.label}
            </h2>
            {activeGuide.menu_path ? (
              <p className="mt-0.5 text-[11.5px] font-semibold text-muted">{activeGuide.menu_path}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close guide"
            className="rounded-lg p-1 text-slate hover:bg-mist hover:text-graphite transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {activeGuide.steps && activeGuide.steps.length > 0 ? (
          <ol className="mt-3 space-y-2">
            {activeGuide.steps.map((step, index) => (
              <li key={`${step.title}-${index}`} className="flex items-start gap-2.5 text-[12.5px] leading-snug">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#155EEF]/12 text-[11px] font-extrabold text-[#155EEF]">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <p className="font-bold text-graphite">{step.title}</p>
                  <p className="text-[11.5px] text-slate">{step.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        ) : null}

        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-[11px] font-medium text-muted">Interact freely with the highlighted section</span>
          <button
            ref={gotItRef}
            type="button"
            onClick={handleClose}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#155EEF] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#1249BE] active:scale-95"
          >
            <Check className="h-3.5 w-3.5" />
            Got it
          </button>
        </div>
      </div>
    </>
  );
}
