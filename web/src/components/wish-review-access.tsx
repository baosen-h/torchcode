"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, apiResponse, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { Wish } from "@/lib/wishlist-types";
import { ErrorNotice, Modal } from "./ui";
import styles from "./wish-review.module.css";

type Grant = {
  id: string;
  label: string;
  expires_at: number;
  wish_ids: string[];
};

type IssuedGrant = Grant & { token: string };

export function WishReviewAccess({ wishes, onClose }: { wishes: Wish[]; onClose: () => void }) {
  const { t, locale } = useLanguage();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [label, setLabel] = useState("");
  const [days, setDays] = useState(30);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [issued, setIssued] = useState<IssuedGrant | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pending, setPending] = useState(true);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const availableWishes = wishes.filter((wish) => wish.status !== "draft");
  const matchingWishes = availableWishes.filter((wish) => wish.title.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => {
    const controller = new AbortController();
    api<{ grants: Grant[] }>("/wishes/review-access", { signal: controller.signal })
      .then(({ grants }) => {
        setGrants(grants);
        setPending(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(error));
        setPending(false);
      });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    setIssued(null);
    setCopied(false);
    try {
      if (editingId) {
        const grant = await api<Grant>(`/wishes/review-access/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({ wish_ids: selected }),
        });
        setGrants((current) => current.map((existing) => existing.id === grant.id ? grant : existing));
        setEditingId(null);
      } else {
        const { token, ...grant } = await api<IssuedGrant>("/wishes/review-access", {
          method: "POST",
          body: JSON.stringify({ label: label.trim(), expires_in_days: days, wish_ids: selected }),
        });
        setGrants((current) => [grant, ...current]);
        setIssued({ ...grant, token });
        setLabel("");
      }
      setSelected([]);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  function editSelection(grant: Grant) {
    setEditingId(grant.id);
    setSelected(availableWishes.filter((wish) => grant.wish_ids.includes(wish.id)).map((wish) => wish.id));
    setQuery("");
    setError("");
  }

  function cancelEditing() {
    setEditingId(null);
    setSelected([]);
  }

  async function revoke(id: string) {
    setPending(true);
    setError("");
    try {
      await apiResponse(`/wishes/review-access/${id}`, { method: "DELETE" });
      setGrants((current) => current.filter((grant) => grant.id !== id));
      if (issued?.id === id) setIssued(null);
      if (editingId === id) cancelEditing();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  async function copyKey() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopied(true);
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  return (
    <Modal title={t("审阅权限")} onClose={onClose} isBusy={pending}>
      <div className={styles.panel}>
        <ErrorNotice message={error} />
        {issued && (
          <div className={styles.issued}>
            <p>{t("审阅密钥只显示这一次。请通过安全渠道发送。")}</p>
            <label className={styles.label}>
              {t("审阅密钥")}
              <input className="field" readOnly value={issued.token} autoComplete="off" spellCheck={false} />
            </label>
            <button type="button" className="button" onClick={() => void copyKey()}>
              {t(copied ? "密钥已复制" : "复制审阅密钥")}
            </button>
          </div>
        )}
        {grants.length > 0 && (
          <ul className={styles.grants}>
            {grants.map((grant) => (
              <li key={grant.id}>
                <div>
                  <strong>{grant.label}</strong>
                  <small>{t("共享 {0} 条许愿", grant.wish_ids.length)} · {t("有效期至 {0}", new Date(grant.expires_at * 1000).toLocaleDateString(locale))}</small>
                </div>
                <div className={styles.actions}>
                  <button type="button" className="button" disabled={pending} onClick={() => editSelection(grant)}>
                    {t("编辑共享范围")}
                  </button>
                  <button type="button" className="button" disabled={pending} onClick={() => void revoke(grant.id)}>
                    {t("撤销审阅权限")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={(event) => void save(event)} className={styles.form}>
          {editingId && <strong>{t("编辑共享范围")} · {grants.find((grant) => grant.id === editingId)?.label}</strong>}
          <p>{t("仅共享选中许愿的标题、正文、分类和状态。")}</p>
          {!editingId && <div className={styles.fields}>
            <label className={styles.label}>
              {t("审阅者名称")}
              <input className="field" value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={80} />
            </label>
            <label className={styles.label}>
              {t("密钥有效期（天）")}
              <input className="field" type="number" required min={1} max={90} value={days}
                onChange={(event) => setDays(Number(event.target.value))} />
            </label>
          </div>}
          <fieldset className={styles.selection}>
            <legend>{t("选择要共享的许愿")} · {selected.length}</legend>
            <input className="field" type="search" aria-label={t("搜索许愿标题或模块…")} placeholder={t("搜索许愿标题或模块…")}
              value={query} onChange={(event) => setQuery(event.target.value)} />
            <div className={styles.choices}>
              {matchingWishes.map((wish) => (
                <label key={wish.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(wish.id)}
                    disabled={!selected.includes(wish.id) && selected.length >= 100}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelected((current) => checked ? [...current, wish.id] : current.filter((id) => id !== wish.id));
                    }}
                  />
                  <span>{wish.title}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className={styles.actions}>
            {editingId ? (
              <button type="button" className="button" disabled={pending} onClick={cancelEditing}>{t("取消")}</button>
            ) : (
              <a className="text-button" href="/wish-review">{t("查看审阅页面")}</a>
            )}
            <button className="button button-primary" type="submit" disabled={pending || !selected.length || (!editingId && !label.trim())}>
              {t(editingId ? "保存共享范围" : "签发审阅密钥")}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
