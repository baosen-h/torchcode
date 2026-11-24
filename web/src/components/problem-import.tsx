"use client";

import { type ChangeEvent, type ReactNode, useState } from "react";
import { Copy, Download, FileUp } from "lucide-react";
import { API_BASE, api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { ErrorNotice, Modal } from "./ui";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const GUIDE_PATH = "/problem-import/format.md";
export const TEMPLATE_PATH = "/problem-import/example.json";

export type ProblemImportReport = {
  added: number;
  ready: number;
  skipped: number;
  new_categories: string[];
  problems: {
    id: string; key: string; title: string; problem_number: number | null;
    status: "ready" | "added" | "skipped"; categories: string[]; test_count: number; has_solution: boolean;
  }[];
};

function submitPack(content: string, endpoint: string) {
  return api<ProblemImportReport>(endpoint, { method: "POST", body: content });
}

export function ProblemPackPreview({ preview, renderDetails }: {
  preview: ProblemImportReport;
  renderDetails?: (key: string) => ReactNode;
}) {
  const { t } = useLanguage();
  return <section className="problem-import-preview" aria-label={t("导入预览")}>
    <p role="status">{t("待添加 {0} 道，跳过 {1} 道。", preview.ready, preview.skipped)}</p>
    {!!preview.new_categories.length && <p className="muted">{t("将创建分类：{0}", preview.new_categories.join(" · "))}</p>}
    <ol>
      {preview.problems.map((problem) => {
        const metadata = problem.status === "skipped" ? t("已存在，保留原题") : [
          ...problem.categories, t("{0} 个测试用例", problem.test_count),
          ...(problem.has_solution ? [t("含题解")] : []),
        ].join(" · ");
        return <li key={problem.key}>{renderDetails ? <details className="agent-preview-problem">
          <summary><strong>{problem.title}</strong><span className="muted">{metadata}</span></summary>
          {renderDetails(problem.key)}
        </details> : <><strong>{problem.title}</strong><span className="muted">{metadata}</span></>}</li>;
      })}
    </ol>
  </section>;
}

export function ProblemImport({ onClose, onImported }: {
  onClose: () => void;
  onImported: (result: ProblemImportReport) => void;
}) {
  const { t } = useLanguage();
  const [fileName, setFileName] = useState("");
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<ProblemImportReport | null>(null);
  const [error, setError] = useState("");
  const [hasCopied, setHasCopied] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  async function copyGuide() {
    try {
      const response = await fetch(GUIDE_PATH);
      if (!response.ok) throw new Error();
      await navigator.clipboard.writeText(await response.text());
      setHasCopied(true);
    } catch {
      setError(t("无法复制，请下载格式指南。"));
    }
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setPreview(null);
    setContent("");
    setFileName(file.name);
    setIsBusy(true);
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error(t("题目文件不能超过 5 MB"));
      const text = await file.text();
      const next = await submitPack(text, "/problem-import");
      setContent(text);
      setPreview(next);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  async function applyImport() {
    setError("");
    setIsBusy(true);
    try {
      const report = await submitPack(content, "/problem-import?apply=true");
      onImported(report);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setIsBusy(false);
    }
  }

  return <Modal title={t("批量导入题目")} onClose={onClose} isBusy={isBusy} wide>
    <div className="form-stack">
      <p className="muted">{t("把格式指南发给 AI，或下载示例自行编辑。选择 JSON 文件后先预览，确认才写入题库。")}</p>
      <div className="problem-import-links">
        <button type="button" className="button button-small" onClick={() => void copyGuide()}><Copy size={14} />{t(hasCopied ? "格式已复制" : "复制 AI 格式指南")}</button>
        <a className="button button-small" href={GUIDE_PATH} download><Download size={14} />{t("下载格式指南")}</a>
        <a className="button button-small" href={TEMPLATE_PATH} download><Download size={14} />{t("下载 JSON 模板")}</a>
        <a className="text-button" href={API_BASE + "/problem-import/schema"} target="_blank" rel="noreferrer">{t("查看 JSON Schema")}</a>
      </div>
      <label className="form-label">{t("题目文件（JSON）")}
        <input className="field" type="file" accept=".json,application/json" disabled={isBusy} onChange={(event) => void selectFile(event)} />
      </label>
      {fileName && <span className="muted problem-import-filename"><FileUp size={14} />{fileName}</span>}
      <ErrorNotice message={error} />
      {preview && <ProblemPackPreview preview={preview} />}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={isBusy} onClick={onClose}>{t("关闭")}</button>
      <button type="button" className="button button-primary" disabled={isBusy || !preview?.ready} onClick={() => void applyImport()}>{t(isBusy ? "处理中…" : "确认导入题目")}</button>
    </div>
  </Modal>;
}
