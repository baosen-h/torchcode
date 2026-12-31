# TorchCode Category Planning Guide

Send this guide and the exported category and task JSON to a Web AI assistant. Paste or upload its response under **Category Management → Organize with Web AI** to preview and apply the plan.

Read the `categories` array for IDs, bilingual names, parent IDs, kinds, and task counts. Use the `tasks` array to review each task's ID, bilingual title, summary, and category assignments. Return a single valid JSON object without a Markdown fence or commentary.

```json
{
  "format": "torchcode-category-plan",
  "version": 1,
  "create_domains": [
    {"ref": "dom_algo", "name_zh": "算法与数据结构", "name_en": "Algorithms & Data Structures", "kind": "domain"}
  ],
  "create_topics": [
    {"ref": "topic_dfs", "name_zh": "DFS", "name_en": "DFS", "parent_id": "dom_algo"},
    {"ref": "topic_kv_cache", "name_zh": "KV Cache", "name_en": "KV Cache", "parent_id": "existing-inference-domain-id"}
  ],
  "merges": [{"from_id": "duplicate-category-id", "into_id": "retained-category-id-or-ref"}],
  "renames": [{"id": "retained-category-id", "name_zh": "规范中文名", "name_en": "English Name"}],
  "set_hierarchy": [
    {"id": "existing-domain-id", "parent_id": null, "kind": "domain"},
    {"id": "existing-topic-id", "parent_id": "dom_algo", "kind": "topic"}
  ],
  "add_tags": [
    {"task_id": "task-id-1", "category_ids": ["topic_dfs"]},
    {"task_id": "task-id-2", "category_ids": ["topic_kv_cache"]}
  ],
  "delete_empty": ["unused-category-id"],
  "order": ["domain-id-1", "topic_dfs", "domain-id-2", "topic_kv_cache"]
}
```

## Organize categories and tag tasks

1. **Domains and topics.** Aim for 8–12 broad domains such as Algorithms & Data Structures, Optimization & Training, or Inference & Quantization. Set domains to `kind: "domain"` and `parent_id: null`. Place each topic directly under a domain. Use specific technique names such as DFS, Sliding Window, KV Cache, or LoRA.
2. **Rebuild missing topics.** Read each task's title and summary. Use `create_topics` with a unique `ref`, bilingual names, and a domain ID or ref. Prefer reusable techniques shared by two or more tasks. A standard technique such as DFS can justify a topic with one task. Move existing topics under the appropriate domain with `set_hierarchy`.
3. **Add or replace assignments.** Use `add_tags` to add topics while keeping current tags. Use `reassign` only when a task's existing assignments need to be replaced.
4. **Merge equivalent labels.** Use `merges` for synonyms or duplicate spellings. After a merge, omit the removed `from_id` from `into_id`, `renames`, `set_hierarchy`, `add_tags`, `order`, and `reassign`.
5. **Use valid IDs.** Reference IDs from the input or refs declared in `create_domains` and `create_topics`. Only top-level domains can be parents. List categories in `delete_empty` only if they have zero tasks after merges and reassignment.
6. **Complete bilingual names and order.** Use `renames` to fill missing names. Order domains by learning sequence and place each domain's topics immediately after it.
