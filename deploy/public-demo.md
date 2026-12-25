# TorchCode Public Demo Deployment & Isolation Plan

This document specifies how the public showcase (`https://demo-torchcode.duckdns.org`) runs in complete isolation from the private daily workspace (`https://torchcode.duckdns.org`).

## 1. Strict Data Isolation

| Store / Surface | Private Daily Site | Public Demo (`TORCHCODE_GUEST_ORIGIN`) |
| --- | --- | --- |
| Primary DB | `/var/lib/torchcode/library.db` | `/var/lib/torchcode/library.guest.db` (auto-seeded from `problem-packs/demo-cs336-assignment1.json`) |
| Community Lounge DB | Not exposed | `/var/lib/torchcode/library.demo-community.db` (isolated `demo_messages` table, max 200 rows) |
| Problems | All built-in + private custom problems | **41** built-in original TorchCode problems + **5** CS336 Assignment 1 modules (**46** total) |
| Study Plans & Projects | All personal plans & projects | **1** Study Plan (`CS336 Assignment 1`) + **1** Project (`CS336 Assignment 1`) |
| Personal Documents | Private PDFs & annotations | Hidden (`0` documents, nav link hidden) |
| Wish Pool (`/wishlist`) | Owner-only | Hidden & blocked (`403 Forbidden` on `/api/wishes*`) |
| Architecture Page | Full diagram + Recent Implementation Changes | Clean interactive architecture diagram only (Recent Changes hidden) |
| Default Theme | Dark (`data-theme="dark"`) | Dark (`data-theme="dark"`) |

## 2. Controlled Code Execution & Visitor Capacity Gate

Public visitors can edit code locally (browser `localStorage` only — never mutating `.guest.db`) and run real tests against `POST /api/submit/{task_id}` inside a bounded CPU sandbox:

- **`TORCHCODE_GUEST_ORIGIN=https://demo-torchcode.duckdns.org`** — enables guest isolation on the demo hostname.
- **`TORCHCODE_DEMO_MAX_VISITORS=50`** — caps active concurrent visitor slots (persistent browser `localStorage` visitor ID + sliding 2-minute TTL via `POST /api/demo/presence` heartbeat). When full, new visitors see a clear capacity-full notice with auto-retry countdown and a self-hosting link.
- **`TORCHCODE_DEMO_MAX_RUNS=2`** — caps simultaneous code-execution workers across demo visitors, with a strict 12-second wall-clock timeout per run.
- **Immutable shared DB**: Guest `POST /api/submit/*` never writes `progress`, `custom_tasks`, `documents`, or `learning_events` to `.guest.db`; all write endpoints outside `/api/submit/*`, `/api/demo/presence`, and `/api/demo/messages` return `403 Forbidden`.

## 3. VPS Environment Variables

Ensure both the API (`torchcode-account-api`) and Web (`torchcode-account-web`) systemd units include:

```ini
Environment=TORCHCODE_AUTH_ORIGIN=https://torchcode.duckdns.org
Environment=TORCHCODE_GUEST_ORIGIN=https://demo-torchcode.duckdns.org
Environment=TORCHCODE_DEMO_MAX_VISITORS=50
Environment=TORCHCODE_DEMO_MAX_RUNS=2
```

And in `/etc/caddy/Caddyfile`, point `demo-torchcode.duckdns.org` to the same Next.js frontend port (`127.0.0.1:3002`) so the public demo stays automatically upgraded on every deploy while keeping `library.guest.db` strictly isolated from `library.db`.
