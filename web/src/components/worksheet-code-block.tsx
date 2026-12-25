"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  FileCode2,
  Pencil,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  deleteCustomProblem,
  errorMessage,
  problemTitle,
  STATUS_LABELS,
  type TaskDetails,
  type TaskStatus,
  type TestCase,
} from "@/lib/api";
import { categoryTagClass, sortCategoriesByLayer } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import { useTaskDraft } from "@/lib/use-task-draft";
import { useTestCases } from "@/lib/use-test-cases";
import { CODE_FONT_STACKS, readVisualPreferences, triggerCelebration, VISUAL_EVENT, type CodeFontId } from "@/lib/visual-assets";
import { useLibraryActions, useLibraryIdentity, useLibraryStructure } from "./library-provider";
import { DialogLoading, LoadingState } from "./loading-state";
import { MarkdownContent as Markdown } from "./markdown-content";
import { IntuitionPlayPane } from "./intuition-play-pane";
import type { ProblemImportReport } from "./problem-import";
import {
  formatProbeEntryCompact,
  formatProbeRecordInline,
  type LineProbePayload,
  type SubmissionResponse,
  TestResults,
} from "./test-results";
import { DifficultyBadge, ErrorNotice, Modal } from "./ui";

const Editor = dynamic(() => import("./workspace-code-editor"), { ssr: false, loading: LoadingState });
const EnvironmentPicker = dynamic(() => import("./environment-picker").then((m) => m.EnvironmentPicker), { ssr: false });
const MarkdownEditor = dynamic(() => import("./markdown-editor").then((m) => m.MarkdownEditor), { loading: LoadingState });
const TestCasesEditor = dynamic(() => import("./test-cases-editor").then((m) => m.TestCasesEditor), { loading: LoadingState });
const TaskForm = dynamic(() => import("./task-form").then((m) => m.TaskForm), { loading: DialogLoading });

function extractPatchJson(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const fenced = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) return fenced[1].trim();
  const lo = trimmed.indexOf("{");
  const hi = trimmed.lastIndexOf("}");
  return lo !== -1 && hi > lo ? trimmed.slice(lo, hi + 1) : trimmed;
}

function buildBlockAiPrompt(
  task: TaskDetails,
  title: string,
  description: string,
  code: string,
  results: SubmissionResponse | null,
): string {
  const lines: string[] = [
    `# TorchCode 代码块精准分析（#${task.problem_number} ${title}）`,
    "",
    "请简短清晰回复（每条 <= 2-3 句，直接定位根因与修改行）。",
    "",
    "## 规格说明",
    description.slice(0, 4000),
    "",
    "## 当前代码",
    "```python",
    code.slice(0, 5000),
    "```",
  ];
  if (results?.line_probes) {
    const probeLines = Object.values(results.line_probes.lines)
      .map((rec) => `L${rec.line}: ${formatProbeRecordInline(rec).trim()}`)
      .slice(0, 30);
    if (probeLines.length) {
      lines.push(
        "",
        `## 实测逐行张量探针（用例：${results.line_probes.test_name || "run"}）`,
        "```text",
        ...probeLines,
        ...(results.line_probes.error_line
          ? [`!! L${results.line_probes.error_line}: ${results.line_probes.error_msg || "Runtime error"}`]
          : []),
        "```",
      );
    }
  }
  if (results && !results.success) {
    const failed = results.tests.filter((t) => !t.passed).slice(0, 3);
    lines.push("", `## 失败测试（通过 ${results.passed}/${results.total}）`);
    if (results.error) lines.push(`- 错误：${results.error}`);
    for (const f of failed) {
      lines.push(`- ${f.name}: ${f.error_msg || "failed"}`);
      if (f.failure_detail) {
        lines.push(`  actual=${f.failure_detail.actual} expected=${f.failure_detail.expected}`);
      }
    }
  }
  return lines.join("\n");
}

