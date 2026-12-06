"use client";

import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Pause, Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/lib/i18n";

type VizType = "tree" | "linked_list" | "array" | "bars" | "matrix" | "graph" | "steps" | "canvas" | string;

interface CanvasElementSpec {
  kind: "rect" | "circle" | "line" | "arrow" | "text" | "bar";
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  r?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  label?: string;
  text?: string;
  color?: string;
  status?: string;
}

interface TreeNodeSpec {
  id: string;
  label: string;
  left?: string | null;
  right?: string | null;
  children?: string[];
}

interface LinkedListNodeSpec {
  id: string;
  label: string;
  sentinel?: boolean;
  next?: string | null;
}

interface GraphNodeSpec {
  id: string;
  label: string;
  x?: number;
  y?: number;
}

interface StageSpec {
  label: string;
  value?: string;
  sub?: string;
  status?: string;
}

interface VizFrame {
  caption: string;
  state?: Record<string, string | number | boolean>;
  // tree & graph
  active?: string[] | number[][];
  queued?: string[];
  visited?: string[] | number[][];
  found?: string[];
  muted?: string[];
  highlight_edges?: [string, string][];
  active_edges?: [string, string][];
  pointers?: Record<string, string | number>;
  // linked_list
  nodes?: LinkedListNodeSpec[];
  cycle_to?: string | null;
  // array
  items?: (string | number)[];
  window?: [number, number] | null;
  highlights?: Record<string, string>;
  aux?: (string | number)[];
  aux_label?: string;
  // bars
  values?: number[];
  labels?: string[];
  water?: number[];
  threshold?: number | null;
  cutoff_index?: number | null;
  // matrix
  grid?: (string | number)[][];
  masked?: number[][];
  active_row?: number | null;
  active_col?: number | null;
  // steps
  stages?: StageSpec[];
  // universal / custom freeform canvas
  elements?: CanvasElementSpec[];
  shapes?: CanvasElementSpec[];
  [extraKey: string]: unknown;
}

interface VizSpec {
  type?: VizType;
  title?: string;
  nodes?: TreeNodeSpec[] | GraphNodeSpec[];
  values?: (string | number | null)[];
  edges?: [string, string, string?][];
  row_labels?: string[];
  col_labels?: string[];
  frames: VizFrame[];
}

const BASE_STEP_MS = 1800;
const CANVAS_HEIGHT = 276;
const EXPANDED_CANVAS_HEIGHT = 480;
const MIN_ZOOM = 0.7;
const MAX_ZOOM = 2.2;
const ZOOM_STEP = 0.2;

const PALETTE = {
  bg: "#0e1015",
  gridDot: "rgba(255,255,255,0.035)",
  nodeFill: "#181b24",
  nodeStroke: "#32384a",
  textPrimary: "#f4f4f8",
  textMuted: "#9ca3b5",
  active: "#fb923c",
  activeBg: "rgba(251, 146, 60, 0.20)",
  queued: "#38bdf8",
  queuedBg: "rgba(56, 189, 248, 0.18)",
  visited: "#34d399",
  visitedBg: "rgba(52, 211, 153, 0.18)",
  found: "#a78bfa",
  foundBg: "rgba(167, 139, 250, 0.22)",
  mutedFill: "#13151c",
  mutedStroke: "#242836",
  water: "rgba(56, 189, 248, 0.36)",
  waterStroke: "rgba(56, 189, 248, 0.85)",
  danger: "#f87171",
  dangerBg: "rgba(248, 113, 113, 0.18)",
};

const TYPE_LABELS: Record<string, { zh: string; en: string }> = {
  tree: { zh: "节点树动画", en: "Node Tree" },
  linked_list: { zh: "链表与指针", en: "Linked List" },
  array: { zh: "数组与窗口", en: "Array & Window" },
  bars: { zh: "柱状分布", en: "Bars & Distribution" },
  matrix: { zh: "矩阵网格", en: "Matrix Grid" },
  graph: { zh: "图结构推演", en: "Graph Flow" },
  steps: { zh: "数据流转", en: "Live Pipeline" },
  canvas: { zh: "自由画布", en: "Custom Canvas" },
};

function parseVizSpec(source: string): VizSpec | null {
  try {
    const raw = JSON.parse(source.trim()) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    const rawFrames = Array.isArray(raw.frames)
      ? raw.frames
      : Array.isArray(raw.steps)
        ? raw.steps
        : null;
    if (!rawFrames || rawFrames.length === 0) return null;
    const frames: VizFrame[] = rawFrames.map((item, idx) => {
      if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        return {
          ...obj,
          caption: String(obj.caption ?? obj.label ?? obj.description ?? obj.note ?? `Step ${idx + 1}`),
        } as VizFrame;
      }
      return { caption: String(item), value: item } as VizFrame;
    });
    return {
      ...(raw as unknown as VizSpec),
      type: typeof raw.type === "string" && raw.type.trim() ? raw.type.trim().toLowerCase() : "canvas",
      frames,
    };
  } catch {
    return null;
  }
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth = 1.8,
  headSize = 7,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headSize * Math.cos(angle - Math.PI / 6), y2 - headSize * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - headSize * Math.cos(angle + Math.PI / 6), y2 - headSize * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = PALETTE.gridDot;
  const step = 22;
  for (let x = step; x < width; x += step) {
    for (let y = step; y < height; y += step) {
      ctx.fillRect(x, y, 1.2, 1.2);
    }
  }
}

function drawStatePills(ctx: CanvasRenderingContext2D, state: Record<string, string | number | boolean> | undefined, width: number, y: number) {
  if (!state) return;
  const entries = Object.entries(state).slice(0, 5);
  if (entries.length === 0) return;

  ctx.save();
  ctx.font = '600 11.5px "JetBrains Mono", ui-monospace, monospace';
  const pills = entries.map(([key, val]) => {
    const label = `${key}: ${String(val)}`;
    return { label, w: Math.min(230, ctx.measureText(label).width + 18) };
  });
  const gap = 8;
  const totalWidth = pills.reduce((sum, pill) => sum + pill.w, 0) + gap * (pills.length - 1);
  let cursorX = Math.max(14, (width - totalWidth) / 2);

  for (const pill of pills) {
    if (cursorX + pill.w > width - 10) break;
    roundRectPath(ctx, cursorX, y, pill.w, 24, 12);
    ctx.fillStyle = "#161a24";
    ctx.fill();
    ctx.strokeStyle = "#2d3548";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = "#d4d8e6";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pill.label, cursorX + pill.w / 2, y + 12.5, pill.w - 12);
    cursorX += pill.w + gap;
  }
  ctx.restore();
}

function buildTreeNodes(spec: VizSpec): TreeNodeSpec[] {
  if (Array.isArray(spec.nodes) && spec.nodes.length > 0) {
    return spec.nodes as TreeNodeSpec[];
  }
  if (!Array.isArray(spec.values) || spec.values.length === 0) return [];
  const result: TreeNodeSpec[] = [];
  spec.values.forEach((value, idx) => {
    if (value === null || value === undefined) return;
    const leftIdx = 2 * idx + 1;
    const rightIdx = 2 * idx + 2;
    result.push({
      id: String(idx),
      label: String(value),
      left: leftIdx < spec.values!.length && spec.values![leftIdx] !== null ? String(leftIdx) : null,
      right: rightIdx < spec.values!.length && spec.values![rightIdx] !== null ? String(rightIdx) : null,
    });
  });
  return result;
}

