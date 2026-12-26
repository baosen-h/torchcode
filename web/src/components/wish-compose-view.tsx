"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Paperclip, Upload } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import {
  fileSize,
  PRIORITY_LABELS,
  SCOPE_LABELS,
  SCOPES,
  SPEC_TEMPLATE,
  uploadAttachment,
  type NewWishScope,
  type WishlistSnapshot,
} from "@/lib/wishlist-types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./primitives";

export function WishComposeView({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (data: WishlistSnapshot) => void;
}) {
  const { t } = useLanguage();
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState<NewWishScope>("auto");
  const [priority, setPriority] = useState("3");
  const [spec, setSpec] = useState("");
  const [pin, setPin] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [created, setCreated] = useState<WishlistSnapshot | null>(null);
  const createdId = useRef("");
  const publicationStatus = useRef<"draft" | "ready">("ready");
  const attachmentInput = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");

  function addFiles(incoming: File[]) {
    if (
      files.length + incoming.length > 12 ||
      incoming.some((file) => file.size > 8 * 1024 * 1024)
    ) {
      setError(t("每个附件最多 8 MB，每条许愿最多 12 个附件。"));
      return;
    }
    setFiles((current) => [...current, ...incoming]);
    setError("");
  }

  async function submit(status: "draft" | "ready") {
    if (!title.trim()) {
      setError(t("请先填写标题。"));
      return;
    }
    setIsBusy(true);
    setError("");
    const finalStatus = created ? publicationStatus.current : status;
    publicationStatus.current = finalStatus;
    try {
      let data = created;
      if (!data)
        data = await api<WishlistSnapshot>("/wishes", {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            spec_md: spec,
            scope,
            priority: Number(priority),
            status: "draft",
            pin: pin || target,
          }),
        });
      setCreated(data);
      if (!createdId.current) {
        createdId.current = data.created_wish_id ?? "";
      }
      if (!createdId.current) throw new Error(t("操作失败，请重试。"));
      for (let index = 0; index < files.length; index += 1) {
        data = await uploadAttachment(createdId.current, files[index]);
        setFiles(files.slice(index + 1));
        setCreated(data);
      }
      data = await api<WishlistSnapshot>(`/wishes/${createdId.current}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: finalStatus,
          target_execution: target && finalStatus === "ready",
        }),
      });
      toast.success(
        finalStatus === "draft" ? t("已存为草稿") : t("已提交，等待 Agent 自动处理"),
      );
      onCreated({ ...data, created_wish_id: createdId.current });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <section className="wishlist-compose-view" aria-label={t("新建许愿")}>
      <div className="wishlist-compose-topbar">
        <button
          type="button"
          className="wishlist-compose-back"
          disabled={isBusy}
          onClick={() =>
            created
              ? onCreated({ ...created, created_wish_id: createdId.current })
              : onCancel()
          }
        >
          <ArrowLeft size={15} />
          {t("返回许愿列表")}
        </button>
      </div>
      <div
        className="wishlist-compose-card wishlist-new"
        onPaste={(event) => {
          if (isBusy || created) return;
          const pasted = Array.from(event.clipboardData.items)
            .filter((item) => item.type.startsWith("image/"))
            .map((item) => item.getAsFile())
            .filter((file): file is File => Boolean(file));
          if (pasted.length) {
            event.preventDefault();
            addFiles(pasted);
          }
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files"))
            event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          if (!isBusy && !created)
            addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <div className="wishlist-compose-head">
          <h1>{t("新建许愿")}</h1>
          <p>{t("写清现状与期望体验，分类将由系统自动识别。")}</p>
        </div>
        <fieldset
          className="wishlist-new-fields"
          disabled={isBusy || Boolean(created)}
        >
          <label className="form-label">
            {t("一句话想法或想要的感受")}
            <input
              className="field wishlist-compose-title-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={t("例如：题库页加一个「按模型筛选」下拉")}
              maxLength={120}
            />
          </label>
          <label className="form-label">
            {t("补充细节 / 期望感觉（可选）")}
            <textarea
              className="field wishlist-spec-input wishlist-compose-textarea"
              value={spec}
              onChange={(event) => setSpec(event.target.value)}
              placeholder={t("描述现在哪里不好用，或改完后你希望是什么体验…")}
              rows={7}
            />
          </label>
          <button
            type="button"
            className="wishlist-compose-dropzone"
            onClick={() => attachmentInput.current?.click()}
          >
            <span className="wishlist-compose-dropzone-icon" aria-hidden="true">
              <Upload size={17} />
            </span>
            <span className="wishlist-compose-dropzone-copy">
              <strong>{t("点击上传，或直接 Ctrl+V 粘贴截图 / 拖拽文件")}</strong>
              <small>{t("支持图片、日志与 JSON · 单文件最大 8 MB")}</small>
            </span>
          </button>
          <input
            ref={attachmentInput}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
          <details className="wishlist-compose-advanced">
            <summary>
              <ChevronRight size={14} className="wishlist-advanced-caret" aria-hidden="true" />
              <span>{t("高级选项")}</span>
              <small>{t("分类 · 优先级 · 置顶（默认自动识别）")}</small>
            </summary>
            <div className="wishlist-advanced-body">
              <div className="wishlist-new-row">
                <label className="form-label">
                  {t("范围")}
                  <Select
                    value={scope}
                    onValueChange={(value) => setScope(value as NewWishScope)}
                  >
                    <SelectTrigger className="wishlist-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">
                        {t("自动识别分类（推荐）")}
                      </SelectItem>
                      {SCOPES.map((item) => (
                        <SelectItem key={item} value={item}>
                          {t(SCOPE_LABELS[item])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="form-label">
                  {t("优先级")}
                  <Select value={priority} onValueChange={setPriority}>
                    <SelectTrigger className="wishlist-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {["1", "2", "3", "4", "5"].map((item) => (
                        <SelectItem key={item} value={item}>
                          {t(PRIORITY_LABELS[item])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
              </div>
              <div className="wishlist-new-actions">
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => setSpec(SPEC_TEMPLATE)}
                >
                  {t("填入模板")}
                </button>
                <label className="wishlist-checkbox">
                  <input
                    type="checkbox"
                    checked={pin}
                    onChange={(event) => setPin(event.target.checked)}
                  />
                  <span>{t("创建后置顶")}</span>
                </label>
                <label className="wishlist-checkbox">
                  <input
                    type="checkbox"
                    checked={target}
                    onChange={(event) => setTarget(event.target.checked)}
                  />
                  <span>{t("创建后置顶并指定执行")}</span>
                </label>
              </div>
            </div>
          </details>
        </fieldset>
        {files.length > 0 && (
          <div aria-label={t("待上传附件")} className="wishlist-pending-files">
            {files.map((file, index) => (
              <div key={`${file.name}-${index}`}>
                <Paperclip size={12} />
                <span>
                  {file.name} · {fileSize(file.size)}
                </span>
                <button
                  type="button"
                  className="text-button"
                  disabled={isBusy}
                  aria-label={t("移除附件")}
                  onClick={() =>
                    setFiles((current) =>
                      current.filter((_, position) => position !== index),
                    )
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {error && (
          <p className="wishlist-error" role="alert">
            {error}
          </p>
        )}
        <div className="wishlist-compose-actions">
          <button
            type="button"
            className="button"
            onClick={() =>
              created
                ? onCreated({ ...created, created_wish_id: createdId.current })
                : onCancel()
            }
            disabled={isBusy}
          >
            {t("取消")}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => void submit("draft")}
            disabled={isBusy || Boolean(created)}
          >
            {t("存为草稿")}
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={() => void submit("ready")}
            disabled={isBusy}
          >
            {t(created ? "继续发布" : "提交给 Agent")}
          </button>
        </div>
      </div>
    </section>
  );
}
