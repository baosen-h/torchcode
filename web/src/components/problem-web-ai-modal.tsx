"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import type { SubmissionResponse } from "./test-results";
import { Modal } from "./ui";

export type ProblemWebAiMode = "problem" | "solution";

const STATEMENT_BUDGET = 8000;
const SOLUTION_BUDGET = 8000;
const CODE_BUDGET = 6000;
const NOTES_BUDGET = 3000;
const ERROR_BUDGET = 600;

export type ProblemWebAiInput = {
  mode: ProblemWebAiMode;
  title: string;
  difficulty: string;
  categories: string[];
  description: string;
  hint: string;
  solution: string;
  notes: string;
  code: string;
  results: SubmissionResponse | null;
  includeCode: boolean;
  includeNotes: boolean;
  includeSolution: boolean;
  includeResults: boolean;
  question: string;
};

/** The newest `> 问：…` line inside the notes is the question to ask. */
export function extractLatestQuestion(notes: string): string {
  const matches = [...(notes || "").matchAll(/^>\s*问[：:]\s*(.+)$/gm)];
  return matches.length ? matches[matches.length - 1][1].trim() : "";
}

function clip(text: string, budget: number): string {
  const trimmed = (text || "").trim();
  if (!trimmed) return "";
  return trimmed.length > budget ? `${trimmed.slice(0, budget)}\n…（已截断，原文共 ${trimmed.length} 字）` : trimmed;
}

function section(heading: string, body: string, lang = "markdown", level = "##"): string[] {
  if (!body) return [];
  return ["", `${level} ${heading}`, `\`\`\`${lang}`, body, "\`\`\`"];
}

function oneLine(text: string, budget: number): string {
  return clip(text, budget).replace(/\s*\n+\s*/g, " ");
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
  const withSolution = input.mode === "solution" || input.includeSolution;
  const hasOwnWork = input.includeCode || input.includeNotes;
  const lines: string[] = [
    withSolution ? `# 题解讲解与批改（${input.title}）` : `# 题目讲解与引导（${input.title}）`,
    "",
    "**回答原则：简短清晰、分点直击本质，禁止客套与长篇铺垫；每条 ≤ 2–3 句，关键结论/公式加粗。**",
    "",
    `**题目信息**：难度 ${input.difficulty || "—"}${input.categories.length ? ` ｜ 分类 ${input.categories.join(" / ")}` : ""}`,
  ];
  if (input.question.trim()) lines.push("", `**我的问题**：${input.question.trim()}`);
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
  lines.push(...section("题目描述", clip(input.description, STATEMENT_BUDGET)));
  lines.push(...section("提示", clip(input.hint, NOTES_BUDGET)));
  if (input.includeNotes) lines.push(...section("我的解法笔记", clip(input.notes, NOTES_BUDGET)));
  if (input.includeCode) lines.push(...section("我的当前代码", clip(input.code, CODE_BUDGET), "python"));
  if (input.includeResults && input.results) lines.push(...resultsSection(input.results));
  if (withSolution) lines.push(...section("官方题解", clip(input.solution, SOLUTION_BUDGET)));
  return lines.join("\n");
}

