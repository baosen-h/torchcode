# TorchCode

When collaborating across Antigravity and Web AI (e.g., Gemini via GitHub Remote MCP), always follow [the collaboration & release standard](docs/COLLABORATION_STANDARD.md) and read [the shared handoff log](docs/HANDOFF.md) first before making changes. Before finishing any production release, you MUST update the web update log (`web/src/lib/architecture-map.json` + linked course exercise + measured release report + `publish_transparency.py`), update `docs/HANDOFF.md`, and push to GitHub.

To generate questions for import, read [the problem format guide](web/public/problem-import/format.md) and [the example pack](web/public/problem-import/example.json). Use stable keys so repeated imports identify the same questions.

If the TorchCode MCP server is available, use `problem_pack_format`, `preview_problem_pack`, and `import_problem_pack`. The [MCP setup guide](docs/torchcode-mcp.md) shows how to connect it.

The CLI fallback is `python scripts/import_problems.py PATH_TO_PACK.json`. When the user asks to import, add `--apply` and report the added and skipped counts. The script accepts `--url` to target a specific running TorchCode instance.

## Keep the architecture and the course in sync

When changing site code, deployment, or the TorchCode course pack, add or update a bilingual entry in
[the shared architecture map](web/src/lib/architecture-map.json). Explain which part changed and the
technical decision worth learning from. Add a bilingual exercise with examples and tests to
[the course pack](problem-packs/torchcode-from-zero.json) and link its key and stable imported ID from
the change entry. The architecture page shows the change history, while the course shows its exercises.
Update the affected node and source path when the architecture changes.
Run `python scripts/check_architecture.py` locally to validate the map.

For release measurement, follow [the quality evaluation guide](docs/quality-evaluation.md).
Keep the report with its architecture change so the release measurement link opens the recorded values.

Every implementation release must include a measured previous/current comparison with a shared comparison ID,
frozen workload and matching environment. Run `python scripts/check_release_evidence.py` before activation.
Maintain the standards registry and generated public evidence with `python scripts/publish_transparency.py`.
Archive saturated checks with dated evidence and a successor; do not reuse archived pass rates as optimization scores.
