import type { Category, Task } from "./api";

type CategoryLabel = (category: Category) => string;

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

export function countCategoryProblems(tasks: Task[]) {
  const counts = new Map<string, { total: number; solved: number }>();
  for (const task of tasks) {
    for (const id of task.category_ids) {
      const count = counts.get(id) ?? { total: 0, solved: 0 };
      count.total++;
      if (task.progress.status === "solved") count.solved++;
      counts.set(id, count);
    }
  }
  return counts;
}
