"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Check, Copy, ExternalLink, KeyRound, Search } from "lucide-react";
import { api, apiResponse, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { SCOPE_LABELS, type Wish } from "@/lib/wishlist-types";
import { ErrorNotice, Modal } from "./ui";
import styles from "./wish-review.module.css";

const sharingLabels = {
  selected: "指定许愿",
  latest: "仅最新许愿",
  all: "所有当前和未来许愿",
} as const;

type SharingMode = keyof typeof sharingLabels;

type Grant = {
  id: string;
  label: string;
  expires_at: number;
  wish_ids: string[];
  mode: SharingMode;
};

type IssuedGrant = Grant & { token: string };

export function WishReviewAccess({ wishes, onClose }: { wishes: Wish[]; onClose: () => void }) {
  const { t, locale } = useLanguage();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [label, setLabel] = useState("");
  const [days, setDays] = useState(30);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set<string>());
  const [mode, setMode] = useState<SharingMode>("selected");
  const [issued, setIssued] = useState<IssuedGrant | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pending, setPending] = useState(true);
  const [copied, setCopied] = useState<"key" | "url" | null>(null);
  const [testedCount, setTestedCount] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const search = query.trim().toLowerCase();
  const availableWishes = wishes.filter((wish) => wish.status !== "draft")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
  const matchingWishes = availableWishes.filter((wish) => [wish.title, wish.scope, t(SCOPE_LABELS[wish.scope])]
    .some((term) => term.toLowerCase().includes(search)));
  const allMatchingSelected = matchingWishes.every((wish) => selected.has(wish.id));
  const formatTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const endpoint = new URL("/api/wish-review", window.location.origin).href;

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
    setCopied(null);
    setTestedCount(null);
    const selection = { mode, wish_ids: mode === "selected" ? [...selected] : [] };
    try {
      if (editingId) {
        const grant = await api<Grant>(`/wishes/review-access/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify(selection),
        });
        setGrants((current) => current.map((existing) => existing.id === grant.id ? grant : existing));
        setEditingId(null);
      } else {
        const { token, ...grant } = await api<IssuedGrant>("/wishes/review-access", {
          method: "POST",
          body: JSON.stringify({ label: label.trim(), expires_in_days: days, ...selection }),
        });
        setGrants((current) => [grant, ...current]);
        setIssued({ ...grant, token });
        setLabel("");
      }
      setSelected(new Set());
      setMode("selected");
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  function editSelection(grant: Grant) {
    setIssued(null);
    setEditingId(grant.id);
    setMode(grant.mode);
    const grantedIds = new Set(grant.wish_ids);
    setSelected(new Set(availableWishes.filter((wish) => grantedIds.has(wish.id)).map((wish) => wish.id)));
    setQuery("");
    setError("");
  }

  function cancelEditing() {
    setEditingId(null);
    setSelected(new Set());
    setMode("selected");
  }

  function toggleWish(wishId: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(wishId);
      else next.delete(wishId);
      return next;
    });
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

  async function copy(kind: "key" | "url", value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
    } catch (error) {
      setError(errorMessage(error));
    }
  }

  async function testKey(key: string) {
    setTesting(true);
    setTestedCount(null);
    setError("");
    try {
      const response = await fetch(endpoint, {
        headers: { "X-API-Key": key }, credentials: "omit", cache: "no-store", redirect: "error",
      });
      if (!response.ok) {
        setError(response.status === 401 ? "审阅密钥无效或已过期。" : "无法加载共享许愿。");
        return;
      }
      const result: { wishes: unknown[] } = await response.json();
      setTestedCount(result.wishes.length);
    } catch {
      setError("无法加载共享许愿。");
    } finally {
      setTesting(false);
    }
  }

  return (
    <Modal title={t("许愿池 API 密钥")} onClose={onClose} isBusy={pending || testing} wide className={styles.modal}>
      <div className={styles.panel}>
        <div className={styles.intro}>
          <p>{t("为 Muse 或其他工具创建只读密钥。")}</p>
          <a className="text-button" href="/wish-review" target="_blank" rel="noreferrer">
            {t("查看审阅页面")} <ExternalLink size={14} aria-hidden="true" />
          </a>
        </div>
        <ErrorNotice message={error} />
        {issued && (
          <section className={styles.issued} aria-labelledby="issued-wish-key">
            <h3 id="issued-wish-key"><KeyRound size={16} aria-hidden="true" /> {issued.label}</h3>
            <p>{t("仅在此处显示一次。请将密钥存入连接器的私密凭证字段。")}</p>
            <input className="field" aria-label={t("审阅密钥")} type="password" readOnly value={issued.token} autoComplete="off" />
            <div className={styles.actions}>
              <button type="button" className="text-button" disabled={testing} onClick={() => setIssued(null)}>{t("完成")}</button>
              <button type="button" className="button" disabled={testing} onClick={() => void testKey(issued.token)}>
                {t(testing ? "正在测试连接…" : "测试连接")}
              </button>
              <button type="button" className="button button-primary" onClick={() => void copy("key", issued.token)}>
                {copied === "key" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                {t(copied === "key" ? "密钥已复制" : "复制 API 密钥")}
              </button>
            </div>
            {testedCount !== null && <p className={styles.connectionStatus} role="status">
              <Check size={16} aria-hidden="true" /> {t("连接成功，可读取 {0} 条许愿。", testedCount)}
            </p>}
          </section>
        )}
        {!issued && <form onSubmit={(event) => void save(event)} className={styles.editor}>
          <div className={styles.scope}>
            <label className={styles.label}>
              {t("共享范围")}
              <select className="field" value={mode} disabled={pending} onChange={(event) => setMode(event.target.value as SharingMode)}>
                <option value="selected">{t(sharingLabels.selected)}</option>
                <option value="latest">{t(sharingLabels.latest)}</option>
                <option value="all">{t(sharingLabels.all)}</option>
              </select>
            </label>
            {mode !== "selected" && <p>{t(mode === "latest"
              ? "每次读取时返回最新创建的非草稿许愿。"
              : "每次读取时返回所有非草稿许愿，包括之后新增的许愿。")}</p>}
          {mode === "selected" && <fieldset className={styles.selection}>
            <legend>{t("选择要共享的许愿")} · {selected.size}</legend>
            <div className={styles.search}>
              <Search size={16} aria-hidden="true" />
              <input className="field" type="search" aria-label={t("搜索许愿标题或模块…")} placeholder={t("搜索许愿标题或模块…")}
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </div>
            <div className={styles.selectionActions}>
              <small>{t("最近更新")}</small>
              <button type="button" className="text-button" disabled={pending || allMatchingSelected}
                onClick={() => setSelected((current) => new Set([...current, ...matchingWishes.map((wish) => wish.id)]))}>
                {t(search ? "全选当前列表" : "全选")}
              </button>
              <button type="button" className="text-button" disabled={pending || !selected.size}
                onClick={() => setSelected(new Set())}>
                {t("清空选择")}
              </button>
            </div>
            <div className={styles.choices}>
              {matchingWishes.length === 0 && !pending && <p>{t("没有匹配的许愿。")}</p>}
              {matchingWishes.map((wish) => (
                <div key={wish.id} className={styles.choice}>
                  <label>
                    <input type="checkbox" checked={selected.has(wish.id)} disabled={pending}
                      onChange={(event) => toggleWish(wish.id, event.target.checked)} />
                    <span>{wish.title}</span>
                  </label>
                  <time dateTime={wish.updated_at}>{formatTime.format(new Date(wish.updated_at))}</time>
                </div>
              ))}
            </div>
          </fieldset>}
          </div>
          <div className={styles.settings}>
            <h3>{editingId ? grants.find((grant) => grant.id === editingId)?.label : t("新建 API 密钥")}</h3>
            {!editingId && <>
              <label className={styles.label}>
                {t("密钥名称")}
                <input className="field" value={label} placeholder="Muse" onChange={(event) => setLabel(event.target.value)} required maxLength={80} />
              </label>
              <label className={styles.label}>
                {t("密钥有效期（天）")}
                <input className="field" type="number" required min={1} max={90} value={days}
                  onChange={(event) => setDays(Number(event.target.value))} />
              </label>
            </>}
            <div className={styles.actions}>
              {editingId && <button type="button" className="button" disabled={pending} onClick={cancelEditing}>{t("取消")}</button>}
              <button className="button button-primary" type="submit" disabled={pending || testing || (mode === "selected" && !selected.size) || (!editingId && !label.trim())}>
                {t(editingId ? "保存共享范围" : "创建 API 密钥")}
              </button>
            </div>
          </div>
        </form>}
        <section className={styles.connector} aria-labelledby="wish-connector">
          <h3 id="wish-connector">{t("连接设置")}</h3>
          <div className={styles.endpoint}>
            <code>GET {endpoint}</code>
            <button type="button" className="text-button" onClick={() => void copy("url", endpoint)}>
              {copied === "url" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {t(copied === "url" ? "地址已复制" : "复制地址")}
            </button>
          </div>
          <p>{t("凭证请求头")} <code>X-API-Key</code> · {t("也支持")} <code>Authorization: Bearer &lt;key&gt;</code></p>
        </section>
        {grants.length > 0 && <section aria-labelledby="active-wish-keys">
          <h3 id="active-wish-keys">{t("有效密钥")}</h3>
          <ul className={styles.grants}>
            {grants.map((grant) => (
              <li key={grant.id}>
                <div>
                  <strong>{grant.label}</strong>
                  <small>{grant.mode === "selected" ? t("共享 {0} 条许愿", grant.wish_ids.length) : t(sharingLabels[grant.mode])} · {t("有效期至 {0}", new Date(grant.expires_at * 1000).toLocaleDateString(locale))}</small>
                </div>
                <div className={styles.actions}>
                  <button type="button" className="text-button" disabled={pending || testing} onClick={() => editSelection(grant)}>
                    {t("编辑共享范围")}
                  </button>
                  <button type="button" className="text-button" disabled={pending || testing} onClick={() => void revoke(grant.id)}>
                    {t("撤销审阅权限")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>}
      </div>
    </Modal>
  );
}
