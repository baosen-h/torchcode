"use client";

import "@/app/drawing-panel.css";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Eraser, Highlighter, MessageSquareMore, Palette, Pen, Redo2, RotateCcw, Sparkles, Trash2, Type, Undo2, X } from "lucide-react";
import { buildSmoothSvgPath, type DrawingStroke, type DrawingTool, type HandwritingFont } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import {
  readVisualPreferences,
  updateVisualPreference,
  VISUAL_EVENT,
  type SuggestToolbarStyleId,
} from "@/lib/visual-assets";
import {
  buildCalligraphySvgPath,
  computeStrokeBounds,
  createLiveStrokeStabilizer,
  detectGeometricShape,
  HANDWRITING_FONT_STACKS,
  measureGlyphPlacement,
  recognizeHandwritingStrokes,
  refineHandwritingStroke,
  snapShapeFeedbackLabel,
  type HandwritingLang,
  type SnapShapeKind,
  type TimedPt,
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

const SUGGEST_STYLE_ORDER: { id: SuggestToolbarStyleId; label: string }[] = [
  { id: "ember-pill", label: "火炬胶囊" },
  { id: "liquid-glass", label: "液态玻璃" },
  { id: "linear-command", label: "Linear" },
  { id: "editorial-paper", label: "暖纸书卷" },
  { id: "goodnotes-dock", label: "GoodNotes" },
  { id: "cyber-hud", label: "赛博终端" },
];

export type DrawingBrushState = {
  tool: DrawingTool;
  color: string;
  size: number;
  smartInk: boolean;
  autoText: boolean;
  showCandidateBar: boolean;
  handwritingLang: HandwritingLang;
  handwritingFont: HandwritingFont;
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
  const [suggestStyle, setSuggestStyle] = useState<SuggestToolbarStyleId>("ember-pill");

  useEffect(() => {
    const sync = () => setSuggestStyle(readVisualPreferences().suggestToolbar);
    const frame = window.requestAnimationFrame(sync);
    window.addEventListener(VISUAL_EVENT, sync);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener(VISUAL_EVENT, sync);
    };
  }, []);

  function cycleSuggestStyle() {
    const idx = SUGGEST_STYLE_ORDER.findIndex((item) => item.id === suggestStyle);
    const next = SUGGEST_STYLE_ORDER[(idx + 1) % SUGGEST_STYLE_ORDER.length];
    setSuggestStyle(next.id);
    updateVisualPreference({ suggestToolbar: next.id });
  }
  const activeSuggestLabel = SUGGEST_STYLE_ORDER.find((item) => item.id === suggestStyle)?.label ?? "火炬胶囊";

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

          <button
            type="button"
            className={`drawing-smart-toggle ${brush.autoText ? "is-active" : ""}`}
            aria-pressed={brush.autoText}
            onClick={() => onChange({ ...brush, autoText: !brush.autoText })}
          >
            <span className="drawing-smart-title">
              <Type size={13} aria-hidden="true" />
              <span>{t("手写自动纠字")}</span>
            </span>
            <span className="drawing-smart-state">{brush.autoText ? t("已开启") : t("已关闭")}</span>
          </button>

          {brush.autoText && (
            <div className="drawing-smart-options">
              <button
                type="button"
                className={`drawing-smart-toggle ${brush.showCandidateBar ? "is-active" : ""}`}
                aria-pressed={brush.showCandidateBar}
                data-toggle-candidate-bar="true"
                onClick={() => onChange({ ...brush, showCandidateBar: !brush.showCandidateBar })}
              >
                <span className="drawing-smart-title">
                  <MessageSquareMore size={13} aria-hidden="true" />
                  <span>{t("候选浮条")}</span>
                </span>
                <span className="drawing-smart-state">{brush.showCandidateBar ? t("已开启") : t("已关闭")}</span>
              </button>
              {brush.showCandidateBar && (
                <button
                  type="button"
                  className="drawing-smart-toggle is-active"
                  title={t("点击切换候选浮条外观，也可前往视觉资产库预览全部 6 款")}
                  onClick={cycleSuggestStyle}
                >
                  <span className="drawing-smart-title">
                    <Palette size={13} aria-hidden="true" />
                    <span>{t("浮条外观")}</span>
                  </span>
                  <span className="drawing-smart-state">{t(activeSuggestLabel)}</span>
                </button>
              )}
              <div className="drawing-smart-seg" role="group" aria-label={t("手写识别语言")}>
                <button
                  type="button"
                  className={brush.handwritingLang === "zh-Hans" ? "is-active" : ""}
                  onClick={() => onChange({ ...brush, handwritingLang: "zh-Hans" })}
                >
                  {t("中英")}
                </button>
                <button
                  type="button"
                  className={brush.handwritingLang === "en" ? "is-active" : ""}
                  onClick={() => onChange({ ...brush, handwritingLang: "en" })}
                >
                  EN
                </button>
              </div>
              <div className="drawing-smart-seg" role="group" aria-label={t("规整字体风格")}>
                {(
                  [
                    { id: "handwriting", label: "手写" },
                    { id: "serif", label: "衬线" },
                    { id: "sans", label: "无衬线" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={brush.handwritingFont === opt.id ? "is-active" : ""}
                    onClick={() => onChange({ ...brush, handwritingFont: opt.id })}
                  >
                    {t(opt.label)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="drawing-smart-hint">
            {brush.autoText
              ? t("1€ 稳笔 + 贝塞尔拟合 + 实时手写识别，写完停顿自动规整字形，点击候选可切换或还原笔迹")
              : brush.smartInk
                ? t("1€ 稳笔 + 贝塞尔笔锋已启用；画完停顿 0.4s 可自动规整直线、圆形与矩形")
                : t("使用原始等宽折线，不做自动笔锋或字形规整")}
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
  if (stroke.tool === "text" && stroke.points.length >= 2) {
    const [p0, p1] = [stroke.points[0], stroke.points[stroke.points.length - 1]];
    const minX = Math.min(p0[0], p1[0]) - thresholdNorm;
    const maxX = Math.max(p0[0], p1[0]) + thresholdNorm;
    const minY = Math.min(p0[1], p1[1]) - thresholdNorm;
    const maxY = Math.max(p0[1], p1[1]) + thresholdNorm;
    return nx >= minX && nx <= maxX && ny >= minY && ny <= maxY;
  }
  const threshSq = thresholdNorm * thresholdNorm;
  for (let i = 0; i < stroke.points.length; i++) {
    const dx = stroke.points[i][0] - nx;
    const dy = stroke.points[i][1] - ny;
    if (dx * dx + dy * dy <= threshSq) return true;
  }
  return false;
}

type PendingClusterItem = {
  stroke: DrawingStroke;
  timedPoints: TimedPt[];
};

type CandidatePopoverState = {
  textStrokeId: string;
  activeText: string;
  candidates: string[];
  originalStrokes: DrawingStroke[];
  bounds: [[number, number], [number, number]];
  color: string;
  size: number;
  font: HandwritingFont;
};

const CommittedStrokesLayer = memo(function CommittedStrokesLayer({
  strokes,
  width,
  height,
  scaleFactor,
  highlighterBlendMode = "multiply",
}: {
  strokes: DrawingStroke[];
  width: number;
  height: number;
  scaleFactor: number;
  highlighterBlendMode?: "multiply" | "normal";
}) {
  const rendered = useMemo(
    () =>
      strokes.map((stroke) => {
        if (stroke.tool === "text" && stroke.text) {
          const { cx, cy, fontSize } = measureGlyphPlacement(
            stroke.points,
            stroke.text,
            width,
            height,
            stroke.size,
            scaleFactor,
          );
          return (
            <text
              key={stroke.id}
              x={cx}
              y={cy}
              fill={stroke.color}
              fillOpacity={stroke.opacity}
              fontSize={fontSize}
              fontFamily={HANDWRITING_FONT_STACKS[stroke.font ?? "handwriting"]}
              fontWeight={500}
              textAnchor="middle"
              dominantBaseline="central"
              data-hwr-glyph={stroke.text}
              style={{ userSelect: "none" }}
            >
              {stroke.text}
            </text>
          );
        }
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
            style={stroke.tool === "highlighter" && highlighterBlendMode === "multiply" ? { mixBlendMode: "multiply" } : undefined}
          />
        );
      }),
    [strokes, width, height, scaleFactor, highlighterBlendMode],
  );
  return <>{rendered}</>;
});

export function PageDrawingLayer({
  width,
  height,
  marginLeft = 0,
  marginRight = 0,
  highlighterBlendMode = "multiply",
  strokes,
  isDrawingActive,
  brush,
  onAddStroke,
  onEraseStroke,
  onReplaceStrokes,
  onStrokeRefined,
}: {
  width: number;
  height: number;
  marginLeft?: number;
  marginRight?: number;
  highlighterBlendMode?: "multiply" | "normal";
  strokes: DrawingStroke[];
  isDrawingActive: boolean;
  brush: DrawingBrushState;
  onAddStroke: (stroke: DrawingStroke) => void;
  onEraseStroke: (strokeId: string) => void;
  onReplaceStrokes?: (removeIds: string[], replacements: DrawingStroke[]) => void;
  onStrokeRefined?: (label: string) => void;
}) {
  const { t } = useLanguage();
  const [draftPoints, setDraftPoints] = useState<[number, number][]>([]);
  const [draftSnapped, setDraftSnapped] = useState(false);
  const [candidateBar, setCandidateBar] = useState<CandidatePopoverState | null>(null);
  const draftPointsRef = useRef<[number, number][]>([]);
  const draftTimedRef = useRef<TimedPt[]>([]);
  const stabilizerRef = useRef<ReturnType<typeof createLiveStrokeStabilizer> | null>(null);
  const snappedShapeRef = useRef<SnapShapeKind | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const hwrTimerRef = useRef<number | null>(null);
  const clusterRef = useRef<PendingClusterItem[]>([]);
  const isPointerDown = useRef(false);
  const erasedInDrag = useRef(new Set<string>());

  function clearHoldTimer() {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function clearHwrTimer() {
    if (hwrTimerRef.current !== null) {
      window.clearTimeout(hwrTimerRef.current);
      hwrTimerRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      clearHoldTimer();
      clearHwrTimer();
    };
  }, []);

  if (width <= 0 || height <= 0) return null;

  const scaleFactor = Math.max(0.45, width / 800);
  const safeMarginLeft = Math.max(0, Math.min(width, marginLeft));
  const safeMarginRight = Math.max(0, Math.min(width, marginRight));
  const totalWidth = width + safeMarginLeft + safeMarginRight;
  const minNx = Math.max(-1, -safeMarginLeft / width);
  const maxNx = Math.min(2, 1 + safeMarginRight / width);

  function toNormalized(event: React.PointerEvent<SVGSVGElement>): [number, number] {
    const rect = event.currentTarget.getBoundingClientRect();
    const svgX = ((event.clientX - rect.left) / Math.max(1, rect.width)) * totalWidth - safeMarginLeft;
    const nx = Math.max(minNx, Math.min(maxNx, svgX / width));
    const ny = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(1, rect.height)));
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
        Math.max(minNx, Math.min(maxNx, x / width)),
        Math.max(0, Math.min(1, y / height)),
      ]);
      snappedShapeRef.current = snapped.kind;
      draftPointsRef.current = normSnapped;
      setDraftSnapped(true);
      setDraftPoints(normSnapped);
      onStrokeRefined?.(snapShapeFeedbackLabel(snapped.kind));
    }, 420);
  }

  function scheduleHandwritingRecognition(item: PendingClusterItem) {
    clearHwrTimer();
    if (!brush.autoText || !onReplaceStrokes) return;

    // Group adjacent strokes drawn quickly together (supports multi-stroke letters like H, t, F, 中)
    const prevCluster = clusterRef.current;
    let shouldGroup = false;
    if (prevCluster.length > 0 && prevCluster.length < 16) {
      const prevBounds = computeStrokeBounds(prevCluster.map((c) => c.stroke));
      const currBounds = computeStrokeBounds([item.stroke]);
      if (prevBounds && currBounds) {
        const padX = Math.max(0.08, (prevBounds[1][0] - prevBounds[0][0]) * 0.9);
        const padY = Math.max(0.06, (prevBounds[1][1] - prevBounds[0][1]) * 0.9);
        const nearX = currBounds[0][0] <= prevBounds[1][0] + padX && currBounds[1][0] >= prevBounds[0][0] - padX;
        const nearY = currBounds[0][1] <= prevBounds[1][1] + padY && currBounds[1][1] >= prevBounds[0][1] - padY;
        shouldGroup = nearX && nearY;
      }
    }
    clusterRef.current = shouldGroup ? [...prevCluster, item] : [item];
    const snapshot = clusterRef.current.slice();
    const lang = brush.handwritingLang;
    const font = brush.handwritingFont;
    const color = brush.color;
    const size = brush.size;

    hwrTimerRef.current = window.setTimeout(() => {
      if (isPointerDown.current) return;
      clusterRef.current = [];
      const bounds = computeStrokeBounds(snapshot.map((c) => c.stroke));
      if (!bounds) return;
      const boxW = (bounds[1][0] - bounds[0][0]) * width;
      const boxH = (bounds[1][1] - bounds[0][1]) * height;
      // Skip tiny dots or giant page-wide underlines
      if (Math.max(boxW, boxH) < 16 || (boxW > width * 0.72 && boxH < 28)) return;

      void recognizeHandwritingStrokes({
        width,
        height,
        language: lang,
        strokes: snapshot.map((c) => c.timedPoints),
      }).then((candidates) => {
        if (!candidates.length || isPointerDown.current) return;
        const preferred = candidates.find((c) => /[\p{L}\p{N}]/u.test(c)) ?? candidates[0];
        const ordered = [preferred, ...candidates.filter((c) => c !== preferred)].slice(0, 5);
        const textStrokeId = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const textStroke: DrawingStroke = {
          id: textStrokeId,
          tool: "text",
          color,
          size,
          opacity: 0.98,
          points: [bounds[0], bounds[1]],
          text: ordered[0],
          font,
        };
        onReplaceStrokes(
          snapshot.map((c) => c.stroke.id),
          [textStroke],
        );
        setCandidateBar({
          textStrokeId,
          activeText: ordered[0],
          candidates: ordered,
          originalStrokes: snapshot.map((c) => c.stroke),
          bounds,
          color,
          size,
          font,
        });
        onStrokeRefined?.(`已纠字为「${ordered[0]}」`);
      });
    }, 620);
  }

  function handleSelectCandidate(choice: string) {
    if (!candidateBar || !onReplaceStrokes) return;
    const updated: DrawingStroke = {
      id: candidateBar.textStrokeId,
      tool: "text",
      color: candidateBar.color,
      size: candidateBar.size,
      opacity: 0.98,
      points: [candidateBar.bounds[0], candidateBar.bounds[1]],
      text: choice,
      font: candidateBar.font,
    };
    onReplaceStrokes([candidateBar.textStrokeId], [updated]);
    setCandidateBar({ ...candidateBar, activeText: choice });
    onStrokeRefined?.(`已切换为「${choice}」`);
  }

  function handleRestoreRawInk() {
    if (!candidateBar || !onReplaceStrokes) return;
    onReplaceStrokes([candidateBar.textStrokeId], candidateBar.originalStrokes);
    setCandidateBar(null);
    onStrokeRefined?.("已还原手写笔迹");
  }

  function handlePointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (!isDrawingActive || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    isPointerDown.current = true;
    snappedShapeRef.current = null;
    setDraftSnapped(false);
    setCandidateBar(null);
    erasedInDrag.current.clear();
    clearHoldTimer();
    clearHwrTimer();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toNormalized(event);
    if (brush.tool === "eraser") {
      tryEraseAt(point[0], point[1]);
      return;
    }
    if (brush.tool === "pen" && brush.smartInk) {
      if (!stabilizerRef.current) stabilizerRef.current = createLiveStrokeStabilizer();
      stabilizerRef.current.reset();
      const filteredPx = stabilizerRef.current.filter(point[0] * width, point[1] * height, event.timeStamp);
      const startNorm: [number, number] = [
        Math.max(minNx, Math.min(maxNx, filteredPx[0] / width)),
        Math.max(0, Math.min(1, filteredPx[1] / height)),
      ];
      draftPointsRef.current = [startNorm];
      draftTimedRef.current = [[startNorm[0], startNorm[1], event.timeStamp]];
      setDraftPoints([startNorm]);
    } else {
      draftPointsRef.current = [point];
      draftTimedRef.current = [[point[0], point[1], event.timeStamp]];
      setDraftPoints([point]);
    }
  }

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    if (!isDrawingActive || !isPointerDown.current) return;
    event.preventDefault();
    const rawPoint = toNormalized(event);
    if (brush.tool === "eraser") {
      tryEraseAt(rawPoint[0], rawPoint[1]);
      return;
    }
    let point = rawPoint;
    if (brush.tool === "pen" && brush.smartInk && stabilizerRef.current) {
      const filteredPx = stabilizerRef.current.filter(rawPoint[0] * width, rawPoint[1] * height, event.timeStamp);
      point = [
        Math.max(minNx, Math.min(maxNx, filteredPx[0] / width)),
        Math.max(0, Math.min(1, filteredPx[1] / height)),
      ];
    }
    const prev = draftPointsRef.current;
    const last = prev[prev.length - 1];
    if (last) {
      const dx = (point[0] - last[0]) * width;
      const dy = (point[1] - last[1]) * height;
      const minSq = snappedShapeRef.current ? 49 : 3.2;
      if (dx * dx + dy * dy < minSq) return;
    }
    if (prev.length >= 3500) return;
    if (snappedShapeRef.current) {
      snappedShapeRef.current = null;
      setDraftSnapped(false);
    }
    const next = [...prev, point];
    draftPointsRef.current = next;
    draftTimedRef.current = [...draftTimedRef.current, [rawPoint[0], rawPoint[1], event.timeStamp]];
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
    const timedPoints = draftTimedRef.current;
    const wasSnappedShape = snappedShapeRef.current;
    if (rawPoints.length > 0) {
      const isHighlighter = brush.tool === "highlighter";
      let finalPoints = rawPoints;
      let strokeStyle: "calligraphy" | "mono" | undefined = isHighlighter ? "mono" : undefined;

      if (!isHighlighter && brush.smartInk) {
        strokeStyle = "calligraphy";
        if (wasSnappedShape) {
          onStrokeRefined?.(snapShapeFeedbackLabel(wasSnappedShape));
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

      // Trigger real handwriting recognition auto-correct for non-snapped pen strokes
      if (!isHighlighter && !wasSnappedShape && brush.autoText && timedPoints.length >= 4) {
        scheduleHandwritingRecognition({ stroke, timedPoints });
      }
    }
    snappedShapeRef.current = null;
    draftPointsRef.current = [];
    draftTimedRef.current = [];
    setDraftSnapped(false);
    setDraftPoints([]);
  }

  const cursorClass = !isDrawingActive
    ? ""
    : brush.tool === "eraser"
      ? "is-eraser-cursor"
      : "is-draw-cursor";

  const isDraftCalligraphy = brush.tool === "pen" && brush.smartInk && draftPoints.length >= 2;

  const hasSideMargins = safeMarginLeft > 12 || safeMarginRight > 12;

  return (
    <>
      <svg
        className={`page-drawing-overlay ${isDrawingActive ? "is-interactive" : ""} ${cursorClass}`}
        data-margin-left={Math.round(safeMarginLeft)}
        data-margin-right={Math.round(safeMarginRight)}
        style={
          hasSideMargins
            ? {
                left: -safeMarginLeft,
                width: totalWidth,
                height,
              }
            : undefined
        }
        viewBox={`${-safeMarginLeft} 0 ${totalWidth} ${height}`}
        preserveAspectRatio="none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
      >
        {isDrawingActive && hasSideMargins && (
          <g className="pdf-margin-guides" pointerEvents="none" aria-hidden="true">
            {safeMarginLeft > 12 && (
              <>
                <rect
                  x={-safeMarginLeft}
                  y={0}
                  width={safeMarginLeft}
                  height={height}
                  className="pdf-margin-zone"
                />
                <line
                  x1={0}
                  y1={0}
                  x2={0}
                  y2={height}
                  className="pdf-margin-divider"
                />
              </>
            )}
            {safeMarginRight > 12 && (
              <>
                <rect
                  x={width}
                  y={0}
                  width={safeMarginRight}
                  height={height}
                  className="pdf-margin-zone"
                />
                <line
                  x1={width}
                  y1={0}
                  x2={width}
                  y2={height}
                  className="pdf-margin-divider"
                />
              </>
            )}
          </g>
        )}
        <CommittedStrokesLayer
          strokes={strokes}
          width={width}
          height={height}
          scaleFactor={scaleFactor}
          highlighterBlendMode={highlighterBlendMode}
        />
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
              style={brush.tool === "highlighter" && highlighterBlendMode === "multiply" ? { mixBlendMode: "multiply" } : undefined}
            />
          )
        )}
      </svg>

      {candidateBar && isDrawingActive && brush.showCandidateBar && (
        <div
          className="hwr-candidate-bar"
          role="toolbar"
          aria-label={t("手写纠字候选")}
          style={{
            left: `${Math.max(
              -safeMarginLeft + 12,
              Math.min(width + safeMarginRight - 140, ((candidateBar.bounds[0][0] + candidateBar.bounds[1][0]) / 2) * width),
            )}px`,
            top: `${Math.max(2, candidateBar.bounds[0][1] * 100)}%`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Sparkles size={12} className="hwr-candidate-icon" aria-hidden="true" />
          {candidateBar.candidates.map((cand) => (
            <button
              key={cand}
              type="button"
              className={`hwr-candidate-btn ${candidateBar.activeText === cand ? "is-active" : ""}`}
              onClick={() => handleSelectCandidate(cand)}
            >
              {cand}
            </button>
          ))}
          <span className="hwr-candidate-sep" aria-hidden="true" />
          <button
            type="button"
            className="hwr-candidate-restore"
            title={t("还原手写笔迹")}
            onClick={handleRestoreRawInk}
          >
            <RotateCcw size={11} aria-hidden="true" />
            <span>{t("还原")}</span>
          </button>
          <button
            type="button"
            className="hwr-candidate-close"
            aria-label={t("关闭")}
            onClick={() => setCandidateBar(null)}
          >
            <X size={11} />
          </button>
        </div>
      )}
    </>
  );
}
