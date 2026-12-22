"""Tiny CLI around the shared wish pool so local agents never hand-write curl calls.

    python scripts/wish.py auth --url https://torchcode.duckdns.org --token <token>
    python scripts/wish.py whoami
    python scripts/wish.py next --model gpt-5.5
    python scripts/wish.py done <id> --merged --note "summary"
    python scripts/wish.py block <id> "reason"
    python scripts/wish.py release <id>
    python scripts/wish.py list

Configuration precedence:
    1. Environment variables: TORCHCODE_API_URL, TORCHCODE_WISH_TOKEN
    2. Local PC-only config: ~/.torchcode/wish.json (never committed to git)
    3. Default API URL: http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

CONFIG_PATH = Path.home() / ".torchcode" / "wish.json"
ATTACHMENT_DIR = Path(".wish-attachments")


def load_local_config(config_path: Path = CONFIG_PATH) -> dict[str, str]:
    if not config_path.exists():
        return {}
    try:
        data = json.loads(config_path.read_text(encoding="utf-8"))
        return {k: str(v).strip() for k, v in data.items() if isinstance(k, str) and v is not None}
    except (OSError, ValueError, AttributeError):
        return {}


def save_local_config(api_url: str, token: str, config_path: Path = CONFIG_PATH) -> Path:
    config_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"api_url": api_url.strip().rstrip("/"), "token": token.strip()}
    config_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(config_path, 0o600)
    except OSError:
        pass
    return config_path


def resolve_connection(config_path: Path = CONFIG_PATH) -> tuple[str, str]:
    local = load_local_config(config_path)
    api_url = (os.environ.get("TORCHCODE_API_URL") or local.get("api_url") or "http://127.0.0.1:8000").strip().rstrip("/")
    token = (os.environ.get("TORCHCODE_WISH_TOKEN") or local.get("token") or "").strip()
    return api_url, token


def mask_token(token: str) -> str:
    if not token:
        return "（未配置）"
    if len(token) <= 8:
        return "****"
    return f"{token[:4]}…{token[-4:]}"


def call(method: str, path: str, payload: dict | None = None, raw: bytes | None = None, content_type: str = "application/json"):
    api_url, token = resolve_connection()
    url = f"{api_url}{path}"
    data = raw if raw is not None else (json.dumps(payload).encode("utf-8") if payload is not None else None)
    request = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        request.add_header("Content-Type", content_type)
    if token:
        request.add_header("Authorization", f"Bearer {token}")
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
        raise SystemExit(f"连不上许愿池 {api_url}：{error.reason}") from error
    return body


def call_json(method: str, path: str, payload: dict | None = None) -> dict:
    return json.loads(call(method, path, payload).decode("utf-8"))


def download_attachments(wish: dict) -> list[str]:
    saved: list[str] = []
    for item in wish.get("attachments", []):
        target = ATTACHMENT_DIR / wish["id"] / f"{item['id']}_{Path(item['filename']).name}"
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
        feedbacks = wish.get("feedbacks") or []
        if feedbacks:
            print()
            print("体验反馈历史（不可变时间线）：")
            for fb in feedbacks:
                stamp = (fb.get("created_at") or "")[:16].replace("T", " ")
                print(f"- [{fb.get('status', 'active')}] {stamp}: {fb.get('feel', '')}")
                for att in fb.get("attachments") or []:
                    print(f"    ↳ 附件：{ATTACHMENT_DIR / wish['id'] / (att['id'] + '_' + Path(att['filename']).name)}")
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


def cmd_auth(args) -> int:
    saved = save_local_config(args.url, args.token)
    print(f"已保存本机许愿池配置到 {saved}（仅限当前电脑生效，不进仓库）：url={args.url.strip().rstrip('/')} token={mask_token(args.token.strip())}")
    return 0


def cmd_whoami(args) -> int:
    api_url, token = resolve_connection()
    source = "环境变量" if os.environ.get("TORCHCODE_WISH_TOKEN") else (f"本机配置 {CONFIG_PATH}" if CONFIG_PATH.exists() else "未配置")
    print(f"api_url={api_url}  token={mask_token(token)}  source={source}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="TorchCode 许愿池命令行")
    sub = parser.add_subparsers(dest="command", required=True)

    auth = sub.add_parser("auth", help="在本机保存许愿池地址与专用令牌（~/.torchcode/wish.json，不进仓库）")
    auth.add_argument("--url", default="https://torchcode.duckdns.org", help="许愿池站点地址")
    auth.add_argument("--token", required=True, help="专用 TORCHCODE_WISH_TOKEN")
    auth.set_defaults(handler=cmd_auth)

    whoami = sub.add_parser("whoami", help="查看当前本机许愿池连接配置（令牌脱敏）")
    whoami.set_defaults(handler=cmd_whoami)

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