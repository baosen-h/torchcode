"use client";

import "@/app/neural-atlas.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Compass,
  Crosshair,
  Flame,
  Maximize2,
  Minus,
  Palette,
  Play,
  Plus,
  Search,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { problemTitle, type Category, type Task } from "@/lib/api";
import { groupCategoriesByLayer } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import { DifficultyBadge } from "./ui";

type AtlasCluster = {
  id: string;
  label: string;
  index: number;
  cx: number;
  cy: number;
  radius: number;
  total: number;
  solved: number;
  attempted: number;
};

type AtlasNode = {
  id: string;
  task: Task;
  clusterId: string;
  clusterLabel: string;
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  status: "solved" | "attempted" | "todo";
};

type AtlasEdge = {
  from: number;
  to: number;
  sameCluster: boolean;
  active: boolean;
};

type PulsePhoton = {
  edgeIdx: number;
  t: number;
  speed: number;
  color: "ember" | "mint";
};

function buildAtlasTopology(
  tasks: Task[],
  categories: Category[],
  categoryLabel: (cat: Category) => string,
  zh: boolean,
): { clusters: AtlasCluster[]; nodes: AtlasNode[]; edges: AtlasEdge[] } {
  const grouped = groupCategoriesByLayer(categories);
  const catById = new Map(categories.map((c) => [c.id, c]));

  // Map each task to a primary top-level domain cluster
  const domainOrder = grouped.domains.map((d) => d.category);
  const domainRank = new Map(domainOrder.map((c, idx) => [c.id, idx]));

  const buckets = new Map<string, { id: string; label: string; tasks: Task[] }>();
  for (const dom of domainOrder) {
    buckets.set(dom.id, { id: dom.id, label: categoryLabel(dom), tasks: [] });
  }
  const fallbackId = "__other__";
  buckets.set(fallbackId, {
    id: fallbackId,
    label: zh ? "核心探索区" : "Core Frontier",
    tasks: [],
  });

  for (const task of tasks) {
    let chosenId = fallbackId;
    let bestRank = 9999;
    for (const cid of task.category_ids) {
      let cur = catById.get(cid);
      while (cur && cur.parent_id && catById.has(cur.parent_id)) {
        cur = catById.get(cur.parent_id);
      }
      if (cur && domainRank.has(cur.id)) {
        const r = domainRank.get(cur.id) ?? 9999;
        if (r < bestRank) {
          bestRank = r;
          chosenId = cur.id;
        }
      }
    }
    buckets.get(chosenId)?.tasks.push(task);
  }

  const nonEmpty = Array.from(buckets.values())
    .filter((b) => b.tasks.length > 0)
    .sort((a, b) => b.tasks.length - a.tasks.length);

  const clusters: AtlasCluster[] = [];
  const nodes: AtlasNode[] = [];
  const edges: AtlasEdge[] = [];

  const count = Math.max(1, nonEmpty.length);
  const orbitR = count <= 4 ? 270 : 340;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  nonEmpty.forEach((bucket, cIdx) => {
    // Center the largest flagship cluster slightly inward; arrange others in harmonic orbital ring
    const isCore = cIdx === 0 && count >= 5;
    const angle = isCore ? 0 : ((cIdx - (count >= 5 ? 1 : 0)) / Math.max(1, count >= 5 ? count - 1 : count)) * Math.PI * 2 - Math.PI / 2;
    const ringDist = isCore ? 0 : orbitR + (cIdx % 2 === 0 ? 34 : -22);
    const cx = Math.cos(angle) * ringDist;
    const cy = Math.sin(angle) * ringDist * 0.82;
    const clusterRadius = Math.max(66, Math.min(138, 42 + Math.sqrt(bucket.tasks.length) * 18));

    let solved = 0;
    let attempted = 0;
    const clusterStartIdx = nodes.length;

    // Sort solved inward, attempted on active ring, todo on outer frontier
    const orderedTasks = [...bucket.tasks].sort((a, b) => {
      const rank = (s: string) => (s === "solved" ? 0 : s === "attempted" ? 1 : 2);
      return rank(a.progress.status) - rank(b.progress.status);
    });

    orderedTasks.forEach((task, tIdx) => {
      const status =
        task.progress.status === "solved"
          ? "solved"
          : task.progress.status === "attempted"
            ? "attempted"
            : "todo";
      if (status === "solved") solved += 1;
      else if (status === "attempted") attempted += 1;

      const frac = orderedTasks.length === 1 ? 0 : (tIdx + 0.5) / orderedTasks.length;
      const dist = Math.sqrt(frac) * (clusterRadius - 14);
      const theta = tIdx * goldenAngle + cIdx * 0.9;
      const x = cx + Math.cos(theta) * dist;
      const y = cy + Math.sin(theta) * dist;

      nodes.push({
        id: task.id,
        task,
        clusterId: bucket.id,
        clusterLabel: bucket.label,
        baseX: x,
        baseY: y,
        x,
        y,
        vx: 0,
        vy: 0,
        r: status === "attempted" ? 7.2 : status === "solved" ? 6.2 : 4.9,
        status,
      });
    });

    // Build intra-cluster nearest-neighbor synaptic filaments (clean spanning + local mesh)
    const clusterLen = nodes.length - clusterStartIdx;
    for (let i = 0; i < clusterLen; i += 1) {
      const idxA = clusterStartIdx + i;
      const a = nodes[idxA];
      // Connect to 2 nearest previous nodes for organic neural mesh without hairball
      const dists: { idx: number; d: number }[] = [];
      for (let j = 0; j < i; j += 1) {
        const idxB = clusterStartIdx + j;
        const b = nodes[idxB];
        const d = Math.hypot(a.baseX - b.baseX, a.baseY - b.baseY);
        dists.push({ idx: idxB, d });
      }
      dists.sort((u, v) => u.d - v.d);
      for (const target of dists.slice(0, 2)) {
        edges.push({
          from: target.idx,
          to: idxA,
          sameCluster: true,
          active: nodes[target.idx].status === "solved" && a.status !== "todo",
        });
      }
    }

    clusters.push({
      id: bucket.id,
      label: bucket.label,
      index: cIdx,
      cx,
      cy,
      radius: clusterRadius,
      total: bucket.tasks.length,
      solved,
      attempted,
    });
  });

  // Inter-cluster bridges connecting adjacent constellations (architectural highway axons)
  for (let i = 0; i < clusters.length; i += 1) {
    const next = (i + 1) % clusters.length;
    if (next === i) continue;
    const nodesA = nodes
      .map((n, idx) => ({ n, idx }))
      .filter((entry) => entry.n.clusterId === clusters[i].id);
    const nodesB = nodes
      .map((n, idx) => ({ n, idx }))
      .filter((entry) => entry.n.clusterId === clusters[next].id);
    if (!nodesA.length || !nodesB.length) continue;
    // Find closest bridge pair between constellations
    let bestPair = { a: nodesA[0].idx, b: nodesB[0].idx, d: Infinity };
    for (const u of nodesA.slice(0, 12)) {
      for (const v of nodesB.slice(0, 12)) {
        const d = Math.hypot(u.n.baseX - v.n.baseX, u.n.baseY - v.n.baseY);
        if (d < bestPair.d) bestPair = { a: u.idx, b: v.idx, d };
      }
    }
    edges.push({
      from: bestPair.a,
      to: bestPair.b,
      sameCluster: false,
      active: nodes[bestPair.a].status === "solved" || nodes[bestPair.b].status === "solved",
    });
  }

  return { clusters, nodes, edges };
}

