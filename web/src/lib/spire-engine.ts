/**
 * Pure TypeScript Slay-the-Spire 2 inspired Endless Spire Engine (Hardcore STS2 Balance & Mechanics Edition):
 *   - Authentic 10-Card Starter Decks (4 Strikes, 4 Defends, 2 Signature Class/Hero Starters)
 *   - STS2 Ascension Levels 0–10 (EliteSwarm, DeadlyEnemies, ToughBosses, Scarcity, Ascender's Bane)
 *   - Bespoke MonsterMoveStateMachine & Innate Monster Powers (Artifact, Plated Armor, Metallicize,
 *     Thorns, Ritual, Enrage, Corrosive Split, 50% Boss Phase Shift, Chronos Time Warp 12)
 *   - Combat Status & Curse Injection (Slimed, Burn, Dazed, Void, Ascender's Bane) + STS2 Card Enchantments
 *   - 12-Row × 7-Column Non-Crossing Winding Spire Act Map with organic cartography coordinates
 */

import type { CardSkill, CardSkillEffects, CollectionCard, Rarity } from "@/components/card-visuals";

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

export type MonsterArchetypeId =
  | "slug"
  | "slime"
  | "eye"
  | "cinder"
  | "clockwork"
  | "golem"
  | "spectral"
  | "colossus"
  | "babel"
  | "chronos";

export interface AscensionTierInfo {
  level: number;
  title: string;
  title_en: string;
  desc: string;
  desc_en: string;
}

export const ASCENSION_TIERS: AscensionTierInfo[] = [
  { level: 0, title: "进阶 0 · 原初尖塔", title_en: "Ascension 0 · Standard", desc: "以《杀戮尖塔 2》机制为灵感：10 张起手牌组、独立怪物行动与固有能力。", desc_en: "Inspired by STS2: 10-card starter decks, distinct monster moves and innate powers." },
  { level: 1, title: "进阶 1 · 精英涌动", title_en: "Ascension 1 · Elite Swarm", desc: "地图上精英房间出现率提升，挑战更高风险与遗物回报。", desc_en: "Elites spawn more frequently across the Spire." },
  { level: 2, title: "进阶 2 · 致命爪牙", title_en: "Ascension 2 · Deadly Foes", desc: "所有普通怪物攻击伤害提升 +15%。", desc_en: "Normal monsters deal +15% more attack damage." },
  { level: 3, title: "进阶 3 · 残酷精英", title_en: "Ascension 3 · Deadly Elites", desc: "精英怪物攻击伤害提升 +20%，且开场自带 10 点护甲。", desc_en: "Elites deal +20% damage and start with +10 Block." },
  { level: 4, title: "进阶 4 · 暴君首领", title_en: "Ascension 4 · Deadly Bosses", desc: "首领攻击伤害提升 +20%，二阶段觉醒更加狂暴。", desc_en: "Bosses deal +20% damage with fiercer Phase 2 awakenings." },
  { level: 5, title: "进阶 5 · 负伤登塔", title_en: "Ascension 5 · Wounded Ascent", desc: "开局仅保有 85% 生命值，且击败幕底首领后仅回复 50% 已损生命。", desc_en: "Start at 85% HP; heal only 50% of missing HP between Acts." },
  { level: 6, title: "进阶 6 · 坚韧魔物", title_en: "Ascension 6 · Tough Enemies", desc: "普通怪物最大生命提升 +18%。", desc_en: "Normal monsters have +18% Max HP." },
  { level: 7, title: "进阶 7 · 钢铁精英", title_en: "Ascension 7 · Tough Elites", desc: "精英最大生命提升 +22%，且固有能力（激怒/金属化）增强。", desc_en: "Elites have +22% Max HP and stronger innate Powers." },
  { level: 8, title: "进阶 8 · 不朽首领", title_en: "Ascension 8 · Tough Bosses", desc: "首领最大生命提升 +25%，并注入更多状态干扰牌。", desc_en: "Bosses have +25% Max HP and inject extra Status cards." },
  { level: 9, title: "进阶 9 · 物资匮乏", title_en: "Ascension 9 · Scarcity", desc: "药水栏位上限减至 2 格，商人所有商品与删牌价格上涨 20%。", desc_en: "Potion slots reduced to 2; Merchant prices +20%." },
  { level: 10, title: "进阶 10 · 进阶之灾", title_en: "Ascension 10 · Ascender's Bane", desc: "开局牌库永久混入不可移除诅咒「进阶之灾」，全体敌方攻血再 +10%！", desc_en: "Start with unremovable Ascender's Bane curse; all foes +10% HP & ATK!" },
];

export const ACT_MAP_TOTAL_ROWS = 12;
const ACT_MAP_COLUMNS = 7;
const MAX_HAND_SIZE = 10;
const BASE_TURN_DRAW_COUNT = 5;
const BURN_END_TURN_DAMAGE = 3;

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

