# TorchCode

[简体中文](README.zh-CN.md) · [Live Demo](https://demo-torchcode.duckdns.org) · [MIT License](LICENSE)

**A convenient, self-hostable web workspace for [TorchCode](https://github.com/duoan/TorchCode).**  
Practice PyTorch operators, organize custom problems and study plans, assemble solved modules into runnable local GPU projects, and read/annotate PDF papers in one dark-first workspace.

![TorchCode Overview Dashboard](assets/screenshots/en/overview.png)

## Live Public Demo

Try the live workspace directly at **[demo-torchcode.duckdns.org](https://demo-torchcode.duckdns.org)** (dark mode by default):

- **Curated & Isolated**: Includes all **41 built-in TorchCode PyTorch exercises** plus **5 curated modules** paired with the **`CS336 Assignment 1`** study plan and project. Completely isolated from any private data.
- **Runnable Sandbox with Visitor Cap**: Edit code and run tests right in your browser (ephemeral per visitor — never overwrites shared state). Concurrent visitor slots are capped to keep execution smooth; if full, retry automatically or self-host locally in minutes.
- **Community Lounge & Feedback**: Use **Lounge & Feedback** in the top bar to share thoughts, check in on exercises, or leave feedback.

See [deploy/public-demo.md](deploy/public-demo.md) for the isolated VPS deployment guide.

---

## Highlights

- **Problem Bank & Study Plans**: 41 built-in PyTorch exercises + unlimited custom bilingual problems with Markdown, KaTeX math, structured examples, and 2-level topic categories.
- **Focused Coding Workbench**: Monaco Python editor, line-by-line & selection **Ask Web AI** (`Alt+Shift+A` / floating pill), Intuition guided learning mode, and instant test feedback.
- **Runnable Lab Projects**: Link solved problems into a runnable Python/PyTorch project (e.g. `CS336 Assignment 1`), export as a `.zip`, or run directly on your local GPU / WSL2 via the Local Companion bridge.
- **Document Bookshelf & Reader** *(self-hosted)*: Store PDF, Markdown, Word, and text files locally with highlighting, inline answer blocks, and Web AI study prompts.
- **Dark & Daylight Themes + Visual Studio**: Default matte dark workspace with a crisp daylight twin, plus customizable wallpapers, fonts, palettes, and subtle effects.

| Problem Bank | Coding Workbench |
| --- | --- |
| ![Problem Bank](assets/screenshots/en/library.png) | ![Coding Workbench](assets/screenshots/en/test-results.png) |

![CS336 Assignment 1 Project Showcase](assets/screenshots/en/projects.png)

---

## Quick Start (Self-Host Locally)

### Option 1: 1-Click Local AI Setup (Zero Friction)

Copy and paste this prompt directly into your local AI coding agent (**Antigravity / Claude Code / Codex / Cursor**):

```text
Clone https://github.com/baosen-h/torchcode.git and set up TorchCode locally for me:
- If Docker is installed, run `docker compose up -d --build` (slim CPU PyTorch + Next.js on port 3000).
- Otherwise create a Python 3.11 venv, install CPU PyTorch (`--index-url https://download.pytorch.org/whl/cpu`) + `api/requirements.txt`, run `npm ci && npm run build` in `web/`, and start API (8000) + Web (3000).
- Verify http://127.0.0.1:3000 and /api/health return 200 OK, then give me the URL.
```

### Option 2: Lightweight Docker (CPU PyTorch, Single Container)

```sh
git clone https://github.com/baosen-h/torchcode.git
cd torchcode
docker compose up -d --build
```

Open **[http://127.0.0.1:3000](http://127.0.0.1:3000)**. Your SQLite library is persisted in `./data/library.db`.

### Option 3: Manual Local Run

Requires **Python 3.10+** and **Node.js 22+**.

```sh
git clone https://github.com/baosen-h/torchcode.git
cd torchcode

python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
python -m pip install -r api/requirements.txt
cd web && npm ci && cd ..
```

- **Windows**: double-click [start_torchcode.bat](start_torchcode.bat).
- **macOS / Linux**: run `python -m uvicorn api.main:app --host 127.0.0.1 --port 8000`, and in `web/` run `npm run build && npm start -- --hostname 127.0.0.1 --port 3000`.

For problem pack JSON specs and MCP setup, see [web/public/problem-import/format.md](web/public/problem-import/format.md) and [docs/torchcode-mcp.md](docs/torchcode-mcp.md).

## Credits

Built on top of the original TorchCode exercises and judge by [duoan/TorchCode](https://github.com/duoan/TorchCode). See [NOTICE.md](NOTICE.md).
