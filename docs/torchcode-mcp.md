# 用 MCP 连接 TorchCode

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
