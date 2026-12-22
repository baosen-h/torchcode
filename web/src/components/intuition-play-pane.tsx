"use client";

import { useMemo, useState } from "react";
import { Bot, Check, CheckCircle2, Code2, Lightbulb, Play, RotateCcw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n";
import {
  buildFunAnalogyPrompt,
  extractIntuitionPlaybook,
  loadIntuitionMastered,
  toggleIntuitionMastered,
} from "@/lib/intuition-mode";
import { triggerCelebration } from "@/lib/visual-assets";
import { MarkdownContent } from "./markdown-content";

const CHOICE_LETTERS = ["A", "B", "C", "D"];

export function IntuitionPlayPane({
  taskId,
  title,
  description,
  solution,
  onLoadFullCodeAndRun,
  onSwitchToCode,
}: {
  taskId: string;
  title: string;
  description: string;
  solution: string;
  onLoadFullCodeAndRun?: (code: string) => void;
  onSwitchToCode: () => void;
}) {
  const { t, locale } = useLanguage();
  const playbook = useMemo(
    () => extractIntuitionPlaybook(title, description, solution, locale),
    [title, description, solution, locale],
  );
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [mastered, setMastered] = useState(() => loadIntuitionMastered().has(taskId));
  const [copiedAnalogy, setCopiedAnalogy] = useState(false);

  const solvedCount = playbook.challenges.filter((ch) => {
    const idx = picked[ch.id];
    return idx !== undefined && ch.choices[idx]?.isCorrect;
  }).length;
  const totalChallenges = playbook.challenges.length;
  const allCleared = totalChallenges > 0 && solvedCount === totalChallenges;

  function pickChoice(challengeId: string, choiceIdx: number, isCorrect: boolean) {
    setPicked((prev) => {
      const next = { ...prev, [challengeId]: choiceIdx };
      if (isCorrect) {
        const nextSolved = playbook.challenges.filter((ch) => {
          const i = next[ch.id];
          return i !== undefined && ch.choices[i]?.isCorrect;
        }).length;
        if (nextSolved === totalChallenges && totalChallenges > 0) {
          triggerCelebration();
          if (!mastered) {
            toggleIntuitionMastered(taskId, true);
            setMastered(true);
          }
          toast.success(t("核心直觉全通！已标记为「已看懂」"));
        }
      }
      return next;
    });
  }

  function handleToggleMastered() {
    const next = !mastered;
    toggleIntuitionMastered(taskId, next);
    setMastered(next);
    if (next) {
      triggerCelebration();
      toast.success(t("已标记「核心直觉已看懂」，项目库进度已同步"));
    } else {
      toast.message(t("已取消直觉掌握标记"));
    }
  }

  async function copyAnalogyPrompt() {
    try {
      await navigator.clipboard.writeText(buildFunAnalogyPrompt(title, description));
      setCopiedAnalogy(true);
      toast.success(t("已复制「生活类比讲透」提示词，直接发给 Web AI 即可"));
      window.setTimeout(() => setCopiedAnalogy(false), 2200);
    } catch {
      toast.error(t("复制失败，请检查剪贴板权限"));
    }
  }

  return (
    <div className="intuition-pane">
      <section className="intuition-hero">
        <div className="intuition-hero-top">
          <div className="intuition-hero-badges">
            <span className="intuition-badge">
              <Sparkles size={13} />
              {t("轻松学 · 直觉模式")}
            </span>
            {totalChallenges > 0 && (
              <span className="intuition-origin-pill">
                {playbook.source === "ai"
                  ? t("AI 定制 · {0} 处核心直觉", totalChallenges)
                  : t("按题量自适应 · {0} 处核心直觉", totalChallenges)}
              </span>
            )}
          </div>
          <div className="intuition-hero-actions">
            <button
              type="button"
              className="button button-small"
              onClick={() => void copyAnalogyPrompt()}
            >
              <Bot size={13} />
              {copiedAnalogy ? t("已复制类比提示词") : t("生活类比问 Web AI")}
            </button>
            <button
              type="button"
              className={`button button-small ${mastered ? "button-solved" : ""}`}
              onClick={handleToggleMastered}
            >
              <CheckCircle2 size={13} />
              {mastered ? t("核心直觉已看懂") : t("标记已看懂")}
            </button>
          </div>
        </div>

        <div className="intuition-spark">
          <MarkdownContent>{playbook.spark}</MarkdownContent>
        </div>

        {playbook.takeaway && (
          <div className="intuition-takeaway">
            <Lightbulb size={15} aria-hidden="true" />
            <div className="intuition-takeaway-body">
              <MarkdownContent>{playbook.takeaway}</MarkdownContent>
            </div>
          </div>
        )}
      </section>

      {totalChallenges > 0 ? (
        <div className="intuition-challenges">
          <div className="intuition-section-head">
            <div className="intuition-section-copy">
              <h3>{t("核心直觉检查点")}</h3>
              <p className="muted">
                {t("跳过繁琐参数校验——聚焦真正决定算法或系统行为的 {0} 处关键逻辑。", totalChallenges)}
              </p>
            </div>
            <div className="intuition-progress-wrap">
              <div className="intuition-progress-segments" aria-hidden="true">
                {playbook.challenges.map((ch) => {
                  const i = picked[ch.id];
                  const ok = i !== undefined && ch.choices[i]?.isCorrect;
                  const wrong = i !== undefined && !ok;
                  return (
                    <span
                      key={ch.id}
                      className={`intuition-seg ${ok ? "is-ok" : wrong ? "is-wrong" : ""}`}
                    />
                  );
                })}
              </div>
              <span className="intuition-progress-label">
                {t("{0} / {1} 已掌握", solvedCount, totalChallenges)}
              </span>
              {Object.keys(picked).length > 0 && (
                <button
                  type="button"
                  className="icon-button"
                  title={t("重新挑战")}
                  aria-label={t("重新挑战")}
                  onClick={() => setPicked({})}
                >
                  <RotateCcw size={13} />
                </button>
              )}
            </div>
          </div>

          {playbook.challenges.map((ch, idx) => {
            const chosenIdx = picked[ch.id];
            const chosen = chosenIdx !== undefined ? ch.choices[chosenIdx] : null;
            const isCorrect = Boolean(chosen?.isCorrect);
            return (
              <section
                key={ch.id}
                className={`intuition-card ${isCorrect ? "is-correct" : chosen ? "is-wrong" : ""}`}
              >
                <div className="intuition-card-head">
                  <span className="intuition-step-num">{String(idx + 1).padStart(2, "0")}</span>
                  <span className="intuition-concept-tag">{t(ch.conceptTag)}</span>
                  {isCorrect && (
                    <span className="intuition-clear-pill">
                      <Check size={12} />
                      {t("直觉命中")}
                    </span>
                  )}
                </div>

                <pre className="intuition-code-window">
                  {ch.beforeLines.map((line, i) => (
                    <div key={`b-${i}`} className="intuition-code-line is-context">
                      {line || " "}
                    </div>
                  ))}
                  <div className={`intuition-code-line is-blank ${isCorrect ? "is-filled" : ""}`}>
                    <span>{ch.indent}{ch.prefix}</span>
                    <span className="intuition-blank-slot">
                      {isCorrect ? ch.answer : t("选择下方核心表达式")}
                    </span>
                    <span>{ch.suffix}</span>
                  </div>
                  {ch.afterLines.map((line, i) => (
                    <div key={`a-${i}`} className="intuition-code-line is-context">
                      {line || " "}
                    </div>
                  ))}
                </pre>

                <div className="intuition-choices">
                  {ch.choices.map((choice, cIdx) => {
                    const isSelected = chosenIdx === cIdx;
                    const stateCls = isSelected
                      ? choice.isCorrect
                        ? "is-correct"
                        : "is-wrong"
                      : "";
                    return (
                      <button
                        key={`${ch.id}-${cIdx}`}
                        type="button"
                        className={`intuition-choice-btn ${stateCls}`}
                        onClick={() => pickChoice(ch.id, cIdx, choice.isCorrect)}
                      >
                        <span className="intuition-choice-key" aria-hidden="true">
                          {CHOICE_LETTERS[cIdx] ?? cIdx + 1}
                        </span>
                        <code>{choice.label}</code>
                      </button>
                    );
                  })}
                </div>

                {chosen && (
                  <div className={`intuition-feedback ${chosen.isCorrect ? "is-ok" : "is-nudge"}`}>
                    <span className="intuition-feedback-icon" aria-hidden="true">
                      {chosen.isCorrect ? "✓" : "💡"}
                    </span>
                    <div className="intuition-feedback-body">
                      <MarkdownContent>{chosen.hint}</MarkdownContent>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="intuition-empty-card">
          <p className="muted">
            {t("这道题还没有参考代码块，你可以点上方「生活类比问 Web AI」快速建立直觉，或直接切回完整代码动手实验。")}
          </p>
        </div>
      )}

      <div className="intuition-footer-bar">
        <div className="intuition-footer-copy">
          <strong>{allCleared ? t("直觉已打通！现在可以跑一遍完整工程验证效果") : t("完整可运行代码随时待命")}</strong>
          <span>{t("项目导出与运行始终保留完整可靠代码，不强迫重复手敲样板。")}</span>
        </div>
        <div className="intuition-footer-actions">
          <button type="button" className="button button-small" onClick={onSwitchToCode}>
            <Code2 size={14} />
            {t("切回完整代码")}
          </button>
          {playbook.referenceCode && onLoadFullCodeAndRun && (
            <button
              type="button"
              className="button button-small button-primary"
              onClick={() => onLoadFullCodeAndRun(playbook.referenceCode)}
            >
              <Play size={13} />
              {t("载入完整代码并跑通测试")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
