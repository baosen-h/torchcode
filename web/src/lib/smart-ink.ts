import { getStroke } from "perfect-freehand";
import type { DrawingStroke } from "./documents";

export type Pt = [number, number];

export type SnapShapeKind = "line" | "circle" | "ellipse" | "rect" | "triangle";

export type RefinedStrokeResult = {
  points: Pt[];
  refined: boolean;
  snappedShape: SnapShapeKind | null;
};

const SNAP_SHAPE_LABELS: Record<SnapShapeKind, string> = {
  line: "已规整为直线",
  circle: "已规整为圆形",
  ellipse: "已规整为椭圆",
  rect: "已规整为矩形",
  triangle: "已规整为三角形",
};

export function snapShapeFeedbackLabel(kind: SnapShapeKind | null): string {
  return kind ? SNAP_SHAPE_LABELS[kind] : "已美化笔锋";
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function polylineLength(pts: Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  return len;
}

function resampleByDistance(pts: Pt[], step: number): Pt[] {
  if (pts.length < 2) return pts.slice();
  const out: Pt[] = [pts[0]];
  let accum = 0;
  for (let i = 1; i < pts.length; i++) {
    let prev = pts[i - 1];
    const curr = pts[i];
    let d = dist(prev, curr);
    if (d < 1e-6) continue;
    while (accum + d >= step) {
      const ratio = (step - accum) / d;
      const nx = prev[0] + ratio * (curr[0] - prev[0]);
      const ny = prev[1] + ratio * (curr[1] - prev[1]);
      const nextPt: Pt = [nx, ny];
      out.push(nextPt);
      prev = nextPt;
      d = dist(prev, curr);
      accum = 0;
    }
    accum += d;
  }
  const last = pts[pts.length - 1];
  if (dist(out[out.length - 1], last) > step * 0.25) {
    out.push(last);
  }
  return out;
}

function pointToSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-9) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
}

