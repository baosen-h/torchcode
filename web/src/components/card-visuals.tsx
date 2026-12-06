"use client";

import { useEffect, useRef } from "react";
import { Heart, Sparkles, Star } from "lucide-react";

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

function seededRand(seed: number) {
  let state = (seed >>> 0) || 1337;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Crisp 72x42 procedural pixel-art diorama.
 * Classic skin renders a pure era/region scene; Relic skin renders a distinct signature-relic theme.
 */
export function PixelSceneCanvas({
  entity,
  skin = "classic",
  stageMood = "orchard",
  stars = 0,
  className = "",
}: {
  entity: CardEntity;
  skin?: "classic" | "relic";
  stageMood?: string;
  stars?: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = 72;
    const seed = (entity.visual_seed || 9973) + (skin === "relic" ? 77713 : 0);
    const rng = seededRand(seed);
    const theme = entity.relic?.theme || "lantern_road";
    const accent = entity.relic?.accent || "#f0a642";
    const isRelic = skin === "relic";

    ctx.imageSmoothingEnabled = false;

    // 1. Sky backdrop
    const skyPalettes: Record<string, [string, string, string]> = {
      orchard: ["#1c2940", "#2b3e58", "#405570"],
      dusk: ["#241b35", "#4a2c4a", "#7c4752"],
      starlight: ["#0e1324", "#17203a", "#233056"],
      lab: ["#131c26", "#1d2e3d", "#244354"],
      study: ["#1f1c18", "#312922", "#47392e"],
    };
    const [s0, s1, s2] = isRelic
      ? ["#0c0f1d", "#181d34", "#282647"]
      : skyPalettes[stageMood] || skyPalettes.orchard;

    ctx.fillStyle = s0;
    ctx.fillRect(0, 0, W, 11);
    ctx.fillStyle = s1;
    ctx.fillRect(0, 11, W, 9);
    ctx.fillStyle = s2;
    ctx.fillRect(0, 20, W, 8);

    // Stars & celestial accents (richer at 3★+ or Relic skin)
    const starCount = isRelic ? 20 : stars >= 3 ? 14 : 7;
    for (let i = 0; i < starCount; i++) {
      const sx = Math.floor(rng() * W);
      const sy = Math.floor(rng() * 21);
      ctx.fillStyle = i % 4 === 0 && isRelic ? accent : i % 2 === 0 ? "#dbe7ff" : "#8ea4cc";
      ctx.fillRect(sx, sy, 1, 1);
    }

    // Moon / celestial halo
    if (isRelic || stageMood === "starlight" || stageMood === "dusk") {
      ctx.fillStyle = isRelic ? accent : "#f5e4b8";
      const mx = isRelic && theme === "moonlit_gourd" ? 54 : 56;
      const my = 8;
      ctx.fillRect(mx, my, 5, 5);
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.fillRect(mx - 1, my - 1, 7, 7);
    }

    // 2. Ground & path
    ctx.fillStyle = isRelic ? "#1b202b" : entity.era_year < 500 ? "#3c342b" : "#262b33";
    ctx.fillRect(0, 26, W, 16);
    ctx.fillStyle = isRelic ? "#262d3d" : "#343944";
    ctx.fillRect(0, 31, W, 5);
    // Cobblestone pixels
    for (let x = 2; x < W; x += 6) {
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.fillRect(x, 32 + (x % 2), 3, 1);
    }

    // 3. Background architecture / nature
    const drawTree = (tx: number, ty: number, leafColor: string, fruitColor?: string) => {
      ctx.fillStyle = "#5b3e2b";
      ctx.fillRect(tx + 2, ty + 6, 2, 5);
      ctx.fillStyle = leafColor;
      ctx.fillRect(tx, ty + 1, 6, 5);
      ctx.fillRect(tx + 1, ty, 4, 2);
      if (fruitColor) {
        ctx.fillStyle = fruitColor;
        ctx.fillRect(tx + 1, ty + 3, 1, 1);
        ctx.fillRect(tx + 4, ty + 2, 1, 1);
        ctx.fillRect(tx + 3, ty + 5, 1, 1);
      }
    };

    const drawBuilding = (bx: number, by: number, bw: number, bh: number, wall: string, roof: string) => {
      ctx.fillStyle = wall;
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = roof;
      ctx.fillRect(bx - 1, by - 2, bw + 2, 3);
      ctx.fillStyle = "#f2c97d";
      for (let wx = bx + 2; wx < bx + bw - 2; wx += 4) {
        ctx.fillRect(wx, by + 3, 2, 2);
      }
    };

    if (isRelic) {
      // Dedicated Relic Skin showcase props!
      if (theme === "apple_orchard") {
        drawTree(10, 17, "#2f6b47", "#ff5f4c");
        drawTree(52, 16, "#285e3e", "#ff5f4c");
        // Falling glowing apple beside character
        ctx.fillStyle = "#ff5f4c";
        ctx.fillRect(44, 24, 2, 2);
        ctx.fillStyle = "#86efac";
        ctx.fillRect(45, 23, 1, 1);
      } else if (theme === "radium_glow") {
        drawBuilding(8, 16, 16, 12, "#2a3542", "#1f2933");
        // Luminous cyan radium flask on table
        ctx.fillStyle = "#4ee4d2";
        ctx.fillRect(45, 25, 3, 4);
        ctx.fillStyle = "rgba(78, 228, 210, 0.28)";
        ctx.fillRect(43, 23, 7, 8);
      } else if (theme === "enigma_rotor" || theme === "relay_pulse") {
        // Glowing golden/cyan mechanical gears & signal pulses
        ctx.fillStyle = accent;
        ctx.fillRect(10, 14, 7, 7);
        ctx.fillStyle = "#141824";
        ctx.fillRect(12, 16, 3, 3);
        ctx.fillStyle = accent;
        ctx.fillRect(52, 17, 6, 6);
        ctx.fillStyle = "#141824";
        ctx.fillRect(54, 19, 2, 2);
        for (let x = 20; x < 50; x += 4) {
          ctx.fillStyle = accent;
          ctx.fillRect(x, 19 + (x % 8 === 0 ? -1 : 1), 2, 1);
        }
      } else if (theme === "cosmic_watch" || theme === "astrolabe_gold") {
        // Golden orbital ring & clock hands in the sky
        ctx.fillStyle = accent;
        for (let a = 0; a < 16; a++) {
          const rx = Math.round(36 + Math.cos((a / 16) * Math.PI * 2) * 18);
          const ry = Math.round(14 + Math.sin((a / 16) * Math.PI * 2) * 7);
          ctx.fillRect(rx, ry, 1, 1);
        }
        drawBuilding(9, 17, 12, 11, "#2f3347", "#484d69");
      } else if (theme === "moonlit_gourd") {
        // Mountain peaks + silver river reflection
        ctx.fillStyle = "#24304a";
        ctx.fillRect(4, 19, 14, 8);
        ctx.fillRect(8, 15, 7, 4);
        ctx.fillRect(50, 18, 16, 9);
        ctx.fillRect(55, 14, 7, 4);
        ctx.fillStyle = "#6ad3ff";
        ctx.fillRect(44, 28, 16, 1);
        ctx.fillRect(48, 30, 10, 1);
      } else if (theme === "star_telescope") {
        // Jupiter + 4 tiny Galilean moons + brass telescope
        ctx.fillStyle = "#f4b97c";
        ctx.fillRect(15, 9, 4, 4);
        ctx.fillStyle = "#e0f2fe";
        ctx.fillRect(11, 11, 1, 1);
        ctx.fillRect(13, 10, 1, 1);
        ctx.fillRect(21, 11, 1, 1);
        ctx.fillRect(23, 10, 1, 1);
        ctx.fillStyle = accent;
        ctx.fillRect(46, 24, 6, 2);
        ctx.fillRect(48, 26, 2, 5);
      } else if (theme === "starlight_score") {
        // Floating glowing musical notes
        ctx.fillStyle = accent;
        for (const [nx, ny] of [[14, 15], [22, 11], [48, 12], [56, 16]]) {
          ctx.fillRect(nx, ny, 2, 2);
          ctx.fillRect(nx + 1, ny - 3, 1, 4);
        }
      } else {
        // Elegant glowing relic aura plinth + trees
        drawTree(10, 17, "#2a4752");
        drawTree(54, 17, "#2a4752");
        ctx.fillStyle = accent;
        ctx.fillRect(46, 25, 3, 3);
        ctx.fillStyle = "rgba(255,255,255,0.22)";
        ctx.fillRect(45, 24, 5, 5);
      }
    } else {
      // Classic pure historical diorama
      drawBuilding(8, 16, 14, 11, "#3b3842", "#594842");
      drawBuilding(49, 17, 15, 10, "#353c48", "#4d5566");
      drawTree(24, 18, "#2e5c45");
      drawTree(64, 18, "#2a523e");
      // Warm street lamp
      ctx.fillStyle = "#52525b";
      ctx.fillRect(45, 20, 1, 8);
      ctx.fillStyle = "#f5c451";
      ctx.fillRect(44, 19, 3, 2);
    }

    // 4. Pixel Human Sprite (centered at x=36, y=27)
    const cx = 34;
    const cy = 24;
    const skinTones = ["#f2c9a6", "#e4b28a", "#c89068", "#f6d7bc"];
    const hairColors = ["#272324", "#4a3324", "#8a623c", "#d6d3d1", "#1e293b"];
    const robeColors = isRelic
      ? [accent, "#2b2f42"]
      : ["#4f6d9a", "#7b4b5c", "#3f6e5c", "#8a643d", "#554b7a", "#3f4f63"];
    const skinTone = skinTones[Math.floor(rng() * skinTones.length)];
    const hairColor = entity.era_year < 1850 && (entity.stages?.[0]?.age || 40) > 52
      ? "#d6d3d1"
      : hairColors[Math.floor(rng() * hairColors.length)];
    const outfitColor = isRelic ? accent : robeColors[Math.floor(rng() * robeColors.length)];

    // Ground shadow
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(cx - 1, cy + 12, 8, 2);
    // Body / coat
    ctx.fillStyle = outfitColor;
    ctx.fillRect(cx, cy + 6, 6, 6);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(cx, cy + 10, 6, 2);
    // Head
    ctx.fillStyle = skinTone;
    ctx.fillRect(cx + 1, cy + 1, 4, 5);
    // Hair
    ctx.fillStyle = hairColor;
    ctx.fillRect(cx, cy, 6, 2);
    if (entity.gender === 1) {
      ctx.fillRect(cx, cy + 1, 1, 5);
      ctx.fillRect(cx + 5, cy + 1, 1, 5);
    }
    // Eyes
    ctx.fillStyle = "#111318";
    ctx.fillRect(cx + 2, cy + 3, 1, 1);
    ctx.fillRect(cx + 4, cy + 3, 1, 1);
  }, [entity, skin, stageMood, stars]);

  return (
    <canvas
      ref={ref}
      width={72}
      height={42}
      className={`card-pixel-canvas ${className}`}
      aria-hidden="true"
    />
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
            <text
              x={lx}
              y={ly - 4}
              textAnchor="middle"
              className="card-radar-label"
            >
              {labels[i]}
            </text>
            <text
              x={lx}
              y={ly + 9}
              textAnchor="middle"
              className={`card-radar-val ${isHigh ? "high" : ""}`}
            >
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
        <PixelSceneCanvas
          entity={entity}
          skin={activeSkin}
          stageMood={stage?.mood || "orchard"}
          stars={stars}
        />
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
          <StarRow stars={stars} maxStars={maxStars} size={11} />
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
