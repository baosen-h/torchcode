"use client";

import { type ChangeEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { ClipboardPaste, Copy, Download, FileUp, Sparkles, Upload } from "lucide-react";
import { API_BASE, api, errorMessage, problemTitle, type Task } from "@/lib/api";
import { groupCategoriesByLayer } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { useLibrary } from "./library-provider";
import {
  ProblemQualityBadge,
  ProblemQualityMissingLine,
  QualitySummaryBanner,
  type PackQualitySummary,
  type ProblemQualityReport,
} from "./problem-quality-bar";
import { ErrorNotice, Modal } from "./ui";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const GUIDE_PATH = "/problem-import/format.md";
export const TEMPLATE_PATH = "/problem-import/example.json";

export type ProblemPatchEditPreview = {
  field: string;
  field_label: string;
  find: string;
  replace: string;
  count: number;
};

export type ProblemImportItem = {
  id: string;
  key: string;
  title: string;
  problem_number: number | null;
  status: "ready" | "added" | "skipped" | "replace" | "replaced";
  match_reason?: "key" | "title" | "target" | "number" | null;
  suggested_replace?: { id: string; title: string; problem_number: number | null; reason?: string };
  categories: string[];
  test_count: number;
  has_solution: boolean;
  quality?: ProblemQualityReport | null;
  changed_fields?: string[];
  unchanged_fields?: string[];
  edit_previews?: ProblemPatchEditPreview[];
};

export type ProblemImportReport = {
  mode?: "pack" | "patch";
  added: number;
  ready: number;
  replaced?: number;
  to_replace?: number;
  skipped: number;
  new_categories: string[];
  study_plan?: { id: string; title: string; added: number; created: boolean };
  problems: ProblemImportItem[];
  quality_summary?: PackQualitySummary | null;
};

const QUICK_PATCH_GUIDE = `# TorchCode 已有题目局部微调指南（增量补丁 · 无需重写整题）

当只需要修改已有大题的**一小部分代码、题干、题解、测试用例或轻松学直觉卡片**时，**请勿重写整道题**！
只输出下面这个超轻量 \`torchcode-problem-patch\` JSON 代码块（不要多余寒暄），未提及的所有字段会自动 100% 原样保留：

\`\`\`json
{
  "format": "torchcode-problem-patch",
  "version": 1,
  "patches": [
    {
      "problem_number": 352,
      "title": "可选：原题标题（也可用 target_id 精确指定）",
      "edits": [
        {
          "field": "solution",
          "find": "原内容中唯一匹配的旧片段",
          "replace": "修改后的新片段"
        }
      ],
      "set": {
        "initial_code": "可选：仅当需要整段替换某个字段时才写；不改的字段全部省略"
      },
      "add_test_cases": [
        { "id": "edge-1", "name": "新增边界用例", "code": "assert ...", "enabled": true }
      ]
    }
  ]
}
\`\`\`

规则：
1. 局部改几行优先用 \`edits\`（\`field\` 支持 \`title\` / \`title_en\` / \`description\` / \`description_en\` / \`initial_code\` / \`solution\` / \`solution_en\`）；\`find\` 必须精确匹配原内容（可带 1–2 行上下文保证唯一）。
2. 只改某个完整字段（如仅更新 \`intuition\` 轻松学卡片或 \`initial_code\`）放进 \`set\`；新增/更新单条测试用 \`add_test_cases\`，删除测试用 \`remove_test_case_ids\`。
3. 严格合法 RFC 8259 JSON（字符串内反斜杠双写，换行写 \`\\n\`，无注释和尾随逗号）。

---
请告诉我你想修改哪道题的哪一小部分：`;

function submitPack(content: string, endpoint: string) {
  return api<ProblemImportReport>(endpoint, { method: "POST", body: content });
}

function extractJsonPayload(raw: string): string {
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

function isAutoMatched(problem: ProblemImportItem) {
  return problem.status === "skipped" || problem.status === "replace" || Boolean(problem.suggested_replace);
}

export function ProblemPackPreview({
  preview,
  renderDetails,
  existingTasks = [],
  replaceTargets,
  onSelectTarget,
  onToggleAllReplace,
}: {
  preview: ProblemImportReport;
  renderDetails?: (key: string) => ReactNode;
  existingTasks?: Task[];
  replaceTargets?: Map<string, string>;
  onSelectTarget?: (key: string, targetId: string) => void;
  onToggleAllReplace?: (shouldReplaceAll: boolean) => void;
}) {
  const { t, locale } = useLanguage();
  const autoMatchedProblems = preview.problems.filter(isAutoMatched);
  const existingTaskById = useMemo(
    () => new Map(existingTasks.map((task) => [task.id, task])),
    [existingTasks],
  );
  const sortedExistingTasks = useMemo(
    () => [...existingTasks].sort((left, right) => right.problem_number - left.problem_number),
    [existingTasks],
  );

  const isPatchMode = preview.mode === "patch";
  const selectedReplaceCount = replaceTargets ? replaceTargets.size : (preview.to_replace ?? 0);
  const effectiveReadyCount = preview.problems.filter(
    (problem) => problem.status === "ready" && !replaceTargets?.has(problem.key),
  ).length;
  const effectiveSkippedCount = preview.problems.filter(
    (problem) => (problem.status === "skipped" || problem.status === "replace") && !replaceTargets?.has(problem.key),
  ).length;
  const isAllAutoMatchedSelected = autoMatchedProblems.length > 0
    && autoMatchedProblems.every((problem) => replaceTargets?.has(problem.key));

  return <section className="problem-import-preview" aria-label={t("导入预览")}>
    <div className="problem-import-summary-bar">
      <p role="status">
        {isPatchMode
          ? t("局部微调模式：将精准更新 {0} 道已有题目（跳过 {1} 道），未提及字段 100% 保持不变。", selectedReplaceCount, effectiveSkippedCount)
          : selectedReplaceCount > 0
            ? t("待新增 {0} 道，将替换 {1} 道，跳过 {2} 道。", effectiveReadyCount, selectedReplaceCount, effectiveSkippedCount)
            : t("待添加 {0} 道，跳过 {1} 道。", effectiveReadyCount, effectiveSkippedCount)}
      </p>
      {autoMatchedProblems.length > 0 && onToggleAllReplace && !isPatchMode && <label className="backup-checkbox-option">
        <input
          type="checkbox"
          checked={isAllAutoMatchedSelected}
          onChange={(event) => onToggleAllReplace(event.target.checked)}
        />
        <span>{t("替换全部已匹配题目（{0} 道，保留题号与记录）", autoMatchedProblems.length)}</span>
      </label>}
    </div>
    {preview.study_plan && <p className="muted">{t("题集「{0}」将新增 {1} 道题。", preview.study_plan.title, preview.study_plan.added)}</p>}
    {!!preview.new_categories.length && <p className="muted">{t("将创建分类：{0}", preview.new_categories.join(" · "))}</p>}
    <QualitySummaryBanner summary={preview.quality_summary} />
    <ol className="problem-import-list">
      {preview.problems.map((problem) => {
        const isKeyExisting = problem.status === "skipped" || problem.status === "replace";
        const autoTargetId = isKeyExisting ? problem.id : (problem.suggested_replace?.id || "");
        const selectedTargetId = replaceTargets?.get(problem.key) || "";
        const selectedTask = selectedTargetId ? existingTaskById.get(selectedTargetId) : undefined;
        const targetNumber = selectedTask?.problem_number
          ?? (isKeyExisting ? problem.problem_number : problem.suggested_replace?.problem_number);
        const numberTag = targetNumber != null ? ` #${targetNumber}` : "";
        const metadata = isPatchMode
          ? (selectedTargetId ? t("局部更新{0}", numberTag) : t("未匹配目标 · 请从下方选择"))
          : selectedTargetId
            ? t("将替换{0}", numberTag)
            : isKeyExisting
              ? t("已存在{0} · 保留原题", numberTag)
              : [
                  ...problem.categories.slice(0, 2),
                  t("{0} 个测试用例", problem.test_count),
                ].join(" · ");
        const pillClass = selectedTargetId ? "is-replace" : (isKeyExisting ? "is-skip" : "is-new");
        return <li key={problem.key}>{renderDetails ? <details className="agent-preview-problem">
          <summary><strong>{problem.title}</strong><span className="muted">{metadata}</span></summary>
          {renderDetails(problem.key)}
        </details> : <div className="problem-import-row-grid">
          <div className="problem-import-row-main">
            {autoTargetId && onSelectTarget && <input
              type="checkbox"
              checked={Boolean(selectedTargetId)}
              aria-label={t("替换 {0}", problem.title)}
              onChange={() => onSelectTarget(problem.key, selectedTargetId ? "" : autoTargetId)}
            />}
            <strong title={problem.title}>{problem.title}</strong>
            {!isPatchMode && <ProblemQualityBadge quality={problem.quality} />}
            <span className={`backup-status-pill ${pillClass}`}>{metadata}</span>
          </div>
          {!isPatchMode && <ProblemQualityMissingLine quality={problem.quality} />}
          {isPatchMode && (
            <div className="problem-patch-meta">
              {Boolean(problem.changed_fields?.length) && (
                <div className="problem-patch-tags">
                  <span className="problem-patch-label">{t("本次改动")}</span>
                  {problem.changed_fields!.map((label, i) => (
                    <span key={i} className="problem-patch-chip is-changed">{label}</span>
                  ))}
                </div>
              )}
              {Boolean(problem.unchanged_fields?.length) && (
                <div className="problem-patch-tags">
                  <span className="problem-patch-label">{t("原样保留")}</span>
                  <span className="problem-patch-kept">{problem.unchanged_fields!.join(" · ")}</span>
                </div>
              )}
              {Boolean(problem.edit_previews?.length) && (
                <div className="problem-patch-hunks">
                  {problem.edit_previews!.slice(0, 4).map((hunk, i) => (
                    <div key={i} className="problem-patch-hunk">
                      <span className="problem-patch-hunk-field">{hunk.field_label}</span>
                      <code className="is-del">- {hunk.find}</code>
                      <code className="is-add">+ {hunk.replace || "(删除)"}</code>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {onSelectTarget && sortedExistingTasks.length > 0 && <select
            className="field problem-import-target-select"
            aria-label={t("选择替换目标：{0}", problem.title)}
            value={selectedTargetId}
            onChange={(event) => onSelectTarget(problem.key, event.target.value)}
          >
            <option value="">{isPatchMode ? t("跳过此补丁") : isKeyExisting ? t("保留原题（跳过）") : t("新增为新题")}</option>
            {problem.suggested_replace && <option value={problem.suggested_replace.id}>
              {t("替换推荐 #{0} {1}", problem.suggested_replace.problem_number ?? "?", problem.suggested_replace.title)}
            </option>}
            {sortedExistingTasks
              .filter((task) => task.id !== problem.suggested_replace?.id)
              .map((task) => (
                <option key={task.id} value={task.id}>
                  {isPatchMode
                    ? t("应用到 #{0} {1}", task.problem_number, problemTitle(task, locale))
                    : t("替换 #{0} {1}", task.problem_number, problemTitle(task, locale))}
                </option>
              ))}
          </select>}
        </div>}</li>;
      })}
    </ol>
  </section>;
}

export function ProblemImport({ onClose, onImported, existingTasks = [] }: {
  onClose: () => void;
  onImported: (result: ProblemImportReport) => void;
  existingTasks?: Task[];
}) {
  const { t, categoryLabel } = useLanguage();
  const { categories } = useLibrary();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [inputMode, setInputMode] = useState<"paste" | "file">("paste");
  const [pastedText, setPastedText] = useState("");
  const [fileName, setFileName] = useState("");
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<ProblemImportReport | null>(null);
  const [replaceTargets, setReplaceTargets] = useState<Map<string, string>>(() => new Map());
  const [error, setError] = useState("");
  const [hasCopied, setHasCopied] = useState(false);
  const [hasCopiedPatchGuide, setHasCopiedPatchGuide] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const autoMatchedProblems = useMemo(
    () => (preview?.problems || []).filter(isAutoMatched),
    [preview],
  );

  function formatCurrentCategoryTree(): string {
    const grouped = groupCategoriesByLayer(categories);
    const lines: string[] = [];
    for (const { category, children } of grouped.domains) {
      const domainName = categoryLabel(category);
      if (children.length) {
        const topics = children.map((child) => `\`${categoryLabel(child)}\``).join("、");
        lines.push(`- **${domainName}**：${topics}`);
      } else {
        lines.push(`- **${domainName}**`);
      }
    }
    if (grouped.orphanTopics.length) {
      const orphans = grouped.orphanTopics.map((topic) => `\`${categoryLabel(topic)}\``).join("、");
      lines.push(`- **其他细分技法**：${orphans}`);
    }
    if (!lines.length) return "";
    return `\n\n---\n\n## 当前题库已有两级分类（出题时请优先复用 \`"一级领域/二级子类"\`）\n\n${lines.join("\n")}\n`;
  }

  async function copyGuide() {
    try {
      const response = await fetch(GUIDE_PATH);
      if (!response.ok) throw new Error();
      const baseGuide = (await response.text()).trim();
      await navigator.clipboard.writeText(baseGuide + formatCurrentCategoryTree());
      setHasCopied(true);
      window.setTimeout(() => setHasCopied(false), 2500);
    } catch {
      setError(t("无法复制，请下载格式指南。"));
    }
  }

  async function copyPatchGuide() {
    try {
      await navigator.clipboard.writeText(QUICK_PATCH_GUIDE);
      setHasCopiedPatchGuide(true);
      window.setTimeout(() => setHasCopiedPatchGuide(false), 2500);
    } catch {
      setError(t("无法复制局部修改指南，请检查剪贴板权限。"));
    }
  }

  async function previewPackContent(rawText: string) {
    const cleaned = extractJsonPayload(rawText);
    if (!cleaned) {
      setError(t("请先粘贴 Web AI 返回的题目 JSON。"));
      return;
    }
    setError("");
    setPreview(null);
    setContent("");
    setReplaceTargets(new Map());
    setIsBusy(true);
    try {
      const next = await submitPack(cleaned, "/problem-import");
      setContent(cleaned);
      setPreview(next);
      setReplaceTargets(
        new Map(
          next.problems
            .filter((problem) => problem.status === "replace" || problem.match_reason === "target")
            .map((problem) => [problem.key, problem.id]),
        ),
      );
    } catch (caught) {
      const msg = errorMessage(caught);
      const looksLikeRawCode = /^\s*(#include\b|int\s+main\b|def\s+\w+|class\s+\w+|import\s+\w+|from\s+\w+\s+import|fn\s+main\b)/m.test(rawText);
      if (looksLikeRawCode && /Invalid JSON|Unexpected|Expecting|JSON/i.test(msg)) {
        setError(
          t("你粘贴的是源代码（如 C/C++/Python）而不是题目 JSON 包。请把上方「复制格式指南」发给 Web AI，让它输出完整的 {\"format\":\"torchcode-problems\", ...} JSON 后再粘贴。"),
        );
      } else {
        setError(msg);
      }
    } finally {
      setIsBusy(false);
    }
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFileName(file.name);
    if (file.size > MAX_FILE_BYTES) {
      setError(t("题目文件不能超过 5 MB"));
      return;
    }
    try {
      const text = await file.text();
      await previewPackContent(text);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  function autoTargetIdFor(problem: ProblemImportItem): string {
    return problem.suggested_replace?.id || problem.id;
  }

  function selectTarget(key: string, targetId: string) {
    setReplaceTargets((previous) => {
      const next = new Map(previous);
      if (targetId) next.set(key, targetId);
      else next.delete(key);
      return next;
    });
  }

  function toggleAllReplace(shouldReplaceAll: boolean) {
    if (!shouldReplaceAll) {
      setReplaceTargets(new Map());
      return;
    }
    setReplaceTargets(new Map(autoMatchedProblems.map((problem) => [problem.key, autoTargetIdFor(problem)])));
  }

  async function applyImport() {
    setError("");
    setIsBusy(true);
    try {
      const targetPairs = Array.from(replaceTargets.entries()).map(([key, targetId]) => `${key}:${targetId}`);
      for (const problem of preview?.problems || []) {
        if ((problem.status === "replace" || problem.match_reason === "target") && !replaceTargets.has(problem.key)) {
          targetPairs.push(`${problem.key}:__skip__`);
        }
      }
      const targetsParam = targetPairs.length
        ? `&replace_targets=${encodeURIComponent(targetPairs.join(","))}`
        : "";
      const report = await submitPack(content, `/problem-import?apply=true${targetsParam}`);
      onImported(report);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsBusy(false);
    }
  }

  const canApply = Boolean(preview?.ready || replaceTargets.size || preview?.study_plan?.added);
  const isPatchPreview = preview?.mode === "patch";

  return <Modal title={t("批量导入题目")} onClose={onClose} isBusy={isBusy} wide>
    <div className="backup-dialog-body">
      <p className="muted">{t("同时支持「新建整题」与「局部微调补丁」：修改已有大题的一小段代码/题解时，复制局部修改指南发给 Web AI，贴回几行补丁 JSON 即可秒级应用，未提及部分原样保留。")}</p>
      <div className="problem-import-links">
        <button type="button" className="button button-small" onClick={() => void copyGuide()}><Copy size={14} />{t(hasCopied ? "格式已复制" : "复制 AI 格式指南")}</button>
        <button type="button" className="button button-small" onClick={() => void copyPatchGuide()}><Sparkles size={14} />{t(hasCopiedPatchGuide ? "已复制局部修改指南" : "复制局部修改指南")}</button>
        <a className="button button-small" href={GUIDE_PATH} download><Download size={14} />{t("下载格式指南")}</a>
        <a className="button button-small" href={TEMPLATE_PATH} download><Download size={14} />{t("下载 JSON 模板")}</a>
        <a className="text-button" href={API_BASE + "/problem-import/schema"} target="_blank" rel="noreferrer">{t("查看 JSON Schema")}</a>
      </div>
      <div className="problem-import-mode-tabs" role="tablist" aria-label={t("导入方式")}>
        <button
          type="button"
          role="tab"
          aria-selected={inputMode === "paste"}
          className={`problem-import-mode-tab ${inputMode === "paste" ? "is-active" : ""}`}
          onClick={() => setInputMode("paste")}
        >
          <ClipboardPaste size={14} aria-hidden="true" />
          {t("直接粘贴 JSON（推荐）")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inputMode === "file"}
          className={`problem-import-mode-tab ${inputMode === "file" ? "is-active" : ""}`}
          onClick={() => setInputMode("file")}
        >
          <Upload size={14} aria-hidden="true" />
          {t("上传 .json 文件")}
        </button>
      </div>
      {inputMode === "paste" ? (
        <div className="problem-import-paste-box">
          <textarea
            className="field code-input"
            rows={7}
            disabled={isBusy}
            value={pastedText}
            aria-label={t("粘贴题目 JSON")}
            placeholder={t("直接粘贴 Web AI 返回的整题 JSON 或局部微调补丁 JSON（自动剥离 ```json 代码块）…")}
            onPaste={(event) => {
              const clip = event.clipboardData?.getData("text") || "";
              if (/torchcode-problem-patch|"patches"\s*:/.test(clip)) {
                window.setTimeout(() => void previewPackContent(clip), 40);
              }
            }}
            onChange={(event) => {
              setPastedText(event.target.value);
              if (preview) {
                setPreview(null);
                setContent("");
              }
            }}
          />
          <div className="problem-import-paste-actions">
            {pastedText.trim() && (
              <button
                type="button"
                className="text-button"
                disabled={isBusy}
                onClick={() => {
                  setPastedText("");
                  setPreview(null);
                  setContent("");
                  setError("");
                }}
              >
                {t("清空")}
              </button>
            )}
            <button
              type="button"
              className="button button-small"
              disabled={isBusy || !pastedText.trim()}
              onClick={() => void previewPackContent(pastedText)}
            >
              <Sparkles size={14} aria-hidden="true" />
              {isBusy ? t("校验中…") : t("预览校验")}
            </button>
          </div>
        </div>
      ) : (
        <div className="problem-import-filebox">
          <input
            ref={fileInputRef}
            className="visually-hidden"
            type="file"
            accept=".json,application/json"
            disabled={isBusy}
            aria-label={t("题目文件（JSON）")}
            onChange={(event) => void selectFile(event)}
          />
          <button
            type="button"
            className="problem-import-dropzone"
            disabled={isBusy}
            onClick={() => fileInputRef.current?.click()}
          >
            {fileName ? <FileUp size={16} aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}
            <span>{fileName || t("点击选择题目 JSON 文件（最大 5 MB）")}</span>
            {fileName && <span className="muted">{t("重新选择")}</span>}
          </button>
        </div>
      )}
      <ErrorNotice message={error} />
      {preview && <ProblemPackPreview
        preview={preview}
        existingTasks={existingTasks}
        replaceTargets={replaceTargets}
        onSelectTarget={selectTarget}
        onToggleAllReplace={toggleAllReplace}
      />}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={isBusy} onClick={onClose}>{t("关闭")}</button>
      <button type="button" className="button button-primary" disabled={isBusy || !canApply} onClick={() => void applyImport()}>
        {t(isBusy ? "处理中…" : isPatchPreview ? "应用局部修改" : "确认导入题目")}
      </button>
    </div>
  </Modal>;
}
