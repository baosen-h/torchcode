# TorchCode Codebase Map

> **Start here if you have zero prior context.** Everything needed to locate entry points, understand boundaries, and make safe changes in under 60 seconds.

## 1. Architecture at a Glance

```
Browser (Next.js 16 App Router) ──► web/src/app/  (SSR + React 19 UI, port 3000/3002)
            │ /api/* rewrite
            ▼
FastAPI Backend                 ──► api/main.py   (REST API + Auth + Sandbox, port 8000/8002)
            ├──► torch_judge/ + templates/ + solutions/   (41 built-in PyTorch exercises & judge)
            ├──► data/*.db                                (SQLite workspaces: primary, members, guest, demo-community)
            └──► scripts/torchcode_local.py               (Optional local WSL2/GPU runner bridge on :4190)
```

## 2. Primary Entry Points

| Purpose | Entry Point | Command |
| --- | --- | --- |
| Start Backend API | `api/main.py` (`create_app`) | `python -m uvicorn api.main:app --host 127.0.0.1 --port 8000` |
| Start Frontend Web | `web/src/app/layout.tsx` | `cd web && npm run dev` (or `npm run build && npm start`) |
| Docker (Full Stack) | `Dockerfile`, `docker/entrypoint.sh` | `docker compose up -d --build` |
| Backend Tests | `api/tests/test_*.py` (incl. `test_fuzz_resilience.py`) | `python scripts/run_backend_tests.py` (or `python -m unittest discover -s api/tests`) |
| Frontend Unit & UI E2E Tests | `web/tests/*.test.cjs`, `scripts/e2e_ui_test.py` | `npm --prefix web run test && python scripts/e2e_ui_test.py` |
| Frontend Lint & Build | `web/package.json` | `npm --prefix web run lint && npm --prefix web run build` |
| Architecture Gate | `scripts/check_architecture.py` | `python scripts/check_architecture.py --base HEAD~1 --head HEAD` |
| Dead Code Guard | `scripts/check_dead_imports.py` | `python scripts/check_dead_imports.py` |
| Local GPU Companion | `scripts/torchcode_local.py` | `python scripts/torchcode_local.py` |
| Wish Pool CLI | `scripts/wish.py` | `python scripts/wish.py next --model <model>` |

## 3. "Where Do I Change X?" Task Lookup

| If you want to change… | Start in these files |
| --- | --- |
| **Top navigation / shell / global styles** | `web/src/components/ui.tsx`, `web/src/app/(workspace)/layout.tsx`, `web/src/app/globals.css` |
| **Overview cockpit (`/`)** | `web/src/app/(workspace)/page.tsx`, `web/src/components/home-cockpit.tsx` |
| **Problem bank (`/problems`)** | `web/src/components/problem-library.tsx`, `api/library.py`, `api/library_view.py` |
| **Coding studio (`/problems/[id]`)** | `web/src/components/task-workspace.tsx`, `web/src/components/workspace-code-editor.tsx`, `web/src/components/problem-annotations.tsx`, `api/custom_runner.py` |
| **Projects & local WSL2 export (`/projects`)** | `web/src/components/projects-library.tsx`, `web/src/components/project-assembler-modal.tsx`, `api/project_export.py`, `api/project_templates.py` |
| **Documents & PDF reader (`/documents`)** | `web/src/components/document-library.tsx`, `web/src/components/document-reader.tsx`, `api/documents.py` |
| **Visual Assets & Brand Editions (`/visual-assets`)** | `web/src/components/visual-assets-studio.tsx`, `web/src/components/visual-brand-catalog.tsx`, `web/src/lib/brand-editions.ts`, `web/src/lib/visual-assets.ts`, `web/src/app/visual-assets.css` |
| **Public Demo & Live Chat Room (`/lounge`)** | `api/demo_hub.py`, `web/src/components/demo-experience.tsx`, `web/src/components/public-lounge-room.tsx`, `web/src/app/lounge.css`, `problem-packs/demo-cs336-assignment1.json` |
| **Auth, Guest Isolation & Sessions** | `api/auth.py`, `web/src/lib/auth-server.ts`, `web/src/lib/api.ts` |
| **Wish Pool (`/wishlist`)** | `api/wishes.py`, `web/src/components/wishlist-board.tsx`, `web/src/components/wish-compose-view.tsx`, `web/src/components/wish-prompt-modal.tsx`, `web/src/lib/wishlist-types.ts`, `scripts/wish.py` |
| **Chinese ↔ English Translations** | `web/src/lib/translations.ts`, `web/src/lib/i18n.tsx` |
| **Production VPS Auto-Deploy** | `.github/workflows/deploy.yml`, `scripts/sync_public_demo_caddy.py`, `deploy/public-demo.md` |

## 4. Directory Index

| Folder | Role | Safe to Edit? |
| --- | --- | --- |
| `api/` | FastAPI routers, SQLite stores, code runner, auth, demo hub, wish pool | Yes — run `api/tests/` after edits |
| `web/src/app/` | Next.js App Router pages & modular domain CSS (`globals.css`, `base-shell.css`, `theme-harborline.css`, `library.css`, `workspace-studio.css`, `documents.css`, `visual-assets.css`, etc.) | Yes — run `lint` & `build` |
| `web/src/components/` | Client UI components (one file per feature surface) | Yes |
| `web/src/lib/` | API client, i18n, visual/brand registries, generated `architecture-map.json` | Yes (auto-folded files via scripts) |
| `web/public/` | Static visual assets (`visuals/`), problem import spec (`problem-import/`), `/llms.txt` | Yes |
| `scripts/` | Build/release gates, DB backup, VPS sync, local companion, Wish CLI | Yes |
| `docs/changes/` | Drop-in bilingual release notes folded into `/architecture` via `apply_change_drops.py` | Add one per release |
| `problem-packs/` | Curated JSON problem packs (`torchcode-from-zero.json`, `demo-cs336-assignment1.json`) | Keep schema valid |
| `templates/`, `solutions/`, `torch_judge/` | **Protected built-in catalog** — parsed at runtime by `api/parser.py` for the 41 built-in exercises | **Do not delete** |

## 5. Mandatory Verification Before Pushing to `main`

1. Add a concise drop-in file under `docs/changes/<id>.json` and run `python scripts/apply_change_drops.py --write && python scripts/publish_transparency.py`.
2. Run backend tests (`python scripts/run_backend_tests.py`) and frontend checks (`npm --prefix web run lint && npm --prefix web run test && npm --prefix web run build && python scripts/e2e_ui_test.py`).
3. Verify `python scripts/check_architecture.py --base <prev_sha> --head HEAD` passes before pushing to `main` (which triggers `.github/workflows/deploy.yml`).
