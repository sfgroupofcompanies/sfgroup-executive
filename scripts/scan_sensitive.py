"""Stop anything that must not be public from reaching this public repository.

    python scripts/scan_sensitive.py [extra text files ...]

The patterns (one regular expression per line, case ignored) come from the environment variable SENSITIVE_PATTERNS,
a repository secret, so the list itself is not published. Every tracked file is scanned, plus any extra files given
(the workflow passes the pull request's title, description and commit messages). Exit 1 on a match, naming the file
and line but never the matched text. Without the secret (a pull request from a fork) it warns and passes; the same
scan runs again on main, where the secret is always there.
"""
import os
import re
import subprocess
import sys


def patterns(raw: str) -> list[re.Pattern]:
    return [re.compile(line.strip(), re.I) for line in raw.splitlines() if line.strip() and not line.startswith("#")]


def scan(paths: list[str], pats: list[re.Pattern]) -> list[str]:
    found = []
    for path in paths:
        try:
            with open(path, "rb") as f:
                text = f.read().decode("utf-8", "replace")
        except (FileNotFoundError, IsADirectoryError):
            continue
        for n, line in enumerate(text.splitlines(), 1):
            for i, p in enumerate(pats, 1):
                if p.search(line):
                    found.append(f"{path}:{n} matches pattern {i}")
        for i, p in enumerate(pats, 1):
            if p.search(path):
                found.append(f"{path} (file name) matches pattern {i}")
    return found


def main(extra: list[str]) -> int:
    raw = os.environ.get("SENSITIVE_PATTERNS", "")
    if not raw.strip():
        print("::warning::SENSITIVE_PATTERNS is not available (a pull request from a fork?): not scanned here")
        return 0
    tracked = subprocess.run(["git", "ls-files"], capture_output=True, text=True, check=True).stdout.splitlines()
    found = scan(tracked + extra, patterns(raw))
    for f in found:
        print(f"::error::{f}")
    print(f"scanned {len(tracked)} files and {len(extra)} texts: {len(found)} problem(s)")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
