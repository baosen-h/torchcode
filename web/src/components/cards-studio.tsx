"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Clock,
  Crown,
  Gift,
  Heart,
  Layers,
  Package,
  RefreshCw,
  Search,
  Sparkles,
  Store,
  Target,
  Ticket,
} from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { ErrorNotice, Modal } from "./ui";
import {
  CardEntity,
  CharacterCardTile,
  CollectionCard,
  formatCountdown,
  formatEraYear,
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
    offers: MarketOffer[];
    ticket_gift: { amount: number; claimed: boolean };
    base_gift: { pack_key: string; qty: number; cooldown_seconds: number; ready: boolean };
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
}

const RARITY_RANK: Record<Rarity, number> = { UR: 5, SSR: 4, SR: 3, R: 2, N: 1 };

export function CardsStudio() {
  const { locale, t } = useLanguage();
  const [state, setState] = useState<CardsState | null>(null);
  const [fetchedAtMs, setFetchedAtMs] = useState<number>(() => Date.now());
  const [tickSec, setTickSec] = useState<number>(0);
  const [tab, setTab] = useState<"gacha" | "market" | "collection">("gacha");
  const [gachaMode, setGachaMode] = useState<"standard" | "limited" | "rerun">("standard");
  const [selectedPackKey, setSelectedPackKey] = useState<string>("base");
  const [busy, setBusy] = useState(false);
  const [openingAnim, setOpeningAnim] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Pull reveal & Dossier modals
  const [revealPulls, setRevealPulls] = useState<PullResultItem[] | null>(null);
  const [activeCardKey, setActiveCardKey] = useState<string | null>(null);

  // Collection filters
  const [filterScope, setFilterScope] = useState<"all" | "limited" | "favorite">("all");
  const [filterRarity, setFilterRarity] = useState<"ALL" | Rarity>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "rarity" | "stars">("newest");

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

  // Live 1-second countdown ticker; auto-refreshes when the 30-min market slot rolls over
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
      return;
    }
    setBusy(true);
    setOpeningAnim(true);
    setError("");
    setNotice("");
    try {
      const [res] = await Promise.all([
        api<{ pulls: PullResultItem[]; state: CardsState }>("/cards/open-pack", {
          method: "POST",
          body: JSON.stringify({ pack_key: effectivePackKey, count: Math.min(count, qty) }),
        }),
        new Promise((resolve) => window.setTimeout(resolve, 260)),
      ]);
      applyState(res.state);
      setRevealPulls(res.pulls);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
      setOpeningAnim(false);
    }
  }

  async function handlePullBanner(banner: "limited" | "rerun", count: 1 | 10) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ pulls: PullResultItem[]; state: CardsState }>("/cards/pull", {
        method: "POST",
        body: JSON.stringify({ banner, count }),
      });
      applyState(res.state);
      setRevealPulls(res.pulls);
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
  const limitedLeft = Math.max(0, state.banners.limited.remaining_seconds - tickSec);
  const rerunLeft = Math.max(0, state.banners.rerun.remaining_seconds - tickSec);
  const totalPackCount = Object.values(state.profile.packs).reduce((s, v) => s + v, 0);
  const effectivePackDef = state.pack_defs[effectivePackKey] || state.pack_defs.base;
  const effectivePackQty = state.profile.packs[effectivePackKey] || 0;
  const featuredHero = state.banners.limited.featured;
  const expPct = Math.min(100, Math.round((state.profile.exp / Math.max(1, state.profile.exp_needed)) * 100));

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
              ? `后台活池 ${state.pool_stats.standard_total.toLocaleString()} 位历史与当代人类 · ${state.pool_stats.limited_total} 位限定传奇 · 零任务纯抽卡`
              : `${state.pool_stats.standard_total.toLocaleString()} living humans + ${state.pool_stats.limited_total} limited legends · zero-chore gacha`}
          </p>
        </div>

        <div className="cards-wallet">
          <span className="cards-pill">
            <Crown size={14} /> Lv.{state.profile.level}
          </span>
          <span className="cards-pill">
            <Package size={14} /> {t("卡包")} <strong>{totalPackCount}</strong>
          </span>
          <span className="cards-pill ticket">
            <Ticket size={14} /> {t("星票")} <strong>{state.profile.tickets}</strong>
          </span>
          <span className="cards-pill dust">
            <Sparkles size={14} /> {t("星尘")} <strong>{state.profile.stardust}</strong>
          </span>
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
          {t("30分钟货架")}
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
      </div>

      <ErrorNotice message={error} onRetry={() => void loadState()} />
      {notice && <div className="cards-notice" role="status">{notice}</div>}

      {/* TAB 1: GACHA & BANNERS */}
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

          {gachaMode === "standard" && (
            <section className="pack-stage">
              <div className="pack-hero-column">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleOpenPack(1)}
                  className={`foil-pack shelf-${effectivePackDef?.shelf || "normal"} ${openingAnim ? "opening" : ""}`}
                >
                  <span className="foil-pack-top">
                    {effectivePackDef?.cards || 3} {t("张 · 常驻池")}
                  </span>
                  <div className="foil-pack-orb">
                    <Sparkles size={32} />
                  </div>
                  <div>
                    <div className="foil-pack-name">
                      {locale === "en" ? effectivePackDef?.name_en : effectivePackDef?.name}
                    </div>
                    <div className="foil-pack-sub">
                      {effectivePackQty > 0
                        ? locale === "zh-CN"
                          ? `库存 ×${effectivePackQty} · 点击拆包`
                          : `Owned ×${effectivePackQty} · Click to open`
                        : t("库存已空 · 去 30 分钟货架免费领取")}
                    </div>
                  </div>
                </button>

                <div className="pack-actions-row">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy}
                    onClick={() => void handleOpenPack(1)}
                  >
                    {effectivePackQty > 0 ? t("拆 1 包") : t("去货架领免费包 →")}
                  </button>
                  {effectivePackQty >= 2 && (
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void handleOpenPack(Math.min(5, effectivePackQty))}
                    >
                      {locale === "zh-CN" ? `连拆 ${Math.min(5, effectivePackQty)} 包` : `Open ×${Math.min(5, effectivePackQty)}`}
                    </button>
                  )}
                </div>
              </div>

              <div className="pack-inventory-column">
                <div className="level-strip">
                  <div className="level-strip-head">
                    <span>
                      <strong>Lv.{state.profile.level}</strong> · {t("累计抽卡")} {state.profile.total_draws}
                    </span>
                    <span>
                      EXP {state.profile.exp} / {state.profile.exp_needed}
                    </span>
                  </div>
                  <div className="level-bar-track">
                    <div className="level-bar-fill" style={{ width: `${expPct}%` }} />
                  </div>
                  <span className="pack-tray-meta">
                    {t("纯靠拆包升级：等级越高常驻 SSR/UR 爆率越高，每 5 级可在货架免费领黄金名人包与星票。常驻池不含限定角色。")}
                  </span>
                </div>

                <div className="pack-tray-grid">
                  {packEntries.length === 0 ? (
                    <p className="muted" style={{ gridColumn: "1 / -1", fontSize: "0.86rem" }}>
                      {t("当前背包没有卡包了，去「30分钟货架」一键领取免费卡包吧。")}
                    </p>
                  ) : (
                    packEntries.map(([key, qty]) => {
                      const def = state.pack_defs[key];
                      if (!def) return null;
                      return (
                        <button
                          key={key}
                          type="button"
                          className={`pack-tray-item shelf-${def.shelf} ${effectivePackKey === key ? "active" : ""}`}
                          onClick={() => setSelectedPackKey(key)}
                        >
                          <div className="pack-tray-head">
                            <span>{locale === "en" ? def.name_en : def.name}</span>
                            <span className="pack-tray-qty">×{qty}</span>
                          </div>
                          <span className="pack-tray-meta">
                            {def.cards} {t("张")} · {locale === "en" ? def.desc_en : def.desc}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </section>
          )}

          {gachaMode === "limited" && featuredHero && (
            <section className="banner-stage">
              <div className="banner-hero-grid">
                <div className="banner-hero-info">
                  <span className="banner-kicker">
                    <Crown size={14} />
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

                  <div className="pity-box">
                    <div className="pity-head">
                      <span>{t("保底进度（75 抽软保底 · 100 抽必出 · 跨期继承）")}</span>
                      <strong>
                        {state.profile.limited_pity} / {state.banners.limited.hard_pity}
                      </strong>
                    </div>
                    <div className="level-bar-track">
                      <div
                        className="level-bar-fill"
                        style={{ width: `${Math.min(100, state.profile.limited_pity)}%` }}
                      />
                    </div>
                  </div>

                  <div className="banner-pull-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy || state.profile.tickets < 1}
                      onClick={() => void handlePullBanner("limited", 1)}
                    >
                      <Ticket size={15} /> {t("单抽")} (1)
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      disabled={busy || state.profile.tickets < 10}
                      onClick={() => void handlePullBanner("limited", 10)}
                    >
                      <Sparkles size={15} /> {t("十连抽")} (10)
                    </button>
                    {state.profile.tickets < 1 && (
                      <button type="button" className="text-button" onClick={() => setTab("market")}>
                        {t("去 30 分钟货架领免费星票 →")}
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <CharacterCardTile
                    entity={featuredHero}
                    stars={0}
                    maxStars={6}
                    locale={locale}
                    badgeText={t("本期限定")}
                  />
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
                  return (
                    <button
                      key={hero.id}
                      type="button"
                      disabled={busy}
                      className={`rerun-pick ${targeted ? "targeted" : ""}`}
                      onClick={() => void handleSelectRerunTarget(hero.id)}
                    >
                      {targeted && (
                        <span className="rerun-target-pill">
                          <Target size={10} style={{ verticalAlign: "-1px", marginRight: 2 }} />
                          {t("已定轨")}
                        </span>
                      )}
                      <div className="char-card-scene-wrap" style={{ borderRadius: 8 }}>
                        <PixelSceneCanvas entity={hero} stageMood={hero.stages?.[0]?.mood || "starlight"} stars={2} />
                      </div>
                      <strong className="char-card-name">
                        {locale === "en" && hero.name_en ? hero.name_en : hero.name}
                      </strong>
                      <span className="char-card-meta">
                        {locale === "en" && hero.title_badge_en ? hero.title_badge_en : hero.title_badge}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="banner-pull-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || !state.banners.rerun.active || state.profile.tickets < 1}
                  onClick={() => void handlePullBanner("rerun", 1)}
                >
                  <Ticket size={15} /> {t("复刻单抽")} (1)
                </button>
                <button
                  type="button"
                  className="primary-button"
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

      {/* TAB 2: 30-MINUTE FREE MARKET */}
      {tab === "market" && (
        <>
          <div className="market-header-card">
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span className="market-timer-pill">
                <Clock size={15} /> {t("30 分钟货架重置")} {formatCountdown(marketResetLeft)}
              </span>
              <span className="muted" style={{ fontSize: "0.84rem" }}>
                {t("全程免费领取 · 不设任何做题任务门槛")}
              </span>
            </div>
            <button
              type="button"
              className="primary-button"
              disabled={busy || state.market.unclaimed_count === 0}
              onClick={() => void handleClaim("all")}
            >
              <Gift size={16} /> {t("一键全部免费领取")} ({state.market.unclaimed_count})
            </button>
          </div>

          <div className="market-gifts-row">
            <div className={`market-card shelf-gold ${state.market.ticket_gift.claimed ? "claimed" : ""}`}>
              <div>
                <div className="market-card-title">
                  <span>{t("每 30 分钟星票补给")}</span>
                  <span>×{state.market.ticket_gift.amount}</span>
                </div>
                <p className="market-card-desc">{t("用于双周限定 UP 与周末复刻池，随货架同步刷新。")}</p>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || state.market.ticket_gift.claimed}
                onClick={() => void handleClaim("ticket")}
              >
                {state.market.ticket_gift.claimed ? t("本轮已领") : t("免费领取")}
              </button>
            </div>

            <div className={`market-card ${!state.market.base_gift.ready ? "claimed" : ""}`}>
              <div>
                <div className="market-card-title">
                  <span>{t("常驻基础人类包")}</span>
                  <span>×{state.market.base_gift.qty}</span>
                </div>
                <p className="market-card-desc">
                  {baseGiftLeft > 0
                    ? `${t("冷却中")} ${formatCountdown(baseGiftLeft)}`
                    : t("每 10 分钟可免费补领一次，随时回来拆包。")}
                </p>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || baseGiftLeft > 0}
                onClick={() => void handleClaim("base")}
              >
                {baseGiftLeft > 0 ? formatCountdown(baseGiftLeft) : t("免费领取")}
              </button>
            </div>

            <div className={`market-card shelf-purple ${!state.market.daily_gift.ready ? "claimed" : ""}`}>
              <div>
                <div className="market-card-title">
                  <span>{t("每日登录星票礼")}</span>
                  <span>×{state.market.daily_gift.tickets}</span>
                </div>
                <p className="market-card-desc">{t("每天打开网站即可免费领 5 张星票。")}</p>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !state.market.daily_gift.ready}
                onClick={() => void handleClaim("daily")}
              >
                {state.market.daily_gift.ready ? t("免费领取") : t("今日已领")}
              </button>
            </div>

            <div className={`market-card shelf-gold ${!state.market.weekend_gift.ready ? "claimed" : ""}`}>
              <div>
                <div className="market-card-title">
                  <span>{t("周末狂欢星票礼")}</span>
                  <span>×{state.market.weekend_gift.tickets}</span>
                </div>
                <p className="market-card-desc">
                  {state.market.weekend_gift.active
                    ? t("周末复刻开启加赠 10 张星票（一发十连）！")
                    : t("周五 18:00 至周一 06:00 开放领取。")}
                </p>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !state.market.weekend_gift.ready}
                onClick={() => void handleClaim("weekend")}
              >
                {!state.market.weekend_gift.active
                  ? t("周末开启")
                  : state.market.weekend_gift.ready
                    ? t("免费领取")
                    : t("本周末已领")}
              </button>
            </div>

            <div className={`market-card shelf-gold ${!state.market.milestone_gift.ready ? "claimed" : ""}`}>
              <div>
                <div className="market-card-title">
                  <span>{t("等级里程碑金礼")}</span>
                  <span>Lv.{state.market.milestone_gift.required_level}</span>
                </div>
                <p className="market-card-desc">{t("暗金传奇名人包 ×1 + 星票 ×5。")}</p>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !state.market.milestone_gift.ready}
                onClick={() => void handleClaim("milestone")}
              >
                {state.market.milestone_gift.ready ? t("免费领取") : `Lv.${state.market.milestone_gift.required_level}`}
              </button>
            </div>
          </div>

          <div className="market-shelf-grid">
            {state.market.offers.map((offer) => (
              <div
                key={offer.index}
                className={`market-card shelf-${offer.shelf} ${offer.claimed ? "claimed" : ""}`}
              >
                <div>
                  <div className="market-card-title">
                    <span>{locale === "en" ? offer.pack.name_en : offer.pack.name}</span>
                    <span>×{offer.qty}</span>
                  </div>
                  <p className="market-card-desc">{locale === "en" ? offer.pack.desc_en : offer.pack.desc}</p>
                </div>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy || offer.claimed}
                  onClick={() => void handleClaim("offer", offer.index)}
                >
                  {offer.claimed ? t("已领取") : t("免费领取")}
                </button>
              </div>
            ))}
          </div>

          <div className="market-header-card">
            <div>
              <strong style={{ fontSize: "0.92rem" }}>{t("满星溢出星尘兑换")}</strong>
              <p className="muted" style={{ margin: "3px 0 0", fontSize: "0.8rem" }}>
                {locale === "zh-CN"
                  ? `当前星尘 ${state.profile.stardust} · 每 ${state.profile.stardust_per_ticket} 星尘可兑换 1 张限定星票`
                  : `Stardust ${state.profile.stardust} · ${state.profile.stardust_per_ticket} Stardust = 1 Star Ticket`}
              </p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || state.profile.stardust < state.profile.stardust_per_ticket}
                onClick={() => void handleExchangeStardust(1)}
              >
                {t("兑换 1 张星票")}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || state.profile.stardust < state.profile.stardust_per_ticket * 10}
                onClick={() => void handleExchangeStardust(10)}
              >
                {t("兑换 10 张星票")}
              </button>
            </div>
          </div>
        </>
      )}

      {/* TAB 3: COLLECTION GALLERY */}
      {tab === "collection" && (
        <>
          <div className="collection-controls">
            <div className="collection-pills">
              {(["all", "limited", "favorite"] as const).map((sc) => (
                <button
                  key={sc}
                  type="button"
                  className={`filter-chip ${filterScope === sc ? "active" : ""}`}
                  onClick={() => setFilterScope(sc)}
                >
                  {sc === "all" ? t("全部") : sc === "limited" ? t("限定") : t("收藏")}
                </button>
              ))}
              {(["ALL", "UR", "SSR", "SR", "R", "N"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`filter-chip ${filterRarity === r ? "active" : ""}`}
                  onClick={() => setFilterRarity(r)}
                >
                  {r === "ALL" ? t("全稀有度") : r}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <div style={{ position: "relative" }}>
                <Search size={14} style={{ position: "absolute", left: 10, top: 10, color: "var(--muted)" }} />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("搜索姓名或职业...")}
                  style={{ paddingLeft: 30, minWidth: 180 }}
                />
              </div>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as "newest" | "rarity" | "stars")}
                aria-label={t("排序方式")}
              >
                <option value="newest">{t("最新收录")}</option>
                <option value="rarity">{t("按稀有度")}</option>
                <option value="stars">{t("按星级")}</option>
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
                <button type="button" className="primary-button" onClick={() => setTab("gacha")}>
                  {t("去拆包 →")}
                </button>
              )}
            </div>
          ) : (
            <div className="collection-grid">
              {filteredCollection.map((card) => (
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
                  onClick={() => setActiveCardKey(card.card_key)}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* PULL REVEAL MODAL */}
      {revealPulls && (
        <Modal
          title={locale === "zh-CN" ? `获得 ${revealPulls.length} 位人类角色` : `Obtained ${revealPulls.length} Human Card(s)`}
          wide
          onClose={() => setRevealPulls(null)}
        >
          <div className="pull-reveal-grid">
            {revealPulls.map((item, idx) => (
              <CharacterCardTile
                key={`${item.card_key}_${idx}`}
                entity={item.entity}
                stars={item.stars}
                maxStars={item.max_stars}
                locale={locale}
                badgeText={
                  item.is_new
                    ? "NEW"
                    : item.stardust_gained > 0
                      ? `+${item.stardust_gained} ✨`
                      : locale === "zh-CN"
                        ? "星印 +1"
                        : "+1 Copy"
                }
                onClick={() => {
                  setRevealPulls(null);
                  setActiveCardKey(item.card_key);
                }}
              />
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14, gap: 10 }}>
            <button type="button" className="primary-button" onClick={() => setRevealPulls(null)}>
              {t("收入图鉴")}
            </button>
          </div>
        </Modal>
      )}

      {/* CHARACTER DOSSIER MODAL (Clean Classic Card + Separate Switchable Relic Skin!) */}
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

                  <div
                    className={[
                      "dossier-card-frame",
                      `star-tier-${card.stars}`,
                      isRelic ? "skin-relic" : "",
                    ].filter(Boolean).join(" ")}
                    style={isRelic ? ({ "--relic-accent": accent } as React.CSSProperties) : undefined}
                  >
                    <div className="char-card-scene-wrap">
                      <PixelSceneCanvas
                        entity={ent}
                        skin={card.active_skin}
                        stageMood={stage?.mood || "orchard"}
                        stars={card.stars}
                      />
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
                  </div>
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
                          className="primary-button"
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
    </main>
  );
}
