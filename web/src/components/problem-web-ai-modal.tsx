"use client";

import "@/app/webai-modals.css";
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
export type ProblemWebAiScope = "full" | "focused";

export type FocusedSnippet = {
  id?: string;
  quote: string;
  section: "problem" | "solution" | "my_code";
  lineStart?: number;
  lineEnd?: number;
  note?: string;
  prefix?: string;
  suffix?: string;
};

const STATEMENT_BUDGET = 8000;
const SOLUTION_BUDGET = 8000;
const CODE_BUDGET = 6000;
const NOTES_BUDGET = 3000;
const ERROR_BUDGET = 600;
const PROBLEM_WEBAI_MODE_KEY = "torchcode:webai_problem_mode_v1";

function loadSavedProblemWebAiMode(
  fallback: ProblemWebAiMode,
  hasSolution: boolean,
): ProblemWebAiMode {
  if (fallback === "patch") return "patch";
  if (typeof window === "undefined") return fallback;
  try {
    const saved = window.localStorage.getItem(PROBLEM_WEBAI_MODE_KEY);
    if (saved === "problem" || saved === "visual") return saved;
    if (saved === "solution" && hasSolution) return "solution";
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function saveProblemWebAiMode(mode: ProblemWebAiMode): void {
  if (mode === "patch" || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROBLEM_WEBAI_MODE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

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
  scope?: ProblemWebAiScope;
  focusedSnippet?: FocusedSnippet | null;
  includeSurroundingContext?: boolean;
  includeStatementInFocused?: boolean;
  focusedQuestion?: string;
  annotations?: ProblemAnnotation[];
  locale?: "zh-CN" | "en";
};

type CodeFenceSpan = {
  openLine: number;
  bodyStart: number;
  bodyEnd: number;
  lang: string;
};

function parseCodeFences(lines: string[]): CodeFenceSpan[] {
  const spans: CodeFenceSpan[] = [];
  let active: { openLine: number; lang: string; ticks: number } | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trimStart();
    const m = trimmed.match(/^(`{3,})([^`]*)$/);
    if (!active) {
      if (m) {
        active = { openLine: i, lang: m[2].trim().split(/\s+/)[0] || "", ticks: m[1].length };
      }
    } else if (m && m[1].length >= active.ticks && !m[2].trim()) {
      spans.push({
        openLine: active.openLine,
        bodyStart: active.openLine + 1,
        bodyEnd: i,
        lang: active.lang,
      });
      active = null;
    }
  }
  if (active) {
    spans.push({
      openLine: active.openLine,
      bodyStart: active.openLine + 1,
      bodyEnd: lines.length,
      lang: active.lang,
    });
  }
  return spans;
}

function normCompact(text: string): string {
  return text.replace(/[`*_~]/g, "").replace(/\s+/g, " ").trim();
}

function commonSuffixLen(a: string, b: string): number {
  let i = a.length - 1;
  let j = b.length - 1;
  let count = 0;
  while (i >= 0 && j >= 0 && a[i] === b[j]) {
    count += 1;
    i -= 1;
    j -= 1;
  }
  return count;
}

function commonPrefixLen(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let count = 0;
  while (count < limit && a[count] === b[count]) count += 1;
  return count;
}

function extractSurroundingContext(
  source: string,
  snippet: FocusedSnippet,
  radius = 10,
): { text: string; lang: string } | null {
  const src = (source || "").replace(/\r\n/g, "\n");
  const needle = (snippet.quote || "").replace(/\r\n/g, "\n").trim();
  if (!src || !needle) return null;

  const lines = src.split("\n");
  const fences = parseCodeFences(lines);
  const findFenceForLine = (lineIdx: number) =>
    fences.find((f) => lineIdx >= f.bodyStart && lineIdx < f.bodyEnd) ?? null;

  // Collect all candidate occurrences (char offset + line bounds)
  type Candidate = { pos: number; endPos: number; startLine: number; endLine: number; fence: CodeFenceSpan | null };
  const candidates: Candidate[] = [];
  let searchFrom = 0;
  while (searchFrom <= src.length - needle.length) {
    const idx = src.indexOf(needle, searchFrom);
    if (idx === -1) break;
    const startLine = src.slice(0, idx).split("\n").length - 1;
    const endLine = startLine + needle.split("\n").length - 1;
    candidates.push({
      pos: idx,
      endPos: idx + needle.length,
      startLine,
      endLine,
      fence: findFenceForLine(startLine),
    });
    searchFrom = idx + Math.max(1, needle.length);
  }

  // Fallback 1: match first non-empty trimmed line if exact multiline quote differs in whitespace
  if (!candidates.length) {
    const firstLine = needle.split("\n").map((l) => l.trim()).find(Boolean);
    if (firstLine && firstLine.length >= 4) {
      let charPos = 0;
      for (let i = 0; i < lines.length; i += 1) {
        const col = lines[i].indexOf(firstLine);
        if (col !== -1) {
          candidates.push({
            pos: charPos + col,
            endPos: charPos + col + firstLine.length,
            startLine: i,
            endLine: i,
            fence: findFenceForLine(i),
          });
        }
        charPos += lines[i].length + 1;
      }
    }
  }

  // Fallback 2: strip inline Markdown (`code`, **bold**, *em*) so rendered DOM prose matches raw Markdown lines
  if (!candidates.length) {
    const stripMd = (s: string) =>
      s
        .replace(/[`*_~]/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/\s+/g, " ")
        .trim();
    const normNeedle = stripMd(needle);
    const probe =
      normNeedle.length > 48
        ? normNeedle.slice(0, 48).trim()
        : normNeedle;
    if (probe.length >= 4) {
      const lineOffsets: number[] = [];
      let offset = 0;
      for (let i = 0; i < lines.length; i += 1) {
        lineOffsets.push(offset);
        offset += lines[i].length + 1;
      }
      for (let i = 0; i < lines.length; i += 1) {
        const single = stripMd(lines[i]);
        const joined = i + 1 < lines.length ? `${single} ${stripMd(lines[i + 1])}` : single;
        if (single.includes(probe) || joined.includes(probe)) {
          const endLine = single.includes(probe) ? i : Math.min(lines.length - 1, i + 1);
          candidates.push({
            pos: lineOffsets[i],
            endPos: lineOffsets[endLine] + lines[endLine].length,
            startLine: i,
            endLine,
            fence: findFenceForLine(i),
          });
        }
      }
    }
  }
  if (!candidates.length) return null;

  const normPrefix = normCompact(snippet.prefix || "");
  const normSuffix = normCompact(snippet.suffix || "");
  const looksLikeCode = /[=(){}[\].;:]/.test(needle);

  let best = candidates[0];
  let bestScore = -1;
  for (const cand of candidates) {
    let score = 0;
    const beforeRaw = src.slice(Math.max(0, cand.pos - 160), cand.pos);
    const afterRaw = src.slice(cand.endPos, cand.endPos + 160);
    const beforeNorm = normCompact(beforeRaw);
    const afterNorm = normCompact(afterRaw);

    if (normPrefix) {
      score += commonSuffixLen(beforeNorm, normPrefix) * 10;
      const tailTokens = normPrefix.split(" ").filter((tok) => tok.length >= 3).slice(-5);
      for (const tok of tailTokens) {
        if (beforeNorm.includes(tok)) score += 6;
      }
    }
    if (normSuffix) {
      score += commonPrefixLen(afterNorm, normSuffix) * 10;
      const headTokens = normSuffix.split(" ").filter((tok) => tok.length >= 3).slice(0, 5);
      for (const tok of headTokens) {
        if (afterNorm.includes(tok)) score += 6;
      }
    }

    // Prefer fenced code block over inline backtick prose mention when asking about code
    const isInlineBacktickMention =
      !cand.fence &&
      src.slice(Math.max(0, cand.pos - 1), cand.pos) === "`" &&
      src.slice(cand.endPos, cand.endPos + 1) === "`";
    if (cand.fence && looksLikeCode) score += 25;
    if (isInlineBacktickMention) score -= 20;

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  if (best.fence) {
    let lo = Math.max(best.fence.bodyStart, best.startLine - radius);
    const hi = Math.min(best.fence.bodyEnd, best.endLine + radius + 1);
    // If matched inside an indented function/method body, expand upward to include its `def`/`class` signature (up to 26 lines)
    const matchIndent = lines[best.startLine].length - lines[best.startLine].trimStart().length;
    if (matchIndent > 0) {
      const scanFloor = Math.max(best.fence.bodyStart, best.startLine - 26);
      for (let i = best.startLine - 1; i >= scanFloor; i -= 1) {
        const ln = lines[i];
        const trimmed = ln.trimStart();
        if (!trimmed) continue;
        const ind = ln.length - trimmed.length;
        if (ind < matchIndent && /^(?:async\s+)?(?:def|class)\b/.test(trimmed)) {
          lo = Math.min(lo, i);
          // Also include immediately preceding decorators (e.g. @triton.jit)
          let dec = i - 1;
          while (dec >= best.fence.bodyStart && lines[dec].trimStart().startsWith("@")) {
            lo = Math.min(lo, dec);
            dec -= 1;
          }
          break;
        }
      }
    }
    const text = lines.slice(lo, hi).join("\n").trim();
    return text ? { text, lang: best.fence.lang || "python" } : null;
  }

  const proseRadius = Math.min(radius, 6);
  let lo = Math.max(0, best.startLine - proseRadius);
  let hi = Math.min(lines.length, best.endLine + proseRadius + 1);
  // Prevent prose window from bleeding across a fenced code block boundary
  for (const f of fences) {
    if (f.bodyEnd <= best.startLine && f.bodyEnd >= lo) lo = f.bodyEnd + 1;
    if (f.openLine > best.endLine && f.openLine < hi) hi = f.openLine;
  }
  const text = lines.slice(lo, hi).join("\n").trim();
  return text ? { text, lang: "text" } : null;
}

function extractCodeSurroundingContext(
  code: string,
  lineStart?: number,
  lineEnd?: number,
  radius = 8,
): { text: string; lang: string } | null {
  const src = (code || "").replace(/\r\n/g, "\n");
  if (!src.trim()) return null;
  const lines = src.split("\n");
  if (!lineStart || lineStart < 1 || lineStart > lines.length) return null;
  const startIdx = Math.max(0, lineStart - 1);
  const endIdx = Math.min(lines.length - 1, Math.max(startIdx, (lineEnd ?? lineStart) - 1));
  const lo = Math.max(0, startIdx - radius);
  const hi = Math.min(lines.length, endIdx + radius + 1);
  const pad = String(hi).length;
  const formatted = lines
    .slice(lo, hi)
    .map((ln, offset) => {
      const num = lo + offset + 1;
      const mark = num >= startIdx + 1 && num <= endIdx + 1 ? ">>>" : "   ";
      return `${mark} ${String(num).padStart(pad, " ")} | ${ln}`;
    })
    .join("\n");
  return formatted ? { text: formatted, lang: "python" } : null;
}

function clip(text: string, budget: number, locale: "zh-CN" | "en" = "zh-CN"): string {
  const trimmed = (text || "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= budget) return trimmed;
  return locale === "en"
    ? `${trimmed.slice(0, budget)}\n…(truncated, ${trimmed.length} chars total)`
    : `${trimmed.slice(0, budget)}\n…（已截断，原文共 ${trimmed.length} 字）`;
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

function resultsSection(results: SubmissionResponse, locale: "zh-CN" | "en" = "zh-CN"): string[] {
  const isEn = locale === "en";
  const failed = results.tests.filter((test) => !test.passed);
  const lines = [
    "",
    isEn ? "## Latest Test Results" : "## 最近一次测试结果",
    isEn
      ? `- Passed ${results.passed} / ${results.total}${results.error ? ` | Runtime error: ${oneLine(results.error, ERROR_BUDGET)}` : ""}`
      : `- 通过 ${results.passed} / ${results.total}${results.error ? ` ｜ 运行错误：${oneLine(results.error, ERROR_BUDGET)}` : ""}`,
  ];
  if (results.traceback) lines.push(...section(isEn ? "Runtime traceback" : "运行 traceback", clip(results.traceback, 1500, locale), "text", "###"));
  for (const test of failed.slice(0, 5)) {
    lines.push(`- ✗ ${test.name}${test.error_msg ? `${isEn ? ": " : "："}${oneLine(test.error_msg, ERROR_BUDGET)}` : ""}`);
    if (test.error_traceback) {
      lines.push(
        ...section(
          isEn ? `Traceback for failed test "${test.name}"` : `失败用例「${test.name}」的 traceback`,
          clip(test.error_traceback, 1200, locale),
          "text",
          "###",
        ),
      );
    }
  }
  if (failed.length > 5) {
    lines.push(isEn ? `- …${failed.length - 5} more failed test(s) omitted` : `- …另有 ${failed.length - 5} 个失败用例未展开`);
  }
  return lines;
}

export function buildProblemWebAiPrompt(input: ProblemWebAiInput): string {
  const locale = input.locale === "en" ? "en" : "zh-CN";
  const isEn = locale === "en";
  if (input.mode === "patch") {
    const goal = (input.patchGoal || "").trim() || (isEn
      ? "Modify only the targeted snippet described below; keep all other fields unchanged."
      : "请只修改下面指出的局部片段，其余部分保持完全不变。");
    const lines: string[] = [
      isEn
        ? `# Targeted Problem Patch (#${input.problemNumber ?? "?"} ${input.title})`
        : `# 局部微调 TorchCode 题目（#${input.problemNumber ?? "?"} ${input.title}）`,
      "",
      isEn
        ? "**⚠️ Minimal Patch Mode: Do NOT rewrite the whole problem! Output only one minimal valid `torchcode-problem-patch` JSON code block (no extra prose); untouched fields are automatically preserved 100%.**"
        : "**⚠️ 极速局部补丁模式：请勿重写整道题！只输出一个最小合法 `torchcode-problem-patch` JSON 代码块（不要多余解释），未提及字段系统会自动 100% 保留。**",
      "",
      isEn ? `> **Requested change**: ${goal}` : `> **本次修改需求**：${goal}`,
      "",
      isEn ? "## Output Format (Strict RFC 8259 JSON)" : "## 输出格式（严格合法 RFC 8259 JSON）",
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
                  find: isEn ? "Paste the unique original snippet (with 1-2 lines of context)" : "粘贴需要修改的唯一原文片段（带 1-2 行上下文）",
                  replace: isEn ? "Updated replacement text" : "修改后的新内容",
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
      "```",
      isEn
        ? "- Allowed `edits[].field` values: `title`, `title_en`, `description`, `description_en`, `initial_code`, `solution`, `solution_en`."
        : "- `edits[].field` 可选：`title`、`title_en`、`description`、`description_en`、`initial_code`、`solution`、`solution_en`。",
      isEn
        ? "- Use `set` only when replacing an entire field or updating `intuition`; use `add_test_cases` / `remove_test_case_ids` for tests."
        : "- 仅在需要替换整段字段或更新 `intuition`（轻松学卡片）时才写 `set`；增改单条测试用 `add_test_cases`，删测试用 `remove_test_case_ids`。",
    ];
    if (input.includeDescription) lines.push(...section(isEn ? "Current Statement (description)" : "当前题干 (description)", clip(input.description, STATEMENT_BUDGET, locale)));
    if (input.includeInitialCode && input.initialCode) lines.push(...section(isEn ? "Current Starter Code (initial_code)" : "当前初始代码 (initial_code)", clip(input.initialCode, CODE_BUDGET, locale), "python"));
    if (input.includeSolution && input.solution) lines.push(...section(isEn ? "Current Solution (solution)" : "当前题解 (solution)", clip(input.solution, SOLUTION_BUDGET, locale)));
    if (input.includeTestCases && input.testCases?.length) {
      lines.push(...section(isEn ? "Current Test Cases (test_cases)" : "当前测试用例 (test_cases)", clip(JSON.stringify(input.testCases, null, 2), CODE_BUDGET, locale), "json"));
    }
    if (input.includeCode && input.code) lines.push(...section(isEn ? "My Current Draft Code (Reference)" : "我的当前编辑器草稿（参考用）", clip(input.code, CODE_BUDGET, locale), "python"));
    if (input.includeResults && input.results) lines.push(...resultsSection(input.results, locale));
    return lines.join("\n");
  }

  const isVisual = input.mode === "visual";
  const visualStyle = getVisualStyleById(input.visualStyle || "anime");

  if (input.scope === "focused" && input.focusedSnippet?.quote.trim()) {
    const snip = input.focusedSnippet;
    const isMyCode = snip.section === "my_code";
    const lineTag =
      isMyCode && snip.lineStart
        ? snip.lineEnd && snip.lineEnd > snip.lineStart
          ? isEn ? `Lines ${snip.lineStart}–${snip.lineEnd}` : `第 ${snip.lineStart}–${snip.lineEnd} 行`
          : isEn ? `Line ${snip.lineStart}` : `第 ${snip.lineStart} 行`
        : "";
    const sourceLabel = isMyCode
      ? lineTag
        ? isEn ? `My Code · ${lineTag}` : `我的代码 · ${lineTag}`
        : isEn ? "My Code" : "我的代码"
      : snip.section === "solution"
        ? isEn ? "Solution" : "题解"
        : isEn ? "Problem Statement" : "题目描述";
    const sourceBody = isMyCode
      ? input.code
      : snip.section === "solution"
        ? input.solution
        : input.description;
    const surrounding = input.includeSurroundingContext
      ? isMyCode
        ? extractCodeSurroundingContext(input.code, snip.lineStart, snip.lineEnd, 8) ??
          extractSurroundingContext(input.code, snip, 8)
        : extractSurroundingContext(sourceBody, snip, 10)
      : null;
    const question = (input.focusedQuestion || "").trim();
    const note = (snip.note || "").trim();

    if (isEn) {
      const lines: string[] = [
        isVisual
          ? `# Focused Snippet Visual Guide (${input.title} · ${sourceLabel} · ${visualStyle.labelEn})`
          : `# Focused Snippet Explanation (${input.title} · ${sourceLabel})`,
        "",
        "**Response rules: Focus strictly on the selected code/text snippet below — do not re-explain the entire problem. Be concise, bullet-driven, <= 2–3 sentences per point, bold key formulas/conclusions.**",
        "",
        `**Problem**: ${input.title} (${input.difficulty || "—"}${input.categories.length ? ` | ${input.categories.join(" / ")}` : ""})`,
      ];
      if (question) lines.push("", `**My specific question**: ${question}`);
      if (isVisual) {
        lines.push(
          "",
          ...buildVisualImageInstructions({
            styleId: visualStyle.id,
            customHint: input.visualCustomHint,
            subject: "problem",
            allowSpoiler: snip.section === "solution" || input.includeSolution,
            locale: "en",
          }),
        );
      } else if (isMyCode) {
        lines.push(
          "",
          "Please reply concisely about my selected code line(s) in 3 points:",
          "1. **What this line actually does**: Explain its behavior, tensor shape/dtype change, or side effects in 1–2 plain sentences.",
          "2. **Any bugs or subtle traps**: Point out logic bugs, shape mismatches, edge cases, or cleaner PyTorch idioms (with a minimal fix if needed).",
          "3. **Tiny concrete trace**: Walk through 1 tiny numeric/tensor example before and after this line.",
        );
      } else {
        lines.push(
          "",
          "Please reply concisely about the Selected Snippet below in 3 points:",
          "1. **What this part does**: Explain its purpose, parameter/dimension meaning, or math intuition in 1–2 plain sentences.",
          `2. **Why it is written this way**: Highlight key nuances and pitfalls${note ? ", and review whether my note below is accurate" : ""}.`,
          "3. **Tiny concrete example**: Walk through 1 small number/tensor example so it clicks immediately.",
        );
      }
      lines.push(...section(`Selected Snippet (from ${sourceLabel})`, snip.quote.trim(), isMyCode ? "python" : surrounding?.lang || "text"));
      if (note) lines.push(...section("My Note on This Snippet", note, "text"));
      if (surrounding && surrounding.text !== snip.quote.trim()) {
        lines.push(...section("Nearby Context (Reference Only)", clip(surrounding.text, 2800, locale), surrounding.lang));
      }
      if (input.includeStatementInFocused) lines.push(...section("Full Problem Statement (Reference)", clip(input.description, STATEMENT_BUDGET, locale)));
      if (input.includeCode && input.code.trim()) lines.push(...section("My Current Code", clip(input.code, CODE_BUDGET, locale), "python"));
      if (input.includeResults && input.results) lines.push(...resultsSection(input.results, locale));
      if (input.includeSolution && input.solution.trim()) lines.push(...section("Full Official Solution (Reference)", clip(input.solution, SOLUTION_BUDGET, locale)));
      return lines.join("\n");
    }

    const lines: string[] = [
      isVisual
        ? `# 单段精准图解（${input.title} · ${sourceLabel} · ${visualStyle.labelZh}风）`
        : `# 单段精准讲解（${input.title} · ${sourceLabel}）`,
      "",
      "**回答原则：只聚焦下面选中的这一小段代码/文字，禁止泛泛重讲整道题；简短清晰、分点直击本质，每条 ≤ 2–3 句，关键结论/公式加粗。**",
      "",
      `**所属题目**：${input.title}（${input.difficulty || "—"}${input.categories.length ? ` ｜ ${input.categories.join(" / ")}` : ""}）`,
    ];
    if (question) lines.push("", `**我的具体疑问**：${question}`);
    if (isVisual) {
      lines.push(
        "",
        ...buildVisualImageInstructions({
          styleId: visualStyle.id,
          customHint: input.visualCustomHint,
          subject: "problem",
          allowSpoiler: snip.section === "solution" || input.includeSolution,
          locale: "zh-CN",
        }),
      );
    } else if (isMyCode) {
      lines.push(
        "",
        "请只针对下方「我写的代码行」按 3 点简洁回复：",
        "1. **这行代码实际做了什么**：用 1–2 句直白解释它在当前上下文里的行为、张量形状/类型变化或状态影响。",
        "2. **有没有 Bug / 潜在坑**：直接指出是否存在逻辑错误、维度错配、边界漏洞或更地道的 PyTorch 写法（若有问题给最小改动）。",
        "3. **极小例子对照**：用 1 组具体小数字/小张量走一遍执行前后的结果。",
      );
    } else {
      lines.push(
        "",
        "请只针对下方「选中片段」按 3 点简洁回复：",
        "1. **这处到底在做什么**：用 1–2 句直白解释其作用、参数/维度含义或数学直觉。",
        `2. **为什么这样写**：点出关键细节与容易踩的坑${note ? "，并直接批改我的笔记理解哪里对/错" : ""}。`,
        "3. **举个极小例子**：用 1 个具体小数字/小张量走一遍，帮我瞬间看懂。",
      );
    }
    lines.push(...section(`选中片段（来自${sourceLabel}）`, snip.quote.trim(), isMyCode ? "python" : surrounding?.lang || "text"));
    if (note) lines.push(...section("我对这一处的笔记", note, "text"));
    if (surrounding && surrounding.text !== snip.quote.trim()) {
      lines.push(...section("紧邻上下文（仅作参照）", clip(surrounding.text, 2800, locale), surrounding.lang));
    }
    if (input.includeStatementInFocused) lines.push(...section("完整题目描述（参考）", clip(input.description, STATEMENT_BUDGET, locale)));
    if (input.includeCode && input.code.trim()) lines.push(...section("我的当前代码", clip(input.code, CODE_BUDGET, locale), "python"));
    if (input.includeResults && input.results) lines.push(...resultsSection(input.results, locale));
    if (input.includeSolution && input.solution.trim()) lines.push(...section("完整官方题解（参考）", clip(input.solution, SOLUTION_BUDGET, locale)));
    return lines.join("\n");
  }

  const withSolution = input.mode === "solution" || input.includeSolution;
  const annotations = input.annotations || [];
  const hasOwnWork = input.includeCode || input.includeNotes || annotations.length > 0;

  if (isEn) {
    const lines: string[] = [
      isVisual
        ? `# Visual Problem Explanation (${input.title} · ${visualStyle.labelEn})`
        : withSolution
          ? `# Solution Walkthrough & Review (${input.title})`
          : `# Problem Explanation & Guidance (${input.title})`,
      "",
      "**Response rules: Concise, bullet-driven, no filler; <= 2–3 sentences per point, bold key takeaways and formulas.**",
      "",
      `**Problem Info**: Difficulty ${input.difficulty || "—"}${input.categories.length ? ` | Categories ${input.categories.join(" / ")}` : ""}`,
    ];
    if (isVisual) {
      lines.push(
        "",
        ...buildVisualImageInstructions({
          styleId: visualStyle.id,
          customHint: input.visualCustomHint,
          subject: "problem",
          allowSpoiler: withSolution,
          locale: "en",
        }),
      );
    } else {
      lines.push("", "Please respond in 3 concise parts:");
      if (withSolution) {
        lines.push(
          "1. **Core idea**: 2–4 bullets covering the key algorithm concepts, invariants, or formula intuition.",
          "2. **Step-by-step walkthrough**: Explain why each step works and highlight the trickiest edge cases.",
          `3. **Review & follow-up**: ${hasOwnWork ? "Compare with my code/notes, point out mistakes or gaps, and " : ""}give 2 progressive follow-up questions.`,
        );
      } else {
        lines.push(
          "1. **Problem breakdown**: 2–4 bullets clarifying what is asked, key constraints, and input/output semantics.",
          `2. **Guided hints**: Give direction and key questions only — **do NOT give the full code solution**${hasOwnWork ? "; point out the most likely bug or gap in my current code/notes" : ""}.`,
          "3. **Next-step prompts**: Give 2 progressive questions/hints so I can derive the next step myself.",
        );
      }
    }
    if (annotations.length) {
      lines.push("", "## Highlights & Notes · Review Each", "Check each highlight and my note below for accuracy, missing assumptions, or edge cases.");
      annotations.forEach((annotation, index) => {
        const source = annotation.section === "solution" ? "Solution" : "Statement";
        lines.push("", `### Note ${index + 1} · ${source} · ${annotation.locale}`);
        lines.push(...section("Excerpt", annotation.quote, "text", "####"));
        lines.push(...section("My Note", annotation.note.trim() || "Highlighted only — please explain its meaning and key edge cases.", "text", "####"));
      });
    }
    lines.push(...section("Problem Statement", clip(input.description, STATEMENT_BUDGET, locale)));
    lines.push(...section("Hint", clip(input.hint, NOTES_BUDGET, locale)));
    if (input.includeNotes) lines.push(...section("My Solution Notes", clip(input.notes, NOTES_BUDGET, locale)));
    if (input.includeCode) lines.push(...section("My Current Code", clip(input.code, CODE_BUDGET, locale), "python"));
    if (input.includeResults && input.results) lines.push(...resultsSection(input.results, locale));
    if (withSolution) lines.push(...section("Official Solution", clip(input.solution, SOLUTION_BUDGET, locale)));
    return lines.join("\n");
  }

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
  initialFocus = null,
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
  initialFocus?: FocusedSnippet | null;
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
  const hasCode = Boolean(code.trim());
  const hasNotes = Boolean(notes.trim());
  const hasSolution = Boolean(solution.trim());
  const [mode, setMode] = useState<ProblemWebAiMode>(() =>
    loadSavedProblemWebAiMode(initialMode, hasSolution),
  );
  const [scope, setScope] = useState<ProblemWebAiScope>(() => (initialFocus ? "focused" : "full"));
  const [activeFocus, setActiveFocus] = useState<FocusedSnippet | null>(() =>
    initialFocus ??
    (annotations[0]
      ? {
          id: annotations[0].id,
          quote: annotations[0].quote,
          section: annotations[0].section,
          note: annotations[0].note,
          prefix: annotations[0].prefix,
          suffix: annotations[0].suffix,
        }
      : null),
  );
  const [selectedAnnotationIds, setSelectedAnnotationIds] = useState<string[]>(() =>
    initialFocus?.id ? [initialFocus.id] : annotations.map((a) => a.id),
  );
  const [focusedQuestion, setFocusedQuestion] = useState("");
  const [includeSurroundingContext, setIncludeSurroundingContext] = useState(true);
  const [includeStatementInFocused, setIncludeStatementInFocused] = useState(false);
  const [visualStyle, setVisualStyle] = useState<WebAiVisualStyleId>(() => loadSavedVisualStyle());
  const [visualCustomHint, setVisualCustomHint] = useState("");
  const [includeCode, setIncludeCode] = useState(() =>
    initialFocus ? false : hasCode && code.trim() !== (initialCode || "").trim(),
  );
  const [includeNotes, setIncludeNotes] = useState(() => (initialFocus ? false : hasNotes));
  const [includeSolution, setIncludeSolution] = useState(() =>
    initialFocus ? false : mode === "solution" || mode === "patch",
  );
  const [includeResults, setIncludeResults] = useState(() =>
    initialFocus ? false : Boolean(results && !results.success),
  );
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
  const hasFocusOption = Boolean(activeFocus || annotations.length > 0);
  const isFocusedScope = scope === "focused" && Boolean(activeFocus?.quote.trim());
  const selectedAnnotations = useMemo(() => {
    const idSet = new Set(selectedAnnotationIds);
    return annotations.filter((a) => idSet.has(a.id));
  }, [annotations, selectedAnnotationIds]);
  const hasSurroundingSnippet = useMemo(() => {
    if (!activeFocus?.quote.trim()) return false;
    if (activeFocus.section === "my_code") {
      const surrounding =
        extractCodeSurroundingContext(code, activeFocus.lineStart, activeFocus.lineEnd, 8) ??
        extractSurroundingContext(code, activeFocus, 8);
      return Boolean(surrounding && surrounding.text !== activeFocus.quote.trim());
    }
    const src = activeFocus.section === "solution" ? solution : description;
    const surrounding = extractSurroundingContext(src, activeFocus, 10);
    return Boolean(surrounding && surrounding.text !== activeFocus.quote.trim());
  }, [activeFocus, code, description, solution]);

  const copyLabel =
    mode === "patch"
      ? t("复制局部修改提示词")
      : mode === "visual"
        ? isFocusedScope
          ? t("复制单段图解提示词（{0}）", activeStyleName)
          : t("复制图解提示词（{0}）", activeStyleName)
        : isFocusedScope
          ? t("复制单段精准提问提示词")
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
        scope: isFocusedScope ? "focused" : "full",
        focusedSnippet: isFocusedScope ? activeFocus : null,
        includeSurroundingContext,
        includeStatementInFocused,
        focusedQuestion,
        annotations: selectedAnnotations,
        locale: locale === "en" ? "en" : "zh-CN",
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
      isFocusedScope,
      activeFocus,
      includeSurroundingContext,
      includeStatementInFocused,
      focusedQuestion,
      selectedAnnotations,
      locale,
    ],
  );

  function switchMode(next: ProblemWebAiMode) {
    setMode(next);
    saveProblemWebAiMode(next);
    setPatchError("");
    setStatusMessage("");
    if (next === "patch") {
      setIncludeSolution(true);
    } else if (!isFocusedScope) {
      if (next === "solution") setIncludeSolution(true);
      else if (next === "problem") setIncludeSolution(false);
    }
  }

  function focusSingleAnnotation(annotation: ProblemAnnotation) {
    setActiveFocus({
      id: annotation.id,
      quote: annotation.quote,
      section: annotation.section,
      note: annotation.note,
      prefix: annotation.prefix,
      suffix: annotation.suffix,
    });
    setSelectedAnnotationIds([annotation.id]);
    setScope("focused");
    setIncludeCode(false);
    setIncludeSolution(false);
    setIncludeStatementInFocused(false);
    setStatusMessage("");
  }

  function switchScope(next: ProblemWebAiScope) {
    setScope(next);
    setStatusMessage("");
    if (next === "focused") {
      if (!activeFocus && annotations[0]) {
        setActiveFocus({
          id: annotations[0].id,
          quote: annotations[0].quote,
          section: annotations[0].section,
          note: annotations[0].note,
          prefix: annotations[0].prefix,
          suffix: annotations[0].suffix,
        });
      }
      setIncludeCode(false);
      setIncludeSolution(false);
    } else {
      setIncludeCode(hasCode && code.trim() !== (initialCode || "").trim());
      setIncludeSolution(mode === "solution");
    }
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
            {hasFocusOption && (
              <div className="problem-ai-scope-bar">
                <span className="doc-webai-section-label">{t("提问范围")}</span>
                <div className="tc-seg-switch" role="tablist" aria-label={t("选择提问范围")}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isFocusedScope}
                    className={isFocusedScope ? "is-active" : ""}
                    onClick={() => switchScope("focused")}
                  >
                    {t("仅问这一处")}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isFocusedScope}
                    className={!isFocusedScope ? "is-active" : ""}
                    onClick={() => switchScope("full")}
                  >
                    {t("整题上下文")}
                  </button>
                </div>
              </div>
            )}

            {mode === "visual" && (
              <WebAiVisualStylePicker
                value={visualStyle}
                onChange={handleSelectVisualStyle}
                customHint={visualCustomHint}
                onCustomHintChange={setVisualCustomHint}
              />
            )}

            {isFocusedScope && activeFocus ? (
              <>
                <div className="problem-ai-focus-card">
                  <div className="problem-ai-focus-head">
                    <strong>{t("聚焦片段（不附带整题冗长内容）")}</strong>
                    <span className="problem-ai-focus-source">
                      {activeFocus.section === "my_code"
                        ? activeFocus.lineStart
                          ? activeFocus.lineEnd && activeFocus.lineEnd > activeFocus.lineStart
                            ? t("来自我的代码 · L{0}–{1}", activeFocus.lineStart, activeFocus.lineEnd)
                            : t("来自我的代码 · L{0}", activeFocus.lineStart)
                          : t("来自我的代码")
                        : t(activeFocus.section === "solution" ? "来自题解" : "来自题干")}
                    </span>
                  </div>
                  <pre className="problem-ai-focus-quote"><code>{activeFocus.quote}</code></pre>
                  {activeFocus.note?.trim() && (
                    <p className="problem-ai-focus-note">{t("我的笔记：{0}", activeFocus.note.trim())}</p>
                  )}
                  {annotations.length > 1 && (
                    <div className="problem-ai-focus-switcher" role="group" aria-label={t("切换要单独提问的高亮片段")}>
                      <span className="doc-webai-section-hint">{t("切换片段：")}</span>
                      {annotations.map((ann, idx) => {
                        const isPicked = activeFocus.id ? activeFocus.id === ann.id : activeFocus.quote === ann.quote;
                        const label = ann.quote.replace(/\s+/g, " ").trim().slice(0, 26);
                        return (
                          <button
                            key={ann.id}
                            type="button"
                            className={`problem-ai-focus-pill${isPicked ? " is-active" : ""}`}
                            title={ann.quote}
                            onClick={() => focusSingleAnnotation(ann)}
                          >
                            #{idx + 1} {label}{ann.quote.length > 26 ? "…" : ""}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input
                    className="field problem-ai-focus-question"
                    value={focusedQuestion}
                    maxLength={300}
                    onChange={(event) => setFocusedQuestion(event.target.value)}
                    placeholder={t("可选：直接写下对这一行的疑问（如：这里的参数 0 代表什么维度？）")}
                  />
                </div>

                <div className="doc-webai-context-section">
                  <div className="doc-webai-section-head">
                    <span className="doc-webai-section-label">{t("按需补充上下文")}</span>
                    <span className="doc-webai-section-hint">{t("默认只发选中片段，简洁直击")}</span>
                  </div>
                  <div className="doc-webai-chip-grid" role="group" aria-label={t("选择补充内容")}>
                    <Toggle
                      checked={includeSurroundingContext}
                      onChange={setIncludeSurroundingContext}
                      label={t("附近上下文 (±8行)")}
                      tag={!hasSurroundingSnippet ? t("暂无") : undefined}
                      disabled={!hasSurroundingSnippet}
                    />
                    <Toggle
                      checked={includeCode}
                      onChange={setIncludeCode}
                      label={t("当前代码")}
                      tag={!hasCode ? t("暂无") : undefined}
                      disabled={!hasCode}
                    />
                    <Toggle
                      checked={includeStatementInFocused}
                      onChange={setIncludeStatementInFocused}
                      label={t("完整题干")}
                      tag={!description.trim() ? t("暂无") : undefined}
                      disabled={!description.trim()}
                    />
                    <Toggle
                      checked={includeSolution}
                      onChange={setIncludeSolution}
                      label={t("完整题解")}
                      tag={!hasSolution ? t("暂无") : undefined}
                      disabled={!hasSolution}
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
                {annotations.length > 0 && (
                  <details className="problem-ai-annotations-bar">
                    <summary>
                      <strong>{t("已选 {0}/{1} 条高亮与笔记", selectedAnnotations.length, annotations.length)}</strong>
                      <span>{t("勾选单条 / 展开")}</span>
                    </summary>
                    <div className="problem-ai-annotations">
                      <div className="problem-ai-annotations-bulk">
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setSelectedAnnotationIds(annotations.map((a) => a.id))}
                        >
                          {t("全选")}
                        </button>
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setSelectedAnnotationIds([])}
                        >
                          {t("全不选")}
                        </button>
                      </div>
                      {annotations.map((annotation) => {
                        const checked = selectedAnnotationIds.includes(annotation.id);
                        return (
                          <div key={annotation.id} className="problem-ai-annotation">
                            <div className="problem-ai-annotation-row">
                              <label className="problem-ai-annotation-check">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setSelectedAnnotationIds((prev) =>
                                      checked ? prev.filter((id) => id !== annotation.id) : [...prev, annotation.id],
                                    )
                                  }
                                />
                                <span>{t(annotation.section === "solution" ? "题解" : "问题描述")}</span>
                              </label>
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => focusSingleAnnotation(annotation)}
                              >
                                {t("只问这一条 →")}
                              </button>
                            </div>
                            <blockquote>{annotation.quote}</blockquote>
                            {annotation.note && <p>{annotation.note}</p>}
                          </div>
                        );
                      })}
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
              </>
            )}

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
