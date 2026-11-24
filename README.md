# TorchCode

[简体中文](README.zh-CN.md) · [MIT License](LICENSE)

TorchCode is a local workspace for practicing machine learning code and keeping a personal problem library. It includes 41 PyTorch exercises and supports custom Python problems.

Test the read-only demo at [demo-torchcode.duckdns.org](https://demo-torchcode.duckdns.org/problems).

![TorchCode problem library in English](assets/screenshots/en/library.png)

## Quick start

Install Python 3.10+, Node.js 20.9+, and npm. The Windows launcher uses Miniconda or Anaconda.

```sh
git clone https://github.com/baosen-h/torchcode.git
cd torchcode
conda create -n torchcode python=3.11 pip -y
conda activate torchcode
python -m pip install -r api/requirements.txt torch
cd web
npm ci
cd ..
```

On Windows, double-click [start_torchcode.bat](start_torchcode.bat). The first launch builds the frontend. Later launches reuse the build until the frontend changes. Press Enter in the launcher to stop the services it started.

For manual startup, run `python -m uvicorn api.main:app --host 127.0.0.1 --port 8000` from the repository root with the Python environment active. In a second terminal, run `npm run build` and `npm start -- --hostname 127.0.0.1` from `web/`. Open [the local problem library](http://127.0.0.1:3000/problems).

## What you can do

- Create and organize problems with Markdown, images, source links, and multiple categories. Save solutions and track completed or recently opened problems. Switch between English and Chinese from the header.
- Run Python code and custom tests in a selected Conda, uv, or venv environment. The Environments page supports listing, searching, installing, and uninstalling packages in supported environments.
- Import problem packs through the browser, CLI, or MCP. Packs can include starter code, tests, and reference solutions. [Problem pack format](web/public/problem-import/format.md) · [MCP setup](docs/torchcode-mcp.md)
- Generate practice problems, order categories, and organize bilingual problem titles with a connected model.
- Export or restore a JSON backup from the library. Your local library is stored in `data/library.db` by default.

![Python editor and custom test results in English](assets/screenshots/en/test-results.png)

Run trusted Python code locally. Exercise code runs with the backend user's permissions.

## Credits

The original exercises, judge, notebook integration, and initial web interface come from upstream TorchCode. [Upstream project](https://github.com/duoan/TorchCode) · [Attribution and source revision](NOTICE.md)
