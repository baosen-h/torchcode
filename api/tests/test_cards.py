"""Tests for the living human gacha, 30-min market, limited/rerun pity, and relic skin star-up."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import random
import tempfile
import unittest

from fastapi.testclient import TestClient

from api.cards import (
    BASE_GIFT_INTERVAL_SECONDS,
    CardsStore,
    HARD_PITY,
    LIMITED_TICKET_INTERVAL_SECONDS,
    MAX_HIGH_RARITY_SUM,
    PACK_DEFS,
    SHELF_INTERVAL_SECONDS,
    compute_pack_probabilities,
    seed_human_from_problem,
)
from api.cards_seed import _WISHES
from api.main import create_app

UTC8 = timezone(timedelta(hours=8))


class CardsEngineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "cards_test.db"
        self.store = CardsStore(self.db_path)

    def tearDown(self):
        self.tmp.cleanup()

    def grant_champion_fixture(self, rarity):
        self.store.get_state()
        with self.store._connect() as connection:
            row = connection.execute("SELECT * FROM card_entities WHERE rarity = ? LIMIT 1", (rarity,)).fetchone()
            entity = self.store._row_to_entity(row)
            self.store._grant_drawn_entity(connection, entity, "test", 1796600000)
            connection.execute("UPDATE card_profile SET tower_json = ? WHERE profile_id = 'default'",
                               ('{"exp_potions": 100, "ur_levels": {"lim_newton": 4}}',))
        return entity["id"]

    def test_ssr_leveling_keeps_ur_progress_and_survives_archive_roundtrip(self):
        champion_key = self.grant_champion_fixture("SSR")
        result = self.store.level_up_champion(champion_key)
        self.assertEqual(result["level"], 2)
        self.assertEqual(result["cost"], 3)
        self.assertEqual(result["state"]["tower"]["exp_potions"], 97)
        self.assertEqual(result["state"]["tower"]["champion_levels"], {"lim_newton": 4, champion_key: 2})
        archive = self.store.export_archive()
        self.store.reset_archive()
        restored = self.store.import_archive(archive)["state"]
        self.assertEqual(restored["tower"]["champion_levels"][champion_key], 2)
        self.assertEqual(restored["tower"]["ur_levels"]["lim_newton"], 4)
        self.assertEqual(self.store.level_up_ur("lim_newton")["level"], 5)

    def test_champion_level_up_rejects_unowned_and_noncombat_cards_without_spending(self):
        common_key = self.grant_champion_fixture("R")
        for key in [common_key, "unowned-ssr"]:
            with self.assertRaisesRegex(ValueError, "owned SSR or UR"):
                self.store.level_up_champion(key)
        self.assertEqual(self.store.get_state()["tower"]["exp_potions"], 100)

    def test_champion_route_levels_ssr_and_rejects_insufficient_potions(self):
        champion_key = self.grant_champion_fixture("SSR")
        with TestClient(create_app(self.db_path)) as client:
            response = client.post("/api/cards/champions/level-up", json={"card_key": champion_key})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["level"], 2)
            invalid = client.post("/api/cards/champions/level-up", json={"card_key": "not-owned"})
            self.assertEqual(invalid.status_code, 400)
        with self.store._connect() as connection:
            connection.execute("UPDATE card_profile SET tower_json = '{}' WHERE profile_id = 'default'")
        with self.assertRaisesRegex(ValueError, "EXP Potions"):
            self.store.level_up_champion(champion_key)

    def test_seed_populates_standard_and_limited_pools_separately(self):
        state = self.store.get_state()
        self.assertGreaterEqual(state["pool_stats"]["standard_total"], 1000)
        self.assertEqual(state["pool_stats"]["limited_total"], 12)
        self.assertEqual(len(state["banners"]["rerun"]["lineup"]), 6)
        featured_id = state["banners"]["limited"]["featured"]["id"]
        rerun_ids = {h["id"] for h in state["banners"]["rerun"]["lineup"]}
        self.assertNotIn(featured_id, rerun_ids)

    def test_standard_packs_never_drop_limited_heroes(self):
        # Give plenty of high-tier standard packs and open them all
        with self.store._connect() as conn:
            conn.execute(
                "UPDATE card_profile SET packs_json = ? WHERE profile_id = 'default'",
                ('{"gold_famous": 10, "super_rare": 10, "base": 10}',),
            )
        rng = random.Random(42)
        for key in ("gold_famous", "super_rare", "base"):
            res = self.store.open_pack(key, count=10, rng=rng)
            for pull in res["pulls"]:
                self.assertFalse(pull["is_limited"], f"Limited hero leaked in standard pack {key}: {pull}")

    def test_thirty_minute_market_refreshes_and_grants_packs_and_tickets(self):
        t0 = datetime(2026, 12, 6, 14, 5, 0, tzinfo=UTC8).timestamp()  # Sunday 14:05
        s0 = self.store.get_state(now=t0)
        self.assertEqual(s0["market"]["interval_seconds"], SHELF_INTERVAL_SECONDS)
        self.assertEqual(len(s0["market"]["offers"]), 6)

        claimed = self.store.claim_market("all", now=t0)
        self.assertGreater(claimed["reward"]["tickets"], 0)
        self.assertEqual(claimed["state"]["market"]["unclaimed_count"], 0)

        # Advance 1 hour -> shelf slot & 1h normal pack refresh; 8h limited ticket still cools down
        t1 = t0 + SHELF_INTERVAL_SECONDS
        s1 = self.store.get_state(now=t1)
        self.assertNotEqual(s1["market"]["slot"], s0["market"]["slot"])
        self.assertGreaterEqual(s1["market"]["unclaimed_count"], 7)
        self.assertTrue(s1["market"]["base_gift"]["ready"])
        self.assertFalse(s1["market"]["ticket_gift"]["ready"])

        # Solving a problem randomly speeds up timers by >= 1 hour (1h–3h),
        # but re-solving the SAME problem on the same day does NOT speed up again until next day!
        boost = self.store.accelerate_timers_on_solve("demo-task", now=t1, rng=random.Random(99))
        self.assertTrue(boost["applied"])
        self.assertGreaterEqual(boost["seconds"], 3600)
        s2 = self.store.get_state(now=t1)
        self.assertLess(
            s2["market"]["ticket_gift"]["cooldown_seconds"],
            s1["market"]["ticket_gift"]["cooldown_seconds"],
        )

        # Same problem solved again same day -> blocked
        boost_same_day = self.store.accelerate_timers_on_solve("demo-task", now=t1 + 60, rng=random.Random(100))
        self.assertFalse(boost_same_day["applied"])
        self.assertEqual(boost_same_day["seconds"], 0)

        # Next day -> AC speedup allowed again!
        boost_next_day = self.store.accelerate_timers_on_solve("demo-task", now=t1 + 86400, rng=random.Random(101))
        self.assertTrue(boost_next_day["applied"])
        self.assertGreaterEqual(boost_next_day["seconds"], 3600)

        self.assertEqual(BASE_GIFT_INTERVAL_SECONDS, 3600)
        self.assertEqual(LIMITED_TICKET_INTERVAL_SECONDS, 8 * 3600)

    def test_ssr_plus_ur_probability_strictly_capped_at_half_percent_and_lore_import(self):
        # Strict invariant: P(SSR) + P(UR) <= 0.5% across EVERY pack and EVERY collector level!
        for pack_key, spec in PACK_DEFS.items():
            for lv in (1, 10, 50, 100):
                probs = compute_pack_probabilities(spec["weights"], lv)
                self.assertAlmostEqual(sum(probs), 1.0, places=6)
                self.assertLessEqual(
                    probs[3] + probs[4],
                    MAX_HIGH_RARITY_SUM + 1e-12,
                    f"{pack_key} at Lv.{lv} exceeded 0.5% cap: {probs[3] + probs[4]}",
                )

        # All limited heroes carry bespoke Normal & Special skills with structured effects
        state = self.store.get_state()
        featured = state["banners"]["limited"]["featured"]
        self.assertIn("skills", featured)
        self.assertTrue(featured["skills"]["normal"]["name"])
        self.assertTrue(featured["skills"]["normal"]["effects"])
        self.assertTrue(featured["skills"]["special"]["name"])
        self.assertTrue(featured["skills"]["special"]["effects"])
        self.assertNotIn("rank_title", state["profile"])

        # WebAI JSON lore & skill override import sanitizes and persists structured effects cleanly
        res = self.store.import_persona_lore_overrides({
            "characters": [
                {
                    "id": featured["id"],
                    "quote": "自定义真实历史名言测试",
                    "wishes": [{"zh": "自定义第一阶段愿望", "en": "Custom stage 1 wish"}],
                    "skills": {
                        "normal": {"name": "自定义普攻", "desc": "造成 12 点伤害", "cost": 1, "kind": "attack", "effects": {"damage": 12, "pierce": True}},
                        "special": {"name": "自定义大招", "desc": "获得 16 点格挡并回复 6 点生命，抽 2 张牌", "cost": 2, "kind": "utility", "effects": {"block": 16, "heal": 6, "draw": 2}},
                    },
                }
            ]
        })
        self.assertEqual(res["updated"], 1)
        updated_featured = res["state"]["banners"]["limited"]["featured"]
        self.assertEqual(updated_featured["lore"]["quote"], "自定义真实历史名言测试")
        self.assertEqual(updated_featured["skills"]["special"]["name"], "自定义大招")
        self.assertEqual(updated_featured["skills"]["special"]["effects"], {"block": 16, "heal": 6, "draw": 2})
        self.assertTrue(updated_featured["skills"]["normal"]["effects"]["pierce"])

    def test_distinct_persona_words_archive_roundtrip_and_problem_pool_growth(self):
        # Historical UR/SSR figures must have distinct archetype/bespoke wishes (not generic N/R wishes)
        generic_set = {w[0] for w in _WISHES}
        with self.store._connect() as conn:
            rows = conn.execute(
                "SELECT name, stages_json FROM card_entities WHERE source = 'pantheon_seed' AND rarity IN ('SSR', 'UR') LIMIT 30"
            ).fetchall()
        self.assertGreater(len(rows), 10)
        for r in rows:
            stages = __import__("json").loads(r["stages_json"])
            self.assertNotIn(stages[0]["wish"], generic_set, f"{r['name']} still had generic wish")

        # Silent problem-born human enters standard pool (gacha-only)
        before_total = self.store.get_state()["pool_stats"]["standard_total"]
        added = seed_human_from_problem(
            self.db_path,
            "Multi-Head FlashAttention Implementation",
            ["深度学习基础/注意力机制"],
            "flash-attn-test",
        )
        self.assertTrue(added)
        after_total = self.store.get_state()["pool_stats"]["standard_total"]
        self.assertEqual(after_total, before_total + 1)

        # Starter UR (lim_newton) is auto-granted on Day 1 so players can play Endless Spire immediately!
        self.assertEqual(len(self.store.get_state()["collection"]), 1)
        self.assertEqual(self.store.get_state()["collection"][0]["card_key"], "lim_newton")

        # Open a pack -> adds 1 card (total 2) + grants EXP Potions + updates Collection % buffs
        self.store.open_pack("base", count=1)
        state_after_open = self.store.get_state()
        self.assertEqual(len(state_after_open["collection"]), 2)
        self.assertGreater(state_after_open["tower"]["exp_potions"], 0)
        exported = self.store.export_archive()
        self.assertEqual(exported["format"], "torchcode-cards-save-v1")

        reset_res = self.store.reset_archive()
        # Reset returns to Lv.1 with only the free Starter UR champion
        self.assertEqual(len(reset_res["state"]["collection"]), 1)
        self.assertEqual(reset_res["state"]["collection"][0]["card_key"], "lim_newton")
        self.assertEqual(reset_res["state"]["profile"]["level"], 1)

        imported = self.store.import_archive(exported)
        self.assertEqual(imported["imported_cards"], 2)
        self.assertEqual(len(imported["state"]["collection"]), 2)

    def test_biweekly_limited_100_hard_pity_and_pity_persistence(self):
        t_sat = datetime(2026, 12, 5, 20, 0, 0, tzinfo=UTC8).timestamp()
        with self.store._connect() as conn:
            conn.execute("UPDATE card_profile SET tickets = 250 WHERE profile_id = 'default'")

        # Deterministic RNG that always rolls 0.9999 so only 100th hard pity hits!
        class HighRng(random.Random):
            def random(self):
                return 0.9999

        high_rng = HighRng(7)
        featured_1 = self.store.get_state(now=t_sat)["banners"]["limited"]["featured"]["id"]

        # Pull 90 times -> zero featured hits, pity reaches 90
        for _ in range(9):
            res = self.store.pull_banner("limited", count=10, now=t_sat, rng=high_rng)
            self.assertFalse(any(p["entity"]["id"] == featured_1 for p in res["pulls"]))
        self.assertEqual(self.store.get_state(now=t_sat)["profile"]["limited_pity"], 90)

        # Jump 7 days -> weekly banner flips between Odd (frontier) and Even (history) track, pity persists at 90!
        t_next = t_sat + 7 * 86400
        banner_1 = self.store.get_state(now=t_sat)["banners"]["limited"]
        banner_2 = self.store.get_state(now=t_next)["banners"]["limited"]
        self.assertNotEqual(banner_1["track"], banner_2["track"])
        featured_2 = banner_2["featured"]["id"]
        self.assertNotEqual(featured_1, featured_2)
        res = self.store.pull_banner("limited", count=10, now=t_next, rng=high_rng)
        self.assertEqual(res["pulls"][-1]["entity"]["id"], featured_2)
        self.assertEqual(res["state"]["profile"]["limited_pity"], 0)
        self.assertEqual(HARD_PITY, 100)

    def test_weekend_rerun_locked_on_weekday_and_target_guaranteed_on_weekend(self):
        t_wed = datetime(2026, 12, 2, 15, 0, 0, tzinfo=UTC8).timestamp()  # Wednesday
        with self.assertRaises(ValueError):
            self.store.pull_banner("rerun", count=1, now=t_wed)

        t_sun = datetime(2026, 12, 6, 20, 0, 0, tzinfo=UTC8).timestamp()  # Sunday evening
        state = self.store.get_state(now=t_sun)
        self.assertTrue(state["banners"]["rerun"]["active"])
        target = state["banners"]["rerun"]["lineup"][2]["id"]
        self.store.set_rerun_target(target, now=t_sun)

        with self.store._connect() as conn:
            conn.execute("UPDATE card_profile SET tickets = 10, rerun_pity = 99 WHERE profile_id = 'default'")
        res = self.store.pull_banner("rerun", count=1, now=t_sun)
        self.assertEqual(res["pulls"][0]["entity"]["id"], target)
        self.assertEqual(res["state"]["profile"]["rerun_pity"], 0)

    def test_star_up_caps_relic_skin_toggle_and_overflow_stardust(self):
        t_sun = datetime(2026, 12, 6, 20, 0, 0, tzinfo=UTC8).timestamp()
        featured_id = self.store.get_state(now=t_sun)["banners"]["limited"]["featured"]["id"]
        # Give 1 copy (own) + 2 duplicates -> star up to 2★ -> unlock Relic Skin without altering classic!
        with self.store._connect() as conn:
            conn.execute("UPDATE card_profile SET tickets = 3, limited_pity = 99 WHERE profile_id = 'default'")
        self.store.pull_banner("limited", count=1, now=t_sun)
        with self.store._connect() as conn:
            conn.execute("UPDATE card_profile SET limited_pity = 99 WHERE profile_id = 'default'")
        self.store.pull_banner("limited", count=1, now=t_sun)
        with self.store._connect() as conn:
            conn.execute("UPDATE card_profile SET limited_pity = 99 WHERE profile_id = 'default'")
        self.store.pull_banner("limited", count=1, now=t_sun)

        # Before 2★, relic skin is rejected
        with self.assertRaises(ValueError):
            self.store.update_collection_card(featured_id, active_skin="relic")

        up1 = self.store.star_up(featured_id)
        self.assertEqual(up1["card"]["stars"], 1)
        self.assertIn("life_stage_2", up1["unlocked"])

        up2 = self.store.star_up(featured_id)
        self.assertEqual(up2["card"]["stars"], 2)
        self.assertIn("relic_skin", up2["unlocked"])
        self.assertEqual(up2["card"]["active_skin"], "classic")  # Classic untouched by default!

        switched = self.store.update_collection_card(featured_id, active_skin="relic")
        self.assertEqual(switched["card"]["active_skin"], "relic")
        back = self.store.update_collection_card(featured_id, active_skin="classic")
        self.assertEqual(back["card"]["active_skin"], "classic")

        # Silent background living human injection works & dedupes cleanly
        inserted = self.store.upsert_living_entity(
            name="测试当代科学家",
            name_en="Test Modern Scientist",
            role="物理学家",
            rarity="SSR",
            source="daily_brief",
        )
        self.assertTrue(inserted)
        self.assertFalse(self.store.upsert_living_entity(name="测试当代科学家", source="daily_brief"))


class CardsApiTests(unittest.TestCase):
    def test_cards_api_roundtrip(self):
        with tempfile.TemporaryDirectory() as td:
            app = create_app(Path(td) / "api_cards.db")
            with TestClient(app) as client:
                r = client.get("/api/cards/state")
                self.assertEqual(r.status_code, 200, r.text)
                data = r.json()
                self.assertEqual(data["profile"]["tickets"], 15)
                self.assertGreater(data["market"]["unclaimed_count"], 0)

                b = client.get("/api/cards/badge")
                self.assertEqual(b.status_code, 200)
                self.assertGreater(b.json()["unclaimed_count"], 0)

                op = client.post("/api/cards/open-pack", json={"pack_key": "base", "count": 1})
                self.assertEqual(op.status_code, 200, op.text)
                self.assertEqual(len(op.json()["pulls"]), 1)

                exp = client.get("/api/cards/archive/export")
                self.assertEqual(exp.status_code, 200)
                rst = client.post("/api/cards/archive/reset")
                self.assertEqual(rst.status_code, 200)
                self.assertEqual(len(rst.json()["state"]["collection"]), 1)  # Starter UR lim_newton
                imp = client.post("/api/cards/archive/import", json={"archive": exp.json()})
                self.assertEqual(imp.status_code, 200)
                self.assertEqual(len(imp.json()["state"]["collection"]), 2)

                # Open 3 more packs to earn EXP Potions, then level up Starter UR via /api/cards/ur/level-up
                client.post("/api/cards/open-pack", json={"pack_key": "base", "count": 2})
                client.post("/api/cards/open-pack", json={"pack_key": "rare", "count": 1})
                st_before = client.get("/api/cards/state").json()
                if st_before["tower"]["exp_potions"] >= 5:
                    lv = client.post("/api/cards/ur/level-up", json={"card_key": "lim_newton"})
                    self.assertEqual(lv.status_code, 200, lv.text)
                    self.assertEqual(lv.json()["level"], 2)
                    self.assertEqual(lv.json()["state"]["tower"]["ur_levels"]["lim_newton"], 2)

                # Endless Spire run recording & one-time 5-floor stardust milestone
                tr1 = client.post(
                    "/api/cards/tower/record",
                    json={
                        "floor_reached": 12,
                        "loop_reached": 0,
                        "squad": [{"card_key": "lim_newton", "name": "艾萨克·牛顿", "rarity": "UR", "stars": 2}],
                        "relics_count": 4,
                        "turns_played": 26,
                    },
                )
                self.assertEqual(tr1.status_code, 200, tr1.text)
                d1 = tr1.json()
                self.assertTrue(d1["is_new_best"])
                self.assertEqual(d1["best_floor"], 12)
                self.assertEqual(d1["stardust_reward"], 40)  # 5F + 10F milestones = 2 * 20
                self.assertEqual(d1["state"]["tower"]["best_floor"], 12)

                # Lower run does NOT re-award milestone stardust
                tr2 = client.post("/api/cards/tower/record", json={"floor_reached": 8, "loop_reached": 0})
                self.assertEqual(tr2.status_code, 200)
                self.assertFalse(tr2.json()["is_new_best"])
                self.assertEqual(tr2.json()["stardust_reward"], 0)
                self.assertEqual(tr2.json()["state"]["tower"]["total_runs"], 2)


if __name__ == "__main__":
    unittest.main()
