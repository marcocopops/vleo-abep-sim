#!/usr/bin/env python3
"""Copy one branch to a new bare repository, without the RP2040-B1 boot ROM image.

  make_public_copy.py <branch> <new directory>

Why, and what to do next: docs/publishing.md. This repository is only read. Nothing is
pushed. The new directory must not exist yet.

Every version of web/src/emu/bootrom.ts that has the old image is replaced by our stub, which
keeps the old name (bootromB1) so that old commits still build. The new repository is
made from the changed export, so the old file is never in it. All its objects are then
searched for any part of the old image. Commits keep their author, date and message. Their
hashes change, and commit-map.txt in the new directory lists the old and new ones.
"""
import pathlib
import re
import struct
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
PATH = "web/src/emu/bootrom.ts"
OLD_EXPORT = b"export const bootromB1 = new Uint32Array(["
ROM_BYTES = 16384
CHUNK = 32  # bytes of the image compared at a time


def git(*args, cwd=ROOT, **kwargs):
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, **kwargs).stdout


def old_versions(branch):
    """Every version of the file that has the old image, as {blob hash: content}."""
    found = {}
    for commit in git("rev-list", branch, "--", PATH).decode().split():
        entry = git("ls-tree", commit, PATH).decode().split()
        if entry and entry[2] not in found:
            data = git("cat-file", "blob", entry[2])
            if OLD_EXPORT in data:
                found[entry[2]] = data
    return found


def image_of(source):
    """The ROM image in an old bootrom.ts, as bytes."""
    start = source.index(OLD_EXPORT) + len(OLD_EXPORT)
    body = source[start:source.index(b"]", start)].decode()
    words = [int(w, 16) for w in re.findall(r"0x[0-9a-fA-F]{1,8}", body)]
    image = struct.pack(f"<{len(words)}I", *words)
    if not 4096 < len(image) <= ROM_BYTES:
        sys.exit(f"unexpected image size: {len(image)} bytes")
    return image


def replacement():
    """Our current stub, exported under the old name."""
    text = (ROOT / PATH).read_text(encoding="utf-8")
    new = re.sub(r"\bbootrom(?=( = new Uint32Array|\.set\())", "bootromB1", text)
    if OLD_EXPORT in new.encode() or new.count("bootromB1") != 2 or "export const bootromB1 = " not in new:
        sys.exit(f"{PATH} is not our stub")
    note = ("// In the public history, this stub replaces the third-party boot ROM image that this commit\n"
            "// used (docs/third-party.md). It keeps the old name so that old commits still build.\n//\n")
    return (note + new).encode()


def replace_blobs(stream, old, new):
    """Replace the old files in a `git fast-export` stream. Returns the stream and the count."""
    out, pos, count = [], 0, 0
    for line in iter(lambda: stream[pos:stream.find(b"\n", pos) + 1], b""):
        pos += len(line)
        if not line.startswith(b"data "):
            out.append(line)
            continue
        size = int(line[5:])
        data = stream[pos:pos + size]
        pos += size
        if data in old:
            data, count = new, count + 1
        out += [b"data %d\n" % len(data), data]
    if pos != len(stream):
        out.append(stream[pos:])  # what follows the last line break, if anything
    return b"".join(out), count


def all_objects(repo):
    """(hash, type, content) of every object in a repository, reachable or not."""
    raw = git("cat-file", "--batch-all-objects", "--batch", cwd=repo)
    pos = 0
    while pos < len(raw):
        end = raw.index(b"\n", pos)
        name, kind, size = raw[pos:end].decode().split()
        start = end + 1
        yield name, kind, raw[start:start + int(size)]
        pos = start + int(size) + 1


def image_parts(image, stub):
    """Parts of the old image, as raw bytes and as number lists. Parts that any file could
    have (mostly repeated values) and parts of our own stub are left out."""
    parts = set()
    for i in range(0, len(image) - CHUNK + 1, CHUNK):
        chunk = image[i:i + CHUNK]
        if len(set(chunk)) >= CHUNK // 2 and chunk not in stub:
            parts.add(chunk)
    return parts


NUMBER_LIST = re.compile(rb"(?:(?:0x[0-9a-fA-F]+|\d+)\s*,\s*){7,}(?:0x[0-9a-fA-F]+|\d+)?")


