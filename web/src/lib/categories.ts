import type { Category, CategoryKind, Task } from "./api";

type CategoryLabel = (category: Category) => string;

const LAYER_RANK: Record<CategoryKind, number> = {
  domain: 0,
  topic: 1,
  track: 2,
};

export function categoryKind(category: Pick<Category, "kind" | "parent_id">): CategoryKind {
  if (category.kind === "domain" || category.kind === "topic" || category.kind === "track") {
    return category.kind;
  }
  return category.parent_id ? "topic" : "domain";
}

export function categoryTagClass(category: Pick<Category, "kind" | "parent_id">, extra = ""): string {
  const base = `tag tag-kind-${categoryKind(category)}`;
  return extra ? `${base} ${extra}` : base;
}

export function sortCategoriesByLayer(categories: Category[]): Category[] {
  return [...categories].sort((left, right) => LAYER_RANK[categoryKind(left)] - LAYER_RANK[categoryKind(right)]);
}

export function hasSameCategoryOrder(first: Category[], second: Category[]) {
  return first.length === second.length && first.every(({ id }, index) => id === second[index].id);
}

export function findCategories(categories: Category[], query: string, label: CategoryLabel) {
  const search = query.trim().normalize("NFKC").toLocaleLowerCase();
  if (!search) return categories;
  return categories.filter((category) =>
    [label(category), category.name, category.name_zh, category.name_en]
      .some((value) => value?.normalize("NFKC").toLocaleLowerCase().includes(search)),
  );
}

export type DomainCategoryGroup = {
  category: Category;
  children: Category[];
};

export type GroupedCategories = {
  domains: DomainCategoryGroup[];
  orphanTopics: Category[];
  tracks: Category[];
};

export function groupCategoriesByLayer(categories: Category[]): GroupedCategories {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const childrenByParent = new Map<string, Category[]>();
  const topDomains: Category[] = [];
  const orphanTopics: Category[] = [];
  const tracks: Category[] = [];

  for (const category of categories) {
    const parentId = category.parent_id && byId.has(category.parent_id) ? category.parent_id : null;
    if (parentId) {
      const list = childrenByParent.get(parentId) ?? [];
      list.push(category);
      childrenByParent.set(parentId, list);
      continue;
    }
    const kind = categoryKind(category);
    if (kind === "track") tracks.push(category);
    else if (kind === "topic") orphanTopics.push(category);
    else topDomains.push(category);
  }

  return {
    domains: topDomains.map((category) => ({
      category,
      children: childrenByParent.get(category.id) ?? [],
    })),
    orphanTopics,
    tracks,
  };
}

export function matchingCategoryIds(categories: Category[], selectedId: string): Set<string> {
  const ids = new Set<string>([selectedId]);
  for (const category of categories) {
    if (category.parent_id === selectedId) ids.add(category.id);
  }
  return ids;
}

export function countCategoryProblems(tasks: Task[], categories?: Category[]) {
  const counts = new Map<string, { total: number; solved: number }>();
  const parentByChild = new Map<string, string>();
  if (categories) {
    const validIds = new Set<string>();
    for (const category of categories) validIds.add(category.id);
    for (const category of categories) {
      if (category.parent_id && validIds.has(category.parent_id)) {
        parentByChild.set(category.id, category.parent_id);
      }
    }
  }

  const hasHierarchy = parentByChild.size > 0;
  for (const task of tasks) {
    const ids = task.category_ids;
    const len = ids.length;
    if (len === 0) continue;
    const isSolved = task.progress.status === "solved";
    if (!hasHierarchy) {
      for (let index = 0; index < len; index++) {
        const id = ids[index];
        const count = counts.get(id);
        if (count) {
          count.total++;
          if (isSolved) count.solved++;
        } else {
          counts.set(id, { total: 1, solved: isSolved ? 1 : 0 });
        }
      }
      continue;
    }
    if (len === 1) {
      const id = ids[0];
      const count = counts.get(id);
      if (count) {
        count.total++;
        if (isSolved) count.solved++;
      } else {
        counts.set(id, { total: 1, solved: isSolved ? 1 : 0 });
      }
      const parentId = parentByChild.get(id);
      if (parentId && parentId !== id) {
        const parentCount = counts.get(parentId);
        if (parentCount) {
          parentCount.total++;
          if (isSolved) parentCount.solved++;
        } else {
          counts.set(parentId, { total: 1, solved: isSolved ? 1 : 0 });
        }
      }
      continue;
    }
    const effectiveIds = new Set<string>();
    for (let index = 0; index < len; index++) {
      const id = ids[index];
      effectiveIds.add(id);
      const parentId = parentByChild.get(id);
      if (parentId) effectiveIds.add(parentId);
    }
    for (const id of effectiveIds) {
      const count = counts.get(id);
      if (count) {
        count.total++;
        if (isSolved) count.solved++;
      } else {
        counts.set(id, { total: 1, solved: isSolved ? 1 : 0 });
      }
    }
  }
  return counts;
}

function normalizeTopicKey(label: string): string {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s/·\-_|、,，()（）]+/g, "");
}

function splitTopicSegments(label: string): string[] {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .split(/[\s/·\-_|、,，与和及]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Deduplicate overlapping sub-topics within a single domain when generating Web AI prompts.
 * Example: collapses shadow short tags like `二叉树` when `二叉树与树结构` exists in the same domain,
 * or `DFS` when `DFS / BFS 与回溯` exists, keeping the richer canonical sub-topic so AI classifies consistently.
 */
export function selectCanonicalTopicsForPrompt(
  topics: Category[],
  label: CategoryLabel,
  counts?: Map<string, { total: number; solved: number }>,
): Category[] {
  const ranked = [...topics].sort((a, b) => {
    const labelA = label(a).trim();
    const labelB = label(b).trim();
    const countA = counts?.get(a.id)?.total ?? 0;
    const countB = counts?.get(b.id)?.total ?? 0;
    // Prefer richer composite labels first when checking subsumption, breaking ties by task count
    if (labelB.length !== labelA.length) return labelB.length - labelA.length;
    if (countB !== countA) return countB - countA;
    return labelA.localeCompare(labelB);
  });

  const kept: Array<{ cat: Category; norm: string; segs: string[]; count: number }> = [];
  for (const cat of ranked) {
    const raw = label(cat).trim();
    const norm = normalizeTopicKey(raw);
    if (!norm) continue;
    const segs = splitTopicSegments(raw);
    const count = counts?.get(cat.id)?.total ?? 0;

    const shadowed = kept.some((existing) => {
      if (existing.norm === norm) return true;
      // If this shorter topic is already a complete segment or strict prefix of a richer canonical topic
      // in the same domain (e.g. `DFS` inside `DFS / BFS 与回溯`, `二叉树` inside `二叉树与树结构`),
      // suppress the redundant narrower duplicate unless it overwhelmingly dominates in problem count.
      const isContained =
        existing.segs.includes(norm) ||
        (norm.length >= 2 && existing.norm.startsWith(norm) && existing.norm.length > norm.length);
      if (!isContained) return false;
      return count <= Math.max(existing.count, 2);
    });

    if (!shadowed) {
      kept.push({ cat, norm, segs, count });
    }
  }

  return kept
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return label(a.cat).localeCompare(label(b.cat));
    })
    .map((item) => item.cat);
}
