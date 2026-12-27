"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Check,
  Copy,
  Cpu,
  Download,
  FolderKanban,
  FolderPlus,
  Laptop,
  Package,
  Plus,
  RefreshCw,
  Search,
  Server,
  Star,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import {
  AUTO_WSL_UV_CMD,
  compactEnvPath,
  detectLocalEnvKind,
  envKindLabel,
  loadSavedLocalEnvs,
  normalizeSavedLocalEnvs,
  persistSavedLocalEnvs,
  type SavedLocalEnv,
} from "@/lib/local-envs";
import { LOCAL_PYTHON_KEY, readLocalPref } from "@/lib/project-helpers";
import {
  environmentReturnPath,
  type InstalledPackage,
  type PackageInventory,
  type PythonEnvironment,
  runtimeKind,
  type RuntimeKind,
  type RuntimeState,
} from "@/lib/runtime";
import { ListPagination } from "./list-pagination";
import { DialogLoading, LoadingState } from "./loading-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives";
import { ErrorNotice, Modal } from "./ui";
import { CapsuleTabs } from "./ui/haulix-widgets";

const PYTHON_VERSIONS = ["3.11", "3.10", "3.12", "3.13"];
const EnvironmentPackages = dynamic(() => import("./environment-packages").then((module) => module.EnvironmentPackages), { loading: DialogLoading });
const ENVIRONMENTS_PER_PAGE = 6;
const KIND_LABELS: Record<RuntimeKind, string> = { backend: "系统默认", conda: "Conda", uv: "uv", venv: "venv" };
const JOB_LABELS = {
  install: { running: "正在安装", succeeded: "安装成功", failed: "安装失败" },
  delete: { running: "正在删除", succeeded: "删除成功", failed: "删除失败" },
  uninstall: { running: "正在卸载…", succeeded: "卸载成功", failed: "卸载失败" },
};
const CORE_PACKAGE_META: { key: string; descZh: string; descEn: string }[] = [
  { key: "torch", descZh: "PyTorch 深度学习与张量计算核心库", descEn: "PyTorch tensor & deep learning engine" },
  { key: "numpy", descZh: "科学计算与多维数组基础库", descEn: "Numerical computing & ndarray foundation" },
  { key: "einops", descZh: "张量维度重排与爱因斯坦求和工具", descEn: "Readable tensor rearrangements & einsum" },
  { key: "triton", descZh: "GPU 自定义核函数编译与加速", descEn: "Custom GPU kernel compiler" },
  { key: "scipy", descZh: "数值优化与科学统计工具库", descEn: "Scientific & numerical algorithms" },
  { key: "pytest", descZh: "单元测试与断言验证框架", descEn: "Python testing framework" },
  { key: "fastapi", descZh: "TorchCode 后端 API 服务框架", descEn: "TorchCode backend API framework" },
];
const LOCAL_TEMPLATES = [
  {
    label: "WSL2 + uv",
    name: "WSL2 · ~/assignment2-systems-main (uv)",
    command: "cd ~/assignment2-systems-main && uv run",
    note: "直接复用已有 WSL2 原生盘 GPU .venv，0.1 秒秒开",
  },
  {
    label: "WSL2 自动独立",
    name: "WSL2 自动独立环境（原生 Linux 盘）",
    command: AUTO_WSL_UV_CMD,
    note: "自动在 ~/.local/share/torchcode-venvs/<slug> 建环境，永不写 Windows F 盘",
  },
  {
    label: "WSL2 .venv",
    name: "WSL2 · 独立 .venv",
    command: "~/torch-env/.venv/bin/python",
    note: "指定 WSL2 Linux 原生目录中的独立 Python 解释器",
  },
  {
    label: "Windows .venv",
    name: "Windows · 本机 Python",
    command: "F:\\venv\\Scripts\\python.exe",
    note: "使用 Windows 本机虚拟环境解释器",
  },
];

