"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, Sparkles } from "lucide-react";
import { api, problemTitle } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { RuntimeState } from "@/lib/runtime";
import { useLibrary } from "./library-provider";
import { Modal } from "./ui";
import { ModelError } from "./model-error";

type Connection = { provider: "deepseek" | "newapi"; models: string[] };
type Plan = { name: string; python_version: string; packages: string[]; summary: string; notes: string[] };
type Preview = { plan: Plan; trace: string[] };

export function EnvironmentAgent({ state, initialTaskId, onClose, onStarted }: {
  state: RuntimeState; initialTaskId: string; onClose: () => void; onStarted: () => Promise<void>;
}) {
  const { t, locale } = useLanguage();
  const { tasks } = useLibrary();
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [taskId, setTaskId] = useState(initialTaskId);
  const [prompt, setPrompt] = useState("");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [packages, setPackages] = useState("");
  const [name, setName] = useState("");
  const [target, setTarget] = useState("new");
  const [busy, setBusy] = useState<"analyze" | "install" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const connection = connections?.find((item) => item.provider === provider) ?? connections?.[0];
  const selectedModel = connection?.models.includes(model) ? model : connection?.models[0];
  const installTargets = state.environments.filter((item) => item.can_install && item.has_python);
  const matchingTasks = tasks.filter((task) => task.id === taskId || problemTitle(task, locale).toLowerCase().includes(query.toLowerCase()));

  useEffect(() => {
    const controller = new AbortController();
    void api<Connection[]>("/problem-agent/connections", { signal: controller.signal })
      .then((items) => setConnections(items.filter((item) => item.models.length)))
      .catch((failure) => { if (!controller.signal.aborted) setError(failure); });
    return () => controller.abort();
  }, []);

  async function analyze() {
    if (!connection || !selectedModel || busy) return;
    setBusy("analyze");
    setError(null);
    setPreview(null);
    try {
      const result = await api<Preview>("/problem-agent/environments/preview", {
        method: "POST", body: JSON.stringify({ provider: connection.provider, model: selectedModel, task_id: taskId || null, prompt }),
      });
      setPreview(result);
      setPackages(result.plan.packages.join("\n"));
      setName(result.plan.name);
    } catch (failure) { setError(failure); }
    finally { setBusy(null); }
  }

  async function install() {
    if (!preview || busy) return;
    setBusy("install");
    setError(null);
    try {
      const dependencies = packages.split(/\s+/).filter(Boolean);
      await api(target === "new" ? "/environments" : "/environments/packages", {
        method: "POST", body: JSON.stringify(target === "new"
          ? { kind: "venv", name: name.trim(), python_version: state.venv_python_version, packages: dependencies }
          : { environment_id: target, packages: dependencies }),
      });
      await onStarted();
    } catch (failure) { setError(failure); }
    finally { setBusy(null); }
  }

  return <Modal title={t("AI 配置环境")} onClose={onClose} isBusy={!!busy} wide>
    <div className="form-stack environment-agent">
      <p className="muted">{t("选择题库中的题目，或粘贴题目与代码。AI 分析所需依赖，确认方案后在服务器执行安装。")}</p>
      {!connections && !error && <p role="status">{t("加载中…")}</p>}
      {connections?.length === 0 && <p className="execution-warning">{t("请先在出题助手连接模型并刷新列表。")}</p>}
      <fieldset disabled={!!busy} className="form-stack">
        {connection && <div className="category-cleanup-fields">
          <label className="form-label">{t("模型服务商")}<select className="field" aria-label={t("模型服务商")} value={connection.provider} onChange={(event) => { setProvider(event.target.value); setModel(""); setPreview(null); }}>{connections?.map((item) => <option key={item.provider} value={item.provider}>{item.provider === "deepseek" ? "DeepSeek" : "NewAPI"}</option>)}</select></label>
          <label className="form-label">{t("模型名")}<select className="field" aria-label={t("模型名")} value={selectedModel} onChange={(event) => { setModel(event.target.value); setPreview(null); }}>{connection.models.map((item) => <option key={item}>{item}</option>)}</select></label>
        </div>}
        <label className="form-label">{t("搜索题目")}<input className="field" type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <label className="form-label">{t("选择题目")}<select className="field" aria-label={t("选择题目")} value={taskId} onChange={(event) => { setTaskId(event.target.value); setPreview(null); }}><option value="">{t("仅使用下方粘贴的内容")}</option>{matchingTasks.map((task) => <option key={task.id} value={task.id}>{problemTitle(task, locale)}</option>)}</select></label>
        <label className="form-label">{t("题目、代码或补充要求")}<textarea className="field code-input" rows={4} maxLength={30000} value={prompt} onChange={(event) => { setPrompt(event.target.value); setPreview(null); }} placeholder={t("粘贴题目内容、import 语句或依赖报错…")} /></label>
        <button className="button" disabled={!connection || !selectedModel || (!taskId && !prompt.trim())} onClick={() => void analyze()}>{busy === "analyze" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}{t(busy === "analyze" ? "正在读取题目并分析依赖…" : "分析环境需求")}</button>
      </fieldset>
      {preview && <section className="environment-plan form-stack" aria-label={t("环境配置方案")}>
        <div><h3>{t("环境配置方案")}</h3><p>{preview.plan.summary}</p></div>
        <ul className="environment-trace">{preview.trace.map((stage) => <li key={stage}><Check size={13} />{t(stage)}</li>)}</ul>
        <fieldset className="form-stack" disabled={!!busy}>
          <label className="form-label">{t("目标环境")}<select className="field" aria-label={t("目标环境")} value={target} onChange={(event) => setTarget(event.target.value)}><option value="new">{t("新建独立 Python 环境")}</option>{installTargets.map((item) => <option key={item.id} value={item.id}>{t("添加依赖到 {0}", item.name)}</option>)}</select></label>
          {target === "new" && <label className="form-label">{t("环境名称")}<input className="field" value={name} maxLength={40} onChange={(event) => setName(event.target.value)} /></label>}
          <p className="muted">{t("AI 建议 Python {0}；新建环境使用服务器 Python {1}。", preview.plan.python_version, state.venv_python_version)}</p>
          <label className="form-label">{t("依赖包")}<textarea className="field code-input" rows={4} maxLength={6000} value={packages} onChange={(event) => setPackages(event.target.value)} /></label>
          {!packages.trim() && <p className="muted">{t("此题无需额外依赖，可直接使用已有环境或新建空环境。")}</p>}
          {!!preview.plan.notes.length && <ul className="environment-plan-notes">{preview.plan.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
          <p className="muted">{t("确认后执行包安装，安装日志会显示在环境页。安装完成后可手动切换运行环境。")}</p>
        </fieldset>
      </section>}
      <ModelError error={error} />
    </div>
    <div className="modal-actions"><button className="button" disabled={!!busy} onClick={onClose}>{t("关闭")}</button><button className="button button-primary" disabled={!!busy || !preview || (target === "new" ? !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name) : !packages.trim())} onClick={() => void install()}>{busy === "install" && <LoaderCircle size={15} className="agent-spinner" />}{t("确认并执行安装")}</button></div>
  </Modal>;
}
