# ICD: ground link TM/TC (UART0)

| | |
|---|---|
| Status | **v0.6.** v0.6: fault detection (FDIR) additions from the approved M5 plan, listed in §16. v0.5: PPU-01 and control additions from the approved M4 plan, listed in §15. The §13 clarifications (v0.3) still await owner approval. v0.4: DENS-01 additions from the approved M2 plan, listed in §14. v0.2: §11 defaults and the M1 requirements review accepted by the owner (2026-11-28). v0.3: details fixed during M1 implementation, listed in §13 |
| Owner | Marc-Antoine Meunier |
| Drafted by | Claude |
| Applies from | M1 |

This document defines the telemetry (TM) and telecommand (TC) protocol between the
satellite firmware (`fw/`) and the ground segment (`web/src/link/`). Both sides
implement it independently and are checked against the same golden vectors in
`shared/vectors/`.

The packet format is **inspired by** CCSDS Space Packets (CCSDS 133.0-B) and the
ECSS PUS services (ECSS-E-ST-70-41C). It is **not** compliant with either: fields
are simplified, and only a few services exist.

## 1. Conventions

- **Byte order:** big-endian (most significant byte first) for every multi-byte field.
- **Bit numbering:** this document describes bit fields with masks (`0x0800`),
  never with bit indices, to avoid the CCSDS "bit 0 is the MSB" confusion.
- **Types:** `u8`, `u16`, `u32`, `i32` are unsigned/signed fixed-width integers.
  No floating point on the wire: physical values are scaled integers with the
  unit given in the field table (for example `i32`, µN).
- **Reserved** fields are sent as 0 and ignored on reception.

## 2. Physical layer

| Item | Value |
|---|---|
| Interface | RP2040 UART0, GP0 = TX (satellite → ground), GP1 = RX (ground → satellite) |
| Settings | 115200 baud, 8 data bits, no parity, 1 stop bit, no flow control |
| Content | **Binary frames only.** No ASCII text after M1 (the M0 banner is removed; logs travel as events, §7.3) |

### 2.1 Ground-side pacing constraint (emulator)

rp2040js delivers TC bytes with `UART.feedByte()`, which pushes into a 32-entry RX
FIFO and **silently drops the byte when the FIFO is full**
(`rp2040js/src/peripherals/uart.ts`, `src/utils/fifo.ts`). It does not model baud
timing or overrun flags (see `docs/emulator-support.md`). The ground segment
therefore **must not feed bytes faster than the line rate**: at most one byte per
86.8 µs of *emulated* time (10 bits at 115200 baud). The firmware drains the RX
FIFO from the UART interrupt into a software ring buffer, so it keeps up at line
rate on both the emulator and a real Pico.

## 3. Framing (COBS)

Every packet (§4) is encoded with **COBS** (Consistent Overhead Byte Stuffing) and
followed by a single `0x00` delimiter:

```
frame = COBS(packet) 0x00
```

COBS removes every `0x00` from the packet, so `0x00` can only mean "end of frame".
A receiver that joins mid-stream, or loses bytes, resynchronises at the next
`0x00`. Cost: at most 1 extra byte per 254 bytes, plus the delimiter.

| Rule | |
|---|---|
| FR-1 | A sender may emit extra `0x00` bytes between frames (for example one before the first frame after boot). A receiver ignores empty frames. |
| FR-2 | Maximum packet length is **256 bytes** (before COBS). Maximum frame length is therefore 256 + 2 (COBS overhead) + 1 (delimiter) = **259 bytes**. |
| FR-3 | A receiver that accumulates more than 258 bytes without a `0x00` discards them, counts one discarded frame, then waits for the next `0x00`. |
| FR-4 | A frame that fails COBS decoding, decodes to more than 256 bytes, is shorter than the minimum packet (§4), has a packet length that disagrees with the decoded length, fails the CRC, has a version other than 0, a secondary header flag of 0 or sequence flags other than `0b11`, or (TC only) carries an unknown APID (§4.4) is **discarded without being executed and without any reply**, and counted in `tc_discarded` (§7.2; CRC failures are also counted in `link_crc_errors`). Implements REQ-LINK-002. |

