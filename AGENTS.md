# TorchCode (`AGENTS.md`)

> Concise engineering & release contract for `baosen-h/torchcode` (Next.js App Router + FastAPI + SQLite/LadybugDB).

## 1. Core Invariants

| Area | Hard Rule |
| --- | --- |
| **Stack & UI** | Dark + warm amber (`#ed8939` / `#3c3027` / `#ffb476`), SSR-first, and **Short & Clear UI** (`docs/ui-and-speed-standard.md` §3): top nav `<= 6`, tables `<= 5` cols, zero duplicate CTAs, zero >70%-blank/repeated-delete cols, lists over narrow card soup, selects `<= 15` items. |
| **i18n** | Mirror every new Chinese UI string in `web/src/lib/translations.ts` with zero duplicate keys (`TS1117`). |
| **Categories** | 2-level taxonomy (`domain` / `#topic` / `track`); ProblemPack `categories` use `"Domain/Topic"` and never assign `track` (`每日见闻` / `技术回顾`). |
| **Problem Style** | Follow [docs/prompt-and-learnability-standard.md](docs/prompt-and-learnability-standard.md), [web/public/problem-import/format.md](web/public/problem-import/format.md), and [web/public/problem-import/example.json](web/public/problem-import/example.json) — native concise style, `# ✏️ YOUR IMPLEMENTATION HERE` + `pass`, stable `key`, zero `viz` animations or Toolbox blocks. |
| **Docs Style** | Keep standards/docs short, scannable, table-and-gate driven (~20–35 lines, zero prose walls). |
| **Security** | Never commit or output secrets, API keys, PATs, private IPs, `.env`, or `.db` files. |

## 2. Architecture, Changelog & Release Gates

- When changing site code, deployment, or the course pack, add a ~2 KB drop-in file `docs/changes/<release-id>.json` (bilingual `change` + linked bilingual `problem`) and fold via `python scripts/apply_change_drops.py --write`.
- Validate before pushing to `main` (green `Checks` auto-deploy to VPS via `.github/workflows/deploy.yml`):
  - `python scripts/check_architecture.py`
  - `python scripts/check_release_evidence.py` (matched before/after `comparison_id` in `web/src/lib/quality-reports.json` + `docs/reports/<release>-YYYYMMDD.json`; see [docs/quality-evaluation.md](docs/quality-evaluation.md))
  - `python scripts/publish_transparency.py` (refreshes `web/public/evidence/`)
- Problem import MCP tools: `problem_pack_format`, `preview_problem_pack`, `import_problem_pack` ([docs/torchcode-mcp.md](docs/torchcode-mcp.md)); CLI fallback `python scripts/import_problems.py PATH --apply`.
