"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Clock3, Copy, Play, Terminal, X } from "lucide-react";
import { toast } from "sonner";
import { Progress } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";

export type LineProbeEntry = {
  name: string;
  kind: "tensor" | "ndarray" | "scalar" | "collection";
  shape?: number[];
  dtype?: string;
  device?: string;
  numel?: number;
  min?: number | string;
  max?: number | string;
  mean?: number | string;
  true_ratio?: number;
  value?: number | string | boolean;
  summary?: string;
  has_nan?: boolean;
  has_inf?: boolean;
  sample?: (number | string | boolean)[];
};

export type LineProbeRecord = {
  line: number;
  hits: number;
  has_nan?: boolean;
  has_inf?: boolean;
  entries: LineProbeEntry[];
};

export type LineProbePayload = {
  lines: Record<string, LineProbeRecord>;
  error_line: number | null;
  error_msg?: string | null;
  capped?: boolean;
  events?: number;
  test_name?: string;
};

export function formatProbeEntryCompact(entry: LineProbeEntry): string {
  const prefix = entry.name === "return" ? "return" : entry.name;
  if (entry.kind === "tensor" || entry.kind === "ndarray") {
    const shape = `(${(entry.shape ?? []).join(", ")})`;
    const shortType = (entry.dtype || "").replace("float", "f").replace("int", "i").replace("bfloat", "bf");
    const flags = [entry.has_nan ? "NaN!" : "", entry.has_inf ? "Inf!" : ""].filter(Boolean).join(" ");
    const range =
      entry.true_ratio !== undefined
        ? `${Math.round(entry.true_ratio * 100)}% True`
        : entry.min !== undefined && entry.max !== undefined
          ? `[${entry.min}..${entry.max}]`
          : "";
    return `${prefix}: ${entry.kind === "tensor" ? "Tensor" : "ndarray"}${shape} ${shortType} ${range} ${flags}`.trim();
  }
  if (entry.kind === "scalar") {
    return `${prefix} = ${String(entry.value)}`;
  }
  return `${prefix}: ${entry.summary ?? ""}`.trim();
}

export function formatProbeRecordInline(rec: LineProbeRecord): string {
  const parts = rec.entries.slice(0, 2).map(formatProbeEntryCompact);
  const hitsSuffix = rec.hits > 1 ? ` ×${rec.hits}` : "";
  return `  -> ${parts.join(" | ")}${hitsSuffix}`;
}

export type SubmissionResponse = {
  success: boolean;
  mode?: "run" | "tests";
  warning?: string;
  environment?: { id: string; name: string };
  error?: string;
  traceback?: string;
  passed: number;
  total: number;
  total_time_ms?: number;
  progress?: Progress;
  line_probes?: LineProbePayload | null;
  tests: {
    name: string;
    code: string;
    passed: boolean;
    time_ms: number;
    error_msg: string | null;
    error_traceback: string | null;
    failure_detail?: {
      expr?: string;
      op?: string;
      actual?: string;
      expected?: string;
    } | null;
    stdout: string;
    stderr: string;
  }[];
  stdout: string;
  stderr: string;
};

function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  return ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
}

