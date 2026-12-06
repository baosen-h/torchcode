"""Redesign personal problem packages to the v2 Canvas Viz + Deep Solution + 3-Hint standard."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.problem_agent import complete, credential_cipher, provider_base, ModelConnection
from api.problem_content import (
    EXAMPLE_MARKER,
    IMAGE_MARKER,
    content_section,
    remove_content_section,
)
from api.library import LibraryStore
from scripts.audit_live_standards import (
    LEARNABILITY_MAX_PARAGRAPH_CHARS,
    has_complete_three_hints,
    has_deep_solution,
    has_valid_canvas_viz,
)

DB_LOCK = threading.Lock()


def choose_viz_type(title: str, description: str) -> str:
    combined = f"{title} {description[:500]}"
    if any(k in combined for k in ("二叉树", "层序遍历", "公共祖先", "字典序的第K小", "Binary Tree", "Trie")):
        return "tree"
    if any(k in combined for k in ("链表", "哨兵节点", "LRU", "Linked List")):
        return "linked_list"
    if any(k in combined for k in ("接雨水", "排序数组", "Softmax", "Top-p", "核采样", "余弦退火", "学习率调参", "Batch Size")):
        return "bars"
    if any(k in combined for k in ("水域大小", "兰顿蚂蚁", "Matrix Multiplication", "矩阵乘法", "网格")):
        return "matrix"
    if any(k in combined for k in (
        "异位词", "反转字符串", "部分排序", "最大子数组", "模式匹配", "T9", "交换和", "数对和",
        "计算器", "跳跃游戏", "三数之和", "全排列", "搜索旋转", "珠玑妙算", "梯度裁剪",
        "Perplexity", "残差流", "get_batch", "mmap",
    )):
        return "array"
    return "steps"


VIZ_SCHEMA_HINTS = {
    "tree": (
        '{"type":"tree","title":"...","nodes":[{"id":"1","label":"3","left":"2","right":"3"},'
        '{"id":"2","label":"9","left":null,"right":null},{"id":"3","label":"20","left":"4","right":"5"},'
        '{"id":"4","label":"15","left":null,"right":null},{"id":"5","label":"7","left":null,"right":null}],'
        '"frames":[{"active":["1"],"queued":["2","3"],"visited":[],"pointers":{"cur":"1"},'
        '"state":{"Queue":"[9, 20]"},"caption":"..."},...]}'
    ),
    "linked_list": (
        '{"type":"linked_list","title":"...","frames":[{"nodes":[{"id":"d","label":"Dummy","sentinel":true},'
        '{"id":"a","label":"1"},{"id":"b","label":"2"}],"pointers":{"prev":"d","cur":"a"},'
        '"active":["a"],"highlight_edges":[["d","a"]],"cycle_to":null,"state":{"len":2},"caption":"..."},...]}'
    ),
    "bars": (
        '{"type":"bars","title":"...","frames":[{"values":[0,1,0,2,1,0,1,3],"labels":["0","1","2","3","4","5","6","7"],'
        '"water":[0,0,1,0,1,2,1,0],"threshold":null,"cutoff_index":null,'
        '"highlights":{"2":"active","3":"done"},"state":{"total_water":5},"caption":"..."},...]}'
    ),
    "matrix": (
        '{"type":"matrix","title":"...","row_labels":["r0","r1","r2"],"col_labels":["c0","c1","c2"],'
        '"frames":[{"grid":[[0,2,1],[0,1,0],[1,1,0]],"active":[[0,0]],"visited":[[1,0]],"masked":[],'
        '"state":{"pond_size":2},"caption":"..."},...]}'
    ),
    "array": (
        '{"type":"array","title":"...","frames":[{"items":[2,7,11,15],"pointers":{"L":0,"R":3},'
        '"window":[0,3],"highlights":{"0":"active","3":"queued"},"aux_label":"sum","aux":[2,9,20,35],'
        '"state":{"target":9},"caption":"..."},...]}'
    ),
    "steps": (
        '{"type":"steps","title":"...","frames":[{"stages":[{"label":"Input","value":"B=4, T=128","sub":"int64","status":"done"},'
        '{"label":"Forward","value":"loss=3.42","sub":"CE","status":"active"},'
        '{"label":"Step","value":"lr=3e-4","sub":"AdamW","status":"muted"}],'
        '"state":{"step":1,"tokens":512},"caption":"..."},...]}'
    ),
}

SYSTEM_PROMPT = """You are a senior CS/AI educator redesigning an existing TorchCode coding problem to the v2 Learnability Standard.
Return ONLY ONE valid JSON object (no markdown fences around the JSON) with exact keys:
{"description": "...", "description_en": "...", "solution": "...", "solution_en": "..."}

