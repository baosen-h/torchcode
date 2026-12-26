"use client";

import "@/app/home.css";
import "@/app/webai-modals.css";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  Circle,
  Clock3,
  Copy,
  Cpu,
  FileText,
  FolderKanban,
  Grid2x2,
  Layers,
  Play,
  Sparkles,
  Terminal,
} from "lucide-react";
import { toast } from "sonner";
import { buildPracticeHeatmap } from "@/lib/activity-heatmap";
import { type Library, problemTitle } from "@/lib/api";
import { countCategoryProblems, groupCategoriesByLayer } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { studyPlanPath } from "@/lib/study-plans";
import { useLibrary } from "./library-provider";
import { DifficultyBadge, Modal } from "./ui";
import { RadialProgressRing } from "./ui/haulix-widgets";

const ONE_CLICK_AI_SETUP_PROMPT_ZH = `请帮我全权完成 TorchCode 网页工作台的本地安装、配置与启动（不要让我手动敲命令或排查环境）：

1. 克隆仓库：https://github.com/baosen-h/torchcode.git 并进入目录。
2. 优先检查我电脑是否已装 Docker：
   - 若 Docker 可用，直接运行 \`docker compose up -d --build\`（内置轻量 CPU PyTorch 与 Next.js，端口 3000）。
   - 若无 Docker，自动创建独立 Python 3.11 虚拟环境（uv/venv/conda 均可），安装 CPU 版 PyTorch（\`--index-url https://download.pytorch.org/whl/cpu\`）与 \`api/requirements.txt\`，再在 \`web/\` 执行 \`npm ci && npm run build\` 并启动前后端服务。
3. 验证 \`http://127.0.0.1:3000\` 与 \`/api/health\` 返回 200 OK 后，直接把可点击访问地址发给我。`;

const ONE_CLICK_AI_SETUP_PROMPT_EN = `Please install, configure, and launch the TorchCode web workspace locally on my machine end-to-end without making me troubleshoot manually:

1. Clone https://github.com/baosen-h/torchcode.git and enter the directory.
2. Prefer the lightweight Docker path if Docker is available:
   - Run \`docker compose up -d --build\` (slim multi-stage image with CPU PyTorch + Next.js on port 3000).
   - Otherwise create an isolated Python 3.11 venv (uv/venv/conda), install CPU PyTorch (\`--index-url https://download.pytorch.org/whl/cpu\`) + \`api/requirements.txt\`, run \`npm ci && npm run build\` in \`web/\`, and start API (8000) + Web (3000).
3. Verify \`http://127.0.0.1:3000\` and \`/api/health\` return 200 OK, then share the ready URL.`;