## 4. Packet format

```
+---------------------------+----------------------------------------------+
| Primary header (6 bytes)  | Packet data field (4 .. 250 bytes)           |
|                           | secondary header | application data | CRC-16 |
+---------------------------+----------------------------------------------+
```

### 4.1 Primary header (6 bytes, CCSDS-inspired)

| Offset | Size | Field | Mask | Value |
|---|---|---|---|---|
| 0 | u16 | Version | `0xE000` | `0b000` |
| | | Type | `0x1000` | `0` = TM, `1` = TC |
| | | Secondary header flag | `0x0800` | always `1` |
| | | APID | `0x07FF` | §4.4 |
| 2 | u16 | Sequence flags | `0xC000` | always `0b11` (unsegmented) |
| | | Sequence count | `0x3FFF` | §4.5 |
| 4 | u16 | Packet data length | | number of bytes in the packet data field **minus 1** (CCSDS convention), CRC included |

### 4.2 Secondary headers (PUS-inspired)

**TC secondary header (2 bytes)**

| Offset | Size | Field |
|---|---|---|
| 6 | u8 | Service type |
| 7 | u8 | Service subtype |

**TM secondary header (6 bytes)**

| Offset | Size | Field |
|---|---|---|
| 6 | u8 | Service type |
| 7 | u8 | Service subtype |
| 8 | u32 | On-board time: milliseconds since firmware boot (wraps after ~49.7 days) |

### 4.3 Packet error control: CRC-16/CCITT-FALSE

The **last 2 bytes** of every packet are a CRC computed over all preceding bytes
(primary header + secondary header + application data), sent big-endian.

| Parameter | Value |
|---|---|
| Width / polynomial | 16 bits, `0x1021` (x¹⁶ + x¹² + x⁵ + 1) |
| Initial value | `0xFFFF` |
| Input / output reflected | no / no |
| Final XOR | `0x0000` |
| Check value | CRC of ASCII `"123456789"` = `0x29B1` |

A useful property for the receiver: running the CRC over the whole packet
*including* the two CRC bytes gives `0x0000`.

### 4.4 APIDs

| APID | Use |
|---|---|
| `0x010` | On-board software (all TM and TC in M1) |
| `0x7FF` | Reserved (CCSDS idle packet), never sent |
| others | Reserved for later (for example a second node at M14) |

A TC with an unknown APID is discarded silently (FR-4, REQ-LINK-002): it may be addressed to another node on a shared link, so this node must not answer it.

### 4.5 Sequence counts

- **TM:** the firmware keeps one counter per APID, starts at 0 after boot, adds 1
  per TM packet sent, wraps from `0x3FFF` to 0. The ground detects lost TM from
  gaps.
- **TC:** set by the ground (one counter, same wrap rule). The firmware does not
  check it; it only echoes it in the verification reports (§6), so the ground
  can match each report to its TC.

### 4.6 Size limits

| | Minimum packet | Maximum packet | Maximum application data |
|---|---|---|---|
| TC | 10 bytes | 256 bytes | 246 bytes |
| TM | 14 bytes | 256 bytes | 242 bytes |

## 5. Service overview

| Service | Name | TC (ground → sat) | TM (sat → ground) |
|---|---|---|---|
| 1 | Request verification | | (1,1) acceptance success, (1,2) acceptance failure |
| 3 | Housekeeping | | (3,25) housekeeping report, periodic |
| 5 | Event reporting | | (5,1) info, (5,2) low, (5,3) medium, (5,4) high severity |
| 17 | Test | (17,1) are-you-alive | (17,2) are-you-alive response |
| 20 | Parameter management | (20,1) get, (20,3) set | (20,2) parameter value report |
| 128 | Mode management (mission-specific) | (128,1) set mode | (via event 5,1 `MODE_CHANGED`) |

Service numbers follow PUS where a matching PUS service exists. Mode management
has no direct PUS equivalent, so it uses the mission-specific range (128–255).

## 6. Service 1: request verification

