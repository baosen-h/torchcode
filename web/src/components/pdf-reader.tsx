"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { ChevronDown, ChevronRight, LayoutGrid, ListTree } from "lucide-react";
import { apiRequestHeaders } from "@/lib/api";
import type { DrawingStroke } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { PageDrawingLayer, type DrawingBrushState } from "./document-drawing-panel";
import "pdfjs-dist/web/pdf_viewer.css";

const assets = "/pdf-assets/";

type OutlineNode = {
  title: string;
  dest: string | unknown[] | null;
  items?: OutlineNode[];
};

type MountedPage = {
  pageNumber: number;
  element: HTMLElement;
  width: number;
  height: number;
};

type SidebarTab = "thumbnails" | "outline";

export type PdfReaderHandle = {
  viewer: PDFViewer;
  setFitWidth: () => void;
  setFitPage: () => void;
  rotateClockwise: () => void;
  goToPage: (page: number) => void;
};

type Props = {
  url: string;
  initialPage: number;
  initialZoom: number;
  currentPage: number;
  isSidebarOpen: boolean;
  onView: (page: number, zoom: number, total: number) => void;
  onReady: (handle: PdfReaderHandle | null) => void;
  annotationsByPage: Record<string, DrawingStroke[]>;
  isDrawingActive: boolean;
  brush: DrawingBrushState;
  onAddStroke: (pageKey: string, stroke: DrawingStroke) => void;
  onEraseStroke: (pageKey: string, strokeId: string) => void;
};

