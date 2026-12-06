export function studyPlanPath(id: string) {
  return `/study-plans/${encodeURIComponent(id)}`;
}

export function studyProblemPath(id: string, planPath: string) {
  return `/problems/${encodeURIComponent(id)}?returnTo=${encodeURIComponent(planPath)}`;
}
