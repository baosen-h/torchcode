"use client";

import { useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";

type Usage = { recorded_calls: number; unknown_usage_calls: number; known_total_tokens: number;
  budget_accounted_tokens: number; estimated_flash_peak_usd: number | null;
  published_articles: number | null; calls_per_published_article: number | null;
  tokens_per_published_article: number | null; first_pass_completed_articles: number | null;
  limits: { calls: number; edition_tokens: number; article_tokens: number };
  stage_output_tokens: Record<string, number>; truncation_retry_tokens: Record<string, number>;
  thinking_modes: Record<string, number>; reasoning_efforts: Record<string, number>;
  groups: Record<string, { calls: number; known_usage_calls: number; input_tokens: number; output_tokens: number; reasoning_tokens: number; errors: number; rejected: number; truncated: number; content_rejected: number }>; };
const stageLabels: Record<string, [string, string]> = { editorial: ["选稿摘要", "Editorial"], tutorial: ["教程", "Tutorial"],
  lesson: ["教程＋配套练习", "Lesson and exercise"], exercise: ["练习", "Exercise"], review: ["独立审稿", "Independent review"] };

export function GenerationUsage({ date }: { date: string }) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [allWorkflows, setAllWorkflows] = useState(false);
  async function load(all = allWorkflows) {
    setAllWorkflows(all);
    setLoading(true);
    setError("");
    try { setUsage(await api<Usage>("/problem-agent/usage" + (all ? "" : "?issue_date=" + encodeURIComponent(date)))); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setLoading(false); }
  }
  return <details className="brief-generation-usage" onToggle={(event) => {
    if (event.currentTarget.open && !usage && !loading) void load();
  }}>
    <summary>{zh ? "生成消耗与预算 · Flash · 每栏 5 篇" : "Generation usage and budget · Flash · 5 per column"}</summary>
    {loading && <p role="status">{zh ? "正在读取记录…" : "Loading usage…"}</p>}
    {error && <p role="alert">{error}</p>}
    {usage && <>
      <div><button className="text-button" type="button" disabled={loading} aria-pressed={!allWorkflows} onClick={() => void load(false)}>{zh ? "本期见闻" : "This edition"}</button>
        <button className="text-button" type="button" disabled={loading} aria-pressed={allWorkflows} onClick={() => void load(true)}>{zh ? "所有生成（最近 1000 次）" : "All generation (latest 1,000)"}</button></div>
      <p>{zh ? `已记录 ${usage.recorded_calls} 次请求，服务商确认 ${usage.known_total_tokens.toLocaleString()} token；${usage.unknown_usage_calls} 次用量未知。` :
        `${usage.recorded_calls} recorded requests; ${usage.known_total_tokens.toLocaleString()} provider-confirmed tokens; ${usage.unknown_usage_calls} requests with unknown usage.`}</p>
      <p>{zh ? `思考：启用 ${usage.thinking_modes.enabled ?? 0}／关闭 ${usage.thinking_modes.disabled ?? 0}／未知 ${usage.thinking_modes.unknown ?? 0}；推理 low ${usage.reasoning_efforts.low ?? 0}／high ${usage.reasoning_efforts.high ?? 0}／max ${usage.reasoning_efforts.max ?? 0} 次。` :
        `Thinking: enabled ${usage.thinking_modes.enabled ?? 0} / disabled ${usage.thinking_modes.disabled ?? 0} / unknown ${usage.thinking_modes.unknown ?? 0}; reasoning low ${usage.reasoning_efforts.low ?? 0} / high ${usage.reasoning_efforts.high ?? 0} / max ${usage.reasoning_efforts.max ?? 0}.`}</p>
      {!usage.recorded_calls && <p>{zh ? "历史版本没有逐次 token 记录，此处不把历史消耗算作 0。" : "Historical token usage was not recorded and must not be interpreted as zero."}</p>}
      <p>{zh ? "正常流程目标：2 次选稿＋10 次教程练习合并生成＋10 次独立审稿，共 22 次；仅计已通过内容的单位成本，所有失败和重试均纳入总账。" : "Normal path: 2 selections, 10 combined lessons and exercises, and 10 independent reviews: 22 calls. Cost per accepted article includes all failures and retries."}</p>
      {!allWorkflows && <p>{zh ? `本期已计量合格文章 ${usage.published_articles ?? "—"}；每篇调用 ${usage.calls_per_published_article?.toFixed(2) ?? "—"}；每篇 token ${usage.tokens_per_published_article ? Math.round(usage.tokens_per_published_article).toLocaleString() : "—"}；无重试通过文章 ${usage.first_pass_completed_articles ?? "—"}。` :
        `Metered accepted articles ${usage.published_articles ?? "—"}; calls/article ${usage.calls_per_published_article?.toFixed(2) ?? "—"}; tokens/article ${usage.tokens_per_published_article?.toFixed(0) ?? "—"}; first-pass completed articles ${usage.first_pass_completed_articles ?? "—"}.`}</p>}
      <p>{zh ? "截断与内容错误分开统计；历史拒绝响应恰好达到旧输出上限的记录仅标为推断命中，不能视为已证实的内容错误。" : "Truncation is separate from content rejection. Legacy rejected responses exactly at the old output cap are inferred cap hits, not proven content defects."}</p>
      <div className="brief-usage-scroll"><table><thead><tr><th>{zh ? "步骤" : "Stage"}</th><th>{zh ? "请求" : "Calls"}</th><th>{zh ? "输入" : "Input"}</th><th>{zh ? "输出" : "Output"}</th><th>{zh ? "推理" : "Reasoning"}</th><th>{zh ? "接口失败 / 内容拒绝 / 截断" : "API / content / truncation"}</th></tr></thead>
        <tbody>{Object.entries(usage.groups).map(([key, row]) => <tr key={key}>
          <th>{stageLabels[key.split("/").at(-1) ?? ""]?.[zh ? 0 : 1] ?? key}</th><td>{row.calls}</td>
          <td>{row.input_tokens.toLocaleString()}</td><td>{row.output_tokens.toLocaleString()}</td><td>{row.reasoning_tokens.toLocaleString()}</td><td>{row.errors} / {row.content_rejected} / {row.truncated}</td>
        </tr>)}</tbody></table></div>
      {!allWorkflows && <p>{zh ? `整期上限 ${usage.limits.calls} 次请求、${usage.limits.edition_tokens.toLocaleString()} 预算 token、单篇 ${usage.limits.article_tokens.toLocaleString()} token；当前预算占用 ${usage.budget_accounted_tokens.toLocaleString()}。未知用量保留请求前预留，不计为免费。` :
        `Edition limit: ${usage.limits.calls} requests, ${usage.limits.edition_tokens.toLocaleString()} budget tokens and ${usage.limits.article_tokens.toLocaleString()} per article. Accounted: ${usage.budget_accounted_tokens.toLocaleString()}. Unknown usage retains its reservation.`}</p>
      }
      <p>{zh ? `阶段上限（选稿／合并生成／旧稿教程／旧稿练习／审稿）：${["editorial", "lesson", "tutorial", "exercise", "review"].map((stage) => usage.stage_output_tokens[stage]?.toLocaleString() ?? "—").join("／")}；仅截断时单次重试上限：${["editorial", "lesson", "tutorial", "exercise", "review"].map((stage) => usage.truncation_retry_tokens[stage]?.toLocaleString() ?? "—").join("／")}。` :
        `Output caps (selection/combined/tutorial/exercise/review): ${["editorial", "lesson", "tutorial", "exercise", "review"].map((stage) => usage.stage_output_tokens[stage]?.toLocaleString() ?? "—").join(" / ")}; one retry only after confirmed truncation: ${["editorial", "lesson", "tutorial", "exercise", "review"].map((stage) => usage.truncation_retry_tokens[stage]?.toLocaleString() ?? "—").join(" / ")}.`}</p>
      {usage.estimated_flash_peak_usd !== null && <p>{zh ? `Flash 按公开高峰单价保守估算 $${usage.estimated_flash_peak_usd.toFixed(4)}，不是实际账单；未知用量及其他模型不包含在内。` :
        `Conservative Flash estimate at published peak prices: $${usage.estimated_flash_peak_usd.toFixed(4)}; not a bill. Unknown usage and other models are excluded.`}</p>}
      <button className="text-button" type="button" disabled={loading} onClick={() => void load()}>{zh ? "刷新用量" : "Refresh usage"}</button>
    </>}
  </details>;
}
