import { OneEuroFilter } from "1eurofilter";
import fitCurve from "fit-curve";
import { getStroke } from "perfect-freehand";
import { api } from "./api";
import type { DrawingStroke, HandwritingFont } from "./documents";

export type Pt = [number, number];
export type TimedPt = [number, number, number]; // [nx, ny, timestampMs]
export type SnapShapeKind = "line" | "circle" | "ellipse" | "rect" | "triangle";
export type HandwritingLang = "zh-Hans" | "en";

export type RefinedStrokeResult = {
  points: Pt[];
  refined: boolean;
  snappedShape: SnapShapeKind | null;
};

export const HANDWRITING_FONT_STACKS: Record<HandwritingFont, string> = {
  handwriting: "'Segoe Print', 'Bradley Hand', 'KaiTi', 'STKaiti', 'Comic Sans MS', cursive",
  serif: "'Newsreader', 'Noto Serif SC', 'Source Han Serif SC', Georgia, serif",
  sans: "Inter, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, 'Cascadia Code', Consolas, monospace",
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

/**
 * Real-time pointer stabilizer backed by Géry Casiez's 1€ Filter (`1eurofilter`),
 * suppressing hand/mouse jitter during slow detail strokes while keeping fast sweeps responsive.
 */
export function createLiveStrokeStabilizer() {
  const filterX = new OneEuroFilter(60, 1.35, 0.015, 1.0);
  const filterY = new OneEuroFilter(60, 1.35, 0.015, 1.0);
  let startTimeMs = 0;

  return {
    reset() {
      filterX.reset();
      filterY.reset();
      startTimeMs = 0;
    },
    filter(x: number, y: number, timeMs: number): Pt {
      if (startTimeMs === 0) startTimeMs = timeMs;
      const tSec = Math.max(0.001, (timeMs - startTimeMs) / 1000);
      return [filterX.filter(x, tSec), filterY.filter(y, tSec)];
    },
  };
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
      const nextPt: Pt = [prev[0] + ratio * (curr[0] - prev[0]), prev[1] + ratio * (curr[1] - prev[1])];
      out.push(nextPt);
      prev = nextPt;
      d = dist(prev, curr);
      accum = 0;
    }
    accum += d;
  }
  const last = pts[pts.length - 1];
  if (dist(out[out.length - 1], last) > step * 0.25) out.push(last);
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

function detectSharpCorners(pts: Pt[], windowSize = 3, angleDegThreshold = 46): number[] {
  const corners = [0];
  if (pts.length >= windowSize * 2 + 1) {
    const thresholdCos = Math.cos(((180 - angleDegThreshold) * Math.PI) / 180);
    const scores = new Array<number>(pts.length).fill(-1);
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
      if (isLocalPeak && i - corners[corners.length - 1] > windowSize) {
        corners.push(i);
      }
    }
  }
  if (corners[corners.length - 1] !== pts.length - 1) corners.push(pts.length - 1);
  return corners;
}

function evalCubicBezier(c: [Pt, Pt, Pt, Pt], t: number): Pt {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const cc = 3 * mt * t2;
  const d = t2 * t;
  return [
    a * c[0][0] + b * c[1][0] + cc * c[2][0] + d * c[3][0],
    a * c[0][1] + b * c[1][1] + cc * c[2][1] + d * c[3][1],
  ];
}

/**
 * Fits Philip Schneider's Graphics Gems cubic Bézier curves (`fit-curve`) between sharp corner anchors
 * so smooth arcs become Illustrator-grade splines while cusps (e.g. middle peak of "W") stay crisp.
 */
