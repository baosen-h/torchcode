import type { Library, Progress } from "./api";

function reuseEntries<T>(previous: T[], incoming: T[], identify: (entry: T) => string): T[] {
  const existing = new Map(previous.map((entry) => [identify(entry), entry]));
  const entries = incoming.map((entry) => {
    const old = existing.get(identify(entry));
    return old && JSON.stringify(old) === JSON.stringify(entry) ? old : entry;
  });
  return entries.length === previous.length && entries.every((entry, index) => entry === previous[index]) ? previous : entries;
}

export function reconcileLibrary(previous: Library, incoming: Library): Library {
  if (previous.database_id !== incoming.database_id) return incoming;
  const previousTasks = new Map(previous.tasks.map((task) => [task.id, task]));
  const incomingTasks = incoming.tasks.map((task) => {
    const old = previousTasks.get(task.id);
    if (!old) return task;
    const hasNewerProgress = Date.parse(old.progress.updated_at) > (Date.parse(task.progress.updated_at) || 0);
    const hasNewerVisit = (old.progress.last_opened_at ?? "") > (task.progress.last_opened_at ?? "");
    if (!hasNewerProgress && !hasNewerVisit) return task;
    return { ...task, progress: { ...(hasNewerProgress ? old.progress : task.progress),
      last_opened_at: hasNewerVisit ? old.progress.last_opened_at : task.progress.last_opened_at } };
  });
  const categories = reuseEntries(previous.categories, incoming.categories, (entry) => entry.id);
  const tasks = reuseEntries(previous.tasks, incomingTasks, (entry) => entry.id);
  const study_plans = reuseEntries(previous.study_plans ?? [], incoming.study_plans ?? [], (entry) => entry.id);
  const learning_reviews = reuseEntries(previous.learning_reviews ?? [], incoming.learning_reviews ?? [], (entry) => entry.task_id);
  if (categories === previous.categories && tasks === previous.tasks && study_plans === previous.study_plans
    && learning_reviews === previous.learning_reviews && previous.api_version === incoming.api_version) return previous;
  return { ...incoming, categories, tasks, study_plans, learning_reviews };
}

export function withTaskProgress(library: Library, taskId: string, patch: Partial<Progress>): Library {
  const current = library.tasks.find((task) => task.id === taskId);
  if (!current) return library;
  if (patch.updated_at && Date.parse(patch.updated_at) < (Date.parse(current.progress.updated_at) || 0)) return library;
  const progress = { ...current.progress };
  for (const key of Object.keys(progress) as (keyof Progress)[]) {
    if (patch[key] !== undefined) Object.assign(progress, { [key]: patch[key] });
  }
  if (JSON.stringify(progress) === JSON.stringify(current.progress)) return library;
  return { ...library, tasks: library.tasks.map((task) => task.id === taskId ? { ...task, progress } : task) };
}