Every TC that **passes framing and CRC checks** (§3) gets exactly one report:
TM(1,1) if accepted, TM(1,2) if rejected. Acceptance checks run in this order and
the first failure is reported: type bit, service/subtype, length, arguments, mode.
A TC that is accepted is executed immediately; its effect is then visible in the
corresponding TM (for example TM(17,2), TM(20,2), or a `MODE_CHANGED` event).

Execution reports (PUS (1,7)/(1,8)) are not used: no TC in this ICD runs for
longer than one scheduler cycle.

**TM(1,1) acceptance success**, application data (4 bytes):

| Size | Field |
|---|---|
| u16 | Bytes 0–1 of the TC primary header (packet ID) |
| u16 | Bytes 2–3 of the TC primary header (sequence control) |

**TM(1,2) acceptance failure**, application data (8 bytes):

| Size | Field |
|---|---|
| u16 | TC packet ID |
| u16 | TC sequence control |
| u16 | Failure code (table below) |
| u16 | Failure data (meaning per code; 0 if unused) |

| Code | Name | Failure data |
|---|---|---|
| 1 | *Reserved* (was `BAD_APID`; unknown APIDs are discarded, FR-4) | — |
| 2 | `BAD_SERVICE` | received service type |
| 3 | `BAD_SUBTYPE` | received subtype |
| 4 | `BAD_LENGTH` | received application data length |
| 5 | `BAD_PARAM_ID` | offending parameter ID |
| 6 | `BAD_VALUE` | offending parameter ID, or the mode value for (128,1) |
| 7 | `NOT_ALLOWED` | current mode (§9) for (128,1); parameter ID for (20,3) |
| 8 | `BAD_TYPE` | received type bit (a TM sent to the satellite) |

## 7. Service 3 and 5: housekeeping and events

### 7.1 TM(3,25) housekeeping report

Sent periodically, every `HK_PERIOD_MS` (parameter, default 1000 ms), and not on
request in M1.

The application data starts with a **structure ID** (`u8`), which identifies the
layout. M1 defines SID 1.

**Extension rule:** fields are only ever **appended** to a structure. A decoder
reads the fields it knows and ignores trailing bytes, so an older ground segment
still works with a newer firmware. Removing or changing a field requires a new
SID.

### 7.2 SID 1: platform housekeeping

| Offset in app data | Size | Field | Unit / values | From |
|---|---|---|---|---|
| 0 | u8 | SID | `1` | M1 |
| 1 | u8 | Mode | §9 | M1 |
| 2 | u16 | Reserved | 0 | M1 |
| 4 | u32 | Uptime | s | M1 |
| 8 | u16 | `tc_accepted` | count since boot, saturating at 65535 | M1 |
| 10 | u16 | `tc_rejected` | count, saturating | M1 |
| 12 | u16 | `tc_discarded` | count, saturating: every frame discarded under FR-3/FR-4 (COBS, length, CRC, unknown APID, overflow) | M1 |
| 14 | u16 | `link_crc_errors` | count, saturating; subset of `tc_discarded` | M1 |
| 16 | u16 | `events_sent` | count, saturating | M1 |
| 18 | u16 | `events_dropped` | count, saturating (rate-limited or queue full) | M1 |
| 20 | u32 | `density` | pg/m³ (1e-15 kg/m³): last valid DENS-01 value, 0 if there has been none since boot | M2 |
| 24 | u8 | `dens_status` | status of the latest DENS-01 check or read, codes in `docs/devices/dens01.md` §5 | M2 |
| 25 | u8 | Reserved | 0 | M2 |
| 26 | u16 | `dens_read_failures` | periodic reads without a valid value since boot, saturating | M2 |
| 28 | u8 | `ppu_status` | status of the latest PPU-01 check or exchange, codes in `docs/devices/ppu01.md` §5 | M4 |
| 29 | u8 | `ppu_flags` | PPU-01 `STATUS` (`ppu01.md` §2.4) from the last valid reply, 0 if none since boot | M4 |
| 30 | u8 | `ppu_fault_code` | PPU-01 `FAULT_CODE` (`ppu01.md` §2.4) from the last valid reply, 0 if none since boot | M4 |
| 31 | u8 | Reserved | 0 | M4 |
| 32 | u16 | `thrust_cmd` | µN: thrust command of the latest control cycle, 0 if the PPU-01 boot check failed | M4 |
| 34 | u16 | `thrust_meas` | µN: thrust reported by PPU-01 in the last valid reply, 0 if none since boot | M4 |
| 36 | u16 | `ppu_errors` | exchanges with a status other than `OK` since boot, saturating | M4 |
| 38 | u16 | Reserved | 0 | M4 |
| 40 | u8 | `active_faults` | bit mask of the active faults (§7.4) | M5 |
| 41 | u8 | Reserved | 0 | M5 |
| 42 | u16 | Reserved | 0 | M5 |

