"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowRight, BookOpen, Braces, ChartNoAxesColumn, Clock3, Database, GitBranch, Globe, Network, PanelsTopLeft, Play, Search, Sparkles } from "lucide-react";
import architecture from "@/lib/architecture-map.json";
import { useLanguage } from "@/lib/i18n";
import { studyPlanPath } from "@/lib/study-plans";

const icons = { gateway: Globe, web: PanelsTopLeft, api: Braces, database: Database,
  runner: Network, agents: Sparkles, daily: Clock3 };
const destinations: Record<string, { href: string; label: string }> = {
  web: { href: "/problems", label: "打开题库" },
  api: { href: "/architecture/database?domain=accounts", label: "查看账户数据" },
  database: { href: "/architecture/database", label: "查看数据库设计" },
  runner: { href: "/environments", label: "打开运行环境" },
  agents: { href: "/documents", label: "打开文档库" },
  daily: { href: "/daily", label: "打开每日见闻" },
};

type ArchitectureNode = typeof architecture.requestPath[number];

function ArchitectureChangelog() {
  const { t, locale } = useLanguage();
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const changes = architecture.changes.filter((change) => [change.date, change.problemKey, ...Object.values(change.title),
    ...Object.values(change.summary)].some((value) => value.toLocaleLowerCase().includes(search)));
  return <section className="architecture-changelog" id="changes">
    <div className="architecture-section-heading">
      <h2><GitBranch size={19} aria-hidden="true" />{t("最近的实现变更")}</h2>
      <label className="search-field architecture-change-search"><Search size={15} /><input type="search"
        aria-label={t("搜索实现变更")} placeholder={t("搜变更、技术或日期")} value={query}
        onChange={(event) => setQuery(event.target.value)} /></label>
    </div>
    <div className="architecture-change-list" tabIndex={0} aria-label={t("实现变更列表")}>
      {!changes.length && <p className="muted" role="status">{t("没有匹配的实现变更。")}</p>}
      {changes.map((change) => <article className="architecture-change" key={change.id}>
        <time dateTime={change.date}>{change.date}</time>
        <div><h3>{change.title[locale]}</h3><p>{change.summary[locale]}</p></div>
        <ArrowRight size={17} aria-hidden="true" />
        <Link className="architecture-change-link" prefetch={false} aria-label={t("练习：{0}", change.title[locale])}
          href={"/problems/" + encodeURIComponent(change.problemId) + "?returnTo=" + encodeURIComponent("/architecture#changes")} />
        <Link className="architecture-quality-link" href={"/architecture/quality?release=" + encodeURIComponent(change.id)} prefetch={false}>
          {locale === "zh-CN" ? "查看此版本实测" : "View this release’s measurements"}
        </Link>
      </article>)}
    </div>
  </section>;
}

export function ArchitectureOverview() {
  const { t, locale } = useLanguage();
  const search = useSearchParams();
  const [animationRun, setAnimationRun] = useState(0);
  const selectedId = search.get("node") ?? "api";
  const active = [...architecture.requestPath, ...architecture.services].find((node) => node.id === selectedId) ?? architecture.requestPath[2];

  const destination = destinations[active.id];

  function renderNode(node: ArchitectureNode) {
    const Icon = icons[node.id as keyof typeof icons];
    return <Link className="architecture-node" href={"/architecture?node=" + node.id} scroll={false}
      aria-current={node.id === active.id ? "location" : undefined} aria-controls="architecture-node-detail">
      <Icon size={21} strokeWidth={1.6} aria-hidden="true" />
      <span><strong>{node.name}</strong><small>{node.role[locale]}</small></span>
    </Link>;
  }

  return <main className="architecture-page">
    <div className="architecture-content">
      <header className="architecture-heading">
        <div><h1>{t("网站架构")}</h1><p>{t("从浏览器到数据、判题与 AI，点开节点查看它在 TorchCode 里负责什么。")}</p></div>
        <div className="architecture-heading-actions">
          <Link className="button" href="/architecture/standards"><Braces size={16} />{locale === "zh-CN" ? "标准与透明流程" : "Standards and transparency"}</Link>
          <Link className="button" href="/architecture/quality"><ChartNoAxesColumn size={16} />{locale === "zh-CN" ? "质量实测" : "Quality measurements"}</Link>
          <Link className="button" href="/architecture/database"><Database size={16} />{t("数据库设计")}</Link>
          <Link className="button" href="/problems"><ArrowLeft size={16} />{t("返回题库")}</Link>
        </div>
      </header>
      <blockquote className="architecture-motto">{locale === "zh-CN" ? "凡能被客观衡量的，就一定能被优化。" : "Anything that can be measured objectively can always be improved."}</blockquote>
      <section className="architecture-board" aria-label={t("TorchCode 架构图")}>
        <div className="architecture-flow">
          <div className="architecture-route-heading">
            <div className="architecture-flow-label"><Globe size={14} aria-hidden="true" />{t("浏览器请求")}</div>
            <button type="button" className="text-button" onClick={() => setAnimationRun((run) => run + 1)}><Play size={13} />{t("重播请求路径")}</button>
          </div>
          <ol className="architecture-route">
            {architecture.requestPath.map((node, index) => <li key={node.id}>
              {renderNode(node)}
              {index < architecture.requestPath.length - 1 && <span className="architecture-arrow" data-step={index} aria-hidden="true"><i key={animationRun} /><ArrowRight size={17} /></span>}
            </li>)}
          </ol>
          <div className="architecture-flow-label architecture-services-label"><ArrowDown size={14} aria-hidden="true" />{t("应用服务连接的数据与工具")}</div>
          <ul className="architecture-services">{architecture.services.map((node) => <li key={node.id}>{renderNode(node)}</li>)}</ul>
        </div>
        <div className="architecture-detail" id="architecture-node-detail" aria-live="polite">
          <div className="architecture-detail-content" key={active.id}>
          <span>{active.role[locale]}</span><h2>{active.name}</h2>
          <p>{active.description[locale]}</p>
          {active.paths.length > 0 && <div className="architecture-files" aria-label={t("代码位置")}>
            {active.paths.map((path) => <code key={path}>{path}</code>)}
          </div>}
          {destination && <Link className="architecture-node-link" href={destination.href}>{t(destination.label)}<ArrowRight size={16} /></Link>}
          </div>
        </div>
      </section>
      <ArchitectureChangelog />
      <Link className="architecture-course" href={studyPlanPath(architecture.coursePlanId)}>
        <BookOpen size={22} aria-hidden="true" /><span>{t("从零搭建 TorchCode")}</span><ArrowRight size={17} aria-hidden="true" />
      </Link>
    </div>
  </main>;
}
