"""Execute one personal submission in a disposable Python process."""

from __future__ import annotations

import ast
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import sys
import time
import traceback

OUTPUT_LIMIT = 64_000
MAX_REPR_LEN = 500
CMP_OP_LABELS = {
    ast.Eq: "==",
    ast.NotEq: "!=",
    ast.Lt: "<",
    ast.LtE: "<=",
    ast.Gt: ">",
    ast.GtE: ">=",
    ast.Is: "is",
    ast.IsNot: "is not",
    ast.In: "in",
    ast.NotIn: "not in",
}


class BoundedOutput(io.StringIO):
    def __init__(self):
        super().__init__()
        self.remaining = OUTPUT_LIMIT
        self.truncated = False

    def write(self, text):
        if self.remaining:
            written = text[:self.remaining]
            super().write(written)
            self.remaining -= len(written)
        if len(text) and not self.remaining and not self.truncated:
            super().write("\n…输出过长，后续内容已截断。\n")
            self.truncated = True
        return len(text)


def _safe_repr(value) -> str:
    try:
        text = repr(value)
    except Exception:
        text = f"<{type(value).__name__}>"
    if len(text) > MAX_REPR_LEN:
        return text[:MAX_REPR_LEN] + "…"
    return text


def _eval_expr(node: ast.AST, namespace: dict) -> tuple[bool, object]:
    try:
        expr = ast.Expression(body=node)
        ast.fix_missing_locations(expr)
        return True, eval(compile(expr, "<assert_inspect>", "eval"), namespace)
    except BaseException:
        return False, None


def _inspect_compare(node: ast.Compare, test_code: str, namespace: dict) -> dict | None:
    if len(node.ops) != 1 or len(node.comparators) != 1:
        return None
    op_symbol = CMP_OP_LABELS.get(type(node.ops[0]))
    if not op_symbol:
        return None
    ok_l, val_l = _eval_expr(node.left, namespace)
    ok_r, val_r = _eval_expr(node.comparators[0], namespace)
    if not (ok_l and ok_r):
        return None
    expr_src = (ast.get_source_segment(test_code, node.left) or "").strip()
    return {
        "expr": expr_src,
        "op": op_symbol,
        "actual": _safe_repr(val_l),
        "expected": _safe_repr(val_r),
    }


def inspect_assertion_failure(error: BaseException, test_code: str, namespace: dict) -> dict | None:
    if not isinstance(error, AssertionError) or not test_code:
        return None
    tb = error.__traceback__
    fail_lineno = None
    while tb is not None:
        filename = tb.tb_frame.f_code.co_filename
        if filename.startswith("<test:"):
            fail_lineno = tb.tb_lineno
        tb = tb.tb_next
    if fail_lineno is None:
        return None
    try:
        tree = ast.parse(test_code)
    except SyntaxError:
        return None
    target_assert = None
    for node in ast.walk(tree):
        if isinstance(node, ast.Assert):
            start = getattr(node, "lineno", 0)
            end = getattr(node, "end_lineno", start)
            if start <= fail_lineno <= end:
                target_assert = node
                break
    if target_assert is None:
        return None
    test_node = target_assert.test
    if isinstance(test_node, ast.Compare):
        return _inspect_compare(test_node, test_code, namespace)
    if isinstance(test_node, ast.BoolOp) and isinstance(test_node.op, ast.And):
        for clause in test_node.values:
            ok, passed = _eval_expr(clause, namespace)
            if ok and not passed:
                if isinstance(clause, ast.Compare):
                    return _inspect_compare(clause, test_code, namespace)
                clause_src = (ast.get_source_segment(test_code, clause) or "").strip()
                return {"expr": clause_src, "op": "truthy", "actual": _safe_repr(passed), "expected": "True"}
    expr_src = (ast.get_source_segment(test_code, test_node) or "").strip()
    ok, val = _eval_expr(test_node, namespace)
    if expr_src and ok:
        return {"expr": expr_src, "op": "truthy", "actual": _safe_repr(val), "expected": "True"}
    return None


def exception_details(error):
    return f"{type(error).__name__}: {error}".rstrip(": "), "".join(traceback.format_exception(type(error), error, error.__traceback__))


