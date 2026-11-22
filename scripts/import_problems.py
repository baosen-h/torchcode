"""Preview or import a TorchCode JSON problem pack through the running app."""

import argparse
import json
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

MAX_FILE_BYTES = 5 * 1024 * 1024


def print_json(data, stream):
    print(json.dumps(data, ensure_ascii=stream.encoding not in {"utf-8", "utf8"}), file=stream)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="UTF-8 problem pack")
    parser.add_argument("--apply", action="store_true", help="add problems (default: preview only)")
    parser.add_argument("--url", default="http://127.0.0.1:3000", help="TorchCode site URL")
    args = parser.parse_args()
    endpoint = args.url.rstrip("/") + "/api/problem-import" + ("?apply=true" if args.apply else "")
    try:
        with args.file.open("rb") as source:
            content = source.read(MAX_FILE_BYTES + 1)
        if len(content) > MAX_FILE_BYTES:
            raise ValueError("Problem files must be no larger than 5 MB")
        request = Request(endpoint, data=content, headers={"Content-Type": "application/json"}, method="POST")
        with urlopen(request, timeout=60) as response:
            result = json.load(response)
        if not isinstance(result, dict) or result.get("applied") is not args.apply:
            raise ValueError("Unexpected response from the TorchCode server")
        print_json(result, sys.stdout)
        return 0
    except HTTPError as error:
        try:
            detail = json.load(error)
        except ValueError:
            detail = error.reason
        print_json({"http_status": error.code, "error": detail}, sys.stderr)
    except (URLError, OSError, ValueError) as error:
        print_json({"error": str(error)}, sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
