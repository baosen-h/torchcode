"use client";

import { useLanguage } from "@/lib/i18n";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Check, Download, FolderPlus, Package, Plus, RefreshCw, Search, Sparkles, Terminal, Trash2, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { environmentReturnPath, PythonEnvironment, runtimeKind, RuntimeKind, RuntimeState } from "@/lib/runtime";
import { ListPagination } from "./list-pagination";
import { DialogLoading, LoadingState } from "./loading-state";
import { ErrorNotice, Modal } from "./ui";

const PYTHON_VERSIONS = ["3.11", "3.10", "3.12", "3.13"];
const EnvironmentPackages = dynamic(() => import("./environment-packages").then((module) => module.EnvironmentPackages), { loading: DialogLoading });
const EnvironmentAgent = dynamic(() => import("./environment-agent").then((module) => module.EnvironmentAgent), { loading: DialogLoading });
const ENVIRONMENTS_PER_PAGE = 6;
const KIND_LABELS: Record<RuntimeKind, string> = { backend: "后端", conda: "Conda", uv: "uv", venv: "venv" };
const JOB_LABELS = {
  install: { running: "正在安装", succeeded: "安装成功", failed: "安装失败" },
  delete: { running: "正在删除", succeeded: "删除成功", failed: "删除失败" },
  uninstall: { running: "正在卸载…", succeeded: "卸载成功", failed: "卸载失败" },
};

