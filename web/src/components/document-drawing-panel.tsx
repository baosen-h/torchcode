"use client";

import { useEffect, useRef, useState } from "react";
import { Eraser, Highlighter, Pen, Redo2, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { buildSmoothSvgPath, type DrawingStroke, type DrawingTool } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import {
  buildCalligraphySvgPath,
  detectGeometricShape,
  refineHandwritingStroke,
  snapShapeFeedbackLabel,
  type SnapShapeKind,
} from "@/lib/smart-ink";

export const DRAWING_SIZES = [2, 4, 7, 11, 16] as const;

export const DRAWING_COLORS = [
  // Row 1: Monochrome
  "#111114", "#52525b", "#8b8b96", "#d4d4d8", "#ffffff",
  // Row 2: Soft pastels
  "#f48fb1", "#ffe082", "#81c784", "#81d4fa", "#ffccbc",
  // Row 3: Vibrant tones
  "#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7",
  // Row 4: Deep tones
  "#b91c1c", "#d97706", "#15803d", "#1d4ed8", "#7c2d12",
] as const;

export type DrawingBrushState = {
  tool: DrawingTool;
  color: string;
  size: number;
  smartInk: boolean;
};

export function DrawingToolPanel({
  brush,
  onChange,
  canUndo,
  canRedo,
  hasPageStrokes,
  refineHint,
  onUndo,
  onRedo,
  onClearPage,
  onClose,
}: {
  brush: DrawingBrushState;
  onChange: (next: DrawingBrushState) => void;
  canUndo: boolean;
  canRedo: boolean;
  hasPageStrokes: boolean;
  refineHint?: string;
  onUndo: () => void;
  onRedo: () => void;
  onClearPage: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();

  return (
    <aside className="drawing-panel" aria-label={t("批注画板")}>
      <div className="drawing-panel-head">
        <span>{t("涂鸦批注")}</span>
        <button type="button" className="icon-button" aria-label={t("关闭画板")} onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <div className="drawing-tools-row" role="radiogroup" aria-label={t("画笔工具")}>
        <button
          type="button"
          className={`drawing-tool-btn ${brush.tool === "pen" ? "is-active" : ""}`}
          title={t("画笔")}
          aria-label={t("画笔")}
          aria-pressed={brush.tool === "pen"}
          onClick={() => onChange({ ...brush, tool: "pen" })}
        >
          <Pen size={16} />
        </button>
        <button
          type="button"
          className={`drawing-tool-btn ${brush.tool === "highlighter" ? "is-active" : ""}`}
          title={t("荧光笔")}
          aria-label={t("荧光笔")}
          aria-pressed={brush.tool === "highlighter"}
          onClick={() => onChange({ ...brush, tool: "highlighter" })}
        >
          <Highlighter size={16} />
        </button>
        <button
          type="button"
          className={`drawing-tool-btn ${brush.tool === "eraser" ? "is-active" : ""}`}
          title={t("橡皮擦")}
          aria-label={t("橡皮擦")}
          aria-pressed={brush.tool === "eraser"}
          onClick={() => onChange({ ...brush, tool: "eraser" })}
        >
          <Eraser size={16} />
        </button>
      </div>

      {brush.tool === "pen" && (
        <div className="drawing-smart-card">
          <button
            type="button"
            className={`drawing-smart-toggle ${brush.smartInk ? "is-active" : ""}`}
            aria-pressed={brush.smartInk}
            onClick={() => onChange({ ...brush, smartInk: !brush.smartInk })}
          >
            <span className="drawing-smart-title">
              <Sparkles size={13} aria-hidden="true" />
              <span>{t("智能字迹美化")}</span>
            </span>
            <span className="drawing-smart-state">{brush.smartInk ? t("已开启") : t("已关闭")}</span>
          </button>
          <p className="drawing-smart-hint">
            {brush.smartInk
              ? t("笔锋平滑与基线平衡已启用；画完停顿 0.4s 可自动规整直线、圆形与矩形")
              : t("使用原始等宽折线，不做自动笔锋或图形规整")}
          </p>
          {refineHint && (
            <span className="drawing-refine-badge" role="status">
              <Sparkles size={11} aria-hidden="true" />
              <span>{t(refineHint)}</span>
            </span>
          )}
        </div>
      )}

      {brush.tool !== "eraser" && (
        <>
          <div className="drawing-section">
            <span className="drawing-section-label">{t("大小")}</span>
            <div className="drawing-size-row" role="radiogroup" aria-label={t("笔触粗细")}>
              {DRAWING_SIZES.map((size, idx) => (
                <button
                  key={size}
                  type="button"
                  className={`drawing-size-btn ${brush.size === size ? "is-active" : ""}`}
                  aria-label={t("粗细 {0}", idx + 1)}
                  aria-pressed={brush.size === size}
                  onClick={() => onChange({ ...brush, size })}
                >
                  <span
                    className="drawing-size-line"
                    style={{ height: `${Math.min(10, 1.5 + idx * 1.8)}px` }}
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="drawing-section">
            <span className="drawing-section-label">{t("彩色")}</span>
            <div className="drawing-color-grid" role="radiogroup" aria-label={t("画笔颜色")}>
              {DRAWING_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`drawing-color-swatch ${brush.color === color ? "is-active" : ""}`}
                  style={{ backgroundColor: color }}
                  aria-label={color}
                  aria-pressed={brush.color === color}
                  onClick={() => onChange({ ...brush, color })}
                />
              ))}
            </div>
          </div>
        </>
      )}

      {brush.tool === "eraser" && (
        <p className="drawing-eraser-hint">{t("点击或划过笔迹即可擦除")}</p>
      )}

      <div className="drawing-actions-row">
        <button type="button" className="button button-small" disabled={!canUndo} onClick={onUndo} title={t("撤销 (Ctrl+Z)")}>
          <Undo2 size={14} />{t("撤销")}
        </button>
        <button type="button" className="button button-small" disabled={!canRedo} onClick={onRedo} title={t("重做 (Ctrl+Y)")}>
          <Redo2 size={14} />{t("重做")}
        </button>
      </div>
      <button
        type="button"
        className="button button-small drawing-clear-btn"
        disabled={!hasPageStrokes}
        onClick={onClearPage}
      >
        <Trash2 size={14} />{t("清空本页涂鸦")}
      </button>
    </aside>
  );
}

function pointNearStroke(nx: number, ny: number, stroke: DrawingStroke, thresholdNorm: number): boolean {
  const threshSq = thresholdNorm * thresholdNorm;
  for (let i = 0; i < stroke.points.length; i++) {
    const dx = stroke.points[i][0] - nx;
    const dy = stroke.points[i][1] - ny;
    if (dx * dx + dy * dy <= threshSq) return true;
  }
  return false;
}

export function PageDrawingLayer({
  width,
  height,
  strokes,
  isDrawingActive,
  brush,
  onAddStroke,
  onEraseStroke,
  onStrokeRefined,
}: {
  width: number;
  height: number;
  strokes: DrawingStroke[];
  isDrawingActive: boolean;
  brush: DrawingBrushState;
  onAddStroke: (stroke: DrawingStroke) => void;
  onEraseStroke: (strokeId: string) => void;
  onStrokeRefined?: (label: string) => void;
}) {
  const [draftPoints, setDraftPoints] = useState<[number, number][]>([]);
  const [draftSnapped, setDraftSnapped] = useState(false);
  const draftPointsRef = useRef<[number, number][]>([]);
  const snappedShapeRef = useRef<SnapShapeKind | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const isPointerDown = useRef(false);
  const erasedInDrag = useRef(new Set<string>());

  function clearHoldTimer() {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  useEffect(() => clearHoldTimer, []);

  if (width <= 0 || height <= 0) return null;

  const scaleFactor = Math.max(0.45, width / 800);

  function toNormalized(event: React.PointerEvent<SVGSVGElement>): [number, number] {
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    return [nx, ny];
  }

  function tryEraseAt(nx: number, ny: number) {
    const hitRadius = Math.max(0.015, 16 / Math.max(width, 200));
    for (const stroke of strokes) {
      if (erasedInDrag.current.has(stroke.id)) continue;
      if (pointNearStroke(nx, ny, stroke, hitRadius)) {
        erasedInDrag.current.add(stroke.id);
        onEraseStroke(stroke.id);
      }
    }
  }

  function scheduleHoldToSnap() {
    clearHoldTimer();
    if (brush.tool !== "pen" || !brush.smartInk) return;
    holdTimerRef.current = window.setTimeout(() => {
      if (!isPointerDown.current) return;
      const raw = draftPointsRef.current;
      if (raw.length < 6) return;
      const pixelPts: [number, number][] = raw.map(([nx, ny]) => [nx * width, ny * height]);
      const snapped = detectGeometricShape(pixelPts);
      if (!snapped) return;
      const normSnapped: [number, number][] = snapped.points.map(([x, y]) => [
        Math.max(0, Math.min(1, x / width)),
        Math.max(0, Math.min(1, y / height)),
      ]);
      snappedShapeRef.current = snapped.kind;
      draftPointsRef.current = normSnapped;
      setDraftSnapped(true);
      setDraftPoints(normSnapped);
      onStrokeRefined?.(snapShapeFeedbackLabel(snapped.kind));
    }, 420);
  }

  function handlePointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (!isDrawingActive || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    isPointerDown.current = true;
    snappedShapeRef.current = null;
    setDraftSnapped(false);
    erasedInDrag.current.clear();
    clearHoldTimer();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toNormalized(event);
    if (brush.tool === "eraser") {
      tryEraseAt(point[0], point[1]);
      return;
    }
    draftPointsRef.current = [point];
    setDraftPoints([point]);
  }

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    if (!isDrawingActive || !isPointerDown.current) return;
    event.preventDefault();
    const point = toNormalized(event);
    if (brush.tool === "eraser") {
      tryEraseAt(point[0], point[1]);
      return;
    }
    const prev = draftPointsRef.current;
    const last = prev[prev.length - 1];
    if (last) {
      const dx = (point[0] - last[0]) * width;
      const dy = (point[1] - last[1]) * height;
      // Ignore tiny micro-tremor once already snapped unless user deliberately moves away
      const minSq = snappedShapeRef.current ? 49 : 3.5;
      if (dx * dx + dy * dy < minSq) return;
    }
    if (prev.length >= 3500) return;
    if (snappedShapeRef.current) {
      snappedShapeRef.current = null;
      setDraftSnapped(false);
    }
    const next = [...prev, point];
    draftPointsRef.current = next;
    setDraftPoints(next);
    scheduleHoldToSnap();
  }

  function finishStroke(event: React.PointerEvent<SVGSVGElement>) {
    if (!isPointerDown.current) return;
    isPointerDown.current = false;
    clearHoldTimer();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (brush.tool === "eraser") {
      erasedInDrag.current.clear();
      return;
    }
    const rawPoints = draftPointsRef.current;
    if (rawPoints.length > 0) {
      const isHighlighter = brush.tool === "highlighter";
      let finalPoints = rawPoints;
      let strokeStyle: "calligraphy" | "mono" | undefined = isHighlighter ? "mono" : undefined;

      if (!isHighlighter && brush.smartInk) {
        strokeStyle = "calligraphy";
        if (snappedShapeRef.current) {
          onStrokeRefined?.(snapShapeFeedbackLabel(snappedShapeRef.current));
        } else if (rawPoints.length >= 5) {
          const result = refineHandwritingStroke(rawPoints, width, height, { allowShapeSnap: false });
          finalPoints = result.points;
          if (result.refined) {
            onStrokeRefined?.(snapShapeFeedbackLabel(null));
          }
        }
      } else if (!isHighlighter) {
        strokeStyle = "mono";
      }

      const stroke: DrawingStroke = {
        id: `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        tool: isHighlighter ? "highlighter" : "pen",
        color: brush.color,
        size: isHighlighter ? brush.size * 2.8 : brush.size,
        opacity: isHighlighter ? 0.36 : 0.96,
        points: finalPoints,
        style: strokeStyle,
      };
      onAddStroke(stroke);
    }
    snappedShapeRef.current = null;
    draftPointsRef.current = [];
    setDraftSnapped(false);
    setDraftPoints([]);
  }

  const cursorClass = !isDrawingActive
    ? ""
    : brush.tool === "eraser"
      ? "is-eraser-cursor"
      : "is-draw-cursor";

  const isDraftCalligraphy = brush.tool === "pen" && brush.smartInk && draftPoints.length >= 2;

  return (
    <svg
      className={`page-drawing-overlay ${isDrawingActive ? "is-interactive" : ""} ${cursorClass}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
    >
      {strokes.map((stroke) => {
        if (stroke.tool === "pen" && stroke.style === "calligraphy" && stroke.points.length >= 2) {
          return (
            <path
              key={stroke.id}
              d={buildCalligraphySvgPath(stroke.points, width, height, stroke.size, scaleFactor, true)}
              fill={stroke.color}
              fillOpacity={stroke.opacity}
              stroke="none"
            />
          );
        }
        return (
          <path
            key={stroke.id}
            d={buildSmoothSvgPath(stroke.points, width, height)}
            fill="none"
            stroke={stroke.color}
            strokeWidth={stroke.size * scaleFactor}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={stroke.opacity}
            style={stroke.tool === "highlighter" ? { mixBlendMode: "multiply" } : undefined}
          />
        );
      })}
      {draftPoints.length > 0 && brush.tool !== "eraser" && (
        isDraftCalligraphy ? (
          <path
            d={buildCalligraphySvgPath(draftPoints, width, height, brush.size, scaleFactor, draftSnapped)}
            fill={brush.color}
            fillOpacity={0.96}
            stroke="none"
          />
        ) : (
          <path
            d={buildSmoothSvgPath(draftPoints, width, height)}
            fill="none"
            stroke={brush.color}
            strokeWidth={(brush.tool === "highlighter" ? brush.size * 2.8 : brush.size) * scaleFactor}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={brush.tool === "highlighter" ? 0.36 : 0.96}
            style={brush.tool === "highlighter" ? { mixBlendMode: "multiply" } : undefined}
          />
        )
      )}
    </svg>
  );
}
