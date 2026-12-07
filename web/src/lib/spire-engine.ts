/**
 * Pure TypeScript Slay-the-Spire 2 inspired Endless Spire Engine (1-UR Playable Class Edition):
 *   - 1 Playable UR Champion per run with 4 deep bespoke STS2-inspired Class Kits:
 *       1) Gravity / Prism (Newton & Physics URs) — Draw-scaling, Double-Debuff, Free Burst
 *       2) Radium / Doom (Curie & Chemistry/Life URs) — Stack Doom for Instant Execution!
 *       3) Construct / Summon (Da Vinci & Arts/History URs) — Summon an active Pixel Construct beside you!
 *       4) Soul / Cipher (Turing, Shannon, Lovelace & Computing URs) — 0-Cost Soul draws & Exhaust scaling!
 *   - N / R / SR / SSR Collection Mastery % Global Buffs + UR Spire Level (fed by EXP Potions)
 *   - Full STS2 Run Loop: Neow Blessings, 10-Row Branching Act Maps, Gold, 3-Slot Potions,
 *     Merchant Shop (Buy & Card Removal), Mystery ? Events, Treasure Chests, Staged Enemy Turns, Endless Loops.
 */

import type { CardSkillEffects, CollectionCard, Rarity } from "@/components/card-visuals";

export type SpirePhase =
  | "neow"
  | "map"
  | "combat"
  | "reward"
  | "campfire"
  | "shop"
  | "event"
  | "treasure"
  | "defeat";

export type MapNodeType = "combat" | "elite" | "event" | "shop" | "campfire" | "treasure" | "boss";

export type UrClassArchetype = "gravity" | "doom" | "summon" | "cipher";

export interface CollectionBuffs {
  n_count: number;
  r_count: number;
  sr_count: number;
  ssr_count: number;
  ur_count: number;
  hp_pct: number;
  atk_pct: number;
  block_pct: number;
  gold_pct: number;
}

export interface UrClassProfile {
  archetype: UrClassArchetype;
  title: string;
  title_en: string;
  mechanicTag: string;
  mechanicTag_en: string;
  tagline: string;
  tagline_en: string;
  accent: string;
  coverGradient: string;
  baseHp: number;
  summonName?: string;
  summonName_en?: string;
  startingRelic: SpireRelic;
  starterCards: Omit<SpireDeckCard, "uid">[];
  classDraftPool: Omit<SpireDeckCard, "uid">[];
}

export interface SpireMapNode {
  id: string;
  row: number;
  col: number;
  type: MapNodeType;
  nextIds: string[];
  visited?: boolean;
}

export type SpireCardSpecialRule =
  | "body_slam"
  | "double_burn"
  | "double_debuff"
  | "draw_scaling"
  | "attack_combo"
  | "next_burst_free"
  | "add_souls"
  | "soul_draw"
  | "exhaust_scaling"
  | "summon_guard"
  | "summon_strike"
  | "summon_aoe"
  | "summon_bone_crush"
  | "doom_bury"
  | "doom_aoe"
  | "doom_double"
  | "gain_strength"
  | "echo_next"
  | "sunder"
  | "anger"
  | "boomerang"
  | "blood_aoe"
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
  effects: CardSkillEffects & { doom?: number; summon?: number };
  specialRule?: SpireCardSpecialRule;
  upgraded?: boolean;
  exhaust?: boolean;
  ethereal?: boolean;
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

export interface SpirePotion {
  uid: string;
  id: "fire" | "block" | "strength" | "energy" | "swift" | "heal";
  name: string;
  name_en: string;
  icon: string;
  desc: string;
  desc_en: string;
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
  doom: number;
  intent: EnemyIntent;
  intentStep: number;
}

export interface NeowOption {
  id: string;
  icon: string;
  title: string;
  title_en: string;
  desc: string;
  desc_en: string;
  tone?: "normal" | "risk" | "gold";
}

export interface BattleSpoils {
  gold: number;
  goldClaimed: boolean;
  potion?: SpirePotion;
  potionClaimed?: boolean;
  relic?: SpireRelic;
  relicClaimed?: boolean;
  cardChoices: SpireDeckCard[];
  cardPicked: boolean;
}

export interface ShopInventory {
  cards: { card: SpireDeckCard; price: number; sold: boolean }[];
  relics: { relic: SpireRelic; price: number; sold: boolean }[];
  potions: { potion: SpirePotion; price: number; sold: boolean }[];
  removalPrice: number;
  removalUsed: boolean;
}

export interface SpireEventOption {
  id: string;
  label: string;
  label_en: string;
  hint: string;
  hint_en: string;
  tone?: "normal" | "risk" | "gold";
}

export interface SpireEventData {
  id: string;
  icon: string;
  title: string;
  title_en: string;
  story: string;
  story_en: string;
  options: SpireEventOption[];
  resultText?: string;
}

export interface TreasureLoot {
  opened: boolean;
  gold: number;
  relic?: SpireRelic;
  potion?: SpirePotion;
}

export interface EnemyStepOutcome {
  enemyId: string;
  enemyName: string;
  intentType: EnemyIntent["type"];
  hpLoss: number;
  blocked: number;
  summonAbsorbed: number;
  burnDmg: number;
  doomExecuted: boolean;
  diedToBurn: boolean;
}

