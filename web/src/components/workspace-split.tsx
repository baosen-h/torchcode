"use client";

import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useLanguage } from "@/lib/i18n";

const MIN_PANE_PX = 280;

export function WorkspaceSplit({ left, right }: { left: ReactNode; right: ReactNode }) {
  const { t } = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const [leftPct, setLeftPct] = useState(50);
  const [isDragging, setIsDragging] = useState(false);

  const clampPct = useCallback((rawPct: number) => {
    const width = containerRef.current?.clientWidth || 1200;
    const minPct = Math.min(40, (MIN_PANE_PX / Math.max(width, MIN_PANE_PX * 2)) * 100);
    return Math.min(100 - minPct, Math.max(minPct, rawPct));
  }, []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsDragging(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!isDragging || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const nextPct = ((event.clientX - rect.left) / rect.width) * 100;
    setLeftPct(clampPct(nextPct));
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!isDragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsDragging(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setLeftPct((prev) => clampPct(prev - 3));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setLeftPct((prev) => clampPct(prev + 3));
    } else if (event.key === "Home") {
      event.preventDefault();
      setLeftPct(50);
    }
  }

  return (
    <div
      ref={containerRef}
      className={`workspace-split-grid${isDragging ? " is-resizing" : ""}`}
      style={{ gridTemplateColumns: `minmax(${MIN_PANE_PX}px, ${leftPct}%) 6px minmax(${MIN_PANE_PX}px, 1fr)` }}
    >
      <div className="workspace-split-pane">{left}</div>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t("调整左右分栏宽度（双击重置为 50/50）")}
        aria-valuenow={Math.round(leftPct)}
        aria-valuemin={25}
        aria-valuemax={75}
        className="workspace-split-handle"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => setLeftPct(50)}
        onKeyDown={onKeyDown}
      />
      <div className="workspace-split-pane">{right}</div>
    </div>
  );
}
