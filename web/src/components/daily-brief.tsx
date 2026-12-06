"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { studyPlanPath, studyProblemPath } from "@/lib/study-plans";
import { useLibrary } from "./library-provider";
import { LoadingState } from "./loading-state";
import { ErrorNotice } from "./ui";
import { BoundedSelect } from "./bounded-select";
import { DailySearch } from "./daily-search";
import { GenerationUsage } from "./generation-usage";

type Article = {
  source_id: string; section: "news" | "classic"; title: string; title_en: string;
  summary: string; summary_en: string; mechanism: string; mechanism_en: string;
  significance: string; significance_en: string; url: string; source: string;
  year: number | null; published: string | null; cover: string; task_id: string;
  image_url?: string; image_credit?: string; image_source?: string; illustration?: string;
  background?: string; background_en?: string; walkthrough?: string; walkthrough_en?: string;
  tradeoffs?: string; tradeoffs_en?: string; lesson_version?: number;
  revision_note?: string; revision_note_en?: string; previous_task_id?: string;
};
type Issue = { date: string; articles: Article[]; plan_id: string; practice_tasks: string[];
  publication?: { is_complete: boolean; target_per_section: number; counts: { news: number; classic: number }; retry_minutes: number;
    classic_runway?: { base_classics: number; total_slots: number; published_classics: number; unused_slots: number; runway_days: number };
    last_attempt?: { state: string; at: string; reason: string | null } | null } | null };

const coverSources: Record<string, string> = {
  "ai-1": "1677442136019-21780ecad995", "ai-2": "1518770660439-4636190af475", "ai-3": "1555255707-c07966088b7b",
  "code-1": "1461749280684-dccba630e2f6", "code-2": "1515879218367-8466d910aaa4", "code-3": "1558494949-ef010cbdcc31",
};
const Markdown = dynamic(() => import("./markdown-content").then((module) => module.MarkdownContent));

function LessonSection({ id, title, text }: { id: string; title: string; text: string }) {
  return <section id={id} className="brief-lesson-section">
    <h2>{title}</h2>
    <Markdown preserveHeading>{text}</Markdown>
  </section>;
}

function issuePath(date: string, article?: string) {
  return "/daily/" + encodeURIComponent(date) + (article ? "/" + encodeURIComponent(article) : "");
}

