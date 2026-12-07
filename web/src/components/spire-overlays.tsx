"use client";

import { useId } from "react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import { ALL_COMPENDIUM_MONSTERS, DRAFT_COMBO_CARDS, POTION_CATALOG, RUN_RELIC_POOL, UR_CLASS_PROFILES,
  type SpireDeckCard, type SpireRelic, type UrClassProfile } from "@/lib/spire-engine";
import { SpireCardArtSvg, SpireMonsterSvg } from "./spire-monsters";
import { Modal } from "./ui";

export type SpireCompendiumTab = "cards" | "relics" | "potions" | "monsters";

export function SpireCardNumbers({ card }: { card: Pick<SpireDeckCard, "effects"> }) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const effects = card.effects;
  const entries = [
    [effects.damage, "⚔", zh ? "伤害" : "Damage"],
    [effects.aoe_damage, "✹", zh ? "全体" : "All foes"],
    [effects.block, "🛡", zh ? "格挡" : "Block"],
    [effects.heal, "♥", zh ? "治疗" : "Heal"],
    [effects.doom, "☢", zh ? "灾厄" : "Doom"],
    [effects.summon, "⚙", zh ? "召唤" : "Summon"],
    [effects.draw, "▤", zh ? "抽牌" : "Draw"],
    [effects.energy, "ϟ", zh ? "能量" : "Energy"],
    [effects.burn, "🔥", zh ? "灼烧" : "Burn"],
    [effects.weak, "↓", zh ? "虚弱" : "Weak"],
    [effects.vulnerable, "◇", zh ? "易伤" : "Vulnerable"],
  ] as const;
  return <div className="spire-preview-numbers">
    {entries.filter(([value]) => value).map(([value, icon, label]) => (
      <span key={label}>{icon} {label} <strong>{value}{effects.hits && (icon === "⚔" || icon === "✹") ? ` × ${effects.hits}` : ""}</strong></span>
    ))}
  </div>;
}

export function SpireCompendiumDialog({ profile: cls, starterCards, tab: compendiumTab, onTabChange, onClose }: {
  profile: UrClassProfile; starterCards: Omit<SpireDeckCard, "uid">[]; tab: SpireCompendiumTab;
  onTabChange: (tab: SpireCompendiumTab) => void; onClose: () => void;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const cards = [...new Map([...starterCards, ...cls.classDraftPool, ...DRAFT_COMBO_CARDS]
    .map((card) => [card.name_en, card])).values()];
  return <Modal title={zh ? "尖塔百科" : "Spire Compendium"} onClose={onClose} wide closeOnBackdrop className="spire-dialog spire-compendium-dialog">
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
                      onTabChange(key);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

            </div>

            {compendiumTab === "cards" && (
              <div className="spire-hand-row">
                {cards.map((c, idx) => (
                  <div key={`${c.name}-${idx}`} className={`spire-hand-card kind-${c.kind}`}>
                    <div className="spire-hand-card-top">
                      <span className="spire-card-cost">{c.cost}⚡</span>
                      <span className="spire-card-owner">{zh ? cls.title : cls.title_en}</span>
                    </div>
                    <div className="spire-card-art-frame">
                      <SpireCardArtSvg card={{ ...c, uid: `comp_${idx}` }} />
                    </div>
                    <strong className="spire-card-title">{zh ? c.name : c.name_en}</strong>
                    <SpireCardNumbers card={c} />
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
  </Modal>;
}

export function SpirePileDialog({ title, cards, onClose }: { title: string; cards: SpireDeckCard[]; onClose: () => void }) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  return <Modal title={title} onClose={onClose} wide closeOnBackdrop className="spire-dialog spire-pile-dialog">
    {cards.length === 0 && <p className="muted">{zh ? "当前牌堆为空。" : "This pile is empty."}</p>}
    <div className="spire-dialog-cards">
      {cards.map((card) => <article key={card.uid} className={`spire-hand-card kind-${card.kind} ${card.upgraded ? "is-upgraded" : ""}`}>
        <div className="spire-hand-card-top">
          <span className="spire-card-cost">{card.unplayable ? "—" : `${card.cost}ϟ`}</span>
          <span className="spire-card-owner">{card.enchantment ? (zh ? card.enchantment.name : card.enchantment.name_en) : card.ownerName}</span>
        </div>
        <div className="spire-card-art-frame"><SpireCardArtSvg card={card} /></div>
        <strong className="spire-card-title">{zh ? card.name : card.name_en}</strong>
        <SpireCardNumbers card={card} />
        <p className="spire-card-desc">{zh ? card.desc : card.desc_en}</p>
      </article>)}
    </div>
  </Modal>;
}

export function SpireRelicBadge({ relic, onInspect }: { relic: SpireRelic; onInspect: () => void }) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const tooltipId = useId();
  return <span className="spire-relic-anchor">
    <button type="button" className="spire-relic-pill" aria-describedby={tooltipId} onClick={onInspect}>
      <span aria-hidden="true">{relic.icon}</span><strong>{zh ? relic.name : relic.name_en}</strong>
    </button>
    <span id={tooltipId} role="tooltip" className="spire-relic-tooltip">
      <strong>{zh ? relic.name : relic.name_en}</strong>
      <span>{zh ? relic.desc : relic.desc_en}</span>
    </span>
  </span>;
}

export function SpireRelicDialog({ relic, onClose }: { relic: SpireRelic; onClose: () => void }) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  return <Modal title={zh ? relic.name : relic.name_en} onClose={onClose} closeOnBackdrop className="spire-dialog spire-relic-dialog">
    <div className="spire-relic-detail"><span aria-hidden="true">{relic.icon}</span><p>{zh ? relic.desc : relic.desc_en}</p></div>
  </Modal>;
}
