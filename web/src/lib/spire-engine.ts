/**
 * Pure TypeScript Slay-the-Spire-inspired Endless Spire combat, deck-building,
 * relic synergy, and infinite exponential scaling engine for TorchCode Humanity Cards.
 */

import type { CardSkillEffects, CollectionCard, Rarity } from "@/components/card-visuals";

export type SpirePhase = "combat" | "reward" | "campfire" | "defeat";

export type SpireCardSpecialRule =
  | "body_slam"
  | "double_burn"
  | "gain_strength"
  | "echo_next"
  | "sunder"
  | "void_static";

export interface SpireDeckCard {
  uid: string;
  ownerKey?: string;
  ownerName?: string;
  ownerRarity?: Rarity;
  name: string;
  name_en: string;
  cost: number;
  kind: "attack" | "burst" | "utility" | "buff" | "control" | "curse";
  desc: string;
  desc_en: string;
  effects: CardSkillEffects;
  specialRule?: SpireCardSpecialRule;
  upgraded?: boolean;
  exhaust?: boolean;
}

export interface SpireRelic {
  id: string;
  name: string;
  name_en: string;
  desc: string;
  desc_en: string;
  icon: string;
  sourceHero?: string;
}

export interface EnemyIntent {
  type: "attack" | "multi" | "block" | "buff" | "debuff";
  value: number;
  hits?: number;
  label: string;
  label_en: string;
}

export interface SpireEnemy {
  id: string;
  name: string;
  name_en: string;
  tier: "normal" | "elite" | "boss";
  glyph: string;
  hp: number;
  maxHp: number;
  block: number;
  strength: number;
  weak: number;
  vulnerable: number;
  burn: number;
  intent: EnemyIntent;
  intentStep: number;
}

export interface RewardOption {
  id: string;
  kind: "card" | "relic" | "vitality";
  card?: SpireDeckCard;
  relic?: SpireRelic;
  healAmount?: number;
  maxHpGain?: number;
}

export interface SpireRunState {
  phase: SpirePhase;
  floor: number;
  loop: number;
  turn: number;
  totalTurns: number;
  cardsPlayedThisCombat: number;
  firstAttackDoneThisTurn: boolean;
  echoNextCount: number;
  squad: CollectionCard[];
  hp: number;
  maxHp: number;
  block: number;
  energy: number;
  maxEnergy: number;
  strength: number;
  weak: number;
  vulnerable: number;
  deck: SpireDeckCard[];
  drawPile: SpireDeckCard[];
  hand: SpireDeckCard[];
  discardPile: SpireDeckCard[];
  exhaustPile: SpireDeckCard[];
  relics: SpireRelic[];
  enemies: SpireEnemy[];
  selectedEnemyId: string;
  rewards: RewardOption[];
  combatLog: string[];
  lastEvent: "play" | "hit" | "block" | "enemy" | "win" | "lose" | "start";
}

