import catalog from "./universe-map.json";
import type { Category, LearningReview, Task } from "./api";

export type TrackId = string;
export type TrackInfo = {
  id: TrackId;
  zh: string;
  en: string;
  accent: string;
  summary_zh: string;
  summary_en: string;
};
export type RegionMeta = { track: TrackId; stage: number; zh: string; en: string };
export type EdgeKind = "progression" | "bridge" | "proposal";
export type EdgeReason = { kind: EdgeKind; zh: string; en: string };
export type Region = {
  id: string;
  zh: string;
  en: string;
  x: number;
  y: number;
  matcher: RegExp | null;
  track: TrackId;
  stage: number;
  summaryZh: string;
  summaryEn: string;
  categoryId?: string | null;
  isProposed?: boolean;
};
export type ProposedRegion = {
  id: string;
  zh: string;
  en: string;
  x: number;
  y: number;
  track?: TrackId;
  stage?: number;
  reason?: string;
};
export type TopicGraph = {
  edges: string[][];
  frontier_edges: string[][];
  recommended: string[];
  proposed_regions?: ProposedRegion[];
  proposed_edges?: string[][];
};
export type UniversePathNode = {
  id: string;
  zh: string;
  en: string;
  track_id: string;
  kind: "category" | "frontier";
  category_id?: string | null;
  summary_zh: string;
  summary_en: string;
};
export type UniversePathEdge = {
  source: string;
  target: string;
  kind: "progression" | "bridge";
  reason_zh: string;
  reason_en: string;
};
export type UniverseLayout = {
  version: number;
  source_mode: "categories" | "custom";
  updated_at: string;
  tracks: TrackInfo[];
  nodes: UniversePathNode[];
  edges: UniversePathEdge[];
};
export type LearningPathStep = {
  node_id: string;
  title_zh: string;
  title_en: string;
  mode: "deepen" | "explore";
  reason: string;
  why_now: string;
  anchor_node_ids: string[];
  prerequisites: string[];
  probe: string;
  pass_condition: string;
};
export type SavedLearningPath = {
  id: string;
  title_zh: string;
  title_en: string;
  vibe: string;
  goal: string;
  summary: string;
  created_at: string;
  steps: LearningPathStep[];
};
export type UniversePathsPayload = {
  layout: UniverseLayout | null;
  saved_paths: SavedLearningPath[];
  categories_revision: string;
};
export type Evidence = "recall" | "tests" | "guided" | "manual" | "unseen";
export type Star = {
  task: Task;
  regionId: string;
  topics: number[];
  tags: string[];
  x: number;
  y: number;
  evidence: Evidence;
};
export type RegionProgress = {
  total: number;
  verified: number;
  active: number;
  unseen: number;
};
export type DirectedConnection = {
  source: string;
  target: string;
  kind: EdgeKind;
  isPlanned: boolean;
  reasonZh: string;
  reasonEn: string;
};

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const SIMILARITY_TOPIC_WEIGHT = 5;
const SIMILARITY_REGION_WEIGHT = 2;
const SIMILARITY_TAG_WEIGHT = 2;
const SIMILARITY_MIN_SCORE = 4;
const SIMILARITY_LIMIT = 4;
const MAX_STAR_PLACEMENT_ATTEMPTS = 100;

const rawRegionMeta = catalog.region_meta as Record<string, RegionMeta>;
const rawEdgeReasons = catalog.edge_reasons as Record<string, EdgeReason>;

export const tracks = catalog.tracks as TrackInfo[];
export const trackById = new Map(tracks.map((track) => [track.id, track]));

export const regions: Region[] = catalog.regions.map(([id, zh, en, x, y, pattern]) => {
  const regionId = String(id);
  const metadata = rawRegionMeta[regionId] ?? { track: "systems", stage: 4, zh: "", en: "" };
  return {
    id: regionId,
    zh: String(zh),
    en: String(en),
    x: Number(x),
    y: Number(y),
    matcher: pattern ? new RegExp(String(pattern), "giu") : null,
    track: metadata.track,
    stage: metadata.stage,
    summaryZh: metadata.zh,
    summaryEn: metadata.en,
  };
});

export const regionById = new Map(regions.map((region) => [region.id, region]));
export const { references, frontier_edges: frontierEdges } = catalog;

const topicAliases = [
  /树形|换根|tree dp|reroot|tree matching/iu,
  /背包|knapsack/iu,
  /最短路|shortest path|dijkstra/iu,
  /dfs|bfs|深度优先|广度优先|迷宫|flood fill/iu,
  /线段树|segment tree|fenwick|树状数组/iu,
  /广播|broadcast/iu,
  /注意力|attention/iu,
  /adamw?|优化器|optimizer/iu,
  /分词|tokeniz|bpe/iu,
  /检索|retrieval|\brag\b/iu,
  /向量|embedding/iu,
  /模型.*超时|first.text|model.*timeout/iu,
  /工具调用|tool call|\bmcp\b/iu,
  /sqlite|事务|transaction/iu,
  /区间.*读取|byte range|blob/iu,
  /前缀和|prefix sum/iu,
  /二分|binary search/iu,
  /幂等|idempot|deduplicat/iu,
];

