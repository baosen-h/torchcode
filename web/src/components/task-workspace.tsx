"use client";

import "@/app/problem-annotations.css";

import { useLanguage } from "@/lib/i18n";

import { type ComponentType, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, BookOpen, Bot, Check, ChevronDown, Code2, ExternalLink, Eye, EyeOff, FolderTree, Pencil, PenTool, Play, RotateCcw, Sparkles, StickyNote, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, COMPLETION_LABELS, deleteCustomProblem, errorMessage, problemTitle, safeReturnPath, STATUS_LABELS, TaskDetails, TaskStatus, TestCase } from "@/lib/api";
import { studyPlanPath, studyProblemPath } from "@/lib/study-plans";
import { runOptimisticMutation } from "@/lib/optimistic-sync";
import { type MachineConfig, useStateMachine } from "@/lib/state-machine";
import { useTaskDraft } from "@/lib/use-task-draft";
import { useTestCases } from "@/lib/use-test-cases";
import { useLibraryActions, useLibraryIdentity, useLibraryStructure } from "./library-provider";
import { categoryTagClass, sortCategoriesByLayer } from "@/lib/categories";
import { Tip } from "./primitives";
import { CategoryPicker, DifficultyBadge, ErrorNotice, Modal } from "./ui";
import { DialogLoading, LoadingState } from "./loading-state";
import type { SubmissionResponse } from "./test-results";
import type { EditorCodeSelection } from "./workspace-code-editor";
import type { FocusedSnippet, ProblemWebAiMode } from "./problem-web-ai-modal";
import { AnnotatedProblemContent, ProblemAnnotationsPanel } from "./problem-annotations";
import { DrawingToolPanel, PageDrawingLayer } from "./document-drawing-panel";
import { useProblemAnnotations } from "@/lib/use-problem-annotations";
import { useProblemDrawings } from "@/lib/use-problem-drawings";
import { MarkdownContent as Markdown } from "./markdown-content";

const Editor = dynamic(() => import("./workspace-code-editor"), { ssr: false, loading: LoadingState });
const EnvironmentPicker = dynamic(() => import("./environment-picker").then((module) => module.EnvironmentPicker), { ssr: false });
const TestResults = dynamic(() => import("./test-results").then((module) => module.TestResults), { loading: LoadingState });
const MarkdownEditor = dynamic(() => import("./markdown-editor").then((module) => module.MarkdownEditor), { loading: LoadingState });
const TestCasesEditor = dynamic(() => import("./test-cases-editor").then((module) => module.TestCasesEditor), { loading: LoadingState });
const TaskForm = dynamic(() => import("./task-form").then((module) => module.TaskForm), { loading: DialogLoading });
const ProblemWebAiModal = dynamic(() => import("./problem-web-ai-modal").then((module) => module.ProblemWebAiModal), { loading: DialogLoading });
const IntuitionPlayPane = dynamic(() => import("./intuition-play-pane").then((module) => module.IntuitionPlayPane), { loading: LoadingState });
const COMPACT_WORKSPACE_QUERY = "(max-width: 760px)";

type RunState = "idle" | "submitting" | "passed" | "failed" | "error";
type RunContext = { results: SubmissionResponse | null; error: string };
type RunEvent =
  | { type: "START" }
  | { type: "RESOLVE"; results: SubmissionResponse }
  | { type: "REJECT"; error: string }
  | { type: "RESET" };

const SUBMISSION_MACHINE: MachineConfig<RunState, RunContext, RunEvent> = {
  id: "task-submission",
  initial: "idle",
  context: { results: null, error: "" },
  states: {
    idle: {
      on: {
        START: { target: "submitting", assign: () => ({ results: null, error: "" }) },
        REJECT: { target: "error", assign: (ctx, e) => ({ ...ctx, error: e.error }) },
        RESET: { target: "idle", assign: () => ({ results: null, error: "" }) },
      },
    },
    submitting: {
      on: {
        RESOLVE: {
          target: "passed",
          guard: (_, e) => e.results.success,
          assign: (_, e) => ({ results: e.results, error: "" }),
        },
        REJECT: { target: "error", assign: () => ({ results: null, error: "" }) },
        RESET: { target: "idle", assign: () => ({ results: null, error: "" }) },
      },
    },
    passed: {
      on: {
        START: { target: "submitting", assign: () => ({ results: null, error: "" }) },
        RESET: { target: "idle", assign: () => ({ results: null, error: "" }) },
        REJECT: { target: "error", assign: (ctx, e) => ({ ...ctx, error: e.error }) },
      },
    },
    failed: {
      on: {
        START: { target: "submitting", assign: () => ({ results: null, error: "" }) },
        RESET: { target: "idle", assign: () => ({ results: null, error: "" }) },
        REJECT: { target: "error", assign: (ctx, e) => ({ ...ctx, error: e.error }) },
      },
    },
    error: {
      on: {
        START: { target: "submitting", assign: () => ({ results: null, error: "" }) },
        RESET: { target: "idle", assign: () => ({ results: null, error: "" }) },
      },
    },
  },
};

