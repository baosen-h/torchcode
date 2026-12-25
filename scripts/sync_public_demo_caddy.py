"""Idempotently sync Public Demo Caddy routing & systemd drop-ins on VPS."""

from __future__ import annotations

import argparse
from pathlib import Path
import re
import shutil

DEMO_DOMAIN = "demo-torchcode.duckdns.org"
SYSTEMD_DROPIN = """[Service]
Environment=TORCHCODE_GUEST_ORIGIN=https://demo-torchcode.duckdns.org
Environment=TORCHCODE_DEMO_MAX_VISITORS=12
Environment=TORCHCODE_DEMO_MAX_RUNS=2
"""


def render_demo_caddy_block(
    domain: str = DEMO_DOMAIN,
    api_port: int = 8002,
    web_port: int = 3002,
) -> str:
    return (
        f"{domain} {{\n"
        f"\tencode zstd gzip\n"
        f"\thandle /api/* {{\n"
        f"\t\treverse_proxy 127.0.0.1:{api_port} {{\n"
        f"\t\t\theader_up Host {{host}}\n"
        f"\t\t\theader_up X-Forwarded-Host {{host}}\n"
        f"\t\t\theader_up X-TorchCode-Guest 1\n"
        f"\t\t}}\n"
        f"\t}}\n"
        f"\thandle {{\n"
        f"\t\treverse_proxy 127.0.0.1:{web_port} {{\n"
        f"\t\t\theader_up Host {{host}}\n"
        f"\t\t\theader_up X-Forwarded-Host {{host}}\n"
        f"\t\t}}\n"
        f"\t}}\n"
        f"}}\n"
    )


def rewrite_caddyfile(
    content: str,
    domain: str = DEMO_DOMAIN,
    api_port: int = 8002,
    web_port: int = 3002,
) -> str:
    """Replace the top-level site block for `domain` (or append if missing) without touching other sites."""
    block_start = re.compile(rf"^\s*(?:https?://)?{re.escape(domain)}\b[^{{]*\{{\s*(?:#.*)?$")
    replacement = render_demo_caddy_block(domain=domain, api_port=api_port, web_port=web_port)
    lines = content.splitlines(keepends=True)
    output: list[str] = []
    replaced = False
    i = 0
    while i < len(lines):
        line = lines[i]
        if block_start.match(line):
            depth = line.count("{") - line.count("}")
            i += 1
            while i < len(lines) and depth > 0:
                depth += lines[i].count("{") - lines[i].count("}")
                i += 1
            if not replaced:
                output.append(replacement)
                replaced = True
            continue
        output.append(line)
        i += 1
    result = "".join(output)
    if not replaced:
        if result and not result.endswith("\n"):
            result += "\n"
        if result and not result.endswith("\n\n"):
            result += "\n"
        result += replacement
    return result


def sync_systemd_dropins(systemd_dir: Path) -> bool:
    changed = False
    for unit in ("torchcode-account-api.service.d", "torchcode-account-web.service.d"):
        dropin = systemd_dir / unit / "20-public-demo.conf"
        dropin.parent.mkdir(parents=True, exist_ok=True)
        existing = dropin.read_text(encoding="utf-8") if dropin.exists() else ""
        if existing != SYSTEMD_DROPIN:
            dropin.write_text(SYSTEMD_DROPIN, encoding="utf-8")
            changed = True
    return changed


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync TorchCode Public Demo Caddy & systemd config")
    parser.add_argument("--caddyfile", type=Path, default=Path("/etc/caddy/Caddyfile"))
    parser.add_argument("--backup", type=Path, default=Path("/var/backups/torchcode/Caddyfile.bak"))
    parser.add_argument("--systemd-dir", type=Path, default=Path("/etc/systemd/system"))
    parser.add_argument("--sync-systemd", action="store_true")
    parser.add_argument("--domain", default=DEMO_DOMAIN)
    args = parser.parse_args()

    systemd_changed = False
    if args.sync_systemd and args.systemd_dir.exists():
        systemd_changed = sync_systemd_dropins(args.systemd_dir)

    caddy_changed = False
    if args.caddyfile.exists():
        original = args.caddyfile.read_text(encoding="utf-8")
        updated = rewrite_caddyfile(original, domain=args.domain)
        if updated != original:
            args.backup.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(args.caddyfile, args.backup)
            args.caddyfile.write_text(updated, encoding="utf-8")
            caddy_changed = True

    print(f"DEMO_SYNC: systemd_changed={int(systemd_changed)} caddy_changed={int(caddy_changed)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
