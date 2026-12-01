#!/usr/bin/env python3
"""Check web/dist before it is published.

  check_dist.py <dist directory>

It must have the page, the firmware and both license files, only expected file types, and
no trace of the RP2040-B1 boot ROM image used before M6 (docs/decisions/0003-bootrom-stub.md).
"""
import pathlib
import re
import struct
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
REQUIRED = ("index.html", "fw/firmware.bin", "LICENSE.txt", "THIRD-PARTY-NOTICES.txt")
ALLOWED = {".html", ".js", ".css", ".bin", ".txt"}
COPIES = {"LICENSE.txt": "LICENSE", "THIRD-PARTY-NOTICES.txt": "web/public/THIRD-PARTY-NOTICES.txt"}

# The old image is recognised by its name and its first four words: the initial SP, then the
# addresses of its first three handlers. This file contains none of its code.
OLD_NAME = "bootromB1"
OLD_WORDS = (0x20041F00, 0x000000EF, 0x00000035, 0x00000031)
OLD_BYTES = struct.pack("<4I", *OLD_WORDS)
NUMBERS = re.compile(r"(?:0x[0-9a-f]+|\d+)(?:\s*,\s*(?:0x[0-9a-f]+|\d+)){3,}", re.I)


def has_old_rom(data):
    if OLD_BYTES in data:
        return "its first bytes"
    text = data.decode("utf-8", errors="replace")
    if OLD_NAME in text:
        return f"its name, {OLD_NAME}"
    for match in NUMBERS.finditer(text):
        values = tuple(int(n, 16 if n[:2].lower() == "0x" else 10) for n in re.split(r"\s*,\s*", match.group(0)))
        if any(values[i:i + 4] == OLD_WORDS for i in range(len(values) - 3)):
            return "its first words"
    return None


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    dist = pathlib.Path(sys.argv[1])
    files = sorted(p for p in dist.rglob("*") if not p.is_dir() or p.is_symlink())
    errors = [f"missing or empty: {name}" for name in REQUIRED
              if not (dist / name).is_file() or (dist / name).stat().st_size == 0]
    for path in files:
        name = path.relative_to(dist).as_posix()
        if path.is_symlink() or not path.is_file():
            errors.append(f"not a regular file: {name}")
            continue
        if path.suffix not in ALLOWED:
            errors.append(f"unexpected file type: {name}")
        data = path.read_bytes()
        if name in COPIES and data != (ROOT / COPIES[name]).read_bytes():
            errors.append(f"{name} is not the same as {COPIES[name]}")
        found = has_old_rom(data)
        if found:
            errors.append(f"old boot ROM image in {name}: {found}")
    if errors:
        sys.exit("dist-check failed:\n  " + "\n  ".join(errors))
    print(f"dist-check: {len(files)} files, all expected, with both license files and no old boot ROM image")


if __name__ == "__main__":
    main()
