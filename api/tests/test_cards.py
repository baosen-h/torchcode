"""Tests for the living human gacha, 30-min market, limited/rerun pity, and relic skin star-up."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import random
import tempfile
import unittest

from fastapi.testclient import TestClient

from api.cards import CardsStore, HARD_PITY, SHELF_INTERVAL_SECONDS
from api.main import create_app

UTC8 = timezone(timedelta(hours=8))


class CardsEngineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "cards_test.db"
        self.store = CardsStore(self.db_path)

    def tearDown(self):
        self.tmp.cleanup()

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

        # Advance 30 minutes -> shelf slot refreshes automatically!
        t1 = t0 + SHELF_INTERVAL_SECONDS
        s1 = self.store.get_state(now=t1)
        self.assertNotEqual(s1["market"]["slot"], s0["market"]["slot"])
        self.assertGreaterEqual(s1["market"]["unclaimed_count"], 7)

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

        # Jump 14 days to next biweekly banner -> pity persists at 90, 10 more pulls MUST hit new featured!
        t_next = t_sat + 14 * 86400
        featured_2 = self.store.get_state(now=t_next)["banners"]["limited"]["featured"]["id"]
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
                self.assertEqual(len(op.json()["pulls"]), 3)


if __name__ == "__main__":
    unittest.main()
