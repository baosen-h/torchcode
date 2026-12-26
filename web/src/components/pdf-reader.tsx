"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { ChevronDown, ChevronRight, LayoutGrid, ListTree } from "lucide-react";
import { apiRequestHeaders } from "@/lib/api";
import type { AnswerArea, DrawingStroke, ReaderTheme, TextHighlight } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import {
  columnBounds,
  computeSplicedLayout,
  mapExpandedYToOriginal,
  mapOriginalRectToExpanded,
  mapOriginalYToExpanded,
  renderSplicedPdfToCanvas,
  type SpliceColumn,
  type SplicedPageLayout,
} from "@/lib/pdf-splice";
import { SplicedGapOverlay, type AnswerAreaResizeMeta } from "./document-answer-area";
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
  baseHeight: number;
  height: number;
  marginLeft: number;
  marginRight: number;
};

function pageBoxesEqual(a: PageOverlayBox[], b: PageOverlayBox[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.pageNumber !== y.pageNumber ||
      x.top !== y.top ||
      x.left !== y.left ||
      x.width !== y.width ||
      x.baseHeight !== y.baseHeight ||
      x.height !== y.height ||
      x.marginLeft !== y.marginLeft ||
      x.marginRight !== y.marginRight
    ) {
      return false;
    }
  }
  return true;
}

type SidebarTab = "thumbnails" | "outline";

