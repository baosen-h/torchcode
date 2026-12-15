"use client";

import { useState } from "react";
import { Check, Cpu, Plus, Star, Trash2 } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import {
  AUTO_WSL_UV_CMD,
  detectLocalEnvKind,
  envKindLabel,
  type LocalEnvKind,
  type SavedLocalEnv,
} from "@/lib/local-envs";
import { Modal } from "./ui";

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

  const detectedKind: LocalEnvKind = detectLocalEnvKind(command);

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
    <Modal title={t("本机运行环境列表（Windows / WSL2）")} onClose={onClose} wide>
      <div className="form-stack project-envs-modal">
        <p className="muted project-envs-intro">
          {t("集中管理你电脑上的 Python / WSL2 GPU 运行环境（仅保存在当前浏览器）。新建或配置项目时可直接下拉选择，与「外部仓库拷贝路径」完全分离。")}
        </p>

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

        <form className="project-env-add-form" onSubmit={addEnv}>
          <div className="project-env-add-head">
            <strong>{t("添加新的本机环境")}</strong>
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
              <button
                type="button"
                className="project-preset-chip"
                onClick={() =>
                  applyPreset(
                    t("WSL2 · 自定义 .venv"),
                    "~/my-env/.venv/bin/python",
                    t("直接调用 WSL2 里的 Python 解释器"),
                  )
                }
              >
                {t("模板：WSL2 .venv")}
              </button>
              <button
                type="button"
                className="project-preset-chip"
                onClick={() =>
                  applyPreset(
                    t("Windows · 本地 .venv"),
                    ".\\.venv\\Scripts\\python.exe",
                    t("原生 Windows Python 虚拟环境"),
                  )
                }
              >
                {t("模板：Windows .venv")}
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
            <button type="submit" className="button button-small button-primary" disabled={!name.trim() || !command.trim()}>
              <Plus size={13} />
              {t("添加到环境列表")}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