STRICT RULES:
1. NEVER change the problem's callable interface, function/class name, argument order, return type, or test contract.
2. In BOTH `description` (Simplified Chinese) and `description_en` (English):
   - ZERO walls of text: EVERY ordinary prose paragraph MUST be <= 140 Chinese chars (or <= 65 English words). Use short headings and bullet points.
   - Start with 1 plain-language intuition sentence BEFORE any formula.
   - Include `### 总公式与目标` / `### Overall Formula` with ONE crystal-clear LaTeX formula or Input -> Intermediate -> Output blueprint.
   - Include ONE fenced ```viz JSON block using the EXACT `recommended_viz_type` specified in the user payload, with 4-5 concrete step-by-step `frames` illustrating a tiny concrete example from THIS problem. Every frame MUST have a clear `caption` explaining what changes in that step. NEVER draw generic abstract 3-box flowcharts; use real values from the problem!
   - Include `### 可用工具箱` / `### API & Definition Toolbox` listing every non-trivial library API, exact parameter name, or definition needed so beginners never play a memory game.
   - Include `### 任务与规则` / `### Contract & Rules` summarizing signature, inputs/outputs, constraints, and edge cases cleanly in bullets.
   - End with ALL THREE progressive collapsible hints as Markdown blockquotes (NO raw HTML comments inside hints):
     > **提示 1**
     > (Plain-language step breakdown)

     > **提示 2**
     > (Core formula, invariant, or half-step key expression)

     > **提示 3**
     > (Almost-ready fill-in-the-blank code skeleton with ___ placeholders)
     (And `> **Hint 1**`, `> **Hint 2**`, `> **Hint 3**` in `description_en`.)
   - Do NOT include `<!-- torchcode:examples -->` or `<!-- torchcode:images -->` markers; existing examples and images will be re-attached automatically.
3. In BOTH `solution` (Simplified Chinese) and `solution_en` (English) — MUST be thorough (>= 450 chars) with ALL 6 sections:
   - `## 背景与直觉` / `## Background & Intuition`: why this problem matters and why a naive idea gets stuck or fails.
   - `## 核心思路与手算推演` / `## Approach & Step-by-Step Trace`: clear invariant + step-by-step hand trace on a concrete tiny input.
   - `## 完整代码` / `## Reference Code`: clean, commented Python code inside ```python ... ``` that passes ALL supplied `test_cases` and matches `initial_code` exactly.
   - `## 复杂度分析` / `## Complexity Analysis`: define size variables and state Time & Extra Space complexity (or verification criteria for ops tasks).
   - `## 常见误区` / `## Common Pitfalls`: at least 1 concrete plausible mistake and why it fails.
   - `**一句话记住**` / `**Key Takeaway**:`: one crisp memorable sentence.
