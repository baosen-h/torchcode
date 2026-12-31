# Standards Governance and Transparent Releases

Define the standard, freeze the baseline, implement the change, measure both versions in alternating order, publish the comparison, and retire saturated checks.

## Comparison and retirement

| Rule | Requirement |
| --- | --- |
| Compare like for like | Match the protocol, dataset, browser, machine, sample size, and `comparison_id`. Otherwise show the results without a comparison. |
| Keep raw evidence | Retain raw samples for both versions. Count failures separately from successful-request latencies. |
| Retire saturated checks | Archive a fixed check when it consistently scores full marks and offers no further signal. Preserve scores, date, scope, and evidence, and identify a stronger successor. |
| Judge progress | Improve at least one active metric or replace a retired check with a successor supported by stronger evidence. |

## Disclosure and privacy

- Publish standards, prompt boundaries, architecture paths, course exercises, dataset SHA-256, environment details, release comparisons, pass/fail/unmeasured states, and anonymous token totals.
- Protect API keys, personal access tokens, account sessions, private code and notes, raw model responses, and identifiable content.

## Reproduction commands

- `python scripts/measure_quality.py --profile windows-local-v2 --comparison-id <ID> --frozen-workflows --record` measures the frozen workload.
- `python scripts/check_architecture.py` checks the architecture map, course, and change records.
- `python scripts/check_release_evidence.py` checks for a comparable baseline.
- `python scripts/publish_transparency.py` validates retirement evidence and regenerates `web/public/evidence/`.
