"use client";

import * as React from "react";
import { motion } from "motion/react";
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
 * Haulix-inspired floating capsule segmented filter powered by motion/react layoutId spring physics.
 */
export function CapsuleTabs<T extends string>({
  layoutId,
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: CapsuleTabsProps<T>) {
  return (
    <div
      className={cn("haulix-capsule-tabs", className)}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={cn("haulix-capsule-tab", active && "active is-active")}
            onClick={() => onChange(opt.value)}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                className="haulix-capsule-indicator"
                transition={{ type: "spring", stiffness: 460, damping: 36 }}
              />
            ) : null}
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
