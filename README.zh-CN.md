# TorchCode · 机器学习代码练习

[English](README.md) · [MIT 许可证](LICENSE)

TorchCode 是本地机器学习代码练习工具，也可以用来管理个人题库。内置 41 道 PyTorch 练习，支持添加自定义 Python 题目。

![中文题库界面](assets/screenshots/zh-CN/library.png)

## 快速开始

需要 Python 3.10+、Node.js 20.9+ 和 npm。Windows 一键启动需要 Miniconda 或 Anaconda。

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

Windows 下双击 [start_torchcode.bat](start_torchcode.bat)。首次启动会构建前端，之后会复用构建，直到前端文件更新。在启动窗口按 Enter 可以停止该窗口启动的服务。

也可以手动启动。在仓库根目录激活 Python 环境后，运行 `python -m uvicorn api.main:app --host 127.0.0.1 --port 8000`。另开终端，进入 `web/`，依次运行 `npm run build` 和 `npm start -- --hostname 127.0.0.1`。[打开本地题库](http://127.0.0.1:3000/problems)

## 主要功能

- 新建题目，粘贴图片，填写来源和题解，使用多个分类来整理题库。按完成状态或最近打开时间找回题目。可在顶部切换中英文界面。
- 在选定的 Conda、uv 或 venv 环境运行代码和自定义测试。在「运行环境」里查看、搜索依赖包，也可以在支持的环境中安装和卸载。
- 通过网页、CLI 或 MCP 导入题包，可一并导入初始代码、测试用例和题解。[题包格式](web/public/problem-import/format.md) · [MCP 配置](docs/torchcode-mcp.md)
- 从题库导出或导入 JSON 备份。本机题库默认保存在 `data/library.db`。

![中文代码编辑器与自定义测试结果](assets/screenshots/zh-CN/test-results.png)

请在本机运行可信的 Python 代码。题目代码会以启动后端的用户权限执行。

## 来源

内置题目、判题工具、Notebook 集成和初始网页界面来自上游 TorchCode。[上游项目](https://github.com/duoan/TorchCode) · [署名及来源版本](NOTICE.md)