function fitBezierBetweenCorners(pts: Pt[], corners: number[], maxError = 22): Pt[] {
  const result: Pt[] = [];
  for (let s = 0; s < corners.length - 1; s++) {
    const seg = pts.slice(corners[s], corners[s + 1] + 1);
    if (seg.length < 3) {
      for (const p of seg) {
        if (!result.length || dist(result[result.length - 1], p) > 0.5) result.push(p);
      }
      continue;
    }
    const curves = fitCurve(seg, maxError) as [Pt, Pt, Pt, Pt][];
    if (!curves.length) {
      for (const p of seg) {
        if (!result.length || dist(result[result.length - 1], p) > 0.5) result.push(p);
      }
      continue;
    }
    for (const curve of curves) {
      const chord = dist(curve[0], curve[3]);
      const steps = Math.max(4, Math.min(18, Math.round(chord / 6)));
      for (let i = 0; i <= steps; i++) {
        const pt = evalCubicBezier(curve, i / steps);
        if (!result.length || dist(result[result.length - 1], pt) > 0.5) result.push(pt);
      }
    }
  }
  return result.length >= 2 ? result : pts;
}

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
  const diag = Math.hypot(bboxW, bboxH);
  if (dist(pts[0], pts[pts.length - 1]) < diag * 0.22) return pts;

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
    if (isValley && (!valleys.length || i - valleys[valleys.length - 1] > win * 1.5)) valleys.push(i);
    if (isPeak && (!peaks.length || i - peaks[peaks.length - 1] > win * 1.5)) peaks.push(i);
  }

  const out = pts.map((p): Pt => [p[0], p[1]]);
  const sigma = Math.max(3, pts.length * 0.14);
  function applySoftTargets(indices: number[], blend: number, maxDiffRatio: number) {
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
      if (weightSum > 0.02) out[i][1] += shift / Math.max(1, weightSum);
    }
  }

  applySoftTargets(valleys, 0.56, 0.42);
  applySoftTargets(peaks, 0.48, 0.42);
  const startTop = (out[0][1] - minY) / bboxH < 0.48;
  const endTop = (out[out.length - 1][1] - minY) / bboxH < 0.48;
  if (valleys.length >= 1 && startTop && endTop) applySoftTargets([0, out.length - 1], 0.48, 0.48);
  const startBottom = (maxY - out[0][1]) / bboxH < 0.48;
  const endBottom = (maxY - out[out.length - 1][1]) / bboxH < 0.48;
  if (peaks.length >= 1 && startBottom && endBottom) applySoftTargets([0, out.length - 1], 0.48, 0.48);
  return out;
}

export function detectGeometricShape(pixelPts: Pt[]): { kind: SnapShapeKind; points: Pt[] } | null {
  if (pixelPts.length < 6) return null;
  const totalLen = polylineLength(pixelPts);
  if (totalLen < 24) return null;
  const first = pixelPts[0];
  const last = pixelPts[pixelPts.length - 1];
  const chordLen = dist(first, last);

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
      if (angle < (7 * Math.PI) / 180 || Math.abs(angle - Math.PI) < (7 * Math.PI) / 180) {
        endPt = [endPt[0], first[1]];
      } else if (Math.abs(angle - Math.PI / 2) < (7 * Math.PI) / 180) {
        endPt = [first[0], endPt[1]];
      }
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
  if (chordLen > Math.max(24, diag * 0.28)) return null;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = bboxW / 2;
  const ry = bboxH / 2;
  if (rx >= 10 && ry >= 10 && rx / ry >= 0.32 && rx / ry <= 3.1) {
    let errSum = 0;
    for (const [x, y] of pixelPts) {
      errSum += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1);
    }
    if (errSum / pixelPts.length < 0.165) {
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

  const closedPoly = [...pixelPts, first];
  const simplified = rdpSimplify(closedPoly, Math.max(8, diag * 0.065));
  const vertices = simplified.slice(0, -1);
  if (vertices.length === 4) {
    const aspect = bboxW / Math.max(1, bboxH);
    const isSquare = Math.abs(aspect - 1) < 0.14;
    const w = isSquare ? (bboxW + bboxH) / 2 : bboxW;
    const h = isSquare ? (bboxW + bboxH) / 2 : bboxH;
    const corners: Pt[] = [
      [cx - w / 2, cy - h / 2],
      [cx + w / 2, cy - h / 2],
      [cx + w / 2, cy + h / 2],
      [cx - w / 2, cy + h / 2],
      [cx - w / 2, cy - h / 2],
    ];
    return { kind: "rect", points: subdividePolygon(corners, 10) };
  }
  if (vertices.length === 3) {
    return { kind: "triangle", points: subdividePolygon([vertices[0], vertices[1], vertices[2], vertices[0]], 10) };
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
        points: snapped.points.map(([x, y]) => [Math.max(-1, Math.min(2, x / width)), Math.max(0, Math.min(1, y / height))]),
        refined: true,
        snappedShape: snapped.kind,
      };
    }
  }
  const totalLen = polylineLength(pixelPts);
  if (totalLen < 12) return { points: normPoints, refined: false, snappedShape: null };

  const step = Math.max(3, Math.min(6, totalLen / 52));
  const resampled = resampleByDistance(pixelPts, step);
  const corners = detectSharpCorners(resampled, 3, 46);
  const fitted = fitBezierBetweenCorners(resampled, corners, 24);
  const balanced = balanceHandwritingBaseline(fitted);
  const compact = rdpSimplify(balanced, 0.85);

  return {
    points: compact.map(([x, y]) => [Math.max(-1, Math.min(2, x / width)), Math.max(0, Math.min(1, y / height))]),
    refined: true,
    snappedShape: null,
  };
}

