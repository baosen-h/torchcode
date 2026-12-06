"use client";

import React from "react";
import type { SpireDeckCard, SpireEnemy } from "@/lib/spire-engine";

/**
 * Custom dark-fantasy animated SVG creatures for Endless Spire enemies & bosses
 * (replaces plain emojis with atmospheric, breathing, glowing illustrated entities).
 */
export function SpireMonsterSvg({ enemy }: { enemy: SpireEnemy }) {
  const n = enemy.name_en.toLowerCase();

  // Boss 1: Entropy Colossus
  if (n.includes("entropy colossus")) {
    return (
      <svg viewBox="0 0 160 150" className="spire-monster-svg is-boss" aria-hidden="true">
        <defs>
          <radialGradient id="bossGlow1" cx="50%" cy="45%" r="50%">
            <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="80" cy="72" r="64" fill="url(#bossGlow1)" />
        <g className="monster-orbit-slow">
          <circle cx="80" cy="70" r="52" fill="none" stroke="rgba(245,196,81,0.35)" strokeWidth="1.5" strokeDasharray="8 6" />
          <polygon points="80,14 85,22 75,22" fill="#f5c451" />
          <polygon points="80,126 85,118 75,118" fill="#f5c451" />
        </g>
        <path d="M46 124 L56 62 L80 42 L104 62 L114 124 Z" fill="#231c24" stroke="#f5c451" strokeWidth="2.5" />
        <path d="M32 76 L54 58 L48 92 Z M128 76 L106 58 L112 92 Z" fill="#312428" stroke="#f59e0b" strokeWidth="2" />
        <polygon points="64,40 72,22 80,36 88,22 96,40" fill="#f5c451" />
        <ellipse cx="80" cy="68" rx="18" ry="12" fill="#120d14" stroke="#fbbf24" strokeWidth="1.8" />
        <circle cx="80" cy="68" r="6" fill="#ff4d6d" className="monster-core-pulse" />
        <path d="M64 94 L80 106 L96 94" fill="none" stroke="#f59e0b" strokeWidth="2.5" />
      </svg>
    );
  }

  // Boss 2: Phantom of Babel
  if (n.includes("babel")) {
    return (
      <svg viewBox="0 0 160 150" className="spire-monster-svg is-boss" aria-hidden="true">
        <defs>
          <radialGradient id="bossGlow2" cx="50%" cy="48%" r="50%">
            <stop offset="0%" stopColor="#c084fc" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#c084fc" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="80" cy="74" r="64" fill="url(#bossGlow2)" />
        <g className="monster-orbit-slow">
          <ellipse cx="80" cy="74" rx="58" ry="20" fill="none" stroke="rgba(192,132,252,0.55)" strokeWidth="2" strokeDasharray="10 5" />
        </g>
        <polygon points="80,18 106,56 96,126 64,126 54,56" fill="#1e172c" stroke="#c084fc" strokeWidth="2.5" />
        <line x1="60" y1="68" x2="100" y2="68" stroke="#e879f9" strokeWidth="2" />
        <line x1="62" y1="92" x2="98" y2="92" stroke="#a855f7" strokeWidth="2" />
        <circle cx="80" cy="52" r="9" fill="#f0abfc" className="monster-core-pulse" />
        <polygon points="36,52 48,44 44,64" fill="#c084fc" opacity="0.7" />
        <polygon points="124,52 112,44 116,64" fill="#c084fc" opacity="0.7" />
      </svg>
    );
  }

  // Boss 3: Chronos Devourer
  if (n.includes("chronos")) {
    return (
      <svg viewBox="0 0 160 150" className="spire-monster-svg is-boss" aria-hidden="true">
        <defs>
          <radialGradient id="bossGlow3" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.44" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="80" cy="74" r="64" fill="url(#bossGlow3)" />
        <g className="monster-orbit-slow">
          <circle cx="80" cy="74" r="50" fill="none" stroke="#38bdf8" strokeWidth="2" strokeDasharray="4 6" />
        </g>
        <polygon points="48,26 112,26 84,74 112,122 48,122 76,74" fill="#132234" stroke="#38bdf8" strokeWidth="2.6" />
        <polygon points="62,36 98,36 80,64" fill="#f5c451" opacity="0.85" />
        <polygon points="80,84 96,112 64,112" fill="#38bdf8" opacity="0.85" />
        <circle cx="80" cy="74" r="7" fill="#ffffff" className="monster-core-pulse" />
      </svg>
    );
  }

  // Mist Weaver / Void Observer (Cosmic Floating Eye)
  if (n.includes("mist") || n.includes("observer")) {
    return (
      <svg viewBox="0 0 140 130" className="spire-monster-svg" aria-hidden="true">
        <defs>
          <radialGradient id="eyeGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#a855f7" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#a855f7" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="70" cy="64" r="52" fill="url(#eyeGlow)" />
        <g className="monster-orbit-slow">
          <circle cx="70" cy="64" r="42" fill="none" stroke="rgba(192,132,252,0.5)" strokeWidth="1.8" strokeDasharray="12 6" />
          <circle cx="112" cy="64" r="4" fill="#e879f9" />
          <circle cx="28" cy="64" r="4" fill="#38bdf8" />
        </g>
        <path d="M24 64 Q70 24 116 64 Q70 104 24 64 Z" fill="#1e162e" stroke="#c084fc" strokeWidth="2.5" />
        <circle cx="70" cy="64" r="18" fill="#3b1d5e" stroke="#e879f9" strokeWidth="2" />
        <circle cx="70" cy="64" r="8" fill="#ff4d6d" className="monster-core-pulse" />
        <circle cx="65" cy="59" r="3" fill="#ffffff" />
      </svg>
    );
  }

  // Cinder Alchemist / Abyss Stalker (Flame / Shadow Wraith)
  if (n.includes("cinder") || n.includes("stalker")) {
    return (
      <svg viewBox="0 0 140 130" className="spire-monster-svg" aria-hidden="true">
        <defs>
          <radialGradient id="fireGlow" cx="50%" cy="55%" r="50%">
            <stop offset="0%" stopColor="#f97316" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="70" cy="68" r="52" fill="url(#fireGlow)" />
        <path d="M40 112 Q46 52 70 24 Q94 52 100 112 Q84 98 70 110 Q56 98 40 112 Z" fill="#2b161a" stroke="#fb923c" strokeWidth="2.4" />
        <path d="M52 52 L64 60 L54 64 Z M88 52 L76 60 L86 64 Z" fill="#fde047" className="monster-core-pulse" />
        <circle cx="70" cy="84" r="10" fill="#ef4444" opacity="0.7" />
        <path d="M30 74 Q42 64 48 80 M110 74 Q98 64 92 80" fill="none" stroke="#f97316" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }

  // Clockwork Arbiter (Mechanical Gears)
  if (n.includes("clockwork")) {
    return (
      <svg viewBox="0 0 140 130" className="spire-monster-svg" aria-hidden="true">
        <g className="monster-orbit-slow">
          <circle cx="70" cy="64" r="38" fill="#231f1b" stroke="#f5c451" strokeWidth="5" strokeDasharray="10 6" />
        </g>
        <circle cx="70" cy="64" r="24" fill="#18161a" stroke="#fbbf24" strokeWidth="2.5" />
        <polygon points="70,46 84,64 70,82 56,64" fill="#ef4444" className="monster-core-pulse" />
        <circle cx="70" cy="64" r="5" fill="#fffbeb" />
      </svg>
    );
  }

  // Default Armored Sentinel / Knight / Colossus
  return (
    <svg viewBox="0 0 140 130" className="spire-monster-svg" aria-hidden="true">
      <defs>
        <radialGradient id="guardGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f87171" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#f87171" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="70" cy="66" r="50" fill="url(#guardGlow)" />
      <path d="M38 36 L70 22 L102 36 L96 92 L70 114 L44 92 Z" fill="#232430" stroke="#94a3b8" strokeWidth="2.6" />
      <path d="M48 44 L70 34 L92 44 L88 86 L70 102 L52 86 Z" fill="#171822" stroke="#f59e0b" strokeWidth="1.6" />
      <rect x="54" y="54" width="32" height="8" rx="4" fill="#ef4444" className="monster-core-pulse" />
      <path d="M58 76 L70 86 L82 76" fill="none" stroke="#94a3b8" strokeWidth="2.2" />
    </svg>
  );
}

/**
 * Ornate Slay-the-Spire style Card Art Emblem inside every hand card.
 */
export function SpireCardArtSvg({ card }: { card: SpireDeckCard }) {
  const eff = card.effects || {};
  if (card.kind === "curse") {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="14" fill="none" stroke="#71717a" strokeWidth="2" strokeDasharray="4 3" />
        <path d="M32 13 L48 29 M48 13 L32 29" stroke="#a1a1aa" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (eff.burn) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <path d="M40 5 Q52 17 48 31 Q40 38 32 31 Q28 17 40 5 Z" fill="#f97316" opacity="0.88" />
        <path d="M40 13 Q46 21 44 29 Q40 33 36 29 Q34 21 40 13 Z" fill="#fde047" />
      </svg>
    );
  }
  if (eff.aoe_damage || card.kind === "burst") {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <polygon points="40,4 45,16 58,21 45,26 40,38 35,26 22,21 35,16" fill="#f5c451" />
        <circle cx="40" cy="21" r="5" fill="#fffbeb" />
      </svg>
    );
  }
  if (eff.block && !eff.damage) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <path d="M26 8 L40 4 L54 8 L52 24 L40 36 L28 24 Z" fill="#1e3a5f" stroke="#38bdf8" strokeWidth="2.2" />
        <path d="M40 10 L40 30 M32 18 L48 18" stroke="#bae6fd" strokeWidth="2" />
      </svg>
    );
  }
  if (eff.heal) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <rect x="36" y="7" width="8" height="28" rx="2" fill="#4ade80" />
        <rect x="26" y="17" width="28" height="8" rx="2" fill="#4ade80" />
      </svg>
    );
  }
  if (card.kind === "buff" || card.kind === "control") {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="13" fill="none" stroke="#c084fc" strokeWidth="2.2" />
        <polygon points="40,10 49,26 31,26" fill="#e879f9" opacity="0.85" />
      </svg>
    );
  }
  // Attack crossed sword arc
  return (
    <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
      <path d="M22 33 Q40 6 58 11" fill="none" stroke="#fb7185" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M24 31 Q41 11 56 14" fill="none" stroke="#fff1f2" strokeWidth="1.5" strokeLinecap="round" />
      <polygon points="56,11 63,9 59,17" fill="#fde68a" />
    </svg>
  );
}