function rdpSimplify(pts: Pt[], epsilon: number): Pt[] {
  if (pts.length <= 2) return pts.slice();
  let maxDist = -1;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDistance(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(pts.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function detectSharpCorners(pts: Pt[], windowSize = 3, angleDegThreshold = 48): Set<number> {
  const corners = new Set<number>([0, pts.length - 1]);
  if (pts.length < windowSize * 2 + 1) return corners;
  const thresholdCos = Math.cos(((180 - angleDegThreshold) * Math.PI) / 180);
  const scores = new Array<number>(pts.length).fill(1);

  for (let i = windowSize; i < pts.length - windowSize; i++) {
    const prev = pts[i - windowSize];
    const curr = pts[i];
    const next = pts[i + windowSize];
    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-4 || l2 < 1e-4) continue;
    // cos of interior angle: -1 means straight line, +1 means 180-deg hairpin turn
    scores[i] = (v1x * v2x + v1y * v2y) / (l1 * l2);
  }

  for (let i = windowSize; i < pts.length - windowSize; i++) {
    if (scores[i] <= thresholdCos) continue;
    let isLocalPeak = true;
    for (let j = i - windowSize; j <= i + windowSize; j++) {
      if (j !== i && scores[j] > scores[i]) {
        isLocalPeak = false;
        break;
      }
    }
    if (isLocalPeak) corners.add(i);
  }
  return corners;
}

function smoothBetweenCorners(pts: Pt[], corners: Set<number>, passes = 3): Pt[] {
  let curr = pts.map((p): Pt => [p[0], p[1]]);
  for (let pass = 0; pass < passes; pass++) {
    const next = curr.map((p): Pt => [p[0], p[1]]);
    for (let i = 1; i < curr.length - 1; i++) {
      if (corners.has(i)) continue;
      next[i] = [
        0.24 * curr[i - 1][0] + 0.52 * curr[i][0] + 0.24 * curr[i + 1][0],
        0.24 * curr[i - 1][1] + 0.52 * curr[i][1] + 0.24 * curr[i + 1][1],
      ];
    }
    curr = next;
  }
  return curr;
}

/**
 * Gently levels asymmetric valleys/peaks in multi-turn handwritten glyphs
 * (e.g. a crooked "w" / "W" / "m" / "u" / "v") while preserving authentic handwriting character.
 */
function balanceHandwritingBaseline(pts: Pt[]): Pt[] {
  if (pts.length < 12) return pts;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const bboxW = maxX - minX;
  const bboxH = maxY - minY;
  if (bboxW < 18 || bboxH < 12) return pts;

  // Skip closed loops (circles/O/0/boxes) — balancing valleys would distort circles.
  const diag = Math.hypot(bboxW, bboxH);
  if (dist(pts[0], pts[pts.length - 1]) < diag * 0.22) return pts;

  // Find significant local vertical valleys (max Y in screen coords) and peaks (min Y)
  const valleys: number[] = [];
  const peaks: number[] = [];
  const win = Math.max(2, Math.min(5, Math.floor(pts.length / 12)));
  for (let i = win; i < pts.length - win; i++) {
    const yi = pts[i][1];
    let isValley = true;
    let isPeak = true;
    for (let j = i - win; j <= i + win; j++) {
      if (j === i) continue;
      if (pts[j][1] > yi) isValley = false;
      if (pts[j][1] < yi) isPeak = false;
    }
    if (isValley && (!valleys.length || i - valleys[valleys.length - 1] > win * 1.5)) {
      valleys.push(i);
    }
    if (isPeak && (!peaks.length || i - peaks[peaks.length - 1] > win * 1.5)) {
      peaks.push(i);
    }
  }

  const out = pts.map((p): Pt => [p[0], p[1]]);
  const sigma = Math.max(3, pts.length * 0.14);

  function applySoftVerticalTargets(indices: number[], blend: number, maxDiffRatio: number) {
    if (indices.length < 2) return;
    const ys = indices.map((idx) => out[idx][1]);
    const spread = Math.max(...ys) - Math.min(...ys);
    if (spread < 2 || spread > bboxH * maxDiffRatio) return;
    const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
    const deltas = indices.map((idx) => (meanY - out[idx][1]) * blend);

    for (let i = 0; i < out.length; i++) {
      let shift = 0;
      let weightSum = 0;
      for (let k = 0; k < indices.length; k++) {
        const dIdx = i - indices[k];
        const w = Math.exp(-(dIdx * dIdx) / (2 * sigma * sigma));
        shift += deltas[k] * w;
        weightSum += w;
      }
      if (weightSum > 0.02) {
        out[i][1] += shift / Math.max(1, weightSum);
      }
    }
  }

  // Balance valleys (bottom baseline of w/u/m/n) & upper endpoints if symmetric glyph like W/U/V
  applySoftVerticalTargets(valleys, 0.56, 0.42);
  applySoftVerticalTargets(peaks, 0.48, 0.42);

  // If both start & end are near the top (e.g. "W", "w", "V", "U") with a noticeable tilt, harmonize them gently
  const startTop = (out[0][1] - minY) / bboxH < 0.48;
  const endTop = (out[out.length - 1][1] - minY) / bboxH < 0.48;
  if (valleys.length >= 1 && startTop && endTop) {
    applySoftVerticalTargets([0, out.length - 1], 0.48, 0.48);
  }
  const startBottom = (maxY - out[0][1]) / bboxH < 0.48;
  const endBottom = (maxY - out[out.length - 1][1]) / bboxH < 0.48;
  if (peaks.length >= 1 && startBottom && endBottom) {
    applySoftVerticalTargets([0, out.length - 1], 0.48, 0.48);
  }

  return out;
}

/**
 * Recognizes clean geometric primitives (straight line, circle, ellipse, rectangle, triangle)
 * when the user holds steady at the end of a stroke ("Hold-to-Snap", GoodNotes / iPadOS style).
 */
export function detectGeometricShape(pixelPts: Pt[]): { kind: SnapShapeKind; points: Pt[] } | null {
  if (pixelPts.length < 6) return null;
  const totalLen = polylineLength(pixelPts);
  if (totalLen < 24) return null;

  const first = pixelPts[0];
  const last = pixelPts[pixelPts.length - 1];
  const chordLen = dist(first, last);

  // 1. Straight Line check
  if (chordLen >= 22 && totalLen / chordLen < 1.18) {
    let maxDev = 0;
    for (let i = 1; i < pixelPts.length - 1; i++) {
      const d = pointToSegmentDistance(pixelPts[i], first, last);
      if (d > maxDev) maxDev = d;
    }
    if (maxDev <= Math.max(8, chordLen * 0.065)) {
      let endPt: Pt = [last[0], last[1]];
      const dx = endPt[0] - first[0];
      const dy = endPt[1] - first[1];
      const angle = Math.abs(Math.atan2(dy, dx));
      // Snap nearly-horizontal (< 7deg) or nearly-vertical (< 7deg) lines
      if (angle < (7 * Math.PI) / 180 || Math.abs(angle - Math.PI) < (7 * Math.PI) / 180) {
        endPt = [endPt[0], first[1]];
      } else if (Math.abs(angle - Math.PI / 2) < (7 * Math.PI) / 180) {
        endPt = [first[0], endPt[1]];
      }
      // Subdivide line smoothly so perfect-freehand renders uniform crisp ends
      const steps = Math.max(8, Math.min(40, Math.round(chordLen / 10)));
      const linePts: Pt[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        linePts.push([first[0] + (endPt[0] - first[0]) * t, first[1] + (endPt[1] - first[1]) * t]);
      }
      return { kind: "line", points: linePts };
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pixelPts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const bboxW = maxX - minX;
  const bboxH = maxY - minY;
  const diag = Math.hypot(bboxW, bboxH);
  if (diag < 28) return null;

  // Closed shape check (start & end close enough)
  const isClosed = chordLen <= Math.max(24, diag * 0.28);
  if (!isClosed) return null;

  // 2. Circle / Ellipse check
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = bboxW / 2;
  const ry = bboxH / 2;
  if (rx >= 10 && ry >= 10 && rx / ry >= 0.32 && rx / ry <= 3.1) {
    let errSum = 0;
    for (const [x, y] of pixelPts) {
      const normR = Math.hypot((x - cx) / rx, (y - cy) / ry);
      errSum += Math.abs(normR - 1);
    }
    const meanRadialErr = errSum / pixelPts.length;
    if (meanRadialErr < 0.165) {
      const isCircle = Math.abs(rx - ry) / Math.max(rx, ry) < 0.18;
      const finalRx = isCircle ? (rx + ry) / 2 : rx;
      const finalRy = isCircle ? (rx + ry) / 2 : ry;
      const segs = 48;
      const ellipsePts: Pt[] = [];
      for (let i = 0; i <= segs; i++) {
        const theta = (i / segs) * Math.PI * 2;
        ellipsePts.push([cx + Math.cos(theta) * finalRx, cy + Math.sin(theta) * finalRy]);
      }
      return { kind: isCircle ? "circle" : "ellipse", points: ellipsePts };
    }
  }

  // 3. Closed Polygon (Rectangle or Triangle) check via RDP
  const closedPoly = [...pixelPts, first];
  const simplified = rdpSimplify(closedPoly, Math.max(8, diag * 0.065));
  const vertices = simplified.slice(0, -1);

  if (vertices.length === 4) {
    // Check if corners are reasonably rectangular
    const aspect = bboxW / Math.max(1, bboxH);
    const isSquare = Math.abs(aspect - 1) < 0.14;
    const w = isSquare ? (bboxW + bboxH) / 2 : bboxW;
    const h = isSquare ? (bboxW + bboxH) / 2 : bboxH;
    const x0 = cx - w / 2;
    const y0 = cy - h / 2;
    const x1 = cx + w / 2;
    const y1 = cy + h / 2;
    const corners: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
    return { kind: "rect", points: subdividePolygon(corners, 10) };
  }

  if (vertices.length === 3) {
    const tri: Pt[] = [vertices[0], vertices[1], vertices[2], vertices[0]];
    return { kind: "triangle", points: subdividePolygon(tri, 10) };
  }

  return null;
}

function subdividePolygon(corners: Pt[], segsPerEdge: number): Pt[] {
  const out: Pt[] = [];
  for (let e = 0; e < corners.length - 1; e++) {
    const a = corners[e];
    const b = corners[e + 1];
    for (let i = 0; i < segsPerEdge; i++) {
      const t = i / segsPerEdge;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  out.push(corners[corners.length - 1]);
  return out;
}

/**
 * Full Smart Ink refinement pipeline:
 * converts normalized points -> pixel space -> resample + corner-preserving smoothing +
 * handwriting baseline/symmetry balance -> compact RDP -> back to normalized [0..1].
 */
export function refineHandwritingStroke(
  normPoints: Pt[],
  width: number,
  height: number,
  options?: { allowShapeSnap?: boolean },
): RefinedStrokeResult {
  if (normPoints.length < 4 || width <= 0 || height <= 0) {
    return { points: normPoints, refined: false, snappedShape: null };
  }

  const pixelPts: Pt[] = normPoints.map(([nx, ny]) => [nx * width, ny * height]);

  if (options?.allowShapeSnap) {
    const snapped = detectGeometricShape(pixelPts);
    if (snapped) {
      return {
        points: snapped.points.map(([x, y]) => [
          Math.max(0, Math.min(1, x / width)),
          Math.max(0, Math.min(1, y / height)),
        ]),
        refined: true,
        snappedShape: snapped.kind,
      };
    }
  }

  const totalLen = polylineLength(pixelPts);
  if (totalLen < 12) {
    return { points: normPoints, refined: false, snappedShape: null };
  }

  const step = Math.max(3, Math.min(6.5, totalLen / 48));
  const resampled = resampleByDistance(pixelPts, step);
  const corners = detectSharpCorners(resampled, 3, 46);
  const smoothed = smoothBetweenCorners(resampled, corners, 3);
  const balanced = balanceHandwritingBaseline(smoothed);
  const compact = rdpSimplify(balanced, 0.9);

  return {
    points: compact.map(([x, y]) => [
      Math.max(0, Math.min(1, x / width)),
      Math.max(0, Math.min(1, y / height)),
    ]),
    refined: true,
    snappedShape: null,
  };
}

function getSvgPathFromOutline(outline: number[][]): string {
  if (!outline.length) return "";
  if (outline.length === 1) {
    const [x, y] = outline[0];
    return `M ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  }
  const d: string[] = [];
  const first = outline[0];
  const last = outline[outline.length - 1];
  const startX = (first[0] + last[0]) / 2;
  const startY = (first[1] + last[1]) / 2;
  d.push(`M ${startX.toFixed(2)} ${startY.toFixed(2)}`);

  for (let i = 0; i < outline.length; i++) {
    const curr = outline[i];
    const next = outline[(i + 1) % outline.length];
    const midX = (curr[0] + next[0]) / 2;
    const midY = (curr[1] + next[1]) / 2;
    d.push(`Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`);
  }
  d.push("Z");
  return d.join(" ");
}

function computeCalligraphyOutline(
  points: Pt[],
  offsetX: number,
  offsetY: number,
  width: number,
  height: number,
  strokeSize: number,
  scaleFactor: number,
  isComplete: boolean,
): number[][] {
  const pxPoints = points.map(([nx, ny]) => [offsetX + nx * width, offsetY + ny * height]);
  return getStroke(pxPoints, {
    size: Math.max(2, strokeSize * scaleFactor * 1.48),
    thinning: 0.54,
    smoothing: 0.62,
    streamline: 0.52,
    simulatePressure: true,
    easing: (t) => Math.sin((t * Math.PI) / 2),
    start: { cap: true, taper: Math.min(18, strokeSize * scaleFactor * 2.4) },
    end: { cap: true, taper: Math.min(20, strokeSize * scaleFactor * 2.8) },
    last: isComplete,
  });
}

export function buildCalligraphySvgPath(
  points: Pt[],
  width: number,
  height: number,
  strokeSize: number,
  scaleFactor: number,
  isComplete = true,
): string {
  if (!points.length) return "";
  const outline = computeCalligraphyOutline(points, 0, 0, width, height, strokeSize, scaleFactor, isComplete);
  return getSvgPathFromOutline(outline);
}

/**
 * Shared Canvas2D stroke renderer used by PDF export and Web AI page capture,
 * keeping calligraphic Smart Ink strokes identical to the live SVG reader overlay.
 */
export function drawStrokesOnCanvas2d(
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
    ctx.globalAlpha = stroke.opacity;
    if (stroke.tool === "highlighter") {
      ctx.globalCompositeOperation = "multiply";
    }

    if (stroke.tool === "pen" && stroke.style === "calligraphy") {
      const outline = computeCalligraphyOutline(
        stroke.points,
        offsetX,
        offsetY,
        width,
        height,
        stroke.size,
        scaleFactor,
        true,
      );
      if (outline.length > 2) {
        ctx.fillStyle = stroke.color;
        ctx.beginPath();
        const first = outline[0];
        const last = outline[outline.length - 1];
        ctx.moveTo((first[0] + last[0]) / 2, (first[1] + last[1]) / 2);
        for (let i = 0; i < outline.length; i++) {
          const curr = outline[i];
          const next = outline[(i + 1) % outline.length];
          ctx.quadraticCurveTo(curr[0], curr[1], (curr[0] + next[0]) / 2, (curr[1] + next[1]) / 2);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        continue;
      }
    }

    ctx.strokeStyle = stroke.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1.2, stroke.size * scaleFactor);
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
