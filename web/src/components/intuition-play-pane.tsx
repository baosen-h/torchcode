"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/lib/i18n";
import {
  buildFunAnalogyPrompt,
  extractIntuitionPlaybook,
  loadIntuitionMastered,
  toggleIntuitionMastered,
  type CoreLineChallenge,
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
  const [activeIndex, setActiveIndex] = useState(0);
  const [viewMode, setViewMode] = useState<"focus" | "all">("focus");
  const [mastered, setMastered] = useState(() => loadIntuitionMastered().has(taskId));
  const [copiedAnalogy, setCopiedAnalogy] = useState(false);

  const totalChallenges = playbook.challenges.length;
  const safeActiveIndex = totalChallenges > 0 ? Math.min(activeIndex, totalChallenges - 1) : 0;

  const solvedCount = playbook.challenges.filter((ch) => {
    const idx = picked[ch.id];
    return idx !== undefined && ch.choices[idx]?.isCorrect;
  }).length;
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

  function findNextUnsolvedIndex(afterIdx: number): number {
    if (totalChallenges <= 1) return -1;
    for (let offset = 1; offset < totalChallenges; offset += 1) {
      const idx = (afterIdx + offset) % totalChallenges;
      const ch = playbook.challenges[idx];
      const chosenIdx = picked[ch.id];
      if (chosenIdx === undefined || !ch.choices[chosenIdx]?.isCorrect) return idx;
    }
    return -1;
  }

  function renderCheckpointStage(ch: CoreLineChallenge, idx: number, showHeaderTitle: boolean) {
    const chosenIdx = picked[ch.id];
    const chosen = chosenIdx !== undefined ? ch.choices[chosenIdx] : null;
    const isCorrect = Boolean(chosen?.isCorrect);
    const startLine = Math.max(1, ch.lineNumber - ch.beforeLines.length);
    const targetLine = startLine + ch.beforeLines.length;
    const endLine = targetLine + ch.afterLines.length;
    const nextUnsolved = viewMode === "focus" ? findNextUnsolvedIndex(idx) : -1;

    return (
      <section
        key={ch.id}
        className={`intuition-stage-block ${isCorrect ? "is-correct" : chosen ? "is-wrong" : ""}`}
      >
        {showHeaderTitle && (
          <div className="intuition-block-label">
            <span className="intuition-step-num">{String(idx + 1).padStart(2, "0")}</span>
            <span className="intuition-concept-tag">{t(ch.conceptTag)}</span>
            {isCorrect && (
              <span className="intuition-clear-pill">
                <Check size={12} />
                {t("直觉命中")}
              </span>
            )}
          </div>
        )}

        <div className="intuition-code-frame">
          <div className="intuition-code-bar">
            <span className="intuition-code-meta">
              {t(ch.conceptTag)}
              <span className="intuition-code-sep">·</span>
              {startLine === endLine
                ? t("第 {0} 行", targetLine)
                : t("第 {0}–{1} 行", startLine, endLine)}
            </span>
            <span className={`intuition-code-prompt ${isCorrect ? "is-ok" : ""}`}>
              {isCorrect ? t("✓ 第 {0} 行已就位", targetLine) : t("点击下方选项填入第 {0} 行", targetLine)}
            </span>
          </div>

          <div className="intuition-code-body">
            {ch.beforeLines.map((line, i) => (
              <div key={`b-${i}`} className="intuition-code-row is-context">
                <span className="intuition-lineno" aria-hidden="true">{startLine + i}</span>
                <code>{line || " "}</code>
              </div>
            ))}
            <div className={`intuition-code-row is-target ${isCorrect ? "is-filled" : chosen ? "is-wrong" : ""}`}>
              <span className="intuition-lineno" aria-hidden="true">{targetLine}</span>
              <code>
                <span>{ch.indent}{ch.prefix}</span>
                <span className="intuition-slot">
                  {chosen ? chosen.label : t("选择下方核心表达式")}
                </span>
                <span>{ch.suffix}</span>
              </code>
            </div>
            {ch.afterLines.map((line, i) => (
              <div key={`a-${i}`} className="intuition-code-row is-context">
                <span className="intuition-lineno" aria-hidden="true">{targetLine + 1 + i}</span>
                <code>{line || " "}</code>
              </div>
            ))}
          </div>
        </div>

        <div className="intuition-option-deck" role="group" aria-label={t(ch.conceptTag)}>
          {ch.choices.map((choice, cIdx) => {
            const isSelected = chosenIdx === cIdx;
            const stateCls = isSelected
              ? choice.isCorrect
                ? "is-correct"
                : "is-wrong"
              : "";
            return (
              <div key={`${ch.id}-${cIdx}`} className="intuition-option-item">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  className={`intuition-option-btn ${stateCls}`}
                  onClick={() => pickChoice(ch.id, cIdx, choice.isCorrect)}
                >
                  <span className="intuition-option-main">
                    <span className="intuition-choice-key" aria-hidden="true">
                      {CHOICE_LETTERS[cIdx] ?? cIdx + 1}
                    </span>
                    <code>{choice.label}</code>
                  </span>
                  {isSelected && (
                    <span className="intuition-option-icon" aria-hidden="true">
                      {choice.isCorrect ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                    </span>
                  )}
                </button>
                {isSelected && (
                  <div className={`intuition-option-feedback ${choice.isCorrect ? "is-ok" : "is-nudge"}`}>
                    <span className="intuition-feedback-tag">
                      {choice.isCorrect ? t("✓ 正确：") : t("💡 提示：")}
                    </span>
                    <div className="intuition-feedback-body">
                      <MarkdownContent>{choice.hint}</MarkdownContent>
                    </div>
                    {choice.isCorrect && nextUnsolved >= 0 && (
                      <button
                        type="button"
                        className="intuition-next-step-btn"
                        onClick={() => setActiveIndex(nextUnsolved)}
                      >
                        {t("下一处直觉")}
                        <ArrowRight size={13} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  const visibleChallenges =
    viewMode === "focus" && totalChallenges > 0
      ? [{ ch: playbook.challenges[safeActiveIndex], idx: safeActiveIndex }]
      : playbook.challenges.map((ch, idx) => ({ ch, idx }));

  return (
    <div className="intuition-cockpit">
      <div className="intuition-topbar">
        <div className="intuition-topbar-left">
          {totalChallenges > 0 ? (
            <span className="intuition-origin-pill">
              {playbook.source === "ai"
                ? t("AI 定制 · {0} 处核心直觉", totalChallenges)
                : t("按题量自适应 · {0} 处核心直觉", totalChallenges)}
            </span>
          ) : (
            <span className="intuition-origin-pill">{t("直觉概览模式")}</span>
          )}
        </div>
        <div className="intuition-topbar-actions">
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

      <div className="intuition-stage-scroll">
        <div className="intuition-stage-inner">
          <header className="intuition-editorial">
            <div className="intuition-spark">
              <MarkdownContent>{playbook.spark}</MarkdownContent>
            </div>
            {playbook.takeaway && (
              <div className="intuition-takeaway">
                <span className="intuition-takeaway-label">{t("一句话记住")}</span>
                <div className="intuition-takeaway-body">
                  <MarkdownContent>{playbook.takeaway}</MarkdownContent>
                </div>
              </div>
            )}
          </header>

          {totalChallenges > 0 ? (
            <div className="intuition-challenges">
              <div className="intuition-stepper-rail">
                <div className="intuition-stepper-tabs" role="tablist" aria-label={t("核心直觉检查点")}>
                  {playbook.challenges.map((ch, idx) => {
                    const cIdx = picked[ch.id];
                    const isSolved = cIdx !== undefined && ch.choices[cIdx]?.isCorrect;
                    const isActive = viewMode === "focus" && idx === safeActiveIndex;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`intuition-step-tab ${isActive ? "is-active" : ""} ${isSolved ? "is-solved" : ""}`}
                        onClick={() => {
                          setActiveIndex(idx);
                          setViewMode("focus");
                        }}
                      >
                        <span className="intuition-step-tab-num">{String(idx + 1).padStart(2, "0")}</span>
                        <span className="intuition-step-tab-title">{t(ch.conceptTag)}</span>
                        {isSolved ? (
                          <span className="intuition-step-check" aria-hidden="true">✓</span>
                        ) : (
                          <span className={`intuition-step-dot ${isActive ? "is-active" : ""}`} aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="intuition-rail-controls">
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
                  {totalChallenges > 1 && (
                    <div className="intuition-view-toggle" role="group" aria-label={t("显示方式")}>
                      <button
                        type="button"
                        className={viewMode === "focus" ? "is-active" : ""}
                        onClick={() => setViewMode("focus")}
                      >
                        {t("专注单步")}
                      </button>
                      <button
                        type="button"
                        className={viewMode === "all" ? "is-active" : ""}
                        onClick={() => setViewMode("all")}
                      >
                        {t("展开全部")}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="intuition-stages-list">
                {visibleChallenges.map(({ ch, idx }) =>
                  renderCheckpointStage(ch, idx, viewMode === "all"),
                )}
              </div>
            </div>
          ) : (
            <div className="intuition-empty-card">
              <p className="muted">
                {t("这道题还没有参考代码块，你可以点上方「生活类比问 Web AI」快速建立直觉，或直接切回完整代码动手实验。")}
              </p>
            </div>
          )}
        </div>
      </div>

      <footer className="intuition-footer-bar">
        <span className="intuition-footer-note">
          {allCleared
            ? t("直觉已打通！现在可以载入完整代码运行工程测试")
            : t("直觉打通后一键切回完整工程验证")}
        </span>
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
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
