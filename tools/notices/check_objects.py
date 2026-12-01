#!/usr/bin/env python3
"""Check that all third-party code linked into the firmware has been reviewed.

  check_objects.py <linker map> <size of the firmware in bytes>

It lists the objects that really take up space in flash or RAM. The linker map also lists
archive members that were considered and then dropped: those do not count. Every object
that is not ours must be in reviewed_objects.txt. If one is not, check its license,
update make_notices.py if needed, then add it to the list.
"""
import pathlib
import re
import sys

REVIEWED = pathlib.Path(__file__).with_name("reviewed_objects.txt")
MEMORY = ((0x10000000, 0x10200000), (0x20000000, 0x20042000))  # flash, SRAM
# An input section: name, address, size, file. A long name is followed by a line break.
ENTRY = re.compile(r"^ (\.?[A-Za-z_]\S*)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s+(\S.*)$", re.M)
OURS = re.compile(r"CMakeFiles/vleo_fw\.dir/src/\S+\.c\.o")


def short_name(path):
    """A name that does not depend on where the toolchain or the SDK is installed."""
    m = re.search(r"(lib\w+\.a\(.+\))$", path)
    if m:
        return m.group(1)
    m = re.search(r"pico-sdk/(src/.+)$", path)
    return m.group(1).replace("/./", "/") if m else path


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    text = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8", errors="replace")
    start = text.find("Linker script and memory map")
    if start < 0:
        sys.exit("objects-check: not a GNU ld map file")

    sizes = {}
    for _, addr, size, path in ENTRY.findall(text[start:]):
        if int(size, 16) and any(a <= int(addr, 16) < b for a, b in MEMORY):
            sizes[path] = sizes.get(path, 0) + int(size, 16)

    # If the map format changes, the pattern could miss objects. Most of the firmware
    # must therefore be explained by what was found (the rest is mostly padding).
    found, total = sum(sizes.values()), int(sys.argv[2])
    if not 0.9 * total <= found <= 1.1 * total:
        sys.exit(f"objects-check: found {found} bytes of objects for a {total}-byte firmware: check the map parsing")

    linked = {short_name(p) for p in sizes if not OURS.fullmatch(p)}
    lines = REVIEWED.read_text(encoding="utf-8").splitlines()
    reviewed = {line.strip() for line in lines if line.strip() and not line.startswith("#")}
    new = sorted(linked - reviewed)
    if new:
        sys.exit("objects-check: not reviewed yet (see the top of this script):\n  " + "\n  ".join(new))
    for name in sorted(reviewed - linked):
        print(f"objects-check: note: {name} is reviewed, but no longer linked")
    print(f"objects-check: all {len(linked)} third-party objects in the firmware are reviewed "
          f"({found} of {total} bytes explained)")


if __name__ == "__main__":
    main()