/**
 * Recognizes handwritten strokes into clean text candidates ("W", "w", "梯度", etc.).
 * Fast path: native W3C Handwriting Recognition API (`navigator.createHandwritingRecognizer`) if supported;
 * Universal path: backend proxy `/api/documents/handwriting/recognize` (Google Input Tools HWR).
 */
export async function recognizeHandwritingStrokes({
  width,
  height,
  language,
  strokes,
}: {
  width: number;
  height: number;
  language: HandwritingLang;
  strokes: TimedPt[][];
}): Promise<string[]> {
  if (!strokes.length || width <= 0 || height <= 0) return [];

  // Normalize origin to local bounding box so small glyphs on tall PDF pages get full ML resolution
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minT = Infinity;
  for (const s of strokes) {
    for (const [nx, ny, t] of s) {
      const px = nx * width;
      const py = ny * height;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      if (t < minT) minT = t;
    }
  }
  const boxW = Math.max(24, maxX - minX);
  const boxH = Math.max(24, maxY - minY);
  const pad = Math.max(16, Math.min(boxW, boxH) * 0.25);
  const guideW = Math.max(120, Math.min(2048, Math.round(boxW + pad * 2)));
  const guideH = Math.max(120, Math.min(2048, Math.round(boxH + pad * 2)));

  // 1) Try native W3C Handwriting Recognition API when available in browser
  try {
    const nav = navigator as Navigator & {
      createHandwritingRecognizer?: (opts: { languages: string[] }) => Promise<{
        startDrawing: (hints: { recognitionType: string }) => {
          addStroke: (stroke: unknown) => void;
          getPrediction: () => Promise<{ text: string }[]>;
        };
        finish: () => void;
      }>;
    };
    const HwStrokeCtor = (window as Window & { HandwritingStroke?: new () => { addPoint: (p: { x: number; y: number; t: number }) => void } }).HandwritingStroke;
    if (typeof nav.createHandwritingRecognizer === "function" && HwStrokeCtor) {
      const recognizer = await nav.createHandwritingRecognizer({ languages: [language] });
      const drawing = recognizer.startDrawing({ recognitionType: "text" });
      for (const s of strokes) {
        const hwStroke = new HwStrokeCtor();
        for (const [nx, ny, t] of s) {
          hwStroke.addPoint({ x: nx * width - minX + pad, y: ny * height - minY + pad, t: Math.max(0, t - minT) });
        }
        drawing.addStroke(hwStroke);
      }
      const preds = await drawing.getPrediction();
      recognizer.finish();
      const nativeCandidates = preds.map((p) => p.text.trim()).filter(Boolean).slice(0, 6);
      if (nativeCandidates.length > 0) return nativeCandidates;
    }
  } catch {
    // Fall through cleanly to Google HWR backend proxy
  }

  // 2) Universal ML Handwriting Recognition via backend proxy
  const ink = strokes.map((s) => {
    const xs: number[] = [];
    const ys: number[] = [];
    const ts: number[] = [];
    for (const [nx, ny, t] of s) {
      xs.push(Math.round((nx * width - minX + pad) * 10) / 10);
      ys.push(Math.round((ny * height - minY + pad) * 10) / 10);
      ts.push(Math.max(0, Math.round(t - minT)));
    }
    return [xs, ys, ts];
  });

  try {
    const res = await api<{ candidates: string[]; engine: string }>("/documents/handwriting/recognize", {
      method: "POST",
      body: JSON.stringify({ width: guideW, height: guideH, language, ink }),
    });
    return (res.candidates || []).filter((c) => c.trim().length > 0).slice(0, 6);
  } catch {
    return [];
  }
}