function ArticleCover({ article, className, priority = false }: { article: Article; className: string; priority?: boolean }) {
  const { t } = useLanguage();
  const isClassic = article.section === "classic";
  const fallback = Object.hasOwn(coverSources, article.cover) ? article.cover : "ai-1";
  const illustration = article.illustration && /^[a-z-]+$/.test(article.illustration) ? `/daily/illustrations/${article.illustration}.webp` : "";
  const preferred = (article.image_url?.startsWith("https://") ? article.image_url : "") || illustration;
  const [failed, setFailed] = useState(false);
  const source = preferred && !failed ? preferred : `/daily/${fallback}.jpg`;
  const credit = preferred && !failed ? article.image_credit : "Unsplash";
  const creditLink = article.image_source?.startsWith("https://") ? article.image_source : "";
  return <div className={`${className}${isClassic && source ? " brief-classic-image" : ""}`}>
    {/* Publisher covers are optional and have a local fallback. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {source && <img src={source} alt="" referrerPolicy="no-referrer" loading={priority ? "eager" : "lazy"} onError={() => setFailed(true)} />}
    {credit && className === "brief-article-photo" && <p className="brief-image-credit">{creditLink
      ? <a href={creditLink} target="_blank" rel="noreferrer">{t("配图 · {0}", credit)}<ArrowUpRight size={12} aria-hidden="true" /></a>
      : t("配图 · {0}", credit)}</p>}
  </div>;
}

function BriefArticle({ article, issue, practice }: { article: Article; issue: Issue; practice: React.ReactNode }) {
  const { t, locale } = useLanguage();
  const english = locale === "en";
  const title = english ? article.title_en : article.title;
  const lessons = [
    { id: "background", title: t("问题与背景"), text: english ? article.background_en : article.background },
    { id: "mechanism", title: t("它是怎么工作的"), text: english ? article.mechanism_en : article.mechanism },
    { id: "example", title: t("一步步看示例"), text: english ? article.walkthrough_en : article.walkthrough },
    { id: "tradeoffs", title: t("适用场景与局限"), text: english ? article.tradeoffs_en : article.tradeoffs },
  ];
  return <article className="brief-article">
    <Link href={issuePath(issue.date)} className="text-button brief-return"><ArrowLeft size={16} />{t("返回本期")}</Link>
    <header>
      <p className="brief-kicker">{article.section === "news" ? t("每日见闻") : t("技术回顾")} <span>·</span> {article.year ?? article.published}</p>
      <h1>{title}</h1>
      <p className="brief-lead">{english ? article.summary_en : article.summary}</p>
    </header>
    {article.revision_note && <p className="brief-revision-note">{english ? article.revision_note_en : article.revision_note}
      {article.previous_task_id && issue.practice_tasks.includes(article.previous_task_id) && <> <Link href={studyProblemPath(article.previous_task_id, issuePath(issue.date, article.source_id) + '#practice')}>{english ? 'Open earlier exercise' : '查看旧练习'}</Link></>}
    </p>}
    <figure><ArticleCover key={article.source_id} article={article} className="brief-article-photo" priority /></figure>
    {article.lesson_version && <nav className="brief-lesson-nav" aria-label={t("文章目录")}>
      {lessons.map(({ id, title, text }) => text && <a key={id} href={`#${id}`}>{title}</a>)}
      {practice && <a href="#practice">{t("随文练习")}</a>}
    </nav>}
    {(article.lesson_version ? lessons : [
      lessons[1],
      { id: "tradeoffs", title: t("为什么值得关注"), text: english ? article.significance_en : article.significance },
    ]).map(({ id, title, text }) => text && <LessonSection key={id} id={id} title={title} text={text} />)}
    {practice && <aside id="practice" className="brief-exercise"><BookOpen size={21} /><div><strong>{t("随文练习")}</strong>
      <p>{t(article.lesson_version ? "实现核心逻辑，运行测试，再对照参考题解。" : "用一道题检查对核心机制的理解。")}</p></div>{practice}</aside>}
    <a className="text-button brief-source" href={article.url} target="_blank" rel="noreferrer">{t("阅读原始来源")} · {article.source}<ArrowUpRight size={16} /></a>
  </article>;
}

export function DailyBrief({ requestedDate, articleId }: { requestedDate?: string; articleId?: string }) {
  const { t, locale } = useLanguage();
  const router = useRouter();
  const { account, refresh } = useLibrary();
  const [dates, setDates] = useState<string[] | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [position, setPosition] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const english = locale === "en";

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void api<{ dates: string[] }>("/daily", options).then(async ({ dates }) => {
      if (controller.signal.aborted) return;
      setDates(dates);
      const date = requestedDate ?? dates[0];
      if (date) setIssue(await api<Issue>("/daily/" + encodeURIComponent(date), options));
    }).catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, [requestedDate]);

  useEffect(() => {
    if (!issue || !articleId || window.location.hash !== "#practice") return;
    const frame = requestAnimationFrame(() => document.getElementById("practice")?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [issue, articleId]);

  async function addPractice(article?: Article) {
    if (!issue || isSaving) return;
    setIsSaving(true);
    setActionError("");
    try {
      await api(issuePath(issue.date) + "/practice", { method: "POST" });
      await refresh();
      router.push(article ? studyProblemPath(article.task_id, issuePath(issue.date, article.source_id) + '#practice') : studyPlanPath(issue.plan_id));
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setIsSaving(false);
    }
  }

  function practiceButton(article?: Article) {
    if (!issue || account?.role === "guest") return null;
    const hasPractice = article ? issue.practice_tasks.includes(article.task_id) : issue.practice_tasks.length > 0;
    const label = article ? "开始做题" : "打开本期题集";
    const icon = <ArrowUpRight size={16} aria-hidden="true" />;
    const buttonClass = "button button-primary";
    if (!hasPractice) return <button type="button" className={buttonClass} disabled={isSaving} onClick={() => void addPractice(article)}>
      {t(isSaving ? "处理中…" : article ? "加入题集并做题" : "加入我的题集")}{icon}
    </button>;
    const plan = studyPlanPath(issue.plan_id);
    return <Link className={buttonClass} href={article ? studyProblemPath(article.task_id, issuePath(issue.date, article.source_id) + '#practice') : plan}>{t(label)}{icon}</Link>;
  }

  if (error) return <main className="brief-workspace workspace-scroll"><ErrorNotice message={error} /><Link className="text-button" href="/daily">{t("返回最新一期")}</Link></main>;
  if (!issue) return <main className="brief-workspace workspace-scroll">{dates && !dates.length ? <><h1>{t("每日见闻")}</h1>
    <p>{t("首期见闻正在准备。每日上午 8 点发布（加州时间）。")}</p></> : <LoadingState />}</main>;

  if (articleId) {
    const article = issue.articles.find((entry) => entry.source_id === articleId);
    return <main className="brief-workspace workspace-scroll"><ErrorNotice message={actionError} />
      {article ? <BriefArticle article={article} issue={issue} practice={practiceButton(article)} /> :
        <Link className="text-button" href={issuePath(issue.date)}>{t("返回本期")}</Link>}
    </main>;
  }

  const news = issue.articles.filter((article) => article.section === "news");
  const classics = issue.articles.filter((article) => article.section === "classic");
  const primaryDuo = [
    news[0] ? { label: t("今日观察"), article: news[0] } : null,
    classics[0] ? { label: t("技术回顾"), article: classics[0] } : null,
  ].filter((entry): entry is { label: string; article: Article } => Boolean(entry));
  const archiveExtras = [...news.slice(1), ...classics.slice(1)];

  return <main className="brief-workspace workspace-scroll" tabIndex={0}>
    <header className="brief-masthead">
      <div>
        <p className="brief-kicker">
          {t("AI 与编程 · 每日 1 篇观察 + 1 篇技术回顾")}
          {issue.publication && !issue.publication.is_complete && (
            <span className="brief-updating-pill">
              {locale === "zh-CN"
                ? `更新中 ${issue.publication.counts.news + issue.publication.counts.classic}/${issue.publication.target_per_section * 2}`
                : `Updating ${issue.publication.counts.news + issue.publication.counts.classic}/${issue.publication.target_per_section * 2}`}
            </span>
          )}
        </p>
        <h1>{t("每日见闻")}</h1>
      </div>
      <div className="brief-masthead-actions">
        <div className="brief-archive"><span>{t("按日期回看")}</span>
          <BoundedSelect label={t("按日期回看")} value={issue.date} placeholder={t("输入日期搜索")}
            options={(dates ?? []).map((date) => ({ value: date, label: date }))} onChange={(date) => router.push(issuePath(date))} />
        </div>
        {practiceButton()}
      </div>
    </header>
    <ErrorNotice message={actionError} />
    <DailySearch />
    {primaryDuo.length > 0 && (
      <section className="brief-duo" aria-label={t("本期精选")}>
        {primaryDuo.map(({ label, article }) => (
          <Link prefetch={false} className="brief-feature-card" key={article.source_id} href={issuePath(issue.date, article.source_id)}>
            <ArticleCover article={article} className="brief-feature-cover" priority />
            <div className="brief-feature-body">
              <div className="brief-feature-meta">
                <span className="brief-section-tag">{label}</span>
                <span>{article.year ?? article.source}</span>
                <span>·</span>
                <span>{issue.date}</span>
              </div>
              <h2>{english ? article.title_en : article.title}</h2>
              <p>{english ? article.summary_en : article.summary}</p>
              <span className="brief-feature-cta">
                {t("阅读全文与随文练习")}
                <ArrowRight size={15} aria-hidden="true" />
              </span>
            </div>
          </Link>
        ))}
      </section>
    )}
    {archiveExtras.length > 0 && (
      <section className="brief-section brief-archive-extras">
        <header><h2>{t("本期其余内容")}</h2><span>{t("{0} 篇", archiveExtras.length)}</span></header>
        <div className="brief-grid">{archiveExtras.map((article) => <Link prefetch={false} className="brief-card"
          key={article.source_id} href={issuePath(issue.date, article.source_id)}>
          <ArticleCover article={article} className="brief-card-cover" />
          <div className="brief-card-content">
            <p className="brief-kicker">{article.section === "news" ? article.source : (article.year ?? t("技术回顾"))}</p>
            <h3>{english ? article.title_en : article.title}</h3>
            <p>{english ? article.summary_en : article.summary}</p>
            <ArrowRight size={17} aria-hidden="true" />
          </div>
        </Link>)}</div>
      </section>
    )}
    <footer className="brief-ops-footer">
      <p className="brief-schedule">{t("每日上午 8 点更新（加州时间）。")}</p>
      {issue.publication && !issue.publication.is_complete && <p className="brief-publication-status" role="status">
        {locale === "zh-CN" ? `本期持续更新中 · 本期观察 ${issue.publication.counts.news}/${issue.publication.target_per_section} · 技术回顾 ${issue.publication.counts.classic}/${issue.publication.target_per_section}。合格内容即时发布，每 ${issue.publication.retry_minutes} 分钟检查续补。` :
          `Updating · Developments ${issue.publication.counts.news}/${issue.publication.target_per_section} · Revisited ${issue.publication.counts.classic}/${issue.publication.target_per_section}. Verified articles publish immediately; pending work is checked every ${issue.publication.retry_minutes} minutes.`}
        {issue.publication.last_attempt?.reason === "provider_unavailable" && <span>{locale === "zh-CN" ?
          " 当前模型服务不可用或额度不足，待恢复后继续补齐。" : " The model service is unavailable or out of credit; supplements will resume when restored."}</span>}
        {issue.publication.last_attempt?.reason === "pool_exhausted" && <span>{locale === "zh-CN" ?
          " 经典题源槽位已耗尽，需扩充 classic 题源或新增专题切入点后自动续补。" : " Classic source pool exhausted; expand classics or revisit focuses to resume."}</span>}
        {issue.publication.last_attempt?.reason === "generation_budget" && <span>{locale === "zh-CN" ?
          " 已达到本期生成预算或重试上限，保留合格内容，等待排查。" : " Generation budget or retry limit reached; verified content is preserved for review."}</span>}
        {issue.publication.classic_runway && <span>{locale === "zh-CN" ?
          ` 经典题源余量 ${issue.publication.classic_runway.unused_slots} 槽位（约 ${issue.publication.classic_runway.runway_days} 天）。` :
          ` Classic pool runway: ${issue.publication.classic_runway.unused_slots} slots (~${issue.publication.classic_runway.runway_days} days).`}</span>}
        {issue.publication.last_attempt && <span>{locale === "zh-CN" ? " 最近检查：" : " Last check: "}{new Date(issue.publication.last_attempt.at).toLocaleString(locale)}</span>}
      </p>}
      {account?.role === "owner" && <GenerationUsage key={issue.date} date={issue.date} />}
    </footer>
  </main>;
}

