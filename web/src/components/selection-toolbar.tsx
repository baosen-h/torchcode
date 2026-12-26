"use client";

import { Bot, Check, Copy, Highlighter, StickyNote, X } from "lucide-react";
import type { HighlightColor } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";

export const SELECTION_HIGHLIGHT_COLORS: { id: HighlightColor; label: string }[] = [
  { id: "yellow", label: "暖黄" },
  { id: "green", label: "薄荷绿" },
  { id: "blue", label: "晴空蓝" },
  { id: "rose", label: "柔粉" },
];

export function computeSelectionToolbarCoords(
  range: Range,
  estimatedWidth = 340,
): { left: number; top: number } {
  const rects = Array.from(range.getClientRects()).filter(
    (r) => r.width >= 1 && r.height >= 1,
  );
  const anchorRect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
  const topRect = rects.length ? rects[0] : anchorRect;
  const padding = 10;
  const toolbarHeight = 44;
  const preferredLeft = anchorRect.left + anchorRect.width / 2 - estimatedWidth / 2;
  const left = Math.max(
    padding,
    Math.min(window.innerWidth - estimatedWidth - padding, preferredLeft),
  );
  const belowTop = anchorRect.bottom + 8;
  const fitsBelow = belowTop + toolbarHeight + padding <= window.innerHeight;
  const top = fitsBelow
    ? Math.max(padding, belowTop)
    : Math.max(padding, topRect.top - toolbarHeight - 8);
  return { left, top };
}

export function SelectionFloatingToolbar({
  left,
  top,
  canHighlight = true,
  onHighlight,
  onAddNote,
  onCopy,
  isCopied = false,
  onAskSelection,
  onClose,
}: {
  left: number;
  top: number;
  canHighlight?: boolean;
  onHighlight?: (color: HighlightColor) => void;
  onAddNote?: () => void;
  onCopy: () => void;
  isCopied?: boolean;
  onAskSelection?: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();

  return (
    <div
      className="selection-floating-toolbar problem-selection-toolbar"
      role="toolbar"
      aria-label={t("选区快捷操作")}
      style={{ left, top }}
      onPointerDown={(event) => event.preventDefault()}
    >
      {canHighlight && onHighlight && (
        <>
          <Highlighter size={14} className="selection-toolbar-glyph" aria-hidden="true" />
          {SELECTION_HIGHLIGHT_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={`selection-highlight-dot problem-highlight-color color-${color.id}`}
              aria-label={t(color.label)}
              title={t(color.label)}
              onClick={() => onHighlight(color.id)}
            />
          ))}
        </>
      )}
      {canHighlight && onAddNote && (
        <button
          type="button"
          className="selection-action-btn problem-add-note"
          onClick={onAddNote}
        >
          <StickyNote size={14} aria-hidden="true" />
          {t("记笔记")}
        </button>
      )}
      <button
        type="button"
        className="selection-action-btn problem-add-note"
        onClick={onCopy}
      >
        {isCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {t(isCopied ? "已复制" : "复制")}
      </button>
      {onAskSelection && (
        <button
          type="button"
          className="selection-ask-btn problem-ask-selection"
          onClick={onAskSelection}
        >
          <Bot size={14} aria-hidden="true" />
          {t("只问这处")}
        </button>
      )}
      <button
        type="button"
        className="icon-button selection-close-btn"
        aria-label={t("关闭")}
        onClick={onClose}
      >
        <X size={14} />
      </button>
    </div>
  );
}
