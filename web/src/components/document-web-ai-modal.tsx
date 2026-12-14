"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, Image as ImageIcon, Loader2, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import type { AnswerArea, DrawingStroke, TextHighlight } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { Modal } from "./ui";

const HIGHLIGHT_FILL: Record<string, string> = {
  yellow: "rgba(250, 204, 21, 0.38)",
  green: "rgba(74, 222, 128, 0.34)",
  blue: "rgba(96, 165, 250, 0.34)",
  rose: "rgba(251, 113, 133, 0.36)",
};

function drawStrokesOnCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: DrawingStroke[],
  offsetX: number,
  offsetY: number,
  width: number,
  height: number,
  scaleFactor: number,
) {
  for (const stroke of strokes) {
    if (!stroke.points.length) continue;
    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1.2, stroke.size * scaleFactor);
    ctx.globalAlpha = stroke.opacity;
    if (stroke.tool === "highlighter") {
      ctx.globalCompositeOperation = "multiply";
    }
    ctx.beginPath();
    const pts = stroke.points.map(([nx, ny]) => [offsetX + nx * width, offsetY + ny * height] as const);
    if (pts.length === 1) {
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[0][0] + 0.5, pts[0][1]);
    } else {
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxHeight: number,
  lineHeight: number,
) {
  const paragraphs = text.split("\n");
  let cursorY = y;
  for (const para of paragraphs) {
    let line = "";
    for (const ch of Array.from(para)) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, x, cursorY);
        cursorY += lineHeight;
        if (cursorY > y + maxHeight) return;
        line = ch;
      } else {
        line = test;
      }
    }
    ctx.fillText(line, x, cursorY);
    cursorY += lineHeight;
    if (cursorY > y + maxHeight) return;
  }
}

export async function compositePageSnapshot({
  baseCanvas,
  fallbackText,
  documentTitle,
  pageNumber,
  strokes,
  highlights,
  answerAreas,
}: {
  baseCanvas: HTMLCanvasElement | null;
  fallbackText?: string;
  documentTitle: string;
  pageNumber: number;
  strokes: DrawingStroke[];
  highlights: TextHighlight[];
  answerAreas: AnswerArea[];
}): Promise<{ blob: Blob; dataUrl: string }> {
  const out = document.createElement("canvas");
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable");

  let width = 1240;
  let height = 1600;
  if (baseCanvas && baseCanvas.width > 0 && baseCanvas.height > 0) {
    const scale = Math.min(2.0, Math.max(1.0, 1400 / baseCanvas.width));
    width = Math.round(baseCanvas.width * scale);
    height = Math.round(baseCanvas.height * scale);
    out.width = width;
    out.height = height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(baseCanvas, 0, 0, width, height);
  } else {
    out.width = width;
    out.height = height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#18181b";
    ctx.font = "600 28px Inter, 'Microsoft YaHei', sans-serif";
    ctx.fillText(documentTitle.slice(0, 60), 56, 72);
    ctx.fillStyle = "#3f3f46";
    ctx.font = "18px Inter, 'Microsoft YaHei', sans-serif";
    drawWrappedText(ctx, (fallbackText || "").slice(0, 3500), 56, 120, width - 112, height - 180, 30);
  }

  const scaleFactor = width / 820;

  // 1. Highlights
  for (const hl of highlights) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = HIGHLIGHT_FILL[hl.color] || HIGHLIGHT_FILL.yellow;
    for (const [rx, ry, rw, rh] of hl.rects) {
      ctx.fillRect(rx * width, ry * height, rw * width, rh * height);
    }
    ctx.restore();
  }

  // 2. Page-level freehand drawing strokes
  drawStrokesOnCanvas(ctx, strokes, 0, 0, width, height, scaleFactor);

  // 3. Answer areas (paper box + typed notes + strokes inside each answer area)
  for (const area of answerAreas) {
    if (area.collapsed) continue;
    const ax = area.x * width;
    const ay = area.y * height;
    const aw = area.width * width;
    const ah = area.height * height;
    const headerH = Math.max(24, Math.round(24 * scaleFactor));

    ctx.save();
    ctx.fillStyle = "#f5f8ff";
    ctx.fillRect(ax, ay, aw, ah);
    ctx.strokeStyle = "#60a5fa";
    ctx.lineWidth = Math.max(1.5, 1.5 * scaleFactor);
    ctx.setLineDash([6 * scaleFactor, 4 * scaleFactor]);
    ctx.strokeRect(ax, ay, aw, ah);
    ctx.setLineDash([]);

    // Header badge
    ctx.fillStyle = "rgba(59, 130, 246, 0.14)";
    ctx.fillRect(ax, ay, aw, headerH);
    ctx.fillStyle = "#1e3a8a";
    ctx.font = `600 ${Math.round(12 * scaleFactor)}px Inter, 'Microsoft YaHei', sans-serif`;
    ctx.fillText(`答题区 (P.${pageNumber})`, ax + 10 * scaleFactor, ay + Math.round(16 * scaleFactor));

    const bodyY = ay + headerH;
    const bodyH = Math.max(10, ah - headerH);
    if (area.text.trim()) {
      ctx.fillStyle = "#18181b";
      ctx.font = `${Math.round(14 * scaleFactor)}px Inter, 'Microsoft YaHei', sans-serif`;
      drawWrappedText(
        ctx,
        area.text,
        ax + 12 * scaleFactor,
        bodyY + Math.round(20 * scaleFactor),
        aw - 24 * scaleFactor,
        bodyH - 16 * scaleFactor,
        Math.round(22 * scaleFactor),
      );
    }
    if (area.strokes.length) {
      drawStrokesOnCanvas(ctx, area.strokes, ax, bodyY, aw, bodyH, scaleFactor);
    }
    ctx.restore();
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    out.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("PNG export failed"));
    }, "image/png");
  });
  return { blob, dataUrl: out.toDataURL("image/png") };
}

