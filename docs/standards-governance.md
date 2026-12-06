# 标准治理与透明发布规范

> 遵循 **定义标准 → 冻结前版 → 实施变更 → 交替实测 → 公开差异 → 封存饱和项**，确保每条进步都可复现、可审计。

## 1. 发布可比性与封存规则

| 规则 | 要求 |
| --- | --- |
| **严格同口径对比** | 仅当协议、数据集、浏览器、机器配置、样本数与 `comparison_id` 完全一致时展示前后差异；缺任一项显示「未比较」 |
| **保留原始样本** | 前后每项指标均保留原始样本；失败请求从成功延迟分布中排除并单独计数，严禁删失败样本造进步 |
| **饱和封存 (`archived`)** | 固定检查满分且无新优化信号时移入 `archived`（保留分数、日期、范围与证据），**严禁静默删除**，同时必须指定更强 `successor` |
| **进步判定** | 每次优化须至少提升 1 个 `active` 指标，或以更强证据的 `successor` 替代 1 个 `archived` 项 |

## 2. 公开与隐私边界

- **必须公开**：标准正文、提示词边界、架构路径、课程练习、数据集 SHA-256、版本比较、环境指纹、通过/失败/未测状态与匿名 token 账本汇总。
- **严格保护**：API 密钥、PAT、账户会话、私人代码、私人笔记、原始模型响应与可回溯个人内容。

## 3. 可复现验收命令

- `python scripts/measure_quality.py --profile windows-local-v2 --comparison-id <ID> --frozen-workflows --record` — 冻结负载交替实测
- `python scripts/check_architecture.py` — 校验架构图、课程练习与 `docs/changes/*.json` 同步
- `python scripts/check_release_evidence.py` — 拦截无前版可比基线的发布
- `python scripts/publish_transparency.py` — 审计封存证据并生成 `web/public/evidence/` 公开产物
