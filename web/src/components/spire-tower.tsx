"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  Eye,
  Flame,
  Heart,
  Layers,
  Map as MapIcon,
  RotateCcw,
  Shield,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useLanguage, translateFor } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import {
  ACT_MAP_TOTAL_ROWS,
  ALL_COMPENDIUM_MONSTERS,
  ASCENSION_TIERS,
  buyShopItem,
  chooseCampfireAction,
  chooseNeowBlessing,
  claimSpoilItem,
  CollectionBuffs,
  computeUrEffectiveMaxHp,
  discardHandForEnemyTurn,
  DRAFT_COMBO_CARDS,
  drinkSpirePotion,
  effectiveCardCost,
  enterMapNode,
  estimateIncomingEnemyDamage,
  finishEnemyTurnAndDraw,
  getDownstreamReachableIds,
  getSelectableMapNodeIds,
  isCardPlayable,
  MapNodeType,
  openTreasureChest,
  playSpireCard,
  POTION_CATALOG,
  previewCardDamage,
  previewUpgradedCard,
  resolveEventChoice,
  resolveSingleEnemyTurn,
  resolveUrClassProfile,
  returnToMapOrNextAct,
  RUN_RELIC_POOL,
  SpireDeckCard,
  SpireEnemy,
  SpirePotion,
  SpireRunState,
  startSpireRun,
  UR_CLASS_PROFILES,
  urLevelUpCost,
} from "@/lib/spire-engine";
import { mountSpireVfxCanvas, SpireVfxHandle, SpireVfxType } from "@/lib/spire-vfx";
import { CollectionCard, PixelHeroSpriteCanvas, StarRow } from "./card-visuals";
import { SpireCardArtSvg, SpireMapMedallionSvg, SpireMonsterSvg } from "./spire-monsters";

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
  exp_potions?: number;
  ur_levels?: Record<string, number>;
  collection_buffs?: CollectionBuffs;
}

const DEFAULT_COLLECTION_BUFFS: CollectionBuffs = {
  n_count: 0,
  r_count: 0,
  sr_count: 0,
  ssr_count: 0,
  ur_count: 0,
  hp_pct: 0,
  atk_pct: 0,
  block_pct: 0,
  gold_pct: 0,
};

const MAP_NODE_META: Record<MapNodeType, { zh: string; en: string; desc_zh: string; desc_en: string }> = {
  combat: { zh: "魔物遭遇", en: "Monster", desc_zh: "常规战斗：赢取金币、药水与职业选牌", desc_en: "Standard battle for Gold, Potions & Card Draft" },
  elite: { zh: "强敌精英", en: "Elite", desc_zh: "高危精英：必定掉落 1 件稀世遗物，附魔牌率提升！", desc_en: "High danger! Drops a guaranteed Relic & higher Enchant odds" },
  event: { zh: "未知奇遇", en: "Unknown", desc_zh: "随机星穹事件：复制王牌、净化基础牌或高风险抉择", desc_en: "Mystery encounter: duplicate cards, purge, or risk HP for relics" },
  shop: { zh: "星穹商人", en: "Merchant", desc_zh: "购买附魔牌、遗物、药水，或永久移除冗余基础牌", desc_en: "Spend Gold on Enchanted cards, Relics, Potions & Card Removal" },
  campfire: { zh: "营火圣所", en: "Rest Site", desc_zh: "回复 30% 生命值，或将 1 张卡牌锻造强化为「+」", desc_en: "Heal 30% Max HP or Smith-Upgrade 1 card (+30% power)" },
  treasure: { zh: "密室宝库", en: "Treasure", desc_zh: "幕中宝库：免费开启遗物、金币与战备药水", desc_en: "Mid-Act Vault containing a free Relic & Gold" },
  boss: { zh: "幕底首领", en: "Act Boss", desc_zh: "幕底终极考验：拥有二阶段觉醒或时间扭曲机制！", desc_en: "Act Boss with Phase 2 Awakening or Time Warp!" },
};

const ACT_TITLES: { zh: string; en: string; sub_zh: string; sub_en: string }[] = [
  { zh: "第 1 幕 · 星穹暗港", en: "ACT I · SUNKEN ASTRAL PORT", sub_zh: "深渊潮汐与远古残骸苏醒之地", sub_en: "Where ancient tides and forgotten guardians stir" },
  { zh: "第 2 幕 · 焦土发条城", en: "ACT II · CINDER CLOCKWORK CITADEL", sub_zh: "齿轮荆棘与狂热炼金交织的钢铁回廊", sub_en: "Corridors of brass thorns and alchemical fire" },
  { zh: "第 3 幕 · 时之无尽尖塔", en: "ACT III · CHRONOS APEX", sub_zh: "超越因果律的十二钟鸣之巅", sub_en: "Beyond causality, where twelve chimes rule eternity" },
];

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
  if (card.specialRule === "soul_draw" || card.specialRule === "echo_next" || (card.cost === 0 && eff.energy)) {
    return "adrenaline";
  }
  if (eff.doom && (card.kind === "burst" || card.cost >= 2)) return "doom";
  if (eff.doom) return "doom";
  if (eff.burn) return "fire";
  if (eff.aoe_damage || card.specialRule === "summon_aoe" || card.specialRule === "summon_bone_crush") return "sweep";
  if (card.specialRule === "boomerang" || card.specialRule === "draw_scaling") return "starry";
  if (eff.pierce) return "lightning";
  if (card.kind === "burst" || (card.cost >= 2 && (eff.damage || card.specialRule === "body_slam"))) return "heavy";
  if (eff.damage && (eff.hits || 1) === 1 && card.cost === 1 && Math.random() < 0.45) return "projectile";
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
  steps = 16,
): { x: number; y: number; angle: number; scale: number }[] {
  const pts: { x: number; y: number; angle: number; scale: number }[] = [];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const x = inv * inv * x0 + 2 * inv * t * cx + t * t * x1;
    const y = inv * inv * y0 + 2 * inv * t * cy + t * t * y1;
    const dx = 2 * inv * (cx - x0) + 2 * t * (x1 - cx);
    const dy = 2 * inv * (cy - y0) + 2 * t * (y1 - cy);
    pts.push({ x, y, angle: (Math.atan2(dy, dx) * 180) / Math.PI, scale: 0.68 + t * 0.48 });
  }
  return pts;
}

