"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  Copy,
  Eye,
  Highlighter,
  Maximize2,
  Pencil,
  Plus,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import type { HighlightColor, TextHighlight } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { MarkdownContent } from "./markdown-content";
import { Modal } from "./ui";

const NOTES_WIDTH_KEY = "torchcode:reader:notes_width";
const DEFAULT_WIDTH = 340;
const WIDE_WIDTH = 520;
const MIN_WIDTH = 280;
const MAX_WIDTH = 680;

function readStoredNotesWidth(): number {
  try {
    const val = Number(window.localStorage.getItem(NOTES_WIDTH_KEY));
    if (Number.isFinite(val) && val >= MIN_WIDTH && val <= MAX_WIDTH) return val;
  } catch { /* optional */ }
  return DEFAULT_WIDTH;
}

export const HIGHLIGHT_COLORS: { id: HighlightColor; hex: string; label: string }[] = [
  { id: "yellow", hex: "#facc15", label: "暖黄" },
  { id: "green", hex: "#4ade80", label: "薄荷绿" },
  { id: "blue", hex: "#60a5fa", label: "晴空蓝" },
  { id: "rose", hex: "#fb7185", label: "柔粉" },
];

function AutoGrowNoteInput({
  value,
  placeholder,
  readOnly,
  inputRef,
  onChange,
}: {
  value: string;
  placeholder: string;
  readOnly: boolean;
  inputRef: (node: HTMLTextAreaElement | null) => void;
  onChange: (value: string) => void;
}) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(64, Math.min(340, el.scrollHeight))}px`;
  }, [value]);

  return (
    <textarea
      ref={(node) => {
        localRef.current = node;
        inputRef(node);
      }}
      className="doc-note-input"
      rows={2}
      readOnly={readOnly}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function DocumentNotesPanel({
  documentTitle,
  currentPage,
  isPdf,
  highlights,
  focusedHighlightId,
  isReadOnly,
  onJumpToPage,
  onCreatePageNote,
  onUpdateHighlight,
  onDeleteHighlight,
  onClearCurrentPageHighlights,
  onClose,
}: {
  documentTitle: string;
  currentPage: number;
  isPdf: boolean;
  highlights: TextHighlight[];
  focusedHighlightId: string;
  isReadOnly: boolean;
  onJumpToPage: (page: number) => void;
  onCreatePageNote?: () => string | void;
  onUpdateHighlight: (id: string, patch: Partial<Pick<TextHighlight, "note" | "color">>) => void;
  onDeleteHighlight: (id: string) => void;
  onClearCurrentPageHighlights: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [scope, setScope] = useState<"page" | "all">("all");
  const [exported, setExported] = useState(false);
  const [drawerWidth, setDrawerWidth] = useState<number>(() =>
    typeof window !== "undefined" ? readStoredNotesWidth() : DEFAULT_WIDTH,
  );
  const [previewCards, setPreviewCards] = useState<Record<string, boolean>>({});
  const [expandedId, setExpandedId] = useState("");
  const [editorTab, setEditorTab] = useState<"edit" | "split" | "preview">("split");
  const noteInputRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const resizeDragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const pageHighlights = highlights.filter((hl) => (!isPdf ? true : hl.page === currentPage));
  const shown = scope === "page" && isPdf ? pageHighlights : highlights;
  const expandedNote = expandedId ? highlights.find((hl) => hl.id === expandedId) ?? null : null;

  useEffect(() => {
    if (!focusedHighlightId) return;
    const el = noteInputRefs.current[focusedHighlightId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      el.focus();
    }
  }, [focusedHighlightId]);

  function saveWidth(next: number) {
    const clamped = Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, next)));
    setDrawerWidth(clamped);
    try {
      window.localStorage.setItem(NOTES_WIDTH_KEY, String(clamped));
    } catch { /* optional */ }
  }

  function startResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeDragRef.current = { startX: event.clientX, startWidth: drawerWidth };
  }

  function onResizeMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = resizeDragRef.current;
    if (!drag) return;
    const delta = drag.startX - event.clientX;
    saveWidth(drag.startWidth + delta);
  }

  function endResize(event: React.PointerEvent<HTMLDivElement>) {
    if (!resizeDragRef.current) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    resizeDragRef.current = null;
  }

  function toggleWideDrawer() {
    saveWidth(drawerWidth >= 460 ? DEFAULT_WIDTH : WIDE_WIDTH);
  }

  async function exportMarkdown() {
    if (!highlights.length) return;
    const sorted = [...highlights].sort((a, b) => a.page - b.page || a.created_at.localeCompare(b.created_at));
    const lines: string[] = [`# ${documentTitle} — ${t("高亮与读书笔记")}`, ""];
    let lastPage = -1;
    for (const hl of sorted) {
      if (isPdf && hl.page !== lastPage) {
        lines.push(`## ${t("第 {0} 页", hl.page)}`, "");
        lastPage = hl.page;
      }
      if (hl.quote) {
        lines.push(`> ${hl.quote.replace(/\n+/g, "\n> ")}`);
      }
      if (hl.note) {
        lines.push("", hl.quote ? `**${t("笔记")}**：${hl.note}` : hl.note);
      }
      lines.push("");
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n").trim() + "\n");
      setExported(true);
      window.setTimeout(() => setExported(false), 2200);
    } catch {
      /* clipboard optional */
    }
  }

  return (
    <>
      <aside
        className="doc-notes-panel"
        style={{ width: `${drawerWidth}px` }}
        aria-label={t("高亮与读书笔记")}
      >
        <div
          className="doc-notes-resize-handle"
          role="separator"
          aria-orientation="vertical"
          title={t("左右拖动调整笔记栏宽度")}
          onPointerDown={startResize}
          onPointerMove={onResizeMove}
          onPointerUp={endResize}
          onPointerCancel={endResize}
        />

        <div className="doc-notes-head">
          <div className="doc-notes-title">
            <Highlighter size={15} />
            <span>{t("高亮与笔记")}</span>
            <span className="doc-notes-count">{highlights.length}</span>
          </div>
          <div className="doc-notes-head-btns">
            <button
              type="button"
              className={`icon-button ${drawerWidth >= 460 ? "is-active" : ""}`}
              title={t(drawerWidth >= 460 ? "恢复默认宽度" : "加宽笔记栏方便长文写作")}
              aria-label={t(drawerWidth >= 460 ? "恢复默认宽度" : "加宽笔记栏")}
              onClick={toggleWideDrawer}
            >
              <ArrowLeftRight size={14} />
            </button>
            <button type="button" className="icon-button" aria-label={t("关闭笔记栏")} onClick={onClose}>
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="doc-notes-toolbar">
          {isPdf && (
            <div className="doc-notes-scope" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={scope === "all"}
                className={scope === "all" ? "is-active" : ""}
                onClick={() => setScope("all")}
              >
                {t("全部")} ({highlights.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === "page"}
                className={scope === "page" ? "is-active" : ""}
                onClick={() => setScope("page")}
              >
                {t("本页")} ({pageHighlights.length})
              </button>
            </div>
          )}
          <div className="doc-notes-actions">
            {!isReadOnly && onCreatePageNote && (
              <button
                type="button"
                className="button button-small"
                title={t("新建一条本页独立长笔记（支持 Markdown 与公式）")}
                onClick={() => {
                  const createdId = onCreatePageNote();
                  if (createdId) setExpandedId(createdId);
                }}
              >
                <Plus size={13} />
                {t("写长笔记")}
              </button>
            )}
            {!isReadOnly && (
              <button
                type="button"
                className="button button-small"
                disabled={!pageHighlights.length}
                title={t("清空本页所有高亮与批注")}
                onClick={onClearCurrentPageHighlights}
              >
                <Trash2 size={13} />
                {t("清空本页")}
              </button>
            )}
            <button
              type="button"
              className="button button-small"
              disabled={!highlights.length}
              onClick={() => void exportMarkdown()}
            >
              {exported ? <Check size={13} /> : <Copy size={13} />}
              {t(exported ? "已复制" : "导出 MD")}
            </button>
          </div>
        </div>

        <div className="doc-notes-list">
          {!shown.length ? (
            <div className="doc-notes-empty">
              <StickyNote size={22} />
              <p>{t("在文档中选中文字高亮记笔记，或点上方「写长笔记」记录整页总结与 AI 解答（支持 Markdown 与公式）。")}</p>
            </div>
          ) : (
            shown.map((hl) => {
              const isPreview = Boolean(previewCards[hl.id]);
              return (
                <article
                  key={hl.id}
                  className={`doc-note-card color-${hl.color} ${focusedHighlightId === hl.id ? "is-focused" : ""}`}
                >
                  <div className="doc-note-card-head">
                    <button
                      type="button"
                      className="doc-note-page-jump"
                      onClick={() => { if (isPdf) onJumpToPage(hl.page); }}
                    >
                      {isPdf ? t("第 {0} 页", hl.page) : t("正文批注")}
                      {!hl.quote && <span className="doc-note-tag">{t("页笔记")}</span>}
                    </button>
                    <div className="doc-note-card-controls">
                      {!isReadOnly && HIGHLIGHT_COLORS.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={`doc-note-color-dot ${hl.color === c.id ? "is-active" : ""}`}
                          style={{ backgroundColor: c.hex }}
                          aria-label={t(c.label)}
                          title={t(c.label)}
                          onClick={() => onUpdateHighlight(hl.id, { color: c.id })}
                        />
                      ))}
                      {hl.note.trim() && (
                        <button
                          type="button"
                          className={`icon-button ${isPreview ? "is-active" : ""}`}
                          aria-label={t(isPreview ? "返回编辑" : "Markdown 预览")}
                          title={t(isPreview ? "返回编辑" : "Markdown / 公式预览")}
                          onClick={() =>
                            setPreviewCards((prev) => ({ ...prev, [hl.id]: !prev[hl.id] }))
                          }
                        >
                          {isPreview ? <Pencil size={12} /> : <Eye size={12} />}
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t("放大编辑长笔记")}
                        title={t("放大编辑长笔记（支持 Markdown / 公式分栏预览）")}
                        onClick={() => setExpandedId(hl.id)}
                      >
                        <Maximize2 size={12} />
                      </button>
                      {!isReadOnly && (
                        <button
                          type="button"
                          className="icon-button danger"
                          aria-label={t("删除此高亮")}
                          title={t("删除此高亮")}
                          onClick={() => onDeleteHighlight(hl.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                  {hl.quote && (
                    <blockquote
                      className="doc-note-quote"
                      onClick={() => { if (isPdf) onJumpToPage(hl.page); }}
                    >
                      {hl.quote}
                    </blockquote>
                  )}
                  {isPreview && hl.note.trim() ? (
                    <div
                      className="doc-note-preview"
                      onDoubleClick={() => setPreviewCards((prev) => ({ ...prev, [hl.id]: false }))}
                    >
                      <MarkdownContent>{hl.note}</MarkdownContent>
                    </div>
                  ) : (
                    <AutoGrowNoteInput
                      inputRef={(node) => { noteInputRefs.current[hl.id] = node; }}
                      readOnly={isReadOnly}
                      placeholder={t("写下理解、公式推导或粘贴 AI 解答…（右上角可放大编辑）")}
                      value={hl.note}
                      onChange={(value) => onUpdateHighlight(hl.id, { note: value })}
                    />
                  )}
                </article>
              );
            })
          )}
        </div>
      </aside>

      {expandedNote && (
        <Modal
          title={
            isPdf
              ? `${t("第 {0} 页", expandedNote.page)} · ${t("长笔记编辑")}`
              : t("长笔记编辑")
          }
          onClose={() => setExpandedId("")}
          wide
        >
          <div className="doc-note-focus-modal">
            {expandedNote.quote && (
              <blockquote className={`doc-note-focus-quote color-${expandedNote.color}`}>
                {expandedNote.quote}
              </blockquote>
            )}
            <div className="doc-note-focus-bar">
              <div className="doc-notes-scope" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorTab === "edit"}
                  className={editorTab === "edit" ? "is-active" : ""}
                  onClick={() => setEditorTab("edit")}
                >
                  {t("纯编辑")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorTab === "split"}
                  className={editorTab === "split" ? "is-active" : ""}
                  onClick={() => setEditorTab("split")}
                >
                  {t("编辑 + 预览")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorTab === "preview"}
                  className={editorTab === "preview" ? "is-active" : ""}
                  onClick={() => setEditorTab("preview")}
                >
                  {t("仅预览")}
                </button>
              </div>
              <span className="muted">{t("支持 Markdown、代码块与 $LaTeX$ 公式，自动保存")}</span>
            </div>
            <div className={`doc-note-focus-workspace mode-${editorTab}`}>
              {editorTab !== "preview" && (
                <textarea
                  className="doc-note-focus-textarea"
                  readOnly={isReadOnly}
                  autoFocus
                  placeholder={t("在此自由记录长笔记、公式推导、代码片段，或粘贴 Web AI 的讲解总结…")}
                  value={expandedNote.note}
                  onChange={(event) => onUpdateHighlight(expandedNote.id, { note: event.target.value })}
                />
              )}
              {editorTab !== "edit" && (
                <div className="doc-note-focus-preview">
                  {expandedNote.note.trim() ? (
                    <MarkdownContent>{expandedNote.note}</MarkdownContent>
                  ) : (
                    <p className="muted">{t("左侧输入 Markdown 或 $LaTeX$ 公式后，此处实时预览。")}</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
