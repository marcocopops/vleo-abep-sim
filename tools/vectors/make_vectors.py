#!/usr/bin/env python3
"""Golden vectors for the ground link codec (docs/icd-tmtc.md §12, REQ-QUA-004).

This script is a THIRD implementation of CRC-16/CCITT-FALSE, COBS and the
packet format, written independently from the C (fw/src/services/) and the
TypeScript (web/src/link/) codecs that the vectors test (rule GV-4). It is
anchored to published values, which it asserts before writing anything:
  - CRC-16/CCITT-FALSE check value: CRC("123456789") = 0x29B1;
  - the COBS encoding examples 1-11 of the Wikipedia article "Consistent
    Overhead Byte Stuffing" (algorithm: Cheshire & Baker, IEEE/ACM ToN 7(2), 1999).

The committed JSON in shared/vectors/ is the source of truth.
  python3 tools/vectors/make_vectors.py          write shared/vectors/*.json
  python3 tools/vectors/make_vectors.py --check  fail if the files differ from what this script produces
"""

import json
import sys
from pathlib import Path

OUT_DIR = Path(__file__).resolve().parents[2] / "shared" / "vectors"

APID_OBSW = 0x010


# --- Reference implementations -------------------------------------------

def crc16(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def cobs_encode(data: bytes) -> bytes:
    """Canonical COBS: no trailing 0x01 when the input ends on a full 254-byte block."""
    out = bytearray()
    block = bytearray()
    ended_full = False
    for b in data:
        ended_full = False
        if b == 0:
            out += bytes([len(block) + 1]) + block
            block = bytearray()
        else:
            block.append(b)
            if len(block) == 254:
                out += bytes([0xFF]) + block
                block = bytearray()
                ended_full = True
    if not ended_full:
        out += bytes([len(block) + 1]) + block
    return bytes(out)


def packet(ptype: str, apid: int, seq: int, service: int, subtype: int,
           data: bytes, time_ms: int = 0, *, version: int = 0, sec_flag: int = 1,
           seq_flags: int = 3, length_delta: int = 0, crc_xor: int = 0) -> bytes:
    """Build a packet. The keyword-only arguments make deliberately broken ones."""
    is_tc = ptype == "TC"
    sec = bytes([service, subtype]) + (b"" if is_tc else time_ms.to_bytes(4, "big"))
    body_len = len(sec) + len(data) + 2  # + CRC
    word0 = (version << 13) | ((1 if is_tc else 0) << 12) | (sec_flag << 11) | apid
    word1 = (seq_flags << 14) | seq
    hdr = word0.to_bytes(2, "big") + word1.to_bytes(2, "big") + \
        (body_len - 1 + length_delta).to_bytes(2, "big")
    p = hdr + sec + data
    return p + (crc16(p) ^ crc_xor).to_bytes(2, "big")


def frame(pkt: bytes) -> bytes:
    return cobs_encode(pkt) + b"\x00"


def hx(b: bytes) -> str:
    return b.hex().upper()


# --- Anchors ----------------------------------------------------------------

def check_anchors() -> None:
    assert crc16(b"123456789") == 0x29B1, "CRC-16/CCITT-FALSE check value"
    r = lambda a, b: bytes(range(a, b + 1))  # noqa: E731
    wikipedia = [  # (input, encoded without the 0x00 delimiter)
        (bytes([0x00]), bytes([0x01, 0x01])),
        (bytes([0x00, 0x00]), bytes([0x01, 0x01, 0x01])),
        (bytes([0x00, 0x11, 0x00]), bytes([0x01, 0x02, 0x11, 0x01])),
        (bytes([0x11, 0x22, 0x00, 0x33]), bytes([0x03, 0x11, 0x22, 0x02, 0x33])),
        (bytes([0x11, 0x22, 0x33, 0x44]), bytes([0x05, 0x11, 0x22, 0x33, 0x44])),
        (bytes([0x11, 0x00, 0x00, 0x00]), bytes([0x02, 0x11, 0x01, 0x01, 0x01])),
        (r(0x01, 0xFE), b"\xFF" + r(0x01, 0xFE)),
        (b"\x00" + r(0x01, 0xFE), b"\x01\xFF" + r(0x01, 0xFE)),
        (r(0x01, 0xFF), b"\xFF" + r(0x01, 0xFE) + b"\x02\xFF"),
        (r(0x02, 0xFF) + b"\x00", b"\xFF" + r(0x02, 0xFF) + b"\x01\x01"),
        (r(0x03, 0xFF) + b"\x00\x01", b"\xFE" + r(0x03, 0xFF) + b"\x02\x01"),
    ]
    for i, (dec, enc) in enumerate(wikipedia, start=1):
        assert cobs_encode(dec) == enc, f"COBS Wikipedia example {i}"


# --- Vectors ----------------------------------------------------------------

def crc_vectors():
    v = [
        ("crc-check-123456789", b"123456789", "CRC catalogue check value"),
        ("crc-empty", b"", "initial value only"),
        ("crc-single-zero", b"\x00", None),
        ("crc-all-ff-8", b"\xFF" * 8, None),
        ("crc-ping-tc-header", bytes.fromhex("1810C00000031101"), "ICD §10 TC(17,1)"),
    ]
    out = []
    for vid, data, src in v:
        e = {"id": vid, "kind": "crc", "input": hx(data), "crc": f"{crc16(data):04X}"}
        if src:
            e["source"] = src
        out.append(e)
    return out


def cobs_vectors():
    r = lambda a, b: bytes(range(a, b + 1))  # noqa: E731
    v = [
        ("cobs-empty", b"", None),
        ("cobs-wikipedia-1", b"\x00", "Wikipedia example 1"),
        ("cobs-wikipedia-2", b"\x00\x00", "Wikipedia example 2"),
        ("cobs-wikipedia-3", b"\x00\x11\x00", "Wikipedia example 3"),
        ("cobs-wikipedia-4", b"\x11\x22\x00\x33", "Wikipedia example 4"),
        ("cobs-wikipedia-5", b"\x11\x22\x33\x44", "Wikipedia example 5"),
        ("cobs-wikipedia-6", b"\x11\x00\x00\x00", "Wikipedia example 6"),
        ("cobs-wikipedia-7", r(0x01, 0xFE), "Wikipedia example 7: 254 non-zero bytes, no trailing code"),
        ("cobs-wikipedia-8", b"\x00" + r(0x01, 0xFE), "Wikipedia example 8"),
        ("cobs-wikipedia-9", r(0x01, 0xFF), "Wikipedia example 9"),
        ("cobs-wikipedia-10", r(0x02, 0xFF) + b"\x00", "Wikipedia example 10"),
        ("cobs-wikipedia-11", r(0x03, 0xFF) + b"\x00\x01", "Wikipedia example 11"),
        ("cobs-508-nonzero", (r(0x01, 0xFE) * 2), "two full blocks, canonical form"),
        ("cobs-256-zeros", b"\x00" * 256, "largest packet, all zeros"),
    ]
    out = []
    for vid, data, src in v:
        e = {"id": vid, "kind": "cobs", "decoded": hx(data), "encoded": hx(cobs_encode(data))}
        if src:
            e["source"] = src
        out.append(e)
    errors = [
        ("cobs-err-empty", b"", "empty"),
        ("cobs-err-code-zero", b"\x00", "zero_byte"),
        ("cobs-err-zero-in-block", b"\x03\x11\x00", "zero_byte"),
        ("cobs-err-truncated-1", b"\x03\x11", "truncated"),
        ("cobs-err-truncated-ff", b"\xFF\x01\x02", "truncated"),
    ]
    for vid, enc, err in errors:
        out.append({"id": vid, "kind": "cobs_error", "encoded": hx(enc), "error": err})
    return out


def packet_vectors():
    hk_sid1 = bytes([1, 1, 0, 0]) + (42).to_bytes(4, "big") + \
        b"".join(x.to_bytes(2, "big") for x in (3, 1, 2, 1, 4, 0))
    # M2 (ICD v0.4): density 200000 pg/m3, status 6 (OUT_OF_RANGE), reserved, 258 failed reads.
    hk_sid1_m2 = hk_sid1 + (200000).to_bytes(4, "big") + bytes([6, 0]) + (258).to_bytes(2, "big")
    # M4 (ICD v0.5): status 4 (FAULT), flags FAULT | TIMED_OUT, fault code 2, command 6000 uN,
    # measured 2669 uN, 300 errors, with reserved fields at 0.
    hk_sid1_m4 = hk_sid1_m2 + bytes([4, 0x84, 2, 0]) + \
        b"".join(x.to_bytes(2, "big") for x in (6000, 2669, 300, 0))
    # M5 (ICD v0.6): active faults 0x0A (thruster unit, thrust shortfall), reserved fields at 0.
    hk_sid1_m5 = hk_sid1_m4 + bytes([0x0A, 0, 0, 0])
    v = [
        ("pkt-tc-ping", "ICD §10", dict(ptype="TC", apid=APID_OBSW, seq=0, service=17, subtype=1, data=b"")),
        ("pkt-tm-accept-ping", "ICD §10", dict(ptype="TM", apid=APID_OBSW, seq=0, service=1, subtype=1,
                                              data=bytes.fromhex("1810C000"), time_ms=1500)),
        ("pkt-tm-alive", "ICD §10", dict(ptype="TM", apid=APID_OBSW, seq=1, service=17, subtype=2,
                                         data=b"", time_ms=1500)),
        ("pkt-tc-mode-nominal", None, dict(ptype="TC", apid=APID_OBSW, seq=7, service=128, subtype=1,
                                           data=b"\x02")),
        ("pkt-tc-param-get-2", None, dict(ptype="TC", apid=APID_OBSW, seq=8, service=20, subtype=1,
                                          data=bytes.fromhex("0200010002"))),
        ("pkt-tc-param-set-hk", None, dict(ptype="TC", apid=APID_OBSW, seq=9, service=20, subtype=3,
                                           data=bytes.fromhex("01000100000BB8"))),
        ("pkt-tm-accept-fail", None, dict(ptype="TM", apid=APID_OBSW, seq=2, service=1, subtype=2,
                                          data=bytes.fromhex("1810C00A00070001"), time_ms=0x01020304)),
        ("pkt-tm-hk-sid1", "ICD §7.2 layout", dict(ptype="TM", apid=APID_OBSW, seq=3, service=3, subtype=25,
                                                   data=hk_sid1, time_ms=42000)),
        ("pkt-tm-hk-sid1-m2", "ICD §7.2 layout, M2 fields", dict(
            ptype="TM", apid=APID_OBSW, seq=4, service=3, subtype=25, data=hk_sid1_m2, time_ms=42000)),
        ("pkt-tm-hk-sid1-m4", "ICD §7.2 layout, M4 fields", dict(
            ptype="TM", apid=APID_OBSW, seq=5, service=3, subtype=25, data=hk_sid1_m4, time_ms=42000)),
        ("pkt-tm-hk-sid1-m5", "ICD §7.2 layout, M5 field", dict(
            ptype="TM", apid=APID_OBSW, seq=6, service=3, subtype=25, data=hk_sid1_m5, time_ms=42000)),
        ("pkt-tm-event-boot", "ICD §7.3", dict(ptype="TM", apid=APID_OBSW, seq=0, service=5, subtype=1,
                                               data=bytes.fromhex("000100") + b"v0.1-test".ljust(16, b"\x00"),
                                               time_ms=0)),
        ("pkt-tc-seq-max", "sequence count 0x3FFF", dict(ptype="TC", apid=APID_OBSW, seq=0x3FFF, service=17,
                                                         subtype=1, data=b"")),
        ("pkt-tm-max-len", "256-byte packet: COBS block boundary", dict(
            ptype="TM", apid=APID_OBSW, seq=0x1234, service=5, subtype=1,
            data=bytes((i % 255) + 1 for i in range(242)), time_ms=0xFFFFFFFF)),
        ("pkt-tm-max-len-zeros", "256-byte packet, zero data", dict(
            ptype="TM", apid=APID_OBSW, seq=5, service=5, subtype=1, data=b"\x00" * 242, time_ms=0)),
        ("pkt-tm-other-apid", "ground accepts any APID it is told to", dict(
            ptype="TM", apid=0x7FE, seq=0, service=17, subtype=2, data=b"", time_ms=1)),
    ]
    out = []
    for vid, src, f in v:
        p = packet(f["ptype"], f["apid"], f["seq"], f["service"], f["subtype"], f["data"], f.get("time_ms", 0))
        assert len(p) <= 256
        fields = {"type": f["ptype"], "apid": f["apid"], "seq_count": f["seq"],
                  "service": f["service"], "subtype": f["subtype"], "data": hx(f["data"])}
        if f["ptype"] == "TM":
            fields["time_ms"] = f.get("time_ms", 0)
        e = {"id": vid, "kind": "packet", "fields": fields, "packet": hx(p), "frame": hx(frame(p))}
        if src:
            e["source"] = src
        out.append(e)
    return out


def frame_error_vectors():
    ping = packet("TC", APID_OBSW, 0, 17, 1, b"")
    bad_crc = ping[:-1] + bytes([ping[-1] ^ 0x01])
    long_pkt = packet("TM", APID_OBSW, 0, 5, 1, bytes(range(1, 244)), 0)  # 257 bytes
    assert len(long_pkt) == 257
    v = [
        ("frm-err-crc", bad_crc, "crc", "ping with one CRC bit flipped"),
        ("frm-err-crc-data", ping[:6] + b"\x11\x02" + ping[8:], "crc", "subtype changed, CRC not updated"),
        ("frm-err-apid", packet("TC", 0x011, 0, 17, 1, b""), "apid", "valid ping for APID 0x011"),
        ("frm-err-length-long", packet("TC", APID_OBSW, 0, 17, 1, b"", length_delta=1), "length",
         "length field one too large"),
        ("frm-err-length-short", packet("TC", APID_OBSW, 0, 17, 1, b"\x00", length_delta=-1), "length",
         "length field one too small"),
        ("frm-err-too-short-7", ping[:7], "too_short", "shorter than header + CRC"),
        ("frm-err-tm-too-short", _tm_without_time(), "too_short",
         "TM type with a 2-byte secondary header"),
        ("frm-err-version", packet("TC", APID_OBSW, 0, 17, 1, b"", version=1), "header", "version 1"),
        ("frm-err-no-sec-hdr", packet("TC", APID_OBSW, 0, 17, 1, b"", sec_flag=0), "header",
         "secondary header flag 0"),
        ("frm-err-seq-flags", packet("TC", APID_OBSW, 0, 17, 1, b"", seq_flags=1), "header",
         "segmented packet"),
        ("frm-err-too-long", long_pkt, "too_long", "257-byte packet"),
    ]
    out = []
    for vid, p, err, src in v:
        out.append({"id": vid, "kind": "frame_error", "frame": hx(cobs_encode(p)),
                    "accept_apid": APID_OBSW, "error": err, "source": src})
    out.append({"id": "frm-err-cobs", "kind": "frame_error", "frame": hx(b"\x05\x18\x10"),
                "accept_apid": APID_OBSW, "error": "cobs", "source": "code byte past the end"})
    return out


def _tm_without_time() -> bytes:
    """A TM-type packet only 12 bytes long (valid CRC and length): too short for a TM."""
    hdr = (0x0800 | APID_OBSW).to_bytes(2, "big") + (0xC000).to_bytes(2, "big") + (5).to_bytes(2, "big")
    p = hdr + bytes([17, 2, 0, 0])
    return p + crc16(p).to_bytes(2, "big")


def stream_vectors():
    ping = frame(packet("TC", APID_OBSW, 0, 17, 1, b""))
    ping2 = frame(packet("TC", APID_OBSW, 1, 17, 1, b""))
    return [
        {"id": "stream-two-frames-extra-delimiters", "kind": "stream",
         "source": "FR-1: leading and repeated 0x00 are ignored",
         "input": hx(b"\x00\x00" + ping + b"\x00" + ping2),
         "events": [{"frame": hx(ping[:-1])}, {"frame": hx(ping2[:-1])}]},
        {"id": "stream-overflow-then-frame", "kind": "stream",
         "source": "FR-3: 259 bytes without 0x00 are discarded, then resync",
         "input": hx(b"\x01" * 259 + b"\x00" + ping),
         "events": [{"overflow": True}, {"frame": hx(ping[:-1])}]},
        {"id": "stream-max-frame-accepted", "kind": "stream",
         "source": "FR-3: 258 bytes is the longest frame",
         "input": hx(b"\x01" * 258 + b"\x00"),
         "events": [{"frame": hx(b"\x01" * 258)}]},
    ]


FILES = {
    "crc.json": ("CRC-16/CCITT-FALSE (ICD §4.3)", crc_vectors),
    "cobs.json": ("COBS encoding, canonical form (ICD §3)", cobs_vectors),
    "packet.json": ("Valid packets: fields <-> packet bytes <-> frame bytes (ICD §4)", packet_vectors),
    "frame_error.json": ("Frames a receiver must discard, with the rejection class (ICD §3 FR-4)",
                         frame_error_vectors),
    "stream.json": ("Byte stream -> frames, delimiter handling (ICD §3 FR-1, FR-3)", stream_vectors),
}


def render():
    rendered = {}
    for name, (desc, fn) in FILES.items():
        doc = {"description": desc,
               "generated_by": "tools/vectors/make_vectors.py (do not edit by hand)",
               "vectors": fn()}
        rendered[name] = json.dumps(doc, indent=2) + "\n"
    ids = [v["id"] for text in rendered.values() for v in json.loads(text)["vectors"]]
    assert len(ids) == len(set(ids)), "duplicate vector id"
    return rendered


def main() -> int:
    check_anchors()
    rendered = render()
    if "--check" in sys.argv[1:]:
        stale = [n for n, t in rendered.items()
                 if not (OUT_DIR / n).exists() or (OUT_DIR / n).read_text() != t]
        extra = sorted(p.name for p in OUT_DIR.glob("*.json") if p.name not in rendered)
        for n in stale:
            print(f"vectors: {n} differs from tools/vectors/make_vectors.py output", file=sys.stderr)
        for n in extra:
            print(f"vectors: {n} is not produced by the generator", file=sys.stderr)
        return 1 if (stale or extra) else 0
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for n, t in rendered.items():
        (OUT_DIR / n).write_text(t)
    print(f"vectors: wrote {len(rendered)} files to {OUT_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
