"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  Download,
  Gift,
  Heart,
  HelpCircle,
  Layers,
  Package,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Store,
  Swords,
  Ticket,
  Upload,
} from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { PackVisualSpec } from "@/lib/pack3d-engine";
import { playSfx } from "@/lib/sound-engine";
import { ErrorNotice, Modal } from "./ui";
import { GachaCeremonyOverlay } from "./gacha-ceremony";
import { buildPageWindow, SpireTowerPanel, TowerSummary } from "./spire-tower";
import {
  CardEntity,
  CardSkillEffects,
  CharacterCardTile,
  CollectionCard,
  formatCountdown,
  formatEraYear,
  HoloCardFrame,
  Pack3DHero,
  Pack3DMini,
  packTiersForKey,
  PixelSceneCanvas,
  PullResultItem,
  RadarChartSvg,
  Rarity,
  StarRow,
} from "./card-visuals";

interface PackDef {
  name: string;
  name_en: string;
  shelf: string;
  cards: number;
  desc: string;
  desc_en: string;
}

interface MarketOffer {
  index: number;
  pack_key: string;
  qty: number;
  shelf: string;
  claimed: boolean;
  pack: PackDef;
}

interface CardsState {
  now: number;
  profile: {
    level: number;
    exp: number;
    exp_needed: number;
    rank_title?: string;
    rank_title_en?: string;
    luck_bonus_pct?: number;
    next_milestone_level?: number;
    total_draws: number;
    tickets: number;
    stardust: number;
    stardust_per_ticket: number;
    limited_pity: number;
    rerun_pity: number;
    rerun_target_id: string;
    packs: Record<string, number>;
  };
  market: {
    slot: number;
    reset_in_seconds: number;
    interval_seconds: number;
    last_speedup?: { seconds: number; minutes: number; task_id: string; at: number } | null;
    offers: MarketOffer[];
    ticket_gift: { amount: number; cooldown_seconds: number; interval_seconds?: number; ready: boolean; claimed: boolean };
    base_gift: { pack_key: string; qty: number; cooldown_seconds: number; interval_seconds?: number; ready: boolean };
    milestone_gift: { required_level: number; ready: boolean; pack_key: string; tickets: number };
    daily_gift: { tickets: number; ready: boolean };
    weekend_gift: { tickets: number; active: boolean; ready: boolean };
    unclaimed_count: number;
  };
  banners: {
    limited: {
      slot: number;
      ends_at: number;
      remaining_seconds: number;
      featured: CardEntity | null;
      soft_pity: number;
      hard_pity: number;
    };
    rerun: {
      active: boolean;
      week_id: string;
      starts_at: number;
      ends_at: number;
      remaining_seconds: number;
      lineup: CardEntity[];
      soft_pity: number;
      hard_pity: number;
    };
  };
  pack_defs: Record<string, PackDef>;
  rarity_star_caps: Record<Rarity, number>;
  star_up_costs: number[];
  collection: CollectionCard[];
  pool_stats: { standard_total: number; limited_total: number };
  tower?: TowerSummary;
}

const RARITY_RANK: Record<Rarity, number> = { UR: 5, SSR: 4, SR: 3, R: 2, N: 1 };

function formatSkillEffectChips(effects: CardSkillEffects | undefined, stars: number, locale: string): string[] {
  if (!effects) return [];
  const mult = 1 + Math.max(0, stars) * 0.15;
  const scale = (n: number) => Math.max(1, Math.round(n * mult));
  const chips: string[] = [];
  const zh = locale === "zh-CN";
  const hitsSuffix = effects.hits && effects.hits > 1 ? `×${effects.hits}` : "";
  if (effects.damage) chips.push(zh ? `伤害 ${scale(effects.damage)}${hitsSuffix}` : `DMG ${scale(effects.damage)}${hitsSuffix}`);
  if (effects.aoe_damage) chips.push(zh ? `群伤 ${scale(effects.aoe_damage)}${hitsSuffix}` : `AoE ${scale(effects.aoe_damage)}${hitsSuffix}`);
  if (effects.pierce) chips.push(zh ? "穿甲" : "Pierce");
  if (effects.block) chips.push(zh ? `格挡 ${scale(effects.block)}` : `Block ${scale(effects.block)}`);
  if (effects.heal) chips.push(zh ? `回复 ${scale(effects.heal)}` : `Heal ${scale(effects.heal)}`);
  if (effects.draw) chips.push(zh ? `抽牌 ${effects.draw}` : `Draw ${effects.draw}`);
  if (effects.energy) chips.push(zh ? `能量 +${effects.energy}` : `Energy +${effects.energy}`);
  if (effects.weak) chips.push(zh ? `虚弱 ${effects.weak}` : `Weak ${effects.weak}`);
  if (effects.vulnerable) chips.push(zh ? `易伤 ${effects.vulnerable}` : `Vuln ${effects.vulnerable}`);
  if (effects.burn) chips.push(zh ? `灼烧 ${scale(effects.burn)}` : `Burn ${scale(effects.burn)}`);
  if (effects.cleanse) chips.push(zh ? (effects.cleanse >= 99 ? "全净化" : `净化 ${effects.cleanse}`) : (effects.cleanse >= 99 ? "Cleanse All" : `Cleanse ${effects.cleanse}`));
  return chips;
}

