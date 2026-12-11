"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

/**
 * Auto-playing hero slider for the marketing landing pages. One SliderGroup drives every part of a hero
 * (photos, example cards, city tags) so they change together. It pauses while the pointer is over the
 * hero or focus is inside it, while the tab is hidden, and when the visitor pauses it. With reduced
 * motion it never moves on its own and changes without a fade.
 */
type SliderState = { index: number; count: number; paused: boolean; reduced: boolean; go: (index: number) => void; toggle: () => void };

const SliderContext = createContext<SliderState>({ index: 0, count: 1, paused: true, reduced: true, go: () => undefined, toggle: () => undefined });

export function SliderGroup({
  count,
  intervalSeconds,
  className,
  style,
  children,
}: {
  count: number;
  intervalSeconds: number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [reduced, setReduced] = useState(true);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    const visibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      query.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  const paused = stopped || hovered || focused || hidden || reduced || count < 2;
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => setIndex((value) => value + 1), Math.max(3, intervalSeconds) * 1000);
    return () => window.clearTimeout(timer);
  }, [paused, index, count, intervalSeconds]);

  // The index only grows, so parts with more items than photos (example cards) still show them all.
  const go = useCallback((next: number) => setIndex((value) => value - (value % count) + next), [count]);
  const toggle = useCallback(() => setStopped((value) => !value), []);

  return (
    <SliderContext.Provider value={{ index, count, paused: stopped || reduced, reduced, go, toggle }}>
      <section
        ref={root}
        className={className}
        style={style}
        aria-roledescription="carousel"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!root.current?.contains(event.relatedTarget as Node | null)) setFocused(false);
        }}
        data-slide={index}
      >
        {children}
      </section>
    </SliderContext.Provider>
  );
}

export function useSlide() {
  return useContext(SliderContext);
}

/** The hero photos, stacked and cross-faded. Only the current one is announced. Position the wrapper yourself. */
export function SlideImages({
  slides,
  className = "",
  imgClassName = "",
  imgStyle,
}: {
  slides: { image: string; alt: string }[];
  className?: string;
  imgClassName?: string;
  imgStyle?: React.CSSProperties;
}) {
  const { index, reduced } = useSlide();
  const current = index % Math.max(1, slides.length);
  return (
    <div className={className}>
      {slides.map((slide, position) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={`${slide.image}-${position}`}
          src={slide.image}
          alt={position === current ? slide.alt : ""}
          aria-hidden={position === current ? undefined : true}
          loading={position === 0 ? "eager" : "lazy"}
          className={`absolute inset-0 h-full w-full object-cover ${reduced ? "" : "transition-opacity duration-1000 ease-in-out"} ${position === current ? "opacity-100" : "opacity-0"} ${imgClassName}`}
          style={imgStyle}
        />
      ))}
    </div>
  );
}

/** Shows the item for the current slide (items repeat when there are fewer items than slides). */
export function SlideSwitch({ items, className = "" }: { items: React.ReactNode[]; className?: string }) {
  const { index, reduced } = useSlide();
  if (!items.length) return null;
  const current = index % items.length;
  return (
    <div className={`grid ${className}`}>
      {items.map((item, position) => (
        <div
          key={position}
          aria-hidden={position === current ? undefined : true}
          className={`col-start-1 row-start-1 ${reduced ? "" : "transition-opacity duration-700"} ${position === current ? "opacity-100" : "pointer-events-none opacity-0"}`}
        >
          {item}
        </div>
      ))}
    </div>
  );
}

/** Dots and a pause button. */
export function SliderControls({ labels, tone = "light", className = "" }: { labels: string[]; tone?: "light" | "dark"; className?: string }) {
  const { index, count, paused, reduced, go, toggle } = useSlide();
  if (count < 2) return null;
  const dot = tone === "light" ? "bg-white" : "bg-[#2B1C9B]";
  const text = tone === "light" ? "text-white" : "text-[#2B1C9B]";
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {Array.from({ length: count }, (_, position) => (
        <button
          key={position}
          type="button"
          onClick={() => go(position)}
          aria-label={`Show slide ${position + 1}${labels[position] ? `: ${labels[position]}` : ""}`}
          aria-current={position === index % count ? "true" : undefined}
          className={`h-2.5 rounded-full transition-all ${dot} ${position === index % count ? "w-7 opacity-100" : "w-2.5 opacity-50 hover:opacity-80"}`}
        />
      ))}
      {reduced ? null : (
        <button type="button" onClick={toggle} className={`ml-1 rounded-full px-2 py-0.5 text-xs font-semibold underline-offset-2 hover:underline ${text}`}>
          {paused ? "Play" : "Pause"}
        </button>
      )}
    </div>
  );
}
