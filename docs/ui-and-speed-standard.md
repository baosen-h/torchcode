# UI, Taxonomy, and Speed Standards

Measure the frozen baseline and candidate with the same script and settings.

| Area | Standard IDs | Scope |
| --- | --- | --- |
| Taxonomy | `taxonomy-health`, `library-category-coverage` | Two levels, bilingual labels, zero empty categories |
| Typography and navigation | `ui-typography-readability`, `ui-design-consistency`, `ui-document-ergonomics` | Reading, keyboard navigation, folding panels |
| Speed | `speed-flash-feel`, `library-*`, `problem-*` | Cold-load P75, compression, shortcuts |
| Discovery and delivery | `learning-discovery-flow`, `wishpool-autonomous-loop` | Quota-free discovery and traceable delivery |
| Authoring and tools | `content-learnability-and-prompt`, `visual-assets-cohesion`, `local-companion-utf8` | Multilingual authoring, visual assets, Windows and WSL2 output |
| Data and environment | `db-*`, `ops-disk-headroom`, `env-rationality` | 15-minute RPO, 5-minute RTO, capacity and runtime capabilities |
| Governance | `process-priority-score`, `release-*` | Priority, retirement, and release evidence |

| Check | Acceptance |
| --- | --- |
| Taxonomy | 8–14 top-level domains and reusable topics. Keep source tracks separate, zero empty categories, and 100% bilingual labels. Author with `Domain/Topic`. |
| Typography | Paragraphs ≥15 px with line height ≥1.65. Key controls ≥12 px. Load Inter and JetBrains Mono with swap and a Chinese fallback. |
| Navigation | ≤6 top-level items with a visible header and Ctrl+K response ≤150 ms. Use the shared surface, border, and warm-accent tokens. |
| Documents | Sidebar collapse at 1280 px adds ≥20% reading width. Provide contextual selection actions, SSR, and zero horizontal overflow at 390 px. |
| Speed | Desktop library/problem P75 ≤200/220 ms, mobile ≤1250/1350 ms. Library search gzip ratio ≤0.35 and Ctrl+Enter runs code. |
| Environments | Expose `has_torch` and `has_numpy`. Cache `/api/environments/current` in memory with P95 ≤15 ms. Hide Windows path placeholders on hosted Linux. |

## Page layout

- Give each feature one visible entry per screen and limit the screen to one warm-orange primary action. Open AI and details panels on demand.
- Prefer wide lists with at most six columns. Use compact dates and an em dash for missing values. Reserve narrow cards for visual overviews with two to four columns.
- Move columns with more than 70% blank values and repeated destructive actions into details. Hide auxiliary zero counts and place diagnostics below the main content.
- Use a full-width outer scroll container with a quiet 6 px scrollbar at the browser edge. Constrain width on the inner container.
- Keep titles and primary categories legible. Limit dropdowns to 15 options or use a two-level filter.
