import type { AnswerArea, DrawingStroke } from "./documents";

export type SpliceColumn = "full" | "left" | "right";

export type PdfSliceStrip = {
  col: "left" | "right";
  colX0: number;
  colX1: number;
  srcY0: number; // Original PDF normalized [0..1]
  srcY1: number; // Original PDF normalized [0..1]
  dstY0: number; // Un-normalized expanded units (orig page = 1.0)
  dstY1: number;
  dstNormY0: number; // Normalized expanded [0..1]
  dstNormY1: number;
};

export type SplicedGapBox = {
  area: AnswerArea;
  column: SpliceColumn;
  colX0: number;
  colX1: number;
  outY0: number; // Un-normalized expanded units
  outY1: number;
  topNorm: number; // Normalized expanded [0..1]
  heightNorm: number;
  leftNorm: number;
  widthNorm: number;
};

export type SplicedPageLayout = {
  totalScale: number; // >= 1.0 (expandedHeight = baseHeight * totalScale)
  strips: PdfSliceStrip[];
  gaps: SplicedGapBox[];
};

export function getGapColumn(area: Pick<AnswerArea, "x" | "width">): SpliceColumn {
  if (area.width >= 0.7) return "full";
  return area.x < 0.3 ? "left" : "right";
}

export function columnBounds(column: SpliceColumn): { x: number; width: number } {
  if (column === "full") return { x: 0, width: 1 };
  if (column === "left") return { x: 0, width: 0.5 };
  return { x: 0.5, width: 0.5 };
}

export function computeSplicedLayout(areas: AnswerArea[]): SplicedPageLayout {
  const active = areas
    .filter((a) => !a.collapsed && a.height > 0.005)
    .slice()
    .sort((a, b) => a.y - b.y || a.id.localeCompare(b.id));

  if (!active.length) {
    return {
      totalScale: 1,
      strips: [
        { col: "left", colX0: 0, colX1: 0.5, srcY0: 0, srcY1: 1, dstY0: 0, dstY1: 1, dstNormY0: 0, dstNormY1: 1 },
        { col: "right", colX0: 0.5, colX1: 1, srcY0: 0, srcY1: 1, dstY0: 0, dstY1: 1, dstNormY0: 0, dstNormY1: 1 },
      ],
      gaps: [],
    };
  }

  let leftOrigY = 0;
  let leftOutY = 0;
  let rightOrigY = 0;
  let rightOutY = 0;

  const rawStrips: Omit<PdfSliceStrip, "dstNormY0" | "dstNormY1">[] = [];
  const rawGaps: Omit<SplicedGapBox, "topNorm" | "heightNorm">[] = [];

  for (const area of active) {
    const cutY = Math.max(0.02, Math.min(0.98, area.y));
    const gapH = Math.max(0.06, Math.min(2.0, area.height));
    const column = getGapColumn(area);

    if (column === "full") {
      if (cutY > leftOrigY + 1e-5) {
        const span = cutY - leftOrigY;
        rawStrips.push({ col: "left", colX0: 0, colX1: 0.5, srcY0: leftOrigY, srcY1: cutY, dstY0: leftOutY, dstY1: leftOutY + span });
        leftOutY += span;
        leftOrigY = cutY;
      }
      if (cutY > rightOrigY + 1e-5) {
        const span = cutY - rightOrigY;
        rawStrips.push({ col: "right", colX0: 0.5, colX1: 1, srcY0: rightOrigY, srcY1: cutY, dstY0: rightOutY, dstY1: rightOutY + span });
        rightOutY += span;
        rightOrigY = cutY;
      }
      const syncY = Math.max(leftOutY, rightOutY);
      rawGaps.push({
        area,
        column: "full",
        colX0: 0,
        colX1: 1,
        outY0: syncY,
        outY1: syncY + gapH,
        leftNorm: 0,
        widthNorm: 1,
      });
      leftOutY = syncY + gapH;
      rightOutY = syncY + gapH;
    } else if (column === "left") {
      if (cutY > leftOrigY + 1e-5) {
        const span = cutY - leftOrigY;
        rawStrips.push({ col: "left", colX0: 0, colX1: 0.5, srcY0: leftOrigY, srcY1: cutY, dstY0: leftOutY, dstY1: leftOutY + span });
        leftOutY += span;
        leftOrigY = cutY;
      }
      rawGaps.push({
        area,
        column: "left",
        colX0: 0,
        colX1: 0.5,
        outY0: leftOutY,
        outY1: leftOutY + gapH,
        leftNorm: 0,
        widthNorm: 0.5,
      });
      leftOutY += gapH;
    } else {
      if (cutY > rightOrigY + 1e-5) {
        const span = cutY - rightOrigY;
        rawStrips.push({ col: "right", colX0: 0.5, colX1: 1, srcY0: rightOrigY, srcY1: cutY, dstY0: rightOutY, dstY1: rightOutY + span });
        rightOutY += span;
        rightOrigY = cutY;
      }
      rawGaps.push({
        area,
        column: "right",
        colX0: 0.5,
        colX1: 1,
        outY0: rightOutY,
        outY1: rightOutY + gapH,
        leftNorm: 0.5,
        widthNorm: 0.5,
      });
      rightOutY += gapH;
    }
  }

  if (1 > leftOrigY + 1e-5) {
    const span = 1 - leftOrigY;
    rawStrips.push({ col: "left", colX0: 0, colX1: 0.5, srcY0: leftOrigY, srcY1: 1, dstY0: leftOutY, dstY1: leftOutY + span });
    leftOutY += span;
  }
  if (1 > rightOrigY + 1e-5) {
    const span = 1 - rightOrigY;
    rawStrips.push({ col: "right", colX0: 0.5, colX1: 1, srcY0: rightOrigY, srcY1: 1, dstY0: rightOutY, dstY1: rightOutY + span });
    rightOutY += span;
  }

  const totalScale = Math.max(1, leftOutY, rightOutY);
  return {
    totalScale,
    strips: rawStrips.map((s) => ({
      ...s,
      dstNormY0: s.dstY0 / totalScale,
      dstNormY1: s.dstY1 / totalScale,
    })),
    gaps: rawGaps.map((g) => ({
      ...g,
      topNorm: g.outY0 / totalScale,
      heightNorm: (g.outY1 - g.outY0) / totalScale,
    })),
  };
}

