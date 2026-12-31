"""End-to-end browser UI test suite for TorchCode.

Boots an isolated FastAPI backend (temp SQLite DB) and a built Next.js server,
runs core user-journey assertions in headless Chromium via Playwright, and exits
non-zero on any regression, uncaught pageerror, or 5xx API response.

Usage:
    python scripts/e2e_ui_test.py
    python scripts/e2e_ui_test.py --browser "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB_DIR = ROOT / "web"
LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def detect_browser_executable(explicit: str = "") -> str | None:
    if explicit and Path(explicit).is_file():
        return explicit
    for candidate in (
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ):
        if Path(candidate).is_file():
            return candidate
    return None


def wait_http(url: str, timeout: float = 45.0) -> None:
    deadline = time.time() + timeout
    last_err: Exception | None = None
    while time.time() < deadline:
        try:
            with LOCAL_OPENER.open(url, timeout=2) as resp:
                if resp.status < 500:
                    return
        except Exception as exc:  # noqa: BLE001
            last_err = exc
        time.sleep(0.4)
    raise RuntimeError(f"Timed out waiting for {url}: {last_err}")


def api_request(api_base: str, method: str, path: str, body: bytes | dict | None = None, content_type: str = "application/json") -> dict:
    data: bytes | None = None
    if isinstance(body, dict):
        data = json.dumps(body).encode("utf-8")
    elif isinstance(body, bytes):
        data = body
    req = urllib.request.Request(
        f"{api_base}{path}",
        data=data,
        headers={"Content-Type": content_type} if data is not None else {},
        method=method,
    )
    with LOCAL_OPENER.open(req, timeout=15) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw.strip() else {}


def test_overview_cockpit(page: Page, base_url: str, _api_base: str) -> None:
    page.goto(f"{base_url}/", wait_until="networkidle")
    assert page.locator("h1").first.is_visible(), "Overview hero h1 missing"
    nav_links = page.locator("header nav a").count()
    assert 3 <= nav_links <= 8, f"Unexpected top nav link count: {nav_links}"
    assert page.locator(".home-bento-grid, .cockpit-grid, main").first.is_visible()


def test_problems_bank_and_selection_toolbar(page: Page, base_url: str, _api_base: str) -> None:
    page.goto(f"{base_url}/problems", wait_until="networkidle")
    first_problem = page.locator("a[href^='/problems/']").first
    assert first_problem.is_visible(), "Problem bank did not render problem links"
    first_problem.click()
    page.wait_for_url("**/problems/**", timeout=15000)
    page.wait_for_selector(".annotated-problem-content p", timeout=15000)
    page.wait_for_load_state("networkidle")

    sel = page.evaluate("""() => {
        const p = document.querySelector('.annotated-problem-content p');
        if (!p) return null;
        const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        const node = walker.nextNode();
        if (!node || !node.textContent?.trim()) return null;
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, Math.min(20, node.textContent.length));
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const rect = range.getBoundingClientRect();
        p.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.right, clientY: rect.bottom }));
        return { bottom: rect.bottom, text: selection.toString() };
    }""")
    assert sel and sel["text"].strip(), "Could not select text inside problem statement"

    toolbar = page.locator(".selection-floating-toolbar").first
    toolbar.wait_for(state="visible", timeout=5000)
    assert toolbar.is_visible(), "Unified selection floating toolbar missing on problem page"
    box = toolbar.bounding_box()
    assert box and abs(box["y"] - sel["bottom"]) < 100, f"Problem toolbar far from selection: {box} vs {sel}"
    assert "只问这处" in toolbar.inner_text()

    toolbar.locator("button", has_text="只问这处").click()
    dialog = page.locator("dialog.modal").first
    dialog.wait_for(state="visible", timeout=5000)
    assert dialog.is_visible(), "ProblemWebAiModal did not open from 只问这处"
    dialog.locator("button[aria-label='关闭'], button[aria-label='Close']").first.click()
    dialog.wait_for(state="hidden", timeout=5000)

    # Verify Problem Studio painting (both problem statement & code editor) + SQLite persistence
    page.locator("button[data-problem-draw-toggle='true']").first.click()
    page.wait_for_selector(".problem-drawing-drawer .drawing-panel", timeout=5000)
    auto_text_toggle = page.locator(".problem-drawing-drawer .drawing-smart-toggle", has_text="手写自动纠字").first
    toggled_auto_text = False
    if auto_text_toggle.is_visible() and auto_text_toggle.get_attribute("aria-pressed") == "true":
        auto_text_toggle.click()
        toggled_auto_text = True
        page.wait_for_function(
            "() => Array.from(document.querySelectorAll('.problem-drawing-drawer .drawing-smart-toggle')).find(b => b.textContent?.includes('手写自动纠字'))?.getAttribute('aria-pressed') === 'false'",
            timeout=5000,
        )
    try:
        prob_svg = page.locator(".problem-paint-surface svg.page-drawing-overlay.is-interactive").first.bounding_box()
        code_svg = page.locator(".editor-container svg.page-drawing-overlay.is-interactive").first.bounding_box()
        assert prob_svg and prob_svg["width"] > 100, f"Problem painting overlay missing: {prob_svg}"
        assert code_svg and code_svg["width"] > 100, f"Code editor painting overlay missing: {code_svg}"

        # Draw on left problem statement & right code editor and wait deterministically for PUT /drawings
        with page.expect_response(
            lambda r: "/drawings" in r.url and r.request.method == "PUT" and r.status < 300,
            timeout=10000,
        ):
            px0, py0 = prob_svg["x"] + 60, max(prob_svg["y"] + 160, 220)
            page.mouse.move(px0, py0)
            page.mouse.down()
            for dx, dy in [(40, 12), (90, -8), (140, 14)]:
                page.mouse.move(px0 + dx, py0 + dy, steps=2)
            page.mouse.up()

            cx0, cy0 = code_svg["x"] + 80, code_svg["y"] + 140
            page.mouse.move(cx0, cy0)
            page.mouse.down()
            for dx, dy in [(45, 20), (95, 10), (145, 32)]:
                page.mouse.move(cx0 + dx, cy0 + dy, steps=2)
            page.mouse.up()

        assert page.locator(".problem-paint-surface svg.page-drawing-overlay path").count() >= 1, "Problem stroke missing"
        assert page.locator(".editor-container svg.page-drawing-overlay path").count() >= 1, "Code stroke missing"
    finally:
        if toggled_auto_text:
            btn = page.locator(".problem-drawing-drawer .drawing-smart-toggle", has_text="手写自动纠字").first
            if btn.is_visible() and btn.get_attribute("aria-pressed") == "false":
                btn.click()
                page.wait_for_function(
                    "() => Array.from(document.querySelectorAll('.problem-drawing-drawer .drawing-smart-toggle')).find(b => b.textContent?.includes('手写自动纠字'))?.getAttribute('aria-pressed') === 'true'",
                    timeout=5000,
                )

    # Reload and verify both strokes persisted in SQLite
    page.reload(wait_until="networkidle")
    page.wait_for_selector(".problem-paint-surface svg.page-drawing-overlay path", timeout=10000)
    page.wait_for_selector(".editor-container svg.page-drawing-overlay path", timeout=10000)


def test_documents_selection_and_focused_webai(page: Page, base_url: str, api_base: str) -> None:
    md_bytes = (
        "# E2E Triton Kernel Notes\n\n"
        "Triton compiles Python-like block programs directly into efficient PTX kernels for NVIDIA GPUs.\n\n"
        "Each program instance operates on a tile of rows and writes scalar outputs back to HBM.\n"
    ).encode("utf-8")
    api_request(api_base, "POST", "/api/documents?name=e2e-triton-notes.md", md_bytes, "text/markdown")

    page.goto(f"{base_url}/documents", wait_until="networkidle")
    page.locator("text=e2e-triton-notes").first.click()
    page.wait_for_selector(".document-paper p", timeout=10000)

    sel = page.evaluate("""() => {
        const p = document.querySelector('.document-paper p');
        if (!p || !p.firstChild) return null;
        const range = document.createRange();
        range.setStart(p.firstChild, 0);
        range.setEnd(p.firstChild, Math.min(54, p.firstChild.textContent.length));
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const rect = range.getBoundingClientRect();
        p.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.right, clientY: rect.bottom }));
        return { bottom: rect.bottom, text: selection.toString() };
    }""")
    assert sel and "Triton compiles" in sel["text"]

    toolbar = page.locator(".selection-floating-toolbar").first
    toolbar.wait_for(state="visible", timeout=5000)
    assert toolbar.is_visible(), "Unified selection toolbar did not appear in Document Reader"
    box = toolbar.bounding_box()
    text = toolbar.inner_text()
    assert box and abs(box["y"] - sel["bottom"]) < 100, f"Document toolbar not near selection: {box} vs {sel}"
    assert "只问这处" in text, f"Missing 只问这处 in document toolbar: {text}"
    assert "选段建项目" not in text, f"Legacy 选段建项目 should not be in document selection toolbar: {text}"

    toolbar.locator("button", has_text="只问这处").click()
    dialog = page.locator("dialog.modal").first
    dialog.wait_for(state="visible", timeout=5000)
    assert dialog.is_visible(), "DocumentWebAiModal did not open"
    quote = page.locator(".doc-ai-focus-quote").first.inner_text()
    assert "Triton compiles" in quote
    page.locator(".doc-webai-prompt-details summary").first.click()
    prompt = page.locator(".doc-webai-prompt-pre").first.inner_text()
    assert "# 单段精准讲解" in prompt
    assert "紧邻上下文" in prompt
    dialog.locator("button[aria-label='关闭'], button[aria-label='Close']").first.click()
    dialog.wait_for(state="hidden", timeout=5000)

    # Verify switching to English switches generated Web AI .md prompt to 100% English
    page.evaluate("window.localStorage.setItem('torchcode_language', 'en')")
    page.reload(wait_until="networkidle")
    page.locator("text=e2e-triton-notes").first.click()
    page.wait_for_selector(".document-paper p", timeout=10000)
    page.evaluate("""() => {
        const p = document.querySelector('.document-paper p');
        if (!p || !p.firstChild) return;
        const range = document.createRange();
        range.setStart(p.firstChild, 0);
        range.setEnd(p.firstChild, Math.min(54, p.firstChild.textContent.length));
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const rect = range.getBoundingClientRect();
        p.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.right, clientY: rect.bottom }));
    }""")
    en_toolbar = page.locator(".selection-floating-toolbar").first
    en_toolbar.wait_for(state="visible", timeout=5000)
    assert "Ask only this" in en_toolbar.inner_text()
    en_toolbar.locator("button", has_text="Ask only this").click()
    summary = page.locator(".doc-webai-prompt-details summary").first
    summary.wait_for(state="visible", timeout=5000)
    summary.click()
    en_prompt = page.locator(".doc-webai-prompt-pre").first.inner_text()
    assert "# Focused Passage Explanation" in en_prompt, f"Expected EN focused prompt, got: {en_prompt[:120]}"
    assert "回答原则" not in en_prompt and "单段精准" not in en_prompt, f"Chinese leaked into EN prompt: {en_prompt[:160]}"
    page.evaluate("window.localStorage.setItem('torchcode_language', 'zh-CN')")


def test_wishlist_long_feedback_paste_back(page: Page, base_url: str, api_base: str) -> None:
    created = api_request(
        api_base,
        "POST",
        "/api/wishes",
        {"title": "E2E 长回复体验反馈测试", "spec_md": "初始说明", "scope": "ui", "priority": 2, "status": "ready"},
    )
    wid = created["created_wish_id"]
    api_request(api_base, "POST", f"/api/wishes/{wid}/done", {"merged": True, "note": "首版上线"})

    page.goto(f"{base_url}/wishlist", wait_until="networkidle")
    page.locator("button.wishlist-commit-main", has_text="E2E 长回复体验反馈测试").first.click()

    # 1. Verify "问 Web AI 解读" on Agent delivery note opens unified Web AI modal (.tc-seg-switch)
    explain_btn = page.locator("button.wishlist-reply-explain-btn", has_text="问 Web AI 解读").first
    explain_btn.wait_for(state="visible", timeout=5000)
    explain_btn.click()
    page.locator("dialog.modal .doc-webai-prompt-details summary").first.click()
    explain_pre = page.locator(".doc-webai-prompt-pre").first
    explain_pre.wait_for(state="visible", timeout=5000)
    explain_prompt = explain_pre.inner_text()
    assert "帮我解读 Agent 这次做了什么" in explain_prompt and "首版上线" in explain_prompt, f"Unexpected explain prompt: {explain_prompt[:180]}"
    # Switch to unified 图解模式 inside WishPromptModal and verify visual style picker + live diagram prompt
    page.locator("dialog.modal .tc-seg-switch button", has_text="图解模式").first.click()
    page.locator(".webai-visual-card", has_text="极简信息图").first.wait_for(state="visible", timeout=5000)
    page.locator(".webai-visual-card", has_text="极简信息图").first.click()
    page.wait_for_function(
        "() => (document.querySelector('.doc-webai-prompt-pre')?.textContent || '').includes('图解模式要求') && (document.querySelector('.doc-webai-prompt-pre')?.textContent || '').includes('极简现代科技信息图风')",
        timeout=5000,
    )
    page.locator("dialog.modal button[aria-label='关闭'], dialog.modal button[aria-label='Close']").first.click()
    page.locator("dialog.modal").first.wait_for(state="hidden", timeout=5000)

    # 2. Verify highlighting text in Agent delivery note shows unified SelectionFloatingToolbar ("只问这处")
    page.evaluate("""() => {
        const el = document.querySelector('.wishlist-delivery-note');
        if (!el || !el.firstChild) return;
        const range = document.createRange();
        range.setStart(el.firstChild, 0);
        range.setEnd(el.firstChild, el.firstChild.textContent.length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        const rect = range.getBoundingClientRect();
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: rect.right, clientY: rect.bottom }));
    }""")
    sel_pill = page.locator(".selection-floating-toolbar .selection-ask-btn", has_text="只问这处").first
    sel_pill.wait_for(state="visible", timeout=5000)
    sel_pill.click()
    quote_box = page.locator(".doc-ai-focus-card .doc-ai-focus-quote").first
    quote_box.wait_for(state="visible", timeout=5000)
    assert "首版上线" in quote_box.inner_text()
    page.locator("dialog.modal button[aria-label='关闭'], dialog.modal button[aria-label='Close']").first.click()
    page.locator("dialog.modal").first.wait_for(state="hidden", timeout=5000)

    # 3. Verify "问 Web AI 完善想法" refine mode + long feedback paste-back still works cleanly
    ask_btn = page.locator("button", has_text="问 Web AI 完善想法").first
    ask_btn.wait_for(state="visible", timeout=5000)
    ask_btn.click()
    apply_ta = page.locator(".doc-webai-inline-box textarea").first
    apply_ta.wait_for(state="visible", timeout=5000)

    long_reply = "Web AI 整理后的体验反馈：\n" + ("界面响应流畅、长文本回填无截断报错。" * 280)
    assert len(long_reply) > 4500
    apply_ta.fill(long_reply)
    page.locator(".doc-webai-inline-box button", has_text="回填到体验反馈框").first.click()
    page.wait_for_function(
        "(expectedLen) => (document.querySelector('textarea.wishlist-feedback-input')?.value || '').length === expectedLen",
        arg=len(long_reply.strip()),
        timeout=5000,
    )

    fb_val = page.locator("textarea.wishlist-feedback-input").first.input_value()
    assert len(fb_val) == len(long_reply.strip())
    with page.expect_response(
        lambda r: f"/api/wishes/{wid}/feedback" in r.url and r.request.method == "POST" and r.status < 300,
        timeout=10000,
    ):
        page.locator("button", has_text="提交反馈并交给 Agent").first.click()
    page.locator(".wishlist-feedback-entry").first.wait_for(state="visible", timeout=5000)
    assert page.locator(".wishlist-feedback-entry").count() >= 1, "Submitted feedback round not rendered"


def test_brand_editions_fonts_and_i18n(page: Page, base_url: str, _api_base: str) -> None:
    page.goto(f"{base_url}/visual-assets", wait_until="networkidle")
    page.locator("button, [role='tab']", has_text="品牌整套").first.click()
    claude_btn = page.locator("button", has_text="Claude").first
    claude_btn.wait_for(state="visible", timeout=5000)
    claude_btn.click()
    apply_btn = page.locator("button", has_text="一键切换整站").first
    apply_btn.wait_for(state="visible", timeout=5000)
    apply_btn.click()
    page.wait_for_function("() => document.documentElement.dataset.brandEdition === 'claude'", timeout=5000)

    page.goto(f"{base_url}/", wait_until="networkidle")
    fonts = page.evaluate("""() => ({
        edition: document.documentElement.dataset.brandEdition || '',
        bodyFont: getComputedStyle(document.body).fontFamily,
        h1Font: getComputedStyle(document.querySelector('h1')).fontFamily,
    })""")
    assert fonts["edition"] == "claude", f"Claude edition did not stick: {fonts}"
    assert "ZCOOL" not in fonts["bodyFont"] and "ZCOOL" not in fonts["h1Font"], f"Unexpected ZCOOL font: {fonts}"
    assert "Newsreader" in fonts["h1Font"], f"Expected Newsreader serif on Claude h1: {fonts}"

    # Verify Visual Assets Studio uses direct category tabs (no "全部" dump) + convenient bottom category pager
    page.goto(f"{base_url}/visual-assets", wait_until="networkidle")
    page.locator("button.visual-studio-tab", has_text="组件与色板").first.click()
    page.wait_for_selector(".visual-ui-card", timeout=5000)
    assert page.locator(".visual-filter-pill", has_text=re.compile(r"^全部")).count() == 0, "UI Craft tab should not render '全部' pill"
    assert page.locator(".visual-pager").count() == 1, "UI Craft tab should render bottom category switcher"
    page.locator(".visual-pager button.visual-pager-btn", has_text="下一页").first.click()
    page.wait_for_function("() => document.querySelectorAll('.visual-ui-card').length === 6", timeout=5000)
    assert page.locator(".visual-ui-card").count() == 6, "Bottom '下一页' should advance cleanly to Brand Accent Palettes (6 cards)"

    page.locator("button.visual-studio-tab", has_text="字体资产").first.click()
    page.wait_for_selector(".visual-font-card", timeout=5000)
    assert page.locator(".visual-font-card").count() == 9, "Expected all 9 UI fonts visible at once"
    assert page.locator(".visual-pager").count() == 1, "Fonts tab should render bottom category switcher"
    page.locator(".visual-pager button.visual-pager-btn", has_text="下一页").first.click()
    page.wait_for_function("() => document.querySelectorAll('.visual-font-card').length === 6", timeout=5000)
    assert page.locator(".visual-font-card").count() == 6, "Bottom '下一页' should switch directly to Code Monospace fonts (6 cards)"

    # Verify instant zero-dependency ZH -> EN -> ZH switch via language menu
    lang_btn = page.locator("header button:has(.header-lang-icon)").first
    if lang_btn.is_visible():
        try:
            lang_btn.click()
            en_item = page.locator("[role='menuitem']", has_text="English").first
            en_item.wait_for(state="visible", timeout=5000)
            en_item.click()
            en_item.wait_for(state="detached", timeout=5000)
            page.wait_for_function("() => document.documentElement.lang === 'en'", timeout=5000)
            assert page.evaluate("document.documentElement.lang") == "en"
        finally:
            lang_btn.click()
            zh_item = page.locator("[role='menuitem']", has_text="中文").first
            zh_item.wait_for(state="visible", timeout=5000)
            zh_item.click()
            page.wait_for_function("() => document.documentElement.lang === 'zh-CN'", timeout=5000)


def build_two_page_sample_pdf() -> bytes:
    """Build a minimal valid 2-page PDF with real selectable text AND a link/citation annotation below page 1 midpoint."""
    streams = [
        b"BT /F1 18 Tf 72 680 Td (Page 1 Top Paragraph About Triton Kernels) Tj 0 -460 Td (Page 1 Bottom Paragraph Below Answer Gap [1]) Tj ET",
        b"BT /F1 18 Tf 72 720 Td (Page 2 Header Content Must Never Be Blocked) Tj ET",
    ]
    objects: list[bytes] = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R /Annots [8 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(streams[0])} >>\nstream\n".encode("ascii") + streams[0] + b"\nendstream",
        f"<< /Length {len(streams[1])} >>\nstream\n".encode("ascii") + streams[1] + b"\nendstream",
        b"<< /Type /Annot /Subtype /Link /Rect [392 214 432 238] /Border [0 0 1] /C [0 1 0] /Dest [4 0 R /Fit] >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode("ascii"))
        out.extend(obj)
        out.extend(b"\nendobj\n")
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii"))
    return bytes(out)


def test_pdf_answer_area_no_overlap_and_selectable(page: Page, base_url: str, api_base: str) -> None:
    pdf_bytes = build_two_page_sample_pdf()
    api_request(api_base, "POST", "/api/documents?name=e2e-splice-check.pdf", pdf_bytes, "application/pdf")

    page.goto(f"{base_url}/documents", wait_until="networkidle")
    page.locator("text=e2e-splice-check").first.click()
    page.wait_for_selector(".pdfViewer .page[data-page-number='1'] .textLayer span", state="attached", timeout=20000)
    page.wait_for_selector(".pdfViewer .page[data-page-number='2']", state="attached", timeout=15000)
    page.wait_for_selector(".pdfViewer .page[data-page-number='1'] .annotationLayer section.linkAnnotation", state="attached", timeout=10000)

    # Insert an Answer Area in the middle of Page 1
    page.locator("button.reader-tool-btn", has_text="答题区").first.click()
    split_btn = page.locator("button", has_text="页中立即切开").first
    split_btn.wait_for(state="visible", timeout=5000)
    split_btn.click()
    page.wait_for_function(
        """() => {
            const p1 = document.querySelector('.pdfViewer .page[data-page-number="1"]');
            const underlay = document.querySelector('.pdf-splice-underlay-box');
            const link = p1?.querySelector('.annotationLayer section.linkAnnotation');
            return Boolean(p1?.classList.contains('is-spliced-page') && underlay && link && link.style.translate);
        }""",
        timeout=10000,
    )

    metrics = page.evaluate("""() => {
        const p1 = document.querySelector('.pdfViewer .page[data-page-number="1"]');
        const p2 = document.querySelector('.pdfViewer .page[data-page-number="2"]');
        const underlay = document.querySelector('.pdf-splice-underlay-box');
        const spans = Array.from(p1.querySelectorAll('.textLayer span')).map(s => ({
            text: s.textContent,
            translate: s.style.translate,
            top: s.getBoundingClientRect().top,
        }));
        const linkAnnot = p1.querySelector('.annotationLayer section.linkAnnotation');
        const linkInfo = linkAnnot ? {
            translate: linkAnnot.style.translate,
            top: linkAnnot.getBoundingClientRect().top,
        } : null;
        const uRect = underlay.getBoundingClientRect();
        const p2Rect = p2.getBoundingClientRect();
        const p1Z = Number(getComputedStyle(document.querySelector('.pdfViewer')).zIndex || 0);
        const uZ = Number(getComputedStyle(document.querySelector('.pdf-splice-underlay-stage')).zIndex || 0);
        return {
            underlayBottom: uRect.bottom,
            page2Top: p2Rect.top,
            gapBetweenPages: p2Rect.top - uRect.bottom,
            isSplicedClass: p1.classList.contains('is-spliced-page'),
            viewerAboveUnderlay: p1Z > uZ,
            spans,
            linkInfo,
        };
    }""")
    assert metrics["isSplicedClass"], f"Page 1 missing is-spliced-page class: {metrics}"
    assert metrics["viewerAboveUnderlay"], f"TextLayer viewer should be above splice underlay: {metrics}"
    assert metrics["gapBetweenPages"] >= 10, f"Spliced page 1 overlapped page 2! {metrics}"
    bottom_span = next((s for s in metrics["spans"] if "Bottom Paragraph" in (s["text"] or "")), None)
    assert bottom_span and bottom_span["translate"], f"Text span below answer gap was not shifted: {metrics['spans']}"
    link_info = metrics["linkInfo"]
    assert link_info and link_info["translate"], f"PDF citation/link annotation below answer gap was not shifted: {link_info}"
    assert abs(link_info["top"] - bottom_span["top"]) < 28, f"Citation box stayed misaligned from shifted text: link={link_info}, span={bottom_span}"

    # Verify Answer Area typography & color picker (font family, font size, text color)
    page.locator(".pdf-gap-empty-hint").first.click()
    ta = page.locator(".pdf-gap-textarea").first
    ta.wait_for(state="visible", timeout=5000)
    ta.fill("triton.cdiv(n_rows, BLOCK_SIZE)")
    page.locator(".pdf-gap-typo-trigger").first.click()
    mono_btn = page.locator(".pdf-gap-typo-seg button", has_text="等宽").first
    mono_btn.wait_for(state="visible", timeout=5000)
    mono_btn.click()
    page.locator(".pdf-gap-size-pills button", has_text="20").first.click()
    page.locator(".pdf-gap-color-swatch[title='暖橙']").first.click()
    page.wait_for_function(
        "() => { const el = document.querySelector('.pdf-gap-textarea'); return el && getComputedStyle(el).fontSize === '20px' && getComputedStyle(el).color === 'rgb(245, 158, 11)'; }",
        timeout=5000,
    )
    ta_style = page.evaluate("""() => {
        const el = document.querySelector('.pdf-gap-textarea');
        const cs = getComputedStyle(el);
        return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, color: cs.color };
    }""")
    assert "JetBrains Mono" in ta_style["fontFamily"] or "monospace" in ta_style["fontFamily"], f"Mono font not applied: {ta_style}"
    assert ta_style["fontSize"] == "20px", f"Font size 20px not applied: {ta_style}"
    assert ta_style["color"] == "rgb(245, 158, 11)", f"Amber color not applied: {ta_style}"

    # Verify Smart Ink (1eurofilter + fit-curve + perfect-freehand) AND Handwriting Auto-Correct
    page.route(
        "**/api/documents/handwriting/recognize",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            body='{"candidates":["W","w","M"],"engine":"mock-hwr"}',
        ),
    )
    page.locator("button.reader-tool-btn", has_text="涂鸦").first.click()
    page.wait_for_selector(".drawing-smart-toggle.is-active", timeout=5000)
    svg_box = page.locator("svg.page-drawing-overlay.is-interactive").first.bounding_box()
    assert svg_box and svg_box["width"] > 100, f"Drawing overlay missing: {svg_box}"
    # Draw a crooked hand-drawn 'w' across the page
    w_pts = [
        (0.28, 0.44), (0.31, 0.50), (0.34, 0.56), (0.37, 0.58),
        (0.41, 0.51), (0.44, 0.47), (0.48, 0.53), (0.52, 0.55),
        (0.56, 0.51), (0.61, 0.43), (0.65, 0.39),
    ]
    page.mouse.move(svg_box["x"] + svg_box["width"] * w_pts[0][0], svg_box["y"] + svg_box["height"] * w_pts[0][1])
    page.mouse.down()
    for nx, ny in w_pts[1:]:
        page.mouse.move(svg_box["x"] + svg_box["width"] * nx, svg_box["y"] + svg_box["height"] * ny, steps=2)
    page.mouse.up()
    page.wait_for_selector("svg.page-drawing-overlay path[stroke='none'][fill='#3b82f6']", timeout=5000)
    calligraphy_count = page.locator("svg.page-drawing-overlay path[stroke='none'][fill='#3b82f6']").count()
    assert calligraphy_count >= 1, "Expected perfect-freehand filled calligraphic path after Smart Ink stroke"
    # Wait for HWR auto-correct to convert the messy 'w' into a crisp glyph + floating candidate bar
    page.wait_for_selector("svg.page-drawing-overlay text[data-hwr-glyph='W']", timeout=5000)
    page.wait_for_selector(".hwr-candidate-bar", timeout=3000)
    # Toggle Inline Suggest Toolbar OFF and back ON to verify instant hide/show
    page.locator("button[data-toggle-candidate-bar='true']").first.click()
    page.locator(".hwr-candidate-bar").wait_for(state="detached", timeout=5000)
    assert page.locator(".hwr-candidate-bar").count() == 0, "Inline suggest toolbar should hide when toggled OFF"
    page.locator("button[data-toggle-candidate-bar='true']").first.click()
    page.wait_for_selector(".hwr-candidate-bar", timeout=3000)
    # Switch candidate W -> w (case-sensitive exact match) and verify live update, then restore raw calligraphic ink
    page.locator(".hwr-candidate-btn", has_text=re.compile(r"^w$")).first.click()
    page.wait_for_selector("svg.page-drawing-overlay text[data-hwr-glyph='w']", timeout=3000)
    page.locator(".hwr-candidate-restore").first.click()
    page.wait_for_selector("svg.page-drawing-overlay path[stroke='none'][fill='#3b82f6']", timeout=5000)
    assert page.locator("svg.page-drawing-overlay path[stroke='none'][fill='#3b82f6']").count() >= 1, "Restore should bring back calligraphic stroke"
    page.unroute("**/api/documents/handwriting/recognize")

    # Verify painting in the PDF side margin (outside the PDF page rectangle)
    margin_info = page.evaluate("""() => {
        const svg = document.querySelector('svg.page-drawing-overlay.is-interactive');
        const box = document.querySelector('.pdf-drawing-page-box');
        if (!svg || !box) return null;
        return {
            marginLeft: Number(svg.getAttribute('data-margin-left') || 0),
            marginRight: Number(svg.getAttribute('data-margin-right') || 0),
            pageRect: box.getBoundingClientRect().toJSON(),
            svgRect: svg.getBoundingClientRect().toJSON(),
        };
    }""")
    assert margin_info and margin_info["marginRight"] > 40, f"Expected side margin painting area > 40px: {margin_info}"
    # Draw a vertical margin note stroke strictly to the right of the PDF page edge (clamped inside visible viewport)
    right_x = margin_info["pageRect"]["right"] + min(45, margin_info["marginRight"] * 0.5)
    top_y = max(margin_info["pageRect"]["top"] + 120, 200)
    page.mouse.move(right_x, top_y)
    page.mouse.down()
    for dy in (18, 36, 54, 72, 90):
        page.mouse.move(right_x + (dy % 12), top_y + dy, steps=2)
    page.mouse.up()
    page.wait_for_function(
        """(pageRight) => {
            const paths = Array.from(document.querySelectorAll('svg.page-drawing-overlay path[fill="#3b82f6"]'));
            return paths.some(p => p.getBoundingClientRect().right > pageRight + 8);
        }""",
        arg=margin_info["pageRect"]["right"],
        timeout=5000,
    )



def test_lounge_and_architecture_pages(page: Page, base_url: str, _api_base: str) -> None:
    for route in ("/lounge", "/architecture", "/projects", "/study-plans"):
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        assert page.locator("main").first.is_visible(), f"{route} failed to render <main>"


def test_production_readiness_standards(page: Page, base_url: str, api_base: str) -> None:
    # 1. OWASP HTTP security headers on both Web & API + no X-Powered-By leak
    web_resp = page.goto(f"{base_url}/", wait_until="networkidle")
    assert web_resp is not None and web_resp.status == 200
    web_headers = {k.lower(): v for k, v in web_resp.headers.items()}
    assert "x-powered-by" not in web_headers, f"Leaked x-powered-by header: {web_headers.get('x-powered-by')}"
    for key, expected in (
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "SAMEORIGIN"),
        ("referrer-policy", "strict-origin-when-cross-origin"),
        ("permissions-policy", "camera=(), microphone=(), geolocation=()"),
    ):
        assert web_headers.get(key) == expected, f"Web header {key} mismatch: {web_headers.get(key)!r}"

    with urllib.request.urlopen(f"{api_base}/api/health", timeout=5) as api_res:
        api_headers = {k.lower(): v for k, v in api_res.headers.items()}
    for key, expected in (
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "SAMEORIGIN"),
        ("referrer-policy", "strict-origin-when-cross-origin"),
        ("permissions-policy", "camera=(), microphone=(), geolocation=()"),
    ):
        assert api_headers.get(key) == expected, f"API header {key} mismatch: {api_headers.get(key)!r}"

    # 2. Branded 404 resilience screen + PWA manifest & robots.txt discovery endpoints
    not_found_resp = page.goto(f"{base_url}/nonexistent-e2e-404-route", wait_until="networkidle")
    assert not_found_resp is not None and not_found_resp.status == 404
    assert page.locator("main.resilience-page").is_visible(), "Missing branded 404 resilience page"
    assert page.locator(".resilience-actions a[href='/']").is_visible(), "Missing home recovery CTA on 404 page"

    with urllib.request.urlopen(f"{base_url}/manifest.webmanifest", timeout=5) as m_res:
        assert m_res.status == 200
        manifest_data = json.loads(m_res.read().decode("utf-8"))
        assert manifest_data.get("name") == "TorchCode"
    with urllib.request.urlopen(f"{base_url}/robots.txt", timeout=5) as r_res:
        assert r_res.status == 200
        robots_txt = r_res.read().decode("utf-8")
        assert "Disallow: /api/" in robots_txt

    # 3. Unique route <title>, WCAG 2.2 AA skip link, target sizes >= 24px, DOM budget <= 1500, zero broken images
    checked_routes = [
        ("/", "总览"),
        ("/problems", "题库"),
        ("/study-plans", "题集"),
        ("/projects", "项目库"),
        ("/wishlist", "许愿池"),
        ("/architecture", "网站架构"),
        ("/categories", "分类管理"),
    ]
    for route, expected_title_part in checked_routes:
        page.goto(f"{base_url}{route}", wait_until="networkidle")
        title = page.title()
        assert expected_title_part in title and "TorchCode" in title, f"Unexpected title on {route}: {title!r}"
        audit = page.evaluate("""() => {
            const hasSkipLink = Boolean(document.querySelector('a.skip-link[href="#main-content"]'));
            const hasMain = Boolean(document.querySelector('main'));
            const domNodes = document.querySelectorAll('*').length;
            const brokenImgs = Array.from(document.querySelectorAll('img')).filter(i => i.complete && i.naturalWidth === 0).length;
            const unnamedBtns = Array.from(document.querySelectorAll('button, a[href]')).filter(el => {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) return false;
                const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
                return !label;
            }).length;
            const tinyTargets = [];
            for (const el of document.querySelectorAll('button, a[href]')) {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue;
                if (r.width < 24 || r.height < 24) {
                    if (getComputedStyle(el).display !== 'inline') {
                        tinyTargets.push({ cls: String(el.className || '').slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) });
                    }
                }
            }
            const overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
            return { hasSkipLink, hasMain, domNodes, brokenImgs, unnamedBtns, tinyTargets, overflowX };
        }""")
        assert audit["hasSkipLink"], f"{route} missing WCAG skip link"
        assert audit["hasMain"], f"{route} missing <main> landmark"
        assert audit["brokenImgs"] == 0, f"{route} has broken images"
        assert audit["unnamedBtns"] == 0, f"{route} has unnamed buttons/links"
        assert not audit["overflowX"], f"{route} has desktop horizontal overflow"
        assert len(audit["tinyTargets"]) == 0, f"{route} has <24px WCAG targets: {audit['tinyTargets'][:5]}"
        if route == "/architecture":
            assert audit["domNodes"] <= 1500, f"/architecture exceeded Lighthouse 1500 DOM budget: {audit['domNodes']}"

    # 4. Google Core Web Vitals CLS (< 0.10) gate on interactive workspace routes
    cls_ctx = page.context.browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-CN")
    cls_ctx.add_init_script("""
        window.__tcCls = 0;
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                if (!entry.hadRecentInput) window.__tcCls += entry.value;
            }
        }).observe({ type: 'layout-shift', buffered: true });
    """)
    try:
        cls_page = cls_ctx.new_page()
        for cls_route in ("/", "/problems", "/problems/relu", "/visual-assets", "/environments"):
            cls_page.goto(f"{base_url}{cls_route}", wait_until="networkidle")
            cls_page.evaluate(
                "() => (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))"
            )
            cls_val = cls_page.evaluate("() => Number((window.__tcCls || 0).toFixed(4))")
            assert cls_val < 0.10, f"Core Web Vitals CLS regression on {cls_route}: {cls_val} (threshold < 0.10)"
    finally:
        cls_ctx.close()

    # 5. Mobile 390px viewport overflow check (restore 1600x960 afterwards)
    try:
        page.set_viewport_size({"width": 390, "height": 844})
        for route in ("/", "/problems", "/projects", "/wishlist"):
            page.goto(f"{base_url}{route}", wait_until="networkidle")
            mobile_overflow = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth + 1")
            assert not mobile_overflow, f"{route} has horizontal overflow at 390px mobile width"
    finally:
        page.set_viewport_size({"width": 1600, "height": 960})


def test_problem_studio_painting_persistence(page: Page, base_url: str, _api_base: str) -> None:
    page.goto(f"{base_url}/problems/relu", wait_until="networkidle")
    page.wait_for_selector("[data-problem-draw-toggle='true']", timeout=10000)

    # Verify left tabs are NOT clipped horizontally on desktop split pane
    first_tab_box = page.locator(".workspace-tabs > button").first.bounding_box()
    assert first_tab_box and first_tab_box["x"] >= 0, f"First problem tab clipped off-screen: {first_tab_box}"

    # Open Smart-Ink drawing drawer from top workspace toolbar
    draw_toggle = page.locator("[data-problem-draw-toggle='true']")
    draw_toggle.click()
    page.wait_for_selector(".problem-drawing-drawer .drawing-panel", timeout=5000)

    # Temporarily disable HWR auto-text so freehand strokes stay deterministic vectors
    auto_text_btn = page.locator(".problem-drawing-drawer .drawing-panel button").filter(has_text="自动纠字").first
    toggled_auto_text = False
    if auto_text_btn.is_visible() and auto_text_btn.get_attribute("aria-pressed") == "true":
        auto_text_btn.click()
        toggled_auto_text = True

    try:
        # Paint strokes on problem statement & code editor, waiting deterministically for debounced PUT /drawings
        with page.expect_response(
            lambda r: "/api/tasks/relu/drawings" in r.url and r.request.method == "PUT" and r.status < 300,
            timeout=10000,
        ):
            left_box = page.locator(".problem-paint-surface svg.page-drawing-overlay").bounding_box()
            assert left_box and left_box["width"] > 200 and left_box["height"] > 200, f"Invalid left paint box: {left_box}"
            lx, ly = left_box["x"] + 90, left_box["y"] + 130
            page.mouse.move(lx, ly)
            page.mouse.down()
            for dx in (28, 60, 95, 130):
                page.mouse.move(lx + dx, ly + (dx % 18), steps=2)
            page.mouse.up()

            code_box = page.locator(".editor-container svg.page-drawing-overlay").bounding_box()
            assert code_box and code_box["width"] > 200 and code_box["height"] > 200, f"Invalid code paint box: {code_box}"
            cx, cy = code_box["x"] + 80, code_box["y"] + 120
            page.mouse.move(cx, cy)
            page.mouse.down()
            for dx in (26, 56, 88, 120):
                page.mouse.move(cx + dx, cy + (dx % 14), steps=2)
            page.mouse.up()

        page.wait_for_selector(".problem-draw-badge", timeout=5000)
        badge_count = int(page.locator(".problem-draw-badge").inner_text().strip())
        assert badge_count >= 2, f"Expected >= 2 strokes across problem + code, got {badge_count}"

        # Reload page and verify strokes persist from SQLite
        page.reload(wait_until="networkidle")
        page.wait_for_selector(".problem-draw-badge", timeout=8000)
        persisted_count = int(page.locator(".problem-draw-badge").inner_text().strip())
        assert persisted_count >= 2, f"Expected >= 2 persisted strokes after reload, got {persisted_count}"
        assert page.locator(".problem-paint-surface svg.page-drawing-overlay path").count() >= 1
        assert page.locator(".editor-container svg.page-drawing-overlay path").count() >= 1

        # Verify Show / Hide toggle hides overlays without deleting strokes
        vis_btn = page.locator("[data-problem-draw-visibility='true']")
        assert vis_btn.is_visible(), "Expected Show/Hide sketch toggle when strokes exist"
        vis_btn.click()
        assert page.locator(".problem-paint-surface svg.page-drawing-overlay").count() == 0
        assert page.locator(".editor-container svg.page-drawing-overlay").count() == 0
        vis_btn.click()
        assert page.locator(".problem-paint-surface svg.page-drawing-overlay path").count() >= 1
        assert page.locator(".editor-container svg.page-drawing-overlay path").count() >= 1

        # Clean up via Clear button and wait deterministically for cleared PUT /drawings
        page.locator("[data-problem-draw-toggle='true']").click()
        page.wait_for_selector(".problem-drawing-drawer .drawing-clear-btn", timeout=5000)
        with page.expect_response(
            lambda r: "/api/tasks/relu/drawings" in r.url and r.request.method == "PUT" and r.status < 300,
            timeout=10000,
        ):
            page.locator(".problem-drawing-drawer .drawing-clear-btn").click()
    finally:
        if toggled_auto_text:
            if not page.locator(".problem-drawing-drawer .drawing-panel").is_visible():
                page.locator("[data-problem-draw-toggle='true']").click()
            btn = page.locator(".problem-drawing-drawer .drawing-panel button").filter(has_text="自动纠字").first
            if btn.is_visible() and btn.get_attribute("aria-pressed") == "false":
                btn.click()


def test_editor_ask_selection_language(page: Page, base_url: str, _api_base: str) -> None:
    route = f"{base_url}/problems/relu"
    page.goto(route)
    try:
        page.evaluate("localStorage.setItem('torchcode_language', 'en')")
        page.reload()
        editor_lines = page.locator(".workspace-code-editor-host .view-lines")
        editor_lines.click()
        page.keyboard.press("Control+Home")
        page.keyboard.press("Shift+End")
        button = page.locator(".editor-ask-floating")
        expect(button).to_have_text("Ask only L1")

        page.keyboard.press("Control+Home")
        page.keyboard.press("Shift+ArrowDown")
        page.keyboard.press("Shift+End")
        expect(button).to_have_text("Ask only L1–2")
        button.click()
        focus = page.locator(".problem-ai-focus-card")
        expect(focus.locator(".problem-ai-focus-source")).to_contain_text("L1–2")
        expect(focus.locator(".problem-ai-focus-quote")).to_have_text("import torch\nimport torch.nn as nn", use_inner_text=True)

        page.evaluate("localStorage.setItem('torchcode_language', 'zh-CN')")
        page.reload()
        editor_lines.click()
        page.keyboard.press("Control+Home")
        page.keyboard.press("Shift+End")
        expect(button).to_have_text("只问 L1")
    finally:
        page.evaluate("localStorage.setItem('torchcode_language', 'zh-CN')")


TESTS = [
    ("overview_cockpit", test_overview_cockpit),
    ("problems_selection_toolbar", test_problems_bank_and_selection_toolbar),
    ("editor_ask_selection_language", test_editor_ask_selection_language),
    ("problem_studio_painting_persistence", test_problem_studio_painting_persistence),
    ("documents_focused_webai", test_documents_selection_and_focused_webai),
    ("pdf_answer_area_splice_layout_and_selection", test_pdf_answer_area_no_overlap_and_selectable),
    ("wishlist_long_feedback_paste", test_wishlist_long_feedback_paste_back),
    ("brand_editions_and_i18n", test_brand_editions_fonts_and_i18n),
    ("lounge_and_core_routes", test_lounge_and_architecture_pages),
    ("production_readiness_standards", test_production_readiness_standards),
]


def main() -> int:
    parser = argparse.ArgumentParser(description="Run TorchCode Playwright UI E2E tests.")
    parser.add_argument("--api-port", type=int, default=3197)
    parser.add_argument("--web-port", type=int, default=3198)
    parser.add_argument("--browser", default="", help="Optional Chrome/Chromium executable path")
    parser.add_argument("--base-url", default="", help="Use an already-running web URL instead of booting servers")
    parser.add_argument("--api-url", default="", help="Use an already-running API URL")
    args = parser.parse_args()

    api_proc: subprocess.Popen | None = None
    web_proc: subprocess.Popen | None = None
    tmp_dir: str | None = None

    try:
        if args.base_url and args.api_url:
            base_url = args.base_url.rstrip("/")
            api_base = args.api_url.rstrip("/")
        else:
            if not (WEB_DIR / ".next" / "BUILD_ID").is_file():
                raise RuntimeError("Missing web/.next build output. Run `npm --prefix web run build` first.")
            tmp_dir = tempfile.mkdtemp(prefix="torchcode_e2e_")
            db_path = Path(tmp_dir) / "e2e.db"
            api_base = f"http://127.0.0.1:{args.api_port}"
            base_url = f"http://127.0.0.1:{args.web_port}"

            env_api = os.environ.copy()
            env_api["PYTHONUTF8"] = "1"
            env_api["TORCHCODE_DB_PATH"] = str(db_path)
            env_api["NO_PROXY"] = "127.0.0.1,localhost"
            api_proc = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", str(args.api_port)],
                cwd=str(ROOT),
                env=env_api,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            env_web = os.environ.copy()
            env_web["TORCHCODE_API_URL"] = api_base
            env_web["PORT"] = str(args.web_port)
            env_web["HOSTNAME"] = "127.0.0.1"
            next_bin = WEB_DIR / "node_modules" / "next" / "dist" / "bin" / "next"
            web_proc = subprocess.Popen(
                ["node", str(next_bin), "start", "-p", str(args.web_port), "-H", "127.0.0.1"],
                cwd=str(WEB_DIR),
                env=env_web,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            wait_http(f"{api_base}/api/health")
            wait_http(f"{base_url}/")

        executable = detect_browser_executable(args.browser)
        started_all = time.perf_counter()
        failures: list[str] = []

        with sync_playwright() as p:
            launch_kwargs = {"executable_path": executable} if executable else {}
            browser = p.chromium.launch(**launch_kwargs)
            context = browser.new_context(
                viewport={"width": 1600, "height": 960},
                locale="zh-CN",
            )
            context.add_init_script(
                "if (!window.localStorage.getItem('torchcode_language')) { "
                "window.localStorage.setItem('torchcode_language', 'zh-CN'); }"
            )
            page = context.new_page()

            page_errors: list[str] = []
            server_5xx: list[str] = []
            page.on("pageerror", lambda err: page_errors.append(str(err)))
            page.on(
                "response",
                lambda resp: server_5xx.append(f"{resp.status} {resp.url}") if resp.status >= 500 else None,
            )

            for name, fn in TESTS:
                t0 = time.perf_counter()
                page_errors.clear()
                server_5xx.clear()
                try:
                    fn(page, base_url, api_base)
                    if page_errors:
                        raise AssertionError(f"Uncaught pageerror(s): {page_errors}")
                    if server_5xx:
                        raise AssertionError(f"HTTP 5xx response(s): {server_5xx}")
                    print(f"  PASS  {name} ({time.perf_counter() - t0:.2f}s)")
                except Exception as exc:  # noqa: BLE001
                    failures.append(f"{name}: {exc}")
                    print(f"  FAIL  {name} ({time.perf_counter() - t0:.2f}s) -> {exc}", file=sys.stderr)

            browser.close()

        elapsed = time.perf_counter() - started_all
        print(f"\nE2E summary: {len(TESTS) - len(failures)}/{len(TESTS)} passed in {elapsed:.2f}s")
        return 1 if failures else 0
    finally:
        for proc in (web_proc, api_proc):
            if proc is not None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except Exception:  # noqa: BLE001
                    proc.kill()
        if tmp_dir:
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
