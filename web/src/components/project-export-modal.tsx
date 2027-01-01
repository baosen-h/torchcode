"use client";

import { useMemo, useState } from "react";
import { Check, Download, FolderArchive, Search } from "lucide-react";
import { apiResponse, errorMessage, problemTitle, type Category, type StudyPlan, type Task } from "@/lib/api";
import { matchingCategoryIds } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { localizedText } from "@/lib/localized-content";
import { CompactCategoryFilter } from "./compact-category-filter";
import { LOCAL_PYTHON_KEY } from "./projects-library";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives";
import { DifficultyBadge, ErrorNotice, Modal } from "./ui";

type CodeSourceMode = "passed_draft_or_solution" | "draft_or_solution" | "solution" | "draft_only";
type EnvMode = "reuse" | "venv";

export function ProjectExportModal({
  plan,
  tasks,
  categories,
  onClose,
}: {
  plan?: StudyPlan;
  tasks: Task[];
  categories: Category[];
  onClose: () => void;
}) {
  const { t, locale } = useLanguage();
  const planTasks = useMemo(() => {
    if (!plan) return tasks;
    const byId = new Map(tasks.map((task) => [task.id, task]));
    return plan.items.flatMap((item) => {
      const task = byId.get(item.task_id);
      return task ? [task] : [];
    });
  }, [plan, tasks]);

  const [projectName, setProjectName] = useState(
    plan ? localizedText(locale, t, plan.title, plan.title_en, "") : "",
  );
  const [goal, setGoal] = useState(
    plan ? localizedText(locale, t, plan.description, plan.description_en, "") : "",
  );
  const [codeSource, setCodeSource] = useState<CodeSourceMode>("passed_draft_or_solution");
  const [envMode, setEnvMode] = useState<EnvMode>("reuse");
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    plan ? planTasks.map((task) => task.id).slice(0, 40) : [],
  );
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState("");

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleTasks = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const catIds = categoryFilter ? matchingCategoryIds(categories, categoryFilter) : null;
    return planTasks.filter((task) => {
      if (catIds && !task.category_ids.some((id) => catIds.has(id))) return false;
      if (!q) return true;
      return `${task.problem_number} ${task.title} ${task.title_en ?? ""} ${task.id}`.toLocaleLowerCase().includes(q);
    });
  }, [planTasks, query, categoryFilter, categories]);

  const draftCount = useMemo(
    () => planTasks.filter((task) => selectedSet.has(task.id) && Boolean(task.progress.draft_updated_at)).length,
    [planTasks, selectedSet],
  );

  function toggleTask(taskId: string) {
    setSelectedIds((prev) => (prev.includes(taskId) ? prev.filter((id) => id !== taskId) : prev.length >= 40 ? prev : [...prev, taskId]));
  }

  function selectAllVisible() {
    setSelectedIds((prev) => {
      const next = [...prev];
      for (const task of visibleTasks) {
        if (!next.includes(task.id) && next.length < 40) next.push(task.id);
      }
      return next;
    });
  }

  function selectDraftedOnly() {
    setSelectedIds(
      planTasks
        .filter((task) => Boolean(task.progress.draft_updated_at) || task.progress.status === "solved")
        .map((task) => task.id)
        .slice(0, 40),
    );
  }

  async function handleExport() {
    if (!selectedIds.length || isExporting) return;
    setIsExporting(true);
    setError("");
    try {
      let localPython = "";
      try { localPython = window.localStorage.getItem(LOCAL_PYTHON_KEY) || ""; } catch { /* optional */ }
      const response = await apiResponse("/library/export-project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_name: projectName.trim(),
          study_plan_id: plan?.id ?? null,
          task_ids: selectedIds,
          goal: goal.trim(),
          code_source: codeSource,
          env_mode: envMode,
          local_python: localPython,
        }),
      });
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const filenameMatch = disposition.match(/filename="?([^"]+)"?/i);
      const filename = filenameMatch?.[1] || "torchcode-project.zip";
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <Modal title={t(plan ? "导出本地项目 (.zip)" : "自由组题导出 (.zip)")} onClose={onClose} wide isBusy={isExporting}>
      <div className="form-stack">
        <p className="muted project-export-intro">
          {t("打包选定模块代码、check_env.py 环境检查、跨平台 run.py 入口与 COMPOSE_PROMPT.md 组装说明，解压即可在本地复现实验。")}
        </p>

        <div className="project-export-grid">
          <label className="form-label">
            {t("项目名称")}
            <input
              className="field"
              value={projectName}
              placeholder={t("例如：TinyStories 17M Lab")}
              onChange={(event) => setProjectName(event.target.value)}
              maxLength={120}
            />
          </label>
          <div className="form-label">
            {t("代码来源")}
            <Select value={codeSource} onValueChange={(val) => setCodeSource(val as CodeSourceMode)}>
              <SelectTrigger aria-label={t("代码来源")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="passed_draft_or_solution">{t("优先已通过草稿（未通过用参考解）")}</SelectItem>
                <SelectItem value="draft_or_solution">{t("优先任意草稿（含未测试）")}</SelectItem>
                <SelectItem value="solution">{t("全部使用参考解")}</SelectItem>
                <SelectItem value="draft_only">{t("仅导出我的草稿")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <label className="form-label">
          {t("本地实验目标（写入 COMPOSE_PROMPT.md）")}
          <textarea
            className="field"
            rows={2}
            value={goal}
            placeholder={t("一句话说明想把这些模块拼成什么实验，例如：跑通单批次过拟合、LR 稳定边界扫描与滑动窗口文本生成")}
            onChange={(event) => setGoal(event.target.value)}
            maxLength={1000}
          />
        </label>

        <div className="project-env-row" role="radiogroup" aria-label={t("本地环境策略")}>
          <span className="project-env-label">{t("本地环境")}</span>
          <button
            type="button"
            className={`project-pill ${envMode === "reuse" ? "is-active" : ""}`}
            onClick={() => setEnvMode("reuse")}
          >
            {t("复用当前 Python / Conda（推荐）")}
          </button>
          <button
            type="button"
            className={`project-pill ${envMode === "venv" ? "is-active" : ""}`}
            onClick={() => setEnvMode("venv")}
          >
            {t("独立 .venv")}
          </button>
        </div>

        <div className="project-picker-stack">
          <div className="project-picker-header">
            <label className="search-field project-picker-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={query}
                placeholder={t("筛选题目…")}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="project-picker-actions">
              <button type="button" className="text-button" onClick={selectAllVisible}>{t("全选当前")}</button>
              <button type="button" className="text-button" onClick={selectDraftedOnly}>{t("仅选已写/已通过")}</button>
              <button type="button" className="text-button" onClick={() => setSelectedIds([])}>{t("清空")}</button>
            </div>
          </div>
          {!plan && <CompactCategoryFilter categories={categories} value={categoryFilter} onChange={setCategoryFilter} />}
        </div>

        <div className="project-task-list" role="listbox" aria-multiselectable="true">
          {visibleTasks.slice(0, 120).map((task) => {
            const checked = selectedSet.has(task.id);
            const hasDraft = Boolean(task.progress.draft_updated_at);
            return (
              <label key={task.id} className={`project-task-row ${checked ? "is-checked" : ""}`}>
                <input type="checkbox" checked={checked} onChange={() => toggleTask(task.id)} />
                <span className="project-task-title">
                  #{task.problem_number} {problemTitle(task, locale)}
                </span>
                <span className="project-task-badges">
                  {task.progress.status === "solved" && <span className="study-code-pill is-solved"><Check size={11} />{t("已通过")}</span>}
                  {hasDraft && <span className="study-code-pill is-draft">{t("有草稿")}</span>}
                  <DifficultyBadge difficulty={task.difficulty} />
                </span>
              </label>
            );
          })}
          {!visibleTasks.length && <p className="muted project-task-empty">{t("没有匹配的题目")}</p>}
        </div>

        <div className="project-export-footer">
          <span className="muted">
            <FolderArchive size={14} style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} />
            {t("已选 {0} / 40 模块（含 {1} 份个人草稿）", selectedIds.length, draftCount)}
          </span>
        </div>

        <ErrorNotice message={error} />
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose} disabled={isExporting}>{t("取消")}</button>
          <button
            type="button"
            className="button button-primary"
            disabled={!selectedIds.length || isExporting}
            onClick={() => void handleExport()}
          >
            <Download size={15} />
            {isExporting ? t("正在打包…") : t("下载项目包 (.zip)")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
