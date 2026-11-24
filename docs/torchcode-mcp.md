# 用 MCP 连接 TorchCode

## 通过网站连接

在题库打开「出题助手与 MCP → MCP 接入」，选择「仅预览」或「预览和导入」，生成令牌并复制配置。客户端需支持 Streamable HTTP 和自定义请求头。令牌有效期为 90 天，可在同一页撤销。

在「AI 出题」中选择 DeepSeek 或 NewAPI，填入 API Key。NewAPI 还需要公网 HTTPS Base URL，例如 `https://gateway.example/v1`。如果网关配置是 `wire_api = "responses"`，接口协议选择 Responses。点「测试连接并获取模型」后，在列表中搜索并选中模型。连接成功的 Key 加密保存在当前站点。生成后检查题包，再确认导入。模型返回错误时，可以展开「查看原始返回」。

站点迁移时，若需要保留已保存的模型连接，请一并迁移 SQLite 数据库和旁边的 `.model-credentials.key` 文件，限制该文件的读取权限。通过网页导出的题库备份只包含练习数据。

如果站点由 Caddy 的 Basic Auth 保护，先将精确的 `/api/mcp/` 路由直接转发到 FastAPI，使它能收到 MCP 的 Bearer 令牌。其他网站路由继续经 Basic Auth 保护。对 `/api/problem-agent` 下的管理路由，代理须在通过站点验证后覆盖设置 `X-TorchCode-Environment-Token`。后端使用 `TORCHCODE_ENVIRONMENT_PROXY_TOKEN` 校验该值，并用 `TORCHCODE_ENVIRONMENT_PUBLIC_ORIGIN` 校验网站来源。

使用邮箱登录时，网站的管理路由校验所有者会话。保留 `/api/mcp/` 的直连转发和 Bearer 令牌，同时将该站点设为 `TORCHCODE_ENVIRONMENT_PUBLIC_ORIGIN`，以便 MCP 验证主机和来源。

## 本机 stdio

让 TorchCode 保持运行，并在装有 uv 的电脑上执行这条命令。把路径换成自己的仓库路径，然后新开一段 Codex 会话。

```powershell
codex mcp add torchcode -- uv run --script "C:/projects/torchcode/scripts/torchcode_mcp.py"
```

其他支持 MCP stdio 的客户端也可以配置同一个入口。将 JSON 合并到客户端的 MCP 配置里。

```json
{
  "mcpServers": {
    "torchcode": {
      "command": "uv",
      "args": ["run", "--script", "C:/projects/torchcode/scripts/torchcode_mcp.py"]
    }
  }
}
```

| 工具 | 用途 |
|---|---|
| `problem_pack_format` | 获取格式指南、JSON Schema 和可用的示例 |
| `preview_problem_pack` | 检查文件内容和重复题目，返回预览 |
| `import_problem_pack` | 按用户要求添加题目，返回题号和跳过数量 |

可以对 Agent 说「把这份材料变成三道练习，每道代码题带初始代码和可运行的测试。先用 TorchCode MCP 预览，再导入。」

MCP 默认连接 `http://127.0.0.1:3000`。如果本机用了其他端口，在 MCP 进程的环境变量里设置 `TORCHCODE_MCP_URL`。首次启动时 uv 会安装 MCP SDK。

在普通网页 AI 中，可以直接粘贴题库里的「复制 AI 格式指南」和出题要求，下载生成的 JSON 后到题库预览并导入。[题包格式](../web/public/problem-import/format.md)
