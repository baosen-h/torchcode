"use client";

import { type ChangeEvent, type ClipboardEvent, type DragEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Grid2x2,
  GripHorizontal,
  ImagePlus,
  LoaderCircle,
  Minus,
  Plus,
  Trash2,
  Type,
  X,
  ZoomIn,
} from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import {
  ANSWER_AREA_FONT_SIZES,
  ANSWER_AREA_FONT_STACKS,
  ANSWER_AREA_TEXT_COLORS,
  type AnswerArea,
  type AnswerAreaFont,
  type AnswerAreaPaper,
  type ReaderTheme,
} from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { columnBounds, type SplicedGapBox } from "@/lib/pdf-splice";
import { Popover, PopoverContent, PopoverTrigger } from "./primitives";

const PAPER_CYCLE: AnswerAreaPaper[] = ["blank", "grid", "lined"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export type AnswerAreaResizeMeta = {
  upwardGrow?: number;
};

/**
 * Seamless in-page overlay for a spliced PDF answer gap.
 * Supports freehand drawing underneath, inline Markdown/text typing,
 * AND direct Ctrl+V / drag-drop / picker image pasting (e.g. Nsight Systems screenshots)
 * with click-to-zoom lightbox.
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
  const images = area.images ?? [];
  const [isTyping, setIsTyping] = useState(Boolean(area.text.trim()));
  const [isUploading, setIsUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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
      const nextHeight = Math.max(0.06, Math.min(2.0, drag.startHeight - dyNorm));
      const stepDelta = nextHeight - drag.lastHeight;
      drag.lastHeight = nextHeight;
      onChange(area.id, { height: nextHeight }, { upwardGrow: stepDelta });
      return;
    }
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

  async function uploadImageFile(file: File) {
    if (isReadOnly || isUploading) return;
    if (!IMAGE_TYPES.has(file.type)) {
      toast.error(t("支持 PNG、JPEG、WebP 或 GIF 图片。"));
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(t("单张图片不能超过 10 MB。"));
      return;
    }
    if (images.length >= 20) {
      toast.error(t("单个答题区最多附加 20 张图片。"));
      return;
    }
    setIsUploading(true);
    try {
      const result = await api<{ url: string }>("/images", { method: "POST", body: file });
      const nextImages = [...images, result.url];
      // Auto-expand gap height gently if too shallow to display pasted screenshot comfortably
      const minHeight = Math.max(area.height, 0.28);
      onChange(area.id, { images: nextImages, height: minHeight });
      toast.success(t("已贴入截图到答题区"));
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setIsUploading(false);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLElement>) {
    if (isReadOnly) return;
    const file = Array.from(event.clipboardData?.items ?? [])
      .find((item) => item.kind === "file" && item.type.startsWith("image/"))
      ?.getAsFile();
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    void uploadImageFile(file);
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    if (isReadOnly) return;
    setIsDragOver(false);
    const file = Array.from(event.dataTransfer?.files ?? []).find((f) => f.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    void uploadImageFile(file);
  }

  function handleChooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void uploadImageFile(file);
  }

  function removeImage(index: number) {
    if (isReadOnly) return;
    onChange(area.id, { images: images.filter((_, idx) => idx !== index) });
  }

  const isEmpty = !area.text.trim() && !images.length && !isTyping;
  const activeFont: AnswerAreaFont = area.font_family ?? "sans";
  const activeFontSize = Math.max(11, Math.min(28, area.font_size ?? 14));
  const activeColor = area.text_color || "auto";
  const customInk = activeColor !== "auto" ? activeColor : undefined;

  return (
    <>
      <div
        className={`pdf-spliced-gap theme-${readerTheme} ${isGlobalDrawing ? "is-drawing-passthrough" : ""} ${isDragOver ? "is-drag-over" : ""}`}
        tabIndex={isGlobalDrawing ? -1 : 0}
        onPaste={handlePaste}
        onDragOver={(event) => {
          if (isReadOnly || isGlobalDrawing) return;
          if (Array.from(event.dataTransfer?.items ?? []).some((i) => i.type.startsWith("image/"))) {
            event.preventDefault();
            setIsDragOver(true);
          }
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
        style={{
          left: `${gap.leftNorm * 100}%`,
          top: `${gap.topNorm * 100}%`,
          width: `${gap.widthNorm * 100}%`,
          height: `${gap.heightNorm * 100}%`,
        }}
      >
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
              <GripHorizontal size={13} />
              <span>{t("答题区")}</span>
            </span>
            <button
              type="button"
              className="doc-answer-btn"
              title={t("向上延展空白")}
              aria-label={t("向上延展空白")}
              onClick={extendUpward}
            >
              <ArrowUpToLine size={13} />
            </button>
            <button
              type="button"
              className="doc-answer-btn"
              title={t("向下延展空白")}
              aria-label={t("向下延展空白")}
              onClick={extendDownward}
            >
              <ArrowDownToLine size={13} />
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
              <Type size={13} />
            </button>
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="doc-answer-btn pdf-gap-typo-trigger"
                  title={t("文字字体、字号与颜色")}
                  aria-label={t("文字字体、字号与颜色")}
                >
                  <span className="pdf-gap-typo-aa">Aa</span>
                  <span
                    className="pdf-gap-typo-dot"
                    style={{
                      background:
                        activeColor === "auto"
                          ? readerTheme === "night" || readerTheme === "midnight"
                            ? "#ececf2"
                            : "#18181b"
                          : activeColor,
                    }}
                    aria-hidden="true"
                  />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="pdf-gap-typo-popover">
                <div className="pdf-gap-typo-section">
                  <span className="pdf-gap-typo-label">{t("字体")}</span>
                  <div className="pdf-gap-typo-seg" role="group" aria-label={t("答题区字体")}>
                    {(
                      [
                        { id: "sans", label: "无衬线" },
                        { id: "serif", label: "衬线" },
                        { id: "mono", label: "等宽" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={activeFont === opt.id ? "is-active" : ""}
                        style={{ fontFamily: ANSWER_AREA_FONT_STACKS[opt.id] }}
                        onClick={() => onChange(area.id, { font_family: opt.id })}
                      >
                        {t(opt.label)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="pdf-gap-typo-section">
                  <div className="pdf-gap-typo-row-head">
                    <span className="pdf-gap-typo-label">{t("字号")}</span>
                    <div className="pdf-gap-size-stepper">
                      <button
                        type="button"
                        aria-label={t("减小字号")}
                        disabled={activeFontSize <= 11}
                        onClick={() => onChange(area.id, { font_size: Math.max(11, activeFontSize - 1) })}
                      >
                        <Minus size={11} />
                      </button>
                      <span>{activeFontSize}px</span>
                      <button
                        type="button"
                        aria-label={t("增大字号")}
                        disabled={activeFontSize >= 28}
                        onClick={() => onChange(area.id, { font_size: Math.min(28, activeFontSize + 1) })}
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                  </div>
                  <div className="pdf-gap-size-pills" role="group" aria-label={t("快捷字号")}>
                    {ANSWER_AREA_FONT_SIZES.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        className={activeFontSize === sz ? "is-active" : ""}
                        onClick={() => onChange(area.id, { font_size: sz })}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="pdf-gap-typo-section">
                  <span className="pdf-gap-typo-label">{t("文字颜色")}</span>
                  <div className="pdf-gap-color-swatches" role="group" aria-label={t("答题区文字颜色")}>
                    {ANSWER_AREA_TEXT_COLORS.map((swatch) => (
                      <button
                        key={swatch.id}
                        type="button"
                        className={`pdf-gap-color-swatch ${activeColor === swatch.id ? "is-active" : ""}`}
                        style={{ background: swatch.preview }}
                        title={t(swatch.label)}
                        aria-label={t(swatch.label)}
                        aria-pressed={activeColor === swatch.id}
                        onClick={() => onChange(area.id, { text_color: swatch.id })}
                      />
                    ))}
                  </div>
                </div>
              </PopoverContent>
            </Popover>
            <button
              type="button"
              className="doc-answer-btn"
              title={t("贴图 / 插入截图（也支持直接 Ctrl+V）")}
              aria-label={t("插入图片")}
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {isUploading ? <LoaderCircle size={13} className="agent-spinner" /> : <ImagePlus size={13} />}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="visually-hidden"
              onChange={handleChooseFile}
            />
            <button
              type="button"
              className="doc-answer-btn"
              title={t("切换纸张底纹（空白 / 点阵 / 横线）")}
              aria-label={t("切换纸张底纹")}
              onClick={cyclePaper}
            >
              <Grid2x2 size={13} />
            </button>
            <button
              type="button"
              className="doc-answer-btn is-danger"
              title={t("删除此答题区")}
              aria-label={t("删除此答题区")}
              onClick={() => onDelete(area.id)}
            >
              <Trash2 size={13} />
            </button>
          </div>
        )}

        <div className={`pdf-gap-body ${isGlobalDrawing ? "is-passthrough" : ""}`}>
          {isEmpty && !isReadOnly && !isGlobalDrawing && (
            <button
              type="button"
              className="pdf-gap-empty-hint"
              onClick={enableTyping}
            >
              <ImagePlus size={15} aria-hidden="true" />
              <span>{t("点击输入解答文字，或直接 Ctrl+V 粘贴 Nsight / 实验截图（也可开启涂鸦手写）")}</span>
            </button>
          )}

          {(isTyping || area.text.trim()) && (
            <textarea
              ref={textareaRef}
              className={`pdf-gap-textarea ${isGlobalDrawing || !isTyping ? "is-passthrough" : ""}`}
              readOnly={isReadOnly || isGlobalDrawing || !isTyping}
              value={area.text}
              style={{
                fontFamily: ANSWER_AREA_FONT_STACKS[activeFont],
                fontSize: `${activeFontSize}px`,
                ...(customInk ? { color: customInk } : {}),
              }}
              placeholder={t("输入文字推导，或直接 Ctrl+V 粘贴截图…")}
              onPaste={handlePaste}
              onChange={(event) => onChange(area.id, { text: event.target.value })}
              onBlur={() => {
                if (!area.text.trim()) setIsTyping(false);
              }}
            />
          )}

          {images.length > 0 && (
            <div className="pdf-gap-images" onPointerDown={(event) => event.stopPropagation()}>
              {images.map((url, idx) => (
                <figure key={`${url}-${idx}`} className="pdf-gap-img-card">
                  <button
                    type="button"
                    className="pdf-gap-img-hit"
                    title={t("点击放大查看截图")}
                    onClick={() => setLightboxUrl(url)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={t("答题区截图 {0}", idx + 1)} loading="lazy" />
                    <span className="pdf-gap-img-zoom" aria-hidden="true"><ZoomIn size={13} /></span>
                  </button>
                  {!isReadOnly && (
                    <button
                      type="button"
                      className="pdf-gap-img-del"
                      aria-label={t("移除截图")}
                      onClick={() => removeImage(idx)}
                    >
                      <X size={12} />
                    </button>
                  )}
                </figure>
              ))}
            </div>
          )}
        </div>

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

      {lightboxUrl && typeof document !== "undefined" && createPortal(
        <div
          className="pdf-gap-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={t("查看答题区截图")}
          onClick={() => setLightboxUrl("")}
        >
          <button
            type="button"
            className="pdf-gap-lightbox-close"
            aria-label={t("关闭")}
            onClick={() => setLightboxUrl("")}
          >
            <X size={20} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightboxUrl} alt={t("放大截图")} onClick={(event) => event.stopPropagation()} />
        </div>,
        document.body,
      )}
    </>
  );
}
