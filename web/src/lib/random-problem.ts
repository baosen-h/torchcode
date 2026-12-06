export function pickRandomProblem<T extends { id: string }>(tasks: readonly T[], seed: number, previousId?: string) {
  const previousIndex = tasks.findIndex((task) => task.id === previousId);
  const excludesPrevious = tasks.length > 1 && previousIndex >= 0;
  const available = tasks.length - Number(excludesPrevious);
  const index = Math.floor(seed / 2 ** 32 * available);
  return tasks[excludesPrevious && index >= previousIndex ? index + 1 : index];
}

export function pickFreshProblem<
  T extends { id: string; progress?: { status?: string; last_opened_at?: string | null } },
>(tasks: readonly T[], seed: number, previousId?: string) {
  const unseen = tasks.filter((task) => task.progress?.status === "todo" && !task.progress?.last_opened_at);
  if (unseen.length > 1 || (unseen.length === 1 && unseen[0].id !== previousId)) {
    return pickRandomProblem(unseen, seed, previousId);
  }
  const unsolved = tasks.filter((task) => task.progress?.status !== "solved");
  if (unsolved.length > 1 || (unsolved.length === 1 && unsolved[0].id !== previousId)) {
    return pickRandomProblem(unsolved, seed, previousId);
  }
  return pickRandomProblem(tasks, seed, previousId);
}