"""


def validate_viz_domain_payload(description: str, expected_type: str) -> tuple[bool, str]:
    match = re.search(r"```(?:viz|canvas-viz)\s*\n([\s\S]*?)```", description)
    if not match:
        return False, "missing ```viz fenced block"
    try:
        payload = json.loads(match.group(1).strip())
    except json.JSONDecodeError as exc:
        return False, f"invalid ```viz JSON: {exc}"
    if not isinstance(payload, dict):
        return False, "viz payload is not a JSON object"
    viz_type = payload.get("type")
    if viz_type != expected_type:
        return False, f"viz type mismatch: got {viz_type!r}, expected {expected_type!r}"
    frames = payload.get("frames")
    if not isinstance(frames, list) or len(frames) < 3:
        return False, "viz requires >= 3 frames"
    for idx, frame in enumerate(frames):
        if not isinstance(frame, dict) or not str(frame.get("caption", "")).strip():
            return False, f"frame {idx} missing non-empty caption"
    if viz_type == "tree":
        has_nodes = isinstance(payload.get("nodes"), list) and len(payload["nodes"]) >= 2
        has_vals = isinstance(payload.get("values"), list) and len(payload["values"]) >= 2
        if not (has_nodes or has_vals):
            return False, "tree viz requires >= 2 nodes or values"
    elif viz_type == "linked_list":
        if not all(isinstance(f.get("nodes"), list) and len(f["nodes"]) >= 1 for f in frames):
            return False, "linked_list frames require non-empty nodes list"
    elif viz_type == "array":
        if not all(isinstance(f.get("items"), list) and len(f["items"]) >= 2 for f in frames):
            return False, "array frames require items list (>= 2)"
    elif viz_type == "bars":
        if not all(isinstance(f.get("values"), list) and len(f["values"]) >= 2 for f in frames):
            return False, "bars frames require numeric values list (>= 2)"
    elif viz_type == "matrix":
        if not all(isinstance(f.get("grid"), list) and len(f["grid"]) >= 2 for f in frames):
            return False, "matrix frames require 2D grid"
    elif viz_type == "steps":
        if not all(isinstance(f.get("stages"), list) and len(f["stages"]) >= 2 for f in frames):
            return False, "steps frames require stages list (>= 2)"
    return True, ""


def has_no_wall(description: str) -> bool:
    body = re.split(r"(?m)^[ \t]*<!-- torchcode:examples -->[ \t]*$", description)[0].strip()
    paras = [
        p.strip()
        for p in re.split(r"\n\s*\n", body)
        if p.strip() and not p.strip().startswith(("#", ">", "```", "-", "*", "1.", "2.", "3."))
    ]
    return all(len(p) <= LEARNABILITY_MAX_PARAGRAPH_CHARS for p in paras)


def test_reference_code(solution: str, test_cases: list[dict]) -> tuple[bool, str]:
    enabled = [tc for tc in test_cases if tc.get("enabled", True) and str(tc.get("code", "")).strip()]
    if not enabled:
        return True, "no tests"
    # Skip automated execution for ops/file/torch-heavy tests that depend on external state or heavy runtime
    joined_tests = "\n".join(str(tc.get("code", "")) for tc in enabled)
    if any(tok in joined_tests for tok in ("subprocess", "requests.", "urllib", "socket", "Caddyfile", "uvicorn")):
        return True, "skipped ops test"
    code_blocks = re.findall(r"```python\s*\n([\s\S]*?)```", solution)
    if not code_blocks:
        return False, "no ```python block found in solution"
    ref_code = code_blocks[0]
    script = ref_code + "\n\n" + "\n".join(str(tc["code"]) for tc in enabled)
    with tempfile.NamedTemporaryFile("w", suffix=".py", encoding="utf-8", delete=False) as handle:
        handle.write(script)
        temp_path = Path(handle.name)
    try:
        proc = subprocess.run(
            [sys.executable, str(temp_path)],
            capture_output=True,
            text=True,
            timeout=12,
        )
        if proc.returncode == 0:
            return True, "passed"
        stderr = (proc.stderr or proc.stdout or "").strip()
        # If torch isn't installed in this Python interpreter, don't block on ModuleNotFoundError for torch
        if "ModuleNotFoundError: No module named 'torch'" in stderr:
            return True, "skipped (torch unavailable)"
        return False, stderr[-600:]
    except subprocess.TimeoutExpired:
        return False, "test execution timed out"
    finally:
        temp_path.unlink(missing_ok=True)


def validate_upgraded(payload: dict, expected_viz: str, test_cases: list[dict]) -> tuple[bool, str]:
    for key in ("description", "description_en", "solution", "solution_en"):
        if not isinstance(payload.get(key), str) or not payload[key].strip():
            return False, f"missing or empty field {key}"
    desc = payload["description"]
    desc_en = payload["description_en"]
    sol = payload["solution"]
    sol_en = payload["solution_en"]

    ok_viz, err_viz = validate_viz_domain_payload(desc, expected_viz)
    if not ok_viz:
        return False, f"zh viz: {err_viz}"
    ok_viz_en, err_viz_en = validate_viz_domain_payload(desc_en, expected_viz)
    if not ok_viz_en:
        return False, f"en viz: {err_viz_en}"
    if not has_valid_canvas_viz(desc) or not has_valid_canvas_viz(desc_en):
        return False, "audit_live_standards has_valid_canvas_viz failed"
    if not has_complete_three_hints(desc):
        return False, "missing complete 提示 1/2/3 in description"
    if not has_complete_three_hints(desc_en):
        return False, "missing complete Hint 1/2/3 in description_en"
    if not has_no_wall(desc):
        return False, "description contains paragraph > 180 chars"
    if not re.search(r"(\$\$|总公式|核心公式|→)", desc):
        return False, "description missing Overall Formula"
    if not re.search(r"(工具箱|可用函数|关键定义)", desc):
        return False, "description missing Toolbox"
    if not has_deep_solution(sol):
        return False, "solution failed deep solution check"
    if not has_deep_solution(sol_en):
        return False, "solution_en failed deep solution check"

    ok_tests, test_msg = test_reference_code(sol, test_cases)
    if not ok_tests:
        return False, f"reference solution failed test_cases: {test_msg}"
    return True, test_msg


def parse_json_response(raw: str) -> dict:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*\n?", "", cleaned)
        cleaned = re.sub(r"\n?```\s*$", "", cleaned)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object found in response")
    snippet = cleaned[start:end + 1]
    try:
        return json.loads(snippet)
    except json.JSONDecodeError:
        # Repair lone unescaped LaTeX backslashes (e.g. \frac, \text, \sum) inside JSON strings
        repaired = re.sub(r'\\(?!["\\/bfnrtu])', r"\\\\", snippet)
        return json.loads(repaired)


def reattach_preserved_sections(new_desc: str, old_desc: str) -> str:
    result = remove_content_section(new_desc, EXAMPLE_MARKER)
    result = remove_content_section(result, IMAGE_MARKER)
    old_images = content_section(old_desc, IMAGE_MARKER).strip()
    old_examples = content_section(old_desc, EXAMPLE_MARKER).strip()
    if old_images:
        result = old_images + "\n\n" + result
    if old_examples:
        result = result.rstrip() + "\n\n" + old_examples
    return result.strip()


def already_compliant(row: dict) -> bool:
    desc = str(row.get("description") or "")
    sol = str(row.get("solution") or "")
    return (
        has_valid_canvas_viz(desc)
        and has_complete_three_hints(desc)
        and has_deep_solution(sol)
        and has_no_wall(desc)
    )


def backup_sqlite(db_path: Path, backup_dir: Path) -> Path:
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dest = backup_dir / f"library-before-redesign-{stamp}.db"
    src = sqlite3.connect(str(db_path))
    dst = sqlite3.connect(str(dest))
    try:
        src.backup(dst)
        check = dst.execute("PRAGMA integrity_check").fetchone()
        if not check or check[0] != "ok":
            raise RuntimeError(f"backup integrity_check failed: {check}")
    finally:
        dst.close()
        src.close()
    return dest


def load_model_connection(db_path: Path, provider: str, model: str) -> tuple[str, str, str, str]:
    store = LibraryStore(db_path)
    with store.connection() as database:
        row = database.execute(
            "SELECT base_url, models_json, encrypted_key, wire_api FROM model_connections WHERE provider = ?",
            (provider,),
        ).fetchone()
    if not row:
        raise RuntimeError(f"provider {provider!r} not configured in model_connections")
    conn = ModelConnection(provider=provider, base_url=row["base_url"])
    base = provider_base(conn)
    key = credential_cipher(store).decrypt(row["encrypted_key"]).decode()
    wire_api = row["wire_api"] or "chat_completions"
    return base, key, model, wire_api


def select_personal_tasks(db_path: Path, scope: str) -> list[dict]:
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        plans = conn.execute("SELECT category, items_json FROM study_plans").fetchall()
        excluded: set[str] = set()
        personal_plan_ids: set[str] = set()
        for plan in plans:
            items = json.loads(plan["items_json"] or "[]")
            ids = {str(it["task_id"]) for it in items if isinstance(it, dict) and it.get("task_id")}
            if plan["category"] in {"course", "daily"}:
                excluded.update(ids)
            elif plan["category"] == "personal":
                personal_plan_ids.update(ids)
        rows = [dict(r) for r in conn.execute("SELECT * FROM custom_tasks ORDER BY problem_number ASC").fetchall()]
        if scope == "plans":
            return [r for r in rows if r["id"] in personal_plan_ids]
        return [r for r in rows if r["id"] not in excluded]
    finally:
        conn.close()


def upgrade_one_task(
    task: dict,
    connection: tuple[str, str, str, str],
    db_path: Path,
    *,
    dry_run: bool = False,
) -> tuple[str, bool, str]:
    base, key, model, wire_api = connection
    task_id = task["id"]
    title = task["title"]
    expected_viz = choose_viz_type(title, str(task.get("description") or ""))
    test_cases = json.loads(task.get("test_cases_json") or "[]")
    user_payload = {
        "title": title,
        "title_en": task.get("title_en") or "",
        "difficulty": task.get("difficulty") or "",
        "recommended_viz_type": expected_viz,
        "viz_schema_example": VIZ_SCHEMA_HINTS[expected_viz],
        "existing_description": str(task.get("description") or "")[:5000],
        "initial_code": str(task.get("initial_code") or "")[:3000],
        "existing_solution": str(task.get("solution") or "")[:4000],
        "test_cases": [
            {"id": tc.get("id"), "name": tc.get("name"), "code": str(tc.get("code", ""))[:1200]}
            for tc in test_cases[:8]
        ],
    }

    last_error = ""
    for attempt in range(2):
        correction = ""
        if attempt > 0:
            correction = (
                f"\n\nPREVIOUS ATTEMPT FAILED VALIDATION: {last_error}\n"
                f"Fix this exact issue! Ensure ```viz uses type={expected_viz!r} with >= 3 concrete captioned frames, "
                "all 3 hints (提示 1/2/3 & Hint 1/2/3), <= 140 chars per prose paragraph, full 6-section deep solution, "
                "and Python code that passes all test_cases."
            )
        messages = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False) + correction},
        ]
        try:
            raw = complete(
                base,
                key,
                model,
                messages,
                max_tokens=24576,
                wire_api=wire_api,
                json_mode=True,
                timeout=240,
                reasoning_effort="low",
            )
            parsed = parse_json_response(raw)
            ok, reason = validate_upgraded(parsed, expected_viz, test_cases)
            if not ok:
                last_error = reason
                continue

            new_desc = reattach_preserved_sections(parsed["description"], str(task.get("description") or ""))
            new_desc_en = reattach_preserved_sections(
                parsed["description_en"],
                str(task.get("description_en") or task.get("description") or ""),
            )
            new_sol = parsed["solution"].strip()
            new_sol_en = parsed["solution_en"].strip()

            if not dry_run:
                now = datetime.now(timezone.utc).isoformat()
                with DB_LOCK:
                    conn = sqlite3.connect(str(db_path))
                    try:
                        conn.execute(
                            """
                            UPDATE custom_tasks
                            SET description = ?, description_en = ?, solution = ?, solution_en = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (new_desc, new_desc_en, new_sol, new_sol_en, now, task_id),
                        )
                        conn.commit()
                    finally:
                        conn.close()
            return task_id, True, f"viz={expected_viz}, test={reason}"
        except Exception as exc:
            last_error = str(exc)

    return task_id, False, last_error