export function mapOriginalYToExpanded(origY: number, origX: number, layout: SplicedPageLayout): number {
  if (layout.totalScale <= 1.0001) return origY;
  const col: "left" | "right" = origX < 0.5 ? "left" : "right";
  const colStrips = layout.strips.filter((s) => s.col === col);
  for (const strip of colStrips) {
    if (origY >= strip.srcY0 - 1e-5 && origY <= strip.srcY1 + 1e-5) {
      const outY = strip.dstY0 + (origY - strip.srcY0);
      return Math.max(0, Math.min(1, outY / layout.totalScale));
    }
  }
  return Math.max(0, Math.min(1, origY / layout.totalScale));
}

export function mapOriginalRectToExpanded(
  rect: [number, number, number, number],
  layout: SplicedPageLayout,
): [number, number, number, number] {
  const [rx, ry, rw, rh] = rect;
  if (layout.totalScale <= 1.0001) return rect;
  const centerX = rx + rw * 0.5;
  const top = mapOriginalYToExpanded(ry, centerX, layout);
  const scaledH = Math.min(1 - top, rh / layout.totalScale);
  return [rx, top, rw, Math.max(0.002, scaledH)];
}

export function mapExpandedYToOriginal(expY: number, expX: number, layout: SplicedPageLayout): number {
  if (layout.totalScale <= 1.0001) return Math.max(0.02, Math.min(0.98, expY));
  const outY = expY * layout.totalScale;
  const col: "left" | "right" = expX < 0.5 ? "left" : "right";
  for (const strip of layout.strips) {
    if (strip.col !== col) continue;
    if (outY >= strip.dstY0 - 1e-5 && outY <= strip.dstY1 + 1e-5) {
      return Math.max(0.02, Math.min(0.98, strip.srcY0 + (outY - strip.dstY0)));
    }
  }
  for (const gap of layout.gaps) {
    if (expX >= gap.colX0 && expX <= gap.colX1 && outY >= gap.outY0 && outY <= gap.outY1) {
      return Math.max(0.02, Math.min(0.98, gap.area.y));
    }
  }
  return Math.max(0.02, Math.min(0.98, expY));
}

