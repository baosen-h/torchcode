"use client";

import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] text-[13px] font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-[var(--accent-warm)] disabled:pointer-events-none disabled:opacity-45 active:scale-[0.98] cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "border border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--ink-1)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-3)] hover:text-[var(--ink-0)]",
        primary:
          "border border-white/15 bg-[var(--accent-solid)] text-[var(--accent-on-solid)] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] hover:bg-[var(--accent-solid-hover)] active:bg-[var(--accent-solid-active)]",
        ghost:
          "border border-transparent bg-transparent text-[var(--ink-2)] hover:bg-white/[0.06] hover:text-[var(--ink-0)]",
        outline:
          "border border-[var(--border-subtle)] bg-transparent text-[var(--ink-1)] hover:border-[var(--border-strong)] hover:bg-white/[0.04]",
        danger:
          "border border-[#ae4a45] bg-[#983f3b] text-white hover:bg-[#ae4a45]",
      },
      size: {
        sm: "min-h-[30px] px-2.5 text-[12px]",
        md: "min-h-[36px] px-3.5 text-[13px]",
        icon: "h-8 w-8 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
