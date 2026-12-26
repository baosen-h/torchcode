"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Bot,
  Copy,
  Eye,
  EyeOff,
  Maximize2,
  MoreHorizontal,
  Plus,
  Search,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { HighlightColor, TextHighlight } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { MarkdownContent } from "./markdown-content";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./primitives";
import { Modal } from "./ui";

const NOTES_WIDTH_KEY = "torchcode:reader:notes_width";
const DEFAULT_WIDTH = 380;
const WIDE_WIDTH = 520;
const MIN_WIDTH = 310;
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

const COLOR_HEX: Record<HighlightColor, string> = {
  yellow: "#facc15",
  green: "#4ade80",
  blue: "#60a5fa",
  rose: "#fb7185",
};

function hasRichMarkdown(text: string): boolean {
  return /(^|\n)\s*([-*+]|\d+\.|#{1,4}\s|```)|\$[^$\n]+\$|\*\*[^*\n]+\*\*/.test(text);
}

function InlineNoteEditor({
  value,
  placeholder,
  readOnly,
  onChange,
  onDone,
}: {
  value: string;
  placeholder: string;
  readOnly: boolean;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(46, Math.min(280, el.scrollHeight))}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      className="doc-note-inline-input"
      rows={2}
      readOnly={readOnly}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onDone}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDone();
        }
      }}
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
  onAskHighlight,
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
  onAskHighlight?: (hl: TextHighlight) => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [scope, setScope] = useState<"page" | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [hideQuotes, setHideQuotes] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [drawerWidth, setDrawerWidth] = useState<number>(() =>
    typeof window !== "undefined" ? readStoredNotesWidth() : DEFAULT_WIDTH,
  );
  const [expandedId, setExpandedId] = useState("");
  const [editorTab, setEditorTab] = useState<"edit" | "split" | "preview">("split");
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  const resizeDragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const pageHighlights = useMemo(
    () => highlights.filter((hl) => (!isPdf ? true : hl.page === currentPage)),
    [highlights, isPdf, currentPage],
  );
  const shown = useMemo(() => {
    const base = scope === "page" && isPdf ? pageHighlights : highlights;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (hl) => hl.quote.toLowerCase().includes(q) || hl.note.toLowerCase().includes(q),
    );
  }, [scope, isPdf, pageHighlights, highlights, searchQuery]);

  const groupedByPage = useMemo(() => {
    const groups = new Map<number, TextHighlight[]>();
    for (const hl of shown) {
      const pageKey = isPdf ? hl.page : 0;
      const list = groups.get(pageKey) || [];
      list.push(hl);
      groups.set(pageKey, list);
    }
    return Array.from(groups.entries());
  }, [shown, isPdf]);

  const expandedNote = expandedId ? highlights.find((hl) => hl.id === expandedId) ?? null : null;

  useEffect(() => {
    if (!focusedHighlightId) return;
    const frame = window.requestAnimationFrame(() => {
      if (!isReadOnly) setEditingId(focusedHighlightId);
      rowRefs.current[focusedHighlightId]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusedHighlightId, isReadOnly]);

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
    saveWidth(drag.startWidth + (drag.startX - event.clientX));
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
      if (hl.quote) lines.push(`> ${hl.quote.replace(/\n+/g, "\n> ")}`);
      if (hl.note) lines.push("", hl.quote ? `**${t("笔记")}**：${hl.note}` : hl.note);
      lines.push("");
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n").trim() + "\n");
      toast.success(t("已复制 Markdown 笔记"));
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
            <span>{t("笔记")}</span>
            <span className="doc-notes-count">{shown.length}</span>
          </div>
          <div className="doc-notes-head-btns">
            {isPdf && (
              <div className="doc-notes-scope-compact" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === "page"}
                  className={scope === "page" ? "is-active" : ""}
                  onClick={() => setScope("page")}
                >
                  {t("本页")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === "all"}
                  className={scope === "all" ? "is-active" : ""}
                  onClick={() => setScope("all")}
                >
                  {t("全部")}
                </button>
              </div>
            )}
            {!isReadOnly && onCreatePageNote && (
              <button
                type="button"
                className="doc-notes-add-btn"
                title={t("新建一条本页独立长笔记（支持 Markdown 与公式）")}
                onClick={() => {
                  const createdId = onCreatePageNote();
                  if (createdId) setExpandedId(createdId);
                }}
              >
                <Plus size={13} aria-hidden="true" />
                <span>{t("写笔记")}</span>
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="icon-button" aria-label={t("更多笔记操作")}>
                  <MoreHorizontal size={15} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={!highlights.length} onSelect={() => void exportMarkdown()}>
                  <Copy size={13} aria-hidden="true" />
                  <span>{t("导出 Markdown")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setHideQuotes((prev) => !prev)}>
                  {hideQuotes ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
                  <span>{t(hideQuotes ? "显示原文摘录" : "仅看我的笔记")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={toggleWideDrawer}>
                  <ArrowLeftRight size={13} aria-hidden="true" />
                  <span>{t(drawerWidth >= 460 ? "恢复默认宽度" : "加宽笔记栏")}</span>
                </DropdownMenuItem>
                {!isReadOnly && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={!pageHighlights.length}
                      className="is-danger"
                      onSelect={() => {
                        onClearCurrentPageHighlights();
                        toast.success(t("已清空本页高亮"));
                      }}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      <span>{t("清空本页高亮 ({0})", pageHighlights.length)}</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <button type="button" className="icon-button" aria-label={t("关闭笔记栏")} onClick={onClose}>
              <X size={15} />
            </button>
          </div>
        </div>

        {highlights.length > 0 && (
          <div className="doc-notes-search-bar">
            <Search size={13} aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              placeholder={t("筛选摘录或笔记（点击正文原地编辑）…")}
              aria-label={t("筛选笔记")}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </div>
        )}

        <div className="doc-notes-list">
          {!shown.length ? (
            <div className="doc-notes-empty">
              <StickyNote size={20} />
              <p>{t("在文档中选中文字高亮记笔记，或点右上角「写笔记」记录整页总结与 AI 解答。")}</p>
            </div>
          ) : (
            groupedByPage.map(([pageKey, items]) => (
              <section key={pageKey} className="doc-notes-page-group">
                {isPdf && (
                  <button
                    type="button"
                    className="doc-notes-page-heading"
                    onClick={() => onJumpToPage(pageKey)}
                  >
                    <span>P.{pageKey}</span>
                    <span>{t("{0} 条", items.length)}</span>
                  </button>
                )}
                {items.map((hl) => {
                  const isEditing = editingId === hl.id && !isReadOnly;
                  const showRich = !isEditing && hl.note.trim() && hasRichMarkdown(hl.note);
                  return (
                    <article
                      key={hl.id}
                      ref={(node) => { rowRefs.current[hl.id] = node; }}
                      className={`doc-note-row color-${hl.color} ${focusedHighlightId === hl.id ? "is-focused" : ""} ${isEditing ? "is-editing" : ""}`}
                    >
                      <div className="doc-note-row-body">
                        {hl.quote && !hideQuotes && (
                          <button
                            type="button"
                            className="doc-note-quote-line"
                            onClick={() => { if (isPdf) onJumpToPage(hl.page); }}
                          >
                            {hl.quote}
                          </button>
                        )}
                        {isEditing ? (
                          <InlineNoteEditor
                            readOnly={isReadOnly}
                            placeholder={t("写下理解、疑问或公式推导（Esc 保存）…")}
                            value={hl.note}
                            onChange={(value) => onUpdateHighlight(hl.id, { note: value })}
                            onDone={() => setEditingId("")}
                          />
                        ) : (
                          <div
                            className={`doc-note-text ${hl.note.trim() ? "" : "is-placeholder"}`}
                            role="button"
                            tabIndex={0}
                            onClick={() => { if (!isReadOnly) setEditingId(hl.id); }}
                            onKeyDown={(event) => {
                              if (!isReadOnly && (event.key === "Enter" || event.key === " ")) {
                                event.preventDefault();
                                setEditingId(hl.id);
                              }
                            }}
                          >
                            {showRich ? (
                              <div className="doc-note-rich">
                                <MarkdownContent>{hl.note}</MarkdownContent>
                              </div>
                            ) : (
                              hl.note.trim() || t("点击添加笔记…")
                            )}
                          </div>
                        )}
                      </div>

                      <div className="doc-note-row-actions">
                        {onAskHighlight && hl.quote.trim() && (
                          <button
                            type="button"
                            className="doc-note-action-btn"
                            aria-label={t("只问这处原文")}
                            title={t("只问这处原文")}
                            onClick={() => onAskHighlight(hl)}
                          >
                            <Bot size={13} />
                          </button>
                        )}
                        {!isReadOnly && (
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="doc-note-action-btn"
                                aria-label={t("更改高亮颜色")}
                                title={t("更改高亮颜色")}
                              >
                                <span
                                  className="doc-note-swatch-dot"
                                  style={{ backgroundColor: COLOR_HEX[hl.color] || COLOR_HEX.yellow }}
                                />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent className="doc-note-color-popover" align="end">
                              {HIGHLIGHT_COLORS.map((c) => (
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
                            </PopoverContent>
                          </Popover>
                        )}
                        <button
                          type="button"
                          className="doc-note-action-btn"
                          aria-label={t("放大编辑长笔记")}
                          title={t("放大编辑长笔记（支持 Markdown / 公式）")}
                          onClick={() => setExpandedId(hl.id)}
                        >
                          <Maximize2 size={13} />
                        </button>
                        {!isReadOnly && (
                          <button
                            type="button"
                            className="doc-note-action-btn danger"
                            aria-label={t("删除此高亮")}
                            title={t("删除此高亮")}
                            onClick={() => onDeleteHighlight(hl.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </section>
            ))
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
