"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Highlighter, StickyNote, Trash2, X } from "lucide-react";
import type { HighlightColor, TextHighlight } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";

export const HIGHLIGHT_COLORS: { id: HighlightColor; hex: string; label: string }[] = [
  { id: "yellow", hex: "#facc15", label: "暖黄" },
  { id: "green", hex: "#4ade80", label: "薄荷绿" },
  { id: "blue", hex: "#60a5fa", label: "晴空蓝" },
  { id: "rose", hex: "#fb7185", label: "柔粉" },
];

export function DocumentNotesPanel({
  documentTitle,
  currentPage,
  isPdf,
  highlights,
  focusedHighlightId,
  isReadOnly,
  onJumpToPage,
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
  onUpdateHighlight: (id: string, patch: Partial<Pick<TextHighlight, "note" | "color">>) => void;
  onDeleteHighlight: (id: string) => void;
  onClearCurrentPageHighlights: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [scope, setScope] = useState<"page" | "all">("all");
  const [exported, setExported] = useState(false);
  const noteInputRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  const pageHighlights = highlights.filter((hl) => (!isPdf ? true : hl.page === currentPage));
  const shown = scope === "page" && isPdf ? pageHighlights : highlights;

  useEffect(() => {
    if (!focusedHighlightId) return;
    const el = noteInputRefs.current[focusedHighlightId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      el.focus();
    }
  }, [focusedHighlightId]);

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
        lines.push("", `**${t("笔记")}**：${hl.note}`);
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
    <aside className="doc-notes-panel" aria-label={t("高亮与读书笔记")}>
      <div className="doc-notes-head">
        <div className="doc-notes-title">
          <Highlighter size={15} />
          <span>{t("高亮与笔记")}</span>
          <span className="doc-notes-count">{highlights.length}</span>
        </div>
        <button type="button" className="icon-button" aria-label={t("关闭笔记栏")} onClick={onClose}>
          <X size={15} />
        </button>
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
          {!isReadOnly && (
            <button
              type="button"
              className="button button-small"
              disabled={!pageHighlights.length}
              title={t("清空本页所有高亮与批注")}
              onClick={onClearCurrentPageHighlights}
            >
              <Trash2 size={13} />
              {t("清空本页高亮")}
            </button>
          )}
          <button
            type="button"
            className="button button-small"
            disabled={!highlights.length}
            onClick={() => void exportMarkdown()}
          >
            {exported ? <Check size={13} /> : <Copy size={13} />}
            {t(exported ? "已复制 Markdown" : "导出笔记")}
          </button>
        </div>
      </div>

      <div className="doc-notes-list">
        {!shown.length ? (
          <div className="doc-notes-empty">
            <StickyNote size={22} />
            <p>{t("在文档中选中任意文字，点击颜色点即可高亮，或点击「记笔记」写下想法。")}</p>
          </div>
        ) : (
          shown.map((hl) => (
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
              <textarea
                ref={(node) => { noteInputRefs.current[hl.id] = node; }}
                className="doc-note-input"
                rows={hl.note ? 3 : 2}
                readOnly={isReadOnly}
                placeholder={t("写下你的理解、公式推导或问题…")}
                value={hl.note}
                onChange={(event) => onUpdateHighlight(hl.id, { note: event.target.value })}
              />
            </article>
          ))
        )}
      </div>
    </aside>
  );
}