function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`doc-webai-toggle${disabled ? " is-disabled" : ""}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function ProblemWebAiModal({ initialMode = "problem", title, difficulty, categories, description, hint, solution, notes, code, initialCode, results, onClose }: {
  initialMode?: ProblemWebAiMode;
  title: string;
  difficulty: string;
  categories: string[];
  description: string;
  hint: string;
  solution: string;
  notes: string;
  code: string;
  initialCode: string;
  results: SubmissionResponse | null;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<ProblemWebAiMode>(initialMode);
  const hasCode = Boolean(code.trim());
  const hasNotes = Boolean(notes.trim());
  const hasSolution = Boolean(solution.trim());
  const question = extractLatestQuestion(notes);
  const [includeCode, setIncludeCode] = useState(hasCode && code.trim() !== (initialCode || "").trim());
  const [includeNotes, setIncludeNotes] = useState(hasNotes);
  const [includeSolution, setIncludeSolution] = useState(mode === "solution");
  const [includeResults, setIncludeResults] = useState(Boolean(results && !results.success));
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const copyLabel = mode === "solution" ? "复制题解讲解与批改提示词" : "复制题目讲解与引导提示词";

  const prompt = useMemo(
    () =>
      buildProblemWebAiPrompt({
        mode,
        title,
        difficulty,
        categories,
        description,
        hint,
        solution,
        notes,
        code,
        results,
        includeCode,
        includeNotes,
        includeSolution,
        includeResults,
        question,
      }),
    [mode, title, difficulty, categories, description, hint, solution, notes, code, results, includeCode, includeNotes, includeSolution, includeResults, question],
  );

  function switchMode(next: ProblemWebAiMode) {
    setMode(next);
    if (next === "solution") setIncludeSolution(true);
  }

  async function copyPrompt() {
    setStatusMessage("");
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setStatusMessage(
        mode === "solution"
          ? t("已复制讲解与批改提示词！发给任意 Web AI 即可获得逐步讲解与代码批改。")
          : t("已复制讲解与引导提示词！发给任意 Web AI 即可获得不剧透的思路引导。"),
      );
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setStatusMessage(t("复制失败，请展开下方预览手动复制。"));
    }
  }

  return (
    <Modal title={t(mode === "solution" ? "问 Web AI · 题解讲解与批改" : "问 Web AI · 题目讲解与引导")} onClose={onClose}>
      <div className="doc-webai-modal">
        <div className="tc-seg-switch" role="tablist" aria-label={t("选择讲解方式")}>
          <button type="button" role="tab" aria-selected={mode === "problem"} className={mode === "problem" ? "is-active" : ""} onClick={() => switchMode("problem")}>{t("讲解题目")}</button>
          <button type="button" role="tab" aria-selected={mode === "solution"} className={mode === "solution" ? "is-active" : ""} disabled={!hasSolution} onClick={() => switchMode("solution")}>{t("批改题解")}</button>
        </div>

        <div className="doc-webai-badges">
          <span>{difficulty || "—"}</span>
          {categories.length > 0 && <span>{categories.join(" / ")}</span>}
          <span>{t("题干 {0} 字", description.length)}</span>
          {hasSolution && <span>{t("题解 {0} 字", solution.length)}</span>}
          {results && (
            <span className={results.success ? "text-success" : "text-error"}>{t("测试 {0}/{1}", results.passed, results.total)}</span>
          )}
        </div>

        <div className="doc-webai-controls">
          {question ? (
            <p className="doc-webai-question"><Sparkles size={14} /><span>{t("笔记里的问题")}：{question}</span></p>
          ) : (
            <p className="muted doc-webai-hint">{t("在「我的解法」里写下一句「问：…」，它会自动成为本次提问。")}</p>
          )}

          <div className="doc-webai-toggles" role="group" aria-label={t("选择附带的内容")}>
            <Toggle checked={includeCode} onChange={setIncludeCode} label={t("附带我的当前代码")} disabled={!hasCode} />
            <Toggle checked={includeNotes} onChange={setIncludeNotes} label={t("附带我的解法笔记")} disabled={!hasNotes} />
            <Toggle checked={includeResults} onChange={setIncludeResults} label={t("附带最近一次测试结果")} disabled={!results} />
            {mode !== "solution" && <Toggle checked={includeSolution} onChange={setIncludeSolution} label={t("附带官方题解（会剧透）")} disabled={!hasSolution} />}
          </div>

          <div className="doc-webai-step">
            <span className="doc-webai-step-label">{t("第 1 步：复制提示词（已附带题目描述、提示与你勾选的内容）")}</span>
            <div className="doc-webai-btn-row">
              <button type="button" className="button button-primary" onClick={() => void copyPrompt()}>
                {copiedPrompt ? <Check size={15} /> : <Copy size={15} />}
                {t(copiedPrompt ? "已复制提示词" : copyLabel)}
              </button>
            </div>
          </div>

          {statusMessage && (
            <p className="doc-webai-status" role="status">
              <Sparkles size={14} />
              <span>{statusMessage}</span>
            </p>
          )}
        </div>

        <details className="doc-webai-prompt-details">
          <summary>{t("预览将发送给 Web AI 的完整提示词")}</summary>
          <pre className="doc-webai-prompt-pre">{prompt}</pre>
        </details>
      </div>
    </Modal>
  );
}