"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Cpu, Download, Maximize2, Minimize2, Play, RefreshCw, Square, Terminal, Zap } from "lucide-react";
import { toast } from "sonner";
import { API_BASE, apiResponse } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { humanizeSlug, localizedText } from "@/lib/localized-content";
import { cleanEnvLabelText } from "@/lib/local-envs";
import type { SavedProject } from "@/lib/project-helpers";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives";
import { Modal } from "./ui";

const DEFAULT_COMPANION_URL = "http://127.0.0.1:4190";
const START_COMMAND = "python scripts/torchcode_local.py";

type CompanionHealth = {
  ok: boolean;
  service?: string;
  version?: string;
  platform?: string;
  wsl_available?: boolean;
  uv_available?: boolean;
  gpu_name?: string | null;
  toolchains?: string[];
  workspace_root?: string;
};

type CompanionEnv = {
  name: string;
  kind?: string;
  command: string;
  note?: string;
  isDefault?: boolean;
};

type CompanionJob = {
  id: string;
  slug: string;
  mode: string;
  status: "running" | "done" | "failed" | "stopped";
  command: string;
  returncode: number | null;
  log: string;
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isNoisyRawShellPaste(raw: string): boolean {
  const s = (raw || "").trim();
  if (!s) return false;
  return /\bPS\s+[A-Za-z]:\\|Set-ExecutionPolicy|Activate\.ps1|\(\s*&/i.test(s) || s.length > 96;
}

function formatEnvLabel(raw: string, discovered: CompanionEnv[]): string {
  const cleaned = (raw || "").trim();
  if (!cleaned) return "";
  const hit = discovered.find((e) => e.command === cleaned);
  if (hit) return cleanEnvLabelText(hit.name);
  const venvMatch = cleaned.match(/([^\\/]+)[\\/]\.venv/i);
  if (venvMatch) {
    return `${venvMatch[1]} (.venv)`;
  }
  if (cleaned.length > 44) {
    return `${cleaned.slice(0, 20)}…${cleaned.slice(-18)}`;
  }
  return cleaned;
}

export function LocalCompanionModal({
  projects,
  initialSlug = "",
  defaultLocalPython = "",
  onClose,
}: {
  projects: SavedProject[];
  initialSlug?: string;
  defaultLocalPython?: string;
  onClose: () => void;
}) {
  const { t, locale } = useLanguage();
  const [health, setHealth] = useState<CompanionHealth | null>(null);
  const [checking, setChecking] = useState(false);
  const [offlineNote, setOfflineNote] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedLog, setCopiedLog] = useState(false);
  const isProjectLocked = Boolean(initialSlug);
  const lockedProject = isProjectLocked
    ? projects.find((p) => p.slug === initialSlug) ?? null
    : null;
  const [selectedSlug, setSelectedSlug] = useState(() => initialSlug || projects[0]?.slug || "");
  const [discoveredEnvs, setDiscoveredEnvs] = useState<CompanionEnv[]>([]);
  const [showRawEnvPath, setShowRawEnvPath] = useState(false);
  const initialProjectRawEnv = (() => {
    const target = (initialSlug ? projects.find((p) => p.slug === initialSlug) : projects[0]) ?? null;
    return (target?.local_python || defaultLocalPython || "").trim();
  })();
  const [selectedEnvCmd, setSelectedEnvCmd] = useState(() =>
    isNoisyRawShellPaste(initialProjectRawEnv) ? "" : initialProjectRawEnv,
  );
  const [activeJob, setActiveJob] = useState<CompanionJob | null>(null);
  const [runningMode, setRunningMode] = useState("");
  const [stopping, setStopping] = useState(false);
  const [isTerminalExpanded, setIsTerminalExpanded] = useState(false);
  const pollRef = useRef<number | null>(null);
  const logRef = useRef<HTMLPreElement | null>(null);

  async function probeHealth() {
    setChecking(true);
    setOfflineNote("");
    try {
      const res = await fetch(`${DEFAULT_COMPANION_URL}/health`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as CompanionHealth;
      setHealth(data);
    } catch {
      setHealth(null);
      setOfflineNote(t("未检测到本机伴侣服务（127.0.0.1:4190），请先在本地终端启动。"));
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void probeHealth();
    });
    return () => {
      active = false;
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-detect once the user clicks/runs the 1-click connect script
  useEffect(() => {
    if (health?.ok) return;
    const autoCheck = window.setInterval(() => {
      void fetch(`${DEFAULT_COMPANION_URL}/health`, { cache: "no-store" })
        .then((res) => (res.ok ? (res.json() as Promise<CompanionHealth>) : null))
        .then((data) => {
          if (data?.ok) {
            setHealth(data);
            setOfflineNote("");
            toast.success(t("已自动连接到本机伴侣"));
          }
        })
        .catch(() => undefined);
    }, 2500);
    return () => window.clearInterval(autoCheck);
  }, [health?.ok, t]);

  function buildOneClickCommand(osKind: "ps1" | "sh") {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const url = `${origin}${API_BASE}/local-companion/installer?os=${osKind}`;
    return osKind === "ps1"
      ? `irm "${url}" | iex`
      : `curl -fsSL "${url}" | bash`;
  }

  async function copyOneClickInstall(osKind: "ps1" | "sh") {
    try {
      await navigator.clipboard.writeText(buildOneClickCommand(osKind));
      setCopiedCmd(true);
      toast.success(
        osKind === "ps1"
          ? t("已复制 Windows 一键安装连接命令（粘贴到 PowerShell 回车即可自动连接）")
          : t("已复制 macOS / Linux 一键安装连接命令"),
      );
      window.setTimeout(() => setCopiedCmd(false), 2200);
    } catch {
      toast.error(t("复制失败，请手动复制。"));
    }
  }

  useEffect(() => {
    const el = logRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeJob?.log]);

  async function copyStartCmd() {
    try {
      await navigator.clipboard.writeText(START_COMMAND);
      setCopiedCmd(true);
      toast.success(t("已复制启动命令"));
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      toast.error(t("复制失败，请手动复制。"));
    }
  }

  async function copyTerminalLog() {
    if (!activeJob?.log) return;
    try {
      await navigator.clipboard.writeText(activeJob.log);
      setCopiedLog(true);
      toast.success(t("已复制终端日志"));
      window.setTimeout(() => setCopiedLog(false), 1800);
    } catch {
      toast.error(t("复制失败，请手动复制。"));
    }
  }

  // Discover healthy WSL2 GPU / Python environments as soon as companion connects
  useEffect(() => {
    if (!health?.ok) return;
    let active = true;
    void fetch(`${DEFAULT_COMPANION_URL}/discover-envs`, { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ envs?: CompanionEnv[] }>) : null))
      .then((data) => {
        if (!active || !data?.envs?.length) return;
        setDiscoveredEnvs(data.envs);
        setSelectedEnvCmd((prev) => {
          if (prev.trim()) return prev;
          const preferred =
            data.envs?.find((e) => e.isDefault) ??
            data.envs?.find((e) => e.kind === "wsl-uv") ??
            data.envs?.[0];
          return preferred?.command || "";
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [health?.ok]);

  async function handleSelectEnv(nextCmd: string) {
    const resolved = nextCmd === "__auto__" ? "" : nextCmd;
    setSelectedEnvCmd(resolved);
    const proj = projects.find((p) => p.slug === selectedSlug) ?? projects[0];
    if (!proj) return;
    try {
      await apiResponse(`/projects/${proj.id}/settings`, {
        method: "PATCH",
        body: JSON.stringify({ local_python: resolved }),
      });
    } catch {
      // Non-fatal: still uses selectedEnvCmd for this run
    }
  }

  async function runDirect(mode: "smoke" | "test" | "full") {
    const proj = projects.find((p) => p.slug === selectedSlug) ?? projects[0];
    if (!proj) return;
    const effectivePython = selectedEnvCmd.trim() || proj.local_python || defaultLocalPython || "";
    setRunningMode(mode);
    try {
      const zipRes = await apiResponse(`/projects/${proj.id}/export`, {
        method: "POST",
        body: JSON.stringify({
          code_source: proj.code_source,
          env_mode: proj.env_mode,
          local_python: effectivePython,
          data_path: proj.data_dir || "",
        }),
      });
      const zipBuf = new Uint8Array(await zipRes.arrayBuffer());
      const zipBase64 = bytesToBase64(zipBuf);

      const res = await fetch(`${DEFAULT_COMPANION_URL}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: proj.slug,
          mode,
          local_python: effectivePython,
          zip_base64: zipBase64,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(err.detail || `HTTP ${res.status}`);
      }
      const job = (await res.json()) as CompanionJob;
      setActiveJob(job);
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(async () => {
        try {
          const jr = await fetch(`${DEFAULT_COMPANION_URL}/jobs/${job.id}`, { cache: "no-store" });
          if (!jr.ok) return;
          const next = (await jr.json()) as CompanionJob;
          setActiveJob(next);
          if (next.status !== "running" && pollRef.current !== null) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
        } catch {
          // ignore transient poll errors
        }
      }, 700);
    } catch (failure) {
      toast.error(
        failure instanceof Error && failure.message
          ? failure.message
          : t("直连运行失败，请确认本机伴侣已启动并更新至最新版。"),
      );
    } finally {
      setRunningMode("");
    }
  }

  async function stopActiveJob() {
    if (!activeJob || activeJob.status !== "running" || stopping) return;
    setStopping(true);
    try {
      const res = await fetch(`${DEFAULT_COMPANION_URL}/jobs/${encodeURIComponent(activeJob.id)}/stop`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const updated = (await res.json()) as CompanionJob;
      setActiveJob(updated);
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      toast.success(t("已停止当前运行进程"));
    } catch {
      toast.error(t("停止进程失败，请确认本机伴侣已更新至最新版"));
    } finally {
      setStopping(false);
    }
  }

  return (
    <Modal
      title={t("本机伴侣直连（torchcode-local）")}
      onClose={onClose}
      wide
      className={isTerminalExpanded ? "companion-modal is-expanded" : "companion-modal"}
    >
      <div className="companion-modal-body">
        <p className="companion-subtitle">
          {t("通用多语言本机运行桥接：自动解包项目并识别 run.sh / Python / Rust (Cargo) / Node.js / Makefile / WSL2 GPU，实时无缓冲回传终端输出。")}
        </p>

        <div className={`companion-status-card ${health?.ok ? "is-online" : ""}`}>
          <div className="companion-status-head">
            <span className="companion-status-label">
              <Cpu size={14} />
              {health?.ok
                ? t("已连接本机伴侣{0}", health.version ? ` v${health.version}` : "")
                : t("本机伴侣未运行")}
            </span>
            <div className="companion-status-head-actions">
              <a
                className="button button-small"
                href={`${API_BASE}/local-companion/installer?os=bat`}
                download="connect-torchcode-local.bat"
                title={t("下载 Windows 一键连接脚本")}
              >
                <Download size={12} />
                {t("一键连接脚本")}
              </a>
              <button type="button" className="button button-small" onClick={() => void probeHealth()} disabled={checking}>
                <RefreshCw size={12} className={checking ? "spin" : ""} />
                {t("重新检测")}
              </button>
            </div>
          </div>
          {health?.ok ? null : (
            <>
              {offlineNote && <p className="muted companion-offline-note">{offlineNote}</p>}
              <div className="companion-oneclick-actions">
                <a
                  className="button button-small button-primary"
                  href={`${API_BASE}/local-companion/installer?os=bat`}
                  download="connect-torchcode-local.bat"
                >
                  <Download size={13} />
                  {t("一键下载并连接 (.bat)")}
                </a>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => void copyOneClickInstall("ps1")}
                >
                  <Zap size={13} />
                  {t("复制 PowerShell 一键连接")}
                </button>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => void copyOneClickInstall("sh")}
                >
                  <Terminal size={13} />
                  {t("macOS / Linux 一键命令")}
                </button>
              </div>
              <div className="companion-cmd-row">
                <code>{START_COMMAND}</code>
                <button type="button" className="button button-small" onClick={() => void copyStartCmd()}>
                  {copiedCmd ? <Check size={13} /> : <Copy size={13} />}
                  {t(copiedCmd ? "已复制" : "复制本地命令")}
                </button>
              </div>
            </>
          )}
        </div>

        {health?.ok && projects.length > 0 && (
          <div className="companion-run-box">
            <div className="companion-run-bar">
              {isProjectLocked ? (
                <div className="companion-locked-project">
                  <strong>{lockedProject?.title || initialSlug}</strong>
                  <code>{lockedProject?.slug || initialSlug}/</code>
                </div>
              ) : (
                <div className="companion-project-picker">
                  <Select value={selectedSlug} onValueChange={setSelectedSlug}>
                    <SelectTrigger aria-label={t("选择要直跑的项目")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.slug}>
                          {localizedText(locale, t, p.title, p.title_en, humanizeSlug(p.slug) || t("未命名项目"))} ({p.slug})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="companion-run-actions">
                {(["smoke", "test", "full"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={mode === "smoke" ? "button button-small button-primary" : "button button-small"}
                    disabled={Boolean(runningMode) || activeJob?.status === "running"}
                    onClick={() => void runDirect(mode)}
                  >
                    <Play size={12} />
                    {t("本机直跑 {0}", mode)}
                  </button>
                ))}
              </div>
            </div>
            <p className="companion-chain-hint">
              {t("运行链路：自动解包项目代码 → 复用选中的 WSL2 GPU 环境 → 执行 run.sh（多个项目共用同一套 WSL2 环境，无需重复建 .venv）")}
            </p>
            <div className="companion-env-section">
              <div className="companion-env-head">
                <span className="companion-env-label">{t("运行环境")}</span>
                {(selectedEnvCmd || initialProjectRawEnv) && (
                  <button
                    type="button"
                    className="text-button companion-env-detail-btn"
                    onClick={() => setShowRawEnvPath((v) => !v)}
                  >
                    {showRawEnvPath ? t("收起路径") : t("查看路径")}
                  </button>
                )}
              </div>
              <div className="companion-env-picker">
                <Select
                  value={selectedEnvCmd || "__auto__"}
                  onValueChange={(value) => void handleSelectEnv(value)}
                >
                  <SelectTrigger className="companion-env-trigger" aria-label={t("选择本项目运行环境")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent side="bottom" sideOffset={8} collisionPadding={16} className="companion-env-dropdown">
                    <SelectItem value="__auto__">
                      {t("自动复用本机 WSL2 GPU/PyTorch 环境（推荐）")}
                    </SelectItem>
                    {selectedEnvCmd && !discoveredEnvs.some((e) => e.command === selectedEnvCmd) && (
                      <SelectItem value={selectedEnvCmd}>
                        {formatEnvLabel(selectedEnvCmd, discoveredEnvs)}
                      </SelectItem>
                    )}
                    {discoveredEnvs.map((env) => (
                      <SelectItem key={env.command} value={env.command}>
                        {cleanEnvLabelText(env.name)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {showRawEnvPath && (selectedEnvCmd || initialProjectRawEnv) && (
                <code className="companion-env-raw-code">
                  {selectedEnvCmd || initialProjectRawEnv}
                </code>
              )}
            </div>
          </div>
        )}

        {activeJob && (
          <div className="companion-log-box">
            <div className="companion-log-head">
              <span className="companion-log-cmd">
                <Terminal size={13} />
                {activeJob.command}
              </span>
              <div className="companion-log-controls">
                <span className={`companion-status-badge is-${activeJob.status}`}>
                  {activeJob.status === "running" && <RefreshCw size={11} className="spin" />}
                  {activeJob.status}
                  {activeJob.returncode !== null ? ` (${activeJob.returncode})` : ""}
                </span>
                {activeJob.status === "running" && (
                  <button
                    type="button"
                    className="button button-small button-danger"
                    disabled={stopping}
                    onClick={() => void stopActiveJob()}
                  >
                    <Square size={11} />
                    {t(stopping ? "正在停止…" : "停止运行")}
                  </button>
                )}
                <button
                  type="button"
                  className="button button-small"
                  disabled={!activeJob.log}
                  onClick={() => void copyTerminalLog()}
                >
                  {copiedLog ? <Check size={12} /> : <Copy size={12} />}
                  {t(copiedLog ? "已复制" : "复制日志")}
                </button>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => setIsTerminalExpanded((v) => !v)}
                >
                  {isTerminalExpanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                  {t(isTerminalExpanded ? "还原窗口" : "放大终端")}
                </button>
              </div>
            </div>
            <pre ref={logRef} className={`companion-log-pre ${isTerminalExpanded ? "is-expanded" : ""}`}>
              {activeJob.log || t("正在启动进程并等待输出…")}
            </pre>
          </div>
        )}
      </div>
    </Modal>
  );
}
