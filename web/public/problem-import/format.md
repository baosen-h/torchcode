# TorchCode 题包格式 v1

给 AI 的提示词

> 请根据我提供的材料制作一个 UTF-8 编码的 .json 文件。顶层使用 {"format":"torchcode-problems","version":1,"problems":[...]}。每道题必须有稳定且唯一的 key 和 title。把描述、约束、示例和验收标准放进 Markdown 格式的 description。每道代码题都提供可填写的 initial_code 和可运行的 Python test_cases，变量和接口保持一致。HTML/CSS 可以放进 Python 多行字符串，并保留浏览器验收步骤。部署、域名等操作题在 description 中提供配置骨架、步骤和可验证结果。我要求题解时，把完整答案单独放进 Markdown 字段 solution，按下面的模板组织。请给我文件或纯 JSON。

| 字段 | 要求 |
|---|---|
| format、version | 固定为 "torchcode-problems" 和数字 1 |
| problems | 每个文件 1–200 道题，整个文件最多 5 MB |
| key | 必填。最多 100 字符，以小写英文字母或数字开头，其余可用小写字母、数字、点、下划线和短横线。推荐 topic.problem-slug |
| title | 必填。1–200 字符，由 TorchCode 自动编号 |
| description | 可选。Markdown 文本，JSON 换行写成 \n。可以保留代码块及链接 |
| solution | 可选。Markdown 题解，最多 500 万字符，受整个题包大小限制。导入后在「题解」标签查看，支持带语言标识的代码块和 LaTeX 公式 |
| difficulty | 可选。""、"Easy"、"Medium" 或 "Hard" |
| categories | 可选。分类名称数组，每题最多 100 个，每个名称最多 60 字符 |
| source_url | 可选。HTTP 或 HTTPS 链接，最多 2000 字符 |
| initial_code | 可选。Python 起始代码 |
| test_cases | 可选。最多 50 个用例，每个含 id、name、code 和可选的 enabled。id 在该题内唯一，可用英文字母、数字、下划线和短横线，最长 100 字符。name 最长 100 字符，code 最长 10 万字符，每题测试代码合计最多 100 万字符。enabled 默认 true，启用用例需要代码 |

```json
{
  "format": "torchcode-problems",
  "version": 1,
  "problems": [
    {
      "key": "python.sum-two",
      "title": "求两个整数之和",
      "description": "实现 `add(a, b)` 并返回两个整数之和。",
      "solution": "## 方法一 · 直接相加\n\n### 思路及算法\n返回两个输入之和。\n\n### 代码\n```python\ndef add(a, b):\n    return a + b\n```\n\n### 复杂度分析\n在固定字长的整数模型下，时间和额外空间均为 $O(1)$。",
      "difficulty": "Easy",
      "categories": ["Python 基础"],
      "initial_code": "def add(a, b):\n    raise NotImplementedError",
      "test_cases": [{"id": "basic", "name": "基本用例", "code": "assert add(2, 3) == 5", "enabled": true}]
    }
  ]
}
```

同一题再次生成时保留 key。导入已存在的 key 会跳过，原题和学习记录会保留。修改 key 会把它视为另一道题。已有分类按名称匹配，缺少的分类会在导入时创建。题目和测试用例在确认后保存，试运行由练习页面发起。

## 题解模板

- `## 方法一 · 方法名称`。只有一种自然的解法时写一种即可。有多个方法时分别写，说明取舍。
- `### 思路及算法`。解释核心想法、关键步骤和边界条件，必要时举一个例子。
- `### 代码`。用带语言标识的代码块给出完整实现，与该题的接口和测试匹配。
- `### 复杂度分析`。写清输入规模，分别给出时间和额外空间复杂度。静态网页或部署题可以改用「验收与注意事项」。
- 引用或改编已有题解时，在文末注明作者、原文链接及来源。有版权声明时一并保留。[格式参考](https://leetcode.cn/problems/two-sum/solutions/434597/liang-shu-zhi-he-by-leetcode-solution/)

## Agent 或命令行

已连接 TorchCode MCP 的 Agent 可以直接调用 `problem_pack_format`、`preview_problem_pack` 和 `import_problem_pack`。命令行也可以使用下面的入口。

保持 TorchCode 服务运行。在仓库根目录执行下面的命令，替换文件路径。默认预览并以 JSON 输出结果。用户要求写入时加 `--apply`。

```powershell
python scripts/import_problems.py problems.json
python scripts/import_problems.py problems.json --apply
```

API 使用 `POST /api/problem-import` 预览，`POST /api/problem-import?apply=true` 写入，请求正文为题包 JSON。`GET /api/problem-import/schema` 提供 JSON Schema。导入完成后，返回每道题的状态以及已保存题目的 id 和题号，可用 `/problems/{id}` 打开对应题目。
