import type { LearningReview, Task } from "./api";

export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatmapDay {
  date: string;
  count: number;
  level: HeatmapLevel;
  isFuture: boolean;
}

export interface HeatmapWeek {
  days: HeatmapDay[];
  monthLabel: string;
}

export interface PracticeHeatmapData {
  weeks: HeatmapWeek[];
  totalEvents: number;
  activeDays: number;
  currentStreak: number;
  maxDaily: number;
}

const MONTH_LABELS_ZH = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
const MONTH_LABELS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseDayKey(iso: string | null | undefined): string | null {
  if (!iso || typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (trimmed.length < 10) return null;
  const day = trimmed.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return day;
}

function parseUtcDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addUtcDays(date: Date, delta: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + delta);
  return next;
}

export function activityLevelForCount(count: number, maxDaily: number): HeatmapLevel {
  if (count <= 0) return 0;
  if (maxDaily <= 4) {
    if (count === 1) return 1;
    if (count === 2) return 2;
    if (count === 3) return 3;
    return 4;
  }
  const ratio = count / maxDaily;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function buildPracticeHeatmap(
  tasks: Task[],
  reviews: LearningReview[] = [],
  anchorIsoDate: string,
  weeksCount = 26,
  locale: "zh-CN" | "en" = "zh-CN",
): PracticeHeatmapData {
  const safeAnchor = parseDayKey(anchorIsoDate) ?? "2026-12-16";
  const anchorDate = parseUtcDate(safeAnchor);
  const counts = new Map<string, number>();

  for (const task of tasks) {
    const taskDays = new Map<string, number>();
    const solvedDay = parseDayKey(task.progress?.solved_at);
    if (solvedDay) taskDays.set(solvedDay, 2);

    const activityDays = [
      parseDayKey(task.progress?.draft_updated_at),
      parseDayKey(task.progress?.updated_at),
      parseDayKey(task.progress?.last_opened_at),
      task.source === "custom" ? parseDayKey(task.created_at) : null,
    ];
    for (const day of activityDays) {
      if (day && !taskDays.has(day)) taskDays.set(day, 1);
    }

    for (const [day, weight] of taskDays.entries()) {
      counts.set(day, (counts.get(day) ?? 0) + weight);
    }
  }

  const seenReview = new Set<string>();
  for (const review of reviews) {
    const day = parseDayKey(review.reviewed_at);
    if (!day) continue;
    const key = `${review.task_id}:${day}`;
    if (seenReview.has(key)) continue;
    seenReview.add(key);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }

  // Align grid to Sunday..Saturday columns ending on the week containing anchorDate.
  const endOfAnchorWeek = addUtcDays(anchorDate, 6 - anchorDate.getUTCDay());
  const totalCols = Math.max(8, weeksCount);
  const startDay = addUtcDays(endOfAnchorWeek, -(totalCols * 7 - 1));

  let totalEvents = 0;
  let activeDays = 0;
  let maxDaily = 0;
  const rawWeeks: { days: { date: string; count: number; isFuture: boolean }[]; firstMonth: number }[] = [];

  for (let w = 0; w < totalCols; w++) {
    const days: { date: string; count: number; isFuture: boolean }[] = [];
    let firstMonth = -1;
    for (let d = 0; d < 7; d++) {
      const current = addUtcDays(startDay, w * 7 + d);
      const iso = formatUtcDate(current);
      const isFuture = iso > safeAnchor;
      const count = isFuture ? 0 : (counts.get(iso) ?? 0);
      if (firstMonth === -1) firstMonth = current.getUTCMonth();
      if (!isFuture && count > 0) {
        totalEvents += count;
        activeDays += 1;
        if (count > maxDaily) maxDaily = count;
      }
      days.push({ date: iso, count, isFuture });
    }
    rawWeeks.push({ days, firstMonth });
  }

  // Compute current consecutive practice streak ending on anchorDate or yesterday.
  let currentStreak = 0;
  let cursor = anchorDate;
  if ((counts.get(safeAnchor) ?? 0) === 0) {
    cursor = addUtcDays(anchorDate, -1);
  }
  while ((counts.get(formatUtcDate(cursor)) ?? 0) > 0 && currentStreak < 366) {
    currentStreak += 1;
    cursor = addUtcDays(cursor, -1);
  }

  const monthLabels = locale === "en" ? MONTH_LABELS_EN : MONTH_LABELS_ZH;
  let prevMonth = -1;
  const weeks: HeatmapWeek[] = rawWeeks.map((week, idx) => {
    const showLabel = week.firstMonth !== prevMonth && (idx > 0 || totalCols <= 12 || week.days[0].date.endsWith("-01"));
    const label = idx === 0 || showLabel ? monthLabels[week.firstMonth] : "";
    prevMonth = week.firstMonth;
    return {
      monthLabel: label,
      days: week.days.map((day) => ({
        date: day.date,
        count: day.count,
        level: activityLevelForCount(day.count, maxDaily),
        isFuture: day.isFuture,
      })),
    };
  });

  return { weeks, totalEvents, activeDays, currentStreak, maxDaily };
}
