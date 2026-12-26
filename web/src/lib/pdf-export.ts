import { apiRequestHeaders } from "./api";
import {
  ANSWER_AREA_FONT_STACKS,
  documentContentUrl,
  type AnswerArea,
  type DrawingStroke,
  type StoredDocument,
  type TextHighlight,
} from "./documents";
import {
  computeSplicedLayout,
  drawGapPaperPattern,
  mapOriginalRectToExpanded,
  type SplicedPageLayout,
} from "./pdf-splice";

const HIGHLIGHT_FILL: Record<string, string> = {
  yellow: "rgba(250, 204, 21, 0.36)",
  green: "rgba(74, 222, 128, 0.32)",
  blue: "rgba(96, 165, 250, 0.32)",
  rose: "rgba(251, 113, 133, 0.34)",
};

function drawStrokes(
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

async function renderTransparentOverlayPng({
  outW,
  outH,
  baseH,
  layout,
  highlights,
  strokes,
}: {
  outW: number;
  outH: number;
  baseH: number;
  layout: SplicedPageLayout;
  highlights: TextHighlight[];
  strokes: DrawingStroke[];
}): Promise<Uint8Array> {
  // 2x HiDPI overlay keeps handwriting & CJK notes razor-sharp when zoomed in external PDF readers
  const dpr = Math.min(2.2, Math.max(1.5, 1400 / Math.max(300, outW)));
  const pxW = Math.round(outW * dpr);
  const pxH = Math.round(outH * dpr);
  const basePxH = baseH * dpr;

  const canvas = document.createElement("canvas");
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable");

  const scaleFactor = pxW / 820;

  // 1. Spliced gap paper patterns + typed CJK notes + any legacy area-scoped strokes
  for (const gap of layout.gaps) {
    const gx = gap.colX0 * pxW;
    const gw = (gap.colX1 - gap.colX0) * pxW;
    const gy = gap.outY0 * basePxH;
    const gh = (gap.outY1 - gap.outY0) * basePxH;

    drawGapPaperPattern(ctx, gap.area.paper, gx, gy, gw, gh, scaleFactor);

    // Subtle top/bottom seam dividers so exported gaps look clean and organized
    ctx.save();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
    ctx.lineWidth = Math.max(0.8, 0.9 * scaleFactor);
    ctx.setLineDash([5 * scaleFactor, 4 * scaleFactor]);
    ctx.beginPath();
    ctx.moveTo(gx + 10 * scaleFactor, gy);
    ctx.lineTo(gx + gw - 10 * scaleFactor, gy);
    ctx.moveTo(gx + 10 * scaleFactor, gy + gh);
    ctx.lineTo(gx + gw - 10 * scaleFactor, gy + gh);
    ctx.stroke();
    ctx.restore();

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
        gx + 16 * scaleFactor,
        gy + Math.round((fontSize + 12) * scaleFactor),
        gw - 32 * scaleFactor,
        gh - 20 * scaleFactor,
        Math.round(fontSize * 1.58 * scaleFactor),
      );
      ctx.restore();
    }
    if (gap.area.strokes.length) {
      drawStrokes(ctx, gap.area.strokes, gx, gy, gw, gh, scaleFactor);
    }
  }

  // 2. Translucent text highlights mapped into spliced coordinates
  for (const hl of highlights) {
    ctx.save();
    ctx.fillStyle = HIGHLIGHT_FILL[hl.color] || HIGHLIGHT_FILL.yellow;
    for (const rawRect of hl.rects) {
      const [rx, ry, rw, rh] = mapOriginalRectToExpanded(rawRect, layout);
      ctx.fillRect(rx * pxW, ry * pxH, rw * pxW, rh * pxH);
    }
    ctx.restore();
  }

  // 3. Page-level freehand strokes (drawn continuously across PDF + middle gaps)
  drawStrokes(ctx, strokes, 0, 0, pxW, pxH, scaleFactor);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((res) => (res ? resolve(res) : reject(new Error("Overlay PNG export failed"))), "image/png");
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Exports a real vector-preserving PDF with:
 * - Physical page expansion + clipped upper/lower (and multi-column) PDF slices for every spliced Answer Area
 * - Crisp HiDPI transparent PNG overlay of highlights, freehand strokes, paper patterns & CJK typed notes
 */