def has_part(data, parts):
    if any(p in data for p in parts):
        return True
    # The same values written as numbers, hexadecimal or decimal, at any position.
    for match in NUMBER_LIST.finditer(data):
        values = [int(n, 16 if n[:2] in (b"0x", b"0X") else 10)
                  for n in re.findall(rb"0x[0-9a-fA-F]+|\d+", match.group(0))]
        values = [v for v in values if v < 1 << 32]
        raw = struct.pack(f"<{len(values)}I", *values)
        if any(raw[i:i + CHUNK] in parts for i in range(0, len(raw) - CHUNK + 1, 4)):
            return True
    return False


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    branch, target = sys.argv[1], pathlib.Path(sys.argv[2]).resolve()
    if target.exists():
        sys.exit(f"{target} already exists")
    if ROOT == target or ROOT in target.parents:
        sys.exit("the new directory must be outside this repository")
    ref = f"refs/heads/{branch}"
    git("rev-parse", "--verify", ref + "^{commit}")

    old = old_versions(ref)
    if not old:
        sys.exit(f"no old boot ROM image in the history of {branch}")
    new = replacement()
    image = image_of(next(iter(old.values())))
    parts = image_parts(image, image_of_stub())
    # The search must find the old files, or finding nothing would prove nothing.
    if len(parts) < 100 or not all(has_part(data, parts) for data in old.values()) or not has_part(image, parts):
        sys.exit("the search does not find the old image in the old files")
    if has_part(new, parts):
        sys.exit("the replacement has a part of the old image")

    target.mkdir(parents=True)
    git("init", "--quiet", "--bare", f"--initial-branch={branch}", ".", cwd=target)
    old_marks, new_marks = target / "old-marks", target / "new-marks"
    stream = git("fast-export", "--signed-tags=strip", "--show-original-ids",
                 f"--export-marks={old_marks}", ref)
    stream, count = replace_blobs(stream, set(old.values()), new)
    if count != len(old):
        sys.exit(f"replaced {count} files instead of {len(old)}")
    git("fast-import", "--quiet", f"--export-marks={new_marks}", cwd=target, input=stream)
    git("fsck", "--full", "--strict", cwd=target)

    def marks(path):
        return dict(line.split() for line in path.read_text().splitlines())

    before, after = marks(old_marks), marks(new_marks)
    commits = git("rev-list", "--reverse", ref).decode().split()
    marks_by_commit = {sha: mark for mark, sha in before.items()}
    commit_map = {c: after[marks_by_commit[c]] for c in commits}
    (target / "commit-map.txt").write_text("".join(f"{a} {b}\n" for a, b in commit_map.items()))

    # 1. Same number of commits, and the same files at the end: the tip has only our stub.
    if len(commits) != int(git("rev-list", "--count", ref, cwd=target)):
        sys.exit("the number of commits is different")
    if git("rev-parse", ref + "^{tree}") != git("rev-parse", ref + "^{tree}", cwd=target):
        sys.exit("the files of the latest commit are different")
    # 2. No part of the old image in any object, reachable or not.
    total, bad = 0, []
    for name, kind, data in all_objects(target):
        total += 1
        if name in old or (kind != "tree" and has_part(data, parts)):
            bad.append(name)
    if bad:
        sys.exit("old boot ROM image found in: " + ", ".join(bad))
    print(f"{target}: {len(commits)} commits, {count} old file(s) replaced, and the same files at the end.")
    print(f"None of its {total} objects has any of the {len(parts)} parts of the old image that were searched for.")

    # 3. Old commit hashes in the latest files: they mean nothing in the public repository.
    print("\nOld commit hashes mentioned in the latest files:")
    quoted = 0
    # git grep exits with 1 when it finds nothing.
    grep = subprocess.run(["git", "grep", "-nIwoE", "[0-9a-f]{7,40}", ref, "--", "*.md"],
                          cwd=ROOT, capture_output=True, text=True)
    if grep.returncode > 1:
        sys.exit(grep.stderr)
    for line in grep.stdout.splitlines():
        place, word = line.removeprefix(ref + ":").rsplit(":", 1)
        hits = [c for c in commits if c.startswith(word)]
        if hits:
            quoted += 1
            print(f"  {place}: {word} is now {commit_map[hits[0]][:len(word)]}")
    print("  none" if quoted == 0 else "Update them before pushing (docs/publishing.md).")


def image_of_stub():
    """Our stub, as bytes."""
    text = (ROOT / PATH).read_text(encoding="utf-8")
    body = text[text.index("const CONTENT = ["):text.index("];")]
    words = [int(w, 16) for w in re.findall(r"0x[0-9a-f]{8}", body)]
    return struct.pack(f"<{len(words)}I", *words)


if __name__ == "__main__":
    main()
