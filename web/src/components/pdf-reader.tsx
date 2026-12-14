"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { ChevronDown, ChevronRight, LayoutGrid, ListTree } from "lucide-react";
import { apiRequestHeaders } from "@/lib/api";
import type { AnswerArea, DrawingStroke, ReaderTheme, TextHighlight } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { AnswerAreaOverlay } from "./document-answer-area";
import { PageDrawingLayer, type DrawingBrushState } from "./document-drawing-panel";
import "pdfjs-dist/web/pdf_viewer.css";

const assets = "/pdf-assets/";

type RawOutlineNode = {
  title: string;
  dest: string | unknown[] | null;
  items?: RawOutlineNode[];
};

type ResolvedOutlineNode = {
  title: string;
  dest: string | unknown[] | null;
  pageNumber: number | null;
  items: ResolvedOutlineNode[];
};

type PageOverlayBox = {
  pageNumber: number;
  top: number;
  left: number;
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
  getCurrentPageCanvas: () => HTMLCanvasElement | null;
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
  highlights?: TextHighlight[];
  answerAreas?: AnswerArea[];
  isReadOnly?: boolean;
  activeHighlightId?: string;
  onSelectHighlight?: (id: string) => void;
  onUpdateAnswerArea?: (id: string, patch: Partial<AnswerArea>) => void;
  onDeleteAnswerArea?: (id: string) => void;
  readerTheme?: ReaderTheme;
  isDrawingActive: boolean;
  brush: DrawingBrushState;
  onAddStroke: (pageKey: string, stroke: DrawingStroke) => void;
  onEraseStroke: (pageKey: string, strokeId: string) => void;
};

