"use client";

import { useState } from "react";
import { Check, Copy, Cpu, Plus, Radar, Sparkles, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n";
import {
  AUTO_WSL_UV_CMD,
  detectLocalEnvKind,
  envKindLabel,
  type LocalEnvKind,
  type SavedLocalEnv,
} from "@/lib/local-envs";
import { Modal } from "./ui";

const COMPANION_DISCOVER_URL = "http://127.0.0.1:4190/discover-envs";

const AGENT_ENV_SETUP_PROMPT = `# TorchCode 本机环境全权自动配置（请由 Agent 全权执行，不要让用户手动配路径）

请你直接检查我这台电脑的真实环境（Windows / WSL2 Ubuntu / NVIDIA GPU / uv / Python .venv），并**由你全权完成配置与验证**：
1. 检测是否已有可用的 WSL2 + uv / GPU PyTorch 环境（如 ~/assignment* 或 ~/.local/share/torchcode-venvs/*）；若缺失或不完整，请你直接帮我装好或修复，**绝不要让我自己去敲复杂路径或排查报错**。
2. 顺便确保 \`python scripts/torchcode_local.py\` 可正常运行（如果我需要本机直连跑实验）。
3. 全部验证通过后，**只在最后输出一段纯净 JSON**（可直接贴回 TorchCode「一键导入环境列表」）：

\`\`\`json
{
  "schema_version": "torchcode-local-envs/v1",
  "envs": [
    {
      "name": "WSL2 · RTX 3060 PyTorch (uv)",
      "command": "cd ~/assignment2-systems-main && uv run",
      "note": "Agent 已自动校验通过 CUDA 与 PyTorch",
      "isDefault": true
    }
  ]
}
\`\`\``;

function parseAgentEnvJson(raw: string): Omit<SavedLocalEnv, "id">[] {
  const cleaned = raw.trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  const jsonSlice = start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;
  const parsed = JSON.parse(jsonSlice) as { envs?: unknown } | unknown[];
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.envs) ? parsed.envs : [];
  const results: Omit<SavedLocalEnv, "id">[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const name = String(obj.name ?? "").trim();
    const command = String(obj.command ?? "").trim();
    if (!name || !command) continue;
    results.push({
      name: name.slice(0, 60),
      kind: detectLocalEnvKind(command),
      command: command.slice(0, 400),
      note: String(obj.note ?? "").trim().slice(0, 140),
      isDefault: Boolean(obj.isDefault),
    });
  }
  return results;
}

