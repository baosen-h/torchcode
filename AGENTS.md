# TorchCode

## 1. Cross-Agent Collaboration (Antigravity ↔ Web Gemini)

- Always read [docs/COLLABORATION_STANDARD.md](docs/COLLABORATION_STANDARD.md) and [docs/HANDOFF.md](docs/HANDOFF.md) first; local agents run `git pull` before editing.
- Cloud agents (Web Gemini via `/api/repo-mcp`): read with `read_file_lines`, edit surgically on `gemini/<topic>` with `edit_file_on_branch` / `write_file_on_branch`, prepend to `docs/HANDOFF.md`, and call `open_pull_request`. Green `gemini/*` PRs auto-merge and auto-deploy to VPS via `.github/workflows/deploy.yml`.
- Never commit secrets, tokens, private IPs, or `.db` files.

## 2. Architecture, Changelog & Release Gates

- When changing site code, deployment, or the course pack, add a lightweight ~2 KB drop-in file `docs/changes/<release-id>.json` (bilingual `change` + linked bilingual `problem`, see `docs/changes/library-speed-and-autonomous-repo-mcp.json`), or fold via `python scripts/apply_change_drops.py --write`.
- Validate before release:
  - `python scripts/check_architecture.py` (supports `docs/changes/*.json` drops automatically)
  - `python scripts/check_release_evidence.py` (matched before/after `comparison_id` in `web/src/lib/quality-reports.json` + `docs/reports/<release>-YYYYMMDD.json`; see [docs/quality-evaluation.md](docs/quality-evaluation.md))
  - `python scripts/publish_transparency.py` (refreshes `web/public/evidence/`)

## 3. Problem Authoring & Import

- Follow [docs/prompt-and-learnability-standard.md](docs/prompt-and-learnability-standard.md), [web/public/problem-import/format.md](web/public/problem-import/format.md), and [web/public/problem-import/example.json](web/public/problem-import/example.json).
- Use stable `key`s, native built-in style, and 2-level categories (`"Domain/Topic"`, excluding track tags like `每日见闻`).
- Problem import MCP tools: `problem_pack_format`, `preview_problem_pack`, `import_problem_pack` ([docs/torchcode-mcp.md](docs/torchcode-mcp.md)); CLI fallback: `python scripts/import_problems.py PATH_TO_PACK.json --apply`.
