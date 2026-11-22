# TorchCode

To generate questions for import, read [the problem format guide](web/public/problem-import/format.md) and [the example pack](web/public/problem-import/example.json). Use stable keys so repeated imports identify the same questions.

If the TorchCode MCP server is available, use `problem_pack_format`, `preview_problem_pack`, and `import_problem_pack`. The [MCP setup guide](docs/torchcode-mcp.md) shows how to connect it.

The CLI fallback is `python scripts/import_problems.py PATH_TO_PACK.json`. When the user asks to import, add `--apply` and report the added and skipped counts. The script accepts `--url` to target a specific running TorchCode instance.