M1 total: 20 bytes of application data, 34-byte TM packet.
M2 total: 28 bytes of application data, 42-byte TM packet.
M4 total: 40 bytes of application data, 54-byte TM packet.
M5 total: 44 bytes of application data, 58-byte TM packet.

### 7.3 Events: TM(5,x)

The subtype gives the severity: 1 info, 2 low, 3 medium, 4 high.
Application data:

| Size | Field |
|---|---|
| u16 | Event ID |
| 0 .. 64 bytes | Auxiliary data, layout fixed per event ID |

| Event ID | Name | Subtype | Auxiliary data |
|---|---|---|---|
| `0x0001` | `BOOT` | 1 | `u8` reset cause (0 = unknown, filled at M9) + 16 bytes firmware version, ASCII, NUL-padded (`git describe`, truncated) |
| `0x0002` | `MODE_CHANGED` | 1 | `u8` from mode, `u8` to mode, `u8` cause (0 = TC, 1 = FDIR, 2 = boot sequence) |
| `0x0003` | `LINK_ERRORS` | 2 | `u16` discarded frames, `u16` of which CRC errors, since the last `LINK_ERRORS` event |
| `0x00F0` | `LOG` | 1 | 1 .. 64 bytes ASCII text, no terminator (debug log, replaces printf) |
| `0x0100` | `DENS_INIT_FAILED` | 3 | DENS-01 boot check failed (REQ-SENS-002): `u8` status (`docs/devices/dens01.md` §5), `u8` expected identifier, `u8` received identifier (0 if none was read) |
| `0x0101` | `PPU_INIT_FAILED` | 3 | PPU-01 boot check failed (REQ-PPU-002): `u8` status (`docs/devices/ppu01.md` §5), `u8` expected identifier, `u8` received identifier (0 if the reply checksum is wrong) |
| `0x0102` | `INSUFFICIENT_INTAKE` | 3 | Density below `DENSITY_MIN` in NOMINAL (REQ-CTL-003): `u32` density, `u32` `DENSITY_MIN`, both in pg/m³. Sent once each time the condition begins |
| `0x0103` | `SENSOR_FAULT` | 4 | DENS-01 fault (REQ-FDIR-001/002): `u8` status of the last read (`docs/devices/dens01.md` §5), `u8` consecutive reads without a valid value |
| `0x0104` | `PPU_FAULT` | 4 | PPU-01 reports a fault (REQ-FDIR-003): `u8` `FAULT_CODE`, `u8` `STATUS` (`docs/devices/ppu01.md` §2.4) |
| `0x0105` | `PPU_LINK_FAULT` | 4 | Failed PPU-01 exchanges (REQ-FDIR-004): `u8` status of the last exchange (`docs/devices/ppu01.md` §5), `u8` consecutive failures |
| `0x0106` | `THRUST_SHORTFALL` | 3 | Thrust below the command (REQ-FDIR-006): `u16` previous cycle's command, `u16` measured thrust, both in µN |
| `0x0107` | `FAULT_CLEARED` | 1 | A fault has ended (REQ-FDIR-005/006): `u8` its bit (§7.4) |
| `0x0108`–`0x01FF` | Reserved for later FDIR events | | |

**Rate limit:** `LINK_ERRORS` is sent at most once per second, aggregating the
errors in between. Other events are queued (8 entries); when the queue is full
the new event is dropped and `events_dropped` is incremented.

