"use client";

import "@/app/webai-modals.css";
import { useMemo, useState } from "react";
import { Check, ClipboardPaste, Copy, Download, Image as ImageIcon, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import {
  buildVisualImageInstructions,
  getVisualStyleById,
  loadSavedVisualStyle,
  saveVisualStyle,
  type WebAiVisualStyleId,
} from "@/lib/web-ai-visual";
import { attachmentSrc, type Attachment } from "@/lib/wishlist-types";
import { Modal } from "./ui";
import { WebAiVisualStylePicker } from "./web-ai-visual-picker";

const WISH_WEBAI_MODE_KEY = "torchcode:webai_wish_mode_v1";

export type WishPromptMode = "refine" | "explain" | "diagram";

export function loadSavedWishWebAiMode(): "explain" | "diagram" {
  if (typeof window === "undefined") return "explain";
  try {
    const saved = window.localStorage.getItem(WISH_WEBAI_MODE_KEY);
    if (saved === "diagram" || saved === "explain") return saved;
  } catch {
    // ignore storage errors
  }
  return "explain";
}

function saveWishWebAiMode(mode: WishPromptMode): void {
  if (mode === "refine" || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WISH_WEBAI_MODE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

async function composeStitchedImagesBlob(images: Attachment[]): Promise<Blob> {
  const loaded = await Promise.all(
    images.map(
      (att) =>
        new Promise<{ img: HTMLImageElement; filename: string }>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => resolve({ img, filename: att.filename });
          img.onerror = () => reject(new Error(`Failed to load ${att.filename}`));
          img.src = attachmentSrc(att);
        }),
    ),
  );
  const padding = 20;
  const headerH = 30;
  const gap = 18;
  const maxWidth = Math.min(
    1800,
    Math.max(480, ...loaded.map(({ img }) => img.naturalWidth || 800)),
  );
  const scaled = loaded.map(({ img, filename }) => {
    const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
    return {
      img,
      filename,
      w: Math.round(img.naturalWidth * scale),
      h: Math.round(img.naturalHeight * scale),
    };
  });
  const totalHeight =
    padding * 2 +
    scaled.reduce((acc, item, idx) => acc + headerH + item.h + (idx > 0 ? gap : 0), 0);
  const canvas = document.createElement("canvas");
  canvas.width = maxWidth + padding * 2;
  canvas.height = totalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#0B0C0E";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let y = padding;
  for (let i = 0; i < scaled.length; i++) {
    const item = scaled[i];
    ctx.fillStyle = "#E06C38";
    ctx.font = "600 14px ui-monospace, Consolas, sans-serif";
    ctx.fillText(`#${i + 1}  ${item.filename}`, padding, y + 18);
    y += headerH;
    ctx.drawImage(item.img, padding, y, item.w, item.h);
    y += item.h + gap;
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Canvas toBlob returned null"));
    }, "image/png");
  });
}

export type PromptWishTarget = {
  id: string;
  title: string;
  prompt: string;
  images: Attachment[];
  mode?: WishPromptMode;
  feedbackId?: string;
  roundNo?: number;
  selection?: string;
  draftFeedback?: string;
  activeFeedbackId?: string;
  fromFeedbackComposer?: boolean;
};

const EXPLAIN_QUICK_QUESTIONS: { zh: string; en: string }[] = [
  { zh: "全部翻成人话，别讲黑话", en: "Explain everything in plain everyday terms" },
  { zh: "我该怎么自己验收生效？", en: "How can I verify these changes myself?" },
  { zh: "有没有潜在风险或遗漏？", en: "Are there any hidden risks or gaps?" },
];

function apiPromptMode(mode: WishPromptMode): "refine" | "explain" {
  return mode === "refine" ? "refine" : "explain";
}