export function EnvironmentManager() {
  const { t } = useLanguage();
  const parameters = useSearchParams();
  const [state, setState] = useState<RuntimeState | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [name, setName] = useState("");
  const [location, setLocation] = useState<"default" | "custom">("default");
  const [prefix, setPrefix] = useState("");
  const [version, setVersion] = useState("3.11");
  const [creationKind, setCreationKind] = useState<"venv" | "conda">("venv");
  const [isAgentOpen, setIsAgentOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [packages, setPackages] = useState("");
  const [packageEnvironment, setPackageEnvironment] = useState<PythonEnvironment | null>(null);
  const [message, setMessage] = useState("");
  const [pendingDeletion, setPendingDeletion] = useState<PythonEnvironment | null>(null);
  const [deletionError, setDeletionError] = useState("");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<RuntimeKind | "">("");
  const [page, setPage] = useState(1);
  const [pathToAdd, setPathToAdd] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);
  const [registrationError, setRegistrationError] = useState("");
  const listHeading = useRef<HTMLHeadingElement>(null);
  const scrollContainer = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const isFetching = useRef(false);
  const isMounted = useRef(false);
  const hasRunningJob = state?.job?.status === "running";
  const isDisabled = isBusy || isLoading || hasRunningJob;
  const hasActiveRuns = (state?.active_runs ?? 0) > 0;
  const isMaintenanceDisabled = isDisabled || hasActiveRuns;
  const packageTargets = state?.environments.filter((environment) => environment.can_install && environment.has_python) || [];
  const packageTarget = packageTargets.find((environment) => environment.id === target) ?? packageTargets[0];
  const isCustomLocation = location === "custom";
  const creationVersion = creationKind === "venv" ? state?.venv_python_version ?? "" : version;
  const jobStatus = state?.job?.status;
  const environments = state?.environments ?? [];
  const search = query.trim().toLocaleLowerCase();
  const matching = environments.filter((environment) => (
    (!kindFilter || runtimeKind(environment) === kindFilter) &&
    [t(environment.name), environment.name, environment.prefix, environment.python]
      .some((value) => value?.toLocaleLowerCase().includes(search))
  ));
  const pageCount = Math.max(1, Math.ceil(matching.length / ENVIRONMENTS_PER_PAGE));
  const currentPage = Math.min(page, pageCount);
  const firstIndex = (currentPage - 1) * ENVIRONMENTS_PER_PAGE;
  const visibleEnvironments = matching.slice(firstIndex, firstIndex + ENVIRONMENTS_PER_PAGE);

  const load = useCallback(async (refresh = false, supersede = false) => {
    if (isFetching.current && !supersede) return;
    isFetching.current = true;
    const current = ++generation.current;
    try {
      const next = await api<RuntimeState>(`/environments${refresh ? "?refresh=true" : ""}`);
      if (!isMounted.current || current !== generation.current) return;
      setState(next);
      setError("");
    } catch (error) {
      if (isMounted.current && current === generation.current) setError(errorMessage(error));
    } finally {
      if (current === generation.current) {
        isFetching.current = false;
        if (isMounted.current) setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => { isMounted.current = true; void load(); return () => { isMounted.current = false; }; }, [load]);
  useEffect(() => {
    if (!hasRunningJob && !hasActiveRuns && !packageEnvironment) return;
    const updateVisibleEnvironment = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(updateVisibleEnvironment, 2000);
    document.addEventListener("visibilitychange", updateVisibleEnvironment);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", updateVisibleEnvironment);
    };
  }, [hasRunningJob, hasActiveRuns, load, packageEnvironment]);

  async function perform(path: string, body: object | null, method = "POST") {
    setIsBusy(true);
    setError("");
    setMessage("");
    try {
      await api(path, { method, body: body ? JSON.stringify(body) : undefined });
      if (method === "PUT") setMessage(t("运行环境已切换，对下一次运行生效。"));
      if (method === "DELETE") setMessage(t("已移出列表，环境文件未改动。"));
      await load(false, true);
    } catch (error) { setError(errorMessage(error)); }
    finally { setIsBusy(false); }
  }

  function selectEnvironment(environment: PythonEnvironment) {
    void perform("/environments/current", { environment_id: environment.id }, "PUT");
  }

  function createEnvironment() {
    const destination = isCustomLocation ? { prefix: prefix.trim() } : { name: name.trim() };
    void perform("/environments", { ...destination, python_version: creationVersion, kind: creationKind });
  }

  function turnPage(nextPage: number) {
    setPage(nextPage);
    listHeading.current?.focus({ preventScroll: true });
    scrollContainer.current?.scrollTo({ top: 0 });
  }

  function openRegistration() {
    setPathToAdd("");
    setRegistrationError("");
    setIsRegistering(true);
  }

  async function registerEnvironment() {
    setIsBusy(true);
    setRegistrationError("");
    setMessage("");
    try {
      const environment = await api<PythonEnvironment>("/environments/registered", {
        method: "POST", body: JSON.stringify({ path: pathToAdd.trim() }),
      });
      setIsRegistering(false);
      setKindFilter("");
      setQuery(environment.name);
      setPage(1);
      setMessage(t("已添加环境“{0}”。", t(environment.name)));
      await load(false, true);
    } catch (error) {
      setRegistrationError(errorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  function askToDelete(environment: PythonEnvironment) {
    setDeletionError("");
    setPendingDeletion(environment);
  }

  async function deleteEnvironment() {
    if (!pendingDeletion?.prefix || isMaintenanceDisabled) return;
    setIsBusy(true);
    setDeletionError("");
    setMessage("");
    try {
      await api("/environments/delete", { method: "POST", body: JSON.stringify({
        environment_id: pendingDeletion.id, prefix: pendingDeletion.prefix,
      }) });
      setPendingDeletion(null);
      await load(false, true);
    } catch (error) {
      setDeletionError(errorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  return <main className="library-scroll" ref={scrollContainer}><div className="library-content environment-content">
    <div className="page-heading"><h1>{t("运行环境")}</h1><div className="environment-list-actions">
      <button className="button button-primary" disabled={isMaintenanceDisabled} onClick={() => setIsAgentOpen(true)}><Sparkles size={16} />{t("AI 配置环境")}</button>
      <Link className="button" href={environmentReturnPath(parameters.get("returnTo"))}><ArrowLeft size={15} />{parameters.get("returnTo") ? t("返回题目") : t("返回题库")}</Link></div></div>
    <div className="runtime-current"><Terminal size={20} /><div><span className="muted">{t("当前运行环境")}</span><strong>{state?.selected.name ? t(state.selected.name) : t(isLoading ? "正在读取…" : "无法读取运行环境")}</strong><code>{state?.selected.python}</code></div><span className="runtime-scope">{t("对下一次运行生效 · 自动记住选择")}</span></div>
    <ErrorNotice message={error || state?.error || ""} onRetry={() => void load(true)} />
    {state?.discovery_error && <div className="execution-warning">{t(state.discovery_error)}</div>}
    {message && <div className="success-notice" role="status"><Check size={16} />{t(message)}</div>}
    <div className="environment-grid"><section className="environment-panel">
      <div className="environment-section-heading"><div><h2 ref={listHeading} tabIndex={-1}>{t("已有环境")}</h2><p className="muted">{t("查看本机 Python 环境，也可以添加其他项目中的 uv 或 venv。")}</p></div>
        <div className="environment-list-actions">
          <button type="button" className="button button-small" disabled={isDisabled} onClick={openRegistration}><Plus size={14} />{t("添加已有环境")}</button>
          <button type="button" className="button button-small" disabled={isDisabled} onClick={() => { setIsLoading(true); void load(true, true); }}><RefreshCw size={14} />{t("刷新")}</button>
        </div>
      </div>
      <div className="environment-filters">
        <label className="search-field"><Search size={15} aria-hidden="true" /><input type="search" aria-label={t("搜索环境")} placeholder={t("搜索环境名称或路径")} value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
        <select className="field filter-select" aria-label={t("环境类型")} value={kindFilter} onChange={(event) => { setKindFilter(event.target.value as typeof kindFilter); setPage(1); }}>
          <option value="">{t("全部类型")}</option>
          {Object.entries(KIND_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{t(label)}</option>)}
        </select>
      </div>
      {isLoading && !state && <LoadingState />}
      {!!state && !matching.length && <div className="empty-state">{t("没有匹配的环境")}</div>}
      <div className="environment-list">{state && visibleEnvironments.map((environment) => <article className={`environment-card ${state.selected.id === environment.id ? "selected" : ""}`} key={environment.id}>
        <div className="environment-card-heading"><h3>{t(environment.name)}</h3><span className="tag">{t(KIND_LABELS[runtimeKind(environment)])}</span>{environment.version && <span className="muted">Python {environment.version}</span>}{environment.has_torch && <span className="tag">torch ✓</span>}{environment.has_numpy && <span className="tag">numpy ✓</span>}{state.selected.id === environment.id && <span className="runtime-active"><Check size={13} />{t("当前使用")}</span>}{!environment.has_python && <span className="runtime-missing">{t("Python 不可用")}</span>}</div>
        <code>{environment.has_python ? environment.python : environment.prefix}</code>
        {environment.is_backend && <p className="muted">{t("正在承载网页后端，保留原有依赖。")}</p>}
        <div className="environment-card-actions"><button className="button button-small" aria-label={t("使用环境 {0}", environment.name)} disabled={isDisabled || !environment.has_python || state.selected.id === environment.id} onClick={() => selectEnvironment(environment)}>{t("使用此环境")}</button>
          {(environment.has_python || runtimeKind(environment) === "conda") && (
            <button type="button" className="button button-small" aria-label={t("查看 {0} 的已安装包", t(environment.name))}
              onClick={() => setPackageEnvironment(environment)}><Package size={14} />{t("已安装的包")}</button>
          )}
          {!environment.has_python && environment.can_install && runtimeKind(environment) === "conda" && <button className="button button-small button-primary" aria-label={t("安装 Python 到 {0}", environment.name)} disabled={isMaintenanceDisabled || !state.conda_available} onClick={() => void perform("/environments/python", { environment_id: environment.id, python_version: version })}><Download size={14} />{t("安装 Python")} {version}</button>}
          {environment.can_delete && state.selected.id !== environment.id && <button type="button" className="text-button danger" aria-label={t("删除环境 {0}", environment.name)} disabled={isMaintenanceDisabled} onClick={() => askToDelete(environment)}><Trash2 size={14} aria-hidden="true" />{t("删除")}</button>}
          {environment.registered && state.selected.id !== environment.id && <button type="button" className="text-button" disabled={isDisabled} aria-label={t("移出环境 {0}", environment.name)} title={t("只移出列表，保留环境文件。")} onClick={() => void perform(`/environments/registered/${encodeURIComponent(environment.id)}`, null, "DELETE")}><X size={14} aria-hidden="true" />{t("移出列表")}</button>}
        </div>
      </article>)}</div>
      <ListPagination label={t("环境分页")} summary={t("第 {0}–{1} 项，共 {2} 个环境", firstIndex + 1, firstIndex + visibleEnvironments.length, matching.length)} page={currentPage} pageCount={pageCount} onChange={turnPage} />
    </section><div className="environment-forms"><section className="environment-panel"><div className="environment-section-heading"><div><h2><FolderPlus size={17} />{t("新建运行环境")}</h2><p className="muted">{t("独立 Python 环境无需 Conda；运行内置题还需安装 torch。")}</p></div></div>
      <form className="form-stack" onSubmit={(event) => { event.preventDefault(); createEnvironment(); }}>
        <label className="form-label">{t("环境类型")}<select className="field" value={creationKind} disabled={isMaintenanceDisabled} onChange={(event) => setCreationKind(event.target.value as typeof creationKind)}><option value="venv">{t("独立 Python（无需 Conda）")}</option>{state?.conda_available && <option value="conda">Conda</option>}</select></label>
        <label className="form-label">{t("安装位置")}<select className="field" value={location} disabled={isMaintenanceDisabled} onChange={(event) => setLocation(event.target.value as typeof location)}>
          <option value="default">{t(creationKind === "conda" ? "Conda 默认位置" : "服务器托管目录")}</option><option value="custom">{t("自定义路径")}</option>
        </select></label>
        {isCustomLocation ? <>
          <label className="form-label">{t("环境目录")}<input className="field" value={prefix} maxLength={1024} required placeholder={state?.host_os === "linux" ? "/opt/torchcode-envs/ml-study" : "E:\\CondaEnvs\\ml-study"}
            aria-describedby="environment-prefix-help" spellCheck={false} disabled={isMaintenanceDisabled} onChange={(event) => setPrefix(event.target.value)} /></label>
          <p id="environment-prefix-help" className="muted runtime-form-note">{t("填写最终目录的绝对路径。上一级目录须已存在，环境目录须尚未创建。目录名将作为环境名。")}</p>
        </> : <label className="form-label">{t("环境名称")}<input className="field" value={name} maxLength={40} required pattern="[A-Za-z][A-Za-z0-9_-]{0,39}" placeholder={t("例如 torchcode-study")} disabled={isMaintenanceDisabled} onChange={(event) => setName(event.target.value)} /></label>}
        <label className="form-label">{t("Python 版本")}<select className="field" value={creationVersion} disabled={isMaintenanceDisabled || creationKind === "venv"} onChange={(event) => setVersion(event.target.value)}>{(creationKind === "venv" ? [creationVersion] : PYTHON_VERSIONS).map((item) => <option key={item}>{item}</option>)}</select></label>
        <p className="muted runtime-form-note">{t("管理的是服务器上的环境，不会读取或修改访问者电脑中的 Python。")}</p>
        <button className="button button-primary" disabled={isMaintenanceDisabled || !creationVersion || !(isCustomLocation ? prefix.trim() : name.trim())}><FolderPlus size={15} />{t("创建并安装")}</button>
      </form>
    </section><section className="environment-panel"><div className="environment-section-heading"><div><h2><Download size={17} />{t("安装 Python 依赖")}</h2><p className="muted">{t("安装到指定环境。每行一个包名，可指定版本。")}</p></div></div>
      <form className="form-stack" onSubmit={(event) => { event.preventDefault(); if (packageTarget) void perform("/environments/packages", { environment_id: packageTarget.id, packages: packages.trim().split(/\s+/).filter(Boolean) }); }}>
        <label className="form-label">{t("安装到环境")}<select className="field" value={packageTarget?.id || ""} disabled={isMaintenanceDisabled || !packageTarget} onChange={(event) => setTarget(event.target.value)}>{!packageTarget && <option value="">{t("请先创建或安装独立 Python 环境")}</option>}{packageTargets.map((environment) => <option key={environment.id} value={environment.id}>{t(environment.name)}</option>)}</select></label>
        <label className="form-label">{t("依赖包")}<textarea className="field code-input" rows={4} value={packages} disabled={isMaintenanceDisabled || !packageTarget} onChange={(event) => setPackages(event.target.value)} placeholder={"numpy\npandas==2.2.3\ntorch"} required maxLength={6000} /></label>
        <p className="muted runtime-form-note">{t(packageTarget && ["uv", "venv"].includes(runtimeKind(packageTarget))
          ? "安装或卸载只修改虚拟环境里的包。项目下次同步时可能恢复声明的依赖。"
          : "PyTorch 的 CUDA 专用安装命令请在终端执行；此处使用当前 pip 源。安装完成后不会自动切换环境。")}</p>
        <button className="button" disabled={isMaintenanceDisabled || !packageTarget || !packages.trim()}><Download size={15} />{t("安装依赖")}</button></form>
    </section></div></div>
    {state?.job && jobStatus && <section className="environment-panel environment-job" aria-label={t("环境操作日志")}>
      <div className="environment-section-heading"><div><h2>{t(state.job.title)}</h2>
        <p className={jobStatus === "failed" ? "text-error" : "muted"} role="status">{t(jobStatus === "running" ? "正在处理，日志每 2 秒更新。可以离开本页，稍后回来查看。" : state.job.message)}</p>
      </div><span className={jobStatus === "succeeded" ? "text-success" : jobStatus === "failed" ? "text-error" : "runtime-missing"}>{
        t(JOB_LABELS[state.job.kind ?? "install"][jobStatus])
      }</span></div><pre tabIndex={0}>{state.job.log || t("正在准备…")}</pre>
    </section>}
    <p className="muted environment-footer-note">{t("环境选择适用于所有题目。代码运行期间暂停环境和包的修改。后端与 base 的包仅供查看。")}</p>
    {isRegistering && <Modal title={t("添加已有环境")} onClose={() => setIsRegistering(false)} isBusy={isBusy}>
      <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void registerEnvironment(); }}>
        <label className="form-label">{t("项目或环境路径")}<input className="field" value={pathToAdd} autoFocus required maxLength={1024} spellCheck={false}
          onChange={(event) => setPathToAdd(event.target.value)} disabled={isBusy} aria-describedby="registered-env-help" /></label>
        <p id="registered-env-help" className="muted">{t("可粘贴含 .venv 的项目目录、环境目录、Python 路径或激活脚本路径。")}</p>
        <p className="muted runtime-form-note">{t("提示：此列表管理的是运行后端所在机器（当前服务器）的 Python。若你在远程 VPS 网页端使用自己电脑的 Windows / WSL2 GPU（如 uv run 或 ~/.venv），请到「项目 → 本机环境选项」填写并导出到本机 WSL2 运行。")}</p>
        <ErrorNotice message={registrationError} />
        <div className="modal-actions"><button type="button" className="button" disabled={isBusy} onClick={() => setIsRegistering(false)}>{t("取消")}</button>
          <button type="submit" className="button button-primary" disabled={isBusy || !pathToAdd.trim()}>{t("添加")}</button></div>
      </form>
    </Modal>}
    {pendingDeletion && <Modal title={t("永久删除 Conda 环境")} onClose={() => setPendingDeletion(null)} isBusy={isBusy}>
      <p className="muted">{t("删除“{0}”会移除下面的环境目录，包括已安装的包和放在目录内的文件。请先关闭使用此环境的终端和程序。", pendingDeletion.name)}</p>
      <code className="environment-delete-path">{pendingDeletion.prefix}</code>
      <ErrorNotice message={deletionError} />
      <div className="modal-actions"><button type="button" className="button" autoFocus disabled={isBusy} onClick={() => setPendingDeletion(null)}>{t("取消")}</button>
        <button type="button" className="button button-danger" disabled={isMaintenanceDisabled} onClick={() => void deleteEnvironment()}>{t(isBusy ? "处理中…" : "永久删除")}</button></div>
    </Modal>}
    {packageEnvironment && <EnvironmentPackages key={packageEnvironment.id} environment={packageEnvironment}
      disabled={isMaintenanceDisabled} isChangingEnvironment={hasRunningJob} job={state?.job ?? null}
      onJobStart={() => load(false, true)} onClose={() => setPackageEnvironment(null)} />}
    {isAgentOpen && state && <EnvironmentAgent state={state} initialTaskId={parameters.get("taskId") ?? ""} onClose={() => setIsAgentOpen(false)} onStarted={async () => { await load(false, true); setIsAgentOpen(false); }} />}
  </div></main>;
}
