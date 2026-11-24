# TorchCode

[English](README.md) · [MIT 许可证](LICENSE)

TorchCode 用于练习机器学习代码和管理题库，内置 PyTorch 练习，支持自定义题目、代码测试、进度记录、题包导入导出，以及用 AI 出题、排序分类和整理双语题目标题。

测试网站：[demo-torchcode.duckdns.org](https://demo-torchcode.duckdns.org/problems)

![TorchCode 中文题库](assets/screenshots/zh-CN/library.png)

## 安装

需要 Python 3.10+、Node.js 20.9+ 和 npm。Windows 可安装 Miniconda 或 Anaconda，然后运行：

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

## 来源

内置题目、判题工具、Notebook 集成和初始网页界面来自上游 TorchCode。[上游项目](https://github.com/duoan/TorchCode) · [署名及来源版本](NOTICE.md)