export function computeStrokeBounds(strokes: { points: Pt[] }[]): [Pt, Pt] | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const [x, y] of s.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return [[minX, minY], [maxX, maxY]];
}

export function measureGlyphPlacement(
  points: Pt[],
  text: string,
  width: number,
  height: number,
  fallbackSize: number,
  scaleFactor: number,
): { cx: number; cy: number; fontSize: number; boxW: number; boxH: number } {
  const p0 = points[0] ?? [0.5, 0.5];
  const p1 = points[points.length - 1] ?? p0;
  const x0 = Math.min(p0[0], p1[0]) * width;
  const x1 = Math.max(p0[0], p1[0]) * width;
  const y0 = Math.min(p0[1], p1[1]) * height;
  const y1 = Math.max(p0[1], p1[1]) * height;
  const boxW = Math.max(18, x1 - x0);
  const boxH = Math.max(18, y1 - y0);
  const charCount = Math.max(1, Array.from(text).length);
  const byHeight = boxH * 0.92;
  const byWidth = (boxW / Math.max(0.75, charCount * 0.62)) * 1.05;
  const fontSize = Math.max(16 * scaleFactor, Math.min(180 * scaleFactor, Math.min(byHeight, byWidth) || fallbackSize * 8 * scaleFactor));
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, fontSize, boxW, boxH };
}

function getSvgPathFromOutline(outline: number[][]): string {
  if (!outline.length) return "";
  if (outline.length === 1) return `M ${outline[0][0].toFixed(2)} ${outline[0][1].toFixed(2)} Z`;
  const d: string[] = [];
  const first = outline[0];
  const last = outline[outline.length - 1];
  d.push(`M ${((first[0] + last[0]) / 2).toFixed(2)} ${((first[1] + last[1]) / 2).toFixed(2)}`);
  for (let i = 0; i < outline.length; i++) {
    const curr = outline[i];
    const next = outline[(i + 1) % outline.length];
    d.push(`Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)} ${((curr[0] + next[0]) / 2).toFixed(2)} ${((curr[1] + next[1]) / 2).toFixed(2)}`);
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

    if (stroke.tool === "text" && stroke.text) {
      const { cx, cy, fontSize } = measureGlyphPlacement(stroke.points, stroke.text, width, height, stroke.size, scaleFactor);
      const fontStack = HANDWRITING_FONT_STACKS[stroke.font ?? "handwriting"];
      ctx.fillStyle = stroke.color;
      ctx.font = `500 ${Math.round(fontSize)}px ${fontStack}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(stroke.text, offsetX + cx, offsetY + cy);
      ctx.restore();
      continue;
    }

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
