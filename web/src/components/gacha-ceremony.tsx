"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import type { PackVisualSpec } from "@/lib/pack3d-engine";
import { playSfx } from "@/lib/sound-engine";
import { useLanguage } from "@/lib/i18n";
import { CharacterCardTile, Pack3DHero, PullResultItem, Rarity } from "./card-visuals";

const RARITY_TIER: Record<Rarity, number> = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };

const MOUTH_COLORS: string[][] = [
  ["#c9d3e6", "#e6ecf6", "#a9b7d0"],
  ["#2f7bff", "#6fb0ff", "#9ccbff"],
  ["#8b4dff", "#b98cff", "#ff6fd0"],
  ["#ff9f0a", "#ffc93c", "#ff7a1a"],
  ["#ff3d7f", "#ff9f0a", "#ffd60a", "#22d39a", "#2f9bff", "#a855f7"],
];

interface Mote {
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
 * Full-screen cinematic pull ceremony:
 * Phase 1: 3D WebGL foil pack tears open with volumetric light rays + 140 flying star motes + Web Audio symphony.
 * Phase 2: Staggered 3D flip-reveal of every pulled human card with rarity flashes & chimes.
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
  const [phase, setPhase] = useState<"tearing" | "reveal">("tearing");
  const [flippedCount, setFlippedCount] = useState(0);
  const tearRef = useRef<{ triggerTear: () => void } | null>(null);
  const raysCanvasRef = useRef<HTMLCanvasElement>(null);

  // Trigger 3D tear + volumetric light rays + 100bcards sound sequence on mount
  useEffect(() => {
    const startTearTimer = window.setTimeout(() => {
      tearRef.current?.triggerTear();
      playSfx("tear", bestTier);
      if (bestTier >= 4) {
        playSfx("urIntro", 4);
      } else if (bestTier >= 3) {
        playSfx("charge", 3);
      } else {
        playSfx("rise", bestTier);
      }
    }, 60);

    const burstTimer = window.setTimeout(() => {
      playSfx("burst", bestTier);
      if (bestTier >= 4) playSfx("urDrop", 4);
      else if (bestTier >= 3) playSfx("impact", 3);
    }, 520);

    const toRevealTimer = window.setTimeout(() => {
      setPhase("reveal");
      playSfx("reveal", bestTier);
    }, bestTier >= 4 ? 1280 : 960);

    return () => {
      window.clearTimeout(startTearTimer);
      window.clearTimeout(burstTimer);
      window.clearTimeout(toRevealTimer);
    };
  }, [bestTier]);