export function NeuralAtlas({
  tasks,
  categories,
  resumeTask,
  streakDays,
  onOpenLab,
}: {
  tasks: Task[];
  categories: Category[];
  resumeTask: Task | null;
  streakDays: number;
  onOpenLab: () => void;
}) {
  const { t, locale, categoryLabel } = useLanguage();
  const zh = locale === "zh-CN";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);

  const [selectedClusterId, setSelectedClusterId] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredInfo, setHoveredInfo] = useState<{
    node: AtlasNode;
    screenX: number;
    screenY: number;
  } | null>(null);
  const [pulseCount, setPulseCount] = useState(0);

  const topology = useMemo(
    () => buildAtlasTopology(tasks, categories, categoryLabel, zh),
    [tasks, categories, categoryLabel, zh],
  );

  // Mutable simulation refs (60fps zero-React-overhead loop)
  const simNodesRef = useRef<AtlasNode[]>([]);
  const edgesRef = useRef<AtlasEdge[]>([]);
  const clustersRef = useRef<AtlasCluster[]>([]);
  const photonsRef = useRef<PulsePhoton[]>([]);
  const cameraRef = useRef({
    x: 0,
    y: 0,
    zoom: 0.96,
    targetX: 0,
    targetY: 0,
    targetZoom: 0.96,
    vx: 0,
    vy: 0,
  });
  const hoverIdxRef = useRef<number>(-1);
  const selectedIdRef = useRef<string | null>(null);
  const clusterFilterRef = useRef<string>("all");
  const searchIdsRef = useRef<Set<string> | null>(null);
  const dragRef = useRef<
    | { kind: "pan"; lastX: number; lastY: number; moved: boolean }
    | { kind: "node"; idx: number; moved: boolean }
    | null
  >(null);

  useEffect(() => {
    simNodesRef.current = topology.nodes.map((n) => ({ ...n }));
    edgesRef.current = topology.edges;
    clustersRef.current = topology.clusters;
  }, [topology]);

  useEffect(() => {
    selectedIdRef.current = selectedNodeId;
  }, [selectedNodeId]);

  useEffect(() => {
    clusterFilterRef.current = selectedClusterId;
  }, [selectedClusterId]);

  const matchingIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const set = new Set<string>();
    for (const node of topology.nodes) {
      const hay = [
        node.task.title,
        node.task.title_zh,
        node.task.title_en,
        node.task.search_text,
        node.clusterLabel,
      ]
        .join(" ")
        .toLowerCase();
      if (hay.includes(q)) set.add(node.id);
    }
    return set;
  }, [searchQuery, topology.nodes]);

  useEffect(() => {
    searchIdsRef.current = matchingIds;
  }, [matchingIds]);

  const fireForwardPass = useCallback((silent = false) => {
    if (!silent) playSfx("tick");
    const edges = edgesRef.current;
    const nextPhotons: PulsePhoton[] = [];
    for (let i = 0; i < edges.length; i += 1) {
      if (edges[i].active || Math.random() < 0.14) {
        nextPhotons.push({
          edgeIdx: i,
          t: -Math.random() * 0.45,
          speed: 0.008 + Math.random() * 0.011,
          color: edges[i].sameCluster ? "ember" : "mint",
        });
      }
    }
    photonsRef.current = nextPhotons.slice(0, 140);
    setPulseCount((c) => c + 1);
  }, []);

  // Auto-fire opening forward-pass activation wave on first mount
  useEffect(() => {
    const timer = window.setTimeout(() => fireForwardPass(true), 450);
    return () => window.clearTimeout(timer);
  }, [fireForwardPass, topology.nodes.length]);

  const flyToCluster = useCallback((clusterId: string) => {
    playSfx("tick");
    setSelectedClusterId(clusterId);
    if (clusterId === "all") {
      cameraRef.current.targetX = 0;
      cameraRef.current.targetY = 0;
      cameraRef.current.targetZoom = 0.92;
      return;
    }
    const c = clustersRef.current.find((item) => item.id === clusterId);
    if (c) {
      cameraRef.current.targetX = c.cx;
      cameraRef.current.targetY = c.cy;
      cameraRef.current.targetZoom = 1.65;
    }
  }, []);

  const flyToNode = useCallback((nodeId: string) => {
    const node = simNodesRef.current.find((n) => n.id === nodeId);
    if (!node) return;
    playSfx("tick");
    setSelectedNodeId(nodeId);
    cameraRef.current.targetX = node.x;
    cameraRef.current.targetY = node.y;
    cameraRef.current.targetZoom = Math.max(1.55, cameraRef.current.targetZoom);
  }, []);

  // Main 60fps Canvas Render & Spring-Kinematics Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = host.clientWidth || 1200;
    let height = host.clientHeight || 680;
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      width = host.clientWidth || 1200;
      height = host.clientHeight || 680;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const screenToWorld = (sx: number, sy: number) => {
      const cam = cameraRef.current;
      return {
        wx: (sx - width / 2) / cam.zoom + cam.x,
        wy: (sy - height / 2) / cam.zoom + cam.y,
      };
    };

    const worldToScreen = (wx: number, wy: number) => {
      const cam = cameraRef.current;
      return {
        sx: (wx - cam.x) * cam.zoom + width / 2,
        sy: (wy - cam.y) * cam.zoom + height / 2,
      };
    };

    const findNodeAt = (sx: number, sy: number): number => {
      const { wx, wy } = screenToWorld(sx, sy);
      const nodes = simNodesRef.current;
      const hitPad = 12 / Math.max(0.5, cameraRef.current.zoom);
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < nodes.length; i += 1) {
        const d = Math.hypot(nodes[i].x - wx, nodes[i].y - wy);
        if (d <= nodes[i].r + hitPad && d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    };

    const onPointerDown = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      canvas.setPointerCapture(e.pointerId);
      const hit = findNodeAt(sx, sy);
      if (hit >= 0) {
        dragRef.current = { kind: "node", idx: hit, moved: false };
      } else {
        dragRef.current = { kind: "pan", lastX: sx, lastY: sy, moved: false };
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const drag = dragRef.current;
      if (drag) {
        if (drag.kind === "pan") {
          const dx = sx - drag.lastX;
          const dy = sy - drag.lastY;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;
          const cam = cameraRef.current;
          cam.x -= dx / cam.zoom;
          cam.y -= dy / cam.zoom;
          cam.targetX = cam.x;
          cam.targetY = cam.y;
          drag.lastX = sx;
          drag.lastY = sy;
        } else if (drag.kind === "node") {
          drag.moved = true;
          const { wx, wy } = screenToWorld(sx, sy);
          const node = simNodesRef.current[drag.idx];
          if (node) {
            node.x = wx;
            node.y = wy;
            node.vx = 0;
            node.vy = 0;
          }
        }
        return;
      }

      const hit = findNodeAt(sx, sy);
      hoverIdxRef.current = hit;
      canvas.style.cursor = hit >= 0 ? "pointer" : "grab";
      if (hit >= 0) {
        const node = simNodesRef.current[hit];
        const pos = worldToScreen(node.x, node.y);
        setHoveredInfo({ node, screenX: pos.sx, screenY: pos.sy });
      } else {
        setHoveredInfo((prev) => (prev ? null : prev));
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      if (!drag) return;
      if (drag.kind === "node" && !drag.moved) {
        const node = simNodesRef.current[drag.idx];
        if (node) {
          playSfx("tick");
          setSelectedNodeId(node.id);
        }
      } else if (drag.kind === "pan" && !drag.moved) {
        setSelectedNodeId(null);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const cam = cameraRef.current;
      const before = screenToWorld(sx, sy);
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(0.45, Math.min(2.6, cam.targetZoom * factor));
      cam.targetZoom = nextZoom;
      cam.zoom = nextZoom;
      const after = screenToWorld(sx, sy);
      cam.x += before.wx - after.wx;
      cam.y += before.wy - after.wy;
      cam.targetX = cam.x;
      cam.targetY = cam.y;
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    let rafId = 0;
    let tick = 0;

    const render = () => {
      tick += 1;
      const isLight = document.documentElement.getAttribute("data-theme") === "light";
      const rootStyle = getComputedStyle(document.documentElement);
      const accentWarm = rootStyle.getPropertyValue("--accent-warm").trim() || (isLight ? "#bd4315" : "#e06c38");
      const signalMint = rootStyle.getPropertyValue("--signal-mint").trim() || (isLight ? "#158049" : "#54cc95");
      const signalAmber = rootStyle.getPropertyValue("--signal-amber").trim() || "#f59e0b";

      // Smooth spring camera interpolation
      const cam = cameraRef.current;
      cam.x += (cam.targetX - cam.x) * 0.11;
      cam.y += (cam.targetY - cam.y) * 0.11;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.11;

      // Elastic return physics for dragged nodes
      const nodes = simNodesRef.current;
      const draggingIdx = dragRef.current?.kind === "node" ? dragRef.current.idx : -1;
      for (let i = 0; i < nodes.length; i += 1) {
        if (i === draggingIdx) continue;
        const n = nodes[i];
        const fx = (n.baseX - n.x) * 0.045;
        const fy = (n.baseY - n.y) * 0.045;
        n.vx = (n.vx + fx) * 0.82;
        n.vy = (n.vy + fy) * 0.82;
        n.x += n.vx;
        n.y += n.vy;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Transform into world camera space
      ctx.translate(width / 2, height / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      // 1. Astronomical Astrolabe Coordinate Rings (Swiss Horology / Blueprint)
      const ringColor = isLight ? "rgba(15, 23, 42, 0.075)" : "rgba(255, 255, 255, 0.055)";
      const tickColor = isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.12)";
      for (const rad of [150, 310, 470]) {
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 1 / cam.zoom;
        ctx.setLineDash(rad === 310 ? [4 / cam.zoom, 6 / cam.zoom] : []);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Compass azimuth ticks on outer ring
      ctx.strokeStyle = tickColor;
      ctx.lineWidth = 1 / cam.zoom;
      for (let deg = 0; deg < 360; deg += 15) {
        const a = (deg * Math.PI) / 180;
        const inner = deg % 45 === 0 ? 458 : 464;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * 474, Math.sin(a) * 474);
        ctx.stroke();
      }

      const hoverIdx = hoverIdxRef.current;
      const selId = selectedIdRef.current;
      const focusIdx = hoverIdx >= 0 ? hoverIdx : selId ? nodes.findIndex((n) => n.id === selId) : -1;
      const filterCluster = clusterFilterRef.current;
      const searchSet = searchIdsRef.current;

      // Determine neighbor set for cinema rack-focus
      const neighborSet = new Set<number>();
      if (focusIdx >= 0) {
        neighborSet.add(focusIdx);
        for (const e of edgesRef.current) {
          if (e.from === focusIdx) neighborSet.add(e.to);
          else if (e.to === focusIdx) neighborSet.add(e.from);
        }
      }

      // 2. Constellation Territory Halos & Labels
      for (const c of clustersRef.current) {
        const dimCluster = filterCluster !== "all" && filterCluster !== c.id;
        ctx.save();
        ctx.globalAlpha = dimCluster ? 0.18 : 1;

        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.radius, 0, Math.PI * 2);
        ctx.fillStyle = isLight ? "rgba(15, 23, 42, 0.025)" : "rgba(255, 255, 255, 0.022)";
        ctx.fill();
        ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.11)" : "rgba(255, 255, 255, 0.08)";
        ctx.lineWidth = 1 / cam.zoom;
        ctx.stroke();

        // Constellation title tag above cluster perimeter
        const labelY = c.cy - c.radius - 10;
        ctx.font = `600 ${Math.max(10, 11.5 / Math.sqrt(cam.zoom))}px Inter, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillStyle = isLight ? "rgba(15, 23, 42, 0.72)" : "rgba(235, 240, 248, 0.78)";
        const pct = c.total ? Math.round((c.solved / c.total) * 100) : 0;
        ctx.fillText(`${c.label} · ${c.solved}/${c.total} (${pct}%)`, c.cx, labelY);
        ctx.restore();
      }

      // 3. Synaptic Edges (Curved Axons)
      const edges = edgesRef.current;
      for (let i = 0; i < edges.length; i += 1) {
        const e = edges[i];
        const a = nodes[e.from];
        const b = nodes[e.to];
        if (!a || !b) continue;

        const isFocusedEdge = focusIdx >= 0 && (e.from === focusIdx || e.to === focusIdx);
        const dimByCluster =
          filterCluster !== "all" && a.clusterId !== filterCluster && b.clusterId !== filterCluster;
        const dimBySearch = searchSet && !searchSet.has(a.id) && !searchSet.has(b.id);
        const dimByFocus = focusIdx >= 0 && !isFocusedEdge;

        const mx = (a.x + b.x) / 2 + (a.y - b.y) * 0.08;
        const my = (a.y + b.y) / 2 + (b.x - a.x) * 0.08;

        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(mx, my, b.x, b.y);

        if (isFocusedEdge) {
          ctx.strokeStyle = accentWarm;
          ctx.globalAlpha = 0.85;
          ctx.lineWidth = 2.0 / cam.zoom;
        } else if (dimByCluster || dimBySearch || dimByFocus) {
          ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.05)";
          ctx.globalAlpha = 0.35;
          ctx.lineWidth = 0.8 / cam.zoom;
        } else if (e.active) {
          ctx.strokeStyle = e.sameCluster ? accentWarm : signalMint;
          ctx.globalAlpha = isLight ? 0.34 : 0.28;
          ctx.lineWidth = 1.25 / cam.zoom;
        } else {
          ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.1)";
          ctx.globalAlpha = 0.65;
          ctx.lineWidth = 0.9 / cam.zoom;
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // 4. Living Forward-Pass Signal Photons racing along solved edges
      if (!reducedMotion && photonsRef.current.length > 0) {
        const alive: PulsePhoton[] = [];
        for (const p of photonsRef.current) {
          p.t += p.speed;
          if (p.t >= 1) continue;
          alive.push(p);
          if (p.t < 0) continue;
          const e = edges[p.edgeIdx];
          if (!e) continue;
          const a = nodes[e.from];
          const b = nodes[e.to];
          if (!a || !b) continue;
          const mx = (a.x + b.x) / 2 + (a.y - b.y) * 0.08;
          const my = (a.y + b.y) / 2 + (b.x - a.x) * 0.08;
          const u = 1 - p.t;
          const px = u * u * a.x + 2 * u * p.t * mx + p.t * p.t * b.x;
          const py = u * u * a.y + 2 * u * p.t * my + p.t * p.t * b.y;
          ctx.beginPath();
          ctx.arc(px, py, 3.2 / Math.sqrt(cam.zoom), 0, Math.PI * 2);
          ctx.fillStyle = p.color === "mint" ? signalMint : accentWarm;
          ctx.shadowBlur = 12;
          ctx.shadowColor = p.color === "mint" ? signalMint : accentWarm;
          ctx.fill();
        }
        ctx.shadowBlur = 0;
        photonsRef.current = alive;
      }

      // 5. Render Neural Nodes (Solved Plasma / Attempted Radar / Frontier Crystal)
      const pulsePhase = Math.sin(tick * 0.065) * 0.5 + 0.5;
      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i];
        const isFocus = i === focusIdx;
        const isNeighbor = neighborSet.has(i);
        const isSearchHit = searchSet ? searchSet.has(n.id) : false;
        const dimmed =
          (filterCluster !== "all" && n.clusterId !== filterCluster) ||
          (searchSet !== null && !isSearchHit) ||
          (focusIdx >= 0 && !isNeighbor);

        ctx.save();
        ctx.globalAlpha = dimmed ? 0.16 : 1;

        // Radar ring for Attempted frontier or Search hit
        if (!dimmed && (n.status === "attempted" || isSearchHit)) {
          const ringR = n.r + 4 + pulsePhase * 5;
          ctx.beginPath();
          ctx.arc(n.x, n.y, ringR, 0, Math.PI * 2);
          ctx.strokeStyle = isSearchHit ? signalMint : signalAmber;
          ctx.lineWidth = 1.4 / cam.zoom;
          ctx.globalAlpha = 0.65 - pulsePhase * 0.4;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // Glow for Solved or Focused nodes
        if (!dimmed && (n.status === "solved" || isFocus)) {
          ctx.shadowBlur = isFocus ? 20 : 11;
          ctx.shadowColor = accentWarm;
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, isFocus ? n.r * 1.45 : n.r, 0, Math.PI * 2);
        if (n.status === "solved") {
          ctx.fillStyle = accentWarm;
        } else if (n.status === "attempted") {
          ctx.fillStyle = signalAmber;
        } else {
          ctx.fillStyle = isLight ? "rgba(71, 85, 105, 0.42)" : "rgba(180, 195, 220, 0.32)";
        }
        ctx.fill();
        ctx.shadowBlur = 0;

        // Bright specular pin core inside solved/focused stars
        if (!dimmed && (n.status === "solved" || isFocus)) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, Math.max(1.8, n.r * 0.36), 0, Math.PI * 2);
          ctx.fillStyle = isLight ? "#ffffff" : "#fff7ed";
          ctx.fill();
        }

        // Precision Avionics Target Reticle around active/hovered node
        if (isFocus) {
          const rr = n.r * 1.45 + 7;
          ctx.strokeStyle = accentWarm;
          ctx.lineWidth = 1.4 / cam.zoom;
          ctx.beginPath();
          ctx.arc(n.x, n.y, rr, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, []);

  const selectedNode = useMemo(
    () => (selectedNodeId ? topology.nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [selectedNodeId, topology.nodes],
  );

  const relatedNodes = useMemo(() => {
    if (!selectedNode) return [];
    return topology.nodes
      .filter((n) => n.clusterId === selectedNode.clusterId && n.id !== selectedNode.id)
      .slice(0, 4);
  }, [selectedNode, topology.nodes]);

  const solvedCount = useMemo(
    () => topology.nodes.filter((n) => n.status === "solved").length,
    [topology.nodes],
  );
  const attemptedCount = useMemo(
    () => topology.nodes.filter((n) => n.status === "attempted").length,
    [topology.nodes],
  );
  const pct = topology.nodes.length ? Math.round((solvedCount / topology.nodes.length) * 100) : 0;

  return (
    <section
      className="atlas-viewport"
      ref={hostRef}
      aria-label={zh ? "TorchCode 活体神经星图" : "TorchCode Living Neural Atlas"}
    >
      <canvas ref={canvasRef} className="atlas-canvas" />

      {/* Top-Left Architectural Monolith Telemetry HUD */}
      <div className="atlas-hud-tl">
        <div className="atlas-kicker-strip">
          <span className="atlas-live-dot" aria-hidden="true" />
          <span>{zh ? "NEURAL ATLAS · 实时算力星图" : "NEURAL ATLAS · LIVE COGNITIVE GRAPH"}</span>
          {streakDays > 0 && (
            <span className="atlas-streak-badge">
              <Flame size={12} aria-hidden="true" />
              {zh ? `连续 ${streakDays} 天` : `${streakDays}d streak`}
            </span>
          )}
        </div>
        <h1>
          {zh ? "你的 AI 知识宇宙，正在实时编译。" : "Your AI Knowledge Cosmos, Compiling Live."}
        </h1>
        <div className="atlas-metrics-inline">
          <span className="atlas-stat-pill is-ember">
            <strong>{solvedCount}</strong> / {topology.nodes.length} · {pct}% {zh ? "已点亮" : "Compiled"}
          </span>
          {attemptedCount > 0 && (
            <span className="atlas-stat-pill is-amber">
              <strong>{attemptedCount}</strong> {zh ? "前沿攻克中" : "Active Frontier"}
            </span>
          )}
        </div>
        <div className="atlas-primary-ctas">
          {resumeTask ? (
            <Link className="button button-primary atlas-cta-btn" href={`/problems/${encodeURIComponent(resumeTask.id)}`}>
              <Play size={14} />
              {resumeTask.progress.status === "attempted"
                ? (zh ? `继续前沿：${problemTitle(resumeTask, locale).slice(0, 18)}` : `Resume: ${problemTitle(resumeTask, locale).slice(0, 18)}`)
                : t("开始第一道题")}
            </Link>
          ) : (
            <Link className="button button-primary atlas-cta-btn" href="/problems">
              <Play size={14} />
              {t("进入题库")}
            </Link>
          )}
          <button type="button" className="button atlas-cta-btn" onClick={() => fireForwardPass(false)}>
            <Zap size={14} />
            {zh ? `发射前向脉冲 (${pulseCount})` : `Fire Forward Pass (${pulseCount})`}
          </button>
          <button type="button" className="button atlas-cta-btn" onClick={onOpenLab}>
            <Sparkles size={14} />
            {zh ? "张量显微镜" : "Tensor Lab"}
          </button>
          <Link className="button atlas-cta-btn" href="/visual-assets">
            <Palette size={14} />
            {t("外观工坊")}
          </Link>
        </div>
      </div>

      {/* Hover Vector Callout Reticle */}
      {hoveredInfo && hoveredInfo.node.id !== selectedNodeId && (
        <div
          className="atlas-hover-callout"
          style={{
            left: `${Math.min(Math.max(hoveredInfo.screenX + 16, 16), 980)}px`,
            top: `${Math.max(hoveredInfo.screenY - 22, 16)}px`,
          }}
        >
          <div className="atlas-callout-meta">
            <span>#{Number.isInteger(hoveredInfo.node.task.problem_number) ? String(hoveredInfo.node.task.problem_number).padStart(2, "0") : "—"}</span>
            <span>{hoveredInfo.node.clusterLabel}</span>
          </div>
          <strong>{problemTitle(hoveredInfo.node.task, locale)}</strong>
          <small>
            {hoveredInfo.node.status === "solved"
              ? (zh ? "● 已点亮 · 点击查看或进入" : "● Compiled · Click to inspect")
              : hoveredInfo.node.status === "attempted"
                ? (zh ? "◐ 前沿攻克中 · 点击继续" : "◐ Active Frontier · Click to resume")
                : (zh ? "○ 待探索星点 · 点击进入" : "○ Unexplored Node · Click to ignite")}
          </small>
        </div>
      )}

      {/* Right Hardware Instrument Inspector when a Star Node is Selected */}
      {selectedNode && (
        <aside className="atlas-inspector" aria-label={zh ? "节点检视仪" : "Node Inspector"}>
          <div className="atlas-inspector-head">
            <span className="atlas-inspector-cluster">{selectedNode.clusterLabel}</span>
            <button
              type="button"
              className="icon-button"
              aria-label={t("关闭")}
              onClick={() => setSelectedNodeId(null)}
            >
              <X size={16} />
            </button>
          </div>
          <div className="atlas-inspector-title">
            <span className="atlas-inspector-num">
              #{Number.isInteger(selectedNode.task.problem_number) ? String(selectedNode.task.problem_number).padStart(2, "0") : "—"}
            </span>
            <h2>{problemTitle(selectedNode.task, locale)}</h2>
          </div>
          <div className="atlas-inspector-badges">
            <DifficultyBadge difficulty={selectedNode.task.difficulty} />
            <span className={`atlas-status-chip is-${selectedNode.status}`}>
              {selectedNode.status === "solved"
                ? (zh ? "已编译通过" : "Compiled")
                : selectedNode.status === "attempted"
                  ? (zh ? "前沿攻克中" : "In Progress")
                  : (zh ? "待点亮前沿" : "Frontier")}
            </span>
          </div>
          <div className="atlas-inspector-actions">
            <Link
              className="button button-primary"
              href={`/problems/${encodeURIComponent(selectedNode.task.id)}`}
            >
              <Play size={14} />
              {zh ? "进入代码工作台" : "Launch Workbench"}
            </Link>
            <Link
              className="button"
              href={`/problems/${encodeURIComponent(selectedNode.task.id)}?mode=learn`}
            >
              <Sparkles size={14} />
              {zh ? "轻松学直觉" : "Intuition Play"}
            </Link>
          </div>
          {relatedNodes.length > 0 && (
            <div className="atlas-inspector-neighbors">
              <span className="atlas-inspector-subhead">
                {zh ? "同星团邻近算子节点" : "Nearby Constellation Nodes"}
              </span>
              <div className="atlas-neighbor-list">
                {relatedNodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="atlas-neighbor-btn"
                    onClick={() => flyToNode(n.id)}
                  >
                    <i className={`is-${n.status}`} />
                    <span>{problemTitle(n.task, locale)}</span>
                    <ArrowRight size={13} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Bottom Floating Constellation Lens & Camera Controls */}
      <div className="atlas-hud-bottom">
        <label className="atlas-search-lens">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label={zh ? "在星图中定位算子或题目" : "Locate operator or problem in atlas"}
            placeholder={zh ? "输入关键词点亮星点（如 attention / rope / cuda）…" : "Highlight stars (e.g. attention / rope / cuda)…"}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && matchingIds && matchingIds.size > 0) {
                const first = Array.from(matchingIds)[0];
                flyToNode(first);
              }
            }}
          />
          {matchingIds && (
            <span className="atlas-search-count">{matchingIds.size}</span>
          )}
        </label>

        <div className="atlas-cluster-rail" role="tablist" aria-label={zh ? "星团定位导航" : "Constellation camera navigation"}>
          <button
            type="button"
            role="tab"
            aria-selected={selectedClusterId === "all"}
            className={`atlas-cluster-chip${selectedClusterId === "all" ? " is-active" : ""}`}
            onClick={() => flyToCluster("all")}
          >
            <Compass size={13} aria-hidden="true" />
            {zh ? "全景星图" : "All Cosmos"}
          </button>
          {topology.clusters.slice(0, 7).map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={selectedClusterId === c.id}
              className={`atlas-cluster-chip${selectedClusterId === c.id ? " is-active" : ""}`}
              onClick={() => flyToCluster(c.id)}
            >
              <span>{c.label}</span>
              <small>{c.solved}/{c.total}</small>
            </button>
          ))}
        </div>

        <div className="atlas-cam-controls" aria-label={zh ? "星图缩放控制" : "Atlas camera controls"}>
          <button
            type="button"
            className="atlas-cam-btn"
            aria-label={zh ? "放大星图" : "Zoom in"}
            onClick={() => {
              cameraRef.current.targetZoom = Math.min(2.6, cameraRef.current.targetZoom * 1.25);
            }}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="atlas-cam-btn"
            aria-label={zh ? "缩小星图" : "Zoom out"}
            onClick={() => {
              cameraRef.current.targetZoom = Math.max(0.45, cameraRef.current.targetZoom * 0.8);
            }}
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="atlas-cam-btn"
            aria-label={zh ? "居中全景视角" : "Reset camera view"}
            title={zh ? "居中全景视角" : "Reset camera view"}
            onClick={() => flyToCluster("all")}
          >
            <Crosshair size={14} />
          </button>
          {resumeTask && (
            <button
              type="button"
              className="atlas-cam-btn"
              aria-label={zh ? "锁定当前攻克节点" : "Lock onto active frontier node"}
              title={zh ? "锁定当前攻克节点" : "Lock onto active frontier node"}
              onClick={() => flyToNode(resumeTask.id)}
            >
              <Maximize2 size={14} />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
