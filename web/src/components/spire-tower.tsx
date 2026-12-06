"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Coins,
  Flame,
  Heart,
  Layers,
  Map as MapIcon,
  RotateCcw,
  Search,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  X,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import {
  buyShopItem,
  chooseCampfireAction,
  chooseNeowBlessing,
  claimSpoilItem,
  discardHandForEnemyTurn,
  drinkSpirePotion,
  enterMapNode,
  finishEnemyTurnAndDraw,
  getSelectableMapNodeIds,
  heroMaxHpContribution,
  MapNodeType,
  openTreasureChest,
  playSpireCard,
  previewCardDamage,
  resolveEventChoice,
  resolveSingleEnemyTurn,
  returnToMapOrNextAct,
  SpireDeckCard,
  SpirePotion,
  SpireRunState,
  startSpireRun,
} from "@/lib/spire-engine";
import { mountSpireVfxCanvas, SpireVfxHandle, SpireVfxType } from "@/lib/spire-vfx";
import { CollectionCard, PixelHeroSpriteCanvas, PixelSceneCanvas, Rarity, StarRow } from "./card-visuals";
import { SpireCardArtSvg, SpireMonsterSvg } from "./spire-monsters";

export interface TowerSummary {
  best_floor: number;
  best_loop: number;
  total_runs: number;
  claimed_floor_milestone: number;
  best_squad: { card_key: string; name: string; rarity: string; stars: number }[];
  recent_runs: {
    floor: number;
    loop: number;
    squad: { card_key: string; name: string; rarity: string; stars: number }[];
    relics_count: number;
    turns_played: number;
    ended_at: number;
  }[];
}

const RARITY_SORT: Record<Rarity, number> = { UR: 5, SSR: 4, SR: 3, R: 2, N: 1 };
const ROSTER_PAGE_SIZE = 12;

const TOWER_MILESTONES = [
  { floor: 5, icon: "🎁", zh: "中层密室", en: "Mid Vault" },
  { floor: 10, icon: "👑", zh: "第一幕首领", en: "Act 1 Boss" },
  { floor: 20, icon: "👁️", zh: "第二幕首领", en: "Act 2 Boss" },
  { floor: 30, icon: "⏳", zh: "第三幕终局", en: "Act 3 Boss" },
  { floor: 31, icon: "∞", zh: "无尽轮回", en: "Endless Loop" },
];

const MAP_NODE_META: Record<MapNodeType, { icon: string; zh: string; en: string }> = {
  combat: { icon: "👹", zh: "敌人", en: "Enemy" },
  elite: { icon: "😈", zh: "精英", en: "Elite" },
  event: { icon: "❓", zh: "未知", en: "Unknown" },
  shop: { icon: "💰", zh: "商人", en: "Merchant" },
  campfire: { icon: "🔥", zh: "休整", en: "Rest" },
  treasure: { icon: "🎁", zh: "宝箱", en: "Treasure" },
  boss: { icon: "👑", zh: "首领", en: "Boss" },
};

export function buildPageWindow(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "...")[] = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push("...");
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push("...");
  pages.push(total);
  return pages;
}

function pickCardVfx(card: SpireDeckCard): SpireVfxType {
  const eff = card.effects || {};
  if (eff.burn) return "fire";
  if (eff.aoe_damage || card.specialRule === "boomerang") return "sweep";
  if (eff.pierce) return "lightning";
  if (card.kind === "burst" || (card.cost >= 2 && (eff.damage || card.specialRule === "body_slam"))) return "heavy";
  if (eff.damage || card.specialRule === "body_slam") return "slash";
  if (eff.heal) return "heal";
  if (eff.block) return "block";
  return "buff";
}

function buildSegmentedArrowPoints(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  steps = 15,
): { x: number; y: number; angle: number; scale: number }[] {
  const pts: { x: number; y: number; angle: number; scale: number }[] = [];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const x = inv * inv * x0 + 2 * inv * t * cx + t * t * x1;
    const y = inv * inv * y0 + 2 * inv * t * cy + t * t * y1;
    const dx = 2 * inv * (cx - x0) + 2 * t * (x1 - cx);
    const dy = 2 * inv * (cy - y0) + 2 * t * (y1 - cy);
    pts.push({
      x,
      y,
      angle: (Math.atan2(dy, dx) * 180) / Math.PI,
      scale: 0.68 + t * 0.48,
    });
  }
  return pts;
}

