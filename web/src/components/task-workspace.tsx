"use client";

import { useLanguage } from "@/lib/i18n";

import { useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Editor, { loader } from "@monaco-editor/react";
import { Allotment } from "allotment";
import { ArrowLeft, BookOpen, Check, ChevronDown, Code2, ExternalLink, FolderTree, Pencil, Play, RotateCcw, Trash2 } from "lucide-react";
import "allotment/dist/style.css";
import "katex/dist/katex.min.css";
import { api, COMPLETION_LABELS, deleteCustomProblem, errorMessage, problemTitle, safeReturnPath, STATUS_LABELS, TaskDetails, TaskStatus, TestCase } from "@/lib/api";
import { useTaskDraft } from "@/lib/use-task-draft";
import { useTestCases } from "@/lib/use-test-cases";
import { useLibrary } from "./library-provider";
import { CategoryPicker, DifficultyBadge, ErrorNotice, Modal } from "./ui";
import { DialogLoading, LoadingState } from "./loading-state";
import { SubmissionResponse, TestResults } from "./test-results";
import { TestCasesEditor } from "./test-cases-editor";
import { EnvironmentPicker } from "./environment-picker";
import { MarkdownEditor } from "./markdown-editor";
import { MarkdownContent as Markdown } from "./markdown-content";

loader.config({ paths: { vs: "/editor-assets/vs" } });
const TaskForm = dynamic(() => import("./task-form").then((module) => module.TaskForm), { loading: DialogLoading });
const COMPACT_WORKSPACE_QUERY = "(max-width: 760px)";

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

export function TaskWorkspace({ taskId }: { taskId: string }) {
  const { t } = useLanguage();
  const { account, isLoading, markTaskOpened } = useLibrary();
  const accountId = account?.id;
  const canMigrate = account?.role !== "member" && account?.role !== "guest";
  const [hasLegacyProgress] = useState(() => canMigrate && typeof window !== "undefined" && mightNeedLegacyMigration(taskId));
  const [task, setTask] = useState<TaskDetails | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const isWaitingForLegacyMigration = hasLegacyProgress && isLoading;
  useEffect(() => {
    if (isWaitingForLegacyMigration) return;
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
  }, [accountId, taskId, retry, markTaskOpened, isWaitingForLegacyMigration]);

  if (!task) return <div className="workspace-loading"><Link className="text-button" href="/problems"><ArrowLeft size={15} />{t("返回题库")}</Link><ErrorNotice message={error} onRetry={() => setRetry((value) => value + 1)} />{!error && <LoadingState />}</div>;
  return <LoadedWorkspace task={task} onTaskChange={setTask} />;
}

function LoadedWorkspace({ task, onTaskChange }: { task: TaskDetails; onTaskChange: (task: TaskDetails) => void }) {
  const { t, locale, categoryLabel } = useLanguage();
  const localizedTitle = problemTitle(task, locale);
  const { account, categories, refresh } = useLibrary();
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnPath = safeReturnPath(searchParams.get("returnTo"));
  const { draft, updateDraft, flush, saveState, saveError, storageWarning } = useTaskDraft(task);
  const [activeTab, setActiveTab] = useState<"problem" | "solution" | "notes" | "tests" | "results">("problem");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [results, setResults] = useState<SubmissionResponse | null>(null);
  const [error, setError] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [isEditingCategories, setIsEditingCategories] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState(task.category_ids);
  const [confirmation, setConfirmation] = useState<"delete" | "reset" | null>(null);
  const [notesPreview, setNotesPreview] = useState(false);
  const isCompact = useSyncExternalStore(subscribeToCompactWorkspace, isCompactWorkspace, isServerCompact);
  const [compactPanel, setCompactPanel] = useState<"details" | "editor">("details");
  const [hasOpenedEditor, setHasOpenedEditor] = useState(false);
  const isCustom = task.source === "custom";
  const isGuest = account?.role === "guest";
  const canRunCode = account?.role !== "member" && account?.role !== "guest";
  const testSuite = useTestCases(task, (updated) => {
    onTaskChange(updated);
    void refresh().catch(() => undefined);
  });
  const enabledTestCount = testSuite.cases.filter((test) => test.enabled).length;
  const hasSolved = task.progress.status === "solved";
  const saveLabels = { saved: t("已保存到数据库"), pending: t("待保存…"), saving: t("正在保存…"), error: t("保存失败 · 点击重试") };

  async function returnToLibrary() {
    setIsBusy(true);
    setError("");
    try {
      await flush();
      router.push(returnPath, { scroll: false });
      if (draft.draft_updated_at !== task.progress.draft_updated_at) void refresh().catch(() => undefined);
    }
    catch (error) { setError(errorMessage(error)); setIsBusy(false); }
  }

  async function updateStatus(status: TaskStatus) {
    setIsBusy(true);
    setError("");
    try {
      const progress = await api<TaskDetails["progress"]>(`/tasks/${task.id}/progress`, { method: "PATCH", body: JSON.stringify({ status }) });
      onTaskChange({ ...task, progress });
      void refresh().catch(() => undefined);
    } catch (error) { setError(errorMessage(error)); }
    finally { setIsBusy(false); }
  }

  async function runTests() {
    setIsSubmitting(true);
    setResults(null);
    setError("");
    setActiveTab("results");
    setCompactPanel("details");
    try {
      await flush();
      let submissionTask = task;
      if (isCustom) {
        try { submissionTask = await testSuite.save(); }
        catch { setActiveTab("tests"); return; }
      }
      const result = await api<SubmissionResponse>(`/submit/${task.id}`, {
        method: "POST", body: JSON.stringify({ code: draft.code, ...(isCustom ? { tests_revision: submissionTask.tests_revision } : {}) }),
      });
      setResults(result);
      if (result.progress) onTaskChange({ ...submissionTask, progress: { ...submissionTask.progress, ...result.progress } });
      void refresh().catch(() => undefined);
    } catch (error) { setError(errorMessage(error)); }
    finally { setIsSubmitting(false); }
  }

  function changeTestCases(cases: TestCase[]) {
    testSuite.change(cases);
    setResults(null);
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

  return <main className="workspace">
    <div className="workspace-toolbar"><div className="workspace-breadcrumb"><button className="text-button" disabled={isBusy || isSubmitting} onClick={() => void returnToLibrary()}><ArrowLeft size={16} />{t("返回题库")}</button><span className="toolbar-divider" /><span className="truncate">{localizedTitle}</span></div>
      <div className="toolbar-actions">{!isGuest && <button className="button button-small" disabled={isBusy || isSubmitting} onClick={() => { setError(""); setConfirmation("reset"); }}><RotateCcw size={15} />{t("重置代码")}</button>}
        {(isCustom || account?.role === "member") && <button className={`button ${hasSolved ? "button-solved" : ""}`} disabled={isBusy || isSubmitting || testSuite.isSaving} onClick={() => void updateStatus(hasSolved ? "todo" : "solved")}><Check size={16} />{hasSolved ? t("已解决 · 撤销") : t("标记已解决")}</button>}
        {canRunCode && <button className="button button-run" disabled={isSubmitting || isBusy || testSuite.isSaving} onClick={() => void runTests()}><Play size={16} />{isSubmitting ? t("运行中…") : isCustom && !enabledTestCount ? t("运行代码") : t("运行测试")}</button>}</div>
    </div>
    <ErrorNotice message={error || saveError || storageWarning} onRetry={saveError ? () => void flush().catch(() => undefined) : undefined} />
    {isCompact && <nav className="workspace-switch" aria-label={t("做题面板")}>
      <button type="button" className="button" aria-pressed={compactPanel === "details"} onClick={() => setCompactPanel("details")}><BookOpen size={16} />{t("题目与结果")}</button>
      <button type="button" className="button" aria-pressed={compactPanel === "editor"} onClick={() => { setCompactPanel("editor"); setHasOpenedEditor(true); }}><Code2 size={16} />{t("代码编辑器")}</button>
    </nav>}
    <div className="workspace-panes"><Allotment defaultSizes={[100, 100]} minSize={280}>
      <Allotment.Pane visible={!isCompact || compactPanel === "details"}>
      <div className="workspace-left"><div className="workspace-tabs"><button className={activeTab === "problem" ? "active" : ""} onClick={() => setActiveTab("problem")}>{t("问题描述")}</button>{task.solution?.trim() && <button className={activeTab === "solution" ? "active" : ""} onClick={() => setActiveTab("solution")}>{t("题解")}</button>}{!isGuest && <button className={activeTab === "notes" ? "active" : ""} onClick={() => setActiveTab("notes")}>{t("我的解法")}</button>}{isCustom && <button className={activeTab === "tests" ? "active" : ""} onClick={() => setActiveTab("tests")}>{t("测试用例")}{testSuite.isDirty && <span className="tests-unsaved" aria-hidden="true" title={t("有未保存的用例")}>●</span>}</button>}<button className={activeTab === "results" ? "active" : ""} onClick={() => setActiveTab("results")}>{t("测试结果")}{results && results.mode !== "run" && <span className={results.success ? "text-success" : "text-error"}>{results.passed}/{results.total}</span>}</button></div>
        <div className={`workspace-description ${activeTab === "notes" ? "notes-pane" : ""}`}>
          {activeTab === "problem" && <>
            <div className="task-title-row"><h1><span className="task-number">#{Number.isInteger(task.problem_number) ? String(task.problem_number).padStart(2, "0") : "—"}</span>{localizedTitle}</h1><div>{isCustom && <button className="icon-button" aria-label={t("编辑问题")} title={t("编辑问题")} disabled={isBusy || isSubmitting} onClick={() => setIsEditing(true)}><Pencil size={17} /></button>}{isCustom && <button className="text-button danger task-delete-button" type="button" disabled={isBusy || isSubmitting} onClick={() => { setError(""); setConfirmation("delete"); }}><Trash2 size={15} aria-hidden="true" />{t("删除问题")}</button>}</div></div>
            <div className="task-metadata"><DifficultyBadge difficulty={task.difficulty} /><span className={`source-label ${isCustom ? "custom" : ""}`}>{isCustom ? t("自建问题") : t("内置练习")}</span>{hasSolved && <span className="solved-label"><Check size={16} />{t("已解决 ·")} {task.progress.completion_source ? t(COMPLETION_LABELS[task.progress.completion_source]) : t("自行确认")}</span>}
              {isCustom && !hasSolved && <select className="status-select" aria-label={t("问题状态")} value={task.progress.status} disabled={isBusy} onChange={(event) => void updateStatus(event.target.value as TaskStatus)}><option value="todo">{t("未开始")}</option><option value="attempted">{t("进行中")}</option></select>}</div>
            <div className="task-categories">{categories.filter((category) => task.category_ids.includes(category.id)).map((category) => <span className="tag" key={category.id}>{categoryLabel(category)}</span>)}{!isGuest && <button className="text-button" onClick={() => { setSelectedCategories(task.category_ids); setError(""); setIsEditingCategories(true); }}><FolderTree size={14} />{t("调整分类")}</button>}</div>
            {task.source_url && <a className="source-link" href={task.source_url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t("查看问题来源")}</a>}
            {task.description ? <Markdown preserveHeading={isCustom}>{task.description}</Markdown> : <p className="muted">{t("还没有问题描述，点击编辑补充背景和细节。")}</p>}
            {task.hint && <details className="task-hint"><summary><ChevronDown size={16} />{t("提示")}</summary><Markdown>{task.hint}</Markdown></details>}
            {isCustom && <div className="personal-task-note">{enabledTestCount ? t("已启用 {0} 个自定义用例。点击“运行测试”检查代码，全部通过后自动标记完成。", enabledTestCount) : <>{t("可以直接运行右侧代码查看输出，或在")}<button className="text-button" onClick={() => setActiveTab("tests")}>{t("测试用例")}</button>{t("中添加断言来验证结果。")}</>}{t("你也可以手动标记“已解决”。")}</div>}
            {task.progress.solved_at && <p className="solved-date">{t("解决于 {0}", new Date(task.progress.solved_at).toLocaleString(locale))}</p>}
            {task.progress.last_opened_at && <p className="solved-date">{t("最近打开：{0}", new Date(task.progress.last_opened_at).toLocaleString(locale))}</p>}
          </>}
          {activeTab === "solution" && task.solution && <Markdown preserveHeading>{task.solution}</Markdown>}
          {!isGuest && activeTab === "notes" && <><div className="notes-heading"><div><h2>{t("我的解法")}</h2><p className="muted">{t("记录思路、关键代码与踩过的坑，支持 Markdown。")}</p></div><button className="button button-small" onClick={() => setNotesPreview(!notesPreview)}>{notesPreview ? t("继续编辑") : t("预览")}</button></div>{notesPreview ? draft.notes ? <Markdown>{draft.notes}</Markdown> : <div className="empty-state">{t("还没有解法记录。")}</div> : <MarkdownEditor className="notes-editor" rows={12} ariaLabel={t("我的解法")} value={draft.notes} onChange={(notes) => updateDraft({ notes })} placeholder={t("## 解决思路\n\n这次问题的原因是什么？\n\n## 关键实现\n\n## 下次遇到时要注意")} disabled={isBusy} />}</>}
          {activeTab === "results" && <TestResults results={results} isSubmitting={isSubmitting} />}
          {activeTab === "tests" && isCustom && <TestCasesEditor cases={testSuite.cases} onChange={changeTestCases} onSave={() => void testSuite.save().catch(() => undefined)} onDiscard={() => { testSuite.discard(); setResults(null); }} isDirty={testSuite.isDirty} isSaving={testSuite.isSaving} disabled={isBusy || isSubmitting} error={testSuite.error} />}
        </div>
      </div>
      </Allotment.Pane>
      <Allotment.Pane visible={!isCompact || compactPanel === "editor"}>
      <div className="workspace-right"><div className="editor-heading"><span><span className="editor-language-dot" />Python · {isCustom ? t("个人代码草稿") : "PyTorch"}</span>{canRunCode && <EnvironmentPicker />}{account?.role !== "guest" && <button className={`save-indicator ${saveState === "error" ? "text-error" : ""}`} onClick={() => void flush().catch(() => undefined)} disabled={saveState === "saving"}>{saveLabels[saveState]}</button>}</div>
        <div className="editor-container">{(!isCompact || hasOpenedEditor) && <Editor height="100%" language="python" theme="vs-dark" value={draft.code} onChange={(value) => { if ((value ?? "") !== draft.code) updateDraft({ code: value ?? "" }); }} loading={<LoadingState />} options={{ readOnly: isSubmitting || isGuest, automaticLayout: true, minimap: { enabled: false }, fontSize: 14, fontFamily: "'JetBrains Mono', 'Consolas', monospace", lineHeight: 24, padding: { top: 16 }, scrollBeyondLastLine: false, wordWrap: "on", formatOnPaste: true }} />}</div>
        <div className="editor-footer"><span>{t(STATUS_LABELS[task.progress.status])}</span><span>{isCustom ? t("代码与解法自动保存 · 用例需保存") : t("代码与解法自动保存")}</span></div>
      </div>
      </Allotment.Pane>
    </Allotment></div>
    {isEditing && <TaskForm task={task} onClose={() => setIsEditing(false)} onSaved={(updated) => { onTaskChange(updated); setIsEditing(false); if (activeTab === "solution" && !updated.solution?.trim()) setActiveTab("problem"); }} />}
    {isEditingCategories && <Modal title={t("调整题目分类")} onClose={() => setIsEditingCategories(false)} isBusy={isBusy}><p className="muted modal-intro">{t("一道题可以属于多个分类；取消全部选择后进入“未分类”。")}</p><CategoryPicker selected={selectedCategories} onChange={setSelectedCategories} /><ErrorNotice message={error} /><div className="modal-actions"><button className="button" onClick={() => setIsEditingCategories(false)} disabled={isBusy}>{t("取消")}</button><button className="button button-primary" disabled={isBusy} onClick={() => void saveCategories()}>{isBusy ? t("保存中…") : t("保存分类")}</button></div></Modal>}
    {confirmation && <Modal title={confirmation === "delete" ? t("删除这个问题？") : t("重置代码？")} onClose={() => setConfirmation(null)} isBusy={isBusy}><p className="muted">{confirmation === "delete" ? t("“{0}”及其个人解法、代码草稿和完成记录将被删除。建议先在题库页导出备份。", task.title) : t("当前代码草稿将恢复为题目的初始代码。个人解法和完成状态保留。")}</p><ErrorNotice message={error} /><div className="modal-actions"><button className="button" onClick={() => setConfirmation(null)} disabled={isBusy}>{t("取消")}</button><button className={`button ${confirmation === "delete" ? "button-danger" : "button-primary"}`} disabled={isBusy} onClick={() => { if (confirmation === "delete") { void deleteTask(); return; } updateDraft({ code: task.initial_code }); setResults(null); setConfirmation(null); }}>{isBusy ? t("处理中…") : confirmation === "delete" ? t("确认删除") : t("重置代码")}</button></div></Modal>}
  </main>;
}
