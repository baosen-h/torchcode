"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import type { SubmissionResponse } from "./test-results";
import { Modal } from "./ui";
import type { ProblemAnnotation } from "@/lib/problem-annotations";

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
  const annotations = input.annotations || [];
  const hasOwnWork = input.includeCode || input.includeNotes || annotations.length > 0;
  const lines: string[] = [
    withSolution ? `# 题解讲解与批改（${input.title}）` : `# 题目讲解与引导（${input.title}）`,
    "",
    "**回答原则：简短清晰、分点直击本质，禁止客套与长篇铺垫；每条 ≤ 2–3 句，关键结论/公式加粗。**",
    "",
    `**题目信息**：难度 ${input.difficulty || "—"}${input.categories.length ? ` ｜ 分类 ${input.categories.join(" / ")}` : ""}`,
  ];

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

function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`doc-webai-toggle${disabled ? " is-disabled" : ""}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function ProblemWebAiModal({ initialMode = "problem", annotations = [], title, difficulty, categories, description, hint, solution, notes, code, initialCode, results, onClose }: {
  initialMode?: ProblemWebAiMode;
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
  results: SubmissionResponse | null;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<ProblemWebAiMode>(initialMode);
  const hasCode = Boolean(code.trim());
  const hasNotes = Boolean(notes.trim());
  const hasSolution = Boolean(solution.trim());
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
        annotations,
      }),
    [mode, title, difficulty, categories, description, hint, solution, notes, code, results, includeCode, includeNotes, includeSolution, includeResults, annotations],
  );

  function switchMode(next: ProblemWebAiMode) {
    setMode(next);
    setIncludeSolution(next === "solution");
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
          <div className="problem-ai-annotations">
            <strong>{t("将附带 {0} 条高亮与笔记", annotations.length)}</strong>
            {annotations.length === 0 && <p className="muted">{t("选中题目或题解里的文字，添加高亮与笔记。")}</p>}
            {annotations.map((annotation) => <div key={annotation.id} className="problem-ai-annotation">
              <span>{t(annotation.section === "solution" ? "题解" : "问题描述")}</span>
              <blockquote>{annotation.quote}</blockquote>
              {annotation.note && <p>{annotation.note}</p>}
            </div>)}
          </div>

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