let uidSeq = 1;
function nextUid(prefix: string): string {
  uidSeq += 1;
  return `${prefix}_${uidSeq}_${Math.floor(Math.random() * 10000)}`;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function scaleEffects(effects: CardSkillEffects, mult: number): CardSkillEffects {
  const out: CardSkillEffects = { ...effects };
  if (out.damage) out.damage = Math.max(1, Math.round(out.damage * mult));
  if (out.aoe_damage) out.aoe_damage = Math.max(1, Math.round(out.aoe_damage * mult));
  if (out.block) out.block = Math.max(1, Math.round(out.block * mult));
  if (out.heal) out.heal = Math.max(1, Math.round(out.heal * mult));
  if (out.burn) out.burn = Math.max(1, Math.round(out.burn * mult));
  return out;
}

const RARITY_HP: Record<Rarity, number> = { N: 24, R: 30, SR: 38, SSR: 48, UR: 60 };

export const RUN_RELIC_POOL: SpireRelic[] = [
  { id: "barricade", name: "黑曜壁垒", name_en: "Obsidian Barricade", icon: "🛡️", desc: "回合结束时保留 50% 剩余格挡至下回合。", desc_en: "Retain 50% of unused Block into next turn." },
  { id: "eternal_ember", name: "永恒余烬", name_en: "Eternal Ember", icon: "🔥", desc: "敌人身上的灼烧层数不再自然衰减，且每回合追加 +1 灼烧。", desc_en: "Enemy Burn never decays and gains +1 stack each turn." },
  { id: "clockwork", name: "怀表发条", name_en: "Clockwork Spring", icon: "⏱️", desc: "每逢偶数回合额外获得 +1 点能量。", desc_en: "Gain +1 Energy on every even turn." },
  { id: "hourglass", name: "星辰沙漏", name_en: "Starlight Hourglass", icon: "⏳", desc: "每回合抽牌数永久 +1。", desc_en: "Draw +1 additional card every turn." },
  { id: "prism", name: "锐利棱镜", name_en: "Sharp Prism", icon: "💎", desc: "每场战斗开始时获得 +3 力量。", desc_en: "Start every combat with +3 Strength." },
  { id: "vuln_lens", name: "易伤透镜", name_en: "Vulnerability Lens", icon: "🔎", desc: "每当你施加易伤时，立刻抽 1 张牌。", desc_en: "Whenever you apply Vulnerable, draw 1 card." },
  { id: "quantum_aegis", name: "量子护符", name_en: "Quantum Aegis", icon: "⚛️", desc: "每打出一张 ≥2 费技能，获得 7 点格挡。", desc_en: "Whenever you play a 2+ cost card, gain 7 Block." },
  { id: "chalice", name: "生命圣杯", name_en: "Vitality Chalice", icon: "🏆", desc: "每场战斗胜利后回复 12 点生命。", desc_en: "Heal 12 HP after every battle victory." },
  { id: "chain_spark", name: "链式火花", name_en: "Chain Spark", icon: "⚡", desc: "每回合首次攻击对全体敌人追加 6 点溅射伤害。", desc_en: "Your first attack each turn deals +6 AoE damage." },
  { id: "prophet_scroll", name: "先知卷轴", name_en: "Prophet Scroll", icon: "📜", desc: "每场战斗第 1 回合获得 +1 能量与 12 点格挡。", desc_en: "Gain +1 Energy and 12 Block on Turn 1 of every combat." },
  { id: "iron_resolve", name: "钢铁意志", name_en: "Iron Resolve", icon: "⚙️", desc: "每打出一张攻击/爆发牌，获得 3 点格挡。", desc_en: "Gain 3 Block whenever you play an Attack or Burst card." },
  { id: "echo_bell", name: "余音共鸣", name_en: "Echoing Bell", icon: "🔔", desc: "每场战斗每打出第 5 张牌，该牌自动触发两次！", desc_en: "Every 5th card played in combat triggers twice!" },
];

const HERO_THEME_RELIC: Record<string, Omit<SpireRelic, "sourceHero">> = {
  apple_orchard: { id: "hero_apple", name: "引力青苹果", name_en: "Gravity Apple", icon: "🍎", desc: "2★ 信物被动：每场战斗开局令全体敌人陷入 2 层易伤。", desc_en: "2★ Relic: All enemies start combat with 2 Vulnerable." },
  radium_glow: { id: "hero_radium", name: "幽蓝镭光", name_en: "Radium Glow", icon: "🧪", desc: "2★ 信物被动：每场战斗开局令全体敌人附加 4 层灼烧。", desc_en: "2★ Relic: All enemies start combat with 4 Burn." },
  enigma_rotor: { id: "hero_rotor", name: "密码转子", name_en: "Cipher Rotor", icon: "⚙️", desc: "2★ 信物被动：每场战斗第 1 回合多抽 2 张牌。", desc_en: "2★ Relic: Draw +2 cards on Turn 1." },
  star_telescope: { id: "hero_scope", name: "星穹望远镜", name_en: "Starlight Scope", icon: "🔭", desc: "2★ 信物被动：每场战斗开始获得 +2 力量。", desc_en: "2★ Relic: Start every combat with +2 Strength." },
  starlight_score: { id: "hero_score", name: "星空乐谱", name_en: "Starlight Score", icon: "🎼", desc: "2★ 信物被动：每场战斗胜利回复 8 点生命。", desc_en: "2★ Relic: Restore 8 HP after each victory." },
  compass_sea: { id: "hero_compass", name: "航海六分仪", name_en: "Brass Sextant", icon: "🧭", desc: "2★ 信物被动：每回合开始自动获得 5 点格挡。", desc_en: "2★ Relic: Gain 5 Block at the start of every turn." },
  ink_scroll: { id: "hero_scroll", name: "青墨典卷", name_en: "Ink Scroll", icon: "🖋️", desc: "2★ 信物被动：每场战斗第 1 回合额外 +1 能量。", desc_en: "2★ Relic: Gain +1 Energy on Turn 1." },
};

export const DRAFT_COMBO_CARDS: Omit<SpireDeckCard, "uid">[] = [
  { name: "重盾猛击", name_en: "Body Slam", cost: 1, kind: "attack", desc: "造成等同于你当前格挡值的伤害。", desc_en: "Deal damage equal to your current Block.", effects: { damage: 1 }, specialRule: "body_slam" },
  { name: "燃尽催化", name_en: "Catalyst Flame", cost: 1, kind: "burst", desc: "造成 6 点伤害，并令目标身上的灼烧层数翻倍！", desc_en: "Deal 6 damage and DOUBLE the target's Burn stacks!", effects: { damage: 6, burn: 2 }, specialRule: "double_burn" },
  { name: "超频脉冲", name_en: "Overclock", cost: 0, kind: "utility", desc: "获得 +1 能量并抽 1 张牌（消耗）。", desc_en: "Gain +1 Energy and draw 1 card. Exhaust.", effects: { energy: 1, draw: 1 }, exhaust: true },
  { name: "铁壁回旋", name_en: "Shrug It Off", cost: 1, kind: "utility", desc: "获得 12 点格挡并抽 1 张牌。", desc_en: "Gain 12 Block and draw 1 card.", effects: { block: 12, draw: 1 } },
  { name: "灵感爆发", name_en: "Limit Break", cost: 1, kind: "buff", desc: "本场战斗永久获得 +4 力量。", desc_en: "Gain +4 Strength for this combat.", effects: {}, specialRule: "gain_strength" },
  { name: "双倍回响", name_en: "Double Tap", cost: 1, kind: "buff", desc: "本回合你打出的下一张牌将连续生效两次！", desc_en: "Your next card played this turn triggers TWICE!", effects: {}, specialRule: "echo_next" },
  { name: "破甲重锤", name_en: "Sunder", cost: 2, kind: "burst", desc: "造成 24 点穿甲伤害；若击杀目标，立刻返还 +2 能量。", desc_en: "Deal 24 piercing damage. If lethal, gain +2 Energy.", effects: { damage: 24, pierce: true }, specialRule: "sunder" },
  { name: "冥想汲取", name_en: "Meditate", cost: 1, kind: "utility", desc: "回复 9 点生命、净化全部减益并抽 1 张牌（消耗）。", desc_en: "Heal 9 HP, cleanse all debuffs, and draw 1 card. Exhaust.", effects: { heal: 9, cleanse: 99, draw: 1 }, exhaust: true },
];

function makeVoidStaticCard(): SpireDeckCard {
  return {
    uid: nextUid("curse"),
    name: "虚无干扰",
    name_en: "Void Static",
    cost: 1,
    kind: "curse",
    desc: "无尽枯萎干扰牌：占用手牌，打出后消耗。",
    desc_en: "Endless Blight dead card. Play to Exhaust.",
    effects: {},
    specialRule: "void_static",
    exhaust: true,
  };
}

export function heroMaxHpContribution(card: CollectionCard): number {
  const base = RARITY_HP[card.rarity] ?? 26;
  const starMult = 1 + Math.max(0, card.stars) * 0.15;
  const physique = card.entity.stats?.[0] ?? 50;
  return Math.round(base * starMult + physique * 0.12);
}

function buildEnemyIntent(enemy: SpireEnemy, floor: number, loop: number): EnemyIntent {
  const floorInLoop = ((floor - 1) % 30) + 1;
  const dmgScale = Math.pow(1.38, loop) * (1 + (floorInLoop - 1) * 0.068);
  const step = enemy.intentStep % 4;
  const isBoss = enemy.tier === "boss";
  const isElite = enemy.tier === "elite";
  const baseAtk = (isBoss ? 14 : isElite ? 11 : 8) * dmgScale;

  if (step === 0) {
    const val = Math.max(5, Math.round(baseAtk));
    return { type: "attack", value: val, label: `攻击 ${val}`, label_en: `Attack ${val}` };
  }
  if (step === 1) {
    if (isBoss || isElite) {
      const hits = isBoss ? 3 : 2;
      const perHit = Math.max(3, Math.round((baseAtk * 1.15) / hits));
      return { type: "multi", value: perHit, hits, label: `连击 ${perHit}×${hits}`, label_en: `Multi ${perHit}x${hits}` };
    }
    const blk = Math.max(6, Math.round(baseAtk * 1.1));
    return { type: "block", value: blk, label: `护盾 ${blk}`, label_en: `Block ${blk}` };
  }
  if (step === 2) {
    const strGain = isBoss ? 3 + loop : isElite ? 2 + loop : 2;
    return { type: "buff", value: strGain, label: `蓄力 +${strGain}力量`, label_en: `Buff +${strGain} STR` };
  }
  const debuffAtk = Math.max(5, Math.round(baseAtk * 0.85));
  return { type: "debuff", value: debuffAtk, label: `诅咒猛击 ${debuffAtk}`, label_en: `Hex ${debuffAtk}` };
}

const NORMAL_TEMPLATES = [
  { name: "青铜哨兵", name_en: "Bronze Sentinel", glyph: "🛡️" },
  { name: "迷雾织影", name_en: "Mist Weaver", glyph: "👁️" },
  { name: "焦土炼金师", name_en: "Cinder Alchemist", glyph: "⚗️" },
  { name: "齿轮裁决者", name_en: "Clockwork Arbiter", glyph: "⚙️" },
  { name: "星渊猎手", name_en: "Abyss Stalker", glyph: "☄️" },
  { name: "遗忘编年吏", name_en: "Hollow Chronicler", glyph: "📖" },
];

const ELITE_TEMPLATES = [
  { name: "暗金守护巨偶", name_en: "Gilded Colossus", glyph: "🗿" },
  { name: "逆熵裁决骑士", name_en: "Entropy Knight", glyph: "⚔️" },
  { name: "深空观测者", name_en: "Void Observer", glyph: "🌌" },
];

const BOSS_TEMPLATES = [
  { name: "熵增巨像", name_en: "Entropy Colossus", glyph: "👑" },
  { name: "巴别塔幻影", name_en: "Phantom of Babel", glyph: "🏛️" },
  { name: "时间吞噬者", name_en: "Chronos Devourer", glyph: "⌛" },
];

export function spawnEncounter(floor: number): SpireEnemy[] {
  const loop = Math.floor((floor - 1) / 30);
  const floorInLoop = ((floor - 1) % 30) + 1;
  const hpScale = Math.pow(1.58, loop) * (1 + (floorInLoop - 1) * 0.11);
  const isBoss = floor % 10 === 0;
  const isElite = !isBoss && floor % 5 === 0;

  const makeOne = (tpl: { name: string; name_en: string; glyph: string }, tier: "normal" | "elite" | "boss", baseHp: number, idx: number): SpireEnemy => {
    const maxHp = Math.max(20, Math.round(baseHp * hpScale));
    const e: SpireEnemy = {
      id: nextUid("enemy"),
      name: loop > 0 ? `${tpl.name} +${loop}` : tpl.name,
      name_en: loop > 0 ? `${tpl.name_en} +${loop}` : tpl.name_en,
      tier,
      glyph: tpl.glyph,
      hp: maxHp,
      maxHp,
      block: loop >= 2 ? Math.round(12 * loop) : 0,
      strength: loop >= 1 ? loop * 2 : 0,
      weak: 0,
      vulnerable: 0,
      burn: 0,
      intent: { type: "attack", value: 8, label: "攻击 8", label_en: "Attack 8" },
      intentStep: idx % 3,
    };
    e.intent = buildEnemyIntent(e, floor, loop);
    return e;
  };

  if (isBoss) {
    const bossTpl = BOSS_TEMPLATES[((Math.floor(floor / 10) - 1) % BOSS_TEMPLATES.length + BOSS_TEMPLATES.length) % BOSS_TEMPLATES.length];
    return [makeOne(bossTpl, "boss", 118, 0)];
  }
  if (isElite) {
    const eliteTpl = ELITE_TEMPLATES[(floor / 5) % ELITE_TEMPLATES.length | 0];
    return [makeOne(eliteTpl, "elite", 78, 0)];
  }
  const count = floorInLoop >= 4 && floorInLoop % 2 === 0 ? 2 : 1;
  const list: SpireEnemy[] = [];
  for (let i = 0; i < count; i++) {
    const tpl = NORMAL_TEMPLATES[(floor + i * 2) % NORMAL_TEMPLATES.length];
    list.push(makeOne(tpl, "normal", count === 2 ? 32 : 46, i));
  }
  return list;
}

function hasRelic(relics: SpireRelic[], id: string): boolean {
  return relics.some((r) => r.id === id);
}

function drawCards(
  drawPile: SpireDeckCard[],
  discardPile: SpireDeckCard[],
  hand: SpireDeckCard[],
  count: number,
): { drawPile: SpireDeckCard[]; discardPile: SpireDeckCard[]; hand: SpireDeckCard[] } {
  let d = [...drawPile];
  let disc = [...discardPile];
  const h = [...hand];
  for (let i = 0; i < count; i++) {
    if (h.length >= 9) break;
    if (d.length === 0) {
      if (disc.length === 0) break;
      d = shuffle(disc);
      disc = [];
    }
    const next = d.shift();
    if (next) h.push(next);
  }
  return { drawPile: d, discardPile: disc, hand: h };
}

function startCombatForFloor(base: SpireRunState, floor: number): SpireRunState {
  const loop = Math.floor((floor - 1) / 30);
  const enemies = spawnEncounter(floor);
  const relics = base.relics;

  // Apply start-of-combat relics
  let strength = hasRelic(relics, "prism") ? 3 : 0;
  if (hasRelic(relics, "hero_scope")) strength += 2;

  let block = hasRelic(relics, "prophet_scroll") ? 12 : 0;
  if (hasRelic(relics, "hero_compass")) block += 5;

  let energy = base.maxEnergy;
  if (hasRelic(relics, "prophet_scroll")) energy += 1;
  if (hasRelic(relics, "hero_scroll")) energy += 1;

  for (const e of enemies) {
    if (hasRelic(relics, "hero_apple")) e.vulnerable += 2;
    if (hasRelic(relics, "hero_radium")) e.burn += 4;
  }

  let initialDraw = shuffle([...base.deck]);
  if (loop >= 2) {
    // Endless Blight: shuffle Loop-1 Void Static curses into draw pile
    for (let c = 0; c < Math.min(3, loop - 1); c++) {
      initialDraw.push(makeVoidStaticCard());
    }
    initialDraw = shuffle(initialDraw);
  }

  const drawCount = 5 + (hasRelic(relics, "hourglass") ? 1 : 0) + (hasRelic(relics, "hero_rotor") ? 2 : 0);
  const drawn = drawCards(initialDraw, [], [], drawCount);

  return {
    ...base,
    phase: "combat",
    floor,
    loop,
    turn: 1,
    cardsPlayedThisCombat: 0,
    firstAttackDoneThisTurn: false,
    echoNextCount: 0,
    block,
    energy,
    strength,
    weak: 0,
    vulnerable: 0,
    drawPile: drawn.drawPile,
    hand: drawn.hand,
    discardPile: drawn.discardPile,
    exhaustPile: [],
    enemies,
    selectedEnemyId: enemies[0]?.id || "",
    rewards: [],
    combatLog: [`第 ${floor} 层遭遇战开始${loop > 0 ? `（无尽轮回 Loop +${loop}）` : ""}！`],
    lastEvent: "start",
  };
}

export function startSpireRun(squad: CollectionCard[]): SpireRunState {
  const chosen = squad.slice(0, 3);
  const maxHp = Math.max(55, chosen.reduce((sum, c) => sum + heroMaxHpContribution(c), 0));
  const deck: SpireDeckCard[] = [];
  const relics: SpireRelic[] = [];
  const seenRelicIds = new Set<string>();

  for (const card of chosen) {
    const mult = 1 + Math.max(0, card.stars) * 0.15;
    const ownerName = card.entity.name;
    const skills = card.entity.skills;
    const normal = skills?.normal || {
      name: `${ownerName}·本手`,
      name_en: `${card.entity.name_en || ownerName} Strike`,
      cost: 1,
      kind: "attack",
      desc: "造成 8 点伤害。",
      desc_en: "Deal 8 damage.",
      effects: { damage: 8 },
    };
    const special = skills?.special || {
      name: `${ownerName}·绝技`,
      name_en: `${card.entity.name_en || ownerName} Special`,
      cost: 2,
      kind: "burst",
      desc: "造成 18 点伤害。",
      desc_en: "Deal 18 damage.",
      effects: { damage: 18 },
    };

    for (let copy = 0; copy < 2; copy++) {
      deck.push({
        uid: nextUid("n"),
        ownerKey: card.card_key,
        ownerName,
        ownerRarity: card.rarity,
        name: normal.name,
        name_en: normal.name_en || normal.name,
        cost: normal.cost ?? 1,
        kind: (normal.kind as SpireDeckCard["kind"]) || "attack",
        desc: normal.desc || "",
        desc_en: normal.desc_en || normal.desc || "",
        effects: scaleEffects(normal.effects || { damage: 8 }, mult),
      });
    }
    deck.push({
      uid: nextUid("s"),
      ownerKey: card.card_key,
      ownerName,
      ownerRarity: card.rarity,
      name: special.name,
      name_en: special.name_en || special.name,
      cost: special.cost ?? 2,
      kind: (special.kind as SpireDeckCard["kind"]) || "burst",
      desc: special.desc || "",
      desc_en: special.desc_en || special.desc || "",
      effects: scaleEffects(special.effects || { damage: 18 }, mult),
    });

    if (card.stars >= 2) {
      const theme = card.entity.relic?.theme || "ink_scroll";
      const baseRelic = HERO_THEME_RELIC[theme] || HERO_THEME_RELIC.ink_scroll;
      if (!seenRelicIds.has(baseRelic.id)) {
        seenRelicIds.add(baseRelic.id);
        relics.push({ ...baseRelic, sourceHero: ownerName });
      }
    }
  }

  const skeleton: SpireRunState = {
    phase: "combat",
    floor: 1,
    loop: 0,
    turn: 1,
    totalTurns: 0,
    cardsPlayedThisCombat: 0,
    firstAttackDoneThisTurn: false,
    echoNextCount: 0,
    squad: chosen,
    hp: maxHp,
    maxHp,
    block: 0,
    energy: 3,
    maxEnergy: 3,
    strength: 0,
    weak: 0,
    vulnerable: 0,
    deck,
    drawPile: [],
    hand: [],
    discardPile: [],
    exhaustPile: [],
    relics,
    enemies: [],
    selectedEnemyId: "",
    rewards: [],
    combatLog: [],
    lastEvent: "start",
  };
  return startCombatForFloor(skeleton, 1);
}

export function previewCardDamage(
  baseDamage: number,
  state: SpireRunState,
  target: SpireEnemy | undefined,
): { value: number; tone: "normal" | "buff" | "debuff" } {
  let val = baseDamage + state.strength;
  if (state.weak > 0) val = Math.floor(val * 0.75);
  if (target && target.vulnerable > 0) val = Math.floor(val * 1.5);
  val = Math.max(0, val);
  const tone = val > baseDamage ? "buff" : val < baseDamage ? "debuff" : "normal";
  return { value: val, tone };
}

function buildRewards(state: SpireRunState): RewardOption[] {
  const opts: RewardOption[] = [];
  const cardTpl = DRAFT_COMBO_CARDS[Math.floor(Math.random() * DRAFT_COMBO_CARDS.length)];
  opts.push({
    id: nextUid("rew_c"),
    kind: "card",
    card: { ...cardTpl, uid: nextUid("draft") },
  });

  const unownedRelics = RUN_RELIC_POOL.filter((r) => !hasRelic(state.relics, r.id));
  if (unownedRelics.length > 0) {
    const relic = unownedRelics[Math.floor(Math.random() * unownedRelics.length)];
    opts.push({ id: nextUid("rew_r"), kind: "relic", relic });
  } else {
    const cardTpl2 = DRAFT_COMBO_CARDS[(Math.floor(Math.random() * DRAFT_COMBO_CARDS.length) + 3) % DRAFT_COMBO_CARDS.length];
    opts.push({ id: nextUid("rew_c2"), kind: "card", card: { ...cardTpl2, uid: nextUid("draft") } });
  }

  opts.push({
    id: nextUid("rew_v"),
    kind: "vitality",
    healAmount: Math.round(state.maxHp * 0.25),
    maxHpGain: 10,
  });
  return opts;
}

export function playSpireCard(state: SpireRunState, cardUid: string): SpireRunState {
  if (state.phase !== "combat") return state;
  const idx = state.hand.findIndex((c) => c.uid === cardUid);
  if (idx < 0) return state;
  const card = state.hand[idx];
  if (card.cost > state.energy) return state;

  const next: SpireRunState = {
    ...state,
    energy: state.energy - card.cost,
    cardsPlayedThisCombat: state.cardsPlayedThisCombat + 1,
    hand: state.hand.filter((_, i) => i !== idx),
    drawPile: [...state.drawPile],
    discardPile: [...state.discardPile],
    exhaustPile: [...state.exhaustPile],
    enemies: state.enemies.map((e) => ({ ...e })),
    combatLog: [...state.combatLog],
    lastEvent: "play",
  };

  if (card.exhaust) {
    next.exhaustPile.push(card);
  } else {
    next.discardPile.push(card);
  }

  // Trigger count: Echo Next or Echoing Bell (every 5th card)
  let repeats = 1;
  if (card.specialRule !== "void_static") {
    if (next.echoNextCount > 0 && card.specialRule !== "echo_next") {
      repeats += 1;
      next.echoNextCount -= 1;
    }
    if (hasRelic(next.relics, "echo_bell") && next.cardsPlayedThisCombat % 5 === 0) {
      repeats += 1;
    }
  }

  // Relic reactions on card play
  if (card.cost >= 2 && hasRelic(next.relics, "quantum_aegis")) {
    next.block += 7;
  }
  if ((card.kind === "attack" || card.kind === "burst") && hasRelic(next.relics, "iron_resolve")) {
    next.block += 3;
  }

  const dealToEnemy = (enemy: SpireEnemy, baseDmg: number, pierce: boolean) => {
    const { value } = previewCardDamage(baseDmg, next, enemy);
    let dmg = value;
    if (!pierce && enemy.block > 0) {
      const absorbed = Math.min(enemy.block, dmg);
      enemy.block -= absorbed;
      dmg -= absorbed;
    }
    enemy.hp = Math.max(0, enemy.hp - dmg);
    return dmg;
  };

  for (let rep = 0; rep < repeats; rep++) {
    const eff = card.effects || {};
    const alive = next.enemies.filter((e) => e.hp > 0);
    if (alive.length === 0) break;
    const target = alive.find((e) => e.id === next.selectedEnemyId) || alive[0];

    if (card.specialRule === "void_static") {
      next.combatLog.unshift("清除了 1 张「虚无干扰」");
      break;
    }
    if (card.specialRule === "gain_strength") {
      next.strength += card.upgraded ? 6 : 4;
    }
    if (card.specialRule === "echo_next") {
      next.echoNextCount += 1;
    }
    if (card.specialRule === "body_slam") {
      const dealt = dealToEnemy(target, Math.max(1, next.block), false);
      next.combatLog.unshift(`${card.name} 重击 ${target.name} ${dealt} 点伤害！`);
      next.lastEvent = "hit";
    } else {
      const hits = eff.hits || 1;
      const isAttack = Boolean(eff.damage || eff.aoe_damage);
      if (eff.damage && target) {
        let totalDealt = 0;
        for (let h = 0; h < hits; h++) {
          if (target.hp <= 0) break;
          totalDealt += dealToEnemy(target, eff.damage, Boolean(eff.pierce));
        }
        if (card.specialRule === "sunder" && target.hp <= 0) {
          next.energy += 2;
        }
        next.combatLog.unshift(`${card.name} 对 ${target.name} 造成 ${totalDealt} 点伤害`);
        next.lastEvent = "hit";
      }
      if (eff.aoe_damage) {
        let totalDealt = 0;
        for (let h = 0; h < hits; h++) {
          for (const e of alive) {
            if (e.hp > 0) totalDealt += dealToEnemy(e, eff.aoe_damage, Boolean(eff.pierce));
          }
        }
        next.combatLog.unshift(`${card.name} 对全体造成 ${totalDealt} 点伤害`);
        next.lastEvent = "hit";
      }
      if (isAttack && !next.firstAttackDoneThisTurn) {
        next.firstAttackDoneThisTurn = true;
        if (hasRelic(next.relics, "chain_spark")) {
          for (const e of next.enemies) {
            if (e.hp > 0) dealToEnemy(e, 6, false);
          }
        }
      }
    }

    if (eff.block) {
      next.block += eff.block;
      if (next.lastEvent !== "hit") next.lastEvent = "block";
    }
    if (eff.heal) {
      next.hp = Math.min(next.maxHp, next.hp + eff.heal);
    }
    if (eff.energy) {
      next.energy += eff.energy;
    }
    if (eff.cleanse) {
      if (eff.cleanse >= 99) {
        next.weak = 0;
        next.vulnerable = 0;
      } else {
        next.weak = Math.max(0, next.weak - eff.cleanse);
        next.vulnerable = Math.max(0, next.vulnerable - eff.cleanse);
      }
    }

    const livingAfter = next.enemies.filter((e) => e.hp > 0);
    const applyTargets = eff.aoe_damage ? livingAfter : target && target.hp > 0 ? [target] : [];
    for (const t of applyTargets) {
      if (eff.weak) t.weak += eff.weak;
      if (eff.vulnerable) {
        t.vulnerable += eff.vulnerable;
        if (hasRelic(next.relics, "vuln_lens")) {
          const d = drawCards(next.drawPile, next.discardPile, next.hand, 1);
          next.drawPile = d.drawPile;
          next.discardPile = d.discardPile;
          next.hand = d.hand;
        }
      }
      if (eff.burn) t.burn += eff.burn;
      if (card.specialRule === "double_burn") {
        t.burn = Math.min(999, t.burn * 2);
      }
    }

    if (eff.draw) {
      const d = drawCards(next.drawPile, next.discardPile, next.hand, eff.draw);
      next.drawPile = d.drawPile;
      next.discardPile = d.discardPile;
      next.hand = d.hand;
    }
  }

  next.combatLog = next.combatLog.slice(0, 6);

  // Check victory
  const remaining = next.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) {
    let healAfter = 0;
    if (hasRelic(next.relics, "chalice")) healAfter += 12;
    if (hasRelic(next.relics, "hero_score")) healAfter += 8;
    next.hp = Math.min(next.maxHp, next.hp + healAfter);
    next.totalTurns += next.turn;
    next.phase = next.floor % 5 === 0 ? "campfire" : "reward";
    next.rewards = buildRewards(next);
    next.lastEvent = "win";
    next.combatLog.unshift(`第 ${next.floor} 层胜利！`);
    return next;
  }

  if (!remaining.some((e) => e.id === next.selectedEnemyId)) {
    next.selectedEnemyId = remaining[0].id;
  }
  return next;
}