export function buildCurrentPageWebAiPrompt({
  documentTitle,
  isPdf,
  pageNumber,
  pageText,
  highlights,
  answerAreas,
  strokeCount,
  hasCompositeImage,
  userQuestion,
}: {
  documentTitle: string;
  isPdf: boolean;
  pageNumber: number;
  pageText: string;
  highlights: TextHighlight[];
  answerAreas: AnswerArea[];
  strokeCount: number;
  hasCompositeImage: boolean;
  userQuestion: string;
}): string {
  const lines: string[] = [
    `# TorchCode 阅读学习助手 · 当前页深度讲解与批改`,
    "",
    `- **文档**：${documentTitle}`,
    ...(isPdf ? [`- **当前页码**：第 ${pageNumber} 页`] : []),
    ...(hasCompositeImage
      ? [
          `- **附图说明**：我已同时粘贴了当前页的合成截图（包含原页内容、我的高亮标注、手写涂鸦 ${strokeCount} 笔、以及 ${answerAreas.length} 个答题区内的手写/推导内容）。请务必结合截图里的手写与圈画一起批改！`,
        ]
      : []),
    ...(userQuestion.trim() ? ["", `## 我的重点问题 / 当前卡点`, userQuestion.trim()] : []),
    "",
    "## 请按以下 3 个部分回复我",
    "1. **当前页核心讲解**：用清晰直觉的语言拆解本页的核心概念、公式推导或题目要求（避免空话，直击本质）。",
    "2. **批改与纠偏（结合我的笔记、答题区与截图手写）**：逐条检查我写下的理解、推导或手写过程——明确指出哪些是对的、哪些存在概念偏差/推导漏洞/边界遗漏，并给出具体修正。",
    "3. **继续下一步思考引导**：基于我现在已经掌握的部分，给出 2–3 个循序渐进的下一步思考提示或追问，帮我继续独立往下推（先给引导思路，再按需给出关键结论）。",
  ];

  if (highlights.length) {
    lines.push("", "## 我在本页的高亮与笔记");
    highlights.forEach((hl, idx) => {
      lines.push(`${idx + 1}. **高亮摘录**：> ${hl.quote.replace(/\n+/g, " ")}`);
      if (hl.note.trim()) {
        lines.push(`   - **我的笔记**：${hl.note.trim()}`);
      }
    });
  }

  const typedAreas = answerAreas.filter((a) => a.text.trim() || a.strokes.length > 0);
  if (typedAreas.length) {
    lines.push("", "## 我在本页答题区中的作答与思考");
    typedAreas.forEach((area, idx) => {
      const note = area.text.trim();
      const strokeHint = area.strokes.length ? `（含 ${area.strokes.length} 笔手写推导，见附图）` : "";
      lines.push(`${idx + 1}. ${note || "手写推导"}${strokeHint}`);
    });
  }

  if (pageText.trim()) {
    lines.push(
      "",
      isPdf ? `## 本页原文参考（第 ${pageNumber} 页提取文本）` : "## 文档内容参考",
      "```text",
      pageText.trim().slice(0, 14000),
      "```",
    );
  }

  return lines.join("\n");
}