export function LocalEnvsModal({
  envs,
  onChange,
  onClose,
}: {
  envs: SavedLocalEnv[];
  onChange: (next: SavedLocalEnv[]) => void;
  onClose: () => void;
}) {
  const { t, locale } = useLanguage();
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [note, setNote] = useState("");
  const [makeDefault, setMakeDefault] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [agentJson, setAgentJson] = useState("");
  const [importError, setImportError] = useState("");

  const detectedKind: LocalEnvKind = detectLocalEnvKind(command);

  function mergeDiscovered(incoming: Omit<SavedLocalEnv, "id">[]) {
    if (!incoming.length) return;
    const byCmd = new Map(envs.map((item) => [item.command.trim(), item]));
    const hasIncomingDefault = incoming.some((item) => item.isDefault);
    const merged: SavedLocalEnv[] = envs.map((item) => ({
      ...item,
      isDefault: hasIncomingDefault ? false : item.isDefault,
    }));
    incoming.forEach((item, idx) => {
      const existing = byCmd.get(item.command.trim());
      if (existing) {
        const pos = merged.findIndex((m) => m.id === existing.id);
        if (pos >= 0) {
          merged[pos] = { ...merged[pos], ...item };
        }
      } else {
        merged.push({
          ...item,
          id: `env-${Date.now().toString(36)}-${idx}`,
        });
      }
    });
    if (merged.length > 0 && !merged.some((item) => item.isDefault)) {
      merged[0] = { ...merged[0], isDefault: true };
    }
    onChange(merged);
  }

  async function autoScanViaCompanion() {
    setIsScanning(true);
    setImportError("");
    try {
      const res = await fetch(COMPANION_DISCOVER_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { envs?: Omit<SavedLocalEnv, "id">[] };
      const found = (data.envs ?? []).map((e) => ({
        name: e.name,
        kind: detectLocalEnvKind(e.command),
        command: e.command,
        note: e.note || "",
        isDefault: Boolean(e.isDefault),
      }));
      if (!found.length) {
        setImportError(t("本机伴侣已连接，但暂未扫描到可用环境，可点击右侧按钮让 Agent 帮你一键配好。"));
        return;
      }
      mergeDiscovered(found);
      toast.success(t("已自动扫描并同步 {0} 个本机环境", found.length));
    } catch {
      setImportError(t("未检测到本机伴侣（127.0.0.1:4190）；你可以直接点击「复制 Agent 配环境提示词」交给本地 Agent 自动配好。"));
    } finally {
      setIsScanning(false);
    }
  }

  async function copyAgentPrompt() {
    try {
      await navigator.clipboard.writeText(AGENT_ENV_SETUP_PROMPT);
      setCopiedPrompt(true);
      toast.success(t("已复制 Agent 配环境提示词，直接发给本地 Agent 即可"));
      window.setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      toast.error(t("复制失败，请手动复制。"));
    }
  }

  function importFromAgentJson() {
    setImportError("");
    try {
      const parsed = parseAgentEnvJson(agentJson);
      if (!parsed.length) {
        setImportError(t("未在粘贴内容中找到有效环境条目，请粘贴 Agent 返回的 JSON。"));
        return;
      }
      mergeDiscovered(parsed);
      setAgentJson("");
      toast.success(t("已导入 Agent 配置的 {0} 个环境", parsed.length));
    } catch {
      setImportError(t("JSON 解析失败，请完整粘贴 Agent 返回的代码块。"));
    }
  }

  function addEnv(event: React.FormEvent) {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanCmd = command.trim();
    if (!cleanName || !cleanCmd) return;
    const id = `env-${Date.now().toString(36)}`;
    const nextItem: SavedLocalEnv = {
      id,
      name: cleanName,
      kind: detectLocalEnvKind(cleanCmd),
      command: cleanCmd,
      note: note.trim(),
      isDefault: makeDefault || envs.length === 0,
    };
    const nextList = nextItem.isDefault
      ? [...envs.map((item) => ({ ...item, isDefault: false })), nextItem]
      : [...envs, nextItem];
    onChange(nextList);
    setName("");
    setCommand("");
    setNote("");
    setMakeDefault(false);
  }

  function setDefault(id: string) {
    onChange(envs.map((item) => ({ ...item, isDefault: item.id === id })));
  }

  function removeEnv(id: string) {
    const filtered = envs.filter((item) => item.id !== id);
    if (filtered.length > 0 && !filtered.some((item) => item.isDefault)) {
      filtered[0] = { ...filtered[0], isDefault: true };
    }
    onChange(filtered);
  }

  function applyPreset(presetName: string, presetCmd: string, presetNote: string) {
    setName(presetName);
    setCommand(presetCmd);
    setNote(presetNote);
  }

  return (
    <Modal title={t("本机运行环境（由 Agent 自动配置）")} onClose={onClose} wide>
      <div className="form-stack project-envs-modal">
        <section className="env-agent-card">
          <div className="env-agent-card-head">
            <div>
              <strong>
                <Sparkles size={14} />
                {t("无需手动填路径：让本机伴侣或 Agent 自动帮你配好环境")}
              </strong>
              <p className="muted">
                {t("人手填路径极易出错。你可以直接一键自动扫描，或把提示词发给本地 Agent，由它检查 WSL2 / GPU / uv 并返回可直接导入的配置。")}
              </p>
            </div>
            <div className="env-agent-actions">
              <button
                type="button"
                className="button button-small button-primary"
                disabled={isScanning}
                onClick={() => void autoScanViaCompanion()}
              >
                <Radar size={13} />
                {t(isScanning ? "扫描中…" : "一键自动扫描本机环境")}
              </button>
              <button type="button" className="button button-small" onClick={() => void copyAgentPrompt()}>
                {copiedPrompt ? <Check size={13} /> : <Copy size={13} />}
                {t(copiedPrompt ? "已复制提示词" : "复制 Agent 配环境提示词")}
              </button>
            </div>
          </div>

          <div className="env-agent-paste-row">
            <textarea
              className="field project-mono-input"
              rows={2}
              value={agentJson}
              onChange={(event) => setAgentJson(event.target.value)}
              placeholder={t("贴回本地 Agent 返回的 JSON（torchcode-local-envs/v1），一键导入全部已校验环境…")}
              aria-label={t("贴回 Agent 环境 JSON")}
            />
            <button
              type="button"
              className="button button-small"
              disabled={!agentJson.trim()}
              onClick={importFromAgentJson}
            >
              <Check size={13} />
              {t("一键导入")}
            </button>
          </div>
          {importError && <p className="env-agent-error" role="alert">{importError}</p>}
        </section>

        <div className="project-env-cards" role="list" aria-label={t("已保存的本机环境")}>
          {envs.map((env) => (
            <div key={env.id} className={`project-env-item ${env.isDefault ? "is-default" : ""}`} role="listitem">
              <div className="project-env-item-main">
                <div className="project-env-item-title">
                  <Cpu size={14} aria-hidden="true" />
                  <strong>{env.name}</strong>
                  <span className={`project-env-kind-badge is-${env.kind}`}>{envKindLabel(env.kind, locale)}</span>
                  {env.isDefault && (
                    <span className="project-env-default-badge">
                      <Check size={11} aria-hidden="true" />
                      {t("默认")}
                    </span>
                  )}
                </div>
                <code className="project-env-item-cmd">
                  {env.kind === "wsl-auto" ? "UV_PROJECT_ENVIRONMENT=~/.local/share/torchcode-venvs/<slug>" : env.command}
                </code>
                {env.note && <small className="project-env-item-note">{env.note}</small>}
              </div>
              <div className="project-env-item-actions">
                {!env.isDefault && (
                  <button type="button" className="button button-small" onClick={() => setDefault(env.id)}>
                    <Star size={12} />
                    {t("设为默认")}
                  </button>
                )}
                {envs.length > 1 && (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t("删除环境 {0}", env.name)}
                    onClick={() => removeEnv(env.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <details className="wishlist-advanced-options">
          <summary>{t("手动填写路径（容易出错，仅作备用）")}</summary>
          <form className="project-env-add-form" onSubmit={addEnv} style={{ marginTop: 12 }}>
            <div className="project-env-add-head">
              <strong>{t("手动添加本机环境")}</strong>
              <div className="project-env-presets">
                <button
                  type="button"
                  className="project-preset-chip"
                  onClick={() =>
                    applyPreset(
                      t("WSL2 · CS336 GPU"),
                      "cd ~/assignment2-systems-main && uv run",
                      t("复用 WSL2 原生盘已有 .venv，0.1 秒秒开"),
                    )
                  }
                >
                  {t("模板：WSL2 + uv")}
                </button>
                <button
                  type="button"
                  className="project-preset-chip"
                  onClick={() =>
                    applyPreset(
                      t("WSL2 自动独立环境"),
                      AUTO_WSL_UV_CMD,
                      t("首次运行自动在 WSL2 原生 Linux 盘建隔离 .venv，永不写 F 盘"),
                    )
                  }
                >
                  {t("模板：WSL2 自动独立")}
                </button>
              </div>
            </div>

            <div className="project-field-grid">
              <label className="form-label">
                {t("环境名称")}
                <input
                  className="field"
                  required
                  maxLength={60}
                  value={name}
                  placeholder={t("如：WSL2 RTX 3060 · 通用 PyTorch")}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="form-label">
                <span>
                  {t("运行命令或 Python 路径")}
                  {command.trim() && (
                    <span className={`project-env-kind-badge is-${detectedKind}`} style={{ marginLeft: 6 }}>
                      {envKindLabel(detectedKind, locale)}
                    </span>
                  )}
                </span>
                <input
                  className="field project-mono-input"
                  required
                  maxLength={400}
                  value={command}
                  placeholder={t("如：cd ~/torch-gpu && uv run、auto:wsl-uv 或 F:\\...\\python.exe")}
                  onChange={(event) => setCommand(event.target.value)}
                />
              </label>
            </div>

            <div className="project-env-add-foot">
              <label className="backup-checkbox-option">
                <input
                  type="checkbox"
                  checked={makeDefault}
                  onChange={(event) => setMakeDefault(event.target.checked)}
                />
                <span>{t("设为新建项目的默认环境")}</span>
              </label>
              <button type="submit" className="button button-small" disabled={!name.trim() || !command.trim()}>
                <Plus size={13} />
                {t("添加到环境列表")}
              </button>
            </div>
          </form>
        </details>
      </div>
    </Modal>
  );
}
