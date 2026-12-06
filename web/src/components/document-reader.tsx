"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { AlignLeft, ArrowDownToLine, Check, ChevronLeft, ChevronRight, Copy, FileText, Maximize, Minimize, Minus, Moon, Plus, Sparkles, Sun } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { cacheReadingPosition, documentCollection, documentContentUrl, documentTitle, loadDocumentPreview, restoreReadingPosition, type DocumentPreview, type DocumentProblemSource, type ReadingPosition, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { MarkdownContent } from "./markdown-content";
import { ErrorNotice } from "./ui";

type Heading = { id: string; label: string; level: number };
type ExtractedText = { text: string; truncated: boolean };
const PdfReader = dynamic(() => import("./pdf-reader").then((module) => module.PdfReader), { ssr: false });

export function DocumentReader({ document: item, isReadOnly, onProgress, onCreateProblems, previews }: {
  document: StoredDocument; isReadOnly: boolean; onProgress: (id: string, page: number, zoom: number, scrollTop: number) => void;
  onCreateProblems?: (source: DocumentProblemSource) => void;
  previews: Map<string, DocumentPreview>;
}) {
  const { t, locale } = useLanguage();
  const root = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const hasRestoredScroll = useRef(false);
  const selectionText = useRef("");
  const [preview, setPreview] = useState(() => previews.get(item.id) ?? null);
  const [error, setError] = useState("");
  const [initialPosition] = useState(() => restoreReadingPosition(item));
  const [pdfPage, setPdfPage] = useState(initialPosition.page);
  const [pdfPages, setPdfPages] = useState(0);
  const pdfViewer = useRef<PDFViewer | null>(null);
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
  const [isOutlineOpen, setIsOutlineOpen] = useState(false);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [downloadError, setDownloadError] = useState("");
  const [progressError, setProgressError] = useState("");
  const isPdf = item.format === "pdf" || item.format === "doc";
  const previewError = item.format === "doc" ? item.preview_error : "";
  const isLoading = !isPdf && !preview && !error;
  const isNativePdf = isPdf && !isTextView;

  useEffect(() => {
    if (isPdf || isLoading || hasRestoredScroll.current || !viewport.current) return;
    viewport.current.scrollTop = initialPosition.scroll_top;
    hasRestoredScroll.current = true;
  }, [isPdf, isLoading, initialPosition]);

  useEffect(() => {
    const updateSelection = () => {
      const selected = window.getSelection();
      const belongsToDocument = !!selected?.anchorNode && !!selected.focusNode && viewport.current?.contains(selected.anchorNode) && viewport.current?.contains(selected.focusNode);
      selectionText.current = belongsToDocument ? selected?.toString() ?? "" : "";
      setHasSelection(!!selectionText.current.trim());
    };
    document.addEventListener("selectionchange", updateSelection);
    return () => document.removeEventListener("selectionchange", updateSelection);
  }, []);

  useEffect(() => {
    if (isPdf || preview) return;
    const controller = new AbortController();
    void loadDocumentPreview(item.id, item.format, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.value.length <= 2_000_000) {
        const oldestId = previews.keys().next().value;
        if (previews.size >= 3 && oldestId) previews.delete(oldestId);
        previews.set(item.id, result);
      }
      setPreview(result);
    }).catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, [item.id, item.format, isPdf, preview, previews]);

  useEffect(() => {
    if (!isTextView || extracted) return;
    const controller = new AbortController();
    void api<ExtractedText>(`/documents/${item.id}/text`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setExtracted(result); })
      .catch((failure) => { if (!controller.signal.aborted) setTextError(errorMessage(failure)); });
    return () => controller.abort();
  }, [extracted, isTextView, item.id]);

  const findHeadings = useCallback((article: HTMLElement | null) => {
    if (!article) return;
    setHeadings(Array.from(article.querySelectorAll("h1, h2, h3")).map((heading, index) => {
      heading.id = `document-heading-${index}`;
      return { id: heading.id, label: heading.textContent ?? "", level: Number(heading.tagName.slice(1)) };
    }));
  }, []);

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
      method: "PATCH", body: JSON.stringify(position), keepalive: true,
    }).then(() => setProgressError(""))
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

  const scheduleProgress = useCallback((position: ReadingPosition) => {
    if (isReadOnly) return;
    cacheReadingPosition(item.id, position);
    pendingPosition.current = position;
    onProgress(item.id, position.page, position.zoom, position.scroll_top);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(saveProgress, 350);
  }, [isReadOnly, item.id, onProgress, saveProgress]);

  useEffect(() => {
    if (!isPdf && preview) scheduleProgress(initialPosition);
  }, [isPdf, initialPosition, preview, scheduleProgress]);

  const onPdfView = useCallback((page: number, scale: number, total: number) => {
    const zoom = Math.max(50, Math.min(250, scale));
    setPdfPage(page);
    setPdfPages(total);
    setZoom(zoom);
    scheduleProgress({ page, zoom, scroll_top: 0 });
  }, [scheduleProgress]);

  const onPdfReady = useCallback((viewer: PDFViewer | null) => { pdfViewer.current = viewer; }, []);

  function goToPdfPage(page: number) {
    if (pdfViewer.current && Number.isInteger(page) && page >= 1 && page <= pdfPages) pdfViewer.current.currentPageNumber = page;
  }

  function handleReaderScroll() {
    const container = viewport.current;
    if (!container) return;
    if (isPdf || !hasRestoredScroll.current) return;
    scheduleProgress({ page: 1, zoom, scroll_top: Math.round(container.scrollTop) });
  }

  async function copySelection() {
    const selection = selectionText.current;
    if (!selection.trim()) { setCopyError(t("先选中一段要复制的文字。")); return; }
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
      const isCopied = document.execCommand("copy");
      textarea.remove();
      if (!isCopied) { setCopyError(t("复制失败，请使用键盘快捷键复制。")); return; }
    }
    setIsCopied(true);
    setCopyError("");
    window.setTimeout(() => setIsCopied(false), 1600);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); return; }
      await root.current?.requestFullscreen();
    } catch { setDownloadError(t("当前浏览器不支持全屏阅读。")); }
  }

  function changeZoom(value: number) {
    const next = Math.max(50, Math.min(250, value));
    if (isNativePdf) {
      if (pdfViewer.current) pdfViewer.current.currentScale = next / 100;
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
    const source: DocumentProblemSource = mode === "whole"
      ? { mode, id: item.id, name: item.name, collection: documentCollection(item.name) }
      : { mode, name: item.name, selection: selectionText.current.trim() };
    if (document.fullscreenElement === root.current) await document.exitFullscreen();
    onCreateProblems(source);
  }

  return <section className={`document-reader ${isPaperLight ? "reader-light" : "reader-dark"}`} ref={root} aria-label={t("文档阅读器")}>
    <div className="reader-heading"><div><span className="reader-eyebrow">{t("阅读空间")} / {item.format.toUpperCase()}</span><h2 title={item.name}>{documentTitle(item, locale)}</h2></div><a className="button button-small" href={documentContentUrl(item, "download")} download={item.name}><ArrowDownToLine size={15} />{t("下载原件")}</a></div>
    <div className="reader-toolbar" aria-label={t("阅读工具栏")}>
      <div className="reader-tool-group">
        {isPdf ? <button type="button" className="button button-small" disabled={!!previewError}
          aria-pressed={isTextView} onClick={changeReadingView}><FileText size={15} />{t(isTextView ? "返回原版" : "文本视图")}</button> :
          <button className={`button button-small ${isOutlineOpen ? "is-active" : ""}`} disabled={!headings.length} onClick={() => setIsOutlineOpen(!isOutlineOpen)}><AlignLeft size={15} />{t("目录")}</button>}
      </div>
      {isNativePdf && <form className="reader-tool-group reader-page-control" onSubmit={(event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem("page") as HTMLInputElement;
        goToPdfPage(Number(input.value));
        input.value = String(pdfViewer.current?.currentPageNumber ?? pdfPage);
      }}>
        <button type="button" className="icon-button" aria-label={t("上一页")} disabled={pdfPage <= 1}
          onClick={() => goToPdfPage(pdfPage - 1)}><ChevronLeft size={16} /></button>
        <input type="number" key={pdfPage} min={1} max={pdfPages || 1} name="page" defaultValue={pdfPage} disabled={!pdfPages} aria-label={t("页码")} />
        <span>/ {pdfPages || "—"}</span>
        <button type="button" className="icon-button" aria-label={t("下一页")} disabled={pdfPage >= pdfPages}
          onClick={() => goToPdfPage(pdfPage + 1)}><ChevronRight size={16} /></button>
      </form>}
      <div className="reader-tool-group"><button className="icon-button" title={t("缩小")} aria-label={t("缩小")} disabled={zoom <= 50 || (isNativePdf && !pdfPages)} onClick={() => changeZoom(zoom - 10)}><Minus size={16} /></button><button className="reader-zoom" title={t("重置缩放")} onClick={() => changeZoom(100)}>{`${zoom}%`}</button><button className="icon-button" title={t("放大")} aria-label={t("放大")} disabled={zoom >= 250 || (isNativePdf && !pdfPages)} onClick={() => changeZoom(zoom + 10)}><Plus size={16} /></button></div>
      <div className="reader-tool-group"><button className="button button-small reader-copy" title={t("复制选中文字")} disabled={!hasSelection} onMouseDown={(event) => event.preventDefault()} onClick={() => void copySelection()}>{isCopied ? <Check size={14} /> : <Copy size={14} />}{t(isCopied ? "已复制" : "复制选中文字")}</button></div>
      {onCreateProblems && <div className="reader-tool-group reader-ai-tools">
        <button type="button" className="button button-small" disabled={isLoading || !!error || !!previewError || !hasSelection}
          title={t("先选中文档中的文字。")}
          onMouseDown={(event) => event.preventDefault()} onClick={() => void startProblems("selection")}>
          <Sparkles size={14} aria-hidden="true" />{t("选段出题")}
        </button>
        <button type="button" className="button button-small" disabled={isLoading || !!error || !!previewError}
          onClick={() => void startProblems("whole")}><Sparkles size={14} aria-hidden="true" />{t("整篇出题")}</button>
      </div>}
      <div className="reader-tool-group reader-tools-end">{!isNativePdf && <button className="icon-button" title={t(isPaperLight ? "深色阅读" : "浅色阅读")} aria-label={t(isPaperLight ? "深色阅读" : "浅色阅读")} onClick={() => setIsPaperLight(!isPaperLight)}>{isPaperLight ? <Moon size={17} /> : <Sun size={17} />}</button>}<button className="icon-button" title={t("全屏阅读")} aria-label={t("全屏阅读")} onClick={() => void toggleFullscreen()}>{isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}</button></div>
    </div>
    <ErrorNotice message={error || previewError || downloadError} />
    <div className="reader-body">
      {isOutlineOpen && !!headings.length && <nav className="reader-outline" aria-label={t("文档目录")}>{headings.map((heading) => <button key={heading.id} style={{ paddingInlineStart: 12 + (heading.level - 1) * 10 }} onClick={() => paper.current?.querySelector(`#${heading.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>{heading.label}</button>)}</nav>}
      <div className="reader-viewport" ref={viewport} tabIndex={0} aria-label={t("文档内容")} onScroll={handleReaderScroll}>
        {isLoading && <p className="reader-status" role="status">{t("正在加载文档…")}</p>}
        {!isLoading && !error && !previewError && <div className={`reader-paper-container ${isNativePdf ? "" : "reader-text-container"}`} ref={paper}>
          {isPdf && <div className="reader-pdf-pane" hidden={!isNativePdf}>
            <PdfReader url={documentContentUrl(item, "preview")} initialPage={initialPosition.page}
              initialZoom={initialPosition.zoom} onView={onPdfView} onReady={onPdfReady} />
          </div>}
          {isTextView && !extracted && !textError && <p className="reader-status" role="status">{t("正在提取文档文字…")}</p>}
          {isTextView && textError && <ErrorNotice message={textError} />}
          {isTextView && extracted?.truncated && <p className="reader-status reader-text-limit" role="status">{t("文本视图显示前 12 万字符。可回到原版复制后续内容。")}</p>}
          {!isNativePdf && (!isTextView || extracted) && <article ref={findHeadings} className="document-paper" style={{ fontSize: `${16 * zoom / 100}px` }}>
            {isTextView && <pre className="document-plain">{extracted?.text}</pre>}
            {item.format === "md" && preview && <MarkdownContent preserveHeading>{preview.value}</MarkdownContent>}
            {item.format === "txt" && preview && <pre className="document-plain">{preview.value}</pre>}
            {preview?.kind === "html" && <div className="document-word" dangerouslySetInnerHTML={{ __html: preview.value }} />}
          </article>}
        </div>}
      </div>
      {hasSelection && <div className="reader-selection-bar" role="toolbar" aria-label={t("选区快捷操作")}>
        <button type="button" className="button button-small" onMouseDown={(event) => event.preventDefault()} onClick={() => void copySelection()}>
          {isCopied ? <Check size={14} /> : <Copy size={14} />}{t(isCopied ? "已复制" : "复制选中文字")}
        </button>
        {onCreateProblems && <button type="button" className="button button-small button-primary" disabled={isLoading || !!error || !!previewError}
          onMouseDown={(event) => event.preventDefault()} onClick={() => void startProblems("selection")}>
          <Sparkles size={14} aria-hidden="true" />{t("选段出题")}
        </button>}
      </div>}
    </div>
    <footer className="reader-footer"><span role="status">{copyError || t(isPdf ? "支持选中文字与复制" : "支持目录导航、选中文字与复制")}</span><span role="status">{isReadOnly ? t("只读模式") : isTextView ? "" : progressError || t("自动记住阅读位置与缩放")}</span></footer>
  </section>;
}