async function resolveOutlineTree(
  pdfDoc: PDFDocumentProxy,
  nodes: RawOutlineNode[],
  signal: AbortSignal,
): Promise<ResolvedOutlineNode[]> {
  const result: ResolvedOutlineNode[] = [];
  for (const node of nodes) {
    if (signal.aborted) return result;
    let pageNumber: number | null = null;
    if (node.dest) {
      try {
        const explicitDest = typeof node.dest === "string" ? await pdfDoc.getDestination(node.dest) : node.dest;
        if (Array.isArray(explicitDest) && explicitDest[0]) {
          const idx = await pdfDoc.getPageIndex(explicitDest[0] as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
          if (Number.isInteger(idx) && idx >= 0) pageNumber = idx + 1;
        }
      } catch {
        pageNumber = null;
      }
    }
    const children =
      Array.isArray(node.items) && node.items.length > 0
        ? await resolveOutlineTree(pdfDoc, node.items, signal)
        : [];
    result.push({
      title: node.title || "",
      dest: node.dest,
      pageNumber,
      items: children,
    });
  }
  return result;
}

function flattenOutlinePages(nodes: ResolvedOutlineNode[], acc: number[] = []): number[] {
  for (const node of nodes) {
    if (node.pageNumber !== null) acc.push(node.pageNumber);
    if (node.items.length > 0) flattenOutlinePages(node.items, acc);
  }
  return acc;
}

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
        void pdfDoc
          .getPage(pageNumber)
          .then((page) => {
            if (cancelled || !canvasRef.current) return;
            const baseViewport = page.getViewport({ scale: 1 });
            const targetWidth = 148;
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
          })
          .catch(() => undefined);
      },
      { rootMargin: "260px 0px" },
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
  activePage,
  onNavigate,
}: {
  items: ResolvedOutlineNode[];
  depth?: number;
  activePage: number | null;
  onNavigate: (item: ResolvedOutlineNode) => void;
}) {
  // Start collapsed on first open so deep subsections don't flood the sidebar
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  return (
    <ul className={`pdf-outline-list ${depth > 0 ? "is-nested" : ""}`}>
      {items.map((item, idx) => {
        const hasChildren = item.items.length > 0;
        const isOpen = Boolean(expanded[idx]);
        const isActive = activePage !== null && item.pageNumber === activePage;
        return (
          <li key={`${depth}-${idx}-${item.title}`} className="pdf-outline-item">
            <div className={`pdf-outline-row ${depth === 0 ? "is-top" : "is-sub"} ${isActive ? "is-active" : ""}`}>
              {hasChildren ? (
                <button
                  type="button"
                  className="pdf-outline-chevron"
                  aria-label={isOpen ? "Collapse" : "Expand"}
                  aria-expanded={isOpen}
                  onClick={() => setExpanded((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                >
                  {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
              ) : (
                <span className="pdf-outline-spacer" aria-hidden="true" />
              )}
              <button
                type="button"
                className="pdf-outline-link"
                title={item.title}
                onClick={() => onNavigate(item)}
              >
                <span className="pdf-outline-text">{item.title}</span>
                {item.pageNumber !== null && <span className="pdf-outline-page">{item.pageNumber}</span>}
              </button>
            </div>
            {hasChildren && isOpen && (
              <PdfOutlineBranch items={item.items} depth={depth + 1} activePage={activePage} onNavigate={onNavigate} />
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
  highlights = [],
  answerAreas = [],
  isReadOnly = false,
  activeHighlightId = "",
  onSelectHighlight,
  onUpdateAnswerArea,
  onDeleteAnswerArea,
  readerTheme = "day",
  isDrawingActive,
  brush,
  onAddStroke,
  onEraseStroke,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const viewerHostRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<PDFViewer | null>(null);
  const linkServiceRef = useRef<PDFLinkService | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [outline, setOutline] = useState<ResolvedOutlineNode[]>([]);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("thumbnails");
  const [pageBoxes, setPageBoxes] = useState<PageOverlayBox[]>([]);
  const { t } = useLanguage();

  // Compute React-owned overlay boxes without portaling into PDF.js-managed DOM nodes (100% crash-free on unmount)
  const syncPageBoxes = useCallback(() => {
    const scrollRoot = container.current;
    const viewerHost = viewerHostRef.current;
    if (!scrollRoot || !viewerHost) return;
    const nodes = Array.from(viewerHost.querySelectorAll<HTMLElement>(".page[data-page-number]"));
    const baseTop = viewerHost.offsetTop;
    const baseLeft = viewerHost.offsetLeft;
    const next: PageOverlayBox[] = [];
    for (const el of nodes) {
      const pageNumber = Number(el.dataset.pageNumber);
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (Number.isInteger(pageNumber) && pageNumber >= 1 && width > 20 && height > 20) {
        next.push({
          pageNumber,
          top: baseTop + el.offsetTop,
          left: baseLeft + el.offsetLeft,
          width,
          height,
        });
      }
    }
    setPageBoxes(next);
  }, []);

  useEffect(() => {
    const scrollRoot = container.current;
    if (!scrollRoot || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      window.requestAnimationFrame(syncPageBoxes);
    });
    observer.observe(scrollRoot);
    return () => observer.disconnect();
  }, [syncPageBoxes]);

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
        try {
          viewer.setDocument(null);
        } catch {
          // ignore PDF.js cleanup race during fast navigation
        }
        void loading.destroy().catch(() => undefined);
      };
      const document = await loading.promise;
      if (signal.aborted) return;
      setPdfDoc(document);
      setNumPages(document.numPages);

      void document
        .getOutline()
        .then(async (items) => {
          if (signal.aborted || !Array.isArray(items) || items.length === 0) return;
          const resolved = await resolveOutlineTree(document, items as RawOutlineNode[], signal);
          if (!signal.aborted) setOutline(resolved);
        })
        .catch(() => undefined);

      const report = () => onView(viewer.currentPageNumber, Math.round(viewer.currentScale * 100), document.numPages);
      const handle: PdfReaderHandle = {
        viewer,
        setFitWidth: () => {
          viewer.currentScaleValue = "page-width";
        },
        setFitPage: () => {
          viewer.currentScaleValue = "page-fit";
        },
        rotateClockwise: () => {
          viewer.pagesRotation = (viewer.pagesRotation + 90) % 360;
        },
        goToPage: (page: number) => {
          if (Number.isInteger(page) && page >= 1 && page <= document.numPages) {
            viewer.currentPageNumber = page;
          }
        },
        getCurrentPageCanvas: () => {
          const activePage = viewer.currentPageNumber || 1;
          return (
            viewerHostRef.current?.querySelector<HTMLCanvasElement>(
              `.page[data-page-number="${activePage}"] canvas`,
            ) ?? null
          );
        },
      };

      bus.on(
        "pagesinit",
        () => {
          if (initialZoom === 100) {
            viewer.currentScale = 1.15;
          } else {
            viewer.currentScale = initialZoom / 100;
          }
          viewer.currentPageNumber = Math.min(initialPage, document.numPages);
          report();
          window.requestAnimationFrame(syncPageBoxes);
          bus.on("pagechanging", report, { signal });
          bus.on(
            "scalechanging",
            () => {
              report();
              window.requestAnimationFrame(syncPageBoxes);
            },
            { signal },
          );
          bus.on("pagerendered", syncPageBoxes, { signal });
          bus.on(
            "rotationchanging",
            () => {
              window.requestAnimationFrame(syncPageBoxes);
            },
            { signal },
          );
          onReady(handle);
          setStatus("ready");
        },
        { signal, once: true },
      );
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
      setPageBoxes([]);
      onReady(null);
    };
  }, [url, initialPage, initialZoom, onView, onReady, syncPageBoxes]);

  const activeOutlinePage = useMemo(() => {
    const pages = flattenOutlinePages(outline);
    let best: number | null = null;
    for (const p of pages) {
      if (p <= currentPage && (best === null || p > best)) {
        best = p;
      }
    }
    return best;
  }, [outline, currentPage]);

  const navigateOutline = useCallback((item: ResolvedOutlineNode) => {
    if (item.dest && linkServiceRef.current) {
      void linkServiceRef.current.goToDestination(item.dest as string | unknown[]);
      return;
    }
    if (item.pageNumber !== null && viewerRef.current) {
      viewerRef.current.currentPageNumber = item.pageNumber;
    }
  }, []);

  const jumpToPage = useCallback(
    (page: number) => {
      if (viewerRef.current && page >= 1 && page <= numPages) {
        viewerRef.current.currentPageNumber = page;
      }
    },
    [numPages],
  );

  return (
    <div className="pdf-viewer-shell" data-reader-theme={readerTheme}>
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
            <div className="pdf-nav-panel-head">
              <span>{t(sidebarTab === "thumbnails" ? "页面缩略图" : "文档目录")}</span>
              {numPages > 0 && <small>{t("共 {0} 页", numPages)}</small>}
            </div>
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
                  <PdfOutlineBranch
                    items={outline}
                    activePage={activeOutlinePage}
                    onNavigate={navigateOutline}
                  />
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
          <p className="reader-status pdf-reader-status" role="status">
            {t("正在加载文档…")}
          </p>
        )}
        {status === "error" && (
          <div className="reader-status pdf-reader-status" role="alert">
            <p>{t("无法显示 PDF 预览。")}</p>
            <a className="text-button" href={url} target="_blank" rel="noreferrer">
              {t("在新标签页打开 PDF")}
            </a>
          </div>
        )}
        <div
          className={`pdf-reader-scroll ${isDrawingActive ? "is-drawing-mode" : ""}`}
          ref={container}
          tabIndex={0}
          aria-label={t("PDF 页面")}
        >
          <div className="pdfViewer" ref={viewerHostRef} />
          {/* React-owned overlay stage (sibling of .pdfViewer) — never portals into PDF.js DOM */}
          <div className="pdf-drawing-stage">
            {pageBoxes.map(({ pageNumber, top, left, width, height }) => {
              const pageHighlights = highlights.filter((hl) => hl.page === pageNumber && hl.rects.length > 0);
              const pageAnswerAreas = answerAreas.filter((area) => area.page === pageNumber);
              return (
                <div
                  key={`draw-box-${pageNumber}`}
                  className="pdf-drawing-page-box"
                  style={{ top, left, width, height }}
                >
                  {pageHighlights.length > 0 && (
                    <div className="pdf-highlight-layer" data-reader-theme={readerTheme}>
                      {pageHighlights.map((hl) =>
                        hl.rects.map(([rx, ry, rw, rh], idx) => (
                          <button
                            key={`${hl.id}-${idx}`}
                            type="button"
                            className={`pdf-highlight-rect color-${hl.color} ${activeHighlightId === hl.id ? "is-active" : ""}`}
                            style={{
                              left: `${rx * 100}%`,
                              top: `${ry * 100}%`,
                              width: `${rw * 100}%`,
                              height: `${rh * 100}%`,
                              pointerEvents: isDrawingActive ? "none" : "auto",
                            }}
                            title={hl.note ? hl.note : hl.quote}
                            aria-label={hl.note ? hl.note : hl.quote}
                            onClick={() => onSelectHighlight?.(hl.id)}
                          />
                        )),
                      )}
                    </div>
                  )}
                  <PageDrawingLayer
                    width={width}
                    height={height}
                    strokes={annotationsByPage[String(pageNumber)] || []}
                    isDrawingActive={isDrawingActive}
                    brush={brush}
                    onAddStroke={(stroke) => onAddStroke(String(pageNumber), stroke)}
                    onEraseStroke={(strokeId) => onEraseStroke(String(pageNumber), strokeId)}
                  />
                  {pageAnswerAreas.map((area) => (
                    <AnswerAreaOverlay
                      key={area.id}
                      area={area}
                      pageWidth={width}
                      pageHeight={height}
                      readerTheme={readerTheme}
                      brush={brush}
                      isReadOnly={isReadOnly}
                      isGlobalDrawing={isDrawingActive}
                      onChange={(id, patch) => onUpdateAnswerArea?.(id, patch)}
                      onDelete={(id) => onDeleteAnswerArea?.(id)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
