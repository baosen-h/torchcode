"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  Grid2x2,
  GripHorizontal,
  Pen,
  Trash2,
  Type,
} from "lucide-react";
import type { AnswerArea, AnswerAreaPaper, DrawingStroke, ReaderTheme } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { PageDrawingLayer, type DrawingBrushState } from "./document-drawing-panel";

function remapStrokesVertically(
  strokes: DrawingStroke[],
  oldY: number,
  oldH: number,
  newY: number,
  newH: number,
): DrawingStroke[] {
  if (!strokes.length || oldH <= 0 || newH <= 0) return strokes;
  return strokes.map((s) => ({
    ...s,
    points: s.points.map(([nx, ny]) => {
      const pageY = oldY + ny * oldH;
      const mappedY = Math.max(0, Math.min(1, (pageY - newY) / newH));
      return [nx, mappedY] as [number, number];
    }),
  }));
}

const PAPER_CYCLE: AnswerAreaPaper[] = ["grid", "lined", "blank"];

export function AnswerAreaOverlay({
  area,
  pageWidth,
  pageHeight,
  readerTheme,
  brush,
  isReadOnly,
  isGlobalDrawing,
  onChange,
  onDelete,
}: {
  area: AnswerArea;
  pageWidth: number;
  pageHeight: number;
  readerTheme: ReaderTheme;
  brush: DrawingBrushState;
  isReadOnly: boolean;
  isGlobalDrawing: boolean;
  onChange: (id: string, patch: Partial<AnswerArea>) => void;
  onDelete: (id: string) => void;
}) {
  const { t } = useLanguage();
  const [inputMode, setInputMode] = useState<"type" | "draw">(isGlobalDrawing ? "draw" : "type");
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodySize, setBodySize] = useState({ width: 0, height: 0 });
  const dragRef = useRef<{
    kind: "move" | "top" | "bottom";
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    startStrokes: DrawingStroke[];
  } | null>(null);

  const effectiveMode = isGlobalDrawing ? "draw" : inputMode;
  const activeBrush: DrawingBrushState = isGlobalDrawing
    ? brush
    : {
        tool: brush.tool === "eraser" ? "eraser" : brush.tool,
        color:
          (readerTheme === "night" || readerTheme === "midnight") && brush.color === "#111114"
            ? "#f4f4f6"
            : brush.color,
        size: brush.size,
      };

  useEffect(() => {
    const el = bodyRef.current;
    if (!el || area.collapsed) return;
    const measure = () => {
      setBodySize((prev) =>
        prev.width === el.clientWidth && prev.height === el.clientHeight
          ? prev
          : { width: el.clientWidth, height: el.clientHeight },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [area.collapsed, area.width, area.height, pageWidth, pageHeight]);

  function startDrag(kind: "move" | "top" | "bottom", event: React.PointerEvent<HTMLElement>) {
    if (isReadOnly || pageWidth <= 0 || pageHeight <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: area.x,
      startY: area.y,
      startW: area.width,
      startH: area.height,
      startStrokes: area.strokes,
    };
  }

  function onDragMove(event: React.PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || pageWidth <= 0 || pageHeight <= 0) return;
    event.preventDefault();
    const dx = (event.clientX - drag.startClientX) / pageWidth;
    const dy = (event.clientY - drag.startClientY) / pageHeight;

    if (drag.kind === "move") {
      const nextX = Math.max(0, Math.min(1 - drag.startW, drag.startX + dx));
      const nextY = Math.max(0, Math.min(1 - drag.startH, drag.startY + dy));
      onChange(area.id, { x: nextX, y: nextY });
      return;
    }
    if (drag.kind === "top") {
      const bottom = drag.startY + drag.startH;
      const nextY = Math.max(0, Math.min(bottom - 0.08, drag.startY + dy));
      const nextH = Math.max(0.08, bottom - nextY);
      onChange(area.id, {
        y: nextY,
        height: nextH,
        strokes: remapStrokesVertically(drag.startStrokes, drag.startY, drag.startH, nextY, nextH),
      });
      return;
    }
    // bottom edge drag
    const nextH = Math.max(0.08, Math.min(1 - drag.startY, drag.startH + dy));
    onChange(area.id, {
      height: nextH,
      strokes: remapStrokesVertically(drag.startStrokes, drag.startY, drag.startH, drag.startY, nextH),
    });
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
    const step = 0.07;
    const nextY = Math.max(0, area.y - step);
    const delta = area.y - nextY;
    if (delta <= 0.001) return;
    const nextH = Math.min(1 - nextY, area.height + delta);
    onChange(area.id, {
      y: nextY,
      height: nextH,
      strokes: remapStrokesVertically(area.strokes, area.y, area.height, nextY, nextH),
    });
  }

  function extendDownward() {
    if (isReadOnly) return;
    const step = 0.07;
    const nextH = Math.min(1 - area.y, area.height + step);
    if (nextH <= area.height + 0.001) return;
    onChange(area.id, {
      height: nextH,
      strokes: remapStrokesVertically(area.strokes, area.y, area.height, area.y, nextH),
    });
  }

  function setColumnPreset(preset: "full" | "left" | "right") {
    if (isReadOnly) return;
    if (preset === "full") onChange(area.id, { x: 0.04, width: 0.92 });
    else if (preset === "left") onChange(area.id, { x: 0.03, width: 0.45 });
    else onChange(area.id, { x: 0.52, width: 0.45 });
  }

  function cyclePaper() {
    if (isReadOnly) return;
    const next = PAPER_CYCLE[(PAPER_CYCLE.indexOf(area.paper) + 1) % PAPER_CYCLE.length];
    onChange(area.id, { paper: next });
  }

  return (
    <div
      className={`doc-answer-area paper-${area.paper} theme-${readerTheme} ${area.collapsed ? "is-collapsed" : ""}`}
      style={{
        left: `${area.x * 100}%`,
        top: `${area.y * 100}%`,
        width: `${area.width * 100}%`,
        height: area.collapsed ? "auto" : `${area.height * 100}%`,
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {/* Top upward-extend resize handle */}
      {!area.collapsed && !isReadOnly && (
        <div
          className="doc-answer-resize-handle is-top"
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

      {/* Compact Answer Area Control Bar */}
      <div className="doc-answer-head">
        <div
          className="doc-answer-drag"
          title={t("拖动移动答题区位置")}
          onPointerDown={(event) => startDrag("move", event)}
          onPointerMove={onDragMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <GripHorizontal size={13} />
          <span>{t("答题区")}</span>
        </div>

        <div className="doc-answer-controls">
          {!isReadOnly && !area.collapsed && (
            <>
              <button
                type="button"
                className={`doc-answer-btn ${effectiveMode === "type" ? "is-active" : ""}`}
                title={t("键盘文字输入")}
                aria-label={t("键盘文字输入")}
                onClick={() => setInputMode("type")}
              >
                <Type size={12} />
              </button>
              <button
                type="button"
                className={`doc-answer-btn ${effectiveMode === "draw" ? "is-active" : ""}`}
                title={t("手写画图")}
                aria-label={t("手写画图")}
                onClick={() => setInputMode("draw")}
              >
                <Pen size={12} />
              </button>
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
                  className={`doc-answer-col-btn ${area.width >= 0.7 ? "is-active" : ""}`}
                  title={t("全宽答题区")}
                  onClick={() => setColumnPreset("full")}
                >
                  {t("全")}
                </button>
                <button
                  type="button"
                  className={`doc-answer-col-btn ${area.width < 0.7 && area.x < 0.3 ? "is-active" : ""}`}
                  title={t("左栏答题区")}
                  onClick={() => setColumnPreset("left")}
                >
                  {t("左")}
                </button>
                <button
                  type="button"
                  className={`doc-answer-col-btn ${area.width < 0.7 && area.x >= 0.3 ? "is-active" : ""}`}
                  title={t("右栏答题区")}
                  onClick={() => setColumnPreset("right")}
                >
                  {t("右")}
                </button>
              </span>
              <button
                type="button"
                className="doc-answer-btn"
                title={t("切换纸张底纹（点阵 / 横线 / 空白）")}
                aria-label={t("切换纸张底纹")}
                onClick={cyclePaper}
              >
                <Grid2x2 size={12} />
              </button>
            </>
          )}
          <button
            type="button"
            className="doc-answer-btn"
            title={t(area.collapsed ? "展开答题区" : "收起查看原文")}
            aria-label={t(area.collapsed ? "展开答题区" : "收起查看原文")}
            onClick={() => onChange(area.id, { collapsed: !area.collapsed })}
          >
            {area.collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>
          {!isReadOnly && (
            <button
              type="button"
              className="doc-answer-btn is-danger"
              title={t("删除此答题区")}
              aria-label={t("删除此答题区")}
              onClick={() => onDelete(area.id)}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Expandable Blank Writing Canvas (Both Typed Text + Freehand Strokes) */}
      {!area.collapsed && (
        <div className="doc-answer-body" ref={bodyRef}>
          <textarea
            className={`doc-answer-textarea ${effectiveMode === "draw" ? "is-behind-draw" : ""}`}
            readOnly={isReadOnly || effectiveMode === "draw"}
            value={area.text}
            placeholder={t("在此书写推导、作答或思考步骤（可随时切手写画图，上下拖动边缘自由延展）…")}
            onChange={(event) => onChange(area.id, { text: event.target.value })}
          />
          <PageDrawingLayer
            width={bodySize.width}
            height={bodySize.height}
            strokes={area.strokes}
            isDrawingActive={!isReadOnly && effectiveMode === "draw"}
            brush={activeBrush}
            onAddStroke={(stroke) => onChange(area.id, { strokes: [...area.strokes, stroke] })}
            onEraseStroke={(strokeId) =>
              onChange(area.id, { strokes: area.strokes.filter((s) => s.id !== strokeId) })
            }
          />
        </div>
      )}

      {/* Bottom downward-extend resize handle */}
      {!area.collapsed && !isReadOnly && (
        <div
          className="doc-answer-resize-handle is-bottom"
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
