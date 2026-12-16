"""Automated Design Token Governance, OKLCH / Container Query / View Transition & WCAG Contrast Audit."""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def _srgb_channel(value: int) -> float:
    c = value / 255.0
    return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4


def relative_luminance(rgb: tuple[int, int, int]) -> float:
    r, g, b = rgb
    return 0.2126 * _srgb_channel(r) + 0.7152 * _srgb_channel(g) + 0.0722 * _srgb_channel(b)


def contrast_ratio(fg: tuple[int, int, int], bg: tuple[int, int, int]) -> float:
    l1 = relative_luminance(fg)
    l2 = relative_luminance(bg)
    hi, lo = max(l1, l2), min(l1, l2)
    return round((hi + 0.05) / (lo + 0.05), 2)


def parse_rgb(css_color: str) -> tuple[int, int, int] | None:
    match = re.search(r"rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)", css_color)
    if not match:
        return None
    return tuple(int(round(float(match.group(i)))) for i in (1, 2, 3))  # type: ignore[return-value]


def check_static_governance() -> dict:
    css = (ROOT / "web/src/app/globals.css").read_text(encoding="utf-8")
    checks = {
        "oklch_color_space": "oklch(" in css,
        "color_mix_oklch": "color-mix(in oklch" in css,
        "container_queries": "@container" in css,
        "view_transitions": "@view-transition" in css,
        "required_tokens": all(
            tok in css for tok in ("--surface-0", "--surface-1", "--surface-2", "--border-subtle", "--accent-warm")
        ),
    }
    return {"ok": all(checks.values()), "checks": checks}


