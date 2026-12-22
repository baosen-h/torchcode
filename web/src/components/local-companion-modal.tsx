"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Cpu, Play, RefreshCw, Terminal } from "lucide-react";
import { toast } from "sonner";
import { apiResponse } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { SavedProject } from "@/lib/project-helpers";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives";
import { Modal } from "./ui";

const DEFAULT_COMPANION_URL = "http://127.0.0.1:4190";
const START_COMMAND = "python scripts/torchcode_local.py";

type CompanionHealth = {
  ok: boolean;
  service?: string;
  platform?: string;
  wsl_available?: boolean;
  uv_available?: boolean;
  gpu_name?: string | null;
  workspace_root?: string;
};

type CompanionJob = {
  id: string;
  slug: string;
  mode: string;
  status: "running" | "done" | "failed";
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

export function LocalCompanionModal({
  projects,
  defaultLocalPython = "",
  onClose,
}: {
  projects: SavedProject[];
  defaultLocalPython?: string;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [health, setHealth] = useState<CompanionHealth | null>(null);
  const [checking, setChecking] = useState(false);
  const [offlineNote, setOfflineNote] = useState("");
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [selectedSlug, setSelectedSlug] = useState(() => projects[0]?.slug ?? "");
  const [activeJob, setActiveJob] = useState<CompanionJob | null>(null);
  const [runningMode, setRunningMode] = useState("");
  const pollRef = useRef<number | null>(null);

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
    void probeHealth();
    return () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  async function runDirect(mode: "smoke" | "test" | "full") {
    const proj = projects.find((p) => p.slug === selectedSlug) ?? projects[0];
    if (!proj) return;
    setRunningMode(mode);
    try {
      // Export the FULL runnable zip (run.py, run.sh, modules/*.py, pyproject.toml, experiment.py)
      const zipRes = await apiResponse(`/projects/${proj.id}/export`, {
        method: "POST",
        body: JSON.stringify({
          code_source: proj.code_source,
          env_mode: proj.env_mode,
          local_python: proj.local_python || defaultLocalPython,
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
      }, 900);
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

  return (
    <Modal title={t("本机伴侣直连（torchcode-local）")} onClose={onClose}>
      <div className="companion-modal-body">
        <p className="muted">
          {t("在你的电脑上启动轻量本机桥接后，网页会自动打包完整项目（含 run.sh / run.py / modules）同步到本地并通过 WSL2 / GPU 直跑，实时回传日志。")}
        </p>

        <div className={`companion-status-card ${health?.ok ? "is-online" : ""}`}>
          <div className="companion-status-head">
            <span className="companion-status-label">
              <Cpu size={14} />
              {health?.ok ? t("已连接本机伴侣") : t("本机伴侣未运行")}
            </span>
            <button type="button" className="button button-small" onClick={() => void probeHealth()} disabled={checking}>
              <RefreshCw size={12} className={checking ? "spin" : ""} />
              {t("重新检测")}
            </button>
          </div>
          {health?.ok ? (
            <div className="companion-meta-pills">
              <span className="wishlist-chip">{health.platform || "Local"}</span>
              <span className="wishlist-chip">{health.gpu_name || "CPU"}</span>
              {health.wsl_available && <span className="wishlist-chip">WSL2</span>}
              {health.uv_available && <span className="wishlist-chip">uv</span>}
            </div>
          ) : (
            <>
              {offlineNote && <p className="muted companion-offline-note">{offlineNote}</p>}
              <div className="companion-cmd-row">
                <code>{START_COMMAND}</code>
                <button type="button" className="button button-small" onClick={() => void copyStartCmd()}>
                  {copiedCmd ? <Check size={13} /> : <Copy size={13} />}
                  {t(copiedCmd ? "已复制" : "复制命令")}
                </button>
              </div>
            </>
          )}
        </div>

        {health?.ok && projects.length > 0 && (
          <div className="companion-run-box">
            <label className="form-label">
              {t("选择要直跑的项目")}
              <Select value={selectedSlug} onValueChange={setSelectedSlug}>
                <SelectTrigger className="wishlist-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.slug}>
                      {p.title} ({p.slug})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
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
        )}

        {activeJob && (
          <div className="companion-log-box">
            <div className="companion-log-head">
              <span>
                <Terminal size={13} />
                {activeJob.command}
              </span>
              <span className={`wishlist-state status-${activeJob.status === "done" ? "done" : activeJob.status === "failed" ? "blocked" : "running"}`}>
                {activeJob.status}
                {activeJob.returncode !== null ? ` (${activeJob.returncode})` : ""}
              </span>
            </div>
            <pre className="companion-log-pre">{activeJob.log || t("正在等待输出…")}</pre>
          </div>
        )}
      </div>
    </Modal>
  );
}