def run_script(compiled_code, test=None, collect_probe=False):
    stdout, stderr = BoundedOutput(), BoundedOutput()
    started = time.perf_counter()
    error_message = None
    error_traceback = None
    failure_detail = None
    probe_data = None
    namespace = {"__name__": "__main__"}
    with redirect_stdout(stdout), redirect_stderr(stderr):
        try:
            if collect_probe:
                from api.tensor_probe import LineTensorProbe
                probe = LineTensorProbe("<user_code>")
                with probe:
                    exec(compiled_code, namespace)
                    if test is not None:
                        exec(compile(test["code"], f"<test:{test['name']}>", "exec"), namespace)
                probe_data = probe.to_dict(test["name"] if test is not None else "run")
            else:
                exec(compiled_code, namespace)
                if test is not None:
                    exec(compile(test["code"], f"<test:{test['name']}>", "exec"), namespace)
        except BaseException as error:
            if collect_probe and "probe" in locals():
                probe_data = probe.to_dict(test["name"] if test is not None else "run")
            error_message, error_traceback = exception_details(error)
            if test is not None:
                failure_detail = inspect_assertion_failure(error, test.get("code", ""), namespace)
                if failure_detail and error_message == "AssertionError":
                    op = failure_detail.get("op", "==")
                    error_message = f"AssertionError ({op})"
    return {
        "passed": error_message is None,
        "time_ms": (time.perf_counter() - started) * 1000,
        "error_msg": error_message,
        "error_traceback": error_traceback,
        "failure_detail": failure_detail,
        "stdout": stdout.getvalue(),
        "stderr": stderr.getvalue(),
        "line_probes": probe_data,
    }


def execute(payload):
    tests = [test for test in payload["test_cases"] if test.get("enabled", True)]
    result = {"mode": "tests" if tests else "run", "success": False, "passed": 0,
              "total": len(tests), "tests": [], "stdout": "", "stderr": "", "total_time_ms": 0,
              "line_probes": None}
    started = time.perf_counter()
    try:
        compiled_code = compile(payload["code"], "<user_code>", "exec")
    except BaseException as error:
        result["error"], result["traceback"] = exception_details(error)
        return result
    if not tests:
        execution = run_script(compiled_code, collect_probe=True)
        result.update(
            success=execution["passed"],
            stdout=execution["stdout"],
            stderr=execution["stderr"],
            line_probes=execution.get("line_probes"),
        )
        if not execution["passed"]:
            result.update(error=execution["error_msg"], traceback=execution["error_traceback"])
        result["total_time_ms"] = (time.perf_counter() - started) * 1000
        return result
    first_probe = None
    failing_probe = None
    for idx, test in enumerate(tests):
        execution = run_script(compiled_code, test, collect_probe=(idx == 0))
        if idx == 0:
            first_probe = execution.get("line_probes")
        elif not execution["passed"] and failing_probe is None:
            # Re-run first failing test with probe so user sees the exact failing line tensors
            probed_fail = run_script(compiled_code, test, collect_probe=True)
            failing_probe = probed_fail.get("line_probes")
        row = {k: v for k, v in execution.items() if k != "line_probes"}
        result["tests"].append({"id": test["id"], "name": test["name"], "code": test["code"], **row})
        result["passed"] += int(execution["passed"])
    result["line_probes"] = failing_probe or first_probe
    result["success"] = result["passed"] == result["total"]
    result["total_time_ms"] = (time.perf_counter() - started) * 1000
    return result


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    output_path = Path(sys.argv[1])
    try:
        payload = json.load(sys.stdin)
        if "builtin_task_id" in payload:
            from torch_judge.web_engine import execute_code
            output = execute_code(payload["builtin_task_id"], payload["code"])
        if "builtin_task_id" not in payload:
            output = execute(payload)
    except BaseException as error:
        message, details = exception_details(error)
        output = {"success": False, "error": message, "traceback": details,
                  "passed": 0, "total": 0, "tests": [], "stdout": "", "stderr": ""}
    output_path.write_text(json.dumps(output, ensure_ascii=False), encoding="utf-8")
