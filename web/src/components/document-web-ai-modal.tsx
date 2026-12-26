"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Download, Image as ImageIcon, Loader2, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { ANSWER_AREA_FONT_STACKS, type AnswerArea, type DrawingStroke, type TextHighlight } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import {
  computeSplicedLayout,
  mapOriginalRectToExpanded,
  renderSplicedPdfToCanvas,
} from "@/lib/pdf-splice";
import {
  buildVisualImageInstructions,
  getVisualStyleById,
  loadSavedVisualStyle,
  saveVisualStyle,
  type WebAiVisualStyleId,
} from "@/lib/web-ai-visual";
import { Modal } from "./ui";
import { WebAiVisualStylePicker } from "./web-ai-visual-picker";

const MAX_MULTI_PAGES = 6;
const DOC_WEBAI_MODE_KEY = "torchcode:webai_doc_mode_v1";

export type DocumentFocusedSelection = {
  quote: string;
  page: number;
  note?: string;
};

function extractDocSurroundingContext(
  pageText: string,
  quote: string,
  radiusChars = 480,
): string {
  const src = (pageText || "").replace(/\r\n/g, "\n").trim();
  const needle = (quote || "").replace(/\r\n/g, "\n").trim();
  if (!src || !needle) return "";
  const idx = src.indexOf(needle);
  const matchLen = needle.length;
  if (idx === -1) {
    const compactProbe = needle.replace(/\s+/g, " ").slice(0, 48).trim();
    if (compactProbe.length >= 4) {
      const normalized = src.replace(/\s+/g, " ");
      const nIdx = normalized.indexOf(compactProbe);
      if (nIdx !== -1) {
        const lo = Math.max(0, nIdx - radiusChars);
        const hi = Math.min(normalized.length, nIdx + needle.length + radiusChars);
        return normalized.slice(lo, hi).trim();
      }
    }
    return src.slice(0, radiusChars * 2).trim();
  }
  const lo = Math.max(0, idx - radiusChars);
  const hi = Math.min(src.length, idx + matchLen + radiusChars);
  return src.slice(lo, hi).trim();
}

function loadSavedDocWebAiMode(): "text" | "visual" {
  if (typeof window === "undefined") return "text";
  try {
    const saved = window.localStorage.getItem(DOC_WEBAI_MODE_KEY);
    if (saved === "visual" || saved === "text") return saved;
  } catch {
    // ignore storage errors
  }
  return "text";
}

function saveDocWebAiMode(mode: "text" | "visual"): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DOC_WEBAI_MODE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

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

function renderSingleAnnotatedPageCanvas({
  baseCanvas,
  fallbackText,
  documentTitle,
  strokes,
  highlights,
  answerAreas,
  targetWidth = 1280,
}: {
  baseCanvas: HTMLCanvasElement | null;
  fallbackText?: string;
  documentTitle: string;
  strokes: DrawingStroke[];
  highlights: TextHighlight[];
  answerAreas: AnswerArea[];
  targetWidth?: number;
}): HTMLCanvasElement {
  const out = document.createElement("canvas");
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable");

  const layout = computeSplicedLayout(answerAreas);
  const hasSplice = layout.gaps.length > 0;

  let width = targetWidth;
  let height = Math.round(targetWidth * 1.28);
  let baseHeight = height;

  if (baseCanvas && baseCanvas.width > 0 && baseCanvas.height > 0) {
    const source = hasSplice ? document.createElement("canvas") : baseCanvas;
    if (hasSplice) {
      renderSplicedPdfToCanvas(baseCanvas, source, layout);
    }
    const scale = Math.min(2.0, Math.max(0.85, targetWidth / source.width));
    width = Math.round(source.width * scale);
    height = Math.round(source.height * scale);
    baseHeight = Math.round(baseCanvas.height * scale);
    out.width = width;
    out.height = height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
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

  // 1. Highlights (mapped cleanly if PDF was spliced)
  for (const hl of highlights) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = HIGHLIGHT_FILL[hl.color] || HIGHLIGHT_FILL.yellow;
    for (const rawRect of hl.rects) {
      const [rx, ry, rw, rh] = hasSplice ? mapOriginalRectToExpanded(rawRect, layout) : rawRect;
      ctx.fillRect(rx * width, ry * height, rw * width, rh * height);
    }
    ctx.restore();
  }

  // 2. Typed notes & legacy strokes inside each spliced gap
  for (const gap of layout.gaps) {
    const ax = gap.colX0 * width;
    const aw = (gap.colX1 - gap.colX0) * width;
    const ay = gap.outY0 * baseHeight;
    const ah = (gap.outY1 - gap.outY0) * baseHeight;
    if (gap.area.text.trim()) {
      const fontStack = ANSWER_AREA_FONT_STACKS[gap.area.font_family ?? "sans"];
      const fontSize = Math.max(11, Math.min(28, gap.area.font_size ?? 14));
      const rawColor = gap.area.text_color;
      const exportInk = !rawColor || rawColor === "auto" || rawColor.toLowerCase() === "#f8fafc"
        ? "#18181b"
        : rawColor;
      ctx.save();
      ctx.fillStyle = exportInk;
      ctx.font = `${Math.round(fontSize * scaleFactor)}px ${fontStack}`;
      drawWrappedText(
        ctx,
        gap.area.text,
        ax + 16 * scaleFactor,
        ay + Math.round((fontSize + 10) * scaleFactor),
        aw - 32 * scaleFactor,
        ah - 18 * scaleFactor,
        Math.round(fontSize * 1.58 * scaleFactor),
      );
      ctx.restore();
    }
    if (gap.area.strokes.length) {
      drawStrokesOnCanvas(ctx, gap.area.strokes, ax, ay, aw, ah, scaleFactor);
    }
  }

  // 3. Page-level freehand drawing strokes (continuous across PDF + middle gaps)
  drawStrokesOnCanvas(ctx, strokes, 0, 0, width, height, scaleFactor);
  return out;
}