function classify(title: string, tags: string[]): string {
  if (/树形\s*DP|换根|tree DP|reroot|tree matching/iu.test(title)) {
    return "tree-dp";
  }
  const categoriesText = tags.join(" ");
  const rankedRegions = regions.map((region) => ({
    id: region.id,
    score: region.matcher
      ? [...title.matchAll(region.matcher)].length * 3 + [...categoriesText.matchAll(region.matcher)].length
      : 0,
  }));
  return rankedRegions.toSorted((left, right) => right.score - left.score).find((region) => region.score > 0)?.id ?? "unmapped";
}

function resolveEvidence(task: Task, review: LearningReview | undefined): Evidence {
  if (review?.rating === "independent") return "recall";
  if (review?.rating === "guided" || review?.rating === "again") return "guided";
  if (task.progress.status === "solved" && task.progress.completion_source === "tests") return "tests";
  if (task.progress.status === "attempted") return "guided";
  if (task.progress.status === "solved") return "manual";
  return "unseen";
}

function placeStar(x: number, y: number, placed: Star[], anchorX: number, anchorY: number) {
  for (let attempt = 0; attempt < MAX_STAR_PLACEMENT_ATTEMPTS; attempt++) {
    const radius = 0.75 * Math.sqrt(attempt);
    const nextX = Math.max(2, Math.min(98, x + radius * Math.cos(attempt * GOLDEN_ANGLE)));
    const nextY = Math.max(3, Math.min(96, y + radius * Math.sin(attempt * GOLDEN_ANGLE)));
    const isClear = placed.every((entry) => Math.hypot(entry.x - nextX, (entry.y - nextY) * 0.65) >= 1.8);
    if (isClear) return { x: nextX, y: nextY };
  }
  return { x: anchorX, y: anchorY };
}

export function buildStars(tasks: Task[], categories: Category[], reviews: LearningReview[]): Star[] {
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const reviewById = new Map(reviews.map((review) => [review.task_id, review]));
  const grouped = new Map<string, Star[]>();

  for (const task of tasks) {
    const categoryTags = task.category_ids.flatMap((id) => {
      const category = categoryById.get(id);
      return [category?.name, category?.name_zh, category?.name_en].filter((name): name is string => Boolean(name));
    });
    const combinedTitle = [task.title, task.title_zh, task.title_en].filter(Boolean).join(" ");
    const regionId = classify(combinedTitle, categoryTags);
    const topics = topicAliases.flatMap((pattern, index) => (pattern.test(combinedTitle) ? [index] : []));
    const bucket = grouped.get(regionId) ?? [];
    bucket.push({
      task,
      regionId,
      topics,
      tags: task.category_ids,
      x: 0,
      y: 0,
      evidence: resolveEvidence(task, reviewById.get(task.id)),
    });
    grouped.set(regionId, bucket);
  }

  return [...grouped].flatMap(([regionId, regionStars]) => {
    const center = regionById.get(regionId)!;
    const clusters = new Map<number, Star[]>();
    const placed: Star[] = [];
    for (const star of regionStars) {
      const primaryTopic = star.topics[0] ?? -1;
      const cluster = clusters.get(primaryTopic) ?? [];
      cluster.push(star);
      clusters.set(primaryTopic, cluster);
    }
    return [...clusters].flatMap(([topicIndex, cluster]) => {
      const offset = clusters.size > 1 ? 4.4 : 0;
      const anchorX = center.x + offset * Math.cos(topicIndex * GOLDEN_ANGLE);
      const anchorY = center.y + offset * Math.sin(topicIndex * GOLDEN_ANGLE) * 0.65;
      const orderedCluster = cluster.toSorted(
        (left, right) => left.task.problem_number - right.task.problem_number || left.task.id.localeCompare(right.task.id),
      );
      return orderedCluster.map((star, index) => {
        const radius = Math.min(6, 1.2 * Math.sqrt(index + 1));
        const candidateX = anchorX + 1.3 * radius * Math.cos(index * GOLDEN_ANGLE);
        const candidateY = anchorY + 0.75 * radius * Math.sin(index * GOLDEN_ANGLE);
        const positioned = { ...star, ...placeStar(candidateX, candidateY, placed, candidateX, candidateY) };
        placed.push(positioned);
        return positioned;
      });
    });
  });
}