export function CardsStudio() {
  const { locale, t } = useLanguage();
  const [state, setState] = useState<CardsState | null>(null);
  const [fetchedAtMs, setFetchedAtMs] = useState<number>(() => Date.now());
  const [tickSec, setTickSec] = useState<number>(0);
  const [tab, setTab] = useState<"gacha" | "market" | "collection" | "spire">("gacha");
  const [gachaMode, setGachaMode] = useState<"standard" | "limited" | "rerun">("standard");
  const [selectedPackKey, setSelectedPackKey] = useState<string>("base");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const heroTearRef = useRef<{ triggerTear: () => void } | null>(null);

  const [ceremony, setCeremony] = useState<{ packSpec: PackVisualSpec; pulls: PullResultItem[] } | null>(null);
  const [activeCardKey, setActiveCardKey] = useState<string | null>(null);
  const [showLevelModal, setShowLevelModal] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const archiveInputRef = useRef<HTMLInputElement>(null);
  const loreInputRef = useRef<HTMLInputElement>(null);

  const [filterScope, setFilterScope] = useState<"all" | "limited" | "favorite">("all");
  const [filterRarity, setFilterRarity] = useState<"ALL" | Rarity>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "rarity" | "stars">("newest");
  const [collectionPage, setCollectionPage] = useState(1);
  const [collectionPageSize, setCollectionPageSize] = useState(12);
  const collectionTopRef = useRef<HTMLDivElement>(null);

  const applyState = useCallback((next: CardsState) => {
    setState(next);
    setFetchedAtMs(Date.now());
    setTickSec(0);
  }, []);

  const loadState = useCallback(async () => {
    try {
      const data = await api<CardsState>("/cards/state");
      applyState(data);
      setError("");
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }, [applyState]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadState();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadState]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - fetchedAtMs) / 1000);
      setTickSec(elapsed);
      if (state && state.market.reset_in_seconds - elapsed <= 0) {
        void loadState();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [fetchedAtMs, loadState, state]);

  const packEntries = useMemo(() => {
    if (!state) return [];
    return Object.entries(state.profile.packs)
      .filter(([, qty]) => qty > 0)
      .sort((a, b) => {
        const order = { gold: 4, purple: 3, blue: 2, normal: 1 };
        const sa = order[(state.pack_defs[a[0]]?.shelf || "normal") as keyof typeof order] || 1;
        const sb = order[(state.pack_defs[b[0]]?.shelf || "normal") as keyof typeof order] || 1;
        return sb - sa || b[1] - a[1];
      });
  }, [state]);

  const effectivePackKey = useMemo(() => {
    if (!state) return "base";
    if ((state.profile.packs[selectedPackKey] || 0) > 0) return selectedPackKey;
    return packEntries[0]?.[0] || "base";
  }, [packEntries, selectedPackKey, state]);

  const makePackSpec = useCallback(
    (packKey: string, overrideTitle?: string, overrideCount?: string): PackVisualSpec => {
      const def = state?.pack_defs[packKey];
      const title = overrideTitle || (def ? (locale === "en" ? def.name_en : def.name) : packKey);
      const cards = def?.cards ?? 3;
      const countLabel = overrideCount || (locale === "zh-CN" ? `${cards}张` : `${cards} cards`);
      return {
        key: packKey,
        title,
        countLabel,
        tiers: packTiersForKey(packKey),
      };
    },
    [locale, state?.pack_defs],
  );

  const heroPackSpec = useMemo(() => makePackSpec(effectivePackKey), [effectivePackKey, makePackSpec]);

  const activeCollectionCard = useMemo(() => {
    if (!state || !activeCardKey) return null;
    return state.collection.find((c) => c.card_key === activeCardKey) || null;
  }, [activeCardKey, state]);

  const filteredCollection = useMemo(() => {
    if (!state) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = state.collection.filter((c) => {
      if (filterScope === "limited" && !c.is_limited) return false;
      if (filterScope === "favorite" && !c.favorite) return false;
      if (filterRarity !== "ALL" && c.rarity !== filterRarity) return false;
      if (q) {
        const hay = `${c.entity.name} ${c.entity.name_en || ""} ${c.entity.role} ${c.entity.place || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (sortBy === "rarity") {
        return (RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity]) || (b.stars - a.stars) || (b.obtained_at - a.obtained_at);
      }
      if (sortBy === "stars") {
        return (b.stars - a.stars) || (RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity]);
      }
      return b.obtained_at - a.obtained_at;
    });
  }, [filterRarity, filterScope, searchQuery, sortBy, state]);

  async function handleClaim(kind: string, index?: number) {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ reward: Record<string, unknown>; state: CardsState }>("/cards/market/claim", {
        method: "POST",
        body: JSON.stringify({ kind, index }),
      });
      applyState(res.state);
      playSfx("claim");
      setNotice(
        kind === "all"
          ? t("已领取当前 30 分钟货架的全部免费卡包与星票。")
          : t("领取成功，已放入卡包库存与星票余额。"),
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenPack(count: number) {
    if (!state) return;
    const qty = state.profile.packs[effectivePackKey] || 0;
    if (qty <= 0) {
      setTab("market");
      playSfx("nav");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const spec = makePackSpec(effectivePackKey);
    try {
      const res = await api<{ pulls: PullResultItem[]; state: CardsState }>("/cards/open-pack", {
        method: "POST",
        body: JSON.stringify({ pack_key: effectivePackKey, count: Math.min(count, qty) }),
      });
      applyState(res.state);
      setCeremony({ packSpec: spec, pulls: res.pulls });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handlePullBanner(banner: "limited" | "rerun", count: 1 | 10) {
    setBusy(true);
    setError("");
    setNotice("");
    const spec = makePackSpec(
      banner === "limited" ? "limited_up" : "rerun_up",
      banner === "limited" ? t("双周限定 UP") : t("周末复刻轮换"),
      locale === "zh-CN" ? `${count}抽` : `×${count}`,
    );
    try {
      const res = await api<{ pulls: PullResultItem[]; state: CardsState }>("/cards/pull", {
        method: "POST",
        body: JSON.stringify({ banner, count }),
      });
      applyState(res.state);
      setCeremony({ packSpec: spec, pulls: res.pulls });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectRerunTarget(entityId: string) {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ state: CardsState }>("/cards/rerun-target", {
        method: "POST",
        body: JSON.stringify({ entity_id: entityId }),
      });
      applyState(res.state);
      playSfx("fav");
      setNotice(t("已更新周末复刻心愿定轨，100 抽保底必出所选限定人物。"));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleExchangeStardust(tickets: number) {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ state: CardsState }>("/cards/exchange-stardust", {
        method: "POST",
        body: JSON.stringify({ tickets }),
      });
      applyState(res.state);
      playSfx("claim");
      setNotice(locale === "zh-CN" ? `已用星尘兑换 ${tickets} 张星票。` : `Exchanged Stardust for ${tickets} Star Ticket(s).`);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleStarUp(cardKey: string) {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ card: CollectionCard; unlocked: string[]; state: CardsState }>("/cards/star-up", {
        method: "POST",
        body: JSON.stringify({ card_key: cardKey }),
      });
      applyState(res.state);
      playSfx(res.unlocked.includes("relic_skin") ? "levelParty" : "levelUp");
      if (res.unlocked.includes("relic_skin")) {
        setNotice(t("升星成功！已解锁专属「信物皮肤」，可在卡片上方自由切换原皮与新皮肤。"));
      } else {
        setNotice(locale === "zh-CN" ? `升星成功！当前已达 ${res.card.stars}★。` : `Starred up to ${res.card.stars}★!`);
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handlePatchCard(
    cardKey: string,
    patch: { favorite?: boolean; active_skin?: "classic" | "relic"; active_stage?: number },
  ) {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ card: CollectionCard }>(`/cards/collection/${encodeURIComponent(cardKey)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      if (patch.favorite !== undefined) playSfx(patch.favorite ? "fav" : "unfav");
      else playSfx("tick");
      setState((prev) =>
        prev
          ? {
              ...prev,
              collection: prev.collection.map((item) => (item.card_key === cardKey ? res.card : item)),
            }
          : prev,
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleExportArchive() {
    setBusy(true);
    setError("");
    try {
      const archive = await api<Record<string, unknown>>("/cards/archive/export");
      const blob = new Blob([JSON.stringify(archive, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      a.href = url;
      a.download = `torchcode-cards-save-${day}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      playSfx("claim");
      setNotice(locale === "zh-CN" ? "已导出图鉴存档文件（JSON）。" : "Exported cards archive JSON.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleImportArchiveFile(file: File) {
    setBusy(true);
    setError("");
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await api<{ imported_cards: number; state: CardsState }>("/cards/archive/import", {
        method: "POST",
        body: JSON.stringify({ archive: parsed }),
      });
      applyState(res.state);
      playSfx("levelUp");
      setShowArchiveModal(false);
      setNotice(
        locale === "zh-CN"
          ? `读档成功，已恢复 ${res.imported_cards} 张人物卡片与当前进度。`
          : `Archive loaded (${res.imported_cards} cards restored).`,
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
      if (archiveInputRef.current) archiveInputRef.current.value = "";
    }
  }

  async function handleImportLoreFile(file: File) {
    setBusy(true);
    setError("");
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { characters?: Record<string, unknown>[] } | Record<string, unknown>[];
      const characters = Array.isArray(parsed) ? parsed : parsed.characters;
      if (!Array.isArray(characters)) {
        throw new Error(locale === "zh-CN" ? "JSON 需包含 characters 数组" : "Expected a characters array in JSON");
      }
      const res = await api<{ updated: number; received: number; state: CardsState }>("/cards/catalog/import-lore", {
        method: "POST",
        body: JSON.stringify({ characters }),
      });
      applyState(res.state);
      playSfx("levelUp");
      setShowArchiveModal(false);
      setNotice(
        locale === "zh-CN"
          ? `已导入并更新 ${res.updated} 位角色的专属台词、名言与技能。`
          : `Updated bespoke lore and skills for ${res.updated} character(s).`,
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
      if (loreInputRef.current) loreInputRef.current.value = "";
    }
  }

  async function handleResetArchive() {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ reset: boolean; state: CardsState }>("/cards/archive/reset", {
        method: "POST",
      });
      applyState(res.state);
      playSfx("claim");
      setConfirmReset(false);
      setShowArchiveModal(false);
      setNotice(
        locale === "zh-CN"
          ? "已重置图鉴进度至 Lv.1（题库与做题记录不受任何影响）。"
          : "Cards progress reset to Lv.1 (coding library untouched).",
      );
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  if (!state) {
    return (
      <main className="cards-page">
        <ErrorNotice message={error} onRetry={() => void loadState()} />
        <p className="muted">{t("正在加载人物图鉴...")}</p>
      </main>
    );
  }

  const marketResetLeft = Math.max(0, state.market.reset_in_seconds - tickSec);
  const baseGiftLeft = Math.max(0, state.market.base_gift.cooldown_seconds - tickSec);
  const ticketGiftLeft = Math.max(0, (state.market.ticket_gift.cooldown_seconds || 0) - tickSec);
  const limitedLeft = Math.max(0, state.banners.limited.remaining_seconds - tickSec);
  const rerunLeft = Math.max(0, state.banners.rerun.remaining_seconds - tickSec);
  const totalPackCount = Object.values(state.profile.packs).reduce((s, v) => s + v, 0);
  const effectivePackQty = state.profile.packs[effectivePackKey] || 0;
  const featuredHero = state.banners.limited.featured;
  const filledCells = Math.min(10, Math.round((state.profile.exp / Math.max(1, state.profile.exp_needed)) * 10));

  function nextStarUnlockHint(card: CollectionCard): string {
    const next = card.stars + 1;
    if (card.stars >= card.max_stars) {
      return locale === "zh-CN"
        ? "已达满星上限，后续重复抽到将自动转化为星尘（可换限定星票）。"
        : "Max stars reached; future duplicates automatically convert to Stardust.";
    }
    const relicName =
      locale === "en" && card.entity.relic?.name_en ? card.entity.relic.name_en : card.entity.relic?.name || "";
    const mapZh: Record<number, string> = {
      1: "升至 1★：点亮金属星框，解锁第 2 个人生切片",
      2: `升至 2★：解锁专属「信物皮肤 · ${relicName}」（原皮保持不变，可自由切换）`,
      3: "升至 3★：升级斜向全息流光卡面，解锁人物手札与语录",
      4: "升至 4★：解锁隐藏金色天赋，雷达图泛出星辉",
      5: "升至 5★：解锁暗金流光动态边框与终章人生切片",
      6: "升至 6★：解锁满星「传世虹彩暗黑形态」",
    };
    const mapEn: Record<number, string> = {
      1: "Next 1★: Metallic star rim + unlock 2nd Life Stage slice",
      2: `Next 2★: Unlock alternate Relic Skin (${relicName}) without altering Classic`,
      3: "Next 3★: Diagonal foil shimmer + unlock Biography & Quote",
      4: "Next 4★: Unlock Hidden Golden Talent",
      5: "Next 5★: Animated dark-gold border glow + 3rd Life Stage",
      6: "Next 6★: Crowned prismatic obsidian form",
    };
    return (locale === "zh-CN" ? mapZh : mapEn)[next] || "";
  }

  return (
    <main className="cards-page">
      <div className="cards-top-bar">
        <div className="cards-title-block">
          <h1>{t("人类图鉴")}</h1>
          <p>
            {locale === "zh-CN"
              ? `${state.pool_stats.standard_total.toLocaleString()} 位历史与当代人类 · ${state.pool_stats.limited_total} 位限定传奇 · 1 小时常驻 / 8 小时限定 · 解题随机加速 ≥1h`
              : `${state.pool_stats.standard_total.toLocaleString()} humans + ${state.pool_stats.limited_total} limited legends · 1h normal / 8h limited · solve AC speeds up ≥1h`}
          </p>
        </div>

        <div className="cards-wallet">
          <button
            type="button"
            className="cards-pill cards-pill-btn"
            onClick={() => setShowLevelModal(true)}
            title={locale === "zh-CN" ? "点击查看等级作用与加成" : "Inspect collector level bonuses"}
          >
            <Crown size={14} /> Lv.{state.profile.level}
            <HelpCircle size={12} style={{ opacity: 0.65 }} />
          </button>
          <span className="cards-pill">
            <Package size={14} /> {t("卡包")} <strong>{totalPackCount}</strong>
          </span>
          <span className="cards-pill ticket">
            <Ticket size={14} /> {t("星票")} <strong>{state.profile.tickets}</strong>
          </span>
          <span className="cards-pill dust">
            <Sparkles size={14} /> {t("星尘")} <strong>{state.profile.stardust}</strong>
          </span>
          <button
            type="button"
            className="cards-pill cards-pill-btn"
            onClick={() => {
              setConfirmReset(false);
              setShowArchiveModal(true);
            }}
            title={locale === "zh-CN" ? "存档 / 读档 / 重置图鉴" : "Save / Load / Reset"}
          >
            <Save size={14} /> {locale === "zh-CN" ? "存档" : "Save"}
          </button>
        </div>
      </div>

      <div className="cards-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "gacha"}
          className={`cards-tab ${tab === "gacha" ? "active" : ""}`}
          onClick={() => setTab("gacha")}
        >
          <Sparkles size={16} />
          {t("开包与卡池")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "market"}
          className={`cards-tab ${tab === "market" ? "active" : ""}`}
          onClick={() => setTab("market")}
        >
          <Store size={16} />
          {locale === "zh-CN" ? "定时补给货架" : "Timed Supply"}
          {state.market.unclaimed_count > 0 && <span className="cards-tab-badge">{state.market.unclaimed_count}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "collection"}
          className={`cards-tab ${tab === "collection" ? "active" : ""}`}
          onClick={() => setTab("collection")}
        >
          <Layers size={16} />
          {t("人物图鉴")} ({state.collection.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "spire"}
          className={`cards-tab ${tab === "spire" ? "active" : ""}`}
          onClick={() => setTab("spire")}
        >
          <Swords size={16} />
          {locale === "zh-CN" ? "无尽尖塔" : "Endless Spire"}
          {(state.tower?.best_floor ?? 0) > 0 && (
            <span className="cards-tab-best">F{state.tower?.best_floor}</span>
          )}
        </button>
      </div>

      <ErrorNotice message={error} onRetry={() => void loadState()} />
      {notice && <div className="cards-notice" role="status">{notice}</div>}

      {/* TAB 1: 3D PACK OPENING & BANNERS */}
      {tab === "gacha" && (
        <>
          <div className="gacha-mode-row">
            <div className="gacha-mode-pills">
              <button
                type="button"
                className={`gacha-mode-pill ${gachaMode === "standard" ? "active" : ""}`}
                onClick={() => setGachaMode("standard")}
              >
                <Package size={15} /> {t("常驻卡包")} ({totalPackCount})
              </button>
              <button
                type="button"
                className={`gacha-mode-pill ${gachaMode === "limited" ? "active" : ""}`}
                onClick={() => setGachaMode("limited")}
              >
                <Crown size={15} /> {t("双周限定 UP")}
              </button>
              <button
                type="button"
                className={`gacha-mode-pill ${gachaMode === "rerun" ? "active" : ""}`}
                onClick={() => setGachaMode("rerun")}
              >
                {state.banners.rerun.active && <span className="live-dot" />}
                <RefreshCw size={15} /> {t("周末复刻轮换")}
              </button>
            </div>
            <span className="muted" style={{ fontSize: "0.82rem" }}>
              <Clock size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              {t("下次货架刷新")} {formatCountdown(marketResetLeft)}
            </span>
          </div>

          {gachaMode === "standard" && (() => {
            const activeDef = state.pack_defs[effectivePackKey];
            const packTitle = activeDef
              ? (locale === "en" ? activeDef.name_en : activeDef.name)
              : effectivePackKey;
            const packDesc = activeDef
              ? (locale === "en" ? activeDef.desc_en : activeDef.desc)
              : "";
            const packCardCount = activeDef?.cards ?? 3;
            return (
              <section className="pack3d-stage">
                <div className="pack3d-stage-header">
                  <div className="pack3d-stage-info">
                    <div className="pack3d-stage-title-row">
                      <h2>{packTitle}</h2>
                      <span className="pack3d-cards-pill">
                        {locale === "zh-CN" ? `每包含 ${packCardCount} 张` : `${packCardCount} cards / pack`}
                      </span>
                    </div>
                    {packDesc && <p className="pack3d-stage-desc">{packDesc}</p>}
                  </div>

                  <div className="pack3d-level-row">
                    <strong className="pack3d-lv-label">Lv.{state.profile.level}</strong>
                    <div className="pack3d-cells" aria-label={`EXP ${state.profile.exp}/${state.profile.exp_needed}`}>
                      {Array.from({ length: 10 }, (_, i) => (
                        <span key={i} className={`pack3d-cell ${i < filledCells ? "lit" : ""}`} />
                      ))}
                    </div>
                    <span className="muted" style={{ fontSize: "0.82rem" }}>
                      {t("累计抽卡")} {state.profile.total_draws}
                    </span>
                  </div>
                </div>

                <div className="pack3d-center-wrap">
                  <div className="pack3d-pedestal-glow" aria-hidden="true" />
                  <Pack3DHero
                    spec={heroPackSpec}
                    disabled={busy}
                    empty={effectivePackQty === 0}
                    tearRef={heroTearRef}
                    onOpen={() => void handleOpenPack(1)}
                  />
                  <span className={`pack3d-count-badge ${effectivePackQty > 0 ? "has-qty" : ""}`}>
                    ×{effectivePackQty}
                  </span>
                </div>

                <div className="pack-actions-row">
                  <button
                    type="button"
                    className="cards-btn-primary pack-open-cta"
                    disabled={busy}
                    onClick={() => void handleOpenPack(1)}
                  >
                    <Sparkles size={16} />
                    {effectivePackQty > 0
                      ? t("拆 1 包")
                      : state.market.unclaimed_count > 0
                        ? `${t("去货架领免费包 →")} (${state.market.unclaimed_count})`
                        : t("去货架领免费包 →")}
                  </button>
                  {effectivePackQty >= 2 && (
                    <button
                      type="button"
                      className="cards-btn-secondary pack-open-cta"
                      disabled={busy}
                      onClick={() => void handleOpenPack(Math.min(5, effectivePackQty))}
                    >
                      {locale === "zh-CN" ? `连拆 ${Math.min(5, effectivePackQty)} 包` : `Open ×${Math.min(5, effectivePackQty)}`}
                    </button>
                  )}
                </div>

                <div className="pack3d-groove-tray">
                  {packEntries.length === 0 ? (
                    <span className="muted" style={{ fontSize: "0.88rem", padding: "14px 10px" }}>
                      {t("当前背包没有卡包了，去「30分钟货架」一键领取免费卡包吧。")}
                    </span>
                  ) : (
                    packEntries.map(([key, qty], idx) => {
                      const def = state.pack_defs[key];
                      const shortName = def ? (locale === "en" ? def.name_en : def.name) : key;
                      return (
                        <button
                          key={key}
                          type="button"
                          className={`pack3d-tray-slot ${effectivePackKey === key ? "active" : ""}`}
                          onClick={() => {
                            setSelectedPackKey(key);
                            playSfx("tick");
                          }}
                          title={shortName}
                        >
                          <div className="pack3d-tray-canvas-wrap">
                            <Pack3DMini spec={makePackSpec(key)} phase={idx * 1.1} roll={idx % 2 ? 0.04 : -0.04} />
                          </div>
                          <span className="pack3d-tray-name">{shortName}</span>
                          <span className="pack3d-tray-qty">×{qty}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })()}

          {gachaMode === "limited" && featuredHero && (
            <section className="banner-stage banner-limited">
              <div className="banner-hero-grid">
                <div className="banner-hero-info">
                  <span className="banner-kicker">
                    <Crown size={15} />
                    {t("双周限定 UP")} · {t("剩余")} {formatCountdown(limitedLeft)}
                  </span>
                  <h2>{locale === "en" && featuredHero.name_en ? featuredHero.name_en : featuredHero.name}</h2>
                  <p className="banner-hero-sub">
                    {locale === "en" && featuredHero.title_badge_en ? featuredHero.title_badge_en : featuredHero.title_badge} ·{" "}
                    {featuredHero.place} · {formatEraYear(featuredHero.era_year, locale)}
                  </p>
                  <p className="banner-hero-wish">
                    “{locale === "en" && featuredHero.stages?.[0]?.wish_en
                      ? featuredHero.stages[0].wish_en
                      : featuredHero.stages?.[0]?.wish}”
                  </p>

                  {featuredHero.relic && (
                    <div
                      className="banner-relic-teaser"
                      style={{ "--relic-accent": featuredHero.relic.accent || "#f5c451" } as React.CSSProperties}
                    >
                      <span className="banner-relic-dot" aria-hidden="true" />
                      <span>
                        {locale === "zh-CN"
                          ? `2★ 解锁专属信物皮肤：${featuredHero.relic.name}`
                          : `2★ Exclusive Relic Skin: ${featuredHero.relic.name_en || featuredHero.relic.name}`}
                      </span>
                    </div>
                  )}

                  <div className="pity-box">
                    <div className="pity-head">
                      <span>{t("保底进度（75 抽软保底 · 100 抽必出 · 跨期继承）")}</span>
                      <strong>
                        {state.profile.limited_pity} / {state.banners.limited.hard_pity}
                      </strong>
                    </div>
                    <div className="level-bar-track has-soft-pity">
                      <div
                        className="level-bar-fill"
                        style={{ width: `${Math.min(100, state.profile.limited_pity)}%` }}
                      />
                      <span className="soft-pity-tick" style={{ left: "75%" }} title="75 Soft Pity" />
                    </div>
                  </div>

                  <div className="banner-pull-actions">
                    <button
                      type="button"
                      className="cards-btn-secondary"
                      disabled={busy || state.profile.tickets < 1}
                      onClick={() => void handlePullBanner("limited", 1)}
                    >
                      <Ticket size={16} /> {t("单抽")} (1)
                    </button>
                    <button
                      type="button"
                      className="cards-btn-primary"
                      disabled={busy || state.profile.tickets < 10}
                      onClick={() => void handlePullBanner("limited", 10)}
                    >
                      <Sparkles size={16} /> {t("十连抽")} (10)
                    </button>
                    {state.profile.tickets < 1 && (
                      <button
                        type="button"
                        className="cards-btn-link"
                        onClick={() => {
                          playSfx("tab");
                          setTab("market");
                        }}
                      >
                        {t("去 30 分钟货架领免费星票 →")}
                      </button>
                    )}
                  </div>
                </div>

                <div className="banner-showcase-pair">
                  <div className="banner-pack-preview">
                    <Pack3DMini
                      spec={makePackSpec("limited_up", t("双周限定 UP"), "UR")}
                      phase={0.5}
                      roll={-0.06}
                    />
                  </div>
                  <div className="banner-featured-card">
                    <CharacterCardTile
                      entity={featuredHero}
                      stars={0}
                      maxStars={6}
                      locale={locale}
                      badgeText={t("本期限定")}
                    />
                  </div>
                </div>
              </div>
            </section>
          )}

          {gachaMode === "rerun" && (
            <section className="banner-stage">
              <div className="gacha-mode-row">
                <div>
                  <span className="banner-kicker">
                    <RefreshCw size={14} />
                    {state.banners.rerun.active
                      ? `${t("周末复刻开放中 · 距离结束")} ${formatCountdown(rerunLeft)}`
                      : `${t("周五 18:00 开启复刻 · 倒计时")} ${formatCountdown(rerunLeft)}`}
                  </span>
                  <h2 style={{ margin: "6px 0 4px", fontSize: "1.35rem" }}>
                    {t("6 位往期限定轮换 · 点击任意角色设为心愿定轨")}
                  </h2>
                  <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
                    {t("往期限定不进常驻，每周末轮换 6 位回归；100 抽保底必出你的定轨角色。")}
                  </p>
                </div>

                <div className="pity-box" style={{ marginBottom: 0, minWidth: 240 }}>
                  <div className="pity-head">
                    <span>{t("复刻保底（跨周继承）")}</span>
                    <strong>
                      {state.profile.rerun_pity} / {state.banners.rerun.hard_pity}
                    </strong>
                  </div>
                  <div className="level-bar-track">
                    <div className="level-bar-fill" style={{ width: `${Math.min(100, state.profile.rerun_pity)}%` }} />
                  </div>
                </div>
              </div>

              <div className="rerun-grid">
                {state.banners.rerun.lineup.map((hero) => {
                  const targeted = state.profile.rerun_target_id === hero.id;
                  const owned = state.collection.find((c) => c.entity_id === hero.id);
                  return (
                    <div
                      key={hero.id}
                      className={`rerun-card-wrap ${targeted ? "is-targeted" : ""}`}
                    >
                      <CharacterCardTile
                        entity={hero}
                        stars={owned?.stars ?? 0}
                        maxStars={6}
                        activeSkin={owned?.active_skin ?? "classic"}
                        locale={locale}
                        badgeText={
                          targeted
                            ? locale === "zh-CN"
                              ? "★ 已定轨"
                              : "★ Targeted"
                            : locale === "zh-CN"
                              ? "点击定轨"
                              : "Select Target"
                        }
                        onClick={() => void handleSelectRerunTarget(hero.id)}
                      />
                    </div>
                  );
                })}
              </div>

              <div className="banner-pull-actions">
                <button
                  type="button"
                  className="cards-btn-secondary"
                  disabled={busy || !state.banners.rerun.active || state.profile.tickets < 1}
                  onClick={() => void handlePullBanner("rerun", 1)}
                >
                  <Ticket size={15} /> {t("复刻单抽")} (1)
                </button>
                <button
                  type="button"
                  className="cards-btn-primary"
                  disabled={busy || !state.banners.rerun.active || state.profile.tickets < 10}
                  onClick={() => void handlePullBanner("rerun", 10)}
                >
                  <Sparkles size={15} /> {t("复刻十连")} (10)
                </button>
                {!state.banners.rerun.active && (
                  <span className="muted" style={{ fontSize: "0.82rem" }}>
                    {t("工作日可提前选好心愿定轨，周五 18:00 至周一 06:00 开放抽取。")}
                  </span>
                )}
              </div>
            </section>
          )}
        </>
      )}

      {/* TAB 2: CLEAN 100BCARDS-STYLE DARK VISUAL MARKET */}
      {tab === "market" && (
        <section className="market-visual-wrap">
          {/* Featured top horizontal cards with real 3D mini packs */}
          <div className="market-featured-stack">
            <div className={`market-featured-row shelf-gold ${!state.market.milestone_gift.ready ? "is-locked" : ""}`}>
              <div className="market-featured-pack">
                <Pack3DMini
                  spec={makePackSpec("gold_famous")}
                  phase={0.4}
                  roll={-0.05}
                  dimmed={!state.market.milestone_gift.ready}
                />
              </div>
              <div className="market-featured-side">
                <div className="market-featured-name">
                  {locale === "en" ? state.pack_defs.gold_famous.name_en : state.pack_defs.gold_famous.name}
                  <span className="market-qty-tag">+5 🎫</span>
                </div>
                <span className="market-featured-sub">
                  {locale === "zh-CN"
                    ? `${state.market.milestone_gift.required_level} 级可免费领取`
                    : `Free at level ${state.market.milestone_gift.required_level}`}
                </span>
                <button
                  type="button"
                  className="market-claim-pill gold"
                  disabled={busy || !state.market.milestone_gift.ready}
                  onClick={() => void handleClaim("milestone")}
                >
                  {state.market.milestone_gift.ready ? t("免费领取") : `Lv.${state.market.milestone_gift.required_level}`}
                </button>
              </div>
            </div>

            <div className={`market-featured-row ${baseGiftLeft > 0 ? "is-locked" : ""}`}>
              <div className="market-featured-pack">
                <Pack3DMini spec={makePackSpec("base")} phase={1.1} roll={0.05} dimmed={baseGiftLeft > 0} />
              </div>
              <div className="market-featured-side">
                <div className="market-featured-name">
                  {locale === "zh-CN" ? "每 1 小时常驻卡包" : "1-Hour Normal Pack"}
                  <span className="market-qty-tag">×{state.market.base_gift.qty}</span>
                </div>
                <span className="market-featured-sub">
                  {baseGiftLeft > 0
                    ? `${t("冷却中")} ${formatCountdown(baseGiftLeft)} · ${locale === "zh-CN" ? "完成任意题目随机加速 ≥1 小时" : "Solve a problem to speed up ≥1h"}`
                    : locale === "zh-CN"
                      ? "每 1 小时自动就绪，完成题目可随机加速 ≥1 小时。"
                      : "Refills every 1 hour; solving a problem randomly speeds it up by ≥1h."}
                </span>
                <button
                  type="button"
                  className="market-claim-pill"
                  disabled={busy || baseGiftLeft > 0}
                  onClick={() => void handleClaim("base")}
                >
                  {baseGiftLeft > 0 ? formatCountdown(baseGiftLeft) : t("免费领取")}
                </button>
              </div>
            </div>

            <div className={`market-featured-row shelf-gold ${ticketGiftLeft > 0 ? "is-locked" : ""}`}>
              <div className="market-featured-pack">
                <Pack3DMini
                  spec={makePackSpec("ticket_gift", t("星票"), `×${state.market.ticket_gift.amount}`)}
                  phase={2.2}
                  roll={-0.04}
                  dimmed={ticketGiftLeft > 0}
                />
              </div>
              <div className="market-featured-side">
                <div className="market-featured-name">
                  {locale === "zh-CN" ? "每 8 小时限定星票" : "8-Hour Limited Tickets"}
                  <span className="market-qty-tag">×{state.market.ticket_gift.amount}</span>
                </div>
                <span className="market-featured-sub">
                  {ticketGiftLeft > 0
                    ? `${t("冷却中")} ${formatCountdown(ticketGiftLeft)} · ${locale === "zh-CN" ? "解题通过随机缩短 1–3 小时" : "Solve AC shaves 1–3h off"}`
                    : locale === "zh-CN"
                      ? "用于双周限定 UP 与周末复刻；每 8 小时就绪，解题 AC 随机加速 ≥1h。"
                      : "For Limited & Rerun banners; refills every 8h, problem AC speeds up ≥1h."}
                </span>
                <button
                  type="button"
                  className="market-claim-pill gold"
                  disabled={busy || ticketGiftLeft > 0}
                  onClick={() => void handleClaim("ticket")}
                >
                  {ticketGiftLeft > 0 ? formatCountdown(ticketGiftLeft) : t("免费领取")}
                </button>
              </div>
            </div>
          </div>

          {/* Shelf Reset Timer + Claim All */}
          <div className="market-shelf-bar">
            <span className="market-timer-pill">
              <Clock size={14} /> {locale === "zh-CN" ? "每小时货架刷新" : "Hourly shelf reset"} {formatCountdown(marketResetLeft)}
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {state.market.daily_gift.ready && (
                <button type="button" className="cards-btn-secondary" disabled={busy} onClick={() => void handleClaim("daily")}>
                  <Ticket size={14} /> {t("每日登录星票礼")} +5
                </button>
              )}
              {state.market.weekend_gift.ready && (
                <button type="button" className="cards-btn-secondary" disabled={busy} onClick={() => void handleClaim("weekend")}>
                  <Sparkles size={14} /> {t("周末狂欢星票礼")} +10
                </button>
              )}
              <button
                type="button"
                className="cards-btn-primary"
                disabled={busy || state.market.unclaimed_count === 0}
                onClick={() => void handleClaim("all")}
              >
                <Gift size={15} /> {t("一键全部免费领取")} ({state.market.unclaimed_count})
              </button>
            </div>
          </div>

          {/* 3-Column 100bcards Visual Pack Shelf */}
          <div className="market-visual-grid">
            {state.market.offers.map((offer) => (
              <div
                key={offer.index}
                className={`market-shelf-tile shelf-${offer.shelf} ${offer.claimed ? "claimed" : ""}`}
              >
                <div className="market-shelf-pack-wrap">
                  <Pack3DMini
                    spec={makePackSpec(offer.pack_key)}
                    phase={offer.index * 1.3}
                    roll={offer.index % 2 ? 0.05 : -0.05}
                    dimmed={offer.claimed}
                  />
                  {offer.qty > 1 && <span className="market-shelf-qty">×{offer.qty}</span>}
                </div>
                <strong className="market-shelf-name">
                  {locale === "en" ? offer.pack.name_en : offer.pack.name}
                </strong>
                <button
                  type="button"
                  className={`market-claim-pill ${offer.shelf === "gold" ? "gold" : offer.shelf === "purple" ? "purple" : offer.shelf === "blue" ? "blue" : ""}`}
                  disabled={busy || offer.claimed}
                  onClick={() => void handleClaim("offer", offer.index)}
                >
                  {offer.claimed ? t("已领取") : t("免费领取")}
                </button>
              </div>
            ))}
          </div>

          {/* Compact Stardust Exchange Footer */}
          <div className="market-header-card">
            <div>
              <strong style={{ fontSize: "0.9rem" }}>{t("满星溢出星尘兑换")}</strong>
              <span className="muted" style={{ marginLeft: 10, fontSize: "0.82rem" }}>
                {locale === "zh-CN"
                  ? `星尘 ${state.profile.stardust}（${state.profile.stardust_per_ticket} = 1 星票）`
                  : `Stardust ${state.profile.stardust} (${state.profile.stardust_per_ticket} = 1 Ticket)`}
              </span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="cards-btn-secondary"
                disabled={busy || state.profile.stardust < state.profile.stardust_per_ticket}
                onClick={() => void handleExchangeStardust(1)}
              >
                {t("兑换 1 张星票")}
              </button>
              <button
                type="button"
                className="cards-btn-secondary"
                disabled={busy || state.profile.stardust < state.profile.stardust_per_ticket * 10}
                onClick={() => void handleExchangeStardust(10)}
              >
                {t("兑换 10 张星票")}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: COLLECTION GALLERY */}
      {tab === "collection" && (() => {
        const totalPages = Math.max(1, Math.ceil(filteredCollection.length / collectionPageSize));
        const safePage = Math.min(collectionPage, totalPages);
        const pageItems = filteredCollection.slice(
          (safePage - 1) * collectionPageSize,
          safePage * collectionPageSize,
        );
        const pageWindow = buildPageWindow(safePage, totalPages);
        const goToPage = (nextPage: number) => {
          const clamped = Math.max(1, Math.min(totalPages, nextPage));
          setCollectionPage(clamped);
          playSfx("flip");
          collectionTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        };

        return (
          <>
            <div ref={collectionTopRef} className="collection-controls">
              <div className="collection-pills">
                {(["all", "limited", "favorite"] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    className={`filter-chip ${filterScope === sc ? "active" : ""}`}
                    onClick={() => {
                      playSfx("tick");
                      setFilterScope(sc);
                      setCollectionPage(1);
                    }}
                  >
                    {sc === "all" ? t("全部") : sc === "limited" ? t("限定") : t("收藏")}
                  </button>
                ))}
                {(["ALL", "UR", "SSR", "SR", "R", "N"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`filter-chip ${filterRarity === r ? "active" : ""}`}
                    onClick={() => {
                      playSfx("tick");
                      setFilterRarity(r);
                      setCollectionPage(1);
                    }}
                  >
                    {r === "ALL" ? t("全稀有度") : r}
                  </button>
                ))}
              </div>

              <div className="collection-search-bar">
                <div className="collection-search-input-wrap">
                  <Search size={14} className="collection-search-icon" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCollectionPage(1);
                    }}
                    placeholder={t("搜索姓名或职业...")}
                  />
                </div>
                <select
                  value={sortBy}
                  onChange={(e) => {
                    playSfx("tick");
                    setSortBy(e.target.value as "newest" | "rarity" | "stars");
                    setCollectionPage(1);
                  }}
                  aria-label={t("排序方式")}
                >
                  <option value="newest">{t("最新收录")}</option>
                  <option value="rarity">{t("按稀有度")}</option>
                  <option value="stars">{t("按星级")}</option>
                </select>
                <select
                  value={collectionPageSize}
                  onChange={(e) => {
                    playSfx("tick");
                    setCollectionPageSize(Number(e.target.value));
                    setCollectionPage(1);
                  }}
                  aria-label={locale === "zh-CN" ? "每页数量" : "Items per page"}
                >
                  <option value={12}>{locale === "zh-CN" ? "12 / 页" : "12 / page"}</option>
                  <option value={24}>{locale === "zh-CN" ? "24 / 页" : "24 / page"}</option>
                  <option value={48}>{locale === "zh-CN" ? "48 / 页" : "48 / page"}</option>
                </select>
              </div>
            </div>

            {filteredCollection.length === 0 ? (
              <div className="market-header-card">
                <span className="muted">
                  {state.collection.length === 0
                    ? t("图鉴还是空的，去「开包与卡池」拆开你的第一包人类卡片吧。")
                    : t("没有符合当前筛选条件的角色。")}
                </span>
                {state.collection.length === 0 && (
                  <button type="button" className="cards-btn-primary" onClick={() => setTab("gacha")}>
                    {t("去拆包 →")}
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="collection-grid">
                  {pageItems.map((card) => (
                    <CharacterCardTile
                      key={card.card_key}
                      entity={card.entity}
                      stars={card.stars}
                      maxStars={card.max_stars}
                      activeSkin={card.active_skin}
                      activeStage={card.active_stage}
                      favorite={card.favorite}
                      canStarUp={card.can_star_up}
                      locale={locale}
                      onClick={() => {
                        playSfx("sheet");
                        setActiveCardKey(card.card_key);
                      }}
                    />
                  ))}
                </div>

                {/* Pagination Bar (always visible when collection has cards) */}
                <div className="cards-pagination-bar">
                  <span className="cards-pagination-meta">
                    {locale === "zh-CN"
                      ? `第 ${safePage} / ${totalPages} 页 · 共 ${filteredCollection.length} 位角色`
                      : `Page ${safePage} / ${totalPages} · ${filteredCollection.length} characters`}
                  </span>
                  <div className="cards-pagination-controls">
                    <button
                      type="button"
                      className="cards-page-btn"
                      disabled={safePage <= 1}
                      onClick={() => goToPage(safePage - 1)}
                    >
                      <ChevronLeft size={15} /> {locale === "zh-CN" ? "上一页" : "Prev"}
                    </button>
                    {pageWindow.map((item, idx) =>
                      item === "..." ? (
                        <span key={`e-${idx}`} className="cards-page-ellipsis">…</span>
                      ) : (
                        <button
                          key={item}
                          type="button"
                          className={`cards-page-num ${safePage === item ? "active" : ""}`}
                          onClick={() => goToPage(item)}
                        >
                          {item}
                        </button>
                      ),
                    )}
                    <button
                      type="button"
                      className="cards-page-btn"
                      disabled={safePage >= totalPages}
                      onClick={() => goToPage(safePage + 1)}
                    >
                      {locale === "zh-CN" ? "下一页" : "Next"} <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        );
      })()}

      {/* TAB 4: SLAY-THE-SPIRE ENDLESS SPIRE */}
      {tab === "spire" && (
        <SpireTowerPanel
          collection={state.collection}
          tower={
            state.tower || {
              best_floor: 0,
              best_loop: 0,
              total_runs: 0,
              claimed_floor_milestone: 0,
              best_squad: [],
              recent_runs: [],
            }
          }
          onSyncState={(next) => {
            if (next && typeof next === "object") applyState(next as CardsState);
          }}
        />
      )}

      {/* CINEMATIC 3D PACK TEAR + LIGHT RAYS + CARD FLIP CEREMONY */}
      {ceremony && (
        <GachaCeremonyOverlay
          packSpec={ceremony.packSpec}
          pulls={ceremony.pulls}
          onClose={() => setCeremony(null)}
          onInspectCard={(cardKey) => {
            setCeremony(null);
            setActiveCardKey(cardKey);
          }}
        />
      )}

      {/* CHARACTER DOSSIER MODAL (3D Holo Tilt + Pure Classic + Switchable Relic Skin) */}
      {activeCollectionCard && (
        <Modal
          title={
            locale === "en" && activeCollectionCard.entity.name_en
              ? activeCollectionCard.entity.name_en
              : activeCollectionCard.entity.name
          }
          wide
          onClose={() => setActiveCardKey(null)}
        >
          {(() => {
            const card = activeCollectionCard;
            const ent = card.entity;
            const stage = ent.stages?.[card.active_stage] || ent.stages?.[0];
            const isRelic = card.active_skin === "relic";
            const accent = ent.relic?.accent || "#f0a642";
            const lifespan = ent.death_year ? Math.max(1, ent.death_year - ent.era_year) : 78;
            const ageNow = stage?.age ?? 30;
            const lifePct = Math.min(100, Math.round((ageNow / Math.max(1, lifespan)) * 100));

            return (
              <div className="dossier-layout">
                <div>
                  <div className="dossier-skin-bar">
                    {card.relic_skin_unlocked ? (
                      <div className="skin-toggle-pills" role="group" aria-label={t("切换皮肤")}>
                        <button
                          type="button"
                          disabled={busy}
                          className={`skin-toggle-pill ${!isRelic ? "active" : ""}`}
                          onClick={() => void handlePatchCard(card.card_key, { active_skin: "classic" })}
                        >
                          {t("原皮")}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          className={`skin-toggle-pill ${isRelic ? "active" : ""}`}
                          onClick={() => void handlePatchCard(card.card_key, { active_skin: "relic" })}
                        >
                          <Sparkles size={12} style={{ verticalAlign: "-1px", marginRight: 3 }} />
                          {locale === "en" && ent.relic?.name_en ? ent.relic.name_en : ent.relic?.name || t("信物皮肤")}
                        </button>
                      </div>
                    ) : (
                      <span className="dossier-serial">NO. {ent.serial || ent.id}</span>
                    )}

                    <button
                      type="button"
                      className="icon-button"
                      disabled={busy}
                      aria-label={t("收藏")}
                      onClick={() => void handlePatchCard(card.card_key, { favorite: !card.favorite })}
                      style={{ color: card.favorite ? "#fb7185" : "var(--muted)" }}
                    >
                      <Heart size={18} fill={card.favorite ? "currentColor" : "none"} />
                    </button>
                  </div>

                  <HoloCardFrame
                    className={[
                      `rarity-${card.rarity.toLowerCase()}`,
                      `star-tier-${card.stars}`,
                      isRelic ? "skin-relic" : "",
                    ].filter(Boolean).join(" ")}
                    style={isRelic ? ({ "--relic-accent": accent } as React.CSSProperties) : undefined}
                  >
                    <div className="char-card-scene-wrap">
                      <PixelSceneCanvas entity={ent} skin={card.active_skin} stageIndex={card.active_stage} />
                      <span className={`rarity-pill rarity-${card.rarity.toLowerCase()}`}>
                        {card.is_limited ? (locale === "zh-CN" ? "限定 UR" : "LTD UR") : card.rarity}
                      </span>
                    </div>

                    <div className="dossier-frame-meta">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <StarRow stars={card.stars} maxStars={card.max_stars} size={14} />
                        <span className="dossier-serial">NO. {ent.serial || ent.id}</span>
                      </div>
                      <div style={{ fontSize: "0.84rem", color: "var(--muted)" }}>
                        {ent.place || ent.region} · {formatEraYear(ent.era_year, locale)} ·{" "}
                        {locale === "en" && ent.role_en ? ent.role_en : ent.role}
                      </div>

                      <div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--muted)", marginBottom: 4 }}>
                          <span>{locale === "zh-CN" ? `此刻 ${ageNow} 岁 (${formatEraYear(stage?.year ?? ent.era_year, locale)})` : `Age ${ageNow}`}</span>
                          <span>{locale === "zh-CN" ? `一生约 ${lifespan} 岁` : `Span ~${lifespan}y`}</span>
                        </div>
                        <div className="level-bar-track">
                          <div className="level-bar-fill" style={{ width: `${lifePct}%` }} />
                        </div>
                      </div>

                      {stage && (
                        <div className="dossier-wish-box">
                          <div style={{ fontSize: "0.72rem", color: "var(--muted)", marginBottom: 2 }}>
                            {t("此时的愿望")}
                          </div>
                          「{locale === "en" && stage.wish_en ? stage.wish_en : stage.wish}」
                        </div>
                      )}

                      {isRelic && ent.relic?.lore && (
                        <div className="dossier-wish-box" style={{ borderLeftColor: accent }}>
                          <div style={{ fontSize: "0.72rem", color: accent, marginBottom: 2 }}>
                            {locale === "en" && ent.relic.name_en ? ent.relic.name_en : ent.relic.name}
                          </div>
                          {locale === "en" && ent.relic.lore_en ? ent.relic.lore_en : ent.relic.lore}
                        </div>
                      )}
                    </div>
                  </HoloCardFrame>
                </div>

                <div className="dossier-right">
                  {card.unlocked_stages > 1 && ent.stages && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="muted" style={{ fontSize: "0.8rem" }}>{t("人生切片")}:</span>
                      {ent.stages.slice(0, card.unlocked_stages).map((st, idx) => (
                        <button
                          key={idx}
                          type="button"
                          disabled={busy}
                          className={`filter-chip ${card.active_stage === idx ? "active" : ""}`}
                          onClick={() => void handlePatchCard(card.card_key, { active_stage: idx })}
                        >
                          {st.age}{locale === "zh-CN" ? "岁" : "y"} · {formatEraYear(st.year, locale)}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="dossier-radar-row">
                    <RadarChartSvg stats={ent.stats} locale={locale} accent={isRelic ? accent : "#f0a642"} />
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>{t("天赋特质")}</div>
                      <div className="dossier-talents">
                        {ent.talents.map((tal) => (
                          <span key={tal} className="talent-chip">{tal}</span>
                        ))}
                        {card.hidden_talent_unlocked && ent.hidden_talent && (
                          <span className="talent-chip hidden-gold">★ {ent.hidden_talent}</span>
                        )}
                      </div>
                      {card.lore_unlocked && ent.lore && (
                        <div style={{ fontSize: "0.82rem", color: "#d4d4d8", lineHeight: 1.55, marginTop: 4 }}>
                          <div>{locale === "en" && ent.lore.secret_en ? ent.lore.secret_en : ent.lore.secret}</div>
                          {ent.lore.quote && (
                            <div style={{ color: "var(--muted)", marginTop: 6, fontStyle: "italic" }}>
                              “{locale === "en" && ent.lore.quote_en ? ent.lore.quote_en : ent.lore.quote}”
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {ent.skills && (ent.skills.normal || ent.skills.special) && (
                    <div className="dossier-skills-grid">
                      {ent.skills.normal && (
                        <div className="dossier-skill-card">
                          <div className="dossier-skill-head">
                            <span className="skill-tag-pill">{locale === "zh-CN" ? "普通技能" : "Normal"}</span>
                            <span className="skill-cost-pill">{ent.skills.normal.cost ?? 1}⚡</span>
                          </div>
                          <strong>
                            {locale === "en" && ent.skills.normal.name_en
                              ? ent.skills.normal.name_en
                              : ent.skills.normal.name}
                          </strong>
                          <p>
                            {locale === "en" && ent.skills.normal.desc_en
                              ? ent.skills.normal.desc_en
                              : ent.skills.normal.desc}
                          </p>
                          {formatSkillEffectChips(ent.skills.normal.effects, card.stars, locale).length > 0 && (
                            <div className="skill-effect-chips">
                              {formatSkillEffectChips(ent.skills.normal.effects, card.stars, locale).map((chip) => (
                                <span key={chip} className={`skill-effect-chip ${card.stars > 0 ? "is-boosted" : ""}`}>
                                  {chip}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      {ent.skills.special && (
                        <div className="dossier-skill-card is-special">
                          <div className="dossier-skill-head">
                            <span className="skill-tag-pill special">{locale === "zh-CN" ? "专属技能" : "Special"}</span>
                            <span className="skill-cost-pill">{ent.skills.special.cost ?? 2}⚡</span>
                          </div>
                          <strong>
                            {locale === "en" && ent.skills.special.name_en
                              ? ent.skills.special.name_en
                              : ent.skills.special.name}
                          </strong>
                          <p>
                            {locale === "en" && ent.skills.special.desc_en
                              ? ent.skills.special.desc_en
                              : ent.skills.special.desc}
                          </p>
                          {formatSkillEffectChips(ent.skills.special.effects, card.stars, locale).length > 0 && (
                            <div className="skill-effect-chips">
                              {formatSkillEffectChips(ent.skills.special.effects, card.stars, locale).map((chip) => (
                                <span key={chip} className={`skill-effect-chip ${card.stars > 0 ? "is-boosted" : ""}`}>
                                  {chip}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="dossier-starup-box">
                    <div className="dossier-starup-head">
                      <div>
                        <strong>
                          {t("升星突破")} · {card.stars}★ / {card.max_stars}★
                        </strong>
                        <span className="muted" style={{ marginLeft: 10, fontSize: "0.82rem" }}>
                          {card.stars < card.max_stars
                            ? `${t("持有星印")} ${card.copies} / ${card.next_star_cost}`
                            : t("已满星")}
                        </span>
                      </div>
                      {card.stars < card.max_stars && (
                        <button
                          type="button"
                          className="cards-btn-primary"
                          disabled={busy || !card.can_star_up}
                          onClick={() => void handleStarUp(card.card_key)}
                        >
                          <Sparkles size={15} /> {locale === "zh-CN" ? `升至 ${card.stars + 1}★` : `Star Up to ${card.stars + 1}★`}
                        </button>
                      )}
                    </div>
                    <p className="dossier-starup-next">{nextStarUnlockHint(card)}</p>
                  </div>
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {/* COLLECTOR LEVEL EXPLAINER MODAL */}
      {showLevelModal && (
        <Modal
          title={locale === "zh-CN" ? `等级说明 · Lv.${state.profile.level}` : `Level Details · Lv.${state.profile.level}`}
          onClose={() => setShowLevelModal(false)}
          closeOnBackdrop
        >
          <div className="level-guide-modal">
            <div className="level-guide-hero">
              <div>
                <h3>
                  Lv.{state.profile.level} · EXP {state.profile.exp} / {state.profile.exp_needed}
                </h3>
              </div>
              <span className="cards-pill ticket">
                <Sparkles size={14} /> SR/SSR/UR +{state.profile.luck_bonus_pct ?? 0}%
              </span>
            </div>

            <div className="level-bar-track">
              <div
                className="level-bar-fill"
                style={{ width: `${Math.min(100, Math.round((state.profile.exp / Math.max(1, state.profile.exp_needed)) * 100))}%` }}
              />
            </div>

            <div className="level-guide-grid">
              <div className="level-guide-card">
                <strong>{locale === "zh-CN" ? "1. 常驻卡包权重提升" : "1. Standard Pack Weight Bonus"}</strong>
                <p>
                  {locale === "zh-CN"
                    ? `每升 1 级提升常驻卡包 SR 概率与稀有度权重（当前 +${state.profile.luck_bonus_pct ?? 0}%，最高 +50%）；SSR + UR 合计概率严格封顶 ≤ 0.5%。`
                    : `Every level boosts SR odds and rarity weight (+${state.profile.luck_bonus_pct ?? 0}% now, max +50%), while SSR + UR combined stays strictly <= 0.5%.`}
                </p>
              </div>
              <div className="level-guide-card">
                <strong>{locale === "zh-CN" ? "2. 每 5 级里程碑金包" : "2. Every-5-Levels Milestone Gift"}</strong>
                <p>
                  {locale === "zh-CN"
                    ? `每达到 Lv.5 / Lv.10 / Lv.15... 可在补给货架免费领取「暗金传奇名人包 ×1 + 限定星票 ×5」（下一个里程碑：Lv.${state.profile.next_milestone_level ?? 5}）。`
                    : `Every 5 levels unlocks a free Gilded Legend Pack + 5 Star Tickets in Timed Supply (next: Lv.${state.profile.next_milestone_level ?? 5}).`}
                </p>
              </div>
              <div className="level-guide-card">
                <strong>{locale === "zh-CN" ? "3. 经验获取方式" : "3. How EXP Works"}</strong>
                <p>
                  {locale === "zh-CN"
                    ? "每次抽到人类角色自动获得经验：N +1、R +2、SR +4、SSR +8、UR +16。无需做任何额外任务。"
                    : "Earned automatically from every pull: N +1, R +2, SR +4, SSR +8, UR +16 — zero chores required."}
                </p>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* SAVE / LOAD / RESET ARCHIVE MODAL */}
      {showArchiveModal && (
        <Modal
          title={locale === "zh-CN" ? "图鉴存档管理（导出 / 读档 / 重置）" : "Cards Archive (Save / Load / Reset)"}
          onClose={() => {
            setConfirmReset(false);
            setShowArchiveModal(false);
          }}
          closeOnBackdrop
        >
          <div className="archive-modal-body">
            <p className="muted" style={{ margin: 0, fontSize: "0.88rem", lineHeight: 1.6 }}>
              {locale === "zh-CN"
                ? "所有操作仅针对「人类图鉴」的等级、卡包、星票、保底与已收集角色，绝不影响你的题库、代码与做题进度。"
                : "Archive actions only affect Humanity Cards progress (level, packs, tickets, pity, collection). Your coding problems and submissions are never touched."}
            </p>

            <div className="archive-action-row">
              <div>
                <strong>{locale === "zh-CN" ? "导出当前存档" : "Export Save File"}</strong>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
                  {locale === "zh-CN"
                    ? `保存当前 Lv.${state.profile.level} · ${state.collection.length} 张角色与保底进度为 JSON 文件。`
                    : `Download Lv.${state.profile.level} · ${state.collection.length} cards and pity counters as JSON.`}
                </p>
              </div>
              <button type="button" className="cards-btn-primary" disabled={busy} onClick={() => void handleExportArchive()}>
                <Download size={15} /> {locale === "zh-CN" ? "导出 JSON" : "Export JSON"}
              </button>
            </div>

            <div className="archive-action-row">
              <div>
                <strong>{locale === "zh-CN" ? "读取本地存档" : "Load Save File"}</strong>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
                  {locale === "zh-CN"
                    ? "选择之前导出的 JSON 存档，立即恢复该档的收集进度。"
                    : "Select a previously exported JSON save file to restore it."}
                </p>
              </div>
              <input
                ref={archiveInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportArchiveFile(file);
                }}
              />
              <button
                type="button"
                className="cards-btn-secondary"
                disabled={busy}
                onClick={() => archiveInputRef.current?.click()}
              >
                <Upload size={15} /> {locale === "zh-CN" ? "选择存档文件" : "Load JSON"}
              </button>
            </div>

            <div className="archive-action-row">
              <div>
                <strong>{locale === "zh-CN" ? "导入人物台词与技能包" : "Import Persona Lore & Skills"}</strong>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
                  {locale === "zh-CN"
                    ? "上传由 WebAI 按 format.md 生成的 JSON，批量更新 SR / SSR / UR 角色的真实名言、愿望与双技能。"
                    : "Upload WebAI JSON generated with format.md to enrich SR/SSR/UR quotes, wishes, and Normal+Special skills."}
                </p>
              </div>
              <input
                ref={loreInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportLoreFile(file);
                }}
              />
              <button
                type="button"
                className="cards-btn-secondary"
                disabled={busy}
                onClick={() => loreInputRef.current?.click()}
              >
                <Sparkles size={15} /> {locale === "zh-CN" ? "导入台词/技能 JSON" : "Import Lore JSON"}
              </button>
            </div>

            <div className="archive-action-row is-danger">
              <div>
                <strong>{locale === "zh-CN" ? "重置图鉴进度" : "Reset Cards Game"}</strong>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
                  {locale === "zh-CN"
                    ? "清空已抽卡片与保底，回到 Lv.1 新手状态（3 个基础包 + 15 张星票）。建议重置前先导出备份。"
                    : "Clear collection & pity back to a fresh Lv.1 start (3 Base Packs + 15 Tickets). Export first to keep a backup."}
                </p>
              </div>
              {!confirmReset ? (
                <button
                  type="button"
                  className="cards-btn-danger"
                  disabled={busy}
                  onClick={() => setConfirmReset(true)}
                >
                  <RotateCcw size={15} /> {locale === "zh-CN" ? "重置图鉴" : "Reset"}
                </button>
              ) : (
                <button
                  type="button"
                  className="cards-btn-danger is-armed"
                  disabled={busy}
                  onClick={() => void handleResetArchive()}
                >
                  <RotateCcw size={15} /> {locale === "zh-CN" ? "再次点击确认重置" : "Confirm Reset"}
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </main>
  );
}