export async function compositeMultiPageSnapshot({
  pages,
  isPdf,
  documentTitle,
  fallbackText,
  annotationsByPage,
  allHighlights,
  allAnswerAreas,
  renderPageCanvas,
}: {
  pages: number[];
  isPdf: boolean;
  documentTitle: string;
  fallbackText?: string;
  annotationsByPage: Record<string, DrawingStroke[]>;
  allHighlights: TextHighlight[];
  allAnswerAreas: AnswerArea[];
  renderPageCanvas: (page: number) => Promise<HTMLCanvasElement | null>;
}): Promise<{ blob: Blob; dataUrl: string }> {
  const targetWidth = pages.length > 2 ? 1120 : 1280;
  const pageCanvases: { pageNum: number; canvas: HTMLCanvasElement }[] = [];

  for (const p of pages) {
    const baseCanvas = isPdf ? await renderPageCanvas(p) : null;
    const pageKey = isPdf ? String(p) : "text";
    const strokes = annotationsByPage[pageKey] || [];
    const highlights = isPdf ? allHighlights.filter((hl) => hl.page === p) : allHighlights;
    const answerAreas = isPdf ? allAnswerAreas.filter((a) => a.page === p) : allAnswerAreas;
    const rendered = renderSingleAnnotatedPageCanvas({
      baseCanvas,
      fallbackText,
      documentTitle,
      strokes,
      highlights,
      answerAreas,
      targetWidth,
    });
    pageCanvases.push({ pageNum: p, canvas: rendered });
  }

  let finalCanvas: HTMLCanvasElement;
  if (pageCanvases.length === 1) {
    finalCanvas = pageCanvases[0].canvas;
  } else {
    const dividerH = 38;
    const maxW = Math.max(...pageCanvases.map((item) => item.canvas.width));
    const totalH =
      pageCanvases.reduce((sum, item) => sum + item.canvas.height, 0) +
      dividerH * pageCanvases.length;

    finalCanvas = document.createElement("canvas");
    finalCanvas.width = maxW;
    finalCanvas.height = totalH;
    const ctx = finalCanvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D unavailable");

    ctx.fillStyle = "#e4e4e7";
    ctx.fillRect(0, 0, maxW, totalH);

    let cursorY = 0;
    for (const { pageNum, canvas } of pageCanvases) {
      // Crisp page marker strip so Vision AI knows exact page boundaries
      ctx.fillStyle = "#27272a";
      ctx.fillRect(0, cursorY, maxW, dividerH);
      ctx.fillStyle = "#f4f4f5";
      ctx.font = "600 18px Inter, 'Microsoft YaHei', sans-serif";
      ctx.fillText(`— 第 ${pageNum} 页 (P.${pageNum}) —`, 20, cursorY + 25);
      cursorY += dividerH;

      const offsetX = Math.round((maxW - canvas.width) / 2);
      ctx.drawImage(canvas, offsetX, cursorY);
      cursorY += canvas.height;
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    finalCanvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("PNG export failed"));
    }, "image/png");
  });
  return { blob, dataUrl: finalCanvas.toDataURL("image/png") };
}

