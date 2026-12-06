"""Verify daily exercise references with fixed inputs and limited Python syntax."""

import ast
import builtins
import json
from pathlib import Path
import subprocess
import sys

BUILTINS = {name: getattr(builtins, name) for name in (
    "abs", "all", "any", "bool", "dict", "enumerate", "float", "int", "len", "list", "max", "min",
    "range", "reversed", "round", "set", "sorted", "str", "sum", "tuple", "zip",
)}
METHODS = {"add", "append", "count", "extend", "get", "items", "join", "keys", "lower", "replace",
           "setdefault", "sort", "split", "startswith", "strip", "upper", "values"}
SYNTAX = {
    ast.Module, ast.FunctionDef, ast.arguments, ast.arg, ast.Return, ast.Assign, ast.AugAssign,
    ast.If, ast.For, ast.While, ast.Break, ast.Continue, ast.Expr, ast.Name, ast.Constant, ast.List, ast.Tuple,
    ast.Dict, ast.Set, ast.Subscript, ast.Slice, ast.IfExp, ast.ListComp, ast.SetComp, ast.DictComp,
    ast.GeneratorExp, ast.comprehension, ast.Call, ast.Attribute, ast.keyword, ast.BinOp, ast.BoolOp, ast.Lambda,
    ast.JoinedStr, ast.FormattedValue,
    ast.UnaryOp, ast.Compare, ast.Load, ast.Store, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv,
    ast.Mod, ast.Pow, ast.USub, ast.UAdd, ast.Not, ast.And, ast.Or, ast.Eq, ast.NotEq, ast.Lt, ast.LtE,
    ast.Gt, ast.GtE, ast.In, ast.NotIn, ast.Is, ast.IsNot,
}


def compile_reference(source):
    tree = ast.parse(source)
    if len(tree.body) != 1 or not isinstance(tree.body[0], ast.FunctionDef):
        raise ValueError("expected one reference function")
    function = tree.body[0]
    args = function.args
    if (function.name != "solve" or function.decorator_list or function.returns or args.defaults
            or args.posonlyargs or args.kwonlyargs or args.vararg or args.kwarg
            or not 1 <= len(args.args) <= 5 or any(arg.annotation for arg in args.args)):
        raise ValueError("expected an ordinary solve function with 1–5 positional arguments")
    nodes = list(ast.walk(tree))
    allowed_attributes = {id(node.func) for node in nodes if isinstance(node, ast.Call)
                          and isinstance(node.func, ast.Attribute) and node.func.attr in METHODS}
    if len(nodes) > 1800:
        raise ValueError("reference is too complex")
    for node in nodes:
        if node is function:
            continue
        if type(node) not in SYNTAX or isinstance(node, ast.FunctionDef):
            raise ValueError("unsupported reference syntax: " + type(node).__name__)
        name = node.id if isinstance(node, ast.Name) else node.arg if isinstance(node, ast.arg) else ""
        if name.startswith("_") and name != "_":
            raise ValueError("private names are unavailable")
        if isinstance(node, ast.Attribute) and id(node) not in allowed_attributes:
            raise ValueError("unsupported attribute access")
        if isinstance(node, ast.Call) and not (id(node.func) in allowed_attributes
                or isinstance(node.func, ast.Name) and node.func.id in BUILTINS):
            raise ValueError("unsupported reference call")
    return compile(tree, "<daily reference>", "exec"), [arg.arg for arg in args.args]


def verify_reference(source, examples):
    _, args = compile_reference(source)
    if len(examples) < 3 or len({json.dumps(case["args"], sort_keys=True) for case in examples}) != len(examples):
        raise ValueError("provide at least three distinct cases")
    if any(len(case["args"]) != len(args) for case in examples):
        raise ValueError("case arguments do not match solve")
    if len({json.dumps(case["expected"], sort_keys=True) for case in examples}) < 2:
        raise ValueError("cases must cover different results")
    payload = json.dumps({"source": source, "examples": examples}, allow_nan=False)
    worker = [sys.executable, "-I", "-B", str(Path(__file__).resolve())]
    result = subprocess.run(worker, input=payload, capture_output=True, encoding="utf-8", timeout=3)
    if result.returncode:
        index = result.stdout.strip()
        raise ValueError("reference failed case " + index if index.isdecimal() else "reference did not complete")
    return f"# ✏️ YOUR IMPLEMENTATION HERE\n\ndef solve({', '.join(args)}):\n    pass  # Implement solve\n"


def check_reference(payload):
    if sys.platform != "win32":
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (128 << 20, 128 << 20))
        resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
    compiled, _ = compile_reference(payload["source"])
    namespace = {"__builtins__": BUILTINS}
    exec(compiled, namespace)
    for index, case in enumerate(payload["examples"], start=1):
        if namespace["solve"](*case["args"]) != case["expected"]:
            print(index)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(check_reference(json.load(sys.stdin)))