export interface SpireRunState {
  phase: SpirePhase;
  act: number;
  floor: number;
  loop: number;
  turn: number;
  totalTurns: number;
  cardsPlayedThisCombat: number;
  cardsPlayedThisTurn: number;
  attacksPlayedThisTurn: number;
  cardsDrawnThisTurn: number;
  exhaustedThisCombat: number;
  firstAttackDoneThisTurn: boolean;
  nextBurstFree: boolean;
  echoNextCount: number;
  champion: CollectionCard;
  championLevel: number;
  classProfile: UrClassProfile;
  collectionBuffs: CollectionBuffs;
  // Active Summon Construct (STS2 Necrobinder Osty mechanic!)
  summonHp: number;
  summonMaxHp: number;
  hp: number;
  maxHp: number;
  gold: number;
  potions: SpirePotion[];
  maxPotions: number;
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
  mapNodes: SpireMapNode[];
  currentMapRow: number;
  currentNodeId: string | null;
  currentEncounterTier: "normal" | "elite" | "boss";
  neowOptions: NeowOption[];
  spoils: BattleSpoils | null;
  shop: ShopInventory | null;
  activeEvent: SpireEventData | null;
  treasure: TreasureLoot | null;
  enemies: SpireEnemy[];
  selectedEnemyId: string;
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

function scaleCardNumbers(
  effects: SpireDeckCard["effects"],
  atkMult: number,
  blkMult: number,
): SpireDeckCard["effects"] {
  const out: SpireDeckCard["effects"] = { ...effects };
  if (out.damage) out.damage = Math.max(1, Math.round(out.damage * atkMult));
  if (out.aoe_damage) out.aoe_damage = Math.max(1, Math.round(out.aoe_damage * atkMult));
  if (out.block) out.block = Math.max(1, Math.round(out.block * blkMult));
  if (out.heal) out.heal = Math.max(1, Math.round(out.heal * atkMult));
  if (out.burn) out.burn = Math.max(1, Math.round(out.burn * atkMult));
  if (out.doom) out.doom = Math.max(1, Math.round(out.doom * atkMult));
  if (out.summon) out.summon = Math.max(1, Math.round(out.summon * blkMult));
  return out;
}

function makeSoulCard(): SpireDeckCard {
  return {
    uid: nextUid("soul"),
    name: "灵感灵魂",
    name_en: "Astral Soul",
    cost: 0,
    kind: "utility",
    desc: "虚无 · 消耗：立刻抽 2 张牌。",
    desc_en: "Ethereal · Exhaust: Draw 2 cards.",
    effects: { draw: 2 },
    specialRule: "soul_draw",
    exhaust: true,
    ethereal: true,
  };
}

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

// ============================================================
// 4 BESPOKE SLAY-THE-SPIRE 2 PLAYABLE UR CLASS KITS
// ============================================================
export const UR_CLASS_PROFILES: Record<UrClassArchetype, UrClassProfile> = {
  gravity: {
    archetype: "gravity",
    title: "引力棱镜学派",
    title_en: "Gravity & Prism",
    mechanicTag: "抽牌增伤 · 易伤翻倍 · 免费爆发",
    mechanicTag_en: "Draw Scaling · Double Debuff · Free Burst",
    tagline: "用绝对时空与光学棱镜支配战场，每多抽一张牌，坠落奇点的威力便呈指数暴涨。",
    tagline_en: "Command gravity and light prisms — every card drawn fuels devastating combos and doubled debuffs.",
    accent: "#f5c451",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(245, 196, 81, 0.34), rgba(180, 83, 9, 0.14) 50%, transparent 74%), linear-gradient(135deg, #1b1510 0%, #12111c 56%, #241912 100%)",
    baseHp: 82,
    startingRelic: {
      id: "class_apple",
      name: "万有引力青苹果",
      name_en: "Gravity Apple",
      icon: "🍎",
      desc: "职业初始遗物：开局令全体敌人陷入 2 层易伤；每回合打出的第 3 张牌额外抽 1 张牌。",
      desc_en: "Starter Relic: Enemies start with 2 Vulnerable; every 3rd card played each turn draws 1 card.",
    },
    starterCards: [
      { name: "惯性打击", name_en: "Inertial Strike", cost: 1, kind: "attack", desc: "造成 7 点伤害。", desc_en: "Deal 7 damage.", effects: { damage: 7 } },
      { name: "惯性打击", name_en: "Inertial Strike", cost: 1, kind: "attack", desc: "造成 7 点伤害。", desc_en: "Deal 7 damage.", effects: { damage: 7 } },
      { name: "绝对守恒", name_en: "Conservation Guard", cost: 1, kind: "utility", desc: "获得 7 点格挡。", desc_en: "Gain 7 Block.", effects: { block: 7 } },
      { name: "绝对守恒", name_en: "Conservation Guard", cost: 1, kind: "utility", desc: "获得 7 点格挡。", desc_en: "Gain 7 Block.", effects: { block: 7 } },
      { name: "引力潮汐", name_en: "Gravity Crush", cost: 1, kind: "attack", desc: "造成 10 点伤害，并令目标身上的易伤与虚弱层数翻倍！", desc_en: "Deal 10 damage and DOUBLE target's Vulnerable & Weak!", effects: { damage: 10 }, specialRule: "double_debuff" },
      { name: "棱镜折射", name_en: "Prism March", cost: 1, kind: "burst", desc: "造成 8 点伤害；本回合每抽过 1 张牌，额外造成 +4 点伤害！", desc_en: "Deal 8 damage +4 for EVERY card drawn this turn!", effects: { damage: 8 }, specialRule: "draw_scaling" },
    ],
    classDraftPool: [
      { name: "刺破光幕", name_en: "Pierce the Veil", cost: 1, kind: "attack", desc: "造成 11 点伤害；你打出的下一张爆发/虚无牌费用变为 0⚡！", desc_en: "Deal 11 damage. Your next Burst or Ethereal card costs 0⚡!", effects: { damage: 11 }, specialRule: "next_burst_free" },
      { name: "流数连击", name_en: "Fluxion Flurry", cost: 1, kind: "attack", desc: "造成 6 点伤害；本回合每打出过 1 张攻击牌，额外再打击 1 次！", desc_en: "Deal 6 damage +1 extra hit per Attack played this turn!", effects: { damage: 6 }, specialRule: "attack_combo" },
      { name: "分光切断", name_en: "Spectrum Sever", cost: 2, kind: "burst", desc: "造成 14 点伤害，并将「0⚡灵感灵魂」加入手牌与抽牌堆。", desc_en: "Deal 14 damage; add 0-cost Astral Souls to hand & draw pile.", effects: { damage: 14 }, specialRule: "add_souls" },
      { name: "星穹鬼火", name_en: "Prism Wisp", cost: 0, kind: "utility", desc: "消耗：立刻获得 +2⚡ 能量并抽 1 张牌。", desc_en: "Exhaust: Gain +2 Energy and draw 1 card.", effects: { energy: 2, draw: 1 }, exhaust: true },
      { name: "绝对时空", name_en: "Absolute Spacetime", cost: 1, kind: "utility", desc: "获得 11 点格挡并抽 2 张牌。", desc_en: "Gain 11 Block and draw 2 cards.", effects: { block: 11, draw: 2 } },
      { name: "天体坍缩", name_en: "Orbital Collapse", cost: 2, kind: "burst", desc: "造成 24 点穿甲伤害；若击杀目标立刻返还 +2⚡ 能量。", desc_en: "Deal 24 piercing damage. If lethal, refund +2 Energy.", effects: { damage: 24, pierce: true }, specialRule: "sunder" },
    ],
  },

  doom: {
    archetype: "doom",
    title: "辐射灾厄学派",
    title_en: "Radium & Doom",
    mechanicTag: "叠加灾厄 · 临界直接处决 · 幽蓝鬼火",
    mechanicTag_en: "Stack Doom · Instant Execute · Blue Wisps",
    tagline: "持续向敌人注入无形辐射「灾厄」，一旦灾厄层数达到敌人生命值，瞬间触发临界坍缩处决！",
    tagline_en: "Stack invisible Radium Doom on foes — the instant Doom reaches their HP, execute them outright!",
    accent: "#34d399",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(52, 211, 153, 0.34), rgba(16, 185, 129, 0.12) 52%, transparent 74%), linear-gradient(135deg, #0d1c19 0%, #10131e 56%, #13221d 100%)",
    baseHp: 76,
    startingRelic: {
      id: "class_radium",
      name: "沥青铀矿提灯",
      name_en: "Radium Lantern",
      icon: "☢️",
      desc: "职业初始遗物：每回合开始对全体敌人施加 5 层「灾厄」（灾厄 ≥ 生命时直接处决）。",
      desc_en: "Starter Relic: Apply 5 Doom to all enemies each turn (Doom >= HP executes instantly).",
    },
    starterCards: [
      { name: "镭光射线", name_en: "Radium Ray", cost: 1, kind: "attack", desc: "造成 6 点伤害并施加 5 层「灾厄」。", desc_en: "Deal 6 damage and apply 5 Doom.", effects: { damage: 6, doom: 5 } },
      { name: "镭光射线", name_en: "Radium Ray", cost: 1, kind: "attack", desc: "造成 6 点伤害并施加 5 层「灾厄」。", desc_en: "Deal 6 damage and apply 5 Doom.", effects: { damage: 6, doom: 5 } },
      { name: "铅板屏障", name_en: "Lead Shield", cost: 1, kind: "utility", desc: "获得 8 点格挡并给予 1 层虚弱。", desc_en: "Gain 8 Block and apply 1 Weak.", effects: { block: 8, weak: 1 } },
      { name: "铅板屏障", name_en: "Lead Shield", cost: 1, kind: "utility", desc: "获得 8 点格挡。", desc_en: "Gain 8 Block.", effects: { block: 8 } },
      { name: "临界埋葬", name_en: "Critical Bury", cost: 2, kind: "burst", desc: "造成 22 点伤害并施加 12 层灾厄；若目标灾厄 ≥ 剩余生命，立刻处决！", desc_en: "Deal 22 damage + 12 Doom; executes instantly if Doom >= HP!", effects: { damage: 22, doom: 12 }, specialRule: "doom_bury" },
      { name: "幽蓝鬼火", name_en: "Radium Wisp", cost: 0, kind: "utility", desc: "消耗：获得 +1⚡ 能量并对目标施加 8 层灾厄。", desc_en: "Exhaust: Gain +1 Energy and apply 8 Doom.", effects: { energy: 1, doom: 8 }, exhaust: true },
    ],
    classDraftPool: [
      { name: "衰变连锁", name_en: "Decay Wave", cost: 1, kind: "burst", desc: "对全体敌人造成 8 点伤害并施加 10 层「灾厄」！", desc_en: "Deal 8 AoE damage and apply 10 Doom to ALL enemies!", effects: { aoe_damage: 8, doom: 10 }, specialRule: "doom_aoe" },
      { name: "半衰期催化", name_en: "Half-Life Catalyst", cost: 1, kind: "buff", desc: "令目标身上的「灾厄」与灼烧层数直接翻倍！", desc_en: "DOUBLE the target's Doom and Burn stacks!", effects: { doom: 4 }, specialRule: "doom_double" },
      { name: "同位素爆燃", name_en: "Isotope Flare", cost: 1, kind: "attack", desc: "造成 9 点伤害、附加 5 层灼烧与 6 层灾厄。", desc_en: "Deal 9 damage, apply 5 Burn & 6 Doom.", effects: { damage: 9, burn: 5, doom: 6 } },
      { name: "辐射帷幕", name_en: "Veil of Decay", cost: 1, kind: "attack", desc: "造成 10 点伤害；下一张爆发/虚无牌费用变为 0⚡！", desc_en: "Deal 10 damage. Next Burst/Ethereal card costs 0⚡!", effects: { damage: 10 }, specialRule: "next_burst_free" },
      { name: "裂变处决", name_en: "Fission Burial", cost: 3, kind: "burst", desc: "造成 38 点毁灭伤害，若目标灾厄 ≥ 生命立刻秒杀！", desc_en: "Deal 38 damage; triggers instant Doom execution!", effects: { damage: 38, doom: 15 }, specialRule: "doom_bury" },
      { name: "提纯冥想", name_en: "Purify", cost: 1, kind: "utility", desc: "回复 10 点生命、净化所有减益并抽 1 张牌（消耗）。", desc_en: "Heal 10 HP, cleanse all debuffs, draw 1 (Exhaust).", effects: { heal: 10, cleanse: 99, draw: 1 }, exhaust: true },
    ],
  },

  summon: {
    archetype: "summon",
    title: "构装召唤学派",
    title_en: "Construct Summoner",
    mechanicTag: "召唤构装体承伤 · 协同击掌 · 碎骨反击",
    mechanicTag_en: "Summon Companion · Sync AoE · Guard Tank",
    tagline: "在身旁召唤可成长的机械构装体并肩作战——它替你吸收伤害，并随你的指令横扫千军！",
    tagline_en: "Summon a growing pixel Construct beside you to absorb hits and unleash devastating synced attacks!",
    accent: "#e879f9",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(232, 121, 249, 0.34), rgba(147, 51, 234, 0.16) 52%, transparent 74%), linear-gradient(135deg, #211026 0%, #14111e 56%, #261428 100%)",
    baseHp: 74,
    summonName: "维特鲁威构装手",
    summonName_en: "Vitruvian Construct",
    startingRelic: {
      id: "class_phylactery",
      name: "缚魂发条命匣",
      name_en: "Clockwork Phylactery",
      icon: "⚙️",
      desc: "职业初始遗物：每回合开始自动「召唤 +3」机械构装体生命，替你抵挡敌方攻击！",
      desc_en: "Starter Relic: Summon +3 Construct HP at the start of every turn to tank enemy hits!",
    },
    starterCards: [
      { name: "构装重拳", name_en: "Construct Punch", cost: 1, kind: "attack", desc: "构装体造成 8 点伤害，并「召唤 +2」。", desc_en: "Construct deals 8 damage and Summons +2.", effects: { damage: 8, summon: 2 }, specialRule: "summon_strike" },
      { name: "构装重拳", name_en: "Construct Punch", cost: 1, kind: "attack", desc: "构装体造成 8 点伤害，并「召唤 +2」。", desc_en: "Construct deals 8 damage and Summons +2.", effects: { damage: 8, summon: 2 }, specialRule: "summon_strike" },
      { name: "构装护卫", name_en: "Construct Guard", cost: 1, kind: "utility", desc: "「召唤 +6」并获得 7 点格挡！", desc_en: "Summon +6 Construct HP and gain 7 Block!", effects: { block: 7, summon: 6 }, specialRule: "summon_guard" },
      { name: "构装护卫", name_en: "Construct Guard", cost: 1, kind: "utility", desc: "「召唤 +6」并获得 7 点格挡！", desc_en: "Summon +6 Construct HP and gain 7 Block!", effects: { block: 7, summon: 6 }, specialRule: "summon_guard" },
      { name: "紧追不放", name_en: "Relentless", cost: 1, kind: "attack", desc: "构装体造成 7 点伤害并立刻「召唤 +5」！", desc_en: "Construct deals 7 damage and Summons +5!", effects: { damage: 7, summon: 5 }, specialRule: "summon_strike" },
      { name: "机械击掌", name_en: "High Five", cost: 2, kind: "burst", desc: "构装体对全体敌人造成 13 点伤害并施加 2 层易伤！", desc_en: "Construct deals 13 AoE damage and applies 2 Vulnerable!", effects: { aoe_damage: 13, vulnerable: 2 }, specialRule: "summon_aoe" },
    ],
    classDraftPool: [
      { name: "构装碎骨", name_en: "Bone Crush", cost: 1, kind: "burst", desc: "若构装体存活，对全体敌人造成 11 点伤害并获得 11 点格挡！", desc_en: "If Construct is alive, deal 11 AoE damage & gain 11 Block!", effects: { aoe_damage: 11, block: 11 }, specialRule: "summon_bone_crush" },
      { name: "发条猛晃", name_en: "Frenzied Slam", cost: 1, kind: "attack", desc: "造成 7 点伤害；本回合每打过 1 张攻击牌额外多打 1 段！", desc_en: "Deal 7 damage +1 extra hit per Attack played this turn!", effects: { damage: 7 }, specialRule: "attack_combo" },
      { name: "灵魂灌注", name_en: "Soul Infusion", cost: 1, kind: "utility", desc: "「召唤 +8」并抽 2 张牌。", desc_en: "Summon +8 Construct HP and draw 2 cards.", effects: { summon: 8, draw: 2 }, specialRule: "summon_guard" },
      { name: "工坊鬼火", name_en: "Workshop Wisp", cost: 0, kind: "utility", desc: "消耗：立刻获得 +2⚡ 能量并「召唤 +4」。", desc_en: "Exhaust: Gain +2 Energy and Summon +4.", effects: { energy: 2, summon: 4 }, exhaust: true },
      { name: "重盾猛击", name_en: "Body Slam", cost: 1, kind: "attack", desc: "造成等同于你当前格挡值的伤害。", desc_en: "Deal damage equal to your current Block.", effects: { damage: 1 }, specialRule: "body_slam" },
      { name: "双倍回响", name_en: "Double Tap", cost: 1, kind: "buff", desc: "本回合打出的下一张牌连续触发两次！", desc_en: "Your next card this turn triggers TWICE!", effects: {}, specialRule: "echo_next" },
    ],
  },

  cipher: {
    archetype: "cipher",
    title: "灵魂演算学派",
    title_en: "Soul & Cipher Engine",
    mechanicTag: "0 费灵魂抽牌 · 消耗叠伤 · 无限超频",
    mechanicTag_en: "0-Cost Souls · Exhaust Scaling · Overclock",
    tagline: "用算法编织 0 费「灵感灵魂」填满牌库，疯狂过牌并借助每次消耗引爆无尽连锁！",
    tagline_en: "Weave 0-cost Astral Souls into your deck, cycle infinitely, and scale massive hits from every Exhaust!",
    accent: "#38bdf8",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(56, 189, 248, 0.34), rgba(37, 99, 235, 0.14) 52%, transparent 74%), linear-gradient(135deg, #0d1626 0%, #10121e 56%, #131c2e 100%)",
    baseHp: 78,
    startingRelic: {
      id: "class_enigma",
      name: "恩尼格玛转子",
      name_en: "Enigma Rotor",
      icon: "🔐",
      desc: "职业初始遗物：开局向抽牌堆注入 2 张「0⚡ 灵感灵魂（抽 2）」；每打 1 张 0 费牌获得 3 点格挡。",
      desc_en: "Starter Relic: Shuffle 2 0-cost Astral Souls into draw pile; 0-cost cards grant 3 Block.",
    },
    starterCards: [
      { name: "脉冲打击", name_en: "Cipher Strike", cost: 1, kind: "attack", desc: "造成 7 点伤害。", desc_en: "Deal 7 damage.", effects: { damage: 7 } },
      { name: "脉冲打击", name_en: "Cipher Strike", cost: 1, kind: "attack", desc: "造成 7 点伤害。", desc_en: "Deal 7 damage.", effects: { damage: 7 } },
      { name: "校验护盾", name_en: "Parity Guard", cost: 1, kind: "utility", desc: "获得 7 点格挡。", desc_en: "Gain 7 Block.", effects: { block: 7 } },
      { name: "校验护盾", name_en: "Parity Guard", cost: 1, kind: "utility", desc: "获得 7 点格挡。", desc_en: "Gain 7 Block.", effects: { block: 7 } },
      { name: "灵感切断", name_en: "Sever", cost: 2, kind: "burst", desc: "造成 14 点伤害，并将 1 张「0⚡灵感灵魂」加入手牌与抽牌堆！", desc_en: "Deal 14 damage; add 0-cost Astral Souls to hand & draw pile!", effects: { damage: 14 }, specialRule: "add_souls" },
      { name: "亡魂牵引", name_en: "Soul Tether", cost: 1, kind: "attack", desc: "造成 6 点伤害；本场战斗每消耗过 1 张牌额外造成 +5 点伤害！", desc_en: "Deal 6 damage +5 for EVERY card Exhausted this combat!", effects: { damage: 6 }, specialRule: "exhaust_scaling" },
    ],
    classDraftPool: [
      { name: "鬼火超频", name_en: "Overclock Wisp", cost: 0, kind: "utility", desc: "消耗：获得 +2⚡ 能量并抽 2 张牌！", desc_en: "Exhaust: Gain +2 Energy and draw 2 cards!", effects: { energy: 2, draw: 2 }, exhaust: true },
      { name: "图灵行军", name_en: "Turing March", cost: 1, kind: "burst", desc: "造成 8 点伤害；本回合每抽到 1 张牌额外造成 +4 点伤害！", desc_en: "Deal 8 damage +4 for every card drawn this turn!", effects: { damage: 8 }, specialRule: "draw_scaling" },
      { name: "刺破帷幕", name_en: "Pierce the Veil", cost: 1, kind: "attack", desc: "造成 11 点伤害；下一张爆发/虚无牌费用变为 0⚡！", desc_en: "Deal 11 damage. Next Burst/Ethereal card costs 0⚡!", effects: { damage: 11 }, specialRule: "next_burst_free" },
      { name: "零费愤怒", name_en: "Zero-Cost Anger", cost: 0, kind: "attack", desc: "造成 7 点伤害，并将 1 张复制品加入弃牌堆。", desc_en: "Deal 7 damage. Add a copy to discard pile.", effects: { damage: 7 }, specialRule: "anger" },
      { name: "飞剑算法", name_en: "Algorithm Boomerang", cost: 1, kind: "attack", desc: "随机对敌人造成 5 点伤害 3 次。", desc_en: "Deal 5 damage to random enemies 3 times.", effects: { damage: 5, hits: 3 }, specialRule: "boomerang" },
      { name: "双倍回响", name_en: "Double Tap", cost: 1, kind: "buff", desc: "本回合打出的下一张牌连续触发两次！", desc_en: "Your next card this turn triggers TWICE!", effects: {}, specialRule: "echo_next" },
    ],
  },
};

export function resolveUrClassProfile(card: CollectionCard): UrClassProfile {
  const id = (card.entity.id || card.card_key || "").toLowerCase();
  const role = `${card.entity.role || ""} ${card.entity.role_en || ""}`.toLowerCase();
  if (id.includes("curie") || /化学|医|生物|chem|bio|med/.test(role)) return UR_CLASS_PROFILES.doom;
  if (id.includes("davinci") || id.includes("mozart") || id.includes("libai") || /艺|画|诗|乐|作家|历史|art|music|poet/.test(role)) {
    return UR_CLASS_PROFILES.summon;
  }
  if (id.includes("turing") || id.includes("shannon") || id.includes("lovelace") || /计算|算法|信息|软件|computer|algorithm|ai/.test(role)) {
    return UR_CLASS_PROFILES.cipher;
  }
  return UR_CLASS_PROFILES.gravity;
}

export function urLevelUpCost(level: number): number {
  return 5 + Math.max(0, level - 1) * 3;
}

export function computeUrEffectiveMaxHp(
  champion: CollectionCard,
  urLevel: number,
  buffs: CollectionBuffs,
): number {
  const cls = resolveUrClassProfile(champion);
  const starMult = 1 + Math.max(0, champion.stars) * 0.15;
  const lvMult = 1 + Math.max(0, urLevel - 1) * 0.04;
  const collMult = 1 + (buffs.hp_pct || 0) / 100;
  return Math.round(cls.baseHp * starMult * lvMult * collMult);
}

export const POTION_CATALOG: Omit<SpirePotion, "uid">[] = [
  { id: "fire", name: "火焰药水", name_en: "Fire Potion", icon: "🔥", desc: "对锁定目标造成 24 点火焰伤害。", desc_en: "Deal 24 fire damage to target enemy." },
  { id: "block", name: "铁壁药水", name_en: "Block Potion", icon: "🧪", desc: "立刻获得 15 点格挡。", desc_en: "Gain 15 Block immediately." },
  { id: "strength", name: "狂暴药水", name_en: "Strength Potion", icon: "💪", desc: "本场战斗获得 +3 力量。", desc_en: "Gain +3 Strength for this combat." },
  { id: "energy", name: "星能药水", name_en: "Energy Potion", icon: "⚡", desc: "本回合立刻获得 +2 能量。", desc_en: "Gain +2 Energy this turn." },
  { id: "swift", name: "迅捷药水", name_en: "Swift Potion", icon: "🌪️", desc: "立刻抽取 3 张牌。", desc_en: "Draw 3 cards immediately." },
  { id: "heal", name: "生命甘露", name_en: "Regen Elixir", icon: "❤️", desc: "立刻回复 24 点生命值。", desc_en: "Restore 24 HP immediately." },
];

function makeRandomPotion(): SpirePotion {
  const tpl = POTION_CATALOG[Math.floor(Math.random() * POTION_CATALOG.length)];
  return { ...tpl, uid: nextUid("pot") };
}

export const RUN_RELIC_POOL: SpireRelic[] = [
  { id: "barricade", name: "黑曜壁垒", name_en: "Obsidian Barricade", icon: "🛡️", desc: "回合结束时保留 50% 剩余格挡至下回合。", desc_en: "Retain 50% of unused Block into next turn." },
  { id: "eternal_ember", name: "永恒余烬", name_en: "Eternal Ember", icon: "🔥", desc: "敌人身上的灼烧不再衰减，且每回合追加 +1 灼烧。", desc_en: "Enemy Burn never decays and gains +1 stack each turn." },
  { id: "clockwork", name: "怀表发条", name_en: "Clockwork Spring", icon: "⏱️", desc: "每逢偶数回合额外获得 +1 点能量。", desc_en: "Gain +1 Energy on every even turn." },
  { id: "hourglass", name: "星辰沙漏", name_en: "Starlight Hourglass", icon: "⏳", desc: "每回合抽牌数永久 +1。", desc_en: "Draw +1 additional card every turn." },
  { id: "prism", name: "锐利棱镜", name_en: "Sharp Prism", icon: "💎", desc: "每场战斗开始时获得 +3 力量。", desc_en: "Start every combat with +3 Strength." },
  { id: "vuln_lens", name: "易伤透镜", name_en: "Vulnerability Lens", icon: "🔎", desc: "每当你施加易伤时，立刻抽 1 张牌。", desc_en: "Whenever you apply Vulnerable, draw 1 card." },
  { id: "quantum_aegis", name: "量子护符", name_en: "Quantum Aegis", icon: "⚛️", desc: "每打出一张 ≥2 费技能，获得 7 点格挡。", desc_en: "Whenever you play a 2+ cost card, gain 7 Block." },
  { id: "chalice", name: "生命圣杯", name_en: "Vitality Chalice", icon: "🏆", desc: "每场战斗胜利后回复 12 点生命。", desc_en: "Heal 12 HP after every battle victory." },
  { id: "chain_spark", name: "链式火花", name_en: "Chain Spark", icon: "⚡", desc: "每回合首次攻击对全体敌人追加 6 点溅射伤害。", desc_en: "Your first attack each turn deals +6 AoE damage." },
  { id: "prophet_scroll", name: "先知卷轴", name_en: "Prophet Scroll", icon: "📜", desc: "每场战斗第 1 回合获得 +1 能量与 12 点格挡。", desc_en: "Gain +1 Energy and 12 Block on Turn 1." },
  { id: "iron_resolve", name: "钢铁意志", name_en: "Iron Resolve", icon: "⚙️", desc: "每打出一张攻击/爆发牌，获得 3 点格挡。", desc_en: "Gain 3 Block whenever you play an Attack or Burst card." },
  { id: "echo_bell", name: "余音共鸣", name_en: "Echoing Bell", icon: "🔔", desc: "每场战斗每打出第 5 张牌，该牌自动触发两次！", desc_en: "Every 5th card played in combat triggers twice!" },
  { id: "royal_pillow", name: "皇家枕头", name_en: "Regal Pillow", icon: "🛏️", desc: "在营火休整时额外多回复 18 点生命。", desc_en: "Heal an additional 18 HP whenever you Rest at a Campfire." },
  { id: "gold_idol", name: "黄金神像", name_en: "Golden Idol", icon: "🗿", desc: "每场战斗胜利后获得的金币额外 +30%。", desc_en: "Gain +30% extra Gold from every combat victory." },
];

export const DRAFT_COMBO_CARDS: Omit<SpireDeckCard, "uid">[] = [
  { name: "愤怒", name_en: "Anger", cost: 0, kind: "attack", desc: "造成 7 点伤害，并将 1 张此牌的复制品加入弃牌堆。", desc_en: "Deal 7 damage. Add a copy to discard pile.", effects: { damage: 7 }, specialRule: "anger" },
  { name: "飞剑回旋镖", name_en: "Sword Boomerang", cost: 1, kind: "attack", desc: "随机对敌人造成 4 点伤害 3 次。", desc_en: "Deal 4 damage to random enemies 3 times.", effects: { damage: 4, hits: 3 }, specialRule: "boomerang" },
  { name: "突破横扫", name_en: "Breakthrough", cost: 1, kind: "burst", desc: "失去 2 点生命，对所有敌人造成 14 点群体伤害！", desc_en: "Lose 2 HP. Deal 14 AoE damage to ALL enemies!", effects: { aoe_damage: 14 }, specialRule: "blood_aoe" },
  { name: "肾上腺素", name_en: "Adrenaline", cost: 0, kind: "utility", desc: "获得 +2 能量并抽 2 张牌（消耗）。", desc_en: "Gain +2 Energy and draw 2 cards. Exhaust.", effects: { energy: 2, draw: 2 }, exhaust: true },
  { name: "重盾猛击", name_en: "Body Slam", cost: 1, kind: "attack", desc: "造成等同于你当前格挡值的伤害。", desc_en: "Deal damage equal to your current Block.", effects: { damage: 1 }, specialRule: "body_slam" },
  { name: "灵感爆发", name_en: "Limit Break", cost: 1, kind: "buff", desc: "本场战斗永久获得 +4 力量。", desc_en: "Gain +4 Strength for this combat.", effects: {}, specialRule: "gain_strength" },
  { name: "双倍回响", name_en: "Double Tap", cost: 1, kind: "buff", desc: "本回合你打出的下一张牌将连续生效两次！", desc_en: "Your next card played this turn triggers TWICE!", effects: {}, specialRule: "echo_next" },
  { name: "破甲重锤", name_en: "Sunder", cost: 2, kind: "burst", desc: "造成 24 点穿甲伤害；若击杀目标，立刻返还 +2 能量。", desc_en: "Deal 24 piercing damage. If lethal, gain +2 Energy.", effects: { damage: 24, pierce: true }, specialRule: "sunder" },
];

export const ALL_COMPENDIUM_MONSTERS = [
  { name: "噬尸蛞蝓", name_en: "Corpse Slug", tier: "normal" as const, glyph: "🐌" },
  { name: "酸液史莱姆", name_en: "Acid Slime", tier: "normal" as const, glyph: "🟢" },
  { name: "迷雾织影", name_en: "Mist Weaver", tier: "normal" as const, glyph: "👁️" },
  { name: "焦土炼金师", name_en: "Cinder Alchemist", tier: "normal" as const, glyph: "🔥" },
  { name: "发条仲裁者", name_en: "Clockwork Arbiter", tier: "normal" as const, glyph: "⚙️" },
  { name: "链锤巨像", name_en: "Flail Golem", tier: "elite" as const, glyph: "⛓️" },
  { name: "幽灵骑士", name_en: "Spectral Knight", tier: "elite" as const, glyph: "⚔️" },
  { name: "熵增巨像", name_en: "Entropy Colossus", tier: "boss" as const, glyph: "👑" },
  { name: "巴别塔幽影", name_en: "Phantom of Babel", tier: "boss" as const, glyph: "🏛️" },
  { name: "时间吞噬者", name_en: "Chronos Devourer", tier: "boss" as const, glyph: "⌛" },
];

function hasRelic(relics: SpireRelic[], id: string): boolean {
  return relics.some((r) => r.id === id);
}

function pickRandomUnownedRelic(owned: SpireRelic[]): SpireRelic | undefined {
  const pool = RUN_RELIC_POOL.filter((r) => !hasRelic(owned, r.id));
  if (pool.length === 0) return undefined;
  return pool[Math.floor(Math.random() * pool.length)];
}

function buildEnemyIntent(enemy: SpireEnemy, floor: number, loop: number): EnemyIntent {
  const floorInLoop = ((floor - 1) % 30) + 1;
  const dmgScale = Math.pow(1.38, loop) * (1 + (floorInLoop - 1) * 0.068);
  const step = enemy.intentStep % 4;
  const isBoss = enemy.tier === "boss";
  const isElite = enemy.tier === "elite";
  const baseAtk = (isBoss ? 14 : isElite ? 11 : 7.5) * dmgScale;

  if (step === 0) {
    const val = Math.max(5, Math.round(baseAtk));
    return { type: "attack", value: val, label: `攻击 ${val}`, label_en: `Attack ${val}` };
  }
  if (step === 1) {
    if (isBoss || isElite || enemy.name_en.toLowerCase().includes("slug")) {
      const hits = isBoss ? 3 : 2;
      const perHit = Math.max(3, Math.round((baseAtk * 1.1) / hits));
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

export function spawnEncounter(floor: number, forcedTier?: "normal" | "elite" | "boss"): SpireEnemy[] {
  const loop = Math.floor((floor - 1) / 30);
  const floorInLoop = ((floor - 1) % 30) + 1;
  const hpScale = Math.pow(1.58, loop) * (1 + (floorInLoop - 1) * 0.11);
  const tier = forcedTier || (floor % 10 === 0 ? "boss" : floor % 5 === 0 ? "elite" : "normal");

  const normals = ALL_COMPENDIUM_MONSTERS.filter((m) => m.tier === "normal");
  const elites = ALL_COMPENDIUM_MONSTERS.filter((m) => m.tier === "elite");
  const bosses = ALL_COMPENDIUM_MONSTERS.filter((m) => m.tier === "boss");

  const makeOne = (
    tpl: { name: string; name_en: string; glyph: string },
    t: "normal" | "elite" | "boss",
    baseHp: number,
    idx: number,
  ): SpireEnemy => {
    const maxHp = Math.max(20, Math.round(baseHp * hpScale));
    const e: SpireEnemy = {
      id: nextUid("enemy"),
      name: loop > 0 ? `${tpl.name} +${loop}` : tpl.name,
      name_en: loop > 0 ? `${tpl.name_en} +${loop}` : tpl.name_en,
      tier: t,
      glyph: tpl.glyph,
      hp: maxHp,
      maxHp,
      block: loop >= 2 ? Math.round(12 * loop) : 0,
      strength: loop >= 1 ? loop * 2 : 0,
      weak: 0,
      vulnerable: 0,
      burn: 0,
      doom: 0,
      intent: { type: "attack", value: 8, label: "攻击 8", label_en: "Attack 8" },
      intentStep: idx % 3,
    };
    e.intent = buildEnemyIntent(e, floor, loop);
    return e;
  };

  if (tier === "boss") {
    const bossIdx = Math.max(0, Math.floor((floor - 1) / 10)) % bosses.length;
    return [makeOne(bosses[bossIdx], "boss", 116, 0)];
  }
  if (tier === "elite") {
    if (floor >= 12 && Math.random() < 0.45) {
      return [makeOne(elites[0], "elite", 58, 0), makeOne(elites[1], "elite", 52, 1)];
    }
    const eliteTpl = elites[Math.floor(Math.random() * elites.length)];
    return [makeOne(eliteTpl, "elite", 76, 0)];
  }
  const count = floor >= 2 && (floor % 2 === 0 || Math.random() < 0.45) ? 2 : 1;
  const list: SpireEnemy[] = [];
  const startIdx = Math.floor(Math.random() * normals.length);
  for (let i = 0; i < count; i++) {
    const tpl = normals[(startIdx + i * 2) % normals.length];
    list.push(makeOne(tpl, "normal", count === 2 ? 28 : 42, i));
  }
  return list;
}

export function generateActMap(act: number): SpireMapNode[] {
  const nodes: SpireMapNode[] = [];
  const byRow: SpireMapNode[][] = [];

  for (let row = 1; row <= 10; row++) {
    const rowNodes: SpireMapNode[] = [];
    if (row === 10) {
      rowNodes.push({ id: `a${act}_r10_c1`, row: 10, col: 1, type: "boss", nextIds: [] });
    } else {
      for (let col = 0; col < 3; col++) {
        let type: MapNodeType = "combat";
        if (row === 1) type = "combat";
        else if (row === 5) type = col === 1 ? "treasure" : col === 0 ? "campfire" : "shop";
        else if (row === 9) type = "campfire";
        else if (row === 3 || row === 7) {
          const choices: MapNodeType[] = ["elite", "event", "combat"];
          type = choices[(col + act + row) % choices.length];
        } else if (row === 4 || row === 8) {
          const choices: MapNodeType[] = ["shop", "event", "combat"];
          type = choices[(col + row) % choices.length];
        } else {
          const r = Math.random();
          type = r < 0.42 ? "combat" : r < 0.68 ? "event" : r < 0.84 && row >= 3 ? "elite" : "shop";
        }
        rowNodes.push({ id: `a${act}_r${row}_c${col}`, row, col, type, nextIds: [] });
      }
    }
    byRow.push(rowNodes);
    nodes.push(...rowNodes);
  }

  for (let r = 0; r < byRow.length - 1; r++) {
    const cur = byRow[r];
    const nxt = byRow[r + 1];
    if (nxt.length === 1) {
      for (const n of cur) n.nextIds = [nxt[0].id];
    } else {
      for (const n of cur) {
        const targets = new Set<string>([nxt[n.col].id]);
        if (n.col > 0 && Math.random() < 0.55) targets.add(nxt[n.col - 1].id);
        if (n.col < 2 && Math.random() < 0.55) targets.add(nxt[n.col + 1].id);
        if (targets.size === 1) targets.add(nxt[n.col === 1 ? (Math.random() < 0.5 ? 0 : 2) : 1].id);
        n.nextIds = [...targets];
      }
    }
  }

  return nodes;
}

export function getSelectableMapNodeIds(state: SpireRunState): Set<string> {
  if (state.currentMapRow === 0 || !state.currentNodeId) {
    return new Set(state.mapNodes.filter((n) => n.row === 1).map((n) => n.id));
  }
  const cur = state.mapNodes.find((n) => n.id === state.currentNodeId);
  return new Set(cur?.nextIds || []);
}

function buildNeowOptions(): NeowOption[] {
  return [
    {
      id: "neow_relic",
      icon: "🎁",
      title: "星穹遗物箱",
      title_en: "Astral Relic Capsule",
      desc: "立刻获得 1 件随机强力局内遗物。",
      desc_en: "Obtain 1 random Run Relic immediately.",
      tone: "gold",
    },
    {
      id: "neow_forge",
      icon: "⚒️",
      title: "先知锻造",
      title_en: "Prophet's Forge",
      desc: "立刻随机强化牌库中 2 张初始技能卡（+30% 数值）并获赠 1 瓶火焰药水。",
      desc_en: "Upgrade 2 random starter cards (+30% power) and gain a Fire Potion.",
      tone: "normal",
    },
    {
      id: "neow_pact",
      icon: "🩸",
      title: "深渊契约（高风险高回报）",
      title_en: "Abyssal Pact (High Risk)",
      desc: "失去 12 点生命，换取 +150 金币、1 张职业稀有牌与 1 件随机遗物！",
      desc_en: "Lose 12 HP to gain +150 Gold, 1 rare class card, and 1 random Relic!",
      tone: "risk",
    },
  ];
}

function buildClassDraftPool(state: SpireRunState): Omit<SpireDeckCard, "uid">[] {
  return [...state.classProfile.classDraftPool, ...DRAFT_COMBO_CARDS];
}

function buildShopInventory(state: SpireRunState): ShopInventory {
  const pool = buildClassDraftPool(state);
  const cardChoices = shuffle(pool).slice(0, 4).map((tpl) => ({
    card: { ...tpl, uid: nextUid("shop_c"), ownerName: state.champion.entity.name },
    price: tpl.kind === "burst" || tpl.cost === 0 ? 75 : 55,
    sold: false,
  }));
  const unowned = shuffle(RUN_RELIC_POOL.filter((r) => !hasRelic(state.relics, r.id))).slice(0, 2);
  const relics = unowned.map((relic, idx) => ({ relic, price: 135 + idx * 25, sold: false }));
  const potions = [makeRandomPotion(), makeRandomPotion()].map((potion) => ({ potion, price: 45, sold: false }));
  return { cards: cardChoices, relics, potions, removalPrice: 75, removalUsed: false };
}

const MYSTERY_EVENTS: Omit<SpireEventData, "resultText">[] = [
  {
    id: "ancient_forge",
    icon: "⚒️",
    title: "古老星穹铁匠铺",
    title_en: "Ancient Astral Forge",
    story: "余烬未熄的锻炉中悬浮着文明的铭文锤。你可以献出少量活力换取双倍锻造，或静坐片刻恢复生机。",
    story_en: "An ancient hammer floats above glowing embers. Sacrifice vitality to forge two cards, or rest by the warmth.",
    options: [
      { id: "forge_two", label: "献血双锻", label_en: "Blood-Forge 2 Cards", hint: "失去 10 生命，随机强化 2 张卡牌（+30%）", hint_en: "Lose 10 HP, upgrade 2 random cards (+30%)", tone: "risk" },
      { id: "forge_heal", label: "烤火休整", label_en: "Warm by the Hearth", hint: "回复 22 点生命值", hint_en: "Restore 22 HP", tone: "normal" },
    ],
  },
  {
    id: "golden_idol_event",
    icon: "🗿",
    title: "暗港黄金神像",
    title_en: "Idol of the Sunken Port",
    story: "石台上立着一尊散发金辉的古文明神像，底座机关隐隐作响。",
    story_en: "A radiant golden idol rests atop a pressure plate humming with ancient traps.",
    options: [
      { id: "take_idol", label: "夺走神像", label_en: "Snatch the Idol", hint: "获得 +110 金币，但触发陷阱失去 12 生命", hint_en: "Gain +110 Gold, take 12 trap damage", tone: "risk" },
      { id: "pray_idol", label: "虔诚致敬", label_en: "Pay Respects", hint: "安全获得 +45 金币与 1 瓶随机药水", hint_en: "Safely gain +45 Gold and 1 random Potion", tone: "gold" },
    ],
  },
  {
    id: "alchemist_cauldron",
    icon: "🧪",
    title: "炼金术士的秘药坩埚",
    title_en: "Alchemist's Cauldron",
    story: "冒泡的幽绿坩埚旁摆着一排空水晶瓶，你可以灌装战备药水，或直接饮下一口提升体魄上限。",
    story_en: "A bubbling emerald cauldron offers combat elixirs or a permanent boost to vitality.",
    options: [
      { id: "brew_potions", label: "灌装战备药水", label_en: "Bottle Potions", hint: "获得 2 瓶随机战斗药水（填满药水栏）", hint_en: "Gain up to 2 random Potions", tone: "gold" },
      { id: "drink_elixir", label: "饮下生命原液", label_en: "Drink Vitality Draught", hint: "生命上限 +12 并立刻回复 18 HP", hint_en: "Max HP +12 and heal 18 HP", tone: "normal" },
    ],
  },
  {
    id: "civilization_mirror",
    icon: "🪞",
    title: "文明折射之镜",
    title_en: "Mirror of Civilization",
    story: "镜面映照出你最锋利的记忆——触碰它即可复制一张王牌，或者打碎镜面提取神秘遗物。",
    story_en: "The mirror reflects your sharpest tactics — duplicate a strong card or shatter it for a relic.",
    options: [
      { id: "mirror_dup", label: "复制最强爆发牌", label_en: "Duplicate Best Burst Card", hint: "将牌库中最强 1 张高费技能复制并加入牌库", hint_en: "Duplicate your strongest burst card into deck", tone: "gold" },
      { id: "mirror_relic", label: "击碎魔镜夺宝", label_en: "Shatter for Relic", hint: "失去 14 生命，获得 1 件随机遗物", hint_en: "Lose 14 HP, gain 1 random Relic", tone: "risk" },
    ],
  },
  {
    id: "forgotten_shrine",
    icon: "⛩️",
    title: "遗忘星穹圣坛",
    title_en: "Forgotten Astral Shrine",
    story: "风沙掩埋的圣坛上刻着一行铭文：『舍弃冗余者得轻盈，倾囊献祭者获奇珍』。",
    story_en: "The shrine reads: 'Shed excess for speed, or offer gold for wonders.'",
    options: [
      { id: "shrine_purge", label: "净化 1 张基础牌", label_en: "Purge 1 Weak Card", hint: "自动移除牌库中 1 张未升级基础牌，精简牌组", hint_en: "Remove 1 un-upgraded starter card to slim your deck", tone: "normal" },
      { id: "shrine_gold_relic", label: "献祭 70 金币求遗物", label_en: "Offer 70G for Relic", hint: "花费 70 金币（不足则改为回满 30 HP），获得 1 件遗物", hint_en: "Spend 70G for a random Relic (or heal 30 HP if short)", tone: "gold" },
    ],
  },
];

function drawCards(
  drawPile: SpireDeckCard[],
  discardPile: SpireDeckCard[],
  hand: SpireDeckCard[],
  count: number,
): { drawPile: SpireDeckCard[]; discardPile: SpireDeckCard[]; hand: SpireDeckCard[]; drawnCount: number } {
  let d = [...drawPile];
  let disc = [...discardPile];
  const h = [...hand];
  let drawnCount = 0;
  for (let i = 0; i < count; i++) {
    if (h.length >= 9) break;
    if (d.length === 0) {
      if (disc.length === 0) break;
      d = shuffle(disc);
      disc = [];
    }
    const next = d.shift();
    if (next) {
      h.push(next);
      drawnCount += 1;
    }
  }
  return { drawPile: d, discardPile: disc, hand: h, drawnCount };
}

function startCombatForFloor(
  base: SpireRunState,
  floor: number,
  tier: "normal" | "elite" | "boss",
): SpireRunState {
  const loop = Math.floor((floor - 1) / 30);
  const enemies = spawnEncounter(floor, tier);
  const relics = base.relics;

  const strength = hasRelic(relics, "prism") ? 3 : 0;
  const block = hasRelic(relics, "prophet_scroll") ? 12 : 0;
  const energy = base.maxEnergy + (hasRelic(relics, "prophet_scroll") ? 1 : 0);

  // Class Starting Relic Turn-1 Triggers!
  let summonHp = 0;
  let summonMaxHp = 0;
  if (hasRelic(relics, "class_phylactery")) {
    summonHp = 6;
    summonMaxHp = 18;
  }
  for (const e of enemies) {
    if (hasRelic(relics, "class_apple")) e.vulnerable += 2;
    if (hasRelic(relics, "class_radium")) e.doom += 5;
  }

  let initialDraw = shuffle([...base.deck]);
  if (hasRelic(relics, "class_enigma")) {
    initialDraw.push(makeSoulCard(), makeSoulCard());
    initialDraw = shuffle(initialDraw);
  }
  if (loop >= 2) {
    for (let c = 0; c < Math.min(3, loop - 1); c++) initialDraw.push(makeVoidStaticCard());
    initialDraw = shuffle(initialDraw);
  }

  const drawCount = 5 + (hasRelic(relics, "hourglass") ? 1 : 0);
  const drawn = drawCards(initialDraw, [], [], drawCount);

  return {
    ...base,
    phase: "combat",
    floor,
    loop,
    turn: 1,
    currentEncounterTier: tier,
    cardsPlayedThisCombat: 0,
    cardsPlayedThisTurn: 0,
    attacksPlayedThisTurn: 0,
    cardsDrawnThisTurn: drawn.drawnCount,
    exhaustedThisCombat: 0,
    firstAttackDoneThisTurn: false,
    nextBurstFree: false,
    echoNextCount: 0,
    summonHp,
    summonMaxHp,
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
    spoils: null,
    combatLog: [`第 ${floor} 层${tier === "boss" ? "首领战" : tier === "elite" ? "精英战" : "遭遇战"}打响！`],
    lastEvent: "start",
  };
}

const DEFAULT_BUFFS: CollectionBuffs = {
  n_count: 0,
  r_count: 0,
  sr_count: 0,
  ssr_count: 0,
  ur_count: 1,
  hp_pct: 0,
  atk_pct: 0,
  block_pct: 0,
  gold_pct: 0,
};

export function startSpireRun(
  champion: CollectionCard,
  opts?: { urLevel?: number; collectionBuffs?: CollectionBuffs },
): SpireRunState {
  const urLevel = Math.max(1, opts?.urLevel ?? 1);
  const buffs = opts?.collectionBuffs || DEFAULT_BUFFS;
  const cls = resolveUrClassProfile(champion);

  const maxHp = computeUrEffectiveMaxHp(champion, urLevel, buffs);
  const starMult = 1 + Math.max(0, champion.stars) * 0.15;
  const lvPowerMult = 1 + (urLevel - 1) * 0.03;
  const atkMult = starMult * lvPowerMult * (1 + (buffs.atk_pct || 0) / 100);
  const blkMult = starMult * lvPowerMult * (1 + (buffs.block_pct || 0) / 100);
  const ownerName = champion.entity.name;

  // Build bespoke 8-card UR Starter Deck: 6 Class Core Cards + Hero's own Signature Normal & Special!
  const deck: SpireDeckCard[] = cls.starterCards.map((tpl) => ({
    ...tpl,
    uid: nextUid("cls"),
    ownerKey: champion.card_key,
    ownerName,
    ownerRarity: "UR",
    effects: scaleCardNumbers(tpl.effects, atkMult, blkMult),
  }));

  if (champion.entity.skills?.normal) {
    const n = champion.entity.skills.normal;
    deck.push({
      uid: nextUid("sig_n"),
      ownerKey: champion.card_key,
      ownerName,
      ownerRarity: "UR",
      name: n.name,
      name_en: n.name_en || n.name,
      cost: n.cost ?? 1,
      kind: (n.kind as SpireDeckCard["kind"]) || "attack",
      desc: n.desc || "",
      desc_en: n.desc_en || n.desc || "",
      effects: scaleCardNumbers(n.effects || { damage: 9 }, atkMult, blkMult),
    });
  }
  if (champion.entity.skills?.special) {
    const s = champion.entity.skills.special;
    deck.push({
      uid: nextUid("sig_s"),
      ownerKey: champion.card_key,
      ownerName,
      ownerRarity: "UR",
      name: s.name,
      name_en: s.name_en || s.name,
      cost: s.cost ?? 2,
      kind: (s.kind as SpireDeckCard["kind"]) || "burst",
      desc: s.desc || "",
      desc_en: s.desc_en || s.desc || "",
      effects: scaleCardNumbers(s.effects || { damage: 18 }, atkMult, blkMult),
    });
  }

  return {
    phase: "neow",
    act: 1,
    floor: 0,
    loop: 0,
    turn: 1,
    totalTurns: 0,
    cardsPlayedThisCombat: 0,
    cardsPlayedThisTurn: 0,
    attacksPlayedThisTurn: 0,
    cardsDrawnThisTurn: 0,
    exhaustedThisCombat: 0,
    firstAttackDoneThisTurn: false,
    nextBurstFree: false,
    echoNextCount: 0,
    champion,
    championLevel: urLevel,
    classProfile: cls,
    collectionBuffs: buffs,
    summonHp: 0,
    summonMaxHp: 0,
    hp: maxHp,
    maxHp,
    gold: Math.round(99 * (1 + (buffs.gold_pct || 0) / 100)),
    potions: [makeRandomPotion()],
    maxPotions: 3,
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
    relics: [{ ...cls.startingRelic, sourceHero: ownerName }],
    mapNodes: generateActMap(1),
    currentMapRow: 0,
    currentNodeId: null,
    currentEncounterTier: "normal",
    neowOptions: buildNeowOptions(),
    spoils: null,
    shop: null,
    activeEvent: null,
    treasure: null,
    enemies: [],
    selectedEnemyId: "",
    combatLog: [],
    lastEvent: "start",
  };
}

export function effectiveCardCost(card: SpireDeckCard, state: SpireRunState): number {
  if (state.nextBurstFree && (card.kind === "burst" || card.ethereal)) return 0;
  return card.cost;
}

export function previewCardDamage(
  baseDamage: number,
  state: SpireRunState,
  target: SpireEnemy | undefined,
  card?: SpireDeckCard,
): { value: number; tone: "normal" | "buff" | "debuff" } {
  let raw = baseDamage;
  if (card?.specialRule === "draw_scaling") raw += state.cardsDrawnThisTurn * 4;
  if (card?.specialRule === "exhaust_scaling") raw += state.exhaustedThisCombat * 5;
  if (card?.specialRule === "body_slam") raw = Math.max(1, state.block);

  let val = raw + state.strength;
  if (state.weak > 0) val = Math.floor(val * 0.75);
  if (target && target.vulnerable > 0) val = Math.floor(val * 1.5);
  val = Math.max(0, val);
  const tone = val > baseDamage ? "buff" : val < baseDamage ? "debuff" : "normal";
  return { value: val, tone };
}

export function chooseNeowBlessing(state: SpireRunState, optionId: string): SpireRunState {
  const next: SpireRunState = {
    ...state,
    deck: state.deck.map((c) => ({ ...c, effects: { ...c.effects } })),
    relics: [...state.relics],
    potions: [...state.potions],
    phase: "map",
  };
  if (optionId === "neow_relic") {
    const rel = pickRandomUnownedRelic(next.relics);
    if (rel) next.relics.push(rel);
  } else if (optionId === "neow_forge") {
    const upgradable = shuffle(next.deck.filter((c) => !c.upgraded)).slice(0, 2);
    for (const c of upgradable) {
      c.upgraded = true;
      c.name = `${c.name}+`;
      c.name_en = `${c.name_en}+`;
      c.effects = scaleCardNumbers(c.effects, 1.3, 1.3);
    }
    if (next.potions.length < next.maxPotions) {
      next.potions.push({ ...POTION_CATALOG[0], uid: nextUid("pot") });
    }
  } else if (optionId === "neow_pact") {
    next.hp = Math.max(10, next.hp - 12);
    next.gold += 150;
    const pool = next.classProfile.classDraftPool;
    const rareCard = pool[Math.floor(Math.random() * pool.length)];
    next.deck.push({ ...rareCard, uid: nextUid("neow_c"), ownerName: next.champion.entity.name });
    const rel = pickRandomUnownedRelic(next.relics);
    if (rel) next.relics.push(rel);
  }
  return next;
}

export function enterMapNode(state: SpireRunState, nodeId: string): SpireRunState {
  const allowed = getSelectableMapNodeIds(state);
  if (!allowed.has(nodeId)) return state;
  const target = state.mapNodes.find((n) => n.id === nodeId);
  if (!target) return state;

  const nextFloor = state.floor + 1;
  const nextLoop = Math.floor((Math.max(1, nextFloor) - 1) / 30);
  const updatedNodes = state.mapNodes.map((n) => (n.id === nodeId ? { ...n, visited: true } : n));
  const base: SpireRunState = {
    ...state,
    floor: nextFloor,
    loop: nextLoop,
    mapNodes: updatedNodes,
    currentMapRow: target.row,
    currentNodeId: target.id,
    spoils: null,
    shop: null,
    activeEvent: null,
    treasure: null,
  };

  if (target.type === "combat" || target.type === "elite" || target.type === "boss") {
    return startCombatForFloor(base, nextFloor, target.type === "combat" ? "normal" : target.type);
  }
  if (target.type === "campfire") return { ...base, phase: "campfire" };
  if (target.type === "shop") return { ...base, phase: "shop", shop: buildShopInventory(base) };
  if (target.type === "treasure") {
    return {
      ...base,
      phase: "treasure",
      treasure: {
        opened: false,
        gold: Math.round((45 + Math.floor(Math.random() * 30)) * (1 + (base.collectionBuffs.gold_pct || 0) / 100)),
        relic: pickRandomUnownedRelic(base.relics),
        potion: Math.random() < 0.7 ? makeRandomPotion() : undefined,
      },
    };
  }
  const ev = MYSTERY_EVENTS[Math.floor(Math.random() * MYSTERY_EVENTS.length)];
  return { ...base, phase: "event", activeEvent: { ...ev } };
}

export function returnToMapOrNextAct(state: SpireRunState): SpireRunState {
  if (state.currentMapRow >= 10) {
    const nextAct = state.act + 1;
    const heal = Math.round((state.maxHp - state.hp) * 0.45);
    return {
      ...state,
      act: nextAct,
      hp: Math.min(state.maxHp, state.hp + heal),
      mapNodes: generateActMap(nextAct),
      currentMapRow: 0,
      currentNodeId: null,
      spoils: null,
      shop: null,
      activeEvent: null,
      treasure: null,
      phase: "map",
    };
  }
  return { ...state, spoils: null, shop: null, activeEvent: null, treasure: null, phase: "map" };
}

function buildBattleSpoils(state: SpireRunState): BattleSpoils {
  const tier = state.currentEncounterTier;
  let gold = tier === "boss" ? 85 : tier === "elite" ? 44 : 20 + Math.floor(Math.random() * 10);
  gold = Math.round(gold * (1 + (state.collectionBuffs.gold_pct || 0) / 100));
  if (hasRelic(state.relics, "gold_idol")) gold = Math.round(gold * 1.3);

  const dropPotionChance = tier === "boss" ? 1 : tier === "elite" ? 0.85 : 0.48;
  const potion = Math.random() < dropPotionChance ? makeRandomPotion() : undefined;
  const relic = tier === "boss" || tier === "elite" ? pickRandomUnownedRelic(state.relics) : undefined;
  const classPicks = shuffle(state.classProfile.classDraftPool).slice(0, 2);
  const neutralPick = DRAFT_COMBO_CARDS[Math.floor(Math.random() * DRAFT_COMBO_CARDS.length)];
  const cardChoices = [...classPicks, neutralPick].map((tpl) => ({
    ...tpl,
    uid: nextUid("draft"),
    ownerName: state.champion.entity.name,
  }));

  return {
    gold,
    goldClaimed: false,
    potion,
    potionClaimed: false,
    relic,
    relicClaimed: false,
    cardChoices,
    cardPicked: false,
  };
}

function finalizeVictory(next: SpireRunState): SpireRunState {
  let healAfter = hasRelic(next.relics, "chalice") ? 12 : 0;
  healAfter = Math.round(healAfter * (1 + (next.collectionBuffs.gold_pct || 0) / 100));
  next.hp = Math.min(next.maxHp, next.hp + healAfter);
  next.totalTurns += next.turn;
  next.phase = "reward";
  next.spoils = buildBattleSpoils(next);
  next.lastEvent = "win";
  next.combatLog.unshift(`第 ${next.floor} 层胜利！`);
  return next;
}

export function playSpireCard(state: SpireRunState, cardUid: string): SpireRunState {
  if (state.phase !== "combat") return state;
  const idx = state.hand.findIndex((c) => c.uid === cardUid);
  if (idx < 0) return state;
  const card = state.hand[idx];
  const actualCost = effectiveCardCost(card, state);
  if (actualCost > state.energy) return state;

  const consumedFreeBurst = state.nextBurstFree && (card.kind === "burst" || card.ethereal);

  const next: SpireRunState = {
    ...state,
    energy: state.energy - actualCost,
    cardsPlayedThisCombat: state.cardsPlayedThisCombat + 1,
    cardsPlayedThisTurn: state.cardsPlayedThisTurn + 1,
    nextBurstFree: consumedFreeBurst ? false : state.nextBurstFree,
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
    next.exhaustedThisCombat += 1;
  } else {
    next.discardPile.push(card);
  }

  // Class Starting Relic reactions!
  if (hasRelic(next.relics, "class_apple") && next.cardsPlayedThisTurn === 3) {
    const d = drawCards(next.drawPile, next.discardPile, next.hand, 1);
    next.drawPile = d.drawPile;
    next.discardPile = d.discardPile;
    next.hand = d.hand;
    next.cardsDrawnThisTurn += d.drawnCount;
  }
  if (hasRelic(next.relics, "class_enigma") && actualCost === 0) {
    next.block += 3;
  }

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

  if (actualCost >= 2 && hasRelic(next.relics, "quantum_aegis")) next.block += 7;
  if ((card.kind === "attack" || card.kind === "burst") && hasRelic(next.relics, "iron_resolve")) next.block += 3;

  const dealToEnemy = (enemy: SpireEnemy, baseDmg: number, pierce: boolean, refCard?: SpireDeckCard) => {
    const { value } = previewCardDamage(baseDmg, next, enemy, refCard);
    let dmg = value;
    if (!pierce && enemy.block > 0) {
      const absorbed = Math.min(enemy.block, dmg);
      enemy.block -= absorbed;
      dmg -= absorbed;
    }
    enemy.hp = Math.max(0, enemy.hp - dmg);
    return dmg;
  };

  const addSummon = (amount: number) => {
    if (amount <= 0) return;
    next.summonHp += amount;
    next.summonMaxHp = Math.max(next.summonMaxHp, next.summonHp, 12);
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
    if (card.specialRule === "anger") next.discardPile.push({ ...card, uid: nextUid("anger") });
    if (card.specialRule === "blood_aoe") next.hp = Math.max(1, next.hp - 2);
    if (card.specialRule === "gain_strength") next.strength += card.upgraded ? 6 : 4;
    if (card.specialRule === "echo_next") next.echoNextCount += 1;
    if (card.specialRule === "next_burst_free") next.nextBurstFree = true;
    if (card.specialRule === "add_souls") {
      if (next.hand.length < 9) next.hand.push(makeSoulCard());
      next.drawPile = shuffle([...next.drawPile, makeSoulCard()]);
    }
    if (eff.summon) addSummon(eff.summon);

    if (card.specialRule === "summon_bone_crush") {
      if (next.summonHp > 0) {
        let tot = 0;
        for (const e of alive) tot += dealToEnemy(e, eff.aoe_damage || 11, false);
        next.block += eff.block || 11;
        next.combatLog.unshift(`${card.name} 协同横扫 ${tot} 伤并获 ${eff.block || 11} 盾！`);
        next.lastEvent = "hit";
      } else {
        addSummon(5);
        next.combatLog.unshift("构装体尚未就绪，紧急召唤 +5 生命！");
      }
      continue;
    }

    if (card.specialRule === "boomerang") {
      const hits = eff.hits || 3;
      let total = 0;
      for (let h = 0; h < hits; h++) {
        const pool = next.enemies.filter((e) => e.hp > 0);
        if (pool.length === 0) break;
        const pick = pool[Math.floor(Math.random() * pool.length)];
        total += dealToEnemy(pick, eff.damage || 4, false);
      }
      next.attacksPlayedThisTurn += 1;
      next.combatLog.unshift(`${card.name} 连续弹射造成 ${total} 点伤害！`);
      next.lastEvent = "hit";
    } else if (card.specialRule === "attack_combo") {
      const hits = 1 + next.attacksPlayedThisTurn;
      let total = 0;
      for (let h = 0; h < hits; h++) {
        if (target.hp <= 0) break;
        total += dealToEnemy(target, eff.damage || 6, false);
      }
      next.attacksPlayedThisTurn += 1;
      next.combatLog.unshift(`${card.name} 触发 ${hits} 连击，造成 ${total} 点伤害！`);
      next.lastEvent = "hit";
    } else {
      const hits = eff.hits || 1;
      const isAttack = Boolean(eff.damage || eff.aoe_damage || card.specialRule === "body_slam");
      if ((eff.damage || card.specialRule === "body_slam") && target) {
        let totalDealt = 0;
        for (let h = 0; h < hits; h++) {
          if (target.hp <= 0) break;
          totalDealt += dealToEnemy(target, eff.damage || 1, Boolean(eff.pierce), card);
        }
        if (card.specialRule === "sunder" && target.hp <= 0) next.energy += 2;
        next.combatLog.unshift(`${card.name} 对 ${target.name} 造成 ${totalDealt} 点伤害`);
        next.lastEvent = "hit";
      }
      if (eff.aoe_damage) {
        let totalDealt = 0;
        for (let h = 0; h < hits; h++) {
          for (const e of alive) {
            if (e.hp > 0) totalDealt += dealToEnemy(e, eff.aoe_damage, Boolean(eff.pierce), card);
          }
        }
        next.combatLog.unshift(`${card.name} 对全体造成 ${totalDealt} 点伤害`);
        next.lastEvent = "hit";
      }
      if (isAttack) {
        next.attacksPlayedThisTurn += 1;
        if (!next.firstAttackDoneThisTurn) {
          next.firstAttackDoneThisTurn = true;
          if (hasRelic(next.relics, "chain_spark")) {
            for (const e of next.enemies) if (e.hp > 0) dealToEnemy(e, 6, false);
          }
        }
      }
    }

    if (eff.block) {
      next.block += eff.block;
      if (next.lastEvent !== "hit") next.lastEvent = "block";
    }
    if (eff.heal) {
      const hAmt = Math.round(eff.heal * (1 + (next.collectionBuffs.gold_pct || 0) / 100));
      next.hp = Math.min(next.maxHp, next.hp + hAmt);
    }
    if (eff.energy) next.energy += eff.energy;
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
    const applyTargets = eff.aoe_damage || card.specialRule === "doom_aoe"
      ? livingAfter
      : target && target.hp > 0
        ? [target]
        : [];
    for (const t of applyTargets) {
      if (eff.weak) t.weak += eff.weak;
      if (eff.vulnerable) {
        t.vulnerable += eff.vulnerable;
        if (hasRelic(next.relics, "vuln_lens")) {
          const d = drawCards(next.drawPile, next.discardPile, next.hand, 1);
          next.drawPile = d.drawPile;
          next.discardPile = d.discardPile;
          next.hand = d.hand;
          next.cardsDrawnThisTurn += d.drawnCount;
        }
      }
      if (card.specialRule === "double_debuff") {
        t.vulnerable = Math.min(99, t.vulnerable * 2);
        t.weak = Math.min(99, t.weak * 2);
      }
      if (eff.burn) t.burn += eff.burn;
      if (eff.doom) t.doom += eff.doom;
      if (card.specialRule === "double_burn") t.burn = Math.min(999, t.burn * 2);
      if (card.specialRule === "doom_double") {
        t.doom = Math.min(999, t.doom * 2);
        t.burn = Math.min(999, t.burn * 2);
      }
      // STS2 Necrobinder Doom Execution trigger!
      if (t.doom > 0 && t.doom >= t.hp) {
        t.hp = 0;
        next.combatLog.unshift(`☢️ 临界灾厄触发！瞬间处决 ${t.name}！`);
        next.lastEvent = "hit";
      }
    }

    if (eff.draw) {
      const d = drawCards(next.drawPile, next.discardPile, next.hand, eff.draw);
      next.drawPile = d.drawPile;
      next.discardPile = d.discardPile;
      next.hand = d.hand;
      next.cardsDrawnThisTurn += d.drawnCount;
    }
  }

  next.combatLog = next.combatLog.slice(0, 6);
  const remaining = next.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) return finalizeVictory(next);
  if (!remaining.some((e) => e.id === next.selectedEnemyId)) next.selectedEnemyId = remaining[0].id;
  return next;
}

export function drinkSpirePotion(state: SpireRunState, potionUid: string): SpireRunState {
  if (state.phase !== "combat") return state;
  const idx = state.potions.findIndex((p) => p.uid === potionUid);
  if (idx < 0) return state;
  const pot = state.potions[idx];
  const next: SpireRunState = {
    ...state,
    potions: state.potions.filter((_, i) => i !== idx),
    enemies: state.enemies.map((e) => ({ ...e })),
    combatLog: [...state.combatLog],
  };

  if (pot.id === "fire") {
    const target = next.enemies.find((e) => e.id === next.selectedEnemyId && e.hp > 0) || next.enemies.find((e) => e.hp > 0);
    if (target) {
      let dmg = 24;
      if (target.block > 0) {
        const ab = Math.min(target.block, dmg);
        target.block -= ab;
        dmg -= ab;
      }
      target.hp = Math.max(0, target.hp - dmg);
      next.combatLog.unshift(`🔥 火焰药水轰击 ${target.name} 24 点伤害！`);
      next.lastEvent = "hit";
    }
  } else if (pot.id === "block") {
    next.block += 15;
    next.combatLog.unshift("🧪 铁壁药水：获得 15 点格挡！");
    next.lastEvent = "block";
  } else if (pot.id === "strength") {
    next.strength += 3;
    next.combatLog.unshift("💪 狂暴药水：本场战斗力量 +3！");
  } else if (pot.id === "energy") {
    next.energy += 2;
    next.combatLog.unshift("⚡ 星能药水：能量 +2！");
  } else if (pot.id === "swift") {
    const drawn = drawCards(next.drawPile, next.discardPile, next.hand, 3);
    next.drawPile = drawn.drawPile;
    next.discardPile = drawn.discardPile;
    next.hand = drawn.hand;
    next.cardsDrawnThisTurn += drawn.drawnCount;
    next.combatLog.unshift("🌪️ 迅捷药水：抽取 3 张牌！");
  } else if (pot.id === "heal") {
    next.hp = Math.min(next.maxHp, next.hp + 24);
    next.combatLog.unshift("❤️ 生命甘露：回复 24 点生命！");
  }

  const remaining = next.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) return finalizeVictory(next);
  if (!remaining.some((e) => e.id === next.selectedEnemyId)) next.selectedEnemyId = remaining[0].id;
  return next;
}

export function discardHandForEnemyTurn(state: SpireRunState): SpireRunState {
  if (state.phase !== "combat") return state;
  const toExhaust = state.hand.filter((c) => c.ethereal);
  const toDiscard = state.hand.filter((c) => !c.ethereal);
  return {
    ...state,
    exhaustPile: [...state.exhaustPile, ...toExhaust],
    exhaustedThisCombat: state.exhaustedThisCombat + toExhaust.length,
    discardPile: [...state.discardPile, ...toDiscard],
    hand: [],
    lastEvent: "enemy",
  };
}

export function resolveSingleEnemyTurn(
  state: SpireRunState,
  enemyIndex: number,
): { next: SpireRunState; outcome: EnemyStepOutcome | null } {
  if (state.phase !== "combat") return { next: state, outcome: null };
  const enemies = state.enemies.map((e) => ({ ...e }));
  const e = enemies[enemyIndex];
  if (!e || e.hp <= 0) return { next: state, outcome: null };

  const next: SpireRunState = {
    ...state,
    enemies,
    combatLog: [...state.combatLog],
  };

  // Doom execution check at start of enemy turn
  if (e.doom > 0 && e.doom >= e.hp) {
    e.hp = 0;
    next.combatLog.unshift(`☢️ ${e.name} 因临界灾厄直接坍缩！`);
    return {
      next,
      outcome: { enemyId: e.id, enemyName: e.name, intentType: e.intent.type, hpLoss: 0, blocked: 0, summonAbsorbed: 0, burnDmg: 0, doomExecuted: true, diedToBurn: false },
    };
  }

  let burnDmg = 0;
  if (e.burn > 0) {
    burnDmg = e.burn;
    e.hp = Math.max(0, e.hp - e.burn);
    next.combatLog.unshift(`${e.name} 受到 ${e.burn} 点灼烧伤害`);
    e.burn = hasRelic(next.relics, "eternal_ember") ? e.burn + 1 : Math.max(0, e.burn - 1);
    if (e.hp <= 0) {
      return {
        next,
        outcome: { enemyId: e.id, enemyName: e.name, intentType: e.intent.type, hpLoss: 0, blocked: 0, summonAbsorbed: 0, burnDmg, doomExecuted: false, diedToBurn: true },
      };
    }
  }

  e.block = 0;
  const intent = e.intent;
  const calcEnemyHit = (raw: number) => {
    let dmg = raw + e.strength;
    if (e.weak > 0) dmg = Math.floor(dmg * 0.75);
    if (next.vulnerable > 0) dmg = Math.floor(dmg * 1.5);
    return Math.max(1, dmg);
  };

  let hpLoss = 0;
  let blocked = 0;
  let summonAbsorbed = 0;

  const absorbHit = (dmg: number) => {
    let rem = dmg;
    if (next.block > 0) {
      const ab = Math.min(next.block, rem);
      next.block -= ab;
      blocked += ab;
      rem -= ab;
    }
    // Active Summon Construct tanks damage BEFORE hero HP!
    if (rem > 0 && next.summonHp > 0) {
      const sab = Math.min(next.summonHp, rem);
      next.summonHp -= sab;
      summonAbsorbed += sab;
      rem -= sab;
    }
    if (rem > 0) {
      next.hp = Math.max(0, next.hp - rem);
      hpLoss += rem;
    }
  };

  if (intent.type === "attack" || intent.type === "debuff") {
    absorbHit(calcEnemyHit(intent.value));
    if (intent.type === "debuff") {
      next.weak += 1;
      next.vulnerable += 1;
    }
    next.combatLog.unshift(`${e.name} 攻击：损失 ${hpLoss} 生命${summonAbsorbed > 0 ? `（构装体承伤 ${summonAbsorbed}）` : ""}`);
  } else if (intent.type === "multi") {
    const hits = intent.hits || 2;
    for (let h = 0; h < hits; h++) absorbHit(calcEnemyHit(intent.value));
    next.combatLog.unshift(`${e.name} 多段连击损失 ${hpLoss} 生命`);
  } else if (intent.type === "block") {
    e.block += intent.value;
    next.combatLog.unshift(`${e.name} 构筑了 ${intent.value} 点护盾`);
  } else if (intent.type === "buff") {
    e.strength += intent.value;
    next.combatLog.unshift(`${e.name} 蓄力获得 +${intent.value} 力量`);
  }

  if (next.loop >= 1 && next.turn % 2 === 0) e.strength += next.loop * 2;
  e.weak = Math.max(0, e.weak - 1);
  e.vulnerable = Math.max(0, e.vulnerable - 1);
  e.intentStep += 1;
  e.intent = buildEnemyIntent(e, next.floor, next.loop);
  next.combatLog = next.combatLog.slice(0, 6);

  return {
    next,
    outcome: { enemyId: e.id, enemyName: e.name, intentType: intent.type, hpLoss, blocked, summonAbsorbed, burnDmg, doomExecuted: false, diedToBurn: false },
  };
}

export function finishEnemyTurnAndDraw(state: SpireRunState): SpireRunState {
  const remaining = state.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) return finalizeVictory({ ...state, combatLog: [...state.combatLog] });
  if (state.hp <= 0) {
    return { ...state, totalTurns: state.totalTurns + state.turn, phase: "defeat", lastEvent: "lose" };
  }

  const next: SpireRunState = {
    ...state,
    enemies: state.enemies.map((e) => ({ ...e })),
    turn: state.turn + 1,
    cardsPlayedThisTurn: 0,
    attacksPlayedThisTurn: 0,
    firstAttackDoneThisTurn: false,
    nextBurstFree: false,
    echoNextCount: 0,
    weak: Math.max(0, state.weak - 1),
    vulnerable: Math.max(0, state.vulnerable - 1),
  };

  next.block = hasRelic(next.relics, "barricade") ? Math.floor(next.block * 0.5) : 0;
  if (hasRelic(next.relics, "class_phylactery")) {
    next.summonHp += 3;
    next.summonMaxHp = Math.max(next.summonMaxHp, next.summonHp, 12);
  }
  if (hasRelic(next.relics, "class_radium")) {
    for (const e of next.enemies) {
      if (e.hp > 0) {
        e.doom += 5;
        if (e.doom >= e.hp) e.hp = 0;
      }
    }
  }
  if (next.enemies.every((e) => e.hp <= 0)) return finalizeVictory(next);

  next.energy = next.maxEnergy + (hasRelic(next.relics, "clockwork") && next.turn % 2 === 0 ? 1 : 0);
  const drawCount = 5 + (hasRelic(next.relics, "hourglass") ? 1 : 0);
  const drawn = drawCards(next.drawPile, next.discardPile, [], drawCount);
  next.drawPile = drawn.drawPile;
  next.discardPile = drawn.discardPile;
  next.hand = drawn.hand;
  next.cardsDrawnThisTurn = drawn.drawnCount;
  if (!next.enemies.some((e) => e.id === next.selectedEnemyId && e.hp > 0)) {
    next.selectedEnemyId = next.enemies.find((e) => e.hp > 0)?.id || "";
  }
  return next;
}

export function claimSpoilItem(
  state: SpireRunState,
  action: "gold" | "potion" | "relic" | "card" | "skip_card",
  cardUid?: string,
): SpireRunState {
  if (!state.spoils) return state;
  const spoils: BattleSpoils = { ...state.spoils };
  const next: SpireRunState = {
    ...state,
    deck: [...state.deck],
    relics: [...state.relics],
    potions: [...state.potions],
    spoils,
  };

  if (action === "gold" && !spoils.goldClaimed) {
    next.gold += spoils.gold;
    spoils.goldClaimed = true;
  } else if (action === "potion" && spoils.potion && !spoils.potionClaimed && next.potions.length < next.maxPotions) {
    next.potions.push(spoils.potion);
    spoils.potionClaimed = true;
  } else if (action === "relic" && spoils.relic && !spoils.relicClaimed) {
    if (!hasRelic(next.relics, spoils.relic.id)) next.relics.push(spoils.relic);
    spoils.relicClaimed = true;
  } else if (action === "card" && !spoils.cardPicked && cardUid) {
    const picked = spoils.cardChoices.find((c) => c.uid === cardUid);
    if (picked) {
      next.deck.push({ ...picked, uid: nextUid("draft") });
      spoils.cardPicked = true;
    }
  } else if (action === "skip_card" && !spoils.cardPicked) {
    next.gold += 15;
    spoils.cardPicked = true;
  }
  return next;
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
    const bonus = hasRelic(next.relics, "royal_pillow") ? 18 : 0;
    next.hp = Math.min(next.maxHp, next.hp + Math.round(next.maxHp * 0.35) + bonus);
  } else if (action === "upgrade" && upgradeCardUid) {
    const target = next.deck.find((c) => c.uid === upgradeCardUid);
    if (target && !target.upgraded) {
      target.upgraded = true;
      target.name = `${target.name}+`;
      target.name_en = `${target.name_en}+`;
      target.effects = scaleCardNumbers(target.effects, 1.3, 1.3);
    }
  }
  return returnToMapOrNextAct(next);
}

