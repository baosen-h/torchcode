# TorchCode Quality Evaluation

## Comparable releases

Protocol v2 freezes 25 exercises in `scripts/fixtures/quality-course-v2.json`. Course growth affects content checks without changing the loading dataset. Warm each server route, then use nine independent cache-disabled browser contexts. Measure the first visible body paragraph for a problem. Record timeouts separately and omit the speed index when a load measurement fails.

Match the protocol, dataset digest, device settings, machine, OS, Node, Python, browser, and sample count. For causal claims, alternate baseline and candidate A-B-B-A-A-B on the same machine. Publish each round's P75 and raw samples, plus median and worst relative change. Call a change stable only if all three rounds agree and the change exceeds 10%. Keep older v1 reports as historical data. They lack a frozen load and consistent warm-up.

| Area | Evidence |
| --- | --- |
| Opening speed | Desktop and simulated mobile, library and problem. Report nearest-rank P75 from nine cold loads. The local experience budget is ≤1 s desktop and ≤4 s simulated mobile. |
| Interaction | Run each action five times, except the single mobile-width check. Report success count and the P75 for successful actions. |
| Workflows | Database navigation, changelog exercise navigation, library search, mobile width, draft autosave, test execution, and opening a document. |
| Automation | Replay the fixed pack five times and separately check preview, write, repeated import, invalid-input rejection, and end-to-end success. |
| Course | Audit all exercises for bilingual statements, two bilingual examples, three enabled assertions, and working reference code. Publish failing exercise keys. |

Use the current course to test new interactions, or pass `--frozen-workflows` for a matched interaction dataset. Record the full course digest. Also verify editing, autosave, test execution, and math rendering when changing the problem editor. Real-user LCP, INP, and CLS require separate field data. See [Web Vitals](https://web.dev/articles/vitals).

Plot before/after load values on a shared millisecond axis from zero. Use the nearest comparable release for percentage change. The speed index is 100 times the geometric mean of the four baseline-to-current latency ratios. See the [quality rubric](../web/src/lib/quality-rubric.json) for metric definitions.

## Reproduce a release report

1. Build `web/` with `TORCHCODE_API_URL=http://127.0.0.1:3197`.
2. Install the API dev dependencies and `playwright==1.65.2`, then run `python -m playwright install chromium`.
3. Run `python scripts/measure_quality.py --profile YOUR_RUNNER --output quality-report.json --record`. Use matching profile names and temporary databases for paired runs.
4. Publish `web/src/lib/quality-reports.json` with the release and rebuild with the normal deployment settings. CI also retains the raw candidate report.

## Review an exercise

| Check | How to verify |
| --- | --- |
| Self-contained statement | Derive the first output from the statement alone. Verify definitions, shapes, units, and constraints. |
| Examples | Hand-check two cases, including a boundary that changes the result. Check both languages on the same input. |
| Tests | Try plausible mistakes such as an off-by-one or absent initialization. An enabled test should catch each. |
| Solution | Find the invariant and check boundary and complexity claims. |
| Transfer | Vary a condition and check whether the technique still applies. Record any hints. |

Record pass, fail, or insufficient evidence with the exercise ID and a quote, counterexample, or trace. Review missed returns and states before using style alone as a signal.

Discovery uses observed problem completions, without penalizing unseen exercises or requiring daily quotas. External exercises use reviewed sources and the same multilingual import validation.
