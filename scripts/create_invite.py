"""Create a one-time TorchCode invitation from the server console."""

import argparse
import os
from pathlib import Path
import sys


PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from api.auth import AccountStore


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=os.environ.get("TORCHCODE_DB_PATH", PROJECT_ROOT / "data/library.db"))
    parser.add_argument("--email", help="Restrict the invitation to this email address.")
    parser.add_argument("--owner", action="store_true", help="Grant access to the existing owner workspace and server tools.")
    arguments = parser.parse_args()
    if arguments.owner and not arguments.email:
        parser.error("--owner requires --email")
    accounts = AccountStore(arguments.db.with_suffix(".accounts.db"))
    try:
        accounts.initialize()
        code = accounts.invite("owner" if arguments.owner else "member", arguments.email)
    except ValueError as error:
        parser.error(str(error))
    print(code)


if __name__ == "__main__":
    main()
