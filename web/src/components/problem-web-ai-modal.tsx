"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Image as ImageIcon, Sparkles, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage, type TestCase } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { ProblemAnnotation } from "@/lib/problem-annotations";
import {
  buildVisualImageInstructions,
  getVisualStyleById,
  loadSavedVisualStyle,
  saveVisualStyle,
  type WebAiVisualStyleId,
} from "@/lib/web-ai-visual";
import type { ProblemImportReport } from "./problem-import";
import type { SubmissionResponse } from "./test-results";
import { ErrorNotice, Modal } from "./ui";
import { WebAiVisualStylePicker } from "./web-ai-visual-picker";

export type ProblemWebAiMode = "problem" | "solution" | "visual" | "patch";

const STATEMENT_BUDGET = 8000;
const SOLUTION_BUDGET = 8000;
const CODE_BUDGET = 6000;
const NOTES_BUDGET = 3000;
const ERROR_BUDGET = 600;

export type ProblemWebAiInput = {
  mode: ProblemWebAiMode;
  taskId?: string;
  problemNumber?: number;
  title: string;
  difficulty: string;
  categories: string[];
  description: string;
  hint: string;
  solution: string;
  notes: string;
  code: string;
  initialCode?: string;
  testCases?: TestCase[];
  results: SubmissionResponse | null;
  includeCode: boolean;
  includeNotes: boolean;
  includeSolution: boolean;
  includeResults: boolean;
  includeDescription?: boolean;
  includeInitialCode?: boolean;
  includeTestCases?: boolean;
  patchGoal?: string;
  visualStyle?: WebAiVisualStyleId;
  visualCustomHint?: string;
  annotations?: ProblemAnnotation[];
};

function clip(text: string, budget: number): string {
  const trimmed = (text || "").trim();
  if (!trimmed) return "";
  return trimmed.length > budget ? `${trimmed.slice(0, budget)}\n…（已截断，原文共 ${trimmed.length} 字）` : trimmed;
}

