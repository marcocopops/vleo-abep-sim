# ADR 0002: Frame the ground link with COBS

- **Status:** proposed by Claude (M1, 2026-11-28); part of `docs/icd-tmtc.md`, accepted with it
- **Deciders:** Marc-Antoine Meunier

## Context

The ground link is a plain UART byte stream (`docs/icd-tmtc.md` §2). A UART only carries
bytes, not packets. The receiver must find where each packet starts and ends, including
after bytes are lost or corrupted, or after it joins the stream mid-packet (reset of
either side). The packets are binary, so any byte value can appear inside them.

## Decision

Encode each packet with **COBS** (Consistent Overhead Byte Stuffing, Cheshire & Baker,
IEEE/ACM ToN 1999) and end it with one `0x00` delimiter.

## Reasons

- **Resynchronisation is immediate.** `0x00` never appears inside an encoded frame, so
  a receiver that is lost throws bytes away up to the next `0x00` and starts clean on
  the next frame. Nothing has to time out.
- **Bounded overhead:** at most 1 byte per 254, plus the delimiter. The worst case is
  known at compile time (`COBS_MAX_ENCODED_LEN`), so buffers are static
  (no dynamic allocation, CLAUDE.md §4).
- **Simple to implement and to test:** about 60 lines of C, no state carried between
  frames, and published examples to check against (golden vectors, ICD §12).
- It is independent of the packet layer: the CRC-16 inside the packet detects
  corruption, and COBS only finds the boundaries.

## Alternatives considered

- **SLIP** (RFC 1055, `0xC0` delimiter with escape sequences): also self-synchronising,
  but the overhead depends on the data. A packet full of `0xC0`/`0xDB` doubles in size, so
  the worst-case buffer is 2× the packet.
- **Length prefix (no delimiter):** the simplest encoder, but after one lost or extra
  byte the receiver reads a wrong length and stays out of step. It then needs a sync
  word search plus a timeout to recover, which is more code and harder to test.
- **HDLC-style bit or byte stuffing with flags:** proven on serial links, but byte
  stuffing has the same variable overhead as SLIP, and bit stuffing is for synchronous
  links, not a UART.

## Consequences

- Both codecs (C and TypeScript) must agree on the **canonical** form: no extra `0x01`
  code byte after a final full 254-byte block. Decoders accept both forms, encoders
  produce only the canonical one, and the golden vectors pin this down (Wikipedia
  example 7).
- The receiver needs one frame buffer of 258 bytes (FR-3). An over-long frame is dropped
  whole until the next delimiter.
