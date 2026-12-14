export type RepoContextFile = {
  path: string;
  content: string;
  total_bytes: number;
};

export type FolderCandidateFile = {
  path: string;
  file: File;
  size: number;
  isKeyConfig: boolean;
};

const IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  ".venv",
  "venv",
  "env",
  "node_modules",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".next",
  "dist",
  "build",
  "coverage",
  ".tox",
  ".idea",
  ".vscode",
  ".DS_Store",
]);

const IGNORED_EXTS = new Set([
  ".pyc",
  ".pyo",
  ".pyd",
  ".so",
  ".dll",
  ".dylib",
  ".exe",
  ".bin",
  ".pt",
  ".pth",
  ".ckpt",
  ".safetensors",
  ".onnx",
  ".npy",
  ".npz",
  ".parquet",
  ".arrow",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".whl",
  ".mp4",
  ".mp3",
  ".wav",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".db",
  ".sqlite",
  ".sqlite3",
  ".lock",
]);

const KEY_CONFIG_NAMES = new Set([
  "pyproject.toml",
  "requirements.txt",
  "setup.py",
  "setup.cfg",
  "environment.yml",
  "environment.yaml",
  "package.json",
  "makefile",
  "readme.md",
]);

const READABLE_TEXT_EXTS = new Set([
  ".toml",
  ".py",
  ".txt",
  ".md",
  ".json",
  ".yaml",
  ".yml",
  ".cfg",
  ".ini",
  ".sh",
  ".ps1",
  ".bat",
  ".cmd",
  ".c",
  ".cu",
  ".cuh",
  ".cpp",
  ".h",
  ".hpp",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".sql",
  ".csv",
  ".env",
]);

const MAX_SINGLE_CONTEXT_BYTES = 24_000;
const MAX_TREE_LINES = 220;

function fileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function shouldIgnorePath(relativePath: string): boolean {
  const parts = relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
  for (const part of parts) {
    if (IGNORED_DIRS.has(part) || part.endsWith(".egg-info")) return true;
  }
  const leaf = parts[parts.length - 1] || "";
  if (IGNORED_EXTS.has(fileExtension(leaf))) return true;
  return false;
}

type TreeNode = {
  name: string;
  isDir: boolean;
  children: Map<string, TreeNode>;
};

function renderAsciiTree(root: TreeNode, maxLines = MAX_TREE_LINES): { text: string; totalEntries: number; truncated: boolean } {
  const lines: string[] = [];
  let totalEntries = 0;

  function walk(node: TreeNode, prefix: string, depth: number) {
    const entries = Array.from(node.children.values()).sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (let i = 0; i < entries.length; i++) {
      const child = entries[i];
      totalEntries++;
      const isLast = i === entries.length - 1;
      if (lines.length < maxLines) {
        const branch = depth === 0 ? "" : isLast ? "└── " : "├── ";
        lines.push(`${prefix}${branch}${child.name}${child.isDir ? "/" : ""}`);
      }
      if (child.isDir && child.children.size > 0) {
        const nextPrefix = depth === 0 ? "" : `${prefix}${isLast ? "    " : "│   "}`;
        walk(child, nextPrefix, depth + 1);
      }
    }
  }

  walk(root, "", 0);
  const truncated = totalEntries > lines.length;
  if (truncated) {
    lines.push(`... (+${totalEntries - lines.length} more entries omitted)`);
  }
  return { text: lines.join("\n"), totalEntries, truncated };
}

export async function readContextFile(file: File, displayPath?: string): Promise<RepoContextFile | null> {
  const path = (displayPath || file.webkitRelativePath || file.name).replace(/\\/g, "/").trim();
  if (!path) return null;
  const slice = file.slice(0, MAX_SINGLE_CONTEXT_BYTES);
  const buffer = await slice.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const sampleLen = Math.min(bytes.length, 512);
  let nonPrintable = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0 || b < 9 || (b > 13 && b < 32)) nonPrintable++;
  }
  if (sampleLen > 0 && nonPrintable / sampleLen > 0.15) {
    return null;
  }
  let text = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/\u0000/g, "");
  if (file.size > MAX_SINGLE_CONTEXT_BYTES) {
    text += `\n# ... [truncated at ${MAX_SINGLE_CONTEXT_BYTES} bytes of ${file.size} bytes]`;
  }
  return {
    path: path.slice(0, 240),
    content: text.slice(0, 30_000),
    total_bytes: file.size,
  };
}

export async function extractFolderContext(files: FileList | File[]): Promise<{
  rootName: string;
  treeText: string;
  totalEntries: number;
  autoFiles: RepoContextFile[];
  candidates: FolderCandidateFile[];
}> {
  const list = Array.from(files);
  const root: TreeNode = { name: "", isDir: true, children: new Map() };
  let rootName = "";
  const candidates: FolderCandidateFile[] = [];

  for (const file of list) {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, "/").replace(/^\/+/, "");
    if (!rel || shouldIgnorePath(rel)) continue;
    const parts = rel.split("/").filter(Boolean);
    if (!parts.length) continue;
    if (!rootName && parts.length > 1) rootName = parts[0];

    let cursor = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isDir = i < parts.length - 1;
      let next = cursor.children.get(part);
      if (!next) {
        next = { name: part, isDir, children: new Map() };
        cursor.children.set(part, next);
      }
      cursor = next;
    }

    const leaf = parts[parts.length - 1];
    const ext = fileExtension(leaf);
    const isKeyConfig = KEY_CONFIG_NAMES.has(leaf.toLowerCase());
    if ((isKeyConfig || READABLE_TEXT_EXTS.has(ext)) && file.size > 0 && file.size <= 512_000) {
      candidates.push({
        path: rel,
        file,
        size: file.size,
        isKeyConfig,
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.isKeyConfig !== b.isKeyConfig) return a.isKeyConfig ? -1 : 1;
    return a.path.localeCompare(b.path);
  });

  // Automatically read up to 4 key config files (e.g., pyproject.toml, cs336-basics/pyproject.toml, README.md)
  const autoFiles: RepoContextFile[] = [];
  for (const cand of candidates.filter((c) => c.isKeyConfig).slice(0, 4)) {
    const parsed = await readContextFile(cand.file, cand.path);
    if (parsed) autoFiles.push(parsed);
  }

  const { text, totalEntries } = renderAsciiTree(root);
  return {
    rootName: rootName || "folder",
    treeText: text,
    totalEntries,
    autoFiles,
    candidates: candidates.slice(0, 120),
  };
}
