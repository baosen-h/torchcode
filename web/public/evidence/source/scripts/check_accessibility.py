"""Automated Playwright accessibility, keyboard, mobile overflow, and zero-quota UI check."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ROUTES = [
    "/problems",
    "/study-plans",
    "/projects",
    "/documents",
    "/categories",
    "/architecture",
    "/architecture/quality",
    "/architecture/standards",
]
PRESSURE_TERMS = ("过期", "逾期", "必须完成", "断签", "overdue", "must finish", "streak lost")


def run_audit(browser_path: str) -> dict:
    env = {**os.environ, "PYTHONUTF8": "1"}
    with tempfile.TemporaryDirectory(prefix="torchcode-a11y-") as tmp:
        db = Path(tmp) / "a11y.db"
        api_proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", "3197"],
            cwd=str(ROOT),
            env={**env, "TORCHCODE_DB_PATH": str(db)},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        web_proc = subprocess.Popen(
            ["node", str(ROOT / "web/node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "3997"],
            cwd=str(ROOT / "web"),
            env={**env, "TORCHCODE_API_URL": "http://127.0.0.1:3197"},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            for _ in range(40):
                try:
                    urllib.request.urlopen("http://127.0.0.1:3197/api/health", timeout=1)
                    urllib.request.urlopen("http://127.0.0.1:3997/problems", timeout=1)
                    break
                except Exception:
                    time.sleep(0.35)
            results: dict[str, dict] = {}
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=browser_path, headless=True)
                context = browser.new_context(locale="zh-CN", viewport={"width": 390, "height": 844}, is_mobile=True)
                page = context.new_page()
                for route in ROUTES:
                    page.goto("http://127.0.0.1:3997" + route, wait_until="networkidle", timeout=15_000)
                    page.wait_for_timeout(250)
                    page.keyboard.press("Tab")
                    page.keyboard.press("Tab")
                    audit = page.evaluate("""() => {
                      const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
                      const hasMain = Boolean(document.querySelector('main'));
                      const hasNav = Boolean(document.querySelector('nav'));
                      const hasH1 = Boolean(document.querySelector('h1'));
                      const activeTag = document.activeElement ? document.activeElement.tagName : 'NONE';
                      const unlabeled = [...document.querySelectorAll('button, input, select')]
                        .filter((el) => el.offsetParent !== null)
                        .filter((el) => {
                          const text = (el.textContent || '').trim();
                          const label = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
                          const labelledBy = el.getAttribute('aria-labelledby');
                          const wrappingLabel = el.closest('label');
                          const associatedLabel = el.labels && el.labels.length > 0;
                          return !text && !label && !labelledBy && !wrappingLabel && !associatedLabel;
                        })
                        .map((el) => el.outerHTML.slice(0, 120));
                      return { overflow, hasMain, hasNav, hasH1, keyboardMovedFocus: activeTag !== 'BODY' && activeTag !== 'NONE', unlabeled };
                    }""")
                    extra = {}
                    if route == "/problems":
                        spark_text = (page.locator(".random-problem").inner_text() if page.locator(".random-problem").count() else "").lower()
                        pressure_hits = [term for term in PRESSURE_TERMS if term in spark_text]
                        primary_actions = page.evaluate(
                            "document.querySelectorAll('.library-heading-actions > a, .library-heading-actions > button, .library-heading-actions > .library-tools-menu > button').length"
                        )
                        extra = {
                            "primary_header_actions": primary_actions,
                            "zero_quota_discovery": len(pressure_hits) == 0,
                            "pressure_hits": pressure_hits,
                        }
                    if route == "/architecture/standards":
                        live_cards = page.locator(".standards-live-card").count()
                        extra = {"live_scorecard_cards": live_cards}
                    results[route] = {**audit, **extra}
                browser.close()
            passed = all(
                item["overflow"] == 0
                and item["hasMain"]
                and item["hasNav"]
                and item["hasH1"]
                and item["keyboardMovedFocus"]
                and len(item["unlabeled"]) == 0
                for item in results.values()
            ) and results["/problems"]["zero_quota_discovery"] and results["/problems"]["primary_header_actions"] <= 3
            return {"ok": passed, "routes": results}
        finally:
            web_proc.terminate()
            api_proc.terminate()
            web_proc.wait(timeout=5)
            api_proc.wait(timeout=5)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run automated Playwright accessibility & UX audit.")
    parser.add_argument("--browser", required=True, help="Path to Chromium/Chrome executable")
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    report = run_audit(args.browser)
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(payload, encoding="utf-8", newline="\n")
    print(payload)
    if not report["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
