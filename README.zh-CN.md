# TorchCode

[English](README.md) · [在线公开体验](https://demo-torchcode.duckdns.org) · [MIT 许可证](LICENSE)

**一个方便好用、可自由本地自部署的 [TorchCode](https://github.com/duoan/TorchCode) 网页工作台。**  
把 PyTorch 算子练习、自建题库与题集、本地 GPU 实战项目组装、PDF 论文精读批注与 Web AI 提示词整合在同一处，默认深色沉浸体验。

![TorchCode 总览工作台](assets/screenshots/zh-CN/overview.png)

## 在线公开体验

直接访问 **[demo-torchcode.duckdns.org](https://demo-torchcode.duckdns.org)**（默认暗哑深色模式）：

- **精简且完全隔离**：包含 **41 道内置经典 PyTorch 练习** + **5 道配套练习**，并串联为 **`CS336 Assignment 1`** 题集与实战项目；与私人日常站点数据完全物理隔离。
- **可直接运行代码（带人数限流保护）**：支持在浏览器直接修改代码并运行测试（结果仅本地暂存，不覆盖他人数据）；为保证运行流畅度会限制同时在线访客席位，满员时给出友好提示与自动重试。
- **轻量交流与反馈**：点击顶栏「交流与反馈」即可与其他访客交流思路、打卡或留下建议。

公开演示站隔离与部署方案详见 [deploy/public-demo.md](deploy/public-demo.md)。

---

## 核心功能

- **题库与题集**：内置 41 道 PyTorch 算子题，支持双语自定义题目、Markdown + KaTeX 公式、两级主题分类与专题题集进度追踪。
- **聚焦做题工作台**：Monaco Python 编辑器，支持**代码逐行 / 拖选直问 Web AI**（`Alt+Shift+A` 或浮窗胶囊）、「轻松学」直觉引导模式与实时测试结果。
- **实战项目库**：把已做题目串联成可运行的本地 Python / PyTorch 项目（如 `CS336 Assignment 1`），一键导出 `.zip` 或通过本机伴侣在 WSL2 / 本地 GPU 直跑。
- **文档书架与精读** *(自部署私有空间)*：本地管理 PDF、Markdown、Word 与文本资料，支持高亮批注、行内答题区与 Web AI 精读。
- **深浅双主题与视觉资产工坊**：默认暗哑深色 + 清晰日间浅色模式，支持自定义壁纸、字体、品牌色板与轻量氛围动效。

| 题库总览 | 做题工作台 |
| --- | --- |
| ![题库总览](assets/screenshots/zh-CN/library.png) | ![做题工作台](assets/screenshots/zh-CN/test-results.png) |

![CS336 Assignment 1 实战项目展示](assets/screenshots/zh-CN/projects.png)

---

## 快速本地自部署

需要 **Python 3.10+** 与 **Node.js 22+**。

```sh
git clone https://github.com/baosen-h/torchcode.git
cd torchcode

# 1. 创建 Python 环境并安装依赖
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
python -m pip install -r api/requirements.txt torch

# 2. 安装前端依赖
cd web && npm ci && cd ..
```

### 启动

- **Windows**：直接双击根目录 [start_torchcode.bat](start_torchcode.bat)（首次运行自动构建前端并启动前后端）。
- **macOS / Linux / 手动启动**：
  ```sh
  # 终端 1 — 后端 API
  python -m uvicorn api.main:app --host 127.0.0.1 --port 8000

  # 终端 2 — 前端 Web
  cd web && npm run build && npm start -- --hostname 127.0.0.1 --port 3000
  ```
  浏览器打开 **[http://127.0.0.1:3000](http://127.0.0.1:3000)**，个人数据默认保存在本地 `data/library.db`。

题目 JSON 导入规范与 MCP 接入详见 [web/public/problem-import/format.md](web/public/problem-import/format.md) 与 [docs/torchcode-mcp.md](docs/torchcode-mcp.md)。

## 来源与致谢

内置算子题与判题框架基于上游项目 [duoan/TorchCode](https://github.com/duoan/TorchCode)。详见 [NOTICE.md](NOTICE.md)。