export function HomeCockpit({
  initialLibrary = null,
  todayIso = "2026-12-16",
}: {
  initialLibrary?: Library | null;
  todayIso?: string;
}) {
  const { t, locale, categoryLabel } = useLanguage();
  const zh = locale === "zh-CN";
  const [hoveredDay, setHoveredDay] = useState<{ date: string; count: number } | null>(null);
  const [selfHostOpen, setSelfHostOpen] = useState(false);
  const {
    account,
    tasks: liveTasks,
    categories: liveCategories,
    study_plans: liveStudyPlans,
    learning_reviews: liveReviews,
    isLoading: libraryLoading,
    seedLibrary,
  } = useLibrary();

  useEffect(() => {
    if (initialLibrary) seedLibrary(initialLibrary);
  }, [initialLibrary, seedLibrary]);

  useEffect(() => {
    try {
      const savedHero = localStorage.getItem("torchcode_hero_visual");
      if (savedHero) document.documentElement.style.setProperty("--tc-hero-visual", `url("${savedHero}")`);
      const savedPipe = localStorage.getItem("torchcode_pipeline_visual");
      if (savedPipe) document.documentElement.style.setProperty("--tc-pipeline-visual", `url("${savedPipe}")`);
    } catch { /* ignore */ }
  }, []);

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
      .slice(0, 4);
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
      .slice(0, 3);
  }, [studyPlans, tasksById]);

  const activePlanCount = studyPlans.filter((p) => p.category !== "daily").length;
  const completedPlanCount = topPlans.filter((p) => p.pct >= 100).length;
  const customRatio = stats.total ? Math.round((stats.custom / stats.total) * 100) : 0;

  const reviews = useMemo(
    () => (liveReviews?.length || !libraryLoading ? (liveReviews ?? []) : (initialLibrary?.learning_reviews ?? [])),
    [liveReviews, libraryLoading, initialLibrary],
  );

  const heatmap = useMemo(
    () => buildPracticeHeatmap(tasks, reviews, todayIso, 38, zh ? "zh-CN" : "en"),
    [tasks, reviews, todayIso, zh],
  );

  return (
    <main className="home-workspace workspace-scroll" tabIndex={0}>
      <div className="home-stack">
        <section className="home-hero" aria-label={zh ? "学习工作台总览" : "Workspace Overview"}>
          <div className="home-hero-copy">
            <h1>
              {t("从论文与算子到可运行项目，一处完成。")}
            </h1>
            <p className="home-hero-sub">
              {t("在内建与自建题库中手写 PyTorch 算子，把阅读论文沉淀成题集与本地 WSL2 GPU 实战项目，所有进度与笔记实时同步。")}
            </p>
            <div className="home-hero-actions">
              {resumeTask ? (
                <Link className="button button-primary" href={`/problems/${encodeURIComponent(resumeTask.id)}`}>
                  <Play size={15} />
                  {resumeTask.progress.status === "attempted" ? t("继续上次练习") : t("开始第一道题")}
                </Link>
              ) : (
                <Link className="button button-primary" href="/problems">
                  <BookOpen size={15} />
                  {t("进入题库")}
                </Link>
              )}
              <Link className="button" href="/problems">
                <BookOpen size={15} />
                {t("浏览全量题库")}
              </Link>
              {account?.role === "guest" ? (
                <button type="button" className="button" onClick={() => setSelfHostOpen(true)}>
                  <Bot size={15} />
                  {t("一键 AI 自部署")}
                </button>
              ) : (
                <Link className="button" href="/documents">
                  <FileText size={15} />
                  {t("打开文档书架")}
                </Link>
              )}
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

        <section className="home-telemetry-band" aria-label={zh ? "核心指标与练习热力图" : "Key Metrics & Activity Heatmap"}>
          <div className="home-metrics-grid" aria-label={zh ? "核心指标" : "Key Metrics"}>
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
          </div>

          <div className="home-heatmap-card" aria-label={zh ? "近 9 个月练习热力图" : "9-Month Practice Heatmap"}>
            <div className="home-heatmap-head">
              <div className="home-heatmap-title">
                <Activity size={15} aria-hidden="true" />
                <strong>{t("练习活跃热力图")}</strong>
                <span className="home-heatmap-total">
                  {zh ? `近 9 个月 ${heatmap.totalEvents} 次练习` : `${heatmap.totalEvents} sessions · 9m`}
                </span>
              </div>
              <div className="home-heatmap-stats">
                {hoveredDay ? (
                  <span className="home-heatmap-hover-readout">
                    {hoveredDay.date} · {zh ? `${hoveredDay.count} 次练习` : `${hoveredDay.count} session(s)`}
                  </span>
                ) : (
                  <>
                    <span className="home-metric-chip is-ember">
                      {zh ? `连续 ${heatmap.currentStreak} 天` : `${heatmap.currentStreak}d streak`}
                    </span>
                    <span className="home-metric-chip">
                      {zh ? `活跃 ${heatmap.activeDays} 天` : `${heatmap.activeDays} active days`}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="home-heatmap-body">
              <div className="home-heatmap-weekdays" aria-hidden="true">
                <span />
                <span>{zh ? "一" : "Mon"}</span>
                <span />
                <span>{zh ? "三" : "Wed"}</span>
                <span />
                <span>{zh ? "五" : "Fri"}</span>
                <span />
              </div>
              <div className="home-heatmap-scroll">
                <div className="home-heatmap-months" aria-hidden="true">
                  {heatmap.weeks.map((week, idx) => (
                    <span key={idx}>{week.monthLabel}</span>
                  ))}
                </div>
                <div
                  className="home-heatmap-grid"
                  role="grid"
                  aria-label={zh ? "每日练习热度矩阵" : "Daily practice intensity grid"}
                  onMouseLeave={() => setHoveredDay(null)}
                >
                  {heatmap.weeks.map((week, wIdx) => (
                    <div key={wIdx} className="home-heatmap-col" role="row">
                      {week.days.map((day) => {
                        const title = day.isFuture
                          ? ""
                          : zh
                            ? `${day.date}：${day.count} 次练习`
                            : `${day.date}: ${day.count} session(s)`;
                        return (
                          <span
                            key={day.date}
                            role="gridcell"
                            className={`home-heatmap-cell is-l${day.level}${day.isFuture ? " is-future" : ""}`}
                            title={title}
                            aria-label={title || undefined}
                            onMouseEnter={() => {
                              if (!day.isFuture) setHoveredDay({ date: day.date, count: day.count });
                            }}
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="home-heatmap-foot">
              <span className="home-heatmap-hint">
                {zh ? "统计每日通关、草稿保存与复盘记录" : "Tracks daily solves, saved drafts & reviews"}
              </span>
              <div className="home-heatmap-legend" aria-hidden="true">
                <span>{zh ? "少" : "Less"}</span>
                <i className="is-l0" />
                <i className="is-l1" />
                <i className="is-l2" />
                <i className="is-l3" />
                <i className="is-l4" />
                <span>{zh ? "多" : "More"}</span>
              </div>
            </div>
          </div>
        </section>

        <div className="home-bento-grid">
          <section className="home-panel" aria-label={zh ? "近期练习队列" : "Recent Practice Queue"}>
            <div className="home-panel-head">
              <h2><BookOpen size={16} aria-hidden="true" />{t("近期练习与快速续做")}</h2>
              <Link href="/problems">{t("全部题目")}<ArrowRight size={14} /></Link>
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

          {topPlans.length > 0 && (
            <section className="home-panel" aria-label={zh ? "题集进度" : "Study Plan Progress"}>
              <div className="home-panel-head">
                <h2><Layers size={16} aria-hidden="true" />{t("精选课程与题集进度")}</h2>
                <Link href="/study-plans">{t("全部题集")}<ArrowRight size={14} /></Link>
              </div>
              <div className="home-plan-list">
                {topPlans.map(({ plan, total, solved, pct }) => (
                  <Link key={plan.id} href={studyPlanPath(plan.id)} className="home-plan-row">
                    <div className="home-plan-copy">
                      <strong>{(locale !== "zh-CN" && plan.title_en) || plan.title}</strong>
                      <small>{zh ? `已完成 ${solved} / ${total} 题` : `${solved} / ${total} solved`}</small>
                    </div>
                    <RadialProgressRing percent={pct} size={46} strokeWidth={3.5} />
                  </Link>
                ))}
              </div>
            </section>
          )}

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

          <section
            className={`home-panel${topPlans.length === 0 ? " is-full-span" : ""}`}
            aria-label={zh ? "工作区直达" : "Workspace Modules"}
          >
            <div className="home-panel-head">
              <h2><Cpu size={16} aria-hidden="true" />{t("工作区直达")}</h2>
            </div>
            <div className="home-shortcuts-grid">
              <Link href="/projects" className="home-shortcut-card">
                <span className="home-shortcut-icon"><FolderKanban size={17} /></span>
                <strong>{t("项目库")}</strong>
                <small>{zh ? "将已做题目与外部仓库拼装为可本地 WSL2 运行的实验项目" : "Assemble modules into runnable local WSL2 GPU projects"}</small>
              </Link>
              <Link href="/documents" className="home-shortcut-card">
                <span className="home-shortcut-icon"><FileText size={17} /></span>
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
      {selfHostOpen && (
        <Modal title={t("一键自部署 TorchCode（AI 自动安装 / 轻量 Docker）")} onClose={() => setSelfHostOpen(false)}>
          <div className="doc-webai-modal">
            <p className="muted" style={{ margin: 0, lineHeight: 1.65 }}>
              {zh
                ? "复制下方提示词直接发给你的本地 AI（Antigravity / Claude Code / Codex / Cursor），它会自动完成克隆、依赖安装与启动；也可以直接用一条 Docker 命令 1 分钟跑起来。"
                : "Copy the prompt below and paste it into your local AI agent (Antigravity / Claude Code / Codex / Cursor) for hands-off installation, or launch via lightweight Docker in one command."}
            </p>
            <div className="doc-webai-action-row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  const text = zh ? ONE_CLICK_AI_SETUP_PROMPT_ZH : ONE_CLICK_AI_SETUP_PROMPT_EN;
                  void navigator.clipboard
                    .writeText(text)
                    .then(() => toast.success(zh ? "已复制一键配置提示词，贴给本地 AI 即可自动安装！" : "Copied 1-click AI setup prompt!"))
                    .catch(() => toast.error(zh ? "复制失败" : "Copy failed"));
                }}
              >
                <Copy size={14} />
                {zh ? "复制给本地 AI 一键安装" : "Copy Prompt for Local AI"}
              </button>
              <button
                type="button"
                className="button"
                onClick={() => {
                  const cmd = "git clone https://github.com/baosen-h/torchcode.git && cd torchcode && docker compose up -d --build";
                  void navigator.clipboard
                    .writeText(cmd)
                    .then(() => toast.success(zh ? "已复制轻量 Docker 启动命令" : "Copied lightweight Docker command"))
                    .catch(() => toast.error(zh ? "复制失败" : "Copy failed"));
                }}
              >
                <Terminal size={14} />
                {zh ? "复制轻量 Docker 一键命令" : "Copy Docker One-Liner"}
              </button>
            </div>
            <pre className="doc-webai-prompt-pre" style={{ maxHeight: 220, overflow: "auto" }}>
              {zh ? ONE_CLICK_AI_SETUP_PROMPT_ZH : ONE_CLICK_AI_SETUP_PROMPT_EN}
            </pre>
          </div>
        </Modal>
      )}
    </main>
  );
}
