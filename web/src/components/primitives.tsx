"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

/* ==================== Shared Lightweight Layer Context ==================== */
type LayerCtx = {
  open: boolean;
  setOpen: (next: boolean) => void;
  toggle: () => void;
};

const PopoverCtx = createContext<LayerCtx | null>(null);
const MenuCtx = createContext<LayerCtx | null>(null);

function useOutsideAndEscape(
  open: boolean,
  containerRef: React.RefObject<HTMLDivElement | null>,
  onClose: () => void,
) {
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        onClose();
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        const trigger = containerRef.current?.querySelector<HTMLElement>("button, [tabindex]");
        trigger?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, containerRef, onClose]);
}

/* ==================== Popover ==================== */
export function Popover({
  open: controlledOpen,
  onOpenChange,
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setInnerOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );
  const toggle = useCallback(() => setOpen(!open), [open, setOpen]);
  const containerRef = useRef<HTMLDivElement>(null);
  useOutsideAndEscape(open, containerRef, () => setOpen(false));
  const value = useMemo(() => ({ open, setOpen, toggle }), [open, setOpen, toggle]);
  return (
    <PopoverCtx.Provider value={value}>
      <div ref={containerRef} className="tc-layer-anchor">{children}</div>
    </PopoverCtx.Provider>
  );
}

export function PopoverTrigger({ asChild, children }: { asChild?: boolean; children: ReactNode }) {
  const ctx = useContext(PopoverCtx);
  if (!ctx) return <>{children}</>;
  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{
      onClick?: (e: ReactMouseEvent) => void;
      "aria-expanded"?: boolean;
      "data-state"?: string;
    }>;
    return cloneElement(child, {
      "aria-expanded": ctx.open,
      "data-state": ctx.open ? "open" : "closed",
      onClick: (event: ReactMouseEvent) => {
        child.props.onClick?.(event);
        ctx.toggle();
      },
    });
  }
  return (
    <button type="button" aria-expanded={ctx.open} data-state={ctx.open ? "open" : "closed"} onClick={ctx.toggle}>
      {children}
    </button>
  );
}

export function PopoverContent({
  className = "",
  align = "end",
  children,
}: {
  className?: string;
  align?: "start" | "center" | "end";
  sideOffset?: number;
  children: ReactNode;
}) {
  const ctx = useContext(PopoverCtx);
  if (!ctx?.open) return null;
  return (
    <div className={`tc-popover-content is-align-${align} ${className}`.trim()} role="dialog">
      {children}
    </div>
  );
}

/* ==================== DropdownMenu ==================== */
export function DropdownMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((v) => !v), []);
  const containerRef = useRef<HTMLDivElement>(null);
  useOutsideAndEscape(open, containerRef, () => setOpen(false));
  const value = useMemo(() => ({ open, setOpen, toggle }), [open, toggle]);
  return (
    <MenuCtx.Provider value={value}>
      <div ref={containerRef} className="tc-layer-anchor">{children}</div>
    </MenuCtx.Provider>
  );
}

export function DropdownMenuTrigger({ asChild, children }: { asChild?: boolean; children: ReactNode }) {
  const ctx = useContext(MenuCtx);
  if (!ctx) return <>{children}</>;
  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{
      onClick?: (e: ReactMouseEvent) => void;
      "aria-haspopup"?: string;
      "aria-expanded"?: boolean;
      "data-state"?: string;
    }>;
    return cloneElement(child, {
      "aria-haspopup": "menu",
      "aria-expanded": ctx.open,
      "data-state": ctx.open ? "open" : "closed",
      onClick: (event: ReactMouseEvent) => {
        child.props.onClick?.(event);
        ctx.toggle();
      },
    });
  }
  return (
    <button type="button" aria-haspopup="menu" aria-expanded={ctx.open} onClick={ctx.toggle}>
      {children}
    </button>
  );
}

export function DropdownMenuContent({
  className = "",
  align = "end",
  children,
}: {
  className?: string;
  align?: "start" | "center" | "end";
  sideOffset?: number;
  children: ReactNode;
}) {
  const ctx = useContext(MenuCtx);
  if (!ctx?.open) return null;
  return (
    <div className={`tc-dropdown-content is-align-${align} ${className}`.trim()} role="menu">
      {children}
    </div>
  );
}

export function DropdownMenuItem({
  className = "",
  disabled = false,
  asChild = false,
  onSelect,
  children,
}: {
  className?: string;
  disabled?: boolean;
  asChild?: boolean;
  onSelect?: () => void;
  children: ReactNode;
}) {
  const ctx = useContext(MenuCtx);
  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{
      className?: string;
      onClick?: (e: ReactMouseEvent) => void;
      role?: string;
    }>;
    return cloneElement(child, {
      role: "menuitem",
      className: `tc-dropdown-item ${className} ${child.props.className ?? ""}`.trim(),
      onClick: (event: ReactMouseEvent) => {
        child.props.onClick?.(event);
        ctx?.setOpen(false);
        onSelect?.();
      },
    });
  }
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      data-disabled={disabled ? "" : undefined}
      className={`tc-dropdown-item ${className}`.trim()}
      onClick={() => {
        if (disabled) return;
        ctx?.setOpen(false);
        onSelect?.();
      }}
    >
      {children}
    </button>
  );
}

export function DropdownMenuLabel({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`tc-dropdown-label ${className}`.trim()}>{children}</div>;
}

export function DropdownMenuSeparator({ className = "" }: { className?: string }) {
  return <div className={`tc-dropdown-sep ${className}`.trim()} role="separator" />;
}

/* ==================== Select Menu (Zero-Bloat Custom Dark Select) ==================== */
type SelectCtxValue = {
  value: string;
  open: boolean;
  setOpen: (next: boolean) => void;
  onSelect: (val: string) => void;
  labels: Map<string, string>;
  listboxId: string;
};

