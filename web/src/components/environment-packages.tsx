"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Search, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { EnvironmentJob, InstalledPackage, PackageInventory, PythonEnvironment } from "@/lib/runtime";
import { ListPagination } from "./list-pagination";
import { ErrorNotice, Modal } from "./ui";

const PACKAGES_PER_PAGE = 8;
const TOOL_NAMES = { conda: "Conda", pip: "pip", uv: "uv" };

function normalizePackageName(name: string) {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

export function EnvironmentPackages({ environment, disabled, isChangingEnvironment, job, onJobStart, onClose }: {
  environment: PythonEnvironment;
  disabled: boolean;
  isChangingEnvironment: boolean;
  job: EnvironmentJob | null;
  onJobStart: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [result, setResult] = useState<{ inventory: PackageInventory | null; error: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<InstalledPackage | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uninstallError, setUninstallError] = useState("");
  const [uninstallJobId, setUninstallJobId] = useState("");
  const uninstallJob = job?.id === uninstallJobId ? job : null;
  const isUninstalling = !!uninstallJobId && (!uninstallJob || uninstallJob.status === "running");
  const finishedJobId = job?.finished_at ? job.id : "";
  const inventory = result?.inventory;
  const search = normalizePackageName(query.trim());
  const matching = inventory?.packages.filter((item) => normalizePackageName(item.name).includes(search)) ?? [];
  const pageCount = Math.max(1, Math.ceil(matching.length / PACKAGES_PER_PAGE));
  const currentPage = Math.min(page, pageCount);
  const firstIndex = (currentPage - 1) * PACKAGES_PER_PAGE;
  const displayed = matching.slice(firstIndex, firstIndex + PACKAGES_PER_PAGE);

  useEffect(() => {
    if (isChangingEnvironment) return;
    const controller = new AbortController();
    api<PackageInventory>(`/environments/packages?environment_id=${encodeURIComponent(environment.id)}`, { signal: controller.signal })
      .then((inventory) => { if (!controller.signal.aborted) setResult({ inventory, error: "" }); })
      .catch((error) => { if (!controller.signal.aborted) setResult({ inventory: null, error: errorMessage(error) }); });
    return () => controller.abort();
  }, [environment.id, finishedJobId, isChangingEnvironment, revision]);

  function refresh() {
    setResult(null);
    setRevision((previous) => previous + 1);
  }

  async function uninstall() {
    if (!pending || !inventory || disabled || isSubmitting || isUninstalling) return;
    setIsSubmitting(true);
    setUninstallError("");
    try {
      const { job_id } = await api<{ job_id: string }>("/environments/packages/uninstall", {
        method: "POST",
        body: JSON.stringify({
          environment_id: environment.id,
          prefix: inventory.prefix,
          name: pending.name,
          version: pending.version,
          manager: pending.manager,
        }),
      });
      setUninstallJobId(job_id);
      setPending(null);
      await onJobStart();
    } catch (error) {
      setUninstallError(errorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Modal title={t(pending ? "确认卸载包" : "已安装的包")} onClose={onClose} isBusy={isSubmitting} wide>
      <div className="package-environment">
        <strong>{t(environment.name)}</strong>
        <code>{inventory?.prefix ?? environment.prefix}</code>
      </div>
      {pending ? <>
        <p>{t("从这个环境卸载 {0} {1}？", pending.name, pending.version)}</p>
        {pending.manager === "conda" && <p className="muted">{t("Conda 会先检查此操作是否需要同时修改其他包。")}</p>}
        <ErrorNotice message={uninstallError} />
        <div className="modal-actions">
          <button type="button" className="button" autoFocus disabled={isSubmitting} onClick={() => setPending(null)}>{t("取消")}</button>
          <button type="button" className="button button-danger" disabled={disabled || isSubmitting} onClick={() => void uninstall()}>
            {t(isSubmitting ? "处理中…" : "确认卸载")}
          </button>
        </div>
      </> : <>
        <div className="environment-filters">
          <label className="search-field">
            <Search size={15} aria-hidden="true" />
            <input type="search" value={query} autoFocus aria-label={t("搜索包名")} placeholder={t("搜索包名")}
              onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
          </label>
          <button type="button" className="button button-small" disabled={isChangingEnvironment || !result} onClick={refresh}>
            <RefreshCw size={14} />{t("刷新")}
          </button>
        </div>
        {(isUninstalling || uninstallJob?.status === "succeeded") && (
          <p className={isUninstalling ? "muted" : "text-success"} role="status">{t(isUninstalling ? "正在卸载…" : "包已卸载。")}</p>
        )}
        {uninstallJob?.status === "failed" && <ErrorNotice message={uninstallJob.message} />}
        <ErrorNotice message={result?.error ?? ""} onRetry={isChangingEnvironment ? undefined : refresh} />
        {!result && <p className="muted" role="status">{t(isChangingEnvironment ? "环境操作结束后将刷新包列表。" : "正在读取已安装的包…")}</p>}
        {inventory && !matching.length && <p className="muted" role="status">{t(search ? "没有匹配的包" : "此环境没有已安装的包")}</p>}
        {!!displayed.length && <>
          <p className="muted" aria-live="polite">{t("找到 {0} 个包", matching.length)}</p>
          <table className="package-table">
            <thead><tr><th scope="col">{t("包名")}</th><th scope="col">{t("版本")}</th><th scope="col">{t("工具")}</th><th scope="col">{t("操作")}</th></tr></thead>
            <tbody>
              {displayed.map((item) => (
                <tr key={`${item.manager}:${item.name}`}>
                  <td><strong>{item.name}</strong></td><td><code>{item.version}</code></td><td>{TOOL_NAMES[item.manager]}</td>
                  <td>{item.can_uninstall ? (
                    <button type="button" className="text-button danger" aria-label={t("卸载 {0}", item.name)}
                      disabled={disabled || isSubmitting || isUninstalling} onClick={() => { setUninstallError(""); setPending(item); }}>
                      <Trash2 size={14} aria-hidden="true" />{t("卸载")}
                    </button>
                  ) : <span className="muted">{t("仅查看")}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ListPagination label={t("包列表分页")} summary={t("显示第 {0}–{1} 个包", firstIndex + 1, firstIndex + displayed.length)}
            page={currentPage} pageCount={pageCount} onChange={setPage} />
        </>}
      </>}
    </Modal>
  );
}