function PdfThumbnailItem({
  pdfDoc,
  pageNumber,
  isActive,
  onSelect,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  isActive: boolean;
  onSelect: (page: number) => void;
}) {
  const itemRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderedRef = useRef(false);

  useEffect(() => {
    const el = itemRef.current;
    if (!el || renderedRef.current) return;
    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting) || renderedRef.current) return;
        renderedRef.current = true;
        observer.disconnect();
        void pdfDoc.getPage(pageNumber).then((page) => {
          if (cancelled || !canvasRef.current) return;
          const baseViewport = page.getViewport({ scale: 1 });
          const targetWidth = 128;
          const cssScale = targetWidth / baseViewport.width;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const viewport = page.getViewport({ scale: cssScale });
          const canvas = canvasRef.current;
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          return page.render({ canvasContext: ctx, canvas, viewport }).promise;
        }).catch(() => undefined);
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [pdfDoc, pageNumber]);

  useEffect(() => {
    if (isActive && itemRef.current) {
      itemRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [isActive]);

  return (
    <button
      ref={itemRef}
      type="button"
      className={`pdf-thumb-card ${isActive ? "is-active" : ""}`}
      aria-current={isActive ? "page" : undefined}
      onClick={() => onSelect(pageNumber)}
    >
      <span className="pdf-thumb-frame">
        <canvas ref={canvasRef} />
      </span>
      <span className="pdf-thumb-num">{pageNumber}</span>
    </button>
  );
}

function PdfOutlineBranch({
  items,
  depth = 0,
  onNavigate,
}: {
  items: OutlineNode[];
  depth?: number;
  onNavigate: (dest: string | unknown[] | null) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  return (
    <ul className="pdf-outline-list" style={{ paddingInlineStart: depth ? 12 : 0 }}>
      {items.map((item, idx) => {
        const hasChildren = Boolean(item.items && item.items.length > 0);
        const isClosed = Boolean(collapsed[idx]);
        return (
          <li key={`${depth}-${idx}-${item.title}`} className="pdf-outline-item">
            <div className="pdf-outline-row">
              {hasChildren ? (
                <button
                  type="button"
                  className="pdf-outline-chevron"
                  aria-label={isClosed ? "Expand" : "Collapse"}
                  onClick={() => setCollapsed((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                >
                  {isClosed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
              ) : (
                <span className="pdf-outline-spacer" aria-hidden="true" />
              )}
              <button
                type="button"
                className="pdf-outline-link"
                title={item.title}
                onClick={() => onNavigate(item.dest)}
              >
                {item.title}
              </button>
            </div>
            {hasChildren && !isClosed && (
              <PdfOutlineBranch items={item.items!} depth={depth + 1} onNavigate={onNavigate} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function PdfReader({
  url,
  initialPage,
  initialZoom,
  currentPage,
  isSidebarOpen,
  onView,
  onReady,
  annotationsByPage,
  isDrawingActive,
  brush,
  onAddStroke,
  onEraseStroke,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<PDFViewer | null>(null);
  const linkServiceRef = useRef<PDFLinkService | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("thumbnails");
  const [mountedPages, setMountedPages] = useState<MountedPage[]>([]);
  const { t } = useLanguage();

  const syncMountedPages = useCallback(() => {
    const scrollRoot = container.current;
    if (!scrollRoot) return;
    const nodes = Array.from(scrollRoot.querySelectorAll<HTMLElement>(".page[data-page-number]"));
    const next: MountedPage[] = [];
    for (const el of nodes) {
      const pageNumber = Number(el.dataset.pageNumber);
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (Number.isInteger(pageNumber) && pageNumber >= 1 && width > 20 && height > 20) {
        next.push({ pageNumber, element: el, width, height });
      }
    }
    setMountedPages(next);
  }, []);

  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    let destroy: (() => void) | undefined;

    async function open() {
      const pdf = await import("pdfjs-dist");
      const { EventBus, PDFLinkService, PDFViewer } = await import("pdfjs-dist/web/pdf_viewer.mjs");
      if (signal.aborted) return;
      pdf.GlobalWorkerOptions.workerSrc = assets + "build/pdf.worker.min.mjs";
      const bus = new EventBus();
      const linkService = new PDFLinkService({
        eventBus: bus,
        externalLinkTarget: 2,
        externalLinkRel: "noopener noreferrer",
      });
      const viewer = new PDFViewer({
        container: element,
        eventBus: bus,
        linkService,
        maxCanvasPixels: 32_000_000,
        removePageBorders: false,
      });
      linkService.setViewer(viewer);
      viewerRef.current = viewer;
      linkServiceRef.current = linkService;

      const loading = pdf.getDocument({
        url,
        httpHeaders: apiRequestHeaders(),
        withCredentials: true,
        enableXfa: false,
        cMapUrl: assets + "cmaps/",
        cMapPacked: true,
        standardFontDataUrl: assets + "standard_fonts/",
        wasmUrl: assets + "wasm/",
        iccUrl: assets + "iccs/",
        enableHWA: true,
      });
      destroy = () => {
        viewer.setDocument(null);
        void loading.destroy().catch(() => undefined);
      };
      const document = await loading.promise;
      if (signal.aborted) return;
      setPdfDoc(document);
      setNumPages(document.numPages);

      void document.getOutline().then((items) => {
        if (!signal.aborted && Array.isArray(items) && items.length > 0) {
          setOutline(items as OutlineNode[]);
        }
      }).catch(() => undefined);

      const report = () => onView(viewer.currentPageNumber, Math.round(viewer.currentScale * 100), document.numPages);
      const handle: PdfReaderHandle = {
        viewer,
        setFitWidth: () => { viewer.currentScaleValue = "page-width"; },
        setFitPage: () => { viewer.currentScaleValue = "page-fit"; },
        rotateClockwise: () => { viewer.pagesRotation = (viewer.pagesRotation + 90) % 360; },
        goToPage: (page: number) => {
          if (Number.isInteger(page) && page >= 1 && page <= document.numPages) {
            viewer.currentPageNumber = page;
          }
        },
      };

      bus.on("pagesinit", () => {
        if (initialZoom === 100) {
          // Comfortable crisp default fit on wide screens while respecting saved custom zoom
          viewer.currentScale = 1.15;
        } else {
          viewer.currentScale = initialZoom / 100;
        }
        viewer.currentPageNumber = Math.min(initialPage, document.numPages);
        report();
        syncMountedPages();
        bus.on("pagechanging", report, { signal });
        bus.on("scalechanging", () => {
          report();
          window.requestAnimationFrame(syncMountedPages);
        }, { signal });
        bus.on("pagerendered", () => {
          syncMountedPages();
        }, { signal });
        bus.on("rotationchanging", () => {
          window.requestAnimationFrame(syncMountedPages);
        }, { signal });
        onReady(handle);
        setStatus("ready");
      }, { signal, once: true });
      linkService.setDocument(document);
      viewer.setDocument(document);
    }

    void open().catch(() => {
      if (!signal.aborted) setStatus("error");
    });
    return () => {
      lifecycle.abort();
      destroy?.();
      viewerRef.current = null;
      linkServiceRef.current = null;
      setPdfDoc(null);
      setOutline([]);
      setMountedPages([]);
      onReady(null);
    };
  }, [url, initialPage, initialZoom, onView, onReady, syncMountedPages]);

  const navigateOutline = useCallback((dest: string | unknown[] | null) => {
    if (!dest) return;
    if (linkServiceRef.current) {
      void linkServiceRef.current.goToDestination(dest as string | unknown[]);
    }
  }, []);

  const jumpToPage = useCallback((page: number) => {
    if (viewerRef.current && page >= 1 && page <= numPages) {
      viewerRef.current.currentPageNumber = page;
    }
  }, [numPages]);

  return (
    <div className="pdf-viewer-shell">
      {isSidebarOpen && status === "ready" && pdfDoc && (
        <aside className="pdf-nav-sidebar" aria-label={t("文档导航")}>
          <div className="pdf-nav-rail" role="tablist" aria-label={t("导航视图")}>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "thumbnails"}
              className={`pdf-nav-rail-btn ${sidebarTab === "thumbnails" ? "is-active" : ""}`}
              title={t("页面缩略图")}
              aria-label={t("页面缩略图")}
              onClick={() => setSidebarTab("thumbnails")}
            >
              <LayoutGrid size={17} />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === "outline"}
              className={`pdf-nav-rail-btn ${sidebarTab === "outline" ? "is-active" : ""}`}
              title={t("文档目录")}
              aria-label={t("文档目录")}
              onClick={() => setSidebarTab("outline")}
            >
              <ListTree size={17} />
            </button>
          </div>
          <div className="pdf-nav-panel">
            {sidebarTab === "thumbnails" ? (
              <div className="pdf-thumb-list">
                {Array.from({ length: numPages }, (_, idx) => (
                  <PdfThumbnailItem
                    key={idx + 1}
                    pdfDoc={pdfDoc}
                    pageNumber={idx + 1}
                    isActive={currentPage === idx + 1}
                    onSelect={jumpToPage}
                  />
                ))}
              </div>
            ) : (
              <div className="pdf-outline-pane">
                {outline.length > 0 ? (
                  <PdfOutlineBranch items={outline} onNavigate={navigateOutline} />
                ) : (
                  <p className="pdf-outline-empty">{t("此 PDF 未包含内置书签目录")}</p>
                )}
              </div>
            )}
          </div>
        </aside>
      )}

      <div className="pdf-reader">
        {status === "loading" && (
          <p className="reader-status pdf-reader-status" role="status">{t("正在加载文档…")}</p>
        )}
        {status === "error" && (
          <div className="reader-status pdf-reader-status" role="alert">
            <p>{t("无法显示 PDF 预览。")}</p>
            <a className="text-button" href={url} target="_blank" rel="noreferrer">{t("在新标签页打开 PDF")}</a>
          </div>
        )}
        <div
          className={`pdf-reader-scroll ${isDrawingActive ? "is-drawing-mode" : ""}`}
          ref={container}
          tabIndex={0}
          aria-label={t("PDF 页面")}
        >
          <div className="pdfViewer" />
        </div>
        {mountedPages.map(({ pageNumber, element, width, height }) =>
          createPortal(
            <PageDrawingLayer
              key={`draw-${pageNumber}`}
              width={width}
              height={height}
              strokes={annotationsByPage[String(pageNumber)] || []}
              isDrawingActive={isDrawingActive}
              brush={brush}
              onAddStroke={(stroke) => onAddStroke(String(pageNumber), stroke)}
              onEraseStroke={(strokeId) => onEraseStroke(String(pageNumber), strokeId)}
            />,
            element,
          ),
        )}
      </div>
    </div>
  );
}
