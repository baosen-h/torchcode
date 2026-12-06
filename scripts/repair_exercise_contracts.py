"""Repair two reviewed daily statement contracts; retain code, tests and progress."""

import argparse
import json
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from api.library import imported_task_id


LOOP_KEY = "daily-2026-11-25-news-2f3ef0ead000ffc6"
DOCKER_KEY = "daily-2026-11-25-classic-docker"


def repair_fields(key, values):
    updated = dict(values)
    if key == LOOP_KEY:
        updated["description"] = values["description"].replace("输入为整数 L、R、T、C（均 ≥1）", "输入为整数 L、R、T、C，其中 L、R、C ≥1，T ≥0")
        updated["description_en"] = values["description_en"].replace("Inputs are integers L, R, T, C (all ≥1).", "Inputs are integers L, R, T, C, with L, R, C ≥1 and T ≥0.")
    if key == DOCKER_KEY:
        updated["description"] = values["description"].replace(
            "模拟 Docker 镜像构建的层重用机制。给定构建步骤列表和基础镜像，每个步骤产生一个层标识（字符串）。如果某一步与之前构建的某一步完全相同，且其之前的所有层也都相同，则该层可重用（is_cached=True）。",
            "实现一个受镜像构建启发的命令去重模型，不模拟真实 Docker 的层缓存。输入为命令列表 steps 和基础镜像名 base_image。在这一次调用中，命令字符串首次出现时 is_cached=False，此后相同命令再次出现时为 True；不同调用之间不共享记录，base_image 在同一次调用内保持不变。真实 Docker 的缓存还取决于父层、构建上下文等条件，本题仅练习集合判重。")
        updated["description_en"] = values["description_en"].replace(
            "Simulate Docker image layer reuse during builds. Given a list of build steps and a base image, each step produces a layer identifier (string). If a step is identical to an earlier step in the build history and all previous layers also match, that layer is reused (is_cached=True).",
            "Implement command deduplication inspired by image builds, rather than real Docker layer caching. Inputs are a command list steps and a base image name base_image. Within one call, mark a command's first occurrence is_cached=False and later identical strings True. Calls do not share history; base_image stays fixed within a call. Real Docker cache keys also depend on parent layers and build context. This exercise only practices set membership.")
        for field, heading, approach, complexity in (
            ("solution", "方法一 · 集合判重", "按顺序遍历 steps，用集合记录之前出现的命令。当前命令在集合中时标记 is_cached=True，否则为 False；随后加入集合。每次调用都新建集合，因此不会跨调用复用。base_image 是同一次调用内的常量，不改变判重结果。这是命令去重模型，不能用来判断真实 Docker 的缓存命中。", "共有 n 条命令、字符串总长度为 L。在平均哈希模型下时间为 O(n+L)，结果与已见集合占 O(n+L) 空间。"),
            ("solution_en", "Method 1 · Set membership", "Visit steps in order and keep a set of previously seen commands. A command is cached exactly when it is already in the set; then add it. Start with a fresh set for every call. base_image is constant within a call and does not affect deduplication. This is a command deduplication model, not a predictor of real Docker cache hits.", "For n commands with total string length L, expected hash-based time is O(n+L); the output and seen set require O(n+L) space."),
        ):
            code_start = values.get(field, "").find("```python")
            if code_start < 0 or "layer_id = base_image + ':' + cmd" not in values[field]:
                continue
            fenced_code = values[field][code_start:]
            if "```" not in fenced_code[len("```python"):]:
                continue
            fenced_code = fenced_code[:fenced_code.find("```", len("```python")) + 3]
            labels = ("思路及算法", "代码", "复杂度分析") if field == "solution" else ("Approach", "Code", "Complexity")
            updated[field] = f"## {heading}\n\n### {labels[0]}\n\n{approach}\n\n### {labels[1]}\n\n{fenced_code}\n\n### {labels[2]}\n\n{complexity}"
    return {field: value for field, value in updated.items() if value != values[field]}


def repair_database(path, apply=False):
    changes = {"statements": 0, "daily_packs": 0}
    with sqlite3.connect(path) as database:
        database.row_factory = sqlite3.Row
        database.execute("BEGIN IMMEDIATE" if apply else "BEGIN")
        for key in (LOOP_KEY, DOCKER_KEY):
            row = database.execute("SELECT description,description_en,solution,solution_en FROM custom_tasks WHERE id=?", (imported_task_id(key),)).fetchone()
            if row is None:
                continue
            changed = repair_fields(key, dict(row))
            if changed:
                changes["statements"] += 1
                if apply:
                    assignments = ", ".join(field + " = ?" for field in changed)
                    database.execute("UPDATE custom_tasks SET " + assignments + " WHERE id = ?", [*changed.values(), imported_task_id(key)])
        for row in database.execute("SELECT issue_date,pack_json FROM daily_issues").fetchall():
            pack = json.loads(row["pack_json"])
            updated = False
            for problem in pack["problems"]:
                changed = repair_fields(problem["key"], problem)
                if changed:
                    problem.update(changed)
                    updated = True
            if updated:
                changes["daily_packs"] += 1
                if apply:
                    database.execute("UPDATE daily_issues SET pack_json = ? WHERE issue_date = ?", (json.dumps(pack, ensure_ascii=False), row["issue_date"]))
    return changes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not args.database.is_file():
        parser.error("Use an existing database")
    print(json.dumps({"applied": args.apply, **repair_database(args.database, args.apply)}))


if __name__ == "__main__":
    main()
