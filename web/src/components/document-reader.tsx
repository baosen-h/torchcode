"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlignLeft,
  ArrowDownToLine,
  ArrowLeft,
  Bot,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileDown,
  FileText,
  FolderKanban,
  Highlighter,
  Loader2,
  Maximize,
  Minimize,
  Minus,
  MoreHorizontal,
  PanelLeft,
  PenTool,
  Plus,
  RotateCw,
  ScanLine,
  Sparkles,
  SquarePen,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import {
  cacheReadingPosition,
  documentCollection,
  documentContentUrl,
  documentTitle,
  loadDocumentPreview,
  restoreReadingPosition,
  type AnswerArea,
  type AnswerAreaPaper,
  type DocumentAnnotations,
  type DocumentPreview,
  type DocumentProblemSource,
  type DocumentProjectSource,
  type DrawingStroke,
  type HighlightColor,
  type ReaderTheme,
  type ReadingPosition,
  type StoredDocument,
  type TextHighlight,
} from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { useAppTheme } from "@/lib/theme";
import {
  columnBounds,
  computeSplicedLayout,
  mapExpandedYToOriginal,
  remapPageStrokesBetweenLayouts,
} from "@/lib/pdf-splice";
import { SplicedGapOverlay, type AnswerAreaResizeMeta } from "./document-answer-area";
import { DrawingToolPanel, PageDrawingLayer, type DrawingBrushState } from "./document-drawing-panel";
import type { DocumentFocusedSelection } from "./document-web-ai-modal";
import { MarkdownContent } from "./markdown-content";
import type { PdfReaderHandle } from "./pdf-reader";
import { DialogLoading } from "./loading-state";
import {
  computeSelectionToolbarCoords,
  SelectionFloatingToolbar,
} from "./selection-toolbar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Slider,
  Tip,
} from "./primitives";
import { ErrorNotice } from "./ui";

const READER_THEME_KEY = "torchcode:reader:theme";
const READER_TYPO_KEY = "torchcode:reader:typo";
type ReaderTypo = { lineHeight: number; maxWidth: number; serif: boolean };
const DEFAULT_TYPO: ReaderTypo = { lineHeight: 1.78, maxWidth: 820, serif: false };

function readStoredTheme(): ReaderTheme {
  try {
    const raw = window.localStorage.getItem(READER_THEME_KEY);
    if (raw === "day" || raw === "sepia" || raw === "night" || raw === "midnight") return raw;
  } catch { /* optional */ }
  return "night";
}

function readStoredTypo(): ReaderTypo {
  try {
    const raw = JSON.parse(window.localStorage.getItem(READER_TYPO_KEY) || "null");
    if (raw && typeof raw.lineHeight === "number" && typeof raw.maxWidth === "number") {
      return { lineHeight: raw.lineHeight, maxWidth: raw.maxWidth, serif: Boolean(raw.serif) };
    }
  } catch { /* optional */ }
  return DEFAULT_TYPO;
}

