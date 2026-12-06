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

export type DocumentCategory = { id: string; name_zh: string; name_en: string };
export type DocumentOrganizationChange = {
  id: string; revision: string; title_zh: string; title_en: string; category_zh: string; category_en: string;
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
  return (locale === "en" ? item.title_en : item.title_zh) || item.name;
}

export function documentCategoryName(category: DocumentCategory, locale: string) {
  return locale === "en" ? category.name_en : category.name_zh;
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

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