export function buildMultiPageWebAiPrompt({
  documentTitle,
  isPdf,
  pages,
  textByPage,
  fallbackText,
  highlights,
  answerAreas,
  strokeCount,
  hasCompositeImage,
  userQuestion,
  visualMode = false,
  visualStyle = "anime",
  visualCustomHint = "",
  scope = "page",
  focusedSelection = null,
  includePageContext = true,
  locale = "zh-CN",
}: {
  documentTitle: string;
  isPdf: boolean;
  pages: number[];
  textByPage: Record<number, string>;
  fallbackText?: string;
  highlights: TextHighlight[];
  answerAreas: AnswerArea[];
  strokeCount: number;
  hasCompositeImage: boolean;
  userQuestion: string;
  visualMode?: boolean;
  visualStyle?: WebAiVisualStyleId;
  visualCustomHint?: string;
  scope?: "page" | "focused";
  focusedSelection?: DocumentFocusedSelection | null;
  includePageContext?: boolean;
  locale?: "zh-CN" | "en";
}): string {
  const isEn = locale === "en";
  const styleMeta = getVisualStyleById(visualStyle);

  if (scope === "focused" && focusedSelection?.quote.trim()) {
    const targetPage = focusedSelection.page || pages[0] || 1;
    const pageTag = isPdf ? ` · P.${targetPage}` : "";
    const quote = focusedSelection.quote.trim().slice(0, 4000);
    const note = (focusedSelection.note || "").trim();
    const rawPageText = isPdf ? (textByPage[targetPage] || "") : (fallbackText || "");
    const surrounding = includePageContext
      ? extractDocSurroundingContext(rawPageText, quote, 480)
      : "";

    if (isEn) {
      const lines: string[] = [
        visualMode
          ? `# Focused Passage Visual Guide (${documentTitle}${pageTag} · ${styleMeta.labelEn})`
          : `# Focused Passage Explanation (${documentTitle}${pageTag})`,
        "",
        "**Response rules: Focus strictly on the selected excerpt below — do not summarize the entire page or document. Be concise, bullet-driven, <= 2–3 sentences per point, and bold key takeaways/formulas.**",
        ...(hasCompositeImage
          ? [`- Attached page P.${targetPage} snapshot for formula/diagram layout reference.`]
          : []),
        ...(userQuestion.trim() ? ["", `**My specific question**: ${userQuestion.trim()}`] : []),
        "",
        ...(visualMode
          ? buildVisualImageInstructions({
              styleId: styleMeta.id,
              customHint: visualCustomHint,
              subject: "document",
              allowSpoiler: true,
              locale: "en",
            })
          : [
              "Please answer strictly about the Selected Excerpt below in 3 concise points:",
              "1. **What this passage says**: Explain the core meaning, terms, or formula symbols in 1–2 plain sentences.",
              `2. **Core intuition & nuance**: Highlight the key mechanism, derivation detail, or common misconception${note ? ", and review whether my note below is accurate" : ""}.`,
              "3. **Tiny concrete example**: Walk through one small numeric/tensor example so it clicks immediately.",
            ]),
        "",
        `## Selected Excerpt (${isPdf ? `Page ${targetPage}` : "Document Body"})`,
        "```text",
        quote,
        "```",
      ];
      if (note) {
        lines.push("", "## My Note on This Excerpt", "```text", note, "```");
      }
      if (surrounding && surrounding !== quote) {
        lines.push("", "## Nearby Context (Reference Only)", "```text", surrounding, "```");
      }
      return lines.join("\n");
    }

    const lines: string[] = [
      visualMode
        ? `# 单段精准图解（${documentTitle}${pageTag} · ${styleMeta.labelZh}风）`
        : `# 单段精准讲解（${documentTitle}${pageTag}）`,
      "",
      "**回答原则：只聚焦下面选中的这一小段原文，禁止泛泛总结整页或整篇文档；简短清晰、分点直击本质，每条 ≤ 2–3 句，关键结论/公式加粗。**",
      ...(hasCompositeImage
        ? [`- 已附第 ${targetPage} 页页面截图，请结合公式/图表排布一起精准讲解。`]
        : []),
      ...(userQuestion.trim() ? ["", `**我的具体疑问**：${userQuestion.trim()}`] : []),
      "",
      ...(visualMode
        ? buildVisualImageInstructions({
            styleId: styleMeta.id,
            customHint: visualCustomHint,
            subject: "document",
            allowSpoiler: true,
            locale: "zh-CN",
          })
        : [
            "请只针对下方「选中片段」按 3 点简洁回复：",
            "1. **这段在说什么**：用 1–2 句直白解释核心意思、术语或公式符号含义。",
            `2. **核心直觉与细节**：点出背后的逻辑、推导关键或容易误解之处${note ? "，并顺带批改我的笔记理解哪里对/错" : ""}。`,
            "3. **举个极小例子**：用 1 个具体的小数字/小场景走一遍，帮我瞬间看懂。",
          ]),
      "",
      `## 选中片段（${isPdf ? `第 ${targetPage} 页` : "文档正文"}）`,
      "```text",
      quote,
      "```",
    ];

    if (note) {
      lines.push("", "## 我对这一处的笔记", "```text", note, "```");
    }
    if (surrounding && surrounding !== quote) {
      lines.push("", "## 紧邻上下文（仅作参照）", "```text", surrounding, "```");
    }
    return lines.join("\n");
  }

  const pageLabel = !isPdf
    ? ""
    : pages.length === 1
      ? ` · P.${pages[0]}`
      : ` · P.${pages[0]}–P.${pages[pages.length - 1]}`;

  if (isEn) {
    const lines: string[] = [
      visualMode
        ? `# Visual Page Explanation (${documentTitle}${pageLabel} · ${styleMeta.labelEn})`
        : `# Page Explanation & Review (${documentTitle}${pageLabel})`,
      "",
      "**Response rules: Concise, bullet-driven, no filler; <= 2–3 sentences per point, bold key conclusions and formulas.**",
      ...(hasCompositeImage
        ? [
            `- Attached ${pages.length > 1 ? `multi-page (P.${pages[0]}–P.${pages[pages.length - 1]})` : "current page"} composite image (original text, highlights, ${strokeCount} stroke(s), and ${answerAreas.length} answer area(s)). Please review my handwritten work in the image as well.`,
          ]
        : []),
      ...(userQuestion.trim() ? ["", `**My question**: ${userQuestion.trim()}`] : []),
      "",
      ...(visualMode
        ? buildVisualImageInstructions({
            styleId: styleMeta.id,
            customHint: visualCustomHint,
            subject: "document",
            allowSpoiler: true,
            locale: "en",
          })
        : [
            "Please respond in 3 concise parts:",
            "1. **Core explanation**: 2–4 bullets covering the key concepts, problem intent, or formula intuition.",
            "2. **Review of my notes & answers**: Point out what is right, wrong, or missing in my notes/derivations and give direct fixes.",
            "3. **Next-step prompts**: Give 2 progressive follow-up questions to guide my next step.",
          ]),
    ];

    if (highlights.length) {
      lines.push("", "## Highlights & Notes");
      const sortedHl = [...highlights].sort((a, b) => a.page - b.page || a.created_at.localeCompare(b.created_at));
      sortedHl.forEach((hl, idx) => {
        const q = hl.quote.replace(/\n+/g, " ").trim();
        const prefix = isPdf && pages.length > 1 ? `[P.${hl.page}] ` : "";
        const quotePart = q ? `Excerpt: "${q}"` : "Page note";
        lines.push(`${idx + 1}. ${prefix}${quotePart}${hl.note.trim() ? ` | Note: ${hl.note.trim()}` : ""}`);
      });
    }

    const typedAreas = answerAreas.filter((a) => a.text.trim() || a.strokes.length > 0);
    if (typedAreas.length) {
      lines.push("", "## Answer Area Work");
      typedAreas.forEach((area, idx) => {
        const prefix = isPdf && pages.length > 1 ? `[P.${area.page}] ` : "";
        const note = area.text.trim();
        const strokeHint = area.strokes.length ? ` (${area.strokes.length} handwritten stroke(s) in image)` : "";
        lines.push(`${idx + 1}. ${prefix}${note || "Handwritten derivation"}${strokeHint}`);
      });
    }

    if (isPdf) {
      const perPageBudget = Math.max(2500, Math.floor(12000 / Math.max(1, pages.length)));
      const combinedBlocks: string[] = [];
      for (const p of pages) {
        const txt = (textByPage[p] || "").trim();
        if (txt) {
          combinedBlocks.push(pages.length > 1 ? `--- P.${p} ---\n${txt.slice(0, perPageBudget)}` : txt.slice(0, perPageBudget));
        }
      }
      if (combinedBlocks.length) {
        lines.push(
          "",
          pages.length > 1 ? `## Source Text (P.${pages[0]}–P.${pages[pages.length - 1]})` : `## Page Text (P.${pages[0]})`,
          "```text",
          combinedBlocks.join("\n\n"),
          "```",
        );
      }
    } else if (fallbackText?.trim()) {
      lines.push("", "## Document Text", "```text", fallbackText.trim().slice(0, 10000), "```");
    }
    return lines.join("\n");
  }

  const lines: string[] = [
    visualMode
      ? `# 图解模式讲解（${documentTitle}${pageLabel} · ${styleMeta.labelZh}风）`
      : `# 当前页讲解与批改（${documentTitle}${pageLabel}）`,
    "",
    "**回答原则：简短清晰、分点直击本质，禁止客套与长篇铺垫；每条 ≤ 2–3 句，关键结论/公式加粗。**",
    ...(hasCompositeImage
      ? [
          `- 已附${pages.length > 1 ? `跨页（P.${pages[0]}–P.${pages[pages.length - 1]}）` : "当前页"}合成图（含原文、高亮、${strokeCount} 笔涂鸦与 ${answerAreas.length} 处答题区），请结合图中手写一起批改。`,
        ]
      : []),
    ...(userQuestion.trim() ? ["", `**我的问题**：${userQuestion.trim()}`] : []),
    "",
    ...(visualMode
      ? buildVisualImageInstructions({
          styleId: styleMeta.id,
          customHint: visualCustomHint,
          subject: "document",
          allowSpoiler: true,
        })
      : [
          "请按 3 点简洁回复：",
          "1. **核心讲解**：2–4 条点出本段关键概念、题意或公式直觉。",
          "2. **笔记与手写批改**：逐条标出我的理解/推导哪里对、哪里有错或漏边界，直接给修正。",
          "3. **下一步引导**：给 2 个由浅入深的追问或提示，带我继续往下推。",
        ]),
  ];

  if (highlights.length) {
    lines.push("", "## 高亮与笔记");
    const sortedHl = [...highlights].sort((a, b) => a.page - b.page || a.created_at.localeCompare(b.created_at));
    sortedHl.forEach((hl, idx) => {
      const q = hl.quote.replace(/\n+/g, " ").trim();
      const prefix = isPdf && pages.length > 1 ? `[P.${hl.page}] ` : "";
      const quotePart = q ? `摘录：「${q}」` : "页笔记";
      lines.push(`${idx + 1}. ${prefix}${quotePart}${hl.note.trim() ? ` ｜ 笔记：${hl.note.trim()}` : ""}`);
    });
  }

  const typedAreas = answerAreas.filter((a) => a.text.trim() || a.strokes.length > 0);
  if (typedAreas.length) {
    lines.push("", "## 答题区作答");
    typedAreas.forEach((area, idx) => {
      const prefix = isPdf && pages.length > 1 ? `[P.${area.page}] ` : "";
      const note = area.text.trim();
      const strokeHint = area.strokes.length ? `（含 ${area.strokes.length} 笔手写见附图）` : "";
      lines.push(`${idx + 1}. ${prefix}${note || "手写推导"}${strokeHint}`);
    });
  }

  if (isPdf) {
    const perPageBudget = Math.max(2500, Math.floor(12000 / Math.max(1, pages.length)));
    const combinedBlocks: string[] = [];
    for (const p of pages) {
      const txt = (textByPage[p] || "").trim();
      if (txt) {
        combinedBlocks.push(pages.length > 1 ? `--- P.${p} ---\n${txt.slice(0, perPageBudget)}` : txt.slice(0, perPageBudget));
      }
    }
    if (combinedBlocks.length) {
      lines.push(
        "",
        pages.length > 1 ? `## 原文参考（P.${pages[0]}–P.${pages[pages.length - 1]}）` : `## 本页原文（P.${pages[0]}）`,
        "```text",
        combinedBlocks.join("\n\n"),
        "```",
      );
    }
  } else if (fallbackText?.trim()) {
    lines.push("", "## 文档原文", "```text", fallbackText.trim().slice(0, 10000), "```");
  }

  return lines.join("\n");
}

