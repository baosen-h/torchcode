import type { PackQualitySummary, ProblemQualityReport } from "@/components/problem-quality-bar";

export const LOCAL_PYTHON_KEY = "torchcode:local_python";
export const EXTERNAL_SOURCE_DIR_KEY = "torchcode:external_source_dir";
export const EXTERNAL_DIRS_HISTORY_KEY = "torchcode:external_dirs_history_v1";
const MAX_DATA_CLIP_BYTES = 4096;

export function loadExternalDirHistory(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(EXTERNAL_DIRS_HISTORY_KEY);
    const list: string[] = raw ? JSON.parse(raw) : [];
    const last = (window.localStorage.getItem(EXTERNAL_SOURCE_DIR_KEY) || "").trim();
    const merged = Array.isArray(list) ? list.map((s) => String(s || "").trim()).filter(Boolean) : [];
    if (last && !merged.includes(last)) merged.unshift(last);
    return Array.from(new Set(merged)).slice(0, 8);
  } catch {
    return [];
  }
}

export function rememberExternalDir(dirPath: string): string[] {
  const cleaned = (dirPath || "").trim();
  if (!cleaned || typeof window === "undefined") return loadExternalDirHistory();
  const next = [cleaned, ...loadExternalDirHistory().filter((p) => p !== cleaned)].slice(0, 8);
  try {
    window.localStorage.setItem(EXTERNAL_SOURCE_DIR_KEY, cleaned);
    window.localStorage.setItem(EXTERNAL_DIRS_HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage errors */
  }
  return next;
}

export type DataMode = "none" | "synthetic" | "real";
export type CreationMode = "from_content" | "existing_tasks";
export type ProjectCardTab = "modules" | "scripts" | "settings";

export type DataClipDraft = {
  filename: string;
  total_bytes: number;
  preview_text: string;
  local_path: string;
};

export type ProjectModuleView = {
  task_id: string;
  module: string;
  role: string;
  title?: string;
  title_en?: string;
  status?: string;
  has_draft?: boolean;
};

export type ProjectFileView = {
  path: string;
  content?: string;
  lines?: number;
  bytes?: number;
};

export type ProjectCategory = {
  id: string;
  name_zh: string;
  name_en: string;
  parent_id?: string | null;
};

export type ExternalFileSpec = {
  src: string;
  dst: string;
  reason?: string;
};

export type CodeSourceMode = "passed_draft_or_solution" | "draft_or_solution" | "solution" | "draft_only";

export type SavedProject = {
  id: string;
  slug: string;
  title: string;
  description: string;
  study_plan_id?: string | null;
  category_id?: string | null;
  env_mode: "reuse" | "venv";
  code_source: CodeSourceMode;
  data_mode?: DataMode;
  data_dir?: string;
  data_clips?: DataClipDraft[];
  local_python?: string;
  external_source_dir?: string;
  external_files?: ExternalFileSpec[];
  modules: ProjectModuleView[];
  files: ProjectFileView[];
  commands: Record<string, string>;
  created_at: string;
  updated_at: string;
  module_count: number;
  solved_count: number;
  draft_count: number;
};

export type NewProblemSummary = {
  key: string;
  task_id: string;
  title: string;
  title_en?: string;
  difficulty?: string;
  quality?: ProblemQualityReport | null;
};

export type ProjectPatchSummary = {
  is_patch: boolean;
  preserved_modules_count?: number;
  added_modules_count?: number;
  removed_modules_count?: number;
  edited_files?: { path: string; edits: number }[];
  upserted_files?: string[];
  removed_files?: string[];
  preserved_files_count?: number;
};

export type ProjectPreview = {
  title: string;
  slug: string;
  description: string;
  env_mode: "reuse" | "venv";
  code_source: string;
  modules: ProjectModuleView[];
  files: { path: string; lines: number; bytes: number }[];
  external_files?: ExternalFileSpec[];
  commands: Record<string, string>;
  file_tree: string[];
  syntax_checked_files: string[];
  module_count: number;
  solved_count: number;
  draft_count: number;
  has_experiment_entry: boolean;
  auto_repairs?: string[];
  patch_summary?: ProjectPatchSummary | null;
  new_problems?: NewProblemSummary[];
  problem_import?: { added?: number; skipped?: number; ready?: number; quality_summary?: PackQualitySummary | null } | null;
  quality_summary?: PackQualitySummary | null;
};

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function readLocalPref(key: string): string {
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

export function extractPythonExecutable(raw: string): string {
  const text = (raw || "").trim().replace(/\r?\n/g, " ");
  if (!text) return "";
  const winAct = text.match(/([A-Za-z]:[\\/][^"';)>\r\n]+?)[\\/]Scripts[\\/](?:Activate\.ps1|activate(?:\.bat)?)/i);
  if (winAct) return `${winAct[1].trim().replace(/^["']|["']$/g, "").replace(/\//g, "\\").replace(/\\+$/, "")}\\Scripts\\python.exe`;
  const posixAct = text.match(/(\/[^\s"';)>\r\n]+?)\/bin\/activate\b/);
  if (posixAct) return `${posixAct[1].replace(/\/+$/, "")}/bin/python`;
  const winPy = text.match(/([A-Za-z]:[\\/][^"';)>\r\n]+?python(?:\d+(?:\.\d+)?)?\.exe)/i);
  if (winPy) return winPy[1].trim().replace(/^["']|["']$/g, "").replace(/\//g, "\\");
  const posixPy = text.match(/(\/[^\s"';)>\r\n]+?\/python(?:\d+(?:\.\d+)?)?)\b/);
  if (posixPy) return posixPy[1].trim();
  if (/[;>()&]/.test(text)) return "";
  return text.replace(/^["']|["']$/g, "");
}

export function inferExternalSourceDir(localPython: string, externalSourceDir = ""): string {
  const explicit = (externalSourceDir || "").trim();
  if (explicit) return explicit;
  const hint = (localPython || "").trim();
  if (!hint) return "";
  const projFlag = hint.match(/--project\s+["']?([^"'\s;&|]+)["']?/i);
  if (projFlag) return projFlag[1].trim();
  const cdMatch = hint.match(/\bcd\s+["']?([^"'\s;&|]+)["']?/i);
  if (cdMatch) return cdMatch[1].trim();
  const posixVenv = hint.match(/(~?\/[^\s"';&|]+?)\/\.venv(?:\/|$)/);
  if (posixVenv) return posixVenv[1].replace(/\/+$/, "");
  const winVenv = hint.match(/([A-Za-z]:[\\/][^"';)>\r\n]+?)[\\/]\.venv(?:[\\/]|$)/i);
  if (winVenv) return winVenv[1].replace(/[\\/]+$/, "");
  return "";
}

export async function readBrowserClip(file: File): Promise<string> {
  const slice = file.slice(0, MAX_DATA_CLIP_BYTES);
  const buffer = await slice.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const sampleLen = Math.min(bytes.length, 512);
  let nonPrintable = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0 || b < 9 || (b > 13 && b < 32)) nonPrintable++;
  }
  if (sampleLen > 0 && nonPrintable / sampleLen > 0.15) {
    const headLen = Math.min(bytes.length, 64);
    const hexHead = Array.from(bytes.slice(0, headLen))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ");
    return `[binary file preview, first ${headLen} bytes hex]\n${hexHead}`;
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return text.replace(/\u0000/g, "").slice(0, 4000);
}