function resolveStatusColor(status: string | undefined): { fill: string; stroke: string; text: string; glow?: string } {
  switch (status) {
    case "active":
    case "compare":
    case "pivot":
      return { fill: PALETTE.activeBg, stroke: PALETTE.active, text: "#fff7ed", glow: "rgba(251,146,60,0.45)" };
    case "queued":
    case "window":
    case "kept":
      return { fill: PALETTE.queuedBg, stroke: PALETTE.queued, text: "#e0f2fe", glow: "rgba(56,189,248,0.35)" };
    case "visited":
    case "done":
    case "sorted":
    case "match":
      return { fill: PALETTE.visitedBg, stroke: PALETTE.visited, text: "#ecfdf5", glow: "rgba(52,211,153,0.32)" };
    case "found":
    case "lca":
    case "special":
      return { fill: PALETTE.foundBg, stroke: PALETTE.found, text: "#f5f3ff", glow: "rgba(167,139,250,0.45)" };
    case "danger":
    case "drop":
    case "error":
      return { fill: PALETTE.dangerBg, stroke: PALETTE.danger, text: "#fef2f2" };
    case "muted":
      return { fill: PALETTE.mutedFill, stroke: PALETTE.mutedStroke, text: "#646c80" };
    default:
      return { fill: PALETTE.nodeFill, stroke: PALETTE.nodeStroke, text: PALETTE.textPrimary };
  }
}

