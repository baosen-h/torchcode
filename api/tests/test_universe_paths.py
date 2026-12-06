import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from api.library import LibraryStore
from api.main import create_app
from api.problem_agent import credential_cipher
from api.universe_paths import (
    UniverseLayout,
    UniversePathEdge,
    UniversePathNode,
    UniverseTrack,
    compute_topological_category_order,
)


class UniversePathsTests(unittest.TestCase):
    def sample_layout(self, cat_ids):
        c1, c2, c3 = cat_ids
        return {
            "version": 1,
            "source_mode": "categories",
            "tracks": [
                {"id": "dl", "zh": "深度学习", "en": "Deep Learning", "accent": "#63c7a7"},
                {"id": "sys", "zh": "系统工程", "en": "Systems", "accent": "#b998f5"},
            ],
            "nodes": [
                {"id": c2, "zh": "张量基础", "en": "Tensors", "track_id": "dl", "kind": "category", "category_id": c2},
                {"id": c1, "zh": "注意力机制", "en": "Attention", "track_id": "dl", "kind": "category", "category_id": c1},
                {"id": c3, "zh": "服务部署", "en": "Deployment", "track_id": "sys", "kind": "category", "category_id": c3},
                {"id": "frontier-kv", "zh": "KV 缓存优化", "en": "KV Cache Optimization", "track_id": "dl", "kind": "frontier"},
            ],
            "edges": [
                {
                    "source": c2,
                    "target": c1,
                    "kind": "progression",
                    "reason_zh": "张量运算与广播是实现注意力的前置基础",
                    "reason_en": "Tensor ops and broadcasting are prerequisites for attention",
                },
                {
                    "source": c1,
                    "target": "frontier-kv",
                    "kind": "progression",
                    "reason_zh": "理解注意力计算后自然过渡到推理缓存优化",
                    "reason_en": "Attention mechanics lead directly into KV cache optimization",
                },
                {
                    "source": c1,
                    "target": c3,
                    "kind": "bridge",
                    "reason_zh": "跨轨道桥接：模型结构决定推理服务的内存与延迟边界",
                    "reason_en": "Cross-track bridge: model architecture bounds serving latency",
                },
            ],
        }

    def test_progression_cycle_is_rejected(self):
        with self.assertRaises(ValueError):
            UniverseLayout(
                tracks=[UniverseTrack(id="core", zh="核心", en="Core")],
                nodes=[
                    UniversePathNode(id="a", zh="A", en="A", track_id="core"),
                    UniversePathNode(id="b", zh="B", en="B", track_id="core"),
                ],
                edges=[
                    UniversePathEdge(source="a", target="b", kind="progression", reason_zh="先修关系说明", reason_en="Prerequisite reason"),
                    UniversePathEdge(source="b", target="a", kind="progression", reason_zh="反向形成环路", reason_en="Cycle back edge"),
                ],
            )

    def test_topological_category_order_follows_prerequisites_and_keeps_extras(self):
        layout = UniverseLayout.model_validate(self.sample_layout(["cat_attn", "cat_tensor", "cat_deploy"]))
        ordered = compute_topological_category_order(layout, ["cat_attn", "cat_tensor", "cat_deploy", "cat_extra"])
        self.assertEqual(ordered, ["cat_tensor", "cat_attn", "cat_deploy", "cat_extra"])

    def test_organize_preview_apply_syncs_categories_and_generates_paths(self):
        with TemporaryDirectory() as directory:
            db_path = Path(directory) / "universe.db"
            db_path.with_suffix(".model-credentials.key").write_bytes(Fernet.generate_key())
            store = LibraryStore(db_path)

            with TestClient(create_app(db_path)) as client:
                with store.connection() as database:
                    database.execute(
                        "INSERT INTO model_connections(provider,base_url,encrypted_key,models_json,wire_api) VALUES (?,?,?,?,?)",
                        ("deepseek", "https://api.deepseek.com/v1", credential_cipher(store).encrypt(b"fixture"), '["fixture"]', "chat_completions"),
                    )

                c1 = client.post("/api/categories", json={"name": "Custom Attention"}).json()["id"]
                c2 = client.post("/api/categories", json={"name": "Custom Tensors"}).json()["id"]
                c3 = client.post("/api/categories", json={"name": "Custom Deployment"}).json()["id"]
                all_cats = [item["id"] for item in client.get("/api/library").json()["categories"]]

                initial = client.get("/api/universe/paths").json()
                self.assertIsNone(initial["layout"])
                self.assertEqual(initial["saved_paths"], [])

                mocked_layout = self.sample_layout([c1, c2, c3])
                with patch("api.problem_agent.complete", return_value=json.dumps(mocked_layout)):
                    preview = client.post(
                        "/api/problem-agent/universe/organize-preview",
                        json={"provider": "deepseek", "model": "fixture", "locale": "zh-CN", "instruction": "按先修顺序整理"},
                    )
                self.assertEqual(preview.status_code, 200, preview.text)
                preview_data = preview.json()
                self.assertLess(
                    preview_data["suggested_category_order"].index(c2),
                    preview_data["suggested_category_order"].index(c1),
                )

                # Stale revision must be rejected with 409.
                stale = client.post(
                    "/api/problem-agent/universe/organize-apply",
                    json={"revision": "0" * 64, "layout": preview_data["layout"], "sync_category_order": True},
                )
                self.assertEqual(stale.status_code, 409)

                # Valid apply saves layout and syncs category order in SQLite.
                applied = client.post(
                    "/api/problem-agent/universe/organize-apply",
                    json={"revision": preview_data["revision"], "layout": preview_data["layout"], "sync_category_order": True},
                )
                self.assertEqual(applied.status_code, 200, applied.text)
                synced_order = applied.json()["synced_category_order"]
                self.assertEqual(set(synced_order), set(all_cats))
                self.assertLess(synced_order.index(c2), synced_order.index(c1))

                refreshed_cats = [item["id"] for item in client.get("/api/library").json()["categories"]]
                self.assertEqual(refreshed_cats, synced_order)

                # Generate a named learning path aligned to the active organized Category nodes.
                generated_draft = {
                    "title_zh": "从张量到注意力实战",
                    "title_en": "From Tensors to Attention",
                    "summary": "先夯实张量广播与形状推理，再亲手实现注意力机制并延伸到 KV Cache 优化。",
                    "steps": [
                        {
                            "node_id": c2,
                            "title_zh": "张量基础",
                            "title_en": "Tensors",
                            "mode": "deepen",
                            "reason": "建立形状广播与矩阵乘法直觉，为后续注意力打底。",
                            "why_now": "最适合作为热身起点，立刻建立手感。",
                            "anchor_node_ids": [],
                            "prerequisites": ["Python 基础"],
                            "probe": "手算 (2,1,4) 与 (1,3,4) 广播后的输出形状。",
                            "pass_condition": "不看提示独立推导并验证结果。",
                        },
                        {
                            "node_id": c1,
                            "title_zh": "注意力机制",
                            "title_en": "Attention",
                            "mode": "explore",
                            "reason": "把张量运算组装成缩放点积与掩码注意力。",
                            "why_now": "承接第一步张量手感，直达核心模型结构。",
                            "anchor_node_ids": [c2],
                            "prerequisites": ["矩阵乘法", "Softmax"],
                            "probe": "写出因果掩码并说明为什么要除以 sqrt(d_k)。",
                            "pass_condition": "独立通过注意力形状与掩码测试。",
                        },
                    ],
                }
                with patch("api.problem_agent.complete", return_value=json.dumps(generated_draft)):
                    gen_response = client.post(
                        "/api/problem-agent/universe/generate-path",
                        json={"provider": "deepseek", "model": "fixture", "locale": "zh-CN", "vibe": "ship-ai", "max_steps": 4},
                    )
                self.assertEqual(gen_response.status_code, 200, gen_response.text)
                path_id = gen_response.json()["path"]["id"]
                self.assertEqual(len(gen_response.json()["saved_paths"]), 1)

                # Direct PUT /api/universe/paths works cleanly.
                direct_put = client.put(
                    "/api/universe/paths",
                    json={"layout": mocked_layout, "sync_category_order": False},
                )
                self.assertEqual(direct_put.status_code, 200, direct_put.text)

                # Delete saved path and reset layout back to built-in catalog.
                deleted = client.delete(f"/api/universe/paths/saved/{path_id}")
                self.assertEqual(deleted.status_code, 200)
                self.assertEqual(deleted.json()["saved_paths"], [])

                reset = client.delete("/api/universe/paths")
                self.assertEqual(reset.status_code, 200)
                self.assertIsNone(client.get("/api/universe/paths").json()["layout"])


if __name__ == "__main__":
    unittest.main()