export function buyShopItem(
  state: SpireRunState,
  kind: "card" | "relic" | "potion" | "remove",
  indexOrUid: number | string,
): SpireRunState {
  if (!state.shop) return state;
  const shop: ShopInventory = {
    cards: state.shop.cards.map((c) => ({ ...c })),
    relics: state.shop.relics.map((r) => ({ ...r })),
    potions: state.shop.potions.map((p) => ({ ...p })),
    removalPrice: state.shop.removalPrice,
    removalUsed: state.shop.removalUsed,
  };
  const next: SpireRunState = {
    ...state,
    deck: [...state.deck],
    relics: [...state.relics],
    potions: [...state.potions],
    shop,
  };

  if (kind === "card" && typeof indexOrUid === "number") {
    const item = shop.cards[indexOrUid];
    if (item && !item.sold && next.gold >= item.price) {
      next.gold -= item.price;
      item.sold = true;
      next.deck.push({ ...item.card, uid: nextUid("bought") });
    }
  } else if (kind === "relic" && typeof indexOrUid === "number") {
    const item = shop.relics[indexOrUid];
    if (item && !item.sold && next.gold >= item.price) {
      next.gold -= item.price;
      item.sold = true;
      if (!hasRelic(next.relics, item.relic.id)) next.relics.push(item.relic);
    }
  } else if (kind === "potion" && typeof indexOrUid === "number") {
    const item = shop.potions[indexOrUid];
    if (item && !item.sold && next.gold >= item.price && next.potions.length < next.maxPotions) {
      next.gold -= item.price;
      item.sold = true;
      next.potions.push(item.potion);
    }
  } else if (kind === "remove" && typeof indexOrUid === "string") {
    if (!shop.removalUsed && next.gold >= shop.removalPrice && next.deck.length > 3) {
      next.gold -= shop.removalPrice;
      shop.removalUsed = true;
      next.deck = next.deck.filter((c) => c.uid !== indexOrUid);
    }
  }
  return next;
}