function drawPointerBadge(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  ctx.save();
  ctx.font = '700 10.5px "JetBrains Mono", ui-monospace, monospace';
  const w = Math.max(24, ctx.measureText(text).width + 12);
  roundRectPath(ctx, x - w / 2, y - 9, w, 18, 9);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = "#0b0d12";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function drawTreeFrame(ctx: CanvasRenderingContext2D, spec: VizSpec, frame: VizFrame, width: number, height: number, pulse: number) {
  const nodes = buildTreeNodes(spec);
  if (nodes.length === 0) return;

  const byId = new Map<string, TreeNodeSpec>();
  const childIds = new Set<string>();
  for (const node of nodes) {
    byId.set(String(node.id), { ...node, id: String(node.id) });
  }
  for (const node of byId.values()) {
    const kids = node.children ?? [node.left, node.right].filter((v): v is string => Boolean(v));
    kids.forEach((kid) => childIds.add(String(kid)));
  }
  const root = Array.from(byId.values()).find((node) => !childIds.has(node.id)) ?? Array.from(byId.values())[0];

  const positions = new Map<string, { x: number; y: number; depth: number }>();
  const childrenMap = new Map<string, string[]>();
  let maxDepth = 0;

  function collectDepth(id: string, depth: number, seen: Set<string>) {
    if (seen.has(id) || !byId.has(id)) return;
    seen.add(id);
    maxDepth = Math.max(maxDepth, depth);
    const node = byId.get(id)!;
    const kids: string[] = [];
    if (Array.isArray(node.children)) {
      for (const kid of node.children) {
        if (kid && byId.has(String(kid))) kids.push(String(kid));
      }
    } else {
      if (node.left && byId.has(String(node.left))) kids.push(String(node.left));
      if (node.right && byId.has(String(node.right))) kids.push(String(node.right));
    }
    childrenMap.set(id, kids);
    kids.forEach((kid) => collectDepth(kid, depth + 1, seen));
  }
  collectDepth(root.id, 0, new Set());

  const topPad = 36;
  const bottomPad = frame.state ? 50 : 28;
  const usableHeight = Math.max(100, height - topPad - bottomPad);
  const levelGap = maxDepth > 0 ? Math.min(72, usableHeight / maxDepth) : 0;

  // Binary layout if no node has >2 children; otherwise subtree-width layout.
  const isBinary = Array.from(byId.values()).every((n) => !n.children || n.children.length <= 2);
  if (isBinary) {
    function placeBinary(id: string, depth: number, leftX: number, rightX: number, seen: Set<string>) {
      if (seen.has(id) || !byId.has(id)) return;
      seen.add(id);
      const midX = (leftX + rightX) / 2;
      positions.set(id, { x: midX, y: topPad + depth * levelGap, depth });
      const node = byId.get(id)!;
      if (Array.isArray(node.children)) {
        const kids = node.children.filter((k) => k && byId.has(String(k)));
        const span = (rightX - leftX) / Math.max(1, kids.length);
        kids.forEach((kid, i) => placeBinary(String(kid), depth + 1, leftX + i * span, leftX + (i + 1) * span, seen));
      } else {
        if (node.left && byId.has(String(node.left))) placeBinary(String(node.left), depth + 1, leftX, midX, seen);
        if (node.right && byId.has(String(node.right))) placeBinary(String(node.right), depth + 1, midX, rightX, seen);
      }
    }
    const margin = Math.max(28, width * 0.08);
    placeBinary(root.id, 0, margin, width - margin, new Set());
  } else {
    const leafOrder: string[] = [];
    function dfsOrder(id: string, seen: Set<string>) {
      if (seen.has(id) || !byId.has(id)) return;
      seen.add(id);
      const kids = childrenMap.get(id) ?? [];
      if (kids.length === 0) {
        leafOrder.push(id);
      } else {
        kids.forEach((kid) => dfsOrder(kid, seen));
      }
    }
    dfsOrder(root.id, new Set());
    const margin = 44;
    const span = (width - margin * 2) / Math.max(1, leafOrder.length - 1);
    const leafX = new Map<string, number>();
    leafOrder.forEach((id, i) => leafX.set(id, leafOrder.length === 1 ? width / 2 : margin + i * span));
    function placeGeneral(id: string, depth: number, seen: Set<string>): number {
      if (seen.has(id)) return positions.get(id)?.x ?? width / 2;
      seen.add(id);
      const kids = childrenMap.get(id) ?? [];
      const x = kids.length === 0
        ? (leafX.get(id) ?? width / 2)
        : kids.reduce((acc, kid) => acc + placeGeneral(kid, depth + 1, seen), 0) / kids.length;
      positions.set(id, { x, y: topPad + depth * levelGap, depth });
      return x;
    }
    placeGeneral(root.id, 0, new Set());
  }

  const activeSet = new Set((Array.isArray(frame.active) ? frame.active : []).map(String));
  const queuedSet = new Set((frame.queued ?? []).map(String));
  const visitedSet = new Set((Array.isArray(frame.visited) ? frame.visited : []).map(String));
  const foundSet = new Set((frame.found ?? []).map(String));
  const mutedSet = new Set((frame.muted ?? []).map(String));
  const edgeHighlight = new Set(
    [...(frame.highlight_edges ?? []), ...(frame.active_edges ?? [])].map(([a, b]) => `${a}->${b}`),
  );

  const radius = nodes.length > 10 ? 17 : 21;

  // Draw edges
  for (const [parentId, kids] of childrenMap.entries()) {
    const pPos = positions.get(parentId);
    if (!pPos) continue;
    for (const kidId of kids) {
      const cPos = positions.get(kidId);
      if (!cPos) continue;
      const isHi = edgeHighlight.has(`${parentId}->${kidId}`) || (activeSet.has(parentId) && (queuedSet.has(kidId) || activeSet.has(kidId)));
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pPos.x, pPos.y);
      ctx.lineTo(cPos.x, cPos.y);
      ctx.strokeStyle = isHi ? PALETTE.active : "#363e52";
      ctx.lineWidth = isHi ? 2.6 : 1.7;
      ctx.stroke();
      ctx.restore();
    }
  }

  // Draw nodes
  for (const [id, pos] of positions.entries()) {
    const node = byId.get(id)!;
    const status = foundSet.has(id)
      ? "found"
      : activeSet.has(id)
        ? "active"
        : queuedSet.has(id)
          ? "queued"
          : visitedSet.has(id)
            ? "visited"
            : mutedSet.has(id)
              ? "muted"
              : undefined;
    const style = resolveStatusColor(status);

    ctx.save();
    if (status === "active" || status === "found") {
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius + 4 + pulse * 3, 0, Math.PI * 2);
      ctx.strokeStyle = style.glow ?? PALETTE.active;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = status ? 2.4 : 1.6;
    ctx.stroke();

    ctx.fillStyle = style.text;
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.label, pos.x, pos.y + 0.5, radius * 1.7);
    ctx.restore();
  }

  // Draw pointer badges on nodes
  if (frame.pointers) {
    const byNode = new Map<string, string[]>();
    for (const [ptr, target] of Object.entries(frame.pointers)) {
      const key = String(target);
      byNode.set(key, [...(byNode.get(key) ?? []), ptr]);
    }
    for (const [nodeId, ptrs] of byNode.entries()) {
      const pos = positions.get(nodeId);
      if (!pos) continue;
      drawPointerBadge(ctx, ptrs.join("/"), pos.x, pos.y - radius - 13, PALETTE.queued);
    }
  }

  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawLinkedListFrame(ctx: CanvasRenderingContext2D, frame: VizFrame, width: number, height: number, pulse: number) {
  const nodes = frame.nodes ?? [];
  if (nodes.length === 0) return;

  const activeSet = new Set((Array.isArray(frame.active) ? frame.active : []).map(String));
  const visitedSet = new Set((Array.isArray(frame.visited) ? frame.visited : []).map(String));
  const foundSet = new Set((frame.found ?? []).map(String));
  const mutedSet = new Set((frame.muted ?? []).map(String));
  const hiEdges = new Set((frame.highlight_edges ?? []).map(([a, b]) => `${a}->${b}`));

  const count = nodes.length;
  const maxBoxW = 78;
  const gap = Math.min(34, Math.max(18, (width - 60 - count * 56) / Math.max(1, count)));
  const boxW = Math.min(maxBoxW, Math.max(52, (width - 64 - gap * Math.max(0, count - 1)) / count));
  const boxH = 42;
  const totalW = count * boxW + Math.max(0, count - 1) * gap;
  const startX = (width - totalW) / 2;
  const centerY = height * 0.48;

  const coords = new Map<string, { x: number; y: number }>();
  nodes.forEach((node, idx) => {
    coords.set(String(node.id), { x: startX + idx * (boxW + gap), y: centerY - boxH / 2 });
  });

  // Draw links between consecutive nodes (or explicit next)
  nodes.forEach((node, idx) => {
    const from = coords.get(String(node.id))!;
    const nextId = node.next !== undefined ? node.next : (idx + 1 < nodes.length ? nodes[idx + 1].id : null);
    if (nextId && coords.has(String(nextId))) {
      const to = coords.get(String(nextId))!;
      const isHi = hiEdges.has(`${node.id}->${nextId}`);
      if (to.x > from.x) {
        drawArrow(ctx, from.x + boxW + 2, centerY, to.x - 4, centerY, isHi ? PALETTE.active : "#64748b", isHi ? 2.4 : 1.7);
      } else {
        // Backward link (e.g., reversed list or cycle)
        ctx.save();
        ctx.strokeStyle = isHi ? PALETTE.active : PALETTE.found;
        ctx.lineWidth = 2;
        ctx.beginPath();
        const midX = (from.x + to.x + boxW) / 2;
        const arcY = centerY + 52;
        ctx.moveTo(from.x + boxW / 2, from.y + boxH);
        ctx.quadraticCurveTo(midX, arcY, to.x + boxW / 2, to.y + boxH + 4);
        ctx.stroke();
        ctx.restore();
      }
    }
  });

  // Optional cycle arc from tail
  if (frame.cycle_to && coords.has(String(frame.cycle_to))) {
    const tail = coords.get(String(nodes[nodes.length - 1].id))!;
    const target = coords.get(String(frame.cycle_to))!;
    ctx.save();
    ctx.strokeStyle = PALETTE.found;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(tail.x + boxW / 2, tail.y + boxH);
    ctx.quadraticCurveTo((tail.x + target.x + boxW) / 2, centerY + 66, target.x + boxW / 2, target.y + boxH + 3);
    ctx.stroke();
    ctx.restore();
  }

  // Draw node boxes
  nodes.forEach((node) => {
    const id = String(node.id);
    const pos = coords.get(id)!;
    const status = foundSet.has(id)
      ? "found"
      : activeSet.has(id)
        ? "active"
        : visitedSet.has(id)
          ? "visited"
          : mutedSet.has(id)
            ? "muted"
            : undefined;
    const style = resolveStatusColor(status);

    ctx.save();
    if (status === "active") {
      roundRectPath(ctx, pos.x - 3 - pulse * 2, pos.y - 3 - pulse * 2, boxW + 6 + pulse * 4, boxH + 6 + pulse * 4, 11);
      ctx.strokeStyle = style.glow ?? PALETTE.active;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    roundRectPath(ctx, pos.x, pos.y, boxW, boxH, 9);
    ctx.fillStyle = node.sentinel && !status ? "#1c1914" : style.fill;
    ctx.fill();
    if (node.sentinel) ctx.setLineDash([4, 3]);
    ctx.strokeStyle = node.sentinel && !status ? "#d97706" : style.stroke;
    ctx.lineWidth = status ? 2.4 : 1.7;
    ctx.stroke();
    ctx.setLineDash([]);

    // Divider line for value | next cell feel
    const divX = pos.x + boxW * 0.72;
    ctx.beginPath();
    ctx.moveTo(divX, pos.y + 6);
    ctx.lineTo(divX, pos.y + boxH - 6);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Pointer dot
    ctx.beginPath();
    ctx.arc(divX + (boxW * 0.28) / 2, centerY, 3, 0, Math.PI * 2);
    ctx.fillStyle = style.stroke;
    ctx.fill();

    // Label
    ctx.fillStyle = style.text;
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.label, pos.x + (boxW * 0.72) / 2, centerY + 0.5, boxW * 0.66);
    ctx.restore();
  });

  // Pointer badges
  if (frame.pointers) {
    const byId = new Map<string, string[]>();
    for (const [ptr, target] of Object.entries(frame.pointers)) {
      const key = String(target);
      byId.set(key, [...(byId.get(key) ?? []), ptr]);
    }
    for (const [nodeId, ptrs] of byId.entries()) {
      const pos = coords.get(nodeId);
      if (!pos) continue;
      const badgeColor = ptrs.some((p) => p === "tail" || p === "cur" || p === "fast") ? PALETTE.active : PALETTE.queued;
      drawPointerBadge(ctx, ptrs.join("/"), pos.x + boxW / 2, pos.y - 18, badgeColor);
    }
  }

  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawArrayFrame(ctx: CanvasRenderingContext2D, frame: VizFrame, width: number, height: number, pulse: number) {
  const items = frame.items ?? [];
  if (items.length === 0) return;

  const count = items.length;
  const gap = 8;
  const cellW = Math.min(58, Math.max(32, (width - 48 - gap * (count - 1)) / count));
  const cellH = 44;
  const totalW = count * cellW + (count - 1) * gap;
  const startX = (width - totalW) / 2;
  const baseY = frame.aux ? 74 : 96;

  // Sliding window bracket
  if (Array.isArray(frame.window) && frame.window.length === 2) {
    const [l, r] = frame.window;
    if (l >= 0 && r >= l && r < count) {
      const wx = startX + l * (cellW + gap) - 6;
      const ww = (r - l + 1) * cellW + (r - l) * gap + 12;
      ctx.save();
      roundRectPath(ctx, wx, baseY - 8, ww, cellH + 16, 12);
      ctx.fillStyle = "rgba(56, 189, 248, 0.10)";
      ctx.fill();
      ctx.strokeStyle = PALETTE.queued;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Main array cells
  items.forEach((item, idx) => {
    const x = startX + idx * (cellW + gap);
    const status = frame.highlights?.[String(idx)];
    const style = resolveStatusColor(status);

    ctx.save();
    if (status === "active") {
      roundRectPath(ctx, x - 2 - pulse * 1.5, baseY - 2 - pulse * 1.5, cellW + 4 + pulse * 3, cellH + 4 + pulse * 3, 10);
      ctx.strokeStyle = style.glow ?? PALETTE.active;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    roundRectPath(ctx, x, baseY, cellW, cellH, 8);
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = status ? 2.2 : 1.5;
    ctx.stroke();

    ctx.fillStyle = style.text;
    ctx.font = '700 14px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(item), x + cellW / 2, baseY + cellH / 2 + 0.5, cellW - 8);

    // Index below
    ctx.fillStyle = PALETTE.textMuted;
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(String(idx), x + cellW / 2, baseY + cellH + 14);
    ctx.restore();
  });

  // Auxiliary row (e.g. DP array or prefix sum)
  if (Array.isArray(frame.aux) && frame.aux.length > 0) {
    const auxY = baseY + cellH + 30;
    if (frame.aux_label) {
      ctx.save();
      ctx.fillStyle = PALETTE.textMuted;
      ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(frame.aux_label, startX - 10, auxY + 17);
      ctx.restore();
    }
    frame.aux.slice(0, count).forEach((val, idx) => {
      const x = startX + idx * (cellW + gap);
      roundRectPath(ctx, x, auxY, cellW, 34, 7);
      ctx.fillStyle = "#141821";
      ctx.fill();
      ctx.strokeStyle = "#2b3347";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#bae6fd";
      ctx.font = '600 12.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(val), x + cellW / 2, auxY + 17.5, cellW - 8);
    });
  }

  // Pointers above cells
  if (frame.pointers) {
    const byIdx = new Map<number, string[]>();
    for (const [ptr, pos] of Object.entries(frame.pointers)) {
      const idx = Number(pos);
      if (Number.isInteger(idx) && idx >= 0 && idx < count) {
        byIdx.set(idx, [...(byIdx.get(idx) ?? []), ptr]);
      }
    }
    for (const [idx, ptrs] of byIdx.entries()) {
      const cx = startX + idx * (cellW + gap) + cellW / 2;
      const color = ptrs.some((p) => p === "R" || p === "j" || p === "mid") ? PALETTE.active : PALETTE.queued;
      drawPointerBadge(ctx, ptrs.join("/"), cx, baseY - 22, color);
    }
  }

  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawBarsFrame(ctx: CanvasRenderingContext2D, frame: VizFrame, width: number, height: number, pulse: number) {
  const values = frame.values ?? [];
  if (values.length === 0) return;

  const water = frame.water ?? [];
  const count = values.length;
  const maxVal = Math.max(
    1e-6,
    ...values.map((v, i) => v + (water[i] ?? 0)),
    typeof frame.threshold === "number" ? frame.threshold : 0,
  );

  const hasPointers = Boolean(frame.pointers && Object.keys(frame.pointers).length > 0);
  const chartLeft = 36;
  const chartRight = width - 36;
  const chartTop = hasPointers ? 52 : 34;
  const chartBottom = height - (frame.state ? 68 : 42);
  const chartH = Math.max(72, chartBottom - chartTop);
  const gap = Math.min(12, Math.max(4, (chartRight - chartLeft) / (count * 5)));
  const barW = Math.min(54, Math.max(16, (chartRight - chartLeft - gap * (count - 1)) / count));
  const totalW = count * barW + (count - 1) * gap;
  const startX = (width - totalW) / 2;

  // Baseline
  ctx.strokeStyle = "#2b3245";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(startX - 10, chartBottom);
  ctx.lineTo(startX + totalW + 10, chartBottom);
  ctx.stroke();

  const barTops: number[] = [];

  values.forEach((val, idx) => {
    const x = startX + idx * (barW + gap);
    const barH = Math.max(2, (val / maxVal) * chartH);
    const y = chartBottom - barH;
    const status = frame.highlights?.[String(idx)];
    const style = resolveStatusColor(status);
    const isActive = status === "active" || status === "focus";

    // Optional water overlay above bar (e.g. Trapping Rain Water)
    const wVal = water[idx] ?? 0;
    if (wVal > 0) {
      const wH = (wVal / maxVal) * chartH;
      roundRectPath(ctx, x, y - wH, barW, wH, 4);
      ctx.fillStyle = PALETTE.water;
      ctx.fill();
      ctx.strokeStyle = PALETTE.waterStroke;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    const topEdge = wVal > 0 ? y - (wVal / maxVal) * chartH : y;
    barTops.push(topEdge);

    ctx.save();
    if (isActive) {
      ctx.shadowColor = "rgba(251, 146, 60, 0.45)";
      ctx.shadowBlur = 10 + pulse * 8;
    }
    roundRectPath(ctx, x, y, barW, barH, 5);
    ctx.fillStyle = status ? style.fill : "#232a3b";
    ctx.fill();
    ctx.strokeStyle = status ? style.stroke : "#4c5a7a";
    ctx.lineWidth = isActive ? 2.4 : status ? 2 : 1.4;
    ctx.stroke();
    ctx.restore();

    // Numeric label on top
    const formatted = Number.isInteger(val) ? String(val) : val.toFixed(2);
    ctx.fillStyle = status === "muted" ? PALETTE.textMuted : PALETTE.textPrimary;
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(formatted, x + barW / 2, topEdge - 4);

    // Bottom label
    const lbl = frame.labels?.[idx] ?? String(idx);
    ctx.fillStyle = isActive ? PALETTE.active : PALETTE.textMuted;
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = "top";
    ctx.fillText(lbl, x + barW / 2, chartBottom + 6, barW + 8);
  });

  // Optional pointers above bars
  if (frame.pointers) {
    const byIdx = new Map<number, string[]>();
    for (const [ptr, pos] of Object.entries(frame.pointers)) {
      const idx = Number(pos);
      if (Number.isInteger(idx) && idx >= 0 && idx < count) {
        byIdx.set(idx, [...(byIdx.get(idx) ?? []), ptr]);
      }
    }
    for (const [idx, ptrs] of byIdx.entries()) {
      const cx = startX + idx * (barW + gap) + barW / 2;
      const topY = Math.max(16, (barTops[idx] ?? chartTop) - 24);
      drawPointerBadge(ctx, ptrs.join("/"), cx, topY, PALETTE.active);
    }
  }

  // Optional horizontal threshold line
  if (typeof frame.threshold === "number" && frame.threshold > 0 && frame.threshold <= maxVal) {
    const ty = chartBottom - (frame.threshold / maxVal) * chartH;
    ctx.save();
    ctx.strokeStyle = PALETTE.active;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(startX - 8, ty);
    ctx.lineTo(startX + totalW + 8, ty);
    ctx.stroke();
    ctx.restore();
  }

  // Optional vertical cutoff line (e.g. Top-p nucleus boundary)
  if (typeof frame.cutoff_index === "number" && frame.cutoff_index >= 0 && frame.cutoff_index < count - 1) {
    const cx = startX + (frame.cutoff_index + 1) * barW + frame.cutoff_index * gap + gap / 2;
    ctx.save();
    ctx.strokeStyle = PALETTE.active;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, chartTop - 6);
    ctx.lineTo(cx, chartBottom + 4);
    ctx.stroke();
    ctx.fillStyle = PALETTE.active;
    ctx.font = '700 10.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.fillText("cutoff", cx, chartTop - 12);
    ctx.restore();
  }

  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawMatrixFrame(ctx: CanvasRenderingContext2D, spec: VizSpec, frame: VizFrame, width: number, height: number) {
  const grid = frame.grid ?? [];
  if (grid.length === 0) return;

  const rows = grid.length;
  const cols = Math.max(...grid.map((r) => r.length));
  const activeCells = new Set(
    (Array.isArray(frame.active) ? (frame.active as number[][]) : []).map(([r, c]) => `${r},${c}`),
  );
  const visitedCells = new Set(
    (Array.isArray(frame.visited) ? (frame.visited as number[][]) : []).map(([r, c]) => `${r},${c}`),
  );
  const maskedCells = new Set((frame.masked ?? []).map(([r, c]) => `${r},${c}`));

  const labelPadLeft = spec.row_labels?.length ? 42 : 0;
  const labelPadTop = spec.col_labels?.length ? 22 : 0;
  const availW = width - 48 - labelPadLeft;
  const availH = height - (frame.state ? 64 : 34) - labelPadTop;
  const gap = 4;
  const cellSize = Math.min(44, Math.max(24, Math.floor(Math.min((availW - gap * (cols - 1)) / cols, (availH - gap * (rows - 1)) / rows))));
  const totalW = cols * cellSize + (cols - 1) * gap;
  const totalH = rows * cellSize + (rows - 1) * gap;
  const startX = (width - totalW + labelPadLeft) / 2;
  const startY = Math.max(18 + labelPadTop, (height - (frame.state ? 42 : 12) - totalH) / 2);

  // Column labels
  if (spec.col_labels) {
    ctx.fillStyle = PALETTE.textMuted;
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    spec.col_labels.slice(0, cols).forEach((lbl, c) => {
      ctx.fillText(lbl, startX + c * (cellSize + gap) + cellSize / 2, startY - 6);
    });
  }

  for (let r = 0; r < rows; r++) {
    if (spec.row_labels?.[r]) {
      ctx.fillStyle = PALETTE.textMuted;
      ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(spec.row_labels[r], startX - 8, startY + r * (cellSize + gap) + cellSize / 2);
    }
    for (let c = 0; c < grid[r].length; c++) {
      const x = startX + c * (cellSize + gap);
      const y = startY + r * (cellSize + gap);
      const key = `${r},${c}`;
      const isActive = activeCells.has(key);
      const isMasked = maskedCells.has(key);
      const isVisited = visitedCells.has(key);
      const inBand = frame.active_row === r || frame.active_col === c;
      const status = isActive ? "active" : isMasked ? "muted" : isVisited ? "visited" : inBand ? "queued" : undefined;
      const style = resolveStatusColor(status);

      roundRectPath(ctx, x, y, cellSize, cellSize, 6);
      ctx.fillStyle = style.fill;
      ctx.fill();
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = isActive ? 2.2 : 1.2;
      ctx.stroke();

      ctx.fillStyle = isMasked ? "#525a6e" : style.text;
      ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(grid[r][c]), x + cellSize / 2, y + cellSize / 2 + 0.5, cellSize - 6);
    }
  }

  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawGraphFrame(ctx: CanvasRenderingContext2D, spec: VizSpec, frame: VizFrame, width: number, height: number, pulse: number) {
  const nodes = (spec.nodes ?? []) as GraphNodeSpec[];
  if (nodes.length === 0) return;

  const padX = 56;
  const padTop = 34;
  const padBottom = frame.state ? 54 : 30;
  const usableW = Math.max(120, width - padX * 2);
  const usableH = Math.max(100, height - padTop - padBottom);

  const coords = new Map<string, { x: number; y: number }>();
  nodes.forEach((node, idx) => {
    if (typeof node.x === "number" && typeof node.y === "number") {
      coords.set(node.id, { x: padX + node.x * usableW, y: padTop + node.y * usableH });
    } else {
      const angle = (Math.PI * 2 * idx) / nodes.length - Math.PI / 2;
      coords.set(node.id, {
        x: width / 2 + Math.cos(angle) * (usableW * 0.36),
        y: padTop + usableH / 2 + Math.sin(angle) * (usableH * 0.42),
      });
    }
  });

  const activeEdges = new Set(
    [...(frame.active_edges ?? []), ...(frame.highlight_edges ?? [])].map(([a, b]) => `${a}->${b}`),
  );
  const radius = 20;

  for (const edge of spec.edges ?? []) {
    const [a, b, weight] = edge;
    const p1 = coords.get(a);
    const p2 = coords.get(b);
    if (!p1 || !p2) continue;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy) || 1;
    const sx = p1.x + (dx / dist) * radius;
    const sy = p1.y + (dy / dist) * radius;
    const ex = p2.x - (dx / dist) * (radius + 3);
    const ey = p2.y - (dy / dist) * (radius + 3);
    const isHi = activeEdges.has(`${a}->${b}`);
    drawArrow(ctx, sx, sy, ex, ey, isHi ? PALETTE.active : "#475569", isHi ? 2.4 : 1.6);
    if (weight) {
      ctx.fillStyle = isHi ? PALETTE.active : PALETTE.textMuted;
      ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.fillText(weight, (sx + ex) / 2, (sy + ey) / 2 - 8);
    }
  }

  const activeSet = new Set((Array.isArray(frame.active) ? frame.active : []).map(String));
  const queuedSet = new Set((frame.queued ?? []).map(String));
  const visitedSet = new Set((Array.isArray(frame.visited) ? frame.visited : []).map(String));
  const foundSet = new Set((frame.found ?? []).map(String));

  for (const node of nodes) {
    const pos = coords.get(node.id)!;
    const status = foundSet.has(node.id)
      ? "found"
      : activeSet.has(node.id)
        ? "active"
        : queuedSet.has(node.id)
          ? "queued"
          : visitedSet.has(node.id)
            ? "visited"
            : undefined;
    const style = resolveStatusColor(status);

    ctx.save();
    if (status === "active") {
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, radius + 4 + pulse * 3, 0, Math.PI * 2);
      ctx.strokeStyle = style.glow ?? PALETTE.active;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = status ? 2.4 : 1.6;
    ctx.stroke();

    ctx.fillStyle = style.text;
    ctx.font = '700 12.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.label, pos.x, pos.y + 0.5, radius * 1.7);
    ctx.restore();
  }

  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawStepsFrame(ctx: CanvasRenderingContext2D, frame: VizFrame, width: number, height: number, pulse: number) {
  const stages = frame.stages ?? [];
  if (stages.length === 0) return;

  const count = stages.length;
  const gap = 22;
  const cardW = Math.min(168, Math.max(96, (width - 40 - gap * (count - 1)) / count));
  const cardH = 92;
  const totalW = count * cardW + (count - 1) * gap;
  const startX = (width - totalW) / 2;
  const cardY = (height - (frame.state ? 42 : 12) - cardH) / 2;

  stages.forEach((stage, idx) => {
    const x = startX + idx * (cardW + gap);
    const style = resolveStatusColor(stage.status);

    if (idx + 1 < count) {
      const nextActive = stages[idx + 1]?.status === "active" || stage.status === "done";
      drawArrow(
        ctx,
        x + cardW + 2,
        cardY + cardH / 2,
        x + cardW + gap - 4,
        cardY + cardH / 2,
        nextActive ? PALETTE.active : "#475569",
        nextActive ? 2.2 : 1.6,
      );
    }

    ctx.save();
    if (stage.status === "active") {
      roundRectPath(ctx, x - 3 - pulse * 2, cardY - 3 - pulse * 2, cardW + 6 + pulse * 4, cardH + 6 + pulse * 4, 14);
      ctx.strokeStyle = style.glow ?? PALETTE.active;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    roundRectPath(ctx, x, cardY, cardW, cardH, 11);
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = stage.status ? 2.2 : 1.5;
    ctx.stroke();

    ctx.fillStyle = PALETTE.textMuted;
    ctx.font = '600 11px "Inter", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(stage.label, x + cardW / 2, cardY + 22, cardW - 14);

    if (stage.value) {
      ctx.fillStyle = style.text;
      ctx.font = '700 13.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(stage.value, x + cardW / 2, cardY + 50, cardW - 14);
    }
    if (stage.sub) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = '500 10.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(stage.sub, x + cardW / 2, cardY + 73, cardW - 14);
    }
    ctx.restore();
  });

  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawCustomElementsFrame(ctx: CanvasRenderingContext2D, elements: CanvasElementSpec[], frame: VizFrame, width: number, height: number) {
  const usableW = width - 48;
  const usableH = height - (frame.state ? 64 : 36);
  const toX = (v: number | undefined, fallback = 0.5) => {
    const n = typeof v === "number" ? v : fallback;
    return n <= 1.05 ? 24 + n * usableW : n;
  };
  const toY = (v: number | undefined, fallback = 0.5) => {
    const n = typeof v === "number" ? v : fallback;
    return n <= 1.05 ? 18 + n * usableH : n;
  };

  for (const el of elements) {
    const style = resolveStatusColor(el.status);
    const stroke = el.color || style.stroke;
    ctx.save();
    if (el.kind === "line" || el.kind === "arrow") {
      const x1 = toX(el.x1, 0.2);
      const y1 = toY(el.y1, 0.5);
      const x2 = toX(el.x2, 0.8);
      const y2 = toY(el.y2, 0.5);
      if (el.kind === "arrow") {
        drawArrow(ctx, x1, y1, x2, y2, stroke, 2);
      } else {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    } else if (el.kind === "circle") {
      const cx = toX(el.x);
      const cy = toY(el.y);
      const r = typeof el.r === "number" ? (el.r <= 1 ? el.r * Math.min(usableW, usableH) : el.r) : 22;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();
      ctx.fillStyle = style.fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (el.label || el.text) {
        ctx.fillStyle = style.text;
        ctx.font = '700 12.5px "JetBrains Mono", ui-monospace, monospace';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(el.label ?? el.text), cx, cy + 0.5, r * 1.7);
      }
    } else if (el.kind === "rect" || el.kind === "bar") {
      const x = toX(el.x, 0.2);
      const y = toY(el.y, 0.3);
      const w = typeof el.w === "number" ? (el.w <= 1.05 ? el.w * usableW : el.w) : 96;
      const h = typeof el.h === "number" ? (el.h <= 1.05 ? el.h * usableH : el.h) : 44;
      roundRectPath(ctx, x, y, w, h, 8);
      ctx.fillStyle = style.fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      if (el.label || el.text) {
        ctx.fillStyle = style.text;
        ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(el.label ?? el.text), x + w / 2, y + h / 2 + 0.5, w - 10);
      }
    } else if (el.kind === "text") {
      const x = toX(el.x);
      const y = toY(el.y);
      ctx.fillStyle = el.color || PALETTE.textPrimary;
      ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(el.text ?? el.label ?? ""), x, y);
    }
    ctx.restore();
  }
  drawStatePills(ctx, frame.state, width, height - 34);
}

function drawUniversalFrame(ctx: CanvasRenderingContext2D, frame: VizFrame, width: number, height: number, pulse: number) {
  // 1. Freeform Canvas primitives (elements / shapes)
  const elements = Array.isArray(frame.elements) ? frame.elements : Array.isArray(frame.shapes) ? frame.shapes : null;
  if (elements && elements.length > 0) {
    drawCustomElementsFrame(ctx, elements, frame, width, height);
    return;
  }

  // 2. Collect any structured key-value cards from arbitrary frame fields (e.g. values: [{params:1, tokens:20, ok:true}])
  const cards: StageSpec[] = [];
  const ignoredKeys = new Set(["caption", "state", "active", "visited", "queued", "found", "muted", "highlights", "pointers"]);

  const pushObjectEntries = (obj: Record<string, unknown>, prefix = "") => {
    const okFlag = typeof obj.ok === "boolean" ? obj.ok : typeof obj.pass === "boolean" ? obj.pass : typeof obj.valid === "boolean" ? obj.valid : undefined;
    for (const [key, rawVal] of Object.entries(obj)) {
      if (ignoredKeys.has(key) || rawVal === undefined || rawVal === null) continue;
      if (typeof rawVal === "object" && !Array.isArray(rawVal)) {
        pushObjectEntries(rawVal as Record<string, unknown>, `${prefix}${key}.`);
        continue;
      }
      const valStr = Array.isArray(rawVal) ? `[${rawVal.map(String).join(", ")}]` : String(rawVal);
      let status: string | undefined;
      if (typeof rawVal === "boolean") {
        status = rawVal ? "done" : "danger";
      } else if (key === "count" || key === "result" || key === "output" || key === "ans") {
        status = okFlag === false ? "danger" : "found";
      } else if (okFlag !== undefined && (key === "tokens" || key === "need" || key === "value" || key === "score")) {
        status = okFlag ? "active" : "danger";
      } else {
        status = "queued";
      }
      cards.push({
        label: `${prefix}${key}`,
        value: typeof rawVal === "boolean" ? (rawVal ? "✓ True" : "✗ False") : valStr,
        status,
      });
    }
  };

  for (const [key, rawVal] of Object.entries(frame)) {
    if (ignoredKeys.has(key) || rawVal === undefined || rawVal === null) continue;
    if (Array.isArray(rawVal) && rawVal.length > 0 && typeof rawVal[0] === "object" && rawVal[0] !== null) {
      for (const item of rawVal.slice(0, 6)) {
        if (item && typeof item === "object") {
          pushObjectEntries(item as Record<string, unknown>);
        }
      }
    } else if (typeof rawVal === "object" && !Array.isArray(rawVal)) {
      pushObjectEntries(rawVal as Record<string, unknown>);
    } else {
      cards.push({
        label: key,
        value: Array.isArray(rawVal) ? `[${rawVal.map(String).join(", ")}]` : String(rawVal),
        status: "active",
      });
    }
  }

  if (cards.length > 0) {
    drawStepsFrame(ctx, { ...frame, stages: cards.slice(0, 6) }, width, height, pulse);
    return;
  }

  // 3. Fallback: render state pills + centered visual callout from caption so canvas is NEVER blank
  const centerBoxW = Math.min(width - 64, 520);
  const centerBoxH = 88;
  const x = (width - centerBoxW) / 2;
  const y = (height - (frame.state ? 42 : 0) - centerBoxH) / 2;
  ctx.save();
  roundRectPath(ctx, x, y, centerBoxW, centerBoxH, 12);
  ctx.fillStyle = PALETTE.activeBg;
  ctx.fill();
  ctx.strokeStyle = PALETTE.active;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = PALETTE.textPrimary;
  ctx.font = '600 13.5px "Inter", system-ui, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(frame.caption, width / 2, y + centerBoxH / 2, centerBoxW - 28);
  ctx.restore();
  drawStatePills(ctx, frame.state, width, height - 34);
}

const STRUCTURAL_FRAME_KEYS = new Set([
  "caption", "description", "note", "state", "active", "queued", "visited", "found", "muted",
  "highlight_edges", "active_edges", "pointers", "nodes", "cycle_to", "items", "window",
  "highlights", "aux", "aux_label", "values", "labels", "water", "threshold", "cutoff_index",
  "grid", "masked", "active_row", "active_col", "stages", "elements", "shapes",
]);

function extractEffectiveState(frame: VizFrame): Record<string, string | number | boolean> | undefined {
  const merged: Record<string, string | number | boolean> = { ...(frame.state ?? {}) };
  for (const [key, rawValue] of Object.entries(frame)) {
    if (STRUCTURAL_FRAME_KEYS.has(key) || key in merged) continue;
    if (typeof rawValue === "string" || typeof rawValue === "number" || typeof rawValue === "boolean") {
      merged[key] = rawValue;
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function hasExplicitFocus(frame: VizFrame): boolean {
  if (frame.highlights && Object.keys(frame.highlights).length > 0) return true;
  if (frame.pointers && Object.keys(frame.pointers).length > 0) return true;
  if (Array.isArray(frame.active) && frame.active.length > 0) return true;
  if (Array.isArray(frame.queued) && frame.queued.length > 0) return true;
  if (Array.isArray(frame.visited) && frame.visited.length > 0) return true;
  if (Array.isArray(frame.found) && frame.found.length > 0) return true;
  if (Array.isArray(frame.masked) && frame.masked.length > 0) return true;
  if (frame.window || typeof frame.cutoff_index === "number" || typeof frame.threshold === "number") return true;
  if (Array.isArray(frame.elements) && frame.elements.length > 0) return true;
  if (Array.isArray(frame.shapes) && frame.shapes.length > 0) return true;
  if (Array.isArray(frame.stages) && frame.stages.some((stage) => Boolean(stage.status))) return true;
  return false;
}

function inferNumericIndexField(frame: VizFrame, length: number): number | null {
  for (const key of ["index", "idx", "cur", "pos", "i"]) {
    const candidate = frame[key];
    if (typeof candidate === "number" && Number.isInteger(candidate) && candidate >= 0 && candidate < length) {
      return candidate;
    }
  }
  return null;
}

function enrichFrameWithVisualFocus(spec: VizSpec, frameIndex: number): VizFrame {
  const frame = spec.frames[frameIndex];
  const prevFrame = frameIndex > 0 ? spec.frames[frameIndex - 1] : null;
  const effectiveState = extractEffectiveState(frame);
  const enriched: VizFrame = effectiveState ? { ...frame, state: effectiveState } : { ...frame };

  if (hasExplicitFocus(enriched)) return enriched;

  // 1. Auto-diff bars (`values`) or infer active step focus when bars lack explicit highlights.
  if (Array.isArray(enriched.values) && enriched.values.length > 0 && enriched.values.every((v) => typeof v === "number")) {
    const highlights: Record<string, string> = {};
    const changedIndices: number[] = [];
    if (prevFrame && Array.isArray(prevFrame.values)) {
      enriched.values.forEach((val, idx) => {
        if (prevFrame.values?.[idx] !== val) changedIndices.push(idx);
      });
    }
    if (changedIndices.length > 0) {
      changedIndices.forEach((idx) => {
        highlights[String(idx)] = "active";
      });
      enriched.highlights = highlights;
      enriched.pointers = { cur: changedIndices[changedIndices.length - 1] };
      return enriched;
    }
    const focusIdx = inferNumericIndexField(enriched, enriched.values.length)
      ?? (frameIndex < enriched.values.length ? frameIndex : enriched.values.length - 1);
    for (let idx = 0; idx < focusIdx; idx += 1) {
      highlights[String(idx)] = "done";
    }
    highlights[String(focusIdx)] = "active";
    enriched.highlights = highlights;
    enriched.pointers = { cur: focusIdx };
    return enriched;
  }

  // 2. Auto-diff array items (`items`) or infer active pointer.
  if (Array.isArray(enriched.items) && enriched.items.length > 0) {
    const highlights: Record<string, string> = {};
    const changedIndices: number[] = [];
    if (prevFrame && Array.isArray(prevFrame.items)) {
      enriched.items.forEach((val, idx) => {
        if (String(prevFrame.items?.[idx]) !== String(val)) changedIndices.push(idx);
      });
    }
    if (changedIndices.length > 0) {
      changedIndices.forEach((idx) => {
        highlights[String(idx)] = "active";
      });
      enriched.highlights = highlights;
      enriched.pointers = { cur: changedIndices[changedIndices.length - 1] };
      return enriched;
    }
    const focusIdx = inferNumericIndexField(enriched, enriched.items.length)
      ?? (frameIndex < enriched.items.length ? frameIndex : enriched.items.length - 1);
    for (let idx = 0; idx < focusIdx; idx += 1) {
      highlights[String(idx)] = "done";
    }
    highlights[String(focusIdx)] = "active";
    enriched.highlights = highlights;
    enriched.pointers = { cur: focusIdx };
    return enriched;
  }

  // 3. Auto-diff matrix cells (`grid`).
  if (Array.isArray(enriched.grid) && enriched.grid.length > 0 && prevFrame && Array.isArray(prevFrame.grid)) {
    const activeCells: number[][] = [];
    enriched.grid.forEach((row, r) => {
      row.forEach((cell, c) => {
        if (String(prevFrame.grid?.[r]?.[c]) !== String(cell)) {
          activeCells.push([r, c]);
        }
      });
    });
    if (activeCells.length > 0) {
      enriched.active = activeCells;
    }
  }

  return enriched;
}

function renderAdaptiveFrame(ctx: CanvasRenderingContext2D, spec: VizSpec, frame: VizFrame, width: number, height: number, pulse: number) {
  const vizType = (spec.type || "canvas").toLowerCase();
  const hasTreeData = (Array.isArray(spec.nodes) && spec.nodes.length > 0) || (Array.isArray(spec.values) && spec.values.length > 0);
  const hasLinkedListData = Array.isArray(frame.nodes) && frame.nodes.length > 0;
  const hasArrayData = Array.isArray(frame.items) && frame.items.length > 0;
  const hasNumericBarsData = Array.isArray(frame.values) && frame.values.length > 0 && frame.values.every((v) => typeof v === "number");
  const hasMatrixData = Array.isArray(frame.grid) && frame.grid.length > 0;
  const hasGraphData = Array.isArray(spec.nodes) && spec.nodes.length > 0 && Array.isArray(spec.edges);
  const hasStepsData = Array.isArray(frame.stages) && frame.stages.length > 0;
  const hasCustomElements = (Array.isArray(frame.elements) && frame.elements.length > 0) || (Array.isArray(frame.shapes) && frame.shapes.length > 0);

  if (hasCustomElements) {
    drawCustomElementsFrame(ctx, (frame.elements ?? frame.shapes)!, frame, width, height);
    return;
  }
  if (vizType === "tree" && hasTreeData) {
    drawTreeFrame(ctx, spec, frame, width, height, pulse);
    return;
  }
  if (vizType === "linked_list" && hasLinkedListData) {
    drawLinkedListFrame(ctx, frame, width, height, pulse);
    return;
  }
  if (vizType === "array" && hasArrayData) {
    drawArrayFrame(ctx, frame, width, height, pulse);
    return;
  }
  if (vizType === "bars" && hasNumericBarsData) {
    drawBarsFrame(ctx, frame, width, height, pulse);
    return;
  }
  if (vizType === "matrix" && hasMatrixData) {
    drawMatrixFrame(ctx, spec, frame, width, height);
    return;
  }
  if (vizType === "graph" && hasGraphData) {
    drawGraphFrame(ctx, spec, frame, width, height, pulse);
    return;
  }
  if (vizType === "steps" && hasStepsData) {
    drawStepsFrame(ctx, frame, width, height, pulse);
    return;
  }
  // Auto-detect from actual frame data shape even when `type` is custom or field names differ!
  if (hasMatrixData) { drawMatrixFrame(ctx, spec, frame, width, height); return; }
  if (hasNumericBarsData) { drawBarsFrame(ctx, frame, width, height, pulse); return; }
  if (hasArrayData) { drawArrayFrame(ctx, frame, width, height, pulse); return; }
  if (hasLinkedListData) { drawLinkedListFrame(ctx, frame, width, height, pulse); return; }
  if (hasGraphData) { drawGraphFrame(ctx, spec, frame, width, height, pulse); return; }
  if (hasTreeData) { drawTreeFrame(ctx, spec, frame, width, height, pulse); return; }
  if (hasStepsData) { drawStepsFrame(ctx, frame, width, height, pulse); return; }
  drawUniversalFrame(ctx, frame, width, height, pulse);
}

export function CanvasVisualizer({ source }: { source: string }) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const spec = useMemo(() => parseVizSpec(source), [source]);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [fast, setFast] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; baseX: number; baseY: number }>({
    active: false, startX: 0, startY: 0, baseX: 0, baseY: 0,
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const totalFrames = spec?.frames.length ?? 0;
  const safeIndex = totalFrames > 0 ? frameIndex % totalFrames : 0;
  const canvasHeight = expanded ? EXPANDED_CANVAS_HEIGHT : CANVAS_HEIGHT;

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  useEffect(() => {
    if (!playing || totalFrames <= 1) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const intervalMs = fast ? BASE_STEP_MS * 0.65 : BASE_STEP_MS;
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % totalFrames);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, fast, totalFrames]);

  useEffect(() => {
    if (!spec) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let rafId = 0;
    const startTime = performance.now();
    const frame = enrichFrameWithVisualFocus(spec, safeIndex);

    const render = (now: number) => {
      const width = Math.max(320, Math.floor(container.clientWidth));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(canvasHeight * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(canvasHeight * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${canvasHeight}px`;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      const pulse = playing ? (Math.sin((now - startTime) / 360) + 1) / 2 : 0.35;
      drawBackdrop(ctx, width, canvasHeight);

      ctx.save();
      ctx.translate(width / 2 + pan.x, canvasHeight / 2 + pan.y);
      ctx.scale(zoom, zoom);
      ctx.translate(-width / 2, -canvasHeight / 2);

      renderAdaptiveFrame(ctx, spec, frame, width, canvasHeight, pulse);
      ctx.restore();
      ctx.restore();

      if (playing) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    rafId = window.requestAnimationFrame(render);
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(render);
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(rafId);
    };
  }, [spec, safeIndex, playing, zoom, pan, canvasHeight]);

  if (!spec) return <pre><code>{source}</code></pre>;

  const activeFrame = spec.frames[safeIndex];
  const typeKey = (spec.type || "canvas").toLowerCase();
  const typeBadge = TYPE_LABELS[typeKey]?.[zh ? "zh" : "en"] ?? (spec.type || (zh ? "交互画布" : "Canvas"));
  const zoomPct = Math.round(zoom * 100);

  const adjustZoom = (delta: number) => {
    setZoom((prev) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round((prev + delta) * 10) / 10)));
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const card = (
    <figure className={`canvas-viz-card ${expanded ? "canvas-viz-expanded" : ""}`}>
      <div className="canvas-viz-toolbar">
        <div className="canvas-viz-heading">
          <span className="canvas-viz-badge">{typeBadge}</span>
          <span className="canvas-viz-title">{spec.title || (zh ? "交互机制演示" : "Interactive Visualization")}</span>
        </div>
        <div className="canvas-viz-controls">
          <button
            type="button"
            className="canvas-viz-btn"
            aria-label={zh ? "缩小画布" : "Zoom out"}
            disabled={zoom <= MIN_ZOOM}
            onClick={() => adjustZoom(-ZOOM_STEP)}
          >
            <ZoomOut size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="canvas-viz-btn canvas-viz-zoom-label"
            title={zh ? "重置缩放与位置" : "Reset zoom and pan"}
            onClick={resetView}
          >
            {zoomPct}%
          </button>
          <button
            type="button"
            className="canvas-viz-btn"
            aria-label={zh ? "放大画布" : "Zoom in"}
            disabled={zoom >= MAX_ZOOM}
            onClick={() => adjustZoom(ZOOM_STEP)}
          >
            <ZoomIn size={13} aria-hidden="true" />
          </button>
          <span className="canvas-viz-divider" aria-hidden="true" />
          <button
            type="button"
            className="canvas-viz-btn"
            aria-label={zh ? "上一步" : "Previous step"}
            onClick={() => {
              setPlaying(false);
              setFrameIndex((prev) => (prev - 1 + totalFrames) % totalFrames);
            }}
          >
            <ChevronLeft size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="canvas-viz-btn canvas-viz-btn-primary"
            aria-pressed={playing}
            onClick={() => setPlaying((val) => !val)}
          >
            {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            <span>{playing ? (zh ? "暂停" : "Pause") : (zh ? "播放" : "Play")}</span>
          </button>
          <button
            type="button"
            className="canvas-viz-btn"
            aria-label={zh ? "下一步" : "Next step"}
            onClick={() => {
              setPlaying(false);
              setFrameIndex((prev) => (prev + 1) % totalFrames);
            }}
          >
            <ChevronRight size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="canvas-viz-btn"
            aria-label={zh ? "重播" : "Restart"}
            onClick={() => {
              setFrameIndex(0);
              setPlaying(true);
            }}
          >
            <RotateCcw size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="canvas-viz-btn"
            onClick={() => setFast((val) => !val)}
          >
            {fast ? "1.5×" : "1×"}
          </button>
          <button
            type="button"
            className="canvas-viz-btn"
            aria-label={expanded ? (zh ? "退出放大" : "Exit fullscreen") : (zh ? "全屏放大" : "Expand view")}
            onClick={() => {
              setExpanded((val) => !val);
              setPan({ x: 0, y: 0 });
            }}
          >
            {expanded ? <Minimize2 size={13} aria-hidden="true" /> : <Maximize2 size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className={`canvas-viz-stage ${zoom > 1 ? "canvas-viz-pannable" : ""}`}
        onPointerDown={(event) => {
          dragRef.current = { active: true, startX: event.clientX, startY: event.clientY, baseX: pan.x, baseY: pan.y };
        }}
        onPointerMove={(event) => {
          if (!dragRef.current.active) return;
          setPan({
            x: dragRef.current.baseX + (event.clientX - dragRef.current.startX),
            y: dragRef.current.baseY + (event.clientY - dragRef.current.startY),
          });
        }}
        onPointerUp={() => { dragRef.current.active = false; }}
        onPointerLeave={() => { dragRef.current.active = false; }}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={spec.title || (zh ? "算法数据结构分步动画" : "Step-by-step algorithm visualization")}
        />
      </div>

      <div className="canvas-viz-footer">
        <div className="canvas-viz-caption">
          <span className="canvas-viz-step-pill">{safeIndex + 1} / {totalFrames}</span>
          <span>{activeFrame.caption}</span>
        </div>
        <div className="canvas-viz-dots" role="tablist" aria-label={zh ? "选择步骤" : "Select step"}>
          {spec.frames.map((item, idx) => (
            <button
              key={`${idx}-${item.caption.slice(0, 12)}`}
              type="button"
              role="tab"
              aria-selected={idx === safeIndex}
              aria-label={zh ? `第 ${idx + 1} 步` : `Step ${idx + 1}`}
              className={`canvas-viz-dot ${idx === safeIndex ? "active" : ""}`}
              onClick={() => {
                setPlaying(false);
                setFrameIndex(idx);
              }}
            />
          ))}
        </div>
      </div>
    </figure>
  );

  if (expanded) {
    return (
      <div
        className="canvas-viz-modal-backdrop"
        role="dialog"
        aria-modal="true"
        onClick={(event) => {
          if (event.target === event.currentTarget) setExpanded(false);
        }}
      >
        <div className="canvas-viz-modal-sheet">{card}</div>
      </div>
    );
  }
  return card;
}
