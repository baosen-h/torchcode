import { API_BASE, apiResponse } from "./api";

export type StoredDocument = {
  id: string;
  name: string;
  title_zh: string;
  title_en: string;
  category_id: string | null;
  format: "pdf" | "doc" | "docx" | "md" | "txt";
  size: number;
  created_at: string;
  last_opened_at: string | null;
  page: number;
  zoom: number;
  scroll_top: number;
  preview_error: string;
};

export type DocumentCategory = { id: string; name_zh: string; name_en: string; parent_id?: string | null };
export type DocumentOrganizationChange = {
  id: string;
  revision: string;
  title_zh: string;
  title_en: string;
  parent_category_zh?: string | null;
  parent_category_en?: string | null;
  category_zh: string;
  category_en: string;
};
export type DocumentLibrary = { categories: DocumentCategory[]; documents: StoredDocument[]; max_file_bytes: number; quota_bytes: number; used_bytes: number };
export type ReadingPosition = Pick<StoredDocument, "page" | "zoom" | "scroll_top">;

function readingKey(id: string) {
  return "torchcode:reading:" + id;
}

export function restoreReadingPosition(item: StoredDocument): ReadingPosition {
  const { page, zoom, scroll_top } = item;
  try {
    const value = JSON.parse(sessionStorage.getItem(readingKey(item.id)) || "null");
    if (value && value.savedAt > Date.parse(item.last_opened_at || "1970-01-01")
      && Number.isInteger(value.page) && value.page >= 1 && value.page <= 100000
      && Number.isInteger(value.zoom) && value.zoom >= 50 && value.zoom <= 250
      && Number.isInteger(value.scroll_top) && value.scroll_top >= 0 && value.scroll_top <= 100_000_000) {
      return { page: value.page, zoom: value.zoom, scroll_top: value.scroll_top };
    }
  } catch { /* The saved server position also works without browser storage. */ }
  return { page, zoom, scroll_top };
}

export function cacheReadingPosition(id: string, position: ReadingPosition) {
  try { sessionStorage.setItem(readingKey(id), JSON.stringify({ ...position, savedAt: Date.now() })); }
  catch { /* The server stores the position independently. */ }
}

export const MAX_DOCUMENT_TEXT = 120_000;

export type DocumentProblemSource = { name: string } & (
  | { mode: "whole"; id: string; collection: string }
  | { mode: "selection"; selection: string }
);

export function documentTitle(item: StoredDocument, locale: string) {
  return (locale !== "zh-CN" ? item.title_en : item.title_zh) || item.name;
}

export function documentCategoryName(category: DocumentCategory, locale: string) {
  return locale !== "zh-CN" ? category.name_en : category.name_zh;
}

export function documentCategoryPath(
  category: DocumentCategory | undefined | null,
  byId: Map<string, DocumentCategory>,
  locale: string,
) {
  if (!category) return "";
  const selfName = documentCategoryName(category, locale);
  if (category.parent_id) {
    const parent = byId.get(category.parent_id);
    if (parent) return `${documentCategoryName(parent, locale)} · ${selfName}`;
  }
  return selfName;
}

export function documentCollection(name: string) {
  const stem = name.replace(/\.[^.]+$/, "").trim() || name;
  return Array.from(stem).slice(0, 100).join("").trimEnd();
}

export function documentContentUrl(item: StoredDocument, mode: "original" | "preview" | "download") {
  const query = mode === "download" ? "?download=true" : mode === "preview" && item.format === "doc" ? "?preview=true" : "";
  return `${API_BASE}/documents/${item.id}/content${query}`;
}

export type DocumentPreview = { kind: "html" | "text"; value: string };

export async function loadDocumentPreview(id: string, format: StoredDocument["format"], signal: AbortSignal): Promise<DocumentPreview> {
  const response = apiResponse(`/documents/${id}/content`, { signal });
  if (format !== "docx") return { kind: "text", value: await (await response).text() };
  const [buffer, mammoth, { default: purifier }] = await Promise.all([
    response.then((result) => result.arrayBuffer()), import("mammoth"), import("dompurify"),
  ]);
  signal.throwIfAborted();
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  const value = purifier.sanitize(result.value, {
    USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input", "iframe", "object", "embed"], FORBID_ATTR: ["style", "srcset"],
  });
  return { kind: "html", value };
}

