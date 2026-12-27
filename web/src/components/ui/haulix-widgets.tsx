"use client";

import * as React from "react";
import { cn } from "@/lib/cn";

export interface CapsuleTabOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface CapsuleTabsProps<T extends string> {
  layoutId: string;
  value: T;
  onChange: (value: T) => void;
  options: CapsuleTabOption<T>[];
  ariaLabel?: string;
  className?: string;
}

/**
 * Haulix-inspired floating capsule segmented filter with zero-dependency GPU-composited sliding pill.
 */
export function CapsuleTabs<T extends string>({
  layoutId,
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: CapsuleTabsProps<T>) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const indicatorRef = React.useRef<HTMLSpanElement | null>(null);
  const tabRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map());
  const initializedRef = React.useRef(false);

  const syncIndicator = React.useCallback(() => {
    const container = containerRef.current;
    const indicator = indicatorRef.current;
    const activeBtn = tabRefs.current.get(value);
    if (!container || !indicator || !activeBtn) return;
    const left = activeBtn.offsetLeft;
    const width = activeBtn.offsetWidth;
    if (width <= 0) return;
    if (!initializedRef.current) {
      indicator.style.transition = "none";
      indicator.style.transform = `translate3d(${left}px, 0, 0)`;
      indicator.style.width = `${width}px`;
      indicator.style.opacity = "1";
      container.dataset.indicatorReady = "true";
      // Force style commit before enabling animated transitions on subsequent changes
      void indicator.offsetWidth;
      indicator.style.transition = "";
      initializedRef.current = true;
    } else {
      indicator.style.transform = `translate3d(${left}px, 0, 0)`;
      indicator.style.width = `${width}px`;
      indicator.style.opacity = "1";
    }
  }, [value]);

  React.useLayoutEffect(() => {
    syncIndicator();
  }, [syncIndicator, options]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => syncIndicator());
    observer.observe(container);
    return () => observer.disconnect();
  }, [syncIndicator]);

  return (
    <div
      ref={containerRef}
      data-capsule-id={layoutId}
      className={cn("haulix-capsule-tabs", className)}
      role="tablist"
      aria-label={ariaLabel}
    >
      <span
        ref={indicatorRef}
        className="haulix-capsule-indicator haulix-capsule-slider"
        aria-hidden="true"
      />
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) {
                tabRefs.current.set(opt.value, el);
              } else {
                tabRefs.current.delete(opt.value);
              }
            }}
            type="button"
            role="tab"
            aria-selected={active}
            className={cn("haulix-capsule-tab", active && "active is-active")}
            onClick={() => onChange(opt.value)}
          >
            <span className="haulix-capsule-tab-text">{opt.label}</span>
            {typeof opt.count === "number" ? (
              <span className="haulix-capsule-count">{opt.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

interface StatusMetricPillProps {
  label: string;
  value: string | number;
  tone?: "mint" | "amber" | "neutral";
  className?: string;
}

/**
 * Compact telemetry pill with subtle glowing status dot and tabular value.
 */
export function StatusMetricPill({
  label,
  value,
  tone = "neutral",
  className,
}: StatusMetricPillProps) {
  return (
    <span className={cn("haulix-metric-pill", className)}>
      <span className={cn("haulix-metric-dot", `is-${tone}`)} aria-hidden="true" />
      <span className="haulix-metric-label">{label}</span>
      <span className="haulix-metric-val">{value}</span>
    </span>
  );
}

interface RadialProgressRingProps {
  percent: number;
  size?: number;
  strokeWidth?: number;
  label?: string;
  className?: string;
}

/**
 * Lightweight SVG radial progress micro-gauge for cards (study plans & projects).
 */
export function RadialProgressRing({
  percent,
  size = 42,
  strokeWidth = 3.5,
  label,
  className,
}: RadialProgressRingProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const isComplete = clamped >= 100;

  return (
    <span
      className={cn("haulix-radial-gauge", isComplete && "is-complete", className)}
      style={{ width: size, height: size }}
      aria-label={label ?? `${clamped}%`}
      title={label ?? `${clamped}%`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className="haulix-radial-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={strokeWidth}
        />
        <circle
          className="haulix-radial-arc"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="haulix-radial-label">{clamped}%</span>
    </span>
  );
}
