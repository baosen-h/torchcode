"use client";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { type ComponentPropsWithoutRef, type ReactNode, createContext, useContext } from "react";
import { cn } from "@/lib/cn";

export const PortalContainerContext = createContext<HTMLElement | null>(null);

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
