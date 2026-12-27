"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowRight, Database, ExternalLink, KeyRound, Layers, Table2 } from "lucide-react";
import schema from "@/lib/database-design.json";
import benchmark from "@/lib/database-benchmark.json";
import { useLanguage } from "@/lib/i18n";

const databaseNames: Record<string, string> = { workspace: "学习工作区", accounts: "账户数据库", primary: "主工作区" };
const benchmarkNames: Record<string, [string, string]> = {
  "problem-point": ["单题查询", "Problem lookup"], "session-point": ["会话查询", "Session lookup"],
  "category-list": ["分类题目", "Category list"], "document-list": ["文档列表", "Document list"],
  "blob-64k": ["文件分段 64 KiB", "64 KiB file range"],
};

function schemaPath(domain: string, table?: string) {
  const search = new URLSearchParams({ domain });
  if (table) search.set("table", table);
  return "/architecture/database?" + search.toString();
}

export function DatabaseOverview() {
  const { t, locale } = useLanguage();
  const search = useSearchParams();
  const active = schema.domains.find((domain) => domain.id === search.get("domain")) ?? schema.domains[0];
  const table = active.tables.find(([name]) => name === search.get("table")) ?? active.tables[0];
  const relations = active.relations.filter((relation) => relation.from === table[0] || relation.to === table[0]);

  return <main className="architecture-page">
    <div className="architecture-content">
      <header className="architecture-heading">
        <div><Link className="architecture-back" href="/architecture?node=database"><ArrowLeft size={15} />{t("网站架构")}</Link>
          <h1>{t("数据库设计")}</h1>
          <p>{locale === "zh-CN" ? "独立 SQLite 工作区存储账户、题库、进度、项目、文档与涂鸦批注（已退役废弃的 LadybugDB 主题图谱）。" :
            "Isolated SQLite databases store accounts, problems, progress, projects, documents, and drawing annotations (legacy LadybugDB topic graph retired)."}</p></div>
        <a className="button" href="https://dbxio.com/cn" target="_blank" rel="noreferrer">DBX<ExternalLink size={15} /></a>
      </header>
      <section className="database-evaluation" id="standards" aria-labelledby="database-standards-heading">
        <h2 id="database-standards-heading">{locale === "zh-CN" ? "数据库评测标准 · v1" : "Database evaluation · v1"}</h2>
        <p>{locale === "zh-CN" ? "先验收数据完整性、账户隔离、事务、恢复与迁移，再分别优化各项性能。未测项保持未测。" :
          "Verify integrity, account isolation, transactions, recovery, and migrations, then improve each performance metric. Unmeasured checks remain unmeasured."}</p>
        <div className="database-standard-sources">
          {[ ["SQLite", "https://sqlite.org/pragma.html#pragma_integrity_check"], ["YCSB", "https://github.com/brianfrankcooper/YCSB/wiki/Core-Workloads"],
            ["TPC", "https://www.tpc.org/tpc_documents_current_versions/current_specifications5.asp"], ["LDBC", "https://ldbcouncil.org/benchmarks/snb/"] ].map(([name, url]) =>
            <a key={name} href={url} target="_blank" rel="noreferrer">{name}<ExternalLink size={12} /></a>)}
        </div>
        <p>{locale === "zh-CN" ? `${benchmark.date} · ${benchmark.databases} 个数据库副本 · 完整性、外键及备份恢复摘要${benchmark.integrity_passed ? "通过" : "失败"}。` :
          `${benchmark.date} · ${benchmark.databases} database copies · Integrity, foreign keys, and backup restore digest ${benchmark.integrity_passed ? "passed" : "failed"}.`}</p>
        <div className="database-benchmark-scroll"><table>
          <thead><tr><th>{locale === "zh-CN" ? "热缓存单连接" : "Warm cache · one connection"}</th><th>P95 (ms)</th>
            <th>{locale === "zh-CN" ? "目标 (ms)" : "Target (ms)"}</th></tr></thead>
          <tbody>{benchmark.results.map((result) => <tr key={result.id}>
            <th scope="row">{benchmarkNames[result.id]?.[locale === "zh-CN" ? 0 : 1] ?? result.id}</th>
            <td>{result.p95_ms.toFixed(3)}</td><td>≤ {result.target_p95_ms}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="muted">{locale === "zh-CN" ? `${benchmark.runs} 次采样 · SQLite ${benchmark.sqlite} · Python ${benchmark.python} · ${benchmark.logical_cpus} 逻辑 CPU。仅服务端副本查询，不含网络。隔离、故障、迁移、并发、容量矩阵与图查询尚未完整评测；上述目标为本站工程目标。` :
          `${benchmark.runs} samples · SQLite ${benchmark.sqlite} · Python ${benchmark.python} · ${benchmark.logical_cpus} logical CPUs. Server copy queries only, excluding network. Isolation, fault injection, migrations, concurrency, scale, and graph queries are not fully evaluated. Targets are site engineering goals.`}</p>
        <h3>{locale === "zh-CN" ? "并发混合负载 · 首轮" : "Concurrent mixed workload · initial run"}</h3>
        <p>{locale === "zh-CN" ? `10,000 道合成题 · 5 个并发连接 · 60 秒 · 95% 读取 / 5% 写入 · ${benchmark.mixed.throughput_per_second.toFixed(0)} 次操作/秒 · ${benchmark.mixed.failures} 次错误。` :
          `10,000 synthetic problems · 5 connections · 60 seconds · 95% reads / 5% writes · ${benchmark.mixed.throughput_per_second.toFixed(0)} operations/s · ${benchmark.mixed.failures} errors.`}</p>
        <div className="database-benchmark-scroll"><table>
          <thead><tr><th>{locale === "zh-CN" ? "操作" : "Operation"}</th><th>P50 (ms)</th><th>P95 (ms)</th><th>P99 (ms)</th><th>{locale === "zh-CN" ? "成功数" : "Successes"}</th></tr></thead>
          <tbody>{(["reads", "writes"] as const).map((kind) => <tr key={kind}>
            <th>{kind === "reads" ? (locale === "zh-CN" ? "读取" : "Reads") : (locale === "zh-CN" ? "事务写入" : "Transactional writes")}</th>
            <td>{benchmark.mixed[kind].p50_ms.toFixed(3)}</td><td>{benchmark.mixed[kind].p95_ms.toFixed(3)}</td>
            <td>{benchmark.mixed[kind].p99_ms.toFixed(3)}</td><td>{benchmark.mixed[kind].count.toLocaleString(locale)}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="muted">{locale === "zh-CN" ? "提交计数、回滚、完整性与外键核对通过。WAL / synchronous=FULL；这是一组服务端合成 SQL 测试，不含网络与应用开销，也不是官方 YCSB 成绩。尚未覆盖完整容量矩阵、故障恢复与图负载，不能据此宣称全面达标。" :
          "Commit counts, rollback, integrity, and foreign keys passed. WAL / synchronous=FULL. This is a server-side synthetic SQL test, excluding network and application overhead, not an official YCSB result. Capacity, fault recovery, and graph workloads remain incomplete."}</p>
      </section>
      <section className="database-boundaries" aria-label={t("数据库边界")}>
        <Link href={schemaPath("accounts")} scroll={false}><KeyRound size={20} /><span><strong>{t("账户数据库")}</strong><small>{t("用户身份、登录与会话")}</small></span></Link>
        <span className="database-boundary-arrow"><ArrowRight size={18} aria-hidden="true" /><span>{t("按账户选择")}</span></span>
        <Link href={schemaPath("documents")} scroll={false}><Database size={20} /><span><strong>{t("学习工作区")}</strong><small>{t("每个学习工作区使用独立 SQLite 文件")}</small></span></Link>
      </section>
      <nav className="database-domains" aria-label={t("数据模块")}>
        {schema.domains.map((domain) => <Link key={domain.id} href={schemaPath(domain.id)} scroll={false}
          aria-current={active.id === domain.id ? "page" : undefined}>{domain.label[locale === "zh-CN" ? "zh-CN" : "en"]}</Link>)}
      </nav>
      <section className="architecture-board database-board" aria-label={t("数据表关系")}>
        <div className="architecture-flow database-flow" key={active.id}>
          <div className="architecture-flow-label"><Layers size={16} />{t(databaseNames[active.database])}</div>
          <h2>{active.label[locale === "zh-CN" ? "zh-CN" : "en"]}</h2>
          <p>{active.summary[locale === "zh-CN" ? "zh-CN" : "en"]}</p>
          <ul className="database-tables">{active.tables.map(([name, fields]) => <li key={name}>
            <Link href={schemaPath(active.id, name)} scroll={false} aria-current={name === table[0] ? "page" : undefined}>
              <Table2 size={16} aria-hidden="true" /><strong>{name}</strong><small>{fields}</small>
            </Link>
          </li>)}</ul>
          {active.relations.length > 0 && <ul className="database-relations">{active.relations.map((relation) => <li key={relation.from + relation.to}>
            <Link href={schemaPath(active.id, relation.from)} scroll={false}>{relation.from}</Link>
            <span className="database-relation-arrow" data-kind={relation.kind}><ArrowRight size={14} aria-hidden="true" /></span>
            <Link href={schemaPath(active.id, relation.to)} scroll={false}>{relation.to}</Link>
            <small>{relation.kind === "graph" ? (locale === "zh-CN" ? "图关系" : "Graph relationship") :
              t(relation.kind === "foreign" ? "数据库外键" : relation.kind === "json" ? "JSON 引用" : "应用层关联")}</small>
          </li>)}</ul>}
        </div>
        <div className="architecture-detail">
          <div key={table[0]} className="architecture-detail-content" aria-live="polite">
            <span>{t("选中的数据表")}</span><h2>{table[0]}</h2><p><code>{table[1]}</code></p>
            {relations.map((relation) => <p className="database-relation-detail" key={relation.from + relation.to}>{relation.label[locale === "zh-CN" ? "zh-CN" : "en"]}</p>)}
          </div>
        </div>
      </section>
      <section className="architecture-changelog" id="roadmap">
        <div className="architecture-section-heading"><h2><ArrowDown size={19} />{t("数据库演进计划")}</h2></div>
        {schema.roadmap.map((item) => <article className="architecture-change" key={item.title.en}>
          <span className="database-stage" data-stage={item.stage}>{t(item.stage === "live" ? "已上线" : item.stage === "next" ? "下一阶段" : "按需推进")}</span>
          <div><h3>{item.title[locale === "zh-CN" ? "zh-CN" : "en"]}</h3><p>{item.description[locale === "zh-CN" ? "zh-CN" : "en"]}</p></div>
        </article>)}
      </section>
    </div>
  </main>;
}