export function SpireTowerPanel({
  collection,
  tower,
  onSyncState,
}: {
  collection: CollectionCard[];
  tower: TowerSummary;
  onSyncState: (nextState: unknown) => void;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";

  const sortedCollection = useMemo(
    () =>
      [...collection].sort(
        (a, b) =>
          (RARITY_SORT[b.rarity] - RARITY_SORT[a.rarity]) ||
          (b.stars - a.stars) ||
          (b.obtained_at - a.obtained_at),
      ),
    [collection],
  );

  // Lobby roster filter + pagination
  const [rosterRarity, setRosterRarity] = useState<"ALL" | Rarity>("ALL");
  const [rosterQuery, setRosterQuery] = useState("");
  const [rosterPage, setRosterPage] = useState(1);

  const filteredRoster = useMemo(() => {
    const q = rosterQuery.trim().toLowerCase();
    return sortedCollection.filter((card) => {
      if (rosterRarity !== "ALL" && card.rarity !== rosterRarity) return false;
      if (q) {
        const hay = `${card.entity.name} ${card.entity.name_en || ""} ${card.entity.role || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sortedCollection, rosterRarity, rosterQuery]);

  const rosterTotalPages = Math.max(1, Math.ceil(filteredRoster.length / ROSTER_PAGE_SIZE));
  const safeRosterPage = Math.min(rosterPage, rosterTotalPages);
  const pagedRoster = useMemo(
    () => filteredRoster.slice((safeRosterPage - 1) * ROSTER_PAGE_SIZE, safeRosterPage * ROSTER_PAGE_SIZE),
    [filteredRoster, safeRosterPage],
  );

  const [selectedKeys, setSelectedKeys] = useState<string[]>(() =>
    sortedCollection.slice(0, 3).map((c) => c.card_key),
  );
  const [run, setRun] = useState<SpireRunState | null>(null);
  const [upgradeMode, setUpgradeMode] = useState(false);
  const [shopRemoveMode, setShopRemoveMode] = useState(false);
  const [showDeckModal, setShowDeckModal] = useState(false);
  const [runResult, setRunResult] = useState<{
    is_new_best: boolean;
    best_floor: number;
    stardust_reward: number;
  } | null>(null);

  // Combat visual feedback & choreography states
  const vfxCanvasRef = useRef<HTMLCanvasElement>(null);
  const vfxHandleRef = useRef<SpireVfxHandle | null>(null);
  const [arenaShake, setArenaShake] = useState<"none" | "light" | "heavy">("none");
  const [hitEnemyIds, setHitEnemyIds] = useState<string[]>([]);
  const [heroLungeKey, setHeroLungeKey] = useState<string | null>(null);
  const [enemyLungeId, setEnemyLungeId] = useState<string | null>(null);
  const [playerHitFlash, setPlayerHitFlash] = useState(false);
  const [hoveredCardIdx, setHoveredCardIdx] = useState<number | null>(null);
  const [castingCard, setCastingCard] = useState<SpireDeckCard | null>(null);
  const [enemyTurnBusy, setEnemyTurnBusy] = useState(false);
  const [turnBanner, setTurnBanner] = useState<{ text: string; tone: "player" | "enemy" } | null>(null);
  const runPhase = run?.phase ?? null;

  useEffect(() => {
    if (runPhase !== "combat") return;
    const canvas = vfxCanvasRef.current;
    if (!canvas) return;
    const handle = mountSpireVfxCanvas(canvas);
    vfxHandleRef.current = handle;
    return () => {
      handle.destroy();
      vfxHandleRef.current = null;
    };
  }, [runPhase]);

  function flashBanner(text: string, tone: "player" | "enemy") {
    setTurnBanner({ text, tone });
    window.setTimeout(() => setTurnBanner(null), 780);
  }

  function triggerShake(level: "light" | "heavy") {
    setArenaShake("none");
    window.requestAnimationFrame(() => setArenaShake(level));
    window.setTimeout(() => setArenaShake("none"), 360);
  }

  const effectiveSelectedKeys = useMemo(() => {
    const ownedSet = new Set(collection.map((c) => c.card_key));
    const valid = selectedKeys.filter((k) => ownedSet.has(k));
    if (valid.length > 0) return valid;
    return sortedCollection.slice(0, 3).map((c) => c.card_key);
  }, [collection, selectedKeys, sortedCollection]);

  const squadCards = useMemo(
    () =>
      effectiveSelectedKeys
        .map((k) => collection.find((c) => c.card_key === k))
        .filter((c): c is CollectionCard => Boolean(c)),
    [collection, effectiveSelectedKeys],
  );

  function toggleSquadHero(cardKey: string) {
    playSfx("tick");
    setSelectedKeys((prev) => {
      const base = prev.length ? prev : effectiveSelectedKeys;
      if (base.includes(cardKey)) {
        return base.length > 1 ? base.filter((k) => k !== cardKey) : base;
      }
      if (base.length >= 3) return [...base.slice(1), cardKey];
      return [...base, cardKey];
    });
  }

  async function saveRunRecord(finalRun: SpireRunState, floorCleared: number) {
    try {
      const res = await api<{
        is_new_best: boolean;
        best_floor: number;
        stardust_reward: number;
        state: unknown;
      }>("/cards/tower/record", {
        method: "POST",
        body: JSON.stringify({
          floor_reached: Math.max(1, floorCleared),
          loop_reached: finalRun.loop,
          squad: finalRun.squad.map((c) => ({
            card_key: c.card_key,
            name: c.entity.name,
            rarity: c.rarity,
            stars: c.stars,
          })),
          relics_count: finalRun.relics.length,
          turns_played: finalRun.totalTurns,
        }),
      });
      setRunResult({
        is_new_best: res.is_new_best,
        best_floor: res.best_floor,
        stardust_reward: res.stardust_reward,
      });
      onSyncState(res.state);
    } catch {
      // Keep local summary smooth
    }
  }

  function handleBeginRun() {
    if (squadCards.length === 0) return;
    playSfx("levelUp");
    setRunResult(null);
    setUpgradeMode(false);
    setShopRemoveMode(false);
    setHoveredCardIdx(null);
    setEnemyTurnBusy(false);
    setRun(startSpireRun(squadCards));
  }

  function handleEnterMapNode(nodeId: string) {
    if (!run || run.phase !== "map") return;
    const next = enterMapNode(run, nodeId);
    if (next === run) return;
    setUpgradeMode(false);
    setShopRemoveMode(false);
    setHoveredCardIdx(null);
    setEnemyTurnBusy(false);
    if (next.phase === "combat") {
      playSfx("impact", next.currentEncounterTier === "boss" ? 4 : 2);
      flashBanner(zh ? `第 ${next.floor} 层 · 玩家回合` : `FLOOR ${next.floor} · PLAYER TURN`, "player");
    } else {
      playSfx("nav");
    }
    setRun(next);
  }

  function handlePlayCard(card: SpireDeckCard) {
    if (!run || run.phase !== "combat" || enemyTurnBusy || card.cost > run.energy) return;
    setHoveredCardIdx(null);

    // Center-stage card cast flash (STS2 Image 5 signature!)
    setCastingCard(card);
    window.setTimeout(() => setCastingCard((c) => (c?.uid === card.uid ? null : c)), 320);

    const prevEnemies = run.enemies;
    const prevBlock = run.block;
    const prevHp = run.hp;
    const next = playSpireCard(run, card.uid);

    // Hero forward lunge
    const actorKey = card.ownerKey || run.squad[0]?.card_key || null;
    if (actorKey) {
      setHeroLungeKey(actorKey);
      window.setTimeout(() => setHeroLungeKey(null), 290);
    }

    const vfx = vfxHandleRef.current;
    const cardVfx = pickCardVfx(card);
    const hitIds: string[] = [];
    let biggestHit = 0;

    prevEnemies.forEach((before, idx) => {
      const after = next.enemies[idx];
      if (!after) return;
      const hpDiff = before.hp - after.hp;
      const blkDiff = before.block - after.block;
      const totalDmg = hpDiff + Math.max(0, blkDiff);
      if (totalDmg > 0 || after.burn > before.burn || after.vulnerable > before.vulnerable || after.weak > before.weak) {
        const ex = prevEnemies.length === 1 ? 0.74 : idx === 0 ? 0.63 : 0.84;
        const ey = 0.48;
        if (totalDmg > 0) {
          hitIds.push(before.id);
          biggestHit = Math.max(biggestHit, totalDmg);
          vfx?.play(cardVfx, ex, ey, 0.28, 0.54);
          vfx?.floatText(
            `${totalDmg}`,
            ex,
            ey - 0.14,
            totalDmg >= 16 ? "#fde047" : "#ffffff",
            totalDmg >= 20 ? 1.35 : 1.05,
          );
        }
        if (after.burn > before.burn) {
          if (totalDmg === 0) vfx?.play("fire", ex, ey);
          vfx?.floatText(`🔥+${after.burn - before.burn}`, ex + 0.04, ey - 0.02, "#fb923c", 0.72);
        }
        if (after.vulnerable > before.vulnerable) {
          vfx?.floatText(zh ? "易伤!" : "VULN!", ex - 0.04, ey - 0.02, "#f5c451", 0.7);
        }
        if (after.weak > before.weak) {
          vfx?.floatText(zh ? "虚弱!" : "WEAK!", ex + 0.03, ey + 0.06, "#c084fc", 0.7);
        }
      }
    });

    if (hitIds.length > 0) {
      setHitEnemyIds(hitIds);
      window.setTimeout(() => setHitEnemyIds([]), 280);
      triggerShake(biggestHit >= 15 || hitIds.length > 1 ? "heavy" : "light");
    }

    if (next.block > prevBlock) {
      vfx?.play("block", 0.26, 0.52);
      vfx?.floatText(`🛡️ +${next.block - prevBlock}`, 0.27, 0.34, "#7dd3fc", 0.85);
    }
    if (next.hp > prevHp) {
      vfx?.play("heal", 0.26, 0.52);
      vfx?.floatText(`+${next.hp - prevHp}`, 0.27, 0.28, "#4ade80", 0.95);
    } else if (next.hp < prevHp) {
      vfx?.floatText(`-${prevHp - next.hp}`, 0.27, 0.32, "#ef4444", 0.85);
    }
    if (card.specialRule === "gain_strength" || card.specialRule === "echo_next") {
      vfx?.play("buff", 0.26, 0.52);
      vfx?.floatText(
        card.specialRule === "gain_strength" ? (zh ? "+力量!" : "+STR!") : (zh ? "双倍回响!" : "ECHO ×2!"),
        0.27,
        0.34,
        "#e879f9",
        0.9,
      );
    }

    if (next.lastEvent === "win") playSfx("levelParty");
    else if (next.lastEvent === "hit") playSfx("impact", biggestHit >= 16 ? 4 : 2);
    else if (next.lastEvent === "block") playSfx("claim");
    else playSfx("flip");
    setRun(next);
  }

  function handleUsePotion(pot: SpirePotion) {
    if (!run || run.phase !== "combat" || enemyTurnBusy) return;
    const prevEnemies = run.enemies;
    const next = drinkSpirePotion(run, pot.uid);
    const vfx = vfxHandleRef.current;

    if (pot.id === "fire") {
      const targetIdx = Math.max(0, prevEnemies.findIndex((e) => e.id === run.selectedEnemyId && e.hp > 0));
      const target = prevEnemies[targetIdx] || prevEnemies.find((e) => e.hp > 0);
      const ex = prevEnemies.length === 1 ? 0.74 : targetIdx === 0 ? 0.63 : 0.84;
      vfx?.play("fire", ex, 0.48, 0.28, 0.52);
      vfx?.floatText("22", ex, 0.34, "#fb923c", 1.25);
      if (target) {
        setHitEnemyIds([target.id]);
        window.setTimeout(() => setHitEnemyIds([]), 280);
      }
      triggerShake("heavy");
      playSfx("impact", 4);
    } else if (pot.id === "block") {
      vfx?.play("block", 0.26, 0.52);
      vfx?.floatText("🛡️ +15", 0.27, 0.34, "#7dd3fc", 0.9);
      playSfx("claim");
    } else if (pot.id === "heal") {
      vfx?.play("heal", 0.26, 0.52);
      vfx?.floatText("+22 HP", 0.27, 0.3, "#4ade80", 1.0);
      playSfx("levelUp");
    } else {
      vfx?.play("buff", 0.26, 0.52);
      vfx?.floatText(zh ? pot.name : pot.name_en, 0.27, 0.32, "#fde047", 0.85);
      playSfx("levelUp");
    }
    if (next.phase === "reward") playSfx("levelParty");
    setRun(next);
  }

  // Staged Slay-the-Spire 2 Enemy Turn Choreography!
  async function handleEndTurn() {
    if (!run || run.phase !== "combat" || enemyTurnBusy) return;
    setHoveredCardIdx(null);
    setEnemyTurnBusy(true);

    let cur = discardHandForEnemyTurn(run);
    setRun(cur);
    flashBanner(zh ? "敌方回合" : "ENEMY TURN", "enemy");
    playSfx("nav");

    const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    await wait(320);

    for (let i = 0; i < cur.enemies.length; i++) {
      if (cur.enemies[i].hp <= 0) continue;
      const { next, outcome } = resolveSingleEnemyTurn(cur, i);
      cur = next;
      setRun(cur);

      if (outcome) {
        const ex = cur.enemies.length === 1 ? 0.74 : i === 0 ? 0.63 : 0.84;
        if (outcome.burnDmg > 0) {
          vfxHandleRef.current?.play("fire", ex, 0.48, ex, 0.48);
          vfxHandleRef.current?.floatText(`🔥${outcome.burnDmg}`, ex, 0.34, "#fb923c", 0.95);
        }
        if (!outcome.diedToBurn) {
          if (outcome.intentType === "attack" || outcome.intentType === "multi" || outcome.intentType === "debuff") {
            setEnemyLungeId(outcome.enemyId);
            window.setTimeout(() => setEnemyLungeId(null), 280);
            vfxHandleRef.current?.play("claw", 0.26, 0.52);
            if (outcome.hpLoss > 0) {
              setPlayerHitFlash(true);
              window.setTimeout(() => setPlayerHitFlash(false), 320);
              triggerShake(outcome.hpLoss >= 10 ? "heavy" : "light");
              vfxHandleRef.current?.floatText(`-${outcome.hpLoss}`, 0.26, 0.34, "#ef4444", 1.25);
              playSfx("impact", 3);
            } else if (outcome.blocked > 0) {
              vfxHandleRef.current?.play("block", 0.26, 0.52);
              vfxHandleRef.current?.floatText(zh ? "格挡!" : "BLOCKED!", 0.26, 0.34, "#7dd3fc", 0.92);
              playSfx("claim");
            }
          } else if (outcome.intentType === "block") {
            vfxHandleRef.current?.play("block", ex, 0.48);
            playSfx("claim");
          } else if (outcome.intentType === "buff") {
            vfxHandleRef.current?.play("buff", ex, 0.48);
            playSfx("tick");
          }
        }
      }
      await wait(380);
      if (cur.hp <= 0) break;
    }

    const finalState = finishEnemyTurnAndDraw(cur);
    setRun(finalState);
    setEnemyTurnBusy(false);

    if (finalState.phase === "defeat") {
      playSfx("pop");
      void saveRunRecord(finalState, Math.max(1, finalState.floor));
    } else if (finalState.phase === "reward") {
      playSfx("levelParty");
    } else {
      playSfx("flip");
      flashBanner(zh ? `玩家回合 · 第 ${finalState.turn} 回合` : `PLAYER TURN · T${finalState.turn}`, "player");
    }
  }

  function handleRetreat() {
    if (!run) return;
    playSfx("modalClose");
    const reached = Math.max(1, run.floor);
    const finished: SpireRunState = { ...run, phase: "defeat" };
    setRun(finished);
    void saveRunRecord(finished, reached);
  }

  // ============================================================
  // 1. EXPEDITION GATE LOBBY
  // ============================================================
  if (!run) {
    const previewHp = squadCards.reduce((s, c) => s + heroMaxHpContribution(c), 0);
    const activeRelicCount = squadCards.filter((c) => c.stars >= 2).length;
    const rosterPages = buildPageWindow(safeRosterPage, rosterTotalPages);

    return (
      <section className="spire-lobby">
        <div className="spire-gate-hero">
          <div className="spire-gate-backdrop" aria-hidden="true" />
          <div className="spire-gate-top">
            <div className="spire-gate-copy">
              <span className="banner-kicker">
                <Swords size={14} />
                {zh ? "无尽尖塔 · 杀戮尖塔 2 风 ROGUELIKE 远征圣殿" : "Endless Spire · Slay-the-Spire 2 Expedition Gate"}
              </span>
              <h2>
                {tower.best_floor > 0
                  ? zh
                    ? `尖塔最高纪录：第 ${tower.best_floor} 层${tower.best_loop > 0 ? ` · Loop +${tower.best_loop}` : ""}`
                    : `Spire Record: Floor ${tower.best_floor}${tower.best_loop > 0 ? ` · Loop +${tower.best_loop}` : ""}`
                  : zh
                    ? "集结 1–3 位文明英雄，踏入永无止境的星穹尖塔"
                    : "Assemble 1–3 Heroes & Ascend the Endless Spire"}
              </h2>
              <p className="spire-gate-sub">
                {zh
                  ? "涅奥开局赐福 · 分叉路线地图 · 像素怪物与首领 · 药水/商人/删牌/奇遇事件 · 60fps 斩击特效 · 30 层后无尽轮回"
                  : "Neow Blessings · Branching Map · Pixel Monsters & Bosses · Potions/Shops/Card Removal/Events · 60fps VFX · Infinite Loops"}
              </p>
            </div>

            <div className="spire-record-stats">
              <div className="spire-stat-box is-gold">
                <Trophy size={18} />
                <span>{zh ? "历史最高" : "Best"}</span>
                <strong>{tower.best_floor > 0 ? `F${tower.best_floor}` : "—"}</strong>
              </div>
              <div className="spire-stat-box">
                <Flame size={18} />
                <span>{zh ? "远征次数" : "Runs"}</span>
                <strong>{tower.total_runs}</strong>
              </div>
            </div>
          </div>

          <div className="spire-milestone-track" aria-label="Tower Milestones">
            {TOWER_MILESTONES.map((ms) => {
              const cleared = tower.best_floor >= ms.floor;
              return (
                <div key={ms.floor} className={`spire-milestone-node ${cleared ? "is-cleared" : ""}`}>
                  <span className="spire-milestone-dot">{ms.icon}</span>
                  <strong>{ms.floor === 31 ? "F31+" : `F${ms.floor}`}</strong>
                  <span>{zh ? ms.zh : ms.en}</span>
                </div>
              );
            })}
          </div>
        </div>

        {collection.length === 0 ? (
          <div className="market-header-card">
            <span className="muted">
              {zh
                ? "你还没有收集到人类角色，先去「开包与卡池」拆包组建你的 3 人小队吧！"
                : "Collect at least one human card in Packs & Banners to enter the Spire."}
            </span>
          </div>
        ) : (
          <>
            <div className="spire-altar-stage">
              <div className="spire-altar-grid">
                {[0, 1, 2].map((slotIdx) => {
                  const hero = squadCards[slotIdx];
                  const normalName = hero?.entity.skills?.normal
                    ? zh
                      ? hero.entity.skills.normal.name
                      : hero.entity.skills.normal.name_en || hero.entity.skills.normal.name
                    : null;
                  const specialName = hero?.entity.skills?.special
                    ? zh
                      ? hero.entity.skills.special.name
                      : hero.entity.skills.special.name_en || hero.entity.skills.special.name
                    : null;

                  return (
                    <div
                      key={slotIdx}
                      className={`spire-altar-pedestal ${hero ? `rarity-${hero.rarity.toLowerCase()}` : "is-empty"}`}
                    >
                      {hero ? (
                        <>
                          {squadCards.length > 1 && (
                            <button
                              type="button"
                              className="spire-altar-remove"
                              aria-label={zh ? "移出小队" : "Remove hero"}
                              onClick={() => toggleSquadHero(hero.card_key)}
                            >
                              <X size={13} />
                            </button>
                          )}
                          <span className="spire-altar-pos">
                            {slotIdx === 0 ? (zh ? "前锋" : "Vanguard") : slotIdx === 1 ? (zh ? "中军" : "Core") : (zh ? "策应" : "Support")}
                          </span>
                          <div className="spire-altar-sprite-stage">
                            <div className="spire-altar-beam" aria-hidden="true" />
                            <PixelHeroSpriteCanvas
                              entity={hero.entity}
                              skin={hero.active_skin}
                              stageIndex={hero.active_stage}
                              className="spire-altar-sprite"
                            />
                            <div className="spire-rune-disc" aria-hidden="true" />
                          </div>

                          <div className="spire-altar-info">
                            <div className="spire-altar-title-row">
                              <span className={`rarity-pill rarity-${hero.rarity.toLowerCase()}`}>{hero.rarity}</span>
                              <strong>{zh ? hero.entity.name : hero.entity.name_en || hero.entity.name}</strong>
                            </div>
                            <div className="spire-altar-stats-row">
                              <StarRow stars={hero.stars} maxStars={hero.max_stars} size={11} />
                              <span className="spire-altar-hp">❤️ +{heroMaxHpContribution(hero)}</span>
                            </div>
                            {hero.stars >= 2 ? (
                              <span className="spire-relic-active-tag">★ {zh ? "2★ 信物被动已激活" : "2★ Relic Active"}</span>
                            ) : (
                              <span className="spire-altar-hint">{zh ? "2★ 解锁开局信物被动" : "2★ unlocks starting Relic"}</span>
                            )}
                            {(normalName || specialName) && (
                              <div className="spire-altar-skills">
                                {normalName && <span>⚔️ {normalName}</span>}
                                {specialName && <span className="is-special">✨ {specialName}</span>}
                              </div>
                            )}
                          </div>
                        </>
                      ) : (
                        <div className="spire-altar-empty-body">
                          <div className="spire-rune-disc is-dim" aria-hidden="true" />
                          <strong>{zh ? `出战空位 ${slotIdx + 1}` : `Squad Slot ${slotIdx + 1}`}</strong>
                          <span>{zh ? "点击下方英雄加入阵型" : "Select a hero below"}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="spire-launch-bar">
                <div className="spire-launch-metrics">
                  <div className="spire-launch-metric">
                    <Heart size={16} className="spire-hp-icon" />
                    <span>{zh ? "小队总生命" : "Squad HP"}</span>
                    <strong>{previewHp}</strong>
                  </div>
                  <div className="spire-launch-metric">
                    <Zap size={16} style={{ color: "#f5c451" }} />
                    <span>{zh ? "初始牌库" : "Starting Deck"}</span>
                    <strong>{squadCards.length * 3} {zh ? "张" : "cards"}</strong>
                  </div>
                  <div className="spire-launch-metric">
                    <Sparkles size={16} style={{ color: "#c084fc" }} />
                    <span>{zh ? "开局信物" : "Active Relics"}</span>
                    <strong>{activeRelicCount}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  className="cards-btn-primary spire-portal-btn"
                  disabled={squadCards.length === 0}
                  onClick={handleBeginRun}
                >
                  <Swords size={18} />
                  {zh ? "踏入无尽尖塔" : "Enter Endless Spire"}
                </button>
              </div>
            </div>

            <div className="spire-roster-toolbar">
              <div className="spire-roster-title-group">
                <strong>{zh ? `备战英雄池（${filteredRoster.length} 位）` : `Hero Roster (${filteredRoster.length})`}</strong>
                <div className="collection-pills">
                  {(["ALL", "UR", "SSR", "SR", "R", "N"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      className={`filter-chip ${rosterRarity === r ? "active" : ""}`}
                      onClick={() => {
                        playSfx("tick");
                        setRosterRarity(r);
                        setRosterPage(1);
                      }}
                    >
                      {r === "ALL" ? (zh ? "全部" : "All") : r}
                    </button>
                  ))}
                </div>
              </div>
              <div className="collection-search-input-wrap" style={{ minWidth: 200 }}>
                <Search size={14} className="collection-search-icon" />
                <input
                  type="search"
                  value={rosterQuery}
                  onChange={(e) => {
                    setRosterQuery(e.target.value);
                    setRosterPage(1);
                  }}
                  placeholder={zh ? "搜索备战英雄..." : "Search heroes..."}
                />
              </div>
            </div>

            {pagedRoster.length === 0 ? (
              <div className="market-header-card">
                <span className="muted">{zh ? "没有符合当前筛选的英雄。" : "No heroes match this filter."}</span>
              </div>
            ) : (
              <>
                <div className="spire-picker-grid">
                  {pagedRoster.map((card) => {
                    const picked = effectiveSelectedKeys.includes(card.card_key);
                    return (
                      <button
                        key={card.card_key}
                        type="button"
                        className={`spire-pick-tile rarity-${card.rarity.toLowerCase()} ${picked ? "is-picked" : ""}`}
                        onClick={() => toggleSquadHero(card.card_key)}
                      >
                        <div className="spire-pick-scene">
                          <PixelSceneCanvas entity={card.entity} skin={card.active_skin} />
                          <span className={`rarity-pill rarity-${card.rarity.toLowerCase()}`}>{card.rarity}</span>
                          {picked && <span className="spire-picked-tag">{zh ? "出战" : "IN"}</span>}
                        </div>
                        <strong className="char-card-name">
                          {zh ? card.entity.name : card.entity.name_en || card.entity.name}
                        </strong>
                        <div className="spire-pick-foot">
                          <StarRow stars={card.stars} maxStars={card.max_stars} size={11} />
                          <span className="muted" style={{ fontSize: "0.74rem" }}>
                            HP +{heroMaxHpContribution(card)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {rosterTotalPages > 1 && (
                  <div className="cards-pagination-bar">
                    <span className="cards-pagination-meta">
                      {zh
                        ? `第 ${safeRosterPage} / ${rosterTotalPages} 页 · 共 ${filteredRoster.length} 位英雄`
                        : `Page ${safeRosterPage} / ${rosterTotalPages} · ${filteredRoster.length} heroes`}
                    </span>
                    <div className="cards-pagination-controls">
                      <button
                        type="button"
                        className="cards-page-btn"
                        disabled={safeRosterPage <= 1}
                        onClick={() => {
                          playSfx("flip");
                          setRosterPage((p) => Math.max(1, p - 1));
                        }}
                      >
                        <ChevronLeft size={15} /> {zh ? "上一页" : "Prev"}
                      </button>
                      {rosterPages.map((item, idx) =>
                        item === "..." ? (
                          <span key={`e-${idx}`} className="cards-page-ellipsis">…</span>
                        ) : (
                          <button
                            key={item}
                            type="button"
                            className={`cards-page-num ${safeRosterPage === item ? "active" : ""}`}
                            onClick={() => {
                              playSfx("tick");
                              setRosterPage(item);
                            }}
                          >
                            {item}
                          </button>
                        ),
                      )}
                      <button
                        type="button"
                        className="cards-page-btn"
                        disabled={safeRosterPage >= rosterTotalPages}
                        onClick={() => {
                          playSfx("flip");
                          setRosterPage((p) => Math.min(rosterTotalPages, p + 1));
                        }}
                      >
                        {zh ? "下一页" : "Next"} <ChevronRight size={15} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>
    );
  }

  // ============================================================
  // 2. ACTIVE RUN (Top STS2 Bar + Neow / Map / Combat / Spoils / Shop / Event / Treasure / Campfire)
  // ============================================================
  const selectedEnemyIdx = Math.max(
    0,
    run.enemies.findIndex((e) => e.id === run.selectedEnemyId && e.hp > 0),
  );
  const selectedEnemy =
    run.enemies.find((e) => e.id === run.selectedEnemyId && e.hp > 0) ||
    run.enemies.find((e) => e.hp > 0);
  const floorTier = run.currentEncounterTier.toUpperCase();

  const hoveredCard = hoveredCardIdx !== null ? run.hand[hoveredCardIdx] : null;
  const castingHeroKey = hoveredCard && hoveredCard.cost <= run.energy ? hoveredCard.ownerKey || null : null;
  const showTargetingArrow = Boolean(
    run.phase === "combat" &&
      !enemyTurnBusy &&
      hoveredCard &&
      hoveredCard.cost <= run.energy &&
      (hoveredCard.effects.damage || hoveredCard.effects.aoe_damage || hoveredCard.specialRule === "body_slam") &&
      selectedEnemy,
  );
  const arrowStartX =
    hoveredCardIdx !== null && run.hand.length > 0
      ? 220 + ((hoveredCardIdx + 0.5) / run.hand.length) * 560
      : 500;
  const arrowEndX = run.enemies.length <= 1 ? 745 : selectedEnemyIdx === 0 ? 635 : 845;
  const arrowSegments = showTargetingArrow
    ? buildSegmentedArrowPoints(arrowStartX, 372, (arrowStartX + arrowEndX) / 2, 74, arrowEndX, 168, 16)
    : [];

  return (
    <section className={`spire-arena shake-${arenaShake}`}>
      {/* STS2 Top Run HUD: Floor, HP, Gold, 3-Slot Clickable Potions, Deck, Retreat */}
      <div className="spire-hud">
        <div className="spire-hud-left">
          <span className={`spire-floor-pill tier-${floorTier.toLowerCase()}`}>
            {zh ? `第 ${run.act} 幕 · F${run.floor}` : `Act ${run.act} · F${run.floor}`}
            {run.loop > 0 ? ` · Loop +${run.loop}` : ""}
          </span>

          <div className="spire-hp-bar-wrap">
            <Heart size={15} className="spire-hp-icon" />
            <div className="spire-hp-track">
              <div
                className="spire-hp-fill"
                style={{ width: `${Math.min(100, Math.round((run.hp / Math.max(1, run.maxHp)) * 100))}%` }}
              />
            </div>
            <strong>{run.hp} / {run.maxHp}</strong>
          </div>

          <span className="spire-gold-pill" title={zh ? "金币（可在神秘商人处购买卡牌、遗物、药水与删牌）" : "Gold for Merchant Shops"}>
            <Coins size={14} /> <strong>{run.gold}</strong>
          </span>

          {/* 3-Slot Clickable Potion Belt */}
          <div className="spire-potion-belt" aria-label="Potions">
            {Array.from({ length: run.maxPotions }, (_, idx) => {
              const pot = run.potions[idx];
              if (!pot) {
                return (
                  <span key={idx} className="spire-potion-slot is-empty" title={zh ? "空药水栏" : "Empty potion slot"}>
                    ·
                  </span>
                );
              }
              const canDrink = run.phase === "combat" && !enemyTurnBusy;
              return (
                <button
                  key={pot.uid}
                  type="button"
                  disabled={!canDrink}
                  className={`spire-potion-slot ${canDrink ? "is-ready" : ""}`}
                  title={`${zh ? pot.name : pot.name_en}：${zh ? pot.desc : pot.desc_en}${canDrink ? (zh ? "（点击立即使用）" : " (Click to use)") : ""}`}
                  onClick={() => handleUsePotion(pot)}
                >
                  {pot.icon}
                </button>
              );
            })}
          </div>

          {run.phase === "combat" && run.block > 0 && (
            <span className="spire-status-chip block"><Shield size={13} /> {run.block}</span>
          )}
          {run.phase === "combat" && run.strength > 0 && (
            <span className="spire-status-chip str">💪 +{run.strength}</span>
          )}
          {run.phase === "combat" && run.weak > 0 && (
            <span className="spire-status-chip debuff">{zh ? `虚弱 ${run.weak}` : `Weak ${run.weak}`}</span>
          )}
          {run.phase === "combat" && run.vulnerable > 0 && (
            <span className="spire-status-chip debuff">{zh ? `易伤 ${run.vulnerable}` : `Vuln ${run.vulnerable}`}</span>
          )}
          {run.phase === "combat" && run.echoNextCount > 0 && (
            <span className="spire-status-chip buff">✨ {zh ? "下牌双发" : "Echo ×2"}</span>
          )}
        </div>

        <div className="spire-hud-right">
          <button
            type="button"
            className="cards-btn-secondary spire-hud-btn"
            onClick={() => {
              playSfx("sheet");
              setShowDeckModal((v) => !v);
            }}
          >
            <Layers size={14} /> {zh ? `牌库 ${run.deck.length}` : `Deck ${run.deck.length}`}
          </button>
          {run.phase !== "defeat" && (
            <button type="button" className="cards-btn-secondary spire-hud-btn" onClick={handleRetreat}>
              {zh ? "撤退结算" : "Retreat"}
            </button>
          )}
        </div>
      </div>

      {/* Relics Strip */}
      {run.relics.length > 0 && (
        <div className="spire-relics-strip">
          {run.relics.map((rel) => (
            <span key={rel.id} className="spire-relic-pill" title={zh ? rel.desc : rel.desc_en}>
              <span>{rel.icon}</span>
              <strong>{zh ? rel.name : rel.name_en}</strong>
            </span>
          ))}
        </div>
      )}

      {/* Optional Deck Drawer */}
      {showDeckModal && (
        <div className="spire-deck-drawer">
          <div className="spire-deck-drawer-head">
            <strong>{zh ? `当前完整牌库（${run.deck.length} 张）` : `Full Run Deck (${run.deck.length} cards)`}</strong>
            <button type="button" className="cards-btn-secondary" onClick={() => setShowDeckModal(false)}>
              <X size={14} /> {zh ? "关闭" : "Close"}
            </button>
          </div>
          <div className="spire-hand-row">
            {run.deck.map((card) => (
              <div key={card.uid} className={`spire-hand-card kind-${card.kind} ${card.upgraded ? "is-upgraded" : ""}`}>
                <div className="spire-hand-card-top">
                  <span className="spire-card-cost">{card.cost}⚡</span>
                  <span className="spire-card-owner">{card.ownerName || (zh ? "战术牌" : "Tactic")}</span>
                </div>
                <strong className="spire-card-title">{zh ? card.name : card.name_en}</strong>
                <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ============================================================
          PHASE A: NEOW STARTING BLESSING (STS2 Image 2!)
          ============================================================ */}
      {run.phase === "neow" && (
        <div className="spire-neow-stage">
          <div className="spire-neow-glow" aria-hidden="true" />
          <div className="spire-neow-avatar" aria-hidden="true">🐋</div>
          <span className="banner-kicker">{zh ? "涅奥 · 星穹复生之母" : "NEOW · MOTHER OF RESURRECTION"}</span>
          <h3>{zh ? "「……再次……问好……选择你的开局赐福吧。」" : "“...Greetings... again... Choose your opening blessing.”"}</h3>
          <div className="spire-neow-list">
            {run.neowOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`spire-neow-choice tone-${opt.tone || "normal"}`}
                onClick={() => {
                  playSfx("levelUp");
                  setRun(chooseNeowBlessing(run, opt.id));
                }}
              >
                <span className="spire-neow-icon">{opt.icon}</span>
                <div>
                  <strong>{zh ? opt.title : opt.title_en}</strong>
                  <p>{zh ? opt.desc : opt.desc_en}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ============================================================
          PHASE B: BRANCHING SPIRE MAP (STS2 Image 4!)
          ============================================================ */}
      {run.phase === "map" && (() => {
        const selectable = getSelectableMapNodeIds(run);
        const nodePos = (row: number, col: number) => ({
          x: col === 1 && row === 10 ? 50 : 20 + col * 30,
          y: 94 - (row - 1) * 9.5,
        });
        return (
          <div className="spire-map-shell">
            <div className="spire-map-header">
              <div>
                <span className="banner-kicker">
                  <MapIcon size={14} /> {zh ? `第 ${run.act} 幕 · 星穹暗港路线图` : `ACT ${run.act} · SPIRE ROUTE MAP`}
                </span>
                <h3>{zh ? "点击脉冲金环节点，规划你的攀登路线" : "Click a glowing node to choose your next room"}</h3>
              </div>
              <div className="spire-map-legend">
                {(["combat", "elite", "event", "shop", "campfire", "treasure", "boss"] as MapNodeType[]).map((t) => (
                  <span key={t} className="spire-legend-item">
                    {MAP_NODE_META[t].icon} {zh ? MAP_NODE_META[t].zh : MAP_NODE_META[t].en}
                  </span>
                ))}
              </div>
            </div>

            <div className="spire-map-canvas">
              {/* Dotted Branching Path Lines */}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="spire-map-lines" aria-hidden="true">
                {run.mapNodes.map((node) => {
                  const p1 = nodePos(node.row, node.col);
                  return node.nextIds.map((nid) => {
                    const target = run.mapNodes.find((n) => n.id === nid);
                    if (!target) return null;
                    const p2 = nodePos(target.row, target.col);
                    const isActiveEdge = node.id === run.currentNodeId && selectable.has(nid);
                    return (
                      <line
                        key={`${node.id}-${nid}`}
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke={isActiveEdge ? "#f5c451" : "rgba(255,255,255,0.18)"}
                        strokeWidth={isActiveEdge ? "0.8" : "0.45"}
                        strokeDasharray="1.6 1.4"
                      />
                    );
                  });
                })}
              </svg>

              {/* Clickable Room Nodes */}
              {run.mapNodes.map((node) => {
                const pos = nodePos(node.row, node.col);
                const canClick = selectable.has(node.id);
                const isCurrent = node.id === run.currentNodeId;
                const meta = MAP_NODE_META[node.type];
                return (
                  <button
                    key={node.id}
                    type="button"
                    disabled={!canClick}
                    onClick={() => handleEnterMapNode(node.id)}
                    style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                    className={[
                      "spire-map-node",
                      `type-${node.type}`,
                      canClick ? "is-selectable" : "",
                      node.visited ? "is-visited" : "",
                      isCurrent ? "is-current" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    title={`F${(run.act - 1) * 10 + node.row} · ${zh ? meta.zh : meta.en}`}
                  >
                    <span className="spire-map-node-icon">{meta.icon}</span>
                    <span className="spire-map-node-label">{zh ? meta.zh : meta.en}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* ============================================================
          PHASE C: COMBAT STAGE (Pixel Heroes + Pixel Monsters + STS2 Sweeps/Brackets/Staged Turns)
          ============================================================ */}
      {run.phase === "combat" && (
        <>
          <div className={`spire-stage-shell ${playerHitFlash ? "is-player-hit" : ""}`}>
            <div className="spire-stage-backdrop" aria-hidden="true" />
            <canvas ref={vfxCanvasRef} className="spire-vfx-canvas" aria-hidden="true" />

            {/* Center-stage Playing Card Showcase Flash (STS2 Image 5!) */}
            {castingCard && (
              <div className={`spire-cast-flash kind-${castingCard.kind}`} aria-hidden="true">
                <span className="spire-gem-cost">{castingCard.cost}</span>
                <div className="spire-card-art-frame">
                  <SpireCardArtSvg card={castingCard} />
                </div>
                <strong>{zh ? castingCard.name : castingCard.name_en}</strong>
              </div>
            )}

            {/* Segmented Red Chevron Bezier Targeting Arrow (STS2 Image 6!) */}
            {showTargetingArrow && (
              <svg viewBox="0 0 1000 380" preserveAspectRatio="none" className="spire-targeting-svg" aria-hidden="true">
                {arrowSegments.map((seg, i) => (
                  <polygon
                    key={i}
                    points="-11,-8 12,0 -11,8 -5,0"
                    fill={i > arrowSegments.length - 4 ? "#ef4444" : "#dc2626"}
                    stroke="#450a0a"
                    strokeWidth="1.5"
                    transform={`translate(${seg.x.toFixed(1)}, ${seg.y.toFixed(1)}) rotate(${seg.angle.toFixed(1)}) scale(${seg.scale.toFixed(2)})`}
                  />
                ))}
                <polygon
                  points="-18,-15 24,0 -18,15 -9,0"
                  fill="#ef4444"
                  stroke="#fef2f2"
                  strokeWidth="2"
                  transform={`translate(${arrowEndX}, 168) rotate(-14)`}
                />
              </svg>
            )}

            {/* Turn Sweep Banner */}
            {turnBanner && (
              <div className={`spire-turn-banner tone-${turnBanner.tone}`} aria-live="polite">
                {turnBanner.text}
              </div>
            )}

            <div className="spire-battlefield">
              {/* Left: Standing Transparent Pixel Heroes in RPG Triangle Formation */}
              <div className={`spire-party-stage count-${run.squad.length} ${run.block > 0 ? "has-shield" : ""}`}>
                {run.squad.map((hero, idx) => {
                  const isLunging = heroLungeKey === hero.card_key;
                  const isCasting = castingHeroKey === hero.card_key;
                  return (
                    <div
                      key={hero.card_key}
                      className={[
                        "spire-hero-actor",
                        `pos-${idx}`,
                        `rarity-${hero.rarity.toLowerCase()}`,
                        isLunging ? "is-lunging" : "",
                        isCasting ? "is-casting" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <div className="spire-actor-spotlight" aria-hidden="true" />
                      <div className="spire-actor-sprite-wrap">
                        <PixelHeroSpriteCanvas
                          entity={hero.entity}
                          skin={hero.active_skin}
                          stageIndex={hero.active_stage}
                          className="spire-combat-sprite"
                        />
                        <div className="spire-actor-rune-ring" aria-hidden="true" />
                      </div>
                      <div className="spire-actor-plate">
                        <span className={`spire-actor-rarity rarity-${hero.rarity.toLowerCase()}`}>{hero.rarity}</span>
                        <strong>{zh ? hero.entity.name : hero.entity.name_en || hero.entity.name}</strong>
                        <span className="spire-actor-stars">{hero.stars}★</span>
                      </div>
                    </div>
                  );
                })}

                {run.block > 0 && (
                  <div className="spire-party-shield-wall" aria-hidden="true">
                    <svg viewBox="0 0 64 240" className="spire-shield-arc-svg">
                      <defs>
                        <linearGradient id="shieldArcGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
                          <stop offset="30%" stopColor="#7dd3fc" stopOpacity="0.9" />
                          <stop offset="70%" stopColor="#38bdf8" stopOpacity="0.9" />
                          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <path d="M 10 14 Q 58 120 10 226" fill="none" stroke="url(#shieldArcGrad)" strokeWidth="6" strokeLinecap="round" />
                      <path d="M 10 14 Q 58 120 10 226" fill="none" stroke="rgba(186,230,253,0.45)" strokeWidth="16" strokeLinecap="round" style={{ filter: "blur(5px)" }} />
                    </svg>
                    <span className="spire-shield-wall-badge">🛡️ {run.block}</span>
                  </div>
                )}
              </div>

              {/* Right: Animated Pixel-Art Monsters & Bosses with 4 Golden STS2 Corner Brackets! */}
              <div className="spire-enemies-side">
                {run.enemies.map((enemy) => {
                  const dead = enemy.hp <= 0;
                  const targeted = selectedEnemy?.id === enemy.id && !dead;
                  const isHit = hitEnemyIds.includes(enemy.id);
                  const isLunging = enemyLungeId === enemy.id;
                  return (
                    <button
                      key={enemy.id}
                      type="button"
                      disabled={dead}
                      className={`spire-enemy-unit tier-${enemy.tier} ${targeted ? "is-targeted" : ""} ${dead ? "is-dead" : ""} ${isHit ? "is-hit" : ""} ${isLunging ? "is-lunging" : ""}`}
                      onClick={() => {
                        playSfx("tick");
                        setRun((prev) => (prev ? { ...prev, selectedEnemyId: enemy.id } : prev));
                      }}
                    >
                      {!dead && (
                        <span className={`spire-intent-pill intent-${enemy.intent.type}`}>
                          {enemy.intent.type === "attack" || enemy.intent.type === "multi" ? "⚔️ " : enemy.intent.type === "block" ? "🛡️ " : enemy.intent.type === "buff" ? "🔥 " : "☠️ "}
                          {zh ? enemy.intent.label : enemy.intent.label_en}
                        </span>
                      )}
                      <div className="spire-monster-stage-wrap">
                        {targeted && (
                          <div className="spire-corner-brackets" aria-hidden="true">
                            <span className="br-tl" />
                            <span className="br-tr" />
                            <span className="br-bl" />
                            <span className="br-br" />
                          </div>
                        )}
                        <SpireMonsterSvg enemy={enemy} isHit={isHit} />
                        <div className={`spire-enemy-rune-base ${targeted ? "is-targeted" : ""}`} aria-hidden="true" />
                      </div>
                      <strong className="spire-enemy-name">{zh ? enemy.name : enemy.name_en}</strong>
                      <div className="spire-enemy-hp-track">
                        <div
                          className="spire-enemy-hp-fill"
                          style={{ width: `${Math.min(100, Math.round((enemy.hp / Math.max(1, enemy.maxHp)) * 100))}%` }}
                        />
                      </div>
                      <span className="spire-enemy-hp-text">
                        {dead ? (zh ? "已击败" : "Defeated") : `${enemy.hp} / ${enemy.maxHp}`}
                      </span>
                      <div className="spire-enemy-badges">
                        {enemy.block > 0 && <span className="spire-status-chip block">🛡️ {enemy.block}</span>}
                        {enemy.strength > 0 && <span className="spire-status-chip str">💪 +{enemy.strength}</span>}
                        {enemy.burn > 0 && <span className="spire-status-chip burn">🔥 {enemy.burn}</span>}
                        {enemy.vulnerable > 0 && <span className="spire-status-chip debuff">{zh ? `易伤 ${enemy.vulnerable}` : `Vuln ${enemy.vulnerable}`}</span>}
                        {enemy.weak > 0 && <span className="spire-status-chip debuff">{zh ? `虚弱 ${enemy.weak}` : `Weak ${enemy.weak}`}</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Bottom Command Bar & Arched Card Fan */}
          <div className="spire-hand-dock">
            <div className="spire-turn-bar">
              <div className="spire-crystal-orb" aria-label="Energy">
                <div className="spire-crystal-ring" aria-hidden="true" />
                <strong>{run.energy}/{run.maxEnergy}</strong>
              </div>
              <div className="spire-log-line">
                {run.combatLog[0] || (zh ? "悬停手牌瞄准目标，点击打出；顶部药水栏战斗中可随时饮用！" : "Hover to aim, click to strike; click potions above anytime!")}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span className="muted" style={{ fontSize: "0.78rem" }}>
                  {zh ? `抽 ${run.drawPile.length} · 弃 ${run.discardPile.length}` : `D ${run.drawPile.length} · X ${run.discardPile.length}`}
                </span>
                <button
                  type="button"
                  className="cards-btn-primary spire-end-btn"
                  disabled={enemyTurnBusy}
                  onClick={() => void handleEndTurn()}
                >
                  {enemyTurnBusy
                    ? zh ? "敌方行动中..." : "Enemy Turn..."
                    : zh ? `结束回合 (T${run.turn})` : `End Turn (T${run.turn})`}
                </button>
              </div>
            </div>

            <div className="spire-card-fan">
              {run.hand.map((card, idx) => {
                const playable = !enemyTurnBusy && card.cost <= run.energy;
                const center = (run.hand.length - 1) / 2;
                const offset = idx - center;
                const rotDeg = offset * Math.min(5.2, 22 / Math.max(3, run.hand.length));
                const dropPx = Math.abs(offset) * Math.abs(offset) * 5.2;

                const dmgPreview = card.effects.damage
                  ? previewCardDamage(
                      card.specialRule === "body_slam" ? Math.max(1, run.block) : card.effects.damage,
                      run,
                      selectedEnemy,
                    )
                  : null;
                const aoePreview = card.effects.aoe_damage
                  ? previewCardDamage(card.effects.aoe_damage, run, selectedEnemy)
                  : null;

                const totalPotential =
                  (dmgPreview ? dmgPreview.value * (card.effects.hits || 1) : 0) +
                  (aoePreview ? aoePreview.value * (card.effects.hits || 1) : 0);
                const isGoldGlow =
                  playable &&
                  (run.echoNextCount > 0 ||
                    card.cost === 0 ||
                    card.kind === "burst" ||
                    (selectedEnemy && totalPotential >= selectedEnemy.hp + selectedEnemy.block));

                return (
                  <button
                    key={card.uid}
                    type="button"
                    disabled={!playable}
                    onMouseEnter={() => setHoveredCardIdx(idx)}
                    onMouseLeave={() => setHoveredCardIdx((prev) => (prev === idx ? null : prev))}
                    onFocus={() => setHoveredCardIdx(idx)}
                    onBlur={() => setHoveredCardIdx((prev) => (prev === idx ? null : prev))}
                    onClick={() => handlePlayCard(card)}
                    style={
                      {
                        "--fan-rot": `${rotDeg.toFixed(2)}deg`,
                        "--fan-drop": `${dropPx.toFixed(1)}px`,
                        "--fan-z": idx + 1,
                      } as React.CSSProperties
                    }
                    className={[
                      "spire-fan-card",
                      `kind-${card.kind}`,
                      playable ? "is-playable" : "is-unplayable",
                      isGoldGlow ? "glow-gold" : playable ? "glow-cyan" : "",
                      card.upgraded ? "is-upgraded" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span className="spire-gem-cost">{card.cost}</span>
                    <div className="spire-fan-ribbon">
                      <span className="spire-card-owner">{card.ownerName || (zh ? "战术牌" : "Tactic")}</span>
                    </div>
                    <div className="spire-card-art-frame">
                      <SpireCardArtSvg card={card} />
                    </div>
                    <strong className="spire-card-title">{zh ? card.name : card.name_en}</strong>
                    <div className="spire-card-live-stats">
                      {dmgPreview && (
                        <span className={`spire-live-val tone-${dmgPreview.tone}`}>
                          ⚔️ {dmgPreview.value}{card.effects.hits && card.effects.hits > 1 ? `×${card.effects.hits}` : ""}
                          {card.effects.pierce ? (zh ? "穿" : "P") : ""}
                        </span>
                      )}
                      {aoePreview && (
                        <span className={`spire-live-val tone-${aoePreview.tone}`}>
                          💥 {zh ? "全" : "AoE"}{aoePreview.value}{card.effects.hits && card.effects.hits > 1 ? `×${card.effects.hits}` : ""}
                        </span>
                      )}
                      {card.effects.block && <span className="spire-live-val">🛡️ {card.effects.block}</span>}
                      {card.effects.heal && <span className="spire-live-val tone-buff">💚 +{card.effects.heal}</span>}
                      {card.effects.draw && <span className="spire-live-val">🃏 +{card.effects.draw}</span>}
                      {card.effects.energy && <span className="spire-live-val tone-buff">⚡ +{card.effects.energy}</span>}
                      {card.effects.burn && <span className="spire-live-val">🔥 {card.effects.burn}</span>}
                      {card.effects.vulnerable && <span className="spire-live-val">{zh ? `易伤${card.effects.vulnerable}` : `V${card.effects.vulnerable}`}</span>}
                      {card.effects.weak && <span className="spire-live-val">{zh ? `虚弱${card.effects.weak}` : `W${card.effects.weak}`}</span>}
                    </div>
                    <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* ============================================================
          PHASE D: BATTLE SPOILS / LOOT SCREEN (STS2 Images 3, 7, 8!)
          ============================================================ */}
      {run.phase === "reward" && run.spoils && (
        <div className="spire-intermission">
          <h3>✨ {zh ? `第 ${run.floor} 层胜利 · 战利品搜刮！` : `Floor ${run.floor} Victory · Claim Spoils!`}</h3>

          <div className="spire-spoils-bar">
            <button
              type="button"
              disabled={run.spoils.goldClaimed}
              className={`spire-spoil-pill ${run.spoils.goldClaimed ? "is-claimed" : ""}`}
              onClick={() => {
                playSfx("claim");
                setRun(claimSpoilItem(run, "gold"));
              }}
            >
              🪙 {run.spoils.goldClaimed ? (zh ? "已拾取金币" : "Gold Claimed") : `+${run.spoils.gold} ${zh ? "金币" : "Gold"}`}
            </button>

            {run.spoils.potion && (
              <button
                type="button"
                disabled={run.spoils.potionClaimed || run.potions.length >= run.maxPotions}
                className={`spire-spoil-pill ${run.spoils.potionClaimed ? "is-claimed" : ""}`}
                onClick={() => {
                  playSfx("claim");
                  setRun(claimSpoilItem(run, "potion"));
                }}
              >
                {run.spoils.potion.icon}{" "}
                {run.spoils.potionClaimed
                  ? (zh ? "已收入药水栏" : "Potion Taken")
                  : run.potions.length >= run.maxPotions
                    ? (zh ? "药水栏已满" : "Belt Full")
                    : zh ? `拾取 ${run.spoils.potion.name}` : `Take ${run.spoils.potion.name_en}`}
              </button>
            )}

            {run.spoils.relic && (
              <button
                type="button"
                disabled={run.spoils.relicClaimed}
                className={`spire-spoil-pill is-gold ${run.spoils.relicClaimed ? "is-claimed" : ""}`}
                onClick={() => {
                  playSfx("levelUp");
                  setRun(claimSpoilItem(run, "relic"));
                }}
              >
                {run.spoils.relic.icon}{" "}
                {run.spoils.relicClaimed
                  ? (zh ? "已装备遗物" : "Relic Equipped")
                  : zh ? `遗物：${run.spoils.relic.name}` : `Relic: ${run.spoils.relic.name_en}`}
              </button>
            )}
          </div>

          {!run.spoils.cardPicked ? (
            <>
              <p className="muted" style={{ margin: 0 }}>
                {zh ? "选择 1 张连携牌加入牌库，或点击「跳过」精简牌组并换取 +15 金币：" : "Draft 1 synergy card into your deck, or Skip (+15 Gold) to keep your deck lean:"}
              </p>
              <div className="spire-reward-grid">
                {run.spoils.cardChoices.map((card) => (
                  <button
                    key={card.uid}
                    type="button"
                    className={`spire-reward-card kind-${card.kind}`}
                    onClick={() => {
                      playSfx("flip");
                      setRun(claimSpoilItem(run, "card", card.uid));
                    }}
                  >
                    <div className="spire-card-art-frame" style={{ maxWidth: 140 }}>
                      <SpireCardArtSvg card={card} />
                    </div>
                    <span className="spire-reward-kicker">{card.cost}⚡ · {zh ? "加入牌库" : "Add to Deck"}</span>
                    <strong>{zh ? card.name : card.name_en}</strong>
                    <p>{zh ? card.desc : card.desc_en}</p>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="cards-btn-secondary"
                onClick={() => {
                  playSfx("tick");
                  setRun(claimSpoilItem(run, "skip_card"));
                }}
              >
                {zh ? "跳过选牌（精简牌库 +15 金币）" : "Skip Card (+15 Gold)"}
              </button>
            </>
          ) : (
            <span className="cards-notice">✓ {zh ? "已完成本场卡牌抉择！" : "Card choice complete!"}</span>
          )}

          <button
            type="button"
            className="cards-btn-primary spire-portal-btn"
            onClick={() => {
              // Auto-claim unclaimed gold/relic so player never accidentally loses loot
              let cur = run;
              if (cur.spoils && !cur.spoils.goldClaimed) cur = claimSpoilItem(cur, "gold");
              if (cur.spoils?.relic && !cur.spoils.relicClaimed) cur = claimSpoilItem(cur, "relic");
              playSfx("nav");
              setRun(returnToMapOrNextAct(cur));
            }}
          >
            {run.currentMapRow >= 10
              ? zh ? `踏入第 ${run.act + 1} 幕路线图 →` : `Advance to Act ${run.act + 1} Map →`
              : zh ? "继续前进 · 返回路线图 →" : "Proceed to Route Map →"}
          </button>
        </div>
      )}

      {/* ============================================================
          PHASE E: MERCHANT SHOP (Buy Cards / Relics / Potions / Card Removal!)
          ============================================================ */}
      {run.phase === "shop" && run.shop && (
        <div className="spire-intermission spire-shop-stage">
          <h3>💰 {zh ? "神秘星穹商人 · 欢迎选购" : "Astral Merchant · Spend Your Gold"}</h3>
          <p className="muted" style={{ margin: 0 }}>
            {zh ? `当前持有 ${run.gold} 金币 · 删掉多余弱牌是冲击高层的核心秘诀！` : `Gold: ${run.gold} · Removing weak starter cards makes your combos draw every turn!`}
          </p>

          {!shopRemoveMode ? (
            <>
              <div className="spire-shop-section-title">{zh ? "连携技能卡" : "Synergy Cards"}</div>
              <div className="spire-shop-cards-grid">
                {run.shop.cards.map((item, idx) => (
                  <button
                    key={item.card.uid}
                    type="button"
                    disabled={item.sold || run.gold < item.price}
                    className={`spire-reward-card ${item.sold ? "is-sold" : ""}`}
                    onClick={() => {
                      playSfx("claim");
                      setRun(buyShopItem(run, "card", idx));
                    }}
                  >
                    <div className="spire-card-art-frame" style={{ maxWidth: 120 }}>
                      <SpireCardArtSvg card={item.card} />
                    </div>
                    <strong>{zh ? item.card.name : item.card.name_en}</strong>
                    <p>{zh ? item.card.desc : item.card.desc_en}</p>
                    <span className="spire-price-tag">
                      {item.sold ? (zh ? "已售罄" : "SOLD") : `🪙 ${item.price}`}
                    </span>
                  </button>
                ))}
              </div>

              <div className="spire-shop-row-split">
                <div className="spire-shop-subbox">
                  <div className="spire-shop-section-title">{zh ? "稀世遗物" : "Relics"}</div>
                  <div className="spire-spoils-bar">
                    {run.shop.relics.map((item, idx) => (
                      <button
                        key={item.relic.id}
                        type="button"
                        disabled={item.sold || run.gold < item.price}
                        className={`spire-spoil-pill is-gold ${item.sold ? "is-claimed" : ""}`}
                        title={zh ? item.relic.desc : item.relic.desc_en}
                        onClick={() => {
                          playSfx("levelUp");
                          setRun(buyShopItem(run, "relic", idx));
                        }}
                      >
                        {item.relic.icon} {zh ? item.relic.name : item.relic.name_en} · {item.sold ? "SOLD" : `🪙${item.price}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="spire-shop-subbox">
                  <div className="spire-shop-section-title">{zh ? "战备药水 & 删牌服务" : "Potions & Card Removal"}</div>
                  <div className="spire-spoils-bar">
                    {run.shop.potions.map((item, idx) => (
                      <button
                        key={item.potion.uid}
                        type="button"
                        disabled={item.sold || run.gold < item.price || run.potions.length >= run.maxPotions}
                        className={`spire-spoil-pill ${item.sold ? "is-claimed" : ""}`}
                        onClick={() => {
                          playSfx("claim");
                          setRun(buyShopItem(run, "potion", idx));
                        }}
                      >
                        {item.potion.icon} {zh ? item.potion.name : item.potion.name_en} · {item.sold ? "SOLD" : `🪙${item.price}`}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={run.shop.removalUsed || run.gold < run.shop.removalPrice || run.deck.length <= 3}
                      className="spire-spoil-pill is-danger"
                      onClick={() => {
                        playSfx("tick");
                        setShopRemoveMode(true);
                      }}
                    >
                      🔥 {run.shop.removalUsed ? (zh ? "已使用删牌" : "Used") : `${zh ? "移除 1 张卡牌" : "Remove Card"} · 🪙${run.shop.removalPrice}`}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="cards-btn-primary spire-portal-btn"
                onClick={() => {
                  playSfx("nav");
                  setRun(returnToMapOrNextAct(run));
                }}
              >
                {zh ? "离开商店 · 返回路线图 →" : "Leave Shop →"}
              </button>
            </>
          ) : (
            <>
              <p className="muted">{zh ? "点击挑选 1 张卡牌永久从本局牌库移除：" : "Pick 1 card to permanently remove from your deck:"}</p>
              <div className="spire-hand-row">
                {run.deck.map((card) => (
                  <button
                    key={card.uid}
                    type="button"
                    className={`spire-hand-card kind-${card.kind} is-playable`}
                    onClick={() => {
                      playSfx("pop");
                      setShopRemoveMode(false);
                      setRun(buyShopItem(run, "remove", card.uid));
                    }}
                  >
                    <div className="spire-hand-card-top">
                      <span className="spire-card-cost">{card.cost}⚡</span>
                      <span className="spire-card-owner">{card.ownerName || (zh ? "战术" : "Tactic")}</span>
                    </div>
                    <strong className="spire-card-title">{zh ? card.name : card.name_en}</strong>
                    <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
                  </button>
                ))}
              </div>
              <button type="button" className="cards-btn-secondary" onClick={() => setShopRemoveMode(false)}>
                {zh ? "取消删牌" : "Cancel"}
              </button>
            </>
          )}
        </div>
      )}

      {/* ============================================================
          PHASE F: MYSTERY ? EVENT
          ============================================================ */}
      {run.phase === "event" && run.activeEvent && (
        <div className="spire-neow-stage">
          <div className="spire-neow-glow" aria-hidden="true" />
          <div className="spire-neow-avatar" aria-hidden="true">{run.activeEvent.icon}</div>
          <span className="banner-kicker">{zh ? `第 ${run.floor} 层 · 未知奇遇` : `FLOOR ${run.floor} · MYSTERY EVENT`}</span>
          <h3>{zh ? run.activeEvent.title : run.activeEvent.title_en}</h3>
          <p className="spire-event-story">{zh ? run.activeEvent.story : run.activeEvent.story_en}</p>

          {!run.activeEvent.resultText ? (
            <div className="spire-neow-list">
              {run.activeEvent.options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`spire-neow-choice tone-${opt.tone || "normal"}`}
                  onClick={() => {
                    playSfx("claim");
                    setRun(resolveEventChoice(run, opt.id));
                  }}
                >
                  <div>
                    <strong>{zh ? opt.label : opt.label_en}</strong>
                    <p>{zh ? opt.hint : opt.hint_en}</p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="cards-notice">✨ {run.activeEvent.resultText}</div>
              <button
                type="button"
                className="cards-btn-primary spire-portal-btn"
                onClick={() => {
                  playSfx("nav");
                  setRun(returnToMapOrNextAct(run));
                }}
              >
                {zh ? "继续前进 · 返回路线图 →" : "Continue to Map →"}
              </button>
            </>
          )}
        </div>
      )}

      {/* ============================================================
          PHASE G: TREASURE CHEST
          ============================================================ */}
      {run.phase === "treasure" && run.treasure && (
        <div className="spire-neow-stage">
          <div className="spire-neow-glow" aria-hidden="true" />
          <div className="spire-neow-avatar" aria-hidden="true">{run.treasure.opened ? "✨" : "🎁"}</div>
          <h3>{zh ? "密室星穹宝箱" : "Astral Vault Chest"}</h3>
          {!run.treasure.opened ? (
            <button
              type="button"
              className="cards-btn-primary spire-portal-btn"
              onClick={() => {
                playSfx("levelParty");
                setRun(openTreasureChest(run));
              }}
            >
              🎁 {zh ? "开启密室宝箱！" : "Open Vault Chest!"}
            </button>
          ) : (
            <>
              <div className="cards-notice">
                🪙 +{run.treasure.gold} {zh ? "金币" : "Gold"}
                {run.treasure.relic ? ` · ${run.treasure.relic.icon} ${zh ? run.treasure.relic.name : run.treasure.relic.name_en}` : ""}
                {run.treasure.potion ? ` · ${run.treasure.potion.icon} ${zh ? run.treasure.potion.name : run.treasure.potion.name_en}` : ""}
              </div>
              <button
                type="button"
                className="cards-btn-primary spire-portal-btn"
                onClick={() => {
                  playSfx("nav");
                  setRun(returnToMapOrNextAct(run));
                }}
              >
                {zh ? "收下宝藏 · 返回路线图 →" : "Return to Route Map →"}
              </button>
            </>
          )}
        </div>
      )}

      {/* ============================================================
          PHASE H: CAMPFIRE (Rest or Smith)
          ============================================================ */}
      {run.phase === "campfire" && (
        <div className="spire-intermission">
          <h3>🔥 {zh ? `第 ${run.floor} 层 · 营火休整` : `Floor ${run.floor} · Campfire`}</h3>
          <p className="muted">
            {zh ? "选择回复生命，或永久锻造升级牌库中的一张技能卡（数值 +30%）。" : "Rest to restore HP, or Smith one deck card permanently (+30% power)."}
          </p>
          {!upgradeMode ? (
            <div className="spire-reward-grid">
              <button
                type="button"
                className="spire-reward-card"
                onClick={() => {
                  playSfx("claim");
                  setRun(chooseCampfireAction(run, "rest"));
                }}
              >
                <span className="spire-reward-icon">🏕️</span>
                <strong>{zh ? "营火休整" : "Rest at Campfire"}</strong>
                <p>{zh ? `立即回复 ${Math.round(run.maxHp * 0.35)} 点生命（持有皇家枕头额外 +18）。` : `Restore ${Math.round(run.maxHp * 0.35)} HP.`}</p>
              </button>
              <button
                type="button"
                className="spire-reward-card is-gold"
                onClick={() => {
                  playSfx("tick");
                  setUpgradeMode(true);
                }}
              >
                <span className="spire-reward-icon">⚒️</span>
                <strong>{zh ? "锻造强化" : "Smith a Card"}</strong>
                <p>{zh ? "挑选牌库中 1 张未强化卡牌，永久升级为「+」且核心数值 +30%。" : "Upgrade 1 deck card to + (+30% core stats permanently)."}</p>
              </button>
            </div>
          ) : (
            <>
              <div className="spire-hand-row">
                {run.deck
                  .filter((c) => !c.upgraded && c.kind !== "curse")
                  .map((card) => (
                    <button
                      key={card.uid}
                      type="button"
                      className={`spire-hand-card kind-${card.kind} is-playable`}
                      onClick={() => {
                        playSfx("levelUp");
                        setUpgradeMode(false);
                        setRun(chooseCampfireAction(run, "upgrade", card.uid));
                      }}
                    >
                      <div className="spire-hand-card-top">
                        <span className="spire-card-cost">{card.cost}⚡</span>
                        <span className="spire-card-owner">{card.ownerName || (zh ? "通用" : "Tactic")}</span>
                      </div>
                      <strong className="spire-card-title">{zh ? `${card.name} → ${card.name}+` : `${card.name_en}+`}</strong>
                      <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
                    </button>
                  ))}
              </div>
              <button type="button" className="cards-btn-secondary" onClick={() => setUpgradeMode(false)}>
                {zh ? "返回营火选择" : "Back"}
              </button>
            </>
          )}
        </div>
      )}

      {/* ============================================================
          PHASE I: RUN OVER SUMMARY
          ============================================================ */}
      {run.phase === "defeat" && (
        <div className="spire-intermission">
          <h3>
            {runResult?.is_new_best
              ? zh
                ? `🏆 新纪录！止步第 ${run.floor} 层`
                : `🏆 New Record! Reached Floor ${run.floor}`
              : zh
                ? `本次远征止步第 ${run.floor} 层`
                : `Run Ended on Floor ${run.floor}`}
          </h3>
          <p className="muted">
            {zh
              ? `第 ${run.act} 幕 · 共激战 ${run.totalTurns} 回合 · 收集 ${run.relics.length} 件遗物 · 持有 ${run.gold} 金币 · 牌库 ${run.deck.length} 张`
              : `Act ${run.act} · ${run.totalTurns} turns · ${run.relics.length} relics · ${run.gold}G · ${run.deck.length} cards`}
          </p>
          {runResult && runResult.stardust_reward > 0 && (
            <div className="cards-notice">
              ✨ {zh ? `首次突破新高里程碑，获赠星尘 +${runResult.stardust_reward}！` : `New 5-floor milestone reward: +${runResult.stardust_reward} Stardust!`}
            </div>
          )}
          <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", marginTop: 8 }}>
            <button type="button" className="cards-btn-primary" onClick={handleBeginRun}>
              <RotateCcw size={15} /> {zh ? "同阵容再来一局" : "Run Again"}
            </button>
            <button
              type="button"
              className="cards-btn-secondary"
              onClick={() => {
                playSfx("nav");
                setRun(null);
              }}
            >
              {zh ? "返回调整阵容" : "Change Squad"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
