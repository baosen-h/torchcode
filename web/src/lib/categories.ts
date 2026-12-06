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
