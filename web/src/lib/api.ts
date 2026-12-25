
import { translate as t } from "./i18n";
export type TaskStatus = "todo" | "attempted" | "solved";
export type LearningReview = { task_id: string; rating: "again" | "guided" | "independent"; stage: number; reviewed_at: string; due_at: string; reflection?: string };
export type Difficulty = "" | "Easy" | "Medium" | "Hard";

export type Progress = {
  status: TaskStatus;
  completion_source: "manual" | "tests" | "legacy" | null;
  solved_at: string | null;
  draft_updated_at: string;
  updated_at: string;
  last_opened_at: string | null;
};

export type CategoryKind = "domain" | "topic" | "track";
export type CategoryNames = { name: string; name_zh?: string | null; name_en?: string | null };
export type Category = CategoryNames & {
  id: string;
  position: number;
  created_at?: string | null;
  parent_id?: string | null;
  kind?: CategoryKind;
};
export type TestCase = { id: string; name: string; code: string; enabled: boolean };
export type Task = {
  id: string;
  problem_number: number;
  title: string;
  title_zh?: string;
  title_en?: string;
  difficulty: Difficulty;
  source: "builtin" | "custom";
  source_url: string;
  category_ids: string[];
  created_at: string;
  updated_at: string;
  search_text: string;
  progress: Progress;
};

export type TaskDetails = Omit<Task, "search_text"> & {
  review?: LearningReview | null;
  hint: string;
  description: string;
  description_en?: string;
  solution?: string;
  solution_en?: string;
  initial_code: string;
  test_cases: TestCase[];
  tests_revision: number;
  progress: Progress & { code: string | null; notes: string };
};

export type TaskInput = {
  title: string;
  description: string;
  solution: string;
  difficulty: Difficulty;
  initial_code: string;
  source_url: string;
  category_ids: string[];
};

export type StudyPlanItem = { task_id: string; section: string; section_en?: string };
export type StudyPlanCategory = "daily" | "course" | "personal";
export type StudyPlanInput = { title: string; title_en?: string; description: string; description_en?: string; category?: StudyPlanCategory; items: StudyPlanItem[] };
export type StudyPlan = StudyPlanInput & { id: string };
export type Library = { database_id: string; api_version?: number; categories: Category[]; tasks: Task[]; study_plans?: StudyPlan[]; learning_reviews?: LearningReview[] };

export function problemTitle(task: Pick<Task, "title" | "title_zh" | "title_en">, locale: string) {
  return (locale !== "zh-CN" ? task.title_en : task.title_zh) || task.title;
}

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || "/api";

export class ApiResponseError extends Error {
  constructor(message: string, readonly rawResponse: string, readonly truncated: boolean) {
    super(message);
  }
}

function browserAccount() {
  return typeof document === "undefined" ? null : document.querySelector<HTMLMetaElement>('meta[name="torchcode-account"]');
}

export function taskCacheKey(type: "draft" | "code" | "tests", taskId: string) {
  const account = browserAccount();
  return account?.dataset.role === "member"
    ? `torchcode_${account.content}_${type}_${taskId}` : `torchcode_${type}_${taskId}`;
}

export function clearTaskCache(taskId: string) {
  try {
    for (const type of ["draft", "code", "tests"] as const) localStorage.removeItem(taskCacheKey(type, taskId));
  } catch { /* Browser cache is optional. */ }
}

const DEMO_VISITOR_KEY = "torchcode_demo_visitor_id";

export function getDemoVisitorId(): string {
  if (typeof window === "undefined") return "";
  try {
    let id = window.localStorage.getItem(DEMO_VISITOR_KEY) || "";
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      const legacy = window.sessionStorage.getItem(DEMO_VISITOR_KEY) || "";
      id = /^[A-Za-z0-9_-]{8,64}$/.test(legacy)
        ? legacy
        : `v_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
      window.localStorage.setItem(DEMO_VISITOR_KEY, id);
    }
    return id;
  } catch {
    try {
      let id = window.sessionStorage.getItem(DEMO_VISITOR_KEY) || "";
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
        id = `v_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
        window.sessionStorage.setItem(DEMO_VISITOR_KEY, id);
      }
      return id;
    } catch {
      return "visitor_ephemeral_01";
    }
  }
}

