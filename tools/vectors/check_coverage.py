#!/usr/bin/env python3
"""GV-3 (docs/icd-tmtc.md §12): both codec test suites checked every golden vector.

Compares the vector IDs in shared/vectors/*.json with the IDs each suite wrote:
  build/vectors-c.txt   by fw/tests/unit/test_golden_vectors.c  (make fw-test)
  build/vectors-ts.txt  by web/tests/link/golden-vectors.test.ts (make web-test)
Fails if a list is missing, or if any ID is missing from or extra in a list.
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main() -> int:
    expected = set()
    for f in sorted((ROOT / "shared" / "vectors").glob("*.json")):
        expected |= {v["id"] for v in json.loads(f.read_text())["vectors"]}
    if not expected:
        print("vectors-check: no vectors found", file=sys.stderr)
        return 1

    ok = True
    for suite in ("c", "ts"):
        path = ROOT / "build" / f"vectors-{suite}.txt"
        if not path.exists():
            print(f"vectors-check: {path.relative_to(ROOT)} missing (run the {suite} tests first)", file=sys.stderr)
            ok = False
            continue
        got = set(path.read_text().split())
        for vid in sorted(expected - got):
            print(f"vectors-check: {suite} suite did not check {vid}", file=sys.stderr)
        for vid in sorted(got - expected):
            print(f"vectors-check: {suite} suite checked unknown vector {vid}", file=sys.stderr)
        ok = ok and got == expected
    if ok:
        print(f"vectors-check: C and TS suites both checked all {len(expected)} golden vectors")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
