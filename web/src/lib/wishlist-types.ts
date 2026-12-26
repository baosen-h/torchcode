import { api } from "./api";

export type WishStatus =
  | "draft"
  | "ready"
  | "running"
  | "in_review"
  | "done"
  | "blocked";

export type WishScope = "ui" | "api" | "docs" | "course" | "ops";
export type NewWishScope = WishScope | "auto";

export type Attachment = {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  created_at?: string;
  feedback_id?: string;
  url: string;
};

export type WishFeedbackItem = {
  id: string;
  feel: string;
  status: "active" | "resolved" | "canceled";
  created_at: string;
  agent_reply?: string;
  resolved_at?: string;
  resolved_by_model?: string;
  attachments?: Attachment[];
};

export type Wish = {
  id: string;
  title: string;
  spec_md: string;
  scope: WishScope;
  priority: number;
  rank: number;
  status: WishStatus;
  claimed_by_model: string;
  branch_name: string;
  pr_url: string;
  error_log: string;
  notes: string;
  started_at: string;
  created_at: string;
  updated_at: string;
  attachments: Attachment[];
  feedbacks?: WishFeedbackItem[];
};

export type WishlistSnapshot = {
  created_wish_id?: string;
  created_feedback_id?: string;
  wishes: Wish[];
  config: {
    auto_consume: boolean;
    consume_top_n: number;
    target_wish_id: string;
    max_concurrency: number;
    max_in_review: number;
    max_batch_size?: number;
  };
  telemetry: Record<WishStatus | "total", number>;
  window_rank: number | null;
  scopes_in_flight: string[];
};

export const SCOPES: WishScope[] = ["ui", "api", "docs", "course", "ops"];

export const SCOPE_LABELS: Record<WishScope, string> = {
  ui: "界面与体验",
  api: "后端能力",
  docs: "文档说明",
  course: "题库与课程",
  ops: "部署与运维",
};

export const PRIORITY_LABELS: Record<string, string> = {
  "1": "P0 最高",
  "2": "P1 高",
  "3": "P2 中",
  "4": "P3 低",
  "5": "P4 最低",
};

export const SPEC_TEMPLATE = `## 现象与痛点\n\n- 现在哪里不好用，或遇到了什么问题\n\n## 期望效果\n\n- 改完后希望怎样交互或展示\n\n## 补充细节（可选）\n\n- \n`;

export function fileSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
}

export function attachmentSrc(item: Attachment) {
  return item.created_at ? `${item.url}?v=${encodeURIComponent(item.created_at)}` : item.url;
}

export async function uploadAttachment(
  wishId: string,
  file: File,
  feedbackId: string = "",
): Promise<WishlistSnapshot> {
  const qs = feedbackId
    ? `filename=${encodeURIComponent(file.name)}&feedback_id=${encodeURIComponent(feedbackId)}`
    : `filename=${encodeURIComponent(file.name)}`;
  return api<WishlistSnapshot>(`/wishes/${wishId}/attachments?${qs}`, {
    method: "POST",
    body: await file.arrayBuffer(),
    headers: { "Content-Type": file.type || "application/octet-stream" },
  });
}
