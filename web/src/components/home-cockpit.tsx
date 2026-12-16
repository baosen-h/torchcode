"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Check,
  Circle,
  Clock3,
  Cpu,
  Files,
  Flame,
  FolderKanban,
  Grid2x2,
  Layers,
  Play,
  Sparkles,
} from "lucide-react";
import { type Library, problemTitle } from "@/lib/api";
import { countCategoryProblems, groupCategoriesByLayer } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { studyPlanPath } from "@/lib/study-plans";
import { useLibrary } from "./library-provider";
import { DifficultyBadge } from "./ui";
import { RadialProgressRing } from "./ui/haulix-widgets";

export function HomeCockpit({ initialLibrary = null }: { initialLibrary?: Library | null }) {
  const { t, locale, categoryLabel } = useLanguage();
  const zh = locale === "zh-CN";
  const {
    tasks: liveTasks,
    categories: liveCategories,
    study_plans: liveStudyPlans,
    isLoading: libraryLoading,
    seedLibrary,
  } = useLibrary();

  useEffect(() => {
    if (initialLibrary) seedLibrary(initialLibrary);
  }, [initialLibrary, seedLibrary]);

  const tasks = useMemo(
    () => (liveTasks.length || !libraryLoading ? liveTasks : (initialLibrary?.tasks ?? [])),
    [liveTasks, libraryLoading, initialLibrary],
  );
  const categories = useMemo(
    () => (liveCategories.length || !libraryLoading ? liveCategories : (initialLibrary?.categories ?? [])),
    [liveCategories, libraryLoading, initialLibrary],
  );
  const studyPlans = useMemo(
    () => (liveStudyPlans?.length || !libraryLoading ? (liveStudyPlans ?? []) : (initialLibrary?.study_plans ?? [])),
    [liveStudyPlans, libraryLoading, initialLibrary],
  );

  const courseTaskIds = useMemo(() => {
    const course = studyPlans.find((plan) => plan.id === "torchcode-from-zero");
    return new Set((course?.items ?? []).map((item) => item.task_id));
  }, [studyPlans]);

  const mlTasks = useMemo(
    () => (courseTaskIds.size ? tasks.filter((task) => !courseTaskIds.has(task.id)) : tasks),
    [tasks, courseTaskIds],
  );

  const stats = useMemo(() => {
    let solved = 0;
    let attempted = 0;
    let custom = 0;
    for (const task of mlTasks) {
      if (task.progress.status === "solved") solved++;
      else if (task.progress.status === "attempted") attempted++;
      if (task.source === "custom") custom++;
    }
    const pct = mlTasks.length ? Math.round((solved / mlTasks.length) * 100) : 0;
    return { total: mlTasks.length, solved, attempted, custom, pct };
  }, [mlTasks]);

  // Domain signature widget: Operator & Domain Mastery Tensor Matrix
  const domainMatrix = useMemo(() => {
    const counts = countCategoryProblems(mlTasks, categories);
    const grouped = groupCategoriesByLayer(categories);
    const items = grouped.domains
      .map(({ category }) => {
        const c = counts.get(category.id) ?? { total: 0, solved: 0 };
        const pct = c.total ? Math.round((c.solved / c.total) * 100) : 0;
        return { category, total: c.total, solved: c.solved, pct };
      })
      .filter((entry) => entry.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);
    return items;
  }, [mlTasks, categories]);

  const resumeTask = useMemo(() => {
    const inProgress = mlTasks
      .filter((task) => task.progress.status === "attempted")
      .sort((a, b) =>
        (b.progress.updated_at || b.progress.last_opened_at || "").localeCompare(
          a.progress.updated_at || a.progress.last_opened_at || "",
        ),
      );
    if (inProgress.length) return inProgress[0];
    const recentOpen = mlTasks
      .filter((task) => task.progress.status !== "solved" && task.progress.last_opened_at)
      .sort((a, b) => (b.progress.last_opened_at || "").localeCompare(a.progress.last_opened_at || ""));
    if (recentOpen.length) return recentOpen[0];
    return mlTasks.find((task) => task.progress.status !== "solved") ?? mlTasks[0] ?? null;
  }, [mlTasks]);

  const recentTasks = useMemo(() => {
    return [...mlTasks]
      .sort((a, b) => {
        const aScore = a.progress.status === "attempted" ? 2 : a.progress.last_opened_at ? 1 : 0;
        const bScore = b.progress.status === "attempted" ? 2 : b.progress.last_opened_at ? 1 : 0;
        if (aScore !== bScore) return bScore - aScore;
        return (b.progress.updated_at || b.progress.last_opened_at || b.created_at || "").localeCompare(
          a.progress.updated_at || a.progress.last_opened_at || a.created_at || "",
        );
      })
      .slice(0, 6);
  }, [mlTasks]);

  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);

  const topPlans = useMemo(() => {
    return studyPlans
      .filter((plan) => plan.category !== "daily" && plan.items.length > 0)
      .map((plan) => {
        const total = plan.items.length;
        const solved = plan.items.reduce(
          (count, item) => count + (tasksById.get(item.task_id)?.progress.status === "solved" ? 1 : 0),
          0,
        );
        const pct = total ? Math.round((solved / total) * 100) : 0;
        return { plan, total, solved, pct };
      })
      .slice(0, 4);
  }, [studyPlans, tasksById]);

  const activePlanCount = studyPlans.filter((p) => p.category !== "daily").length;
  const completedPlanCount = topPlans.filter((p) => p.pct >= 100).length;
  const customRatio = stats.total ? Math.round((stats.custom / stats.total) * 100) : 0;

  return (
    <main className="home-workspace workspace-scroll" tabIndex={0}>
      <div className="home-stack">
        <section className="home-hero" aria-label={zh ? "学习工作台总览" : "Workspace Overview"}>
          <div className="home-hero-copy">
            <span className="home-hero-kicker">
              <Flame size={13} aria-hidden="true" />
              {zh ? "TORCHCODE · PYTORCH & SYSTEMS WORKSPACE" : "TORCHCODE · PYTORCH & SYSTEMS WORKSPACE"}
            </span>
            <h1>
              {zh
                ? "从论文与算子到可运行项目，一处完成。"
                : "From papers and kernels to runnable experiments."}
            </h1>
            <p className="home-hero-sub">
              {zh
                ? "在内置与自建题库中手写 PyTorch 算子，把书架论文拆成题集与本地 WSL2 GPU 实验项目，所有进度与笔记实时同步。"
                : "Implement PyTorch kernels, annotate PDF papers on your bookshelf, and assemble solved modules into runnable local GPU experiments."}
            </p>
            <div className="home-hero-actions">
              {resumeTask ? (
                <Link className="button button-primary" href={`/problems/${encodeURIComponent(resumeTask.id)}`}>
                  <Play size={15} />
                  {resumeTask.progress.status === "attempted" ? t("继续上次练习") : t("开始今日练习")}
                </Link>
              ) : (
                <Link className="button button-primary" href="/problems">
                  <BookOpen size={15} />
                  {t("进入题库")}
                </Link>
              )}
              <Link className="button" href="/problems">
                <BookOpen size={15} />
                {t("浏览全部题库")}
              </Link>
              <Link className="button" href="/documents">
                <Files size={15} />
                {t("打开文档书架")}
              </Link>
            </div>
          </div>

          <div className="home-hero-resume">
            <div className="home-hero-resume-top">
              <RadialProgressRing percent={stats.pct} size={76} strokeWidth={5} />
              <div className="home-hero-resume-stats">
                <strong>{stats.solved} / {stats.total}</strong>
                <span>{zh ? "ML 练习总掌握度" : "Overall ML mastery"}</span>
                <span>
                  {stats.attempted > 0
                    ? (zh ? `${stats.attempted} 道题正在攻克中` : `${stats.attempted} problem(s) in progress`)
                    : (zh ? "随时挑一题继续推进" : "Pick a problem to keep momentum")}
                </span>
              </div>
            </div>
            {resumeTask && (
              <Link className="home-hero-next-card" href={`/problems/${encodeURIComponent(resumeTask.id)}`}>
                <div className="home-hero-next-meta">
                  <small>
                    {resumeTask.progress.status === "attempted"
                      ? (zh ? "继续攻克" : "Resume")
                      : (zh ? "建议下一题" : "Up next")}
                  </small>
                  <strong>{problemTitle(resumeTask, locale)}</strong>
                </div>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
          </div>
        </section>

        <section className="home-metrics-grid" aria-label={zh ? "核心指标" : "Key Metrics"}>
          <Link className="home-metric-card" href="/problems?status=solved">
            <div className="home-metric-head">
              <span>{t("已解")}</span>
              <span className="home-metric-chip is-mint">{stats.pct}%</span>
            </div>
            <div className="home-metric-main">
              <span className="home-metric-num">{stats.solved}</span>
              <span className="home-metric-denom">/ {stats.total}</span>
            </div>
            <div className="home-metric-bar" aria-hidden="true">
              <div className="home-metric-bar-fill is-mint" style={{ width: `${stats.pct}%` }} />
            </div>
          </Link>
          <Link className="home-metric-card" href="/problems?status=attempted">
            <div className="home-metric-head">
              <span>{t("进行中")}</span>
              <span className="home-metric-chip is-amber">{zh ? "草稿" : "Active"}</span>
            </div>
            <div className="home-metric-main">
              <span className="home-metric-num">{stats.attempted}</span>
              <span className="home-metric-foot">{zh ? "近期打开或已有代码" : "Drafted or opened"}</span>
            </div>
            <div className="home-metric-bar" aria-hidden="true">
              <div
                className="home-metric-bar-fill is-amber"
                style={{ width: `${Math.min(100, stats.attempted * 14)}%` }}
              />
            </div>
          </Link>
          <Link className="home-metric-card" href="/study-plans">
            <div className="home-metric-head">
              <span>{t("题集")}</span>
              <span className="home-metric-chip">{zh ? `${completedPlanCount} 已满` : `${completedPlanCount} done`}</span>
            </div>
            <div className="home-metric-main">
              <span className="home-metric-num">{activePlanCount}</span>
              <span className="home-metric-foot">{zh ? "按专题系统推进" : "Structured roadmaps"}</span>
            </div>
            <div className="home-metric-bar" aria-hidden="true">
              <div
                className="home-metric-bar-fill"
                style={{ width: `${activePlanCount ? Math.round((completedPlanCount / activePlanCount) * 100) : 0}%` }}
              />
            </div>
          </Link>
          <Link className="home-metric-card" href="/problems?source=custom">
            <div className="home-metric-head">
              <span>{t("我的问题")}</span>
              <span className="home-metric-chip">{customRatio}%</span>
            </div>
            <div className="home-metric-main">
              <span className="home-metric-num">{stats.custom}</span>
              <span className="home-metric-foot">{zh ? "自建与论文拆解" : "Custom & paper tasks"}</span>
            </div>
            <div className="home-metric-bar" aria-hidden="true">
              <div className="home-metric-bar-fill" style={{ width: `${customRatio}%` }} />
            </div>
          </Link>
        </section>

        <div className="home-bento-grid">
          <div className="home-stack">
            <section className="home-panel" aria-label={zh ? "近期练习队列" : "Recent Practice Queue"}>
              <div className="home-panel-head">
                <h2><BookOpen size={16} aria-hidden="true" />{zh ? "近期练习与快速续做" : "Jump Back Into Practice"}</h2>
                <Link href="/problems">{zh ? "全部题库" : "All problems"}<ArrowRight size={14} /></Link>
              </div>
              <div className="home-task-list">
                {recentTasks.map((task) => (
                  <Link
                    key={task.id}
                    href={`/problems/${encodeURIComponent(task.id)}`}
                    className="home-task-row"
                  >
                    <span className={`status-${task.progress.status}`} aria-hidden="true">
                      {task.progress.status === "solved"
                        ? <Check size={16} />
                        : task.progress.status === "attempted"
                          ? <Clock3 size={15} />
                          : <Circle size={15} />}
                    </span>
                    <span className="home-task-title">{problemTitle(task, locale)}</span>
                    <DifficultyBadge difficulty={task.difficulty} />
                    <ArrowRight size={14} className="muted" aria-hidden="true" />
                  </Link>
                ))}
              </div>
            </section>

            {domainMatrix.length > 0 && (
              <section className="home-panel" aria-label={t("算子与领域掌握矩阵")}>
                <div className="home-panel-head">
                  <h2><Grid2x2 size={16} aria-hidden="true" />{t("算子与领域掌握矩阵")}</h2>
                  <Link href="/categories">{zh ? "管理领域" : "Categories"}<ArrowRight size={14} /></Link>
                </div>
                <div className="home-tensor-matrix">
                  {domainMatrix.map(({ category, total, solved, pct }) => {
                    const filledCells = Math.round((pct / 100) * 8);
                    return (
                      <Link
                        key={category.id}
                        href={`/problems?category=${encodeURIComponent(category.id)}`}
                        className="home-tensor-cell-card"
                      >
                        <div className="home-tensor-cell-head">
                          <strong>{categoryLabel(category)}</strong>
                          <span>{solved}/{total}</span>
                        </div>
                        <div className="home-tensor-blocks" aria-hidden="true">
                          {Array.from({ length: 8 }).map((_, idx) => (
                            <i
                              key={idx}
                              className={
                                idx < filledCells
                                  ? (pct >= 100 ? "is-mint" : pct >= 75 ? "is-ember" : "is-slate")
                                  : ""
                              }
                            />
                          ))}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          <div className="home-stack">
            {topPlans.length > 0 && (
              <section className="home-panel" aria-label={zh ? "题集进度" : "Study Plan Progress"}>
                <div className="home-panel-head">
                  <h2><Layers size={16} aria-hidden="true" />{zh ? "活跃题集进度" : "Study Plans"}</h2>
                  <Link href="/study-plans">{zh ? "全部题集" : "All plans"}<ArrowRight size={14} /></Link>
                </div>
                <div className="home-plan-list">
                  {topPlans.map(({ plan, total, solved, pct }) => (
                    <Link key={plan.id} href={studyPlanPath(plan.id)} className="home-plan-row">
                      <div className="home-plan-copy">
                        <strong>{(locale === "en" && plan.title_en) || plan.title}</strong>
                        <small>{zh ? `已完成 ${solved} / ${total} 题` : `${solved} / ${total} solved`}</small>
                      </div>
                      <RadialProgressRing percent={pct} size={46} strokeWidth={3.5} />
                    </Link>
                  ))}
                </div>
              </section>
            )}

            <section className="home-panel" aria-label={zh ? "工作区直达" : "Workspace Modules"}>
              <div className="home-panel-head">
                <h2><Cpu size={16} aria-hidden="true" />{zh ? "工作区直达" : "Workspace Modules"}</h2>
              </div>
              <div className="home-shortcuts-grid">
                <Link href="/projects" className="home-shortcut-card">
                  <span className="home-shortcut-icon"><FolderKanban size={17} /></span>
                  <strong>{t("项目库")}</strong>
                  <small>{zh ? "将已做题目与外部仓库拼装为可本地 WSL2 运行的实验项目" : "Assemble modules into runnable local WSL2 GPU projects"}</small>
                </Link>
                <Link href="/documents" className="home-shortcut-card">
                  <span className="home-shortcut-icon"><Files size={17} /></span>
                  <strong>{t("文档")}</strong>
                  <small>{zh ? "PDF 书架、画笔批注、答题区插入与 Web AI 跨页精读" : "PDF bookshelf, drawing, answer areas & Web AI reading"}</small>
                </Link>
                <Link href="/architecture" className="home-shortcut-card">
                  <span className="home-shortcut-icon"><Sparkles size={17} /></span>
                  <strong>{t("网站架构")}</strong>
                  <small>{zh ? "查看系统请求链路、数据库设计与每版性能实测数据" : "Inspect system graph, database schema & live benchmarks"}</small>
                </Link>
                <Link href="/environments" className="home-shortcut-card">
                  <span className="home-shortcut-icon"><Cpu size={17} /></span>
                  <strong>{t("运行环境")}</strong>
                  <small>{zh ? "检测 PyTorch / CUDA / WSL2 Python 解释器状态" : "Verify PyTorch, CUDA & WSL2 Python runtime status"}</small>
                </Link>
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
