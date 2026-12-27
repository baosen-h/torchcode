"use client";

import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { type ComponentPropsWithoutRef, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { PortalContainerContext } from "./primitives-tooltip";

export {
  PortalContainerContext,
  Tip,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./primitives-tooltip";
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Slider,
} from "./primitives-overlays";

/* ==================== Radix Select (Floating-UI + Typeahead + Portal) ==================== */
export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger className={cn("tc-select-trigger", className)} {...props}>
      <span className="tc-select-value-wrap">{children}</span>
      <SelectPrimitive.Icon asChild>
        <ChevronDown size={14} className="tc-select-chevron" aria-hidden="true" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({
  className,
  position = "popper",
  sideOffset = 5,
  collisionPadding = 12,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Content>) {
  const container = useContext(PortalContainerContext);
  return (
    <SelectPrimitive.Portal container={container ?? undefined}>
      <SelectPrimitive.Content
        position={position}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn("tc-select-content", className)}
        {...props}
      >
        <SelectPrimitive.Viewport className="tc-select-viewport">
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item className={cn("tc-select-item", className)} {...props}>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="tc-select-check">
        <Check size={13} aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

/* ==================== Snap Carousel ==================== */
export function SnapCarousel({
  children,
  className = "",
  trackClassName = "",
  ariaLabel,
  prevLabel = "向左滚动",
  nextLabel = "向右滚动",
  role,
}: {
  children: ReactNode;
  className?: string;
  trackClassName?: string;
  ariaLabel?: string;
  prevLabel?: string;
  nextLabel?: string;
  role?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanPrev(el.scrollLeft > 4);
    setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const frame = window.requestAnimationFrame(updateScrollState);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollState) : null;
    observer?.observe(el);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [updateScrollState, children]);

  function scrollByDir(direction: -1 | 1) {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: direction * step, behavior: "smooth" });
  }

  return (
    <div className={cn("tc-carousel", canPrev && "has-prev", canNext && "has-next", className)}>
      {canPrev && (
        <button
          type="button"
          className="tc-carousel-btn is-prev"
          aria-label={prevLabel}
          onClick={() => scrollByDir(-1)}
        >
          <ChevronLeft size={14} aria-hidden="true" />
        </button>
      )}
      <div
        ref={trackRef}
        className={cn("tc-carousel-track", trackClassName)}
        role={role}
        aria-label={ariaLabel}
        onScroll={updateScrollState}
      >
        {children}
      </div>
      {canNext && (
        <button
          type="button"
          className="tc-carousel-btn is-next"
          aria-label={nextLabel}
          onClick={() => scrollByDir(1)}
        >
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
