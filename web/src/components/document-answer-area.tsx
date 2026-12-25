"use client";

import { type ChangeEvent, type ClipboardEvent, type DragEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Code2,
  Grid2x2,
  GripHorizontal,
  ImagePlus,
  LoaderCircle,
  Play,
  Trash2,
  Type,
  X,
  ZoomIn,
} from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import type { AnswerArea, AnswerAreaPaper, ReaderTheme } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { columnBounds, type SplicedGapBox } from "@/lib/pdf-splice";
import { formatProbeRecordInline, type LineProbePayload, type SubmissionResponse } from "./test-results";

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
  const isCodeBlock = area.kind === "code";
  const [isTyping, setIsTyping] = useState(Boolean(area.text.trim()));
  const [isUploading, setIsUploading] = useState(false);
  const [isRunningCode, setIsRunningCode] = useState(false);
  const [codeProbes, setCodeProbes] = useState<LineProbePayload | null>(null);
  const [codeStdout, setCodeStdout] = useState("");
  const [codeError, setCodeError] = useState("");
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

  function toggleCodeMode() {
    if (isReadOnly) return;
    if (isCodeBlock) {
      onChange(area.id, { kind: "note" });
      return;
    }
    const starter =
      (area.code || "").trim() ||
      "import torch\n\nx = torch.randn(2, 4)\ny = torch.softmax(x, dim=-1)\nprint(y.shape)\n";
    onChange(area.id, {
      kind: "code",
      code: starter,
      height: Math.max(area.height, 0.34),
    });
  }

  async function runSplicedCode() {
    const src = (area.code || "").trim();
    if (!src || isRunningCode) return;
    setIsRunningCode(true);
    setCodeError("");
    try {
      const res = await api<SubmissionResponse>("/worksheet/probe", {
        method: "POST",
        body: JSON.stringify({ code: src, language: "python" }),
      });
      setCodeProbes(res.line_probes ?? null);
      setCodeStdout(res.stdout || "");
      setCodeError(res.error || res.stderr || "");
    } catch (caught) {
      setCodeError(errorMessage(caught));
    } finally {
      setIsRunningCode(false);
    }
  }

  const isEmpty = !isCodeBlock && !area.text.trim() && !images.length && !isTyping;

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
              className={`doc-answer-btn ${isCodeBlock ? "is-active" : ""}`}
              title={t("切换为可运行 Python 代码块（带逐行张量探针）")}
              aria-label={t("切换为 Python 代码块")}
              onClick={toggleCodeMode}
            >
              <Code2 size={13} />
            </button>
            {isCodeBlock && (
              <button
                type="button"
                className="doc-answer-btn is-active"
                title={t("运行代码并显示逐行张量探针 (Ctrl+Enter)")}
                aria-label={t("运行代码块")}
                disabled={isRunningCode}
                onClick={() => void runSplicedCode()}
              >
                {isRunningCode ? <LoaderCircle size={13} className="agent-spinner" /> : <Play size={13} />}
              </button>
            )}
            <button
              type="button"
              className={`doc-answer-btn ${isTyping && !isCodeBlock ? "is-active" : ""}`}
              title={t("键盘文字输入")}
              aria-label={t("键盘文字输入")}
              onClick={() => {
                if (isCodeBlock) onChange(area.id, { kind: "note" });
                if (isTyping && !isCodeBlock) setIsTyping(false);
                else enableTyping();
              }}
            >
              <Type size={13} />
            </button>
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
          {isCodeBlock ? (
            <div className="pdf-spliced-code-block" onPointerDown={(e) => e.stopPropagation()}>
              <div className="pdf-spliced-code-editor-row">
                <textarea
                  className="pdf-spliced-code-input"
                  spellCheck={false}
                  readOnly={isReadOnly}
                  value={area.code || ""}
                  aria-label={t("PDF 页内 Python 代码块")}
                  onChange={(event) => onChange(area.id, { code: event.target.value })}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                      event.preventDefault();
                      void runSplicedCode();
                    }
                  }}
                />
                {codeProbes && Object.keys(codeProbes.lines).length > 0 && (
                  <div className="pdf-spliced-probe-gutter" aria-label={t("逐行张量探针输出")}>
                    {(area.code || "").split("\n").map((_, idx) => {
                      const rec = codeProbes.lines[String(idx + 1)];
                      const isErr = codeProbes.error_line === idx + 1;
                      return (
                        <div
                          key={idx}
                          className={`pdf-spliced-probe-line${rec?.has_nan || rec?.has_inf || isErr ? " is-alert" : ""}`}
                        >
                          {isErr
                            ? `!! ${codeProbes.error_msg || "Error"}`
                            : rec
                              ? formatProbeRecordInline(rec).trim()
                              : ""}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              {(codeStdout || codeError) && (
                <div className={`pdf-spliced-code-out${codeError ? " is-error" : ""}`}>
                  {codeStdout && <pre>{codeStdout}</pre>}
                  {codeError && <pre className="is-err-text">{codeError}</pre>}
                </div>
              )}
            </div>
          ) : (
            <>
              {isEmpty && !isReadOnly && !isGlobalDrawing && (
                <div className="pdf-gap-empty-actions">
                  <button
                    type="button"
                    className="pdf-gap-empty-hint"
                    onClick={enableTyping}
                  >
                    <ImagePlus size={15} aria-hidden="true" />
                    <span>{t("点击输入解答文字或 Ctrl+V 贴图")}</span>
                  </button>
                  <button
                    type="button"
                    className="pdf-gap-empty-hint is-code"
                    onClick={toggleCodeMode}
                  >
                    <Code2 size={15} aria-hidden="true" />
                    <span>{t("插入可运行 Python 代码块")}</span>
                  </button>
                </div>
              )}

              {(isTyping || area.text.trim()) && (
                <textarea
                  ref={textareaRef}
                  className={`pdf-gap-textarea ${isGlobalDrawing || !isTyping ? "is-passthrough" : ""}`}
                  readOnly={isReadOnly || isGlobalDrawing || !isTyping}
                  value={area.text}
                  placeholder={t("输入文字推导，或直接 Ctrl+V 粘贴截图…")}
                  onPaste={handlePaste}
                  onChange={(event) => onChange(area.id, { text: event.target.value })}
                  onBlur={() => {
                    if (!area.text.trim()) setIsTyping(false);
                  }}
                />
              )}
            </>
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
