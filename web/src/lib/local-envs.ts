export type LocalEnvKind = "wsl-uv" | "wsl-venv" | "wsl-auto" | "windows";

export type SavedLocalEnv = {
  id: string;
  name: string;
  kind: LocalEnvKind;
  command: string;
  note?: string;
  isDefault?: boolean;
};

export const SAVED_LOCAL_ENVS_KEY = "torchcode:pc_envs_v1";
export const AUTO_WSL_UV_CMD = "auto:wsl-uv";

export function toWslPosixPath(raw: string): string {
  const cleaned = (raw || "").trim().replace(/^["']|["']$/g, "");
  const win = cleaned.match(/^([A-Za-z]):[\\/](.*)$/);
  if (win) {
    const drive = win[1].toLowerCase();
    const rest = win[2].replace(/\\/g, "/").replace(/\/+$/, "");
    return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`;
  }
  return cleaned;
}

export function detectLocalEnvKind(command: string): LocalEnvKind {
  const trimmed = (command || "").trim();
  const lower = trimmed.toLowerCase();
  if (lower === AUTO_WSL_UV_CMD) return "wsl-auto";
  if (/\buv\b/.test(lower)) return "wsl-uv";
  if (trimmed.startsWith("~/") || trimmed.startsWith("/") || lower.includes("wsl")) return "wsl-venv";
  return "windows";
}

export function isWslCommand(command: string): boolean {
  const kind = detectLocalEnvKind(command);
  return kind === "wsl-uv" || kind === "wsl-venv" || kind === "wsl-auto";
}

export function buildDefaultLocalEnvs(legacyLocalPython: string = ""): SavedLocalEnv[] {
  const legacy = (legacyLocalPython || "").trim();
  const defaults: SavedLocalEnv[] = [
    {
      id: "builtin-wsl-auto",
      name: "WSL2 自动独立环境（原生 Linux 盘）",
      kind: "wsl-auto",
      command: AUTO_WSL_UV_CMD,
      note: "自动在 ~/.local/share/torchcode-venvs/<slug> 建环境，永不往 Windows F 盘写 .venv",
      isDefault: !legacy,
    },
    {
      id: "builtin-wsl-cs336",
      name: "WSL2 · ~/assignment2-systems-main (uv)",
      kind: "wsl-uv",
      command: "cd ~/assignment2-systems-main && uv run",
      note: "直接复用已有 WSL2 原生盘 GPU .venv，0.1 秒秒开",
      isDefault: false,
    },
  ];
  if (legacy && legacy !== AUTO_WSL_UV_CMD) {
    const existing = defaults.find((item) => item.command === legacy);
    if (existing) {
      defaults.forEach((item) => {
        item.isDefault = item.id === existing.id;
      });
    } else {
      const kind = detectLocalEnvKind(legacy);
      defaults.unshift({
        id: "legacy-local-env",
        name: kind === "windows" ? "本机 Windows Python" : "已保存的 WSL2 环境",
        kind,
        command: legacy,
        note: "从你之前的环境配置自动迁移",
        isDefault: true,
      });
    }
  }
  return defaults;
}

export function loadSavedLocalEnvs(legacyLocalPython: string = ""): SavedLocalEnv[] {
  try {
    const raw = window.localStorage.getItem(SAVED_LOCAL_ENVS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter(
          (item): item is SavedLocalEnv =>
            Boolean(item && typeof item.id === "string" && typeof item.name === "string" && typeof item.command === "string"),
        );
      }
    }
  } catch {
    // ignore storage errors
  }
  return buildDefaultLocalEnvs(legacyLocalPython);
}

export function persistSavedLocalEnvs(envs: SavedLocalEnv[]): void {
  try {
    window.localStorage.setItem(SAVED_LOCAL_ENVS_KEY, JSON.stringify(envs));
  } catch {
    // ignore storage errors
  }
}

export function getDefaultLocalEnv(envs: SavedLocalEnv[]): SavedLocalEnv | null {
  return envs.find((item) => item.isDefault) || envs[0] || null;
}

export function envKindLabel(kind: LocalEnvKind, locale: string): string {
  if (locale === "en") {
    if (kind === "wsl-auto") return "WSL2 Auto ext4";
    if (kind === "wsl-uv") return "WSL2 · uv";
    if (kind === "wsl-venv") return "WSL2 · .venv";
    return "Windows";
  }
  if (kind === "wsl-auto") return "WSL2 自动独立";
  if (kind === "wsl-uv") return "WSL2 · uv";
  if (kind === "wsl-venv") return "WSL2 · .venv";
  return "Windows";
}

export function summarizeRuntimeEnv(
  command: string,
  savedEnvs: SavedLocalEnv[],
  locale: string,
): { title: string; detail: string; kind: LocalEnvKind } {
  const cleaned = (command || "").trim();
  if (!cleaned) {
    return {
      title: locale === "en" ? "Default local Python" : "系统默认 Python",
      detail: locale === "en" ? "Select a saved env in Iterate & Env" : "可在「迭代与环境」选择本机环境",
      kind: "windows",
    };
  }
  const matched = savedEnvs.find((item) => item.command.trim() === cleaned);
  if (matched) {
    return {
      title: matched.name,
      detail: matched.kind === "wsl-auto" ? "~/.local/share/torchcode-venvs/<slug>" : matched.command,
      kind: matched.kind,
    };
  }
  const kind = detectLocalEnvKind(cleaned);
  if (kind === "wsl-auto") {
    return {
      title: locale === "en" ? "WSL2 Auto Isolated Env (ext4)" : "WSL2 自动独立环境（原生盘）",
      detail: "~/.local/share/torchcode-venvs/<slug>",
      kind,
    };
  }
  return {
    title: envKindLabel(kind, locale),
    detail: cleaned,
    kind,
  };
}