export function endSpireTurn(state: SpireRunState): SpireRunState {
  if (state.phase !== "combat") return state;

  const next: SpireRunState = {
    ...state,
    enemies: state.enemies.map((e) => ({ ...e })),
    discardPile: [...state.discardPile, ...state.hand],
    hand: [],
    combatLog: [...state.combatLog],
    lastEvent: "enemy",
  };

  // Enemy turn resolution
  for (const e of next.enemies) {
    if (e.hp <= 0) continue;
    // Burn ticks first
    if (e.burn > 0) {
      e.hp = Math.max(0, e.hp - e.burn);
      next.combatLog.unshift(`${e.name} 受到 ${e.burn} 点灼烧伤害`);
      if (hasRelic(next.relics, "eternal_ember")) {
        e.burn += 1;
      } else {
        e.burn = Math.max(0, e.burn - 1);
      }
      if (e.hp <= 0) continue;
    }

    // Reset enemy block & execute intent
    e.block = 0;
    const intent = e.intent;
    const calcEnemyHit = (raw: number) => {
      let dmg = raw + e.strength;
      if (e.weak > 0) dmg = Math.floor(dmg * 0.75);
      if (next.vulnerable > 0) dmg = Math.floor(dmg * 1.5);
      return Math.max(1, dmg);
    };

    if (intent.type === "attack" || intent.type === "debuff") {
      const dmg = calcEnemyHit(intent.value);
      const absorbed = Math.min(next.block, dmg);
      next.block -= absorbed;
      const hpLoss = dmg - absorbed;
      next.hp = Math.max(0, next.hp - hpLoss);
      if (intent.type === "debuff") {
        next.weak += 1;
        next.vulnerable += 1;
      }
      next.combatLog.unshift(`${e.name} 造成 ${hpLoss} 点伤害${absorbed > 0 ? `（格挡 ${absorbed}）` : ""}`);
    } else if (intent.type === "multi") {
      const hits = intent.hits || 2;
      let totalLoss = 0;
      for (let h = 0; h < hits; h++) {
        const dmg = calcEnemyHit(intent.value);
        const absorbed = Math.min(next.block, dmg);
        next.block -= absorbed;
        const hpLoss = dmg - absorbed;
        next.hp = Math.max(0, next.hp - hpLoss);
        totalLoss += hpLoss;
      }
      next.combatLog.unshift(`${e.name} 多段攻击造成 ${totalLoss} 点伤害`);
    } else if (intent.type === "block") {
      e.block += intent.value;
    } else if (intent.type === "buff") {
      e.strength += intent.value;
    }

    // Endless Loop blight scaling: every 2 turns enemies gain extra Strength
    if (next.loop >= 1 && next.turn % 2 === 0) {
      e.strength += next.loop * 2;
    }

    e.weak = Math.max(0, e.weak - 1);
    e.vulnerable = Math.max(0, e.vulnerable - 1);
    e.intentStep += 1;
    e.intent = buildEnemyIntent(e, next.floor, next.loop);
  }

  next.combatLog = next.combatLog.slice(0, 6);

  // Check if Burn finished the last enemy
  const remaining = next.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) {
    let healAfter = 0;
    if (hasRelic(next.relics, "chalice")) healAfter += 12;
    if (hasRelic(next.relics, "hero_score")) healAfter += 8;
    next.hp = Math.min(next.maxHp, next.hp + healAfter);
    next.totalTurns += next.turn;
    next.phase = next.floor % 5 === 0 ? "campfire" : "reward";
    next.rewards = buildRewards(next);
    next.lastEvent = "win";
    return next;
  }

  // Check defeat
  if (next.hp <= 0) {
    next.totalTurns += next.turn;
    next.phase = "defeat";
    next.lastEvent = "lose";
    return next;
  }

  // Start player's next turn
  next.turn += 1;
  next.firstAttackDoneThisTurn = false;
  next.echoNextCount = 0;
  next.weak = Math.max(0, next.weak - 1);
  next.vulnerable = Math.max(0, next.vulnerable - 1);

  next.block = hasRelic(next.relics, "barricade") ? Math.floor(next.block * 0.5) : 0;
  if (hasRelic(next.relics, "hero_compass")) next.block += 5;

  next.energy = next.maxEnergy + (hasRelic(next.relics, "clockwork") && next.turn % 2 === 0 ? 1 : 0);
  const drawCount = 5 + (hasRelic(next.relics, "hourglass") ? 1 : 0);
  const drawn = drawCards(next.drawPile, next.discardPile, [], drawCount);
  next.drawPile = drawn.drawPile;
  next.discardPile = drawn.discardPile;
  next.hand = drawn.hand;
  return next;
}

