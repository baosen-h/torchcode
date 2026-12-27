"use client";

import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { Tip } from "./primitives-tooltip";

export type ProblemQualityCheck = {
  id: string;
  label_zh: string;
  label_en: string;
  ok: boolean;
};

export type ProblemQualityReport = {
  passed: number;
  total: number;
  ok: boolean;
  checks: ProblemQualityCheck[];
  missing_zh: string[];
  missing_en: string[];
};

export type PackQualitySummary = {
  total_problems: number;
  passed_problems: number;
  all_ok: boolean;
  issue_count: number;
  repair_prompt: string;
};

export function QualitySummaryBanner({ summary }: { summary?: PackQualitySummary | null }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);

  if (!summary || summary.total_problems <= 0) return null;

  async function copyRepair() {
    if (!summary?.repair_prompt) return;
    try {
      await navigator.clipboard.writeText(summary.repair_prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className={`quality-health-bar ${summary.all_ok ? "is-ok" : "is-warn"}`}
      role="status"
      aria-label={t("题面与题解质量体检")}
    >
      <div className="quality-health-main">
        {summary.all_ok ? (
          <CheckCircle2 size={15} aria-hidden="true" />
        ) : (
          <AlertTriangle size={15} aria-hidden="true" />
        )}
        <span>
          {summary.all_ok
            ? t("题面/题解体检：{0}/{1} 题全部符合金标准", summary.passed_problems, summary.total_problems)
            : t(
                "题面/题解体检：{0}/{1} 题完全达标，{2} 题有缺项（可直接导入，或一键让 AI 补全）",
                summary.passed_problems,
                summary.total_problems,
                summary.issue_count,
              )}
        </span>
      </div>
      {!summary.all_ok && summary.repair_prompt && (
        <button type="button" className="button button-small quality-repair-btn" onClick={() => void copyRepair()}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? t("已复制补全提示词") : t("复制补全提示词")}
        </button>
      )}
    </div>
  );
}

export function ProblemQualityBadge({ quality }: { quality?: ProblemQualityReport | null }) {
  const { locale } = useLanguage();
  if (!quality) return null;
  const missing = locale === "en" ? quality.missing_en : quality.missing_zh;
  const title = quality.ok
    ? locale === "en"
      ? `All ${quality.total} checks passed`
      : `全部 ${quality.total} 项体检通过`
    : (locale === "en" ? "Missing: " : "缺少：") + missing.join(locale === "en" ? ", " : "、");

  return (
    <Tip content={title} side="top">
      <span className={`quality-score-pill ${quality.ok ? "is-ok" : "is-warn"}`} tabIndex={0}>
        {quality.ok ? <Check size={11} aria-hidden="true" /> : <AlertTriangle size={11} aria-hidden="true" />}
        {quality.passed}/{quality.total}
      </span>
    </Tip>
  );
}

export function ProblemQualityMissingLine({ quality }: { quality?: ProblemQualityReport | null }) {
  const { t, locale } = useLanguage();
  if (!quality || quality.ok) return null;
  const missing = locale === "en" ? quality.missing_en : quality.missing_zh;
  if (!missing.length) return null;
  return (
    <span className="quality-missing-line">
      {t("缺：{0}", missing.join(locale === "en" ? ", " : "、"))}
    </span>
  );
}