When a fault also changes the mode, its event comes before `MODE_CHANGED` (cause 1, FDIR).

### 7.4 Fault bits

Used in `active_faults` (§7.2) and `FAULT_CLEARED` (§7.3). Rules: REQ-FDIR-001 to 006.

| Bit | Fault | Start event | Blocks SAFE → `NOMINAL` |
|---|---|---|---|
| `0x01` | DENS-01 | `SENSOR_FAULT` | yes |
| `0x02` | PPU-01 internal fault | `PPU_FAULT` | yes |
| `0x04` | PPU-01 link | `PPU_LINK_FAULT` | yes |
| `0x08` | Thrust shortfall | `THRUST_SHORTFALL` | no |

A failed boot check sets no bit. `dens_status` or `ppu_status` shows it. If the PPU-01 fault code
changes while its fault is active, `ppu_fault_code` shows the new code, and there is no second event.

## 8. Services 17, 20 and 128

### 8.1 TC(17,1) are-you-alive → TM(17,2)

No application data in either direction. Expected exchange: TM(1,1), then TM(17,2).

### 8.2 Parameter management

Every parameter value is carried as **4 bytes** (`u32` or `i32` as stated in the
table), whatever its range, so the codec needs no per-type logic.

**TC(20,1) get parameters**: `u8` N (1..8), then N × `u16` parameter ID.
N outside 1..8, or an application data length other than 1 + 2N (get) or 1 + 6N (set),
is rejected with `BAD_LENGTH` (failure data: the received length).
→ TM(1,1), then **TM(20,2)**: `u8` N, then N × (`u16` ID, 4-byte value), in request order.

**TC(20,3) set parameters**: `u8` N (1..8), then N × (`u16` ID, 4-byte value).
All entries are checked before any is applied: if one ID or value is invalid, the
whole TC is rejected and nothing changes. On success, TM(1,1) only; the ground
reads back with (20,1) if needed.

| ID | Name | Type | Unit | Range | Default | Writable |
|---|---|---|---|---|---|---|
| `0x0001` | `HK_PERIOD_MS` | u32 | ms | 100..10000, multiple of 100 (the scheduler tick); a new value takes effect after the report in progress | 1000 | yes |
| `0x0002` | `FW_BUILD_ID` | u32 | — | — | first 8 hex digits of the git commit, 0 if unknown | no (set → `NOT_ALLOWED`) |
| `0x0100` | `DENSITY_MIN` | u32 | pg/m³ | 1 000..1 000 000; the `INSUFFICIENT_INTAKE` condition ends at 110 % of it, rounded down | 20 000 | yes |
| `0x0110` | `SENSOR_FAIL_LIMIT` | u32 | reads | 1..100 | 3 | yes |
| `0x0111` | `SENSOR_STUCK_LIMIT` | u32 | samples | 20..1000 | 50 | yes |
| `0x0112` | `PPU_FAIL_LIMIT` | u32 | exchanges | 1..100 | 3 | yes |

A new limit applies from the next control cycle, including to a count in progress. None can be 0,
so these parameters can delay a reaction but not turn it off.

Parameters live in RAM and return to their defaults on reset (persistence and
checksum: M9).

### 8.3 TC(128,1) set mode

Application data: `u8` target mode (§9).

**Mode transition table for TCs** (referenced by REQ-MOD-004). Rows are the
current mode, columns the requested mode. Transitions made by the firmware itself
(BOOT → SAFE, FDIR → SAFE) are not commanded and are not covered here.

| Current \ requested | `BOOT` (0) | `SAFE` (1) | `NOMINAL` (2) | `LOW_POWER` (3) | ≥ 4 |
|---|---|---|---|---|---|
| `BOOT` | `BAD_VALUE` | `NOT_ALLOWED` | `NOT_ALLOWED` | `BAD_VALUE` | `BAD_VALUE` |
| `SAFE` | `BAD_VALUE` | accepted, no change | **accepted → NOMINAL** | `BAD_VALUE` | `BAD_VALUE` |
| `NOMINAL` | `BAD_VALUE` | **accepted → SAFE** | accepted, no change | `BAD_VALUE` | `BAD_VALUE` |

