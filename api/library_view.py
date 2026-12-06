"""Build lightweight library lists independently of editable task details."""

import re

from api.library import empty_progress


INLINE_IMAGE_DATA = re.compile(r"data:image/[^;]+;base64,[A-Za-z0-9+/=]+")
MARKDOWN_LINK = re.compile(r"!?\[([^\]]*)\]\((?:<[^>\n]*>|[^)\n]*)\)")
CONTENT_MARKER = re.compile(r"<!-- /?torchcode:[^>]+ -->")


def searchable_text(*texts):
    text = "\n".join(texts)
    text = INLINE_IMAGE_DATA.sub("", text)
    text = MARKDOWN_LINK.sub(r"\1", text)
    text = CONTENT_MARKER.sub("", text)
    return " ".join(text.split())


def library_summaries(snapshot, builtin_tasks, templates, view):
    assignments = {}
    for row in snapshot["task_categories"]:
        assignments.setdefault(row["task_id"], []).append(row["category_id"])
    builtins = [{"id": identifier, "problem_number": templates.get(identifier, {}).get("problem_number", index),
                 "title": task["title"], "difficulty": task.get("difficulty", ""), "source": "builtin",
                 "source_url": "https://github.com/duoan/TorchCode", "created_at": "", "updated_at": "",
                 "description": templates.get(identifier, {}).get("description", "") if view == "search" else ""}
                for index, (identifier, task) in enumerate(builtin_tasks.items(), 1)]
    tasks = builtins + [{**task, "source": "custom"} for task in snapshot["custom_tasks"]]
    summaries = []
    for task in tasks:
        progress = {**empty_progress(), **snapshot["progress"].get(task["id"], {})}
        search = searchable_text(task.get("description", ""), task.get("description_en", ""), progress.get("notes", "")) if view == "search" else ""
        titles = snapshot["task_titles"].get(task["id"], {})
        summaries.append({**{key: value for key, value in task.items() if key not in {"description", "description_en"}},
            **{field: titles.get(field) or task.get(field, "") for field in ("title_zh", "title_en")},
            "category_ids": assignments.get(task["id"], []), "search_text": search,
            "progress": {key: value for key, value in progress.items() if key not in {"code", "notes"}}})
    return summaries