export function DocumentWebAiModal({
  documentId,
  documentTitle,
  isPdf,
  pageNumber,
  fallbackText,
  pageStrokes,
  pageHighlights,
  pageAnswerAreas,
  getBaseCanvas,
  onClose,
}: {
  documentId: string;
  documentTitle: string;
  isPdf: boolean;
  pageNumber: number;
  fallbackText?: string;
  pageStrokes: DrawingStroke[];
  pageHighlights: TextHighlight[];
  pageAnswerAreas: AnswerArea[];
  getBaseCanvas: () => HTMLCanvasElement | null;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [pageText, setPageText] = useState(fallbackText || "");
  const [isLoadingText, setIsLoadingText] = useState(isPdf);
  const [snapshot, setSnapshot] = useState<{ blob: Blob; dataUrl: string } | null>(null);
  const [isCapturing, setIsCapturing] = useState(true);
  const [userQuestion, setUserQuestion] = useState("");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  const totalStrokes = pageStrokes.length + pageAnswerAreas.reduce((sum, a) => sum + a.strokes.length, 0);

  useEffect(() => {
    if (!isPdf) return;
    const controller = new AbortController();
    void api<{ text: string }>(`/documents/${documentId}/text?page=${pageNumber}`, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) setPageText(res.text || "");
      })
      .catch(() => {
        if (!controller.signal.aborted) setPageText("");
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingText(false);
      });
    return () => controller.abort();
  }, [documentId, isPdf, pageNumber]);

  useEffect(() => {
    let cancelled = false;
    void compositePageSnapshot({
      baseCanvas: getBaseCanvas(),
      fallbackText: pageText || fallbackText,
      documentTitle,
      pageNumber,
      strokes: pageStrokes,
      highlights: pageHighlights,
      answerAreas: pageAnswerAreas,
    })
      .then((res) => {
        if (!cancelled) setSnapshot(res);
      })
      .catch(() => {
        if (!cancelled) setSnapshot(null);
      })
      .finally(() => {
        if (!cancelled) setIsCapturing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [documentTitle, fallbackText, getBaseCanvas, pageAnswerAreas, pageHighlights, pageNumber, pageStrokes, pageText]);

  const prompt = useMemo(
    () =>
      buildCurrentPageWebAiPrompt({
        documentTitle,
        isPdf,
        pageNumber,
        pageText,
        highlights: pageHighlights,
        answerAreas: pageAnswerAreas,
        strokeCount: totalStrokes,
        hasCompositeImage: Boolean(snapshot),
        userQuestion,
      }),
    [documentTitle, isPdf, pageNumber, pageText, pageHighlights, pageAnswerAreas, totalStrokes, snapshot, userQuestion],
  );

  async function copyImage() {
    if (!snapshot) return;
    setStatusMessage("");
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        throw new Error("clipboard_image_unsupported");
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": snapshot.blob })]);
      setCopiedImage(true);
      setStatusMessage(t("已复制当前页合成图！去 Web AI 对话框按 Ctrl+V 粘贴图片，再贴入下方提示词即可。"));
      window.setTimeout(() => setCopiedImage(false), 2500);
    } catch {
      setStatusMessage(t("当前浏览器限制直接复制图片，请点击右侧「下载 PNG」后拖入 Web AI。"));
    }
  }

  function downloadImage() {
    if (!snapshot) return;
    const url = URL.createObjectURL(snapshot.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${documentTitle.replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}_p${pageNumber}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copyPrompt() {
    setStatusMessage("");
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setStatusMessage(t("已复制讲解与批改提示词！发给任意 Web AI 即可获得纠偏与下一步思考引导。"));
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setStatusMessage(t("复制失败，请展开下方预览手动复制。"));
    }
  }

  return (
    <Modal title={t("问 Web AI · 当前页讲解与批改")} onClose={onClose} wide>
      <div className="doc-webai-modal">
        <div className="doc-webai-badges">
          <span>{isPdf ? t("第 {0} 页", pageNumber) : t("当前文档")}</span>
          <span>{t("涂鸦 {0} 笔", totalStrokes)}</span>
          <span>{t("高亮/笔记 {0} 条", pageHighlights.length)}</span>
          <span>{t("答题区 {0} 个", pageAnswerAreas.length)}</span>
          {isLoadingText && <span>{t("提取本页文字中…")}</span>}
        </div>

        <div className="doc-webai-grid">
          <div className="doc-webai-preview-box">
            {isCapturing ? (
              <div className="doc-webai-preview-loading">
                <Loader2 size={18} className="spin" />
                <span>{t("正在合成当前页画面（含涂鸦、高亮与答题区）…")}</span>
              </div>
            ) : snapshot ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={snapshot.dataUrl} alt={t("当前页合成预览")} className="doc-webai-preview-img" />
            ) : (
              <p className="muted">{t("未能生成图像预览，仍可直接复制文字与笔记提示词。")}</p>
            )}
          </div>

          <div className="doc-webai-controls">
            <label className="form-label">
              {t("补充你的问题或卡点（可选）")}
              <textarea
                className="field"
                rows={3}
                value={userQuestion}
                placeholder={t("例如：帮我看看答题区里的推导哪里有漏洞？下一步应该怎么证明？")}
                onChange={(event) => setUserQuestion(event.target.value)}
              />
            </label>

            <div className="doc-webai-step">
              <span className="doc-webai-step-label">{t("第 1 步：把带涂鸦与答题区的当前页图片贴给 Web AI")}</span>
              <div className="doc-webai-btn-row">
                <button
                  type="button"
                  className="button doc-webai-img-btn"
                  disabled={!snapshot || isCapturing}
                  onClick={() => void copyImage()}
                >
                  {copiedImage ? <Check size={15} /> : <ImageIcon size={15} />}
                  {t(copiedImage ? "已复制图片" : "复制当前页图片")}
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={!snapshot || isCapturing}
                  onClick={downloadImage}
                >
                  <Download size={15} />
                  {t("下载 PNG")}
                </button>
              </div>
            </div>

            <div className="doc-webai-step">
              <span className="doc-webai-step-label">{t("第 2 步：复制提示词（已自动附带本页原文、高亮笔记与答题区文字）")}</span>
              <div className="doc-webai-btn-row">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={isLoadingText}
                  onClick={() => void copyPrompt()}
                >
                  {copiedPrompt ? <Check size={15} /> : <Copy size={15} />}
                  {t(copiedPrompt ? "已复制提示词" : "复制讲解与批改提示词")}
                </button>
              </div>
            </div>

            {statusMessage && (
              <p className="doc-webai-status" role="status">
                <Sparkles size={14} />
                <span>{statusMessage}</span>
              </p>
            )}
          </div>
        </div>

        <details className="doc-webai-prompt-details">
          <summary>{t("预览将发送给 Web AI 的完整提示词")}</summary>
          <pre className="doc-webai-prompt-pre">{prompt}</pre>
        </details>
      </div>
    </Modal>
  );
}
