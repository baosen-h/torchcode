"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { BookOpen, FileText, FolderOpen, PanelLeftClose, PanelLeftOpen, Pencil, Search, Sparkles, Trash2, Upload, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { documentCategoryName, documentTitle, fileSize, type DocumentLibrary as Library, type DocumentPreview, type DocumentProblemSource, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { useLibrary } from "./library-provider";
import { DocumentReader } from "./document-reader";
import type { ProblemImportReport } from "./problem-import";
import { DialogLoading } from "./loading-state";
import { ErrorNotice, Modal } from "./ui";

const DocumentOrganizationAgent = dynamic(() => import("./document-organization-agent")
  .then((module) => module.DocumentOrganizationAgent), { loading: DialogLoading });
const ProblemAgent = dynamic(() => import("./problem-agent").then((module) => module.ProblemAgent), { loading: DialogLoading });

export function DocumentLibrary({ initialLibrary = null }: { initialLibrary?: Library | null }) {
  const { t, locale } = useLanguage();
  const { account, refresh: refreshProblems } = useLibrary();
  const isReadOnly = account?.role === "guest";
  const canCreateProblems = !account || account.role === "owner";
  const [library, setLibrary] = useState<Library | null>(initialLibrary);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [selectedId, setSelectedId] = useState(() => {
    const initialDocs = initialLibrary?.documents ?? [];
    const recent = initialDocs.reduce<StoredDocument | undefined>((latest, item) =>
      item.last_opened_at && item.last_opened_at > (latest?.last_opened_at ?? "") ? item : latest, undefined);
    return recent?.id ?? "";
  });
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [organizationScope, setOrganizationScope] = useState<StoredDocument[] | null>(null);
  const [error, setError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<StoredDocument | null>(null);
  const [pendingRename, setPendingRename] = useState<StoredDocument | null>(null);
  const [name, setName] = useState("");
  const [titleChinese, setTitleChinese] = useState("");
  const [titleEnglish, setTitleEnglish] = useState("");
  const [editingCategory, setEditingCategory] = useState("");
  const [isChanging, setIsChanging] = useState(false);
  const [modalError, setModalError] = useState("");
  const [problemSource, setProblemSource] = useState<DocumentProblemSource | null>(null);
  const [importReport, setImportReport] = useState<ProblemImportReport | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewCache = useRef(new Map<string, DocumentPreview>());
  const documents = library?.documents ?? [];
  const categories = library?.categories ?? [];
  const categoriesById = new Map(categories.map((category) => [category.id, category]));
  const selected = documents.find((item) => item.id === selectedId);
  const search = query.trim().toLocaleLowerCase();
  const filtered = documents.filter((item) => {
    const category = item.category_id && categoriesById.get(item.category_id);
    return (!format || item.format === format)
      && (!categoryFilter || (item.category_id ?? "uncategorized") === categoryFilter)
      && [item.name, item.title_zh, item.title_en, category ? category.name_zh : "", category ? category.name_en : ""]
        .some((value) => value.toLocaleLowerCase().includes(search));
  });
  const usedBytes = library?.used_bytes ?? 0;

  const refresh = useCallback(async () => setLibrary(await api<Library>("/documents")), []);
  useEffect(() => {
    const controller = new AbortController();
    const requested = new URLSearchParams(window.location.search).get("id");
    if (requested) setSelectedId(requested);
    if (initialLibrary) return () => controller.abort();
    void api<Library>("/documents", { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      const recent = result.documents.reduce<StoredDocument | undefined>((latest, item) =>
        item.last_opened_at && item.last_opened_at > (latest?.last_opened_at ?? "") ? item : latest, undefined);
      setSelectedId((current) => current || requested || recent?.id || "");
      setLibrary(result);
    }).catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, [initialLibrary]);

  function select(item: StoredDocument) {
    setSelectedId(item.id);
    setImportReport(null);
    window.history.replaceState(null, "", `/documents?id=${encodeURIComponent(item.id)}`);
  }

  const rememberProgress = useCallback((id: string, page: number, zoom: number, scrollTop: number) => {
    setLibrary((current) => current && { ...current, documents: current.documents.map((item) => item.id === id ? { ...item, page, zoom, scroll_top: scrollTop, last_opened_at: new Date().toISOString() } : item) });
  }, []);

  async function upload(files: File[]) {
    if (!files.length || isUploading || isReadOnly) return;
    setIsUploading(true);
    setError("");
    const failures: string[] = [];
    let lastUploaded: StoredDocument | null = null;
    for (const [index, file] of files.entries()) {
      setUploadProgress(t("正在上传 {0}/{1}：{2}", index + 1, files.length, file.name));
      try {
        if (file.size > (library?.max_file_bytes ?? 30 * 1024 * 1024)) throw new Error(t("单份文档不能超过 30 MB。"));
        lastUploaded = await api<StoredDocument>(`/documents?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } });
      } catch (failure) { failures.push(`${file.name}：${errorMessage(failure)}`); }
    }
    try { await refresh(); if (lastUploaded) select(lastUploaded); }
    catch (failure) { failures.push(errorMessage(failure)); }
    setError(failures.join("\n"));
    setUploadProgress("");
    setIsUploading(false);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function remove() {
    if (!pendingDelete) return;
    setIsChanging(true);
    setModalError("");
    try {
      const result = await api<{ used_bytes: number }>(`/documents/${pendingDelete.id}`, { method: "DELETE" });
      previewCache.current.delete(pendingDelete.id);
      setLibrary((current) => current && { ...current, used_bytes: result.used_bytes, documents: current.documents.filter((item) => item.id !== pendingDelete.id) });
      if (selectedId === pendingDelete.id) { setSelectedId(""); window.history.replaceState(null, "", "/documents"); }
      setPendingDelete(null);
    } catch (failure) { setModalError(errorMessage(failure)); }
    finally { setIsChanging(false); }
  }

  function editDocument(item: StoredDocument) {
    setPendingRename(item);
    setName(item.name);
    setTitleChinese(item.title_zh);
    setTitleEnglish(item.title_en);
    setEditingCategory(item.category_id ?? "");
    setModalError("");
  }

  async function rename() {
    if (!pendingRename) return;
    setIsChanging(true);
    setModalError("");
    try {
      const result = await api<StoredDocument>(`/documents/${pendingRename.id}`, { method: "PATCH", body: JSON.stringify({ name, title_zh: titleChinese, title_en: titleEnglish, category_id: editingCategory || null }) });
      setLibrary((current) => current && { ...current, documents: current.documents.map((item) => item.id === pendingRename.id ? { ...item, name: result.name, title_zh: result.title_zh, title_en: result.title_en, category_id: result.category_id } : item) });
      setPendingRename(null);
    } catch (failure) { setModalError(errorMessage(failure)); }
    finally { setIsChanging(false); }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      if (event.key === "[" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setIsSidebarCollapsed((collapsed) => !collapsed);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return <main className={`documents-workspace ${isSidebarCollapsed ? "documents-sidebar-collapsed" : ""}`}>
    {isSidebarCollapsed && (
      <button
        type="button"
        className="document-sidebar-expand"
        data-sidebar-toggle="true"
        aria-expanded={false}
        aria-label={locale === "zh-CN" ? "展开文档列表" : "Expand document sidebar"}
        title={locale === "zh-CN" ? "展开文档列表 ([)" : "Expand sidebar ([)"}
        onClick={() => setIsSidebarCollapsed(false)}
      >
        <PanelLeftOpen size={17} aria-hidden="true" />
      </button>
    )}
    <aside className="document-sidebar" hidden={isSidebarCollapsed}>
      <div className="document-library-heading">
        <div><span className="reader-eyebrow">{t("你的学习资料")}</span><h1>{t("文档")}</h1></div>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span className="document-count">{documents.length}</span>
          <button
            type="button"
            className="icon-button"
            data-sidebar-toggle="true"
            aria-expanded={!isSidebarCollapsed}
            aria-label={locale === "zh-CN" ? "折叠文档列表" : "Collapse document sidebar"}
            title={locale === "zh-CN" ? "折叠文档列表 ([)" : "Collapse sidebar ([)"}
            onClick={() => setIsSidebarCollapsed(true)}
          >
            <PanelLeftClose size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="document-upload-zone" data-dragging={isDragging} onDragOver={(event) => { event.preventDefault(); if (!isReadOnly) setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={(event) => { event.preventDefault(); setIsDragging(false); void upload(Array.from(event.dataTransfer.files)); }}>
        <Upload size={23} /><button className="button button-primary" disabled={isReadOnly || isUploading} onClick={() => fileInput.current?.click()}>{t(isUploading ? "上传中…" : "上传文档")}</button>
        <p>{t(isReadOnly ? "测试用户只能浏览文档" : "拖入文件，收藏你的学习资料")}</p><span>PDF · DOC · DOCX · MD · TXT</span><small>{t("单份最大 30 MB")}</small>
        <input className="visually-hidden" tabIndex={-1} type="file" multiple accept=".pdf,.doc,.docx,.md,.txt" ref={fileInput} onChange={(event) => void upload(Array.from(event.target.files ?? []))} />
      </div>
      {uploadProgress && <p className="document-upload-progress" role="status">{uploadProgress}</p>}
      <ErrorNotice message={error} onRetry={() => void refresh().then(() => setError("")).catch((failure) => setError(errorMessage(failure)))} />
      {canCreateProblems && documents.length > 0 && <button className="button document-organize-button" type="button"
        onClick={() => setOrganizationScope(documents)}><Sparkles size={15} />{t("AI 整理全部文档")}</button>}
      <div className="document-filters"><label className="search-field"><Search size={15} /><input type="search" aria-label={t("搜索文档")} placeholder={t("搜索文档名称…")} value={query} onChange={(event) => setQuery(event.target.value)} /></label><select className="field" aria-label={t("文件类型")} value={format} onChange={(event) => setFormat(event.target.value)}><option value="">{t("全部类型")}</option>{["pdf", "doc", "docx", "md", "txt"].map((item) => <option key={item} value={item}>{item.toUpperCase()}</option>)}</select>
        <select className="field document-category-filter" aria-label={t("文档分类")} value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
          <option value="">{t("全部分类")}</option><option value="uncategorized">{t("未分类")}</option>
          {categories.map((category) => <option value={category.id} key={category.id}>{documentCategoryName(category, locale)}</option>)}
        </select>
      </div>
      <div className="document-list" aria-label={t("文档列表")}>
        {!library && !error && <p className="muted" role="status">{t("加载中…")}</p>}
        {library && !filtered.length && <div className="document-list-empty"><FolderOpen size={26} /><p>{t(documents.length ? "没有匹配的文档" : "还没有文档，上传第一份资料吧")}</p></div>}
        {filtered.map((item) => {
          const category = item.category_id && categoriesById.get(item.category_id);
          return <article className={`document-list-item ${item.id === selectedId ? "selected" : ""}`} key={item.id}>
          <button className="document-open" onClick={() => select(item)} aria-current={item.id === selectedId ? "true" : undefined}><span className={`document-format format-${item.format}`}><FileText size={21} /><small>{item.format.toUpperCase()}</small></span><span className="document-item-text"><strong title={item.name}>{documentTitle(item, locale)}</strong><span>{fileSize(item.size)} <span aria-hidden="true">·</span> {new Date(item.created_at).toLocaleDateString(locale)}</span>
          <span className="document-category-label">{category ? documentCategoryName(category, locale) : t("未分类")}</span>{item.last_opened_at && <small>{t(item.format === "pdf" || item.format === "doc" ? "上次读到第 {0} 页" : "最近阅读", item.page)}</small>}</span></button>
          {!isReadOnly && <div className="document-item-actions">
            {canCreateProblems && <button className="icon-button" type="button" aria-label={t("AI 整理 {0}", item.name)} title={t("AI 整理这份文档")} onClick={() => setOrganizationScope([item])}><Sparkles size={13} /></button>}
            <button className="icon-button" aria-label={t("编辑 {0}", item.name)} title={t("编辑文档资料")} onClick={() => editDocument(item)}><Pencil size={13} /></button><button className="icon-button danger" aria-label={t("删除 {0}", item.name)} title={t("删除")} onClick={() => { setPendingDelete(item); setModalError(""); }}><Trash2 size={13} /></button></div>}
        </article>;
        })}
      </div>
      <div className="document-storage"><span>{t("私人文档库")}</span><span>{fileSize(usedBytes)} / 500 MB</span><meter min={0} max={library?.quota_bytes ?? 500 * 1024 * 1024} value={usedBytes} aria-label={t("文档存储用量")} /></div>
    </aside>
    {selected ? <DocumentReader key={selected.id} document={selected} previews={previewCache.current} isReadOnly={isReadOnly} onProgress={rememberProgress}
      onCreateProblems={canCreateProblems ? setProblemSource : undefined} />
      : <section className="document-welcome"><div className="document-welcome-icon"><BookOpen size={45} strokeWidth={1.2} /></div><span className="reader-eyebrow">{t("给知识一个安静的角落")}</span><h2>{t("打开一份文档，开始专注阅读")}</h2><p>{t("论文、笔记、课程讲义，都可以放在这里。\n在左侧选择文档，或上传你的第一份学习资料。")}</p><div className="document-welcome-features"><span>{t("清晰排版")}</span><span>{t("自由缩放")}</span><span>{t("阅读进度")}</span></div></section>}
    {pendingDelete && <Modal title={t("删除文档")} onClose={() => setPendingDelete(null)} isBusy={isChanging}><p>{t("确定删除“{0}”吗？文件和阅读记录将被永久移除。", pendingDelete.name)}</p><ErrorNotice message={modalError} /><div className="modal-actions"><button className="button" disabled={isChanging} onClick={() => setPendingDelete(null)}>{t("取消")}</button><button className="button button-danger" disabled={isChanging} onClick={() => void remove()}><Trash2 size={14} />{t("删除")}</button></div></Modal>}
    {pendingRename && <Modal title={t("编辑文档资料")} onClose={() => setPendingRename(null)} isBusy={isChanging}><form className="form-stack" onSubmit={(event) => { event.preventDefault(); void rename(); }}><label className="form-label">{t("文件名称")}<input className="field" autoFocus required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="form-label">{t("中文显示名")}<input className="field" maxLength={200} value={titleChinese} onChange={(event) => setTitleChinese(event.target.value)} /></label>
      <label className="form-label">{t("英文显示名")}<input className="field" maxLength={200} value={titleEnglish} onChange={(event) => setTitleEnglish(event.target.value)} /></label>
      <label className="form-label">{t("文档分类")}<select className="field" value={editingCategory} onChange={(event) => setEditingCategory(event.target.value)}>
        <option value="">{t("未分类")}</option>{categories.map((category) => <option key={category.id} value={category.id}>{documentCategoryName(category, locale)}</option>)}
      </select></label>
      <ErrorNotice message={modalError} /><div className="modal-actions"><button className="button" type="button" disabled={isChanging} onClick={() => setPendingRename(null)}><X size={14} />{t("取消")}</button><button className="button button-primary" disabled={isChanging || !name.trim()}>{t("保存")}</button></div></form></Modal>}
    {organizationScope && <DocumentOrganizationAgent documents={organizationScope} onClose={() => setOrganizationScope(null)} onApplied={() => {
      setOrganizationScope(null);
      setError("");
      void refresh().catch((failure) => setError(errorMessage(failure)));
    }} />}
    {problemSource && <ProblemAgent source={problemSource} onClose={() => setProblemSource(null)} onImported={(report) => {
      setProblemSource(null);
      setImportReport(report);
      void refreshProblems().catch((failure) => setError(errorMessage(failure)));
    }} />}
    {importReport && <Modal title={t("题目已导入")} onClose={() => setImportReport(null)}>
      <p>{t("已导入 {0} 道题，跳过 {1} 道重复题。", importReport.added, importReport.skipped)}</p>
      <div className="modal-actions">
        <button className="button" type="button" onClick={() => setImportReport(null)}>{t("继续阅读")}</button>
        <Link className="button button-primary" href={importReport.study_plan ? `/study-plans/${importReport.study_plan.id}` : "/problems"}>
          {t(importReport.study_plan ? "打开题集" : "打开题库")}
        </Link>
      </div>
    </Modal>}
  </main>;
}