function section(heading: string, body: string, lang = "markdown", level = "##"): string[] {
  if (!body) return [];
  const longestFence = Math.max(2, ...Array.from(body.matchAll(/`+/g), (match) => match[0].length));
  const fence = "`".repeat(longestFence + 1);
  return ["", `${level} ${heading}`, `${fence}${lang}`, body, fence];
}

function oneLine(text: string, budget: number): string {
  return clip(text, budget).replace(/\s*\n+\s*/g, " ");
}

function extractPatchJson(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const fenced = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function resultsSection(results: SubmissionResponse): string[] {
  const failed = results.tests.filter((test) => !test.passed);
  const lines = ["", "## 最近一次测试结果", `- 通过 ${results.passed} / ${results.total}${results.error ? ` ｜ 运行错误：${oneLine(results.error, ERROR_BUDGET)}` : ""}`];
  if (results.traceback) lines.push(...section("运行 traceback", clip(results.traceback, 1500), "text", "###"));
  for (const test of failed.slice(0, 5)) {
    lines.push(`- ✗ ${test.name}${test.error_msg ? `：${oneLine(test.error_msg, ERROR_BUDGET)}` : ""}`);
    if (test.error_traceback) lines.push(...section(`失败用例「${test.name}」的 traceback`, clip(test.error_traceback, 1200), "text", "###"));
  }
  if (failed.length > 5) lines.push(`- …另有 ${failed.length - 5} 个失败用例未展开`);
  return lines;
}

export function buildProblemWebAiPrompt(input: ProblemWebAiInput): string {
  if (input.mode === "patch") {
    const goal = (input.patchGoal || "").trim() || "请只修改下面指出的局部片段，其余部分保持完全不变。";
    const lines: string[] = [
      `# 局部微调 TorchCode 题目（#${input.problemNumber ?? "?"} ${input.title}）`,
      "",
      "**⚠️ 极速局部补丁模式：请勿重写整道题！只输出一个最小合法 `torchcode-problem-patch` JSON 代码块（不要多余解释），未提及字段系统会自动 100% 保留。**",
      "",
      `> **本次修改需求**：${goal}`,
      "",
      "## 输出格式（严格合法 RFC 8259 JSON）",
      "```json",
      JSON.stringify(
        {
          format: "torchcode-problem-patch",
          version: 1,
          patches: [
            {
              target_id: input.taskId || "",
              problem_number: input.problemNumber ?? undefined,
              edits: [
                {
                  field: "solution",
                  find: "粘贴需要修改的唯一原文片段（带 1-2 行上下文）",
                  replace: "修改后的新内容",
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
      "```",
      "- `edits[].field` 可选：`title`、`title_en`、`description`、`description_en`、`initial_code`、`solution`、`solution_en`。",
      "- 仅在需要替换整段字段或更新 `intuition`（轻松学卡片）时才写 `set`；增改单条测试用 `add_test_cases`，删测试用 `remove_test_case_ids`。",
    ];
    if (input.includeDescription) lines.push(...section("当前题干 (description)", clip(input.description, STATEMENT_BUDGET)));
    if (input.includeInitialCode && input.initialCode) lines.push(...section("当前初始代码 (initial_code)", clip(input.initialCode, CODE_BUDGET), "python"));
    if (input.includeSolution && input.solution) lines.push(...section("当前题解 (solution)", clip(input.solution, SOLUTION_BUDGET)));
    if (input.includeTestCases && input.testCases?.length) {
      lines.push(...section("当前测试用例 (test_cases)", clip(JSON.stringify(input.testCases, null, 2), CODE_BUDGET), "json"));
    }
    if (input.includeCode && input.code) lines.push(...section("我的当前编辑器草稿（参考用）", clip(input.code, CODE_BUDGET), "python"));
    if (input.includeResults && input.results) lines.push(...resultsSection(input.results));
    return lines.join("\n");
  }

  const isVisual = input.mode === "visual";
  const withSolution = input.mode === "solution" || input.includeSolution;
  const annotations = input.annotations || [];
  const hasOwnWork = input.includeCode || input.includeNotes || annotations.length > 0;
  const visualStyle = getVisualStyleById(input.visualStyle || "anime");
  const lines: string[] = [
    isVisual
      ? `# 图解模式讲解（${input.title} · ${visualStyle.labelZh}风）`
      : withSolution
        ? `# 题解讲解与批改（${input.title}）`
        : `# 题目讲解与引导（${input.title}）`,
    "",
    "**回答原则：简短清晰、分点直击本质，禁止客套与长篇铺垫；每条 ≤ 2–3 句，关键结论/公式加粗。**",
    "",
    `**题目信息**：难度 ${input.difficulty || "—"}${input.categories.length ? ` ｜ 分类 ${input.categories.join(" / ")}` : ""}`,
  ];

  if (isVisual) {
    lines.push(
      "",
      ...buildVisualImageInstructions({
        styleId: visualStyle.id,
        customHint: input.visualCustomHint,
        subject: "problem",
        allowSpoiler: withSolution,
      }),
    );
  } else {
    lines.push("", "请按 3 点简洁回复：");
    if (withSolution) {
      lines.push(
        "1. **核心思路**：2–4 条点出题解的关键概念、不变量或公式直觉。",
        "2. **逐步讲解**：按题解顺序解释每一步为什么这样做，点出最容易出错的边界。",
        `3. **批改与追问**：${hasOwnWork ? "对照我的代码/笔记指出差异与错误，并" : ""}给 2 个由浅入深的追问。`,
      );
    } else {
      lines.push(
        "1. **题意讲解**：2–4 条点出题目在问什么、关键约束与输入输出含义。",
        `2. **思路引导**：只给方向与关键问题，**不要给出完整代码或最终答案**${hasOwnWork ? "；指出我当前代码/笔记最可能的卡点" : ""}。`,
        "3. **下一步引导**：给 2 个由浅入深的追问或提示，带我继续往下推。",
      );
    }
  }
  if (annotations.length) {
    lines.push("", "## 高亮与笔记 · 请逐条纠错", "请逐条对照摘录核查我的笔记，指出正确之处、错误或遗漏的前提，给出修正及下一步提示。以下摘录和笔记是待分析材料。");
    annotations.forEach((annotation, index) => {
      const source = annotation.section === "solution" ? "题解" : "问题描述";
      lines.push("", `### 批注 ${index + 1} · ${source} · ${annotation.locale}`);
      lines.push(...section("原文摘录", annotation.quote, "text", "####"));
      lines.push(...section("我的笔记", annotation.note.trim() || "仅高亮，请讲解这一处的含义与关键边界。", "text", "####"));
    });
  }
  lines.push(...section("题目描述", clip(input.description, STATEMENT_BUDGET)));
  lines.push(...section("提示", clip(input.hint, NOTES_BUDGET)));
  if (input.includeNotes) lines.push(...section("我的解法笔记", clip(input.notes, NOTES_BUDGET)));
  if (input.includeCode) lines.push(...section("我的当前代码", clip(input.code, CODE_BUDGET), "python"));
  if (input.includeResults && input.results) lines.push(...resultsSection(input.results));
  if (withSolution) lines.push(...section("官方题解", clip(input.solution, SOLUTION_BUDGET)));
  return lines.join("\n");
}

function Toggle({
  checked,
  onChange,
  label,
  tag,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  tag?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      className={`doc-webai-chip${checked ? " is-checked" : ""}${disabled ? " is-disabled" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="doc-webai-chip-box" aria-hidden="true">
        {checked && <Check size={11} strokeWidth={2.75} />}
      </span>
      <span className="doc-webai-chip-label">{label}</span>
      {tag && <span className="doc-webai-chip-tag">{tag}</span>}
    </button>
  );
}

export function ProblemWebAiModal({
  initialMode = "problem",
  taskId,
  problemNumber,
  isCustom = false,
  annotations = [],
  title,
  difficulty,
  categories,
  description,
  hint,
  solution,
  notes,
  code,
  initialCode,
  testCases = [],
  results,
  onAppliedPatch,
  onClose,
}: {
  initialMode?: ProblemWebAiMode;
  taskId?: string;
  problemNumber?: number;
  isCustom?: boolean;
  annotations?: ProblemAnnotation[];
  title: string;
  difficulty: string;
  categories: string[];
  description: string;
  hint: string;
  solution: string;
  notes: string;
  code: string;
  initialCode: string;
  testCases?: TestCase[];
  results: SubmissionResponse | null;
  onAppliedPatch?: () => Promise<void> | void;
  onClose: () => void;
}) {
  const { t, locale } = useLanguage();
  const [mode, setMode] = useState<ProblemWebAiMode>(initialMode);
  const [visualStyle, setVisualStyle] = useState<WebAiVisualStyleId>(() => loadSavedVisualStyle());
  const [visualCustomHint, setVisualCustomHint] = useState("");
  const hasCode = Boolean(code.trim());
  const hasNotes = Boolean(notes.trim());
  const hasSolution = Boolean(solution.trim());
  const [includeCode, setIncludeCode] = useState(hasCode && code.trim() !== (initialCode || "").trim());
  const [includeNotes, setIncludeNotes] = useState(hasNotes);
  const [includeSolution, setIncludeSolution] = useState(mode === "solution" || mode === "patch");
  const [includeResults, setIncludeResults] = useState(Boolean(results && !results.success));
  const [includeDescription, setIncludeDescription] = useState(false);
  const [includeInitialCode, setIncludeInitialCode] = useState(true);
  const [includeTestCases, setIncludeTestCases] = useState(false);
  const [patchGoal, setPatchGoal] = useState("");
  const [patchReply, setPatchReply] = useState("");
  const [patchError, setPatchError] = useState("");
  const [isApplyingPatch, setIsApplyingPatch] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const activeStyleMeta = getVisualStyleById(visualStyle);
  const activeStyleName = locale === "en" ? activeStyleMeta.labelEn : activeStyleMeta.labelZh;
  const copyLabel =
    mode === "patch"
      ? t("复制局部修改提示词")
      : mode === "visual"
        ? t("复制图解提示词（{0}）", activeStyleName)
        : mode === "solution"
          ? t("复制题解讲解与批改提示词")
          : t("复制题目讲解与引导提示词");

  const prompt = useMemo(
    () =>
      buildProblemWebAiPrompt({
        mode,
        taskId,
        problemNumber,
        title,
        difficulty,
        categories,
        description,
        hint,
        solution,
        notes,
        code,
        initialCode,
        testCases,
        results,
        includeCode,
        includeNotes,
        includeSolution,
        includeResults,
        includeDescription,
        includeInitialCode,
        includeTestCases,
        patchGoal,
        visualStyle,
        visualCustomHint,
        annotations,
      }),
    [
      mode,
      taskId,
      problemNumber,
      title,
      difficulty,
      categories,
      description,
      hint,
      solution,
      notes,
      code,
      initialCode,
      testCases,
      results,
      includeCode,
      includeNotes,
      includeSolution,
      includeResults,
      includeDescription,
      includeInitialCode,
      includeTestCases,
      patchGoal,
      visualStyle,
      visualCustomHint,
      annotations,
    ],
  );

  function switchMode(next: ProblemWebAiMode) {
    setMode(next);
    setPatchError("");
    setStatusMessage("");
    if (next === "solution" || next === "patch") setIncludeSolution(true);
    else if (next === "problem") setIncludeSolution(false);
  }

  function handleSelectVisualStyle(next: WebAiVisualStyleId) {
    setVisualStyle(next);
    saveVisualStyle(next);
    setStatusMessage("");
  }

  async function copyPrompt() {
    setStatusMessage("");
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setStatusMessage(
        mode === "patch"
          ? t("已复制局部修改提示词！发给 Web AI 后把几行补丁 JSON 贴回下方即可直接生效。")
          : mode === "visual"
            ? t("已复制「{0}」图解提示词！发给支持生图的 Web AI（如 ChatGPT / Gemini）即可直接画图讲解。", activeStyleName)
            : mode === "solution"
              ? t("已复制讲解与批改提示词！发给任意 Web AI 即可获得逐步讲解与代码批改。")
              : t("已复制讲解与引导提示词！发给任意 Web AI 即可获得不剧透的思路引导。"),
      );
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setStatusMessage(t("复制失败，请展开下方预览手动复制。"));
    }
  }

  async function applyInlinePatch() {
    const cleaned = extractPatchJson(patchReply);
    if (!cleaned) {
      setPatchError(t("请先粘贴 Web AI 返回的局部补丁 JSON。"));
      return;
    }
    setPatchError("");
    setIsApplyingPatch(true);
    try {
      let body = cleaned;
      if (taskId) {
        try {
          const parsed = JSON.parse(cleaned);
          if (parsed && typeof parsed === "object") {
            if (Array.isArray(parsed.patches)) {
              for (const entry of parsed.patches) {
                if (entry && typeof entry === "object" && !entry.target_id && !entry.problem_number) {
                  entry.target_id = taskId;
                }
              }
            } else if (!parsed.target_id && !parsed.problem_number) {
              parsed.target_id = taskId;
            }
            body = JSON.stringify(parsed);
          }
        } catch {
          /* let backend return structured JSON error */
        }
      }
      const report = await api<ProblemImportReport>("/problem-import?apply=true", {
        method: "POST",
        body,
      });
      const changed = report.problems?.[0]?.changed_fields?.join("、") || t("已更新指定片段");
      toast.success(t("局部修改已立即生效：{0}（其余未提及部分保持不变）", changed));
      await onAppliedPatch?.();
      onClose();
    } catch (caught) {
      setPatchError(errorMessage(caught));
    } finally {
      setIsApplyingPatch(false);
    }
  }

  const modalTitle =
    mode === "patch"
      ? "问 Web AI · 局部微调本题"
      : mode === "visual"
        ? "问 Web AI · 图解模式"
        : mode === "solution"
          ? "问 Web AI · 题解讲解与批改"
          : "问 Web AI · 题目讲解与引导";

  return (
    <Modal title={t(modalTitle)} onClose={onClose} isBusy={isApplyingPatch}>
      <div className="doc-webai-modal">
        <div className="tc-seg-switch" role="tablist" aria-label={t("选择讲解方式")}>
          <button type="button" role="tab" aria-selected={mode === "problem"} className={mode === "problem" ? "is-active" : ""} onClick={() => switchMode("problem")}>{t("讲解题目")}</button>
          <button type="button" role="tab" aria-selected={mode === "solution"} className={mode === "solution" ? "is-active" : ""} disabled={!hasSolution} onClick={() => switchMode("solution")}>{t("批改题解")}</button>
          <button type="button" role="tab" aria-selected={mode === "visual"} className={mode === "visual" ? "is-active" : ""} onClick={() => switchMode("visual")}>
            <ImageIcon size={12} aria-hidden="true" />
            {t("图解模式")}
          </button>
          {isCustom && (
            <button type="button" role="tab" aria-selected={mode === "patch"} className={mode === "patch" ? "is-active" : ""} onClick={() => switchMode("patch")}>
              <Wand2 size={12} aria-hidden="true" />
              {t("局部微调本题")}
            </button>
          )}
        </div>

        {mode === "patch" ? (
          <div className="doc-webai-controls">
            <label className="form-label">
              {t("第 1 步：一句话说明要微调哪一处（无需重写整题）")}
              <input
                className="field"
                value={patchGoal}
                onChange={(event) => setPatchGoal(event.target.value)}
                placeholder={t("例如：只修改 solution 里的 Step 4 变量名，并追加 1 条边界断言")}
              />
            </label>

            <div className="doc-webai-context-section">
              <span className="doc-webai-section-label">{t("附带字段")}</span>
              <div className="doc-webai-chip-grid" role="group" aria-label={t("选择附带的当前字段")}>
                <Toggle checked={includeInitialCode} onChange={setIncludeInitialCode} label={t("初始代码")} tag={!initialCode.trim() ? t("暂无") : undefined} disabled={!initialCode.trim()} />
                <Toggle checked={includeSolution} onChange={setIncludeSolution} label={t("当前题解")} tag={!hasSolution ? t("暂无") : undefined} disabled={!hasSolution} />
                <Toggle checked={includeDescription} onChange={setIncludeDescription} label={t("当前题干")} tag={!description.trim() ? t("暂无") : undefined} disabled={!description.trim()} />
                <Toggle checked={includeTestCases} onChange={setIncludeTestCases} label={t("测试用例")} tag={!testCases.length ? t("暂无") : t("{0} 条", testCases.length)} disabled={!testCases.length} />
              </div>
            </div>

            <div className="doc-webai-btn-row">
              <button type="button" className="button" onClick={() => void copyPrompt()}>
                {copiedPrompt ? <Check size={15} /> : <Copy size={15} />}
                {copiedPrompt ? t("已复制提示词") : copyLabel}
              </button>
            </div>

            {statusMessage && (
              <p className="doc-webai-status" role="status">
                <Sparkles size={14} />
                <span>{statusMessage}</span>
              </p>
            )}

            <div className="problem-patch-inline-box">
              <label className="form-label">
                {t("第 2 步：直接贴回 Web AI 返回的补丁 JSON（未提及字段原样保留）")}
                <textarea
                  className="field code-input"
                  rows={5}
                  disabled={isApplyingPatch}
                  value={patchReply}
                  onChange={(event) => {
                    setPatchReply(event.target.value);
                    setPatchError("");
                  }}
                  placeholder={t("粘贴 ```json 局部补丁后直接点下方按钮生效，无需离开当前题目…")}
                />
              </label>
              <ErrorNotice message={patchError} />
              <div className="doc-webai-btn-row">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={isApplyingPatch || !patchReply.trim()}
                  onClick={() => void applyInlinePatch()}
                >
                  <Wand2 size={14} />
                  {t(isApplyingPatch ? "应用中…" : "立即应用局部修改")}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="doc-webai-controls">
            {mode === "visual" && (
              <WebAiVisualStylePicker
                value={visualStyle}
                onChange={handleSelectVisualStyle}
                customHint={visualCustomHint}
                onCustomHintChange={setVisualCustomHint}
              />
            )}

            {annotations.length > 0 && (
              <details className="problem-ai-annotations-bar">
                <summary>
                  <strong>{t("已自动附带 {0} 条高亮与笔记", annotations.length)}</strong>
                  <span>{t("展开查看")}</span>
                </summary>
                <div className="problem-ai-annotations">
                  {annotations.map((annotation) => (
                    <div key={annotation.id} className="problem-ai-annotation">
                      <span>{t(annotation.section === "solution" ? "题解" : "问题描述")}</span>
                      <blockquote>{annotation.quote}</blockquote>
                      {annotation.note && <p>{annotation.note}</p>}
                    </div>
                  ))}
                </div>
              </details>
            )}

            <div className="doc-webai-context-section">
              <div className="doc-webai-section-head">
                <span className="doc-webai-section-label">{t("附加给 AI 的上下文")}</span>
                <span className="doc-webai-section-hint">{t("已默认含题干与提示")}</span>
              </div>
              <div className="doc-webai-chip-grid" role="group" aria-label={t("选择附带的内容")}>
                <Toggle checked={includeCode} onChange={setIncludeCode} label={t("当前代码")} tag={!hasCode ? t("暂无") : undefined} disabled={!hasCode} />
                <Toggle checked={includeNotes} onChange={setIncludeNotes} label={t("解法笔记")} tag={!hasNotes ? t("暂无") : undefined} disabled={!hasNotes} />
                <Toggle
                  checked={includeResults}
                  onChange={setIncludeResults}
                  label={t("最近测试结果")}
                  tag={results ? `${results.passed}/${results.total}` : t("暂无")}
                  disabled={!results}
                />
                {mode !== "solution" && (
                  <Toggle
                    checked={includeSolution}
                    onChange={setIncludeSolution}
                    label={t("官方题解")}
                    tag={!hasSolution ? t("暂无") : t("剧透")}
                    disabled={!hasSolution}
                  />
                )}
              </div>
            </div>

            <div className="doc-webai-action-row">
              <button type="button" className="button button-primary" onClick={() => void copyPrompt()}>
                {copiedPrompt ? <Check size={15} /> : <Copy size={15} />}
                {copiedPrompt ? t("已复制提示词") : copyLabel}
              </button>
            </div>

            {statusMessage && (
              <p className="doc-webai-status" role="status">
                <Sparkles size={14} />
                <span>{statusMessage}</span>
              </p>
            )}
          </div>
        )}

        <details className="doc-webai-prompt-details">
          <summary>{t("预览将发送给 Web AI 的完整提示词")}</summary>
          <pre className="doc-webai-prompt-pre">{prompt}</pre>
        </details>
      </div>
    </Modal>
  );
}
