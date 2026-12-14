"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlignLeft,
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  FolderKanban,
  Maximize,
  Minimize,
  Minus,
  Moon,
  PanelLeft,
  PenTool,
  Plus,
  RotateCw,
  ScanLine,
  Sparkles,
  Sun,
} from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import {
  cacheReadingPosition,
  documentCollection,
  documentContentUrl,
  documentTitle,
  loadDocumentPreview,
  restoreReadingPosition,
  type DocumentAnnotations,
  type DocumentPreview,
  type DocumentProblemSource,
  type DocumentProjectSource,
  type DrawingStroke,
  type ReadingPosition,
  type StoredDocument,
} from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { DrawingToolPanel, PageDrawingLayer, type DrawingBrushState } from "./document-drawing-panel";
import { MarkdownContent } from "./markdown-content";
import type { PdfReaderHandle } from "./pdf-reader";
import { ErrorNotice } from "./ui";

type Heading = { id: string; label: string; level: number };
type ExtractedText = { text: string; truncated: boolean };
const PdfReader = dynamic(() => import("./pdf-reader").then((module) => module.PdfReader), { ssr: false });

export function DocumentReader({
  document: item,
  isReadOnly,
  onBackToShelf,
  onProgress,
  onCreateProblems,
  onCreateProject,
  previews,
}: {
  document: StoredDocument;
  isReadOnly: boolean;
  onBackToShelf: () => void;
  onProgress: (id: string, page: number, zoom: number, scrollTop: number) => void;
  onCreateProblems?: (source: DocumentProblemSource) => void;
  onCreateProject?: (source: DocumentProjectSource) => void;
  previews: Map<string, DocumentPreview>;
}) {
  const { t, locale } = useLanguage();
  const root = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const hasRestoredScroll = useRef(false);
  const selectionText = useRef("");
  const [preview, setPreview] = useState(() => previews.get(item.id) ?? null);
  const [error, setError] = useState("");
  const [initialPosition] = useState(() => restoreReadingPosition(item));
  const [pdfPage, setPdfPage] = useState(initialPosition.page);
  const [pdfPages, setPdfPages] = useState(0);
  const pdfHandle = useRef<PdfReaderHandle | null>(null);
  const [isTextView, setIsTextView] = useState(false);
  const [extracted, setExtracted] = useState<ExtractedText | null>(null);
  const [textError, setTextError] = useState("");
  const [hasSelection, setHasSelection] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [zoom, setZoom] = useState(initialPosition.zoom);
  const pendingPosition = useRef<ReadingPosition | undefined>(undefined);
  const saveTimer = useRef<number | undefined>(undefined);
  const [isPaperLight, setIsPaperLight] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [downloadError, setDownloadError] = useState("");
  const [progressError, setProgressError] = useState("");

  // Painting / drawing state
  const [isDrawingOpen, setIsDrawingOpen] = useState(false);
  const [brush, setBrush] = useState<DrawingBrushState>({
    tool: "pen",
    color: "#3b82f6",
    size: 4,
  });
  const [annotations, setAnnotations] = useState<Record<string, DrawingStroke[]>>({});
  const [undoStack, setUndoStack] = useState<Record<string, DrawingStroke[]>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<string, DrawingStroke[]>[]>([]);
  const [annotationStatus, setAnnotationStatus] = useState("");
  const pendingAnnotationsRef = useRef<Record<string, DrawingStroke[]> | null>(null);
  const annotationTimerRef = useRef<number | undefined>(undefined);
  const [articleSize, setArticleSize] = useState({ width: 0, height: 0 });

  const isPdf = item.format === "pdf" || item.format === "doc";
  const previewError = item.format === "doc" ? item.preview_error : "";
  const isLoading = !isPdf && !preview && !error;
  const isNativePdf = isPdf && !isTextView;
  const activePageKey = isNativePdf ? String(pdfPage) : "text";
  const activePageStrokes = annotations[activePageKey] || [];

  // Load saved annotations for this document
  useEffect(() => {
    const controller = new AbortController();
    void api<DocumentAnnotations>(`/documents/${item.id}/annotations`, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && res?.pages) {
          setAnnotations(res.pages);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [item.id]);

  const flushAnnotations = useCallback(() => {
    const pages = pendingAnnotationsRef.current;
    if (!pages || isReadOnly) return;
    pendingAnnotationsRef.current = null;
    void api(`/documents/${item.id}/annotations`, {
      method: "PUT",
      body: JSON.stringify({ pages }),
      keepalive: true,
    })
      .then(() => setAnnotationStatus(t("涂鸦已保存")))
      .catch(() => setAnnotationStatus(t("涂鸦暂未保存，请检查连接。")));
  }, [item.id, isReadOnly, t]);

  useEffect(() => {
    window.addEventListener("pagehide", flushAnnotations);
    return () => {
      window.removeEventListener("pagehide", flushAnnotations);
      window.clearTimeout(annotationTimerRef.current);
      flushAnnotations();
    };
  }, [flushAnnotations]);

  const commitAnnotations = useCallback(
    (updater: (prev: Record<string, DrawingStroke[]>) => Record<string, DrawingStroke[]>) => {
      setAnnotations((prev) => {
        const next = updater(prev);
        setUndoStack((stack) => [...stack.slice(-39), prev]);
        setRedoStack([]);
        if (!isReadOnly) {
          pendingAnnotationsRef.current = next;
          setAnnotationStatus(t("正在保存涂鸦…"));
          window.clearTimeout(annotationTimerRef.current);
          annotationTimerRef.current = window.setTimeout(flushAnnotations, 700);
        }
        return next;
      });
    },
    [flushAnnotations, isReadOnly, t],
  );

  const handleAddStroke = useCallback(
    (pageKey: string, stroke: DrawingStroke) => {
      commitAnnotations((prev) => ({
        ...prev,
        [pageKey]: [...(prev[pageKey] || []), stroke],
      }));
    },
    [commitAnnotations],
  );

  const handleEraseStroke = useCallback(
    (pageKey: string, strokeId: string) => {
      commitAnnotations((prev) => {
        const list = prev[pageKey] || [];
        const nextList = list.filter((s) => s.id !== strokeId);
        if (nextList.length === list.length) return prev;
        return { ...prev, [pageKey]: nextList };
      });
    },
    [commitAnnotations],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setAnnotations((current) => {
        setRedoStack((r) => [...r.slice(-39), current]);
        if (!isReadOnly) {
          pendingAnnotationsRef.current = previous;
          window.clearTimeout(annotationTimerRef.current);
          annotationTimerRef.current = window.setTimeout(flushAnnotations, 700);
        }
        return previous;
      });
      return stack.slice(0, -1);
    });
  }, [flushAnnotations, isReadOnly]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      setAnnotations((current) => {
        setUndoStack((u) => [...u.slice(-39), current]);
        if (!isReadOnly) {
          pendingAnnotationsRef.current = next;
          window.clearTimeout(annotationTimerRef.current);
          annotationTimerRef.current = window.setTimeout(flushAnnotations, 700);
        }
        return next;
      });
      return stack.slice(0, -1);
    });
  }, [flushAnnotations, isReadOnly]);

  const handleClearCurrentPage = useCallback(() => {
    commitAnnotations((prev) => {
      if (!(prev[activePageKey]?.length)) return prev;
      const next = { ...prev };
      delete next[activePageKey];
      return next;
    });
  }, [activePageKey, commitAnnotations]);

  // Keyboard shortcuts for sidebar toggle & drawing undo/redo
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (event.key === "[" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setIsNavOpen((open) => !open);
        return;
      }
      if (isDrawingOpen && (event.ctrlKey || event.metaKey)) {
        const lower = event.key.toLowerCase();
        if (lower === "z" && !event.shiftKey) {
          event.preventDefault();
          handleUndo();
        } else if (lower === "y" || (lower === "z" && event.shiftKey)) {
          event.preventDefault();
          handleRedo();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isDrawingOpen, handleUndo, handleRedo]);

  useEffect(() => {
    if (isPdf || isLoading || hasRestoredScroll.current || !viewport.current) return;
    viewport.current.scrollTop = initialPosition.scroll_top;
    hasRestoredScroll.current = true;
  }, [isPdf, isLoading, initialPosition]);

  useEffect(() => {
    const updateSelection = () => {
      const selected = window.getSelection();
      const belongsToDocument =
        !!selected?.anchorNode &&
        !!selected.focusNode &&
        viewport.current?.contains(selected.anchorNode) &&
        viewport.current?.contains(selected.focusNode);
      selectionText.current = belongsToDocument ? selected?.toString() ?? "" : "";
      setHasSelection(!!selectionText.current.trim());
    };
    document.addEventListener("selectionchange", updateSelection);
    return () => document.removeEventListener("selectionchange", updateSelection);
  }, []);

  useEffect(() => {
    if (isPdf || preview) return;
    const controller = new AbortController();
    void loadDocumentPreview(item.id, item.format, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.value.length <= 2_000_000) {
          const oldestId = previews.keys().next().value;
          if (previews.size >= 3 && oldestId) previews.delete(oldestId);
          previews.set(item.id, result);
        }
        setPreview(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [item.id, item.format, isPdf, preview, previews]);

  useEffect(() => {
    if (!isTextView || extracted) return;
    const controller = new AbortController();
    void api<ExtractedText>(`/documents/${item.id}/text`, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setExtracted(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setTextError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [extracted, isTextView, item.id]);

  const attachArticle = useCallback((article: HTMLElement | null) => {
    articleRef.current = article;
    if (!article) return;
    setHeadings(
      Array.from(article.querySelectorAll("h1, h2, h3")).map((heading, index) => {
        heading.id = `document-heading-${index}`;
        return { id: heading.id, label: heading.textContent ?? "", level: Number(heading.tagName.slice(1)) };
      }),
    );
    setArticleSize({ width: article.clientWidth, height: article.clientHeight });
  }, []);

  useEffect(() => {
    const el = articleRef.current;
    if (!el || isNativePdf || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setArticleSize({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isNativePdf, preview, extracted, zoom]);

  useEffect(() => {
    const update = () => setIsFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  const saveProgress = useCallback(() => {
    const position = pendingPosition.current;
    if (!position) return;
    pendingPosition.current = undefined;
    void api(`/documents/${item.id}/progress`, {
      method: "PATCH",
      body: JSON.stringify(position),
      keepalive: true,
    })
      .then(() => setProgressError(""))
      .catch(() => setProgressError(t("阅读位置暂未保存，请检查连接。")));
  }, [item.id, t]);

  useEffect(() => {
    window.addEventListener("pagehide", saveProgress);
    return () => {
      window.removeEventListener("pagehide", saveProgress);
      window.clearTimeout(saveTimer.current);
      saveProgress();
    };
  }, [saveProgress]);

  const scheduleProgress = useCallback(
    (position: ReadingPosition) => {
      if (isReadOnly) return;
      cacheReadingPosition(item.id, position);
      pendingPosition.current = position;
      onProgress(item.id, position.page, position.zoom, position.scroll_top);
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(saveProgress, 350);
    },
    [isReadOnly, item.id, onProgress, saveProgress],
  );

  useEffect(() => {
    if (!isPdf && preview) scheduleProgress(initialPosition);
  }, [isPdf, initialPosition, preview, scheduleProgress]);

  const onPdfView = useCallback(
    (page: number, scale: number, total: number) => {
      const nextZoom = Math.max(50, Math.min(250, scale));
      setPdfPage(page);
      setPdfPages(total);
      setZoom(nextZoom);
      scheduleProgress({ page, zoom: nextZoom, scroll_top: 0 });
    },
    [scheduleProgress],
  );

  const onPdfReady = useCallback((handle: PdfReaderHandle | null) => {
    pdfHandle.current = handle;
  }, []);

  function goToPdfPage(page: number) {
    if (pdfHandle.current && Number.isInteger(page) && page >= 1 && page <= pdfPages) {
      pdfHandle.current.goToPage(page);
    }
  }

  function handleReaderScroll() {
    const container = viewport.current;
    if (!container) return;
    if (isPdf || !hasRestoredScroll.current) return;
    scheduleProgress({ page: 1, zoom, scroll_top: Math.round(container.scrollTop) });
  }

  async function copySelection() {
    const selection = selectionText.current;
    if (!selection.trim()) {
      setCopyError(t("先选中一段要复制的文字。"));
      return;
    }
    try {
      await navigator.clipboard.writeText(selection);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = selection;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.append(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      if (!copied) {
        setCopyError(t("复制失败，请使用键盘快捷键复制。"));
        return;
      }
    }
    setIsCopied(true);
    setCopyError("");
    window.setTimeout(() => setIsCopied(false), 1600);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      await root.current?.requestFullscreen();
    } catch {
      setDownloadError(t("当前浏览器不支持全屏阅读。"));
    }
  }

  function changeZoom(value: number) {
    const next = Math.max(50, Math.min(250, value));
    if (isNativePdf) {
      if (pdfHandle.current) pdfHandle.current.viewer.currentScale = next / 100;
      return;
    }
    setZoom(next);
    if (!isPdf) scheduleProgress({ page: 1, zoom: next, scroll_top: Math.round(viewport.current?.scrollTop ?? 0) });
  }

  function changeReadingView() {
    selectionText.current = "";
    setHasSelection(false);
    setTextError("");
    setIsTextView(!isTextView);
  }

  async function startProblems(mode: DocumentProblemSource["mode"]) {
    if (!onCreateProblems) return;
    const source: DocumentProblemSource =
      mode === "whole"
        ? { mode, id: item.id, name: item.name, collection: documentCollection(item.name) }
        : { mode, name: item.name, selection: selectionText.current.trim() };
    if (document.fullscreenElement === root.current) await document.exitFullscreen();
    onCreateProblems(source);
  }

  async function startProject(useSelection: boolean) {
    if (!onCreateProject) return;
    if (document.fullscreenElement === root.current) await document.exitFullscreen();
    onCreateProject({
      documentId: item.id,
      documentName: item.name,
      documentTitle: documentTitle(item, locale),
      selection: useSelection ? selectionText.current.trim() : undefined,
    });
  }

  return (
    <section
      className={`document-reader ${isPaperLight ? "reader-light" : "reader-dark"}`}
      ref={root}
      aria-label={t("文档阅读器")}
    >
      {/* Unified Chrome-style sleek top bar */}
      <header className="reader-chrome-bar" aria-label={t("阅读工具栏")}>
        <div className="reader-chrome-left">
          <button type="button" className="reader-back-btn" onClick={onBackToShelf}>
            <ArrowLeft size={15} />
            <span>{t("书架")}</span>
          </button>
          <button
            type="button"
            className={`icon-button ${isNavOpen ? "is-active" : ""}`}
            data-sidebar-toggle="true"
            aria-expanded={isNavOpen}
            aria-label={t(isNativePdf ? "切换缩略图与目录" : "切换目录")}
            title={t(isNativePdf ? "缩略图与目录 ([)" : "文档目录 ([)")}
            disabled={!isNativePdf && !headings.length}
            onClick={() => setIsNavOpen((open) => !open)}
          >
            {isNativePdf ? <PanelLeft size={16} /> : <AlignLeft size={16} />}
          </button>
          <h2 className="reader-doc-title" title={item.name}>
            {documentTitle(item, locale)}
          </h2>
        </div>

        <div className="reader-chrome-center">
          {isNativePdf && (
            <form
              className="reader-page-control"
              onSubmit={(event) => {
                event.preventDefault();
                const input = event.currentTarget.elements.namedItem("page") as HTMLInputElement;
                goToPdfPage(Number(input.value));
                input.value = String(pdfHandle.current?.viewer.currentPageNumber ?? pdfPage);
              }}
            >
              <button
                type="button"
                className="icon-button"
                aria-label={t("上一页")}
                disabled={pdfPage <= 1}
                onClick={() => goToPdfPage(pdfPage - 1)}
              >
                <ChevronLeft size={15} />
              </button>
              <input
                type="number"
                key={pdfPage}
                min={1}
                max={pdfPages || 1}
                name="page"
                defaultValue={pdfPage}
                disabled={!pdfPages}
                aria-label={t("页码")}
              />
              <span>/ {pdfPages || "—"}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={t("下一页")}
                disabled={pdfPage >= pdfPages}
                onClick={() => goToPdfPage(pdfPage + 1)}
              >
                <ChevronRight size={15} />
              </button>
            </form>
          )}

          <div className="reader-zoom-group">
            <button
              type="button"
              className="icon-button"
              title={t("缩小")}
              aria-label={t("缩小")}
              disabled={zoom <= 50 || (isNativePdf && !pdfPages)}
              onClick={() => changeZoom(zoom - 15)}
            >
              <Minus size={15} />
            </button>
            <button
              type="button"
              className="reader-zoom"
              title={t("重置缩放")}
              onClick={() => changeZoom(100)}
            >
              {`${zoom}%`}
            </button>
            <button
              type="button"
              className="icon-button"
              title={t("放大")}
              aria-label={t("放大")}
              disabled={zoom >= 250 || (isNativePdf && !pdfPages)}
              onClick={() => changeZoom(zoom + 15)}
            >
              <Plus size={15} />
            </button>
          </div>

          {isNativePdf && (
            <div className="reader-fit-group">
              <button
                type="button"
                className="icon-button"
                title={t("适应页宽")}
                aria-label={t("适应页宽")}
                disabled={!pdfPages}
                onClick={() => pdfHandle.current?.setFitWidth()}
              >
                <ScanLine size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                title={t("顺时针旋转")}
                aria-label={t("顺时针旋转")}
                disabled={!pdfPages}
                onClick={() => pdfHandle.current?.rotateClockwise()}
              >
                <RotateCw size={15} />
              </button>
            </div>
          )}
        </div>

        <div className="reader-chrome-right">
          {!isReadOnly && (
            <button
              type="button"
              className={`button button-small reader-draw-toggle ${isDrawingOpen ? "is-active" : ""}`}
              aria-pressed={isDrawingOpen}
              title={t("画笔与批注")}
              onClick={() => setIsDrawingOpen((open) => !open)}
            >
              <PenTool size={14} />
              <span>{t("涂鸦")}</span>
            </button>
          )}

          {isPdf && (
            <button
              type="button"
              className="button button-small"
              disabled={!!previewError}
              aria-pressed={isTextView}
              onClick={changeReadingView}
            >
              <FileText size={14} />
              <span>{t(isTextView ? "原版 PDF" : "纯文本")}</span>
            </button>
          )}

          {onCreateProject && (
            <button
              type="button"
              className="button button-small button-primary"
              disabled={isLoading || !!error || !!previewError}
              onClick={() => void startProject(false)}
            >
              <FolderKanban size={14} />
              <span>{t("建项目")}</span>
            </button>
          )}

          {onCreateProblems && (
            <button
              type="button"
              className="button button-small"
              disabled={isLoading || !!error || !!previewError}
              onClick={() => void startProblems("whole")}
            >
              <Sparkles size={14} />
              <span>{t("出题")}</span>
            </button>
          )}

          {!isNativePdf && (
            <button
              type="button"
              className="icon-button"
              title={t(isPaperLight ? "深色阅读" : "浅色阅读")}
              aria-label={t(isPaperLight ? "深色阅读" : "浅色阅读")}
              onClick={() => setIsPaperLight(!isPaperLight)}
            >
              {isPaperLight ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          )}

          <a
            className="icon-button"
            href={documentContentUrl(item, "download")}
            download={item.name}
            title={t("下载原件")}
            aria-label={t("下载原件")}
          >
            <ArrowDownToLine size={16} />
          </a>

          <button
            type="button"
            className="icon-button"
            title={t("全屏阅读")}
            aria-label={t("全屏阅读")}
            onClick={() => void toggleFullscreen()}
          >
            {isFullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
        </div>
      </header>

      <ErrorNotice message={error || previewError || downloadError} />

      <div className="reader-body">
        {!isNativePdf && isNavOpen && !!headings.length && (
          <nav className="reader-outline" aria-label={t("文档目录")}>
            {headings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                style={{ paddingInlineStart: 12 + (heading.level - 1) * 10 }}
                onClick={() => paper.current?.querySelector(`#${heading.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              >
                {heading.label}
              </button>
            ))}
          </nav>
        )}

        <div className="reader-viewport" ref={viewport} tabIndex={0} aria-label={t("文档内容")} onScroll={handleReaderScroll}>
          {isLoading && <p className="reader-status" role="status">{t("正在加载文档…")}</p>}
          {!isLoading && !error && !previewError && (
            <div className={`reader-paper-container ${isNativePdf ? "" : "reader-text-container"}`} ref={paper}>
              {isPdf && (
                <div className="reader-pdf-pane" hidden={!isNativePdf}>
                  <PdfReader
                    url={documentContentUrl(item, "preview")}
                    initialPage={initialPosition.page}
                    initialZoom={initialPosition.zoom}
                    currentPage={pdfPage}
                    isSidebarOpen={isNavOpen}
                    onView={onPdfView}
                    onReady={onPdfReady}
                    annotationsByPage={annotations}
                    isDrawingActive={isDrawingOpen}
                    brush={brush}
                    onAddStroke={handleAddStroke}
                    onEraseStroke={handleEraseStroke}
                  />
                </div>
              )}
              {isTextView && !extracted && !textError && (
                <p className="reader-status" role="status">{t("正在提取文档文字…")}</p>
              )}
              {isTextView && textError && <ErrorNotice message={textError} />}
              {isTextView && extracted?.truncated && (
                <p className="reader-status reader-text-limit" role="status">
                  {t("文本视图显示前 12 万字符。可回到原版复制后续内容。")}
                </p>
              )}
              {!isNativePdf && (!isTextView || extracted) && (
                <article
                  ref={attachArticle}
                  className="document-paper"
                  style={{ fontSize: `${(16 * zoom) / 100}px`, position: "relative" }}
                >
                  {isTextView && <pre className="document-plain">{extracted?.text}</pre>}
                  {item.format === "md" && preview && <MarkdownContent preserveHeading>{preview.value}</MarkdownContent>}
                  {item.format === "txt" && preview && <pre className="document-plain">{preview.value}</pre>}
                  {preview?.kind === "html" && <div className="document-word" dangerouslySetInnerHTML={{ __html: preview.value }} />}
                  <PageDrawingLayer
                    width={articleSize.width}
                    height={articleSize.height}
                    strokes={annotations.text || []}
                    isDrawingActive={isDrawingOpen}
                    brush={brush}
                    onAddStroke={(stroke) => handleAddStroke("text", stroke)}
                    onEraseStroke={(strokeId) => handleEraseStroke("text", strokeId)}
                  />
                </article>
              )}
            </div>
          )}
        </div>

        {isDrawingOpen && !isReadOnly && (
          <DrawingToolPanel
            brush={brush}
            onChange={setBrush}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            hasPageStrokes={activePageStrokes.length > 0}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onClearPage={handleClearCurrentPage}
            onClose={() => setIsDrawingOpen(false)}
          />
        )}

        {hasSelection && !isDrawingOpen && (
          <div className="reader-selection-bar" role="toolbar" aria-label={t("选区快捷操作")}>
            <button
              type="button"
              className="button button-small"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void copySelection()}
            >
              {isCopied ? <Check size={14} /> : <Copy size={14} />}
              {t(isCopied ? "已复制" : "复制选中文字")}
            </button>
            {onCreateProblems && (
              <button
                type="button"
                className="button button-small"
                disabled={isLoading || !!error || !!previewError}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void startProblems("selection")}
              >
                <Sparkles size={14} aria-hidden="true" />
                {t("选段出题")}
              </button>
            )}
            {onCreateProject && (
              <button
                type="button"
                className="button button-small button-primary"
                disabled={isLoading || !!error || !!previewError}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void startProject(true)}
              >
                <FolderKanban size={14} aria-hidden="true" />
                {t("选段建项目")}
              </button>
            )}
          </div>
        )}
      </div>

      <footer className="reader-footer">
        <span role="status">
          {copyError || (isDrawingOpen ? t("涂鸦模式中（支持画笔 / 荧光笔 / 橡皮擦，Ctrl+Z 撤销）") : t(isPdf ? "支持缩略图、目录跳转、选中文字与涂鸦批注" : "支持目录导航、选中文字与涂鸦批注"))}
        </span>
        <span role="status">
          {isReadOnly ? t("只读模式") : annotationStatus || progressError || t("自动记住阅读位置与涂鸦")}
        </span>
      </footer>
    </section>
  );
}