/**
 * Keep every handwritten stroke visually glued to its exact PDF content or answer gap
 * when gaps are inserted, extended upward/downward, moved, or deleted.
 * Strokes drawn inside a deleted answer area are cleanly removed along with that area
 * instead of collapsing into a flat horizontal line on the PDF.
 */
export function remapPageStrokesBetweenLayouts(
  strokes: DrawingStroke[],
  oldLayout: SplicedPageLayout,
  newLayout: SplicedPageLayout,
  upwardGrowByGapId?: Record<string, number>,
): DrawingStroke[] {
  if (!strokes.length) return strokes;
  const newGapById = new Map(newLayout.gaps.map((g) => [g.area.id, g]));
  const deletedGaps = oldLayout.gaps.filter((g) => !newGapById.has(g.area.id));

  const kept: DrawingStroke[] = [];
  for (const stroke of strokes) {
    // If a gap was deleted, drop strokes whose points lived inside that deleted blank area
    if (deletedGaps.length > 0 && stroke.points.length > 0) {
      let pointsInDeletedGap = 0;
      for (const [nx, ny] of stroke.points) {
        const oldOutY = ny * oldLayout.totalScale;
        const inDeleted = deletedGaps.some(
          (g) =>
            nx >= g.colX0 - 0.01 &&
            nx <= g.colX1 + 0.01 &&
            oldOutY >= g.outY0 - 0.01 &&
            oldOutY <= g.outY1 + 0.01,
        );
        if (inDeleted) pointsInDeletedGap++;
      }
      if (pointsInDeletedGap / stroke.points.length >= 0.5) {
        continue;
      }
    }

    const mappedPoints = stroke.points.map(([nx, ny]) => {
      const oldOutY = ny * oldLayout.totalScale;
      const col: "left" | "right" = nx < 0.5 ? "left" : "right";

      // 1. Check if point lived inside an existing (non-deleted) gap
      const oldGap = oldLayout.gaps.find(
        (g) => nx >= g.colX0 - 1e-4 && nx <= g.colX1 + 1e-4 && oldOutY >= g.outY0 - 1e-4 && oldOutY <= g.outY1 + 1e-4,
      );
      if (oldGap) {
        const nextGap = newGapById.get(oldGap.area.id);
        if (nextGap) {
          const topShift = upwardGrowByGapId?.[oldGap.area.id] ?? 0;
          const localOffset = oldOutY - oldGap.outY0 + topShift;
          const clampedLocal = Math.max(0, Math.min(nextGap.outY1 - nextGap.outY0, localOffset));
          const nextNy = Math.max(0, Math.min(1, (nextGap.outY0 + clampedLocal) / newLayout.totalScale));
          return [nx, nextNy] as [number, number];
        }
        // Fallback for a stroke that only grazed a deleted gap edge
        const nextNy = mapOriginalYToExpanded(oldGap.area.y, nx, newLayout);
        return [nx, nextNy] as [number, number];
      }

      // 2. Otherwise point lived on an original PDF strip
      const oldStrip = oldLayout.strips.find(
        (s) => s.col === col && oldOutY >= s.dstY0 - 1e-4 && oldOutY <= s.dstY1 + 1e-4,
      );
      if (oldStrip) {
        const origY = oldStrip.srcY0 + (oldOutY - oldStrip.dstY0);
        const nextNy = mapOriginalYToExpanded(origY, nx, newLayout);
        return [nx, nextNy] as [number, number];
      }

      // Fallback ratio preservation
      const nextNy = Math.max(0, Math.min(1, oldOutY / newLayout.totalScale));
      return [nx, nextNy] as [number, number];
    });

    kept.push({ ...stroke, points: mappedPoints });
  }
  return kept;
}