  // Volumetric mouth light rays + star mote burst animation (adapted from 100bcards drawMouthLight)
  useEffect(() => {
    const canvas = raysCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const colors = MOUTH_COLORS[Math.min(4, Math.max(0, bestTier))];
    let motes: Mote[] = [];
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
      const cy = phase === "tearing" ? ch * 0.44 : ch * 0.52;
      const progress = Math.min(1, elapsed / 0.55);
      // Dissolve harsh tearing rays cleanly once cards are revealed, leaving a soft centered spotlight
      const rayFadeOut = phase === "reveal" ? Math.max(0, 1 - Math.max(0, elapsed - 0.92) * 1.9) : 1;

      // Volumetric light rays shooting upward from torn mouth (active during tear, smooth fade into reveal)
      if (progress > 0.05 && rayFadeOut > 0.01) {
        const rays = bestTier >= 4 ? 16 : 11;
        const span = Math.min(280, cw * 0.36) * progress;
        const x0 = cx - span / 2;
        const rayCy = ch * 0.44;
        for (let i = 0; i < rays; i++) {
          const f = (i + 0.5) / rays;
          const bx = x0 + span * f;
          const color = colors[i % colors.length];
          const angle = -Math.PI / 2 + (f - 0.5) * 1.45 + Math.sin(now * 0.002 + i * 1.9) * 0.07;
          const len = ch * (0.38 + 0.45 * progress) * (0.85 + 0.2 * Math.sin(now * 0.004 + i));
          const dx = Math.cos(angle);
          const dy = Math.sin(angle);
          const near = (span / rays) * 0.65;
          const far = near + len * 0.09;
          const g = ctx.createLinearGradient(bx, rayCy, bx + dx * len, rayCy + dy * len);
          g.addColorStop(0, hexToRgba(color, 0.55 * rayFadeOut));
          g.addColorStop(0.38, hexToRgba(color, 0.22 * rayFadeOut));
          g.addColorStop(1, hexToRgba(color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(bx + dy * near, rayCy - dx * near);
          ctx.lineTo(bx + dx * len + dy * far, rayCy + dy * len - dx * far);
          ctx.lineTo(bx + dx * len - dy * far, rayCy + dy * len + dx * far);
          ctx.lineTo(bx - dy * near, rayCy + dx * near);
          ctx.closePath();
          ctx.fill();
        }

        const glow = ctx.createRadialGradient(cx, rayCy, 0, cx, rayCy, Math.max(130, span * 1.25));
        glow.addColorStop(0, `rgba(255,255,255,${0.78 * rayFadeOut})`);
        glow.addColorStop(0.35, hexToRgba(colors[0], 0.4 * rayFadeOut));
        glow.addColorStop(1, hexToRgba(colors[0], 0));
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, cw, ch);
      }

      // Soft ambient spotlight halo behind the revealed cards (replaces stiff top rays)
      if (phase === "reveal") {
        const auraR = Math.min(cw, ch) * 0.62;
        const aura = ctx.createRadialGradient(cx, cy, 0, cx, cy, auraR);
        aura.addColorStop(0, hexToRgba(colors[0], bestTier >= 3 ? 0.16 : 0.1));
        aura.addColorStop(0.55, hexToRgba(colors[1] || colors[0], bestTier >= 3 ? 0.06 : 0.035));
        aura.addColorStop(1, hexToRgba(colors[0], 0));
        ctx.fillStyle = aura;
        ctx.fillRect(0, 0, cw, ch);

        if (motes.length < 28 && Math.random() < 0.22) {
          motes.push({
            x: cx + (Math.random() - 0.5) * Math.min(cw * 0.78, 920),
            y: ch * (0.28 + Math.random() * 0.56),
            vx: (Math.random() - 0.5) * 14,
            vy: -(16 + Math.random() * 28),
            age: 0,
            life: 1.6 + Math.random() * 1.4,
            size: 1.2 + Math.random() * 2.1,
            color: colors[Math.floor(Math.random() * colors.length)],
            star: Math.random() < 0.4,
          });
        }
      }

      // Burst motes at foil tear climax
      if (elapsed > 0.42 && !bursted) {
        bursted = true;
        const burstCount = bestTier >= 4 ? 140 : bestTier >= 3 ? 105 : 70;
        for (let i = 0; i < burstCount; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.85;
          const spd = 140 + Math.random() * 520;
          motes.push({
            x: cx + (Math.random() - 0.5) * 140,
            y: cy + (Math.random() - 0.5) * 26,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            age: 0,
            life: 0.7 + Math.random() * 1.1,
            size: 1.5 + Math.random() * 3.8,
            color: colors[Math.floor(Math.random() * colors.length)],
            star: Math.random() < 0.32,
          });
        }
      } else if (phase === "tearing" && elapsed < 0.85) {
        for (let i = 0; i < 3; i++) {
          const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.2;
          const spd = 70 + Math.random() * 180;
          motes.push({
            x: cx + (Math.random() - 0.5) * 120,
            y: cy,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            age: 0,
            life: 0.55 + Math.random() * 0.65,
            size: 1.3 + Math.random() * 2.8,
            color: colors[Math.floor(Math.random() * colors.length)],
            star: Math.random() < 0.25,
          });
        }
      }

      motes = motes.filter((m) => {
        m.age += dt;
        return m.age < m.life;
      });
      for (const m of motes) {
        m.vx *= Math.exp(-1.5 * dt);
        m.vy = m.vy * Math.exp(-1.5 * dt) + 85 * dt;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        const u = m.age / m.life;
        const alpha = u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85;
        const r = m.size * (1.2 - 0.5 * u);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.fillStyle = m.color;
        ctx.beginPath();
        if (m.star) {
          const k = r * 2.4;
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
  }, [bestTier, phase]);

  // Auto staggered card-flip cascade once reveal starts
  useEffect(() => {
    if (phase !== "reveal") return;
    const timers: number[] = [];
    pulls.forEach((p, idx) => {
      const tid = window.setTimeout(() => {
        setFlippedCount((prev) => Math.max(prev, idx + 1));
        const tier = RARITY_TIER[p.rarity] ?? 0;
        if (idx === 0 || tier >= 3) {
          playSfx("flip", tier);
        } else if (idx % 2 === 0) {
          playSfx("tick", tier);
        }
      }, 90 + idx * 120);
      timers.push(tid);
    });
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [phase, pulls]);

  // Allow Escape key to skip tearing or close once cards are revealed
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (phase === "tearing") {
        setPhase("reveal");
        setFlippedCount(pulls.length);
        playSfx("reveal", bestTier);
      } else {
        playSfx("modalClose");
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bestTier, onClose, phase, pulls.length]);

  const tierClass = `ceremony-tier-${bestTier}`;
  const gridLayoutClass =
    pulls.length === 1
      ? "layout-single"
      : pulls.length <= 3
        ? "layout-few"
        : pulls.length === 4
          ? "layout-four"
          : pulls.length <= 6
            ? "layout-six"
            : "layout-ten";

  const raritySummary = useMemo(() => {
    const counts: Partial<Record<Rarity, number>> = {};
    let newCount = 0;
    for (const p of pulls) {
      counts[p.rarity] = (counts[p.rarity] || 0) + 1;
      if (p.is_new) newCount++;
    }
    return { counts, newCount };
  }, [pulls]);

  return (
    <div className={`gacha-ceremony-backdrop ${tierClass}`} role="dialog" aria-modal="true">
      <canvas ref={raysCanvasRef} className="gacha-ceremony-rays" aria-hidden="true" />

      <div className="gacha-ceremony-topbar">
        <span className="gacha-ceremony-title">
          <Sparkles size={16} />
          {phase === "tearing"
            ? t("正在撕开卡包...")
            : locale === "zh-CN"
              ? `获得 ${pulls.length} 位人类角色`
              : `Obtained ${pulls.length} Human Card(s)`}
        </span>
        <div style={{ display: "flex", gap: 8 }}>
          {phase === "tearing" && (
            <button
              type="button"
              className="cards-btn-secondary"
              onClick={() => {
                setPhase("reveal");
                setFlippedCount(pulls.length);
                playSfx("reveal", bestTier);
              }}
            >
              {t("跳过动画")}
            </button>
          )}
          {phase === "reveal" && flippedCount < pulls.length && (
            <button
              type="button"
              className="cards-btn-secondary"
              onClick={() => {
                setFlippedCount(pulls.length);
                playSfx("flip", bestTier);
              }}
            >
              {t("全部翻开")}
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

      {phase === "tearing" ? (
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
      ) : (
        <div className="gacha-ceremony-reveal-body">
          <div className="gacha-ceremony-reveal-head">
            <h2>
              {locale === "zh-CN"
                ? `获得 ${pulls.length} 位人类角色`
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
            {pulls.map((item, idx) => {
              const flipped = idx < flippedCount;
              return (
                <div
                  key={`${item.card_key}_${idx}`}
                  className={`ceremony-flip-slot rarity-${item.rarity.toLowerCase()} ${flipped ? "is-flipped" : ""}`}
                  style={{ "--delay": `${idx * 45}ms` } as React.CSSProperties}
                >
                  {flipped ? (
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
                  ) : (
                    <button
                      type="button"
                      className={`ceremony-card-back rarity-${item.rarity.toLowerCase()}`}
                      onClick={() => {
                        setFlippedCount((prev) => Math.max(prev, idx + 1));
                        playSfx("flip", RARITY_TIER[item.rarity] ?? 0);
                      }}
                    >
                      <div className="ceremony-card-back-crest">
                        <Sparkles size={26} />
                      </div>
                    </button>
                  )}
                </div>
              );
            })}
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
