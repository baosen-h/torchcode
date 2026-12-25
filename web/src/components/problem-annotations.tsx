"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Bot,
  Copy,
  Highlighter,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n";
import {
  annotationRange,
  annotationTextNodes,
  captureProblemSelection,
  resolveAnnotationStart,
  type ProblemAnnotation,
} from "@/lib/problem-annotations";
import type { HighlightColor } from "@/lib/documents";

const COLORS: { id: HighlightColor; label: string }[] = [
  { id: "yellow", label: "暖黄" },
  { id: "green", label: "薄荷绿" },
  { id: "blue", label: "晴空蓝" },
  { id: "rose", label: "柔粉" },
];

// Kept as a browser stylesheet because the current CSS bundler rejects ::highlight().
const HIGHLIGHT_STYLES =
  "::highlight(problem-yellow) {\n  background: rgba(250, 204, 21, 0.3);\n}\n::highlight(problem-green) {\n  background: rgba(74, 222, 128, 0.26);\n}\n::highlight(problem-blue) {\n  background: rgba(96, 165, 250, 0.27);\n}\n::highlight(problem-rose) {\n  background: rgba(251, 113, 133, 0.28);\n}\n";

export function AnnotatedProblemContent({
  section,
  locale,
  annotations,
  focusedId,
  disabled,
  onSave,
  onFocus,
  onAskSelection,
  children,
}: {
  section: ProblemAnnotation["section"];
  locale: ProblemAnnotation["locale"];
  annotations: ProblemAnnotation[];
  focusedId: string;
  disabled: boolean;
  onSave: (annotation: ProblemAnnotation) => void;
  onFocus: (id: string) => void;
  onAskSelection?: (snippet: {
    quote: string;
    section: ProblemAnnotation["section"];
    prefix?: string;
    suffix?: string;
  }) => void;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const root = useRef<HTMLDivElement>(null);
  const ranges = useRef(new Map<string, Range>());
  const [selection, setSelection] = useState<{
    anchor: NonNullable<ReturnType<typeof captureProblemSelection>>;
    left: number;
    top: number;
  } | null>(null);

  useEffect(() => {
    const element = root.current;
    if (!element || !CSS.highlights) return;
    function paintHighlights() {
      const nodes = annotationTextNodes(element!);
      const text = nodes.map((node) => node.data).join("");
      const grouped = new Map(COLORS.map(({ id }) => [id, new Highlight()]));
      ranges.current.clear();
      for (const annotation of annotations) {
        if (annotation.section !== section || annotation.locale !== locale)
          continue;
        const start = resolveAnnotationStart(text, annotation);
        if (start < 0) continue;
        const range = annotationRange(nodes, start, annotation.quote.length);
        if (!range) continue;
        grouped.get(annotation.color)?.add(range);
        ranges.current.set(annotation.id, range);
      }
      for (const [color, highlight] of grouped)
        CSS.highlights.set(`problem-${color}`, highlight);
    }
    paintHighlights();
    const observer = new MutationObserver(paintHighlights);
    observer.observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      for (const { id } of COLORS) CSS.highlights.delete(`problem-${id}`);
    };
  }, [annotations, section, locale, children]);

  useEffect(() => {
    const range = ranges.current.get(focusedId);
    range?.startContainer.parentElement?.scrollIntoView({
      block: "center",
      behavior: "smooth",
    });
  }, [focusedId, section, locale]);

  useEffect(() => {
    function dismissSelection(event: Event) {
      if (
        event.type === "pointerdown" &&
        event.target instanceof Element &&
        event.target.closest(".problem-selection-toolbar")
      )
        return;
      setSelection(null);
    }
    function checkSelection() {
      const current = window.getSelection();
      if (
        !current ||
        current.isCollapsed ||
        !root.current?.contains(current.anchorNode)
      )
        setSelection(null);
    }
    document.addEventListener("pointerdown", dismissSelection);
    document.addEventListener("selectionchange", checkSelection);
    window.addEventListener("scroll", dismissSelection, true);
    window.addEventListener("resize", dismissSelection);
    return () => {
      document.removeEventListener("pointerdown", dismissSelection);
      document.removeEventListener("selectionchange", checkSelection);
      window.removeEventListener("scroll", dismissSelection, true);
      window.removeEventListener("resize", dismissSelection);
    };
  }, []);

  function captureSelection() {
    if (disabled || !root.current) return;
    const current = window.getSelection();
    if (!current?.rangeCount || current.isCollapsed) {
      setSelection(null);
      return;
    }
    const range = current.getRangeAt(0);
    const anchor = captureProblemSelection(root.current, range);
    if (!anchor) return setSelection(null);
    const rect = range.getBoundingClientRect();
    setSelection({
      anchor,
      left: Math.max(8, Math.min(window.innerWidth - 256, rect.left)),
      top: Math.max(8, Math.min(window.innerHeight - 52, rect.bottom + 8)),
    });
  }

  function addAnnotation(color: HighlightColor, openEditor: boolean) {
    if (!selection) return;
    const annotation: ProblemAnnotation = {
      ...selection.anchor,
      id: crypto.randomUUID(),
      section,
      locale,
      note: "",
      color,
      created_at: new Date().toISOString(),
    };
    onSave(annotation);
    setSelection(null);
    window.getSelection()?.removeAllRanges();
    if (openEditor) onFocus(annotation.id);
  }

  return (
    <>
      <style>{HIGHLIGHT_STYLES}</style>
      <div
        ref={root}
        className="annotated-problem-content"
        onPointerUp={captureSelection}
        onKeyUp={captureSelection}
        onClick={(event) => {
          if (window.getSelection()?.toString().trim()) return;
          for (const [id, range] of ranges.current) {
            const hit = Array.from(range.getClientRects()).some(
              (rect) =>
                event.clientX >= rect.left &&
                event.clientX <= rect.right &&
                event.clientY >= rect.top &&
                event.clientY <= rect.bottom,
            );
            if (hit) {
              onFocus(id);
              break;
            }
          }
        }}
      >
        {children}
      </div>
      {selection && (
        <div
          className="problem-selection-toolbar"
          role="toolbar"
          aria-label={t("选区快捷操作")}
          style={{ left: selection.left, top: selection.top }}
          onPointerDown={(event) => event.preventDefault()}
        >
          <Highlighter size={14} />
          {COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={`problem-highlight-color color-${color.id}`}
              aria-label={t(color.label)}
              title={t(color.label)}
              onClick={() => addAnnotation(color.id, false)}
            />
          ))}
          <button
            type="button"
            className="problem-add-note"
            onClick={() => {
              const text = selection.anchor.quote;
              setSelection(null);
              window.getSelection()?.removeAllRanges();
              void navigator.clipboard
                .writeText(text)
                .then(() => toast.success(t("已复制选中内容")))
                .catch(() => toast.error(t("复制失败")));
            }}
          >
            <Copy size={14} />
            {t("复制")}
          </button>
          {onAskSelection && (
            <button
              type="button"
              className="problem-ask-selection"
              onClick={() => {
                if (!selection) return;
                const { quote, prefix, suffix } = selection.anchor;
                setSelection(null);
                window.getSelection()?.removeAllRanges();
                onAskSelection({ quote, section, prefix, suffix });
              }}
            >
              <Bot size={14} />
              {t("只问这处")}
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t("关闭")}
            onClick={() => setSelection(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
}

export function ProblemAnnotationsPanel({
  annotations,
  focusedId,
  readOnly,
  isSaving,
  error,
  onSave,
  onDelete,
  onClearAll,
  onFocus,
  onAsk,
  onAskSingle,
  onRetry,
  onClose,
}: {
  annotations: ProblemAnnotation[];
  focusedId: string;
  readOnly: boolean;
  isSaving: boolean;
  error: string;
  onSave: (annotation: ProblemAnnotation) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onFocus: (annotation: ProblemAnnotation) => void;
  onAsk: () => void;
  onAskSingle?: (annotation: ProblemAnnotation) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const container = useRef<HTMLElement>(null);
  const [editingNoteId, setEditingNoteId] = useState("");
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  useEffect(() => {
    if (!focusedId) return;
    const row = container.current?.querySelector<HTMLElement>(
      `[data-note-id="${CSS.escape(focusedId)}"]`,
    );
    row?.scrollIntoView({ block: "nearest" });
    const focused = annotations.find((item) => item.id === focusedId);
    if (!readOnly && focused && !focused.note.trim()) {
      const openTimer = window.setTimeout(() => setEditingNoteId(focusedId), 0);
      return () => window.clearTimeout(openTimer);
    }
  }, [focusedId, annotations, readOnly]);

  useEffect(() => {
    if (!editingNoteId) return;
    const row = container.current?.querySelector<HTMLElement>(
      `[data-note-id="${CSS.escape(editingNoteId)}"]`,
    );
    row?.querySelector("textarea")?.focus({ preventScroll: true });
  }, [editingNoteId]);

  return (
    <aside
      ref={container}
      className="problem-annotations-panel"
      aria-label={t("高亮与笔记")}
    >
      <header>
        <strong>
          <StickyNote size={15} />
          {t("高亮与笔记")} <span>{annotations.length}</span>
        </strong>
        <div className="problem-annotations-head-actions">
          {!readOnly && annotations.length > 0 && (
            confirmClearAll ? (
              <div className="problem-clear-confirm">
                <button
                  type="button"
                  className="problem-clear-confirm-btn"
                  onClick={() => {
                    onClearAll();
                    setConfirmClearAll(false);
                    setEditingNoteId("");
                  }}
                >
                  {t("确认清空")}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setConfirmClearAll(false)}
                >
                  {t("取消")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="problem-clear-all-btn"
                title={t("一键清空全部笔记")}
                aria-label={t("一键清空全部笔记")}
                onClick={() => setConfirmClearAll(true)}
              >
                <Trash2 size={13} />
                <span>{t("清空全部")}</span>
              </button>
            )
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t("关闭笔记")}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>
      <div className="problem-annotations-list">
        {!annotations.length && (
          <p className="problem-annotations-empty">
            {t("选中题目或题解里的文字，添加高亮与笔记。")}
          </p>
        )}
        {annotations.map((annotation) => {
          const isEditing = !readOnly && editingNoteId === annotation.id;
          return (
            <article
              key={annotation.id}
              data-note-id={annotation.id}
              className={`problem-annotation color-${annotation.color}${focusedId === annotation.id ? " is-focused" : ""}`}
            >
              <div className="problem-annotation-meta">
                <span className="problem-annotation-tag">
                  {t(annotation.section === "solution" ? "题解" : "问题描述")} ·{" "}
                  {annotation.locale === "en" ? "EN" : "中文"}
                </span>
                <div className="problem-annotation-tools">
                  {onAskSingle && (
                    <button
                      type="button"
                      className="problem-annotation-ask"
                      title={t("只问 Web AI 这一处代码或文字")}
                      aria-label={t("只问这一处")}
                      onClick={() => onAskSingle(annotation)}
                    >
                      <Bot size={12} />
                      <span>{t("问 AI")}</span>
                    </button>
                  )}
                  {!readOnly && (
                    <>
                      <div className="problem-annotation-colors">
                        {COLORS.map(({ id, label }) => (
                          <button
                            key={id}
                            type="button"
                            className={`problem-highlight-color color-${id}`}
                            aria-label={t(label)}
                            aria-pressed={annotation.color === id}
                            onClick={() => onSave({ ...annotation, color: id })}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        className="icon-button problem-annotation-delete"
                        aria-label={t("删除笔记")}
                        onClick={() => onDelete(annotation.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="problem-annotation-quote"
                onClick={() => onFocus(annotation)}
              >
                {annotation.quote}
              </button>
              {isEditing ? (
                <textarea
                  className="problem-note-inline-input"
                  aria-label={t("我的批注")}
                  placeholder={t("写下你的理解、推导或疑问…")}
                  value={annotation.note}
                  rows={3}
                  maxLength={8000}
                  onChange={(event) =>
                    onSave({ ...annotation, note: event.target.value })
                  }
                  onBlur={() => setEditingNoteId("")}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setEditingNoteId("");
                    }
                  }}
                />
              ) : (
                <div
                  role={readOnly ? undefined : "button"}
                  tabIndex={readOnly ? undefined : 0}
                  className={`problem-note-text${annotation.note.trim() ? "" : " is-placeholder"}`}
                  onClick={() => {
                    if (!readOnly) setEditingNoteId(annotation.id);
                  }}
                  onKeyDown={(event) => {
                    if (!readOnly && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      setEditingNoteId(annotation.id);
                    }
                  }}
                >
                  {annotation.note.trim() || t("点击写下你的理解、推导或疑问…")}
                </div>
              )}
            </article>
          );
        })}
      </div>
      <footer>
        {error ? (
          <button className="text-button text-error" onClick={onRetry}>
            {t("保存失败 · 点击重试")}
          </button>
        ) : (
          <span className="muted">
            {t(isSaving ? "正在保存…" : "自动保存笔记")}
          </span>
        )}
        <button type="button" className="button button-small" onClick={onAsk}>
          <Bot size={14} />
          {t("问 Web AI")}
        </button>
      </footer>
    </aside>
  );
}
