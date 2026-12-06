"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Flame, Heart, RotateCcw, Shield, Sparkles, Swords, Trophy, Zap } from "lucide-react";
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
import { CollectionCard, PixelSceneCanvas, Rarity, StarRow } from "./card-visuals";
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

function pickCardVfx(card: SpireDeckCard): SpireVfxType {
  const eff = card.effects || {};
  if (eff.burn) return "fire";
  if (eff.aoe_damage || eff.pierce) return "lightning";
  if (card.kind === "burst" || card.cost >= 2 && (eff.damage || card.specialRule === "body_slam")) return "heavy";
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
      window.setTimeout(() => setHeroLungeKey(null), 260);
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
          vfx?.play(cardVfx, ex, ey, 0.24, 0.5);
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
      vfx?.play("block", 0.24, 0.52);
      vfx?.floatText(`🛡️ +${next.block - prevBlock}`, 0.25, 0.36, "#7dd3fc", 1.0);
    }
    if (next.hp > prevHp) {
      vfx?.play("heal", 0.24, 0.52);
      vfx?.floatText(`+${next.hp - prevHp} HP`, 0.25, 0.28, "#4ade80", 1.05);
    }
    if (card.specialRule === "gain_strength" || card.specialRule === "echo_next") {
      vfx?.play("buff", 0.24, 0.52);
      vfx?.floatText(
        card.specialRule === "gain_strength" ? (zh ? "力量提升!" : "+STR!") : (zh ? "双倍回响!" : "ECHO ×2!"),
        0.25,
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
    const attackingEnemy = run.enemies.find((e) => e.hp > 0 && (e.intent.type === "attack" || e.intent.type === "multi" || e.intent.type === "debuff"));
    const next = endSpireTurn(run);

    if (attackingEnemy) {
      setEnemyLungeId(attackingEnemy.id);
      window.setTimeout(() => setEnemyLungeId(null), 280);
      const hpLoss = prevHp - next.hp;
      vfxHandleRef.current?.play("claw", 0.24, 0.52);
      if (hpLoss > 0) {
        setPlayerHitFlash(true);
        window.setTimeout(() => setPlayerHitFlash(false), 320);
        triggerShake(hpLoss >= 12 ? "heavy" : "light");
        vfxHandleRef.current?.floatText(`-${hpLoss}`, 0.24, 0.36, "#ef4444", 1.25);
      } else if (prevBlock > 0) {
        vfxHandleRef.current?.play("block", 0.24, 0.52);
        vfxHandleRef.current?.floatText(zh ? "格挡!" : "BLOCKED!", 0.24, 0.36, "#7dd3fc", 1.0);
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

  // 1. LOBBY VIEW (Squad Selection + Personal Best)
  if (!run) {
    const previewHp = squadCards.reduce((s, c) => s + heroMaxHpContribution(c), 0);
    const activeRelicCount = squadCards.filter((c) => c.stars >= 2).length;

    return (
      <section className="spire-lobby">
        <div className="spire-record-banner">
          <div>
            <span className="banner-kicker">
              <Swords size={14} />
              {zh ? "无尽尖塔 · 杀戮尖塔风 Roguelike 爬塔" : "Endless Spire · Slay-the-Spire Roguelike"}
            </span>
            <h2>
              {tower.best_floor > 0
                ? zh
                  ? `历史最高纪录：第 ${tower.best_floor} 层${tower.best_loop > 0 ? `（Loop +${tower.best_loop}）` : ""}`
                  : `Personal Best: Floor ${tower.best_floor}${tower.best_loop > 0 ? ` (Loop +${tower.best_loop})` : ""}`
                : zh
                  ? "选择 1–3 位人类角色，挑战永无止境的文明尖塔"
                  : "Draft 1–3 human heroes and climb the Endless Spire"}
            </h2>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: "0.88rem" }}>
              {zh
                ? "零体力消耗 · 60fps 斩击/雷电/护盾特效 · 每 5 层营火锻造 · 每 10 层大 Boss · 30 层后进入无尽指数轮回"
                : "Zero stamina · 60fps Canvas slash/lightning/shield VFX · Campfire every 5F · Boss every 10F · Endless loops past 30F"}
            </p>
          </div>
          <div className="spire-record-stats">
            <div className="spire-stat-box">
              <Trophy size={16} />
              <span>{zh ? "最高层" : "Best"}</span>
              <strong>{tower.best_floor || "—"}</strong>
            </div>
            <div className="spire-stat-box">
              <Flame size={16} />
              <span>{zh ? "挑战次数" : "Runs"}</span>
              <strong>{tower.total_runs}</strong>
            </div>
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
            <div className="spire-squad-bar">
              <div className="spire-squad-slots">
                {[0, 1, 2].map((slotIdx) => {
                  const hero = squadCards[slotIdx];
                  return (
                    <div key={slotIdx} className={`spire-squad-slot ${hero ? `rarity-${hero.rarity.toLowerCase()}` : "is-empty"}`}>
                      {hero ? (
                        <>
                          <div className="spire-slot-canvas">
                            <PixelSceneCanvas entity={hero.entity} skin={hero.active_skin} />
                          </div>
                          <div className="spire-slot-meta">
                            <strong>{zh ? hero.entity.name : hero.entity.name_en || hero.entity.name}</strong>
                            <span>
                              {hero.rarity} · {hero.stars}★ · HP +{heroMaxHpContribution(hero)}
                            </span>
                            {hero.stars >= 2 && (
                              <span className="spire-relic-active-tag">
                                ★ {zh ? "2★ 信物被动已激活" : "2★ Relic Active"}
                              </span>
                            )}
                          </div>
                        </>
                      ) : (
                        <span className="muted" style={{ fontSize: "0.82rem" }}>
                          {zh ? `小队空位 ${slotIdx + 1}` : `Empty Slot ${slotIdx + 1}`}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="spire-launch-box">
                <div className="spire-launch-summary">
                  <span><Heart size={14} /> HP <strong>{previewHp}</strong></span>
                  <span><Zap size={14} /> {zh ? "初始牌库" : "Deck"} <strong>{squadCards.length * 3}</strong></span>
                  <span><Sparkles size={14} /> {zh ? "信物被动" : "Relics"} <strong>{activeRelicCount}</strong></span>
                </div>
                <button
                  type="button"
                  className="cards-btn-primary spire-start-btn"
                  disabled={squadCards.length === 0}
                  onClick={handleBeginRun}
                >
                  <Swords size={16} />
                  {zh ? "踏入无尽尖塔" : "Enter Endless Spire"}
                </button>
              </div>
            </div>

            <div className="spire-picker-head">
              <strong>{zh ? "点击下方图鉴角色编入 / 移出小队（最多 3 人）" : "Click owned heroes to toggle your 3-hero squad"}</strong>
              <span className="muted" style={{ fontSize: "0.82rem" }}>
                {zh ? "高稀有度与高星级提供更高生命与技能倍率，2★ 解锁开局信物被动" : "Higher rarity & stars boost HP and skill values; 2★ activates starting Relic"}
              </span>
            </div>

            <div className="spire-picker-grid">
              {sortedCollection.slice(0, 48).map((card) => {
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
          </>
        )}
      </section>
    );
  }

  // 2. ACTIVE RUN ARENA
  const selectedEnemyIdx = Math.max(
    0,
    run.enemies.findIndex((e) => e.id === run.selectedEnemyId && e.hp > 0),
  );
  const selectedEnemy =
    run.enemies.find((e) => e.id === run.selectedEnemyId && e.hp > 0) ||
    run.enemies.find((e) => e.hp > 0);
  const floorTier = run.floor % 10 === 0 ? "BOSS" : run.floor % 5 === 0 ? "ELITE" : "BATTLE";

  // Targeting arrow active when hovering a playable attack/targeted card
  const hoveredCard = hoveredCardIdx !== null ? run.hand[hoveredCardIdx] : null;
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

            {/* 60fps Canvas VFX Layer (Slashes, Lightning, Fire, Shields, Floating Damage Numbers) */}
            <canvas ref={vfxCanvasRef} className="spire-vfx-canvas" aria-hidden="true" />

            {/* Curved Bezier Targeting Arrow SVG (Slay the Spire signature!) */}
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
              {/* Left: Staggered 3-Hero RPG Formation with Forcefield Shield */}
              <div className={`spire-heroes-formation ${run.block > 0 ? "has-shield" : ""}`}>
                {run.block > 0 && (
                  <div className="spire-squad-shield-aura" aria-hidden="true">
                    <span>🛡️ {run.block}</span>
                  </div>
                )}
                {run.squad.map((hero, idx) => (
                  <div
                    key={hero.card_key}
                    className={`spire-hero-pedestal slot-${idx} rarity-${hero.rarity.toLowerCase()} ${heroLungeKey === hero.card_key ? "is-lunging" : ""}`}
                  >
                    <div className="spire-hero-portrait-frame">
                      <PixelSceneCanvas entity={hero.entity} skin={hero.active_skin} />
                      <span className={`rarity-pill rarity-${hero.rarity.toLowerCase()}`}>{hero.rarity}</span>
                    </div>
                    <div className="spire-hero-nameplate">
                      <strong>{zh ? hero.entity.name : hero.entity.name_en || hero.entity.name}</strong>
                      <span>{hero.stars}★</span>
                    </div>
                    <div className="spire-floor-shadow" aria-hidden="true" />
                  </div>
                ))}
              </div>

              {/* Right: Animated Custom SVG Dark-Fantasy Enemies */}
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
                        <div className="spire-floor-shadow is-enemy" aria-hidden="true" />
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
                <Zap size={17} />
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

                // STS2-inspired dynamic Hand Outline Glow: Gold on Echo / 0-cost / special burst / lethal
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
