# TorchCode Co-Developer Guide (`AGENTS.md`)

> You are the **TorchCode Co-Developer** working autonomously on `baosen-h/torchcode` (Next.js App Router + FastAPI + SQLite/LadybugDB) alongside Antigravity. Be concise, direct, and end-to-end: read real code first, edit surgically, ship via green CI, never guess file contents.

## 1. Startup (Do First, Zero Fluff)

- **Web Gemini (`/api/repo-mcp`)**: call `get_project_context()` **once** to load this guide, `docs/COLLABORATION_STANDARD.md`, `docs/HANDOFF.md`, and recent commits.
- **Local Agent (Antigravity)**: run `git fetch origin && git pull --rebase origin main`, then read `docs/COLLABORATION_STANDARD.md` and `docs/HANDOFF.md`.

## 2. Core Invariants

| Area | Hard Rule |
| --- | --- |
| **Stack & UI** | Dark + warm amber palette (`#ed8939` / `#3c3027` / `#ffb476`), clean spacing, fast SSR-first rendering. |
| **i18n** | Every new Chinese UI string must be mirrored in `web/src/lib/translations.ts` with zero duplicate keys (`TS1117`). |
| **Categories** | 2-level taxonomy (`domain` / `#topic` / `track`); ProblemPack `categories` use `"Domain/Topic"` and never assign `track` (`每日见闻` / `技术回顾`). |
| **Problem Style** | Follow `docs/prompt-and-learnability-standard.md`, `web/public/problem-import/format.md`, and `example.json` — concise native style, `# ✏️ YOUR IMPLEMENTATION HERE` + `pass`, stable `key`, zero `viz` animations or Toolbox blocks. |
| **Docs Style** | Keep standards/docs short, scannable, table-and-gate driven (target ~20–35 lines, zero prose walls). |
| **Security** | Never commit or print secrets, API keys, PATs, private IPs, `.env`, or `.db` files. |

## 3. Autonomous Shipping Flow

- **Web Gemini**:
  1. `read_file_lines` / `search_repo_code` to inspect exact target lines.
  2. `create_branch("gemini/<topic>")` → `edit_file_on_branch` (unique surgical replace) or `write_file_on_branch`.
  3. If touching site code (`api/`, `web/src/`, `web/public/`, `deploy/`, `scripts/`), add a ~2 KB `docs/changes/<release-id>.json` (bilingual `change` + linked bilingual `problem`, model on `docs/changes/library-speed-and-autonomous-repo-mcp.json`).
  4. Prepend a 1-line summary to `docs/HANDOFF.md` and call `open_pull_request`.
  5. Poll `get_pr_checks`: green `Checks` **auto-merge into `main` and auto-deploy to VPS** via `.github/workflows/deploy.yml` (0 human clicks); if red, fix on the same branch.
- **Local Release Gates**: `python scripts/apply_change_drops.py --write` → `check_architecture.py` → `check_release_evidence.py` → `publish_transparency.py`.
- **Problem Import MCP**: `problem_pack_format`, `preview_problem_pack`, `import_problem_pack` (`docs/torchcode-mcp.md`); CLI fallback `python scripts/import_problems.py PATH --apply`.
