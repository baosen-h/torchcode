"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Play, Sparkles, X } from "lucide-react";
import { Progress } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";

export type SubmissionResponse = {
  success: boolean;
  mode?: "run" | "tests";
  warning?: string;
  environment?: { id: string; name: string };
  card_speedup?: {
    seconds: number;
    minutes: number;
    normal_ready?: boolean;
    limited_ready?: boolean;
  };
  error?: string;
  traceback?: string;
  passed: number;
  total: number;
  total_time_ms?: number;
  progress?: Progress;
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

export function TestResults({ results, isSubmitting }: { results: SubmissionResponse | null; isSubmitting: boolean }) {
  const { locale, t } = useLanguage();
  const [selection, setSelection] = useState<{ results: SubmissionResponse | null; index: number }>({
    results: null,
    index: 0,
  });
  const lastSoundRef = useRef<SubmissionResponse | null>(null);

  useEffect(() => {
    if (!results || results === lastSoundRef.current) return;
    lastSoundRef.current = results;
    if (results.success) {
      playSfx(results.mode === "run" ? "tick" : "levelUp");
    } else {
      playSfx("pop");
    }
  }, [results]);

  if (isSubmitting) return <div className="empty-state">{t("正在执行代码和测试，请稍候…")}</div>;
  if (!results) return <div className="empty-state"><Play size={34} /><p>{t("点击右上角运行按钮，在这里查看输出与测试结果。")}</p></div>;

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

  return (
    <div className="test-results lc-test-results">
      <div className="lc-verdict-bar">
        <span className={`test-verdict ${results.success ? "text-success lc-pass" : "text-error lc-fail"}`}>{verdict}</span>
        {results.total_time_ms !== undefined && (
          <span className="lc-verdict-meta">{t("执行用时：{0} ms", Math.round(results.total_time_ms))}</span>
        )}
        {!isRunOnly && tests.length > 0 && (
          <span className="lc-verdict-meta">{t("通过 {0}/{1}", results.passed, results.total)}</span>
        )}
        {results.environment && (
          <span className="lc-verdict-env">{t(results.environment.name)}</span>
        )}
        {results.success && results.card_speedup && results.card_speedup.minutes > 0 && (
          <Link
            href="/cards"
            className="lc-verdict-env"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              color: "#f5c451",
              borderColor: "rgba(245, 196, 81, 0.35)",
              textDecoration: "none",
            }}
          >
            <Sparkles size={12} />
            {locale === "zh-CN"
              ? `图鉴冷却随机加速 ${Math.floor(results.card_speedup.minutes / 60)}h ${results.card_speedup.minutes % 60}m`
              : `Cards timer -${Math.floor(results.card_speedup.minutes / 60)}h ${results.card_speedup.minutes % 60}m`}
          </Link>
        )}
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

      {tests.length > 0 && (
        <>
          <div className="lc-case-tabs" role="tablist" aria-label={t("测试用例结果")}>
            {tests.map((test, index) => {
              const isActive = index === selectedIndex;
              return (
                <button
                  key={`${index}:${test.name}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`lc-case-tab ${isActive ? "is-active" : ""}`}
                  onClick={() => setSelection({ results, index })}
                >
                  <span className={`lc-case-badge ${test.passed ? "is-pass" : "is-fail"}`} aria-hidden="true">
                    {test.passed ? <Check size={11} strokeWidth={3} /> : <X size={11} strokeWidth={3} />}
                  </span>
                  <span>Case {index + 1}</span>
                </button>
              );
            })}
          </div>

          {activeTest && (
            <div className="lc-case-panel" role="tabpanel">
              <div className="lc-case-meta">
                <strong>{activeTest.name}</strong>
                <span className="muted">{activeTest.time_ms.toFixed(1)} ms</span>
              </div>

              {activeTest.code && (
                <div className="lc-block">
                  <span className="lc-block-label">{t("测试代码")}</span>
                  <pre className="lc-block-body">{activeTest.code}</pre>
                </div>
              )}

              {activeTest.failure_detail ? (
                <>
                  {activeTest.failure_detail.expr && (
                    <div className="lc-block">
                      <span className="lc-block-label">{t("失败表达式")}</span>
                      <pre className="lc-block-body">{activeTest.failure_detail.expr}</pre>
                    </div>
                  )}
                  <div className="lc-block">
                    <span className="lc-block-label">{t("输出")}</span>
                    <pre className="lc-block-body is-error">{activeTest.failure_detail.actual ?? "None"}</pre>
                  </div>
                  <div className="lc-block">
                    <span className="lc-block-label">{t("预期结果")}</span>
                    <pre className="lc-block-body is-pass">{activeTest.failure_detail.expected ?? "—"}</pre>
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
                  <span className="lc-block-label">{t("结果")}</span>
                  <div className="lc-block-body is-pass">{t("断言全部通过")}</div>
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

      {isRunOnly && results.success && !results.stdout && !results.stderr && (
        <p className="muted">{t("运行完成，未产生标准输出。可以使用 print(...) 查看中间结果。")}</p>
      )}
    </div>
  );
}
