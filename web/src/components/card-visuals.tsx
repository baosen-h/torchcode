"use client";

import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { Heart, Sparkles, Star } from "lucide-react";
import {
  HERO_SPRITE_H,
  HERO_SPRITE_W,
  mountHeroSpriteCanvas,
  mountPortraitCanvas,
  PX_H,
  PX_W,
} from "@/lib/pixel-portrait-engine";
import {
  HeroPackHandle,
  mountHeroPack3D,
  PackVisualSpec,
  renderMiniPackToCanvas,
} from "@/lib/pack3d-engine";

export type Rarity = "N" | "R" | "SR" | "SSR" | "UR";

export interface RelicInfo {
  name: string;
  name_en?: string;
  theme: string;
  accent?: string;
  lore?: string;
  lore_en?: string;
}

export interface LifeStage {
  age: number;
  year: number;
  wish: string;
  wish_en?: string;
  mood?: string;
}

export interface CardSkillEffects {
  damage?: number;
  aoe_damage?: number;
  hits?: number;
  block?: number;
  heal?: number;
  draw?: number;
  energy?: number;
  weak?: number;
  vulnerable?: number;
  burn?: number;
  cleanse?: number;
  pierce?: boolean;
}

export interface CardSkill {
  name: string;
  name_en?: string;
  cost?: number;
  kind?: string;
  desc?: string;
  desc_en?: string;
  effects?: CardSkillEffects;
}

export interface CardEntity {
  id: string;
  serial?: string;
  name: string;
  name_en?: string;
  role: string;
  role_en?: string;
  title_badge?: string;
  title_badge_en?: string;
  era_year: number;
  death_year?: number | null;
  country?: string;
  place?: string;
  region?: string;
  gender?: number;
  qid?: string;
  rarity: Rarity;
  is_limited?: boolean;
  stats: number[];
  talents: string[];
  hidden_talent?: string;
  relic?: RelicInfo;
  stages?: LifeStage[];
  lore?: {
    secret?: string;
    secret_en?: string;
    quote?: string;
    quote_en?: string;
    source_ref?: string;
  };
  skills?: {
    normal?: CardSkill;
    special?: CardSkill;
  };
  visual_seed?: number;
  source?: string;
}

export interface CollectionCard {
  card_key: string;
  entity_id: string;
  is_procedural: boolean;
  rarity: Rarity;
  is_limited: boolean;
  stars: number;
  max_stars: number;
  copies: number;
  next_star_cost: number;
  can_star_up: boolean;
  favorite: boolean;
  active_skin: "classic" | "relic";
  relic_skin_unlocked: boolean;
  lore_unlocked: boolean;
  hidden_talent_unlocked: boolean;
  active_stage: number;
  unlocked_stages: number;
  entity: CardEntity;
  obtained_at: number;
}

export interface PullResultItem {
  card_key: string;
  entity: CardEntity;
  rarity: Rarity;
  is_limited: boolean;
  is_new: boolean;
  stars: number;
  copies: number;
  stardust_gained: number;
  max_stars: number;
}

export function formatEraYear(year: number, locale: string): string {
  if (year < 0) {
    return locale === "zh-CN" ? `公元前 ${Math.abs(year)} 年` : `${Math.abs(year)} BCE`;
  }
  return locale === "zh-CN" ? `公元 ${year} 年` : `${year} CE`;
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(sec)}`;
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(sec)}`;
  return `${pad(m)}:${pad(sec)}`;
}

export function packTiersForKey(packKey: string): Rarity[] {
  switch (packKey) {
    case "gold_famous":
      return ["SSR", "UR"];
    case "limited_up":
    case "rerun_up":
      return ["R", "SR", "SSR", "UR"];
    case "famous":
    case "super_rare":
      return ["R", "SR", "SSR", "UR"];
    case "ticket_gift":
      return ["UR"];
    default:
      return ["N", "R", "SR", "SSR", "UR"];
  }
}

/**
 * Real-time animated 84x44 isometric pixel diorama powered by 100bcards's 27-culture portrait engine.
 */
export function PixelSceneCanvas({
  entity,
  skin = "classic",
  stageIndex = 0,
  className = "",
}: {
  entity: CardEntity;
  skin?: "classic" | "relic";
  stageIndex?: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return mountPortraitCanvas(canvas, entity, skin, stageIndex);
  }, [entity, skin, stageIndex]);

  return (
    <canvas
      ref={ref}
      width={PX_W}
      height={PX_H}
      className={`card-pixel-canvas ${className}`}
      aria-hidden="true"
    />
  );
}

/**
 * Transparent-background standing pixel hero sprite (crisp pixelated scaling) for RPG combat stages & pedestals.
 */
