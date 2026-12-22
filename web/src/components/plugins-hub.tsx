"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Activity, ArrowRight, Check, Copy, Cpu, Layers, Puzzle, Sparkles, Terminal } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";

type SkillPlugin = {
  id: string;
  kind: string;
  name: { "zh-CN": string; en: string };
  summary: { "zh-CN": string; en: string };
  target_routes: string[];
  tags: string[];
};

type ProjectTemplate = {
  id: string;
  kind: string;
  runtime: string;
  name: { "zh-CN": string; en: string };
  commands: string[];
};

export type PluginsPayload = {
  schema_version: string;
  skills: SkillPlugin[];
  project_templates: ProjectTemplate[];
  companion: {
    name: string;
    default_url: string;
    start_command: string;
  };
};

type EventsSummary = {
  total_events: number;
  passes: number;
  fails: number;
  pass_rate: number | null;
  top_errors: { kind: string; count: number }[];
  review_queue: { task_id: string; failures: number }[];
};

const ROUTE_LABELS: Record<string, { zh: string; en: string }> = {
  "/documents": { zh: "去文档书架", en: "Open Bookshelf" },
  "/projects": { zh: "去项目库", en: "Open Projects" },
  "/problems": { zh: "去题库", en: "Open Problems" },
  "/study-plans": { zh: "去题集", en: "Open Study Plans" },
};

export function PluginsHub({ initialPlugins }: { initialPlugins: PluginsPayload | null }) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [plugins, setPlugins] = useState<PluginsPayload | null>(initialPlugins);
  const [events, setEvents] = useState<EventsSummary | null>(null);
  const [copiedId, setCopiedId] = useState("");

  useEffect(() => {
    if (!initialPlugins) {
      void api<PluginsPayload>("/plugins").then(setPlugins).catch(() => undefined);
    }
    void api<EventsSummary>("/events/summary").then(setEvents).catch(() => undefined);
  }, [initialPlugins]);

  async function copySkillPrompt(skill: SkillPlugin) {
    const title = zh ? skill.name["zh-CN"] : skill.name.en;
    const summary = zh ? skill.summary["zh-CN"] : skill.summary.en;
    const prompt = zh
      ? `请以 TorchCode 插件「${title}」（id: ${skill.id}）的标准工作流协助我：\n- 目标：${summary}\n- 原则：简短清晰、先结论后代码、所有环境与测试命令由 Agent 自动执行，不给用户布置手动配环境作业。`
      : `Use the TorchCode skill "${title}" (id: ${skill.id}):\n- Goal: ${summary}\n- Rules: concise and direct; Agent owns all setup, scripts, and verification.`;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedId(skill.id);
      toast.success(t("已复制插件提示词"));
      window.setTimeout(() => setCopiedId(""), 1800);
    } catch {
      toast.error(t("复制失败，请手动复制。"));
    }
  }

  return (
    <main className="plugins-page">
      <div className="plugins-shell">
        <header className="plugins-header">
          <div>
            <h1>{t("插件与扩展中心")}</h1>
            <p>{t("集中查看 TorchCode 的可插拔技能模板、项目运行时脚手架、本机伴侣入口与近期做题错因复盘。")}</p>
          </div>
          <div className="plugins-header-actions">
            <Link href="/projects" className="button button-small">
              <Terminal size={14} />
              {t("打开项目库与本机伴侣")}
            </Link>
            <Link href="/architecture" className="button button-small">
              <Layers size={14} />
              {t("网站架构")}
            </Link>
          </div>
        </header>

        <section className="plugins-section" aria-label={t("可插拔技能模板")}>
          <div className="plugins-section-head">
            <h2>
              <Puzzle size={15} />
              {t("技能插件包（Skills）")}
            </h2>
            <span className="muted">{t("共 {0} 个 · 已同步接入 /api/plugins 与 MCP", plugins?.skills.length ?? 0)}</span>
          </div>
          <div className="plugins-grid">
            {(plugins?.skills ?? []).map((skill) => {
              const primaryRoute = skill.target_routes[0] || "/problems";
              const routeLabel = ROUTE_LABELS[primaryRoute]?.[zh ? "zh" : "en"] || primaryRoute;
              return (
                <article key={skill.id} className="plugin-card">
                  <div className="plugin-card-head">
                    <strong>{zh ? skill.name["zh-CN"] : skill.name.en}</strong>
                    <code className="plugin-id-chip">{skill.id}</code>
                  </div>
                  <p className="plugin-card-desc">{zh ? skill.summary["zh-CN"] : skill.summary.en}</p>
                  <div className="plugin-card-tags">
                    {skill.tags.map((tag) => (
                      <span key={tag} className="plugin-tag">#{tag}</span>
                    ))}
                  </div>
                  <div className="plugin-card-footer">
                    <button
                      type="button"
                      className="button button-small"
                      onClick={() => void copySkillPrompt(skill)}
                    >
                      {copiedId === skill.id ? <Check size={13} /> : <Copy size={13} />}
                      {t(copiedId === skill.id ? "已复制提示词" : "复制插件提示词")}
                    </button>
                    <Link href={primaryRoute} className="text-button plugin-route-link">
                      {routeLabel}
                      <ArrowRight size={13} />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <div className="plugins-bottom-grid">
          <section className="plugins-panel" aria-label={t("项目脚手架模板")}>
            <div className="plugins-section-head">
              <h2>
                <Cpu size={15} />
                {t("项目运行时脚手架")}
              </h2>
            </div>
            <div className="plugin-template-list">
              {(plugins?.project_templates ?? []).map((tpl) => (
                <div key={tpl.id} className="plugin-template-row">
                  <div>
                    <strong>{zh ? tpl.name["zh-CN"] : tpl.name.en}</strong>
                    <span className="plugin-runtime-pill">{tpl.runtime}</span>
                  </div>
                  <div className="plugin-cmd-chips">
                    {tpl.commands.map((cmd) => (
                      <code key={cmd}>{cmd}</code>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="plugins-panel" aria-label={t("学习事件与薄弱算子复盘")}>
            <div className="plugins-section-head">
              <h2>
                <Activity size={15} />
                {t("学习事件流与错因洞察")}
              </h2>
              {events && events.pass_rate !== null && (
                <span className="plugin-pass-pill">
                  {t("近期通过率 {0}%", Math.round(events.pass_rate * 100))}
                </span>
              )}
            </div>
            {!events || events.total_events === 0 ? (
              <p className="muted plugin-empty-note">
                <Sparkles size={14} />
                {t("当你运行题目测试后，系统会自动在这里沉淀高频报错类型（如 ShapeMismatch / AssertionError）与薄弱题复盘队列。")}
              </p>
            ) : (
              <div className="plugin-events-body">
                <div className="plugin-events-stats">
                  <span>{t("累计运行 {0} 次", events.total_events)}</span>
                  <span>·</span>
                  <span>{t("通过 {0}", events.passes)}</span>
                  <span>·</span>
                  <span>{t("失败 {0}", events.fails)}</span>
                </div>
                {events.top_errors.length > 0 && (
                  <div className="plugin-card-tags">
                    {events.top_errors.map((err) => (
                      <span key={err.kind} className="plugin-error-chip">
                        {err.kind} × {err.count}
                      </span>
                    ))}
                  </div>
                )}
                {events.review_queue.length > 0 && (
                  <div className="plugin-review-links">
                    {events.review_queue.map((item) => (
                      <Link key={item.task_id} href={`/problems/${encodeURIComponent(item.task_id)}`} className="plugin-review-row">
                        <span>{item.task_id}</span>
                        <span>{t("近期失败 {0} 次 →", item.failures)}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