export function chooseSpireReward(state: SpireRunState, optionId: string): SpireRunState {
  const opt = state.rewards.find((r) => r.id === optionId);
  const next: SpireRunState = {
    ...state,
    deck: [...state.deck],
    relics: [...state.relics],
  };
  if (opt) {
    if (opt.kind === "card" && opt.card) {
      next.deck.push({ ...opt.card, uid: nextUid("draft") });
    } else if (opt.kind === "relic" && opt.relic && !hasRelic(next.relics, opt.relic.id)) {
      next.relics.push(opt.relic);
    } else if (opt.kind === "vitality") {
      next.maxHp += opt.maxHpGain || 10;
      next.hp = Math.min(next.maxHp, next.hp + (opt.healAmount || 20));
    }
  }
  return startCombatForFloor(next, state.floor + 1);
}

export function chooseCampfireAction(
  state: SpireRunState,
  action: "rest" | "upgrade",
  upgradeCardUid?: string,
): SpireRunState {
  const next: SpireRunState = {
    ...state,
    deck: state.deck.map((c) => ({ ...c, effects: { ...c.effects } })),
  };
  if (action === "rest") {
    next.hp = Math.min(next.maxHp, next.hp + Math.round(next.maxHp * 0.38));
  } else if (action === "upgrade" && upgradeCardUid) {
    const target = next.deck.find((c) => c.uid === upgradeCardUid);
    if (target && !target.upgraded) {
      target.upgraded = true;
      target.name = `${target.name}+`;
      target.name_en = `${target.name_en}+`;
      target.effects = scaleEffects(target.effects, 1.3);
    }
  }
  // After campfire on boss/elite floor, proceed to reward pick!
  next.phase = "reward";
  return next;
}
