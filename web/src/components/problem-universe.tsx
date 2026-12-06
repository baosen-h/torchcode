"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  ExternalLink,
  FolderTree,
  GitBranch,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api, errorMessage, problemTitle } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import {
  buildStarsForLayout,
  computeTrackColumnDepths,
  describeConnection,
  findSimilar,
  frontierEdges,
  inferProposedTrack,
  references,
  regions as catalogRegions,
  summarizeRegionProgress,
  tracks as catalogTracks,
  type DirectedConnection,
  type Region,
  type SavedLearningPath,
  type Star,
  type TopicGraph,
  type TrackId,
  type TrackInfo,
  type UniversePathsPayload,
} from "@/lib/problem-universe";
import { useLibrary } from "./library-provider";
import { UniverseCoach } from "./universe-coach";
import { DialogLoading, LoadingState } from "./loading-state";
import { ErrorNotice } from "./ui";

const ProblemAgent = dynamic(
  () => import("./problem-agent").then((module) => module.ProblemAgent),
  { loading: DialogLoading },
);
const UniverseOrganizer = dynamic(
  () => import("./universe-organizer").then((module) => module.UniverseOrganizer),
  { loading: DialogLoading },
);
const emptyReviews: NonNullable<ReturnType<typeof useLibrary>["learning_reviews"]> = [];

type StarFilter = "all" | "unseen" | "active" | "verified";
type PositionedNode = Region & { pixelX: number; pixelY: number; column: number };
type LaneMetrics = { track: TrackInfo; top: number; height: number };
type DynamicAtlasMetrics = {
  nodes: PositionedNode[];
  lanes: LaneMetrics[];
  width: number;
  height: number;
};

const COLUMN_STEP_PX = 218;
const CANVAS_LEFT_PAD_PX = 108;
const CANVAS_RIGHT_PAD_PX = 112;
const MIN_CANVAS_WIDTH_PX = 840;
const BASE_LANE_HEIGHT_PX = 196;
const STACKED_NODE_PITCH_PX = 82;
const LANE_TOP_PADDING_PX = 44;
const NODE_HALF_WIDTH_PX = 76;
const NODE_HALF_HEIGHT_PX = 31;

function buildDynamicAtlas(
  visibleRegions: Region[],
  activeTrackList: TrackInfo[],
  connections: DirectedConnection[],
): DynamicAtlasMetrics {
  const nonUnmapped = visibleRegions.filter((region) => region.id !== "unmapped");
  const columnDepths = computeTrackColumnDepths(nonUnmapped, connections);
  const lanes: LaneMetrics[] = [];
  const positioned: PositionedNode[] = [];
  let maxColumn = 0;
  let cursorY = 0;

  for (const track of activeTrackList) {
    const laneNodes = nonUnmapped.filter((region) => region.track === track.id);
    const byColumn = new Map<number, Region[]>();
    for (const node of laneNodes) {
      const column = columnDepths.get(node.id) ?? 0;
      maxColumn = Math.max(maxColumn, column);
      const bucket = byColumn.get(column) ?? [];
      bucket.push(node);
      byColumn.set(column, bucket);
    }

    const maxStackInLane = Math.max(1, ...[...byColumn.values()].map((bucket) => bucket.length));
    const laneHeight = Math.max(
      BASE_LANE_HEIGHT_PX,
      LANE_TOP_PADDING_PX + maxStackInLane * STACKED_NODE_PITCH_PX + 22,
    );
    lanes.push({ track, top: cursorY, height: laneHeight });

    for (const [column, bucket] of byColumn) {
      const pixelX = CANVAS_LEFT_PAD_PX + column * COLUMN_STEP_PX;
      const availableHeight = laneHeight - LANE_TOP_PADDING_PX - 16;
      bucket.forEach((node, index) => {
        const ratio = bucket.length === 1 ? 0.5 : (index + 0.5) / bucket.length;
        const pixelY = cursorY + LANE_TOP_PADDING_PX + ratio * availableHeight;
        positioned.push({ ...node, pixelX, pixelY, column });
      });
    }
    cursorY += laneHeight;
  }

  const width = Math.max(
    MIN_CANVAS_WIDTH_PX,
    CANVAS_LEFT_PAD_PX + maxColumn * COLUMN_STEP_PX + CANVAS_RIGHT_PAD_PX,
  );
  return {
    nodes: positioned,
    lanes,
    width,
    height: Math.max(BASE_LANE_HEIGHT_PX, cursorY),
  };
}

function buildCurvePath(source: PositionedNode, target: PositionedNode): string {
  const isSameColumn = Math.abs(target.pixelX - source.pixelX) < 36;
  if (isSameColumn) {
    const direction = target.pixelY >= source.pixelY ? 1 : -1;
    const startY = source.pixelY + direction * NODE_HALF_HEIGHT_PX;
    const endY = target.pixelY - direction * (NODE_HALF_HEIGHT_PX + 5);
    return `M ${source.pixelX} ${startY} L ${target.pixelX} ${endY}`;
  }
  const goesForward = target.pixelX >= source.pixelX;
  const startX = source.pixelX + (goesForward ? NODE_HALF_WIDTH_PX : -NODE_HALF_WIDTH_PX);
  const endX = target.pixelX + (goesForward ? -(NODE_HALF_WIDTH_PX + 5) : NODE_HALF_WIDTH_PX + 5);
  const controlOffset = Math.max(44, Math.abs(endX - startX) * 0.45);
  const c1x = goesForward ? startX + controlOffset : startX - controlOffset;
  const c2x = goesForward ? endX - controlOffset : endX + controlOffset;
  return `M ${startX} ${source.pixelY} C ${c1x} ${source.pixelY}, ${c2x} ${target.pixelY}, ${endX} ${target.pixelY}`;
}