function subscribeToCompactWorkspace(callback: () => void) {
  const media = window.matchMedia(COMPACT_WORKSPACE_QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

const isCompactWorkspace = () => window.matchMedia(COMPACT_WORKSPACE_QUERY).matches;
const isServerCompact = () => false;

function mightNeedLegacyMigration(taskId: string) {
  try {
    const savedStatuses = JSON.parse(localStorage.getItem("torchcode_solved_tasks") || "{}");
    return savedStatuses?.[taskId] === true
      || (!localStorage.getItem(`torchcode_draft_${taskId}`) && localStorage.getItem(`torchcode_code_${taskId}`) !== null);
  } catch {
    return false;
  }
}

export function TaskWorkspace({ taskId, initialTask = null }: { taskId: string; initialTask?: TaskDetails | null }) {
  const { t } = useLanguage();
  const { account } = useLibraryIdentity();
  const { isLoading } = useLibraryStructure();
  const { markTaskOpened } = useLibraryActions();
  const accountId = account?.id;
  const canMigrate = account?.role !== "member" && account?.role !== "guest";
  const [hasLegacyProgress] = useState(() => canMigrate && typeof window !== "undefined" && mightNeedLegacyMigration(taskId));
  const [task, setTask] = useState<TaskDetails | null>(() => (initialTask?.id === taskId ? initialTask : null));
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const isWaitingForLegacyMigration = hasLegacyProgress && isLoading;
  useEffect(() => {
    if (isWaitingForLegacyMigration) return;
    if (retry === 0 && initialTask?.id === taskId) {
      if (initialTask.progress.last_opened_at) markTaskOpened(initialTask.id, initialTask.progress.last_opened_at);
      if (account?.role === "guest") return;
      const timer = window.setTimeout(() => {
        void api<{ last_opened_at?: string | null }>(`/tasks/${encodeURIComponent(taskId)}/opened`, { method: "POST" })
          .then((result) => { if (result.last_opened_at) markTaskOpened(taskId, result.last_opened_at); })
          .catch(() => undefined);
      }, 250);
      return () => window.clearTimeout(timer);
    }
    const controller = new AbortController();
    api<TaskDetails>(`/tasks/${encodeURIComponent(taskId)}`, { signal: controller.signal })
      .then((task) => {
        if (controller.signal.aborted) return;
        setTask(task);
        setError("");
        if (task.progress.last_opened_at) markTaskOpened(task.id, task.progress.last_opened_at);
      })
      .catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [account?.role, accountId, taskId, initialTask, retry, markTaskOpened, isWaitingForLegacyMigration]);

  const [initialAccountId, setInitialAccountId] = useState<string | undefined>(accountId);
  if (initialAccountId === undefined && accountId !== undefined) {
    setInitialAccountId(accountId);
  }

  if (!task || task.id !== taskId) return <div className="workspace-loading"><Link className="text-button" href="/problems"><ArrowLeft size={15} />{t("返回题库")}</Link><ErrorNotice message={error} onRetry={() => setRetry((value) => value + 1)} />{!error && <LoadingState />}</div>;
  const workspaceKey =
    accountId && initialAccountId && accountId !== initialAccountId
      ? `${accountId}:${task.id}`
      : task.id;
  return <LoadedWorkspace key={workspaceKey} task={task} onTaskChange={setTask} />;
}

function LoadedWorkspace({ task, onTaskChange }: { task: TaskDetails; onTaskChange: (task: TaskDetails) => void }) {
  const { t, locale, setLocale, categoryLabel } = useLanguage();
  const localizedTitle = problemTitle(task, locale);
  const description = (locale === "en" && task.description_en) || task.description;
  const solution = (locale === "en" && task.solution_en) || task.solution;
  const { account } = useLibraryIdentity();
  const { categories, study_plans: plans } = useLibraryStructure();
  const { refresh, updateTaskProgress } = useLibraryActions();
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnPath = safeReturnPath(searchParams.get("returnTo"));
  const isReturningToProjects = returnPath === "/projects";
  const currentPlan = plans?.find((plan) => studyPlanPath(plan.id) === returnPath);
  const currentPosition = currentPlan?.items.findIndex((item) => item.task_id === task.id) ?? -1;
  const nextProblem = currentPosition >= 0 ? currentPlan?.items[currentPosition + 1] : undefined;
  const previousProblem = currentPosition > 0 ? currentPlan?.items[currentPosition - 1] : undefined;
  const isCustom = task.source === "custom";
  const isGuest = account?.role === "guest";
  const { draft, updateDraft, flush, saveState, saveError, storageWarning } = useTaskDraft(task, isGuest);
  const [activeTab, setActiveTab] = useState<"problem" | "solution" | "notes" | "tests" | "results">("problem");
  const [rightMode, setRightMode] = useState<"code" | "learn">(() =>
    searchParams.get("mode") === "learn" ? "learn" : "code",
  );
  const [runMachine, sendRun] = useStateMachine(SUBMISSION_MACHINE);
  const [isBusy, setIsBusy] = useState(false);
  const [failedResult, setFailedResult] = useState<SubmissionResponse | null>(null);
  const [error, setError] = useState("");
  const isSubmitting = runMachine.value === "submitting";
  const results = runMachine.context.results ?? failedResult;
  const [isEditing, setIsEditing] = useState(false);
  const [isEditingCategories, setIsEditingCategories] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState(task.category_ids);
  const [confirmation, setConfirmation] = useState<"delete" | "reset" | null>(null);
  const [notesPreview, setNotesPreview] = useState(false);
  const [webAiMode, setWebAiMode] = useState<ProblemWebAiMode | null>(null);
  const [webAiFocus, setWebAiFocus] = useState<FocusedSnippet | null>(null);
  const [isAnnotationPanelOpen, setIsAnnotationPanelOpen] = useState(false);
  const [isDrawingOpen, setIsDrawingOpen] = useState(false);
  const [showDrawings, setShowDrawings] = useState(true);
  const [focusedAnnotationId, setFocusedAnnotationId] = useState("");
  const [codeSelection, setCodeSelection] = useState<EditorCodeSelection | null>(null);
  const problemPaintRef = useRef<HTMLDivElement>(null);
  const codePaintRef = useRef<HTMLDivElement>(null);
  const [problemSurfaceSize, setProblemSurfaceSize] = useState({ width: 0, height: 0 });
  const [codeSurfaceSize, setCodeSurfaceSize] = useState({ width: 0, height: 0 });
  const isCompact = useSyncExternalStore(subscribeToCompactWorkspace, isCompactWorkspace, isServerCompact);
  const [compactPanel, setCompactPanel] = useState<"details" | "editor">("details");
  const [hasOpenedEditor, setHasOpenedEditor] = useState(false);
  const [SplitView, setSplitView] = useState<ComponentType<{ left: ReactNode; right: ReactNode }> | null>(null);
  useEffect(() => {
    if (isCompact || SplitView) return;
    let cancelled = false;
    void import("./workspace-split").then((module) => {
      if (!cancelled) setSplitView(() => module.WorkspaceSplit);
    });
    return () => { cancelled = true; };
  }, [isCompact, SplitView]);
  const problemAnnotations = useProblemAnnotations(task.id, isGuest);
  const problemDrawings = useProblemDrawings(task.id, isGuest);

  useEffect(() => {
    const el = problemPaintRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = Math.max(el.clientHeight, el.scrollHeight);
      setProblemSurfaceSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    const raf = window.requestAnimationFrame(measure);
    if (typeof ResizeObserver === "undefined") return () => window.cancelAnimationFrame(raf);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [activeTab, description, solution, locale, isDrawingOpen, showDrawings, notesPreview, results, isCompact, compactPanel, SplitView, problemDrawings.totalStrokeCount]);

  useEffect(() => {
    const el = codePaintRef.current;
    if (!el || rightMode !== "code") return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setCodeSurfaceSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    const raf = window.requestAnimationFrame(measure);
    if (typeof ResizeObserver === "undefined") return () => window.cancelAnimationFrame(raf);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [rightMode, isCompact, compactPanel, SplitView, isDrawingOpen]);

  useEffect(() => {
    if (!isDrawingOpen) return;
    function onDrawKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (event.key === "Escape") {
        setIsDrawingOpen(false);
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        const lower = event.key.toLowerCase();
        if (lower === "z" && !event.shiftKey) {
          event.preventDefault();
          problemDrawings.undo();
        } else if (lower === "y" || (lower === "z" && event.shiftKey)) {
          event.preventDefault();
          problemDrawings.redo();
        }
      }
    }
    window.addEventListener("keydown", onDrawKeyDown);
    return () => window.removeEventListener("keydown", onDrawKeyDown);
  }, [isDrawingOpen, problemDrawings]);

  function focusAnnotation(id: string) {
    setFocusedAnnotationId(id);
    setIsDrawingOpen(false);
    setIsAnnotationPanelOpen(true);
  }
  const canRunCode = account?.role !== "member";
  const testSuite = useTestCases(task, (updated) => {
    onTaskChange(updated);
    void refresh().catch(() => undefined);
  });
  const enabledTestCount = testSuite.cases.filter((test) => test.enabled).length;
  const hasSolved = task.progress.status === "solved";
  const saveLabels = { saved: t("已保存到数据库"), pending: t("待保存…"), saving: t("正在保存…"), error: t("保存失败 · 点击重试") };

  async function navigateAfterSave(path: string) {
    setIsBusy(true);
    setError("");
    try {
      await flush();
      await problemAnnotations.flush();
      await problemDrawings.flush();
      router.push(path, { scroll: false });
      if (draft.draft_updated_at !== task.progress.draft_updated_at) void refresh().catch(() => undefined);
    }
    catch (error) { setError(errorMessage(error)); setIsBusy(false); }
  }

  async function updateStatus(status: TaskStatus) {
    const previousProgress = task.progress;
    const optimisticProgress: TaskDetails["progress"] = {
      ...previousProgress,
      status,
      solved_at: status === "solved" ? new Date().toISOString() : null,
      completion_source: status === "solved" ? "manual" : null,
    };
    setError("");
    await runOptimisticMutation({
      key: `task-status:${task.id}`,
      applyOptimistic: () => {
        onTaskChange({ ...task, progress: optimisticProgress });
        updateTaskProgress(task.id, optimisticProgress);
      },
      rollback: () => {
        onTaskChange({ ...task, progress: previousProgress });
        updateTaskProgress(task.id, previousProgress);
      },
      commit: () =>
        api<TaskDetails["progress"]>(`/tasks/${task.id}/progress`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        }),
      onSuccess: (progress) => {
        onTaskChange({ ...task, progress });
        updateTaskProgress(task.id, progress);
      },
      successMessage: status === "solved" ? t("已标记为已解决") : t("已更新题目状态"),
      errorMessagePrefix: t("状态同步失败"),
      retryLabel: t("重试"),
    });
  }

  async function runTests() {
    sendRun({ type: "START" });
    setFailedResult(null);
    setError("");
    setActiveTab("results");
    setCompactPanel("details");
    try {
      if (!isGuest) await flush();
      let submissionTask = task;
      if (isCustom && !isGuest) {
        try { submissionTask = await testSuite.save(); }
        catch { sendRun({ type: "RESET" }); setActiveTab("tests"); return; }
      }
      const result = await api<SubmissionResponse>(`/submit/${task.id}`, {
        method: "POST",
        body: JSON.stringify({
          code: draft.code,
          ...(isCustom && !isGuest ? { tests_revision: submissionTask.tests_revision } : {}),
        }),
      });
      if (result.success) {
        sendRun({ type: "RESOLVE", results: result });
      } else {
        setFailedResult(result);
        sendRun({ type: "RESET" });
      }
      if (result.progress) {
        onTaskChange({ ...submissionTask, progress: { ...submissionTask.progress, ...result.progress } });
        updateTaskProgress(task.id, result.progress);
      }
    } catch (failure) {
      const msg = errorMessage(failure);
      setError(msg);
      sendRun({ type: "REJECT", error: msg });
    }
  }

  function changeTestCases(cases: TestCase[]) {
    testSuite.change(cases);
    setFailedResult(null);
    sendRun({ type: "RESET" });
  }

  async function saveCategories() {
    setIsBusy(true);
    setError("");
    try {
      await api(`/tasks/${task.id}/categories`, { method: "PUT", body: JSON.stringify({ category_ids: selectedCategories }) });
      onTaskChange({ ...task, category_ids: selectedCategories });
      setIsEditingCategories(false);
      await refresh();
    } catch (error) { setError(errorMessage(error)); }
    finally { setIsBusy(false); }
  }

  async function deleteTask() {
    setIsBusy(true);
    setError("");
    try {
      await flush();
      await deleteCustomProblem(task.id);
      await refresh().catch(() => undefined);
      router.push(returnPath);
    } catch (error) { setError(errorMessage(error)); setIsBusy(false); }
  }

  const runShortcutRef = useRef({ canRun: false, run: runTests });
  runShortcutRef.current = { canRun: !isSubmitting && !isBusy && !testSuite.isSaving, run: runTests };

  useEffect(() => {
    if (!canRunCode) return;
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        if (runShortcutRef.current.canRun) void runShortcutRef.current.run();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canRunCode]);

  const categoryNames = sortCategoriesByLayer(categories.filter((category) => task.category_ids.includes(category.id))).map((category) => categoryLabel(category));

  const activeDrawingLayerKey = activeTab;
  const hasVisibleTabStrokes =
    (problemDrawings.pages[activeDrawingLayerKey]?.length ?? 0) > 0 ||
    (problemDrawings.pages.code?.length ?? 0) > 0;
  const showLeftInkLayer =
    isDrawingOpen || (showDrawings && (problemDrawings.pages[activeDrawingLayerKey]?.length ?? 0) > 0);
  const showCodeInkLayer =
    isDrawingOpen || (showDrawings && (problemDrawings.pages.code?.length ?? 0) > 0);

  const leftPane = (
    <div className="workspace-left"><div className="workspace-tabs-row"><div className="workspace-tabs"><button className={activeTab === "problem" ? "active" : ""} onClick={() => setActiveTab("problem")}>{t("问题描述")}</button>{task.solution?.trim() && <button className={activeTab === "solution" ? "active" : ""} onClick={() => setActiveTab("solution")}>{t("题解")}</button>}{!isGuest && <button className={activeTab === "notes" ? "active" : ""} onClick={() => setActiveTab("notes")}>{t("我的解法")}</button>}{isCustom && <button className={activeTab === "tests" ? "active" : ""} onClick={() => setActiveTab("tests")}>{t("测试用例")}{testSuite.isDirty && <span className="tests-unsaved" aria-hidden="true" title={t("有未保存的用例")}>●</span>}</button>}<button className={activeTab === "results" ? "active" : ""} onClick={() => setActiveTab("results")}>{t("测试结果")}{results && results.mode !== "run" && <span className={results.success ? "text-success" : "text-error"}>{results.passed}/{results.total}</span>}</button></div>{(activeTab === "problem" || activeTab === "solution") && (
        <div className="workspace-reading-actions">
        {!isGuest && <button type="button" className="workspace-webai-btn" aria-pressed={isAnnotationPanelOpen} onClick={() => setIsAnnotationPanelOpen((open) => { if (!open) setIsDrawingOpen(false); return !open; })}><StickyNote size={14} />{t("笔记")}{problemAnnotations.annotations.length > 0 && <span>{problemAnnotations.annotations.length}</span>}</button>}
        <Tip content={activeTab === "solution" ? t("复制题解与我的代码，生成 Web AI 讲解批改提示词") : t("复制题目描述、提示与我的代码，生成 Web AI 讲解引导提示词")}>
          <button type="button" className="workspace-webai-btn" onClick={() => setWebAiMode(activeTab === "solution" ? "solution" : "problem")}><Bot size={14} /><span>{t("问 Web AI")}</span></button>
        </Tip>
        </div>
      )}</div>
      <div className={`workspace-description ${activeTab === "notes" ? "notes-pane" : ""}`}>
        <div ref={problemPaintRef} className={`problem-paint-surface${isDrawingOpen ? " is-drawing-mode" : ""}`}>
            {activeTab === "problem" && <>
              <div className="task-title-row"><h1><span className="task-number">#{Number.isInteger(task.problem_number) ? String(task.problem_number).padStart(2, "0") : "—"}</span>{localizedTitle}</h1><div>{isCustom && <button className="icon-button" aria-label={t("编辑问题")} title={t("编辑问题")} disabled={isBusy || isSubmitting} onClick={() => setIsEditing(true)}><Pencil size={17} /></button>}{isCustom && <button className="text-button danger task-delete-button" type="button" disabled={isBusy || isSubmitting} onClick={() => { setError(""); setConfirmation("delete"); }}><Trash2 size={15} aria-hidden="true" />{t("删除问题")}</button>}</div></div>
              <div className="task-header-meta">
                <div className="task-metadata">
                  <DifficultyBadge difficulty={task.difficulty} />
                  <span className={`source-label ${isCustom ? "custom" : ""}`}>{isCustom ? t("自建问题") : t("内置练习")}</span>
                  {hasSolved && <span className="solved-label"><Check size={15} />{t("已解决 ·")} {task.progress.completion_source ? t(COMPLETION_LABELS[task.progress.completion_source]) : t("自行确认")}</span>}
                  {isCustom && !hasSolved && <select className="status-select" aria-label={t("问题状态")} value={task.progress.status} disabled={isBusy} onChange={(event) => void updateStatus(event.target.value as TaskStatus)}><option value="todo">{t("未开始")}</option><option value="attempted">{t("进行中")}</option></select>}
                  {task.source_url && <a className="source-link" href={task.source_url} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} />{t("查看问题来源")}</a>}
                </div>
                <div className="task-categories">
                  {sortCategoriesByLayer(categories.filter((category) => task.category_ids.includes(category.id))).map((category) => <span className={categoryTagClass(category)} key={category.id}>{categoryLabel(category)}</span>)}
                  {!isGuest && <button className="text-button" onClick={() => { setSelectedCategories(task.category_ids); setError(""); setIsEditingCategories(true); }}><FolderTree size={14} />{t("调整分类")}</button>}
                </div>
              </div>
              <AnnotatedProblemContent
                section="problem"
                locale={locale === "zh-CN" ? "zh-CN" : "en"}
                annotations={problemAnnotations.annotations}
                focusedId={focusedAnnotationId}
                disabled={isGuest || isDrawingOpen || !problemAnnotations.isReady}
                onSave={problemAnnotations.saveAnnotation}
                onFocus={focusAnnotation}
                onAskSelection={(snippet) => {
                  setWebAiFocus(snippet);
                  setWebAiMode("problem");
                }}
              >
                {description ? <Markdown preserveHeading={isCustom}>{description}</Markdown> : <p className="muted">{t("还没有问题描述，点击编辑补充背景和细节。")}</p>}
                {task.hint && <details className="task-hint"><summary><ChevronDown size={16} />{t("提示")}</summary><Markdown>{task.hint}</Markdown></details>}
              </AnnotatedProblemContent>
              {isCustom && <div className="personal-task-note">{enabledTestCount ? t("已启用 {0} 个自定义用例。点击“运行测试”检查代码，全部通过后自动标记完成。", enabledTestCount) : <>{t("可以直接运行右侧代码查看输出，或在")}<button className="text-button" onClick={() => setActiveTab("tests")}>{t("测试用例")}</button>{t("中添加断言来验证结果。")}</>}{t("你也可以手动标记“已解决”。")}</div>}
              {task.progress.solved_at && <p className="solved-date">{t("解决于 {0}", new Date(task.progress.solved_at).toLocaleString(locale))}</p>}
              {task.progress.last_opened_at && <p className="solved-date">{t("最近打开：{0}", new Date(task.progress.last_opened_at).toLocaleString(locale))}</p>}
            </>}
            {activeTab === "solution" && solution && (
              <AnnotatedProblemContent
                section="solution"
                locale={locale === "zh-CN" ? "zh-CN" : "en"}
                annotations={problemAnnotations.annotations}
                focusedId={focusedAnnotationId}
                disabled={isGuest || isDrawingOpen || !problemAnnotations.isReady}
                onSave={problemAnnotations.saveAnnotation}
                onFocus={focusAnnotation}
                onAskSelection={(snippet) => {
                  setWebAiFocus(snippet);
                  setWebAiMode("solution");
                }}
              >
                <Markdown preserveHeading>{solution}</Markdown>
              </AnnotatedProblemContent>
            )}
            {!isGuest && activeTab === "notes" && <div className="notes-workspace-card"><div className="notes-heading"><div><h2>{t("我的解法")}</h2><p className="muted">{t("记录思路、关键代码与踩过的坑，支持 Markdown。")}</p></div><div className="notes-heading-actions"><Tip content={t("把我的笔记与代码复制成提示词，发给任意 Web AI 解答")}><button type="button" className="button button-small" disabled={isBusy} onClick={() => setWebAiMode("problem")}><Bot size={14} />{t("问 Web AI")}</button></Tip><div className="tc-seg-switch" role="tablist" aria-label={t("编辑或预览")}><button type="button" role="tab" aria-selected={!notesPreview} className={!notesPreview ? "is-active" : ""} onClick={() => setNotesPreview(false)}>{t("编辑")}</button><button type="button" role="tab" aria-selected={notesPreview} className={notesPreview ? "is-active" : ""} onClick={() => setNotesPreview(true)}>{t("预览")}</button></div></div></div>{notesPreview ? draft.notes ? <div className="notes-preview-body"><Markdown>{draft.notes}</Markdown></div> : <div className="empty-state">{t("还没有解法记录。")}</div> : <MarkdownEditor className="notes-editor" rows={14} ariaLabel={t("我的解法")} value={draft.notes} onChange={(notes) => updateDraft({ notes })} placeholder={t("## 解决思路\n\n这次问题的原因是什么？\n\n## 关键实现\n\n## 下次遇到时要注意")} disabled={isBusy} />}
              </div>}
            {activeTab === "results" && <><TestResults results={results} isSubmitting={isSubmitting} code={draft.code} onRunTests={canRunCode ? () => void runTests() : undefined} />
              {results?.success && results.mode !== "run" && results.total > 0 && <aside className="learning-reflection">
                <strong>{t("这一步完成了")}</strong><p>{t("试着用自己的话写下：关键思路是什么，哪个边界最容易出错？")}</p>
                <div className="toolbar-actions"><button type="button" className="button button-small" onClick={() => setActiveTab("notes")}>{t("记录两句思路")}</button>
                  {nextProblem && <button type="button" className="button button-small" disabled={isBusy || isSubmitting}
                    onClick={() => void navigateAfterSave(studyProblemPath(nextProblem.task_id, returnPath))}>{t("继续下一题")}</button>}
                </div>
              </aside>}
            </>}
            {activeTab === "tests" && isCustom && <TestCasesEditor cases={testSuite.cases} onChange={changeTestCases} onSave={() => void testSuite.save().catch(() => undefined)} onDiscard={() => { testSuite.discard(); setFailedResult(null); sendRun({ type: "RESET" }); }} isDirty={testSuite.isDirty} isSaving={testSuite.isSaving} disabled={isBusy || isSubmitting} error={testSuite.error} />}
            {showLeftInkLayer && (
              <PageDrawingLayer
                width={problemSurfaceSize.width}
                height={problemSurfaceSize.height}
                highlighterBlendMode="normal"
                strokes={problemDrawings.pages[activeDrawingLayerKey] || []}
                isDrawingActive={isDrawingOpen}
                brush={problemDrawings.brush}
                onAddStroke={(stroke) => problemDrawings.addStroke(activeDrawingLayerKey, stroke)}
                onEraseStroke={(strokeId) => problemDrawings.eraseStroke(activeDrawingLayerKey, strokeId)}
                onReplaceStrokes={(removeIds, replacements) =>
                  problemDrawings.replaceStrokes(activeDrawingLayerKey, removeIds, replacements)
                }
                onStrokeRefined={problemDrawings.flashRefineHint}
              />
            )}
        </div>
      </div>
      {isAnnotationPanelOpen && <ProblemAnnotationsPanel
        annotations={problemAnnotations.annotations}
        focusedId={focusedAnnotationId}
        readOnly={isGuest}
        isSaving={problemAnnotations.isSaving}
        error={problemAnnotations.saveError}
        onSave={problemAnnotations.saveAnnotation}
        onDelete={problemAnnotations.deleteAnnotation}
        onClearAll={problemAnnotations.clearAllAnnotations}
        onFocus={(annotation) => { setActiveTab(annotation.section); setLocale(annotation.locale); focusAnnotation(annotation.id); }}
        onAsk={() => {
          setWebAiFocus(null);
          setWebAiMode(activeTab === "solution" ? "solution" : "problem");
        }}
        onAskSingle={(annotation) => {
          setWebAiFocus({
            id: annotation.id,
            quote: annotation.quote,
            section: annotation.section,
            note: annotation.note,
            prefix: annotation.prefix,
            suffix: annotation.suffix,
          });
          setWebAiMode(annotation.section === "solution" ? "solution" : "problem");
        }}
        onRetry={problemAnnotations.retry}
        onClose={() => setIsAnnotationPanelOpen(false)}
      />}
    </div>
  );

  function askCodeSelection(sel: EditorCodeSelection) {
    if (!sel.text.trim()) return;
    setWebAiFocus({
      quote: sel.text,
      section: "my_code",
      lineStart: sel.startLine,
      lineEnd: sel.endLine,
    });
    setWebAiMode("problem");
  }

  const rightPane = (
    <div className="workspace-right"><div className="editor-heading"><span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}><span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span className="editor-language-dot" />Python · PyTorch</span><span className="workspace-mode-switch" role="tablist" aria-label={t("学习模式切换")}><button type="button" role="tab" aria-selected={rightMode === "code"} className={rightMode === "code" ? "is-active" : ""} onClick={() => setRightMode("code")}><Code2 size={12} />{t("完整代码")}</button><button type="button" role="tab" aria-selected={rightMode === "learn"} className={rightMode === "learn" ? "is-active is-learn" : ""} onClick={() => setRightMode("learn")}><Sparkles size={12} />{t("轻松学")}</button></span></span><span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>{rightMode === "code" && codeSelection && <Tip content={t("只针对编辑器中当前行或选中代码向 Web AI 提问（选中代码也会弹出浮窗，或右键菜单）")} shortcut="Alt ⇧ A"><button type="button" className="editor-ask-line-btn" onClick={() => askCodeSelection(codeSelection)}><Bot size={12} />{codeSelection.startLine === codeSelection.endLine ? t("问 L{0}", codeSelection.startLine) : t("问 L{0}–{1}", codeSelection.startLine, codeSelection.endLine)}</button></Tip>}{canRunCode && !isGuest && rightMode === "code" && <EnvironmentPicker />}{account?.role !== "guest" && <button className={`save-indicator ${saveState === "error" ? "text-error" : ""}`} onClick={() => void flush().catch(() => undefined)} disabled={saveState === "saving"}>{saveLabels[saveState]}</button>}</span></div>
      {rightMode === "learn" ? (
        <IntuitionPlayPane
          taskId={task.id}
          title={localizedTitle}
          description={description}
          solution={solution || ""}
          onSwitchToCode={() => setRightMode("code")}
          onLoadFullCodeAndRun={
            (fullCode) => {
              updateDraft({ code: fullCode });
              setRightMode("code");
              toast.success(t("已将完整可运行代码填入右侧编辑器，可直接点击「运行测试」验证！"));
            }
          }
        />
      ) : (
        <div ref={codePaintRef} className={`editor-container${isDrawingOpen ? " is-drawing-mode" : ""}`}>
          {(!isCompact || hasOpenedEditor) && <Editor height="100%" language="python" value={draft.code} onChange={(value) => { if ((value ?? "") !== draft.code) updateDraft({ code: value ?? "" }); }} onSelectionChange={setCodeSelection} onAskCodeSelection={askCodeSelection} askActionLabel={t("问 Web AI：只问这行 / 选中代码")} loading={<LoadingState />} options={{ readOnly: isSubmitting, automaticLayout: true, minimap: { enabled: false }, fontSize: 14, fontFamily: "'JetBrains Mono', 'Consolas', monospace", lineHeight: 24, padding: { top: 16 }, scrollBeyondLastLine: false, wordWrap: "on", formatOnPaste: true }} />}
          {showCodeInkLayer && (
            <PageDrawingLayer
              width={codeSurfaceSize.width}
              height={codeSurfaceSize.height}
              highlighterBlendMode="normal"
              strokes={problemDrawings.pages.code || []}
              isDrawingActive={isDrawingOpen}
              brush={problemDrawings.brush}
              onAddStroke={(stroke) => problemDrawings.addStroke("code", stroke)}
              onEraseStroke={(strokeId) => problemDrawings.eraseStroke("code", strokeId)}
              onReplaceStrokes={(removeIds, replacements) =>
                problemDrawings.replaceStrokes("code", removeIds, replacements)
              }
              onStrokeRefined={problemDrawings.flashRefineHint}
            />
          )}
        </div>
      )}
      <div className="editor-footer"><span>{t(STATUS_LABELS[task.progress.status])}</span><span>{isGuest ? t("公开体验模式 · 支持实时运行测试（本地暂存，不覆盖他人数据）") : rightMode === "learn" ? t("直觉探索模式 · 完整代码随时保留且可一键载入") : isCustom ? t("代码与解法自动保存 · 用例需保存") : t("代码与解法自动保存")}</span></div>
    </div>
  );

  return <main className="workspace">
    <div className="workspace-toolbar"><div className="workspace-breadcrumb"><button className="text-button" disabled={isBusy || isSubmitting} onClick={() => void navigateAfterSave(returnPath)}><ArrowLeft size={16} />{isReturningToProjects ? t("返回项目库") : t(currentPlan ? "返回题集" : returnPath === "/architecture#changes" ? "返回架构变更" : "返回题库")}</button><span className="toolbar-divider" /><span className="truncate">{localizedTitle}</span></div>
      <div className="toolbar-actions">
        <Tip content={t("在题目描述、题解、笔记或右侧代码区直接涂鸦草稿（支持智能笔锋与手写纠字，Esc 退出）")}>
          <button
            type="button"
            className={`button button-small${isDrawingOpen ? " is-draw-active" : ""}`}
            data-problem-draw-toggle="true"
            aria-pressed={isDrawingOpen}
            onClick={() => {
              setIsDrawingOpen((open) => {
                const next = !open;
                if (next) {
                  setIsAnnotationPanelOpen(false);
                  setShowDrawings(true);
                }
                return next;
              });
            }}
          >
            <PenTool size={15} />
            {t(isDrawingOpen ? "结束涂鸦" : "涂鸦")}
            {problemDrawings.totalStrokeCount > 0 && (
              <span className="problem-draw-badge">{problemDrawings.totalStrokeCount}</span>
            )}
          </button>
        </Tip>
        {!isDrawingOpen && problemDrawings.totalStrokeCount > 0 && (
          <Tip content={t(showDrawings ? "暂时隐藏涂鸦（不删除笔迹）" : "显示已画涂鸦")}>
            <button
              type="button"
              className="button button-small"
              data-problem-draw-visibility="true"
              aria-label={t(showDrawings ? "隐藏涂鸦" : "显示涂鸦")}
              aria-pressed={!showDrawings}
              onClick={() => setShowDrawings((visible) => !visible)}
            >
              {showDrawings ? <EyeOff size={14} /> : <Eye size={14} />}
              {t(showDrawings ? "隐藏" : "显示")}
            </button>
          </Tip>
        )}
        <Tip content={t("恢复为题目初始代码")}>
          <button className="button button-small" disabled={isBusy || isSubmitting} onClick={() => { setError(""); setConfirmation("reset"); }}><RotateCcw size={15} />{t("重置代码")}</button>
        </Tip>
        {(isCustom || account?.role === "member") && (
          <Tip content={hasSolved ? t("取消完成标记") : t("手动标记本题已完成")}>
            <button className={`button ${hasSolved ? "button-solved" : ""}`} disabled={isBusy || isSubmitting || testSuite.isSaving} onClick={() => void updateStatus(hasSolved ? "todo" : "solved")}><Check size={16} />{hasSolved ? t("已解决 · 撤销") : t("标记已解决")}</button>
          </Tip>
        )}
        {canRunCode && (
          <Tip content={isCustom && !enabledTestCount ? t("运行当前代码") : t("运行全部测试用例")} shortcut="Ctrl ↵">
            <button className="button button-run" disabled={isSubmitting || isBusy || testSuite.isSaving} onClick={() => void runTests()}><Play size={16} />{isSubmitting ? t("运行中…") : isCustom && !enabledTestCount ? t("运行代码") : t("运行测试")}</button>
          </Tip>
        )}
      </div>
    </div>
    {currentPlan && currentPosition >= 0 && <nav className="workspace-toolbar" aria-label={t("题集导航")}>
      <span className="muted">{t("第 {0} / {1} 题", currentPosition + 1, currentPlan.items.length)}</span>
      <div className="toolbar-actions">
        <button type="button" className="button button-small" disabled={isBusy || isSubmitting || !previousProblem}
          onClick={() => previousProblem && void navigateAfterSave(studyProblemPath(previousProblem.task_id, returnPath))}>{t("上一题")}</button>
        <button type="button" className="button button-small" disabled={isBusy || isSubmitting || !nextProblem}
          onClick={() => nextProblem && void navigateAfterSave(studyProblemPath(nextProblem.task_id, returnPath))}>{t("下一题")}</button>
      </div>
    </nav>}
    <ErrorNotice message={error || saveError || storageWarning || problemAnnotations.saveError} onRetry={saveError ? () => void flush().catch(() => undefined) : undefined} />
    {isCompact && <nav className="workspace-switch" aria-label={t("做题面板")}>
      <button type="button" className="button" aria-pressed={compactPanel === "details"} onClick={() => setCompactPanel("details")}><BookOpen size={16} />{t("题目与结果")}</button>
      <button type="button" className="button" aria-pressed={compactPanel === "editor"} onClick={() => { setCompactPanel("editor"); setHasOpenedEditor(true); }}><Code2 size={16} />{t("代码编辑器")}</button>
    </nav>}
    <div className="workspace-panes">
      {isCompact
        ? (compactPanel === "details" ? leftPane : rightPane)
        : SplitView
          ? <SplitView left={leftPane} right={rightPane} />
          : <div className="workspace-split-fallback">{leftPane}{rightPane}</div>}
      {isDrawingOpen && (
        <div className="problem-drawing-drawer">
          <DrawingToolPanel
            brush={problemDrawings.brush}
            onChange={problemDrawings.setBrush}
            canUndo={problemDrawings.canUndo}
            canRedo={problemDrawings.canRedo}
            hasPageStrokes={hasVisibleTabStrokes}
            refineHint={problemDrawings.refineHint}
            onUndo={problemDrawings.undo}
            onRedo={problemDrawings.redo}
            onClearPage={() => problemDrawings.clearLayers([activeDrawingLayerKey, "code"])}
            onClose={() => setIsDrawingOpen(false)}
          />
        </div>
      )}
    </div>
    {webAiMode && <ProblemWebAiModal
      initialMode={webAiMode}
      initialFocus={webAiFocus}
      taskId={task.id}
      problemNumber={task.problem_number}
      isCustom={isCustom}
      annotations={problemAnnotations.annotations}
      title={localizedTitle}
      difficulty={task.difficulty}
      categories={categoryNames}
      description={description || ""}
      hint={task.hint || ""}
      solution={solution || ""}
      notes={draft.notes || ""}
      code={draft.code || ""}
      initialCode={task.initial_code || ""}
      testCases={testSuite.cases}
      results={results}
      onAppliedPatch={async () => {
        const fresh = await api<TaskDetails>(`/tasks/${encodeURIComponent(task.id)}?record_open=false`);
        onTaskChange(fresh);
        await refresh().catch(() => undefined);
      }}
      onClose={() => {
        setWebAiMode(null);
        setWebAiFocus(null);
      }}
    />}
    {isEditing && <TaskForm task={task} onClose={() => setIsEditing(false)} onSaved={(updated) => { onTaskChange(updated); setIsEditing(false); if (activeTab === "solution" && !updated.solution?.trim()) setActiveTab("problem"); }} />}
    {isEditingCategories && <Modal title={t("调整题目分类")} onClose={() => setIsEditingCategories(false)} isBusy={isBusy}><p className="muted modal-intro">{t("一道题可以属于多个分类；取消全部选择后进入“未分类”。")}</p><CategoryPicker selected={selectedCategories} onChange={setSelectedCategories} /><ErrorNotice message={error} /><div className="modal-actions"><button className="button" onClick={() => setIsEditingCategories(false)} disabled={isBusy}>{t("取消")}</button><button className="button button-primary" disabled={isBusy} onClick={() => void saveCategories()}>{isBusy ? t("保存中…") : t("保存分类")}</button></div></Modal>}
    {confirmation && <Modal title={confirmation === "delete" ? t("删除这个问题？") : t("重置代码？")} onClose={() => setConfirmation(null)} isBusy={isBusy}><p className="muted">{confirmation === "delete" ? t("“{0}”及其个人解法、代码草稿和完成记录将被删除。建议先在题库页导出备份。", task.title) : t("当前代码草稿将恢复为题目的初始代码。个人解法和完成状态保留。")}</p><ErrorNotice message={error} /><div className="modal-actions"><button className="button" onClick={() => setConfirmation(null)} disabled={isBusy}>{t("取消")}</button><button className={`button ${confirmation === "delete" ? "button-danger" : "button-primary"}`} disabled={isBusy} onClick={() => { if (confirmation === "delete") { void deleteTask(); return; } updateDraft({ code: task.initial_code }); setFailedResult(null); sendRun({ type: "RESET" }); setConfirmation(null); toast.success(t("代码已重置为初始模板")); }}>{isBusy ? t("处理中…") : confirmation === "delete" ? t("确认删除") : t("重置代码")}</button></div></Modal>}
  </main>;
}
