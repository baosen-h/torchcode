# AI Engineering Priorities

Use the same scoring policy for implementation, operations, and experience changes. The live audit produces the work queue.

$$\text{Priority} = 40 \times \text{Severity} + 25 \times \text{Impact} + 20 \times \text{Leverage} + 15 \times \text{Safety}$$

Score each factor from 0 to 1. Severity ranges from 1.0 for blocked or high-risk paths through 0.6 for degraded core flows and 0.3 for improvements to 0.1 for cosmetic changes. Impact measures daily workflow coverage, leverage measures lasting reuse, and safety measures backup, test, and rollback options.

| Priority | Score | Action |
| --- | --- | --- |
| P0 | ≥80 | Fix, verify, and release before new work. |
| P1 | 60–79 | Complete this iteration with comparable before/after measurements. |
| P2 | 40–59 | Schedule after P0 and P1. |
| Backlog | <40 | Defer to preserve maintenance capacity. |

| Standard | Measure | Target |
| --- | --- | --- |
| `ai-interactive-reliability` | Seven-day interactive AI success and truncation. Record zero calls for key-free Web AI. | ≥95% success and zero truncation |
| `wishpool-autonomous-loop` | Claim, implementation, CI, deployment, feedback, and concurrency controls. | Fully traceable |
| `library-category-coverage` | Categorized problems divided by all problems. | ≥95% |
| `ops-disk-headroom` | Free space divided by capacity. | ≥25%. Retire old releases at P0 below 15%. |
| `ui-viewport-and-clarity` | Seven core routes at 390 px and the /problems top actions. | Zero horizontal overflow and ≤3 actions |
| `learning-discovery-flow` | Unexplored topics and quota-free discovery copy. | ≥30 topics and no overdue or quota counts |

Mark retired features as archived, give a retirement date and evidence, and link the replacement. Keep historical source documents in `docs/archive/`. Give every `*-time` metric a P75 limit in milliseconds.
