"""Living human character gacha, 30-minute market, biweekly limited & weekend rerun banners."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import random
import sqlite3
import time
from typing import Any

from api.cards_seed import (
    INAUGURAL_LIMITED_HEROES,
    OVERFLOW_STARDUST,
    RARITY_STAR_CAPS,
    STAR_UP_COSTS,
    STARDUST_PER_TICKET,
    build_historical_entity,
    craft_historical_persona_text,
    generate_procedural_human,
    load_historical_seed_rows,
)

UTC8 = timezone(timedelta(hours=8))

SHELF_INTERVAL_SECONDS = 60 * 60            # 1-hour free market shelf refresh
BASE_GIFT_INTERVAL_SECONDS = 60 * 60        # 1-hour free normal pack
LIMITED_TICKET_INTERVAL_SECONDS = 8 * 3600  # 8-hour free limited Star Ticket supply
SOLVE_SPEEDUP_MIN_SECONDS = 60 * 60         # >= 1 hour random speedup on problem AC
SOLVE_SPEEDUP_MAX_SECONDS = 3 * 60 * 60     # up to 3 hours random speedup on problem AC
SOFT_PITY_START = 75
HARD_PITY = 100
RERUN_ROTATION_COUNT = 6

RARITY_ORDER = ["N", "R", "SR", "SSR", "UR"]
RARITY_EXP = {"N": 1, "R": 2, "SR": 4, "SSR": 8, "UR": 16}

PACK_DEFS: dict[str, dict[str, Any]] = {
    "base": {
        "name": "基础人类包",
        "name_en": "Humanity Base Pack",
        "shelf": "normal",
        "cards": 1,
        "weights": [58, 26, 11, 4.2, 0.8],
        "desc": "跨越全人类历史与地域的随机人类",
        "desc_en": "Random humans across all eras and regions",
    },
    "east_asia": {
        "name": "东亚人文包",
        "name_en": "East Asia Pack",
        "shelf": "normal",
        "cards": 1,
        "weights": [52, 28, 13, 5.8, 1.2],
        "region": "东亚",
        "desc": "聚焦东亚古今人物与历史坐标",
        "desc_en": "Humans across East Asian history",
    },
    "europe": {
        "name": "欧洲文明包",
        "name_en": "Europe Pack",
        "shelf": "normal",
        "cards": 1,
        "weights": [52, 28, 13, 5.8, 1.2],
        "region": "欧洲",
        "desc": "聚焦地中海与欧洲各时代人物",
        "desc_en": "Humans across European history",
    },
    "americas": {
        "name": "美洲开拓包",
        "name_en": "Americas Pack",
        "shelf": "normal",
        "cards": 1,
        "weights": [52, 28, 13, 5.8, 1.2],
        "region": "美洲",
        "desc": "聚焦美洲历史与近现代探索者",
        "desc_en": "Humans across the Americas",
    },
    "ancient": {
        "name": "远古与古典包",
        "name_en": "Antiquity Pack",
        "shelf": "normal",
        "cards": 1,
        "weights": [50, 29, 14, 5.8, 1.2],
        "year_range": (-3000, 500),
        "desc": "公元 500 年之前的古老灵魂",
        "desc_en": "Souls born before 500 CE",
    },
    "medieval": {
        "name": "中世纪包",
        "name_en": "Medieval Pack",
        "shelf": "normal",
        "cards": 1,
        "weights": [50, 29, 14, 5.8, 1.2],
        "year_range": (501, 1500),
        "desc": "公元 501–1500 年的匠人、诗人与行者",
        "desc_en": "Humans born between 501 and 1500 CE",
    },
    "modern": {
        "name": "近现代包",
        "name_en": "Modern Era Pack",
        "shelf": "blue",
        "cards": 1,
        "weights": [36, 34, 19, 9.0, 2.0],
        "year_range": (1501, 2026),
        "desc": "近现代科学、艺术与当代人物概率提升",
        "desc_en": "Boosted odds for modern thinkers and artists",
    },
    "rare": {
        "name": "星蓝精选包",
        "name_en": "Azure Rare Pack",
        "shelf": "blue",
        "cards": 1,
        "weights": [24, 38, 24, 11.5, 2.5],
        "desc": "R/SR/SSR 爆率显著提升",
        "desc_en": "Elevated R / SR / SSR drop rates",
    },
    "famous": {
        "name": "曜紫名人包",
        "name_en": "Violet Luminary Pack",
        "shelf": "purple",
        "cards": 1,
        "weights": [0, 35, 38, 22, 5.0],
        "historical_only": True,
        "desc": "必出历史留名人物，高概率 SR / SSR",
        "desc_en": "Guaranteed historical figures with high SR/SSR odds",
    },
    "super_rare": {
        "name": "星渊超稀有包",
        "name_en": "Abyssal Super Pack",
        "shelf": "purple",
        "cards": 1,
        "weights": [0, 20, 44, 29, 7.0],
        "historical_only": True,
        "desc": "必出史册名人，高额 SSR/UR 概率",
        "desc_en": "Historical luminary with strong SSR/UR odds",
    },
    "gold_famous": {
        "name": "暗金传奇名人包",
        "name_en": "Gilded Legend Pack",
        "shelf": "gold",
        "cards": 1,
        "weights": [0, 0, 0, 78, 22],
        "historical_only": True,
        "desc": "保底常驻 SSR，超高概率直出常驻 UR 传奇人物",
        "desc_en": "Guaranteed standard SSR with 22% UR rate",
    },
}

SHELF_WEIGHTS: list[tuple[str, float]] = [
    ("normal", 36.0),
    ("blue", 18.0),
    ("purple", 9.0),
    ("gold", 3.0),
]


def _now_ts(now: float | None = None) -> float:
    return time.time() if now is None else float(now)


def _utc8_dt(ts: float) -> datetime:
    return datetime.fromtimestamp(ts, tz=UTC8)


def _day_key(ts: float) -> str:
    return _utc8_dt(ts).strftime("%Y-%m-%d")


def _week_index(ts: float) -> int:
    # Anchor at Saturday 2026-01-03 00:00:00 +08:00 so biweekly limited flips on weekends.
    anchor = datetime(2026, 1, 3, 0, 0, 0, tzinfo=UTC8).timestamp()
    return int((ts - anchor) // (7 * 86400))


def _weekend_window(ts: float) -> dict[str, Any]:
    """Return whether Weekend Rerun is open (Fri 18:00 – Mon 06:00 UTC+8) + countdown."""
    dt = _utc8_dt(ts)
    wd = dt.weekday()  # Mon=0 .. Fri=4, Sat=5, Sun=6
    # Find this week's Friday 18:00
    days_since_monday = wd
    monday_midnight = dt.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days_since_monday)
    fri_open = monday_midnight + timedelta(days=4, hours=18)
    mon_close = monday_midnight + timedelta(days=7, hours=6)

    # Check previous weekend's Monday early morning window (Mon 00:00–06:00)
    prev_mon_close = monday_midnight + timedelta(hours=6)
    if dt < prev_mon_close:
        week_id = f"wk_{(monday_midnight - timedelta(days=3)).strftime('%Y%m%d')}"
        return {
            "active": True,
            "week_id": week_id,
            "ends_at": int(prev_mon_close.timestamp()),
            "starts_at": int((monday_midnight - timedelta(days=3) + timedelta(hours=18)).timestamp()),
            "remaining_seconds": max(0, int(prev_mon_close.timestamp() - ts)),
        }
    if fri_open <= dt < mon_close:
        week_id = f"wk_{fri_open.strftime('%Y%m%d')}"
        return {
            "active": True,
            "week_id": week_id,
            "ends_at": int(mon_close.timestamp()),
            "starts_at": int(fri_open.timestamp()),
            "remaining_seconds": max(0, int(mon_close.timestamp() - ts)),
        }
    week_id = f"wk_{fri_open.strftime('%Y%m%d')}"
    return {
        "active": False,
        "week_id": week_id,
        "starts_at": int(fri_open.timestamp()),
        "ends_at": int(mon_close.timestamp()),
        "remaining_seconds": max(0, int(fri_open.timestamp() - ts)),
    }


def _biweekly_window(ts: float) -> dict[str, Any]:
    anchor = datetime(2026, 1, 3, 0, 0, 0, tzinfo=UTC8).timestamp()
    period = 14 * 86400
    slot = int((ts - anchor) // period)
    starts_at = int(anchor + slot * period)
    ends_at = int(anchor + (slot + 1) * period)
    return {
        "slot": slot,
        "starts_at": starts_at,
        "ends_at": ends_at,
        "remaining_seconds": max(0, int(ends_at - ts)),
    }


def _exp_for_level(level: int) -> int:
    return 10 + max(0, level - 1) * 4


def _level_rank_info(level: int) -> dict[str, Any]:
    lv = max(1, int(level))
    if lv >= 35:
        title, title_en = "千亿纪元馆长", "Curator of 100 Billion"
    elif lv >= 20:
        title, title_en = "群星见证者", "Witness of Stars"
    elif lv >= 10:
        title, title_en = "文明典藏家", "Civilization Archivist"
    elif lv >= 5:
        title, title_en = "星海拾遗者", "Starlight Chronicler"
    else:
        title, title_en = "见习史官", "Apprentice Historian"
    lv_mult = min(1.8, 1.0 + max(0, lv - 1) * 0.012)
    return {
        "rank_title": title,
        "rank_title_en": title_en,
        "luck_bonus_pct": round((lv_mult - 1.0) * 100.0, 1),
    }


def _max_copies_needed(rarity: str, current_stars: int) -> int:
    cap = RARITY_STAR_CAPS.get(rarity, 2)
    return sum(STAR_UP_COSTS[s] for s in range(current_stars, cap))


def _weighted_choice(items: list[tuple[Any, float]], rng: random.Random) -> Any:
    total = sum(max(0.0, w) for _, w in items)
    if total <= 0:
        return items[0][0]
    pick = rng.random() * total
    acc = 0.0
    for val, w in items:
        acc += max(0.0, w)
        if pick <= acc:
            return val
    return items[-1][0]


class CardsStore:
    """SQLite-backed living human character pool, 30-min market, banners, and star-up store."""

    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()
        self._seed_if_needed()

    @contextmanager
    def _connect(self):
        conn = sqlite3.connect(self.db_path, timeout=30)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA foreign_keys=ON")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS card_entities (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    name_en TEXT NOT NULL DEFAULT '',
                    role TEXT NOT NULL DEFAULT '',
                    role_en TEXT NOT NULL DEFAULT '',
                    title_badge TEXT NOT NULL DEFAULT '',
                    title_badge_en TEXT NOT NULL DEFAULT '',
                    era_year INTEGER NOT NULL DEFAULT 1900,
                    death_year INTEGER,
                    country TEXT NOT NULL DEFAULT '',
                    place TEXT NOT NULL DEFAULT '',
                    region TEXT NOT NULL DEFAULT '',
                    gender INTEGER NOT NULL DEFAULT 0,
                    qid TEXT NOT NULL DEFAULT '',
                    rarity TEXT NOT NULL DEFAULT 'R',
                    is_limited INTEGER NOT NULL DEFAULT 0,
                    limited_batch INTEGER NOT NULL DEFAULT 0,
                    stats_json TEXT NOT NULL DEFAULT '[]',
                    talents_json TEXT NOT NULL DEFAULT '[]',
                    hidden_talent TEXT NOT NULL DEFAULT '',
                    relic_json TEXT NOT NULL DEFAULT '{}',
                    stages_json TEXT NOT NULL DEFAULT '[]',
                    lore_json TEXT NOT NULL DEFAULT '{}',
                    visual_seed INTEGER NOT NULL DEFAULT 0,
                    source TEXT NOT NULL DEFAULT 'seed',
                    created_at REAL NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_card_entities_pool
                    ON card_entities (is_limited, rarity, region);
                CREATE INDEX IF NOT EXISTS idx_card_entities_qid
                    ON card_entities (qid);

                CREATE TABLE IF NOT EXISTS card_profile (
                    profile_id TEXT PRIMARY KEY,
                    level INTEGER NOT NULL DEFAULT 1,
                    exp INTEGER NOT NULL DEFAULT 0,
                    total_draws INTEGER NOT NULL DEFAULT 0,
                    tickets INTEGER NOT NULL DEFAULT 15,
                    stardust INTEGER NOT NULL DEFAULT 0,
                    limited_pity INTEGER NOT NULL DEFAULT 0,
                    rerun_pity INTEGER NOT NULL DEFAULT 0,
                    rerun_target_id TEXT NOT NULL DEFAULT '',
                    milestone_claimed_level INTEGER NOT NULL DEFAULT 0,
                    packs_json TEXT NOT NULL DEFAULT '{}',
                    market_json TEXT NOT NULL DEFAULT '{}',
                    daily_claim_date TEXT NOT NULL DEFAULT '',
                    weekend_claim_key TEXT NOT NULL DEFAULT '',
                    updated_at REAL NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS card_collection (
                    card_key TEXT PRIMARY KEY,
                    entity_id TEXT NOT NULL,
                    is_procedural INTEGER NOT NULL DEFAULT 0,
                    rarity TEXT NOT NULL,
                    is_limited INTEGER NOT NULL DEFAULT 0,
                    stars INTEGER NOT NULL DEFAULT 0,
                    copies INTEGER NOT NULL DEFAULT 0,
                    favorite INTEGER NOT NULL DEFAULT 0,
                    active_skin TEXT NOT NULL DEFAULT 'classic',
                    active_stage INTEGER NOT NULL DEFAULT 0,
                    snapshot_json TEXT NOT NULL,
                    obtained_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_card_collection_rarity
                    ON card_collection (rarity, is_limited, obtained_at DESC);

                CREATE TABLE IF NOT EXISTS card_draw_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    banner TEXT NOT NULL,
                    card_key TEXT NOT NULL,
                    name TEXT NOT NULL,
                    rarity TEXT NOT NULL,
                    is_limited INTEGER NOT NULL DEFAULT 0,
                    is_new INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL
                );
                """
            )

    def _seed_if_needed(self) -> None:
        now = time.time()
        with self._connect() as conn:
            # 1. Always ensure all 12 inaugural limited UR heroes exist.
            for idx, hero in enumerate(INAUGURAL_LIMITED_HEROES):
                seed_val = int(hashlib.sha256(hero["id"].encode("utf-8")).hexdigest()[:12], 16)
                conn.execute(
                    """
                    INSERT OR IGNORE INTO card_entities (
                        id, name, name_en, role, role_en, title_badge, title_badge_en,
                        era_year, death_year, country, place, region, gender, qid,
                        rarity, is_limited, limited_batch, stats_json, talents_json,
                        hidden_talent, relic_json, stages_json, lore_json, visual_seed,
                        source, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UR', 1, ?, ?, ?, ?, ?, ?, ?, ?, 'limited_seed', ?)
                    """,
                    (
                        hero["id"],
                        hero["name"],
                        hero["name_en"],
                        hero["role"],
                        hero["role_en"],
                        hero["title_badge"],
                        hero["title_badge_en"],
                        hero["era_year"],
                        hero["death_year"],
                        hero["country"],
                        hero["place"],
                        hero["region"],
                        hero["gender"],
                        hero["qid"],
                        idx + 1,
                        json.dumps(hero["stats"], ensure_ascii=False),
                        json.dumps(hero["talents"], ensure_ascii=False),
                        hero["hidden_talent"],
                        json.dumps(hero["relic"], ensure_ascii=False),
                        json.dumps(hero["stages"], ensure_ascii=False),
                        json.dumps(hero["lore"], ensure_ascii=False),
                        seed_val,
                        now,
                    ),
                )

            # 2. Seed compressed Pantheon 2.0 historical humans once.
            std_count = conn.execute(
                "SELECT COUNT(*) FROM card_entities WHERE source = 'pantheon_seed'"
            ).fetchone()[0]
            if std_count == 0:
                rows = load_historical_seed_rows()
                payloads = []
                for row in rows:
                    ent = build_historical_entity(row)
                    payloads.append(
                        (
                            ent["id"],
                            ent["name"],
                            ent["name_en"],
                            ent["role"],
                            ent["role_en"],
                            ent["title_badge"],
                            ent["title_badge_en"],
                            ent["era_year"],
                            ent["death_year"],
                            ent["country"],
                            ent["place"],
                            ent["region"],
                            ent["gender"],
                            ent["qid"],
                            ent["rarity"],
                            0,
                            0,
                            json.dumps(ent["stats"], ensure_ascii=False),
                            json.dumps(ent["talents"], ensure_ascii=False),
                            ent["hidden_talent"],
                            json.dumps(ent["relic"], ensure_ascii=False),
                            json.dumps(ent["stages"], ensure_ascii=False),
                            json.dumps(ent["lore"], ensure_ascii=False),
                            ent["visual_seed"],
                            "pantheon_seed",
                            now,
                        )
                    )
                if payloads:
                    conn.executemany(
                        """
                        INSERT OR IGNORE INTO card_entities (
                            id, name, name_en, role, role_en, title_badge, title_badge_en,
                            era_year, death_year, country, place, region, gender, qid,
                            rarity, is_limited, limited_batch, stats_json, talents_json,
                            hidden_talent, relic_json, stages_json, lore_json, visual_seed,
                            source, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        payloads,
                    )

            # 3. Ensure default profile exists with welcoming starter packs & tickets.
            conn.execute(
                """
                INSERT OR IGNORE INTO card_profile (
                    profile_id, level, exp, total_draws, tickets, stardust,
                    limited_pity, rerun_pity, rerun_target_id, milestone_claimed_level,
                    packs_json, market_json, daily_claim_date, weekend_claim_key, updated_at
                ) VALUES ('default', 1, 0, 0, 15, 0, 0, 0, '', 0, ?, '{}', '', '', ?)
                """,
                (json.dumps({"base": 3, "rare": 1}, ensure_ascii=False), now),
            )

            # 4. Idempotently upgrade legacy generic wishes on SR/SSR/UR historical figures.
            legacy_rows = conn.execute(
                """
                SELECT id, name, name_en, role, place, era_year, rarity, stages_json, lore_json
                FROM card_entities
                WHERE source = 'pantheon_seed' AND rarity IN ('SR', 'SSR', 'UR')
                  AND lore_json LIKE '%留下独特坐标%'
                """
            ).fetchall()
            if legacy_rows:
                entity_updates = []
                collection_updates: dict[str, tuple[list[dict[str, Any]], dict[str, Any]]] = {}
                for lr in legacy_rows:
                    seed_num = int(hashlib.sha256(lr["id"].encode("utf-8")).hexdigest()[:12], 16)
                    rng = random.Random(seed_num)
                    (w1, w2, w3), sec_zh, sec_en = craft_historical_persona_text(
                        lr["name"], lr["name_en"], lr["role"], lr["place"], int(lr["era_year"]), lr["rarity"], rng
                    )
                    old_stages = json.loads(lr["stages_json"] or "[]")
                    wishes = [w1, w2, w3]
                    new_stages = []
                    for idx_s, st in enumerate(old_stages[:3]):
                        w_pair = wishes[idx_s % len(wishes)]
                        new_stages.append({**st, "wish": w_pair[0], "wish_en": w_pair[1]})
                    old_lore = json.loads(lr["lore_json"] or "{}")
                    new_lore = {**old_lore, "secret": sec_zh, "secret_en": sec_en, "quote": w2[0], "quote_en": w2[1]}
                    entity_updates.append(
                        (json.dumps(new_stages, ensure_ascii=False), json.dumps(new_lore, ensure_ascii=False), lr["id"])
                    )
                    collection_updates[lr["id"]] = (new_stages, new_lore)
                conn.executemany(
                    "UPDATE card_entities SET stages_json = ?, lore_json = ? WHERE id = ?",
                    entity_updates,
                )
                owned_rows = conn.execute(
                    "SELECT card_key, entity_id, snapshot_json FROM card_collection WHERE is_procedural = 0"
                ).fetchall()
                for oc in owned_rows:
                    if oc["entity_id"] in collection_updates:
                        snap = json.loads(oc["snapshot_json"] or "{}")
                        st_new, lore_new = collection_updates[oc["entity_id"]]
                        snap["stages"] = st_new
                        snap["lore"] = lore_new
                        conn.execute(
                            "UPDATE card_collection SET snapshot_json = ? WHERE card_key = ?",
                            (json.dumps(snap, ensure_ascii=False), oc["card_key"]),
                        )

    def upsert_living_entity(
        self,
        *,
        name: str,
        name_en: str = "",
        role: str = "研究者",
        role_en: str = "Researcher",
        era_year: int = 1980,
        death_year: int | None = None,
        place: str = "世界",
        region: str = "欧洲",
        country: str = "",
        gender: int = 0,
        rarity: str = "SSR",
        talents: list[str] | None = None,
        wish: str = "",
        wish_en: str = "",
        secret: str = "",
        secret_en: str = "",
        source: str = "daily_brief",
        source_ref: str = "",
    ) -> bool:
        """Silently inject a new real human into the background standard pool (gacha-only discovery)."""
        clean_name = (name or "").strip()
        if not clean_name or len(clean_name) < 2:
            return False
        if rarity not in ("R", "SR", "SSR", "UR"):
            rarity = "SSR"
        norm_key = hashlib.sha256(f"{clean_name.lower()}|{(name_en or '').lower()}".encode("utf-8")).hexdigest()[:12]
        entity_id = f"live_{norm_key}"
        rng = random.Random(int(norm_key, 16))
        with self._connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM card_entities WHERE id = ? OR lower(name) = lower(?)",
                (entity_id, clean_name),
            ).fetchone()
            if exists:
                return False

            base = {"R": 55, "SR": 68, "SSR": 80, "UR": 92}[rarity]
            stats = [rng.randint(base - 10, base + 26) for _ in range(6)]
            peak = rng.randrange(6)
            stats[peak] = min(186, stats[peak] + (55 if rarity == "UR" else 38))
            t_list = [t.strip() for t in (talents or []) if t and t.strip()][:4]
            while len(t_list) < 4:
                t_list.append(rng.choice(["洞察力", "专注力", "好奇心", "抽象思维", "毅力", "想象力"]))
            age = max(22, min(68, (2026 - era_year) if era_year > 1950 else 42))
            w_zh = wish.strip() or f"希望把眼下关于{role}的探索再向前推进一小步"
            w_en = wish_en.strip() or f"Push this {role_en} inquiry one quiet step further"
            stages = [
                {"age": age, "year": min(2026, era_year + age), "wish": w_zh, "wish_en": w_en, "mood": "study"},
                {"age": min(85, age + 14), "year": min(2026, era_year + age + 14), "wish": "愿后来的年轻人能在这条路上走得更轻松", "wish_en": "Hope those who follow walk this path more freely", "mood": "starlight"},
            ]
            relic = {
                "name": f"{clean_name.split('·')[-1]}的手稿笔记",
                "name_en": f"{(name_en or clean_name)}'s Notebook",
                "theme": "mirror_codex",
                "accent": "#60a5fa",
                "lore": f"记录着{clean_name}灵光乍现瞬间的私藏笔记。",
                "lore_en": f"Private notes capturing {name_en or clean_name}'s moments of clarity.",
            }
            lore = {
                "secret": secret.strip() or f"来自当代与历史交汇处的一位{role}。",
                "secret_en": secret_en.strip() or f"A {role_en} drawn from the living stream of human inquiry.",
                "quote": w_zh,
                "quote_en": w_en,
                "source_ref": source_ref,
            }
            conn.execute(
                """
                INSERT INTO card_entities (
                    id, name, name_en, role, role_en, title_badge, title_badge_en,
                    era_year, death_year, country, place, region, gender, qid,
                    rarity, is_limited, limited_batch, stats_json, talents_json,
                    hidden_talent, relic_json, stages_json, lore_json, visual_seed,
                    source, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entity_id,
                    clean_name,
                    name_en or clean_name,
                    role,
                    role_en,
                    f"{place} · {role}",
                    f"{place} · {role_en}",
                    era_year,
                    death_year,
                    country,
                    place,
                    region,
                    gender,
                    rarity,
                    json.dumps(stats, ensure_ascii=False),
                    json.dumps(t_list, ensure_ascii=False),
                    t_list[0] + "·觉醒",
                    json.dumps(relic, ensure_ascii=False),
                    json.dumps(stages, ensure_ascii=False),
                    json.dumps(lore, ensure_ascii=False),
                    int(norm_key, 16),
                    source,
                    time.time(),
                ),
            )
        return True

    def _row_to_entity(self, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "name_en": row["name_en"],
            "role": row["role"],
            "role_en": row["role_en"],
            "title_badge": row["title_badge"],
            "title_badge_en": row["title_badge_en"],
            "era_year": row["era_year"],
            "death_year": row["death_year"],
            "country": row["country"],
            "place": row["place"],
            "region": row["region"],
            "gender": row["gender"],
            "qid": row["qid"],
            "rarity": row["rarity"],
            "is_limited": bool(row["is_limited"]),
            "limited_batch": row["limited_batch"],
            "stats": json.loads(row["stats_json"] or "[]"),
            "talents": json.loads(row["talents_json"] or "[]"),
            "hidden_talent": row["hidden_talent"] or "",
            "relic": json.loads(row["relic_json"] or "{}"),
            "stages": json.loads(row["stages_json"] or "[]"),
            "lore": json.loads(row["lore_json"] or "{}"),
            "visual_seed": row["visual_seed"],
            "source": row["source"],
        }

    def _get_limited_heroes(self, conn: sqlite3.Connection) -> list[dict[str, Any]]:
        rows = conn.execute(
            "SELECT * FROM card_entities WHERE is_limited = 1 ORDER BY limited_batch ASC, id ASC"
        ).fetchall()
        return [self._row_to_entity(r) for r in rows]

    def _current_banners(self, conn: sqlite3.Connection, now: float) -> dict[str, Any]:
        limited_all = self._get_limited_heroes(conn)
        biweekly = _biweekly_window(now)
        weekend = _weekend_window(now)

        featured = limited_all[biweekly["slot"] % len(limited_all)] if limited_all else None
        # Past limited pool for weekend rerun excludes current biweekly featured hero
        rerun_candidates = [h for h in limited_all if not featured or h["id"] != featured["id"]]
        wk_seed = int(hashlib.sha256(weekend["week_id"].encode("utf-8")).hexdigest()[:12], 16)
        wk_rng = random.Random(wk_seed)
        shuffled = rerun_candidates[:]
        wk_rng.shuffle(shuffled)
        rerun_lineup = shuffled[: min(RERUN_ROTATION_COUNT, len(shuffled))]

        return {
            "limited": {
                **biweekly,
                "featured": featured,
                "soft_pity": SOFT_PITY_START,
                "hard_pity": HARD_PITY,
            },
            "rerun": {
                **weekend,
                "lineup": rerun_lineup,
                "soft_pity": SOFT_PITY_START,
                "hard_pity": HARD_PITY,
            },
        }

    def _roll_market_shelf(self, slot: int) -> dict[str, Any]:
        rng = random.Random(slot * 7919 + 424242)
        by_shelf: dict[str, list[str]] = {"normal": [], "blue": [], "purple": [], "gold": []}
        for key, spec in PACK_DEFS.items():
            by_shelf[spec["shelf"]].append(key)

        offers: list[dict[str, Any]] = []
        used: set[str] = set()
        for idx in range(6):
            shelf = _weighted_choice(SHELF_WEIGHTS, rng)
            pool = by_shelf[shelf]
            unused = [k for k in pool if k not in used]
            pack_key = rng.choice(unused or pool)
            used.add(pack_key)
            qty = 2 if shelf == "normal" and rng.random() < 0.45 else 1
            offers.append({"index": idx, "pack_key": pack_key, "qty": qty, "shelf": shelf})

        ticket_bonus = 3
        return {
            "slot": slot,
            "offers": offers,
            "claimed_offers": [],
            "ticket_amount": ticket_bonus,
            "ticket_claimed": False,
            "ticket_claimed_at": 0.0,
            "base_claimed_at": 0.0,
            "last_speedup": None,
        }

    def _ensure_market(self, profile: dict[str, Any], now: float) -> tuple[dict[str, Any], bool]:
        slot = int(now // SHELF_INTERVAL_SECONDS)
        market = json.loads(profile["market_json"] or "{}")
        changed = False
        if market.get("slot") != slot or len(market.get("offers") or []) != 6:
            prev_base = float(market.get("base_claimed_at") or 0.0)
            prev_ticket_at = float(market.get("ticket_claimed_at") or 0.0)
            prev_speedup = market.get("last_speedup")
            market = self._roll_market_shelf(slot)
            market["base_claimed_at"] = prev_base
            market["ticket_claimed_at"] = prev_ticket_at
            market["last_speedup"] = prev_speedup
            changed = True
        if "ticket_claimed_at" not in market:
            # Migrate old per-slot ticket_claimed boolean cleanly
            market["ticket_claimed_at"] = now if market.get("ticket_claimed") else 0.0
            changed = True
        return market, changed

    def _compute_unclaimed_count(self, profile: dict[str, Any], market: dict[str, Any], now: float) -> int:
        claimed_set = set(market.get("claimed_offers") or [])
        unclaimed = sum(1 for o in market.get("offers", []) if o["index"] not in claimed_set)
        if now - float(market.get("ticket_claimed_at") or 0.0) >= LIMITED_TICKET_INTERVAL_SECONDS:
            unclaimed += 1
        if now - float(market.get("base_claimed_at") or 0.0) >= BASE_GIFT_INTERVAL_SECONDS:
            unclaimed += 1
        next_milestone = ((int(profile["milestone_claimed_level"]) // 5) + 1) * 5
        if int(profile["level"]) >= next_milestone:
            unclaimed += 1
        if profile["daily_claim_date"] != _day_key(now):
            unclaimed += 1
        wk = _weekend_window(now)
        if wk["active"] and profile["weekend_claim_key"] != wk["week_id"]:
            unclaimed += 1
        return unclaimed

    def get_state(self, now: float | None = None) -> dict[str, Any]:
        ts = _now_ts(now)
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM card_profile WHERE profile_id = 'default'").fetchone()
            profile = dict(row)
            market, market_changed = self._ensure_market(profile, ts)
            if market_changed:
                conn.execute(
                    "UPDATE card_profile SET market_json = ?, updated_at = ? WHERE profile_id = 'default'",
                    (json.dumps(market, ensure_ascii=False), ts),
                )
            banners = self._current_banners(conn, ts)

            # Ensure rerun target points to a hero currently on the rotating banner if set & valid
            lineup_ids = {h["id"] for h in banners["rerun"]["lineup"]}
            rerun_target = profile["rerun_target_id"]
            if rerun_target and rerun_target not in lineup_ids:
                rerun_target = ""

            collection_rows = conn.execute(
                "SELECT * FROM card_collection ORDER BY obtained_at DESC"
            ).fetchall()
            collection = [self._serialize_collection_row(r) for r in collection_rows]

            pool_stats_rows = conn.execute(
                "SELECT is_limited, rarity, COUNT(*) AS cnt FROM card_entities GROUP BY is_limited, rarity"
            ).fetchall()
            pool_stats = {
                "standard_total": sum(r["cnt"] for r in pool_stats_rows if not r["is_limited"]),
                "limited_total": sum(r["cnt"] for r in pool_stats_rows if r["is_limited"]),
            }

            recent_logs = conn.execute(
                "SELECT banner, card_key, name, rarity, is_limited, is_new, created_at FROM card_draw_log ORDER BY id DESC LIMIT 30"
            ).fetchall()

        slot_end = (market["slot"] + 1) * SHELF_INTERVAL_SECONDS
        base_left = max(0, int((float(market.get("base_claimed_at") or 0.0) + BASE_GIFT_INTERVAL_SECONDS) - ts))
        ticket_left = max(
            0, int((float(market.get("ticket_claimed_at") or 0.0) + LIMITED_TICKET_INTERVAL_SECONDS) - ts)
        )
        next_milestone = ((int(profile["milestone_claimed_level"]) // 5) + 1) * 5
        wk = banners["rerun"]
        rank_info = _level_rank_info(int(profile["level"]))

        packs = json.loads(profile["packs_json"] or "{}")
        packs = {k: int(v) for k, v in packs.items() if int(v) > 0}

        return {
            "now": int(ts),
            "profile": {
                "level": int(profile["level"]),
                "exp": int(profile["exp"]),
                "exp_needed": _exp_for_level(int(profile["level"])),
                "rank_title": rank_info["rank_title"],
                "rank_title_en": rank_info["rank_title_en"],
                "luck_bonus_pct": rank_info["luck_bonus_pct"],
                "next_milestone_level": next_milestone,
                "total_draws": int(profile["total_draws"]),
                "tickets": int(profile["tickets"]),
                "stardust": int(profile["stardust"]),
                "stardust_per_ticket": STARDUST_PER_TICKET,
                "limited_pity": int(profile["limited_pity"]),
                "rerun_pity": int(profile["rerun_pity"]),
                "rerun_target_id": rerun_target,
                "packs": packs,
            },
            "market": {
                "slot": market["slot"],
                "reset_in_seconds": max(0, int(slot_end - ts)),
                "interval_seconds": SHELF_INTERVAL_SECONDS,
                "last_speedup": market.get("last_speedup"),
                "offers": [
                    {
                        **offer,
                        "claimed": offer["index"] in set(market.get("claimed_offers") or []),
                        "pack": PACK_DEFS[offer["pack_key"]],
                    }
                    for offer in market.get("offers", [])
                ],
                "ticket_gift": {
                    "amount": int(market.get("ticket_amount") or 3),
                    "cooldown_seconds": ticket_left,
                    "interval_seconds": LIMITED_TICKET_INTERVAL_SECONDS,
                    "ready": ticket_left == 0,
                    "claimed": ticket_left > 0,
                },
                "base_gift": {
                    "pack_key": "base",
                    "qty": 1,
                    "cooldown_seconds": base_left,
                    "interval_seconds": BASE_GIFT_INTERVAL_SECONDS,
                    "ready": base_left == 0,
                },
                "milestone_gift": {
                    "required_level": next_milestone,
                    "ready": int(profile["level"]) >= next_milestone,
                    "pack_key": "gold_famous",
                    "tickets": 5,
                },
                "daily_gift": {
                    "tickets": 5,
                    "ready": profile["daily_claim_date"] != _day_key(ts),
                },
                "weekend_gift": {
                    "tickets": 10,
                    "active": wk["active"],
                    "ready": wk["active"] and profile["weekend_claim_key"] != wk["week_id"],
                },
                "unclaimed_count": self._compute_unclaimed_count(profile, market, ts),
            },
            "banners": banners,
            "pack_defs": PACK_DEFS,
            "rarity_star_caps": RARITY_STAR_CAPS,
            "star_up_costs": STAR_UP_COSTS,
            "collection": collection,
            "pool_stats": pool_stats,
            "recent_logs": [dict(r) for r in recent_logs],
        }

    def get_badge_summary(self, now: float | None = None) -> dict[str, Any]:
        """Lightweight badge check for the top navigation bar."""
        ts = _now_ts(now)
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM card_profile WHERE profile_id = 'default'").fetchone()
            profile = dict(row)
            market, _ = self._ensure_market(profile, ts)
            count = self._compute_unclaimed_count(profile, market, ts)
        slot_end = (market["slot"] + 1) * SHELF_INTERVAL_SECONDS
        return {"unclaimed_count": count, "reset_in_seconds": max(0, int(slot_end - ts))}

    def claim_market(self, kind: str, index: int | None = None, now: float | None = None) -> dict[str, Any]:
        ts = _now_ts(now)
        reward: dict[str, Any] = {}
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM card_profile WHERE profile_id = 'default'").fetchone()
            profile = dict(row)
            market, _ = self._ensure_market(profile, ts)
            packs = json.loads(profile["packs_json"] or "{}")
            tickets = int(profile["tickets"])
            milestone_lvl = int(profile["milestone_claimed_level"])
            daily_date = profile["daily_claim_date"]
            weekend_key = profile["weekend_claim_key"]

            if kind == "offer":
                if index is None:
                    raise ValueError("Missing offer index")
                offers = market.get("offers", [])
                match = next((o for o in offers if o["index"] == index), None)
                if not match:
                    raise ValueError("Offer not found")
                claimed = set(market.get("claimed_offers") or [])
                if index in claimed:
                    raise ValueError("Offer already claimed")
                claimed.add(index)
                market["claimed_offers"] = sorted(claimed)
                packs[match["pack_key"]] = int(packs.get(match["pack_key"], 0)) + int(match["qty"])
                reward = {"pack_key": match["pack_key"], "qty": int(match["qty"])}
            elif kind == "ticket":
                if ts - float(market.get("ticket_claimed_at") or 0.0) < LIMITED_TICKET_INTERVAL_SECONDS:
                    raise ValueError("8-hour star ticket supply is cooling down")
                amount = int(market.get("ticket_amount") or 3)
                market["ticket_claimed"] = True
                market["ticket_claimed_at"] = ts
                tickets += amount
                reward = {"tickets": amount}
            elif kind == "base":
                if ts - float(market.get("base_claimed_at") or 0.0) < BASE_GIFT_INTERVAL_SECONDS:
                    raise ValueError("1-hour normal pack is cooling down")
                market["base_claimed_at"] = ts
                packs["base"] = int(packs.get("base", 0)) + 1
                reward = {"pack_key": "base", "qty": 1}
            elif kind == "milestone":
                next_lvl = ((milestone_lvl // 5) + 1) * 5
                if int(profile["level"]) < next_lvl:
                    raise ValueError(f"Requires level {next_lvl}")
                milestone_lvl = next_lvl
                packs["gold_famous"] = int(packs.get("gold_famous", 0)) + 1
                tickets += 5
                reward = {"pack_key": "gold_famous", "qty": 1, "tickets": 5}
            elif kind == "daily":
                today = _day_key(ts)
                if daily_date == today:
                    raise ValueError("Daily ticket gift already claimed")
                daily_date = today
                tickets += 5
                reward = {"tickets": 5}
            elif kind == "weekend":
                wk = _weekend_window(ts)
                if not wk["active"]:
                    raise ValueError("Weekend gift is only open on weekends")
                if weekend_key == wk["week_id"]:
                    raise ValueError("Weekend gift already claimed")
                weekend_key = wk["week_id"]
                tickets += 10
                reward = {"tickets": 10}
            elif kind == "all":
                claimed_set = set(market.get("claimed_offers") or [])
                got_packs: dict[str, int] = {}
                got_tickets = 0
                for o in market.get("offers", []):
                    if o["index"] not in claimed_set:
                        claimed_set.add(o["index"])
                        packs[o["pack_key"]] = int(packs.get(o["pack_key"], 0)) + int(o["qty"])
                        got_packs[o["pack_key"]] = got_packs.get(o["pack_key"], 0) + int(o["qty"])
                market["claimed_offers"] = sorted(claimed_set)
                if ts - float(market.get("ticket_claimed_at") or 0.0) >= LIMITED_TICKET_INTERVAL_SECONDS:
                    amt = int(market.get("ticket_amount") or 3)
                    market["ticket_claimed"] = True
                    market["ticket_claimed_at"] = ts
                    tickets += amt
                    got_tickets += amt
                if ts - float(market.get("base_claimed_at") or 0.0) >= BASE_GIFT_INTERVAL_SECONDS:
                    market["base_claimed_at"] = ts
                    packs["base"] = int(packs.get("base", 0)) + 1
                    got_packs["base"] = got_packs.get("base", 0) + 1
                today = _day_key(ts)
                if daily_date != today:
                    daily_date = today
                    tickets += 5
                    got_tickets += 5
                wk = _weekend_window(ts)
                if wk["active"] and weekend_key != wk["week_id"]:
                    weekend_key = wk["week_id"]
                    tickets += 10
                    got_tickets += 10
                reward = {"packs": got_packs, "tickets": got_tickets}
            else:
                raise ValueError(f"Unknown claim kind: {kind}")

            conn.execute(
                """
                UPDATE card_profile
                SET packs_json = ?, market_json = ?, tickets = ?,
                    milestone_claimed_level = ?, daily_claim_date = ?,
                    weekend_claim_key = ?, updated_at = ?
                WHERE profile_id = 'default'
                """,
                (
                    json.dumps(packs, ensure_ascii=False),
                    json.dumps(market, ensure_ascii=False),
                    tickets,
                    milestone_lvl,
                    daily_date,
                    weekend_key,
                    ts,
                ),
            )
        return {"reward": reward, "state": self.get_state(ts)}

    def exchange_stardust(self, tickets_count: int = 1, now: float | None = None) -> dict[str, Any]:
        ts = _now_ts(now)
        qty = max(1, min(50, int(tickets_count)))
        cost = qty * STARDUST_PER_TICKET
        with self._connect() as conn:
            row = conn.execute("SELECT stardust, tickets FROM card_profile WHERE profile_id = 'default'").fetchone()
            if int(row["stardust"]) < cost:
                raise ValueError("Not enough stardust")
            conn.execute(
                "UPDATE card_profile SET stardust = stardust - ?, tickets = tickets + ?, updated_at = ? WHERE profile_id = 'default'",
                (cost, qty, ts),
            )
        return {"exchanged_tickets": qty, "spent_stardust": cost, "state": self.get_state(ts)}

    def set_rerun_target(self, entity_id: str, now: float | None = None) -> dict[str, Any]:
        ts = _now_ts(now)
        with self._connect() as conn:
            banners = self._current_banners(conn, ts)
            lineup_ids = {h["id"] for h in banners["rerun"]["lineup"]}
            if entity_id and entity_id not in lineup_ids:
                raise ValueError("Selected hero is not in this weekend's rerun lineup")
            conn.execute(
                "UPDATE card_profile SET rerun_target_id = ?, updated_at = ? WHERE profile_id = 'default'",
                (entity_id, ts),
            )
        return {"rerun_target_id": entity_id, "state": self.get_state(ts)}

    def _draw_standard_entity(
        self,
        conn: sqlite3.Connection,
        rarity: str,
        rng: random.Random,
        *,
        region: str | None = None,
        year_range: tuple[int, int] | None = None,
        historical_only: bool = False,
    ) -> dict[str, Any]:
        """Draw a strictly non-limited human (is_limited = 0)."""
        use_procedural = (
            not historical_only
            and (
                rarity == "N"
                or (rarity == "R" and rng.random() < 0.45)
                or (rarity == "SR" and rng.random() < 0.2)
            )
        )
        if use_procedural:
            return generate_procedural_human(rarity, rng, region_filter=region, year_range=year_range)

        clauses = ["is_limited = 0", "rarity = ?"]
        params: list[Any] = [rarity]
        if region:
            clauses.append("region = ?")
            params.append(region)
        if year_range:
            clauses.append("era_year >= ? AND era_year <= ?")
            params.extend([year_range[0], year_range[1]])

        rows = conn.execute(
            f"SELECT * FROM card_entities WHERE {' AND '.join(clauses)} ORDER BY RANDOM() LIMIT 1",
            params,
        ).fetchall()
        if not rows:
            # Fallback to same rarity across all non-limited humans
            rows = conn.execute(
                "SELECT * FROM card_entities WHERE is_limited = 0 AND rarity = ? ORDER BY RANDOM() LIMIT 1",
                (rarity,),
            ).fetchall()
        if not rows:
            # Fallback to any non-limited human
            rows = conn.execute(
                "SELECT * FROM card_entities WHERE is_limited = 0 ORDER BY RANDOM() LIMIT 1"
            ).fetchall()
        if not rows:
            return generate_procedural_human("R", rng, region_filter=region, year_range=year_range)
        return self._row_to_entity(rows[0])

    def _grant_drawn_entity(
        self,
        conn: sqlite3.Connection,
        entity: dict[str, Any],
        banner: str,
        ts: float,
    ) -> dict[str, Any]:
        """Insert or stack an entity in card_collection, converting excess duplicates into Stardust."""
        card_key = entity["id"]
        rarity = entity["rarity"]
        is_limited = 1 if entity.get("is_limited") else 0
        is_proc = 1 if entity.get("source") == "procedural" else 0
        serial = entity.get("serial") or str(1000000000 + (int(entity.get("visual_seed") or 1) % 8999999999))
        snapshot = {**entity, "serial": serial}

        existing = conn.execute(
            "SELECT * FROM card_collection WHERE card_key = ?", (card_key,)
        ).fetchone()
        stardust_gained = 0
        is_new = existing is None

        if existing is None:
            conn.execute(
                """
                INSERT INTO card_collection (
                    card_key, entity_id, is_procedural, rarity, is_limited,
                    stars, copies, favorite, active_skin, active_stage,
                    snapshot_json, obtained_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 'classic', 0, ?, ?, ?)
                """,
                (card_key, entity["id"], is_proc, rarity, is_limited, json.dumps(snapshot, ensure_ascii=False), ts, ts),
            )
            stars_now, copies_now = 0, 0
        else:
            stars_now = int(existing["stars"])
            copies_now = int(existing["copies"])
            needed_total = _max_copies_needed(rarity, stars_now)
            if copies_now < needed_total:
                copies_now += 1
                conn.execute(
                    "UPDATE card_collection SET copies = ?, updated_at = ? WHERE card_key = ?",
                    (copies_now, ts, card_key),
                )
            else:
                stardust_gained = OVERFLOW_STARDUST.get(rarity, 10)
                conn.execute(
                    "UPDATE card_profile SET stardust = stardust + ?, updated_at = ? WHERE profile_id = 'default'",
                    (stardust_gained, ts),
                )

        conn.execute(
            """
            INSERT INTO card_draw_log (banner, card_key, name, rarity, is_limited, is_new, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (banner, card_key, entity["name"], rarity, is_limited, 1 if is_new else 0, ts),
        )
        # Keep log bounded
        conn.execute(
            "DELETE FROM card_draw_log WHERE id NOT IN (SELECT id FROM card_draw_log ORDER BY id DESC LIMIT 80)"
        )

        return {
            "card_key": card_key,
            "entity": snapshot,
            "rarity": rarity,
            "is_limited": bool(is_limited),
            "is_new": is_new,
            "stars": stars_now,
            "copies": copies_now,
            "stardust_gained": stardust_gained,
            "max_stars": RARITY_STAR_CAPS.get(rarity, 2),
        }

    def _add_exp(self, level: int, exp: int, gained: int) -> tuple[int, int]:
        exp += gained
        while exp >= _exp_for_level(level):
            exp -= _exp_for_level(level)
            level += 1
        return level, exp

    def open_pack(
        self,
        pack_key: str,
        count: int = 1,
        now: float | None = None,
        rng: random.Random | None = None,
    ) -> dict[str, Any]:
        """Open 1..10 standard packs from inventory (strictly non-limited)."""
        ts = _now_ts(now)
        rng = rng or random.Random()
        if pack_key not in PACK_DEFS:
            raise ValueError(f"Unknown pack: {pack_key}")
        spec = PACK_DEFS[pack_key]
        open_count = max(1, min(10, int(count)))

        pulls: list[dict[str, Any]] = []
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM card_profile WHERE profile_id = 'default'").fetchone()
            profile = dict(row)
            packs = json.loads(profile["packs_json"] or "{}")
            owned_qty = int(packs.get(pack_key, 0))
            if owned_qty < open_count:
                raise ValueError("Not enough packs in inventory")
            packs[pack_key] = owned_qty - open_count
            if packs[pack_key] <= 0:
                packs.pop(pack_key, None)

            level = int(profile["level"])
            exp = int(profile["exp"])
            total_draws = int(profile["total_draws"])

            # Mild level luck bonus (mirrors 100bcards: leveling up makes high rarities slightly more likely)
            lv_bonus = min(1.8, 1.0 + max(0, level - 1) * 0.012)
            base_w = list(spec["weights"])
            adjusted = [
                base_w[0],
                base_w[1],
                base_w[2] * (1.0 + (lv_bonus - 1.0) * 0.4),
                base_w[3] * lv_bonus,
                base_w[4] * (lv_bonus ** 1.3),
            ]
            rarity_items = list(zip(RARITY_ORDER, adjusted))

            for _ in range(open_count * int(spec["cards"])):
                rarity = _weighted_choice(rarity_items, rng)
                ent = self._draw_standard_entity(
                    conn,
                    rarity,
                    rng,
                    region=spec.get("region"),
                    year_range=spec.get("year_range"),
                    historical_only=bool(spec.get("historical_only")),
                )
                result = self._grant_drawn_entity(conn, ent, f"pack:{pack_key}", ts)
                pulls.append(result)
                total_draws += 1
                level, exp = self._add_exp(level, exp, RARITY_EXP.get(rarity, 1))

            conn.execute(
                """
                UPDATE card_profile
                SET packs_json = ?, level = ?, exp = ?, total_draws = ?, updated_at = ?
                WHERE profile_id = 'default'
                """,
                (json.dumps(packs, ensure_ascii=False), level, exp, total_draws, ts),
            )
        return {"pack_key": pack_key, "opened": open_count, "pulls": pulls, "state": self.get_state(ts)}

    def _limited_ur_chance(self, next_pull_number: int) -> float:
        if next_pull_number >= HARD_PITY:
            return 1.0
        if next_pull_number >= SOFT_PITY_START:
            return min(0.96, 0.05 + (next_pull_number - SOFT_PITY_START) * 0.038)
        return 0.012

    def pull_banner(
        self,
        banner: str,
        count: int = 1,
        now: float | None = None,
        rng: random.Random | None = None,
    ) -> dict[str, Any]:
        """Pull 1x or 10x on Biweekly Limited ('limited') or Weekend Rerun ('rerun') with 75/100 pity."""
        ts = _now_ts(now)
        rng = rng or random.Random()
        if banner not in ("limited", "rerun"):
            raise ValueError(f"Unsupported banner: {banner}")
        pull_count = 10 if int(count) >= 10 else 1

        pulls: list[dict[str, Any]] = []
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM card_profile WHERE profile_id = 'default'").fetchone()
            profile = dict(row)
            tickets = int(profile["tickets"])
            if tickets < pull_count:
                raise ValueError("Not enough Star Tickets")

            banners = self._current_banners(conn, ts)
            if banner == "rerun" and not banners["rerun"]["active"]:
                raise ValueError("Weekend Rerun banner opens Friday 18:00 – Monday 06:00")

            limited_pity = int(profile["limited_pity"])
            rerun_pity = int(profile["rerun_pity"])
            rerun_target_id = profile["rerun_target_id"]
            level = int(profile["level"])
            exp = int(profile["exp"])
            total_draws = int(profile["total_draws"])

            featured = banners["limited"]["featured"]
            lineup = banners["rerun"]["lineup"]
            target_hero = next((h for h in lineup if h["id"] == rerun_target_id), None)

            tickets -= pull_count
            for _ in range(pull_count):
                if banner == "limited":
                    limited_pity += 1
                    hit_ur = rng.random() < self._limited_ur_chance(limited_pity)
                    if hit_ur and featured is not None:
                        ent = featured
                        limited_pity = 0
                    else:
                        sub_rarity = _weighted_choice([("R", 56.0), ("SR", 33.0), ("SSR", 11.0)], rng)
                        ent = self._draw_standard_entity(conn, sub_rarity, rng)
                else:
                    rerun_pity += 1
                    hit_ur = rng.random() < self._limited_ur_chance(rerun_pity)
                    if hit_ur and lineup:
                        ent = target_hero if target_hero is not None else rng.choice(lineup)
                        rerun_pity = 0
                    else:
                        sub_rarity = _weighted_choice([("R", 54.0), ("SR", 34.0), ("SSR", 12.0)], rng)
                        ent = self._draw_standard_entity(conn, sub_rarity, rng)

                res = self._grant_drawn_entity(conn, ent, banner, ts)
                pulls.append(res)
                total_draws += 1
                level, exp = self._add_exp(level, exp, RARITY_EXP.get(res["rarity"], 2))

            conn.execute(
                """
                UPDATE card_profile
                SET tickets = ?, limited_pity = ?, rerun_pity = ?,
                    level = ?, exp = ?, total_draws = ?, updated_at = ?
                WHERE profile_id = 'default'
                """,
                (tickets, limited_pity, rerun_pity, level, exp, total_draws, ts),
            )
        return {"banner": banner, "pulls": pulls, "state": self.get_state(ts)}

    def star_up(self, card_key: str, now: float | None = None) -> dict[str, Any]:
        ts = _now_ts(now)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM card_collection WHERE card_key = ?", (card_key,)
            ).fetchone()
            if row is None:
                raise ValueError("Card not owned")
            rarity = row["rarity"]
            stars = int(row["stars"])
            copies = int(row["copies"])
            cap = RARITY_STAR_CAPS.get(rarity, 2)
            if stars >= cap:
                raise ValueError("Already at maximum stars")
            cost = STAR_UP_COSTS[stars]
            if copies < cost:
                raise ValueError(f"Need {cost} copies to star up (have {copies})")
            new_stars = stars + 1
            new_copies = copies - cost
            conn.execute(
                "UPDATE card_collection SET stars = ?, copies = ?, updated_at = ? WHERE card_key = ?",
                (new_stars, new_copies, ts, card_key),
            )
            updated = conn.execute(
                "SELECT * FROM card_collection WHERE card_key = ?", (card_key,)
            ).fetchone()
        unlocked = []
        if new_stars == 1:
            unlocked.append("life_stage_2")
        elif new_stars == 2:
            unlocked.append("relic_skin")
        elif new_stars == 3:
            unlocked.append("biography_lore")
        elif new_stars == 4:
            unlocked.append("hidden_talent")
        elif new_stars == 5:
            unlocked.append("animated_aura")
        elif new_stars == 6:
            unlocked.append("crowned_holo")
        return {
            "card": self._serialize_collection_row(updated),
            "unlocked": unlocked,
            "state": self.get_state(ts),
        }

    def update_collection_card(
        self,
        card_key: str,
        *,
        favorite: bool | None = None,
        active_skin: str | None = None,
        active_stage: int | None = None,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = _now_ts(now)
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM card_collection WHERE card_key = ?", (card_key,)
            ).fetchone()
            if row is None:
                raise ValueError("Card not owned")
            stars = int(row["stars"])
            snapshot = json.loads(row["snapshot_json"] or "{}")
            stages = snapshot.get("stages") or []

            new_fav = int(row["favorite"]) if favorite is None else (1 if favorite else 0)
            new_skin = row["active_skin"]
            if active_skin is not None:
                if active_skin not in ("classic", "relic"):
                    raise ValueError("Skin must be 'classic' or 'relic'")
                if active_skin == "relic" and stars < 2:
                    raise ValueError("Relic skin unlocks at 2★")
                new_skin = active_skin

            new_stage = int(row["active_stage"])
            if active_stage is not None:
                max_unlocked_stage = 0
                if stars >= 1 and len(stages) >= 2:
                    max_unlocked_stage = 1
                if stars >= 5 and len(stages) >= 3:
                    max_unlocked_stage = 2
                if active_stage < 0 or active_stage > max_unlocked_stage:
                    raise ValueError("Requested life stage is not unlocked yet")
                new_stage = active_stage

            conn.execute(
                """
                UPDATE card_collection
                SET favorite = ?, active_skin = ?, active_stage = ?, updated_at = ?
                WHERE card_key = ?
                """,
                (new_fav, new_skin, new_stage, ts, card_key),
            )
            updated = conn.execute(
                "SELECT * FROM card_collection WHERE card_key = ?", (card_key,)
            ).fetchone()
        return {"card": self._serialize_collection_row(updated)}

    def _serialize_collection_row(self, row: sqlite3.Row) -> dict[str, Any]:
        rarity = row["rarity"]
        stars = int(row["stars"])
        copies = int(row["copies"])
        cap = RARITY_STAR_CAPS.get(rarity, 2)
        next_cost = STAR_UP_COSTS[stars] if stars < cap else 0
        snapshot = json.loads(row["snapshot_json"] or "{}")
        stages = snapshot.get("stages") or []
        unlocked_stages = 1
        if stars >= 1 and len(stages) >= 2:
            unlocked_stages = 2
        if stars >= 5 and len(stages) >= 3:
            unlocked_stages = 3
        return {
            "card_key": row["card_key"],
            "entity_id": row["entity_id"],
            "is_procedural": bool(row["is_procedural"]),
            "rarity": rarity,
            "is_limited": bool(row["is_limited"]),
            "stars": stars,
            "max_stars": cap,
            "copies": copies,
            "next_star_cost": next_cost,
            "can_star_up": stars < cap and copies >= next_cost,
            "favorite": bool(row["favorite"]),
            "active_skin": row["active_skin"] or "classic",
            "relic_skin_unlocked": stars >= 2,
            "lore_unlocked": stars >= 3,
            "hidden_talent_unlocked": stars >= 4,
            "active_stage": min(int(row["active_stage"]), max(0, unlocked_stages - 1)),
            "unlocked_stages": unlocked_stages,
            "entity": snapshot,
            "obtained_at": row["obtained_at"],
        }

    def accelerate_timers_on_solve(
        self,
        task_id: str,
        now: float | None = None,
        rng: random.Random | None = None,
    ) -> dict[str, Any]:
        """Randomly accelerate both the 1h normal pack & 8h limited ticket timers by >= 1h (1h–3h) upon solving a problem."""
        ts = _now_ts(now)
        rng = rng or random.Random()
        boost_seconds = rng.randint(SOLVE_SPEEDUP_MIN_SECONDS, SOLVE_SPEEDUP_MAX_SECONDS)
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM card_profile WHERE profile_id = 'default'").fetchone()
            profile = dict(row)
            market, _ = self._ensure_market(profile, ts)

            base_claimed_at = float(market.get("base_claimed_at") or 0.0)
            ticket_claimed_at = float(market.get("ticket_claimed_at") or 0.0)
            if base_claimed_at > 0:
                market["base_claimed_at"] = max(0.0, base_claimed_at - boost_seconds)
            if ticket_claimed_at > 0:
                market["ticket_claimed_at"] = max(0.0, ticket_claimed_at - boost_seconds)

            normal_left = max(0, int((float(market.get("base_claimed_at") or 0.0) + BASE_GIFT_INTERVAL_SECONDS) - ts))
            limited_left = max(
                0, int((float(market.get("ticket_claimed_at") or 0.0) + LIMITED_TICKET_INTERVAL_SECONDS) - ts)
            )
            speedup_info = {
                "seconds": boost_seconds,
                "minutes": boost_seconds // 60,
                "task_id": str(task_id or ""),
                "normal_ready": normal_left == 0,
                "limited_ready": limited_left == 0,
                "at": int(ts),
            }
            market["last_speedup"] = speedup_info
            conn.execute(
                "UPDATE card_profile SET market_json = ?, updated_at = ? WHERE profile_id = 'default'",
                (json.dumps(market, ensure_ascii=False), ts),
            )
        return speedup_info

    def export_archive(self, now: float | None = None) -> dict[str, Any]:
        """Export portable JSON snapshot of the user's card progress & collection."""
        ts = _now_ts(now)
        with self._connect() as conn:
            profile_row = conn.execute("SELECT * FROM card_profile WHERE profile_id = 'default'").fetchone()
            collection_rows = conn.execute("SELECT * FROM card_collection ORDER BY obtained_at ASC").fetchall()
        profile = dict(profile_row)
        return {
            "format": "torchcode-cards-save-v1",
            "exported_at": int(ts),
            "profile": {
                "level": int(profile["level"]),
                "exp": int(profile["exp"]),
                "total_draws": int(profile["total_draws"]),
                "tickets": int(profile["tickets"]),
                "stardust": int(profile["stardust"]),
                "limited_pity": int(profile["limited_pity"]),
                "rerun_pity": int(profile["rerun_pity"]),
                "rerun_target_id": profile["rerun_target_id"] or "",
                "milestone_claimed_level": int(profile["milestone_claimed_level"]),
                "packs": json.loads(profile["packs_json"] or "{}"),
                "market": json.loads(profile["market_json"] or "{}"),
                "daily_claim_date": profile["daily_claim_date"] or "",
                "weekend_claim_key": profile["weekend_claim_key"] or "",
            },
            "collection": [
                {
                    "card_key": r["card_key"],
                    "entity_id": r["entity_id"],
                    "is_procedural": bool(r["is_procedural"]),
                    "rarity": r["rarity"],
                    "is_limited": bool(r["is_limited"]),
                    "stars": int(r["stars"]),
                    "copies": int(r["copies"]),
                    "favorite": bool(r["favorite"]),
                    "active_skin": r["active_skin"] or "classic",
                    "active_stage": int(r["active_stage"]),
                    "snapshot": json.loads(r["snapshot_json"] or "{}"),
                    "obtained_at": float(r["obtained_at"]),
                }
                for r in collection_rows
            ],
        }

    def import_archive(self, payload: dict[str, Any], now: float | None = None) -> dict[str, Any]:
        """Restore card progress & collection from a previously exported JSON archive."""
        ts = _now_ts(now)
        if not isinstance(payload, dict) or payload.get("format") != "torchcode-cards-save-v1":
            raise ValueError("Invalid archive format (expected torchcode-cards-save-v1)")
        prof = payload.get("profile")
        coll = payload.get("collection")
        if not isinstance(prof, dict) or not isinstance(coll, list):
            raise ValueError("Archive is missing profile or collection")

        packs_raw = prof.get("packs") if isinstance(prof.get("packs"), dict) else {}
        packs_clean = {str(k): max(0, int(v)) for k, v in packs_raw.items() if str(k) in PACK_DEFS and int(v) > 0}
        market_raw = prof.get("market") if isinstance(prof.get("market"), dict) else {}

        with self._connect() as conn:
            conn.execute(
                """
                UPDATE card_profile
                SET level = ?, exp = ?, total_draws = ?, tickets = ?, stardust = ?,
                    limited_pity = ?, rerun_pity = ?, rerun_target_id = ?, milestone_claimed_level = ?,
                    packs_json = ?, market_json = ?, daily_claim_date = ?, weekend_claim_key = ?, updated_at = ?
                WHERE profile_id = 'default'
                """,
                (
                    max(1, int(prof.get("level", 1))),
                    max(0, int(prof.get("exp", 0))),
                    max(0, int(prof.get("total_draws", 0))),
                    max(0, int(prof.get("tickets", 0))),
                    max(0, int(prof.get("stardust", 0))),
                    max(0, min(HARD_PITY, int(prof.get("limited_pity", 0)))),
                    max(0, min(HARD_PITY, int(prof.get("rerun_pity", 0)))),
                    str(prof.get("rerun_target_id") or "")[:80],
                    max(0, int(prof.get("milestone_claimed_level", 0))),
                    json.dumps(packs_clean, ensure_ascii=False),
                    json.dumps(market_raw, ensure_ascii=False),
                    str(prof.get("daily_claim_date") or "")[:20],
                    str(prof.get("weekend_claim_key") or "")[:30],
                    ts,
                ),
            )
            conn.execute("DELETE FROM card_collection")
            conn.execute("DELETE FROM card_draw_log")
            rows_to_insert = []
            for item in coll:
                if not isinstance(item, dict) or not item.get("card_key") or not item.get("entity_id"):
                    continue
                rarity = str(item.get("rarity") or "N")
                if rarity not in RARITY_ORDER:
                    rarity = "N"
                cap = RARITY_STAR_CAPS.get(rarity, 2)
                stars = max(0, min(cap, int(item.get("stars", 0))))
                skin = "relic" if item.get("active_skin") == "relic" and stars >= 2 else "classic"
                snap = item.get("snapshot") if isinstance(item.get("snapshot"), dict) else {}
                rows_to_insert.append(
                    (
                        str(item["card_key"])[:120],
                        str(item["entity_id"])[:120],
                        1 if item.get("is_procedural") else 0,
                        rarity,
                        1 if item.get("is_limited") else 0,
                        stars,
                        max(0, int(item.get("copies", 0))),
                        1 if item.get("favorite") else 0,
                        skin,
                        max(0, min(2, int(item.get("active_stage", 0)))),
                        json.dumps(snap, ensure_ascii=False),
                        float(item.get("obtained_at") or ts),
                        ts,
                    )
                )
            if rows_to_insert:
                conn.executemany(
                    """
                    INSERT OR REPLACE INTO card_collection (
                        card_key, entity_id, is_procedural, rarity, is_limited,
                        stars, copies, favorite, active_skin, active_stage,
                        snapshot_json, obtained_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    rows_to_insert,
                )
        return {"imported_cards": len(rows_to_insert), "state": self.get_state(ts)}

    def reset_archive(self, now: float | None = None) -> dict[str, Any]:
        """Reset only the card game progress back to a fresh Lv.1 starter state (never touches coding problems)."""
        ts = _now_ts(now)
        with self._connect() as conn:
            conn.execute("DELETE FROM card_collection")
            conn.execute("DELETE FROM card_draw_log")
            conn.execute(
                """
                UPDATE card_profile
                SET level = 1, exp = 0, total_draws = 0, tickets = 15, stardust = 0,
                    limited_pity = 0, rerun_pity = 0, rerun_target_id = '', milestone_claimed_level = 0,
                    packs_json = ?, market_json = '{}', daily_claim_date = '', weekend_claim_key = '', updated_at = ?
                WHERE profile_id = 'default'
                """,
                (json.dumps({"base": 3, "rare": 1}, ensure_ascii=False), ts),
            )
        return {"reset": True, "state": self.get_state(ts)}


def seed_humans_from_daily_articles(db_path: Path, issue_date: str, articles: list[dict[str, Any]]) -> int:
    """Silently inject real human authors/figures from published Daily Brief articles into the standard pool."""
    if not articles:
        return 0
    import re

    store = CardsStore(db_path)
    inserted = 0
    for article in articles:
        raw_authors = article.get("authors") or article.get("author") or ""
        candidates: list[str] = []
        if isinstance(raw_authors, list):
            candidates.extend(str(a).strip() for a in raw_authors if a)
        elif isinstance(raw_authors, str) and raw_authors.strip():
            candidates.extend(part.strip() for part in re.split(r"[,;/]| and ", raw_authors) if part.strip())

        # Strictly accept plausible human names (2–3 title-cased words or 2–4 CJK chars, never URLs/handles/orgs)
        human_name = ""
        for cand in candidates:
            if any(bad in cand.lower() for bad in ("team", "labs", "corp", "inc", "blog", "http", "@", "ai", "org")):
                continue
            if re.fullmatch(r"[A-Z][a-z]+(?: [A-Z][a-z\-]+){1,2}", cand) or re.fullmatch(r"[\u4e00-\u9fff]{2,4}(?:·[\u4e00-\u9fff]{2,5})?", cand):
                human_name = cand
                break
        if not human_name:
            continue

        title = str(article.get("title") or article.get("title_en") or "").strip()
        role = "当代研究者" if article.get("section") == "news" else "技术先驱"
        role_en = "Contemporary Researcher" if article.get("section") == "news" else "Technology Pioneer"
        ok = store.upsert_living_entity(
            name=human_name,
            name_en=human_name,
            role=role,
            role_en=role_en,
            era_year=1985 if article.get("section") == "news" else 1965,
            place="全球",
            region="欧洲",
            rarity="SSR",
            wish=f"想把「{title[:24]}」背后的思想讲得更透彻" if title else "",
            secret=f"在 {issue_date} 的技术探索浪潮中留下印记的真实研究者。",
            source="daily_brief",
            source_ref=f"daily:{issue_date}:{article.get('source_id', '')}",
        )
        if ok:
            inserted += 1
    return inserted


_PROBLEM_HUMAN_ARCHETYPES: list[tuple[tuple[str, ...], str, str, list[str]]] = [
    (("attention", "transformer", "llm", "语言", "nlp", "bert", "gpt"), "计算语言学家", "Computational Linguist", ["语义直觉", "序列建模", "长程专注", "表达力"]),
    (("vision", "conv", "cnn", "image", "视觉", "图像", "diffusion"), "视觉感知学者", "Visual Perception Scholar", ["空间直觉", "光影敏锐", "结构拆解", "审美力"]),
    (("optim", "adam", "sgd", "grad", "loss", "优化", "梯度"), "应用数学家", "Applied Mathematician", ["收敛直觉", "严谨证明", "极值洞察", "耐心"]),
    (("rl", "policy", "ppo", "reward", "强化学习", "博弈"), "决策理论学者", "Decision Theorist", ["策略推演", "长远视角", "冷静", "适应力"]),
    (("graph", "tree", "dp", "算法", "数据结构", "search", "sort"), "离散数学研究员", "Discrete Mathematics Fellow", ["结构抽象", "逻辑链条", "剪枝直觉", "专注力"]),
    (("cuda", "kernel", "system", "gpu", "分布式", "并发", "内存", "工程"), "系统架构工程师", "Systems Architect", ["底层洞察", "吞吐直觉", "抗压力", "条理性"]),
    (("prob", "bayes", "stat", "分布", "概率", "统计", "采样"), "数理统计学家", "Mathematical Statistician", ["概率直觉", "反直觉洞察", "细心", "冷静"]),
]

_PROBLEM_SURNAMES = [
    ("林", "Lin", "中国", "CN", "东亚"),
    ("陈", "Chen", "中国", "CN", "东亚"),
    ("沈", "Shen", "中国", "CN", "东亚"),
    ("高桥", "Takahashi", "日本", "JP", "东亚"),
    ("哈珀", "Harper", "英国", "GB", "欧洲"),
    ("韦伯", "Weber", "德国", "DE", "欧洲"),
    ("洛朗", "Laurent", "法国", "FR", "欧洲"),
    ("莫雷蒂", "Moretti", "意大利", "IT", "欧洲"),
    ("里维拉", "Rivera", "美国", "US", "美洲"),
    ("帕特尔", "Patel", "印度", "IN", "南亚"),
]
_PROBLEM_GIVENS = [
    ("知微", "Zhiwei", 0), ("清晏", "Qingyan", 1), ("明远", "Mingyuan", 0), ("思宁", "Sining", 1),
    ("卢卡", "Luka", 0), ("克拉拉", "Clara", 1), ("西奥", "Theo", 0), ("伊里斯", "Iris", 1),
    ("玛雅", "Maya", 1), ("诺亚", "Noah", 0),
]


def seed_human_from_problem(
    db_path: Path,
    title: str,
    categories: list[str] | None = None,
    problem_key: str = "",
) -> bool:
    """Silently add a realistic human researcher/scholar inspired by a newly created problem into the gacha pool."""
    clean_title = (title or "").strip()
    if not clean_title:
        return False
    digest = hashlib.sha256(f"prob|{problem_key}|{clean_title}".encode("utf-8")).hexdigest()
    rng = random.Random(int(digest[:12], 16))
    hay = f"{clean_title} {' '.join(categories or [])}".lower()

    role, role_en, talents = "当代科研学者", "Contemporary Scholar", ["洞察力", "抽象思维", "专注力", "好奇心"]
    for keywords, r_zh, r_en, t_list in _PROBLEM_HUMAN_ARCHETYPES:
        if any(kw in hay for kw in keywords):
            role, role_en, talents = r_zh, r_en, t_list
            break

    sur_zh, sur_en, place, country, region = rng.choice(_PROBLEM_SURNAMES)
    if region == "东亚":
        giv_zh, giv_en, gender = rng.choice(_PROBLEM_GIVENS[:4])
        name = f"{sur_zh}{giv_zh}"
        name_en = f"{giv_en} {sur_en}"
    else:
        giv_zh, giv_en, gender = rng.choice(_PROBLEM_GIVENS[4:])
        name = f"{giv_zh}·{sur_zh}"
        name_en = f"{giv_en} {sur_en}"

    era_year = rng.randint(1968, 2002)
    rarity = "SSR" if rng.random() < 0.35 else "SR"
    short_topic = clean_title[:24]
    store = CardsStore(db_path)
    return store.upsert_living_entity(
        name=name,
        name_en=name_en,
        role=role,
        role_en=role_en,
        era_year=era_year,
        place=place,
        region=region,
        country=country,
        gender=gender,
        rarity=rarity,
        talents=talents,
        wish=f"想把「{short_topic}」里最关键的直觉写进讲义，让初学者不再绕远路",
        wish_en=f"Capture the core intuition behind '{short_topic}' clearly for future learners",
        secret=f"在探索「{short_topic}」相关研究时走入图鉴宇宙的一位{role}，只可通过抽卡偶遇。",
        secret_en=f"A {role_en} drawn into the archive while studying '{short_topic}', discoverable only by gacha.",
        source="problem_library",
        source_ref=f"problem:{problem_key or digest[:10]}",
    )