function matchesStarFilter(star: Star, filter: StarFilter): boolean {
  if (filter === "all") return true;
  if (filter === "verified") return star.evidence === "recall" || star.evidence === "tests";
  if (filter === "active") return star.evidence === "guided" || star.evidence === "manual";
  return star.evidence === "unseen";
}

function buildAuthoringPrompt(
  star: Star | undefined,
  activeRegion: Region | undefined,
  zh: boolean,
  locale: "zh-CN" | "en",
): string {
  if (star) {
    const title = problemTitle(star.task, locale);
    return zh
      ? `题库和已收录来源没有找到足够相近的候选。请为「${title}」设计一道原创迁移题。保留已经确定的核心解法，换一个输入结构或边界；如果只知道主题或标题，请说明所用技术假设。交代全部先修知识和输入输出，给两组能手算的示例、反例、双语题解和判题用例。禁止声称题目来自线上平台。`
      : `Write an original transfer exercise near ${title}. Keep the central technique while changing an input shape or edge case. If only the theme or title is known, state any technical assumptions. Supply prerequisites, two worked examples, a counterexample, bilingual solutions and tests. Do not claim external provenance.`;
  }
  const topic = activeRegion?.[zh ? "zh" : "en"] ?? (zh ? "基础算法" : "algorithm fundamentals");
  return zh
    ? `为「${topic}」设计一道原创入门诊断题。题面交代所需前置知识，给两组能手算且能区分错误解法的样例。要求解释一个边界并给独立迁移变式。提供双语题解、初始代码和判题用例。`
    : `Write one original diagnostic exercise for ${topic}. State all prerequisites, include two hand-checkable examples that expose a plausible mistake, and ask for an edge-case explanation and a transfer variation. Include bilingual solutions, starter code, and tests.`;
}

function problemHref(entry: Star): string {
  const returnTo = "/universe?star=" + encodeURIComponent(entry.task.id);
  return "/problems/" + encodeURIComponent(entry.task.id) + "?returnTo=" + encodeURIComponent(returnTo);
}