export function drawGapPaperPattern(
  ctx: CanvasRenderingContext2D,
  paper: AnswerArea["paper"],
  x: number,
  y: number,
  w: number,
  h: number,
  scaleFactor: number,
) {
  if (paper === "blank" || w <= 2 || h <= 2) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  if (paper === "grid") {
    const step = Math.max(12, Math.round(18 * scaleFactor));
    const r = Math.max(0.8, 1.0 * scaleFactor);
    ctx.fillStyle = "rgba(100, 116, 139, 0.30)";
    for (let py = y + step; py < y + h - 4; py += step) {
      for (let px = x + step; px < x + w - 4; px += step) {
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (paper === "lined") {
    const step = Math.max(18, Math.round(26 * scaleFactor));
    ctx.strokeStyle = "rgba(100, 116, 139, 0.22)";
    ctx.lineWidth = Math.max(0.8, 0.9 * scaleFactor);
    ctx.beginPath();
    for (let py = y + step; py < y + h - 4; py += step) {
      ctx.moveTo(x + 8 * scaleFactor, py);
      ctx.lineTo(x + w - 8 * scaleFactor, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function renderSplicedPdfToCanvas(
  srcCanvas: HTMLCanvasElement,
  dstCanvas: HTMLCanvasElement,
  layout: SplicedPageLayout,
) {
  const srcW = srcCanvas.width;
  const srcH = srcCanvas.height;
  if (srcW <= 0 || srcH <= 0) return;

  const dstW = srcW;
  const dstH = Math.max(srcH, Math.round(srcH * layout.totalScale));
  if (dstCanvas.width !== dstW) dstCanvas.width = dstW;
  if (dstCanvas.height !== dstH) dstCanvas.height = dstH;

  const ctx = dstCanvas.getContext("2d");
  if (!ctx) return;

  // Clean seamless white paper background (Night Mode CSS filter applies cleanly to this canvas)
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, dstW, dstH);

  // Copy each original PDF strip into its exact spliced destination
  for (const strip of layout.strips) {
    const sx = Math.round(strip.colX0 * srcW);
    const sw = Math.round((strip.colX1 - strip.colX0) * srcW);
    const sy = Math.round(strip.srcY0 * srcH);
    const sh = Math.round((strip.srcY1 - strip.srcY0) * srcH);
    const dy = Math.round(strip.dstY0 * srcH);
    const dh = Math.round((strip.dstY1 - strip.dstY0) * srcH);
    if (sw > 0 && sh > 0 && dh > 0) {
      ctx.drawImage(srcCanvas, sx, sy, sw, sh, sx, dy, sw, dh);
    }
  }

  // Draw optional subtle paper pattern inside each blank gap
  const scaleFactor = dstW / 820;
  for (const gap of layout.gaps) {
    const gx = Math.round(gap.colX0 * dstW);
    const gw = Math.round((gap.colX1 - gap.colX0) * dstW);
    const gy = Math.round(gap.outY0 * srcH);
    const gh = Math.round((gap.outY1 - gap.outY0) * srcH);
    drawGapPaperPattern(ctx, gap.area.paper, gx, gy, gw, gh, scaleFactor);
  }
}

export const PDF_HIGHLIGHT_FILL: Record<string, string> = {
  yellow: "rgba(250, 204, 21, 0.36)",
  green: "rgba(74, 222, 128, 0.32)",
  blue: "rgba(96, 165, 250, 0.32)",
  rose: "rgba(251, 113, 133, 0.34)",
};

export function computeSideMarginRatios(strokes: DrawingStroke[]): { leftRatio: number; rightRatio: number } {
  let minNx = 0;
  let maxNx = 1;
  for (const s of strokes) {
    for (const pt of s.points) {
      if (pt[0] < minNx) minNx = pt[0];
      if (pt[0] > maxNx) maxNx = pt[0];
    }
  }
  const leftRatio = minNx < -0.005 ? Math.min(1.0, Math.abs(minNx) + 0.04) : 0;
  const rightRatio = maxNx > 1.005 ? Math.min(1.0, maxNx - 1 + 0.04) : 0;
  return { leftRatio, rightRatio };
}

export function drawWrappedCanvasText(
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