const SelectCtx = createContext<SelectCtxValue | null>(null);

function extractSelectItems(node: ReactNode, map: Map<string, string>) {
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) return;
    const props = child.props as { value?: string; children?: ReactNode };
    if (child.type === SelectItem && typeof props.value === "string") {
      const text = typeof props.children === "string" || typeof props.children === "number"
        ? String(props.children)
        : Array.isArray(props.children)
          ? props.children.map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : "")).join("")
          : props.value;
      map.set(props.value, text);
    } else if (props.children) {
      extractSelectItems(props.children, map);
    }
  });
}

export function Select({
  value,
  onValueChange,
  children,
}: {
  value: string;
  onValueChange: (next: string) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  useOutsideAndEscape(open, containerRef, () => setOpen(false));

  const labels = useMemo(() => {
    const map = new Map<string, string>();
    extractSelectItems(children, map);
    return map;
  }, [children]);

  const onSelect = useCallback(
    (next: string) => {
      setOpen(false);
      if (next !== value) onValueChange(next);
      containerRef.current?.querySelector<HTMLButtonElement>("button[role='combobox']")?.focus();
    },
    [onValueChange, value],
  );

  const ctx = useMemo(
    () => ({ value, open, setOpen, onSelect, labels, listboxId }),
    [value, open, onSelect, labels, listboxId],
  );

  return (
    <SelectCtx.Provider value={ctx}>
      <div ref={containerRef} className="tc-layer-anchor">{children}</div>
    </SelectCtx.Provider>
  );
}

export function SelectTrigger({
  className = "",
  "aria-label": ariaLabel,
  children,
}: {
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  const ctx = useContext(SelectCtx);
  if (!ctx) return null;
  function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!ctx) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      ctx.setOpen(!ctx.open);
    }
  }
  return (
    <button
      type="button"
      role="combobox"
      aria-label={ariaLabel}
      aria-controls={ctx.listboxId}
      aria-expanded={ctx.open}
      data-state={ctx.open ? "open" : "closed"}
      className={`tc-select-trigger ${className}`.trim()}
      onClick={() => ctx.setOpen(!ctx.open)}
      onKeyDown={onKeyDown}
    >
      <span className="tc-select-value-wrap">{children}</span>
      <ChevronDown size={14} className="tc-select-chevron" aria-hidden="true" />
    </button>
  );
}

export function SelectValue({ placeholder = "" }: { placeholder?: string }) {
  const ctx = useContext(SelectCtx);
  if (!ctx) return null;
  return <>{ctx.labels.get(ctx.value) ?? placeholder}</>;
}

export function SelectContent({
  className = "",
  align = "end",
  children,
}: {
  className?: string;
  align?: "start" | "center" | "end";
  children: ReactNode;
}) {
  const ctx = useContext(SelectCtx);
  if (!ctx?.open) return null;
  return (
    <div id={ctx.listboxId} role="listbox" className={`tc-select-content is-align-${align} ${className}`.trim()}>
      <div className="tc-select-viewport">{children}</div>
    </div>
  );
}

export function SelectItem({
  value,
  className = "",
  children,
}: {
  value: string;
  className?: string;
  children: ReactNode;
}) {
  const ctx = useContext(SelectCtx);
  const selected = ctx?.value === value;
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      data-state={selected ? "checked" : "unchecked"}
      className={`tc-select-item ${className}`.trim()}
      onClick={() => ctx?.onSelect(value)}
    >
      <span>{children}</span>
      {selected && (
        <span className="tc-select-check" aria-hidden="true">
          <Check size={13} />
        </span>
      )}
    </button>
  );
}

/* ==================== Slider (Zero-Bloat Custom Styled Range) ==================== */
export function Slider({
  className = "",
  min = 0,
  max = 100,
  step = 1,
  value,
  onValueChange,
  onValueCommit,
  "aria-label": ariaLabel,
}: {
  className?: string;
  min?: number;
  max?: number;
  step?: number;
  value: number[];
  onValueChange?: (next: number[]) => void;
  onValueCommit?: (next: number[]) => void;
  "aria-label"?: string;
}) {
  const current = value[0] ?? min;
  const pct = max > min ? Math.max(0, Math.min(100, ((current - min) / (max - min)) * 100)) : 0;
  return (
    <div className={`tc-slider ${className}`.trim()} style={{ "--tc-slider-pct": `${pct}%` } as React.CSSProperties}>
      <div className="tc-slider-track" aria-hidden="true">
        <div className="tc-slider-range" style={{ width: `${pct}%` }} />
      </div>
      <input
        type="range"
        className="tc-slider-native"
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={step}
        value={current}
        onChange={(event) => onValueChange?.([Number(event.target.value)])}
        onPointerUp={() => onValueCommit?.([current])}
        onKeyUp={() => onValueCommit?.([current])}
      />
    </div>
  );
}

/* ==================== Zero-JS Instant Tooltip ==================== */
export function Tip({
  content,
  shortcut,
  side = "bottom",
  children,
}: {
  content: string;
  shortcut?: string;
  side?: "top" | "bottom";
  children: ReactNode;
}) {
  if (!content) return <>{children}</>;
  return (
    <span className={`tc-tip-wrap is-${side}`}>
      {children}
      <span className="tc-tooltip-content" role="tooltip">
        <span>{content}</span>
        {shortcut && <kbd className="tc-tooltip-kbd">{shortcut}</kbd>}
      </span>
    </span>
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
    <div className={`tc-carousel ${canPrev ? "has-prev" : ""} ${canNext ? "has-next" : ""} ${className}`.trim()}>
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
        className={`tc-carousel-track ${trackClassName}`.trim()}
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
