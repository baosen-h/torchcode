"""Tiny CLI around the shared wish pool so local agents never hand-write curl calls.

    python scripts/wish.py next --model gpt-5.5
    python scripts/wish.py done <id> <pr_url>
    python scripts/wish.py block <id> "reason"
    python scripts/wish.py release <id>
    python scripts/wish.py list

Configuration (environment):
    TORCHCODE_API_URL      API base, default http://127.0.0.1:8000
    TORCHCODE_WISH_TOKEN   bearer token accepted by /api/wishes
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

API_URL = os.environ.get("TORCHCODE_API_URL", "http://127.0.0.1:8000").rstrip("/")
TOKEN = os.environ.get("TORCHCODE_WISH_TOKEN", "").strip()
ATTACHMENT_DIR = Path(".wish-attachments")


def call(method: str, path: str, payload: dict | None = None, raw: bytes | None = None, content_type: str = "application/json"):
    url = f"{API_URL}{path}"
    data = raw if raw is not None else (json.dumps(payload).encode("utf-8") if payload is not None else None)
    request = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        request.add_header("Content-Type", content_type)
    if TOKEN:
        request.add_header("Authorization", f"Bearer {TOKEN}")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")
        try:
            detail = json.loads(detail).get("detail", detail)
        except (ValueError, AttributeError):
            pass
        raise SystemExit(f"许愿池请求失败（{error.code}）：{detail}") from error
    except urllib.error.URLError as error:
        raise SystemExit(f"连不上许愿池 {API_URL}：{error.reason}") from error
    return body


def call_json(method: str, path: str, payload: dict | None = None) -> dict:
    return json.loads(call(method, path, payload).decode("utf-8"))


def download_attachments(wish: dict) -> list[str]:
    saved: list[str] = []
    for item in wish.get("attachments", []):
        target = ATTACHMENT_DIR / wish["id"] / Path(item["filename"]).name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(call("GET", item["url"]))
        saved.append(str(target))
    return saved


def cmd_next(args) -> int:
    payload: dict = {"model": args.model, "batch": True}
    if args.limit is not None:
        payload["limit"] = args.limit
    result = call_json("POST", "/api/wishes/claim", payload)
    wishes = result.get("wishes") or ([result["wish"]] if result.get("wish") else [])
    if not wishes:
        print(f"没有可领取的许愿：{result.get('reason') or '未知原因'}")
        return 0
    for idx, wish in enumerate(wishes, start=1):
        if idx > 1:
            print("\n" + "=" * 60 + "\n")
        paths = download_attachments(wish)
        print(f"# [{idx}/{len(wishes)}] 许愿 {wish['id']} · {wish['title']}")
        print(f"scope={wish['scope']} priority={wish['priority']} branch={wish['branch_name']} model={wish['claimed_by_model']}")
        print()
        print(wish.get("spec_md") or "（没有填写 Spec，请先补全需求描述。）")
        if paths:
            print()
            print("附件：")
            for path in paths:
                print(f"- {path}")
    return 0


def cmd_done(args) -> int:
    merged = bool(args.merged or not (args.pr_url or "").strip())
    call_json(
        "POST",
        f"/api/wishes/{args.id}/done",
        {"pr_url": args.pr_url or "", "note": args.note or "", "merged": merged},
    )
    label = "已完成（已合入 main）" if merged else f"已标记为待审：{args.pr_url}"
    print(f"许愿 {args.id} {label}")
    return 0


def cmd_block(args) -> int:
    call_json("POST", f"/api/wishes/{args.id}/block", {"reason": args.reason})
    print(f"许愿 {args.id} 已标记为阻塞：{args.reason}")
    return 0


def cmd_release(args) -> int:
    call_json("POST", f"/api/wishes/{args.id}/release")
    print(f"许愿 {args.id} 的锁已释放")
    return 0


def cmd_list(args) -> int:
    snapshot = call_json("GET", "/api/wishes")
    config = snapshot["config"]
    telemetry = snapshot["telemetry"]
    print(
        f"阀门：{'允许消费' if config['auto_consume'] else '暂停消费'} ｜ 剩余额度 {config['consume_top_n']} ｜ "
        f"单次批量上限 {config.get('max_batch_size', 3)} ｜ "
        f"并发 {telemetry['running']}/{config['max_concurrency']} ｜ 待审 {telemetry['in_review']}/{config['max_in_review']}"
    )
    for wish in snapshot["wishes"]:
        mark = {"ready": "○", "running": "◐", "in_review": "✓", "done": "✓", "blocked": "✗", "draft": "·"}.get(wish["status"], "·")
        print(f"{mark} {wish['id']}  {wish['title']}  [{wish['scope']}]  {wish['status']}  {wish['claimed_by_model'] or '—'}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="TorchCode 许愿池命令行")
    sub = parser.add_subparsers(dest="command", required=True)

    claim = sub.add_parser("next", help="按批量上限领取待认领许愿（受阀门限制）")
    claim.add_argument("--model", required=True, help="执行模型名，例如 gpt-5.5")
    claim.add_argument("--limit", type=int, default=None, help="本次最多领取条数（默认采用许愿池配置的批量上限）")
    claim.set_defaults(handler=cmd_next)

    done = sub.add_parser("done", help="标记为已完成（默认直合 main）或待审")
    done.add_argument("id")
    done.add_argument("pr_url", nargs="?", default="")
    done.add_argument("--merged", action="store_true", help="已直接合入 main 并标记为 done")
    done.add_argument("--note", default="")
    done.set_defaults(handler=cmd_done)

    block = sub.add_parser("block", help="标记为阻塞并记录原因")
    block.add_argument("id")
    block.add_argument("reason")
    block.set_defaults(handler=cmd_block)

    release = sub.add_parser("release", help="释放执行中的锁")
    release.add_argument("id")
    release.set_defaults(handler=cmd_release)

    listing = sub.add_parser("list", help="查看许愿池状态")
    listing.set_defaults(handler=cmd_list)

    args = parser.parse_args()
    return args.handler(args)


if __name__ == "__main__":
    sys.exit(main())