export function TestResults({
  results,
  isSubmitting,
  onRunTests,
  code = "",
  language = "python",
}: {
  results: SubmissionResponse | null;
  isSubmitting: boolean;
  onRunTests?: () => void;
  code?: string;
  language?: "python" | "c" | "cpp";
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [selection, setSelection] = useState<{ results: SubmissionResponse | null; index: number }>({
    results: null,
    index: 0,
  });
  const [subView, setSubView] = useState<"cases" | "output">("cases");
  const lastSoundRef = useRef<SubmissionResponse | null>(null);

  useEffect(() => {
    if (!results || results === lastSoundRef.current) return;
    lastSoundRef.current = results;
    if (results.success) {
      playSfx(results.mode === "run" ? "tick" : "success");
    } else {
      playSfx("pop");
    }
  }, [results]);

  if (isSubmitting) {
    return (
      <div className="tc-results-empty">
        <div className="tc-results-empty-icon is-running" aria-hidden="true">
          <Clock3 size={22} />
        </div>
        <strong>{t("正在执行代码和测试，请稍候…")}</strong>
        <span className="muted">{zh ? "正在隔离 Python 进程中运行并记录每条用例耗时" : "Running in an isolated Python process and timing each case"}</span>
      </div>
    );
  }

  if (!results) {
    return (
      <div className="tc-results-empty">
        <div className="tc-results-empty-icon" aria-hidden="true">
          <Play size={20} />
        </div>
        <strong>{zh ? "尚未运行测试" : "No test run yet"}</strong>
        <p className="muted">{t("点击右上角运行按钮，在这里查看输出与测试结果。")}</p>
        {onRunTests && (
          <button type="button" className="button button-small button-primary" onClick={onRunTests}>
            <Play size={14} />
            {t("运行测试")}
            <kbd className="tc-kbd-hint">Ctrl+Enter</kbd>
          </button>
        )}
      </div>
    );
  }

  const isRunOnly = results.mode === "run";
  const verdict = results.success
    ? isRunOnly
      ? t("运行成功")
      : t("通过")
    : results.error
      ? t("执行错误")
      : t("解答错误");
  const tests = results.tests || [];
  const firstFailed = tests.findIndex((item) => !item.passed);
  const defaultIndex = firstFailed >= 0 ? firstFailed : 0;
  const selectedIndex = selection.results === results ? selection.index : defaultIndex;
  const activeTest = tests[Math.min(selectedIndex, Math.max(0, tests.length - 1))] || null;
  const hasGlobalOutput = Boolean(results.stdout || results.stderr);
  const effectiveView = tests.length > 0 ? subView : "output";

  async function copyAgentFixEnvPrompt() {
    if (!results) return;
    const failedTestErr = tests.find((item) => !item.passed)?.error_msg || "";
    const errText = [results.error, failedTestErr, results.stderr].filter(Boolean).join("\n").slice(0, 2000);
    const langName = language === "cpp" ? "C++" : language === "c" ? "C" : "Python";
    const prompt = [
      `# TorchCode VPS 装包/补环境提示词（请由 Agent 直接在 VPS 安装并验证）`,
      ``,
      `我在 TorchCode 做题页使用 **${langName}** 运行代码时遇到环境/依赖报错，请你直接检查 VPS 运行环境并帮我安装缺失的包或编译器（无需让我手动操作）：`,
      ``,
      `## 报错输出`,
      "```text",
      errText || "(无详细 stderr)",
      "```",
      ``,
      `## 当前代码`,
      "```" + (language === "cpp" ? "cpp" : language),
      code.slice(0, 4000),
      "```",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(prompt);
      toast.success(zh ? "已复制 Agent 装包/修环境提示词，直接发给 Agent 执行" : "Copied Agent env/package fix prompt");
    } catch {
      toast.error(zh ? "复制失败" : "Copy failed");
    }
  }

  return (
    <div className="test-results lc-test-results">
      <div className="lc-verdict-bar">
        <div className="lc-verdict-left">
          <span className={`test-verdict ${results.success ? "text-success lc-pass" : "text-error lc-fail"}`}>
            {results.success ? <Check size={17} strokeWidth={2.8} aria-hidden="true" /> : <X size={17} strokeWidth={2.8} aria-hidden="true" />}
            {verdict}
          </span>
          {!isRunOnly && tests.length > 0 && (
            <span className={`tc-verdict-pill ${results.success ? "is-pass" : "is-fail"}`}>
              {zh ? `${results.passed} / ${results.total} 通过` : `${results.passed} / ${results.total} passed`}
            </span>
          )}
          {results.total_time_ms !== undefined && (
            <span className="lc-verdict-meta">{formatMs(results.total_time_ms)}</span>
          )}
        </div>
        <div className="lc-verdict-right">
          {!results.success && (
            <button
              type="button"
              className="button button-small"
              title={zh ? "缺包或缺少 C/C++ 编译器时，一键复制提示词让 Agent 直接在 VPS 安装" : "Copy prompt for Agent to install missing packages or compiler on VPS"}
              onClick={() => void copyAgentFixEnvPrompt()}
            >
              <Copy size={12} />
              {zh ? "复制 Agent 装包提示词" : "Copy Agent Env Fix"}
            </button>
          )}
          {results.environment && (
            <span className="lc-verdict-env">{t(results.environment.name)}</span>
          )}
          {tests.length > 0 && hasGlobalOutput && (
            <div className="tc-seg-switch" role="tablist" aria-label={zh ? "结果视图" : "Result view"}>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === "cases"}
                className={effectiveView === "cases" ? "is-active" : ""}
                onClick={() => setSubView("cases")}
              >
                {zh ? "用例耗时" : "Cases"}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveView === "output"}
                className={effectiveView === "output" ? "is-active" : ""}
                onClick={() => setSubView("output")}
              >
                <Terminal size={12} aria-hidden="true" />
                {t("标准输出")}
              </button>
            </div>
          )}
        </div>
      </div>

      {results.warning && <div className="execution-warning">{t(results.warning)}</div>}

      {results.error && (
        <div className="lc-block">
          <span className="lc-block-label">{t("错误信息")}</span>
          <div className="lc-block-body is-error">
            <strong>{t(results.error)}</strong>
            {results.traceback && <pre>{results.traceback}</pre>}
          </div>
        </div>
      )}

      {tests.length > 0 && effectiveView === "cases" && (
        <>
          <div className="tc-telemetry-list" role="tablist" aria-label={t("测试用例结果")}>
            {(() => {
              const maxMs = Math.max(1, ...tests.map((item) => Number(item.time_ms) || 0));
              return tests.map((test, index) => {
                const isActive = index === selectedIndex;
                const pct = Math.max(6, Math.min(100, Math.round(((Number(test.time_ms) || 0) / maxMs) * 100)));
                return (
                  <button
                    key={`${index}:${test.name}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`tc-telemetry-row ${isActive ? "is-active" : ""} ${test.passed ? "is-pass" : "is-fail"}`}
                    onClick={() => setSelection({ results, index })}
                  >
                    <span className={`tc-telemetry-status ${test.passed ? "is-pass" : "is-fail"}`}>
                      {test.passed ? "PASS" : "FAIL"}
                    </span>
                    <span className="tc-telemetry-idx">{String(index + 1).padStart(2, "0")}</span>
                    <span className="tc-telemetry-name">{test.name || `${zh ? "用例" : "Case"} ${index + 1}`}</span>
                    <span className="tc-telemetry-bar" aria-hidden="true">
                      <span
                        className={`tc-telemetry-bar-fill ${test.passed ? "is-pass" : "is-fail"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                    <span className="tc-telemetry-ms">{formatMs(test.time_ms)}</span>
                  </button>
                );
              });
            })()}
          </div>

          {activeTest && (
            <div className="lc-case-panel" role="tabpanel">
              <div className="lc-case-meta">
                <div className="lc-case-meta-title">
                  <span className="tc-telemetry-idx">{String(selectedIndex + 1).padStart(2, "0")}</span>
                  <strong>{activeTest.name}</strong>
                </div>
                <span className={`tc-case-meta-status ${activeTest.passed ? "is-pass" : "is-fail"}`}>
                  {activeTest.passed ? (zh ? "通过" : "PASS") : (zh ? "失败" : "FAIL")} · {formatMs(activeTest.time_ms)}
                </span>
              </div>

              {activeTest.failure_detail ? (
                <>
                  {activeTest.failure_detail.expr && (
                    <div className="lc-block">
                      <span className="lc-block-label">{t("失败表达式")}</span>
                      <pre className="lc-block-body">{activeTest.failure_detail.expr}</pre>
                    </div>
                  )}
                  <div className="lc-diff-grid">
                    <div className="lc-block">
                      <span className="lc-block-label">{t("预期结果")}</span>
                      <pre className="lc-block-body is-pass">{activeTest.failure_detail.expected ?? "—"}</pre>
                    </div>
                    <div className="lc-block">
                      <span className="lc-block-label">{t("实际输出")}</span>
                      <pre className="lc-block-body is-error">{activeTest.failure_detail.actual ?? "None"}</pre>
                    </div>
                  </div>
                  {activeTest.error_traceback && (
                    <details className="lc-trace-details lc-trace-standalone">
                      <summary><ChevronDown size={13} />{t("查看完整 Traceback")}</summary>
                      <pre className="lc-block-body">{activeTest.error_traceback}</pre>
                    </details>
                  )}
                </>
              ) : activeTest.error_msg && (
                <div className="lc-block">
                  <span className="lc-block-label">{t("输出与报错")}</span>
                  <div className="lc-block-body is-error">
                    <pre>{t(activeTest.error_msg)}</pre>
                    {activeTest.error_traceback && (
                      <details className="lc-trace-details">
                        <summary><ChevronDown size={13} />{t("查看完整 Traceback")}</summary>
                        <pre>{activeTest.error_traceback}</pre>
                      </details>
                    )}
                  </div>
                </div>
              )}

              {activeTest.passed && !activeTest.error_msg && (
                <div className="lc-block">
                  <div className="lc-block-body is-pass">
                    {zh ? "✓ 断言全部通过" : "✓ All assertions passed"}
                  </div>
                </div>
              )}

              {activeTest.code && (
                <div className="lc-block">
                  <span className="lc-block-label">{t("测试代码")}</span>
                  <pre className="lc-block-body">{activeTest.code}</pre>
                </div>
              )}

              {activeTest.stdout && (
                <div className="lc-block">
                  <span className="lc-block-label">{t("标准输出")}</span>
                  <pre className="lc-block-body">{activeTest.stdout}</pre>
                </div>
              )}

              {activeTest.stderr && (
                <div className="lc-block">
                  <span className="lc-block-label">{t("标准错误")}</span>
                  <pre className="lc-block-body is-error">{activeTest.stderr}</pre>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {(effectiveView === "output" || tests.length === 0) && (
        <>
          {results.stdout && (
            <div className="lc-block">
              <span className="lc-block-label">{t("标准输出")}</span>
              <pre className="lc-block-body">{results.stdout}</pre>
            </div>
          )}

          {results.stderr && (
            <div className="lc-block">
              <span className="lc-block-label">{t("标准错误")}</span>
              <pre className="lc-block-body is-error">{results.stderr}</pre>
            </div>
          )}
        </>
      )}

      {isRunOnly && results.success && !results.stdout && !results.stderr && (
        <p className="muted">{t("运行完成，未产生标准输出。可以使用 print(...) 查看中间结果。")}</p>
      )}
    </div>
  );
}
