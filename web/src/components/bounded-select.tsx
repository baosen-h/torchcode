"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

type Option = { value: string; label: string; searchText?: string };
type Position = { left: number; top?: number; bottom?: number; width: number; maxHeight: number };

function measurePopup(element: HTMLElement): Position {
  const rectangle = element.getBoundingClientRect();
  const roomBelow = window.innerHeight - rectangle.bottom - 12;
  const roomAbove = rectangle.top - 12;
  const isAbove = roomBelow < 240 && roomAbove > roomBelow;
  const width = Math.min(Math.max(rectangle.width, 220), window.innerWidth - 24);
  return { left: Math.max(12, Math.min(rectangle.left, window.innerWidth - width - 12)), width,
    maxHeight: Math.min(330, isAbove ? roomAbove : roomBelow),
    ...(isAbove ? { bottom: window.innerHeight - rectangle.top + 6 } : { top: rectangle.bottom + 6 }) };
}

export function BoundedSelect({ label, value, options, onChange, placeholder }: {
  label: string; value: string; options: Option[]; onChange: (value: string) => void; placeholder?: string;
}) {
  const { t } = useLanguage();
  const identifier = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(value);
  const filtered = options.filter((option) => (option.searchText ?? option.label).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selected = options.find((option) => option.value === value);
  const activeIndex = Math.max(0, filtered.findIndex((option) => option.value === active));
  const activeOption = filtered[activeIndex];

  function close() {
    setPosition(null);
  }

  function open() {
    if (!trigger.current) return;
    setQuery("");
    setActive(value);
    setPosition(measurePopup(trigger.current));
  }

  function choose(option: Option) {
    onChange(option.value);
    close();
    trigger.current?.focus();
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      trigger.current?.focus();
      return;
    }
    if (event.key === "Tab") { close(); return; }
    if (event.key === "Enter" && activeOption) { event.preventDefault(); choose(activeOption); return; }
    const movement: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 7, PageUp: -7 };
    if (!(event.key in movement) || !filtered.length) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(filtered.length - 1, activeIndex + movement[event.key]));
    setActive(filtered[index].value);
  }

  useEffect(() => {
    if (!position) return;
    popup.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      if (!popup.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setPosition(null);
    }
    function reposition(event: Event) {
      if (!popup.current?.contains(event.target as Node) && trigger.current) setPosition(measurePopup(trigger.current));
    }
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", reposition);
    document.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", reposition);
      document.removeEventListener("scroll", reposition, true);
    };
  }, [position]);

  useEffect(() => {
    if (!position) return;
    const option = popup.current?.querySelector<HTMLElement>('[data-active="true"]');
    const list = popup.current?.querySelector<HTMLElement>(".bounded-select-options");
    if (!option || !list) return;
    const itemBounds = option.getBoundingClientRect();
    const listBounds = list.getBoundingClientRect();
    if (itemBounds.top < listBounds.top) list.scrollTop += itemBounds.top - listBounds.top;
    if (itemBounds.bottom > listBounds.bottom) list.scrollTop += itemBounds.bottom - listBounds.bottom;
  }, [active, query, position]);

  return <div className="bounded-select">
    <button ref={trigger} type="button" className="field bounded-select-trigger" aria-label={label}
      aria-haspopup="listbox" aria-expanded={!!position} aria-controls={position ? identifier : undefined}
      onClick={() => position ? close() : open()} onKeyDown={(event) => {
        if (["ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); open(); }
      }}>
      <span>{selected?.label ?? value}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {position && createPortal(<div ref={popup} className="bounded-select-popup" style={position}>
      <div className="bounded-select-search"><Search size={15} aria-hidden="true" />
        <input type="search" role="combobox" aria-label={placeholder ?? t("搜索选项")}
          aria-controls={identifier} aria-expanded="true" aria-autocomplete="list"
          aria-activedescendant={activeOption ? `${identifier}-${activeOption.value}` : undefined}
          value={query} placeholder={placeholder ?? t("搜索选项")} onKeyDown={handleKeys}
          onChange={(event) => { setQuery(event.target.value); setActive(""); }} />
      </div>
      <div id={identifier} role="listbox" aria-label={label} className="bounded-select-options">
        {filtered.map((option, index) => <button type="button" role="option" tabIndex={-1}
          id={`${identifier}-${option.value}`} key={option.value} aria-selected={option.value === value}
          data-active={index === activeIndex} onPointerMove={() => setActive(option.value)} onClick={() => choose(option)}>
          <span>{option.label}</span>{option.value === value && <Check size={15} aria-hidden="true" />}
        </button>)}
        {!filtered.length && <p className="muted" role="status">{t("没有匹配的选项")}</p>}
      </div>
    </div>, document.body)}
  </div>;
}
