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
    const validIds = new Set(categories.map((category) => category.id));
    for (const category of categories) {
      if (category.parent_id && validIds.has(category.parent_id)) {
        parentByChild.set(category.id, category.parent_id);
      }
    }
  }

  for (const task of tasks) {
    const effectiveIds = new Set<string>();
    for (const id of task.category_ids) {
      effectiveIds.add(id);
      const parentId = parentByChild.get(id);
      if (parentId) effectiveIds.add(parentId);
    }
    for (const id of effectiveIds) {
      const count = counts.get(id) ?? { total: 0, solved: 0 };
      count.total++;
      if (task.progress.status === "solved") count.solved++;
      counts.set(id, count);
    }
  }
  return counts;
}
