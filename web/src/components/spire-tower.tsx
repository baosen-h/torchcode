"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Flame,
  Heart,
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
  chooseCampfireAction,
  chooseSpireReward,
  endSpireTurn,
  heroMaxHpContribution,
  playSpireCard,
  previewCardDamage,
  SpireDeckCard,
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
  { floor: 5, icon: "🔥", zh: "营火锻造", en: "Campfire" },
  { floor: 10, icon: "👑", zh: "首领战", en: "Act 1 Boss" },
  { floor: 20, icon: "👁️", zh: "深渊双子", en: "Act 2 Boss" },
  { floor: 30, icon: "⏳", zh: "终极守门", en: "Spire Heart" },
  { floor: 31, icon: "∞", zh: "无尽轮回", en: "Endless Loop" },
];

export function buildPageWindow(current: number, total: number): (number | "...")[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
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
  if (eff.aoe_damage || eff.pierce) return "lightning";
  if (card.kind === "burst" || (card.cost >= 2 && (eff.damage || card.specialRule === "body_slam"))) return "heavy";
  if (eff.damage || card.specialRule === "body_slam") return "slash";
  if (eff.heal) return "heal";
  if (eff.block) return "block";
  return "buff";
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
  const [runResult, setRunResult] = useState<{
    is_new_best: boolean;
    best_floor: number;
    stardust_reward: number;
  } | null>(null);

  // Combat visual feedback states
  const vfxCanvasRef = useRef<HTMLCanvasElement>(null);
  const vfxHandleRef = useRef<SpireVfxHandle | null>(null);
  const [arenaShake, setArenaShake] = useState<"none" | "light" | "heavy">("none");
  const [hitEnemyIds, setHitEnemyIds] = useState<string[]>([]);
  const [heroLungeKey, setHeroLungeKey] = useState<string | null>(null);
  const [enemyLungeId, setEnemyLungeId] = useState<string | null>(null);
  const [playerHitFlash, setPlayerHitFlash] = useState(false);
  const [hoveredCardIdx, setHoveredCardIdx] = useState<number | null>(null);
  const [turnBanner, setTurnBanner] = useState<{ text: string; tone: "player" | "enemy" } | null>(null);
  const runPhase = run?.phase ?? null;

  // Mount 60fps Canvas VFX engine whenever combat stage is visible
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
    window.setTimeout(() => setTurnBanner(null), 720);
  }

  function triggerShake(level: "light" | "heavy") {
    setArenaShake("none");
    window.requestAnimationFrame(() => setArenaShake(level));
    window.setTimeout(() => setArenaShake("none"), 340);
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
      if (base.length >= 3) {
        return [...base.slice(1), cardKey];
      }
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
    setHoveredCardIdx(null);
    const fresh = startSpireRun(squadCards);
    setRun(fresh);
    flashBanner(zh ? `第 ${fresh.floor} 层 · 你的回合` : `FLOOR ${fresh.floor} · PLAYER TURN`, "player");
  }

  function handlePlayCard(card: SpireDeckCard) {
    if (!run || run.phase !== "combat" || card.cost > run.energy) return;
    setHoveredCardIdx(null);

    const prevEnemies = run.enemies;
    const prevBlock = run.block;
    const prevHp = run.hp;
    const next = playSpireCard(run, card.uid);

    // Trigger hero lunge animation
    const actorKey = card.ownerKey || run.squad[0]?.card_key || null;
    if (actorKey) {
      setHeroLungeKey(actorKey);
      window.setTimeout(() => setHeroLungeKey(null), 280);
    }

    // Play rich Canvas VFX + floating damage / block / heal numbers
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
        const ex = prevEnemies.length === 1 ? 0.74 : idx === 0 ? 0.64 : 0.84;
        const ey = 0.48;
        if (totalDmg > 0) {
          hitIds.push(before.id);
          biggestHit = Math.max(biggestHit, totalDmg);
          vfx?.play(cardVfx, ex, ey, 0.28, 0.52);
          vfx?.floatText(
            `-${totalDmg}`,
            ex,
            ey - 0.14,
            totalDmg >= 18 ? "#fde047" : "#fb7185",
            totalDmg >= 20 ? 1.35 : 1.05,
          );
        }
        if (after.burn > before.burn) {
          if (totalDmg === 0) vfx?.play("fire", ex, ey);
          vfx?.floatText(`🔥+${after.burn - before.burn}`, ex + 0.04, ey - 0.04, "#fb923c", 0.85);
        }
        if (after.vulnerable > before.vulnerable) {
          vfx?.floatText(zh ? "易伤!" : "VULN!", ex - 0.04, ey - 0.04, "#f5c451", 0.82);
        }
        if (after.weak > before.weak) {
          vfx?.floatText(zh ? "虚弱!" : "WEAK!", ex + 0.03, ey + 0.05, "#c084fc", 0.82);
        }
      }
    });

    if (hitIds.length > 0) {
      setHitEnemyIds(hitIds);
      window.setTimeout(() => setHitEnemyIds([]), 280);
      triggerShake(biggestHit >= 18 || hitIds.length > 1 ? "heavy" : "light");
    }

    if (next.block > prevBlock) {
      vfx?.play("block", 0.26, 0.52);
      vfx?.floatText(`🛡️ +${next.block - prevBlock}`, 0.27, 0.34, "#7dd3fc", 1.0);
    }
    if (next.hp > prevHp) {
      vfx?.play("heal", 0.26, 0.52);
      vfx?.floatText(`+${next.hp - prevHp} HP`, 0.27, 0.28, "#4ade80", 1.05);
    }
    if (card.specialRule === "gain_strength" || card.specialRule === "echo_next") {
      vfx?.play("buff", 0.26, 0.52);
      vfx?.floatText(
        card.specialRule === "gain_strength" ? (zh ? "力量提升!" : "+STR!") : (zh ? "双倍回响!" : "ECHO ×2!"),
        0.27,
        0.34,
        "#e879f9",
        1.05,
      );
    }

    if (next.lastEvent === "win") playSfx("levelParty");
    else if (next.lastEvent === "hit") playSfx("impact", biggestHit >= 18 ? 4 : 2);
    else if (next.lastEvent === "block") playSfx("claim");
    else playSfx("flip");
    setRun(next);
  }

  function handleEndTurn() {
    if (!run || run.phase !== "combat") return;
    setHoveredCardIdx(null);
    const prevHp = run.hp;
    const prevBlock = run.block;
    const attackingEnemy = run.enemies.find(
      (e) => e.hp > 0 && (e.intent.type === "attack" || e.intent.type === "multi" || e.intent.type === "debuff"),
    );
    const next = endSpireTurn(run);

    if (attackingEnemy) {
      setEnemyLungeId(attackingEnemy.id);
      window.setTimeout(() => setEnemyLungeId(null), 280);
      const hpLoss = prevHp - next.hp;
      vfxHandleRef.current?.play("claw", 0.26, 0.52);
      if (hpLoss > 0) {
        setPlayerHitFlash(true);
        window.setTimeout(() => setPlayerHitFlash(false), 320);
        triggerShake(hpLoss >= 12 ? "heavy" : "light");
        vfxHandleRef.current?.floatText(`-${hpLoss}`, 0.26, 0.36, "#ef4444", 1.25);
      } else if (prevBlock > 0) {
        vfxHandleRef.current?.play("block", 0.26, 0.52);
        vfxHandleRef.current?.floatText(zh ? "格挡!" : "BLOCKED!", 0.26, 0.36, "#7dd3fc", 1.0);
      }
    }

    if (next.phase === "defeat") {
      playSfx("pop");
      void saveRunRecord(next, Math.max(1, next.floor));
    } else if (next.phase === "reward" || next.phase === "campfire") {
      playSfx("levelParty");
    } else {
      playSfx("nav");
      flashBanner(zh ? `你的回合 · 第 ${next.turn} 回合` : `PLAYER TURN · T${next.turn}`, "player");
    }
    setRun(next);
  }

  function handleRetreat() {
    if (!run) return;
    playSfx("modalClose");
    const reached = Math.max(1, run.phase === "combat" ? Math.max(1, run.floor - 1) : run.floor);
    const finished: SpireRunState = { ...run, phase: "defeat" };
    setRun(finished);
    void saveRunRecord(finished, reached);
  }

  // ============================================================
  // 1. EXPEDITION GATE LOBBY (Dark-Fantasy Sanctum + Hero Altars + Paginated Roster)
  // ============================================================
  if (!run) {
    const previewHp = squadCards.reduce((s, c) => s + heroMaxHpContribution(c), 0);
    const activeRelicCount = squadCards.filter((c) => c.stars >= 2).length;
    const rosterPages = buildPageWindow(safeRosterPage, rosterTotalPages);

    return (
      <section className="spire-lobby">
        {/* Grand Dark-Fantasy Spire Gate Banner */}
        <div className="spire-gate-hero">
          <div className="spire-gate-backdrop" aria-hidden="true" />
          <div className="spire-gate-top">
            <div className="spire-gate-copy">
              <span className="banner-kicker">
                <Swords size={14} />
                {zh ? "无尽尖塔 · 杀戮尖塔风 ROGUELIKE 远征圣殿" : "Endless Spire · Slay-the-Spire Expedition Gate"}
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
                  ? "零体力随时开局 · 60fps 斩击/雷电/火焰特效 · 每 5 层营火锻造 · 每 10 层史诗 Boss · 30 层后进入无尽轮回"
                  : "Zero stamina · 60fps Canvas slash/lightning/fire VFX · Campfire every 5F · Epic Boss every 10F · Infinite Loops past 30F"}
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

          {/* 5-Node Ascension Milestone Ladder */}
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
            {/* 3 Sculpted Hero Altar Pedestals + Launch Portal */}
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

            {/* Filterable & Paginated Hero Roster Picker */}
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
  // 2. ACTIVE COMBAT ARENA (Transparent Standing RPG Pixel Heroes + SVG Bosses + Card Fan)
  // ============================================================
  const selectedEnemyIdx = Math.max(
    0,
    run.enemies.findIndex((e) => e.id === run.selectedEnemyId && e.hp > 0),
  );
  const selectedEnemy =
    run.enemies.find((e) => e.id === run.selectedEnemyId && e.hp > 0) ||
    run.enemies.find((e) => e.hp > 0);
  const floorTier = run.floor % 10 === 0 ? "BOSS" : run.floor % 5 === 0 ? "ELITE" : "BATTLE";

  const hoveredCard = hoveredCardIdx !== null ? run.hand[hoveredCardIdx] : null;
  const castingHeroKey = hoveredCard && hoveredCard.cost <= run.energy ? hoveredCard.ownerKey || null : null;
  const showTargetingArrow = Boolean(
    run.phase === "combat" &&
      hoveredCard &&
      hoveredCard.cost <= run.energy &&
      (hoveredCard.effects.damage || hoveredCard.effects.aoe_damage || hoveredCard.specialRule === "body_slam") &&
      selectedEnemy,
  );
  const arrowStartX =
    hoveredCardIdx !== null && run.hand.length > 0
      ? 220 + ((hoveredCardIdx + 0.5) / run.hand.length) * 560
      : 500;
  const arrowEndX = run.enemies.length <= 1 ? 745 : selectedEnemyIdx === 0 ? 645 : 845;

  return (
    <section className={`spire-arena shake-${arenaShake}`}>
      {/* Top HUD */}
      <div className="spire-hud">
        <div className="spire-hud-left">
          <span className={`spire-floor-pill tier-${floorTier.toLowerCase()}`}>
            {zh ? `第 ${run.floor} 层` : `Floor ${run.floor}`}
            {run.loop > 0 ? ` · Loop +${run.loop}` : ""}
            {floorTier !== "BATTLE" ? ` · ${floorTier}` : ""}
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
          {run.block > 0 && (
            <span className="spire-status-chip block"><Shield size={13} /> {run.block}</span>
          )}
          {run.strength > 0 && (
            <span className="spire-status-chip str">💪 +{run.strength}</span>
          )}
          {run.weak > 0 && (
            <span className="spire-status-chip debuff">{zh ? `虚弱 ${run.weak}` : `Weak ${run.weak}`}</span>
          )}
          {run.vulnerable > 0 && (
            <span className="spire-status-chip debuff">{zh ? `易伤 ${run.vulnerable}` : `Vuln ${run.vulnerable}`}</span>
          )}
          {run.echoNextCount > 0 && (
            <span className="spire-status-chip buff">✨ {zh ? "下牌双发" : "Echo ×2"}</span>
          )}
        </div>

        <div className="spire-hud-right">
          <span className="muted" style={{ fontSize: "0.8rem" }}>
            {zh ? `牌库 ${run.drawPile.length} · 弃牌 ${run.discardPile.length}` : `Draw ${run.drawPile.length} · Discard ${run.discardPile.length}`}
          </span>
          {run.phase !== "defeat" && (
            <button type="button" className="cards-btn-secondary" onClick={handleRetreat}>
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

      {/* COMBAT VIEW */}
      {run.phase === "combat" && (
        <>
          <div className={`spire-stage-shell ${playerHitFlash ? "is-player-hit" : ""}`}>
            {/* Atmospheric Dungeon Archway & Floor Spotlight */}
            <div className="spire-stage-backdrop" aria-hidden="true" />

            {/* 60fps Canvas VFX Layer */}
            <canvas ref={vfxCanvasRef} className="spire-vfx-canvas" aria-hidden="true" />

            {/* Curved Bezier Targeting Arrow SVG */}
            {showTargetingArrow && (
              <svg viewBox="0 0 1000 380" preserveAspectRatio="none" className="spire-targeting-svg" aria-hidden="true">
                <defs>
                  <marker id="spireArrowHead" markerWidth="10" markerHeight="10" refX="7" refY="3.5" orient="auto">
                    <polygon points="0 0, 9 3.5, 0 7" fill="#fb7185" />
                  </marker>
                </defs>
                <path
                  d={`M ${arrowStartX} 372 Q ${(arrowStartX + arrowEndX) / 2} 90 ${arrowEndX} 175`}
                  fill="none"
                  stroke="#fb7185"
                  strokeWidth="5"
                  strokeDasharray="14 10"
                  strokeLinecap="round"
                  markerEnd="url(#spireArrowHead)"
                  className="spire-targeting-path"
                />
                <circle cx={arrowEndX} cy="175" r="24" fill="none" stroke="rgba(251,113,133,0.75)" strokeWidth="2.5" strokeDasharray="6 4" className="spire-reticle-spin" />
              </svg>
            )}

            {/* Turn Sweep Banner */}
            {turnBanner && (
              <div className={`spire-turn-banner tone-${turnBanner.tone}`} aria-live="polite">
                {turnBanner.text}
              </div>
            )}

            <div className="spire-battlefield">
              {/* Left: True Standing RPG Pixel Heroes on Illuminated Rune Pedestals (ZERO boxy list bars!) */}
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

                {/* Curved Arcane Energy Shield Barrier standing in front of squad when Block > 0 */}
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
                      <path
                        d="M 10 14 Q 58 120 10 226"
                        fill="none"
                        stroke="url(#shieldArcGrad)"
                        strokeWidth="6"
                        strokeLinecap="round"
                      />
                      <path
                        d="M 10 14 Q 58 120 10 226"
                        fill="none"
                        stroke="rgba(186,230,253,0.45)"
                        strokeWidth="16"
                        strokeLinecap="round"
                        style={{ filter: "blur(5px)" }}
                      />
                    </svg>
                    <span className="spire-shield-wall-badge">🛡️ {run.block}</span>
                  </div>
                )}
              </div>

              {/* Right: Animated Custom SVG Dark-Fantasy Enemies floating cleanly on arena floor */}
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
                        <SpireMonsterSvg enemy={enemy} />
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

          {/* Slay-the-Spire Bottom Command Bar & Arched Card Fan */}
          <div className="spire-hand-dock">
            <div className="spire-turn-bar">
              <div className="spire-crystal-orb" aria-label="Energy">
                <div className="spire-crystal-ring" aria-hidden="true" />
                <strong>{run.energy}/{run.maxEnergy}</strong>
              </div>
              <div className="spire-log-line">
                {run.combatLog[0] || (zh ? "悬停手牌锁定目标，点击打出！" : "Hover a card to aim, click to play!")}
              </div>
              <button type="button" className="cards-btn-primary spire-end-btn" onClick={handleEndTurn}>
                {zh ? `结束回合 (T${run.turn})` : `End Turn (T${run.turn})`}
              </button>
            </div>

            <div className="spire-card-fan">
              {run.hand.map((card, idx) => {
                const playable = card.cost <= run.energy;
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

      {/* CAMPFIRE SCREEN (Every 5th floor) */}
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
                <p>{zh ? `立即回复 ${Math.round(run.maxHp * 0.38)} 点生命（38% 上限）。` : `Restore ${Math.round(run.maxHp * 0.38)} HP (38% Max HP).`}</p>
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

      {/* REWARD SCREEN (1 of 3 Slay-the-Spire Rewards) */}
      {run.phase === "reward" && (
        <div className="spire-intermission">
          <h3>✨ {zh ? `第 ${run.floor} 层胜利 · 选择 1 项构筑强化` : `Floor ${run.floor} Cleared · Choose 1 Reward`}</h3>
          <div className="spire-reward-grid">
            {run.rewards.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`spire-reward-card ${opt.kind === "relic" ? "is-gold" : ""}`}
                onClick={() => {
                  playSfx("claim");
                  const nextFloorState = chooseSpireReward(run, opt.id);
                  setRun(nextFloorState);
                  flashBanner(
                    zh ? `第 ${nextFloorState.floor} 层 · 你的回合` : `FLOOR ${nextFloorState.floor} · PLAYER TURN`,
                    "player",
                  );
                }}
              >
                {opt.kind === "card" && opt.card && (
                  <>
                    <span className="spire-reward-icon">🃏</span>
                    <span className="spire-reward-kicker">{zh ? `加入牌库 · ${opt.card.cost}⚡` : `Add Card · ${opt.card.cost}⚡`}</span>
                    <strong>{zh ? opt.card.name : opt.card.name_en}</strong>
                    <p>{zh ? opt.card.desc : opt.card.desc_en}</p>
                  </>
                )}
                {opt.kind === "relic" && opt.relic && (
                  <>
                    <span className="spire-reward-icon">{opt.relic.icon}</span>
                    <span className="spire-reward-kicker">{zh ? "局内遗物" : "Run Relic"}</span>
                    <strong>{zh ? opt.relic.name : opt.relic.name_en}</strong>
                    <p>{zh ? opt.relic.desc : opt.relic.desc_en}</p>
                  </>
                )}
                {opt.kind === "vitality" && (
                  <>
                    <span className="spire-reward-icon">❤️</span>
                    <span className="spire-reward-kicker">{zh ? "生命强化" : "Vitality Boost"}</span>
                    <strong>{zh ? `生命上限 +${opt.maxHpGain}` : `Max HP +${opt.maxHpGain}`}</strong>
                    <p>{zh ? `并立即回复 ${opt.healAmount} 点生命值，稳步冲刺更高层。` : `And immediately restore ${opt.healAmount} HP.`}</p>
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* RUN OVER SUMMARY */}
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
              ? `共激战 ${run.totalTurns} 回合 · 收集 ${run.relics.length} 件局内遗物 · 牌库 ${run.deck.length} 张`
              : `${run.totalTurns} turns fought · ${run.relics.length} relics · ${run.deck.length} cards in deck`}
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