function getActBossPreviewEnemy(act: number, loop: number): SpireEnemy {
  const bosses = ALL_COMPENDIUM_MONSTERS.filter((m) => m.tier === "boss");
  const tpl = bosses[(act - 1 + loop) % bosses.length];
  return {
    id: `preview_${tpl.archetypeId}`,
    archetypeId: tpl.archetypeId,
    name: tpl.name,
    name_en: tpl.name_en,
    tier: "boss",
    glyph: tpl.glyph,
    hp: 250,
    maxHp: 250,
    block: 0,
    strength: 0,
    weak: 0,
    vulnerable: 0,
    burn: 0,
    doom: 0,
    powers: { artifact: 0, platedArmor: 0, metallicize: 0, thorns: 0, ritual: 0, enrage: 0 },
    intent: { type: "attack", value: 20, moveTitle: "", moveTitle_en: "", label: "", label_en: "" },
    intentStep: 0,
  };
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

  const ownedUrs = useMemo(
    () =>
      collection
        .filter((c) => c.rarity === "UR")
        .sort((a, b) => b.stars - a.stars || b.obtained_at - a.obtained_at),
    [collection],
  );

  const [selectedUrKey, setSelectedUrKey] = useState<string>(() => ownedUrs[0]?.card_key || "");
  const activeUr = useMemo(
    () => ownedUrs.find((c) => c.card_key === selectedUrKey) || ownedUrs[0] || null,
    [ownedUrs, selectedUrKey],
  );

  const expPotions = tower.exp_potions ?? 0;
  const urLevels = tower.ur_levels || {};
  const collectionBuffs = tower.collection_buffs || DEFAULT_COLLECTION_BUFFS;

  const [selectedAscension, setSelectedAscension] = useState<number>(0);
  const [levelingBusy, setLevelingBusy] = useState(false);
  const [compendiumTab, setCompendiumTab] = useState<null | "cards" | "relics" | "potions" | "monsters">(null);
  const [run, setRun] = useState<SpireRunState | null>(null);
  const [upgradeMode, setUpgradeMode] = useState(false);
  const [shopRemoveMode, setShopRemoveMode] = useState(false);
  const [rewardPreviewUpgrade, setRewardPreviewUpgrade] = useState(false);
  const [pileModal, setPileModal] = useState<null | "deck" | "draw" | "discard" | "exhaust">(null);
  const [hoveredMapNodeId, setHoveredMapNodeId] = useState<string | null>(null);

  // Opening Cinema, Battle Intro, Card Dealing & Acquire-Card Flight States!
  const [openingCinema, setOpeningCinema] = useState<{ act: number; ascension: number } | null>(null);
  const [battleIntro, setBattleIntro] = useState(false);
  const [dealWaveKey, setDealWaveKey] = useState(1);
  const [acquiringCard, setAcquiringCard] = useState<SpireDeckCard | null>(null);
  const [deckPulse, setDeckPulse] = useState(false);
  const [discardingHand, setDiscardingHand] = useState(false);

  const [runResult, setRunResult] = useState<{
    is_new_best: boolean;
    best_floor: number;
    stardust_reward: number;
  } | null>(null);

  // Combat VFX & Feedback States
  const vfxCanvasRef = useRef<HTMLCanvasElement>(null);
  const vfxHandleRef = useRef<SpireVfxHandle | null>(null);
  const [arenaShake, setArenaShake] = useState<"none" | "light" | "heavy">("none");
  const [hitEnemyIds, setHitEnemyIds] = useState<string[]>([]);
  const [dyingEnemyIds, setDyingEnemyIds] = useState<string[]>([]);
  const [heroLunging, setHeroLunging] = useState(false);
  const [summonLunging, setSummonLunging] = useState(false);
  const [enemyLungeId, setEnemyLungeId] = useState<string | null>(null);
  const [playerHitFlash, setPlayerHitFlash] = useState(false);
  const [hoveredCardIdx, setHoveredCardIdx] = useState<number | null>(null);
  const [castingCard, setCastingCard] = useState<{ card: SpireDeckCard; exhaust?: boolean } | null>(null);
  const [enemyTurnBusy, setEnemyTurnBusy] = useState(false);
  const [combatResolving, setCombatResolving] = useState(false);
  const [turnBanner, setTurnBanner] = useState<{ text: string; tone: "player" | "enemy" | "boss" } | null>(null);
  const animationTimersRef = useRef(new Set<number>());
  const runSequenceRef = useRef(0);
  const actionBusyRef = useRef(false);
  const mapScrollRef = useRef<HTMLDivElement>(null);
  const runPhase = run?.phase ?? null;

  useEffect(() => {
    if (runPhase !== "map") return;
    const frame = mapScrollRef.current;
    const target = frame?.querySelector<HTMLElement>(".spire-carto-node.is-current, .spire-carto-node.is-selectable");
    if (!frame || !target) return;
    frame.scrollTop = target.offsetTop + (target.offsetParent as HTMLElement).offsetTop - frame.clientHeight / 2;
    frame.scrollLeft = target.offsetLeft - frame.clientWidth / 2;
  }, [runPhase, run?.currentMapRow]);

  useEffect(() => () => {
    runSequenceRef.current += 1;
    animationTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    animationTimersRef.current.clear();
  }, []);

  function scheduleAnimation(callback: () => void, delay: number) {
    const sequence = runSequenceRef.current;
    const timer = window.setTimeout(() => {
      animationTimersRef.current.delete(timer);
      if (sequence !== runSequenceRef.current) return;
      callback();
    }, delay);
    animationTimersRef.current.add(timer);
  }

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

  function flashBanner(text: string, tone: "player" | "enemy" | "boss") {
    setTurnBanner({ text, tone });
    scheduleAnimation(() => setTurnBanner(null), 860);
  }

  function triggerShake(level: "light" | "heavy") {
    setArenaShake("none");
    window.requestAnimationFrame(() => setArenaShake(level));
    scheduleAnimation(() => setArenaShake("none"), 380);
  }

  function playDealSoundBurst(cardCount: number) {
    const count = Math.min(6, Math.max(1, cardCount));
    for (let i = 0; i < count; i++) {
      scheduleAnimation(() => playSfx("flip"), i * 72);
    }
  }

  function triggerOpeningCinema(act: number, ascension: number) {
    setOpeningCinema({ act, ascension });
    playSfx("urIntro");
    scheduleAnimation(() => playSfx("reveal"), 340);
    scheduleAnimation(() => {
      setOpeningCinema((cur) => (cur?.act === act ? null : cur));
    }, 1550);
  }

  function triggerAcquireCardCeremony(card: SpireDeckCard, applyClaim: () => void) {
    setAcquiringCard(card);
    playSfx("reveal");
    applyClaim();
    scheduleAnimation(() => {
      playSfx("claim");
      setDeckPulse(true);
    }, 460);
    scheduleAnimation(() => {
      setAcquiringCard((cur) => (cur?.uid === card.uid ? null : cur));
    }, 820);
    scheduleAnimation(() => setDeckPulse(false), 1050);
  }

  async function handleLevelUpUr(cardKey: string) {
    setLevelingBusy(true);
    try {
      const res = await api<{ level: number; state: unknown }>("/cards/ur/level-up", {
        method: "POST",
        body: JSON.stringify({ card_key: cardKey }),
      });
      playSfx("levelUp");
      onSyncState(res.state);
    } catch {
      playSfx("pop");
    } finally {
      setLevelingBusy(false);
    }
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
          squad: [
            {
              card_key: finalRun.champion.card_key,
              name: finalRun.champion.entity.name,
              rarity: finalRun.champion.rarity,
              stars: finalRun.champion.stars,
            },
          ],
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
    if (!activeUr) return;
    runSequenceRef.current += 1;
    actionBusyRef.current = false;
    setCombatResolving(false);
    setAcquiringCard(null);
    setOpeningCinema(null);
    setCastingCard(null);
    setDiscardingHand(false);
    setTurnBanner(null);
    setRunResult(null);
    setUpgradeMode(false);
    setShopRemoveMode(false);
    setRewardPreviewUpgrade(false);
    setHoveredCardIdx(null);
    setHoveredMapNodeId(null);
    setEnemyTurnBusy(false);
    setCompendiumTab(null);
    setPileModal(null);
    setDyingEnemyIds([]);
    const urLv = urLevels[activeUr.card_key] || 1;
    const initialRun = startSpireRun(activeUr, {
      urLevel: urLv,
      collectionBuffs,
      ascension: selectedAscension,
    });
    setRun(initialRun);
    triggerOpeningCinema(1, selectedAscension);
  }

  function handleEnterMapNode(nodeId: string) {
    if (!run || run.phase !== "map") return;
    const next = enterMapNode(run, nodeId);
    if (next === run) return;
    setUpgradeMode(false);
    setShopRemoveMode(false);
    setRewardPreviewUpgrade(false);
    setHoveredCardIdx(null);
    setHoveredMapNodeId(null);
    setEnemyTurnBusy(false);
    setDyingEnemyIds([]);

    if (next.phase === "combat") {
      setBattleIntro(true);
      setDealWaveKey((k) => k + 1);
      scheduleAnimation(() => setBattleIntro(false), 680);

      const isBoss = next.currentEncounterTier === "boss";
      const isElite = next.currentEncounterTier === "elite";
      playSfx("impact", isBoss ? 4 : isElite ? 3 : 2);
      flashBanner(
        isBoss
          ? zh ? `👑 幕底首领降临 · 第 ${next.floor} 层` : `👑 BOSS AWAKENS · FLOOR ${next.floor}`
          : isElite
            ? zh ? `⚠️ 强敌精英 · 第 ${next.floor} 层` : `⚠️ ELITE CHALLENGE · FLOOR ${next.floor}`
            : zh ? `⚔️ 遭遇战斗 · 第 ${next.floor} 层` : `⚔️ COMBAT · FLOOR ${next.floor}`,
        isBoss ? "boss" : "player",
      );
      scheduleAnimation(() => playDealSoundBurst(next.newlyDealtUids.length), 180);
    } else {
      playSfx("nav");
    }
    setRun(next);
  }

  function handleAdvanceFromIntermission(currentState: SpireRunState) {
    const prevAct = currentState.act;
    const next = returnToMapOrNextAct(currentState);
    setRewardPreviewUpgrade(false);
    setRun(next);
    if (next.act > prevAct) {
      triggerOpeningCinema(next.act, next.ascension);
    } else {
      playSfx("nav");
    }
  }

  function handlePlayCard(card: SpireDeckCard) {
    if (!run || run.phase !== "combat" || enemyTurnBusy || actionBusyRef.current) return;
    if (!isCardPlayable(card, run)) return;
    setHoveredCardIdx(null);

    setCastingCard({ card, exhaust: card.exhaust });
    scheduleAnimation(() => setCastingCard((c) => (c?.card.uid === card.uid ? null : c)), 420);

    const prevEnemies = run.enemies;
    const prevBlock = run.block;
    const prevHp = run.hp;
    const prevSummon = run.summonHp;
    const next = playSpireCard(run, card.uid);
    const telemetry = next.lastPlayTelemetry;

    if (telemetry && telemetry.newlyDrawnUids.length > 0) {
      setDealWaveKey((k) => k + 1);
      playDealSoundBurst(telemetry.newlyDrawnUids.length);
    }

    const isSummonAttack = card.specialRule?.startsWith("summon_") && prevSummon > 0;
    if (isSummonAttack) {
      setSummonLunging(true);
      scheduleAnimation(() => setSummonLunging(false), 300);
    } else if (card.kind === "attack" || card.kind === "burst") {
      setHeroLunging(true);
      scheduleAnimation(() => setHeroLunging(false), 300);
    }

    const vfx = vfxHandleRef.current;
    const cardVfx = pickCardVfx(card);
    const fromX = isSummonAttack ? 0.36 : 0.24;

    if (cardVfx === "adrenaline") {
      vfx?.play("adrenaline", 0.5, 0.48);
    }

    // Staggered multi-hit choreography from exact engine telemetry!
    if (telemetry && telemetry.hits.length > 0) {
      telemetry.hits.forEach((hit, hitIdx) => {
        const delayMs = hitIdx * 95;
        scheduleAnimation(() => {
          const enemyIdx = prevEnemies.findIndex((e) => e.id === hit.enemyId);
          const ex = prevEnemies.length <= 1 ? 0.74 : enemyIdx === 0 ? 0.62 : 0.85;
          const ey = 0.48;

          if (hit.doomKill) {
            vfx?.play("doom_exec", ex, ey, fromX, 0.52);
            vfx?.floatText(zh ? "☢️ 临界处决!!" : "☢️ EXECUTED!!", ex, ey - 0.16, "#34d399", 1.38);
            triggerShake("heavy");
            playSfx("impact", 4);
          } else {
            vfx?.play(cardVfx, ex, ey, fromX, 0.52);
            const shownVal = hit.damage > 0 ? `${hit.damage}` : zh ? `格挡 ${hit.blocked}` : `BLK ${hit.blocked}`;
            const numColor =
              hit.damage === 0 ? "#93c5fd" : hit.damage >= 16 ? "#fde047" : "#ffffff";
            vfx?.floatText(shownVal, ex, ey - 0.13, numColor, hit.damage >= 18 ? 1.3 : 1.05);
            setHitEnemyIds((ids) => (ids.includes(hit.enemyId) ? ids : [...ids, hit.enemyId]));
            scheduleAnimation(() => {
              setHitEnemyIds((ids) => ids.filter((id) => id !== hit.enemyId));
            }, 220);
            triggerShake(hit.damage >= 15 || telemetry.hits.length > 1 ? "heavy" : "light");
            playSfx("impact", hit.damage >= 16 ? 4 : 2);
          }
        }, delayMs);
      });
    }

    // Status / Doom / Burn / Death / Thorns / Time Warp visual reactions
    prevEnemies.forEach((before, idx) => {
      const after = next.enemies[idx];
      if (!after) return;
      const ex = prevEnemies.length <= 1 ? 0.74 : idx === 0 ? 0.62 : 0.85;
      const ey = 0.48;

      if (after.doom > before.doom) {
        if (!telemetry || telemetry.hits.length === 0) vfx?.play("doom", ex, ey, fromX, 0.52);
        vfx?.floatText(`☢️+${after.doom - before.doom}`, ex + 0.04, ey - 0.02, "#34d399", 0.78);
      }
      if (after.burn > before.burn) {
        if (!telemetry || telemetry.hits.length === 0) vfx?.play("fire", ex, ey, fromX, 0.52);
        vfx?.floatText(`🔥+${after.burn - before.burn}`, ex + 0.04, ey + 0.05, "#fb923c", 0.76);
      }
      if (after.vulnerable > before.vulnerable) {
        vfx?.floatText(zh ? "易伤!" : "VULN!", ex - 0.04, ey - 0.02, "#f5c451", 0.74);
      }
      if (before.hp > 0 && after.hp <= 0) {
        vfx?.play("death", ex, ey);
        setDyingEnemyIds((prev) => [...prev, before.id]);
      }
    });

    if (telemetry?.thornsTaken) {
      setPlayerHitFlash(true);
      scheduleAnimation(() => setPlayerHitFlash(false), 260);
      vfx?.floatText(`🌵-${telemetry.thornsTaken}`, 0.24, 0.34, "#fb7185", 0.95);
    }
    if (telemetry?.timeWarpTriggered) {
      vfx?.play("hex", 0.24, 0.48);
      flashBanner(zh ? "⌛ 时间扭曲 · 十二响断回合！" : "⌛ TIME WARP · TURN HALTED!", "enemy");
    }

    if (next.summonHp > prevSummon) {
      vfx?.play("buff", 0.36, 0.54);
      vfx?.floatText(`⚙️ +${next.summonHp - prevSummon}`, 0.36, 0.36, "#e879f9", 0.86);
    }
    if (next.block > prevBlock) {
      vfx?.play("block", 0.23, 0.54);
      vfx?.floatText(`🛡️ +${next.block - prevBlock}`, 0.24, 0.34, "#7dd3fc", 0.86);
    }
    if (next.hp > prevHp) {
      vfx?.play("heal", 0.23, 0.54);
      vfx?.floatText(`+${next.hp - prevHp}`, 0.24, 0.28, "#4ade80", 0.96);
    }

    if (next.lastEvent === "win") {
      playSfx("levelParty");
    } else if (!telemetry || telemetry.hits.length === 0) {
      if (next.lastEvent === "block") playSfx("claim");
      else playSfx("flip");
    }
    resolveCombatPresentation(next, Math.max(520, (telemetry?.hits.length || 1) * 95 + 420));
  }

  function resolveCombatPresentation(next: SpireRunState, duration: number) {
    actionBusyRef.current = true;
    setCombatResolving(true);
    setRun({ ...next, phase: "combat" });
    scheduleAnimation(() => {
      actionBusyRef.current = false;
      setCombatResolving(false);
      setRun(next);
      if (next.phase === "defeat") {
        void saveRunRecord(next, Math.max(1, next.floor));
      }
      if (next.phase === "combat" && next.turnForcedEnded) void handleEndTurn(next);
    }, duration);
  }

  function handleUsePotion(pot: SpirePotion) {
    if (!run || run.phase !== "combat" || enemyTurnBusy || actionBusyRef.current) return;
    const prevEnemies = run.enemies;
    const next = drinkSpirePotion(run, pot.uid);
    if (next === run) return;
    const vfx = vfxHandleRef.current;

    if (next.newlyDealtUids.length > 0) {
      setDealWaveKey((k) => k + 1);
      playDealSoundBurst(next.newlyDealtUids.length);
    }

    if (pot.id === "fire") {
      const targetIdx = Math.max(0, prevEnemies.findIndex((e) => e.id === run.selectedEnemyId && e.hp > 0));
      const target = prevEnemies[targetIdx] || prevEnemies.find((e) => e.hp > 0);
      const ex = prevEnemies.length <= 1 ? 0.74 : targetIdx === 0 ? 0.62 : 0.85;
      vfx?.play("fire", ex, 0.48, 0.24, 0.52);
      vfx?.floatText("22", ex, 0.34, "#fb923c", 1.25);
      if (target) {
        setHitEnemyIds([target.id]);
        scheduleAnimation(() => setHitEnemyIds([]), 280);
      }
      triggerShake("heavy");
      playSfx("impact", 4);
    } else if (pot.id === "block") {
      vfx?.play("block", 0.24, 0.52);
      vfx?.floatText("🛡️ +14", 0.24, 0.34, "#7dd3fc", 0.9);
      playSfx("claim");
    } else if (pot.id === "heal") {
      vfx?.play("heal", 0.24, 0.52);
      vfx?.floatText("+18 HP", 0.24, 0.3, "#4ade80", 1.0);
      playSfx("levelUp");
    } else {
      vfx?.play("adrenaline", 0.24, 0.52);
      vfx?.floatText(zh ? pot.name : pot.name_en, 0.24, 0.32, "#fde047", 0.86);
      playSfx("levelUp");
    }
    if (next.phase === "reward") playSfx("levelParty");
    resolveCombatPresentation(next, 520);
  }

  async function handleEndTurn(currentRun = run) {
    if (!currentRun || currentRun.phase !== "combat" || enemyTurnBusy || actionBusyRef.current) return;
    const sequence = runSequenceRef.current;
    actionBusyRef.current = true;
    setHoveredCardIdx(null);
    setEnemyTurnBusy(true);

    const wait = (ms: number) => new Promise<void>((resolve) => scheduleAnimation(resolve, ms));

    // Sweep remaining hand smoothly into Discard/Exhaust pile first!
    if (currentRun.hand.length > 0) {
      setDiscardingHand(true);
      playSfx("sheet");
      await wait(190);
      if (sequence !== runSequenceRef.current) return;
      setDiscardingHand(false);
    }

    let cur = discardHandForEnemyTurn(currentRun);
    setRun(cur);
    if (cur.lastBurnHandDamage > 0) {
      setPlayerHitFlash(true);
      scheduleAnimation(() => setPlayerHitFlash(false), 320);
      vfxHandleRef.current?.play("fire", 0.24, 0.52, 0.24, 0.65);
      vfxHandleRef.current?.floatText(`🔥-${cur.lastBurnHandDamage}`, 0.24, 0.34, "#fb923c", 1.2);
      triggerShake("light");
      playSfx("impact", 3);
    }

    flashBanner(zh ? "敌方回合" : "ENEMY TURN", "enemy");
    playSfx("nav");
    await wait(300);
    if (sequence !== runSequenceRef.current) return;

    for (let i = 0; i < cur.enemies.length; i++) {
      if (cur.hp <= 0) break;
      if (cur.enemies[i].hp <= 0) continue;
      const { next, outcome } = resolveSingleEnemyTurn(cur, i);
      cur = next;
      setRun(cur);

      if (outcome) {
        const ex = cur.enemies.length <= 1 ? 0.74 : i === 0 ? 0.62 : 0.85;
        if (outcome.doomExecuted) {
          vfxHandleRef.current?.play("doom_exec", ex, 0.48, 0.24, 0.52);
          vfxHandleRef.current?.floatText(zh ? "☢️ 处决!" : "☢️ DOOM!", ex, 0.34, "#34d399", 1.32);
          playSfx("impact", 4);
        } else if (outcome.burnDmg > 0) {
          vfxHandleRef.current?.play("fire", ex, 0.48, ex, 0.48);
          vfxHandleRef.current?.floatText(`🔥${outcome.burnDmg}`, ex, 0.34, "#fb923c", 0.95);
        }
        if (!outcome.diedToBurn && !outcome.doomExecuted) {
          if (outcome.intentType === "attack" || outcome.intentType === "multi" || outcome.intentType === "debuff") {
            setEnemyLungeId(outcome.enemyId);
            scheduleAnimation(() => setEnemyLungeId(null), 290);
            const hitX = outcome.summonAbsorbed > 0 && outcome.hpLoss === 0 ? 0.36 : 0.24;

            const hitCount = Math.max(1, outcome.hitsLanded.length);
            for (let hIdx = 0; hIdx < hitCount; hIdx++) {
              scheduleAnimation(() => {
                vfxHandleRef.current?.play("claw", hitX, 0.52);
                playSfx("impact", outcome.hpLoss >= 10 ? 3 : 2);
              }, hIdx * 105);
            }

            if (outcome.statusAdded) {
              vfxHandleRef.current?.play("hex", 0.24, 0.5);
              vfxHandleRef.current?.floatText(
                zh ? `☠️ 状态牌 +${outcome.statusAdded.count}` : `☠️ +${outcome.statusAdded.count} STATUS`,
                0.24,
                0.24,
                "#c084fc",
                0.82,
              );
            }

            if (outcome.hpLoss > 0) {
              setPlayerHitFlash(true);
              scheduleAnimation(() => setPlayerHitFlash(false), 330);
              triggerShake(outcome.hpLoss >= 10 ? "heavy" : "light");
              vfxHandleRef.current?.floatText(`-${outcome.hpLoss}`, 0.24, 0.34, "#ef4444", 1.28);
            } else if (outcome.summonAbsorbed > 0) {
              vfxHandleRef.current?.floatText(`⚙️-${outcome.summonAbsorbed}`, 0.36, 0.34, "#e879f9", 1.0);
            } else if (outcome.blocked > 0) {
              vfxHandleRef.current?.play("block", 0.24, 0.52);
              vfxHandleRef.current?.floatText(zh ? "完美格挡!" : "BLOCKED!", 0.24, 0.34, "#7dd3fc", 0.94);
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
      await wait(410);
      if (sequence !== runSequenceRef.current) return;
      if (cur.hp <= 0) break;
    }

    const finalState = finishEnemyTurnAndDraw(cur);
    setDealWaveKey((k) => k + 1);
    setRun(finalState);
    setEnemyTurnBusy(false);
    actionBusyRef.current = false;

    if (finalState.phase === "defeat") {
      playSfx("pop");
      void saveRunRecord(finalState, Math.max(1, finalState.floor));
    } else if (finalState.phase === "reward") {
      playSfx("levelParty");
    } else {
      flashBanner(zh ? `玩家回合 · 第 ${finalState.turn} 回合` : `PLAYER TURN · T${finalState.turn}`, "player");
      playDealSoundBurst(finalState.newlyDealtUids.length);
    }
  }

  function handleRetreat() {
    if (!run) return;
    runSequenceRef.current += 1;
    actionBusyRef.current = false;
    setEnemyTurnBusy(false);
    setCombatResolving(false);
    setDiscardingHand(false);
    setOpeningCinema(null);
    playSfx("modalClose");
    const reached = Math.max(1, run.floor);
    const finished: SpireRunState = { ...run, phase: "defeat" };
    setRun(finished);
    void saveRunRecord(finished, reached);
  }

  // ============================================================
  // 1. SLAY-THE-SPIRE 2 FULL-BLEED CHARACTER COVER SELECT + ASCENSION 0-10
  // ============================================================
  if (!run) {
    if (!activeUr) {
      return (
        <section className="spire-lobby">
          <div className="market-header-card">
            <span className="muted">
              {zh ? "正在为你唤醒初始 UR 英雄，请稍候刷新..." : "Awakening your starter UR Champion..."}
            </span>
          </div>
        </section>
      );
    }

    const cls = resolveUrClassProfile(activeUr);
    const urLv = urLevels[activeUr.card_key] || 1;
    const lvCost = urLevelUpCost(urLv);
    const effectiveHp = computeUrEffectiveMaxHp(activeUr, urLv, collectionBuffs);
    const ascInfo = ASCENSION_TIERS[selectedAscension] || ASCENSION_TIERS[0];

    return (
      <section className="spire-lobby">
        <div className="spire-cover-stage" style={{ background: cls.coverGradient }}>
          <div className="spire-cover-sigil" aria-hidden="true" />

          <div className="spire-cover-topbar">
            <div className="spire-cover-badges">
              <span className="spire-cover-chip">
                <Trophy size={14} /> {zh ? `最高纪录 F${tower.best_floor || 0}` : `Best F${tower.best_floor || 0}`}
              </span>
              <span className="spire-cover-chip">
                <Flame size={14} /> {zh ? `远征 ${tower.total_runs} 次` : `${tower.total_runs} Runs`}
              </span>
              <span className="spire-cover-chip is-potion">
                🧪 {zh ? `经验药水 ×${expPotions}` : `EXP Potions ×${expPotions}`}
              </span>
            </div>
            <button
              type="button"
              className="cards-btn-secondary spire-compendium-toggle"
              onClick={() => {
                playSfx("sheet");
                setCompendiumTab((prev) => (prev ? null : "cards"));
              }}
            >
              <BookOpen size={15} /> {zh ? "尖塔百科（卡牌/遗物/药水/怪物特性）" : "Compendium"}
            </button>
          </div>

          <div className="spire-cover-main">
            <div className="spire-cover-dossier">
              <span className="spire-class-kicker" style={{ color: cls.accent }}>
                {zh ? `${cls.title} · ${cls.mechanicTag}` : `${cls.title_en} · ${cls.mechanicTag_en}`}
              </span>
              <h2 className="spire-cover-name">
                {zh ? activeUr.entity.name : activeUr.entity.name_en || activeUr.entity.name}
                <span className="spire-cover-lv">Lv.{urLv}</span>
              </h2>

              <div className="spire-cover-vitals">
                <span className="vital-hp">
                  ❤️ {selectedAscension >= 5 ? Math.round(effectiveHp * 0.85) : effectiveHp} / {effectiveHp}
                </span>
                <span className="vital-gold">🪙 {Math.round(99 * (1 + Math.min(35, collectionBuffs.gold_pct) / 100))}</span>
                <span className="muted" style={{ fontSize: "0.8rem" }}>
                  🃏 {zh ? `起手 ${selectedAscension >= 10 ? 11 : 10} 张标准牌组` : `${selectedAscension >= 10 ? 11 : 10}-Card Starter Deck`}
                </span>
                <StarRow stars={activeUr.stars} maxStars={activeUr.max_stars} size={13} />
              </div>

              <p className="spire-cover-lore">{zh ? cls.tagline : cls.tagline_en}</p>

              {/* Signature Starting Relic */}
              <div className="spire-cover-relic-box">
                <span className="spire-cover-relic-icon">{cls.startingRelic.icon}</span>
                <div>
                  <strong>{zh ? cls.startingRelic.name : cls.startingRelic.name_en}</strong>
                  <p>{zh ? cls.startingRelic.desc : cls.startingRelic.desc_en}</p>
                </div>
              </div>

              {/* STS2 Ascension Difficulty Selector (0 - 10) */}
              <div className="spire-ascension-selector">
                <div className="spire-ascension-controls">
                  <button
                    type="button"
                    className="spire-asc-step-btn"
                    disabled={selectedAscension <= 0}
                    onClick={() => {
                      playSfx("tick");
                      setSelectedAscension((a) => Math.max(0, a - 1));
                    }}
                    aria-label="Previous Ascension"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <strong className={`spire-asc-title ${selectedAscension >= 5 ? "is-hard" : ""}`}>
                    🔥 {zh ? ascInfo.title : ascInfo.title_en}
                  </strong>
                  <button
                    type="button"
                    className="spire-asc-step-btn"
                    disabled={selectedAscension >= 10}
                    onClick={() => {
                      playSfx("tick");
                      setSelectedAscension((a) => Math.min(10, a + 1));
                    }}
                    aria-label="Next Ascension"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
                <span className="spire-asc-desc">{zh ? ascInfo.desc : ascInfo.desc_en}</span>
              </div>

              {/* UR EXP Potion Level-Up Row */}
              <div className="spire-ur-upgrade-row">
                <div>
                  <strong>{zh ? `UR 战斗等级 Lv.${urLv}` : `UR Spire Lv.${urLv}`}</strong>
                  <span>
                    {zh
                      ? `生命 +${((urLv - 1) * 2.5).toFixed(1)}% · 初始威力 +${(urLv - 1) * 2}%`
                      : `HP +${((urLv - 1) * 2.5).toFixed(1)}% · Starter Power +${(urLv - 1) * 2}%`}
                  </span>
                </div>
                <button
                  type="button"
                  className="cards-btn-secondary"
                  disabled={levelingBusy || urLv >= 30 || expPotions < lvCost}
                  onClick={() => void handleLevelUpUr(activeUr.card_key)}
                >
                  🧪 {urLv >= 30 ? "MAX" : zh ? `升级（消耗 ${lvCost} 药水）` : `Level Up (${lvCost})`}
                </button>
              </div>
            </div>

            <div className="spire-cover-hero-stage">
              <div
                className="spire-cover-pillar"
                style={{ background: `radial-gradient(ellipse 60% 80% at 50% 60%, ${cls.accent}44, transparent 74%)` }}
                aria-hidden="true"
              />
              <PixelHeroSpriteCanvas
                entity={activeUr.entity}
                skin={activeUr.active_skin}
                stageIndex={activeUr.active_stage}
                className="spire-cover-hero-sprite"
              />
              <div
                className="spire-cover-rune-ring"
                style={{ borderColor: cls.accent, boxShadow: `0 0 32px ${cls.accent}55` }}
                aria-hidden="true"
              />
              <span className="spire-cover-class-badge" style={{ borderColor: `${cls.accent}88`, color: cls.accent }}>
                {zh ? activeUr.entity.title_badge || "限定 UR 传奇" : activeUr.entity.title_badge_en || "UR Champion"}
              </span>
            </div>
          </div>

          <div className="spire-cover-footer">
            <div className="spire-ur-strip">
              {ownedUrs.map((ur) => {
                const picked = ur.card_key === activeUr.card_key;
                const uCls = resolveUrClassProfile(ur);
                return (
                  <button
                    key={ur.card_key}
                    type="button"
                    className={`spire-ur-portrait-btn ${picked ? "is-selected" : ""}`}
                    style={picked ? { borderColor: uCls.accent, boxShadow: `0 0 18px ${uCls.accent}55` } : undefined}
                    onClick={() => {
                      playSfx("tick");
                      setSelectedUrKey(ur.card_key);
                    }}
                    title={`${zh ? ur.entity.name : ur.entity.name_en} (${zh ? uCls.title : uCls.title_en})`}
                  >
                    <PixelHeroSpriteCanvas entity={ur.entity} skin={ur.active_skin} className="spire-ur-thumb-sprite" />
                    <span className="spire-ur-thumb-name">{zh ? ur.entity.name : ur.entity.name_en}</span>
                    <span className="spire-ur-thumb-lv">Lv.{urLevels[ur.card_key] || 1}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="cards-btn-primary spire-cover-go-btn"
              onClick={handleBeginRun}
            >
              <Check size={22} strokeWidth={3} />
              {zh ? "踏入无尽尖塔" : "Enter Spire"}
            </button>
          </div>
        </div>

        {/* N / R / SR / SSR Collection Global % Buffs Strip */}
        <div className="spire-collection-buffs-panel">
          <div className="spire-buffs-head">
            <strong>
              <Sparkles size={15} style={{ color: "#f5c451", verticalAlign: "-2px", marginRight: 6 }} />
              {zh
                ? "图鉴收集全局百分比加成（仅 UR 出战 · N/R/SR/SSR 提供稳健上限加成并产经验药水）"
                : "Collection Global % Mastery (UR-Only Combat · N/R/SR/SSR Grant % Buffs & EXP Potions)"}
            </strong>
            <span className="muted" style={{ fontSize: "0.78rem" }}>
              {zh
                ? "每周轮换 1 位新限定 UR（奇数周：题库/日报前沿传奇 · 偶数周：历史文明传奇）"
                : "1 Featured UR rotates weekly (Odd Week: Frontier/News · Even Week: World History)"}
            </span>
          </div>
          <div className="spire-buffs-grid">
            <div className="spire-buff-card">
              <span className="rarity-pill rarity-n">N</span>
              <div>
                <strong>{zh ? `最大生命 +${collectionBuffs.hp_pct}%` : `Max HP +${collectionBuffs.hp_pct}%`}</strong>
                <span>{zh ? `已收录 ${collectionBuffs.n_count} 张 · 每张 +0.5%` : `${collectionBuffs.n_count} unlocked`}</span>
              </div>
            </div>
            <div className="spire-buff-card">
              <span className="rarity-pill rarity-r">R</span>
              <div>
                <strong>{zh ? `攻击伤害 +${collectionBuffs.atk_pct}%` : `Attack +${collectionBuffs.atk_pct}%`}</strong>
                <span>{zh ? `已收录 ${collectionBuffs.r_count} 张 · 每张 +0.8%` : `${collectionBuffs.r_count} unlocked`}</span>
              </div>
            </div>
            <div className="spire-buff-card">
              <span className="rarity-pill rarity-sr">SR</span>
              <div>
                <strong>{zh ? `防御格挡 +${collectionBuffs.block_pct}%` : `Block +${collectionBuffs.block_pct}%`}</strong>
                <span>{zh ? `已收录 ${collectionBuffs.sr_count} 张 · 每张 +1.2%` : `${collectionBuffs.sr_count} unlocked`}</span>
              </div>
            </div>
            <div className="spire-buff-card">
              <span className="rarity-pill rarity-ssr">SSR</span>
              <div>
                <strong>{zh ? `金币与治疗 +${collectionBuffs.gold_pct}%` : `Gold & Heal +${collectionBuffs.gold_pct}%`}</strong>
                <span>{zh ? `已收录 ${collectionBuffs.ssr_count} 张 · 每张 +2.0%` : `${collectionBuffs.ssr_count} unlocked`}</span>
              </div>
            </div>
          </div>
        </div>

        {/* STS2 Compendium Drawer */}
        {compendiumTab && (
          <div className="spire-compendium-panel">
            <div className="spire-compendium-header">
              <div className="spire-compendium-tabs">
                {(
                  [
                    ["cards", zh ? "🃏 职业与连携卡池" : "🃏 Cards"],
                    ["relics", zh ? "💎 遗物收集" : "💎 Relics"],
                    ["potions", zh ? "🧪 药水研究所" : "🧪 Potions"],
                    ["monsters", zh ? "👹 怪物机制图鉴" : "👹 Monsters"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`filter-chip ${compendiumTab === key ? "active" : ""}`}
                    onClick={() => {
                      playSfx("tick");
                      setCompendiumTab(key);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button type="button" className="cards-btn-secondary" onClick={() => setCompendiumTab(null)}>
                <X size={14} /> {zh ? "收起百科" : "Close"}
              </button>
            </div>

            {compendiumTab === "cards" && (
              <div className="spire-hand-row">
                {[...cls.starterCards.slice(8), ...cls.classDraftPool, ...DRAFT_COMBO_CARDS].map((c, idx) => (
                  <div key={`${c.name}-${idx}`} className={`spire-hand-card kind-${c.kind}`}>
                    <div className="spire-hand-card-top">
                      <span className="spire-card-cost">{c.cost}⚡</span>
                      <span className="spire-card-owner">{zh ? cls.title : cls.title_en}</span>
                    </div>
                    <div className="spire-card-art-frame">
                      <SpireCardArtSvg card={{ ...c, uid: `comp_${idx}` }} />
                    </div>
                    <strong className="spire-card-title">{zh ? c.name : c.name_en}</strong>
                    <p className="spire-card-desc">{zh ? c.desc : c.desc_en}</p>
                  </div>
                ))}
              </div>
            )}

            {compendiumTab === "relics" && (
              <div className="spire-compendium-grid">
                {[...Object.values(UR_CLASS_PROFILES).map((p) => p.startingRelic), ...RUN_RELIC_POOL].map((rel) => (
                  <div key={rel.id} className="spire-compendium-tile">
                    <span className="spire-compendium-icon">{rel.icon}</span>
                    <div>
                      <strong>{zh ? rel.name : rel.name_en}</strong>
                      <p>{zh ? rel.desc : rel.desc_en}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {compendiumTab === "potions" && (
              <div className="spire-compendium-grid">
                {POTION_CATALOG.map((pot) => (
                  <div key={pot.id} className="spire-compendium-tile">
                    <span className="spire-compendium-icon">{pot.icon}</span>
                    <div>
                      <strong>{zh ? pot.name : pot.name_en}</strong>
                      <p>{zh ? pot.desc : pot.desc_en}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {compendiumTab === "monsters" && (
              <div className="spire-monster-compendium-grid">
                {ALL_COMPENDIUM_MONSTERS.map((m) => (
                  <div key={m.name_en} className="spire-monster-codex-card">
                    <SpireMonsterSvg
                      enemy={{
                        id: m.name_en,
                        archetypeId: m.archetypeId,
                        name: m.name,
                        name_en: m.name_en,
                        tier: m.tier,
                        glyph: m.glyph,
                        hp: 50,
                        maxHp: 50,
                        block: 0,
                        strength: 0,
                        weak: 0,
                        vulnerable: 0,
                        burn: 0,
                        doom: 0,
                        powers: { artifact: 0, platedArmor: 0, metallicize: 0, thorns: 0, ritual: 0, enrage: 0 },
                        intent: { type: "attack", value: 10, moveTitle: "", moveTitle_en: "", label: "", label_en: "" },
                        intentStep: 0,
                      }}
                    />
                    <strong>{zh ? m.name : m.name_en}</strong>
                    <span className={`spire-codex-tier tier-${m.tier}`}>
                      {m.tier === "boss" ? "BOSS" : m.tier === "elite" ? "ELITE" : "NORMAL"}
                    </span>
                    <small className="spire-codex-trait">{zh ? m.trait_zh : m.trait_en}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  // ============================================================
  // 2. ACTIVE RUN (Opening Cinema, HUD, Neow, Cartography Map, Combat, Spoils, Shop, Event)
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
  const hoveredPlayable = Boolean(hoveredCard && !enemyTurnBusy && !combatResolving && isCardPlayable(hoveredCard, run));
  const showTargetingArrow = Boolean(
    run.phase === "combat" &&
      hoveredPlayable &&
      hoveredCard &&
      (hoveredCard.effects.damage || hoveredCard.effects.aoe_damage || hoveredCard.specialRule === "body_slam") &&
      selectedEnemy,
  );
  const arrowStartX =
    hoveredCardIdx !== null && run.hand.length > 0
      ? 220 + ((hoveredCardIdx + 0.5) / run.hand.length) * 560
      : 500;
  const arrowEndX = run.enemies.length <= 1 ? 745 : selectedEnemyIdx === 0 ? 625 : 850;
  const arrowSegments = showTargetingArrow
    ? buildSegmentedArrowPoints(arrowStartX, 372, (arrowStartX + arrowEndX) / 2, 74, arrowEndX, 168, 16)
    : [];

  const incomingThreat = run.phase === "combat" ? estimateIncomingEnemyDamage(run) : { rawTotal: 0, unblockedHpLoss: 0 };
  const actTheme = ACT_TITLES[(Math.max(1, openingCinema?.act || run.act) - 1) % ACT_TITLES.length];

  const pileCardsToView =
    pileModal === "deck"
      ? run.deck
      : pileModal === "draw"
        ? [...run.drawPile].sort((a, b) => a.name_en.localeCompare(b.name_en))
        : pileModal === "discard"
          ? run.discardPile
          : pileModal === "exhaust"
            ? run.exhaustPile
            : [];

  return (
    <section className={`spire-arena shake-${arenaShake}`}>
      {/* CINEMATIC SPIRE OPENING / ACT CURTAIN OVERLAY */}
      {openingCinema && (
        <div
          className="spire-opening-cinema"
          role="button"
          tabIndex={0}
          aria-label={zh ? "跳过开场动画" : "Skip opening animation"}
          onClick={() => setOpeningCinema(null)}
          onKeyDown={(event) => {
            if (!["Enter", " ", "Escape"].includes(event.key)) return;
            event.preventDefault();
            setOpeningCinema(null);
          }}
        >
          <div className="spire-gate-door door-left" aria-hidden="true" />
          <div className="spire-gate-door door-right" aria-hidden="true" />
          <div className="spire-opening-astrolabe" aria-hidden="true" />
          <div className="spire-opening-content">
            <span className="spire-opening-kicker">
              {zh
                ? `${run.classProfile.title} · 进阶 ${openingCinema.ascension}`
                : `${run.classProfile.title_en} · ASCENSION ${openingCinema.ascension}`}
            </span>
            <div className="spire-opening-hero-spotlight">
              <PixelHeroSpriteCanvas
                entity={run.champion.entity}
                skin={run.champion.active_skin}
                stageIndex={run.champion.active_stage}
                className="spire-opening-hero-sprite"
              />
            </div>
            <h2>{zh ? actTheme.zh : actTheme.en}</h2>
            <p>{zh ? actTheme.sub_zh : actTheme.sub_en}</p>
            <span className="spire-opening-skip-hint">{zh ? "点击任意处跳过演出" : "Click anywhere to skip"}</span>
          </div>
        </div>
      )}

      {/* ACQUIRE CARD SPOTLIGHT & FLY-TO-DECK OVERLAY */}
      {acquiringCard && (
        <div className="spire-acquire-flight-layer" aria-hidden="true">
          <div className="spire-acquire-burst-ring" />
          <div className={`spire-acquire-flying-card kind-${acquiringCard.kind}`}>
            <span className="spire-gem-cost">{acquiringCard.cost}</span>
            {acquiringCard.enchantment && (
              <span className="spire-enchant-ribbon">
                {acquiringCard.enchantment.icon} {zh ? acquiringCard.enchantment.name : acquiringCard.enchantment.name_en}
              </span>
            )}
            <div className="spire-card-art-frame">
              <SpireCardArtSvg card={acquiringCard} />
            </div>
            <strong className="spire-card-title">{zh ? acquiringCard.name : acquiringCard.name_en}</strong>
            <p className="spire-card-desc">{zh ? acquiringCard.desc : acquiringCard.desc_en}</p>
          </div>
        </div>
      )}

      {/* STS2 Top Run HUD */}
      <div className="spire-hud">
        <div className="spire-hud-left">
          <span className={`spire-floor-pill tier-${floorTier.toLowerCase()}`}>
            {zh ? `第 ${run.act} 幕 · F${run.floor}` : `Act ${run.act} · F${run.floor}`}
            {run.ascension > 0 ? ` · A${run.ascension}` : ""}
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

          <span className="spire-gold-pill" title={zh ? "金币" : "Gold"}>
            <Coins size={14} /> <strong>{run.gold}</strong>
          </span>

          <div className="spire-potion-belt" aria-label="Potions">
            {Array.from({ length: run.maxPotions }, (_, idx) => {
              const pot = run.potions[idx];
              if (!pot) {
                return <span key={idx} className="spire-potion-slot is-empty" title={zh ? "空药水栏" : "Empty"}>·</span>;
              }
              const canDrink = run.phase === "combat" && !enemyTurnBusy && !combatResolving && !run.turnForcedEnded;
              return (
                <button
                  key={pot.uid}
                  type="button"
                  disabled={!canDrink}
                  className={`spire-potion-slot ${canDrink ? "is-ready" : ""}`}
                  title={`${zh ? pot.name : pot.name_en}：${zh ? pot.desc : pot.desc_en}`}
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
          {run.phase === "combat" && run.nextBurstFree && (
            <span className="spire-status-chip buff">✨ {zh ? "下张爆发 0费" : "Next Burst 0⚡"}</span>
          )}
          {run.phase === "combat" && run.echoNextCount > 0 && (
            <span className="spire-status-chip buff">🔔 {zh ? "下牌双发" : "Echo ×2"}</span>
          )}
        </div>

        <div className="spire-hud-right">
          <button
            type="button"
            className={`cards-btn-secondary spire-hud-btn spire-deck-hud-btn ${deckPulse ? "is-pulsing" : ""}`}
            onClick={() => {
              playSfx("sheet");
              setPileModal((v) => (v === "deck" ? null : "deck"));
            }}
          >
            <Layers size={14} /> {zh ? `牌库 ${run.deck.length}` : `Deck ${run.deck.length}`}
            {deckPulse && <span className="spire-deck-plus-one">+1</span>}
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

      {/* PILE VIEWER DRAWER (Deck / Draw Pile / Discard Pile / Exhaust Pile) */}
      {pileModal && (
        <div className="spire-deck-drawer">
          <div className="spire-deck-drawer-head">
            <strong>
              {pileModal === "deck"
                ? zh ? `完整永久牌库（${pileCardsToView.length} 张）` : `Master Deck (${pileCardsToView.length})`
                : pileModal === "draw"
                  ? zh ? `抽牌堆（${pileCardsToView.length} 张 · 按名称展示）` : `Draw Pile (${pileCardsToView.length} · Alphabetical)`
                  : pileModal === "discard"
                    ? zh ? `弃牌堆（${pileCardsToView.length} 张）` : `Discard Pile (${pileCardsToView.length})`
                    : zh ? `消耗堆（${pileCardsToView.length} 张）` : `Exhaust Pile (${pileCardsToView.length})`}
            </strong>
            <button type="button" className="cards-btn-secondary" onClick={() => setPileModal(null)}>
              <X size={14} /> {zh ? "关闭" : "Close"}
            </button>
          </div>
          {pileCardsToView.length === 0 ? (
            <span className="muted" style={{ fontSize: "0.85rem" }}>{zh ? "当前牌堆为空。" : "This pile is empty."}</span>
          ) : (
            <div className="spire-hand-row">
              {pileCardsToView.map((card) => (
                <div key={card.uid} className={`spire-hand-card kind-${card.kind} ${card.upgraded ? "is-upgraded" : ""}`}>
                  <div className="spire-hand-card-top">
                    <span className="spire-card-cost">{card.unplayable ? "—" : `${card.cost}⚡`}</span>
                    <span className="spire-card-owner">
                      {card.enchantment
                        ? `${card.enchantment.icon} ${zh ? card.enchantment.name : card.enchantment.name_en}`
                        : card.ownerName || (zh ? "战术牌" : "Card")}
                    </span>
                  </div>
                  <div className="spire-card-art-frame">
                    <SpireCardArtSvg card={card} />
                  </div>
                  <strong className="spire-card-title">{zh ? card.name : card.name_en}</strong>
                  <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PHASE A: NEOW */}
      {run.phase === "neow" && (
        <div className="spire-neow-stage">
          <div className="spire-neow-glow" aria-hidden="true" />
          <div className="spire-neow-avatar" aria-hidden="true">🐋</div>
          <span className="banner-kicker">{zh ? "涅奥 · 星穹复生之母" : "NEOW · MOTHER OF RESURRECTION"}</span>
          <h3>{zh ? "「……再次……问好……选择你的登塔赐福吧。」" : "“...Greetings... again... Choose your opening blessing.”"}</h3>
          <div className="spire-neow-list">
            {run.neowOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`spire-neow-choice tone-${opt.tone || "normal"}`}
                onClick={() => {
                  const next = chooseNeowBlessing(run, opt.id);
                  if (opt.id === "neow_pact") {
                    const addedCard = next.deck[next.deck.length - 1];
                    if (addedCard) {
                      triggerAcquireCardCeremony(addedCard, () => setRun(next));
                      return;
                    }
                  }
                  playSfx("levelUp");
                  setRun(next);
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

      {/* PHASE B: REDESIGNED ASTRAL PARCHMENT NON-CROSSING SPIRE ROUTE MAP */}
      {run.phase === "map" && (() => {
        const selectable = getSelectableMapNodeIds(run);
        const reachableFromSelectable = getDownstreamReachableIds(run.mapNodes, selectable);
        const hoveredDownstream = hoveredMapNodeId
          ? getDownstreamReachableIds(run.mapNodes, [hoveredMapNodeId])
          : new Set<string>();
        const actBossPreview = getActBossPreviewEnemy(run.act, run.loop);
        const hoveredNode = hoveredMapNodeId ? run.mapNodes.find((n) => n.id === hoveredMapNodeId) : null;

        return (
          <div className="spire-map-shell">
            <div className="spire-map-header">
              <div>
                <span className="banner-kicker">
                  <MapIcon size={14} /> {zh ? actTheme.zh : actTheme.en}
                </span>
                <h3>
                  {zh
                    ? "选择路线 · 悬停预览后续分支"
                    : "Choose your route · Hover to preview"}
                </h3>
              </div>
              <div className="spire-map-legend">
                {(["combat", "elite", "event", "shop", "campfire", "treasure", "boss"] as MapNodeType[]).map((t) => (
                  <span key={t} className={`spire-legend-item type-${t}`}>
                    <span className="spire-legend-medallion">
                      <SpireMapMedallionSvg type={t} />
                    </span>
                    {zh ? MAP_NODE_META[t].zh : MAP_NODE_META[t].en}
                  </span>
                ))}
              </div>
            </div>

            <div className="spire-map-scroll-frame" ref={mapScrollRef}>
              {/* Summit Boss Preview Crest */}
              <div className="spire-map-boss-summit" aria-hidden="true">
                <div className="spire-map-boss-arch">
                  <SpireMonsterSvg enemy={actBossPreview} />
                </div>
                <div className="spire-map-boss-caption">
                  <span>12F · {zh ? "幕底镇守首领" : "ACT SUMMIT BOSS"}</span>
                  <strong>{zh ? actBossPreview.name : actBossPreview.name_en}</strong>
                </div>
              </div>

              <div className="spire-map-stage-aspect">
              {/* Left Elevation Floor Ruler */}
              <div className="spire-map-floor-ruler" aria-hidden="true">
                {Array.from({ length: ACT_MAP_TOTAL_ROWS }, (_, idx) => {
                  const r = ACT_MAP_TOTAL_ROWS - idx;
                  const activeRow = run.currentMapRow === r;
                  return (
                    <span
                      key={r}
                      className={`spire-ruler-mark ${activeRow ? "is-current" : ""} ${r === 6 || r === 11 || r === 12 ? "is-landmark" : ""}`}
                    >
                      {r}F{r === 12 ? " 👑" : r === 11 ? " 🔥" : r === 6 ? " 🎁" : ""}
                    </span>
                  );
                })}
              </div>

              {/* True-Aspect 920x720 Cartography Canvas */}
                <svg viewBox="0 0 920 720" preserveAspectRatio="none" className="spire-map-svg" aria-hidden="true">
                  <defs>
                    <radialGradient id="spireMapSummitGlow" cx="50%" cy="10%" r="55%">
                      <stop offset="0%" stopColor="rgba(245, 196, 81, 0.24)" />
                      <stop offset="55%" stopColor="rgba(139, 92, 246, 0.08)" />
                      <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
                    </radialGradient>
                    <filter id="spireTrailGlow" x="-20%" y="-20%" width="140%" height="140%">
                      <feGaussianBlur stdDeviation="3.2" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>

                  {/* Topographic Astral Contour Rings & Compass Rose */}
                  <rect x="0" y="0" width="920" height="720" fill="url(#spireMapSummitGlow)" />
                  <circle cx="460" cy="64" r="120" fill="none" stroke="rgba(245, 196, 81, 0.09)" strokeWidth="1" strokeDasharray="4 6" />
                  <circle cx="460" cy="64" r="245" fill="none" stroke="rgba(255, 255, 255, 0.045)" strokeWidth="1" />
                  <circle cx="460" cy="64" r="385" fill="none" stroke="rgba(255, 255, 255, 0.035)" strokeWidth="1" strokeDasharray="8 8" />
                  <circle cx="460" cy="64" r="535" fill="none" stroke="rgba(255, 255, 255, 0.03)" strokeWidth="1" />

                  {/* Horizontal Landmark Elevation Guides */}
                  <line x1="68" y1="64" x2="852" y2="64" stroke="rgba(245, 196, 81, 0.16)" strokeWidth="1" strokeDasharray="3 6" />
                  <line x1="68" y1="156" x2="852" y2="156" stroke="rgba(249, 115, 22, 0.13)" strokeWidth="1" strokeDasharray="3 6" />
                  <line x1="68" y1="411" x2="852" y2="411" stroke="rgba(56, 189, 248, 0.14)" strokeWidth="1" strokeDasharray="3 6" />

                  {/* Winding Non-Crossing Cubic Bezier Trails */}
                  {run.mapNodes.map((node) =>
                    node.nextIds.map((nid) => {
                      const target = run.mapNodes.find((n) => n.id === nid);
                      if (!target) return null;
                      const midY = (node.y + target.y) * 0.5;
                      const d = `M ${node.x} ${node.y} C ${node.x} ${midY}, ${target.x} ${midY}, ${target.x} ${target.y}`;

                      const isVisitedTrail = Boolean(node.visited && target.visited);
                      const isImmediateNext =
                        (run.currentNodeId === node.id && selectable.has(nid)) ||
                        (!run.currentNodeId && selectable.has(node.id) && reachableFromSelectable.has(nid) && false);
                      const isHoveredRoute = hoveredDownstream.has(node.id) && hoveredDownstream.has(nid);
                      const isReachableFuture = reachableFromSelectable.has(node.id) && reachableFromSelectable.has(nid);

                      if (isVisitedTrail) {
                        return (
                          <path
                            key={`${node.id}-${nid}`}
                            d={d}
                            fill="none"
                            stroke="#f5c451"
                            strokeWidth="4"
                            strokeLinecap="round"
                            filter="url(#spireTrailGlow)"
                          />
                        );
                      }
                      if (isImmediateNext) {
                        return (
                          <g key={`${node.id}-${nid}`}>
                            <path d={d} fill="none" stroke="rgba(253, 224, 71, 0.28)" strokeWidth="7" strokeLinecap="round" />
                            <path
                              d={d}
                              fill="none"
                              stroke="#fde047"
                              strokeWidth="3.6"
                              strokeDasharray="9 8"
                              strokeLinecap="round"
                              className="spire-trail-marching"
                            />
                          </g>
                        );
                      }
                      if (isHoveredRoute) {
                        return (
                          <path
                            key={`${node.id}-${nid}`}
                            d={d}
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="3.2"
                            strokeDasharray="7 6"
                            strokeLinecap="round"
                            filter="url(#spireTrailGlow)"
                          />
                        );
                      }
                      return (
                        <path
                          key={`${node.id}-${nid}`}
                          d={d}
                          fill="none"
                          stroke={isReachableFuture ? "rgba(226, 232, 240, 0.34)" : "rgba(148, 163, 184, 0.11)"}
                          strokeWidth={isReachableFuture ? "2.2" : "1.5"}
                          strokeDasharray="5 7"
                          strokeLinecap="round"
                        />
                      );
                    }),
                  )}
                </svg>

                {/* Sculpted Interactive Medallion Nodes */}
                {run.mapNodes.map((node) => {
                  const canClick = selectable.has(node.id);
                  const isCurrent = node.id === run.currentNodeId;
                  const isReachable = reachableFromSelectable.has(node.id);
                  const isPreviewHighlighted = hoveredDownstream.has(node.id);
                  const isBypassed = !node.visited && !isCurrent && !canClick && !isReachable;
                  const meta = MAP_NODE_META[node.type];

                  return (
                    <button
                      key={node.id}
                      type="button"
                      disabled={!canClick}
                      onMouseEnter={() => setHoveredMapNodeId(node.id)}
                      onMouseLeave={() => setHoveredMapNodeId((cur) => (cur === node.id ? null : cur))}
                      onFocus={() => setHoveredMapNodeId(node.id)}
                      onBlur={() => setHoveredMapNodeId((cur) => (cur === node.id ? null : cur))}
                      onClick={() => handleEnterMapNode(node.id)}
                      style={{
                        left: `${((node.x / 920) * 100).toFixed(2)}%`,
                        top: `${((node.y / 720) * 100).toFixed(2)}%`,
                      }}
                      className={[
                        "spire-carto-node",
                        `type-${node.type}`,
                        canClick ? "is-selectable" : "",
                        node.visited ? "is-visited" : "",
                        isCurrent ? "is-current" : "",
                        isPreviewHighlighted ? "is-route-preview" : "",
                        isBypassed ? "is-bypassed" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      aria-label={`${node.row}F ${zh ? meta.zh : meta.en}`}
                    >
                      {canClick && <span className="spire-node-summon-ring" aria-hidden="true" />}
                      {isCurrent && (
                        <span className="spire-node-hero-pin" aria-hidden="true">
                          {zh ? "当前" : "YOU"}
                        </span>
                      )}
                      <span className="spire-carto-medallion">
                        <SpireMapMedallionSvg type={node.type} />
                      </span>
                      <span className="spire-carto-tag">{zh ? meta.zh : meta.en}</span>
                    </button>
                  );
                })}
              </div>

              {/* Dynamic Bottom Route Inspector Strip */}
              <div className="spire-map-inspector">
                {hoveredNode ? (
                  <>
                    <strong>
                      {hoveredNode.row}F · {zh ? MAP_NODE_META[hoveredNode.type].zh : MAP_NODE_META[hoveredNode.type].en}
                    </strong>
                    <span>
                      {zh ? MAP_NODE_META[hoveredNode.type].desc_zh : MAP_NODE_META[hoveredNode.type].desc_en}
                    </span>
                  </>
                ) : (
                  <span className="muted">
                    {zh
                      ? `当前进度：第 ${run.currentMapRow} / ${ACT_MAP_TOTAL_ROWS} 阶 · 点击金环闪烁节点踏入下一房间`
                      : `Progress: Step ${run.currentMapRow} / ${ACT_MAP_TOTAL_ROWS} · Click a pulsing gold medallion to advance`}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* PHASE C: 1-UR CHAMPION + SUMMON CONSTRUCT COMBAT STAGE */}
      {run.phase === "combat" && (
        <>
          <div className={`spire-stage-shell ${playerHitFlash ? "is-player-hit" : ""} ${battleIntro ? "is-battle-intro" : ""}`}>
            <div className="spire-stage-backdrop" aria-hidden="true" />
            <canvas ref={vfxCanvasRef} className="spire-vfx-canvas" aria-hidden="true" />

            {castingCard && (
              <div
                className={`spire-cast-flash kind-${castingCard.card.kind} ${castingCard.exhaust ? "is-exhausting" : ""}`}
                aria-hidden="true"
              >
                <span className="spire-gem-cost">{effectiveCardCost(castingCard.card, run)}</span>
                <div className="spire-card-art-frame">
                  <SpireCardArtSvg card={castingCard.card} />
                </div>
                <strong>{zh ? castingCard.card.name : castingCard.card.name_en}</strong>
              </div>
            )}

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

            {turnBanner && (
              <div className={`spire-turn-banner tone-${turnBanner.tone}`} aria-live="polite">
                {turnBanner.text}
              </div>
            )}

            <div className="spire-battlefield">
              {/* Left: UR Champion + Incoming Damage Forecast + Active Summon Construct */}
              <div className={`spire-solo-hero-stage ${run.block > 0 ? "has-shield" : ""}`}>
                <div className={`spire-solo-actor ${heroLunging ? "is-lunging" : ""} ${battleIntro ? "is-entering" : ""}`}>
                  {incomingThreat.rawTotal > 0 && (
                    <span className={`spire-threat-forecast ${incomingThreat.unblockedHpLoss > 0 ? "is-danger" : "is-safe"}`}>
                      {incomingThreat.unblockedHpLoss > 0
                        ? zh ? `⚠️ 预计伤血 -${incomingThreat.unblockedHpLoss}` : `⚠️ Incoming -${incomingThreat.unblockedHpLoss} HP`
                        : zh ? `🛡️ 已完全抵御 (${incomingThreat.rawTotal})` : `🛡️ Fully Blocked (${incomingThreat.rawTotal})`}
                    </span>
                  )}
                  <div
                    className="spire-actor-spotlight"
                    style={{
                      background: `radial-gradient(ellipse 64% 76% at 50% 58%, ${run.classProfile.accent}36, transparent 74%)`,
                    }}
                    aria-hidden="true"
                  />
                  <div className="spire-actor-sprite-wrap">
                    <PixelHeroSpriteCanvas
                      entity={run.champion.entity}
                      skin={run.champion.active_skin}
                      stageIndex={run.champion.active_stage}
                      className="spire-solo-combat-sprite"
                    />
                    <div
                      className="spire-solo-rune-ring"
                      style={{
                        borderColor: run.classProfile.accent,
                        boxShadow: `0 0 24px ${run.classProfile.accent}55`,
                      }}
                      aria-hidden="true"
                    />
                  </div>
                  <div className="spire-solo-hp-wrap">
                    <div className="spire-solo-hp-track">
                      <div
                        className="spire-solo-hp-fill"
                        style={{ width: `${Math.min(100, Math.round((run.hp / Math.max(1, run.maxHp)) * 100))}%` }}
                      />
                      {incomingThreat.unblockedHpLoss > 0 && (
                        <div
                          className="spire-hp-forecast-loss"
                          style={{
                            width: `${Math.min(
                              Math.round((run.hp / Math.max(1, run.maxHp)) * 100),
                              Math.round((incomingThreat.unblockedHpLoss / Math.max(1, run.maxHp)) * 100),
                            )}%`,
                            left: `${Math.max(
                              0,
                              Math.round(((run.hp - incomingThreat.unblockedHpLoss) / Math.max(1, run.maxHp)) * 100),
                            )}%`,
                          }}
                        />
                      )}
                    </div>
                    <span className="spire-solo-hp-label">
                      {run.block > 0 ? `🛡️${run.block} · ` : ""}{run.hp} / {run.maxHp}
                    </span>
                  </div>
                  <div className="spire-actor-plate">
                    <span className="spire-actor-rarity rarity-ur">UR</span>
                    <strong>{zh ? run.champion.entity.name : run.champion.entity.name_en}</strong>
                    <span className="spire-actor-stars">Lv.{run.championLevel}</span>
                  </div>
                </div>

                {run.summonHp > 0 && (
                  <div className={`spire-summon-unit ${summonLunging ? "is-lunging" : ""}`}>
                    <div className="spire-summon-orb" aria-hidden="true">⚙️</div>
                    <div className="spire-summon-hp-bar">
                      <div
                        className="spire-summon-hp-fill"
                        style={{ width: `${Math.min(100, Math.round((run.summonHp / Math.max(1, run.summonMaxHp)) * 100))}%` }}
                      />
                    </div>
                    <span className="spire-summon-label">
                      {zh ? run.classProfile.summonName || "构装体" : run.classProfile.summonName_en || "Construct"} · {run.summonHp}
                    </span>
                  </div>
                )}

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

              {/* Right: Animated Pixel-Art Monsters with STS2 Powers, Banter Bubbles & HP Bar Forecast */}
              <div className="spire-enemies-side">
                {run.enemies.map((enemy) => {
                  const dead = enemy.hp <= 0;
                  const targeted = selectedEnemy?.id === enemy.id && !dead;
                  const isHit = hitEnemyIds.includes(enemy.id);
                  const isDying = dyingEnemyIds.includes(enemy.id);
                  const isLunging = enemyLungeId === enemy.id;

                  // Calculate hovered card damage forecast on this enemy!
                  let forecastHpLoss = 0;
                  if (!dead && hoveredPlayable && hoveredCard) {
                    const hits =
                      hoveredCard.specialRule === "attack_combo"
                        ? Math.min(4, 1 + run.attacksPlayedThisTurn)
                        : hoveredCard.effects.hits || 1;
                    let rawAttack = 0;
                    if (
                      (hoveredCard.effects.damage || hoveredCard.specialRule === "body_slam") &&
                      targeted &&
                      hoveredCard.specialRule !== "boomerang"
                    ) {
                      rawAttack += previewCardDamage(hoveredCard.effects.damage || 1, run, enemy, hoveredCard).value * hits;
                    }
                    if (hoveredCard.effects.aoe_damage) {
                      rawAttack += previewCardDamage(hoveredCard.effects.aoe_damage, run, enemy, hoveredCard).value * hits;
                    }
                    if (rawAttack > 0) {
                      const pierce = Boolean(hoveredCard.effects.pierce);
                      forecastHpLoss = pierce ? rawAttack : Math.max(0, rawAttack - enemy.block);
                    }
                  }
                  const isLethalForecast = !dead && forecastHpLoss > 0 && enemy.hp - forecastHpLoss <= Math.max(0, enemy.doom);
                  const hpPct = Math.min(100, Math.round((enemy.hp / Math.max(1, enemy.maxHp)) * 100));
                  const doomPct = Math.min(100, Math.round((enemy.doom / Math.max(1, enemy.maxHp)) * 100));
                  const forecastPct = Math.min(hpPct, Math.round((forecastHpLoss / Math.max(1, enemy.maxHp)) * 100));

                  return (
                    <button
                      key={enemy.id}
                      type="button"
                      disabled={dead || enemyTurnBusy || combatResolving}
                      className={[
                        "spire-enemy-unit",
                        `tier-${enemy.tier}`,
                        targeted ? "is-targeted" : "",
                        dead ? "is-dead" : "",
                        isDying ? "is-dissolving" : "",
                        isHit ? "is-hit" : "",
                        isLunging ? "is-lunging" : "",
                        battleIntro ? "is-entering" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => {
                        playSfx("tick");
                        setRun((prev) => (prev ? { ...prev, selectedEnemyId: enemy.id } : prev));
                      }}
                    >
                      {!dead && enemy.activeBanter && (
                        <span className="spire-monster-banter">
                          “{zh ? enemy.activeBanter.zh : enemy.activeBanter.en}”
                        </span>
                      )}

                      {!dead && (
                        <span className={`spire-intent-pill intent-${enemy.intent.type}`}>
                          {enemy.intent.type === "attack" || enemy.intent.type === "multi"
                            ? "⚔️ "
                            : enemy.intent.type === "block"
                              ? "🛡️ "
                              : enemy.intent.type === "buff"
                                ? "🔥 "
                                : "☠️ "}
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
                        {isLethalForecast && (
                          <span className="spire-lethal-tag">{zh ? "💀 可斩杀" : "💀 LETHAL"}</span>
                        )}
                        <SpireMonsterSvg enemy={enemy} isHit={isHit} />
                        <div className={`spire-enemy-rune-base ${targeted ? "is-targeted" : ""}`} aria-hidden="true" />
                      </div>

                      <strong className="spire-enemy-name">{zh ? enemy.name : enemy.name_en}</strong>

                      {/* STS2 Health Bar with Doom Threshold & Hover Damage Forecast */}
                      <div className="spire-enemy-hp-track">
                        <div className="spire-enemy-hp-fill" style={{ width: `${hpPct}%` }} />
                        {doomPct > 0 && !dead && (
                          <div className="spire-enemy-doom-bar" style={{ width: `${Math.min(hpPct, doomPct)}%` }} />
                        )}
                        {forecastPct > 0 && !dead && (
                          <div
                            className="spire-hp-forecast-loss"
                            style={{ width: `${forecastPct}%`, left: `${Math.max(0, hpPct - forecastPct)}%` }}
                          />
                        )}
                      </div>

                      <span className="spire-enemy-hp-text">
                        {dead
                          ? zh ? "已击溃" : "Slain"
                          : `${enemy.hp} / ${enemy.maxHp}${forecastHpLoss > 0 ? ` (-${forecastHpLoss})` : ""}`}
                      </span>

                      <div className="spire-enemy-badges">
                        {enemy.block > 0 && <span className="spire-status-chip block">🛡️ {enemy.block}</span>}
                        {enemy.strength > 0 && <span className="spire-status-chip str">💪 +{enemy.strength}</span>}
                        {enemy.powers.artifact > 0 && (
                          <span className="spire-status-chip power" title={zh ? "先古护盾：免疫下次易伤/虚弱" : "Negates Weak/Vulnerable"}>
                            🔰 {zh ? `免控 ${enemy.powers.artifact}` : `Art ${enemy.powers.artifact}`}
                          </span>
                        )}
                        {enemy.powers.platedArmor > 0 && (
                          <span className="spire-status-chip power" title={zh ? "覆甲：回合末获盾，受击减 1" : "Gains Block each turn; -1 on unblocked hit"}>
                            🔩 {zh ? `覆甲 ${enemy.powers.platedArmor}` : `Plate ${enemy.powers.platedArmor}`}
                          </span>
                        )}
                        {enemy.powers.metallicize > 0 && (
                          <span className="spire-status-chip power" title={zh ? "金属化：每回合结束自动获得格挡" : "Gains Block every turn"}>
                            ⚙️ {zh ? `金属 ${enemy.powers.metallicize}` : `Metal ${enemy.powers.metallicize}`}
                          </span>
                        )}
                        {enemy.powers.thorns > 0 && (
                          <span className="spire-status-chip thorns" title={zh ? "荆棘：每次受攻击反弹伤害" : "Reflects damage on every Attack hit"}>
                            🌵 {zh ? `荆棘 ${enemy.powers.thorns}` : `Thorns ${enemy.powers.thorns}`}
                          </span>
                        )}
                        {enemy.powers.ritual > 0 && (
                          <span className="spire-status-chip str" title={zh ? "邪火仪式：每回合结束永久增加力量" : "Gains Strength every turn"}>
                            🔥 {zh ? `仪式 +${enemy.powers.ritual}` : `Ritual +${enemy.powers.ritual}`}
                          </span>
                        )}
                        {enemy.powers.enrage > 0 && (
                          <span className="spire-status-chip thorns" title={zh ? "激怒：你每打出一张技能/防御牌，怪物获得力量！" : "Gains Strength whenever you play a Skill card!"}>
                            😡 {zh ? `激怒 +${enemy.powers.enrage}` : `Enrage +${enemy.powers.enrage}`}
                          </span>
                        )}
                        {enemy.powers.timeWarpLimit && (
                          <span className="spire-status-chip power" title={zh ? "时间扭曲：每满 12 张牌强制结束回合并强化首领！" : "Every 12th card ends your turn and strengthens the boss!"}>
                            ⌛ {enemy.powers.timeWarpCount || 0}/{enemy.powers.timeWarpLimit}
                          </span>
                        )}
                        {enemy.doom > 0 && (
                          <span className="spire-status-chip doom">☢️ {zh ? `灾厄 ${enemy.doom}` : `Doom ${enemy.doom}`}</span>
                        )}
                        {enemy.burn > 0 && <span className="spire-status-chip burn">🔥 {enemy.burn}</span>}
                        {enemy.vulnerable > 0 && (
                          <span className="spire-status-chip debuff">{zh ? `易伤 ${enemy.vulnerable}` : `Vuln ${enemy.vulnerable}`}</span>
                        )}
                        {enemy.weak > 0 && (
                          <span className="spire-status-chip debuff">{zh ? `虚弱 ${enemy.weak}` : `Weak ${enemy.weak}`}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Bottom Command Bar + Visual Draw Pile (Left) + Arched Card Fan (Center) + Discard/Exhaust Piles (Right) */}
          <div className="spire-hand-dock">
            <div className="spire-turn-bar">
              <div className="spire-crystal-orb" aria-label="Energy">
                <div className="spire-crystal-ring" aria-hidden="true" />
                <strong>{run.energy}/{run.maxEnergy}</strong>
              </div>
              <div className="spire-log-line">
                {translateFor(locale, run.combatLog[0]) || (zh ? "悬停手牌查看血条斩杀预测，点击出招！" : "Hover to preview HP damage, click to strike!")}
              </div>
              <button
                type="button"
                className="cards-btn-primary spire-end-btn"
                disabled={enemyTurnBusy || combatResolving}
                onClick={() => void handleEndTurn()}
              >
                {enemyTurnBusy
                  ? zh ? "敌方行动中..." : "Enemy Turn..."
                  : zh ? `结束回合 (T${run.turn})` : `End Turn (T${run.turn})`}
              </button>
            </div>

            <div className="spire-tabletop-row">
              {/* STS2 Bottom-Left Visual Draw Pile */}
              <button
                type="button"
                className="spire-pile-widget is-draw-pile"
                onClick={() => {
                  playSfx("sheet");
                  setPileModal((m) => (m === "draw" ? null : "draw"));
                }}
                title={zh ? "点击查看抽牌堆（乱序）" : "Inspect Draw Pile (shuffled)"}
              >
                <div className="spire-pile-cards-stack">
                  <span className="pile-layer l1" />
                  <span className="pile-layer l2" />
                  <span className="pile-layer l3">✦</span>
                  <strong className="spire-pile-badge">{run.drawPile.length}</strong>
                </div>
                <span className="spire-pile-caption">{zh ? "抽牌堆" : "Draw"}</span>
              </button>

              {/* Center Staggered-Dealing Arched Card Fan */}
              <div className={`spire-card-fan ${discardingHand ? "is-discarding-all" : ""}`} key={`fan_${run.floor}`}>
                {run.hand.map((card, idx) => {
                  const cost = effectiveCardCost(card, run);
                  const playable = !enemyTurnBusy && !combatResolving && isCardPlayable(card, run);
                  const center = (run.hand.length - 1) / 2;
                  const offset = idx - center;
                  const rotDeg = offset * Math.min(5.2, 22 / Math.max(3, run.hand.length));
                  const dropPx = Math.abs(offset) * Math.abs(offset) * 5.0;

                  const newlyDealtOrder = run.newlyDealtUids.indexOf(card.uid);
                  const isNewlyDealt = newlyDealtOrder >= 0;

                  const dmgPreview =
                    card.effects.damage || card.specialRule === "body_slam"
                      ? previewCardDamage(card.effects.damage || 1, run, selectedEnemy, card)
                      : null;
                  const aoePreview = card.effects.aoe_damage
                    ? previewCardDamage(card.effects.aoe_damage, run, selectedEnemy, card)
                    : null;

                  const comboHits =
                    card.specialRule === "attack_combo"
                      ? Math.min(4, 1 + run.attacksPlayedThisTurn)
                      : card.effects.hits || 1;
                  const totalPotential =
                    (dmgPreview ? dmgPreview.value * comboHits : 0) +
                    (aoePreview ? aoePreview.value * comboHits : 0);
                  const isGoldGlow =
                    playable &&
                    (run.echoNextCount > 0 ||
                      (cost === 0 && card.kind !== "status") ||
                      card.kind === "burst" ||
                      (selectedEnemy && totalPotential > 0 && totalPotential >= selectedEnemy.hp + selectedEnemy.block));

                  return (
                    <button
                      key={`${card.uid}_${isNewlyDealt ? dealWaveKey : 0}`}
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
                          "--deal-delay": `${Math.max(0, newlyDealtOrder) * 72}ms`,
                        } as React.CSSProperties
                      }
                      className={[
                        "spire-fan-card",
                        `kind-${card.kind}`,
                        isNewlyDealt ? "is-dealing" : "",
                        playable ? "is-playable" : "is-unplayable",
                        isGoldGlow ? "glow-gold" : playable ? "glow-cyan" : "",
                        card.upgraded ? "is-upgraded" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <span className={`spire-gem-cost ${cost < card.cost ? "is-discounted" : ""} ${card.unplayable ? "is-locked" : ""}`}>
                        {card.unplayable ? "✕" : cost}
                      </span>
                      <div className="spire-fan-ribbon">
                        <span className="spire-card-owner">
                          {card.enchantment
                            ? `${card.enchantment.icon} ${zh ? card.enchantment.name : card.enchantment.name_en}`
                            : card.kind === "status"
                              ? zh ? "负面状态" : "Status"
                              : card.ethereal
                                ? zh ? "虚无 · 消耗" : "Ethereal"
                                : card.exhaust
                                  ? zh ? "消耗" : "Exhaust"
                                  : zh ? run.classProfile.title : run.classProfile.title_en}
                        </span>
                      </div>
                      <div className="spire-card-art-frame">
                        <SpireCardArtSvg card={card} />
                      </div>
                      <strong className="spire-card-title">{zh ? card.name : card.name_en}</strong>
                      <div className="spire-card-live-stats">
                        {dmgPreview && (
                          <span className={`spire-live-val tone-${dmgPreview.tone}`}>
                            ⚔️ {dmgPreview.value}{comboHits > 1 ? `×${comboHits}` : ""}
                            {card.effects.pierce ? (zh ? "穿" : "P") : ""}
                          </span>
                        )}
                        {aoePreview && (
                          <span className={`spire-live-val tone-${aoePreview.tone}`}>
                            💥 {zh ? "全" : "AoE"}{aoePreview.value}
                          </span>
                        )}
                        {card.effects.summon && <span className="spire-live-val tone-buff">⚙️ 招+{card.effects.summon}</span>}
                        {card.effects.doom && <span className="spire-live-val tone-buff">☢️ {card.effects.doom}</span>}
                        {card.effects.block && <span className="spire-live-val">🛡️ {card.effects.block}</span>}
                        {card.effects.heal && <span className="spire-live-val tone-buff">💚 +{card.effects.heal}</span>}
                        {card.effects.draw && <span className="spire-live-val">🃏 +{card.effects.draw}</span>}
                        {card.effects.energy && <span className="spire-live-val tone-buff">⚡ +{card.effects.energy}</span>}
                        {card.effects.burn && <span className="spire-live-val">🔥 {card.effects.burn}</span>}
                      </div>
                      <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
                    </button>
                  );
                })}
              </div>

              {/* STS2 Bottom-Right Visual Discard & Exhaust Piles */}
              <div className="spire-right-piles">
                <button
                  type="button"
                  className="spire-pile-widget is-discard-pile"
                  onClick={() => {
                    playSfx("sheet");
                    setPileModal((m) => (m === "discard" ? null : "discard"));
                  }}
                  title={zh ? "点击查看弃牌堆" : "Inspect Discard Pile"}
                >
                  <div className="spire-pile-cards-stack">
                    <span className="pile-layer l1" />
                    <span className="pile-layer l2" />
                    <span className="pile-layer l3">↺</span>
                    <strong className="spire-pile-badge">{run.discardPile.length}</strong>
                  </div>
                  <span className="spire-pile-caption">{zh ? "弃牌堆" : "Discard"}</span>
                </button>

                {run.exhaustPile.length > 0 && (
                  <button
                    type="button"
                    className="spire-exhaust-pill"
                    onClick={() => {
                      playSfx("sheet");
                      setPileModal((m) => (m === "exhaust" ? null : "exhaust"));
                    }}
                    title={zh ? "查看本战已消耗卡牌" : "Inspect Exhausted Cards"}
                  >
                    🟣 {zh ? `消耗 ${run.exhaustPile.length}` : `Exh ${run.exhaustPile.length}`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* PHASE D: CINEMATIC VICTORY SPOILS & 3D CARD DRAFT ALTAR */}
      {run.phase === "reward" && run.spoils && (
        <div className="spire-intermission spire-victory-altar">
          <div className="spire-victory-crest">
            <span className="banner-kicker">
              <Sparkles size={14} /> {zh ? `第 ${run.floor} 层凯旋` : `FLOOR ${run.floor} CLEARED`}
            </span>
            <h3>🏆 {zh ? "战利品圣坛 · 构筑你的尖塔牌组" : "Spoils of Victory · Draft Your Arsenal"}</h3>
          </div>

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
                  ? zh ? "已收入药水栏" : "Potion Taken"
                  : run.potions.length >= run.maxPotions
                    ? zh ? "药水栏已满" : "Belt Full"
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
                  ? zh ? "已装备遗物" : "Equipped"
                  : zh ? `夺得遗物：${run.spoils.relic.name}` : `Relic: ${run.spoils.relic.name_en}`}
              </button>
            )}
          </div>

          {!run.spoils.cardPicked ? (
            <>
              <div className="spire-draft-toolbar">
                <p className="muted" style={{ margin: 0 }}>
                  {zh ? "挑选 1 张战术卡牌飞入牌库，或跳过以精简抽牌循环：" : "Pick 1 tactic card to absorb into your deck, or Skip (+12 Gold):"}
                </p>
                <button
                  type="button"
                  className={`filter-chip ${rewardPreviewUpgrade ? "active" : ""}`}
                  onClick={() => {
                    playSfx("tick");
                    setRewardPreviewUpgrade((v) => !v);
                  }}
                >
                  <Eye size={13} style={{ marginRight: 5, verticalAlign: "-2px" }} />
                  {zh ? "预览强化 (+)" : "View Upgrade (+)"}
                </button>
              </div>

              <div className="spire-draft-showcase">
                {run.spoils.cardChoices.map((rawCard, idx) => {
                  const displayCard = rewardPreviewUpgrade ? previewUpgradedCard(rawCard) : rawCard;
                  return (
                    <button
                      key={rawCard.uid}
                      type="button"
                      style={{ "--reveal-delay": `${idx * 115}ms` } as React.CSSProperties}
                      className={[
                        "spire-draft-collectible",
                        `kind-${displayCard.kind}`,
                        displayCard.enchantment ? "is-enchanted" : "",
                        displayCard.upgraded ? "is-upgraded" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => {
                        triggerAcquireCardCeremony(rawCard, () => {
                          setRun((prev) => (prev ? claimSpoilItem(prev, "card", rawCard.uid) : prev));
                        });
                      }}
                    >
                      <div className="spire-draft-holo-sheen" aria-hidden="true" />
                      <span className="spire-gem-cost">{displayCard.cost}</span>
                      {displayCard.enchantment && (
                        <span className="spire-enchant-ribbon" title={zh ? displayCard.enchantment.desc : displayCard.enchantment.desc_en}>
                          {displayCard.enchantment.icon} {zh ? displayCard.enchantment.name : displayCard.enchantment.name_en}
                        </span>
                      )}
                      <div className="spire-draft-art-stage">
                        <SpireCardArtSvg card={displayCard} />
                      </div>
                      <strong className="spire-draft-title">{zh ? displayCard.name : displayCard.name_en}</strong>
                      <div className="spire-card-live-stats" style={{ justifyContent: "center" }}>
                        {displayCard.effects.damage && <span className="spire-live-val">⚔️ {displayCard.effects.damage}</span>}
                        {displayCard.effects.aoe_damage && <span className="spire-live-val">💥 {displayCard.effects.aoe_damage}</span>}
                        {displayCard.effects.block && <span className="spire-live-val">🛡️ {displayCard.effects.block}</span>}
                        {displayCard.effects.doom && <span className="spire-live-val tone-buff">☢️ {displayCard.effects.doom}</span>}
                        {displayCard.effects.summon && <span className="spire-live-val tone-buff">⚙️ +{displayCard.effects.summon}</span>}
                        {displayCard.effects.draw && <span className="spire-live-val">🃏 +{displayCard.effects.draw}</span>}
                      </div>
                      <p className="spire-draft-desc">{zh ? displayCard.desc : displayCard.desc_en}</p>
                      {displayCard.enchantment && (
                        <small className="spire-enchant-note">
                          {zh ? displayCard.enchantment.desc : displayCard.enchantment.desc_en}
                        </small>
                      )}
                      <span className="spire-draft-cta">{zh ? "✦ 纳入牌库" : "✦ Claim Card"}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                className="cards-btn-secondary"
                onClick={() => {
                  playSfx("tick");
                  setRun(claimSpoilItem(run, "skip_card"));
                }}
              >
                {zh ? "跳过选牌（保持精简 +12 金币）" : "Skip Card (+12 Gold)"}
              </button>
            </>
          ) : (
            <div className="spire-acquired-banner">
              ✨ {zh ? "卡牌已化作流光汇入右上角牌库！" : "Card absorbed into your Run Deck!"}
            </div>
          )}

          <button
            type="button"
            className="cards-btn-primary spire-portal-btn"
            onClick={() => {
              let cur = run;
              if (cur.spoils && !cur.spoils.goldClaimed) cur = claimSpoilItem(cur, "gold");
              if (cur.spoils?.relic && !cur.spoils.relicClaimed) cur = claimSpoilItem(cur, "relic");
              handleAdvanceFromIntermission(cur);
            }}
          >
            {run.currentMapRow >= ACT_MAP_TOTAL_ROWS
              ? zh ? `开启第 ${run.act + 1} 幕大门 →` : `Unseal Act ${run.act + 1} →`
              : zh ? "继续攀登 · 返回星盘路线图 →" : "Proceed to Spire Scroll →"}
          </button>
        </div>
      )}

      {/* PHASE E: MERCHANT SHOP */}
      {run.phase === "shop" && run.shop && (
        <div className="spire-intermission spire-shop-stage">
          <h3>💰 {zh ? "神秘星穹商人 · 战备补给" : "Astral Merchant · Spend Your Gold"}</h3>
          <p className="muted" style={{ margin: 0 }}>
            {zh
              ? `当前持有 ${run.gold} 金币 · 首张商品必定附带《杀戮尖塔 2》专属附魔印记！`
              : `Gold: ${run.gold} · Featured leftmost card carries an STS2 Enchantment seal!`}
          </p>

          {!shopRemoveMode ? (
            <>
              <div className="spire-shop-section-title">{zh ? "附魔与职业连携卡" : "Enchanted & Class Cards"}</div>
              <div className="spire-shop-cards-grid">
                {run.shop.cards.map((item, idx) => (
                  <button
                    key={item.card.uid}
                    type="button"
                    disabled={item.sold || run.gold < item.price}
                    className={`spire-draft-collectible is-shop-card kind-${item.card.kind} ${item.card.enchantment ? "is-enchanted" : ""} ${item.sold ? "is-sold" : ""}`}
                    onClick={() => {
                      triggerAcquireCardCeremony(item.card, () => {
                        setRun((prev) => (prev ? buyShopItem(prev, "card", idx) : prev));
                      });
                    }}
                  >
                    <span className="spire-gem-cost">{item.card.cost}</span>
                    {item.card.enchantment && (
                      <span className="spire-enchant-ribbon">
                        {item.card.enchantment.icon} {zh ? item.card.enchantment.name : item.card.enchantment.name_en}
                      </span>
                    )}
                    <div className="spire-draft-art-stage">
                      <SpireCardArtSvg card={item.card} />
                    </div>
                    <strong className="spire-draft-title">{zh ? item.card.name : item.card.name_en}</strong>
                    <p className="spire-draft-desc">{zh ? item.card.desc : item.card.desc_en}</p>
                    <span className="spire-price-tag">{item.sold ? (zh ? "已售罄" : "SOLD") : `🪙 ${item.price}`}</span>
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
                  <div className="spire-shop-section-title">{zh ? "战备药水 & 删牌净化" : "Potions & Card Removal"}</div>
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
                      disabled={run.shop.removalUsed || run.gold < run.shop.removalPrice || run.deck.length <= 4}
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
                onClick={() => handleAdvanceFromIntermission(run)}
              >
                {zh ? "离开商店 · 返回路线图 →" : "Leave Shop →"}
              </button>
            </>
          ) : (
            <>
              <p className="muted">{zh ? "点击挑选 1 张可移除卡牌永久销毁：" : "Pick 1 removable card to purge:"}</p>
              <div className="spire-hand-row">
                {run.deck
                  .filter((c) => !c.cannotRemove)
                  .map((card) => (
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
                        <span className="spire-card-owner">{card.ownerName || (zh ? "职业" : "Class")}</span>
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

      {/* PHASE F: MYSTERY EVENT */}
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
                    const next = resolveEventChoice(run, opt.id);
                    if (opt.id === "mirror_dup" && next.deck.length > run.deck.length) {
                      const dup = next.deck[next.deck.length - 1];
                      triggerAcquireCardCeremony(dup, () => setRun(next));
                      return;
                    }
                    playSfx("claim");
                    setRun(next);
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
                onClick={() => handleAdvanceFromIntermission(run)}
              >
                {zh ? "继续前进 · 返回路线图 →" : "Continue to Map →"}
              </button>
            </>
          )}
        </div>
      )}

      {/* PHASE G: TREASURE */}
      {run.phase === "treasure" && run.treasure && (
        <div className="spire-neow-stage">
          <div className="spire-neow-glow" aria-hidden="true" />
          <div className="spire-neow-avatar" aria-hidden="true">{run.treasure.opened ? "✨" : "🎁"}</div>
          <h3>{zh ? "密室星穹宝库" : "Astral Vault Chest"}</h3>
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
                onClick={() => handleAdvanceFromIntermission(run)}
              >
                {zh ? "收下宝藏 · 返回路线图 →" : "Return to Route Map →"}
              </button>
            </>
          )}
        </div>
      )}

      {/* PHASE H: CAMPFIRE */}
      {run.phase === "campfire" && (
        <div className="spire-intermission">
          <h3>🔥 {zh ? `第 ${run.floor} 层 · 营火圣所` : `Floor ${run.floor} · Rest Site`}</h3>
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
                <p>{zh ? `立即回复 ${Math.round(run.maxHp * 0.3)} 点生命（皇家枕头额外 +16）。` : `Restore ${Math.round(run.maxHp * 0.3)} HP.`}</p>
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
                <p>{zh ? "挑选牌库中 1 张未强化卡牌，永久升级为「+」且核心数值 +30%。" : "Upgrade 1 deck card to + (+30% power)."}</p>
              </button>
            </div>
          ) : (
            <>
              <div className="spire-hand-row">
                {run.deck
                  .filter((c) => !c.upgraded && c.kind !== "curse" && c.kind !== "status")
                  .map((card) => {
                    const upg = previewUpgradedCard(card);
                    return (
                      <button
                        key={card.uid}
                        type="button"
                        className={`spire-hand-card kind-${card.kind} is-playable is-upgraded`}
                        onClick={() => {
                          playSfx("levelUp");
                          setUpgradeMode(false);
                          setRun(chooseCampfireAction(run, "upgrade", card.uid));
                        }}
                      >
                        <div className="spire-hand-card-top">
                          <span className="spire-card-cost">{card.cost}⚡</span>
                          <span className="spire-card-owner">{zh ? "预览强化结果" : "Upgrade Preview"}</span>
                        </div>
                        <div className="spire-card-art-frame">
                          <SpireCardArtSvg card={upg} />
                        </div>
                        <strong className="spire-card-title">{zh ? `${card.name} → ${upg.name}` : `${upg.name_en}`}</strong>
                        <div className="spire-card-live-stats">
                          {upg.effects.damage && <span className="spire-live-val tone-buff">⚔️ {upg.effects.damage}</span>}
                          {upg.effects.aoe_damage && <span className="spire-live-val tone-buff">💥 {upg.effects.aoe_damage}</span>}
                          {upg.effects.block && <span className="spire-live-val tone-buff">🛡️ {upg.effects.block}</span>}
                        </div>
                        <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
                      </button>
                    );
                  })}
              </div>
              <button type="button" className="cards-btn-secondary" onClick={() => setUpgradeMode(false)}>
                {zh ? "返回营火选择" : "Back"}
              </button>
            </>
          )}
        </div>
      )}

      {/* PHASE I: DEFEAT */}
      {run.phase === "defeat" && (
        <div className="spire-intermission">
          <h3>
            {runResult?.is_new_best
              ? zh ? `🏆 新纪录！止步第 ${run.floor} 层` : `🏆 New Record! Floor ${run.floor}`
              : zh ? `本次远征止步第 ${run.floor} 层` : `Run Ended on Floor ${run.floor}`}
          </h3>
          <p className="muted">
            {zh
              ? `${run.champion.entity.name} · 进阶 ${run.ascension} · 第 ${run.act} 幕 · ${run.totalTurns} 回合 · ${run.relics.length} 件遗物 · 牌库 ${run.deck.length} 张`
              : `${run.champion.entity.name_en || run.champion.entity.name} · Ascension ${run.ascension} · Act ${run.act} · ${run.totalTurns} turns`}
          </p>
          {runResult && runResult.stardust_reward > 0 && (
            <div className="cards-notice">
              ✨ {zh ? `突破新高里程碑，获赠星尘 +${runResult.stardust_reward}！` : `New milestone: +${runResult.stardust_reward} Stardust!`}
            </div>
          )}
          <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", marginTop: 8 }}>
            <button type="button" className="cards-btn-primary" onClick={handleBeginRun}>
              <RotateCcw size={15} /> {zh ? "同配置再来一局" : "Run Again"}
            </button>
            <button
              type="button"
              className="cards-btn-secondary"
              onClick={() => {
                playSfx("nav");
                setRun(null);
              }}
            >
              {zh ? "返回更换英雄 / 进阶难度" : "Change UR / Ascension"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
