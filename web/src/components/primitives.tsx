"use client";

import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { type ComponentPropsWithoutRef, type ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

export const PortalContainerContext = createContext<HTMLElement | null>(null);

/* ==================== Radix Popover (Floating-UI Portal + Collision Flip) ==================== */
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export function PopoverContent({
  className,
  align = "end",
  sideOffset = 6,
  collisionPadding = 12,
  ...props
}: ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>) {
  const container = useContext(PortalContainerContext);
  return (
    <PopoverPrimitive.Portal container={container ?? undefined}>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn("tc-popover-content", className)}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

/* ==================== Radix DropdownMenu (Floating-UI + Roving Focus) ==================== */
export function DropdownMenu({
  modal = false,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root modal={modal} {...props} />;
}
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;

export function DropdownMenuContent({
  className,
  align = "end",
  sideOffset = 6,
  collisionPadding = 12,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>) {
  const container = useContext(PortalContainerContext);
  return (
    <DropdownMenuPrimitive.Portal container={container ?? undefined}>
      <DropdownMenuPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn("tc-dropdown-content", className)}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuItem({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item>) {
  return <DropdownMenuPrimitive.Item className={cn("tc-dropdown-item", className)} {...props} />;
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label>) {
  return <DropdownMenuPrimitive.Label className={cn("tc-dropdown-label", className)} {...props} />;
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator className={cn("tc-dropdown-sep", className)} {...props} />;
}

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

/* ==================== Radix Slider (Pointer Capture + Keyboard Stepping) ==================== */
export function Slider({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof SliderPrimitive.Root>) {
  return (
    <SliderPrimitive.Root className={cn("tc-slider", className)} {...props}>
      <SliderPrimitive.Track className="tc-slider-track">
        <SliderPrimitive.Range className="tc-slider-range" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="tc-slider-thumb" />
    </SliderPrimitive.Root>
  );
}

/* ==================== Radix Tooltip (Floating-UI Auto-Flip + Portal) ==================== */
export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({
  className,
  sideOffset = 7,
  collisionPadding = 10,
  ...props
}: ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>) {
  const container = useContext(PortalContainerContext);
  return (
    <TooltipPrimitive.Portal container={container ?? undefined}>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn("tc-tooltip-content", className)}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}

export function Tip({
  content,
  shortcut,
  side = "bottom",
  children,
}: {
  content: string;
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactNode;
}) {
  if (!content) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>
        <span>{content}</span>
        {shortcut && <kbd className="tc-tooltip-kbd">{shortcut}</kbd>}
      </TooltipContent>
    </Tooltip>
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