export async function exportAnnotatedPdf({
  document: doc,
  annotationsByPage,
  highlights,
  answerAreas,
  onProgress,
}: {
  document: StoredDocument;
  annotationsByPage: Record<string, DrawingStroke[]>;
  highlights: TextHighlight[];
  answerAreas: AnswerArea[];
  onProgress?: (current: number, total: number) => void;
}): Promise<void> {
  const response = await fetch(documentContentUrl(doc, "preview"), {
    credentials: "include",
    headers: apiRequestHeaders(),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const sourceBytes = new Uint8Array(await response.arrayBuffer());

  // Lazy-load pdf-lib only when exporting so initial reader bundle stays tiny
  const { PDFDocument, rgb } = await import("pdf-lib");
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();
  const srcPages = srcDoc.getPages();
  const totalPages = srcPages.length;

  for (let idx = 0; idx < totalPages; idx++) {
    const pageNum = idx + 1;
    onProgress?.(pageNum, totalPages);

    const pageStrokes = annotationsByPage[String(pageNum)] || [];
    const pageHighlights = highlights.filter((hl) => hl.page === pageNum && hl.rects.length > 0);
    const pageGaps = answerAreas.filter((a) => a.page === pageNum && !a.collapsed && a.height > 0.005);

    // Fast path: untouched pages stay 100% original vector with zero overhead
    if (!pageStrokes.length && !pageHighlights.length && !pageGaps.length) {
      const [copied] = await outDoc.copyPages(srcDoc, [idx]);
      outDoc.addPage(copied);
      continue;
    }

    const srcPage = srcPages[idx];
    const { width, height } = srcPage.getSize();
    const layout = computeSplicedLayout(pageGaps);
    const outW = width;
    const outH = height * layout.totalScale;

    const outPage = outDoc.addPage([outW, outH]);
    outPage.drawRectangle({ x: 0, y: 0, width: outW, height: outH, color: rgb(1, 1, 1) });

    if (!pageGaps.length) {
      const embeddedFull = await outDoc.embedPage(srcPage);
      outPage.drawPage(embeddedFull, { x: 0, y: 0, width: outW, height: outH });
    } else {
      // Physically splice vector PDF slices above and below every opened blank gap
      for (const strip of layout.strips) {
        const left = strip.colX0 * width;
        const right = strip.colX1 * width;
        const top = (1 - strip.srcY0) * height;
        const bottom = (1 - strip.srcY1) * height;
        const sliceW = right - left;
        const sliceH = top - bottom;
        if (sliceW <= 0.5 || sliceH <= 0.5) continue;

        const embeddedSlice = await outDoc.embedPage(srcPage, { left, bottom, right, top });
        const dstBottom = outH - strip.dstY1 * height;
        outPage.drawPage(embeddedSlice, {
          x: left,
          y: dstBottom,
          width: sliceW,
          height: sliceH,
        });
      }
    }

    const overlayPng = await renderTransparentOverlayPng({
      outW,
      outH,
      baseH: height,
      layout,
      highlights: pageHighlights,
      strokes: pageStrokes,
    });
    const pngImage = await outDoc.embedPng(overlayPng);
    outPage.drawImage(pngImage, { x: 0, y: 0, width: outW, height: outH });
  }

  const outBytes = await outDoc.save();
  const blob = new Blob([outBytes.buffer as ArrayBuffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const baseName = doc.name.replace(/\.pdf$/i, "");
  const a = document.createElement("a");
  a.href = url;
  a.download = `${baseName}_annotated.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
