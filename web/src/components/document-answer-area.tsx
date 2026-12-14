"use client";

import { useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Grid2x2,
  GripHorizontal,
  Trash2,
  Type,
} from "lucide-react";
import type { AnswerArea, AnswerAreaPaper, ReaderTheme } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { columnBounds, type SplicedGapBox } from "@/lib/pdf-splice";

const PAPER_CYCLE: AnswerAreaPaper[] = ["blank", "grid", "lined"];

export type AnswerAreaResizeMeta = {
  upwardGrow?: number;
};

/**
 * Seamless in-page overlay for a spliced PDF answer gap.
 * The blank paper & PDF slices are drawn continuously underneath on the spliced PDF canvas,
 * and freehand strokes draw directly across the whole page on the unified PageDrawingLayer.
 * This overlay only provides:
 * - Subtle dashed seam lines at the top & bottom of the opened gap
 * - Top/bottom edge drag handles to extend upward or downward
 * - Optional inline transparent typing directly inside the middle blank area
 * - A tiny hover control pill (move cut line, ↑+/↓+, column switch, type, paper pattern, delete)
 */
export function SplicedGapOverlay({
  gap,
  basePageHeight,
  readerTheme,
  isReadOnly,
  isGlobalDrawing,
  onChange,
  onDelete,
}: {
  gap: SplicedGapBox;
  basePageHeight: number;
  readerTheme: ReaderTheme;
  isReadOnly: boolean;
  isGlobalDrawing: boolean;
  onChange: (id: string, patch: Partial<AnswerArea>, meta?: AnswerAreaResizeMeta) => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useLanguage();
  const { area } = gap;
  const [isTyping, setIsTyping] = useState(Boolean(area.text.trim()));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dragRef = useRef<{
    kind: "cut" | "top" | "bottom";
    startClientY: number;
    startCutY: number;
    startHeight: number;
    lastHeight: number;
  } | null>(null);

  function startDrag(kind: "cut" | "top" | "bottom", event: React.PointerEvent<HTMLElement>) {
    if (isReadOnly || basePageHeight <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind,
      startClientY: event.clientY,
      startCutY: area.y,
      startHeight: area.height,
      lastHeight: area.height,
    };
  }

  function onDragMove(event: React.PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || basePageHeight <= 0) return;
    event.preventDefault();
    const dyNorm = (event.clientY - drag.startClientY) / basePageHeight;

    if (drag.kind === "cut") {
      const nextCutY = Math.max(0.03, Math.min(0.97, drag.startCutY + dyNorm));
      onChange(area.id, { y: nextCutY });
      return;
    }
    if (drag.kind === "top") {
      // Dragging top seam upward (dyNorm < 0) grows blank space ABOVE existing ink/text inside the gap
      const nextHeight = Math.max(0.06, Math.min(2.0, drag.startHeight - dyNorm));
      const stepDelta = nextHeight - drag.lastHeight;
      drag.lastHeight = nextHeight;
      onChange(area.id, { height: nextHeight }, { upwardGrow: stepDelta });
      return;
    }
    // Dragging bottom seam downward (dyNorm > 0) pushes the lower PDF further down
    const nextHeight = Math.max(0.06, Math.min(2.0, drag.startHeight + dyNorm));
    drag.lastHeight = nextHeight;
    onChange(area.id, { height: nextHeight });
  }

  function endDrag(event: React.PointerEvent<HTMLElement>) {
    if (!dragRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  }

  function extendUpward() {
    if (isReadOnly) return;
    const step = 0.08;
    const nextHeight = Math.min(2.0, area.height + step);
    const delta = nextHeight - area.height;
    if (delta > 0.001) onChange(area.id, { height: nextHeight }, { upwardGrow: delta });
  }

  function extendDownward() {
    if (isReadOnly) return;
    const step = 0.08;
    const nextHeight = Math.min(2.0, area.height + step);
    if (nextHeight > area.height + 0.001) onChange(area.id, { height: nextHeight });
  }

  function setColumn(col: "full" | "left" | "right") {
    if (isReadOnly) return;
    onChange(area.id, columnBounds(col));
  }

  function cyclePaper() {
    if (isReadOnly) return;
    const next = PAPER_CYCLE[(PAPER_CYCLE.indexOf(area.paper) + 1) % PAPER_CYCLE.length];
    onChange(area.id, { paper: next });
  }

  function enableTyping() {
    setIsTyping(true);
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  }

  return (
    <div
      className={`pdf-spliced-gap theme-${readerTheme} ${isGlobalDrawing ? "is-drawing-passthrough" : ""}`}
      style={{
        left: `${gap.leftNorm * 100}%`,
        top: `${gap.topNorm * 100}%`,
        width: `${gap.widthNorm * 100}%`,
        height: `${gap.heightNorm * 100}%`,
      }}
    >
      {/* Top seam handle: drag upward to open blank space above your writing */}
      {!isReadOnly && !isGlobalDrawing && (
        <div
          className="pdf-gap-seam is-top"
          role="separator"
          aria-orientation="horizontal"
          title={t("向上拖动延展答题区")}
          onPointerDown={(event) => startDrag("top", event)}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <span />
        </div>
      )}

      {/* Unobtrusive top-right control pill */}
      {!isReadOnly && !isGlobalDrawing && (
        <div className="pdf-gap-pill" onPointerDown={(event) => event.stopPropagation()}>
          <span
            className="pdf-gap-move"
            title={t("上下拖动调整 PDF 切开位置")}
            onPointerDown={(event) => startDrag("cut", event)}
            onPointerMove={onDragMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <GripHorizontal size={12} />
            <span>{t("答题区")}</span>
          </span>
          <button
            type="button"
            className="doc-answer-btn"
            title={t("向上延展空白")}
            aria-label={t("向上延展空白")}
            onClick={extendUpward}
          >
            <ArrowUpToLine size={12} />
          </button>
          <button
            type="button"
            className="doc-answer-btn"
            title={t("向下延展空白")}
            aria-label={t("向下延展空白")}
            onClick={extendDownward}
          >
            <ArrowDownToLine size={12} />
          </button>
          <span className="doc-answer-col-group" role="group" aria-label={t("分栏宽度")}>
            <button
              type="button"
              className={`doc-answer-col-btn ${gap.column === "full" ? "is-active" : ""}`}
              title={t("全宽答题区")}
              onClick={() => setColumn("full")}
            >
              {t("全")}
            </button>
            <button
              type="button"
              className={`doc-answer-col-btn ${gap.column === "left" ? "is-active" : ""}`}
              title={t("左栏答题区")}
              onClick={() => setColumn("left")}
            >
              {t("左")}
            </button>
            <button
              type="button"
              className={`doc-answer-col-btn ${gap.column === "right" ? "is-active" : ""}`}
              title={t("右栏答题区")}
              onClick={() => setColumn("right")}
            >
              {t("右")}
            </button>
          </span>
          <button
            type="button"
            className={`doc-answer-btn ${isTyping ? "is-active" : ""}`}
            title={t("键盘文字输入")}
            aria-label={t("键盘文字输入")}
            onClick={() => (isTyping ? setIsTyping(false) : enableTyping())}
          >
            <Type size={12} />
          </button>
          <button
            type="button"
            className="doc-answer-btn"
            title={t("切换纸张底纹（空白 / 点阵 / 横线）")}
            aria-label={t("切换纸张底纹")}
            onClick={cyclePaper}
          >
            <Grid2x2 size={12} />
          </button>
          <button
            type="button"
            className="doc-answer-btn is-danger"
            title={t("删除此答题区")}
            aria-label={t("删除此答题区")}
            onClick={() => onDelete(area.id)}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}

      {/* Optional transparent inline typing inside the opened middle blank space */}
      {(isTyping || area.text.trim()) && (
        <textarea
          ref={textareaRef}
          className={`pdf-gap-textarea ${isGlobalDrawing || !isTyping ? "is-passthrough" : ""}`}
          readOnly={isReadOnly || isGlobalDrawing || !isTyping}
          value={area.text}
          placeholder={t("直接在空白处打字记录推导，或开启「涂鸦」直接手写…")}
          onPointerDown={(event) => event.stopPropagation()}
          onChange={(event) => onChange(area.id, { text: event.target.value })}
        />
      )}

      {/* Bottom seam handle: drag downward to push lower PDF down and open more space */}
      {!isReadOnly && !isGlobalDrawing && (
        <div
          className="pdf-gap-seam is-bottom"
          role="separator"
          aria-orientation="horizontal"
          title={t("向下拖动延展答题区")}
          onPointerDown={(event) => startDrag("bottom", event)}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <span />
        </div>
      )}
    </div>
  );
}
