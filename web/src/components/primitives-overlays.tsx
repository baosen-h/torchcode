"use client";

import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { type ComponentPropsWithoutRef, useContext } from "react";
import { cn } from "@/lib/cn";
import { PortalContainerContext } from "./primitives-tooltip";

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
