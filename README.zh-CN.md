# TorchCode

[English](README.md) · [MIT 许可证](LICENSE)

TorchCode 用于练习机器学习代码和管理题库，内置 PyTorch 练习，支持自定义题目、代码测试、进度记录、题包导入导出，以及用 AI 出题、整理题库和配置运行环境。文档库可保存 PDF、Word、Markdown 和文本，支持缩放、目录和阅读进度。

> **设计总则 · 简短清晰（Short & Clear）**
> 1 屏 1 焦点 · 最多 1 个暖橙主按钮 · 宽幅清爽列表（`<= 6` 列）优于窄卡片堆砌 · 统一深色平面 `PageShell` + 贴右 `6px` 隐形滚动条 · AI 与详情按需展开 · SSR 极速直出。详见 [AGENTS.md](AGENTS.md) 与 [docs/ui-and-speed-standard.md](docs/ui-and-speed-standard.md)。

测试网站：[demo-torchcode.duckdns.org](https://demo-torchcode.duckdns.org/problems)

![TorchCode 中文题库](assets/screenshots/zh-CN/library.png)

## 安装

需要 Python 3.10+、Node.js 22.13+ 和 npm。Windows 可安装 Miniconda 或 Anaconda，然后运行：

```sh
git clone https://github.com/baosen-h/torchcode.git
cd torchcode
conda create -n torchcode python=3.11 pip -y
conda activate torchcode
python -m pip install -r api/requirements.txt torch
cd web
npm ci
```

Windows 双击项目根目录的 `start_torchcode.bat` 启动。其他系统可在项目根目录运行 `python -m uvicorn api.main:app --host 127.0.0.1 --port 8000`，再进入 `web/` 运行 `npm run build` 和 `npm start -- --hostname 127.0.0.1`。

运行环境页可以创建不依赖 Conda 的独立 Python 环境，也可以让 AI 分析某道题的依赖，确认后新建环境或安装到已有环境。在线部署时操作的是服务器环境，仅站点所有者可管理。

文档按账号单独存储，单份最大 30 MB，每个文档库最多 500 MB。旧版 `.doc` 的在线预览需要服务器安装 LibreOffice（或通过 `TORCHCODE_LIBREOFFICE` 指定程序路径）；未安装时仍可保存和下载原件。文档保存在对应账号的 SQLite 数据库中，不包含在题库 JSON 备份里；完整备份请同时备份数据库文件。

PDF 使用浏览器内置阅读器，支持连续滚动、缩放和选中文字后按 Ctrl+C 复制；扫描图片型 PDF 需要先进行文字识别。Word、Markdown 和文本采用站内排版，并保存阅读位置和字号。

## 来源

内置题目、判题工具、Notebook 集成和初始网页界面来自上游 TorchCode。[上游项目](https://github.com/duoan/TorchCode) · [署名及来源版本](NOTICE.md)