export interface SpireCardEnchantment {
  id: "sharp" | "sturdy" | "swift" | "leech";
  name: string;
  name_en: string;
  icon: string;
  desc: string;
  desc_en: string;
  bonus: number;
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
  /** Normalized cartography coordinates inside 920x720 map viewBox */
  x: number;
  y: number;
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
  | "status_slimed"
  | "status_burn"
  | "status_dazed"
  | "status_void"
  | "ascenders_bane"
  | "void_static";

export interface SpireDeckCard {
  uid: string;
  ownerKey?: string;
  ownerName?: string;
  ownerRarity?: Rarity;
  name: string;
  name_en: string;
  cost: number;
  kind: "attack" | "burst" | "utility" | "buff" | "control" | "status" | "curse";
  desc: string;
  desc_en: string;
  effects: CardSkillEffects & { doom?: number; summon?: number };
  specialRule?: SpireCardSpecialRule;
  enchantment?: SpireCardEnchantment;
  upgraded?: boolean;
  exhaust?: boolean;
  ethereal?: boolean;
  unplayable?: boolean;
  cannotRemove?: boolean;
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

export type StatusCardKind = "slimed" | "burn" | "dazed" | "void";

export interface EnemyIntent {
  type: "attack" | "multi" | "block" | "buff" | "debuff";
  value: number;
  hits?: number;
  secondaryBlock?: number;
  secondaryStrength?: number;
  secondaryWeak?: number;
  secondaryVuln?: number;
  statusCard?: StatusCardKind;
  statusCount?: number;
  moveTitle: string;
  moveTitle_en: string;
  label: string;
  label_en: string;
  banter?: { zh: string; en: string };
}

export interface MonsterPowers {
  artifact: number;
  platedArmor: number;
  metallicize: number;
  thorns: number;
  ritual: number;
  enrage: number;
  corrosiveSplit?: boolean;
  phaseShift?: boolean;
  timeWarpLimit?: number;
  timeWarpCount?: number;
}

export interface SpireEnemy {
  id: string;
  archetypeId: MonsterArchetypeId;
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
  powers: MonsterPowers;
  phaseTriggered?: boolean;
  activeBanter?: { zh: string; en: string } | null;
  intent: EnemyIntent;
  intentStep: number;
}

export interface CombatHitEvent {
  enemyId: string;
  damage: number;
  blocked: number;
  doomKill?: boolean;
}

export interface CardPlayTelemetry {
  cardUid: string;
  cardKind: SpireDeckCard["kind"];
  exhausted: boolean;
  hits: CombatHitEvent[];
  thornsTaken: number;
  enrageTriggeredIds: string[];
  phaseShiftedIds: string[];
  timeWarpTriggered: boolean;
  newlyDrawnUids: string[];
  voidEnergyLost: number;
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
  hitsLanded: number[];
  hpLoss: number;
  blocked: number;
  summonAbsorbed: number;
  burnDmg: number;
  statusAdded?: { kind: StatusCardKind; count: number };
  banter?: { zh: string; en: string };
  doomExecuted: boolean;
  diedToBurn: boolean;
}

export interface SpireRunState {
  phase: SpirePhase;
  ascension: number;
  act: number;
  floor: number;
  loop: number;
  turn: number;
  totalTurns: number;
  cardsPlayedThisCombat: number;
  cardsPlayedThisTurn: number;
  turnForcedEnded: boolean;
  attacksPlayedThisTurn: number;
  cardsDrawnThisTurn: number;
  exhaustedThisCombat: number;
  firstAttackDoneThisTurn: boolean;
  nextBurstFree: boolean;
  echoNextCount: number;
  swiftEnchantUsedUids: string[];
  champion: CollectionCard;
  championLevel: number;
  classProfile: UrClassProfile;
  collectionBuffs: CollectionBuffs;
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
  newlyDealtUids: string[];
  lastPlayTelemetry: CardPlayTelemetry | null;
  lastBurnHandDamage: number;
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

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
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

function updateSpecialCardDescription(description: string, previous: SpireDeckCard["effects"], effects: SpireDeckCard["effects"]): string {
  const suffixes = {
    damage: "(?=\\s*(?:点(?:穿甲)?伤害|点重创|(?:piercing )?damage))",
    aoe_damage: "(?=\\s*(?:点(?:群体)?伤害|(?:AoE )?damage))",
    block: "(?=\\s*(?:点格挡|Block))",
    doom: "(?=\\s*(?:层[「]?灾厄|Doom))",
    burn: "(?=\\s*(?:层灼烧|Burn))",
    summon: "(?=[」]?构装体生命|\\s*Construct HP)",
  } as const;
  let updated = description;
  for (const [key, suffix] of Object.entries(suffixes)) {
    const effect = key as keyof typeof suffixes;
    if (!previous[effect] || previous[effect] === effects[effect]) continue;
    const pattern = new RegExp(`(?<![\\d.])${previous[effect]}${suffix}`, "g");
    updated = updated.replace(pattern, String(effects[effect]));
  }
  // Summon descriptions also use the compact “召唤 +6” / “Summons +5” form.
  if (previous.summon && previous.summon !== effects.summon) {
    updated = updated.replace(new RegExp(`((?:召唤|Summons?) \\+)${previous.summon}(?!\\d)`, "g"), `$1${effects.summon}`);
  }
  return updated;
}

function updateCardEffects<Card extends Omit<SpireDeckCard, "uid">>(card: Card, effects: SpireDeckCard["effects"]): Card {
  const updated = { ...card, effects };
  if (card.unplayable) return updated;
  if (card.specialRule) return {
    ...updated,
    desc: updateSpecialCardDescription(card.desc, card.effects, effects),
    desc_en: updateSpecialCardDescription(card.desc_en, card.effects, effects),
  };
  const lines: { zh: string; en: string }[] = [];
  if (card.exhaust) lines.push({ zh: "消耗", en: "Exhaust" });
  if (card.ethereal) lines.push({ zh: "虚无", en: "Ethereal" });
  const hits = effects.hits || 1;
  if (effects.damage) lines.push({ zh: `造成 ${effects.damage}${hits > 1 ? `×${hits}` : ""} 点伤害`, en: `Deal ${effects.damage}${hits > 1 ? ` × ${hits}` : ""} damage` });
  if (effects.aoe_damage) lines.push({ zh: `对全体造成 ${effects.aoe_damage}${hits > 1 ? `×${hits}` : ""} 点伤害`, en: `Deal ${effects.aoe_damage}${hits > 1 ? ` × ${hits}` : ""} damage to all foes` });
  if (effects.pierce) lines.push({ zh: "无视格挡", en: "Ignore Block" });
  if (effects.block) lines.push({ zh: `获得 ${effects.block} 点格挡`, en: `Gain ${effects.block} Block` });
  if (effects.heal) lines.push({ zh: `回复 ${effects.heal} 点生命`, en: `Heal ${effects.heal} HP` });
  if (effects.draw) lines.push({ zh: `抽 ${effects.draw} 张牌`, en: `Draw ${effects.draw} cards` });
  if (effects.energy) lines.push({ zh: `获得 ${effects.energy} 点能量`, en: `Gain ${effects.energy} Energy` });
  if (effects.weak) lines.push({ zh: `施加 ${effects.weak} 层虚弱`, en: `Apply ${effects.weak} Weak` });
  if (effects.vulnerable) lines.push({ zh: `施加 ${effects.vulnerable} 层易伤`, en: `Apply ${effects.vulnerable} Vulnerable` });
  if (effects.burn) lines.push({ zh: `施加 ${effects.burn} 层灼烧`, en: `Apply ${effects.burn} Burn` });
  if (effects.doom) lines.push({ zh: `施加 ${effects.doom} 层灾厄`, en: `Apply ${effects.doom} Doom` });
  if (effects.summon) lines.push({ zh: `召唤 ${effects.summon} 点构装体生命`, en: `Summon ${effects.summon} Construct HP` });
  if (effects.cleanse && effects.cleanse >= 99) lines.push({ zh: "清除全部虚弱与易伤", en: "Remove all Weak and Vulnerable" });
  if (effects.cleanse && effects.cleanse < 99) lines.push({ zh: `清除 ${effects.cleanse} 层虚弱与易伤`, en: `Remove ${effects.cleanse} Weak and Vulnerable` });
  if (!lines.length) return updated;
  return { ...updated, desc: lines.map((line) => line.zh).join("；") + "。", desc_en: lines.map((line) => line.en).join(". ") + "." };
}

export function makeSoulCard(): SpireDeckCard {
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

export function makeStatusCard(kind: StatusCardKind): SpireDeckCard {
  if (kind === "slimed") {
    return {
      uid: nextUid("st_slimed"),
      name: "黏液",
      name_en: "Slimed",
      cost: 1,
      kind: "status",
      desc: "状态 · 消耗：支付 1⚡ 清理黏液并消耗。",
      desc_en: "Status · Exhaust: Spend 1⚡ to clear and Exhaust.",
      effects: {},
      specialRule: "status_slimed",
      exhaust: true,
    };
  }
  if (kind === "burn") {
    return {
      uid: nextUid("st_burn"),
      name: "灼伤",
      name_en: "Burn",
      cost: 0,
      kind: "status",
      desc: `无法打出：回合结束若留在手中，受到 ${BURN_END_TURN_DAMAGE} 点灼烧伤害！`,
      desc_en: `Unplayable: At end of turn in hand, take ${BURN_END_TURN_DAMAGE} damage!`,
      effects: {},
      specialRule: "status_burn",
      unplayable: true,
    };
  }
  if (kind === "void") {
    return {
      uid: nextUid("st_void"),
      name: "虚空",
      name_en: "Void",
      cost: 0,
      kind: "status",
      desc: "无法打出 · 虚无：抽到此牌时立刻流失 1⚡ 能量！",
      desc_en: "Unplayable · Ethereal: Lose 1⚡ Energy whenever drawn!",
      effects: {},
      specialRule: "status_void",
      ethereal: true,
      unplayable: true,
    };
  }
  return {
    uid: nextUid("st_dazed"),
    name: "眩晕",
    name_en: "Dazed",
    cost: 0,
    kind: "status",
    desc: "无法打出 · 虚无：回合结束时自动消耗。",
    desc_en: "Unplayable · Ethereal: Exhausts at end of turn.",
    effects: {},
    specialRule: "status_dazed",
    ethereal: true,
    unplayable: true,
  };
}

export function makeAscendersBaneCard(): SpireDeckCard {
  return {
    uid: nextUid("curse_bane"),
    name: "进阶之灾",
    name_en: "Ascender's Bane",
    cost: 0,
    kind: "curse",
    desc: "不可移除 · 无法打出 · 虚无：回合结束自动消耗。",
    desc_en: "Unremovable · Unplayable · Ethereal.",
    effects: {},
    specialRule: "ascenders_bane",
    ethereal: true,
    unplayable: true,
    cannotRemove: true,
  };
}

function makeVoidStaticCard(): SpireDeckCard {
  return {
    uid: nextUid("curse"),
    name: "虚无干扰",
    name_en: "Void Static",
    cost: 1,
    kind: "curse",
    desc: "无尽枯萎牌：占用手牌，支付 1⚡ 打出后消耗。",
    desc_en: "Endless Blight card. Spend 1⚡ to Exhaust.",
    effects: {},
    specialRule: "void_static",
    exhaust: true,
  };
}

export const ENCHANTMENT_CATALOG: SpireCardEnchantment[] = [
  { id: "sharp", name: "锋锐附魔", name_en: "Sharp", icon: "🗡️", desc: "附魔：伤害额外 +3", desc_en: "Enchant: +3 Damage", bonus: 3 },
  { id: "sturdy", name: "坚固附魔", name_en: "Sturdy", icon: "💠", desc: "附魔：格挡额外 +3", desc_en: "Enchant: +3 Block", bonus: 3 },
  { id: "swift", name: "迅捷附魔", name_en: "Swift", icon: "🪽", desc: "附魔：每场战斗首次打出抽 1 张牌", desc_en: "Enchant: First play draws 1", bonus: 1 },
  { id: "leech", name: "汲血附魔", name_en: "Vampiric", icon: "🩸", desc: "附魔：打出时回复 2 点生命", desc_en: "Enchant: Heal 2 HP on play", bonus: 2 },
];

function maybeEnchantDraftCard(card: SpireDeckCard, chance: number): SpireDeckCard {
  if (Math.random() > chance) return card;
  const candidates = ENCHANTMENT_CATALOG.filter((enc) => {
    if (enc.id === "sharp") return Boolean(card.effects.damage || card.effects.aoe_damage);
    if (enc.id === "sturdy") return Boolean(card.effects.block);
    return true;
  });
  if (candidates.length === 0) return card;
  const picked = candidates[Math.floor(Math.random() * candidates.length)];
  const nextEffects = { ...card.effects };
  if (picked.id === "sharp") {
    if (nextEffects.damage) nextEffects.damage += picked.bonus;
    if (nextEffects.aoe_damage) nextEffects.aoe_damage += picked.bonus;
  }
  if (picked.id === "sturdy" && nextEffects.block) {
    nextEffects.block += picked.bonus;
  }
  return { ...updateCardEffects(card, nextEffects), enchantment: picked };
}

export function previewUpgradedCard(card: SpireDeckCard): SpireDeckCard {
  if (card.upgraded || card.kind === "curse" || card.kind === "status") return card;
  return updateCardEffects({
    ...card,
    upgraded: true,
    name: `${card.name}+`,
    name_en: `${card.name_en}+`,
  }, scaleCardNumbers(card.effects, 1.3, 1.3));
}

// ============================================================
// 4 BESPOKE SLAY-THE-SPIRE 2 PLAYABLE UR CLASS KITS (10-CARD CANONICAL STARTER BALANCE)
// ============================================================
export const UR_CLASS_PROFILES: Record<UrClassArchetype, UrClassProfile> = {
  gravity: {
    archetype: "gravity",
    title: "引力棱镜学派",
    title_en: "Gravity & Prism",
    mechanicTag: "过牌增伤 · 易伤催化 · 免费爆发",
    mechanicTag_en: "Draw Scaling · Debuff Catalyst · Free Burst",
    tagline: "以 4 攻 4 防基础牌起步，利用棱镜过牌与引力易伤构筑高倍率奇点爆发。",
    tagline_en: "Build from a crisp 10-card starter deck into draw-fueled gravitational singularities.",
    accent: "#f5c451",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(245, 196, 81, 0.34), rgba(180, 83, 9, 0.14) 50%, transparent 74%), linear-gradient(135deg, #1b1510 0%, #12111c 56%, #241912 100%)",
    baseHp: 78,
    startingRelic: {
      id: "class_apple",
      name: "万有引力青苹果",
      name_en: "Gravity Apple",
      icon: "🍎",
      desc: "职业初始遗物：战斗开始对首名敌人施加 1 层易伤；每回合打出的第 4 张牌额外抽 1 张牌。",
      desc_en: "Starter Relic: Apply 1 Vulnerable to front enemy at start; every 4th card per turn draws 1.",
    },
    starterCards: [
      { name: "惯性打击", name_en: "Inertial Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "惯性打击", name_en: "Inertial Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "惯性打击", name_en: "Inertial Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "惯性打击", name_en: "Inertial Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "绝对守恒", name_en: "Conservation Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "绝对守恒", name_en: "Conservation Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "绝对守恒", name_en: "Conservation Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "绝对守恒", name_en: "Conservation Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "引力潮汐", name_en: "Gravity Crush", cost: 2, kind: "burst", desc: "造成 9 点伤害并施加 2 层易伤。", desc_en: "Deal 9 damage and apply 2 Vulnerable.", effects: { damage: 9, vulnerable: 2 } },
    ],
    classDraftPool: [
      { name: "棱镜折射", name_en: "Prism March", cost: 1, kind: "burst", desc: "造成 6 点伤害；本回合每额外抽过 1 张牌（超出起手 5 张后），伤害 +4！", desc_en: "Deal 6 damage +4 per extra card drawn beyond opening hand!", effects: { damage: 6 }, specialRule: "draw_scaling" },
      { name: "奇点坍缩波", name_en: "Singularity Lens", cost: 1, kind: "attack", desc: "造成 8 点伤害，并令目标的易伤与虚弱层数翻倍（消耗）！", desc_en: "Deal 8 damage and DOUBLE target's Vulnerable & Weak (Exhaust)!", effects: { damage: 8 }, specialRule: "double_debuff", exhaust: true },
      { name: "刺破光幕", name_en: "Pierce the Veil", cost: 1, kind: "attack", desc: "造成 9 点伤害；本回合下一张爆发/虚无牌费用变为 0⚡！", desc_en: "Deal 9 damage. Next Burst or Ethereal card this turn costs 0⚡!", effects: { damage: 9 }, specialRule: "next_burst_free" },
      { name: "流数连击", name_en: "Fluxion Flurry", cost: 1, kind: "attack", desc: "造成 5 点伤害；本回合每打出过 1 张攻击牌，额外多打 1 段（至多 4 段）！", desc_en: "Deal 5 damage +1 extra hit per Attack played this turn (max 4)!", effects: { damage: 5 }, specialRule: "attack_combo" },
      { name: "分光切断", name_en: "Spectrum Sever", cost: 2, kind: "burst", desc: "造成 13 点伤害，将 1 张「0⚡灵感灵魂」置入手牌。", desc_en: "Deal 13 damage; add a 0-cost Astral Soul to your hand.", effects: { damage: 13 }, specialRule: "add_souls" },
      { name: "星穹鬼火", name_en: "Prism Wisp", cost: 0, kind: "utility", desc: "消耗：立刻获得 +1⚡ 能量并抽 2 张牌。", desc_en: "Exhaust: Gain +1 Energy and draw 2 cards.", effects: { energy: 1, draw: 2 }, exhaust: true },
      { name: "绝对时空", name_en: "Absolute Spacetime", cost: 1, kind: "utility", desc: "获得 9 点格挡并抽 2 张牌。", desc_en: "Gain 9 Block and draw 2 cards.", effects: { block: 9, draw: 2 } },
      { name: "天体坍缩", name_en: "Orbital Collapse", cost: 2, kind: "burst", desc: "造成 22 点穿甲伤害；若击杀目标立刻返还 +2⚡ 能量。", desc_en: "Deal 22 piercing damage. If lethal, refund +2 Energy.", effects: { damage: 22, pierce: true }, specialRule: "sunder" },
    ],
  },

  doom: {
    archetype: "doom",
    title: "辐射灾厄学派",
    title_en: "Radium & Doom",
    mechanicTag: "叠加灾厄 · 临界处决 · 辐射腐蚀",
    mechanicTag_en: "Stack Doom · Instant Execute · Decay",
    tagline: "稳固铅盾防线的同时向强敌层层渗透「灾厄」，当灾厄触及生命红线时瞬间坍缩处决！",
    tagline_en: "Hold behind lead barriers while stacking Radium Doom until enemies hit critical mass and collapse!",
    accent: "#34d399",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(52, 211, 153, 0.34), rgba(16, 185, 129, 0.12) 52%, transparent 74%), linear-gradient(135deg, #0d1c19 0%, #10131e 56%, #13221d 100%)",
    baseHp: 72,
    startingRelic: {
      id: "class_radium",
      name: "沥青铀矿提灯",
      name_en: "Radium Lantern",
      icon: "☢️",
      desc: "职业初始遗物：每回合开始对全体敌人施加 4 层「灾厄」（灾厄 ≥ 当前生命时直接处决）。",
      desc_en: "Starter Relic: Apply 4 Doom to all enemies each turn (Doom >= HP executes outright).",
    },
    starterCards: [
      { name: "衰变打击", name_en: "Decay Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "衰变打击", name_en: "Decay Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "衰变打击", name_en: "Decay Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "衰变打击", name_en: "Decay Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "铅板屏障", name_en: "Lead Shield", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "铅板屏障", name_en: "Lead Shield", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "铅板屏障", name_en: "Lead Shield", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "铅板屏障", name_en: "Lead Shield", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "镭光渗透", name_en: "Radium Ray", cost: 1, kind: "control", desc: "造成 5 点伤害，施加 7 层「灾厄」与 1 层虚弱。", desc_en: "Deal 5 damage, apply 7 Doom & 1 Weak.", effects: { damage: 5, doom: 7, weak: 1 } },
    ],
    classDraftPool: [
      { name: "临界埋葬", name_en: "Critical Bury", cost: 2, kind: "burst", desc: "造成 15 点伤害并施加 11 层灾厄；灾厄 ≥ 剩余生命立刻处决！", desc_en: "Deal 15 damage + 11 Doom; executes if Doom >= HP!", effects: { damage: 15, doom: 11 }, specialRule: "doom_bury" },
      { name: "衰变连锁", name_en: "Decay Wave", cost: 1, kind: "burst", desc: "对全体敌人造成 6 点伤害并施加 8 层「灾厄」！", desc_en: "Deal 6 AoE damage and apply 8 Doom to ALL enemies!", effects: { aoe_damage: 6, doom: 8 }, specialRule: "doom_aoe" },
      { name: "半衰期催化", name_en: "Half-Life Catalyst", cost: 1, kind: "buff", desc: "消耗：令目标身上的「灾厄」与灼烧层数直接翻倍！", desc_en: "Exhaust: DOUBLE target's Doom and Burn stacks!", effects: { doom: 3 }, specialRule: "doom_double", exhaust: true },
      { name: "同位素爆燃", name_en: "Isotope Flare", cost: 1, kind: "attack", desc: "造成 7 点伤害、附加 4 层灼烧与 6 层灾厄。", desc_en: "Deal 7 damage, apply 4 Burn & 6 Doom.", effects: { damage: 7, burn: 4, doom: 6 } },
      { name: "幽蓝鬼火", name_en: "Radium Wisp", cost: 0, kind: "utility", desc: "消耗：获得 +1⚡ 能量并对目标施加 7 层灾厄。", desc_en: "Exhaust: Gain +1 Energy and apply 7 Doom.", effects: { energy: 1, doom: 7 }, exhaust: true },
      { name: "辐射帷幕", name_en: "Veil of Decay", cost: 1, kind: "utility", desc: "获得 10 点格挡并对目标施加 5 层灾厄。", desc_en: "Gain 10 Block and apply 5 Doom.", effects: { block: 10, doom: 5 } },
      { name: "裂变处决", name_en: "Fission Burial", cost: 3, kind: "burst", desc: "造成 30 点重创并施加 16 层灾厄，立刻判定临界秒杀！", desc_en: "Deal 30 damage + 16 Doom; triggers Doom execute!", effects: { damage: 30, doom: 16 }, specialRule: "doom_bury" },
      { name: "提纯冥想", name_en: "Purify", cost: 1, kind: "utility", desc: "回复 8 点生命、净化自身减益并抽 1 张牌（消耗）。", desc_en: "Heal 8 HP, cleanse debuffs, draw 1 (Exhaust).", effects: { heal: 8, cleanse: 99, draw: 1 }, exhaust: true },
    ],
  },

  summon: {
    archetype: "summon",
    title: "构装召唤学派",
    title_en: "Construct Summoner",
    mechanicTag: "前排构装体承伤 · 协同合击 · 护盾反制",
    mechanicTag_en: "Construct Tank · Sync AoE · Guard Counter",
    tagline: "像《杀戮尖塔 2》缚魂师一样培养前排构装体吸收致命伤害，并指挥构装体发动协同重击！",
    tagline_en: "Command a frontline pixel Construct to tank lethal blows and unleash synchronized strikes!",
    accent: "#e879f9",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(232, 121, 249, 0.34), rgba(147, 51, 234, 0.16) 52%, transparent 74%), linear-gradient(135deg, #211026 0%, #14111e 56%, #261428 100%)",
    baseHp: 70,
    summonName: "维特鲁威构装体",
    summonName_en: "Vitruvian Construct",
    startingRelic: {
      id: "class_phylactery",
      name: "缚魂发条命匣",
      name_en: "Clockwork Phylactery",
      icon: "⚙️",
      desc: "职业初始遗物：开战获得 5 点构装体生命，每回合开始「召唤 +2」构装体替你抵挡伤害！",
      desc_en: "Starter Relic: Start combat with 5 Construct HP; Summon +2 each turn to tank hits!",
    },
    starterCards: [
      { name: "工坊打击", name_en: "Artisan Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "工坊打击", name_en: "Artisan Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "工坊打击", name_en: "Artisan Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "工坊打击", name_en: "Artisan Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "机关格挡", name_en: "Gear Defend", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "机关格挡", name_en: "Gear Defend", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "机关格挡", name_en: "Gear Defend", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "机关格挡", name_en: "Gear Defend", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "构装护卫", name_en: "Construct Guard", cost: 1, kind: "utility", desc: "「召唤 +6」构装体生命并获得 5 点格挡。", desc_en: "Summon +6 Construct HP and gain 5 Block.", effects: { block: 5, summon: 6 }, specialRule: "summon_guard" },
    ],
    classDraftPool: [
      { name: "机械击掌", name_en: "High Five", cost: 2, kind: "burst", desc: "构装体对全体敌人造成 12 点伤害并施加 2 层易伤！", desc_en: "Construct deals 12 AoE damage and applies 2 Vulnerable!", effects: { aoe_damage: 12, vulnerable: 2 }, specialRule: "summon_aoe" },
      { name: "紧追不放", name_en: "Relentless", cost: 1, kind: "attack", desc: "构装体造成 8 点伤害并立刻「召唤 +5」！", desc_en: "Construct deals 8 damage and Summons +5!", effects: { damage: 8, summon: 5 }, specialRule: "summon_strike" },
      { name: "构装碎骨", name_en: "Bone Crush", cost: 1, kind: "burst", desc: "若构装体存活，对全体敌人造成 10 点伤害并获得 9 点格挡！", desc_en: "If Construct is alive, deal 10 AoE damage & gain 9 Block!", effects: { aoe_damage: 10, block: 9 }, specialRule: "summon_bone_crush" },
      { name: "发条连锤", name_en: "Frenzied Slam", cost: 1, kind: "attack", desc: "造成 5 点伤害；本回合每打过 1 张攻击牌额外多打 1 段（至多 4 段）！", desc_en: "Deal 5 damage +1 extra hit per Attack played this turn (max 4)!", effects: { damage: 5 }, specialRule: "attack_combo" },
      { name: "灵魂灌注", name_en: "Soul Infusion", cost: 1, kind: "utility", desc: "「召唤 +8」并抽 2 张牌。", desc_en: "Summon +8 Construct HP and draw 2 cards.", effects: { summon: 8, draw: 2 }, specialRule: "summon_guard" },
      { name: "工坊鬼火", name_en: "Workshop Wisp", cost: 0, kind: "utility", desc: "消耗：立刻获得 +1⚡ 能量并「召唤 +5」。", desc_en: "Exhaust: Gain +1 Energy and Summon +5.", effects: { energy: 1, summon: 5 }, exhaust: true },
      { name: "重盾猛击", name_en: "Body Slam", cost: 1, kind: "attack", desc: "造成等同于你当前格挡值的伤害。", desc_en: "Deal damage equal to your current Block.", effects: { damage: 1 }, specialRule: "body_slam" },
      { name: "双倍回响", name_en: "Double Tap", cost: 1, kind: "buff", desc: "本回合打出的下一张牌连续触发两次！", desc_en: "Your next card this turn triggers TWICE!", effects: {}, specialRule: "echo_next" },
    ],
  },

  cipher: {
    archetype: "cipher",
    title: "灵魂演算学派",
    title_en: "Soul & Cipher Engine",
    mechanicTag: "0 费灵魂过牌 · 消耗成长 · 超频连段",
    mechanicTag_en: "0-Cost Souls · Exhaust Scaling · Overclock",
    tagline: "将 0 费「灵感灵魂」织入抽牌循环，借每一次卡牌消耗与高速过牌叠加致命终端伤害！",
    tagline_en: "Weave 0-cost Astral Souls into your cycle and scale lethal finishers from every Exhaust!",
    accent: "#38bdf8",
    coverGradient:
      "radial-gradient(ellipse 64% 75% at 74% 38%, rgba(56, 189, 248, 0.34), rgba(37, 99, 235, 0.14) 52%, transparent 74%), linear-gradient(135deg, #0d1626 0%, #10121e 56%, #131c2e 100%)",
    baseHp: 74,
    startingRelic: {
      id: "class_enigma",
      name: "恩尼格玛转子",
      name_en: "Enigma Rotor",
      icon: "🔐",
      desc: "职业初始遗物：开战向抽牌堆洗入 1 张「0⚡ 灵感灵魂（抽 2）」；每打 1 张 0 费牌获得 2 点格挡。",
      desc_en: "Starter Relic: Shuffle 1 0-cost Astral Soul into draw pile; 0-cost cards grant +2 Block.",
    },
    starterCards: [
      { name: "脉冲打击", name_en: "Cipher Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "脉冲打击", name_en: "Cipher Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "脉冲打击", name_en: "Cipher Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "脉冲打击", name_en: "Cipher Strike", cost: 1, kind: "attack", desc: "造成 6 点伤害。", desc_en: "Deal 6 damage.", effects: { damage: 6 } },
      { name: "校验护盾", name_en: "Parity Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "校验护盾", name_en: "Parity Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "校验护盾", name_en: "Parity Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "校验护盾", name_en: "Parity Guard", cost: 1, kind: "utility", desc: "获得 5 点格挡。", desc_en: "Gain 5 Block.", effects: { block: 5 } },
      { name: "灵感切断", name_en: "Sever", cost: 2, kind: "burst", desc: "造成 12 点伤害，将 1 张「0⚡灵感灵魂」置入手牌。", desc_en: "Deal 12 damage; add a 0-cost Astral Soul to hand.", effects: { damage: 12 }, specialRule: "add_souls" },
    ],
    classDraftPool: [
      { name: "亡魂牵引", name_en: "Soul Tether", cost: 1, kind: "attack", desc: "造成 6 点伤害；本场战斗每消耗过 1 张牌额外 +4 伤害！", desc_en: "Deal 6 damage +4 for EVERY card Exhausted this combat!", effects: { damage: 6 }, specialRule: "exhaust_scaling" },
      { name: "鬼火超频", name_en: "Overclock Wisp", cost: 0, kind: "utility", desc: "消耗：获得 +1⚡ 能量并抽 2 张牌！", desc_en: "Exhaust: Gain +1 Energy and draw 2 cards!", effects: { energy: 1, draw: 2 }, exhaust: true },
      { name: "图灵行军", name_en: "Turing March", cost: 1, kind: "burst", desc: "造成 6 点伤害；本回合每额外抽过 1 张牌伤害 +4！", desc_en: "Deal 6 damage +4 per extra card drawn beyond opening hand!", effects: { damage: 6 }, specialRule: "draw_scaling" },
      { name: "刺破帷幕", name_en: "Pierce the Veil", cost: 1, kind: "attack", desc: "造成 9 点伤害；本回合下一张爆发/虚无牌费用变为 0⚡！", desc_en: "Deal 9 damage. Next Burst/Ethereal card costs 0⚡!", effects: { damage: 9 }, specialRule: "next_burst_free" },
      { name: "零费愤怒", name_en: "Zero-Cost Anger", cost: 0, kind: "attack", desc: "造成 5 点伤害，并将 1 张复制品加入弃牌堆。", desc_en: "Deal 5 damage. Add a copy to discard pile.", effects: { damage: 5 }, specialRule: "anger" },
      { name: "飞剑算法", name_en: "Algorithm Boomerang", cost: 1, kind: "attack", desc: "随机对敌人造成 4 点伤害 3 次（受力量三次加成）。", desc_en: "Deal 4 damage to random enemies 3 times.", effects: { damage: 4, hits: 3 }, specialRule: "boomerang" },
      { name: "防火墙重构", name_en: "Firewall Matrix", cost: 1, kind: "utility", desc: "获得 9 点格挡并将 1 张「0⚡灵感灵魂」置入手牌。", desc_en: "Gain 9 Block; add a 0-cost Astral Soul to hand.", effects: { block: 9 }, specialRule: "add_souls" },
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

export function urLevelUpCost(level: number, rarity: Rarity = "UR"): number {
  const baseCost = 5 + Math.max(0, level - 1) * 3;
  if (rarity === "SSR") return Math.ceil(baseCost * 0.6);
  return baseCost;
}

export function computeUrEffectiveMaxHp(
  champion: CollectionCard,
  urLevel: number,
  buffs: CollectionBuffs,
): number {
  const cls = resolveUrClassProfile(champion);
  const starMult = 1 + Math.max(0, champion.stars) * 0.06;
  const lvMult = 1 + Math.max(0, urLevel - 1) * 0.025;
  const collMult = 1 + Math.min(35, buffs.hp_pct || 0) / 100;
  const rarityMultiplier = champion.rarity === "SSR" ? 0.82 : 1;
  return Math.round(cls.baseHp * rarityMultiplier * starMult * lvMult * collMult);
}

export function isSpireChampion(card: CollectionCard): boolean {
  return card.rarity === "SSR" || card.rarity === "UR";
}

function makeSignatureCard(skill: CardSkill, fallback: Omit<SpireDeckCard, "uid">): Omit<SpireDeckCard, "uid"> {
  return {
    name: skill.name,
    name_en: skill.name_en || skill.name,
    cost: Math.max(0, skill.cost ?? fallback.cost),
    kind: (skill.kind as SpireDeckCard["kind"]) || fallback.kind,
    desc: skill.desc || "",
    desc_en: skill.desc_en || skill.desc || "",
    effects: skill.effects || fallback.effects,
  };
}

export function getSpireChampionPreview(champion: CollectionCard, level: number, buffs: CollectionBuffs) {
  const profile = resolveUrClassProfile(champion);
  const rarityMultiplier = champion.rarity === "SSR" ? 0.82 : 1;
  const growth = (1 + Math.max(0, champion.stars) * 0.05) * (1 + Math.max(0, level - 1) * 0.02);
  const attackMultiplier = rarityMultiplier * growth * (1 + Math.min(25, buffs.atk_pct || 0) / 100);
  const blockMultiplier = rarityMultiplier * growth * (1 + Math.min(25, buffs.block_pct || 0) / 100);
  const normalSkill = champion.entity.skills?.normal;
  const specialSkill = champion.entity.skills?.special;
  const normalCard = normalSkill ? makeSignatureCard(normalSkill, profile.starterCards[8]) : profile.starterCards[8];
  const fallbackSpecial: Omit<SpireDeckCard, "uid"> = {
    name: "传奇觉醒", name_en: "Heroic Awakening", cost: 2, kind: "burst",
    desc: "造成 14 点伤害并抽 1 张牌。", desc_en: "Deal 14 damage and draw 1 card.", effects: { damage: 14, draw: 1 },
  };
  const specialCard = specialSkill ? makeSignatureCard(specialSkill, fallbackSpecial) : fallbackSpecial;
  const starterCards = [...profile.starterCards.slice(0, 8), normalCard, specialCard].map((card) =>
    updateCardEffects(card, scaleCardNumbers(card.effects, attackMultiplier, blockMultiplier)));
  return {
    profile,
    maxHp: computeUrEffectiveMaxHp(champion, level, buffs),
    strikeDamage: starterCards[0].effects.damage || 0,
    guardBlock: starterCards[4].effects.block || 0,
    starterCards,
    signatureCards: starterCards.slice(8),
  };
}

export const POTION_CATALOG: Omit<SpirePotion, "uid">[] = [
  { id: "fire", name: "火焰药水", name_en: "Fire Potion", icon: "🔥", desc: "对锁定目标造成 22 点火焰伤害。", desc_en: "Deal 22 fire damage to target enemy." },
  { id: "block", name: "铁壁药水", name_en: "Block Potion", icon: "🧪", desc: "立刻获得 14 点格挡。", desc_en: "Gain 14 Block immediately." },
  { id: "strength", name: "狂暴药水", name_en: "Strength Potion", icon: "💪", desc: "本场战斗获得 +2 力量。", desc_en: "Gain +2 Strength for this combat." },
  { id: "energy", name: "星能药水", name_en: "Energy Potion", icon: "⚡", desc: "本回合立刻获得 +2 能量。", desc_en: "Gain +2 Energy this turn." },
  { id: "swift", name: "迅捷药水", name_en: "Swift Potion", icon: "🌪️", desc: "立刻抽取 3 张牌。", desc_en: "Draw 3 cards immediately." },
  { id: "heal", name: "生命甘露", name_en: "Regen Elixir", icon: "❤️", desc: "立刻回复 18 点生命值。", desc_en: "Restore 18 HP immediately." },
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
  { id: "prism", name: "锐利棱镜", name_en: "Sharp Prism", icon: "💎", desc: "每场战斗开始时获得 +2 力量。", desc_en: "Start every combat with +2 Strength." },
  { id: "vuln_lens", name: "易伤透镜", name_en: "Vulnerability Lens", icon: "🔎", desc: "每当你施加易伤时，立刻抽 1 张牌。", desc_en: "Whenever you apply Vulnerable, draw 1 card." },
  { id: "quantum_aegis", name: "量子护符", name_en: "Quantum Aegis", icon: "⚛️", desc: "每打出一张 ≥2 费技能，获得 6 点格挡。", desc_en: "Whenever you play a 2+ cost card, gain 6 Block." },
  { id: "chalice", name: "生命圣杯", name_en: "Vitality Chalice", icon: "🏆", desc: "每场战斗胜利后回复 8 点生命。", desc_en: "Heal 8 HP after every battle victory." },
  { id: "chain_spark", name: "链式火花", name_en: "Chain Spark", icon: "⚡", desc: "每回合首次攻击对全体敌人追加 5 点溅射伤害。", desc_en: "Your first attack each turn deals +5 AoE damage." },
  { id: "prophet_scroll", name: "先知卷轴", name_en: "Prophet Scroll", icon: "📜", desc: "每场战斗第 1 回合获得 +1 能量与 10 点格挡。", desc_en: "Gain +1 Energy and 10 Block on Turn 1." },
  { id: "iron_resolve", name: "钢铁意志", name_en: "Iron Resolve", icon: "⚙️", desc: "每打出一张攻击/爆发牌，获得 2 点格挡。", desc_en: "Gain 2 Block whenever you play an Attack or Burst card." },
  { id: "echo_bell", name: "余音共鸣", name_en: "Echoing Bell", icon: "🔔", desc: "每场战斗每打出第 6 张牌，该牌自动触发两次！", desc_en: "Every 6th card played in combat triggers twice!" },
  { id: "royal_pillow", name: "皇家枕头", name_en: "Regal Pillow", icon: "🛏️", desc: "在营火休整时额外多回复 16 点生命。", desc_en: "Heal an additional 16 HP whenever you Rest at a Campfire." },
  { id: "gold_idol", name: "黄金神像", name_en: "Golden Idol", icon: "🗿", desc: "每场战斗胜利后获得的金币额外 +30%。", desc_en: "Gain +30% extra Gold from every combat victory." },
];

export const DRAFT_COMBO_CARDS: Omit<SpireDeckCard, "uid">[] = [
  { name: "愤怒", name_en: "Anger", cost: 0, kind: "attack", desc: "造成 5 点伤害，并将 1 张此牌的复制品加入弃牌堆。", desc_en: "Deal 5 damage. Add a copy to discard pile.", effects: { damage: 5 }, specialRule: "anger" },
  { name: "飞剑回旋镖", name_en: "Sword Boomerang", cost: 1, kind: "attack", desc: "随机对敌人造成 4 点伤害 3 次。", desc_en: "Deal 4 damage to random enemies 3 times.", effects: { damage: 4, hits: 3 }, specialRule: "boomerang" },
  { name: "突破横扫", name_en: "Breakthrough", cost: 1, kind: "burst", desc: "失去 3 点生命，对所有敌人造成 13 点群体伤害！", desc_en: "Lose 3 HP. Deal 13 AoE damage to ALL enemies!", effects: { aoe_damage: 13 }, specialRule: "blood_aoe" },
  { name: "肾上腺素", name_en: "Adrenaline", cost: 0, kind: "utility", desc: "消耗：获得 +1 能量并抽 2 张牌。", desc_en: "Exhaust: Gain +1 Energy and draw 2 cards.", effects: { energy: 1, draw: 2 }, exhaust: true },
  { name: "重盾猛击", name_en: "Body Slam", cost: 1, kind: "attack", desc: "造成等同于你当前格挡值的伤害。", desc_en: "Deal damage equal to your current Block.", effects: { damage: 1 }, specialRule: "body_slam" },
  { name: "潜能突破", name_en: "Inflame", cost: 1, kind: "buff", desc: "消耗：本场战斗永久获得 +3 力量。", desc_en: "Exhaust: Gain +3 Strength for this combat.", effects: {}, specialRule: "gain_strength", exhaust: true },
  { name: "双倍回响", name_en: "Double Tap", cost: 1, kind: "buff", desc: "本回合你打出的下一张牌将连续生效两次！", desc_en: "Your next card played this turn triggers TWICE!", effects: {}, specialRule: "echo_next" },
  { name: "破甲重锤", name_en: "Sunder", cost: 2, kind: "burst", desc: "造成 21 点穿甲伤害；若击杀目标，立刻返还 +2 能量。", desc_en: "Deal 21 piercing damage. If lethal, gain +2 Energy.", effects: { damage: 21, pierce: true }, specialRule: "sunder" },
];

export const ALL_COMPENDIUM_MONSTERS: {
  archetypeId: MonsterArchetypeId;
  name: string;
  name_en: string;
  tier: "normal" | "elite" | "boss";
  glyph: string;
  trait_zh: string;
  trait_en: string;
}[] = [
  { archetypeId: "slug", name: "噬尸蛞蝓", name_en: "Corpse Slug", tier: "normal", glyph: "🐌", trait_zh: "覆甲 +4 · 喷吐黏液状态牌", trait_en: "Plated Armor 4 · Injects Slimed" },
  { archetypeId: "slime", name: "酸液史莱姆", name_en: "Acid Slime", tier: "normal", glyph: "🟢", trait_zh: "半血酸液裂变护甲 · 腐蚀虚弱", trait_en: "50% HP Split Shield · Applies Weak" },
  { archetypeId: "eye", name: "迷雾织影", name_en: "Mist Weaver", tier: "normal", glyph: "👁️", trait_zh: "先古护盾 1 · 凝视注入眩晕", trait_en: "Artifact 1 · Gaze injects Dazed" },
  { archetypeId: "cinder", name: "焦土炼金师", name_en: "Cinder Alchemist", tier: "normal", glyph: "🔥", trait_zh: "邪火仪式（每回合 +2 力量）· 灼伤牌", trait_en: "Ritual +2 STR/turn · Injects Burn" },
  { archetypeId: "clockwork", name: "发条仲裁者", name_en: "Clockwork Arbiter", tier: "normal", glyph: "⚙️", trait_zh: "金属化 +5 · 荆棘反伤 3", trait_en: "Metallicize 5 · Thorns 3" },
  { archetypeId: "golem", name: "链锤巨像", name_en: "Flail Golem", tier: "elite", glyph: "⛓️", trait_zh: "先古护盾 2 · 金属化 +7 · 双链重击", trait_en: "Artifact 2 · Metallicize 7 · Twin Flails" },
  { archetypeId: "spectral", name: "幽灵骑士", name_en: "Spectral Knight", tier: "elite", glyph: "⚔️", trait_zh: "激怒（你每打技能牌 +2 力量）", trait_en: "Enrage (+2 STR whenever you play a Skill)" },
  { archetypeId: "colossus", name: "熵增巨像", name_en: "Entropy Colossus", tier: "boss", glyph: "👑", trait_zh: "半血核心过载（净除减益+巨盾+双灼伤）", trait_en: "50% HP Core Overload (+28 Block, +3 STR, 2 Burns)" },
  { archetypeId: "babel", name: "巴别塔幽影", name_en: "Phantom of Babel", tier: "boss", glyph: "🏛️", trait_zh: "先古护盾 2 · 邪火仪式 · 注入抽能虚空牌", trait_en: "Artifact 2 · Ritual +2 · Injects Energy-Drain Void" },
  { archetypeId: "chronos", name: "时间吞噬者", name_en: "Chronos Devourer", tier: "boss", glyph: "⌛", trait_zh: "时间扭曲（每满 12 张牌强制断回合+加力回血）", trait_en: "Time Warp (Every 12th card ends turn, +3 STR & Heal)" },
];

function hasRelic(relics: SpireRelic[], id: string): boolean {
  return relics.some((r) => r.id === id);
}

function pickRandomUnownedRelic(owned: SpireRelic[]): SpireRelic | undefined {
  const pool = RUN_RELIC_POOL.filter((r) => !hasRelic(owned, r.id));
  if (pool.length === 0) return undefined;
  return pool[Math.floor(Math.random() * pool.length)];
}

function computeAscensionEnemyMultipliers(
  tier: "normal" | "elite" | "boss",
  ascension: number,
): { hpMult: number; dmgMult: number } {
  let hpMult = 1;
  let dmgMult = 1;
  if (tier === "normal" && ascension >= 2) dmgMult *= 1.15;
  if (tier === "elite" && ascension >= 3) dmgMult *= 1.2;
  if (tier === "boss" && ascension >= 4) dmgMult *= 1.2;
  if (tier === "normal" && ascension >= 6) hpMult *= 1.18;
  if (tier === "elite" && ascension >= 7) hpMult *= 1.22;
  if (tier === "boss" && ascension >= 8) hpMult *= 1.25;
  if (ascension >= 10) {
    hpMult *= 1.1;
    dmgMult *= 1.1;
  }
  return { hpMult, dmgMult };
}

/**
 * Bespoke STS2 MonsterMoveStateMachine per creature archetype!
 * Includes compound intents (Attack + Block, Attack + Status, Multi-Hit, Ritual/Buff).
 */
export function buildEnemyIntent(
  enemy: SpireEnemy,
  floor: number,
  loop: number,
  ascension = 0,
): EnemyIntent {
  const act = Math.min(3, Math.floor(((floor - 1) % 36) / 12) + 1);
  const floorInAct = ((floor - 1) % 12) + 1;
  const actScale = act === 1 ? 1 : act === 2 ? 1.32 : 1.68;
  const { dmgMult } = computeAscensionEnemyMultipliers(enemy.tier, ascension);
  const scale = Math.pow(1.48, loop) * actScale * (1 + (floorInAct - 1) * 0.032) * dmgMult;
  const step = enemy.intentStep;
  const s = (raw: number) => Math.max(4, Math.round(raw * scale));

  switch (enemy.archetypeId) {
    case "slug": {
      const m = step % 3;
      if (m === 0) {
        const d = s(8);
        const b = s(6);
        return {
          type: "attack",
          value: d,
          secondaryBlock: b,
          moveTitle: "甲壳冲撞",
          moveTitle_en: "Shell Tackle",
          label: `攻击 ${d} + 护盾 ${b}`,
          label_en: `Atk ${d} + Blk ${b}`,
        };
      }
      if (m === 1) {
        const d = s(10);
        return {
          type: "debuff",
          value: d,
          statusCard: "slimed",
          statusCount: 1,
          moveTitle: "腐液喷射",
          moveTitle_en: "Mucus Spit",
          label: `攻击 ${d} + 黏液`,
          label_en: `Atk ${d} + Slimed`,
          banter: { zh: "嘶——粘稠酸液！", en: "Hiss... drown in slime!" },
        };
      }
      const heavy = s(13);
      return { type: "attack", value: heavy, moveTitle: "重碾", moveTitle_en: "Heavy Crush", label: `重击 ${heavy}`, label_en: `Crush ${heavy}` };
    }

    case "slime": {
      const m = step % 3;
      if (m === 0) {
        const d = s(9);
        return {
          type: "debuff",
          value: d,
          secondaryWeak: 2,
          moveTitle: "腐蚀舔舐",
          moveTitle_en: "Corrosive Lick",
          label: `攻击 ${d} + 虚弱2`,
          label_en: `Atk ${d} + Weak 2`,
        };
      }
      if (m === 1) {
        const d = s(6);
        return {
          type: "multi",
          value: d,
          hits: 2,
          moveTitle: "酸泡二连",
          moveTitle_en: "Twin Splash",
          label: `连击 ${d}×2`,
          label_en: `Multi ${d}×2`,
        };
      }
      const d = s(11);
      return {
        type: "debuff",
        value: d,
        statusCard: "slimed",
        statusCount: 1,
        moveTitle: "凝胶猛扑",
        moveTitle_en: "Gel Slam",
        label: `攻击 ${d} + 黏液`,
        label_en: `Atk ${d} + Slimed`,
      };
    }

    case "eye": {
      const m = step % 3;
      if (m === 0) {
        const d = s(8);
        return {
          type: "debuff",
          value: d,
          statusCard: "dazed",
          statusCount: ascension >= 6 ? 2 : 1,
          moveTitle: "虚空凝视",
          moveTitle_en: "Void Gaze",
          label: `凝视 ${d} + 眩晕`,
          label_en: `Gaze ${d} + Dazed`,
          banter: { zh: "直视深渊……神智迷离！", en: "Gaze into the void!" },
        };
      }
      if (m === 1) {
        const d = s(5);
        return {
          type: "multi",
          value: d,
          hits: 3,
          moveTitle: "精神尖啸",
          moveTitle_en: "Mind Shriek",
          label: `尖啸 ${d}×3`,
          label_en: `Shriek ${d}×3`,
        };
      }
      const b = s(11);
      return {
        type: "block",
        value: b,
        secondaryStrength: 2,
        moveTitle: "幻象折跃",
        moveTitle_en: "Mirage Ward",
        label: `护盾 ${b} + 力量2`,
        label_en: `Blk ${b} + 2 STR`,
      };
    }

    case "cinder": {
      const m = step % 3;
      if (m === 0) {
        const d = s(9);
        return {
          type: "debuff",
          value: d,
          statusCard: "burn",
          statusCount: 1,
          moveTitle: "炼金爆弹",
          moveTitle_en: "Cinder Flask",
          label: `爆弹 ${d} + 灼伤`,
          label_en: `Bomb ${d} + Burn`,
          banter: { zh: "灰烬将焚毁你的手牌！", en: "Embers will scorch your hand!" },
        };
      }
      if (m === 1) {
        const d = s(12);
        return { type: "attack", value: d, moveTitle: "烈焰斩", moveTitle_en: "Ember Slash", label: `烈焰 ${d}`, label_en: `Flame ${d}` };
      }
      return {
        type: "buff",
        value: 2 + loop,
        secondaryBlock: s(8),
        moveTitle: "狂热献祭",
        moveTitle_en: "Zealot Chant",
        label: `蓄力 +${2 + loop}力 + 盾`,
        label_en: `+${2 + loop} STR + Blk`,
      };
    }

    case "clockwork": {
      const m = step % 3;
      if (m === 0) {
        const d = s(10);
        const b = s(7);
        return {
          type: "attack",
          value: d,
          secondaryBlock: b,
          moveTitle: "齿轮裁决",
          moveTitle_en: "Cog Verdict",
          label: `裁决 ${d} + 护盾 ${b}`,
          label_en: `Atk ${d} + Blk ${b}`,
        };
      }
      if (m === 1) {
        const d = s(7);
        return {
          type: "multi",
          value: d,
          hits: 2,
          moveTitle: "双刃校准",
          moveTitle_en: "Twin Saw",
          label: `锯刃 ${d}×2`,
          label_en: `Saw ${d}×2`,
        };
      }
      const d = s(12);
      return {
        type: "debuff",
        value: d,
        secondaryVuln: 1,
        moveTitle: "破甲重锤",
        moveTitle_en: "Armor Pierce",
        label: `破甲 ${d} + 易伤`,
        label_en: `Atk ${d} + Vuln`,
      };
    }

    case "golem": {
      const m = step % 3;
      if (m === 0) {
        const d = s(9);
        return {
          type: "multi",
          value: d,
          hits: 2,
          moveTitle: "双链连锤",
          moveTitle_en: "Twin Flail Smash",
          label: `连锤 ${d}×2`,
          label_en: `Flail ${d}×2`,
          banter: { zh: "铁链之下，无人幸免！", en: "Beneath iron chains, all shatter!" },
        };
      }
      if (m === 1) {
        const d = s(15);
        const b = s(10);
        return {
          type: "debuff",
          value: d,
          secondaryVuln: 2,
          secondaryBlock: b,
          moveTitle: "碎甲铁砧",
          moveTitle_en: "Anvil Breaker",
          label: `重锤 ${d} + 易伤2 + 盾`,
          label_en: `Atk ${d} + Vuln + Blk`,
        };
      }
      return {
        type: "buff",
        value: 3 + loop,
        secondaryBlock: s(14),
        moveTitle: "熔炉超载",
        moveTitle_en: "Furnace Overdrive",
        label: `堡垒 +${3 + loop}力 + 盾`,
        label_en: `+${3 + loop} STR + Blk`,
      };
    }

    case "spectral": {
      const m = step % 3;
      if (m === 0) {
        const d = s(14);
        return {
          type: "debuff",
          value: d,
          secondaryVuln: 2,
          moveTitle: "冥魂破甲斩",
          moveTitle_en: "Soulrend Cleave",
          label: `冥斩 ${d} + 易伤2`,
          label_en: `Atk ${d} + Vuln 2`,
          banter: { zh: "怯懦的防御只会令我更强！", en: "Your defensive tricks only fuel my blade!" },
        };
      }
      if (m === 1) {
        const d = s(7);
        return {
          type: "multi",
          value: d,
          hits: 3,
          moveTitle: "幻影三连绝",
          moveTitle_en: "Phantom Flurry",
          label: `三连斩 ${d}×3`,
          label_en: `Flurry ${d}×3`,
        };
      }
      const d = s(19);
      return { type: "attack", value: d, moveTitle: "断头重剑", moveTitle_en: "Execution Greatsword", label: `重剑 ${d}`, label_en: `Execute ${d}` };
    }

    case "colossus": {
      const m = step % 4;
      if (m === 0) {
        const d = s(16);
        return {
          type: "debuff",
          value: d,
          statusCard: "burn",
          statusCount: ascension >= 8 ? 2 : 1,
          moveTitle: "热寂重炮",
          moveTitle_en: "Heat-Death Cannon",
          label: `重炮 ${d} + 灼伤`,
          label_en: `Cannon ${d} + Burn`,
          banter: { zh: "万物终归热寂！", en: "All order decays to ash!" },
        };
      }
      if (m === 1) {
        const d = s(8);
        return {
          type: "multi",
          value: d,
          hits: 3,
          moveTitle: "熵增齐射",
          moveTitle_en: "Entropy Barrage",
          label: `齐射 ${d}×3`,
          label_en: `Barrage ${d}×3`,
        };
      }
      if (m === 2) {
        const b = s(18);
        return {
          type: "block",
          value: b,
          secondaryStrength: 3 + loop,
          moveTitle: "坍缩装甲",
          moveTitle_en: "Collapse Plating",
          label: `护盾 ${b} + ${3 + loop}力`,
          label_en: `Blk ${b} + ${3 + loop} STR`,
        };
      }
      const hyper = s(25);
      return {
        type: "attack",
        value: hyper,
        moveTitle: "奇点歼灭光束",
        moveTitle_en: "Hypernova Beam",
        label: `歼灭光束 ${hyper}!!`,
        label_en: `Hyper Beam ${hyper}!!`,
        banter: { zh: "感受恒星崩塌的重量吧！", en: "Witness stellar collapse!" },
      };
    }

    case "babel": {
      const m = step % 4;
      if (m === 0) {
        const d = s(14);
        return {
          type: "debuff",
          value: d,
          statusCard: "void",
          statusCount: 1,
          moveTitle: "失落箴言",
          moveTitle_en: "Lost Scripture",
          label: `箴言 ${d} + 虚空抽能`,
          label_en: `Hex ${d} + Void`,
          banter: { zh: "你的语言与能量……尽数湮灭。", en: "Your words and energy unravel." },
        };
      }
      if (m === 1) {
        const d = s(9);
        return {
          type: "multi",
          value: d,
          hits: 3,
          moveTitle: "通天审判",
          moveTitle_en: "Tower Judgment",
          label: `审判 ${d}×3`,
          label_en: `Judge ${d}×3`,
        };
      }
      if (m === 2) {
        const d = s(16);
        return {
          type: "debuff",
          value: d,
          secondaryWeak: 2,
          secondaryVuln: 2,
          moveTitle: "万语混乱",
          moveTitle_en: "Babel Confusion",
          label: `混乱 ${d} + 虚弱/易伤`,
          label_en: `Hex ${d} + Weak/Vuln`,
        };
      }
      const d = s(23);
      const b = s(14);
      return {
        type: "attack",
        value: d,
        secondaryBlock: b,
        moveTitle: "神罚崩落",
        moveTitle_en: "Skyfall Wrath",
        label: `神罚 ${d} + 护盾 ${b}`,
        label_en: `Wrath ${d} + Blk ${b}`,
      };
    }

    case "chronos":
    default: {
      const m = step % 4;
      if (m === 0) {
        const d = s(9);
        return {
          type: "multi",
          value: d,
          hits: 3,
          moveTitle: "时针三连斩",
          moveTitle_en: "Clockhand Triple",
          label: `指针 ${d}×3`,
          label_en: `Hands ${d}×3`,
          banter: { zh: "滴答、滴答……你的牌数正在耗尽。", en: "Tick, tock... twelve chimes await." },
        };
      }
      if (m === 1) {
        const d = s(16);
        return {
          type: "debuff",
          value: d,
          statusCard: "slimed",
          statusCount: 2,
          secondaryWeak: 1,
          moveTitle: "时光泥沼",
          moveTitle_en: "Temporal Mire",
          label: `泥沼 ${d} + 黏液×2`,
          label_en: `Mire ${d} + 2 Slimed`,
        };
      }
      if (m === 2) {
        const b = s(20);
        return {
          type: "block",
          value: b,
          secondaryStrength: 3 + loop,
          moveTitle: "逆转沙漏",
          moveTitle_en: "Rewind Aegis",
          label: `逆转 ${b}盾 + ${3 + loop}力`,
          label_en: `Blk ${b} + ${3 + loop} STR`,
        };
      }
      const slam = s(27);
      return {
        type: "attack",
        value: slam,
        moveTitle: "终焉钟摆",
        moveTitle_en: "Doomsday Pendulum",
        label: `终焉钟摆 ${slam}!!`,
        label_en: `Pendulum ${slam}!!`,
      };
    }
  }
}

function buildInnateMonsterPowers(
  archetypeId: MonsterArchetypeId,
  ascension: number,
  loop: number,
): MonsterPowers {
  const base: MonsterPowers = {
    artifact: 0,
    platedArmor: 0,
    metallicize: 0,
    thorns: 0,
    ritual: 0,
    enrage: 0,
  };
  const eliteBoost = ascension >= 7 ? 1 : 0;
  switch (archetypeId) {
    case "slug":
      return { ...base, platedArmor: 4 + loop * 2 };
    case "slime":
      return { ...base, corrosiveSplit: true };
    case "eye":
      return { ...base, artifact: 1 + (loop > 0 ? 1 : 0) };
    case "cinder":
      return { ...base, ritual: 2 + loop };
    case "clockwork":
      return { ...base, metallicize: 5 + loop * 2, thorns: 3 + loop };
    case "golem":
      return { ...base, artifact: 2, metallicize: 7 + eliteBoost * 2 + loop * 3 };
    case "spectral":
      return { ...base, enrage: 2 + eliteBoost + loop };
    case "colossus":
      return { ...base, artifact: 1, metallicize: 6 + loop * 3, phaseShift: true };
    case "babel":
      return { ...base, artifact: 2, ritual: 2 + loop, phaseShift: true };
    case "chronos":
      return { ...base, artifact: 2, timeWarpLimit: 12, timeWarpCount: 0, phaseShift: true };
  }
}

export function spawnEncounter(
  floor: number,
  forcedTier?: "normal" | "elite" | "boss",
  ascension = 0,
): SpireEnemy[] {
  const loop = Math.floor((floor - 1) / 36);
  const act = Math.min(3, Math.floor(((floor - 1) % 36) / 12) + 1);
  const floorInAct = ((floor - 1) % 12) + 1;
  const actHpMult = act === 1 ? 1 : act === 2 ? 1.44 : 1.92;
  const tier = forcedTier || (floorInAct === 12 ? "boss" : floorInAct === 6 ? "elite" : "normal");
  const { hpMult } = computeAscensionEnemyMultipliers(tier, ascension);
  const hpScale = Math.pow(1.62, loop) * actHpMult * (1 + (floorInAct - 1) * 0.036) * hpMult;

  const normals = ALL_COMPENDIUM_MONSTERS.filter((m) => m.tier === "normal");
  const elites = ALL_COMPENDIUM_MONSTERS.filter((m) => m.tier === "elite");
  const bosses = ALL_COMPENDIUM_MONSTERS.filter((m) => m.tier === "boss");

  const makeOne = (
    tpl: (typeof ALL_COMPENDIUM_MONSTERS)[number],
    t: "normal" | "elite" | "boss",
    baseHp: number,
    idx: number,
  ): SpireEnemy => {
    const maxHp = Math.max(24, Math.round(baseHp * hpScale));
    const powers = buildInnateMonsterPowers(tpl.archetypeId, ascension, loop);
    let startBlock = loop >= 1 ? Math.round(10 * loop) : 0;
    if (t === "elite" && ascension >= 3) startBlock += 10;
    const e: SpireEnemy = {
      id: nextUid("enemy"),
      archetypeId: tpl.archetypeId,
      name: loop > 0 ? `${tpl.name} +${loop}` : tpl.name,
      name_en: loop > 0 ? `${tpl.name_en} +${loop}` : tpl.name_en,
      tier: t,
      glyph: tpl.glyph,
      hp: maxHp,
      maxHp,
      block: startBlock,
      strength: loop >= 1 ? loop * 2 : 0,
      weak: 0,
      vulnerable: 0,
      burn: 0,
      doom: 0,
      powers,
      phaseTriggered: false,
      activeBanter:
        t === "boss"
          ? {
              zh:
                tpl.archetypeId === "chronos"
                  ? "吾乃时间尽头——每十二张牌皆归虚无！"
                  : tpl.archetypeId === "babel"
                    ? "踏入通天残塔者，当受万语审判！"
                    : "警报：高熵入侵者，启动歼灭协议！",
              en:
                tpl.archetypeId === "chronos"
                  ? "Every twelfth chime belongs to eternity!"
                  : tpl.archetypeId === "babel"
                    ? "Trespasser of Babel, face judgment!"
                    : "Intruder detected. Initiating annihilation!",
            }
          : null,
      intent: {
        type: "attack",
        value: 10,
        moveTitle: "攻击",
        moveTitle_en: "Attack",
        label: "攻击 10",
        label_en: "Attack 10",
      },
      intentStep: idx % 2,
    };
    e.intent = buildEnemyIntent(e, floor, loop, ascension);
    return e;
  };

  if (tier === "boss") {
    const bossIdx = (act - 1 + loop) % bosses.length;
    const bossTpl = bosses[bossIdx];
    const baseBossHp = bossTpl.archetypeId === "chronos" ? 265 : bossTpl.archetypeId === "babel" ? 250 : 236;
    return [makeOne(bossTpl, "boss", baseBossHp, 0)];
  }

  if (tier === "elite") {
    if ((act >= 2 || ascension >= 7) && Math.random() < 0.42) {
      const guard = normals[4]; // Clockwork escort
      const lead = elites[Math.floor(Math.random() * elites.length)];
      return [makeOne(lead, "elite", 96, 0), makeOne(guard, "normal", 48, 1)];
    }
    const eliteTpl = elites[(floor + act) % elites.length];
    const baseEliteHp = eliteTpl.archetypeId === "golem" ? 118 : 112;
    return [makeOne(eliteTpl, "elite", baseEliteHp, 0)];
  }

  // Act 1 Floors 1–2 Easy Pool vs Floor 3+ Hard Normal Pool (just like STS1/STS2 Easy vs Hard monster pools!)
  if (act === 1 && floorInAct <= 2) {
    if (floorInAct === 2 && Math.random() < 0.5) {
      return [makeOne(normals[0], "normal", 32, 0), makeOne(normals[1], "normal", 34, 1)];
    }
    const easyPool = [normals[0], normals[1], normals[2]];
    const pick = easyPool[Math.floor(Math.random() * easyPool.length)];
    return [makeOne(pick, "normal", 50, 0)];
  }

  const isMultiPack = Math.random() < (act >= 2 ? 0.65 : 0.52);
  if (isMultiPack) {
    const first = normals[Math.floor(Math.random() * normals.length)];
    const second = normals[(normals.indexOf(first) + 1 + Math.floor(Math.random() * 3)) % normals.length];
    return [makeOne(first, "normal", 42, 0), makeOne(second, "normal", 44, 1)];
  }
  const hardPick = normals[2 + Math.floor(Math.random() * 3)];
  return [makeOne(hardPick, "normal", 66, 0)];
}

/**
 * Authentic Slay-the-Spire Non-Crossing Winding 12-Row × 7-Column Act Map Generator!
 * - Traces 5 distinct climbing paths across 7 columns (0..6) from Row 1 to Row 11, converging on Row 12 Boss (col 3).
 * - Guarantees ZERO crossing edges: if (r, c1)->(r+1, n1) and (r, c2)->(r+1, n2) with c1 < c2, then n1 <= n2.
 * - Assigns organic cartography coordinates (x in [95..825], y in [664..62]) inside a 920x720 SVG map canvas.
 */
export function generateActMap(act: number, ascension = 0): SpireMapNode[] {
  const activeColsByRow: Map<number, Set<number>> = new Map();
  const edgesByKey: Map<string, Set<number>> = new Map();
  for (let r = 1; r <= ACT_MAP_TOTAL_ROWS; r++) activeColsByRow.set(r, new Set());

  const startCols = [0, 2, 3, 4, 6];
  const pathCount = 5;

  const wouldCrossExistingEdge = (row: number, fromCol: number, toCol: number): boolean => {
    for (let otherCol = 0; otherCol < ACT_MAP_COLUMNS; otherCol++) {
      if (otherCol === fromCol) continue;
      const existingTargets = edgesByKey.get(`${row}_${otherCol}`);
      if (!existingTargets) continue;
      for (const otherTo of existingTargets) {
        if (otherCol < fromCol && otherTo > toCol) return true;
        if (otherCol > fromCol && otherTo < toCol) return true;
      }
    }
    return false;
  };

  for (let p = 0; p < pathCount; p++) {
    let col = startCols[p];
    activeColsByRow.get(1)!.add(col);

    for (let row = 1; row <= ACT_MAP_TOTAL_ROWS - 2; row++) {
      const candidateCols = shuffle([-1, 0, 1])
        .map((delta) => col + delta)
        .filter((c) => c >= 0 && c < ACT_MAP_COLUMNS && !wouldCrossExistingEdge(row, col, c));
      const nextCol = candidateCols.length > 0 ? candidateCols[0] : col;
      activeColsByRow.get(row + 1)!.add(nextCol);
      const key = `${row}_${col}`;
      if (!edgesByKey.has(key)) edgesByKey.set(key, new Set());
      edgesByKey.get(key)!.add(nextCol);
      col = nextCol;
    }
  }

  // Ensure branching richness: give single-exit nodes an optional non-crossing neighbor branch when adjacent exists
  for (let row = 1; row <= ACT_MAP_TOTAL_ROWS - 2; row++) {
    const rowCols = [...activeColsByRow.get(row)!].sort((a, b) => a - b);
    const nextCols = [...activeColsByRow.get(row + 1)!].sort((a, b) => a - b);
    for (const col of rowCols) {
      const key = `${row}_${col}`;
      const targets = edgesByKey.get(key) || new Set<number>();
      if (targets.size === 1 && Math.random() < 0.48) {
        for (const nc of nextCols) {
          if (Math.abs(nc - col) <= 1 && !targets.has(nc) && !wouldCrossExistingEdge(row, col, nc)) {
            targets.add(nc);
            break;
          }
        }
      }
      edgesByKey.set(key, targets);
    }
  }

  // Row 12 Boss Summit at col 3
  activeColsByRow.get(ACT_MAP_TOTAL_ROWS)!.add(3);

  const chooseRoomType = (row: number, col: number, prevTypes: Set<MapNodeType>): MapNodeType => {
    if (row === 1) return "combat";
    if (row === 6) return "treasure";
    if (row === ACT_MAP_TOTAL_ROWS - 1) return "campfire";
    if (row === ACT_MAP_TOTAL_ROWS) return "boss";

    const eliteRate = ascension >= 1 ? 0.24 : 0.17;
    const roll = Math.random();
    let pick: MapNodeType = "combat";
    if (row >= 4 && roll < eliteRate && !prevTypes.has("elite")) {
      pick = "elite";
    } else if (row >= 4 && roll < eliteRate + 0.14 && row <= ACT_MAP_TOTAL_ROWS - 3 && !prevTypes.has("campfire")) {
      pick = "campfire";
    } else if (roll < eliteRate + 0.25 && !prevTypes.has("shop")) {
      pick = "shop";
    } else if (roll < eliteRate + 0.5) {
      pick = "event";
    } else {
      pick = (row + col + act) % 5 === 0 && !prevTypes.has("event") ? "event" : "combat";
    }
    return pick;
  };

  const nodeMap: Map<string, SpireMapNode> = new Map();
  const nodes: SpireMapNode[] = [];

  for (let row = 1; row <= ACT_MAP_TOTAL_ROWS; row++) {
    const cols = [...activeColsByRow.get(row)!].sort((a, b) => a - b);
    for (const col of cols) {
      const id = `a${act}_r${row}_c${col}`;
      const seed = hashSeed(id);
      const isBoss = row === ACT_MAP_TOTAL_ROWS;
      const baseX = isBoss ? 460 : 122 + col * 112;
      const baseY = isBoss ? 64 : 666 - (row - 1) * 51;
      const jitterX = isBoss ? 0 : ((seed % 31) - 15);
      const jitterY = isBoss ? 0 : (((seed >> 5) % 15) - 7);

      const parentTypes = new Set<MapNodeType>();
      if (row > 1) {
        for (const prevNode of nodes) {
          if (prevNode.row === row - 1 && prevNode.nextIds.includes(id)) {
            parentTypes.add(prevNode.type);
          }
        }
      }

      const type = chooseRoomType(row, col, parentTypes);
      const nextIds: string[] = [];
      if (row === ACT_MAP_TOTAL_ROWS - 1) {
        nextIds.push(`a${act}_r${ACT_MAP_TOTAL_ROWS}_c3`);
      } else if (row < ACT_MAP_TOTAL_ROWS - 1) {
        const targets = [...(edgesByKey.get(`${row}_${col}`) || [])].sort((a, b) => a - b);
        for (const tc of targets) nextIds.push(`a${act}_r${row + 1}_c${tc}`);
      }

      const node: SpireMapNode = {
        id,
        row,
        col,
        x: Math.round(baseX + jitterX),
        y: Math.round(baseY + jitterY),
        type,
        nextIds,
      };
      nodeMap.set(id, node);
      nodes.push(node);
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

export function getDownstreamReachableIds(mapNodes: SpireMapNode[], startIds: Iterable<string>): Set<string> {
  const byId = new Map(mapNodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  const queue = [...startIds];
  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (visited.has(curId)) continue;
    visited.add(curId);
    const node = byId.get(curId);
    if (!node) continue;
    for (const nxt of node.nextIds) {
      if (!visited.has(nxt)) queue.push(nxt);
    }
  }
  return visited;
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
      desc: "随机强化牌库中 2 张初始牌（+30% 数值）并获赠 1 瓶火焰药水。",
      desc_en: "Upgrade 2 random starter cards (+30% power) and gain a Fire Potion.",
      tone: "normal",
    },
    {
      id: "neow_pact",
      icon: "🩸",
      title: "深渊契约（高风险高回报）",
      title_en: "Abyssal Pact (High Risk)",
      desc: "失去 14 点生命，换取 +135 金币、1 张附魔职业牌与 1 件随机遗物！",
      desc_en: "Lose 14 HP to gain +135 Gold, 1 Enchanted class card, and 1 random Relic!",
      tone: "risk",
    },
  ];
}

function buildClassDraftPool(state: SpireRunState): Omit<SpireDeckCard, "uid">[] {
  return [...state.classProfile.classDraftPool, ...DRAFT_COMBO_CARDS];
}

function buildShopInventory(state: SpireRunState): ShopInventory {
  const priceMult = state.ascension >= 9 ? 1.2 : 1;
  const p = (raw: number) => Math.round(raw * priceMult);
  const pool = buildClassDraftPool(state);
  const cardChoices = shuffle(pool)
    .slice(0, 4)
    .map((tpl, idx) => {
      const baseCard: SpireDeckCard = { ...tpl, uid: nextUid("shop_c"), ownerName: state.champion.entity.name };
      const card = idx === 0 ? maybeEnchantDraftCard(baseCard, 1.0) : baseCard;
      const basePrice = tpl.kind === "burst" || tpl.cost === 0 ? 78 : 56;
      return {
        card,
        price: p(basePrice + (card.enchantment ? 18 : 0)),
        sold: false,
      };
    });
  const unowned = shuffle(RUN_RELIC_POOL.filter((r) => !hasRelic(state.relics, r.id))).slice(0, 2);
  const relics = unowned.map((relic, idx) => ({ relic, price: p(145 + idx * 25), sold: false }));
  const potions = [makeRandomPotion(), makeRandomPotion()].map((potion) => ({ potion, price: p(48), sold: false }));
  return { cards: cardChoices, relics, potions, removalPrice: p(75), removalUsed: false };
}

const MYSTERY_EVENTS: Omit<SpireEventData, "resultText">[] = [
  {
    id: "ancient_forge",
    icon: "⚒️",
    title: "古老星穹铁匠铺",
    title_en: "Ancient Astral Forge",
    story: "余烬未熄的锻炉中悬浮着文明的铭文锤。你可以献出活力换取双倍锻造，或静坐片刻恢复生机。",
    story_en: "An ancient hammer floats above glowing embers. Sacrifice vitality to forge two cards, or rest by the warmth.",
    options: [
      { id: "forge_two", label: "献血双锻", label_en: "Blood-Forge 2 Cards", hint: "失去 11 生命，随机强化 2 张卡牌（+30%）", hint_en: "Lose 11 HP, upgrade 2 random cards (+30%)", tone: "risk" },
      { id: "forge_heal", label: "烤火休整", label_en: "Warm by the Hearth", hint: "回复 18 点生命值", hint_en: "Restore 18 HP", tone: "normal" },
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
      { id: "take_idol", label: "夺走神像", label_en: "Snatch the Idol", hint: "获得 +110 金币，但触发机关失去 14 生命", hint_en: "Gain +110 Gold, take 14 trap damage", tone: "risk" },
      { id: "pray_idol", label: "虔诚致敬", label_en: "Pay Respects", hint: "安全获得 +40 金币与 1 瓶随机药水", hint_en: "Safely gain +40 Gold and 1 random Potion", tone: "gold" },
    ],
  },
  {
    id: "alchemist_cauldron",
    icon: "🧪",
    title: "炼金术士的秘药坩埚",
    title_en: "Alchemist's Cauldron",
    story: "冒泡的幽绿坩埚旁摆着一排空水晶瓶，你可以灌装战备药水，或饮下原液提升体魄上限。",
    story_en: "A bubbling emerald cauldron offers combat elixirs or a permanent boost to vitality.",
    options: [
      { id: "brew_potions", label: "灌装战备药水", label_en: "Bottle Potions", hint: "获得 2 瓶随机战斗药水（填满药水栏）", hint_en: "Gain up to 2 random Potions", tone: "gold" },
      { id: "drink_elixir", label: "饮下生命原液", label_en: "Drink Vitality Draught", hint: "生命上限 +10 并立刻回复 14 HP", hint_en: "Max HP +10 and heal 14 HP", tone: "normal" },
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
      { id: "mirror_dup", label: "复制最强爆发牌", label_en: "Duplicate Best Card", hint: "将牌库中最强 1 张高费技能复制并加入牌库", hint_en: "Duplicate your strongest non-curse card into deck", tone: "gold" },
      { id: "mirror_relic", label: "击碎魔镜夺宝", label_en: "Shatter for Relic", hint: "失去 15 生命，获得 1 件随机遗物", hint_en: "Lose 15 HP, gain 1 random Relic", tone: "risk" },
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
      { id: "shrine_gold_relic", label: "献祭 75 金币求遗物", label_en: "Offer 75G for Relic", hint: "花费 75 金币（不足则改为回复 24 HP），获得 1 件遗物", hint_en: "Spend 75G for a random Relic (or heal 24 HP if short)", tone: "gold" },
    ],
  },
];

function drawCards(
  drawPile: SpireDeckCard[],
  discardPile: SpireDeckCard[],
  hand: SpireDeckCard[],
  count: number,
): {
  drawPile: SpireDeckCard[];
  discardPile: SpireDeckCard[];
  hand: SpireDeckCard[];
  drawnCards: SpireDeckCard[];
  voidDrained: number;
} {
  let d = [...drawPile];
  let disc = [...discardPile];
  const h = [...hand];
  const drawnCards: SpireDeckCard[] = [];
  let voidDrained = 0;

  for (let i = 0; i < count; i++) {
    if (h.length >= MAX_HAND_SIZE) break;
    if (d.length === 0) {
      if (disc.length === 0) break;
      d = shuffle(disc);
      disc = [];
    }
    const next = d.shift();
    if (next) {
      h.push(next);
      drawnCards.push(next);
      if (next.specialRule === "status_void") {
        voidDrained += 1;
      }
    }
  }
  return { drawPile: d, discardPile: disc, hand: h, drawnCards, voidDrained };
}

function applyEnemyDebuffWithArtifact(
  enemy: SpireEnemy,
  kind: "weak" | "vulnerable" | "burn" | "doom",
  amount: number,
): boolean {
  if (amount <= 0) return false;
  if ((kind === "weak" || kind === "vulnerable") && enemy.powers.artifact > 0) {
    enemy.powers.artifact -= 1;
    enemy.activeBanter = { zh: "先古护盾抵消减益！", en: "Artifact negated debuff!" };
    return false;
  }
  enemy[kind] += amount;
  return true;
}

function startCombatForFloor(
  base: SpireRunState,
  floor: number,
  tier: "normal" | "elite" | "boss",
): SpireRunState {
  const loop = Math.floor((floor - 1) / 36);
  const enemies = spawnEncounter(floor, tier, base.ascension);
  const relics = base.relics;

  const strength = hasRelic(relics, "prism") ? 2 : 0;
  const block = hasRelic(relics, "prophet_scroll") ? 10 : 0;
  let energy = base.maxEnergy + (hasRelic(relics, "prophet_scroll") ? 1 : 0);

  let summonHp = 0;
  let summonMaxHp = 0;
  if (hasRelic(relics, "class_phylactery")) {
    summonHp = 5;
    summonMaxHp = 16;
  }
  if (enemies.length > 0 && hasRelic(relics, "class_apple")) {
    applyEnemyDebuffWithArtifact(enemies[0], "vulnerable", 1);
  }
  for (const e of enemies) {
    if (hasRelic(relics, "class_radium")) e.doom += 4;
  }

  let initialDraw = shuffle(base.deck.map((c) => ({ ...c, effects: { ...c.effects } })));
  if (hasRelic(relics, "class_enigma")) {
    initialDraw.push(makeSoulCard());
    initialDraw = shuffle(initialDraw);
  }
  if (loop >= 1) {
    for (let c = 0; c < Math.min(3, loop); c++) initialDraw.push(makeVoidStaticCard());
    initialDraw = shuffle(initialDraw);
  }

  const drawCount = BASE_TURN_DRAW_COUNT + (hasRelic(relics, "hourglass") ? 1 : 0);
  const drawn = drawCards(initialDraw, [], [], drawCount);
  energy = Math.max(0, energy - drawn.voidDrained);

  return {
    ...base,
    phase: "combat",
    floor,
    loop,
    turn: 1,
    currentEncounterTier: tier,
    cardsPlayedThisCombat: 0,
    cardsPlayedThisTurn: 0,
    turnForcedEnded: false,
    attacksPlayedThisTurn: 0,
    cardsDrawnThisTurn: drawn.drawnCards.length,
    exhaustedThisCombat: 0,
    firstAttackDoneThisTurn: false,
    nextBurstFree: false,
    echoNextCount: 0,
    swiftEnchantUsedUids: [],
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
    newlyDealtUids: drawn.drawnCards.map((c) => c.uid),
    lastPlayTelemetry: null,
    lastBurnHandDamage: 0,
    enemies,
    selectedEnemyId: enemies[0]?.id || "",
    combatLog: [
      `第 ${floor} 层遭遇：${enemies.map((e) => e.name).join(" & ")}`,
    ],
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
  opts?: { urLevel?: number; collectionBuffs?: CollectionBuffs; ascension?: number },
): SpireRunState {
  if (!isSpireChampion(champion)) throw new Error("Only SSR and UR heroes can enter the Spire.");
  const urLevel = Math.max(1, opts?.urLevel ?? 1);
  const ascension = Math.max(0, Math.min(10, Math.round(opts?.ascension ?? 0)));
  const buffs = opts?.collectionBuffs || DEFAULT_BUFFS;
  const preview = getSpireChampionPreview(champion, urLevel, buffs);
  const cls = preview.profile;
  const maxHp = preview.maxHp;
  const startingHp = ascension >= 5 ? Math.max(1, Math.round(maxHp * 0.85)) : maxHp;
  const ownerName = champion.entity.name;

  const deck: SpireDeckCard[] = preview.starterCards.map((tpl) => ({
    ...tpl,
    uid: nextUid("cls"),
    ownerKey: champion.card_key,
    ownerName,
    ownerRarity: champion.rarity,
    effects: { ...tpl.effects },
  }));

  if (ascension >= 10) {
    deck.push(makeAscendersBaneCard());
  }

  const maxPotions = ascension >= 9 ? 2 : 3;

  return {
    phase: "neow",
    ascension,
    act: 1,
    floor: 0,
    loop: 0,
    turn: 1,
    totalTurns: 0,
    cardsPlayedThisCombat: 0,
    cardsPlayedThisTurn: 0,
    turnForcedEnded: false,
    attacksPlayedThisTurn: 0,
    cardsDrawnThisTurn: 0,
    exhaustedThisCombat: 0,
    firstAttackDoneThisTurn: false,
    nextBurstFree: false,
    echoNextCount: 0,
    swiftEnchantUsedUids: [],
    champion,
    championLevel: urLevel,
    classProfile: cls,
    collectionBuffs: buffs,
    summonHp: 0,
    summonMaxHp: 0,
    hp: startingHp,
    maxHp,
    gold: Math.round(99 * (1 + Math.min(35, buffs.gold_pct || 0) / 100)),
    potions: [makeRandomPotion()],
    maxPotions,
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
    newlyDealtUids: [],
    lastPlayTelemetry: null,
    lastBurnHandDamage: 0,
    relics: [{ ...cls.startingRelic, sourceHero: ownerName }],
    mapNodes: generateActMap(1, ascension),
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

export function isCardPlayable(card: SpireDeckCard, state: SpireRunState): boolean {
  if (state.phase !== "combat" || state.hp <= 0 || state.turnForcedEnded) return false;
  if (card.unplayable) return false;
  return effectiveCardCost(card, state) <= state.energy;
}

export function previewCardDamage(
  baseDamage: number,
  state: SpireRunState,
  target: SpireEnemy | undefined,
  card?: SpireDeckCard,
): { value: number; tone: "normal" | "buff" | "debuff" } {
  let raw = baseDamage;
  if (card?.specialRule === "draw_scaling") {
    const extraDraws = Math.max(0, state.cardsDrawnThisTurn - BASE_TURN_DRAW_COUNT);
    raw += extraDraws * 4;
  }
  if (card?.specialRule === "exhaust_scaling") raw += state.exhaustedThisCombat * 4;
  if (card?.specialRule === "body_slam") raw = Math.max(0, state.block);

  let val = raw + state.strength;
  if (state.weak > 0) val = Math.floor(val * 0.75);
  if (target && target.vulnerable > 0) val = Math.floor(val * 1.5);
  val = Math.max(0, val);
  const tone = val > baseDamage ? "buff" : val < baseDamage ? "debuff" : "normal";
  return { value: val, tone };
}

export function estimateIncomingEnemyDamage(state: SpireRunState): {
  rawTotal: number;
  unblockedHpLoss: number;
} {
  let rawTotal = 0;
  let vulnerable = state.vulnerable;
  for (const e of state.enemies) {
    if (e.hp <= 0) continue;
    if (e.doom >= e.hp || e.burn >= e.hp) continue;
    const intent = e.intent;
    if (intent.type !== "attack" && intent.type !== "multi" && intent.type !== "debuff") continue;
    let perHit = intent.value + e.strength;
    if (e.weak > 0) perHit = Math.floor(perHit * 0.75);
    if (vulnerable > 0) perHit = Math.floor(perHit * 1.5);
    perHit = Math.max(1, perHit);
    const hits = intent.type === "multi" ? intent.hits || 2 : 1;
    rawTotal += perHit * hits;
    vulnerable += intent.secondaryVuln || 0;
  }
  const burnCardsInHand = state.hand.filter((c) => c.specialRule === "status_burn").length;
  const burnDamage = burnCardsInHand * BURN_END_TURN_DAMAGE;
  const burnHpLoss = Math.max(0, burnDamage - state.block);
  const remainingBlock = Math.max(0, state.block - burnDamage);
  return {
    rawTotal: rawTotal + burnDamage,
    unblockedHpLoss: burnHpLoss + Math.max(0, rawTotal - remainingBlock - state.summonHp),
  };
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
    const upgradable = shuffle(next.deck.filter((c) => !c.upgraded && c.kind !== "curse")).slice(0, 2);
    for (const c of upgradable) {
      Object.assign(c, previewUpgradedCard(c));
    }
    if (next.potions.length < next.maxPotions) {
      next.potions.push({ ...POTION_CATALOG[0], uid: nextUid("pot") });
    }
  } else if (optionId === "neow_pact") {
    next.hp = Math.max(8, next.hp - 14);
    next.gold += 135;
    const pool = next.classProfile.classDraftPool;
    const rareTpl = pool[Math.floor(Math.random() * pool.length)];
    const enchanted = maybeEnchantDraftCard(
      { ...rareTpl, uid: nextUid("neow_c"), ownerName: next.champion.entity.name },
      1.0,
    );
    next.deck.push(enchanted);
    const rel = pickRandomUnownedRelic(next.relics);
    if (rel) next.relics.push(rel);
  }
  return next;
}

export function enterMapNode(state: SpireRunState, nodeId: string): SpireRunState {
  if (state.phase !== "map") return state;
  const allowed = getSelectableMapNodeIds(state);
  if (!allowed.has(nodeId)) return state;
  const target = state.mapNodes.find((n) => n.id === nodeId);
  if (!target) return state;

  const nextFloor = state.floor + 1;
  const nextLoop = Math.floor((Math.max(1, nextFloor) - 1) / 36);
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
    newlyDealtUids: [],
    lastPlayTelemetry: null,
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
        gold: Math.round((42 + Math.floor(Math.random() * 28)) * (1 + Math.min(35, base.collectionBuffs.gold_pct || 0) / 100)),
        relic: pickRandomUnownedRelic(base.relics),
        potion: Math.random() < 0.7 ? makeRandomPotion() : undefined,
      },
    };
  }
  const ev = MYSTERY_EVENTS[Math.floor(Math.random() * MYSTERY_EVENTS.length)];
  return { ...base, phase: "event", activeEvent: { ...ev } };
}

export function returnToMapOrNextAct(state: SpireRunState): SpireRunState {
  if (state.currentMapRow >= ACT_MAP_TOTAL_ROWS) {
    const nextAct = state.act + 1;
    const healRatio = state.ascension >= 5 ? 0.5 : 0.7;
    const heal = Math.round((state.maxHp - state.hp) * healRatio);
    return {
      ...state,
      act: nextAct,
      hp: Math.min(state.maxHp, state.hp + heal),
      mapNodes: generateActMap(nextAct, state.ascension),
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
  let gold = tier === "boss" ? 95 : tier === "elite" ? 42 : 16 + Math.floor(Math.random() * 11);
  gold = Math.round(gold * (1 + Math.min(35, state.collectionBuffs.gold_pct || 0) / 100));
  if (hasRelic(state.relics, "gold_idol")) gold = Math.round(gold * 1.3);

  const dropPotionChance = tier === "boss" ? 1 : tier === "elite" ? 0.75 : 0.42;
  const potion = Math.random() < dropPotionChance ? makeRandomPotion() : undefined;
  const relic = tier === "boss" || tier === "elite" ? pickRandomUnownedRelic(state.relics) : undefined;
  const classPicks = shuffle(state.classProfile.classDraftPool).slice(0, 2);
  const neutralPick = DRAFT_COMBO_CARDS[Math.floor(Math.random() * DRAFT_COMBO_CARDS.length)];
  const enchantChance = tier === "boss" ? 0.85 : tier === "elite" ? 0.48 : 0.14;
  const cardChoices = [...classPicks, neutralPick].map((tpl) =>
    maybeEnchantDraftCard(
      {
        ...tpl,
        uid: nextUid("draft"),
        ownerName: state.champion.entity.name,
      },
      enchantChance,
    ),
  );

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
  if (next.hp <= 0) return finalizeDefeat(next);
  let healAfter = hasRelic(next.relics, "chalice") ? 8 : 0;
  healAfter = Math.round(healAfter * (1 + Math.min(35, next.collectionBuffs.gold_pct || 0) / 100));
  next.hp = Math.min(next.maxHp, next.hp + healAfter);
  next.totalTurns += next.turn;
  next.phase = "reward";
  next.spoils = buildBattleSpoils(next);
  next.newlyDealtUids = [];
  next.lastEvent = "win";
  next.combatLog.unshift(`第 ${next.floor} 层胜利！`);
  return next;
}

function finalizeDefeat(state: SpireRunState): SpireRunState {
  return { ...state, phase: "defeat", lastEvent: "lose", totalTurns: state.totalTurns + state.turn };
}

function checkMonsterMidFightReactions(
  enemy: SpireEnemy,
  discardPile: SpireDeckCard[],
  phaseShiftedIds: string[],
  combatLog: string[],
) {
  if (enemy.hp <= 0 || enemy.phaseTriggered || enemy.hp > enemy.maxHp * 0.5) return;

  if (enemy.powers.corrosiveSplit) {
    enemy.phaseTriggered = true;
    enemy.block += 14;
    enemy.strength += 2;
    discardPile.push(makeStatusCard("slimed"));
    enemy.activeBanter = { zh: "咕噜……酸液裂变护壳！", en: "Gurgle... corrosive split carapace!" };
    phaseShiftedIds.push(enemy.id);
    combatLog.unshift(`⚠️ ${enemy.name} 半血触发「酸液裂变」：获得 14 护盾与 +2 力量！`);
  } else if (enemy.powers.phaseShift) {
    enemy.phaseTriggered = true;
    enemy.weak = 0;
    enemy.vulnerable = 0;
    enemy.block += 26;
    enemy.strength += 3;
    discardPile.push(makeStatusCard("burn"), makeStatusCard(enemy.archetypeId === "babel" ? "void" : "burn"));
    enemy.activeBanter = {
      zh: "核心限制解除——二阶段觉醒！！",
      en: "Limiters released — Phase 2 Awakening!!",
    };
    phaseShiftedIds.push(enemy.id);
    combatLog.unshift(`👑 ${enemy.name} 半血觉醒：净除减益，+26 护盾、+3 力量并注入状态干扰牌！`);
  }
}

export function playSpireCard(state: SpireRunState, cardUid: string): SpireRunState {
  if (state.phase !== "combat") return state;
  const idx = state.hand.findIndex((c) => c.uid === cardUid);
  if (idx < 0) return state;
  const card = state.hand[idx];
  if (!isCardPlayable(card, state)) return state;
  const actualCost = effectiveCardCost(card, state);
  if (actualCost > state.energy) return state;

  const consumedFreeBurst = state.nextBurstFree && (card.kind === "burst" || card.ethereal);

  const telemetry: CardPlayTelemetry = {
    cardUid: card.uid,
    cardKind: card.kind,
    exhausted: Boolean(card.exhaust),
    hits: [],
    thornsTaken: 0,
    enrageTriggeredIds: [],
    phaseShiftedIds: [],
    timeWarpTriggered: false,
    newlyDrawnUids: [],
    voidEnergyLost: 0,
  };

  const next: SpireRunState = {
    ...state,
    energy: state.energy - actualCost,
    cardsPlayedThisCombat: state.cardsPlayedThisCombat + 1,
    cardsPlayedThisTurn: state.cardsPlayedThisTurn + 1,
    nextBurstFree: consumedFreeBurst ? false : state.nextBurstFree,
    swiftEnchantUsedUids: [...state.swiftEnchantUsedUids],
    hand: state.hand.filter((_, i) => i !== idx),
    drawPile: [...state.drawPile],
    discardPile: [...state.discardPile],
    exhaustPile: [...state.exhaustPile],
    enemies: state.enemies.map((e) => ({ ...e, powers: { ...e.powers } })),
    newlyDealtUids: [],
    lastPlayTelemetry: telemetry,
    combatLog: [...state.combatLog],
    lastEvent: "play",
  };

  const triggerCardDraw = (count: number) => {
    if (count <= 0) return;
    const d = drawCards(next.drawPile, next.discardPile, next.hand, count);
    next.drawPile = d.drawPile;
    next.discardPile = d.discardPile;
    next.hand = d.hand;
    next.cardsDrawnThisTurn += d.drawnCards.length;
    for (const dc of d.drawnCards) telemetry.newlyDrawnUids.push(dc.uid);
    if (d.voidDrained > 0) {
      next.energy = Math.max(0, next.energy - d.voidDrained);
      telemetry.voidEnergyLost += d.voidDrained;
      next.combatLog.unshift(`🕳️ 抽到「虚空」，流失 ${d.voidDrained}⚡ 能量！`);
    }
  };

  // Enchantment OnPlay bonuses (STS2 13 - 添加新附魔)
  if (card.enchantment?.id === "leech") {
    next.hp = Math.min(next.maxHp, next.hp + card.enchantment.bonus);
  }
  if (card.enchantment?.id === "swift" && !next.swiftEnchantUsedUids.includes(card.uid)) {
    next.swiftEnchantUsedUids.push(card.uid);
    triggerCardDraw(1);
  }

  // Class Starting Relic reactions!
  if (hasRelic(next.relics, "class_apple") && next.cardsPlayedThisTurn % 4 === 0) {
    triggerCardDraw(1);
  }
  if (hasRelic(next.relics, "class_enigma") && actualCost === 0 && card.kind !== "status") {
    next.block += 2;
  }

  // Monster Enrage reaction (Spectral Knight: playing non-Attack Skill fuels Enrage!)
  const isSkillCard = card.kind === "utility" || card.kind === "buff" || card.kind === "control";
  if (isSkillCard) {
    for (const enemy of next.enemies) {
      if (enemy.hp > 0 && enemy.powers.enrage > 0) {
        enemy.strength += enemy.powers.enrage;
        enemy.activeBanter = { zh: `激怒！力量 +${enemy.powers.enrage}！`, en: `Enraged! +${enemy.powers.enrage} STR!` };
        telemetry.enrageTriggeredIds.push(enemy.id);
        next.combatLog.unshift(`😡 ${enemy.name}「激怒」触发：获得 +${enemy.powers.enrage} 力量！`);
      }
    }
  }

  let repeats = 1;
  if (card.kind !== "status" && card.kind !== "curse") {
    if (next.echoNextCount > 0 && card.specialRule !== "echo_next") {
      repeats += 1;
      next.echoNextCount -= 1;
    }
    if (hasRelic(next.relics, "echo_bell") && next.cardsPlayedThisCombat % 6 === 0) {
      repeats += 1;
    }
  }

  if (actualCost >= 2 && hasRelic(next.relics, "quantum_aegis")) next.block += 6;
  if ((card.kind === "attack" || card.kind === "burst") && hasRelic(next.relics, "iron_resolve")) next.block += 2;

  const takeThornsDamage = (amount: number, sourceName: string) => {
    if (amount <= 0) return;
    let rem = amount;
    if (next.block > 0) {
      const ab = Math.min(next.block, rem);
      next.block -= ab;
      rem -= ab;
    }
    if (rem > 0) {
      next.hp = Math.max(0, next.hp - rem);
      telemetry.thornsTaken += rem;
      next.combatLog.unshift(`🌵 ${sourceName} 荆棘反伤 ${rem} 点生命！`);
    }
  };

  const dealToEnemy = (enemy: SpireEnemy, baseDmg: number, pierce: boolean, refCard?: SpireDeckCard) => {
    if (next.hp <= 0) return 0;
    const { value } = previewCardDamage(baseDmg, next, enemy, refCard);
    let dmg = value;
    let blocked = 0;
    if (!pierce && enemy.block > 0) {
      blocked = Math.min(enemy.block, dmg);
      enemy.block -= blocked;
      dmg -= blocked;
    }
    enemy.hp = Math.max(0, enemy.hp - dmg);
    if (dmg > 0 && enemy.powers.platedArmor > 0) {
      enemy.powers.platedArmor = Math.max(0, enemy.powers.platedArmor - 1);
    }
    telemetry.hits.push({ enemyId: enemy.id, damage: dmg, blocked });
    if (enemy.powers.thorns > 0) {
      takeThornsDamage(enemy.powers.thorns, enemy.name);
    }
    checkMonsterMidFightReactions(enemy, next.discardPile, telemetry.phaseShiftedIds, next.combatLog);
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
    if (alive.length === 0 || next.hp <= 0) break;
    const target = alive.find((e) => e.id === next.selectedEnemyId) || alive[0];

    if (card.specialRule === "void_static" || card.specialRule === "status_slimed") {
      next.combatLog.unshift(`清理消耗了「${card.name}」`);
      break;
    }
    if (card.specialRule === "anger") next.discardPile.push({ ...card, uid: nextUid("anger") });
    if (card.specialRule === "blood_aoe") next.hp = Math.max(1, next.hp - 3);
    if (card.specialRule === "gain_strength") next.strength += card.upgraded ? 4 : 3;
    if (card.specialRule === "echo_next") next.echoNextCount += 1;
    if (card.specialRule === "next_burst_free") next.nextBurstFree = true;
    if (card.specialRule === "add_souls") {
      const soul = makeSoulCard();
      if (next.hand.length < MAX_HAND_SIZE) {
        next.hand.push(soul);
        telemetry.newlyDrawnUids.push(soul.uid);
      } else {
        next.drawPile = shuffle([...next.drawPile, soul]);
      }
    }
    if (eff.summon) addSummon(eff.summon);

    if (card.specialRule === "summon_bone_crush") {
      if (next.summonHp > 0) {
        let tot = 0;
        for (const e of alive) tot += dealToEnemy(e, eff.aoe_damage || 10, false);
        next.block += eff.block || 9;
        next.combatLog.unshift(`${card.name} 协同横扫 ${tot} 伤并获 ${eff.block || 9} 盾！`);
        next.lastEvent = "hit";
      } else {
        addSummon(4);
        next.combatLog.unshift("构装体尚未就绪，紧急召唤 +4 生命！");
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
      const hits = Math.min(4, 1 + next.attacksPlayedThisTurn);
      let total = 0;
      for (let h = 0; h < hits; h++) {
        if (target.hp <= 0) break;
        total += dealToEnemy(target, eff.damage || 5, false);
      }
      next.attacksPlayedThisTurn += 1;
      next.combatLog.unshift(`${card.name} 触发 ${hits} 连段，造成 ${total} 点伤害！`);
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
            for (const e of next.enemies) if (e.hp > 0) dealToEnemy(e, 5, false);
          }
        }
      }
    }

    if (next.hp <= 0) break;
    if (eff.block) {
      next.block += eff.block;
      if (next.lastEvent !== "hit") next.lastEvent = "block";
    }
    if (eff.heal) {
      const hAmt = Math.round(eff.heal * (1 + Math.min(35, next.collectionBuffs.gold_pct || 0) / 100));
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
    const applyTargets =
      eff.aoe_damage || card.specialRule === "doom_aoe"
        ? livingAfter
        : target && target.hp > 0
          ? [target]
          : [];

    for (const t of applyTargets) {
      if (eff.weak) applyEnemyDebuffWithArtifact(t, "weak", eff.weak);
      if (eff.vulnerable) {
        const applied = applyEnemyDebuffWithArtifact(t, "vulnerable", eff.vulnerable);
        if (applied && hasRelic(next.relics, "vuln_lens")) {
          triggerCardDraw(1);
        }
      }
      if (card.specialRule === "double_debuff") {
        t.vulnerable = Math.min(20, t.vulnerable * 2);
        t.weak = Math.min(20, t.weak * 2);
      }
      if (eff.burn) t.burn += eff.burn;
      if (eff.doom) t.doom += eff.doom;
      if (card.specialRule === "double_burn") t.burn = Math.min(999, t.burn * 2);
      if (card.specialRule === "doom_double") {
        t.doom = Math.min(999, t.doom * 2);
        t.burn = Math.min(999, t.burn * 2);
      }
      if (t.doom > 0 && t.doom >= t.hp) {
        t.hp = 0;
        telemetry.hits.push({ enemyId: t.id, damage: t.doom, blocked: 0, doomKill: true });
        next.combatLog.unshift(`☢️ 临界灾厄触发！瞬间处决 ${t.name}！`);
        next.lastEvent = "hit";
      }
    }

    if (eff.draw) {
      triggerCardDraw(eff.draw);
    }
  }

  // Chronos Devourer Time Warp Counter (every 12th card forcibly drains remaining energy & buffs boss!)
  for (const enemy of next.enemies) {
    if (enemy.hp > 0 && enemy.powers.timeWarpLimit) {
      enemy.powers.timeWarpCount = (enemy.powers.timeWarpCount || 0) + 1;
      if (enemy.powers.timeWarpCount >= enemy.powers.timeWarpLimit) {
        enemy.powers.timeWarpCount = 0;
        enemy.strength += 3;
        enemy.block += 16;
        enemy.hp = Math.min(enemy.maxHp, enemy.hp + 18);
        next.energy = 0;
        next.turnForcedEnded = true;
        telemetry.timeWarpTriggered = true;
        enemy.activeBanter = { zh: "十二响钟鸣——时间静止！！", en: "Twelve chimes — TIME STOPS!!" };
        next.combatLog.unshift("⌛ 时间扭曲发动！本回合能量归零，时间吞噬者 +3 力量并回复 18 生命！");
      }
    }
  }

  next.newlyDealtUids = telemetry.newlyDrawnUids;
  // Keep the card in play until its draws resolve; it cannot draw itself from an empty pile.
  if (card.exhaust) {
    next.exhaustPile.push(card);
    next.exhaustedThisCombat += 1;
  }
  if (!card.exhaust) next.discardPile.push(card);
  next.combatLog = next.combatLog.slice(0, 6);
  if (next.hp <= 0) return finalizeDefeat(next);
  const remaining = next.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) return finalizeVictory(next);
  if (!remaining.some((e) => e.id === next.selectedEnemyId)) next.selectedEnemyId = remaining[0].id;
  return next;
}

export function drinkSpirePotion(state: SpireRunState, potionUid: string): SpireRunState {
  if (state.phase !== "combat" || state.hp <= 0 || state.turnForcedEnded) return state;
  const idx = state.potions.findIndex((p) => p.uid === potionUid);
  if (idx < 0) return state;
  const pot = state.potions[idx];
  const next: SpireRunState = {
    ...state,
    potions: state.potions.filter((_, i) => i !== idx),
    discardPile: [...state.discardPile],
    enemies: state.enemies.map((e) => ({ ...e, powers: { ...e.powers } })),
    newlyDealtUids: [],
    combatLog: [...state.combatLog],
  };

  if (pot.id === "fire") {
    const target =
      next.enemies.find((e) => e.id === next.selectedEnemyId && e.hp > 0) ||
      next.enemies.find((e) => e.hp > 0);
    if (target) {
      let dmg = 22;
      if (target.block > 0) {
        const ab = Math.min(target.block, dmg);
        target.block -= ab;
        dmg -= ab;
      }
      target.hp = Math.max(0, target.hp - dmg);
      checkMonsterMidFightReactions(target, next.discardPile, [], next.combatLog);
      next.combatLog.unshift(`🔥 火焰药水轰击 ${target.name} 22 点伤害！`);
      next.lastEvent = "hit";
    }
  } else if (pot.id === "block") {
    next.block += 14;
    next.combatLog.unshift("🧪 铁壁药水：获得 14 点格挡！");
    next.lastEvent = "block";
  } else if (pot.id === "strength") {
    next.strength += 2;
    next.combatLog.unshift("💪 狂暴药水：本场战斗力量 +2！");
  } else if (pot.id === "energy") {
    next.energy += 2;
    next.combatLog.unshift("⚡ 星能药水：能量 +2！");
  } else if (pot.id === "swift") {
    const drawn = drawCards(next.drawPile, next.discardPile, next.hand, 3);
    next.drawPile = drawn.drawPile;
    next.discardPile = drawn.discardPile;
    next.hand = drawn.hand;
    next.cardsDrawnThisTurn += drawn.drawnCards.length;
    next.newlyDealtUids = drawn.drawnCards.map((c) => c.uid);
    next.energy = Math.max(0, next.energy - drawn.voidDrained);
    next.combatLog.unshift("🌪️ 迅捷药水：抽取 3 张牌！");
  } else if (pot.id === "heal") {
    next.hp = Math.min(next.maxHp, next.hp + 18);
    next.combatLog.unshift("❤️ 生命甘露：回复 18 点生命！");
  }

  const remaining = next.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) return finalizeVictory(next);
  if (!remaining.some((e) => e.id === next.selectedEnemyId)) next.selectedEnemyId = remaining[0].id;
  return next;
}

export function discardHandForEnemyTurn(state: SpireRunState): SpireRunState {
  if (state.phase !== "combat") return state;
  const burnCount = state.hand.filter((c) => c.specialRule === "status_burn").length;
  let burnHpLoss = 0;
  let block = state.block;
  let hp = state.hp;
  const combatLog = [...state.combatLog];

  if (burnCount > 0) {
    let totalBurn = burnCount * BURN_END_TURN_DAMAGE;
    if (block > 0) {
      const ab = Math.min(block, totalBurn);
      block -= ab;
      totalBurn -= ab;
    }
    if (totalBurn > 0) {
      hp = Math.max(0, hp - totalBurn);
      burnHpLoss = totalBurn;
    }
    combatLog.unshift(`🔥 手中残留 ${burnCount} 张「灼伤」爆炸，受到 ${burnCount * BURN_END_TURN_DAMAGE} 点火焰伤害！`);
  }

  const toExhaust = state.hand.filter((c) => c.ethereal);
  const toDiscard = state.hand.filter((c) => !c.ethereal);
  return {
    ...state,
    hp,
    block,
    lastBurnHandDamage: burnHpLoss,
    exhaustPile: [...state.exhaustPile, ...toExhaust],
    exhaustedThisCombat: state.exhaustedThisCombat + toExhaust.length,
    discardPile: [...state.discardPile, ...toDiscard],
    hand: [],
    newlyDealtUids: [],
    combatLog: combatLog.slice(0, 6),
    phase: hp <= 0 ? "defeat" : "combat",
    totalTurns: state.totalTurns + (hp <= 0 ? state.turn : 0),
    lastEvent: hp <= 0 ? "lose" : "enemy",
  };
}

export function resolveSingleEnemyTurn(
  state: SpireRunState,
  enemyIndex: number,
): { next: SpireRunState; outcome: EnemyStepOutcome | null } {
  if (state.phase !== "combat" || state.hp <= 0) return { next: state, outcome: null };
  const enemies = state.enemies.map((e) => ({ ...e, powers: { ...e.powers } }));
  const e = enemies[enemyIndex];
  if (!e || e.hp <= 0) return { next: state, outcome: null };

  const next: SpireRunState = {
    ...state,
    discardPile: [...state.discardPile],
    drawPile: [...state.drawPile],
    enemies,
    combatLog: [...state.combatLog],
  };

  if (e.doom > 0 && e.doom >= e.hp) {
    e.hp = 0;
    next.combatLog.unshift(`☢️ ${e.name} 因临界灾厄直接坍缩！`);
    return {
      next,
      outcome: {
        enemyId: e.id,
        enemyName: e.name,
        intentType: e.intent.type,
        hitsLanded: [],
        hpLoss: 0,
        blocked: 0,
        summonAbsorbed: 0,
        burnDmg: 0,
        doomExecuted: true,
        diedToBurn: false,
      },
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
        outcome: {
          enemyId: e.id,
          enemyName: e.name,
          intentType: e.intent.type,
          hitsLanded: [],
          hpLoss: 0,
          blocked: 0,
          summonAbsorbed: 0,
          burnDmg,
          doomExecuted: false,
          diedToBurn: true,
        },
      };
    }
  }

  e.block = 0;
  const intent = e.intent;
  e.activeBanter = intent.banter || null;

  const calcEnemyHit = (raw: number) => {
    let dmg = raw + e.strength;
    if (e.weak > 0) dmg = Math.floor(dmg * 0.75);
    if (next.vulnerable > 0) dmg = Math.floor(dmg * 1.5);
    return Math.max(1, dmg);
  };

  let hpLoss = 0;
  let blocked = 0;
  let summonAbsorbed = 0;
  const hitsLanded: number[] = [];

  const absorbHit = (dmg: number) => {
    hitsLanded.push(dmg);
    let rem = dmg;
    if (next.block > 0) {
      const ab = Math.min(next.block, rem);
      next.block -= ab;
      blocked += ab;
      rem -= ab;
    }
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
    if (intent.secondaryWeak) next.weak += intent.secondaryWeak;
    if (intent.secondaryVuln) next.vulnerable += intent.secondaryVuln;
    if (intent.type === "debuff" && !intent.secondaryWeak && !intent.secondaryVuln && !intent.statusCard) {
      next.weak += 1;
      next.vulnerable += 1;
    }
  } else if (intent.type === "multi") {
    const hits = intent.hits || 2;
    for (let h = 0; h < hits; h++) absorbHit(calcEnemyHit(intent.value));
  } else if (intent.type === "block") {
    e.block += intent.value;
  } else if (intent.type === "buff") {
    e.strength += intent.value;
  }

  if (intent.secondaryBlock) e.block += intent.secondaryBlock;
  if (intent.secondaryStrength) e.strength += intent.secondaryStrength;

  let statusAdded: { kind: StatusCardKind; count: number } | undefined;
  if (intent.statusCard) {
    const count = intent.statusCount || 1;
    statusAdded = { kind: intent.statusCard, count };
    for (let c = 0; c < count; c++) {
      const stCard = makeStatusCard(intent.statusCard);
      if (intent.statusCard === "dazed" || intent.statusCard === "void") {
        next.drawPile = shuffle([...next.drawPile, stCard]);
      } else {
        next.discardPile.push(stCard);
      }
    }
    next.combatLog.unshift(`☠️ ${e.name} 向你的牌堆塞入了 ${count} 张「${makeStatusCard(intent.statusCard).name}」！`);
  }

  // End-of-turn Monster Innate Powers (Plated Armor, Metallicize, Ritual!)
  if (e.powers.platedArmor > 0) e.block += e.powers.platedArmor;
  if (e.powers.metallicize > 0) e.block += e.powers.metallicize;
  if (e.powers.ritual > 0) {
    e.strength += e.powers.ritual;
    next.combatLog.unshift(`🔥 ${e.name}「邪火仪式」获得 +${e.powers.ritual} 力量！`);
  }

  if (hitsLanded.length > 0) {
    next.combatLog.unshift(
      `${e.name}「${intent.moveTitle}」：损失 ${hpLoss} 生命${blocked > 0 ? `（格挡 ${blocked}）` : ""}${summonAbsorbed > 0 ? `（构装体承伤 ${summonAbsorbed}）` : ""}`,
    );
  } else if (intent.type === "block" || intent.type === "buff") {
    next.combatLog.unshift(`${e.name} 施展「${intent.moveTitle}」！`);
  }

  if (next.loop >= 1 && next.turn % 2 === 0) e.strength += next.loop * 2;
  e.weak = Math.max(0, e.weak - 1);
  e.vulnerable = Math.max(0, e.vulnerable - 1);
  e.intentStep += 1;
  e.intent = buildEnemyIntent(e, next.floor, next.loop, next.ascension);
  next.combatLog = next.combatLog.slice(0, 6);

  return {
    next,
    outcome: {
      enemyId: e.id,
      enemyName: e.name,
      intentType: intent.type,
      hitsLanded,
      hpLoss,
      blocked,
      summonAbsorbed,
      burnDmg,
      statusAdded,
      banter: intent.banter,
      doomExecuted: false,
      diedToBurn: false,
    },
  };
}

export function finishEnemyTurnAndDraw(state: SpireRunState): SpireRunState {
  if (state.phase !== "combat") return state;
  if (state.hp <= 0) return finalizeDefeat(state);
  const remaining = state.enemies.filter((e) => e.hp > 0);
  if (remaining.length === 0) return finalizeVictory({ ...state, combatLog: [...state.combatLog] });

  const next: SpireRunState = {
    ...state,
    enemies: state.enemies.map((e) => ({ ...e, powers: { ...e.powers }, activeBanter: null })),
    turn: state.turn + 1,
    cardsPlayedThisTurn: 0,
    turnForcedEnded: false,
    attacksPlayedThisTurn: 0,
    firstAttackDoneThisTurn: false,
    nextBurstFree: false,
    echoNextCount: 0,
    lastBurnHandDamage: 0,
    weak: Math.max(0, state.weak - 1),
    vulnerable: Math.max(0, state.vulnerable - 1),
  };

  next.block = hasRelic(next.relics, "barricade") ? Math.floor(next.block * 0.5) : 0;
  if (hasRelic(next.relics, "class_phylactery")) {
    next.summonHp += 2;
    next.summonMaxHp = Math.max(next.summonMaxHp, next.summonHp, 12);
  }
  if (hasRelic(next.relics, "class_radium")) {
    for (const e of next.enemies) {
      if (e.hp > 0) {
        e.doom += 4;
        if (e.doom >= e.hp) e.hp = 0;
      }
    }
  }
  if (next.enemies.every((e) => e.hp <= 0)) return finalizeVictory(next);

  let energy = next.maxEnergy + (hasRelic(next.relics, "clockwork") && next.turn % 2 === 0 ? 1 : 0);
  const drawCount = BASE_TURN_DRAW_COUNT + (hasRelic(next.relics, "hourglass") ? 1 : 0);
  const drawn = drawCards(next.drawPile, next.discardPile, [], drawCount);
  energy = Math.max(0, energy - drawn.voidDrained);
  if (drawn.voidDrained > 0) {
    next.combatLog = [`🕳️ 抽到「虚空」流失 ${drawn.voidDrained}⚡ 能量！`, ...next.combatLog].slice(0, 6);
  }

  next.energy = energy;
  next.drawPile = drawn.drawPile;
  next.discardPile = drawn.discardPile;
  next.hand = drawn.hand;
  next.newlyDealtUids = drawn.drawnCards.map((c) => c.uid);
  next.cardsDrawnThisTurn = drawn.drawnCards.length;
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
    next.gold += 12;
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
    const bonus = hasRelic(next.relics, "royal_pillow") ? 16 : 0;
    next.hp = Math.min(next.maxHp, next.hp + Math.round(next.maxHp * 0.3) + bonus);
  } else if (action === "upgrade" && upgradeCardUid) {
    const target = next.deck.find((c) => c.uid === upgradeCardUid);
    if (target && !target.upgraded && target.kind !== "curse") {
      Object.assign(target, previewUpgradedCard(target));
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
    const targetCard = next.deck.find((c) => c.uid === indexOrUid);
    if (!shop.removalUsed && next.gold >= shop.removalPrice && next.deck.length > 4 && targetCard && !targetCard.cannotRemove) {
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
    next.hp = Math.max(1, next.hp - 11);
    const list = shuffle(next.deck.filter((c) => !c.upgraded && c.kind !== "curse")).slice(0, 2);
    for (const c of list) {
      Object.assign(c, previewUpgradedCard(c));
    }
    res = `献出 11 点生命，成功锻造强化了 ${list.length} 张技能卡！`;
  } else if (optionId === "forge_heal") {
    next.hp = Math.min(next.maxHp, next.hp + 18);
    res = "在余烬旁休整片刻，回复了 18 点生命。";
  } else if (optionId === "take_idol") {
    next.hp = Math.max(1, next.hp - 14);
    next.gold += 110;
    res = "夺下黄金神像！获得 +110 金币，但被石箭擦伤失去 14 点生命。";
  } else if (optionId === "pray_idol") {
    next.gold += 40;
    if (next.potions.length < next.maxPotions) next.potions.push(makeRandomPotion());
    res = "古神像赐予你 +40 金币与 1 瓶战斗药水。";
  } else if (optionId === "brew_potions") {
    let added = 0;
    while (added < 2 && next.potions.length < next.maxPotions) {
      next.potions.push(makeRandomPotion());
      added += 1;
    }
    res = added > 0 ? `成功灌装了 ${added} 瓶战备药水！` : "药水栏已满，顺手收集了 30 金币。";
    if (added === 0) next.gold += 30;
  } else if (optionId === "drink_elixir") {
    next.maxHp += 10;
    next.hp = Math.min(next.maxHp, next.hp + 14);
    res = "生命原液涌入体内：生命上限 +10，并回复 14 HP！";
  } else if (optionId === "mirror_dup") {
    const best = [...next.deck].filter((c) => c.kind !== "curse").sort((a, b) => b.cost - a.cost)[0];
    if (best) next.deck.push({ ...best, uid: nextUid("mirror") });
    res = best ? `魔镜成功复制了「${best.name}」并加入你的牌库！` : "魔镜静默无声。";
  } else if (optionId === "mirror_relic") {
    next.hp = Math.max(1, next.hp - 15);
    const rel = pickRandomUnownedRelic(next.relics);
    if (rel) next.relics.push(rel);
    res = rel ? `承受 15 点反噬，从镜中夺得遗物「${rel.name}」！` : "承受 15 点反噬，拾获 +85 金币。";
    if (!rel) next.gold += 85;
  } else if (optionId === "shrine_purge") {
    const weak =
      next.deck.find((c) => !c.upgraded && !c.cannotRemove && c.cost <= 1 && c.kind !== "curse") ||
      next.deck.find((c) => !c.cannotRemove);
    if (weak && next.deck.length > 4) {
      next.deck = next.deck.filter((c) => c.uid !== weak.uid);
      res = `圣坛净化了「${weak.name}」，你的牌组抽牌循环更加丝滑！`;
    } else {
      res = "牌库已极致精简，圣坛为你回复 14 HP。";
      next.hp = Math.min(next.maxHp, next.hp + 14);
    }
  } else if (optionId === "shrine_gold_relic") {
    if (next.gold >= 75) {
      next.gold -= 75;
      const rel = pickRandomUnownedRelic(next.relics);
      if (rel) next.relics.push(rel);
      res = rel ? `献祭 75 金币，圣坛赐予你「${rel.name}」！` : "圣坛赐予你生命上限 +12。";
      if (!rel) next.maxHp += 12;
    } else {
      next.hp = Math.min(next.maxHp, next.hp + 24);
      res = "金币不足 75，圣坛慈悲地为你回复了 24 点生命。";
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