export type DrawingTool = "pen" | "highlighter" | "eraser";
export type HandwritingFont = "handwriting" | "sans" | "serif" | "mono";

export type DrawingStroke = {
  id: string;
  tool: "pen" | "highlighter" | "text";
  color: string;
  size: number;
  opacity: number;
  points: [number, number][];
  style?: "calligraphy" | "mono";
  text?: string;
  font?: HandwritingFont;
};

export type HighlightColor = "yellow" | "green" | "blue" | "rose";
export type ReaderTheme = "day" | "sepia" | "night" | "midnight";

export type TextHighlight = {
  id: string;
  page: number;
  color: HighlightColor;
  quote: string;
  note: string;
  rects: [number, number, number, number][];
  created_at: string;
};

export type AnswerAreaPaper = "grid" | "lined" | "blank";
export type AnswerAreaFont = "sans" | "serif" | "mono";

export const ANSWER_AREA_FONT_STACKS: Record<AnswerAreaFont, string> = {
  sans: "Inter, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
  serif: "'Newsreader', 'Noto Serif SC', 'Source Han Serif SC', Georgia, serif",
  mono: "'JetBrains Mono', ui-monospace, 'Cascadia Code', Consolas, monospace",
};

export const ANSWER_AREA_FONT_SIZES = [12, 14, 16, 20, 24] as const;

export const ANSWER_AREA_TEXT_COLORS: { id: string; label: string; preview: string }[] = [
  { id: "auto", label: "自动", preview: "linear-gradient(135deg, #f4f4f5 50%, #18181b 50%)" },
  { id: "#f59e0b", label: "暖橙", preview: "#f59e0b" },
  { id: "#38bdf8", label: "晴空蓝", preview: "#38bdf8" },
  { id: "#34d399", label: "薄荷绿", preview: "#34d399" },
  { id: "#fb7185", label: "玫红", preview: "#fb7185" },
  { id: "#a78bfa", label: "紫罗兰", preview: "#a78bfa" },
  { id: "#f8fafc", label: "纯白", preview: "#f8fafc" },
  { id: "#18181b", label: "深墨", preview: "#18181b" },
];

export type AnswerArea = {
  id: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  paper: AnswerAreaPaper;
  text: string;
  font_family?: AnswerAreaFont;
  font_size?: number;
  text_color?: string;
  strokes: DrawingStroke[];
  images?: string[];
  collapsed?: boolean;
};

export type DocumentAnnotations = {
  pages: Record<string, DrawingStroke[]>;
  highlights?: TextHighlight[];
  answer_areas?: AnswerArea[];
};

export type DocumentProjectSource = {
  documentId: string;
  documentName: string;
  documentTitle: string;
  selection?: string;
};

export function buildSmoothSvgPath(points: [number, number][], width: number, height: number): string {
  if (!points.length) return "";
  if (points.length === 1) {
    const x = points[0][0] * width;
    const y = points[0][1] * height;
    return `M ${x.toFixed(2)} ${y.toFixed(2)} L ${(x + 0.01).toFixed(2)} ${(y + 0.01).toFixed(2)}`;
  }
  const coords = points.map(([nx, ny]) => [nx * width, ny * height] as const);
  let path = `M ${coords[0][0].toFixed(2)} ${coords[0][1].toFixed(2)}`;
  for (let i = 1; i < coords.length - 1; i++) {
    const midX = (coords[i][0] + coords[i + 1][0]) / 2;
    const midY = (coords[i][1] + coords[i + 1][1]) / 2;
    path += ` Q ${coords[i][0].toFixed(2)} ${coords[i][1].toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }
  const last = coords[coords.length - 1];
  path += ` L ${last[0].toFixed(2)} ${last[1].toFixed(2)}`;
  return path;
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

