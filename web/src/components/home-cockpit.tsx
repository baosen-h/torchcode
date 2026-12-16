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
  FolderKanban,
  Layers,
  Play,
  Sparkles,
} from "lucide-react";
import { type Library, problemTitle } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { studyPlanPath } from "@/lib/study-plans";
import { useLibrary } from "./library-provider";
import { DifficultyBadge } from "./ui";
import { RadialProgressRing } from "./ui/haulix-widgets";

export function HomeCockpit({ initialLibrary = null }: { initialLibrary?: Library | null }) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const {
    tasks: liveTasks,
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

  const resumeTask = useMemo(() => {
    const inProgress = mlTasks
      .filter((task) => task.progress.status === "attempted")
      .sort((a, b) => (b.progress.updated_at || b.progress.last_opened_at || "").localeCompare(a.progress.updated_at || a.progress.last_opened_at || ""));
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

  return (
    <main className="home-workspace workspace-scroll" tabIndex={0}>
      <div className="home-stack">
        <section className="home-hero" aria-label={zh ? "学习工作台总览" : "Workspace Overview"}>
          <div className="home-hero-copy">
            <span className="home-hero-kicker">
              <Sparkles size={13} aria-hidden="true" />
              {zh ? "TorchCode · 机器学习与系统代码实战台" : "TorchCode · ML & Systems Practice Cockpit"}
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
                  {resumeTask.progress.status === "attempted"
                    ? t("继续上次练习")
                    : t("开始今日练习")}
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
              <RadialProgressRing percent={stats.pct} size={74} strokeWidth={5} />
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
            <span className="home-metric-head">
              <span>{t("已解")}</span>
              <span className="haulix-metric-dot is-mint" aria-hidden="true" />
            </span>
            <span className="home-metric-num">{stats.solved}</span>
            <span className="home-metric-foot">{zh ? `共 ${stats.total} 道核心练习` : `of ${stats.total} core problems`}</span>
          </Link>
          <Link className="home-metric-card" href="/problems?status=attempted">
            <span className="home-metric-head">
              <span>{t("进行中")}</span>
              <span className="haulix-metric-dot is-amber" aria-hidden="true" />
            </span>
            <span className="home-metric-num">{stats.attempted}</span>
            <span className="home-metric-foot">{zh ? "已有草稿或近期打开" : "Drafted or recently opened"}</span>
          </Link>
          <Link className="home-metric-card" href="/study-plans">
            <span className="home-metric-head">
              <span>{t("题集")}</span>
              <Layers size={14} aria-hidden="true" />
            </span>
            <span className="home-metric-num">{studyPlans.filter((p) => p.category !== "daily").length}</span>
            <span className="home-metric-foot">{zh ? "按主题与章节系统推进" : "Structured topic roadmaps"}</span>
          </Link>
          <Link className="home-metric-card" href="/problems?source=custom">
            <span className="home-metric-head">
              <span>{t("我的问题")}</span>
              <Sparkles size={14} aria-hidden="true" />
            </span>
            <span className="home-metric-num">{stats.custom}</span>
            <span className="home-metric-foot">{zh ? "自定义题目与论文拆解" : "Custom & paper-derived tasks"}</span>
          </Link>
        </section>

        <div className="home-bento-grid">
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
                      <RadialProgressRing percent={pct} size={44} strokeWidth={3.5} />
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
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