export function buildStarsForLayout(
  tasks: Task[],
  categories: Category[],
  reviews: LearningReview[],
  layout: UniverseLayout | null,
): Star[] {
  if (!layout) {
    return buildStars(tasks, categories, reviews);
  }
  const reviewById = new Map(reviews.map((review) => [review.task_id, review]));
  const nodeIdByCategory = new Map<string, string>();
  for (const node of layout.nodes) {
    if (node.kind === "category") {
      nodeIdByCategory.set(node.category_id ?? node.id, node.id);
    }
  }

  return tasks.map((task) => {
    const combinedTitle = [task.title, task.title_zh, task.title_en].filter(Boolean).join(" ");
    const topics = topicAliases.flatMap((pattern, index) => (pattern.test(combinedTitle) ? [index] : []));
    const matchedNodeId =
      task.category_ids.map((categoryId) => nodeIdByCategory.get(categoryId)).find(Boolean) ?? "unmapped";
    return {
      task,
      regionId: matchedNodeId,
      topics,
      tags: task.category_ids,
      x: 50,
      y: 50,
      evidence: resolveEvidence(task, reviewById.get(task.id)),
    };
  });
}

export function computeTrackColumnDepths(
  nodes: Region[],
  edges: DirectedConnection[],
): Map<string, number> {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const incomingByNode = new Map<string, string[]>();
  for (const node of nodes) {
    incomingByNode.set(node.id, []);
  }
  for (const edge of edges) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (!sourceNode || !targetNode) continue;
    if (edge.kind === "bridge") continue;
    if (sourceNode.track !== targetNode.track) continue;
    incomingByNode.get(targetNode.id)?.push(sourceNode.id);
  }

  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  function depthOf(nodeId: string): number {
    const cached = memo.get(nodeId);
    if (cached !== undefined) return cached;
    if (visiting.has(nodeId)) return 0;
    visiting.add(nodeId);
    const parents = incomingByNode.get(nodeId) ?? [];
    const computed = parents.length === 0 ? 0 : Math.max(...parents.map((parentId) => depthOf(parentId) + 1));
    visiting.delete(nodeId);
    memo.set(nodeId, computed);
    return computed;
  }

  for (const node of nodes) {
    depthOf(node.id);
  }
  return memo;
}

export function findSimilar(star: Star, stars: Star[]) {
  return stars
    .filter((candidate) => candidate.task.id !== star.task.id)
    .map((candidate) => {
      const topicsOverlap = candidate.topics.filter((topic) => star.topics.includes(topic)).length;
      const sharesRegion = candidate.regionId === star.regionId && star.regionId !== "unmapped";
      const tagsOverlap = candidate.tags.filter((tag) => star.tags.includes(tag)).length;
      const points =
        topicsOverlap * SIMILARITY_TOPIC_WEIGHT +
        Number(sharesRegion) * SIMILARITY_REGION_WEIGHT +
        Math.min(tagsOverlap, 2) * SIMILARITY_TAG_WEIGHT;
      return { ...candidate, points, topicsOverlap, tagsOverlap };
    })
    .filter((candidate) => candidate.points >= SIMILARITY_MIN_SCORE)
    .toSorted(
      (left, right) =>
        right.points - left.points ||
        Number(right.evidence === "unseen") - Number(left.evidence === "unseen") ||
        left.task.problem_number - right.task.problem_number,
    )
    .slice(0, SIMILARITY_LIMIT);
}

export function regionEvidence(stars: Star[]) {
  return regions
    .filter((region) => region.id !== "unmapped")
    .map((region) => {
      const problems = stars.filter((star) => star.regionId === region.id);
      return {
        region: region.id,
        total: problems.length,
        recall: problems.filter((star) => star.evidence === "recall").length,
        tests: problems.filter((star) => star.evidence === "tests").length,
        guided: problems.filter((star) => star.evidence === "guided").length,
        manual: problems.filter((star) => star.evidence === "manual").length,
      };
    });
}

export function summarizeRegionProgress(stars: Star[]): RegionProgress {
  const verified = stars.filter((star) => star.evidence === "recall" || star.evidence === "tests").length;
  const active = stars.filter((star) => star.evidence === "guided" || star.evidence === "manual").length;
  const unseen = stars.length - verified - active;
  return { total: stars.length, verified, active, unseen };
}

export function describeConnection(
  source: string,
  target: string,
  isProposed: boolean,
  isPlanned: boolean,
  proposalReason?: string,
): DirectedConnection {
  const catalogReason = rawEdgeReasons[`${source}->${target}`];
  if (catalogReason) {
    return {
      source,
      target,
      kind: catalogReason.kind,
      isPlanned,
      reasonZh: catalogReason.zh,
      reasonEn: catalogReason.en,
    };
  }
  if (isProposed) {
    return {
      source,
      target,
      kind: "proposal",
      isPlanned: true,
      reasonZh: proposalReason || "AI 学习路线建议的延伸方向",
      reasonEn: proposalReason || "Suggested next exploration from your AI learning path",
    };
  }
  return {
    source,
    target,
    kind: "progression",
    isPlanned,
    reasonZh: "前置知识向进阶主题的自然延伸",
    reasonEn: "Natural progression from prerequisite to advanced topic",
  };
}

export function inferProposedTrack(anchors: string[], regionMap: Map<string, Region> = regionById): TrackId {
  for (const anchorId of anchors) {
    const anchor = regionMap.get(anchorId);
    if (anchor) return anchor.track;
  }
  return "systems";
}