export function WishPromptModal({
  wish,
  canEdit,
  onClose,
  onApplyFeedback,
  onApplySpec,
}: {
  wish: PromptWishTarget;
  canEdit: boolean;
  onClose: () => void;
  onApplyFeedback?: (feel: string) => Promise<boolean>;
  onApplySpec?: (specMd: string) => Promise<boolean>;
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const hasSelection = Boolean(wish.selection?.trim());
  const [mode, setMode] = useState<WishPromptMode>(wish.mode ?? "refine");
  const [scope, setScope] = useState<"focused" | "full">(hasSelection ? "focused" : "full");
  const [basePromptText, setBasePromptText] = useState(wish.prompt);
  const [visualStyle, setVisualStyle] = useState<WebAiVisualStyleId>(() => loadSavedVisualStyle());
  const [visualHint, setVisualHint] = useState("");
  const [question, setQuestion] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [replyError, setReplyError] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);
  const [isSavingReply, setIsSavingReply] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isStitching, setIsStitching] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);

  const activeStyleMeta = getVisualStyleById(visualStyle);
  const activeStyleName = zh ? activeStyleMeta.labelZh : activeStyleMeta.labelEn;
  const isExplainLike = mode === "explain" || mode === "diagram";
  const isDiagram = mode === "diagram";
  const isFocusedScope = isExplainLike && hasSelection && scope === "focused";

  const effectivePromptText = useMemo(() => {
    if (mode !== "diagram") return basePromptText;
    const visualBlock = buildVisualImageInstructions({
      styleId: visualStyle,
      customHint: visualHint,
      subject: "wish",
      locale: zh ? "zh-CN" : "en",
    }).join("\n");
    const lines = basePromptText.split("\n");
    if (lines.length > 1 && lines[0].startsWith("# ")) {
      return [lines[0], "", visualBlock, "", ...lines.slice(1)].join("\n").trim();
    }
    return `${visualBlock}\n\n${basePromptText}`.trim();
  }, [basePromptText, mode, visualHint, visualStyle, zh]);

  async function regeneratePrompt(
    overrideMode?: WishPromptMode,
    overrideQuestion?: string,
    overrideScope?: "focused" | "full",
  ) {
    const nextMode = overrideMode ?? mode;
    const backendMode = apiPromptMode(nextMode);
    const nextQuestion = overrideQuestion !== undefined ? overrideQuestion : question;
    const nextScope = overrideScope ?? scope;
    setIsUpdating(true);
    try {
      const params = new URLSearchParams();
      params.set("mode", backendMode);
      params.set("locale", locale);
      if (nextQuestion.trim()) params.set("question", nextQuestion.trim());
      if (backendMode === "refine" && wish.draftFeedback?.trim()) {
        params.set("draft_feedback", wish.draftFeedback.trim().slice(0, 3500));
      }
      if (backendMode === "explain" && wish.feedbackId) {
        params.set("feedback_id", wish.feedbackId);
      }
      if (backendMode === "explain" && nextScope === "focused" && wish.selection?.trim()) {
        params.set("selection", wish.selection.trim().slice(0, 2800));
      }
      const data = await api<{ prompt: string }>(`/wishes/${wish.id}/prompt?${params.toString()}`);
      setBasePromptText(data.prompt);
      setCopied(false);
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setIsUpdating(false);
    }
  }

  function switchMode(nextMode: WishPromptMode) {
    if (nextMode === mode) return;
    const prevBackend = apiPromptMode(mode);
    const nextBackend = apiPromptMode(nextMode);
    setMode(nextMode);
    saveWishWebAiMode(nextMode);
    setCopied(false);
    setStatusMessage("");
    if (prevBackend !== nextBackend) {
      setQuestion("");
      void regeneratePrompt(nextMode, "", scope);
    }
  }

  function switchScope(nextScope: "focused" | "full") {
    if (nextScope === scope) return;
    setScope(nextScope);
    setCopied(false);
    setStatusMessage("");
    void regeneratePrompt(mode, question, nextScope);
  }

  async function copyPrompt() {
    setStatusMessage("");
    try {
      await navigator.clipboard.writeText(effectivePromptText);
      setCopied(true);
      setStatusMessage(
        isDiagram
          ? t("已复制「{0}」图解提示词！发给支持生图的 Web AI（如 ChatGPT / Gemini）即可直接画图讲解。", activeStyleName)
          : mode === "refine"
            ? t("已复制梳理提示词！发给 Web AI 后把整理好的内容贴回下方即可一键保存。")
            : isFocusedScope
              ? t("已复制单段解读提示词！发给任意 Web AI 即可直击这句改动。")
              : t("已复制解读提示词！发给任意 Web AI 即可获得大白话拆解与验收指南。"),
      );
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setStatusMessage(t("复制失败，请展开下方预览手动复制。"));
    }
  }

  async function pasteFromClipboard() {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        toast.error(zh ? "剪贴板里没有可粘贴的文字" : "Clipboard has no text to paste");
        return;
      }
      setReplyDraft(clip.slice(0, 20000));
      setReplyError("");
      toast.success(zh ? "已从剪贴板粘贴内容" : "Pasted from clipboard");
    } catch {
      toast.error(zh ? "请直接在下方输入框按 Ctrl+V 粘贴" : "Press Ctrl+V directly inside the box below");
    }
  }

  async function stitchAndHandle(action: "copy" | "download") {
    if (!wish.images.length) return;
    setIsStitching(true);
    setStatusMessage("");
    try {
      const blob = await composeStitchedImagesBlob(wish.images);
      if (action === "copy" && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          setCopiedImage(true);
          setStatusMessage(t("已将 {0} 张截图合成为 1 张长图并复制到剪贴板，直接 Ctrl+V 贴给 Web AI！", wish.images.length));
          window.setTimeout(() => setCopiedImage(false), 2400);
          return;
        } catch {
          // Fall back to direct PNG download if browser blocks clipboard image write
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `wish-${wish.id}-screenshots.png`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage(t("已下载合成长图（含 {0} 张截图），可直接拖进 Web AI 对话框", wish.images.length));
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setIsStitching(false);
    }
  }

  async function handleApply(fn: (text: string) => Promise<boolean>) {
    const cleaned = replyDraft.trim();
    if (!cleaned) return;
    setIsSavingReply(true);
    setReplyError("");
    try {
      const ok = await fn(cleaned);
      if (!ok) {
        const msg = zh
          ? "保存失败，请检查该反馈是否仍为待处理状态或稍后重试。"
          : "Could not save reply — check if this feedback is still active and try again.";
        setReplyError(msg);
        toast.error(msg);
      }
    } catch (failure) {
      const msg = errorMessage(failure);
      setReplyError(msg);
      toast.error(msg);
    } finally {
      setIsSavingReply(false);
    }
  }

  const modalTitle = isDiagram
    ? t("问 Web AI · 图解模式")
    : mode === "explain"
      ? isFocusedScope
        ? t("问 Web AI · 单段精准讲解")
        : wish.roundNo
          ? t("问 Web AI · 解读 Round #{0} 做了什么", wish.roundNo)
          : t("问 Web AI · 解读 Agent 做了什么")
      : t("问 Web AI · 梳理痛点与感受");

  const copyLabel = isDiagram
    ? t("复制图解提示词（{0}）", activeStyleName)
    : mode === "refine"
      ? t("复制梳理提示词")
      : isFocusedScope
        ? t("复制单段解读提示词")
        : t("复制解读提示词");

  const feedbackButtonLabel = wish.fromFeedbackComposer
    ? t("回填到体验反馈框")
    : wish.activeFeedbackId
      ? t("一键更新最新体验反馈")
      : zh
        ? "回填到体验反馈框"
        : "Fill into feedback box";

  return (
    <Modal title={modalTitle} onClose={onClose} isBusy={isSavingReply}>
      <div className="doc-webai-modal">
        <div className="doc-webai-topbar">
          <div className="doc-webai-scope-controls">
            <div className="tc-seg-switch" role="tablist" aria-label={t("选择讲解方式")}>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "explain"}
                className={mode === "explain" ? "is-active" : ""}
                disabled={isUpdating}
                onClick={() => switchMode("explain")}
              >
                {t("解读改动")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isDiagram}
                className={isDiagram ? "is-active" : ""}
                disabled={isUpdating}
                onClick={() => switchMode("diagram")}
              >
                <ImageIcon size={12} aria-hidden="true" />
                {t("图解模式")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "refine"}
                className={mode === "refine" ? "is-active" : ""}
                disabled={isUpdating}
                onClick={() => switchMode("refine")}
              >
                <Sparkles size={12} aria-hidden="true" />
                {t("梳理感受与反馈")}
              </button>
            </div>
            {isExplainLike && hasSelection && (
              <div className="tc-seg-switch" role="tablist" aria-label={t("选择提问范围")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isFocusedScope}
                  className={isFocusedScope ? "is-active" : ""}
                  disabled={isUpdating}
                  onClick={() => switchScope("focused")}
                >
                  {t("仅问这一处")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isFocusedScope}
                  className={!isFocusedScope ? "is-active" : ""}
                  disabled={isUpdating}
                  onClick={() => switchScope("full")}
                >
                  {t("完整交付上下文")}
                </button>
              </div>
            )}
          </div>
          {(wish.roundNo || wish.images.length > 0) && (
            <div className="doc-webai-meta-strip">
              {wish.roundNo && <span>Round #{wish.roundNo}</span>}
              {wish.images.length > 0 && <span>{t("{0} 张截图", wish.images.length)}</span>}
            </div>
          )}
        </div>

        <div className="doc-webai-controls">
          {isDiagram && (
            <WebAiVisualStylePicker
              value={visualStyle}
              onChange={(next) => {
                setVisualStyle(next);
                saveVisualStyle(next);
                setCopied(false);
                setStatusMessage("");
              }}
              customHint={visualHint}
              onCustomHintChange={(next) => {
                setVisualHint(next);
                setCopied(false);
              }}
            />
          )}

          {isFocusedScope && wish.selection && (
            <div className="doc-ai-focus-card">
              <div className="doc-ai-focus-head">
                <strong>{t("聚焦片段（不附带无关冗长内容）")}</strong>
                <span className="doc-ai-focus-source">
                  {wish.roundNo ? t("来自 Round #{0} 回复", wish.roundNo) : t("来自交付说明")}
                </span>
              </div>
              <blockquote className="doc-ai-focus-quote">{wish.selection.trim()}</blockquote>
            </div>
          )}

          {isExplainLike && (
            <div className="doc-webai-quick-chips" aria-label={t("快捷追问")}>
              {EXPLAIN_QUICK_QUESTIONS.map((chip) => {
                const label = zh ? chip.zh : chip.en;
                const active = question.trim() === label;
                return (
                  <button
                    key={chip.en}
                    type="button"
                    className={`doc-webai-quick-chip${active ? " is-active" : ""}`}
                    disabled={isUpdating}
                    onClick={() => {
                      const nextQ = active ? "" : label;
                      setQuestion(nextQ);
                      void regeneratePrompt(mode, nextQ, scope);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="wishlist-prompt-question">
            <input
              className="field"
              value={question}
              maxLength={500}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void regeneratePrompt();
                }
              }}
              placeholder={
                isExplainLike
                  ? t("哪句改动或术语没看懂？输入追问（可选）")
                  : t("想重点表达哪种不舒服或期望感受？（可选）")
              }
              aria-label={t("补充提问（可选）")}
            />
            <button
              type="button"
              className="button button-small"
              disabled={isUpdating}
              onClick={() => void regeneratePrompt()}
            >
              {isUpdating ? t("更新中…") : t("更新提示词")}
            </button>
          </div>

          {wish.images.length > 0 && (
            <div className="doc-webai-step">
              <span className="doc-webai-step-label">
                {t("第 1 步：把 {0} 张截图合成长图贴给 Web AI", wish.images.length)}
              </span>
              <div className="doc-webai-btn-row">
                <button
                  type="button"
                  className="button doc-webai-img-btn"
                  disabled={isStitching}
                  onClick={() => void stitchAndHandle("copy")}
                >
                  {isStitching ? <Loader2 size={14} className="spin" /> : copiedImage ? <Check size={14} /> : <ImageIcon size={14} />}
                  {t(copiedImage ? "已复制合成长图" : "合成长图并复制（{0} 张）", wish.images.length)}
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={isStitching}
                  onClick={() => void stitchAndHandle("download")}
                >
                  <Download size={14} />
                  {t("下载 PNG")}
                </button>
              </div>
            </div>
          )}

          <div className="doc-webai-action-row">
            <button
              type="button"
              className="button button-primary"
              disabled={isUpdating}
              onClick={() => void copyPrompt()}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? t("已复制提示词") : copyLabel}
            </button>
          </div>

          {statusMessage && (
            <p className="doc-webai-status" role="status">
              <Sparkles size={14} />
              <span>{statusMessage}</span>
            </p>
          )}

          {!isExplainLike && canEdit && (onApplyFeedback || onApplySpec) && (
            <div className="doc-webai-inline-box">
              <div className="doc-webai-section-head">
                <span className="doc-webai-section-label">
                  {t("第 2 步：贴回 Web AI 整理好的内容，一键保存")}
                </span>
                <button
                  type="button"
                  className="text-button"
                  disabled={isSavingReply}
                  onClick={() => void pasteFromClipboard()}
                >
                  <ClipboardPaste size={13} />
                  {zh ? "从剪贴板粘贴" : "Paste"}
                </button>
              </div>
              <textarea
                className="field wishlist-spec-input"
                rows={4}
                maxLength={20000}
                value={replyDraft}
                disabled={isSavingReply}
                onChange={(event) => {
                  setReplyDraft(event.target.value);
                  if (replyError) setReplyError("");
                }}
                placeholder={t(
                  onApplyFeedback
                    ? "把 Web AI 回复里整理好的体验反馈或需求说明粘贴到这里…"
                    : "把 Web AI 回复里整理好的需求说明粘贴到这里…",
                )}
              />
              {replyError && (
                <p className="wishlist-error" role="alert">
                  {replyError}
                </p>
              )}
              <div className="wishlist-feedback-actions">
                {onApplyFeedback && (
                  <button
                    type="button"
                    className="button button-small button-primary"
                    disabled={isSavingReply || !replyDraft.trim()}
                    onClick={() => void handleApply(onApplyFeedback)}
                  >
                    <Check size={13} />
                    {feedbackButtonLabel}
                  </button>
                )}
                {onApplySpec && (
                  <button
                    type="button"
                    className={onApplyFeedback ? "button button-small" : "button button-small button-primary"}
                    disabled={isSavingReply || !replyDraft.trim()}
                    onClick={() => void handleApply(onApplySpec)}
                  >
                    <Check size={13} />
                    {t("一键写入需求说明")}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <details className="doc-webai-prompt-details">
          <summary>{t("预览将发送给 Web AI 的完整提示词")}</summary>
          <pre className="doc-webai-prompt-pre">{effectivePromptText}</pre>
        </details>
      </div>
    </Modal>
  );
}