export function resolveEventChoice(state: SpireRunState, optionId: string): SpireRunState {
  if (!state.activeEvent) return state;
  const next: SpireRunState = {
    ...state,
    deck: state.deck.map((c) => ({ ...c, effects: { ...c.effects } })),
    relics: [...state.relics],
    potions: [...state.potions],
    activeEvent: { ...state.activeEvent },
  };

  let res = "";
  if (optionId === "forge_two") {
    next.hp = Math.max(1, next.hp - 10);
    const list = shuffle(next.deck.filter((c) => !c.upgraded)).slice(0, 2);
    for (const c of list) {
      c.upgraded = true;
      c.name = `${c.name}+`;
      c.name_en = `${c.name_en}+`;
      c.effects = scaleCardNumbers(c.effects, 1.3, 1.3);
    }
    res = `献出 10 点生命，成功锻造强化了 ${list.length} 张技能卡！`;
  } else if (optionId === "forge_heal") {
    next.hp = Math.min(next.maxHp, next.hp + 22);
    res = "在余烬旁休整片刻，回复了 22 点生命。";
  } else if (optionId === "take_idol") {
    next.hp = Math.max(1, next.hp - 12);
    next.gold += 110;
    res = "夺下黄金神像！获得 +110 金币，但被石箭擦伤失去 12 点生命。";
  } else if (optionId === "pray_idol") {
    next.gold += 45;
    if (next.potions.length < next.maxPotions) next.potions.push(makeRandomPotion());
    res = "古神像赐予你 +45 金币与 1 瓶战斗药水。";
  } else if (optionId === "brew_potions") {
    let added = 0;
    while (added < 2 && next.potions.length < next.maxPotions) {
      next.potions.push(makeRandomPotion());
      added += 1;
    }
    res = added > 0 ? `成功灌装了 ${added} 瓶战备药水！` : "药水栏已满，顺手收集了 35 金币。";
    if (added === 0) next.gold += 35;
  } else if (optionId === "drink_elixir") {
    next.maxHp += 12;
    next.hp = Math.min(next.maxHp, next.hp + 18);
    res = "生命原液涌入体内：生命上限 +12，并回复 18 HP！";
  } else if (optionId === "mirror_dup") {
    const best = [...next.deck].sort((a, b) => b.cost - a.cost)[0];
    if (best) next.deck.push({ ...best, uid: nextUid("mirror") });
    res = best ? `魔镜成功复制了「${best.name}」并加入你的牌库！` : "魔镜静默无声。";
  } else if (optionId === "mirror_relic") {
    next.hp = Math.max(1, next.hp - 14);
    const rel = pickRandomUnownedRelic(next.relics);
    if (rel) next.relics.push(rel);
    res = rel ? `承受 14 点反噬，从镜中夺得遗物「${rel.name}」！` : "承受 14 点反噬，拾获 +90 金币。";
    if (!rel) next.gold += 90;
  } else if (optionId === "shrine_purge") {
    const weak = next.deck.find((c) => !c.upgraded && c.cost <= 1) || next.deck[0];
    if (weak && next.deck.length > 3) {
      next.deck = next.deck.filter((c) => c.uid !== weak.uid);
      res = `圣坛净化了「${weak.name}」，你的牌组抽牌循环更加丝滑！`;
    } else {
      res = "牌库已极致精简，圣坛为你回复 15 HP。";
      next.hp = Math.min(next.maxHp, next.hp + 15);
    }
  } else if (optionId === "shrine_gold_relic") {
    if (next.gold >= 70) {
      next.gold -= 70;
      const rel = pickRandomUnownedRelic(next.relics);
      if (rel) next.relics.push(rel);
      res = rel ? `献祭 70 金币，圣坛赐予你「${rel.name}」！` : "圣坛赐予你生命上限 +15。";
      if (!rel) next.maxHp += 15;
    } else {
      next.hp = Math.min(next.maxHp, next.hp + 30);
      res = "金币不足 70，圣坛慈悲地为你回复了 30 点生命。";
    }
  }

  next.activeEvent!.resultText = res;
  return next;
}

export function openTreasureChest(state: SpireRunState): SpireRunState {
  if (!state.treasure || state.treasure.opened) return state;
  const t = { ...state.treasure, opened: true };
  const next: SpireRunState = {
    ...state,
    gold: state.gold + t.gold,
    relics: [...state.relics],
    potions: [...state.potions],
    treasure: t,
  };
  if (t.relic && !hasRelic(next.relics, t.relic.id)) next.relics.push(t.relic);
  if (t.potion && next.potions.length < next.maxPotions) next.potions.push(t.potion);
  return next;
}
