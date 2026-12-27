"use client";

import "@/app/webai-modals.css";
import { useMemo, useState } from "react";
import { BookOpen, Check, ClipboardPaste, Copy, Download, Image as ImageIcon, Loader2, Palette, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import {
  buildVisualImageInstructions,
  loadSavedVisualStyle,
  saveVisualStyle,
  type WebAiVisualStyleId,
} from "@/lib/web-ai-visual";
import { attachmentSrc, type Attachment } from "@/lib/wishlist-types";
import { Modal } from "./ui";
import { WebAiVisualStylePicker } from "./web-ai-visual-picker";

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

export type WishPromptMode = "refine" | "explain" | "diagram";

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
  const [mode, setMode] = useState<WishPromptMode>(wish.mode ?? "refine");
  const [basePromptText, setBasePromptText] = useState(wish.prompt);
  const [visualStyle, setVisualStyle] = useState<WebAiVisualStyleId>(() => loadSavedVisualStyle());
  const [visualHint, setVisualHint] = useState("");
  const [question, setQuestion] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [replyError, setReplyError] = useState("");
  const [isUpdating, setIsUpdating] = useState(false);
  const [isSavingReply, setIsSavingReply] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isStitching, setIsStitching] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);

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

  async function regeneratePrompt(overrideMode?: WishPromptMode, overrideQuestion?: string) {
    const nextMode = overrideMode ?? mode;
    const backendMode = apiPromptMode(nextMode);
    const nextQuestion = overrideQuestion !== undefined ? overrideQuestion : question;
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
      if (backendMode === "explain" && wish.selection?.trim()) {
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
    setCopied(false);
    if (prevBackend !== nextBackend) {
      setQuestion("");
      void regeneratePrompt(nextMode, "");
    }
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(effectivePromptText);
      setCopied(true);
      toast.success(t("已复制提示词"));
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("复制失败，请手动复制下方提示词。"));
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
    try {
      const blob = await composeStitchedImagesBlob(wish.images);
      if (action === "copy" && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          setCopiedImage(true);
          toast.success(t("已将 {0} 张截图合成为 1 张长图并复制到剪贴板，直接 Ctrl+V 贴给 Web AI！", wish.images.length));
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
      toast.success(t("已下载合成长图（含 {0} 张截图），可直接拖进 Web AI 对话框", wish.images.length));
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

  const isExplainLike = mode === "explain" || mode === "diagram";
  const isDiagram = mode === "diagram";
  const modalTitle = isDiagram
    ? wish.roundNo
      ? t("问 Web AI · 图解 Round #{0} 做了什么", wish.roundNo)
      : t("问 Web AI · 图解 Agent 做了什么")
    : mode === "explain"
      ? wish.roundNo
        ? t("问 Web AI · 解读 Round #{0} 做了什么", wish.roundNo)
        : t("问 Web AI · 解读 Agent 做了什么")
      : t("问 Web AI · 梳理痛点与感受");

  const feedbackButtonLabel = wish.fromFeedbackComposer
    ? t("回填到体验反馈框")
    : wish.activeFeedbackId
      ? t("一键更新最新体验反馈")
      : zh
        ? "回填到体验反馈框"
        : "Fill into feedback box";

  return (
    <Modal title={modalTitle} onClose={onClose}>
      <div className="doc-webai-modal">
        <div className="wishlist-prompt-modes" role="tablist" aria-label={t("问 Web AI 模式")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "explain"}
            className={`wishlist-prompt-mode-btn ${mode === "explain" ? "is-active" : ""}`}
            disabled={isUpdating}
            onClick={() => switchMode("explain")}
          >
            <BookOpen size={13} aria-hidden="true" />
            <span>{t("解读 Agent 做了什么")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isDiagram}
            className={`wishlist-prompt-mode-btn ${isDiagram ? "is-active" : ""}`}
            disabled={isUpdating}
            onClick={() => switchMode("diagram")}
          >
            <Palette size={13} aria-hidden="true" />
            <span>{t("图解解读")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "refine"}
            className={`wishlist-prompt-mode-btn ${mode === "refine" ? "is-active" : ""}`}
            disabled={isUpdating}
            onClick={() => switchMode("refine")}
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>{t("梳理痛点与感受")}</span>
          </button>
        </div>

        <p className="muted">
          {isDiagram
            ? t("让支持生图的 Web AI 把 Agent 的改前/改后流程与技术改动画成一张秒懂图解，附带简短大白话要点。")
            : mode === "explain"
              ? t("把 Agent 的完整交付记录打包发给 Web AI，用大白话帮你拆解改了什么、术语什么意思以及怎么自己验收。")
              : t(
                  "只让 Web AI 帮你把「现象、痛点与真实感受」说清楚，不写任何技术方案——实现与验收全权交由后续 Agent 自动完成。",
                )}
        </p>

        {isExplainLike && wish.selection && (
          <blockquote className="doc-ai-focus-quote">
            <strong>{t("重点解读划选片段")}</strong>
            <p>{wish.selection}</p>
          </blockquote>
        )}

        {isDiagram && (
          <WebAiVisualStylePicker
            value={visualStyle}
            onChange={(next) => {
              setVisualStyle(next);
              saveVisualStyle(next);
              setCopied(false);
            }}
            customHint={visualHint}
            onCustomHintChange={(next) => {
              setVisualHint(next);
              setCopied(false);
            }}
          />
        )}

        {isExplainLike && (
          <div className="wishlist-explain-chips" aria-label={t("快捷追问")}>
            {EXPLAIN_QUICK_QUESTIONS.map((chip) => {
              const label = zh ? chip.zh : chip.en;
              const active = question.trim() === label;
              return (
                <button
                  key={chip.en}
                  type="button"
                  className={`wishlist-explain-chip ${active ? "is-active" : ""}`}
                  disabled={isUpdating}
                  onClick={() => {
                    const nextQ = active ? "" : label;
                    setQuestion(nextQ);
                    void regeneratePrompt(mode, nextQ);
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
        <div className="doc-webai-btn-row">
          <button
            type="button"
            className="button button-primary"
            onClick={() => void copyPrompt()}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {t(copied ? "已复制提示词" : isDiagram ? "复制图解提示词" : "复制提示词")}
          </button>
          {wish.images.length > 0 && (
            <>
              <button
                type="button"
                className="button"
                disabled={isStitching}
                onClick={() => void stitchAndHandle("copy")}
              >
                {isStitching ? <Loader2 size={14} className="spin" /> : copiedImage ? <Check size={14} /> : <ImageIcon size={14} />}
                {t(copiedImage ? "已复制合成长图" : "合成长图并复制（{0} 张）", wish.images.length)}
              </button>
              <button
                type="button"
                className="button button-small"
                disabled={isStitching}
                onClick={() => void stitchAndHandle("download")}
                title={t("下载合成长图")}
                aria-label={t("下载合成长图")}
              >
                <Download size={14} />
              </button>
            </>
          )}
        </div>
        <details className="doc-webai-prompt-details" open>
          <summary>{t("预览将发送给 Web AI 的完整提示词")}</summary>
          <pre className="doc-webai-prompt-pre">{effectivePromptText}</pre>
        </details>

        {isExplainLike && canEdit && (
          <div className="wishlist-explain-footer">
            <button
              type="button"
              className="text-button"
              onClick={() => switchMode("refine")}
            >
              <Sparkles size={13} />
              {t("看懂后想继续让 Agent 改？切到「梳理痛点与感受」→")}
            </button>
          </div>
        )}

        {!isExplainLike && canEdit && (onApplyFeedback || onApplySpec) && (
          <div className="wishlist-prompt-apply">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span className="form-label" style={{ margin: 0 }}>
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
              rows={5}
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
    </Modal>
  );
}