export function PixelHeroSpriteCanvas({
  entity,
  skin = "classic",
  stageIndex = 0,
  className = "",
}: {
  entity: CardEntity;
  skin?: "classic" | "relic";
  stageIndex?: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return mountHeroSpriteCanvas(canvas, entity, skin, stageIndex);
  }, [entity, skin, stageIndex]);

  return (
    <canvas
      ref={ref}
      width={HERO_SPRITE_W}
      height={HERO_SPRITE_H}
      className={`hero-sprite-canvas ${className}`}
      aria-hidden="true"
    />
  );
}

/**
 * Interactive 3D WebGL metallic foil pack (supports pointer tilt + 3D top-strip tear animation).
 */
export function Pack3DHero({
  spec,
  disabled = false,
  empty = false,
  onOpen,
  tearRef,
}: {
  spec: PackVisualSpec;
  disabled?: boolean;
  empty?: boolean;
  onOpen?: () => void;
  tearRef?: React.RefObject<{ triggerTear: () => void } | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<HeroPackHandle | null>(null);
  const [initialSpec] = useState(spec);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handle = mountHeroPack3D(canvas, initialSpec);
    handleRef.current = handle;
    return () => {
      handle.destroy();
      handleRef.current = null;
    };
  }, [initialSpec]);

  useEffect(() => {
    handleRef.current?.updateSpec(spec);
  }, [spec]);

  useImperativeHandle(tearRef, () => ({
    triggerTear() {
      handleRef.current?.triggerTear();
    },
  }));

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onOpen}
      className={`pack3d-hero-button ${empty ? "is-empty" : ""}`}
      aria-label={spec.title}
    >
      <canvas ref={canvasRef} className="pack3d-hero-canvas" />
    </button>
  );
}

/**
 * Crisp 3D WebGL rendered mini-pack for Market shelves and Pack Inventory tray.
 */
export function Pack3DMini({
  spec,
  phase = 0,
  roll = -0.04,
  dimmed = false,
  className = "",
}: {
  spec: PackVisualSpec;
  phase?: number;
  roll?: number;
  dimmed?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const raf = requestAnimationFrame(() => {
      renderMiniPackToCanvas(canvas, spec, phase, roll);
    });
    return () => cancelAnimationFrame(raf);
  }, [spec, phase, roll]);

  return (
    <canvas
      ref={canvasRef}
      width={240}
      height={320}
      className={`pack3d-mini-canvas ${dimmed ? "is-dimmed" : ""} ${className}`}
      style={{ "--sway-delay": `${(-((phase * 1.3) % 5)).toFixed(2)}s` } as React.CSSProperties}
      aria-hidden="true"
    />
  );
}

/**
 * Interactive 3D tilt + holographic rainbow foil wrapper for Character Dossier cards.
 */
export function HoloCardFrame({
  children,
  className = "",
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, active: false });

  return (
    <div
      className={`holo-tilt-wrap ${tilt.active ? "is-tilting" : ""}`}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = (e.clientX - rect.left) / rect.width;
        const py = (e.clientY - rect.top) / rect.height;
        setTilt({
          rx: (0.5 - py) * 14,
          ry: (px - 0.5) * 16,
          gx: Math.round(px * 100),
          gy: Math.round(py * 100),
          active: true,
        });
      }}
      onPointerLeave={() => setTilt({ rx: 0, ry: 0, gx: 50, gy: 50, active: false })}
    >
      <div
        className={`dossier-card-frame ${className}`}
        style={
          {
            ...style,
            transform: `perspective(900px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`,
            "--holo-x": `${tilt.gx}%`,
            "--holo-y": `${tilt.gy}%`,
          } as React.CSSProperties
        }
      >
        {children}
        <div className="dossier-holo-sheen" aria-hidden="true" />
      </div>
    </div>
  );
}

const STAT_LABELS_ZH = ["体质", "智力", "幸福", "名气", "相貌", "运气"];
const STAT_LABELS_EN = ["Physique", "Intellect", "Joy", "Fame", "Charm", "Luck"];