export type PdfReaderHandle = {
  viewer: PDFViewer;
  setFitWidth: () => void;
  setFitPage: () => void;
  rotateClockwise: () => void;
  goToPage: (page: number) => void;
  getCurrentPageCanvas: () => HTMLCanvasElement | null;
  renderPageCanvas: (pageNumber: number) => Promise<HTMLCanvasElement | null>;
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
  onUpdateAnswerArea?: (id: string, patch: Partial<AnswerArea>, meta?: AnswerAreaResizeMeta) => void;
  onDeleteAnswerArea?: (id: string) => void;
  isPickingSplit?: boolean;
  splitColumn?: SpliceColumn;
  onPickSplitLine?: (pageNumber: number, cutY: number) => void;
  readerTheme?: ReaderTheme;
  isDrawingActive: boolean;
  brush: DrawingBrushState;
  onAddStroke: (pageKey: string, stroke: DrawingStroke) => void;
  onEraseStroke: (pageKey: string, strokeId: string) => void;
  onReplaceStrokes?: (pageKey: string, removeIds: string[], replacements: DrawingStroke[]) => void;
  onStrokeRefined?: (label: string) => void;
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

function SplicedPdfPageCanvas({
  pageNumber,
  viewerHostRef,
  layout,
  renderTick,
}: {
  pageNumber: number;
  viewerHostRef: React.RefObject<HTMLDivElement | null>;
  layout: SplicedPageLayout;
  renderTick: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const draw = () => {
      const dst = canvasRef.current;
      const host = viewerHostRef.current;
      if (!dst || !host) return;
      const src = host.querySelector<HTMLCanvasElement>(`.page[data-page-number="${pageNumber}"] canvas`);
      if (src && src.width > 0 && src.height > 0) {
        renderSplicedPdfToCanvas(src, dst, layout);
      }
    };
    const frame = window.requestAnimationFrame(draw);
    const timer = window.setTimeout(draw, 180);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [pageNumber, viewerHostRef, layout, renderTick]);

  return <canvas ref={canvasRef} className="pdf-spliced-canvas" aria-hidden="true" />;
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
  isPickingSplit = false,
  splitColumn = "full",
  onPickSplitLine,
  readerTheme = "day",
  isDrawingActive,
  brush,
  onAddStroke,
  onEraseStroke,
  onReplaceStrokes,
  onStrokeRefined,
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
  const [globalRenderTick, setGlobalRenderTick] = useState(0);
  const [pageRenderTicks, setPageRenderTicks] = useState<Record<number, number>>({});
  const [hoverSplit, setHoverSplit] = useState<{ pageNumber: number; yNorm: number } | null>(null);
  const syncRafRef = useRef<number | null>(null);
  const { t } = useLanguage();

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, TextHighlight[]>();
    for (const hl of highlights) {
      if (!hl.rects.length) continue;
      const list = map.get(hl.page);
      if (list) list.push(hl);
      else map.set(hl.page, [hl]);
    }
    return map;
  }, [highlights]);

  const emptyLayout = useMemo(() => computeSplicedLayout([]), []);

  const layoutByPage = useMemo(() => {
    const grouped = new Map<number, AnswerArea[]>();
    for (const area of answerAreas) {
      const list = grouped.get(area.page);
      if (list) list.push(area);
      else grouped.set(area.page, [area]);
    }
    const layouts = new Map<number, SplicedPageLayout>();
    for (const [pageNum, list] of grouped.entries()) {
      layouts.set(pageNum, computeSplicedLayout(list));
    }
    return layouts;
  }, [answerAreas]);

  const layoutByPageRef = useRef(layoutByPage);
  useEffect(() => {
    layoutByPageRef.current = layoutByPage;
  }, [layoutByPage]);

  const syncSplicedTextLayer = useCallback(
    (pageEl: HTMLElement, layout: SplicedPageLayout | undefined, baseHeight: number, pageWidth: number) => {
      const textLayer = pageEl.querySelector<HTMLElement>(".textLayer");
      if (!textLayer) return;
      const hasSplice = Boolean(layout && layout.gaps.length > 0 && layout.totalScale > 1.0001 && baseHeight > 20);
      const items = textLayer.querySelectorAll<HTMLElement>("span, br");
      if (!hasSplice || !layout) {
        if (textLayer.dataset.spliced === "1") {
          for (const node of items) {
            if (node.style.translate) node.style.translate = "";
          }
          delete textLayer.dataset.spliced;
        }
        return;
      }
      textLayer.dataset.spliced = "1";
      const expandedHeight = baseHeight * layout.totalScale;
      for (const node of items) {
        if (node.classList.contains("endOfContent")) continue;
        const rawTop = node.style.top;
        if (!rawTop) continue;
        let origY = 0;
        if (rawTop.endsWith("%")) {
          origY = Number.parseFloat(rawTop) / 100;
        } else if (rawTop.endsWith("px")) {
          origY = Number.parseFloat(rawTop) / baseHeight;
        } else {
          continue;
        }
        if (!Number.isFinite(origY)) continue;

        const rawLeft = node.style.left;
        let origX = 0.25;
        if (rawLeft?.endsWith("%")) {
          origX = Number.parseFloat(rawLeft) / 100;
        } else if (rawLeft?.endsWith("px") && pageWidth > 0) {
          origX = Number.parseFloat(rawLeft) / pageWidth;
        }
        if (!Number.isFinite(origX)) origX = 0.25;

        const origYPx = origY * baseHeight;
        const newYPx = mapOriginalYToExpanded(origY, origX, layout) * expandedHeight;
        const deltaPx = newYPx - origYPx;
        const nextTranslate = Math.abs(deltaPx) > 0.4 ? `0px ${deltaPx.toFixed(2)}px` : "";
        if (node.style.translate !== nextTranslate) {
          node.style.translate = nextTranslate;
        }
      }
    },
    [],
  );

  const syncSplicedAnnotationLayer = useCallback(
    (pageEl: HTMLElement, layout: SplicedPageLayout | undefined, baseHeight: number, pageWidth: number) => {
      const annotationLayer = pageEl.querySelector<HTMLElement>(".annotationLayer");
      if (!annotationLayer) return;
      const hasSplice = Boolean(layout && layout.gaps.length > 0 && layout.totalScale > 1.0001 && baseHeight > 20);
      const items = annotationLayer.querySelectorAll<HTMLElement>(":scope > section, :scope > .popupWrapper");
      if (!hasSplice || !layout) {
        if (annotationLayer.dataset.spliced === "1") {
          for (const node of items) {
            if (node.style.translate) node.style.translate = "";
          }
          delete annotationLayer.dataset.spliced;
        }
        return;
      }
      annotationLayer.dataset.spliced = "1";
      const expandedHeight = baseHeight * layout.totalScale;
      for (const node of items) {
        // offsetTop/offsetLeft always reflect un-translated layout coordinates (immune to CSS translate & calc())
        let origY = (node.offsetTop + node.offsetHeight * 0.5) / baseHeight;
        if (!Number.isFinite(origY) || (node.offsetTop === 0 && node.offsetHeight === 0)) {
          const rawTop = node.style.top;
          if (rawTop?.endsWith("%")) origY = Number.parseFloat(rawTop) / 100;
          else if (rawTop?.endsWith("px")) origY = Number.parseFloat(rawTop) / baseHeight;
          else continue;
        }
        if (!Number.isFinite(origY)) continue;

        let origX = pageWidth > 0 ? (node.offsetLeft + node.offsetWidth * 0.5) / pageWidth : 0.25;
        if (!Number.isFinite(origX) || (node.offsetLeft === 0 && node.offsetWidth === 0)) {
          const rawLeft = node.style.left;
          if (rawLeft?.endsWith("%")) origX = Number.parseFloat(rawLeft) / 100;
          else if (rawLeft?.endsWith("px") && pageWidth > 0) origX = Number.parseFloat(rawLeft) / pageWidth;
          else origX = 0.25;
        }

        const origYPx = origY * baseHeight;
        const newYPx = mapOriginalYToExpanded(origY, origX, layout) * expandedHeight;
        const deltaPx = newYPx - origYPx;
        const nextTranslate = Math.abs(deltaPx) > 0.4 ? `0px ${deltaPx.toFixed(2)}px` : "";
        if (node.style.translate !== nextTranslate) {
          node.style.translate = nextTranslate;
        }
      }
    },
    [],
  );

  // Compute React-owned overlay boxes without portaling into PDF.js-managed DOM nodes (100% crash-free on unmount)
  const syncPageBoxes = useCallback(() => {
    const scrollRoot = container.current;
    const viewerHost = viewerHostRef.current;
    if (!scrollRoot || !viewerHost) return;
    const nodes = Array.from(viewerHost.querySelectorAll<HTMLElement>(".page[data-page-number]"));
    const layouts = layoutByPageRef.current;

    // First pass: apply bottom spacing via CSS variable so subsequent PDF.js pages NEVER overlap a spliced page,
    // toggle spliced class so the underlay canvas sits cleanly behind .textLayer, and shift .textLayer spans to match.
    for (const el of nodes) {
      const pageNumber = Number(el.dataset.pageNumber);
      const baseHeight = el.clientHeight;
      const pageWidth = el.clientWidth;
      const layout = layouts.get(pageNumber);
      const hasSplice = Boolean(layout && layout.gaps.length > 0 && layout.totalScale > 1.0001 && baseHeight > 20);
      const extraPx = hasSplice && layout ? Math.round(baseHeight * (layout.totalScale - 1)) : 0;
      const desiredMargin = extraPx > 0 ? `${extraPx + 20}px` : "";
      if (el.style.getPropertyValue("--pdf-splice-margin-bottom") !== desiredMargin) {
        if (desiredMargin) {
          el.style.setProperty("--pdf-splice-margin-bottom", desiredMargin);
        } else {
          el.style.removeProperty("--pdf-splice-margin-bottom");
        }
      }
      el.classList.toggle("is-spliced-page", hasSplice);
      if (hasSplice || el.querySelector('.textLayer[data-spliced="1"]')) {
        syncSplicedTextLayer(el, layout, baseHeight, pageWidth);
      }
      if (hasSplice || el.querySelector('.annotationLayer[data-spliced="1"]')) {
        syncSplicedAnnotationLayer(el, layout, baseHeight, pageWidth);
      }
    }

    // Second pass: read final offsetTop/Left after layout flow so every page overlay aligns pixel-perfectly
    const baseTop = viewerHost.offsetTop;
    const baseLeft = viewerHost.offsetLeft;
    const stageWidth = Math.max(scrollRoot.clientWidth, viewerHost.clientWidth);
    const next: PageOverlayBox[] = [];
    for (const el of nodes) {
      const pageNumber = Number(el.dataset.pageNumber);
      const width = el.clientWidth;
      const baseHeight = el.clientHeight;
      if (Number.isInteger(pageNumber) && pageNumber >= 1 && width > 20 && baseHeight > 20) {
        const layout = layouts.get(pageNumber);
        const totalScale = layout ? layout.totalScale : 1;
        const left = baseLeft + el.offsetLeft;
        const marginLeft = Math.max(0, Math.min(360, Math.floor(left - 8)));
        const marginRight = Math.max(0, Math.min(360, Math.floor(stageWidth - (left + width) - 8)));
        next.push({
          pageNumber,
          top: baseTop + el.offsetTop,
          left,
          width,
          baseHeight,
          height: Math.round(baseHeight * totalScale),
          marginLeft,
          marginRight,
        });
      }
    }
    setPageBoxes((prev) => (pageBoxesEqual(prev, next) ? prev : next));
  }, [syncSplicedAnnotationLayer, syncSplicedTextLayer]);

  const scheduleSyncPageBoxes = useCallback(() => {
    if (syncRafRef.current !== null) return;
    syncRafRef.current = window.requestAnimationFrame(() => {
      syncRafRef.current = null;
      syncPageBoxes();
    });
  }, [syncPageBoxes]);

  useEffect(() => {
    scheduleSyncPageBoxes();
  }, [layoutByPage, scheduleSyncPageBoxes]);

  useEffect(() => {
    return () => {
      if (syncRafRef.current !== null) {
        window.cancelAnimationFrame(syncRafRef.current);
        syncRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const scrollRoot = container.current;
    if (!scrollRoot || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(scheduleSyncPageBoxes);
    observer.observe(scrollRoot);
    return () => observer.disconnect();
  }, [scheduleSyncPageBoxes]);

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
        viewer: viewerHostRef.current ?? undefined,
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
        renderPageCanvas: async (pageNumber: number) => {
          if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > document.numPages) {
            return null;
          }
          const live = viewerHostRef.current?.querySelector<HTMLCanvasElement>(
            `.page[data-page-number="${pageNumber}"] canvas`,
          );
          if (live && live.width > 0 && live.height > 0) {
            return live;
          }
          try {
            const page = await document.getPage(pageNumber);
            const viewport = page.getViewport({ scale: 1.75 });
            const offscreen = window.document.createElement("canvas");
            offscreen.width = Math.round(viewport.width);
            offscreen.height = Math.round(viewport.height);
            const ctx = offscreen.getContext("2d");
            if (!ctx) return null;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, offscreen.width, offscreen.height);
            await page.render({ canvasContext: ctx, canvas: offscreen, viewport }).promise;
            return offscreen;
          } catch {
            return null;
          }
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
              setGlobalRenderTick((n) => n + 1);
              scheduleSyncPageBoxes();
            },
            { signal },
          );
          bus.on(
            "pagerendered",
            (evt: { pageNumber?: number }) => {
              const p = evt?.pageNumber;
              if (typeof p === "number" && layoutByPageRef.current.has(p)) {
                setPageRenderTicks((prev) => ({ ...prev, [p]: (prev[p] ?? 0) + 1 }));
              }
              scheduleSyncPageBoxes();
            },
            { signal },
          );
          bus.on(
            "textlayerrendered",
            () => {
              scheduleSyncPageBoxes();
            },
            { signal },
          );
          bus.on(
            "annotationlayerrendered",
            () => {
              scheduleSyncPageBoxes();
            },
            { signal },
          );
          bus.on(
            "rotationchanging",
            () => {
              setGlobalRenderTick((n) => n + 1);
              scheduleSyncPageBoxes();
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
  }, [url, initialPage, initialZoom, onView, onReady, scheduleSyncPageBoxes, syncPageBoxes]);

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
          {/* Underlay stage (z-index: 1, BEHIND .pdfViewer at z-index: 2) holds opaque spliced PDF canvases so .textLayer stays visible & selectable above */}
          <div className="pdf-splice-underlay-stage" aria-hidden="true">
            {pageBoxes.map(({ pageNumber, top, left, width, height }) => {
              const layout = layoutByPage.get(pageNumber);
              if (!layout || layout.gaps.length === 0) return null;
              return (
                <div
                  key={`splice-underlay-${pageNumber}`}
                  className="pdf-splice-underlay-box"
                  style={{ top, left, width, height }}
                >
                  <SplicedPdfPageCanvas
                    pageNumber={pageNumber}
                    viewerHostRef={viewerHostRef}
                    layout={layout}
                    renderTick={globalRenderTick + (pageRenderTicks[pageNumber] ?? 0)}
                  />
                </div>
              );
            })}
          </div>
          {/* React-owned overlay stage (sibling of .pdfViewer) — never portals into PDF.js DOM */}
          <div className="pdf-drawing-stage">
            {pageBoxes.map(({ pageNumber, top, left, width, baseHeight, height, marginLeft, marginRight }) => {
              const pageKey = String(pageNumber);
              const pageStrokes = annotationsByPage[pageKey] || [];
              const pageHighlights = highlightsByPage.get(pageNumber) ?? [];
              const layout = layoutByPage.get(pageNumber) ?? emptyLayout;
              const hasSplice = layout.gaps.length > 0;
              const isNearCurrent = Math.abs(pageNumber - currentPage) <= 3;
              const hasContent = pageStrokes.length > 0 || pageHighlights.length > 0 || hasSplice;
              if (!isNearCurrent && !hasContent && !isPickingSplit) return null;
              const splitPreviewBounds = columnBounds(splitColumn);
              return (
                <div
                  key={`draw-box-${pageNumber}`}
                  className={`pdf-drawing-page-box ${hasSplice ? "is-spliced" : ""}`}
                  style={{ top, left, width, height }}
                >
                  {pageHighlights.length > 0 && (
                    <div className="pdf-highlight-layer" data-reader-theme={readerTheme}>
                      {pageHighlights.map((hl) =>
                        hl.rects.map((rawRect, idx) => {
                          const [rx, ry, rw, rh] = hasSplice
                            ? mapOriginalRectToExpanded(rawRect, layout)
                            : rawRect;
                          return (
                            <button
                              key={`${hl.id}-${idx}`}
                              type="button"
                              className={`pdf-highlight-rect color-${hl.color} ${activeHighlightId === hl.id ? "is-active" : ""}`}
                              style={{
                                left: `${rx * 100}%`,
                                top: `${ry * 100}%`,
                                width: `${rw * 100}%`,
                                height: `${rh * 100}%`,
                                pointerEvents: isDrawingActive || isPickingSplit ? "none" : "auto",
                              }}
                              title={hl.note ? hl.note : hl.quote}
                              aria-label={hl.note ? hl.note : hl.quote}
                              onClick={() => onSelectHighlight?.(hl.id)}
                            />
                          );
                        }),
                      )}
                    </div>
                  )}
                  {(isDrawingActive || pageStrokes.length > 0) && (
                    <PageDrawingLayer
                      width={width}
                      height={height}
                      marginLeft={marginLeft}
                      marginRight={marginRight}
                      strokes={pageStrokes}
                      isDrawingActive={isDrawingActive && !isPickingSplit}
                      brush={brush}
                      onAddStroke={(stroke) => onAddStroke(pageKey, stroke)}
                      onEraseStroke={(strokeId) => onEraseStroke(pageKey, strokeId)}
                      onReplaceStrokes={(removeIds, replacements) => onReplaceStrokes?.(pageKey, removeIds, replacements)}
                      onStrokeRefined={onStrokeRefined}
                    />
                  )}
                  {layout.gaps.map((gap) => (
                    <SplicedGapOverlay
                      key={gap.area.id}
                      gap={gap}
                      basePageHeight={baseHeight}
                      readerTheme={readerTheme}
                      isReadOnly={isReadOnly}
                      isGlobalDrawing={isDrawingActive || isPickingSplit}
                      onChange={(id, patch, meta) => onUpdateAnswerArea?.(id, patch, meta)}
                      onDelete={(id) => onDeleteAnswerArea?.(id)}
                    />
                  ))}
                  {isPickingSplit && (
                    <div
                      className="pdf-split-picker-layer"
                      onPointerMove={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        const yNorm = Math.max(0.03, Math.min(0.97, (event.clientY - rect.top) / rect.height));
                        setHoverSplit({ pageNumber, yNorm });
                      }}
                      onPointerLeave={() => setHoverSplit((prev) => (prev?.pageNumber === pageNumber ? null : prev))}
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        const expX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
                        const expY = Math.max(0.03, Math.min(0.97, (event.clientY - rect.top) / rect.height));
                        const origCutY = mapExpandedYToOriginal(expY, expX, layout);
                        setHoverSplit(null);
                        onPickSplitLine?.(pageNumber, origCutY);
                      }}
                    >
                      {hoverSplit?.pageNumber === pageNumber && (
                        <div
                          className="pdf-split-guide"
                          style={{
                            top: `${hoverSplit.yNorm * 100}%`,
                            left: `${splitPreviewBounds.x * 100}%`,
                            width: `${splitPreviewBounds.width * 100}%`,
                          }}
                        >
                          <span>{t("点击此处切开 PDF 并插入空白答题区")}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