def main() -> None:
    parser = argparse.ArgumentParser(description="Redesign personal problem packages to v2 learnability standard.")
    parser.add_argument("--db", type=Path, required=True, help="Path to SQLite library.db")
    parser.add_argument("--provider", default="deepseek", help="Saved provider in model_connections")
    parser.add_argument("--model", default="deepseek-flash", help="Model name")
    parser.add_argument("--scope", choices=("all-personal", "plans"), default="all-personal")
    parser.add_argument("--concurrency", type=int, default=5)
    parser.add_argument("--limit", type=int, default=0, help="Optional max tasks to process (0 = all)")
    parser.add_argument("--skip-compliant", action="store_true", default=True)
    parser.add_argument("--no-skip-compliant", dest="skip_compliant", action="store_false")
    parser.add_argument("--backup-dir", type=Path, default=Path("/var/backups/torchcode-redesign"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    tasks = select_personal_tasks(args.db, args.scope)
    if args.skip_compliant:
        pending = [t for t in tasks if not already_compliant(t)]
    else:
        pending = list(tasks)
    if args.limit > 0:
        pending = pending[:args.limit]

    print(f"Scope={args.scope} | Total personal={len(tasks)} | Pending redesign={len(pending)}")
    if not pending:
        print("All selected personal problems already comply with v2 standard.")
        return

    if not args.dry_run:
        backup_path = backup_sqlite(args.db, args.backup_dir)
        print(f"Verified SQLite backup created: {backup_path}")

    connection = load_model_connection(args.db, args.provider, args.model)
    succeeded = 0
    failed: list[tuple[str, str, str]] = []

    with ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        futures = {
            pool.submit(upgrade_one_task, task, connection, args.db, dry_run=args.dry_run): task
            for task in pending
        }
        for done_idx, future in enumerate(as_completed(futures), 1):
            task = futures[future]
            task_id, ok, detail = future.result()
            status_tag = "OK" if ok else "FAIL"
            print(f"[{done_idx}/{len(pending)}] {status_tag} {task_id} | {task['title']} -> {detail}", flush=True)
            if ok:
                succeeded += 1
            else:
                failed.append((task_id, task["title"], detail))

    print(f"\nSUMMARY: succeeded={succeeded}/{len(pending)}, failed={len(failed)}")
    if failed:
        print("FAILED ITEMS:")
        for tid, title, detail in failed:
            print(f"  - {tid} | {title}: {detail}")


if __name__ == "__main__":
    main()