export function RadarChartSvg({
  stats,
  locale,
  accent = "#f0a642",
}: {
  stats: number[];
  locale: string;
  accent?: string;
}) {
  const labels = locale === "zh-CN" ? STAT_LABELS_ZH : STAT_LABELS_EN;
  const cx = 110;
  const cy = 96;
  const radius = 58;
  const values = Array.from({ length: 6 }, (_, i) => Math.max(10, Math.min(195, stats[i] ?? 50)));

  const point = (index: number, ratio: number) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / 6;
    return [cx + Math.cos(angle) * radius * ratio, cy + Math.sin(angle) * radius * ratio] as const;
  };

  const rings = [0.33, 0.66, 1.0];
  const polyPoints = values
    .map((v, i) => {
      const ratio = Math.min(1.08, v / 165);
      const [x, y] = point(i, ratio);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox="0 0 220 192" className="card-radar-svg" aria-label="Attributes radar">
      {rings.map((r) => (
        <polygon
          key={r}
          points={Array.from({ length: 6 }, (_, i) => point(i, r).join(",")).join(" ")}
          fill="none"
          stroke="rgba(255,255,255,0.1)"
          strokeWidth="1"
        />
      ))}
      {Array.from({ length: 6 }, (_, i) => {
        const [x, y] = point(i, 1);
        return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="rgba(255,255,255,0.08)" strokeWidth="1" />;
      })}
      <polygon points={polyPoints} fill={`${accent}2e`} stroke={accent} strokeWidth="1.8" />
      {values.map((v, i) => {
        const ratio = Math.min(1.08, v / 165);
        const [px, py] = point(i, ratio);
        const [lx, ly] = point(i, 1.32);
        const isHigh = v >= 145;
        return (
          <g key={i}>
            <circle cx={px} cy={py} r={isHigh ? 3.2 : 2.3} fill={isHigh ? "#fbbf24" : accent} />
            <text x={lx} y={ly - 4} textAnchor="middle" className="card-radar-label">
              {labels[i]}
            </text>
            <text x={lx} y={ly + 9} textAnchor="middle" className={`card-radar-val ${isHigh ? "high" : ""}`}>
              {v}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function StarRow({ stars, maxStars, size = 12 }: { stars: number; maxStars: number; size?: number }) {
  return (
    <span className="card-star-row" aria-label={`${stars} / ${maxStars} stars`}>
      {Array.from({ length: maxStars }, (_, i) => (
        <Star
          key={i}
          size={size}
          className={i < stars ? "card-star-lit" : "card-star-dim"}
          fill={i < stars ? "currentColor" : "none"}
        />
      ))}
    </span>
  );
}

export function CharacterCardTile({
  entity,
  stars = 0,
  maxStars = 2,
  activeSkin = "classic",
  activeStage = 0,
  favorite = false,
  badgeText,
  locale,
  onClick,
  canStarUp = false,
}: {
  entity: CardEntity;
  stars?: number;
  maxStars?: number;
  activeSkin?: "classic" | "relic";
  activeStage?: number;
  favorite?: boolean;
  badgeText?: string;
  locale: string;
  onClick?: () => void;
  canStarUp?: boolean;
}) {
  const stage = entity.stages?.[activeStage] || entity.stages?.[0];
  const displayName = locale === "en" && entity.name_en ? entity.name_en : entity.name;
  const displayRole = locale === "en" && entity.role_en ? entity.role_en : entity.role;
  const relicAccent = entity.relic?.accent || "#f0a642";
  const isRelic = activeSkin === "relic";

  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "char-card",
        `rarity-${entity.rarity.toLowerCase()}`,
        `star-tier-${Math.min(6, Math.max(0, stars))}`,
        entity.is_limited ? "is-limited" : "",
        isRelic ? "skin-relic" : "",
      ].filter(Boolean).join(" ")}
      style={isRelic ? ({ "--relic-accent": relicAccent } as React.CSSProperties) : undefined}
    >
      <div className="char-card-scene-wrap">
        <PixelSceneCanvas entity={entity} skin={activeSkin} stageIndex={activeStage} />
        <span className={`rarity-pill rarity-${entity.rarity.toLowerCase()}`}>
          {entity.is_limited ? (locale === "zh-CN" ? "限定 UR" : "LTD UR") : entity.rarity}
        </span>
        {badgeText && <span className="char-card-top-tag">{badgeText}</span>}
        {favorite && (
          <span className="char-card-fav" aria-label="favorite">
            <Heart size={12} fill="currentColor" />
          </span>
        )}
        {canStarUp && (
          <span className="char-card-starup-dot" title={locale === "zh-CN" ? "可升星" : "Can Star Up"}>
            <Sparkles size={11} />
          </span>
        )}
      </div>

      <div className="char-card-body">
        <div className="char-card-name-row">
          <strong className="char-card-name">{displayName}</strong>
        </div>
        <p className="char-card-meta">
          {entity.place || entity.region} · {displayRole}
        </p>
        <div className="char-card-foot">
          <StarRow stars={stars} maxStars={maxStars} size={13} />
          {isRelic && entity.relic?.name ? (
            <span className="char-card-skin-pill">
              {locale === "en" && entity.relic.name_en ? entity.relic.name_en : entity.relic.name}
            </span>
          ) : (
            <span className="char-card-year">{formatEraYear(stage?.year ?? entity.era_year, locale)}</span>
          )}
        </div>
      </div>
    </button>
  );
}