def run_governance_audit(browser_path: str) -> dict:
    static = check_static_governance()
    env = {**os.environ, "PYTHONUTF8": "1"}
    with tempfile.TemporaryDirectory(prefix="torchcode-tokens-") as tmp:
        db = Path(tmp) / "tokens.db"
        api_proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", "3197"],
            cwd=str(ROOT),
            env={**env, "TORCHCODE_DB_PATH": str(db)},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        web_proc = subprocess.Popen(
            ["node", str(ROOT / "web/node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "3993"],
            cwd=str(ROOT / "web"),
            env={**env, "TORCHCODE_API_URL": "http://127.0.0.1:3197"},
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            for _ in range(40):
                try:
                    urllib.request.urlopen("http://127.0.0.1:3197/api/health", timeout=1)
                    urllib.request.urlopen("http://127.0.0.1:3993/problems", timeout=1)
                    break
                except Exception:
                    time.sleep(0.35)

            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=browser_path, headless=True)
                ctx = browser.new_context(locale="zh-CN", viewport={"width": 1366, "height": 860})
                page = ctx.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda e: errors.append(str(e)))

                page.goto("http://127.0.0.1:3993/problems", wait_until="networkidle", timeout=15_000)
                page.wait_for_timeout(250)
                measured = page.evaluate("""() => {
                  const canvas = document.createElement('canvas');
                  canvas.width = 1;
                  canvas.height = 1;
                  const c = canvas.getContext('2d');
                  const toRgb = (cssColor) => {
                    if (!c || !cssColor) return '';
                    c.clearRect(0, 0, 1, 1);
                    c.fillStyle = '#000000';
                    c.fillStyle = cssColor;
                    c.fillRect(0, 0, 1, 1);
                    const d = c.getImageData(0, 0, 1, 1).data;
                    return `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
                  };
                  const bodyStyle = getComputedStyle(document.body);
                  const cta = document.querySelector('.button-primary');
                  const ctaStyle = cta ? getComputedStyle(cta) : null;
                  const specScript = document.querySelector('script[type="speculationrules"]');
                  return {
                    bodyBg: toRgb(bodyStyle.backgroundColor),
                    bodyFg: toRgb(bodyStyle.color),
                    ctaBg: ctaStyle ? toRgb(ctaStyle.backgroundColor) : '',
                    ctaFg: ctaStyle ? toRgb(ctaStyle.color) : '',
                    hasSpeculationRules: Boolean(specScript),
                  };
                }""")

                # Also verify Radix Select, Popover & Harborline Ice-Blue light toggle
                page.click(".header-audio-btn")
                page.wait_for_selector("[role='slider']", timeout=3000)
                page.keyboard.press("Escape")
                page.click(".filter-select")
                page.wait_for_selector("[role='option']", timeout=3000)
                page.keyboard.press("Escape")
                page.click(".header-theme-btn")
                page.wait_for_timeout(180)
                light_measured = page.evaluate("""() => {
                  const canvas = document.createElement('canvas');
                  canvas.width = 1;
                  canvas.height = 1;
                  const c = canvas.getContext('2d');
                  const toRgb = (cssColor) => {
                    if (!c || !cssColor) return '';
                    c.clearRect(0, 0, 1, 1);
                    c.fillStyle = '#000000';
                    c.fillStyle = cssColor;
                    c.fillRect(0, 0, 1, 1);
                    const d = c.getImageData(0, 0, 1, 1).data;
                    return `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
                  };
                  const bodyStyle = getComputedStyle(document.body);
                  const cta = document.querySelector('.button-primary');
                  const ctaStyle = cta ? getComputedStyle(cta) : null;
                  return {
                    dataTheme: document.documentElement.getAttribute('data-theme'),
                    bodyBg: toRgb(bodyStyle.backgroundColor),
                    bodyFg: toRgb(bodyStyle.color),
                    ctaBg: ctaStyle ? toRgb(ctaStyle.backgroundColor) : '',
                    ctaFg: ctaStyle ? toRgb(ctaStyle.color) : '',
                  };
                }""")
                browser.close()

            body_bg = parse_rgb(measured["bodyBg"])
            body_fg = parse_rgb(measured["bodyFg"])
            cta_bg = parse_rgb(measured["ctaBg"])
            cta_fg = parse_rgb(measured["ctaFg"])
            light_bg = parse_rgb(light_measured["bodyBg"])
            light_fg = parse_rgb(light_measured["bodyFg"])
            light_cta_bg = parse_rgb(light_measured["ctaBg"])
            light_cta_fg = parse_rgb(light_measured["ctaFg"])

            prose_contrast = contrast_ratio(body_fg, body_bg) if body_fg and body_bg else 0.0
            cta_contrast = contrast_ratio(cta_fg, cta_bg) if cta_fg and cta_bg else 0.0
            light_prose_contrast = contrast_ratio(light_fg, light_bg) if light_fg and light_bg else 0.0
            light_cta_contrast = contrast_ratio(light_cta_fg, light_cta_bg) if light_cta_fg and light_cta_bg else 0.0
            no_pure_white_cta = cta_bg is not None and not all(c >= 245 for c in cta_bg)
            no_pure_black_bg = body_bg is not None and any(c > 8 for c in body_bg)
            no_glaring_pure_white_light_bg = light_bg is not None and not all(c >= 253 for c in light_bg)

            runtime_ok = (
                prose_contrast >= 7.0
                and cta_contrast >= 3.0
                and light_measured["dataTheme"] == "light"
                and light_prose_contrast >= 7.0
                and light_cta_contrast >= 4.5
                and no_pure_white_cta
                and no_pure_black_bg
                and no_glaring_pure_white_light_bg
                and measured["hasSpeculationRules"]
                and len(errors) == 0
            )
            return {
                "ok": static["ok"] and runtime_ok,
                "static": static,
                "runtime": {
                    **measured,
                    "prose_contrast_ratio": prose_contrast,
                    "cta_contrast_ratio": cta_contrast,
                    "no_pure_white_cta": no_pure_white_cta,
                    "no_pure_black_bg": no_pure_black_bg,
                    "light_theme": {
                        **light_measured,
                        "prose_contrast_ratio": light_prose_contrast,
                        "cta_contrast_ratio": light_cta_contrast,
                        "no_glaring_pure_white_bg": no_glaring_pure_white_light_bg,
                    },
                    "page_errors": errors,
                },
            }
        finally:
            web_proc.terminate()
            api_proc.terminate()
            web_proc.wait(timeout=5)
            api_proc.wait(timeout=5)


def main() -> None:
    parser = argparse.ArgumentParser(description="Audit OKLCH tokens, container queries, view transitions, and contrast.")
    parser.add_argument("--browser", required=True)
    args = parser.parse_args()
    result = run_governance_audit(args.browser)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
