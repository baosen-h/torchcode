"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Sparkles, X } from "lucide-react";
import type { PackVisualSpec } from "@/lib/pack3d-engine";
import { playSfx } from "@/lib/sound-engine";
import { useLanguage } from "@/lib/i18n";
import {
  CharacterCardTile,
  formatEraYear,
  HoloCardFrame,
  Pack3DHero,
  PixelSceneCanvas,
  PullResultItem,
  Rarity,
  StarRow,
} from "./card-visuals";

const RARITY_TIER: Record<Rarity, number> = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };

const AURA_COLORS: string[][] = [
  ["#94a3b8", "#cbd5e1", "#64748b"],
  ["#3b82f6", "#60a5fa", "#93c5fd"],
  ["#a855f7", "#c084fc", "#e879f9"],
  ["#f59e0b", "#fbbf24", "#fde68a"],
  ["#fb7185", "#f59e0b", "#38bdf8", "#c084fc", "#4ade80"],
];

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  star: boolean;
}

function hexToRgba(hex: string, a: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${a})`;
}

/**
 * Clean, cinematic gacha ceremony:
 * - Phase 1 (tearing): 3D WebGL foil pack tears open with a soft radial light bloom + crisp floating star particles.
 * - Phase 2 (spotlight): Reveals ONE large, interactive 3D holographic card centered at a time (like 100bcards).
 * - Phase 3 (summary, only for multi-pulls > 1): Clean centered recap grid after stepping through or skipping.
 */
export function GachaCeremonyOverlay({
  packSpec,
  pulls,
  onClose,
  onInspectCard,
}: {
  packSpec: PackVisualSpec;
  pulls: PullResultItem[];
  onClose: () => void;
  onInspectCard: (cardKey: string) => void;
}) {
  const { locale, t } = useLanguage();
  const bestTier = useMemo(
    () => pulls.reduce((max, p) => Math.max(max, RARITY_TIER[p.rarity] ?? 0), 0),
    [pulls],
  );
  const [phase, setPhase] = useState<"tearing" | "spotlight" | "summary">("tearing");
  const [cursor, setCursor] = useState(0);
  const tearRef = useRef<{ triggerTear: () => void } | null>(null);
  const auraCanvasRef = useRef<HTMLCanvasElement>(null);

  const currentPull = pulls[Math.min(cursor, Math.max(0, pulls.length - 1))] || null;
  const activeTier = phase === "spotlight" && currentPull ? (RARITY_TIER[currentPull.rarity] ?? 0) : bestTier;

  // Trigger 3D foil tear & sound choreography on mount
  useEffect(() => {
    const startTimer = window.setTimeout(() => {
      tearRef.current?.triggerTear();
      playSfx("tear", bestTier);
      if (bestTier >= 4) playSfx("urIntro", 4);
      else if (bestTier >= 3) playSfx("charge", 3);
      else playSfx("rise", bestTier);
    }, 60);

    const burstTimer = window.setTimeout(() => {
      playSfx("burst", bestTier);
      if (bestTier >= 4) playSfx("urDrop", 4);
      else if (bestTier >= 3) playSfx("impact", 3);
    }, 460);

    const revealTimer = window.setTimeout(() => {
      setPhase("spotlight");
      const firstTier = pulls[0] ? (RARITY_TIER[pulls[0].rarity] ?? 0) : bestTier;
      playSfx("reveal", firstTier);
    }, bestTier >= 4 ? 1050 : 780);

    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(burstTimer);
      window.clearTimeout(revealTimer);
    };
  }, [bestTier, pulls]);

  // Smooth radial spotlight bloom + clean star-dust particles (no harsh striped cones)
  useEffect(() => {
    const canvas = auraCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const colors = AURA_COLORS[Math.min(4, Math.max(0, activeTier))];
    let motes: SparkParticle[] = [];
    let raf = 0;
    const started = performance.now();
    let last = started;
    let bursted = false;

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const elapsed = (now - started) / 1000;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = canvas.clientWidth || window.innerWidth;
      const ch = canvas.clientHeight || window.innerHeight;
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      const cx = cw / 2;
      const cy = ch * 0.48;
      const pulse = 0.92 + 0.08 * Math.sin(now * 0.0024);
      const radius = Math.min(cw, ch) * (phase === "tearing" ? 0.48 : 0.56) * pulse;

      // Soft multi-stop atmospheric glow behind pack / hero card
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
      const peakAlpha = phase === "tearing" ? (elapsed > 0.35 ? 0.36 : 0.18) : activeTier >= 3 ? 0.24 : 0.13;
      glow.addColorStop(0, hexToRgba(colors[0], peakAlpha));
      glow.addColorStop(0.45, hexToRgba(colors[1] || colors[0], peakAlpha * 0.42));
      glow.addColorStop(1, hexToRgba(colors[0], 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, cw, ch);

      // Gentle radial spark burst when tearing or revealing a new card
      if (!bursted && (phase === "spotlight" || elapsed > 0.38)) {
        bursted = true;
        const count = activeTier >= 4 ? 72 : activeTier >= 3 ? 52 : 30;
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 90 + Math.random() * (activeTier >= 3 ? 340 : 210);
          motes.push({
            x: cx + (Math.random() - 0.5) * 40,
            y: cy + (Math.random() - 0.5) * 40,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 40,
            age: 0,
            life: 0.75 + Math.random() * 0.95,
            size: 1.4 + Math.random() * 2.8,
            color: colors[Math.floor(Math.random() * colors.length)],
            star: Math.random() < 0.45,
          });
        }
      } else if (motes.length < 24 && Math.random() < 0.22) {
        motes.push({
          x: cx + (Math.random() - 0.5) * Math.min(cw * 0.7, 760),
          y: ch * (0.3 + Math.random() * 0.55),
          vx: (Math.random() - 0.5) * 14,
          vy: -(16 + Math.random() * 26),
          age: 0,
          life: 1.8 + Math.random() * 1.4,
          size: 1.1 + Math.random() * 2.0,
          color: colors[Math.floor(Math.random() * colors.length)],
          star: Math.random() < 0.45,
        });
      }

      motes = motes.filter((m) => {
        m.age += dt;
        return m.age < m.life;
      });
      for (const m of motes) {
        m.vx *= Math.exp(-1.9 * dt);
        m.vy = m.vy * Math.exp(-1.7 * dt) + 32 * dt;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        const u = m.age / m.life;
        const alpha = u < 0.16 ? u / 0.16 : 1 - (u - 0.16) / 0.84;
        const r = m.size * (1.15 - 0.45 * u);
        ctx.globalAlpha = Math.max(0, alpha * 0.9);
        ctx.fillStyle = m.color;
        ctx.beginPath();
        if (m.star) {
          const k = r * 2.3;
          ctx.moveTo(m.x, m.y - k);
          ctx.quadraticCurveTo(m.x, m.y, m.x + k, m.y);
          ctx.quadraticCurveTo(m.x, m.y, m.x, m.y + k);
          ctx.quadraticCurveTo(m.x, m.y, m.x - k, m.y);
          ctx.quadraticCurveTo(m.x, m.y, m.x, m.y - k);
        } else {
          ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [activeTier, cursor, phase]);

  const advanceSpotlight = useCallback(() => {
    if (cursor + 1 < pulls.length) {
      const nextIdx = cursor + 1;
      setCursor(nextIdx);
      const nextTier = RARITY_TIER[pulls[nextIdx].rarity] ?? 0;
      playSfx(nextTier >= 3 ? "reveal" : "flip", nextTier);
    } else if (pulls.length > 1) {
      setPhase("summary");
      playSfx("claim");
    } else {
      playSfx("claim");
      onClose();
    }
  }, [cursor, onClose, pulls]);

  // Keyboard shortcuts: Space / Enter advances spotlight, Escape skips or closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (phase === "tearing") {
          setPhase(pulls.length > 1 ? "summary" : "spotlight");
          playSfx("reveal", bestTier);
        } else {
          playSfx("modalClose");
          onClose();
        }
      } else if ((e.key === " " || e.key === "Enter") && phase === "spotlight") {
        e.preventDefault();
        advanceSpotlight();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advanceSpotlight, bestTier, onClose, phase, pulls.length]);

  const raritySummary = useMemo(() => {
    const counts: Partial<Record<Rarity, number>> = {};
    let newCount = 0;
    for (const p of pulls) {
      counts[p.rarity] = (counts[p.rarity] || 0) + 1;
      if (p.is_new) newCount++;
    }
    return { counts, newCount };
  }, [pulls]);

  const gridLayoutClass =
    pulls.length <= 3
      ? "layout-few"
      : pulls.length === 4
        ? "layout-four"
        : pulls.length <= 6
          ? "layout-six"
          : "layout-ten";

  const spotlightEnt = currentPull?.entity;
  const spotlightStage = spotlightEnt?.stages?.[0];
  const spotlightName = spotlightEnt
    ? locale === "en" && spotlightEnt.name_en
      ? spotlightEnt.name_en
      : spotlightEnt.name
    : "";
  const spotlightRole = spotlightEnt
    ? locale === "en" && spotlightEnt.role_en
      ? spotlightEnt.role_en
      : spotlightEnt.role
    : "";
  const spotlightWish = spotlightStage
    ? locale === "en" && spotlightStage.wish_en
      ? spotlightStage.wish_en
      : spotlightStage.wish
    : "";

  return (
    <div className={`gacha-ceremony-backdrop ceremony-tier-${activeTier}`} role="dialog" aria-modal="true">
      <canvas ref={auraCanvasRef} className="gacha-ceremony-rays" aria-hidden="true" />

      <div className="gacha-ceremony-topbar">
        <span className="gacha-ceremony-title">
          <Sparkles size={16} />
          {phase === "tearing"
            ? t("正在撕开卡包...")
            : phase === "spotlight"
              ? pulls.length > 1
                ? `${packSpec.title} · ${cursor + 1} / ${pulls.length}`
                : packSpec.title
              : locale === "zh-CN"
                ? `本次获得 ${pulls.length} 位人类角色`
                : `Obtained ${pulls.length} Human Card(s)`}
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          {phase === "tearing" && (
            <button
              type="button"
              className="cards-btn-secondary"
              onClick={() => {
                setPhase(pulls.length > 1 ? "summary" : "spotlight");
                playSfx("reveal", bestTier);
              }}
            >
              {t("跳过动画")}
            </button>
          )}
          {phase === "spotlight" && pulls.length > 1 && (
            <button
              type="button"
              className="cards-btn-secondary"
              onClick={() => {
                setPhase("summary");
                playSfx("reveal", bestTier);
              }}
            >
              {locale === "zh-CN" ? "跳过查看总览" : "Skip to Summary"}
            </button>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t("关闭")}
            onClick={() => {
              playSfx("modalClose");
              onClose();
            }}
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {phase === "tearing" && (
        <div className="gacha-ceremony-tear-stage">
          <div className="gacha-ceremony-pack-wrap">
            <Pack3DHero spec={packSpec} tearRef={tearRef} disabled />
          </div>
          <div className="gacha-ceremony-pack-caption">{packSpec.title}</div>
          {bestTier >= 3 && (
            <div className={`gacha-ceremony-flash-tag tier-${bestTier}`}>
              {bestTier >= 4 ? "✦ UR LEGENDARY ARRIVAL ✦" : "✦ SSR RARE SIGNAL ✦"}
            </div>
          )}
        </div>
      )}

      {phase === "spotlight" && currentPull && spotlightEnt && (
        <div className="gacha-spotlight-stage" key={`${currentPull.card_key}_${cursor}`}>
          <div className="gacha-spotlight-card-wrap">
            <HoloCardFrame className={`rarity-${currentPull.rarity.toLowerCase()} gacha-spotlight-frame`}>
              <div className="char-card-scene-wrap">
                <PixelSceneCanvas entity={spotlightEnt} stageIndex={0} />
                <span className={`rarity-pill rarity-${currentPull.rarity.toLowerCase()}`}>
                  {currentPull.is_limited ? (locale === "zh-CN" ? "限定 UR" : "LTD UR") : currentPull.rarity}
                </span>
                <span className="char-card-top-tag">
                  {currentPull.is_new
                    ? "NEW"
                    : currentPull.stardust_gained > 0
                      ? `+${currentPull.stardust_gained} ✨`
                      : locale === "zh-CN"
                        ? "星印 +1"
                        : "+1 Copy"}
                </span>
              </div>

              <div className="gacha-spotlight-body">
                <div className="gacha-spotlight-head-row">
                  <h2>{spotlightName}</h2>
                  <span className="gacha-spotlight-era">
                    {formatEraYear(spotlightStage?.year ?? spotlightEnt.era_year, locale)}
                  </span>
                </div>
                <p className="gacha-spotlight-sub">
                  {spotlightEnt.place || spotlightEnt.region} · {spotlightRole}
                </p>
                <div className="gacha-spotlight-stars">
                  <StarRow stars={currentPull.stars} maxStars={currentPull.max_stars} size={14} />
                  <span className="dossier-serial">NO. {spotlightEnt.serial || spotlightEnt.id}</span>
                </div>
                {spotlightWish && (
                  <p className="gacha-spotlight-wish">「{spotlightWish}」</p>
                )}
              </div>
            </HoloCardFrame>
          </div>

          <div className="gacha-spotlight-actions">
            {cursor + 1 < pulls.length ? (
              <button
                type="button"
                className="cards-btn-primary ceremony-confirm-btn"
                onClick={advanceSpotlight}
              >
                {locale === "zh-CN" ? `下一张 (${cursor + 2}/${pulls.length})` : `Next (${cursor + 2}/${pulls.length})`}
                <ArrowRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="cards-btn-primary ceremony-confirm-btn"
                onClick={advanceSpotlight}
              >
                {pulls.length > 1
                  ? locale === "zh-CN"
                    ? "查看本次总览"
                    : "View All Pulls"
                  : t("收入图鉴")}
              </button>
            )}
            <button
              type="button"
              className="cards-btn-secondary"
              onClick={() => {
                playSfx("sheet");
                onInspectCard(currentPull.card_key);
              }}
            >
              {locale === "zh-CN" ? "查看完整档案" : "Inspect Dossier"}
            </button>
          </div>
          <span className="gacha-ceremony-hint">
            {pulls.length > 1
              ? locale === "zh-CN"
                ? "按空格键或点击按钮继续翻看下一张"
                : "Press Space or click Next to reveal the next card"
              : locale === "zh-CN"
                ? "鼠标移到卡面可欣赏 3D 全息流光"
                : "Hover the card to tilt its 3D holographic foil"}
          </span>
        </div>
      )}

      {phase === "summary" && (
        <div className="gacha-ceremony-reveal-body">
          <div className="gacha-ceremony-reveal-head">
            <h2>
              {locale === "zh-CN"
                ? `本次共获得 ${pulls.length} 位人类角色`
                : `Obtained ${pulls.length} Human Card(s)`}
            </h2>
            <div className="gacha-ceremony-summary-pills">
              {(["UR", "SSR", "SR", "R", "N"] as Rarity[]).map((r) =>
                raritySummary.counts[r] ? (
                  <span key={r} className={`ceremony-summary-pill rarity-${r.toLowerCase()}`}>
                    {r} ×{raritySummary.counts[r]}
                  </span>
                ) : null,
              )}
              {raritySummary.newCount > 0 && (
                <span className="ceremony-summary-pill is-new">NEW ×{raritySummary.newCount}</span>
              )}
            </div>
          </div>

          <div className={`gacha-ceremony-grid ${gridLayoutClass}`}>
            {pulls.map((item, idx) => (
              <div
                key={`${item.card_key}_${idx}`}
                className={`ceremony-flip-slot rarity-${item.rarity.toLowerCase()} is-flipped`}
                style={{ "--delay": `${idx * 40}ms` } as React.CSSProperties}
              >
                <CharacterCardTile
                  entity={item.entity}
                  stars={item.stars}
                  maxStars={item.max_stars}
                  locale={locale}
                  badgeText={
                    item.is_new
                      ? "NEW"
                      : item.stardust_gained > 0
                        ? `+${item.stardust_gained} ✨`
                        : locale === "zh-CN"
                          ? "星印 +1"
                          : "+1 Copy"
                  }
                  onClick={() => {
                    playSfx("sheet");
                    onInspectCard(item.card_key);
                  }}
                />
              </div>
            ))}
          </div>

          <div className="gacha-ceremony-actions">
            <button
              type="button"
              className="cards-btn-primary ceremony-confirm-btn"
              onClick={() => {
                playSfx("claim");
                onClose();
              }}
            >
              {t("收入图鉴")}
            </button>
            <span className="gacha-ceremony-hint">
              {locale === "zh-CN" ? "点击任意卡片可查看完整人物档案" : "Click any card to inspect its full dossier"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
