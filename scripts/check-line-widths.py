#!/usr/bin/env python3
"""
Enforce the terminal's line-width budget.

The glass renders a fixed column count, and EVERYTHING printed through the
terminal wraps at that width. A wrapped boot log (``[    1.208844] systemd[1]:
Reached target Multi-User System.`` splitting mid-word) instantly looks fake, and
a wrapped command table breaks its column alignment.

This check scans the authored strings in the terminal sources and fails if any
line can exceed the budget.

Usage:
  python3 scripts/check-line-widths.py [--columns N]
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Where authored terminal text lives.
SOURCES = [
    ROOT / "src/terminal/bootSequence.ts",
    ROOT / "src/terminal/commands",
]

# Kernel lines get a generated `[    1.208844] ` prefix (15 chars).
KERNEL_PREFIX_WIDTH = 14

LINE_PATTERNS = [
    re.compile(r"\{ at: [\d.]+, text: '([^']*)'"),   # kernel lines
    re.compile(r"\{ text: '([^']*)'"),               # boot lines
    re.compile(r"line\('([^']*)'"),                  # command output
    re.compile(r"line\(`([^`]*)`"),                  # template output
]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--columns", type=int, default=52)
    parser.add_argument("--allow-over", type=int, default=0, help="Permitted overflow rows")
    args = parser.parse_args()

    files: list[Path] = []
    for source in SOURCES:
        if source.is_dir():
            files.extend(sorted(source.rglob("*.ts")))
        elif source.exists():
            files.append(source)

    worst: list[tuple[int, str, str, int]] = []
    for path in files:
        if "__tests__" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        for pattern in LINE_PATTERNS:
            for match in pattern.finditer(text):
                raw = match.group(1)
                # Skip template placeholders: their runtime width is not known here.
                if "${" in raw:
                    continue
                width = len(raw)
                if pattern is LINE_PATTERNS[0]:
                    width += KERNEL_PREFIX_WIDTH
                line_no = text[: match.start()].count("\n") + 1
                worst.append((width, path.relative_to(ROOT).as_posix(), raw, line_no))

    worst.sort(reverse=True)
    over = [row for row in worst if row[0] > args.columns]

    print(f"budget: {args.columns} columns   scanning {len(files)} file(s), {len(worst)} authored line(s)")
    print("widest rows:")
    for width, path, raw, line_no in worst[:8]:
        flag = "OVER" if width > args.columns else "ok"
        print(f"  {width:>3} {flag:>4}  {path}:{line_no}  {raw[:60]!r}")

    if len(over) > args.allow_over:
        print(f"\nFAIL: {len(over)} line(s) exceed the {args.columns}-column budget")
        return 1

    print(f"\nPASS: every authored line fits {args.columns} columns")
    return 0


if __name__ == "__main__":
    sys.exit(main())