function createHighlightId(): string {
  return `hl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createAnswerAreaId(): string {
  return `aa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function captureSelectionRects(
  isNativePdf: boolean,
  fallbackPage: number,
  articleEl: HTMLElement | null,
  answerAreas: AnswerArea[] = [],
): { page: number; rects: [number, number, number, number][] } {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return { page: fallbackPage, rects: [] };
  const range = sel.getRangeAt(0);
  const rawRects = Array.from(range.getClientRects()).filter((r) => r.width >= 2 && r.height >= 2);
  if (!rawRects.length) return { page: fallbackPage, rects: [] };

  let targetEl: HTMLElement | null = null;
  let page = fallbackPage;
  if (isNativePdf) {
    const anchor = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const pageEl = anchor?.closest<HTMLElement>(".page[data-page-number]") ?? null;
    if (pageEl) {
      targetEl = pageEl;
      const parsed = Number(pageEl.dataset.pageNumber);
      if (Number.isInteger(parsed) && parsed >= 1) page = parsed;
    }
  } else {
    targetEl = articleEl;
    page = 1;
  }
  if (!targetEl) return { page, rects: [] };
  const bounds = targetEl.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return { page, rects: [] };

  const pageAreas = isNativePdf ? answerAreas.filter((a) => a.page === page) : [];
  const spliceLayout = pageAreas.length ? computeSplicedLayout(pageAreas) : null;
  const isSpliced = Boolean(spliceLayout && spliceLayout.gaps.length > 0 && spliceLayout.totalScale > 1.0001);
  const expandedHeight = isSpliced && spliceLayout ? bounds.height * spliceLayout.totalScale : bounds.height;

  const normalized: [number, number, number, number][] = [];
  for (const r of rawRects) {
    const x = Math.max(0, Math.min(1, (r.left - bounds.left) / bounds.width));
    const w = Math.max(0, Math.min(1 - x, r.width / bounds.width));
    let y: number;
    let h: number;
    if (isSpliced && spliceLayout) {
      const expY = Math.max(0, Math.min(1, (r.top - bounds.top) / expandedHeight));
      const origY = mapExpandedYToOriginal(expY, x + w * 0.5, spliceLayout);
      y = Math.max(0, Math.min(1, origY));
      h = Math.max(0, Math.min(1 - y, r.height / bounds.height));
    } else {
      y = Math.max(0, Math.min(1, (r.top - bounds.top) / bounds.height));
      h = Math.max(0, Math.min(1 - y, r.height / bounds.height));
    }
    if (w < 0.002 || h < 0.002) continue;
    // Merge adjacent boxes on the same text line
    const prev = normalized[normalized.length - 1];
    if (prev && Math.abs(prev[1] - y) < 0.008 && Math.abs(prev[3] - h) < 0.01 && x <= prev[0] + prev[2] + 0.012) {
      const right = Math.max(prev[0] + prev[2], x + w);
      prev[0] = Math.min(prev[0], x);
      prev[2] = right - prev[0];
      prev[3] = Math.max(prev[3], h);
    } else {
      normalized.push([x, y, w, h]);
    }
  }
  return { page, rects: normalized.slice(0, 120) };
}

type Heading = { id: string; label: string; level: number };
type ExtractedText = { text: string; truncated: boolean };
const PdfReader = dynamic(() => import("./pdf-reader").then((module) => module.PdfReader), { ssr: false });
const DocumentNotesPanel = dynamic(() => import("./document-notes-panel").then((module) => module.DocumentNotesPanel));
const DocumentWebAiModal = dynamic(
  () => import("./document-web-ai-modal").then((module) => module.DocumentWebAiModal),
  { loading: DialogLoading },
);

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
  const { theme: appTheme } = useAppTheme();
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
  const [selectionPopover, setSelectionPopover] = useState<{
    quote: string;
    page: number;
    left: number;
    top: number;
  } | null>(null);
  const [zoom, setZoom] = useState(initialPosition.zoom);
  const pendingPosition = useRef<ReadingPosition | undefined>(undefined);
  const saveTimer = useRef<number | undefined>(undefined);
  const [readerTheme, setReaderTheme] = useState<ReaderTheme>(() =>
    typeof window !== "undefined" ? readStoredTheme() : "night",
  );
  const [typo, setTypo] = useState<ReaderTypo>(() =>
    typeof window !== "undefined" ? readStoredTypo() : DEFAULT_TYPO,
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isNavOpen, setIsNavOpen] = useState(false);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [downloadError, setDownloadError] = useState("");
  const [progressError, setProgressError] = useState("");

  // Painting / drawing + text highlights & margin notes + expandable answer areas state
  const [isDrawingOpen, setIsDrawingOpen] = useState(false);
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [isAnswerMenuOpen, setIsAnswerMenuOpen] = useState(false);
  const [isPickingSplit, setIsPickingSplit] = useState(false);
  const [answerColPreset, setAnswerColPreset] = useState<"full" | "left" | "right">("full");
  const [answerInitHeight, setAnswerInitHeight] = useState(0.24);
  const [answerPaper, setAnswerPaper] = useState<AnswerAreaPaper>("blank");
  const [isWebAiOpen, setIsWebAiOpen] = useState(false);
  const [webAiSelection, setWebAiSelection] = useState<DocumentFocusedSelection | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportProgress, setExportProgress] = useState("");
  const [focusedHighlightId, setFocusedHighlightId] = useState("");
  const [brush, setBrushState] = useState<DrawingBrushState>({
    tool: "pen",
    color: "#3b82f6",
    size: 4,
    smartInk: true,
    autoText: true,
    showCandidateBar: true,
    handwritingLang: "zh-Hans",
    handwritingFont: "handwriting",
  });
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem("torchcode:drawing:prefs") || "null");
      if (saved && typeof saved === "object") {
        window.requestAnimationFrame(() => {
          setBrushState((prev) => ({
            ...prev,
            smartInk: typeof saved.smartInk === "boolean" ? saved.smartInk : prev.smartInk,
            autoText: typeof saved.autoText === "boolean" ? saved.autoText : prev.autoText,
            showCandidateBar: typeof saved.showCandidateBar === "boolean" ? saved.showCandidateBar : prev.showCandidateBar,
            handwritingLang: saved.handwritingLang === "en" || saved.handwritingLang === "zh-Hans" ? saved.handwritingLang : prev.handwritingLang,
            handwritingFont:
              saved.handwritingFont === "handwriting" || saved.handwritingFont === "serif" || saved.handwritingFont === "sans" || saved.handwritingFont === "mono"
                ? saved.handwritingFont
                : prev.handwritingFont,
          }));
        });
      }
    } catch { /* ignore storage errors */ }
  }, []);
  const setBrush = useCallback((next: DrawingBrushState) => {
    setBrushState(next);
    try {
      window.localStorage.setItem(
        "torchcode:drawing:prefs",
        JSON.stringify({
          smartInk: next.smartInk,
          autoText: next.autoText,
          showCandidateBar: next.showCandidateBar,
          handwritingLang: next.handwritingLang,
          handwritingFont: next.handwritingFont,
        }),
      );
    } catch { /* ignore storage errors */ }
  }, []);
  const [refineHint, setRefineHint] = useState("");
  const refineHintTimerRef = useRef<number | undefined>(undefined);
  const flashRefineHint = useCallback((label: string) => {
    setRefineHint(label);
    if (refineHintTimerRef.current) window.clearTimeout(refineHintTimerRef.current);
    refineHintTimerRef.current = window.setTimeout(() => setRefineHint(""), 2400);
  }, []);
  const [annotations, setAnnotations] = useState<Record<string, DrawingStroke[]>>({});
  const [highlights, setHighlights] = useState<TextHighlight[]>([]);
  const [answerAreas, setAnswerAreas] = useState<AnswerArea[]>([]);
  const annotationsRef = useRef<Record<string, DrawingStroke[]>>({});
  const highlightsRef = useRef<TextHighlight[]>([]);
  const answerAreasRef = useRef<AnswerArea[]>([]);
  const [undoStack, setUndoStack] = useState<Record<string, DrawingStroke[]>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<string, DrawingStroke[]>[]>([]);
  const [annotationStatus, setAnnotationStatus] = useState("");
  const hasPendingAnnotationSaveRef = useRef(false);
  const annotationTimerRef = useRef<number | undefined>(undefined);
  const [articleSize, setArticleSize] = useState({ width: 0, height: 0, marginLeft: 0, marginRight: 0 });
  const hasSelectionPopoverRef = useRef(false);
  useEffect(() => {
    hasSelectionPopoverRef.current = selectionPopover !== null;
  }, [selectionPopover]);

  function updateReaderTheme(next: ReaderTheme) {
    setReaderTheme(next);
    try { window.localStorage.setItem(READER_THEME_KEY, next); } catch { /* optional */ }
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setReaderTheme((prev) => {
        if (prev === "sepia" || prev === "midnight") return prev;
        return appTheme === "light" ? "day" : "night";
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [appTheme]);

  function updateTypo(patch: Partial<ReaderTypo>) {
    setTypo((prev) => {
      const next = { ...prev, ...patch };
      try { window.localStorage.setItem(READER_TYPO_KEY, JSON.stringify(next)); } catch { /* optional */ }
      return next;
    });
  }

  const isPdf = item.format === "pdf" || item.format === "doc";
  const previewError = item.format === "doc" ? item.preview_error : "";
  const isLoading = !isPdf && !preview && !error;
  const isNativePdf = isPdf && !isTextView;
  const activePageKey = isNativePdf ? String(pdfPage) : "text";
  const activePageNumber = isNativePdf ? pdfPage : 1;
  const activePageStrokes = useMemo(() => annotations[activePageKey] || [], [annotations, activePageKey]);
  const currentPageAnswerAreas = useMemo(
    () => answerAreas.filter((area) => (!isNativePdf ? true : area.page === pdfPage)),
    [answerAreas, isNativePdf, pdfPage],
  );
  const activePageAnswerAreaCount = currentPageAnswerAreas.length;

  // Load saved annotations, highlights & answer areas for this document
  useEffect(() => {
    const controller = new AbortController();
    void api<DocumentAnnotations>(`/documents/${item.id}/annotations`, { signal: controller.signal, cache: "no-store" })
      .then((res) => {
        if (!controller.signal.aborted && res) {
          const loadedPages = res.pages || {};
          const loadedHighlights = res.highlights || [];
          const loadedAnswerAreas = res.answer_areas || [];
          annotationsRef.current = loadedPages;
          highlightsRef.current = loadedHighlights;
          answerAreasRef.current = loadedAnswerAreas;
          setAnnotations(loadedPages);
          setHighlights(loadedHighlights);
          setAnswerAreas(loadedAnswerAreas);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [item.id]);

  const flushAnnotations = useCallback(() => {
    if (!hasPendingAnnotationSaveRef.current || isReadOnly) return;
    hasPendingAnnotationSaveRef.current = false;
    void api(`/documents/${item.id}/annotations`, {
      method: "PUT",
      body: JSON.stringify({
        pages: annotationsRef.current,
        highlights: highlightsRef.current,
        answer_areas: answerAreasRef.current,
      }),
      keepalive: true,
    })
      .then(() => setAnnotationStatus(t("批注与涂鸦已保存")))
      .catch(() => setAnnotationStatus(t("批注暂未保存，请检查连接。")));
  }, [item.id, isReadOnly, t]);

  const scheduleAnnotationSave = useCallback(() => {
    if (isReadOnly) return;
    hasPendingAnnotationSaveRef.current = true;
    setAnnotationStatus(t("正在保存批注…"));
    window.clearTimeout(annotationTimerRef.current);
    annotationTimerRef.current = window.setTimeout(flushAnnotations, 600);
  }, [flushAnnotations, isReadOnly, t]);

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
        annotationsRef.current = next;
        setUndoStack((stack) => [...stack.slice(-39), prev]);
        setRedoStack([]);
        scheduleAnnotationSave();
        return next;
      });
    },
    [scheduleAnnotationSave],
  );

  const commitHighlights = useCallback(
    (updater: (prev: TextHighlight[]) => TextHighlight[]) => {
      setHighlights((prev) => {
        const next = updater(prev);
        highlightsRef.current = next;
        scheduleAnnotationSave();
        return next;
      });
    },
    [scheduleAnnotationSave],
  );

  const commitAnswerAreasWithStrokeRemap = useCallback(
    (
      targetPage: number,
      updater: (prev: AnswerArea[]) => AnswerArea[],
      upwardGrowByGapId?: Record<string, number>,
    ) => {
      const prevAll = answerAreasRef.current;
      const nextAll = updater(prevAll);
      const oldPageAreas = prevAll.filter((a) => a.page === targetPage);
      const nextPageAreas = nextAll.filter((a) => a.page === targetPage);
      const pageKey = isNativePdf ? String(targetPage) : "text";
      const existingStrokes = annotationsRef.current[pageKey] || [];

      if (existingStrokes.length > 0) {
        const oldLayout = computeSplicedLayout(oldPageAreas);
        const newLayout = computeSplicedLayout(nextPageAreas);
        const remapped = remapPageStrokesBetweenLayouts(
          existingStrokes,
          oldLayout,
          newLayout,
          upwardGrowByGapId,
        );
        const nextPages = { ...annotationsRef.current, [pageKey]: remapped };
        annotationsRef.current = nextPages;
        setAnnotations(nextPages);
      }

      answerAreasRef.current = nextAll;
      setAnswerAreas(nextAll);
      scheduleAnnotationSave();
    },
    [isNativePdf, scheduleAnnotationSave],
  );

  const insertAnswerAreaAt = useCallback(
    (targetPage: number, cutY: number) => {
      if (isReadOnly) return;
      const { x, width } = columnBounds(answerColPreset);
      const height = Math.max(0.08, Math.min(1.5, answerInitHeight));
      const entry: AnswerArea = {
        id: createAnswerAreaId(),
        page: targetPage,
        x,
        y: Math.max(0.03, Math.min(0.97, cutY)),
        width,
        height,
        paper: answerPaper,
        text: "",
        strokes: [],
        collapsed: false,
      };
      commitAnswerAreasWithStrokeRemap(targetPage, (prev) => [...prev, entry]);
      setIsAnswerMenuOpen(false);
      setIsPickingSplit(false);
    },
    [answerColPreset, answerInitHeight, answerPaper, commitAnswerAreasWithStrokeRemap, isReadOnly],
  );

  function insertAnswerArea() {
    const existingOnPage = answerAreasRef.current.filter((a) => a.page === activePageNumber);
    const defaultCut = Math.min(0.82, 0.48 + (existingOnPage.length % 3) * 0.14);
    insertAnswerAreaAt(activePageNumber, defaultCut);
  }

  const handleUpdateAnswerArea = useCallback(
    (id: string, patch: Partial<AnswerArea>, meta?: AnswerAreaResizeMeta) => {
      const target = answerAreasRef.current.find((a) => a.id === id);
      if (!target) return;
      const upwardMap = meta?.upwardGrow ? { [id]: meta.upwardGrow } : undefined;
      commitAnswerAreasWithStrokeRemap(
        target.page,
        (prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)),
        upwardMap,
      );
    },
    [commitAnswerAreasWithStrokeRemap],
  );

  const handleDeleteAnswerArea = useCallback(
    (id: string) => {
      const target = answerAreasRef.current.find((a) => a.id === id);
      if (!target) return;
      commitAnswerAreasWithStrokeRemap(target.page, (prev) => prev.filter((a) => a.id !== id));
    },
    [commitAnswerAreasWithStrokeRemap],
  );

  const handleClearCurrentPageAnswerAreas = useCallback(() => {
    commitAnswerAreasWithStrokeRemap(activePageNumber, (prev) =>
      isNativePdf ? prev.filter((a) => a.page !== pdfPage) : [],
    );
    setIsAnswerMenuOpen(false);
    setIsPickingSplit(false);
  }, [activePageNumber, commitAnswerAreasWithStrokeRemap, isNativePdf, pdfPage]);

  async function handleExportAnnotatedPdf() {
    if (!isPdf || isExportingPdf) return;
    setIsExportingPdf(true);
    setDownloadError("");
    setExportProgress(t("准备导出…"));
    try {
      const { exportAnnotatedPdf } = await import("@/lib/pdf-export");
      await exportAnnotatedPdf({
        document: item,
        annotationsByPage: annotationsRef.current,
        highlights: highlightsRef.current,
        answerAreas: answerAreasRef.current,
        onProgress: (cur, total) => setExportProgress(`${cur}/${total}`),
      });
      setAnnotationStatus(t("已导出带批注 PDF"));
    } catch {
      setDownloadError(t("导出带批注 PDF 失败，请重试。"));
    } finally {
      setIsExportingPdf(false);
      setExportProgress("");
    }
  }

  const renderPageCanvasForAi = useCallback(
    async (page: number) => {
      if (!isNativePdf) return null;
      return (await pdfHandle.current?.renderPageCanvas(page)) ?? null;
    },
    [isNativePdf],
  );

  const fallbackTextForAi = useMemo(() => {
    if (isNativePdf) return "";
    if (isTextView) return extracted?.text ?? "";
    if (!preview) return "";
    if (preview.kind === "html") return preview.value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return preview.value;
  }, [extracted, isNativePdf, isTextView, preview]);

  function addHighlightFromSelection(color: HighlightColor, openNoteEditor = false) {
    if (isReadOnly) return;
    const quote = selectionText.current.trim();
    if (!quote) return;
    const { page, rects } = captureSelectionRects(isNativePdf, pdfPage, articleRef.current, answerAreasRef.current);
    const id = createHighlightId();
    const entry: TextHighlight = {
      id,
      page,
      color,
      quote: quote.slice(0, 4000),
      note: "",
      rects,
      created_at: new Date().toISOString(),
    };
    commitHighlights((prev) => [entry, ...prev]);
    window.getSelection()?.removeAllRanges();
    selectionText.current = "";
    setSelectionPopover(null);
    if (openNoteEditor) {
      setIsDrawingOpen(false);
      setIsNotesOpen(true);
      setFocusedHighlightId(id);
    }
  }

  const handleUpdateHighlight = useCallback(
    (id: string, patch: Partial<Pick<TextHighlight, "note" | "color">>) => {
      commitHighlights((prev) => prev.map((hl) => (hl.id === id ? { ...hl, ...patch } : hl)));
    },
    [commitHighlights],
  );

  const handleDeleteHighlight = useCallback(
    (id: string) => {
      commitHighlights((prev) => prev.filter((hl) => hl.id !== id));
      setFocusedHighlightId((prev) => (prev === id ? "" : prev));
    },
    [commitHighlights],
  );

  const handleClearCurrentPageHighlights = useCallback(() => {
    commitHighlights((prev) =>
      isNativePdf ? prev.filter((hl) => hl.page !== pdfPage) : [],
    );
  }, [commitHighlights, isNativePdf, pdfPage]);

  const handleCreatePageNote = useCallback(() => {
    if (isReadOnly) return;
    const id = createHighlightId();
    const entry: TextHighlight = {
      id,
      page: activePageNumber,
      color: "blue",
      quote: "",
      note: "",
      rects: [],
      created_at: new Date().toISOString(),
    };
    commitHighlights((prev) => [entry, ...prev]);
    setFocusedHighlightId(id);
    return id;
  }, [activePageNumber, commitHighlights, isReadOnly]);

  const handleSelectHighlight = useCallback((id: string) => {
    setIsDrawingOpen(false);
    setIsNotesOpen(true);
    setFocusedHighlightId(id);
  }, []);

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

  const handleReplaceStrokes = useCallback(
    (pageKey: string, removeIds: string[], replacements: DrawingStroke[]) => {
      const removeSet = new Set(removeIds);
      commitAnnotations((prev) => {
        const list = prev[pageKey] || [];
        const kept = list.filter((s) => !removeSet.has(s.id));
        return { ...prev, [pageKey]: [...kept, ...replacements] };
      });
    },
    [commitAnnotations],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setAnnotations((current) => {
        annotationsRef.current = previous;
        setRedoStack((r) => [...r.slice(-39), current]);
        scheduleAnnotationSave();
        return previous;
      });
      return stack.slice(0, -1);
    });
  }, [scheduleAnnotationSave]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      setAnnotations((current) => {
        annotationsRef.current = next;
        setUndoStack((u) => [...u.slice(-39), current]);
        scheduleAnnotationSave();
        return next;
      });
      return stack.slice(0, -1);
    });
  }, [scheduleAnnotationSave]);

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
      if (event.key === "Escape" && (isPickingSplit || isAnswerMenuOpen)) {
        setIsPickingSplit(false);
        setIsAnswerMenuOpen(false);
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
  }, [isDrawingOpen, isPickingSplit, isAnswerMenuOpen, handleUndo, handleRedo]);

  useEffect(() => {
    if (isPdf || isLoading || hasRestoredScroll.current || !viewport.current) return;
    viewport.current.scrollTop = initialPosition.scroll_top;
    hasRestoredScroll.current = true;
  }, [isPdf, isLoading, initialPosition]);

  const captureDocumentSelection = useCallback(() => {
    if (isDrawingOpen || isPickingSplit) {
      setSelectionPopover(null);
      return;
    }
    const selected = window.getSelection();
    if (
      !selected ||
      selected.isCollapsed ||
      selected.rangeCount === 0 ||
      !selected.anchorNode ||
      !selected.focusNode ||
      !viewport.current?.contains(selected.anchorNode) ||
      !viewport.current?.contains(selected.focusNode)
    ) {
      selectionText.current = "";
      setSelectionPopover(null);
      return;
    }
    // Ignore selections inside inputs/textareas (e.g. inline answer area editors)
    const anchorEl =
      selected.anchorNode instanceof Element
        ? selected.anchorNode
        : selected.anchorNode.parentElement;
    if (anchorEl?.closest("input, textarea, [contenteditable='true']")) {
      setSelectionPopover(null);
      return;
    }
    const quote = selected.toString().trim();
    if (!quote) {
      selectionText.current = "";
      setSelectionPopover(null);
      return;
    }
    const range = selected.getRangeAt(0);
    const { page } = captureSelectionRects(isNativePdf, pdfPage, articleRef.current);
    const coords = computeSelectionToolbarCoords(range, isReadOnly ? 230 : 395);
    selectionText.current = quote;
    setSelectionPopover({ quote, page, left: coords.left, top: coords.top });
  }, [isDrawingOpen, isNativePdf, isPickingSplit, isReadOnly, pdfPage]);

  useEffect(() => {
    const dismissSelection = (event: Event) => {
      if (!hasSelectionPopoverRef.current) return;
      if (
        event.type === "pointerdown" &&
        event.target instanceof Element &&
        event.target.closest(".selection-floating-toolbar")
      ) {
        return;
      }
      setSelectionPopover(null);
    };
    const onSelectionChange = () => {
      if (!hasSelectionPopoverRef.current && !selectionText.current) return;
      const selected = window.getSelection();
      const belongs =
        !!selected &&
        !selected.isCollapsed &&
        !!selected.anchorNode &&
        !!selected.focusNode &&
        Boolean(viewport.current?.contains(selected.anchorNode)) &&
        Boolean(viewport.current?.contains(selected.focusNode));
      if (!belongs) {
        selectionText.current = "";
        setSelectionPopover(null);
      }
    };
    const onWindowPointerUp = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".selection-floating-toolbar")
      ) {
        return;
      }
      window.requestAnimationFrame(() => captureDocumentSelection());
    };
    document.addEventListener("pointerdown", dismissSelection);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("scroll", dismissSelection, { capture: true, passive: true });
    window.addEventListener("resize", dismissSelection, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", dismissSelection);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("scroll", dismissSelection, true);
      window.removeEventListener("resize", dismissSelection);
    };
  }, [captureDocumentSelection]);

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

  useEffect(() => {
    const el = articleRef.current;
    if (!el || isNativePdf) return;
    const nextHeadings = Array.from(el.querySelectorAll("h1, h2, h3")).map((heading, index) => {
      heading.id = `document-heading-${index}`;
      return { id: heading.id, label: heading.textContent ?? "", level: Number(heading.tagName.slice(1)) };
    });
    const measure = () => {
      const parentWidth = paper.current?.clientWidth ?? el.clientWidth;
      const sideSpace = Math.max(0, Math.floor((parentWidth - el.clientWidth) / 2) - 8);
      const margin = Math.min(360, sideSpace);
      setArticleSize((prev) =>
        prev.width === el.clientWidth &&
        prev.height === el.clientHeight &&
        prev.marginLeft === margin &&
        prev.marginRight === margin
          ? prev
          : { width: el.clientWidth, height: el.clientHeight, marginLeft: margin, marginRight: margin },
      );
    };
    const frame = window.requestAnimationFrame(() => {
      setHeadings(nextHeadings);
      measure();
    });
    if (typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(frame);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [isNativePdf, preview, extracted, zoom, typo.maxWidth, typo.lineHeight, typo.serif]);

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
    const selection = selectionPopover?.quote || selectionText.current;
    if (!selection.trim()) return;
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
        toast.error(t("复制失败"));
        return;
      }
    }
    toast.success(t("已复制选中内容"));
    window.getSelection()?.removeAllRanges();
    selectionText.current = "";
    setSelectionPopover(null);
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
    setSelectionPopover(null);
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
      className={`document-reader reader-theme-${readerTheme}`}
      data-reader-theme={readerTheme}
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
        </div>

        <div className="reader-chrome-right">
          <Tip content={t("高亮与读书笔记")}>
            <button
              type="button"
              className={`reader-tool-btn ${isNotesOpen ? "is-active" : ""}`}
              aria-pressed={isNotesOpen}
              onClick={() => {
                setIsNotesOpen((open) => {
                  if (!open) setIsDrawingOpen(false);
                  return !open;
                });
              }}
            >
              <Highlighter size={14} />
              <span>{t("笔记")}</span>
              {highlights.length > 0 && <span className="reader-count-badge">{highlights.length}</span>}
            </button>
          </Tip>

          {!isReadOnly && (
            <Tip content={t("画笔与批注")}>
              <button
                type="button"
                className={`reader-tool-btn ${isDrawingOpen ? "is-active" : ""}`}
                aria-pressed={isDrawingOpen}
                onClick={() => {
                  setIsDrawingOpen((open) => {
                    if (!open) setIsNotesOpen(false);
                    return !open;
                  });
                }}
              >
                <PenTool size={14} />
                <span>{t("涂鸦")}</span>
              </button>
            </Tip>
          )}

          {!isReadOnly && (
            <div className="reader-answer-wrap">
              <button
                type="button"
                className={`reader-tool-btn ${isAnswerMenuOpen || isPickingSplit ? "is-active" : ""}`}
                aria-expanded={isAnswerMenuOpen}
                title={t("从 PDF 页面中间切开并插入无缝空白答题区")}
                onClick={() => {
                  if (isPickingSplit) {
                    setIsPickingSplit(false);
                    return;
                  }
                  setIsAnswerMenuOpen((open) => !open);
                }}
              >
                <SquarePen size={14} />
                <span>{t(isPickingSplit ? "取消点选" : "答题区")}</span>
                {activePageAnswerAreaCount > 0 && (
                  <span className="reader-count-badge">{activePageAnswerAreaCount}</span>
                )}
              </button>
              {isAnswerMenuOpen && (
                <div className="reader-answer-popover" role="dialog" aria-label={t("划分答题区")}>
                  <div className="reader-answer-pop-title">{t("在 PDF 中间划开答题区")}</div>
                  <p className="reader-answer-pop-hint">
                    {t("从切开线无缝裂开页面，下移后半段原文，在中间直接涂鸦或打字；可拖动上下边自由延展。")}
                  </p>
                  <div className="reader-typo-row">
                    <span>{t("分栏设置")}</span>
                    <div className="reader-typo-seg">
                      {(
                        [
                          { id: "full", label: "全宽" },
                          { id: "left", label: "左栏" },
                          { id: "right", label: "右栏" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={answerColPreset === opt.id ? "is-active" : ""}
                          onClick={() => setAnswerColPreset(opt.id)}
                        >
                          {t(opt.label)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="reader-typo-row">
                    <span>{t("纸张底纹")}</span>
                    <div className="reader-typo-seg">
                      {(
                        [
                          { id: "blank", label: "空白" },
                          { id: "grid", label: "点阵" },
                          { id: "lined", label: "横线" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={answerPaper === opt.id ? "is-active" : ""}
                          onClick={() => setAnswerPaper(opt.id)}
                        >
                          {t(opt.label)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="reader-answer-slider-row">
                    <span>
                      {t("空白高度")}
                      <strong>{Math.round(answerInitHeight * 100)}%</strong>
                    </span>
                    <Slider
                      aria-label={t("空白高度")}
                      min={12}
                      max={65}
                      step={2}
                      value={[Math.round(answerInitHeight * 100)]}
                      onValueChange={([v]) => setAnswerInitHeight(v / 100)}
                    />
                  </div>
                  <div className="reader-answer-pop-actions">
                    {isNativePdf && (
                      <button
                        type="button"
                        className="button button-small"
                        onClick={() => {
                          setIsAnswerMenuOpen(false);
                          setIsDrawingOpen(false);
                          setIsPickingSplit(true);
                        }}
                      >
                        <Crosshair size={13} />
                        {t("点选切开位置")}
                      </button>
                    )}
                    <button type="button" className="button button-small button-primary" onClick={insertAnswerArea}>
                      {t("页中立即切开")}
                    </button>
                  </div>
                  {activePageAnswerAreaCount > 0 && (
                    <button
                      type="button"
                      className="reader-answer-clear-btn"
                      onClick={handleClearCurrentPageAnswerAreas}
                    >
                      <Trash2 size={13} />
                      <span>{t("清空本页全部答题区 ({0})", activePageAnswerAreaCount)}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <Tip content={t("复制当前页（含涂鸦、笔记与答题区）并生成 Web AI 讲解批改提示词")}>
            <button
              type="button"
              className="reader-tool-btn"
              disabled={isLoading || !!error || !!previewError}
              onClick={() => {
                setIsAnswerMenuOpen(false);
                setWebAiSelection(null);
                setIsWebAiOpen(true);
              }}
            >
              <Bot size={14} />
              <span>{t("问 Web AI")}</span>
            </button>
          </Tip>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="reader-tool-btn"
                title={t("阅读护眼主题与外观")}
                aria-label={t("阅读护眼主题与外观")}
              >
                <span className={`reader-theme-swatch swatch-${readerTheme}`} aria-hidden="true" />
                <span>{t(readerTheme === "day" ? "纸白" : readerTheme === "sepia" ? "米黄" : readerTheme === "midnight" ? "午夜" : "夜间")}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="reader-appearance-popover">
              <div className="reader-typo-row">
                <span>{t("阅读护眼主题")}</span>
                <div className="reader-theme-grid" role="group" aria-label={t("阅读护眼主题")}>
                  {(
                    [
                      { id: "day", label: "纸白" },
                      { id: "sepia", label: "米黄" },
                      { id: "night", label: "夜间" },
                      { id: "midnight", label: "午夜" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`reader-theme-pill theme-${opt.id} ${readerTheme === opt.id ? "is-active" : ""}`}
                      aria-pressed={readerTheme === opt.id}
                      onClick={() => updateReaderTheme(opt.id)}
                    >
                      <span className={`reader-theme-swatch swatch-${opt.id}`} aria-hidden="true" />
                      <span>{t(opt.label)}</span>
                    </button>
                  ))}
                </div>
              </div>
              {!isNativePdf && (
                <>
                  <div className="reader-typo-row">
                    <span>{t("字体")}</span>
                    <div className="reader-typo-seg">
                      <button type="button" className={!typo.serif ? "is-active" : ""} onClick={() => updateTypo({ serif: false })}>{t("无衬线")}</button>
                      <button type="button" className={typo.serif ? "is-active" : ""} onClick={() => updateTypo({ serif: true })}>{t("纸书衬线")}</button>
                    </div>
                  </div>
                  <div className="reader-typo-row">
                    <span>{t("行距")}</span>
                    <div className="reader-typo-seg">
                      {[1.58, 1.78, 2.0].map((lh) => (
                        <button key={lh} type="button" className={typo.lineHeight === lh ? "is-active" : ""} onClick={() => updateTypo({ lineHeight: lh })}>{lh}</button>
                      ))}
                    </div>
                  </div>
                  <div className="reader-typo-row">
                    <span>{t("页宽")}</span>
                    <div className="reader-typo-seg">
                      {([
                        { w: 680, label: "窄" },
                        { w: 820, label: "适中" },
                        { w: 980, label: "宽" },
                      ] as const).map((m) => (
                        <button key={m.w} type="button" className={typo.maxWidth === m.w ? "is-active" : ""} onClick={() => updateTypo({ maxWidth: m.w })}>{t(m.label)}</button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </PopoverContent>
          </Popover>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="icon-button"
                title={t("更多阅读操作")}
                aria-label={t("更多阅读操作")}
              >
                {isExportingPdf ? <Loader2 size={15} className="spin" /> : <MoreHorizontal size={16} />}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onCreateProject && (
                <DropdownMenuItem
                  disabled={isLoading || !!error || !!previewError}
                  onSelect={() => void startProject(false)}
                >
                  <FolderKanban size={14} aria-hidden="true" />
                  <span>{t("基于此文档建项目")}</span>
                </DropdownMenuItem>
              )}
              {onCreateProblems && (
                <DropdownMenuItem
                  disabled={isLoading || !!error || !!previewError}
                  onSelect={() => void startProblems("whole")}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  <span>{t("整篇出题")}</span>
                </DropdownMenuItem>
              )}
              {(onCreateProject || onCreateProblems) && <DropdownMenuSeparator />}
              {isPdf && (
                <DropdownMenuItem disabled={!!previewError} onSelect={changeReadingView}>
                  <FileText size={14} aria-hidden="true" />
                  <span>{t(isTextView ? "切换为原版 PDF" : "切换为纯文本")}</span>
                </DropdownMenuItem>
              )}
              {isNativePdf && (
                <>
                  <DropdownMenuItem disabled={!pdfPages} onSelect={() => pdfHandle.current?.setFitWidth()}>
                    <ScanLine size={14} aria-hidden="true" />
                    <span>{t("适应页宽")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!pdfPages} onSelect={() => pdfHandle.current?.rotateClockwise()}>
                    <RotateCw size={14} aria-hidden="true" />
                    <span>{t("顺时针旋转")}</span>
                  </DropdownMenuItem>
                </>
              )}
              {isPdf && (
                <DropdownMenuItem
                  disabled={isExportingPdf || !!previewError}
                  onSelect={() => void handleExportAnnotatedPdf()}
                >
                  <FileDown size={14} aria-hidden="true" />
                  <span>{isExportingPdf ? t("导出中 {0}", exportProgress) : t("导出批注 PDF")}</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <a href={documentContentUrl(item, "download")} download={item.name}>
                  <ArrowDownToLine size={14} aria-hidden="true" />
                  <span>{t("下载原件")}</span>
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void toggleFullscreen()}>
                {isFullscreen ? <Minimize size={14} aria-hidden="true" /> : <Maximize size={14} aria-hidden="true" />}
                <span>{t(isFullscreen ? "退出全屏" : "全屏阅读")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <ErrorNotice message={error || previewError || downloadError} />

      {isPickingSplit && (
        <div className="reader-split-banner" role="status">
          <Crosshair size={14} />
          <span>{t("在 PDF 页面任意位置点击即可切开并插入无缝空白答题区（Esc 取消）")}</span>
          <button type="button" className="button button-small" onClick={() => setIsPickingSplit(false)}>
            {t("取消")}
          </button>
        </div>
      )}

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

        <div
          className="reader-viewport"
          ref={viewport}
          tabIndex={0}
          aria-label={t("文档内容")}
          onScroll={handleReaderScroll}
          onPointerUp={captureDocumentSelection}
          onKeyUp={captureDocumentSelection}
        >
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
                    highlights={highlights}
                    answerAreas={answerAreas}
                    isReadOnly={isReadOnly}
                    activeHighlightId={focusedHighlightId}
                    onSelectHighlight={handleSelectHighlight}
                    onUpdateAnswerArea={handleUpdateAnswerArea}
                    onDeleteAnswerArea={handleDeleteAnswerArea}
                    isPickingSplit={isPickingSplit}
                    splitColumn={answerColPreset}
                    onPickSplitLine={insertAnswerAreaAt}
                    readerTheme={readerTheme}
                    isDrawingActive={isDrawingOpen}
                    brush={brush}
                    onAddStroke={handleAddStroke}
                    onEraseStroke={handleEraseStroke}
                    onReplaceStrokes={handleReplaceStrokes}
                    onStrokeRefined={flashRefineHint}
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
                  ref={articleRef}
                  className={`document-paper ${typo.serif ? "is-serif" : ""}`}
                  style={{
                    fontSize: `${(16 * zoom) / 100}px`,
                    lineHeight: typo.lineHeight,
                    maxWidth: `${typo.maxWidth}px`,
                    position: "relative",
                  }}
                >
                  {highlights.filter((hl) => hl.rects.length > 0).length > 0 && (
                    <div className="pdf-highlight-layer" data-reader-theme={readerTheme}>
                      {highlights
                        .filter((hl) => hl.rects.length > 0)
                        .map((hl) =>
                          hl.rects.map(([rx, ry, rw, rh], idx) => (
                            <button
                              key={`${hl.id}-${idx}`}
                              type="button"
                              className={`pdf-highlight-rect color-${hl.color} ${focusedHighlightId === hl.id ? "is-active" : ""}`}
                              style={{
                                left: `${rx * 100}%`,
                                top: `${ry * 100}%`,
                                width: `${rw * 100}%`,
                                height: `${rh * 100}%`,
                                pointerEvents: isDrawingOpen ? "none" : "auto",
                              }}
                              title={hl.note || hl.quote}
                              aria-label={hl.note || hl.quote}
                              onClick={() => handleSelectHighlight(hl.id)}
                            />
                          )),
                        )}
                    </div>
                  )}
                  {isTextView && <pre className="document-plain">{extracted?.text}</pre>}
                  {item.format === "md" && preview && <MarkdownContent preserveHeading>{preview.value}</MarkdownContent>}
                  {item.format === "txt" && preview && <pre className="document-plain">{preview.value}</pre>}
                  {preview?.kind === "html" && <div className="document-word" dangerouslySetInnerHTML={{ __html: preview.value }} />}
                  <PageDrawingLayer
                    width={articleSize.width}
                    height={articleSize.height}
                    marginLeft={articleSize.marginLeft}
                    marginRight={articleSize.marginRight}
                    strokes={annotations.text || []}
                    isDrawingActive={isDrawingOpen}
                    brush={brush}
                    onAddStroke={(stroke) => handleAddStroke("text", stroke)}
                    onEraseStroke={(strokeId) => handleEraseStroke("text", strokeId)}
                    onReplaceStrokes={(removeIds, replacements) => handleReplaceStrokes("text", removeIds, replacements)}
                    onStrokeRefined={flashRefineHint}
                  />
                  {computeSplicedLayout(currentPageAnswerAreas).gaps.map((gap) => (
                    <SplicedGapOverlay
                      key={gap.area.id}
                      gap={gap}
                      basePageHeight={articleSize.height}
                      readerTheme={readerTheme}
                      isReadOnly={isReadOnly}
                      isGlobalDrawing={isDrawingOpen}
                      onChange={handleUpdateAnswerArea}
                      onDelete={handleDeleteAnswerArea}
                    />
                  ))}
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
            refineHint={refineHint}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onClearPage={handleClearCurrentPage}
            onClose={() => setIsDrawingOpen(false)}
          />
        )}

        {isNotesOpen && (
          <DocumentNotesPanel
            documentTitle={documentTitle(item, locale)}
            currentPage={pdfPage}
            isPdf={isNativePdf}
            highlights={highlights}
            focusedHighlightId={focusedHighlightId}
            isReadOnly={isReadOnly}
            onJumpToPage={goToPdfPage}
            onCreatePageNote={handleCreatePageNote}
            onUpdateHighlight={handleUpdateHighlight}
            onDeleteHighlight={handleDeleteHighlight}
            onClearCurrentPageHighlights={handleClearCurrentPageHighlights}
            onAskHighlight={(hl) => {
              setWebAiSelection({ quote: hl.quote, page: hl.page, note: hl.note });
              setIsWebAiOpen(true);
            }}
            onClose={() => setIsNotesOpen(false)}
          />
        )}

        {isWebAiOpen && (
          <DocumentWebAiModal
            documentId={item.id}
            documentTitle={documentTitle(item, locale)}
            isPdf={isNativePdf}
            currentPage={activePageNumber}
            totalPages={pdfPages || 1}
            fallbackText={fallbackTextForAi}
            annotationsByPage={annotations}
            allHighlights={highlights}
            allAnswerAreas={answerAreas}
            renderPageCanvas={renderPageCanvasForAi}
            initialSelection={webAiSelection}
            onClose={() => {
              setIsWebAiOpen(false);
              setWebAiSelection(null);
            }}
          />
        )}

        {selectionPopover && !isDrawingOpen && (
          <SelectionFloatingToolbar
            left={selectionPopover.left}
            top={selectionPopover.top}
            canHighlight={!isReadOnly}
            onHighlight={(color) => addHighlightFromSelection(color, false)}
            onAddNote={() => addHighlightFromSelection("yellow", true)}
            onCopy={() => void copySelection()}
            onAskSelection={
              !isLoading && !error && !previewError
                ? () => {
                    const target = selectionPopover;
                    window.getSelection()?.removeAllRanges();
                    selectionText.current = "";
                    setSelectionPopover(null);
                    setIsAnswerMenuOpen(false);
                    setWebAiSelection({ quote: target.quote, page: target.page });
                    setIsWebAiOpen(true);
                  }
                : undefined
            }
            onClose={() => setSelectionPopover(null)}
          />
        )}
      </div>

      <footer className="reader-footer">
        <span role="status">
          {isDrawingOpen ? t("涂鸦模式中（支持正文与左右空白边距书写，Ctrl+Z 撤销）") : t(isPdf ? "选中文字可高亮与记笔记 · 支持夜间护眼与涂鸦批注" : "选中文字可高亮与记笔记 · 支持护眼主题与排版调节")}
        </span>
        <span className="reader-footer-right" role="status">
          {!isReadOnly && activePageAnswerAreaCount > 0 && (
            <button type="button" className="text-button" onClick={handleClearCurrentPageAnswerAreas}>
              {t("清空本页答题区 ({0})", activePageAnswerAreaCount)}
            </button>
          )}
          <span>{isReadOnly ? t("只读模式") : annotationStatus || progressError || t("自动记住阅读位置与批注")}</span>
        </span>
      </footer>
    </section>
  );
}
