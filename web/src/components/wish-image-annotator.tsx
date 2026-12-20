"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Download,
  Eraser,
  Highlighter,
  Pen,
  Redo2,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n";
import { Modal } from "./ui";

type MarkupTool = "pen" | "rect" | "highlighter" | "eraser";
type Point = { x: number; y: number };
type MarkupStroke = {
  tool: "pen" | "rect" | "highlighter";
  color: string;
  width: number;
  points: Point[];
};

const MARKUP_COLORS = [
  { hex: "#ef4444", label: "红色" },
  { hex: "#f97316", label: "暖橙" },
  { hex: "#facc15", label: "亮黄" },
  { hex: "#22c55e", label: "绿色" },
  { hex: "#3b82f6", label: "蓝色" },
];

const MARKUP_WIDTHS = [
  { value: 0.003, label: "细" },
  { value: 0.006, label: "中" },
  { value: 0.011, label: "粗" },
];

function drawStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  stroke: MarkupStroke,
  width: number,
  height: number,
) {
  if (!stroke.points.length) return;
  const scale = Math.max(width, height);
  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = Math.max(8, stroke.width * scale * 2.6);
  } else {
    ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(2, stroke.width * scale);
  }
  if (stroke.tool === "rect") {
    const start = stroke.points[0];
    const end = stroke.points[stroke.points.length - 1];
    ctx.strokeRect(
      start.x * width,
      start.y * height,
      (end.x - start.x) * width,
      (end.y - start.y) * height,
    );
  } else {
    ctx.beginPath();
    ctx.moveTo(stroke.points[0].x * width, stroke.points[0].y * height);
    for (let i = 1; i < stroke.points.length; i += 1) {
      ctx.lineTo(stroke.points[i].x * width, stroke.points[i].y * height);
    }
    if (stroke.points.length === 1) {
      ctx.lineTo(stroke.points[0].x * width + 0.5, stroke.points[0].y * height + 0.5);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function hitStroke(stroke: MarkupStroke, point: Point, threshold = 0.025): boolean {
  if (stroke.tool === "rect" && stroke.points.length >= 2) {
    const a = stroke.points[0];
    const b = stroke.points[stroke.points.length - 1];
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    const nearLeftRight =
      (Math.abs(point.x - minX) <= threshold || Math.abs(point.x - maxX) <= threshold) &&
      point.y >= minY - threshold &&
      point.y <= maxY + threshold;
    const nearTopBottom =
      (Math.abs(point.y - minY) <= threshold || Math.abs(point.y - maxY) <= threshold) &&
      point.x >= minX - threshold &&
      point.x <= maxX + threshold;
    return nearLeftRight || nearTopBottom;
  }
  return stroke.points.some(
    (p) => Math.hypot(p.x - point.x, p.y - point.y) <= threshold,
  );
}

export function WishImageAnnotatorModal({
  filename,
  src,
  canEdit,
  onClose,
  onSave,
}: {
  filename: string;
  src: string;
  canEdit: boolean;
  onClose: () => void;
  onSave: (blob: Blob) => Promise<boolean>;
}) {
  const { t } = useLanguage();
  const imgRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<MarkupTool>("pen");
  const [color, setColor] = useState("#ef4444");
  const [strokeWidth, setStrokeWidth] = useState(0.006);
  const [strokes, setStrokes] = useState<MarkupStroke[]>([]);
  const [redoStack, setRedoStack] = useState<MarkupStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<MarkupStroke | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const isDrawing = useRef(false);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const stroke of strokes) {
      drawStrokeOnContext(ctx, stroke, canvas.width, canvas.height);
    }
    if (activeStroke) {
      drawStrokeOnContext(ctx, activeStroke, canvas.width, canvas.height);
    }
  }, [strokes, activeStroke]);

  useEffect(() => {
    redraw();
  }, [redraw, imgSize]);

  useEffect(() => {
    function syncSize() {
      const img = imgRef.current;
      const canvas = canvasRef.current;
      if (!img || !canvas) return;
      const rect = img.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        setImgSize({ w: canvas.width, h: canvas.height });
      }
    }
    syncSize();
    window.addEventListener("resize", syncSize);
    return () => window.removeEventListener("resize", syncSize);
  }, []);

  function pointerPoint(event: React.PointerEvent<HTMLCanvasElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  }

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!canEdit || isSaving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const pt = pointerPoint(event);
    isDrawing.current = true;
    if (tool === "eraser") {
      setStrokes((current) => current.filter((item) => !hitStroke(item, pt)));
      return;
    }
    setActiveStroke({
      tool,
      color,
      width: strokeWidth,
      points: [pt],
    });
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawing.current || !canEdit) return;
    const pt = pointerPoint(event);
    if (tool === "eraser") {
      setStrokes((current) => current.filter((item) => !hitStroke(item, pt)));
      return;
    }
    setActiveStroke((current) => {
      if (!current) return null;
      if (current.tool === "rect") {
        return { ...current, points: [current.points[0], pt] };
      }
      return { ...current, points: [...current.points, pt] };
    });
  }

  function finishStroke() {
    if (!isDrawing.current) return;
    isDrawing.current = false;
    if (activeStroke && activeStroke.points.length > 0) {
      setStrokes((current) => [...current, activeStroke]);
      setRedoStack([]);
      setActiveStroke(null);
    }
  }

  function renderCompositeCanvas(): Promise<Blob | null> {
    return new Promise((resolve) => {
      const img = imgRef.current;
      if (!img || !img.naturalWidth || !img.naturalHeight) {
        resolve(null);
        return;
      }
      const offscreen = document.createElement("canvas");
      offscreen.width = img.naturalWidth;
      offscreen.height = img.naturalHeight;
      const ctx = offscreen.getContext("2d");
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0, offscreen.width, offscreen.height);
      for (const stroke of strokes) {
        drawStrokeOnContext(ctx, stroke, offscreen.width, offscreen.height);
      }
      offscreen.toBlob((blob) => resolve(blob), "image/png");
    });
  }

  async function saveMarkup() {
    if (!strokes.length || isSaving) return;
    setIsSaving(true);
    try {
      const blob = await renderCompositeCanvas();
      if (!blob) {
        toast.error(t("导出标注图片失败，请重试。"));
        return;
      }
      const ok = await onSave(blob);
      if (ok) {
        setStrokes([]);
        setRedoStack([]);
        toast.success(t("图片标注已保存"));
      }
    } finally {
      setIsSaving(false);
    }
  }

  async function downloadImage() {
    if (!strokes.length) {
      const a = document.createElement("a");
      a.href = src;
      a.download = filename;
      a.click();
      return;
    }
    const blob = await renderCompositeCanvas();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename.replace(/\.[^.]+$/, "") + "-marked.png";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <Modal title={filename} onClose={onClose} wide isBusy={isSaving}>
      <div className="wishlist-annotator">
        {canEdit && (
          <div className="wishlist-annotator-bar" role="toolbar" aria-label={t("图片标注工具")}>
            <div className="wishlist-annotator-group">
              <button
                type="button"
                className={`button button-small${tool === "pen" ? " is-active-tool" : ""}`}
                onClick={() => setTool("pen")}
                title={t("画笔")}
              >
                <Pen size={14} />
                {t("画笔")}
              </button>
              <button
                type="button"
                className={`button button-small${tool === "rect" ? " is-active-tool" : ""}`}
                onClick={() => setTool("rect")}
                title={t("框选")}
              >
                <Square size={14} />
                {t("框选")}
              </button>
              <button
                type="button"
                className={`button button-small${tool === "highlighter" ? " is-active-tool" : ""}`}
                onClick={() => setTool("highlighter")}
                title={t("荧光笔")}
              >
                <Highlighter size={14} />
                {t("荧光笔")}
              </button>
              <button
                type="button"
                className={`button button-small${tool === "eraser" ? " is-active-tool" : ""}`}
                onClick={() => setTool("eraser")}
                title={t("橡皮擦")}
              >
                <Eraser size={14} />
                {t("橡皮擦")}
              </button>
            </div>
            <div className="wishlist-annotator-group">
              {MARKUP_COLORS.map((item) => (
                <button
                  key={item.hex}
                  type="button"
                  className={`wishlist-color-swatch${color === item.hex ? " is-active" : ""}`}
                  style={{ background: item.hex }}
                  aria-label={t(item.label)}
                  title={t(item.label)}
                  onClick={() => {
                    setColor(item.hex);
                    if (tool === "eraser") setTool("pen");
                  }}
                />
              ))}
            </div>
            <div className="wishlist-annotator-group">
              {MARKUP_WIDTHS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className={`button button-small${strokeWidth === item.value ? " is-active-tool" : ""}`}
                  onClick={() => setStrokeWidth(item.value)}
                >
                  {t(item.label)}
                </button>
              ))}
            </div>
            <div className="wishlist-annotator-group wishlist-annotator-history">
              <button
                type="button"
                className="icon-button"
                aria-label={t("撤销")}
                title={t("撤销")}
                disabled={!strokes.length}
                onClick={() => {
                  const last = strokes[strokes.length - 1];
                  if (!last) return;
                  setStrokes((current) => current.slice(0, -1));
                  setRedoStack((current) => [...current, last]);
                }}
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={t("重做")}
                title={t("重做")}
                disabled={!redoStack.length}
                onClick={() => {
                  const next = redoStack[redoStack.length - 1];
                  if (!next) return;
                  setRedoStack((current) => current.slice(0, -1));
                  setStrokes((current) => [...current, next]);
                }}
              >
                <Redo2 size={14} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={t("清空标注")}
                title={t("清空标注")}
                disabled={!strokes.length}
                onClick={() => {
                  setStrokes([]);
                  setRedoStack([]);
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )}
        <div className="wishlist-annotator-stage">
          <div className="wishlist-annotator-frame">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={imgRef}
              className="wishlist-annotator-img"
              src={src}
              alt={filename}
              onLoad={() => {
                const img = imgRef.current;
                const canvas = canvasRef.current;
                if (!img || !canvas) return;
                const rect = img.getBoundingClientRect();
                const dpr = window.devicePixelRatio || 1;
                canvas.width = Math.round(rect.width * dpr);
                canvas.height = Math.round(rect.height * dpr);
                setImgSize({ w: canvas.width, h: canvas.height });
              }}
            />
            {canEdit && (
              <canvas
                ref={canvasRef}
                className={`wishlist-annotator-canvas tool-${tool}`}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
              />
            )}
          </div>
        </div>
        <div className="wishlist-annotator-footer">
          <button
            type="button"
            className="button button-small"
            onClick={() => void downloadImage()}
          >
            <Download size={14} />
            {t("下载")}
          </button>
          {canEdit && (
            <button
              type="button"
              className="button button-small button-primary"
              disabled={!strokes.length || isSaving}
              onClick={() => void saveMarkup()}
            >
              <Check size={14} />
              {t(isSaving ? "正在保存…" : "保存标注到附件")}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
