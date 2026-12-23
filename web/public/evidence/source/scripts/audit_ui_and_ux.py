"""Measure baseline/after compliance for UI typography, design tokens, document ergonomics, flash speed, and env rationality."""

from __future__ import annotations

import argparse
import gzip
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
_LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def check_css_tokens() -> dict:
    css = (ROOT / "web/src/app/globals.css").read_text(encoding="utf-8")
    required = ("--surface-0", "--surface-1", "--surface-2", "--border-subtle", "--accent-warm")
    present = [token for token in required if token in css]
    return {"required": list(required), "present": present, "ok": len(present) == len(required)}


def run_ui_and_ux_audit(browser_path: str) -> dict:
    env = {**os.environ, "PYTHONUTF8": "1"}
    api_port = _pick_free_port()
    web_port = _pick_free_port()
    api_base = f"http://127.0.0.1:{api_port}"
    web_base = f"http://127.0.0.1:{web_port}"
    with tempfile.TemporaryDirectory(prefix="torchcode-ux-") as tmp:
        db = Path(tmp) / "ux.db"
        api_proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", str(api_port)],
            cwd=str(ROOT),
            env={**env, "TORCHCODE_DB_PATH": str(db)},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        web_proc = subprocess.Popen(
            ["node", str(ROOT / "web/node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", str(web_port)],
            cwd=str(ROOT / "web"),
            env={**env, "TORCHCODE_API_URL": api_base},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            for _ in range(40):
                try:
                    _LOCAL_OPENER.open(f"{api_base}/api/health", timeout=1)
                    _LOCAL_OPENER.open(f"{web_base}/problems", timeout=1)
                    break
                except Exception:
                    time.sleep(0.35)

            # 1. HTTP gzip compression ratio on /api/library?view=search
            req = urllib.request.Request(
                f"{api_base}/api/library?view=search",
                headers={"Accept-Encoding": "gzip"},
            )
            with _LOCAL_OPENER.open(req, timeout=5) as resp:
                encoding = resp.headers.get("Content-Encoding", "")
                wire_bytes = resp.read()
            raw_bytes = gzip.decompress(wire_bytes) if encoding == "gzip" else wire_bytes
            compression_ratio = round(len(wire_bytes) / len(raw_bytes), 3) if raw_bytes else 1.0
            gzip_check = {
                "content_encoding": encoding or "none",
                "wire_bytes": len(wire_bytes),
                "raw_bytes": len(raw_bytes),
                "ratio": compression_ratio,
                "ok": encoding == "gzip" and compression_ratio <= 0.35,
            }

            # 2. Environment API rationality check
            t0 = time.perf_counter()
            with _LOCAL_OPENER.open(f"{api_base}/api/environments/current", timeout=5) as resp:
                env_payload = json.loads(resp.read().decode("utf-8"))
            env_ms = round((time.perf_counter() - t0) * 1000, 1)
            selected_env = env_payload.get("selected") or {}
            env_check = {
                "latency_ms": env_ms,
                "has_capability_flags": "has_torch" in selected_env and "has_numpy" in selected_env,
                "ok": "has_torch" in selected_env and "has_numpy" in selected_env and env_ms <= 50.0,
            }

            # 3. Browser UI / Typography / Design / Document Ergonomics checks
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=browser_path, headless=True)
                desktop = browser.new_context(locale="zh-CN", viewport={"width": 1280, "height": 820})
                page = desktop.new_page()

                # Check problem page typography
                page.goto(f"{web_base}/problems/relu", wait_until="networkidle", timeout=15_000)
                page.wait_for_timeout(300)
                typo = page.evaluate("""() => {
                  const p = document.querySelector('.markdown-body p');
                  const style = p ? getComputedStyle(p) : null;
                  const bodyStyle = getComputedStyle(document.body);
                  const fontSize = style ? parseFloat(style.fontSize) : 0;
                  const lineHeight = style ? parseFloat(style.lineHeight) : 0;
                  const controls = [...document.querySelectorAll('button, a, input, select, th, td, label')]
                    .filter((el) => el.offsetParent !== null && (el.textContent || '').trim().length > 0);
                  const minControlFont = controls.length
                    ? Math.min(...controls.map((el) => parseFloat(getComputedStyle(el).fontSize) || 99))
                    : 0;
                  return {
                    bodyFontFamily: bodyStyle.fontFamily,
                    proseFontSizePx: Math.round(fontSize * 10) / 10,
                    proseLineHeightRatio: fontSize ? Math.round((lineHeight / fontSize) * 100) / 100 : 0,
                    minControlFontPx: Math.round(minControlFont * 10) / 10,
                  };
                }""")

                # Check header nav + Ctrl+K command palette
                nav_info = page.evaluate("""() => {
                  const links = [...document.querySelectorAll('header.site-header nav a')].map((a) => ({
                    href: a.getAttribute('href') || '',
                    text: (a.textContent || '').trim(),
                  }));
                  return {
                    navCount: links.length,
                    hrefs: links.map((l) => l.href),
                  };
                }""")
                palette_t0 = time.perf_counter()
                page.keyboard.press("Control+k")
                page.wait_for_timeout(160)
                palette_open = page.evaluate("Boolean(document.querySelector('[data-command-palette] input'))")
                palette_ms = round((time.perf_counter() - palette_t0) * 1000, 1) if palette_open else None
                if palette_open:
                    page.keyboard.press("Escape")

                # Check /documents ergonomics (sidebar collapse + tiny fonts + mobile overflow)
                page.goto(f"{web_base}/documents", wait_until="networkidle", timeout=15_000)
                page.wait_for_timeout(300)
                docs_desktop = page.evaluate("""() => {
                  const toggle = document.querySelector('[data-sidebar-toggle]');
                  const smallTexts = [...document.querySelectorAll('button, a, input, select, label, .document-item-text strong')]
                    .filter((el) => el.offsetParent !== null && (el.textContent || '').trim().length > 0)
                    .map((el) => parseFloat(getComputedStyle(el).fontSize) || 99);
                  const minDocFont = smallTexts.length ? Math.min(...smallTexts) : 0;
                  return {
                    hasSidebarCollapseToggle: Boolean(toggle),
                    minDocControlFontPx: Math.round(minDocFont * 10) / 10,
                  };
                }""")

                # Mobile /documents overflow check
                mobile = browser.new_context(locale="zh-CN", viewport={"width": 390, "height": 844}, is_mobile=True)
                mpage = mobile.new_page()
                mpage.goto(f"{web_base}/documents", wait_until="networkidle", timeout=15_000)
                mpage.wait_for_timeout(250)
                docs_mobile_overflow = mpage.evaluate("Math.max(0, document.documentElement.scrollWidth - window.innerWidth)")
                browser.close()

            tokens = check_css_tokens()
            typography_ok = (
                typo["proseFontSizePx"] >= 15.0
                and typo["proseLineHeightRatio"] >= 1.65
                and typo["minControlFontPx"] >= 12.0
                and docs_desktop["minDocControlFontPx"] >= 12.0
                and ("inter" in typo["bodyFontFamily"].lower())
            )
            design_ok = tokens["ok"] and nav_info["navCount"] <= 6 and palette_open
            docs_ok = docs_desktop["hasSidebarCollapseToggle"] and docs_mobile_overflow == 0

            return {
                "standards": {
                    "ui-typography-readability": {
                        "status": "PASS" if typography_ok else "FAIL",
                        "measured": {**typo, "minDocControlFontPx": docs_desktop["minDocControlFontPx"]},
                    },
                    "ui-design-consistency": {
                        "status": "PASS" if design_ok else "FAIL",
                        "measured": {
                            "tokens": tokens,
                            "nav": nav_info,
                            "command_palette_open": palette_open,
                            "command_palette_ms": palette_ms,
                        },
                    },
                    "ui-document-ergonomics": {
                        "status": "PASS" if docs_ok else "FAIL",
                        "measured": {
                            **docs_desktop,
                            "mobile_overflow_px": docs_mobile_overflow,
                        },
                    },
                    "speed-flash-feel": {
                        "status": "PASS" if gzip_check["ok"] else "FAIL",
                        "measured": {"gzip_library_search": gzip_check},
                    },
                    "env-rationality": {
                        "status": "PASS" if env_check["ok"] else "FAIL",
                        "measured": env_check,
                    },
                },
            }
        finally:
            web_proc.terminate()
            api_proc.terminate()
            web_proc.wait(timeout=5)
            api_proc.wait(timeout=5)


def main() -> None:
    parser = argparse.ArgumentParser(description="Audit UI, typography, document, speed, and env standards.")
    parser.add_argument("--browser", required=True, help="Path to Chromium/Chrome executable")
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    report = run_ui_and_ux_audit(args.browser)
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(payload, encoding="utf-8", newline="\n")
    print(payload)


if __name__ == "__main__":
    main()
