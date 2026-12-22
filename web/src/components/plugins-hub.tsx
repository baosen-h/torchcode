"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  Copy,
  Cpu,
  Layers,
  Palette,
  Plus,
  Power,
  Puzzle,
  RotateCcw,
  Sparkles,
  Terminal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import {
  BUILTIN_TOGGLE_PLUGINS,
  loadInstalledPlugins,
  saveInstalledPlugins,
  type InstalledPlugin,
  type InstalledPluginKind,
} from "@/lib/plugin-registry";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives";
import { Modal } from "./ui";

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

const KIND_LABELS: Record<InstalledPluginKind, string> = {
  theme: "主题插件",
  feature: "功能插件",
  skill: "自定义技能",
};

export function PluginsHub({ initialPlugins }: { initialPlugins: PluginsPayload | null }) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [plugins, setPlugins] = useState<PluginsPayload | null>(initialPlugins);
  const [events, setEvents] = useState<EventsSummary | null>(null);
  const [installed, setInstalled] = useState<InstalledPlugin[]>(BUILTIN_TOGGLE_PLUGINS);
  const [copiedId, setCopiedId] = useState("");
  const [isInstallOpen, setIsInstallOpen] = useState(false);

  // Custom install form state
  const [newKind, setNewKind] = useState<InstalledPluginKind>("theme");
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newAccent, setNewAccent] = useState("#8b5cf6");
  const [newCss, setNewCss] = useState("");

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setInstalled(loadInstalledPlugins());
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!initialPlugins) {
      void api<PluginsPayload>("/plugins").then(setPlugins).catch(() => undefined);
    }
    void api<EventsSummary>("/events/summary").then(setEvents).catch(() => undefined);
  }, [initialPlugins]);

  function updateInstalled(next: InstalledPlugin[]) {
    setInstalled(next);
    saveInstalledPlugins(next);
  }

  function togglePlugin(target: InstalledPlugin) {
    const turningOn = !target.enabled;
    const next = installed.map((item) => {
      if (item.id === target.id) return { ...item, enabled: turningOn };
      // Theme plugins are mutually exclusive so enabling one cleanly turns off other theme plugins
      if (turningOn && target.kind === "theme" && item.kind === "theme" && item.enabled) {
        return { ...item, enabled: false };
      }
      return item;
    });
    updateInstalled(next);
    toast.success(
      turningOn
        ? t("已启用插件「{0}」，全站实时生效", target.name)
        : t("已关闭插件「{0}」，已恢复默认外观", target.name),
    );
  }

  function uninstallPlugin(target: InstalledPlugin) {
    const next = installed.filter((item) => item.id !== target.id);
    updateInstalled(next);
    toast.success(t("已一键卸载插件「{0}」", target.name));
  }

  function restoreDefaults() {
    const existingIds = new Set(installed.map((p) => p.id));
    const missing = BUILTIN_TOGGLE_PLUGINS.filter((p) => !existingIds.has(p.id));
    if (!missing.length) {
      toast.success(t("内置主题与功能插件均已在列表中"));
      return;
    }
    updateInstalled([...missing, ...installed]);
    toast.success(t("已恢复 {0} 个内置插件", missing.length));
  }

  function handleInstallCustom(event: React.FormEvent) {
    event.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;
    const computedCss =
      newCss.trim() ||
      (newKind === "theme"
        ? `html:not([data-theme="light"]) {\n  --accent-warm: ${newAccent};\n  --accent-solid: ${newAccent};\n}`
        : "");
    const item: InstalledPlugin = {
      id: `custom-${Date.now().toString(36)}`,
      kind: newKind,
      name: cleanName,
      description: newDesc.trim() || t("用户自定义安装的可卸载插件"),
      enabled: true,
      builtin: false,
      accentHex: newKind === "theme" ? newAccent : undefined,
      css: newKind === "skill" ? undefined : computedCss,
      prompt: newKind === "skill" ? newCss.trim() : undefined,
    };
    const nextBase =
      newKind === "theme"
        ? installed.map((p) => (p.kind === "theme" ? { ...p, enabled: false } : p))
        : installed;
    updateInstalled([item, ...nextBase]);
    setNewName("");
    setNewDesc("");
    setNewCss("");
    setIsInstallOpen(false);
    toast.success(t("已安装并启用插件「{0}」，可随时关闭或一键删除", cleanName));
  }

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

  const enabledCount = installed.filter((p) => p.enabled).length;

  return (
    <main className="plugins-page">
      <div className="plugins-shell">
        <header className="plugins-header">
          <div>
            <h1>{t("插件与扩展中心")}</h1>
            <p>{t("按需启用主题与实验功能插件，不污染核心系统，不喜欢可随时一键关闭或卸载删除。")}</p>
          </div>
          <div className="plugins-header-actions">
            <button type="button" className="button button-small" onClick={restoreDefaults}>
              <RotateCcw size={13} />
              {t("恢复内置插件")}
            </button>
            <Link href="/projects" className="button button-small">
              <Terminal size={14} />
              {t("打开项目库与本机伴侣")}
            </Link>
            <button type="button" className="button button-small button-primary" onClick={() => setIsInstallOpen(true)}>
              <Plus size={14} />
              {t("安装自定义插件")}
            </button>
          </div>
        </header>

        <section className="plugins-section" aria-label={t("可插拔主题与功能插件")}>
          <div className="plugins-section-head">
            <h2>
              <Palette size={15} />
              {t("可插拔主题与功能插件")}
            </h2>
            <span className="muted">
              {t("已安装 {0} 个 · 当前启用 {1} 个（即开即用，一键可删）", installed.length, enabledCount)}
            </span>
          </div>
          <div className="plugins-grid">
            {installed.map((plugin) => (
              <article key={plugin.id} className={`plugin-card ${plugin.enabled ? "is-enabled" : ""}`}>
                <div className="plugin-card-head">
                  <div className="plugin-title-line">
                    {plugin.accentHex && (
                      <span
                        className="plugin-swatch"
                        style={{ backgroundColor: plugin.accentHex }}
                        aria-hidden="true"
                      />
                    )}
                    <strong>{plugin.name}</strong>
                  </div>
                  <div className="plugin-card-tags">
                    <span className="plugin-tag">{t(KIND_LABELS[plugin.kind])}</span>
                    {plugin.enabled && <span className="plugin-pass-pill">{t("已生效")}</span>}
                  </div>
                </div>
                <p className="plugin-card-desc">{plugin.description}</p>
                <div className="plugin-card-footer">
                  <button
                    type="button"
                    className={plugin.enabled ? "button button-small button-primary" : "button button-small"}
                    onClick={() => togglePlugin(plugin)}
                  >
                    <Power size={13} />
                    {t(plugin.enabled ? "关闭插件" : "启用插件")}
                  </button>
                  <button
                    type="button"
                    className="text-button plugin-uninstall-btn"
                    onClick={() => uninstallPlugin(plugin)}
                  >
                    <Trash2 size={13} />
                    {t("卸载删除")}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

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

      {isInstallOpen && (
        <Modal title={t("安装自定义插件（可随时一键卸载）")} onClose={() => setIsInstallOpen(false)}>
          <form className="form-stack" onSubmit={handleInstallCustom}>
            <label className="form-label">
              {t("插件类型")}
              <Select value={newKind} onValueChange={(v) => setNewKind(v as InstalledPluginKind)}>
                <SelectTrigger className="wishlist-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="theme">{t("主题插件（改配色/外观）")}</SelectItem>
                  <SelectItem value="feature">{t("功能插件（自定义 CSS 样式增强）")}</SelectItem>
                  <SelectItem value="skill">{t("自定义技能提示词")}</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="form-label">
              {t("插件名称")}
              <input
                className="field"
                required
                maxLength={60}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder={t("例如：星夜紫主题 / 极简阅读模式")}
              />
            </label>
            <label className="form-label">
              {t("简短说明（可选）")}
              <input
                className="field"
                maxLength={140}
                value={newDesc}
                onChange={(event) => setNewDesc(event.target.value)}
                placeholder={t("说明这个插件做什么，方便以后决定是否保留")}
              />
            </label>
            {newKind === "theme" && (
              <label className="form-label">
                {t("主题主色（Hex）")}
                <div className="plugin-color-input-row">
                  <input
                    type="color"
                    value={newAccent}
                    onChange={(event) => setNewAccent(event.target.value)}
                    aria-label={t("主题主色（Hex）")}
                  />
                  <input
                    className="field project-mono-input"
                    value={newAccent}
                    onChange={(event) => setNewAccent(event.target.value)}
                  />
                </div>
              </label>
            )}
            <label className="form-label">
              {t(newKind === "skill" ? "技能提示词内容" : "自定义 CSS 覆盖（可选，留空自动按主色生成）")}
              <textarea
                className="field wishlist-spec-input"
                rows={4}
                value={newCss}
                onChange={(event) => setNewCss(event.target.value)}
                placeholder={
                  newKind === "skill"
                    ? t("粘贴你的自定义 AI 技能指令…")
                    : "html:not([data-theme=\"light\"]) { --accent-warm: #8b5cf6; }"
                }
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => setIsInstallOpen(false)}>
                {t("取消")}
              </button>
              <button type="submit" className="button button-primary" disabled={!newName.trim()}>
                <Layers size={14} />
                {t("安装并启用")}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </main>
  );
}