function LoadedCodeBlock({
  task,
  onTaskChange,
  isActive,
  onActivate,
  moduleBadge,
  defaultSpecOpen,
  onCodeEdited,
  onDeleted,
}: {
  task: TaskDetails;
  onTaskChange: (next: TaskDetails) => void;
  isActive: boolean;
  onActivate: () => void;
  moduleBadge?: string;
  defaultSpecOpen: boolean;
  onCodeEdited?: (taskId: string) => void;
  onDeleted?: (taskId: string) => void;
}) {
  const { t, locale, categoryLabel } = useLanguage();
  const zh = locale === "zh-CN";
  const { account } = useLibraryIdentity();
  const { categories } = useLibraryStructure();
  const { refresh, updateTaskProgress } = useLibraryActions();

  const localizedTitle = problemTitle(task, locale);
  const description = (locale === "en" && task.description_en) || task.description;
  const solution = (locale === "en" && task.solution_en) || task.solution;
  const isCustom = task.source === "custom";
  const isGuest = account?.role === "guest";
  const canRunCode = account?.role !== "member" && account?.role !== "guest";

  const { draft, updateDraft, flush, saveState, saveError } = useTaskDraft(task);
  const testSuite = useTestCases(task, (updated) => {
    onTaskChange(updated);
    void refresh().catch(() => undefined);
  });

  const [specOpen, setSpecOpen] = useState(defaultSpecOpen);
  const [drawerTab, setDrawerTab] = useState<"none" | "results" | "solution" | "notes" | "tests" | "patch">("none");
  const [blockMode, setBlockMode] = useState<"code" | "learn">("code");
  const [codeLanguage, setCodeLanguage] = useState<"python" | "c" | "cpp">("python");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [results, setResults] = useState<SubmissionResponse | null>(null);
  const [runError, setRunError] = useState("");
  const [inspectedLine, setInspectedLine] = useState<number | null>(null);
  const [editorCodeFont, setEditorCodeFont] = useState<CodeFontId>(() => readVisualPreferences().codeFont);
  const [patchText, setPatchText] = useState("");
  const [patchError, setPatchError] = useState("");
  const [isApplyingPatch, setIsApplyingPatch] = useState(false);
  const [isEditingTask, setIsEditingTask] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"reset" | "delete" | null>(null);

  useEffect(() => {
    const syncFont = () => setEditorCodeFont(readVisualPreferences().codeFont);
    window.addEventListener(VISUAL_EVENT, syncFont);
    return () => window.removeEventListener(VISUAL_EVENT, syncFont);
  }, []);

  const lineProbes: LineProbePayload | null = results?.line_probes ?? null;
  const inspectedRecord = inspectedLine && lineProbes?.lines ? lineProbes.lines[String(inspectedLine)] ?? null : null;

  const autoAlertLine = useMemo(() => {
    if (!lineProbes) return null;
    if (lineProbes.error_line) return lineProbes.error_line;
    for (const rec of Object.values(lineProbes.lines)) {
      if (rec.has_nan || rec.has_inf) return rec.line;
    }
    return null;
  }, [lineProbes]);

  const effectiveInspectLine = inspectedLine ?? autoAlertLine;
  const effectiveInspectRecord =
    effectiveInspectLine && lineProbes?.lines ? lineProbes.lines[String(effectiveInspectLine)] ?? null : inspectedRecord;

  const codeLines = useMemo(() => (draft.code || "").split("\n"), [draft.code]);
  const editorHeight = Math.max(220, Math.min(540, codeLines.length * 24 + 54));

  const runBlock = useCallback(async () => {
    if (!canRunCode || isSubmitting) return;
    setIsSubmitting(true);
    setRunError("");
    setInspectedLine(null);
    try {
      await flush();
      let submissionTask = task;
      if (isCustom) {
        submissionTask = await testSuite.save();
      }
      const res = await api<SubmissionResponse>(`/submit/${encodeURIComponent(task.id)}`, {
        method: "POST",
        body: JSON.stringify({
          code: draft.code,
          language: codeLanguage,
          ...(isCustom ? { tests_revision: submissionTask.tests_revision } : {}),
        }),
      });
      setResults(res);
      if (res.progress) {
        onTaskChange({ ...submissionTask, progress: { ...submissionTask.progress, ...res.progress } });
        updateTaskProgress(task.id, res.progress);
      }
      if (res.success && res.mode !== "run" && res.total > 0) {
        playSfx("success");
        triggerCelebration();
        toast.success(t("全部 {0}/{1} 个测试用例通过！", res.passed, res.total));
      } else if (!res.success) {
        setDrawerTab("results");
      }
    } catch (caught) {
      setRunError(errorMessage(caught));
      setDrawerTab("results");
    } finally {
      setIsSubmitting(false);
    }
  }, [canRunCode, codeLanguage, draft.code, flush, isCustom, isSubmitting, onTaskChange, t, task, testSuite, updateTaskProgress]);

  const runRef = useRef(runBlock);
  useEffect(() => {
    runRef.current = runBlock;
  }, [runBlock]);

  useEffect(() => {
    if (!isActive || !canRunCode) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void runRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, canRunCode]);

  async function toggleSolved() {
    const next: TaskStatus = task.progress.status === "solved" ? "todo" : "solved";
    try {
      const progress = await api<TaskDetails["progress"]>(`/tasks/${encodeURIComponent(task.id)}/progress`, {
        method: "PATCH",
        body: JSON.stringify({ status: next }),
      });
      onTaskChange({ ...task, progress });
      updateTaskProgress(task.id, progress);
      toast.success(next === "solved" ? t("已标记为已解决") : t("已更新题目状态"));
    } catch (caught) {
      toast.error(errorMessage(caught));
    }
  }

  async function copyBlockForAi() {
    const prompt = buildBlockAiPrompt(task, localizedTitle, description || "", draft.code, results);
    try {
      await navigator.clipboard.writeText(prompt);
      playSfx("tick");
      toast.success(zh ? "已复制代码块 + 实测逐行张量探针，可直接发给 Web AI" : "Copied block + live line tensor probes for Web AI");
    } catch {
      toast.error(t("复制失败"));
    }
  }

  async function applyInlinePatch() {
    const cleaned = extractPatchJson(patchText);
    if (!cleaned) {
      setPatchError(t("请先粘贴 Web AI 返回的局部补丁 JSON。"));
      return;
    }
    setIsApplyingPatch(true);
    setPatchError("");
    try {
      let body = cleaned;
      try {
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed === "object") {
          if (Array.isArray(parsed.patches)) {
            for (const entry of parsed.patches) {
              if (entry && typeof entry === "object" && !entry.target_id && !entry.problem_number) {
                entry.target_id = task.id;
              }
            }
          } else if (!parsed.target_id && !parsed.problem_number) {
            parsed.target_id = task.id;
          }
          body = JSON.stringify(parsed);
        }
      } catch { /* backend reports structured error */ }
      const report = await api<ProblemImportReport>("/problem-import?apply=true", {
        method: "POST",
        body,
      });
      const fresh = await api<TaskDetails>(`/tasks/${encodeURIComponent(task.id)}?record_open=false`);
      onTaskChange(fresh);
      await refresh().catch(() => undefined);
      setPatchText("");
      setDrawerTab("none");
      toast.success(
        t(
          "局部修改已立即生效：{0}（其余未提及部分保持不变）",
          report.problems?.[0]?.changed_fields?.join("、") || t("已更新指定片段"),
        ),
      );
    } catch (caught) {
      setPatchError(errorMessage(caught));
    } finally {
      setIsApplyingPatch(false);
    }
  }

  async function handleDelete() {
    try {
      await flush();
      await deleteCustomProblem(task.id);
      await refresh().catch(() => undefined);
      setConfirmAction(null);
      onDeleted?.(task.id);
    } catch (caught) {
      toast.error(errorMessage(caught));
    }
  }

  const hasSolved = task.progress.status === "solved";
  const probedLineCount = lineProbes ? Object.keys(lineProbes.lines).length : 0;
  const sortedCats = sortCategoriesByLayer(categories.filter((c) => task.category_ids.includes(c.id)));

  return (
    <article
      className={`ws-block${isActive ? " is-active" : ""}${hasSolved ? " is-solved" : ""}`}
      data-worksheet-block={task.id}
      onClick={() => {
        if (!isActive) onActivate();
      }}
    >
      {/* Block Header & Spec Toggle */}
      <header className="ws-block-head">
        <div className="ws-block-title-row">
          <button
            type="button"
            className="ws-spec-toggle"
            aria-expanded={specOpen}
            aria-label={specOpen ? (zh ? "折叠题面规格" : "Collapse spec") : (zh ? "展开题面规格" : "Expand spec")}
            onClick={(e) => {
              e.stopPropagation();
              setSpecOpen((v) => !v);
            }}
          >
            {specOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
          <span className="ws-block-badge">
            {moduleBadge || `#${Number.isInteger(task.problem_number) ? String(task.problem_number).padStart(2, "0") : "—"}`}
          </span>
          <h2 className="ws-block-title">{localizedTitle}</h2>
          <DifficultyBadge difficulty={task.difficulty} />
          <span className={`ws-status-dot is-${task.progress.status}`}>
            {hasSolved ? <Check size={12} /> : null}
            {t(STATUS_LABELS[task.progress.status])}
          </span>
          {sortedCats.slice(0, 2).map((cat) => (
            <span key={cat.id} className={categoryTagClass(cat)}>
              {categoryLabel(cat)}
            </span>
          ))}
        </div>

        <div className="ws-block-actions" onClick={(e) => e.stopPropagation()}>
          {isCustom && (
            <button
              type="button"
              className="ws-chip-btn"
              aria-label={t("编辑问题")}
              onClick={() => setIsEditingTask(true)}
            >
              <Pencil size={13} />
            </button>
          )}
          {(isCustom || account?.role === "member") && (
            <button
              type="button"
              className={`ws-chip-btn${hasSolved ? " is-ok" : ""}`}
              onClick={() => void toggleSolved()}
            >
              <Check size={13} />
              {hasSolved ? t("已解决") : t("标记已解决")}
            </button>
          )}
          <button
            type="button"
            className="ws-chip-btn"
            onClick={() => void copyBlockForAi()}
            title={zh ? "复制本块规格、代码与实测逐行张量探针发给 Web AI" : "Copy spec, code & live line probes for Web AI"}
          >
            <Copy size={13} />
            {zh ? "复制给 AI" : "Copy for AI"}
          </button>
          {isCustom && (
            <button
              type="button"
              className={`ws-chip-btn${drawerTab === "patch" ? " is-active" : ""}`}
              onClick={() => setDrawerTab((cur) => (cur === "patch" ? "none" : "patch"))}
            >
              <Wand2 size={13} />
              {zh ? "应用补丁" : "Patch"}
            </button>
          )}
        </div>
      </header>

      {/* Inline Source Spec (Markdown + Formulas directly above its Executable Code Block) */}
      {specOpen && (
        <div className="ws-block-spec">
          {description ? (
            <Markdown preserveHeading={isCustom}>{description}</Markdown>
          ) : (
            <p className="muted">{t("还没有问题描述，点击编辑补充背景和细节。")}</p>
          )}
          {task.hint && (
            <details className="task-hint">
              <summary>
                <ChevronDown size={15} />
                {t("提示")}
              </summary>
              <Markdown>{task.hint}</Markdown>
            </details>
          )}
        </div>
      )}

      {/* Executable Code Block Toolbar */}
      <div className="ws-code-bar" onClick={(e) => e.stopPropagation()}>
        <div className="ws-code-bar-left">
          <span className="ws-lang-label">
            <FileCode2 size={13} />
            {isCustom ? (
              <select
                aria-label={t("选择编程语言")}
                className="status-select"
                value={codeLanguage}
                disabled={isSubmitting}
                onChange={(e) => setCodeLanguage(e.target.value as "python" | "c" | "cpp")}
              >
                <option value="python">Python</option>
                <option value="c">C</option>
                <option value="cpp">C++</option>
              </select>
            ) : (
              "Python · PyTorch"
            )}
          </span>

          <div className="ws-inline-switch" role="tablist" aria-label={t("学习模式切换")}>
            <button
              type="button"
              role="tab"
              aria-selected={blockMode === "code"}
              className={blockMode === "code" ? "is-active" : ""}
              onClick={() => setBlockMode("code")}
            >
              <Code2 size={12} />
              {t("完整代码")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={blockMode === "learn"}
              className={blockMode === "learn" ? "is-active" : ""}
              onClick={() => setBlockMode("learn")}
            >
              <Sparkles size={12} />
              {t("轻松学")}
            </button>
          </div>

          {probedLineCount > 0 && (
            <span className="ws-probe-summary-tag">
              {zh
                ? `已捕获 ${probedLineCount} 行实测张量${lineProbes?.capped ? "（循环已自动截断）" : ""}`
                : `${probedLineCount} probed lines${lineProbes?.capped ? " (capped)" : ""}`}
            </span>
          )}
        </div>

        <div className="ws-code-bar-right">
          {canRunCode && codeLanguage === "python" && blockMode === "code" && isActive && <EnvironmentPicker />}
          {!isGuest && (
            <button
              type="button"
              className="ws-chip-btn"
              onClick={() => setConfirmAction("reset")}
              title={t("恢复为题目初始代码")}
            >
              <RotateCcw size={13} />
              {t("重置")}
            </button>
          )}
          {!isGuest && (
            <span className={`ws-save-state${saveState === "error" ? " is-error" : ""}`}>
              {saveState === "saved" ? t("已保存") : saveState === "saving" ? t("保存中…") : saveState === "error" ? t("保存失败") : t("待保存")}
            </span>
          )}
          {canRunCode && blockMode === "code" && (
            <button
              type="button"
              className="button button-primary ws-run-btn"
              disabled={isSubmitting}
              onClick={() => void runBlock()}
              title={zh ? "运行测试并在每行代码末尾显示真实张量探针 (Ctrl+Enter)" : "Run tests & display live per-line tensor probes (Ctrl+Enter)"}
            >
              <Play size={13} />
              {isSubmitting ? t("运行中…") : zh ? "运行与探针" : "Run & Probe"}
            </button>
          )}
        </div>
      </div>

      {/* Main Code Surface: Active-on-Click Monaco OR Lightweight Static Code with Inline Per-Line Tensor Probes */}
      {blockMode === "learn" ? (
        <div className="ws-learn-wrap">
          <IntuitionPlayPane
            taskId={task.id}
            title={localizedTitle}
            description={description || ""}
            solution={solution || ""}
            onSwitchToCode={() => setBlockMode("code")}
            onLoadFullCodeAndRun={
              !isGuest
                ? (fullCode) => {
                    updateDraft({ code: fullCode });
                    onCodeEdited?.(task.id);
                    setBlockMode("code");
                    toast.success(t("已将完整可运行代码填入右侧编辑器，可直接点击「运行测试」验证！"));
                  }
                : undefined
            }
          />
        </div>
      ) : isActive ? (
        <div className="ws-monaco-wrap" style={{ height: editorHeight }}>
          <Editor
            height="100%"
            language={codeLanguage === "c" ? "c" : codeLanguage === "cpp" ? "cpp" : "python"}
            value={draft.code}
            lineProbes={lineProbes}
            onProbeLineSelect={(ln) => {
              if (lineProbes?.lines?.[String(ln)]) setInspectedLine(ln);
            }}
            onChange={(value) => {
              if ((value ?? "") !== draft.code) {
                updateDraft({ code: value ?? "" });
                onCodeEdited?.(task.id);
              }
            }}
            loading={<LoadingState />}
            options={{
              readOnly: isSubmitting || isGuest,
              automaticLayout: true,
              minimap: { enabled: false },
              fontSize: 13.5,
              fontFamily: CODE_FONT_STACKS[editorCodeFont] || "'JetBrains Mono', 'Consolas', monospace",
              fontLigatures: true,
              lineHeight: 24,
              padding: { top: 10, bottom: 10 },
              scrollBeyondLastLine: false,
              wordWrap: "off",
              formatOnPaste: true,
            }}
          />
        </div>
      ) : (
        <div className="ws-static-code" role="button" tabIndex={0} onClick={onActivate} onKeyDown={(e) => { if (e.key === "Enter") onActivate(); }}>
          {codeLines.map((lineText, idx) => {
            const ln = idx + 1;
            const rec = lineProbes?.lines?.[String(ln)];
            const isErr = lineProbes?.error_line === ln;
            const isAlert = Boolean(rec?.has_nan || rec?.has_inf || isErr);
            return (
              <div key={ln} className={`ws-static-line${isAlert ? " is-alert" : ""}`}>
                <span className="ws-static-ln">{ln}</span>
                <code className="ws-static-src">{lineText || " "}</code>
                {(rec || isErr) && (
                  <span className={`ws-static-probe${isAlert ? " is-alert" : ""}`}>
                    {isErr ? `!! ${lineProbes?.error_msg || "Error"}` : rec ? formatProbeRecordInline(rec) : ""}
                  </span>
                )}
              </div>
            );
          })}
          <span className="ws-static-hint">{zh ? "点击任意代码行激活实时编辑器" : "Click any line to activate editor"}</span>
        </div>
      )}

      {/* Inline Clicked/Alert Probed Line Detail Strip */}
      {effectiveInspectRecord && (
        <div className={`ws-probe-detail${effectiveInspectRecord.has_nan || effectiveInspectRecord.has_inf ? " is-alert" : ""}`}>
          <div className="ws-probe-detail-head">
            <span>
              {(effectiveInspectRecord.has_nan || effectiveInspectRecord.has_inf) && (
                <AlertTriangle size={13} aria-hidden="true" />
              )}
              <strong>L{effectiveInspectRecord.line}</strong>
              {effectiveInspectRecord.hits > 1 && <small>×{effectiveInspectRecord.hits}</small>}
              {lineProbes?.test_name && <small>· {lineProbes.test_name}</small>}
            </span>
            <button type="button" className="ws-chip-btn" onClick={() => setInspectedLine(null)}>
              {t("关闭")}
            </button>
          </div>
          <div className="ws-probe-detail-entries">
            {effectiveInspectRecord.entries.map((entry, idx) => (
              <div key={`${entry.name}-${idx}`} className="ws-probe-entry-row">
                <code>{formatProbeEntryCompact(entry)}</code>
                {entry.mean !== undefined && <span className="ws-probe-meta">mean={entry.mean}</span>}
                {entry.device && <span className="ws-probe-meta">{entry.device}</span>}
                {entry.sample && entry.sample.length > 0 && (
                  <span className="ws-probe-sample">sample=[{entry.sample.join(", ")}]</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inline Footer Disclosures (Results / Solution / Notes / Tests / Patch) */}
      <div className="ws-block-foot" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={`ws-foot-tab${drawerTab === "results" ? " is-active" : ""}`}
          onClick={() => setDrawerTab((cur) => (cur === "results" ? "none" : "results"))}
        >
          {t("测试结果")}
          {results && results.mode !== "run" && (
            <span className={results.success ? "text-success" : "text-error"}>
              {results.passed}/{results.total}
            </span>
          )}
        </button>
        {solution?.trim() && (
          <button
            type="button"
            className={`ws-foot-tab${drawerTab === "solution" ? " is-active" : ""}`}
            onClick={() => setDrawerTab((cur) => (cur === "solution" ? "none" : "solution"))}
          >
            {t("题解")}
          </button>
        )}
        {!isGuest && (
          <button
            type="button"
            className={`ws-foot-tab${drawerTab === "notes" ? " is-active" : ""}`}
            onClick={() => setDrawerTab((cur) => (cur === "notes" ? "none" : "notes"))}
          >
            {t("我的解法")}
          </button>
        )}
        {isCustom && (
          <button
            type="button"
            className={`ws-foot-tab${drawerTab === "tests" ? " is-active" : ""}`}
            onClick={() => setDrawerTab((cur) => (cur === "tests" ? "none" : "tests"))}
          >
            {t("测试用例")} ({testSuite.cases.length})
          </button>
        )}
        {isCustom && (
          <button
            type="button"
            className="ws-foot-tab is-danger"
            onClick={() => setConfirmAction("delete")}
          >
            <Trash2 size={12} />
            {t("删除")}
          </button>
        )}
      </div>

      <ErrorNotice message={runError || saveError} />

      {drawerTab === "results" && (
        <div className="ws-block-drawer">
          <TestResults
            results={results}
            isSubmitting={isSubmitting}
            code={draft.code}
            language={codeLanguage}
            onRunTests={canRunCode ? () => void runBlock() : undefined}
          />
        </div>
      )}

      {drawerTab === "solution" && solution && (
        <div className="ws-block-drawer">
          <Markdown preserveHeading>{solution}</Markdown>
        </div>
      )}

      {drawerTab === "notes" && !isGuest && (
        <div className="ws-block-drawer">
          <MarkdownEditor
            className="notes-editor"
            rows={6}
            ariaLabel={t("我的解法")}
            value={draft.notes}
            onChange={(notes) => updateDraft({ notes })}
            placeholder={t("## 解决思路\n\n这次问题的原因是什么？")}
          />
        </div>
      )}

      {drawerTab === "tests" && isCustom && (
        <div className="ws-block-drawer">
          <TestCasesEditor
            cases={testSuite.cases}
            onChange={(cases: TestCase[]) => {
              testSuite.change(cases);
              setResults(null);
            }}
            onSave={() => void testSuite.save().catch(() => undefined)}
            onDiscard={() => {
              testSuite.discard();
              setResults(null);
            }}
            isDirty={testSuite.isDirty}
            isSaving={testSuite.isSaving}
            disabled={isSubmitting}
            error={testSuite.error}
          />
        </div>
      )}

      {drawerTab === "patch" && isCustom && (
        <div className="ws-block-drawer">
          <label className="form-label">
            {t("第 2 步：直接贴回 Web AI 返回的补丁 JSON（未提及字段原样保留）")}
            <textarea
              className="field code-input"
              rows={4}
              value={patchText}
              onChange={(e) => {
                setPatchText(e.target.value);
                setPatchError("");
              }}
              placeholder={t("粘贴 ```json 局部补丁后直接点下方按钮生效，无需离开当前题目…")}
            />
          </label>
          <ErrorNotice message={patchError} />
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className="button button-primary button-small"
              disabled={isApplyingPatch || !patchText.trim()}
              onClick={() => void applyInlinePatch()}
            >
              <Wand2 size={13} />
              {t(isApplyingPatch ? "应用中…" : "立即应用局部修改")}
            </button>
          </div>
        </div>
      )}

      {isEditingTask && (
        <TaskForm
          task={task}
          onClose={() => setIsEditingTask(false)}
          onSaved={(updated) => {
            onTaskChange(updated);
            setIsEditingTask(false);
          }}
        />
      )}

      {confirmAction && (
        <Modal
          title={confirmAction === "delete" ? t("删除这个问题？") : t("重置代码？")}
          onClose={() => setConfirmAction(null)}
        >
          <p className="muted">
            {confirmAction === "delete"
              ? t("“{0}”及其个人解法、代码草稿和完成记录将被删除。建议先在题库页导出备份。", task.title)
              : t("当前代码草稿将恢复为题目的初始代码。个人解法和完成状态保留。")}
          </p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setConfirmAction(null)}>
              {t("取消")}
            </button>
            <button
              type="button"
              className={`button ${confirmAction === "delete" ? "button-danger" : "button-primary"}`}
              onClick={() => {
                if (confirmAction === "delete") {
                  void handleDelete();
                  return;
                }
                updateDraft({ code: task.initial_code });
                setResults(null);
                setConfirmAction(null);
                toast.success(t("代码已重置为初始模板"));
              }}
            >
              {confirmAction === "delete" ? t("确认删除") : t("重置代码")}
            </button>
          </div>
        </Modal>
      )}
    </article>
  );
}

export function WorksheetCodeBlock({
  taskId,
  initialTask = null,
  isActive,
  onActivate,
  moduleBadge,
  defaultSpecOpen = true,
  onCodeEdited,
  onDeleted,
}: {
  taskId: string;
  initialTask?: TaskDetails | null;
  isActive: boolean;
  onActivate: () => void;
  moduleBadge?: string;
  defaultSpecOpen?: boolean;
  onCodeEdited?: (taskId: string) => void;
  onDeleted?: (taskId: string) => void;
}) {
  const { markTaskOpened } = useLibraryActions();
  const [task, setTask] = useState<TaskDetails | null>(() => (initialTask?.id === taskId ? initialTask : null));
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialTask?.id === taskId) return;
    const controller = new AbortController();
    api<TaskDetails>(`/tasks/${encodeURIComponent(taskId)}`, { signal: controller.signal })
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setTask(loaded);
        setError("");
        if (loaded.progress.last_opened_at) markTaskOpened(loaded.id, loaded.progress.last_opened_at);
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(errorMessage(caught));
      });
    return () => controller.abort();
  }, [initialTask, markTaskOpened, taskId]);

  if (error) return <ErrorNotice message={error} />;
  if (!task || task.id !== taskId) {
    return (
      <div className="ws-block ws-block-loading">
        <LoadingState />
      </div>
    );
  }
  return (
    <LoadedCodeBlock
      key={task.id}
      task={task}
      onTaskChange={setTask}
      isActive={isActive}
      onActivate={onActivate}
      moduleBadge={moduleBadge}
      defaultSpecOpen={defaultSpecOpen}
      onCodeEdited={onCodeEdited}
      onDeleted={onDeleted}
    />
  );
}