export function EnvironmentManager() {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const parameters = useSearchParams();
  const initialTab = parameters.get("scope") === "local" ? "local" : "server";
  const [scopeTab, setScopeTab] = useState<"server" | "local">(initialTab);

  // Server runtime state
  const [state, setState] = useState<RuntimeState | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [location, setLocation] = useState<"default" | "custom">("default");
  const [prefix, setPrefix] = useState("");
  const [version, setVersion] = useState("3.12");
  const [creationKind, setCreationKind] = useState<"venv" | "conda">("venv");
  const [target, setTarget] = useState("");
  const [packages, setPackages] = useState("");
  const [packageEnvironment, setPackageEnvironment] = useState<PythonEnvironment | null>(null);
  const [activeInventory, setActiveInventory] = useState<PackageInventory | null>(null);
  const [message, setMessage] = useState("");
  const [pendingDeletion, setPendingDeletion] = useState<PythonEnvironment | null>(null);
  const [deletionError, setDeletionError] = useState("");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<RuntimeKind | "">("");
  const [page, setPage] = useState(1);
  const [pathToAdd, setPathToAdd] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);
  const [registrationError, setRegistrationError] = useState("");

  // Local PC / WSL2 project runtime state (loaded post-hydration so SSR/CSR match cleanly)
  const [localEnvs, setLocalEnvs] = useState<SavedLocalEnv[]>([]);
  const [isAddLocalOpen, setIsAddLocalOpen] = useState(false);
  const [isSyncingLocal, setIsSyncingLocal] = useState(false);
  const [localName, setLocalName] = useState("");
  const [localCmd, setLocalCmd] = useState("");
  const [localNote, setLocalNote] = useState("");
  const [localAsDefault, setLocalAsDefault] = useState(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const normalized = loadSavedLocalEnvs(readLocalPref(LOCAL_PYTHON_KEY));
      setLocalEnvs(normalized);
      persistSavedLocalEnvs(normalized);
    });
    return () => { active = false; };
  }, []);

  const concreteLocalEnvs = useMemo(
    () => localEnvs.filter((e) => e.command !== AUTO_WSL_UV_CMD),
    [localEnvs],
  );
  const isAutoFallbackDefault = useMemo(
    () => localEnvs.some((e) => e.command === AUTO_WSL_UV_CMD && e.isDefault),
    [localEnvs],
  );

  async function syncFromLocalCompanion() {
    setIsSyncingLocal(true);
    try {
      const res = await fetch("http://127.0.0.1:4190/discover-envs", { cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as { envs?: Omit<SavedLocalEnv, "id">[]; environments?: Omit<SavedLocalEnv, "id">[] };
      const rawList = payload.envs ?? payload.environments ?? [];
      const fresh = rawList.map((item, idx) => ({
        id: `pc_${idx}_${item.command.replace(/[^a-z0-9]/gi, "").slice(0, 14)}`,
        name: item.name,
        kind: detectLocalEnvKind(item.command),
        command: item.command,
        note: item.note,
        isDefault: Boolean(item.isDefault),
      }));
      const merged = normalizeSavedLocalEnvs(fresh);
      if (!merged.length) throw new Error("empty");
      updateLocalEnvs(merged);
      const def = merged.find((e) => e.isDefault) ?? merged[0];
      if (def) {
        try { window.localStorage.setItem(LOCAL_PYTHON_KEY, def.command); } catch { /* optional */ }
      }
      toast.success(zh ? `已从本机同步并整理 ${merged.length} 个环境` : `Synced & organized ${merged.length} local env(s)`);
    } catch {
      toast.error(zh ? "未检测到运行中的本机伴侣（127.0.0.1:4190），请先在项目库启动本机伴侣" : "Local Companion (127.0.0.1:4190) not reachable");
    } finally {
      setIsSyncingLocal(false);
    }
  }

  function handleSetAutoFallbackDefault() {
    const hasAuto = localEnvs.some((e) => e.command === AUTO_WSL_UV_CMD);
    const next = hasAuto
      ? localEnvs.map((e) => ({ ...e, isDefault: e.command === AUTO_WSL_UV_CMD }))
      : [
          ...localEnvs.map((e) => ({ ...e, isDefault: false })),
          {
            id: "builtin-wsl-auto",
            name: "WSL2 自动独立环境",
            kind: "wsl-auto" as const,
            command: AUTO_WSL_UV_CMD,
            note: "按项目自动在 Linux 盘隔离创建",
            isDefault: true,
          },
        ];
    updateLocalEnvs(next);
    try { window.localStorage.setItem(LOCAL_PYTHON_KEY, AUTO_WSL_UV_CMD); } catch { /* optional */ }
    toast.success(zh ? "已切换为内置兜底：WSL2 自动独立环境" : "Switched default to built-in WSL2 Auto fallback");
  }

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
  const environments = useMemo(() => state?.environments ?? [], [state?.environments]);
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
    } catch (failure) {
      if (isMounted.current && current === generation.current) setError(errorMessage(failure));
    } finally {
      if (current === generation.current) {
        isFetching.current = false;
        if (isMounted.current) setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMounted.current = true;
    queueMicrotask(() => {
      if (isMounted.current) void load();
    });
    return () => { isMounted.current = false; };
  }, [load]);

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

  const selectedEnvId = state?.selected?.id ?? "";
  const finishedJobId = state?.job?.finished_at ? state.job.id : "";
  useEffect(() => {
    if (!selectedEnvId || hasRunningJob) return;
    const controller = new AbortController();
    api<PackageInventory>(`/environments/packages?environment_id=${encodeURIComponent(selectedEnvId)}`, {
      signal: controller.signal,
    })
      .then((inv) => { if (!controller.signal.aborted) setActiveInventory(inv); })
      .catch(() => { if (!controller.signal.aborted) setActiveInventory(null); });
    return () => controller.abort();
  }, [selectedEnvId, finishedJobId, hasRunningJob]);

  const corePackages = useMemo(() => {
    const installed = activeInventory?.packages ?? [];
    if (!installed.length) return [];
    const byNorm = new Map<string, InstalledPackage>();
    for (const pkg of installed) {
      byNorm.set(pkg.name.toLowerCase().replace(/[-_.]+/g, "-"), pkg);
    }
    const picked: { name: string; version: string; desc: string }[] = [];
    for (const meta of CORE_PACKAGE_META) {
      const found = byNorm.get(meta.key);
      if (found) {
        picked.push({ name: found.name, version: found.version, desc: zh ? meta.descZh : meta.descEn });
      }
      if (picked.length >= 5) break;
    }
    if (!picked.length) {
      for (const pkg of installed.slice(0, 5)) {
        picked.push({ name: pkg.name, version: pkg.version, desc: pkg.manager.toUpperCase() });
      }
    }
    return picked;
  }, [activeInventory, zh]);

  const selectedFullEnv = useMemo(
    () => environments.find((e) => e.id === selectedEnvId) ?? null,
    [environments, selectedEnvId],
  );

  async function perform(path: string, body: object | null, method = "POST") {
    setIsBusy(true);
    setError("");
    setMessage("");
    try {
      await api(path, { method, body: body ? JSON.stringify(body) : undefined });
      if (method === "PUT") setMessage(t("运行环境已切换，对下一次运行生效。"));
      if (method === "DELETE") setMessage(t("已移出列表，环境文件未改动。"));
      await load(false, true);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setIsBusy(false); }
  }

  function selectEnvironment(environment: PythonEnvironment) {
    void perform("/environments/current", { environment_id: environment.id }, "PUT");
  }

  async function createEnvironment() {
    const destination = isCustomLocation ? { prefix: prefix.trim() } : { name: name.trim() };
    await perform("/environments", { ...destination, python_version: creationVersion, kind: creationKind });
    setIsCreateOpen(false);
    setName("");
    setPrefix("");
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
    } catch (failure) {
      setRegistrationError(errorMessage(failure));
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
      await api("/environments/delete", {
        method: "POST",
        body: JSON.stringify({ environment_id: pendingDeletion.id, prefix: pendingDeletion.prefix }),
      });
      setPendingDeletion(null);
      await load(false, true);
    } catch (failure) {
      setDeletionError(errorMessage(failure));
    } finally {
      setIsBusy(false);
    }
  }

  // Local PC / WSL2 environment mutations (persisted to shared localStorage store)
  function updateLocalEnvs(next: SavedLocalEnv[]) {
    setLocalEnvs(next);
    persistSavedLocalEnvs(next);
  }

  function handleSetLocalDefault(id: string) {
    const next = localEnvs.map((item) => ({ ...item, isDefault: item.id === id }));
    updateLocalEnvs(next);
    const chosen = next.find((item) => item.id === id);
    if (chosen) {
      try { window.localStorage.setItem(LOCAL_PYTHON_KEY, chosen.command); } catch { /* optional */ }
      toast.success(zh ? `已设默认本机环境：${chosen.name}` : `Default local env: ${chosen.name}`);
    }
  }

  function handleDeleteLocalEnv(id: string) {
    if (localEnvs.length <= 1) return;
    const filtered = localEnvs.filter((item) => item.id !== id);
    if (!filtered.some((item) => item.isDefault) && filtered[0]) filtered[0].isDefault = true;
    updateLocalEnvs(filtered);
    toast.success(zh ? "已移出本机环境列表" : "Removed local environment");
  }

  function handleAddLocalEnv() {
    const cmd = localCmd.trim();
    const title = localName.trim() || (cmd === AUTO_WSL_UV_CMD ? "WSL2 自动独立环境" : cmd.slice(0, 40));
    if (!cmd) return;
    const id = `env_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newItem: SavedLocalEnv = {
      id,
      name: title,
      kind: detectLocalEnvKind(cmd),
      command: cmd,
      note: localNote.trim() || undefined,
      isDefault: localAsDefault || localEnvs.length === 0,
    };
    const next = newItem.isDefault
      ? [...localEnvs.map((item) => ({ ...item, isDefault: false })), newItem]
      : [...localEnvs, newItem];
    updateLocalEnvs(next);
    if (newItem.isDefault) {
      try { window.localStorage.setItem(LOCAL_PYTHON_KEY, newItem.command); } catch { /* optional */ }
    }
    setLocalName("");
    setLocalCmd("");
    setLocalNote("");
    setLocalAsDefault(false);
    setIsAddLocalOpen(false);
    toast.success(zh ? `已添加本机环境：${title}` : `Added local env: ${title}`);
  }

  async function copyAgentVpsPrompt(extraNeed = "") {
    const installed = (state?.vps_languages ?? [])
      .map((r) => `- ${r.name}: ${r.installed ? r.version || r.binary : "未安装"}`)
      .join("\n");
    const prompt = [
      "# TorchCode VPS 环境全权配置（请由 Agent 直接执行，不要让用户手动装包）",
      "",
      "请你直接登录/检查当前 TorchCode VPS 服务器环境，按需安装并验证所需的 CPU 语言工具链或 Python 依赖（GPU/CUDA 仅在本机 PC 通过本机伴侣运行，VPS 只需 CPU 语言与包）：",
      "",
      "当前 VPS 语言运行时检测状态：",
      installed || "- Python（默认）",
      "",
      extraNeed
        ? `本次需求：${extraNeed}`
        : "本次需求：请帮我检查并补齐 VPS 上做题所需的常用 Python 科学计算包，安装完成后验证可正常导入。",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(prompt);
      toast.success(zh ? "已复制 Agent 配环境提示词，直接发给 Agent 执行即可" : "Copied Agent env setup prompt");
    } catch {
      toast.error(zh ? "复制失败，请检查剪贴板权限" : "Copy failed");
    }
  }

  return (
    <main className="library-scroll" ref={scrollContainer}>
      <div className="library-content environment-content env-v2-shell">
        <div className="page-heading env-v2-heading">
          <div>
            <h1>{t("运行环境")}</h1>
            <p className="muted">
              {zh
                ? "统一管理后端判题服务器环境与本机 Windows / WSL2 项目运行环境。"
                : "Manage server-side judge Python runtimes and local Windows / WSL2 GPU environments in one place."}
            </p>
          </div>
          <div className="environment-list-actions">
            <Link className="button" href={environmentReturnPath(parameters.get("returnTo"))}>
              <ArrowLeft size={15} />
              {parameters.get("returnTo") ? t("返回题目") : t("返回题库")}
            </Link>
            {scopeTab === "server" ? (
              <>
                <button type="button" className="button" disabled={isDisabled} onClick={openRegistration}>
                  <Plus size={15} />
                  {t("添加已有环境")}
                </button>
                <button type="button" className="button" disabled={isMaintenanceDisabled} onClick={() => void copyAgentVpsPrompt()}>
                  <Copy size={15} />
                  {zh ? "复制 Agent 配环境提示词" : "Copy Agent Env Prompt"}
                </button>
                <button type="button" className="button button-primary" disabled={isMaintenanceDisabled} onClick={() => setIsCreateOpen(true)}>
                  <FolderPlus size={15} />
                  {t("新建环境")}
                </button>
              </>
            ) : (
              <Link className="button" href="/projects">
                <FolderKanban size={15} />
                {zh ? "前往项目库" : "Open Projects"}
              </Link>
            )}
          </div>
        </div>

        <div className="env-v2-scope-bar">
          <CapsuleTabs
            layoutId="env-scope-tabs"
            ariaLabel={zh ? "运行环境归属切换" : "Environment Scope"}
            value={scopeTab}
            onChange={(val) => setScopeTab(val as "server" | "local")}
            options={[
              { value: "server", label: zh ? "服务器判题环境" : "Server Judge Runtimes", count: environments.length },
              { value: "local", label: zh ? "本机项目环境 (Windows / WSL2)" : "Local Project Envs (WSL2 / Win)", count: concreteLocalEnvs.length },
            ]}
          />
          <span className="env-v2-scope-hint">
            {scopeTab === "server" ? (
              <>
                <Server size={13} aria-hidden="true" />
                {zh
                  ? `当前判题：${state?.selected?.name ? t(state.selected.name) : "读取中…"} · 自动记住选择`
                  : `Active judge: ${state?.selected?.name ? t(state.selected.name) : "Loading…"}`}
              </>
            ) : (
              <>
                <Laptop size={13} aria-hidden="true" />
                {zh
                  ? "与「项目库」实时共用 · 导出项目后在你的电脑 WSL2 GPU 运行"
                  : "Shared live with Projects · runs exported .zip labs on your local GPU"}
              </>
            )}
          </span>
        </div>

        {scopeTab === "server" && <ErrorNotice message={error || state?.error || ""} onRetry={() => void load(true)} />}
        {message && <div className="success-notice" role="status"><Check size={16} />{t(message)}</div>}

        {scopeTab === "server" ? (
          isLoading && !state ? (
            <div className="env-v2-stack">
              <section className="env-v2-card" style={{ minHeight: "calc(100dvh - 220px)" }}>
                <LoadingState />
              </section>
            </div>
          ) : (
          <div className="env-v2-stack">
            {(state?.vps_languages?.length ?? 0) > 0 && (
              <section className="env-v2-card" aria-label={zh ? "VPS 已安装语言运行时" : "Installed VPS Language Runtimes"}>
                <div className="env-v2-card-head">
                  <div className="env-v2-card-title">
                    <h2><Terminal size={16} aria-hidden="true" />{zh ? "VPS 已安装语言运行时（CPU 做题沙箱）" : "Installed VPS Language Runtimes (CPU Sandbox)"}</h2>
                  </div>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {zh ? "GPU 训练环境仅在本机 PC 运行；VPS 负责 Python 做题执行" : "GPU stays on your PC; VPS runs Python problem execution"}
                  </span>
                </div>
                <div className="companion-meta-pills" style={{ padding: "12px 18px 16px" }}>
                  {(state?.vps_languages ?? []).map((lang) => (
                    <span
                      key={lang.id}
                      className={`companion-pill ${lang.installed ? "is-accent" : ""}`}
                      title={lang.installed ? lang.version : (zh ? "尚未在 VPS 安装" : "Not installed on VPS")}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      <span>{lang.name}</span>
                      <span style={{ opacity: 0.78 }}>
                        {lang.installed ? `✓ ${lang.binary}` : (zh ? "未安装" : "Missing")}
                      </span>
                      {!lang.installed && (
                        <button
                          type="button"
                          className="text-button"
                          style={{ fontSize: 11, padding: "0 4px" }}
                          onClick={() => void copyAgentVpsPrompt(`请在 VPS 安装 ${lang.name} 编译器/运行时并验证版本。`)}
                        >
                          {zh ? "让 Agent 装" : "Ask Agent"}
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </section>
            )}
            {/* Master Full-Width Server Environment Table */}
            <section className="env-v2-card" aria-label={t("已有环境")}>
              <div className="env-v2-card-head">
                <div className="env-v2-card-title">
                  <h2 ref={listHeading} tabIndex={-1}>{zh ? "环境列表" : "Environments"}</h2>
                  <span className="env-v2-count">{matching.length}</span>
                  {state?.discovery_error && (
                    <span className="env-v2-subtle-pill" title={t(state.discovery_error)}>
                      {zh ? "无 Conda · 可用独立 venv" : "No Conda · venv available"}
                    </span>
                  )}
                </div>
                <div className="env-v2-table-controls">
                  <label className="search-field env-v2-search">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label={t("搜索环境")}
                      placeholder={t("搜索环境名称或路径")}
                      value={query}
                      onChange={(event) => { setQuery(event.target.value); setPage(1); }}
                    />
                  </label>
                  <Select value={kindFilter || "__all__"} onValueChange={(v) => { setKindFilter(v === "__all__" ? "" : v as RuntimeKind); setPage(1); }}>
                    <SelectTrigger className="filter-select" aria-label={t("环境类型")}><SelectValue /></SelectTrigger>
                    <SelectContent align="end">
                      <SelectItem value="__all__">{t("全部类型")}</SelectItem>
                      {Object.entries(KIND_LABELS).map(([kind, label]) => (
                        <SelectItem key={kind} value={kind}>{t(label)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <button
                    type="button"
                    className="button button-small"
                    disabled={isDisabled}
                    onClick={() => { setIsLoading(true); void load(true, true); }}
                  >
                    <RefreshCw size={14} />
                    {t("刷新")}
                  </button>
                </div>
              </div>

              {isLoading && !state ? (
                <LoadingState />
              ) : !matching.length ? (
                <div className="empty-state">{t("没有匹配的环境")}</div>
              ) : (
                <div className="table-scroll">
                  <table className="problem-table env-v2-table" role="table">
                    <thead>
                      <tr>
                        <th>{zh ? "环境名称与路径" : "Environment & Path"}</th>
                        <th>{zh ? "类型" : "Kind"}</th>
                        <th>{zh ? "Python 版本" : "Python"}</th>
                        <th>{zh ? "核心包" : "Core Packages"}</th>
                        <th>{zh ? "状态" : "Status"}</th>
                        <th className="env-v2-actions-col">{zh ? "操作" : "Actions"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleEnvironments.map((environment) => {
                        const isSelected = state?.selected.id === environment.id;
                        const kind = runtimeKind(environment);
  return (
                          <tr key={environment.id} className={isSelected ? "is-selected-row" : ""}>
                            <td className="env-v2-name-cell">
                              <strong>{t(environment.name)}</strong>
                              <code>{environment.has_python ? environment.python : environment.prefix}</code>
                            </td>
                            <td><span className="env-v2-kind-pill">{t(KIND_LABELS[kind])}</span></td>
                            <td className="env-v2-mono-cell">{environment.version || "—"}</td>
                            <td>
                              <div className="env-v2-pkg-chips">
                                {environment.has_torch && <span className="env-v2-pkg-ok">torch ✓</span>}
                                {environment.has_numpy && <span className="env-v2-pkg-ok">numpy ✓</span>}
                                {!environment.has_torch && !environment.has_numpy && <span className="muted">—</span>}
                              </div>
                            </td>
                            <td>
                              {isSelected ? (
                                <span className="env-v2-status-pill is-active">
                                  <i aria-hidden="true" />
                                  {t("当前使用")}
                                </span>
                              ) : !environment.has_python ? (
                                <span className="env-v2-status-pill is-warn">{t("Python 不可用")}</span>
                              ) : (
                                <span className="env-v2-status-pill">{zh ? "就绪" : "Ready"}</span>
                              )}
                            </td>
                            <td className="env-v2-actions-col">
                              <div className="env-v2-row-actions">
                                {!isSelected && environment.has_python && (
                                  <button
                                    type="button"
                                    className="button button-small"
                                    aria-label={t("使用环境 {0}", environment.name)}
                                    disabled={isDisabled}
                                    onClick={() => selectEnvironment(environment)}
                                  >
                                    {t("使用此环境")}
                                  </button>
                                )}
                                {(environment.has_python || kind === "conda") && (
                                  <button
                                    type="button"
                                    className="button button-small"
                                    aria-label={t("查看 {0} 的已安装包", t(environment.name))}
                                    onClick={() => setPackageEnvironment(environment)}
                                  >
                                    <Package size={13} />
                                    {t("已安装的包")}
                                  </button>
                                )}
                                {!environment.has_python && environment.can_install && kind === "conda" && (
                                  <button
                                    type="button"
                                    className="button button-small button-primary"
                                    disabled={isMaintenanceDisabled || !state?.conda_available}
                                    onClick={() => void perform("/environments/python", { environment_id: environment.id, python_version: version })}
                                  >
                                    <Download size={13} />
                                    {t("安装 Python")}
                                  </button>
                                )}
                                {environment.can_delete && !isSelected && (
                                  <button
                                    type="button"
                                    className="icon-button danger"
                                    disabled={isMaintenanceDisabled}
                                    aria-label={t("删除环境 {0}", environment.name)}
                                    onClick={() => askToDelete(environment)}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                                {environment.registered && !isSelected && (
                                  <button
                                    type="button"
                                    className="icon-button"
                                    disabled={isDisabled}
                                    aria-label={t("移出环境 {0}", environment.name)}
                                    title={t("只移出列表，保留环境文件。")}
                                    onClick={() => void perform(`/environments/registered/${encodeURIComponent(environment.id)}`, null, "DELETE")}
                                  >
                                    <X size={14} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {matching.length > ENVIRONMENTS_PER_PAGE && (
                <ListPagination
                  label={t("环境分页")}
                  summary={t("第 {0}–{1} 项，共 {2} 个环境", firstIndex + 1, firstIndex + visibleEnvironments.length, matching.length)}
                  page={currentPage}
                  pageCount={pageCount}
                  onChange={turnPage}
                />
              )}
            </section>

            {/* Detail 2-Column Row: Core Installed Packages + Quick Install & Console Log */}
            <div className="env-v2-detail-grid">
              <section className="env-v2-card" aria-label={zh ? "当前环境核心包" : "Active Environment Core Packages"}>
                <div className="env-v2-card-head">
                  <div className="env-v2-card-title">
                    <h2><Package size={16} aria-hidden="true" />{zh ? "当前环境已装核心包" : "Core Packages"}</h2>
                    {state?.selected?.name && <span className="env-v2-subtle-pill">{t(state.selected.name)}</span>}
                  </div>
                  {selectedFullEnv && (
                    <button type="button" className="text-button" onClick={() => setPackageEnvironment(selectedFullEnv)}>
                      {zh ? `全部 ${activeInventory?.packages.length ?? ""} 个包 →` : "All packages →"}
                    </button>
                  )}
                </div>

                {corePackages.length > 0 ? (
                  <div className="env-v2-pkg-list">
                    {corePackages.map((pkg) => (
                      <div key={pkg.name} className="env-v2-pkg-row">
                        <div className="env-v2-pkg-meta">
                          <span className="env-v2-pkg-dot" aria-hidden="true" />
                          <div>
                            <strong>{pkg.name}</strong>
                            <small>{pkg.desc}</small>
                          </div>
                        </div>
                        <div className="env-v2-pkg-right">
                          <code>{pkg.version}</code>
                          <span className="env-v2-pkg-ok">{zh ? "已安装" : "Installed"}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted env-v2-empty-hint">
                    {state ? (zh ? "正在读取当前环境包版本…" : "Loading installed packages…") : t("正在读取…")}
                  </p>
                )}
              </section>

              <section className="env-v2-card" aria-label={zh ? "快速安装依赖与操作日志" : "Quick Install & Runtime Logs"}>
                <div className="env-v2-card-head">
                  <div className="env-v2-card-title">
                    <h2><Terminal size={16} aria-hidden="true" />{zh ? "快速安装依赖 / 环境操作日志" : "Quick Install & Logs"}</h2>
                  </div>
                  {packageTargets.length > 0 ? (
                    <Select value={packageTarget?.id || ""} onValueChange={setTarget} disabled={isMaintenanceDisabled}>
                      <SelectTrigger className="env-v2-target-select" aria-label={t("安装到环境")}><SelectValue /></SelectTrigger>
                      <SelectContent align="end">
                        {packageTargets.map((item) => (
                          <SelectItem key={item.id} value={item.id}>{t(item.name)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="env-v2-subtle-pill">
                      {zh ? "请先新建独立 venv 后安装依赖" : "Create a venv to install packages"}
                    </span>
                  )}
                </div>

                <form
                  className="env-v2-install-bar"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (packageTarget && packages.trim()) {
                      void perform("/environments/packages", {
                        environment_id: packageTarget.id,
                        packages: packages.trim().split(/\s+/).filter(Boolean),
                      });
                    }
                  }}
                >
                  <input
                    className="field"
                    value={packages}
                    disabled={isMaintenanceDisabled || !packageTarget}
                    onChange={(event) => setPackages(event.target.value)}
                    placeholder={packageTarget ? (zh ? "输入包名（空格分隔），例如 einops scipy" : "e.g. einops scipy") : (zh ? "先点右上角「+ 新建环境」创建独立 venv…" : "Create a standalone venv first…")}
                    maxLength={6000}
                  />
                  <button
                    type="submit"
                    className="button"
                    disabled={isMaintenanceDisabled || !packageTarget || !packages.trim()}
                  >
                    <Download size={14} />
                    {t("安装")}
                  </button>
                </form>

                <div className="env-v2-console" role="status" aria-live="polite">
                  {state?.job && jobStatus ? (
                    <>
                      <div className="env-v2-console-head">
                        <strong>{t(state.job.title)}</strong>
                        <span className={jobStatus === "succeeded" ? "text-success" : jobStatus === "failed" ? "text-error" : "runtime-missing"}>
                          {t(JOB_LABELS[state.job.kind ?? "install"][jobStatus])}
                        </span>
                      </div>
                      <pre tabIndex={0}>{state.job.log || state.job.message || t("正在准备…")}</pre>
                    </>
                  ) : (
                    <div className="env-v2-console-idle">
                      <p>
                        <span className="text-success">✓</span>{" "}
                        {zh
                          ? `当前判题解释器：${state?.selected?.python || "—"}`
                          : `Active judge python: ${state?.selected?.python || "—"}`}
                      </p>
                      <p>
                        <span className="text-success">✓</span>{" "}
                        {zh
                          ? `已检测到 ${environments.length} 个服务器环境，${activeInventory ? `当前环境已装 ${activeInventory.packages.length} 个包` : "就绪"}`
                          : `Detected ${environments.length} server runtime(s)`}
                      </p>
                      <p className="muted">
                        · {zh ? "等待依赖安装、环境创建或切换指令…" : "Waiting for install or runtime switch…"}
                      </p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
          )
        ) : (
          /* Tab 2: Local PC / WSL2 Project Environments (Clean, deduplicated, aligned) */
          <div className="env-v2-stack">
            <section className="env-v2-card" aria-label={zh ? "本机项目运行环境" : "Local Project Runtimes"}>
              <div className="env-v2-card-head">
                <div className="env-v2-card-title">
                  <h2><Cpu size={16} aria-hidden="true" />{zh ? "本机已配置环境" : "Your Local Environments"}</h2>
                  <span className="env-v2-count">{concreteLocalEnvs.length}</span>
                </div>
                <div className="env-v2-table-controls">
                  <button
                    type="button"
                    className="button button-small"
                    disabled={isSyncingLocal}
                    onClick={() => void syncFromLocalCompanion()}
                  >
                    <RefreshCw size={13} className={isSyncingLocal ? "spin" : ""} />
                    {zh ? "从本机同步" : "Sync from PC"}
                  </button>
                  <button
                    type="button"
                    className="button button-small button-primary"
                    onClick={() => setIsAddLocalOpen(true)}
                  >
                    <Plus size={14} />
                    {zh ? "添加环境" : "Add env"}
                  </button>
                </div>
              </div>

              {concreteLocalEnvs.length === 0 ? (
                <div className="empty-state">
                  {zh ? "尚未添加具体的本机环境，可点右上角「从本机同步」自动发现或手动添加。" : "No concrete local environments yet."}
                </div>
              ) : (
                <div className="table-scroll">
                  <table className="problem-table env-v2-table" role="table">
                    <thead>
                      <tr>
                        <th>{zh ? "环境" : "Environment"}</th>
                        <th>{zh ? "类型" : "Type"}</th>
                        <th>{zh ? "状态" : "Status"}</th>
                        <th className="env-v2-actions-col">{zh ? "操作" : "Actions"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {concreteLocalEnvs.map((env) => (
                        <tr key={env.id} className={env.isDefault ? "is-selected-row" : ""}>
                          <td className="env-v2-name-cell">
                            <div className="env-v2-name-line">
                              <strong>{env.name}</strong>
                              {env.note && <span className="env-v2-inline-note">{env.note}</span>}
                            </div>
                            <div className="env-v2-path-line">
                              <code title={env.command}>{compactEnvPath(env.command)}</code>
                              <button
                                type="button"
                                className="icon-button env-v2-copy-cmd"
                                aria-label={zh ? `复制 ${env.name} 命令` : `Copy command for ${env.name}`}
                                title={env.command}
                                onClick={() => {
                                  void navigator.clipboard.writeText(env.command);
                                  toast.success(zh ? "已复制运行命令" : "Copied run command");
                                }}
                              >
                                <Copy size={12} />
                              </button>
                            </div>
                          </td>
                          <td>
                            <span className="env-v2-kind-pill">
                              {envKindLabel(env.kind, locale)}
                            </span>
                          </td>
                          <td>
                            {env.isDefault ? (
                              <span className="env-v2-status-pill is-active">
                                <i aria-hidden="true" />
                                {zh ? "默认" : "Default"}
                              </span>
                            ) : (
                              <span className="env-v2-status-pill">{zh ? "备用" : "Available"}</span>
                            )}
                          </td>
                          <td className="env-v2-actions-col">
                            <div className="env-v2-row-actions">
                              {env.isDefault ? (
                                <span className="env-v2-default-slot">
                                  <Check size={13} aria-hidden="true" />
                                  {zh ? "当前默认" : "Default"}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  className="button button-small env-v2-default-btn"
                                  onClick={() => handleSetLocalDefault(env.id)}
                                >
                                  <Star size={13} />
                                  {zh ? "设为默认" : "Set default"}
                                </button>
                              )}
                              <button
                                type="button"
                                className="icon-button danger"
                                disabled={concreteLocalEnvs.length <= 1 && !isAutoFallbackDefault}
                                aria-label={zh ? `删除 ${env.name}` : `Delete ${env.name}`}
                                onClick={() => handleDeleteLocalEnv(env.id)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Clearly separated Built-in Automatic Fallback Strip (not mixed into real envs!) */}
              <div className={`env-v2-fallback-bar${isAutoFallbackDefault ? " is-active" : ""}`}>
                <div className="env-v2-fallback-copy">
                  <span className="env-v2-kind-pill is-mint">{zh ? "内置兜底策略" : "Built-in Fallback"}</span>
                  <strong>{zh ? "WSL2 自动独立环境" : "WSL2 Auto Isolated Env"}</strong>
                  <small>
                    {zh
                      ? "系统内置（非你手动创建）：若不选用上方已有环境，导出项目运行时会自动在 WSL2 Linux 盘按项目名隔离创建 .venv。"
                      : "Built-in option (not a pre-existing env): automatically creates a per-project .venv on WSL2 ext4 when no concrete env is selected."}
                  </small>
                </div>
                <div className="env-v2-row-actions">
                  {isAutoFallbackDefault ? (
                    <span className="env-v2-default-slot">
                      <Check size={13} aria-hidden="true" />
                      {zh ? "当前默认" : "Default"}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="button button-small env-v2-default-btn"
                      onClick={handleSetAutoFallbackDefault}
                    >
                      <Star size={13} />
                      {zh ? "设为默认" : "Set default"}
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {scopeTab === "server" && (
          <p className="muted environment-footer-note">
            {t("环境选择适用于所有题目。代码运行期间暂停环境和包的修改。后端与 base 的包仅供查看。")}
          </p>
        )}

        {isAddLocalOpen && (
          <Modal
            title={zh ? "添加本机 WSL2 / Windows 环境" : "Add Local WSL2 / Windows Env"}
            onClose={() => setIsAddLocalOpen(false)}
          >
            <div className="form-stack">
              <div className="env-v2-template-pills">
                {LOCAL_TEMPLATES.filter((tpl) => tpl.command !== AUTO_WSL_UV_CMD).map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    className="env-v2-tpl-btn"
                    onClick={() => {
                      setLocalName(tpl.name);
                      setLocalCmd(tpl.command);
                      setLocalNote(tpl.note);
                    }}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
              <label className="form-label">
                {zh ? "环境名称" : "Environment name"}
                <input
                  className="field"
                  value={localName}
                  onChange={(event) => setLocalName(event.target.value)}
                  placeholder={zh ? "如：WSL2 · 通用 PyTorch (RTX 3060)" : "e.g. WSL2 PyTorch (RTX 3060)"}
                  maxLength={80}
                />
              </label>
              <label className="form-label">
                {zh ? "运行命令或 Python 路径" : "Run command or Python path"}
                <input
                  className="field project-mono-input"
                  value={localCmd}
                  onChange={(event) => setLocalCmd(event.target.value)}
                  placeholder={zh ? "如：cd ~/torch-gpu && uv run 或 F:\\...\\python.exe" : "cd ~/torch-gpu && uv run"}
                  maxLength={400}
                />
              </label>
              <div className="env-v2-local-add-foot">
                <label className="env-v2-check">
                  <input type="checkbox" checked={localAsDefault} onChange={(event) => setLocalAsDefault(event.target.checked)} />
                  <span>{zh ? "设为新建项目的默认环境" : "Set as default for new projects"}</span>
                </label>
                <div className="modal-actions" style={{ marginTop: 0 }}>
                  <button type="button" className="button button-small" onClick={() => setIsAddLocalOpen(false)}>
                    {t("取消")}
                  </button>
                  <button type="button" className="button button-small button-primary" disabled={!localCmd.trim()} onClick={handleAddLocalEnv}>
                    <Plus size={14} />
                    {zh ? "添加到列表" : "Add environment"}
                  </button>
                </div>
              </div>
            </div>
          </Modal>
        )}

        {/* Create New Server Environment Modal (Unified Radix Select) */}
        {isCreateOpen && (
          <Modal title={t("新建运行环境")} onClose={() => setIsCreateOpen(false)} isBusy={isBusy}>
            <p className="muted modal-intro">{t("独立 Python 环境无需 Conda；运行内置题还需安装 torch。")}</p>
            <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void createEnvironment(); }}>
              <div className="form-label">
                {t("环境类型")}
                <Select value={creationKind} disabled={isMaintenanceDisabled} onValueChange={(v) => setCreationKind(v as "venv" | "conda")}>
                  <SelectTrigger aria-label={t("环境类型")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="venv">{t("独立 Python（无需 Conda）")}</SelectItem>
                    {state?.conda_available && <SelectItem value="conda">Conda</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              <div className="form-label">
                {t("安装位置")}
                <Select value={location} disabled={isMaintenanceDisabled} onValueChange={(v) => setLocation(v as "default" | "custom")}>
                  <SelectTrigger aria-label={t("安装位置")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">{t(creationKind === "conda" ? "Conda 默认位置" : "服务器托管目录")}</SelectItem>
                    <SelectItem value="custom">{t("自定义路径")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {isCustomLocation ? (
                <>
                  <label className="form-label">
                    {t("环境目录")}
                    <input
                      className="field"
                      value={prefix}
                      maxLength={1024}
                      required
                      placeholder={state?.host_os === "linux" ? "/opt/torchcode-envs/ml-study" : "E:\\CondaEnvs\\ml-study"}
                      spellCheck={false}
                      disabled={isMaintenanceDisabled}
                      onChange={(event) => setPrefix(event.target.value)}
                    />
                  </label>
                  <p className="muted runtime-form-note">{t("填写最终目录的绝对路径。上一级目录须已存在，环境目录须尚未创建。目录名将作为环境名。")}</p>
                </>
              ) : (
                <label className="form-label">
                  {t("环境名称")}
                  <input
                    className="field"
                    value={name}
                    maxLength={40}
                    required
                    pattern="[A-Za-z][A-Za-z0-9_-]{0,39}"
                    placeholder={t("例如 torchcode-study")}
                    disabled={isMaintenanceDisabled}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
              )}
              <div className="form-label">
                {t("Python 版本")}
                <Select value={creationVersion || "3.12"} disabled={isMaintenanceDisabled || creationKind === "venv"} onValueChange={setVersion}>
                  <SelectTrigger aria-label={t("Python 版本")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(creationKind === "venv" ? [creationVersion || "3.12"] : PYTHON_VERSIONS).map((item) => (
                      <SelectItem key={item} value={item}>{item}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <p className="muted runtime-form-note">{t("管理的是服务器上的环境，不会读取或修改访问者电脑中的 Python。")}</p>
              <div className="modal-actions">
                <button type="button" className="button" disabled={isBusy} onClick={() => setIsCreateOpen(false)}>{t("取消")}</button>
                <button type="submit" className="button button-primary" disabled={isMaintenanceDisabled || !creationVersion || !(isCustomLocation ? prefix.trim() : name.trim())}>
                  <FolderPlus size={15} />
                  {t("创建并安装")}
                </button>
              </div>
            </form>
          </Modal>
        )}

        {isRegistering && (
          <Modal title={t("添加已有环境")} onClose={() => setIsRegistering(false)} isBusy={isBusy}>
            <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void registerEnvironment(); }}>
              <label className="form-label">
                {t("项目或环境路径")}
                <input
                  className="field"
                  value={pathToAdd}
                  autoFocus
                  required
                  maxLength={1024}
                  spellCheck={false}
                  onChange={(event) => setPathToAdd(event.target.value)}
                  disabled={isBusy}
                  aria-describedby="registered-env-help"
                />
              </label>
              <p id="registered-env-help" className="muted">{t("可粘贴含 .venv 的项目目录、环境目录、Python 路径或激活脚本路径。")}</p>
              <p className="muted runtime-form-note">{t("提示：此列表管理的是运行后端所在机器（当前服务器）的 Python。若想管理自己电脑的 WSL2 GPU 环境，请切换到上方「本机项目环境 (Windows / WSL2)」标签页。")}</p>
              <ErrorNotice message={registrationError} />
              <div className="modal-actions">
                <button type="button" className="button" disabled={isBusy} onClick={() => setIsRegistering(false)}>{t("取消")}</button>
                <button type="submit" className="button button-primary" disabled={isBusy || !pathToAdd.trim()}>
                  <Plus size={15} />
                  {t("添加")}
                </button>
              </div>
            </form>
          </Modal>
        )}

        {pendingDeletion && (
          <Modal title={t("删除环境？")} onClose={() => setPendingDeletion(null)} isBusy={isBusy}>
            <p>{t("这会删除“{0}”以及其中的 Python 和已安装的包，无法撤销。", pendingDeletion.name)}</p>
            <code className="environment-delete-path">{pendingDeletion.prefix}</code>
            <ErrorNotice message={deletionError} />
            <div className="modal-actions">
              <button type="button" className="button" autoFocus disabled={isBusy} onClick={() => setPendingDeletion(null)}>{t("取消")}</button>
              <button type="button" className="button button-danger" disabled={isMaintenanceDisabled} onClick={() => void deleteEnvironment()}>
                {t(isBusy ? "删除中…" : "确认删除")}
              </button>
            </div>
          </Modal>
        )}

        {packageEnvironment && (
          <EnvironmentPackages
            environment={packageEnvironment}
            disabled={isMaintenanceDisabled}
            isChangingEnvironment={isBusy || hasRunningJob}
            job={state?.job ?? null}
            onJobStart={() => load(false, true)}
            onClose={() => setPackageEnvironment(null)}
          />
        )}
      </div>
    </main>
  );
}