export function ProblemUniverse() {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const localeKey = zh ? "zh" : "en";
  const { tasks, categories, learning_reviews: reviews = emptyReviews, error, isLoading, account, refresh } = useLibrary();
  const canUseAgent = !account || account.role === "owner";
  const search = useSearchParams();
  const router = useRouter();

  const [query, setQuery] = useState("");
  const [activeTrack, setActiveTrack] = useState<TrackId | "all">("all");
  const [hoveredRegionId, setHoveredRegionId] = useState<string | null>(null);
  const [starFilter, setStarFilter] = useState<StarFilter>("all");
  const [highlightAiPath, setHighlightAiPath] = useState(false);
  const [aiPathIds, setAiPathIds] = useState<string[]>([]);
  const [selectedSavedPathId, setSelectedSavedPathId] = useState<string | null>(null);
  const [isOrganizerOpen, setIsOrganizerOpen] = useState(false);
  const [authoringPrompt, setAuthoringPrompt] = useState("");
  const [notice, setNotice] = useState("");
  const [graph, setGraph] = useState<TopicGraph | null>(null);
  const [pathsState, setPathsState] = useState<UniversePathsPayload | null>(null);
  const [graphError, setGraphError] = useState("");

  const detailsRef = useRef<HTMLElement>(null);
  const shouldRevealDetails = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      api<TopicGraph>("/universe/graph", { signal: controller.signal }),
      api<UniversePathsPayload>("/universe/paths", { signal: controller.signal }),
    ])
      .then(([loadedGraph, loadedPaths]) => {
        if (controller.signal.aborted) return;
        setGraph(loadedGraph);
        setPathsState(loadedPaths);
        if (loadedPaths.saved_paths.length > 0) {
          const newest = loadedPaths.saved_paths[0];
          setSelectedSavedPathId(newest.id);
          setAiPathIds(newest.steps.map((step) => step.node_id));
        } else if (loadedGraph.recommended?.length) {
          setAiPathIds(loadedGraph.recommended);
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setGraphError(errorMessage(failure));
      });
    return () => controller.abort();
  }, []);

  const customLayout = pathsState?.layout ?? null;
  const savedPaths = pathsState?.saved_paths ?? [];
  const activeSavedPath = savedPaths.find((item) => item.id === selectedSavedPathId) ?? null;

  const stars = useMemo(
    () => buildStarsForLayout(tasks, categories, reviews, customLayout),
    [tasks, categories, reviews, customLayout],
  );

  const regionalStars = useMemo(() => {
    const grouped = new Map<string, Star[]>();
    for (const entry of stars) {
      const group = grouped.get(entry.regionId) ?? [];
      group.push(entry);
      grouped.set(entry.regionId, group);
    }
    return grouped;
  }, [stars]);

  const activeTracks: TrackInfo[] = customLayout ? customLayout.tracks : catalogTracks;
  const activeTrackById = new Map(activeTracks.map((track) => [track.id, track]));

  const baseRegions: Region[] = customLayout
    ? [
        ...customLayout.nodes.map((node) => ({
          id: node.id,
          zh: node.zh,
          en: node.en,
          x: 0,
          y: 0,
          matcher: null,
          track: node.track_id,
          stage: 1,
          summaryZh: node.summary_zh || "工作区分类主题。",
          summaryEn: node.summary_en || "Workspace category topic.",
          categoryId: node.category_id ?? (node.kind === "category" ? node.id : null),
          isProposed: node.kind === "frontier",
        })),
        {
          id: "unmapped",
          zh: "待归类",
          en: "Unmapped",
          x: 0,
          y: 0,
          matcher: null,
          track: activeTracks[0]?.id ?? "systems",
          stage: 1,
          summaryZh: "尚未加入当前星图分类的题目。",
          summaryEn: "Problems not assigned to any category in this layout.",
        },
      ]
    : catalogRegions;

  const baseRegionMap = new Map(baseRegions.map((region) => [region.id, region]));
  const proposedRegions: Region[] = customLayout
    ? []
    : (graph?.proposed_regions ?? []).map((proposed) => {
        const anchorEdges = (graph?.proposed_edges ?? [])
          .filter(([, target]) => target === proposed.id)
          .map(([source]) => source);
        const track = proposed.track ?? inferProposedTrack(anchorEdges, baseRegionMap);
        return {
          id: proposed.id,
          zh: proposed.zh,
          en: proposed.en,
          x: proposed.x,
          y: proposed.y,
          matcher: null,
          track,
          stage: proposed.stage ?? 4,
          summaryZh: proposed.reason || "AI 学习路线建议的延伸探索主题。",
          summaryEn: proposed.reason || "Proposed exploration frontier from your AI learning path.",
          isProposed: true,
        };
      });

  const allRegions: Region[] = [...baseRegions, ...proposedRegions];
  const allRegionById = new Map(allRegions.map((region) => [region.id, region]));

  const plannedTopics = new Set([
    ...(customLayout
      ? customLayout.nodes.filter((node) => node.kind === "frontier").map((node) => node.id)
      : [
          ...frontierEdges.map(([, target]) => target),
          ...(graph?.proposed_regions ?? []).map((region) => region.id),
        ]),
  ]);

  const proposedReasonByTarget = new Map(
    (graph?.proposed_regions ?? []).map((region) => [region.id, region.reason ?? ""]),
  );

  const connections: DirectedConnection[] = customLayout
    ? customLayout.edges
        .filter((edge) => allRegionById.has(edge.source) && allRegionById.has(edge.target))
        .map((edge) => ({
          source: edge.source,
          target: edge.target,
          kind: edge.kind,
          isPlanned: !regionalStars.has(edge.source) || !regionalStars.has(edge.target),
          reasonZh: edge.reason_zh,
          reasonEn: edge.reason_en,
        }))
    : (() => {
        const proposedSet = new Set((graph?.proposed_edges ?? []).map(([source, target]) => `${source}->${target}`));
        const rawPairs = [
          ...(graph?.edges ?? []),
          ...(graph?.frontier_edges ?? []),
          ...(graph?.proposed_edges ?? []),
        ];
        const uniquePairs = [...new Map(rawPairs.map((pair) => [pair.join("->"), pair])).values()];
        return uniquePairs
          .filter(([source, target]) => allRegionById.has(source) && allRegionById.has(target))
          .map(([source, target]) => {
            const isProposed = proposedSet.has(`${source}->${target}`);
            const isPlanned = isProposed || !regionalStars.has(source) || !regionalStars.has(target);
            return describeConnection(source, target, isProposed, isPlanned, proposedReasonByTarget.get(target));
          });
      })();

  const star = stars.find((entry) => entry.task.id === search.get("star"));
  const regionId = star?.regionId ?? search.get("region") ?? "";
  const activeRegion = allRegionById.get(regionId);
  const focusRegionId = hoveredRegionId ?? regionId;

  const observedRegions = new Set(stars.flatMap((entry) => (entry.evidence === "unseen" ? [] : [entry.regionId])));
  const nearbyRegions = new Set(
    connections.flatMap((edge) => [
      ...(observedRegions.has(edge.source) ? [edge.target] : []),
      ...(observedRegions.has(edge.target) ? [edge.source] : []),
    ]),
  );

  const keyword = query.trim().toLocaleLowerCase();
  const baseStars = activeRegion && !keyword ? (regionalStars.get(activeRegion.id) ?? []) : stars;
  const filteredStars = baseStars.filter(({ task }) => {
    if (!keyword) return true;
    return [task.title, task.title_en, task.title_zh].some((text) => text?.toLocaleLowerCase().includes(keyword));
  });
  const trayStars = activeRegion || keyword
    ? filteredStars.filter((entry) => matchesStarFilter(entry, starFilter))
    : [];

  const visibleRegions = allRegions.filter((region) => region.id !== "unmapped" || regionalStars.has(region.id));
  const safeTrackFilter =
    activeTrack === "all" || activeTrackById.has(activeTrack) ? activeTrack : "all";
  const visibleTrackList =
    safeTrackFilter === "all" ? activeTracks : activeTracks.filter((track) => track.id === safeTrackFilter);

  const atlas = buildDynamicAtlas(visibleRegions, visibleTrackList, connections);
  const atlasNodeById = new Map(atlas.nodes.map((node) => [node.id, node]));
  const atlasConnections = connections.filter((edge) => atlasNodeById.has(edge.source) && atlasNodeById.has(edge.target));

  const incomingForSelected = connections.filter((edge) => edge.target === regionId);
  const outgoingForSelected = connections.filter((edge) => edge.source === regionId);
  const connectedToFocus = new Set<string>();
  if (focusRegionId) {
    for (const edge of connections) {
      if (edge.source === focusRegionId) connectedToFocus.add(edge.target);
      if (edge.target === focusRegionId) connectedToFocus.add(edge.source);
    }
  }

  const activePathSet = new Set(aiPathIds);
  const aiStepIndexById = new Map(aiPathIds.map((id, index) => [id, index + 1]));
  const focusSummaryEdge = focusRegionId
    ? (connections.find((edge) => edge.source === focusRegionId) ??
       connections.find((edge) => edge.target === focusRegionId) ??
       null)
    : null;

  const unmappedCount = regionalStars.get("unmapped")?.length ?? 0;
  const totalVerified = stars.filter((entry) => entry.evidence === "recall" || entry.evidence === "tests").length;
  const matches = star ? findSimilar(star, stars) : [];
  const external = references.filter((entry) => entry.region === regionId);

  const evidenceLabels = zh
    ? {
        recall: "记录过独立回想",
        tests: "测试已通过",
        guided: "有尝试或需提示",
        manual: "自行标记",
        unseen: "还没有解题证据",
      }
    : {
        recall: "Unaided recall recorded",
        tests: "Tests passed",
        guided: "Attempted or used guidance",
        manual: "Marked manually",
        unseen: "No solving evidence yet",
      };

  useEffect(() => {
    if (!shouldRevealDetails.current) return;
    shouldRevealDetails.current = false;
    if (window.matchMedia("(max-width: 780px)").matches) {
      detailsRef.current?.scrollIntoView({ block: "start" });
    }
  }, [search]);

  function choose(parameters: Record<string, string>) {
    const next = new URLSearchParams(parameters).toString();
    shouldRevealDetails.current = next !== search.toString();
    router.replace(next ? "/universe?" + next : "/universe", { scroll: false });
  }

  function resetOverview() {
    setQuery("");
    setActiveTrack("all");
    setStarFilter("all");
    setHighlightAiPath(false);
    router.replace("/universe", { scroll: false });
  }

  function startAuthoringFor(customTopic?: string) {
    if (customTopic) {
      setAuthoringPrompt(
        zh
          ? `为「${customTopic}」设计一道原创入门诊断题。题面交代所需前置知识，给两组能手算且能区分错误解法的样例。要求解释一个边界并给独立迁移变式。提供双语题解、初始代码和判题用例。`
          : `Write one original diagnostic exercise for ${customTopic}. State all prerequisites, include two hand-checkable examples that expose a plausible mistake, and ask for an edge-case explanation and a transfer variation. Include bilingual solutions, starter code, and tests.`,
      );
      return;
    }
    setAuthoringPrompt(buildAuthoringPrompt(star, activeRegion, zh, locale));
  }

  async function reloadUniverseState() {
    try {
      const [loadedGraph, loadedPaths] = await Promise.all([
        api<TopicGraph>("/universe/graph"),
        api<UniversePathsPayload>("/universe/paths"),
      ]);
      setGraph(loadedGraph);
      setPathsState(loadedPaths);
    } catch (failure) {
      setGraphError(errorMessage(failure));
    }
  }

  function activateSavedPath(pathItem: SavedLearningPath) {
    setSelectedSavedPathId(pathItem.id);
    setAiPathIds(pathItem.steps.map((step) => step.node_id));
    setHighlightAiPath(true);
  }

  async function removeSavedPath(pathId: string) {
    try {
      const response = await api<{ saved_paths: SavedLearningPath[] }>(
        "/universe/paths/saved/" + encodeURIComponent(pathId),
        { method: "DELETE" },
      );
      setPathsState((current) => (current ? { ...current, saved_paths: response.saved_paths } : current));
      if (selectedSavedPathId === pathId) {
        const next = response.saved_paths[0] ?? null;
        setSelectedSavedPathId(next?.id ?? null);
        setAiPathIds(next ? next.steps.map((step) => step.node_id) : []);
        if (!next) setHighlightAiPath(false);
      }
    } catch (failure) {
      setGraphError(errorMessage(failure));
    }
  }

  return (
    <main className="universe-page">
      <div className="universe-content">
        <header className="universe-header">
          <div className="universe-header-top">
            <Link className="text-button" href="/problems">
              <ArrowLeft size={16} />
              {zh ? "题库" : "Problems"}
            </Link>
            <div className="universe-header-stats" aria-label={zh ? "题库概览" : "Library summary"}>
              <span className="universe-source-pill">
                {customLayout
                  ? zh
                    ? "分类联动图谱"
                    : "Category-backed atlas"
                  : zh
                    ? "默认知识图谱"
                    : "Curated atlas"}
              </span>
              <span>
                <strong>{visibleRegions.length}</strong> {zh ? "个主题" : "topics"}
              </span>
              <span>
                <strong>{stars.length}</strong> {zh ? "道题" : "problems"}
              </span>
              <span>
                <strong>{totalVerified}</strong> {zh ? "已验证" : "verified"}
              </span>
            </div>
          </div>
          <h1>{zh ? "题目宇宙" : "Problem Universe"}</h1>
          <p>
            {zh
              ? "按知识轨道自然展开：实线箭头代表先修推进，虚线代表跨轨道桥接，路径可随主题自然延伸。可与「分类管理」联动，用 AI 一键整理图谱与学习顺序。"
              : "Organized into natural-length knowledge tracks: solid arrows mark prerequisites, dashed curves mark cross-track bridges, and paths expand smoothly as your library grows."}
          </p>
        </header>

        <div className="universe-layout">
          <section className="universe-chart" aria-label={zh ? "题目星图" : "Problem star map"}>
            <div className="universe-toolbar">
              <div className="universe-track-tabs" role="tablist" aria-label={zh ? "知识轨道筛选" : "Knowledge track filter"}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={safeTrackFilter === "all"}
                  className={safeTrackFilter === "all" ? "is-active" : ""}
                  onClick={() => setActiveTrack("all")}
                >
                  {zh ? "全部轨道" : "All tracks"}
                </button>
                {activeTracks.map((track) => (
                  <button
                    key={track.id}
                    type="button"
                    role="tab"
                    aria-selected={safeTrackFilter === track.id}
                    className={safeTrackFilter === track.id ? "is-active" : ""}
                    style={{ "--track-accent": track.accent } as CSSProperties}
                    onClick={() => setActiveTrack(track.id)}
                  >
                    <i className="universe-track-dot" aria-hidden="true" />
                    {track[localeKey]}
                  </button>
                ))}
              </div>
              <form className="universe-search" role="search" onSubmit={(event) => event.preventDefault()}>
                <label className="search-field">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label={zh ? "搜索星图题目" : "Search the star map"}
                    placeholder={zh ? "搜索题目…" : "Search problems…"}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                {canUseAgent && (
                  <button
                    type="button"
                    className="universe-organize-btn"
                    onClick={() => setIsOrganizerOpen(true)}
                  >
                    <FolderTree size={13} />
                    {zh ? "AI 整理星图" : "Organize with AI"}
                  </button>
                )}
                {aiPathIds.length > 0 && (
                  <button
                    type="button"
                    className={"universe-path-toggle" + (highlightAiPath ? " is-active" : "")}
                    aria-pressed={highlightAiPath}
                    onClick={() => setHighlightAiPath((previous) => !previous)}
                  >
                    <Sparkles size={13} />
                    {zh ? "高亮路线" : "Highlight path"}
                  </button>
                )}
                <button
                  className="text-button"
                  type="button"
                  disabled={!regionId && !query && safeTrackFilter === "all" && !highlightAiPath}
                  onClick={resetOverview}
                >
                  <RotateCcw size={14} />
                  {zh ? "全览" : "Reset"}
                </button>
              </form>
            </div>

            {savedPaths.length > 0 && (
              <div className="universe-saved-paths-bar" aria-label={zh ? "已保存学习路线" : "Saved learning paths"}>
                <span className="universe-saved-paths-label">
                  <Sparkles size={12} aria-hidden="true" />
                  {zh ? "我的路线：" : "Saved paths:"}
                </span>
                <div className="universe-saved-paths-list">
                  {savedPaths.map((pathItem) => {
                    const isCurrent = selectedSavedPathId === pathItem.id && highlightAiPath;
                    return (
                      <div className={"universe-saved-path-chip" + (isCurrent ? " is-active" : "")} key={pathItem.id}>
                        <button type="button" onClick={() => activateSavedPath(pathItem)}>
                          {zh ? pathItem.title_zh : pathItem.title_en}
                          <small>{pathItem.steps.length}</small>
                        </button>
                        {canUseAgent && (
                          <button
                            type="button"
                            className="universe-saved-path-delete"
                            aria-label={zh ? `删除路线 ${pathItem.title_zh}` : `Delete path ${pathItem.title_en}`}
                            onClick={() => void removeSavedPath(pathItem.id)}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="universe-atlas-scroll">
              <div
                className="universe-sky"
                style={
                  {
                    "--canvas-width": `${atlas.width}px`,
                    "--canvas-height": `${atlas.height}px`,
                  } as CSSProperties
                }
              >
                <div className="universe-lanes" aria-hidden="true">
                  {atlas.lanes.map(({ track, top, height }) => (
                    <div
                      className="universe-lane"
                      key={track.id}
                      style={
                        {
                          top: `${top}px`,
                          height: `${height}px`,
                          "--track-accent": track.accent,
                        } as CSSProperties
                      }
                    >
                      <span className="universe-lane-label">{track[localeKey]}</span>
                    </div>
                  ))}
                </div>

                <svg
                  className="universe-svg-edges"
                  viewBox={`0 0 ${atlas.width} ${atlas.height}`}
                  width={atlas.width}
                  height={atlas.height}
                  aria-hidden="true"
                >
                  <defs>
                    <marker id="arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#6d7389" />
                    </marker>
                    <marker id="arrow-in" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#63c7a7" />
                    </marker>
                    <marker id="arrow-out" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#c4a6ff" />
                    </marker>
                  </defs>
                  {atlasConnections.map((edge) => {
                    const sourceNode = atlasNodeById.get(edge.source);
                    const targetNode = atlasNodeById.get(edge.target);
                    if (!sourceNode || !targetNode) return null;
                    const isIncoming = Boolean(focusRegionId) && edge.target === focusRegionId;
                    const isOutgoing = Boolean(focusRegionId) && edge.source === focusRegionId;
                    const isPathEdge =
                      highlightAiPath && activePathSet.has(edge.target) && activePathSet.has(edge.source);
                    const isPathAdjacent =
                      highlightAiPath && (activePathSet.has(edge.target) || activePathSet.has(edge.source));
                    const isDimmed =
                      (Boolean(focusRegionId) && !isIncoming && !isOutgoing) ||
                      (highlightAiPath && !focusRegionId && !isPathEdge && !isPathAdjacent);
                    const classes = [
                      "universe-edge-path",
                      edge.kind === "bridge" ? "is-bridge" : "",
                      edge.isPlanned || edge.kind === "proposal" ? "is-planned" : "",
                      isIncoming ? "is-incoming" : "",
                      isOutgoing || isPathEdge ? "is-outgoing" : "",
                      isDimmed ? "is-dimmed" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");
                    const marker = isIncoming
                      ? "url(#arrow-in)"
                      : isOutgoing || isPathEdge
                        ? "url(#arrow-out)"
                        : "url(#arrow-muted)";
                    return (
                      <path
                        key={`${edge.source}->${edge.target}`}
                        d={buildCurvePath(sourceNode, targetNode)}
                        className={classes}
                        markerEnd={marker}
                      />
                    );
                  })}
                </svg>

                <div className="universe-nodes-layer">
                  {atlas.nodes.map((node) => {
                    const nodeStars = regionalStars.get(node.id) ?? [];
                    const progress = summarizeRegionProgress(nodeStars);
                    const progressPercent = progress.total ? Math.round((progress.verified / progress.total) * 100) : 0;
                    const trackInfo = activeTrackById.get(node.track);
                    const isSelected = node.id === regionId;
                    const isFocusRelated =
                      !focusRegionId || node.id === focusRegionId || connectedToFocus.has(node.id);
                    const isAiStep = aiStepIndexById.has(node.id);
                    const isDimmed =
                      (Boolean(focusRegionId) && !isFocusRelated) ||
                      (highlightAiPath && !focusRegionId && !isAiStep);
                    const brightness = observedRegions.has(node.id)
                      ? "known"
                      : nearbyRegions.has(node.id)
                        ? "nearby"
                        : progress.total > 0
                          ? "available"
                          : "fog";

                    return (
                      <button
                        key={node.id}
                        type="button"
                        className={"universe-region " + brightness + (isDimmed ? " is-dimmed" : "")}
                        aria-pressed={isSelected}
                        aria-label={node[localeKey]}
                        data-planned={plannedTopics.has(node.id) && !progress.total ? "" : undefined}
                        data-recommended={isAiStep ? "" : undefined}
                        data-context={Boolean(focusRegionId) && !isFocusRelated ? "" : undefined}
                        style={
                          {
                            "--map-x": `${node.pixelX}px`,
                            "--map-y": `${node.pixelY}px`,
                            "--track-accent": trackInfo?.accent ?? "#879dcd",
                          } as CSSProperties
                        }
                        onMouseEnter={() => setHoveredRegionId(node.id)}
                        onMouseLeave={() => setHoveredRegionId((current) => (current === node.id ? null : current))}
                        onFocus={() => setHoveredRegionId(node.id)}
                        onBlur={() => setHoveredRegionId((current) => (current === node.id ? null : current))}
                        onClick={() => {
                          setQuery("");
                          setStarFilter("all");
                          choose({ region: node.id });
                        }}
                      >
                        {isAiStep && (
                          <em className="universe-node-step" aria-hidden="true">
                            #{aiStepIndexById.get(node.id)}
                          </em>
                        )}
                        <span className="universe-node-title">{node[localeKey]}</span>
                        <small className="universe-node-meta">
                          {progress.total > 0
                            ? `${progress.verified}/${progress.total}`
                            : zh
                              ? "前沿"
                              : "Frontier"}
                        </small>
                        {progress.total > 0 && (
                          <i className="universe-node-bar" aria-hidden="true">
                            <b style={{ width: `${progressPercent}%` }} />
                          </i>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="universe-atlas-footer">
              <div className="universe-legend">
                <span className="legend-solid">{zh ? "先修 → 进阶" : "Prerequisite → Next"}</span>
                <span className="legend-bridge">{zh ? "跨轨道桥接" : "Cross-track bridge"}</span>
                <span className="legend-known">{zh ? "已有解题证据" : "Verified evidence"}</span>
                <span className="legend-ai">{zh ? "AI 推荐路线" : "AI path step"}</span>
                {unmappedCount > 0 && (
                  <button
                    type="button"
                    className={"universe-unmapped-pill" + (regionId === "unmapped" ? " is-active" : "")}
                    onClick={() => {
                      setQuery("");
                      choose({ region: "unmapped" });
                    }}
                  >
                    {zh ? `待归类 (${unmappedCount})` : `Unmapped (${unmappedCount})`}
                  </button>
                )}
              </div>
              {focusSummaryEdge && (
                <p className="universe-edge-caption" role="status">
                  <GitBranch size={13} aria-hidden="true" />
                  <strong>
                    {allRegionById.get(focusSummaryEdge.source)?.[localeKey]} →{" "}
                    {allRegionById.get(focusSummaryEdge.target)?.[localeKey]}：
                  </strong>
                  <span>{zh ? focusSummaryEdge.reasonZh : focusSummaryEdge.reasonEn}</span>
                </p>
              )}
            </div>

            {(activeRegion || keyword) && (
              <div className="universe-problem-tray">
                <div className="universe-tray-header">
                  <div>
                    <h3>
                      {keyword
                        ? zh
                          ? `搜索「${query.trim()}」`
                          : `Search: "${query.trim()}"`
                        : activeRegion?.[localeKey]}
                    </h3>
                    <small>
                      {zh
                        ? `显示 ${trayStars.length} / ${filteredStars.length} 道题，点选任意题查看详情与相近练习`
                        : `Showing ${trayStars.length} of ${filteredStars.length} problems`}
                    </small>
                  </div>
                  <div className="universe-tray-filters" role="group" aria-label={zh ? "按状态筛选" : "Filter by status"}>
                    {(
                      [
                        ["all", zh ? "全部" : "All"],
                        ["unseen", zh ? "未做" : "Unseen"],
                        ["active", zh ? "进行中" : "In progress"],
                        ["verified", zh ? "已验证" : "Verified"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        className={starFilter === value ? "is-active" : ""}
                        onClick={() => setStarFilter(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {trayStars.length > 0 ? (
                  <div className="universe-star-grid">
                    {trayStars.map((entry) => (
                      <button
                        key={entry.task.id}
                        type="button"
                        className={"universe-star " + entry.evidence}
                        aria-pressed={entry.task.id === star?.task.id}
                        onClick={() => choose({ star: entry.task.id })}
                      >
                        <i className="universe-star-dot" aria-hidden="true" />
                        <span className="universe-star-name">{problemTitle(entry.task, locale)}</span>
                        <small className="universe-star-diff">{entry.task.difficulty}</small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="universe-tray-empty">
                    {zh
                      ? "当前筛选条件下暂无题目。可以切换状态筛选，或直接用右侧按钮为这个前沿方向起草一道入门诊断题。"
                      : "No problems match this filter yet. Switch filters or draft a starter exercise from the sidebar."}
                  </p>
                )}
              </div>
            )}
          </section>

          <aside className="universe-sidebar" ref={detailsRef} aria-label={zh ? "星图详情" : "Map details"}>
            <ErrorNotice message={error} onRetry={() => void refresh().catch(() => undefined)} />
            <ErrorNotice message={graphError} />
            {isLoading && !stars.length && <LoadingState />}

            {star && activeRegion && (
              <div className="universe-inspector-problem">
                <button
                  type="button"
                  className="text-button universe-back-topic"
                  onClick={() => choose({ region: activeRegion.id })}
                >
                  <ArrowLeft size={14} />
                  {activeRegion[localeKey]}
                </button>
                <h2>{problemTitle(star.task, locale)}</h2>
                <div className="universe-evidence-badge" data-evidence={star.evidence}>
                  <i aria-hidden="true" />
                  {evidenceLabels[star.evidence]}
                </div>
                <Link className="button button-primary universe-open-cta" href={problemHref(star)}>
                  {zh ? "打开这道题" : "Open this problem"}
                  <ArrowRight size={15} />
                </Link>
                <h3>{zh ? "相近练习" : "Related practice"}</h3>
                {matches.length > 0 ? (
                  <ul className="universe-results">
                    {matches.map((candidate) => (
                      <li key={candidate.task.id}>
                        <Link href={problemHref(candidate)}>{problemTitle(candidate.task, locale)}</Link>
                        <small>
                          {candidate.topicsOverlap > 0
                            ? zh
                              ? "核心知识点重合"
                              : "Shared core technique"
                            : zh
                              ? "同主题分类"
                              : "Shared topic category"}
                        </small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{zh ? "当前题库暂无足够相近的候选。" : "No close match found in this library yet."}</p>
                )}
              </div>
            )}

            {!star && activeRegion && (
              <div className="universe-inspector-topic">
                <div className="universe-region-status">
                  <span
                    className="universe-track-pill"
                    style={{ "--track-accent": activeTrackById.get(activeRegion.track)?.accent ?? "#879dcd" } as CSSProperties}
                  >
                    {activeTrackById.get(activeRegion.track)?.[localeKey]}
                  </span>
                  <strong>{activeRegion[localeKey]}</strong>
                  <span className="universe-region-state-text">
                    {observedRegions.has(regionId)
                      ? zh
                        ? "已有解题记录"
                        : "Evidence recorded"
                      : nearbyRegions.has(regionId)
                        ? zh
                          ? "与已探索主题相邻"
                          : "Adjacent to explored"
                        : zh
                          ? "待探索"
                          : "Unexplored"}
                  </span>
                </div>
                <p className="universe-topic-summary">
                  {zh ? activeRegion.summaryZh : activeRegion.summaryEn}
                </p>

                {(incomingForSelected.length > 0 || outgoingForSelected.length > 0) && (
                  <div className="universe-logic-panel">
                    {incomingForSelected.length > 0 && (
                      <div className="universe-logic-group is-in">
                        <h3>{zh ? "← 前置基础（为什么从这里来）" : "← Builds on (prerequisites)"}</h3>
                        <ul>
                          {incomingForSelected.map((edge) => {
                            const sourceNode = allRegionById.get(edge.source);
                            if (!sourceNode) return null;
                            return (
                              <li key={edge.source}>
                                <button type="button" onClick={() => choose({ region: sourceNode.id })}>
                                  <strong>{sourceNode[localeKey]}</strong>
                                  <span>{zh ? edge.reasonZh : edge.reasonEn}</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                    {outgoingForSelected.length > 0 && (
                      <div className="universe-logic-group is-out">
                        <h3>{zh ? "→ 进阶延伸（学完可通向）" : "→ Leads to (next steps)"}</h3>
                        <ul>
                          {outgoingForSelected.map((edge) => {
                            const targetNode = allRegionById.get(edge.target);
                            if (!targetNode) return null;
                            return (
                              <li key={edge.target}>
                                <button type="button" onClick={() => choose({ region: targetNode.id })}>
                                  <strong>{targetNode[localeKey]}</strong>
                                  <span>{zh ? edge.reasonZh : edge.reasonEn}</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {(!star || !matches.length) && activeRegion && (
              <>
                {external.length > 0 && (
                  <>
                    <h3>{zh ? "外部经典参考" : "External references"}</h3>
                    <ul className="universe-results">
                      {external.map((entry) => (
                        <li key={entry.url}>
                          <a href={entry.url} target="_blank" rel="noreferrer">
                            {entry.platform} · {entry.name} <ExternalLink size={12} />
                          </a>
                          <small>{entry[localeKey]}</small>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {canUseAgent && (!external.length || !star) && (
                  <button
                    type="button"
                    className="button universe-draft-button"
                    onClick={() => startAuthoringFor()}
                  >
                    <Sparkles size={15} />
                    {star
                      ? zh
                        ? "起草一道原创变式"
                        : "Draft an original variation"
                      : zh
                        ? "起草这个主题的检验题"
                        : "Draft a skill check for this topic"}
                  </button>
                )}
              </>
            )}

            {(!star || keyword) && !isLoading && (
              <div className="universe-sidebar-list-wrap">
                {!activeRegion && !keyword && (
                  <div className="universe-overview-tip">
                    <Compass size={16} aria-hidden="true" />
                    <p>
                      {zh
                        ? "点任意主题查看前后依赖；点工具栏「AI 整理星图」可直接按你的真实分类重建轨道，并同步到分类管理。"
                        : "Click any topic to inspect prerequisites and next steps, or click 'Organize with AI' to build tracks directly from your Categories."}
                    </p>
                  </div>
                )}
                <h3>
                  {keyword
                    ? zh
                      ? "匹配题目"
                      : "Matching problems"
                    : activeRegion
                      ? zh
                        ? "主题内题目"
                        : "Problems in this topic"
                      : zh
                        ? "按轨道浏览主题"
                        : "Browse topics by track"}
                </h3>
                {(activeRegion || keyword) && !filteredStars.length && (
                  <p>{zh ? "这里暂时没有题目。" : "There are no matching problems here yet."}</p>
                )}
                <ul className="universe-results universe-star-list">
                  {activeRegion || keyword
                    ? filteredStars.map((entry) => (
                        <li key={entry.task.id}>
                          <button
                            className="text-button"
                            type="button"
                            onClick={() => {
                              setQuery("");
                              choose({ star: entry.task.id });
                            }}
                          >
                            <span>{problemTitle(entry.task, locale)}</span>
                            <ArrowRight size={13} />
                          </button>
                        </li>
                      ))
                    : activeTracks.map((track) => {
                        const trackRegions = visibleRegions.filter(
                          (region) => region.id !== "unmapped" && region.track === track.id,
                        );
                        return (
                          <li className="universe-sidebar-track-group" key={track.id}>
                            <div
                              className="universe-sidebar-track-title"
                              style={{ "--track-accent": track.accent } as CSSProperties}
                            >
                              <i aria-hidden="true" />
                              {track[localeKey]}
                            </div>
                            <ul>
                              {trackRegions.map((region) => {
                                const count = regionalStars.get(region.id)?.length ?? 0;
                                return (
                                  <li key={region.id}>
                                    <button
                                      className="text-button"
                                      type="button"
                                      onClick={() => choose({ region: region.id })}
                                    >
                                      <span>
                                        {region[localeKey]}
                                        {count > 0 && <small className="universe-list-count">{count}</small>}
                                      </span>
                                      <ArrowRight size={13} />
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          </li>
                        );
                      })}
                </ul>
              </div>
            )}
          </aside>
        </div>

        {canUseAgent && !isLoading && !error && (
          <UniverseCoach
            activePath={activeSavedPath}
            activeNodes={allRegions}
            onFrontier={() => {
              void reloadUniverseState();
              setHighlightAiPath(true);
            }}
            onPathChange={setAiPathIds}
            onPathGenerated={(generatedPath, allSaved) => {
              setPathsState((current) =>
                current ? { ...current, saved_paths: allSaved } : current,
              );
              setSelectedSavedPathId(generatedPath.id);
              setAiPathIds(generatedPath.steps.map((step) => step.node_id));
              setHighlightAiPath(true);
              setNotice(
                zh
                  ? `已生成并保存路线「${generatedPath.title_zh}」，上方星图已同步高亮。`
                  : `Generated and saved "${generatedPath.title_en}" and highlighted it on the atlas.`,
              );
            }}
            onExplore={(targetId) => {
              setQuery("");
              setActiveTrack("all");
              choose({ region: targetId });
            }}
            onDraftTopic={(topicLabel) => startAuthoringFor(topicLabel)}
          />
        )}

        {!!notice && (
          <p className="universe-status-toast" role="status">
            {notice}
          </p>
        )}

        {isOrganizerOpen && (
          <UniverseOrganizer
            hasCustomLayout={Boolean(customLayout)}
            onClose={() => setIsOrganizerOpen(false)}
            onApplied={async (syncedCategories) => {
              await reloadUniverseState();
              if (syncedCategories) {
                await refresh();
              }
              setActiveTrack("all");
              setNotice(
                syncedCategories
                  ? zh
                    ? "已按你的真实分类更新题目宇宙，并同步了分类顺序。"
                    : "Updated Problem Universe from your categories and synced Category order."
                  : zh
                    ? "已按你的真实分类更新题目宇宙。"
                    : "Updated Problem Universe from your categories.",
              );
            }}
            onReset={async () => {
              await reloadUniverseState();
              setActiveTrack("all");
              setNotice(zh ? "已恢复为默认内置图谱。" : "Restored default curated atlas.");
            }}
          />
        )}

        {!!authoringPrompt && (
          <ProblemAgent
            initialPrompt={authoringPrompt}
            similarTo={star?.task.id}
            onClose={() => setAuthoringPrompt("")}
            onImported={(report) => {
              setAuthoringPrompt("");
              setNotice(zh ? `已导入 ${report.added} 道题。` : `Imported ${report.added} problem(s).`);
              void refresh().catch(() => undefined);
            }}
          />
        )}
      </div>
    </main>
  );
}