`BAD_VALUE` means the mode can never be commanded, and `NOT_ALLOWED` that it
cannot be commanded from the current mode. A rejected TC gets TM(1,2) and the mode
does not change. On a change, the firmware sends TM(1,1), then event `MODE_CHANGED`.
**Condition on SAFE → `NOMINAL`:** if the DENS-01 or the PPU-01 boot check failed
(REQ-SENS-002, REQ-PPU-002), this request is rejected with `NOT_ALLOWED` until the next reset.
It is also rejected with `NOT_ALLOWED` while a blocking fault (§7.4) is active (REQ-FDIR-005).

"accepted, no change" sends TM(1,1) and no event. `LOW_POWER` becomes commandable
at M7, when this table is revised.

## 9. Mode values

| Value | Mode | Notes |
|---|---|---|
| 0 | `BOOT` | Initialisation; leaves automatically to `SAFE` |
| 1 | `SAFE` | Thrust 0; leaving requires a TC |
| 2 | `NOMINAL` | Closed-loop thrust (from M4) |
| 3 | `LOW_POWER` | Reserved (M7) |

## 10. Worked example: ping

Ground sends TC(17,1), APID `0x010`, TC sequence count 0. The satellite answers at
on-board time 1500 ms, its TM sequence counter being at 0.

| | Packet (hex) | Frame on the wire (hex) |
|---|---|---|
| TC(17,1) | `18 10 C0 00 00 03 11 01 E2 28` | `04 18 10 C0 01 06 03 11 01 E2 28 00` |
| TM(1,1) | `08 10 C0 00 00 0B 01 01 00 00 05 DC 18 10 C0 00 23 4D` | `04 08 10 C0 01 04 0B 01 01 01 06 05 DC 18 10 C0 03 23 4D 00` |
| TM(17,2) | `08 10 C0 01 00 07 11 02 00 00 05 DC 40 86` | `05 08 10 C0 01 04 07 11 02 01 05 05 DC 40 86 00` |

Reading the TC: `18 10` = TC, secondary header present, APID `0x010`;
`C0 00` = unsegmented, count 0; `00 03` = 4 bytes of data field (2 secondary
header + 2 CRC) minus 1; `11 01` = service 17, subtype 1; `E2 28` = CRC.
These packets become the first entries in `shared/vectors/`.

## 11. Design decisions (accepted 2026-11-28)

These defaults were proposed with the draft and accepted by the owner.

1. **Mode management as service 128** (mission-specific) rather than PUS
   service 8 "function management" with a `SET_MODE` function ID.
2. **Every accepted TC gets TM(1,1)**, with no PUS-style acknowledgement flags in
   the TC secondary header to turn reports on or off.
3. **Corrupted TCs get no reply**, only counters and the rate-limited
   `LINK_ERRORS` event, because a header that fails the CRC cannot be trusted
   enough to echo.
4. **Time field = `u32` milliseconds since boot**, not a CCSDS CUC time code.
5. **Scaled integers on the wire, no floats** (4-byte parameter values).
6. **Limits:** 256-byte packet, 8 parameters per (20,x) TC, 8-entry event queue,
   64-byte event auxiliary data.
7. **Traceability:** M1 tests cite the `REQ-LINK-xxx` / `REQ-MOD-xxx` IDs of
   `docs/requirements.md`; the mapping is in `docs/verification.md`.

## 12. Verification of the two implementations (golden vectors)

The firmware codec (C, `fw/src/services/`) and the ground codec (TypeScript,
`web/src/link/`) are written separately. They are proven to speak the same
protocol with shared golden vectors.