export function DocumentWebAiModal({
  documentId,
  documentTitle,
  isPdf,
  currentPage,
  totalPages,
  fallbackText,
  annotationsByPage,
  allHighlights,
  allAnswerAreas,
  renderPageCanvas,
  initialSelection = null,
  onClose,
}: {
  documentId: string;
  documentTitle: string;
  isPdf: boolean;
  currentPage: number;
  totalPages: number;
  fallbackText?: string;
  annotationsByPage: Record<string, DrawingStroke[]>;
  allHighlights: TextHighlight[];
  allAnswerAreas: AnswerArea[];
  renderPageCanvas: (page: number) => Promise<HTMLCanvasElement | null>;
  initialSelection?: DocumentFocusedSelection | null;
  onClose: () => void;
}) {
  const { t, locale } = useLanguage();
  const hasFocusedSelection = Boolean(initialSelection?.quote.trim());
  const safeTotal = Math.max(1, totalPages || currentPage || 1);
  const initialPage = Math.max(1, Math.min(safeTotal, initialSelection?.page || currentPage || 1));
  const [scope, setScope] = useState<"focused" | "page">(hasFocusedSelection ? "focused" : "page");
  const [includePageContext, setIncludePageContext] = useState(true);
  const [includePageImage, setIncludePageImage] = useState(false);
  const [startPage, setStartPage] = useState(initialPage);
  const [endPage, setEndPage] = useState(initialPage);
  const [explainMode, setExplainMode] = useState<"text" | "visual">(() => loadSavedDocWebAiMode());
  const [visualStyle, setVisualStyle] = useState<WebAiVisualStyleId>(() => loadSavedVisualStyle());
  const [visualCustomHint, setVisualCustomHint] = useState("");
  const [textState, setTextState] = useState<{ key: string; byPage: Record<number, string> }>({
    key: isPdf ? "" : "non-pdf",
    byPage: {},
  });
  const [captureState, setCaptureState] = useState<{
    key: string;
    snapshot: { blob: Blob; dataUrl: string } | null;
  }>({ key: "", snapshot: null });
  const [userQuestion, setUserQuestion] = useState("");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  const isFocusedMode = scope === "focused" && hasFocusedSelection;
  const shouldCompositeImage = !isFocusedMode || includePageImage;

  const selectedPages = useMemo(() => {
    if (!isPdf) return [1];
    if (isFocusedMode) return [initialPage];
    const lo = Math.max(1, Math.min(safeTotal, startPage));
    const hi = Math.max(lo, Math.min(safeTotal, Math.min(lo + MAX_MULTI_PAGES - 1, endPage)));
    const arr: number[] = [];
    for (let p = lo; p <= hi; p++) arr.push(p);
    return arr;
  }, [isPdf, isFocusedMode, initialPage, safeTotal, startPage, endPage]);

  const rangeKey = selectedPages.join(",");
  const isLoadingText = isPdf && textState.key !== rangeKey;
  const isCapturing = shouldCompositeImage && captureState.key !== rangeKey;
  const snapshot = shouldCompositeImage && captureState.key === rangeKey ? captureState.snapshot : null;

  const selectedHighlights = useMemo(() => {
    if (!isPdf) return allHighlights;
    const set = new Set(selectedPages);
    return allHighlights.filter((hl) => set.has(hl.page));
  }, [allHighlights, isPdf, selectedPages]);

  const selectedAnswerAreas = useMemo(() => {
    if (!isPdf) return allAnswerAreas;
    const set = new Set(selectedPages);
    return allAnswerAreas.filter((a) => set.has(a.page));
  }, [allAnswerAreas, isPdf, selectedPages]);

  const totalStrokes = useMemo(() => {
    let count = selectedAnswerAreas.reduce((sum, a) => sum + a.strokes.length, 0);
    if (!isPdf) {
      count += (annotationsByPage.text || []).length;
    } else {
      for (const p of selectedPages) {
        count += (annotationsByPage[String(p)] || []).length;
      }
    }
    return count;
  }, [annotationsByPage, isPdf, selectedAnswerAreas, selectedPages]);

  // Fetch per-page text in parallel for all pages in the selected range
  useEffect(() => {
    if (!isPdf) return;
    const controller = new AbortController();
    void Promise.all(
      selectedPages.map((p) =>
        api<{ text: string }>(`/documents/${documentId}/text?page=${p}`, { signal: controller.signal })
          .then((res) => [p, res.text || ""] as const)
          .catch(() => [p, ""] as const),
      ),
    ).then((entries) => {
      if (controller.signal.aborted) return;
      const byPage: Record<number, string> = {};
      for (const [p, txt] of entries) byPage[p] = txt;
      setTextState({ key: rangeKey, byPage });
    });
    return () => controller.abort();
  }, [documentId, isPdf, rangeKey, selectedPages]);

  // Composite single or multi-page stitched PNG snapshot only when needed
  useEffect(() => {
    if (!shouldCompositeImage) return;
    let cancelled = false;
    void compositeMultiPageSnapshot({
      pages: selectedPages,
      isPdf,
      documentTitle,
      fallbackText,
      annotationsByPage,
      allHighlights,
      allAnswerAreas,
      renderPageCanvas,
    })
      .then((res) => {
        if (!cancelled) setCaptureState({ key: rangeKey, snapshot: res });
      })
      .catch(() => {
        if (!cancelled) setCaptureState({ key: rangeKey, snapshot: null });
      });
    return () => {
      cancelled = true;
    };
  }, [
    shouldCompositeImage,
    allAnswerAreas,
    allHighlights,
    annotationsByPage,
    documentTitle,
    fallbackText,
    isPdf,
    rangeKey,
    renderPageCanvas,
    selectedPages,
  ]);

  const activeStyleMeta = getVisualStyleById(visualStyle);
  const activeStyleName = locale === "en" ? activeStyleMeta.labelEn : activeStyleMeta.labelZh;

  const prompt = useMemo(
    () =>
      buildMultiPageWebAiPrompt({
        documentTitle,
        isPdf,
        pages: selectedPages,
        textByPage: textState.byPage,
        fallbackText,
        highlights: selectedHighlights,
        answerAreas: selectedAnswerAreas,
        strokeCount: totalStrokes,
        hasCompositeImage: Boolean(snapshot),
        userQuestion,
        visualMode: explainMode === "visual",
        visualStyle,
        visualCustomHint,
        scope: isFocusedMode ? "focused" : "page",
        focusedSelection: initialSelection,
        includePageContext,
        locale: locale === "en" ? "en" : "zh-CN",
      }),
    [
      documentTitle,
      isPdf,
      selectedPages,
      textState.byPage,
      fallbackText,
      selectedHighlights,
      selectedAnswerAreas,
      totalStrokes,
      snapshot,
      userQuestion,
      explainMode,
      visualStyle,
      visualCustomHint,
      isFocusedMode,
      initialSelection,
      includePageContext,
      locale,
    ],
  );

  function applyRange(lo: number, hi: number) {
    const clampedLo = Math.max(1, Math.min(safeTotal, lo));
    const clampedHi = Math.max(clampedLo, Math.min(safeTotal, Math.min(clampedLo + MAX_MULTI_PAGES - 1, hi)));
    setStartPage(clampedLo);
    setEndPage(clampedHi);
    setStatusMessage("");
  }

  async function copyImage() {
    if (!snapshot) return;
    setStatusMessage("");
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        throw new Error("clipboard_image_unsupported");
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": snapshot.blob })]);
      setCopiedImage(true);
      setStatusMessage(t("已复制合成图！去 Web AI 对话框按 Ctrl+V 粘贴图片，再贴入下方提示词即可。"));
      window.setTimeout(() => setCopiedImage(false), 2500);
    } catch {
      setStatusMessage(t("当前浏览器限制直接复制图片，请点击右侧「下载 PNG」后拖入 Web AI。"));
    }
  }

  function downloadImage() {
    if (!snapshot) return;
    const url = URL.createObjectURL(snapshot.blob);
    const a = document.createElement("a");
    const suffix =
      selectedPages.length > 1
        ? `p${selectedPages[0]}-p${selectedPages[selectedPages.length - 1]}`
        : `p${selectedPages[0]}`;
    a.href = url;
    a.download = `${documentTitle.replace(/[^\w\u4e00-\u9fa5-]+/g, "_")}_${suffix}.png`;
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
      setStatusMessage(
        explainMode === "visual"
          ? t("已复制「{0}」图解提示词！发给支持生图的 Web AI（如 ChatGPT / Gemini）即可直接画图讲解。", activeStyleName)
          : isFocusedMode
            ? t("已复制单段精准提问提示词！发给任意 Web AI 即可直击这一处。")
            : t("已复制讲解与批改提示词！发给任意 Web AI 即可获得纠偏与下一步思考引导。"),
      );
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setStatusMessage(t("复制失败，请展开下方预览手动复制。"));
    }
  }

  return (
    <Modal
      title={t(
        explainMode === "visual"
          ? "问 Web AI · 图解模式"
          : isFocusedMode
            ? "问 Web AI · 单段精准讲解"
            : "问 Web AI · 当前页讲解与批改",
      )}
      onClose={onClose}
      wide={shouldCompositeImage}
    >
      <div className="doc-webai-modal">
        <div className="doc-webai-topbar">
          <div className="doc-webai-scope-controls">
            {hasFocusedSelection && (
              <div className="tc-seg-switch" role="tablist" aria-label={t("选择提问范围")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isFocusedMode}
                  className={isFocusedMode ? "is-active" : ""}
                  onClick={() => { setScope("focused"); setStatusMessage(""); }}
                >
                  {t("仅问这一处")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isFocusedMode}
                  className={!isFocusedMode ? "is-active" : ""}
                  onClick={() => { setScope("page"); setStatusMessage(""); }}
                >
                  {t("整页上下文")}
                </button>
              </div>
            )}
            <div className="tc-seg-switch" role="tablist" aria-label={t("选择讲解方式")}>
              <button
                type="button"
                role="tab"
                aria-selected={explainMode === "text"}
                className={explainMode === "text" ? "is-active" : ""}
                onClick={() => { setExplainMode("text"); saveDocWebAiMode("text"); setStatusMessage(""); }}
              >
                {t("文字讲解与批改")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={explainMode === "visual"}
                className={explainMode === "visual" ? "is-active" : ""}
                onClick={() => { setExplainMode("visual"); saveDocWebAiMode("visual"); setStatusMessage(""); }}
              >
                <ImageIcon size={12} aria-hidden="true" />
                {t("图解模式")}
              </button>
            </div>
          </div>
          <div className="doc-webai-meta-strip">
            <span>
              {!isPdf
                ? t("当前文档")
                : selectedPages.length > 1
                  ? t("第 {0}–{1} 页（共 {2} 页）", selectedPages[0], selectedPages[selectedPages.length - 1], selectedPages.length)
                  : t("第 {0} 页", selectedPages[0])}
            </span>
            {!isFocusedMode && totalStrokes > 0 && <span>{t("涂鸦 {0} 笔", totalStrokes)}</span>}
            {!isFocusedMode && selectedHighlights.length > 0 && <span>{t("高亮/笔记 {0} 条", selectedHighlights.length)}</span>}
            {!isFocusedMode && selectedAnswerAreas.length > 0 && <span>{t("答题区 {0} 个", selectedAnswerAreas.length)}</span>}
            {isLoadingText && <span>{t("提取页面文字中…")}</span>}
          </div>
        </div>
        {!isFocusedMode && isPdf && safeTotal > 1 && (
          <div className="doc-webai-range-bar" role="group" aria-label={t("选择跨页范围")}>
            <div className="doc-webai-range-presets">
              <button
                type="button"
                className={`button button-small ${startPage === currentPage && endPage === currentPage ? "is-active" : ""}`}
                onClick={() => applyRange(currentPage, currentPage)}
              >
                {t("仅第 {0} 页", currentPage)}
              </button>
              <button
                type="button"
                className={`button button-small ${startPage === currentPage && endPage === currentPage + 1 ? "is-active" : ""}`}
                disabled={currentPage >= safeTotal}
                onClick={() => applyRange(currentPage, currentPage + 1)}
              >
                {t("+ 下一页")} ({currentPage}–{Math.min(safeTotal, currentPage + 1)})
              </button>
              <button
                type="button"
                className={`button button-small ${startPage === currentPage - 1 && endPage === currentPage ? "is-active" : ""}`}
                disabled={currentPage <= 1}
                onClick={() => applyRange(currentPage - 1, currentPage)}
              >
                {t("+ 上一页")} ({Math.max(1, currentPage - 1)}–{currentPage})
              </button>
            </div>
            <div className="doc-webai-range-inputs">
              <label>
                <span>{t("从第")}</span>
                <input
                  type="number"
                  min={1}
                  max={safeTotal}
                  value={startPage}
                  aria-label={t("起始页码")}
                  onChange={(event) => {
                    const nextStart = Math.max(1, Math.min(safeTotal, Number(event.target.value) || 1));
                    applyRange(nextStart, Math.max(nextStart, endPage));
                  }}
                />
              </label>
              <label>
                <span>{t("到第")}</span>
                <input
                  type="number"
                  min={startPage}
                  max={Math.min(safeTotal, startPage + MAX_MULTI_PAGES - 1)}
                  value={endPage}
                  aria-label={t("结束页码")}
                  onChange={(event) => {
                    const nextEnd = Math.max(startPage, Math.min(safeTotal, Number(event.target.value) || startPage));
                    applyRange(startPage, nextEnd);
                  }}
                />
                <span>{t("页")}</span>
              </label>
              <span className="muted">{t("最多 {0} 页", MAX_MULTI_PAGES)}</span>
            </div>
          </div>
        )}

        {explainMode === "visual" && (
          <div className="doc-webai-visual-banner">
            <WebAiVisualStylePicker
              wide
              value={visualStyle}
              onChange={(next) => {
                setVisualStyle(next);
                saveVisualStyle(next);
                setStatusMessage("");
              }}
              customHint={visualCustomHint}
              onCustomHintChange={setVisualCustomHint}
            />
          </div>
        )}

        {isFocusedMode && initialSelection && (
          <div className="doc-ai-focus-card">
            <div className="doc-ai-focus-head">
              <strong>{t("聚焦片段（不附带整页冗长内容）")}</strong>
              <span className="doc-ai-focus-source">
                {isPdf ? t("来自第 {0} 页", initialSelection.page) : t("来自文档")}
              </span>
            </div>
            <blockquote className="doc-ai-focus-quote">{initialSelection.quote.trim()}</blockquote>
            {initialSelection.note?.trim() && (
              <p className="doc-ai-focus-note">{t("我的笔记：{0}", initialSelection.note.trim())}</p>
            )}
            <div className="doc-webai-chip-grid" role="group" aria-label={t("选择补充内容")}>
              <button
                type="button"
                role="checkbox"
                aria-checked={includePageContext}
                className={`doc-webai-chip${includePageContext ? " is-checked" : ""}`}
                onClick={() => setIncludePageContext((v) => !v)}
              >
                <span className="doc-webai-chip-box" aria-hidden="true">
                  {includePageContext && <Check size={11} strokeWidth={2.75} />}
                </span>
                <span className="doc-webai-chip-label">{t("附近上下文")}</span>
              </button>
              <button
                type="button"
                role="checkbox"
                aria-checked={includePageImage}
                className={`doc-webai-chip${includePageImage ? " is-checked" : ""}`}
                onClick={() => setIncludePageImage((v) => !v)}
              >
                <span className="doc-webai-chip-box" aria-hidden="true">
                  {includePageImage && <Check size={11} strokeWidth={2.75} />}
                </span>
                <span className="doc-webai-chip-label">{t("附带当前页图片")}</span>
              </button>
            </div>
          </div>
        )}

        <div className={shouldCompositeImage ? "doc-webai-grid" : "doc-webai-focused-stack"}>
          {shouldCompositeImage && (
            <div className="doc-webai-preview-box">
              {isCapturing ? (
                <div className="doc-webai-preview-loading">
                  <Loader2 size={18} className="spin" />
                  <span>{t("正在合成画面（含涂鸦、高亮与答题区）…")}</span>
                </div>
              ) : snapshot ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={snapshot.dataUrl} alt={t("当前页合成预览")} className="doc-webai-preview-img" />
              ) : (
                <p className="muted">{t("未能生成图像预览，仍可直接复制文字与笔记提示词。")}</p>
              )}
            </div>
          )}

          <div className="doc-webai-controls">
            <label className="form-label">
              {t("补充你的问题或卡点（可选）")}
              <textarea
                className="field"
                rows={isFocusedMode ? 2 : 3}
                value={userQuestion}
                placeholder={t(
                  isFocusedMode
                    ? "可选：直接写下对这一段的疑问（如：这个公式里的符号代表什么？）"
                    : "例如：帮我看看答题区里的推导哪里有漏洞？下一步应该怎么证明？",
                )}
                onChange={(event) => setUserQuestion(event.target.value)}
              />
            </label>

            {shouldCompositeImage && (
              <div className="doc-webai-step">
                <span className="doc-webai-step-label">
                  {selectedPages.length > 1
                    ? t("第 1 步：把跨页拼接的带批注长图贴给 Web AI")
                    : t("第 1 步：把带涂鸦与答题区的当前页图片贴给 Web AI")}
                </span>
                <div className="doc-webai-btn-row">
                  <button
                    type="button"
                    className="button doc-webai-img-btn"
                    disabled={!snapshot || isCapturing}
                    onClick={() => void copyImage()}
                  >
                    {copiedImage ? <Check size={15} /> : <ImageIcon size={15} />}
                    {t(copiedImage ? "已复制图片" : selectedPages.length > 1 ? "复制跨页长图" : "复制当前页图片")}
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
            )}

            <div className="doc-webai-step">
              {shouldCompositeImage && (
                <span className="doc-webai-step-label">{t("第 2 步：复制提示词（已附带所选页原文、高亮笔记与答题区文字）")}</span>
              )}
              <div className="doc-webai-btn-row">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={isLoadingText}
                  onClick={() => void copyPrompt()}
                >
                  {copiedPrompt ? <Check size={15} /> : <Copy size={15} />}
                  {copiedPrompt
                    ? t("已复制提示词")
                    : isFocusedMode
                      ? explainMode === "visual"
                        ? t("复制单段图解提示词（{0}）", activeStyleName)
                        : t("复制单段精准提问提示词")
                      : explainMode === "visual"
                        ? t("复制图解提示词（{0}）", activeStyleName)
                        : t("复制讲解与批改提示词")}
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
