"use client";

import { useState, type FormEvent } from "react";
import { useLanguage } from "@/lib/i18n";
import styles from "./wish-review.module.css";

type SharedWish = {
  id: string;
  title: string;
  spec_md: string;
  scope: string;
  status: string;
  updated_at: string;
};

export function WishReviewView() {
  const { t, locale } = useLanguage();
  const [key, setKey] = useState("");
  const [wishes, setWishes] = useState<SharedWish[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const formatTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/wish-review", {
        headers: { "X-API-Key": key.trim() },
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
      });
      if (!response.ok) {
        setError(response.status === 401 ? "审阅密钥无效或已过期。" : "无法加载共享许愿。");
        return;
      }
      const result: { wishes: SharedWish[] } = await response.json();
      setWishes(result.wishes);
      setKey("");
    } catch {
      setError("无法加载共享许愿。");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className={styles.page} data-tc-route="/wish-review">
      <h1>{t("许愿审阅")}</h1>
      {wishes === null ? (
        <form onSubmit={(event) => void open(event)} className={styles.form}>
          <label className={styles.label}>
            {t("审阅密钥")}
            <input className="field" type="password" autoComplete="off" required value={key} placeholder="tc_review_…"
              onChange={(event) => setKey(event.target.value)} />
          </label>
          {error && <p role="alert">{t(error)}</p>}
          <div className={styles.actions}>
            <button type="submit" className="button button-primary" disabled={pending || !key.trim()}>
              {t("打开共享许愿")}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className={styles.actions}>
            <a className="text-button" href="https://github.com/baosen-h/torchcode" rel="noreferrer">TorchCode GitHub</a>
            <button type="button" className="button" onClick={() => setWishes(null)}>{t("锁定审阅")}</button>
          </div>
          {wishes.length === 0 && <p>{t("暂无可审阅的许愿。")}</p>}
          {wishes.map((wish) => (
            <article key={wish.id} className={styles.wish}>
              <h2>{wish.title}</h2>
              <small>
                {wish.id} · {wish.scope} · {wish.status} ·{" "}
                <time dateTime={wish.updated_at} title={t("最近更新")}>{formatTime.format(new Date(wish.updated_at))}</time>
              </small>
              {wish.spec_md && <pre>{wish.spec_md}</pre>}
            </article>
          ))}
        </>
      )}
    </main>
  );
}