| Rule | |
|---|---|
| GV-1 | For **every** vector in `shared/vectors/*.json`, the C and the TypeScript implementations shall produce the same bytes when encoding the vector's fields, and the same fields when decoding the vector's bytes. |
| GV-2 | Vectors include **negative** cases (bad COBS, bad CRC, bad length, unknown APID, oversize frame). Both implementations shall reject each one, with the same rejection class. |
| GV-3 | Both test suites enumerate the vector directory; neither keeps its own list. Each suite records the IDs it checked, and `make check` fails if either set differs from the directory content, or if a vector has a kind a suite does not handle. |
| GV-4 | Vectors are never regenerated from the C or TS code under test. They are written by hand or by an independent script, and anchored to published values: the CRC check value `0x29B1`, and encoding examples 1–11 of the Wikipedia article "Consistent Overhead Byte Stuffing" (the algorithm itself: Cheshire & Baker, IEEE/ACM ToN 7(2), 1999). Generator: `tools/vectors/make_vectors.py`. |

## 13. Changes in v0.3 (from the M1 implementation, for owner approval)

None of these changes the meaning of v0.2. They fix details that v0.2 left open.

1. **FR-4** also discards packets that decode to more than 256 bytes, or that carry a
   wrong fixed header field (version, secondary header flag, sequence flags). v0.2 did
   not say what to do with them. Both are counted in `tc_discarded`.
2. **Decode check order** (relevant for GV-2): COBS → decoded length ≤ 256 → at least
   header + CRC → length field → CRC → fixed header fields → minimum length for the
   type → APID. CRC comes before the header fields, so a corrupted header counts as a
   CRC error.
3. **`HK_PERIOD_MS`** must be a multiple of 100 ms, because HK is sent on the 100 ms
   tick. Without this rule, a value like 150 ms would alternate 100/200 ms gaps and
   break REQ-LINK-004's ±10 %. A new value applies after the current period.
4. **`NOT_ALLOWED` failure data** for TC(20,3) is the parameter ID (v0.2 only said
   "current mode").
5. **(20,x) length errors:** N outside 1..8 is `BAD_LENGTH`, like any length mismatch.
6. **GV-4 anchor:** the COBS examples come from the Wikipedia article. The Cheshire &
   Baker paper is the algorithm reference, not the source of those examples. The
   canonical encoder adds no `0x01` after a final full 254-byte block (Wikipedia
   example 7).

## 14. Changes in v0.4 (M2, from the approved M2 plan)

1. **§7.2:** SID 1 grows from 20 to 28 bytes. `density`, `dens_status` and
   `dens_read_failures` are appended, as the extension rule (§7.1) requires. A ground
   segment that knows these fields still accepts a 20-byte M1 report, and shows
   them as unknown.
2. **§7.3:** new event `0x0100` `DENS_INIT_FAILED`.
3. **§8.3:** SAFE → `NOMINAL` is `NOT_ALLOWED` if the DENS-01 boot check failed.
   Before this, a TC could enter NOMINAL without a working sensor, against REQ-SENS-002.

## 15. Changes in v0.5 (M4, from the approved M4 plan)

1. **§7.2:** SID 1 grows from 28 to 40 bytes. The PPU-01 status, flags, fault code and
   error count, the thrust command and the measured thrust are appended. A ground
   segment that knows these fields still accepts 20-byte and 28-byte reports, and
   shows the missing fields as unknown.
2. **§7.3:** new events `0x0101` `PPU_INIT_FAILED` and `0x0102` `INSUFFICIENT_INTAKE`.
3. **§8.2:** the control-law values are compile-time constants at M4. Parameters from
   `0x0100` are defined at M5.
4. **§8.3:** SAFE → `NOMINAL` is also `NOT_ALLOWED` if the PPU-01 boot check failed.

## 16. Changes in v0.6 (M5, from the approved M5 plan)

1. **§7.2:** SID 1 grows from 40 to 44 bytes, with `active_faults` and reserved bytes
   appended. Shorter reports are still accepted, and the missing field is shown as unknown.
2. **§7.3:** new events `0x0103` to `0x0107`. The range reserved for FDIR had severity 3 or 4.
   `FAULT_CLEARED` is info (1), because it is good news.
3. **§7.4 (new):** the fault bits, and which faults block NOMINAL.
4. **§8.2:** four parameters, from `0x0100`. The other control and fault detection values are
   compile-time constants.
5. **§8.3:** SAFE → `NOMINAL` is also `NOT_ALLOWED` while a blocking fault is active.
