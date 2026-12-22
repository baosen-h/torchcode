export type RuntimeKind = "backend" | "conda" | "uv" | "venv";

export type PythonEnvironment = {
  id: string;
  name: string;
  prefix?: string;
  python?: string;
  version?: string;
  has_python: boolean;
  has_torch?: boolean;
  has_numpy?: boolean;
  is_backend?: boolean;
  can_install?: boolean;
  can_delete?: boolean;
  kind?: RuntimeKind;
  registered?: boolean;
};

export function runtimeKind(environment: PythonEnvironment): RuntimeKind {
  return environment.kind ?? (environment.id === "backend" ? "backend" : "conda");
}

export type EnvironmentJob = {
  id: string;
  title: string;
  kind?: "install" | "delete" | "uninstall";
  status: "running" | "succeeded" | "failed";
  message: string;
  log: string;
  started_at: number;
  finished_at: number | null;
};

export type InstalledPackage = {
  name: string;
  version: string;
  manager: "conda" | "pip" | "uv";
  can_uninstall: boolean;
};

export type PackageInventory = { prefix: string; packages: InstalledPackage[] };

export type VpsLanguageRuntime = {
  id: string;
  name: string;
  binary: string;
  version: string;
  installed: boolean;
};

export type RuntimeSelection = { selected: PythonEnvironment; error: string };
export type RuntimeState = RuntimeSelection & {
  environments: PythonEnvironment[];
  vps_languages?: VpsLanguageRuntime[];
  conda_available: boolean;
  creation_kinds: ("venv" | "conda")[];
  venv_python_version: string;
  host_os?: "windows" | "linux";
  discovery_error: string;
  job: EnvironmentJob | null;
  active_runs: number;
};

export function environmentReturnPath(value: string | null) {
  if (value === "/problems" || value?.startsWith("/problems?")) return value;
  if (value && /^\/problems\/[A-Za-z0-9_-]+(?:\?[^#\r\n]*)?$/.test(value)) return value;
  return "/problems";
}