export function apiRequestHeaders(): Record<string, string> {
  const accountMeta = browserAccount();
  if (!accountMeta) return {};
  const isGuest = accountMeta.dataset.role === "guest";
  return {
    "X-TorchCode-Account": accountMeta.content,
    ...(isGuest ? { "X-TorchCode-Guest": "1", "X-TorchCode-Demo-Visitor": getDemoVisitorId() } : {}),
  };
}

export async function apiResponse(path: string, options: RequestInit = {}): Promise<Response> {
  const accountMeta = browserAccount();
  const accountId = accountMeta?.content;
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    cache: "no-store",
    headers: {
      ...(options.body && !(options.body instanceof Blob) ? { "Content-Type": "application/json" } : {}),
      ...apiRequestHeaders(),
      ...options.headers,
    },
  });
  if (accountId && (response.status === 401 || response.headers.has("X-TorchCode-Account-Changed"))) {
    window.location.replace("/problems");
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const detail = data?.detail;
    if (typeof detail === "string") throw new Error(detail);
    if (typeof detail?.message === "string" && typeof detail.raw_response === "string") {
      throw new ApiResponseError(detail.message, detail.raw_response, detail.truncated === true);
    }
    if (Array.isArray(detail)) throw new Error(detail.map((item) =>
      path.startsWith("/problem-import") && item.loc?.length ? item.loc.join(".") + ": " + item.msg : item.msg,
    ).join("\n"));
    throw new Error(t("请求失败（{0}），请检查后端服务是否已启动。", response.status));
  }
  return response;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await apiResponse(path, options);
  const data = await response.json().catch(() => null);
  if (data === null) throw new Error(t("后端未返回有效数据，请检查 API 地址。 "));
  return data as T;
}

export function errorMessage(error: unknown) {
  if (error instanceof TypeError) return t("无法连接后端，请启动 API 服务后重试。");
  if (error instanceof Error) return error.message;
  return t("操作失败，请重试。");
}

export async function deleteCustomProblem(id: string) {
  await api(`/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
  clearTaskCache(id);
}

export async function migrateLegacyRecords(databaseId: string): Promise<{ warning: string; migrated: boolean }> {
  try {
    const marker = `torchcode_migrated_${databaseId}`;
    if (localStorage.getItem(marker)) return { warning: "", migrated: false };
    const saved = JSON.parse(localStorage.getItem("torchcode_solved_tasks") || "{}");
    const solved_ids = Object.keys(saved).filter((key) => saved[key] === true);
    const drafts: Record<string, string> = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith("torchcode_code_")) {
        const value = localStorage.getItem(key);
        if (value !== null) drafts[key.slice("torchcode_code_".length)] = value;
      }
    }
    const migrated = !!(solved_ids.length || Object.keys(drafts).length);
    if (migrated) {
      await api("/library/migrate", { method: "POST", body: JSON.stringify({ solved_ids, drafts }) });
    }
    try { localStorage.setItem(marker, "done"); } catch { /* Migration is already durable. */ }
    return { warning: "", migrated };
  } catch (error) {
    return { warning: t("旧记录尚未迁移成功，原始记录仍保留：{0}", errorMessage(error)), migrated: false };
  }
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "未开始", attempted: "进行中", solved: "已解决",
};

export const COMPLETION_LABELS = { manual: "自行确认", tests: "测试通过", legacy: "历史完成记录" };

export function safeReturnPath(value: string | null) {
  if (value === "/architecture#changes") return value;
  if (value === "/projects") return value;
  if (value === "/problems" || value?.startsWith("/problems?")) return value;
  if (value && /^\/study-plans\/plan_[a-f0-9]{32}$/.test(value)) return value;
  return "/problems";
}
