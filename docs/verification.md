# Verification matrix

Maps each requirement of `docs/requirements.md` to the tests that verify it.
Status: **M1 plan.** The tests below do not exist yet. They will be written with
these names, and each one cites its ID.

## Tagging convention

- **C (Unity, `fw/tests/unit/`):** C identifiers cannot contain `-`, so the name
  uses underscores and a comment carries the exact ID:
  `/* REQ-LINK-002 */ void test_REQ_LINK_002_bad_crc_is_discarded(void)`.
- **TypeScript (Vitest, `web/tests/`):** the ID starts the test title:
  `it('REQ-LINK-002: bad CRC is discarded', …)`.
- One test may verify several IDs. Each ID it verifies is listed.
- **Levels:**
  - **U** = host unit test of `services/` or `app/` with HAL fakes.
  - **S** = system test: the real `firmware.bin` running in rp2040js under Node,
    driven over UART0 by the TS ground codec, like `web/tests/first-light.test.ts`.
    All timing is in emulated time.

## M1: ground link and modes

| Requirement | Level | Test (file: name) | What it checks |
|---|---|---|---|
| REQ-LINK-001 | U | `test_crc16.c`: `test_REQ_LINK_001_crc_check_value` | CRC-16/CCITT-FALSE of `"123456789"` = `0x29B1`; the residue over packet+CRC is 0 |
| | U | `test_cobs.c`: `test_REQ_LINK_001_cobs_roundtrip` | Empty input, no zeros, all zeros, 254/255-byte runs, 256-byte maximum |
| | U | `test_packet.c`: `test_REQ_LINK_001_header_fields` | Primary and secondary header encoding, big-endian, length = data field − 1 |
| | U+TS | golden vectors (see REQ-QUA-004) | |
| | S | `link-system.test.ts`: `REQ-LINK-001: firmware speaks only framed packets on UART0` | Every byte from boot to 5 s parses as a valid frame (no stray ASCII) |
| REQ-LINK-002 | U | `test_tc_rx.c`: `test_REQ_LINK_002_bad_cobs_discarded`, `…_bad_crc_discarded`, `…_bad_length_discarded`, `…_unknown_apid_discarded`, `…_oversize_frame_discarded` | No handler is called, no TM is queued, the discard counter goes up by 1 |
| | S | `link-system.test.ts`: `REQ-LINK-002: corrupted frames get no reply and are counted` | Each corruption → no TM(1,x) within 500 ms; the next HK shows the counter +1; a valid ping right after still works (resync) |
| REQ-LINK-003 | S | `link-system.test.ts`: `REQ-LINK-003: ping answered within PING_MAX_DELAY` | 20 pings at random phases relative to the 10 Hz tick; worst case < 100 ms, measured from TC delimiter in to TM(17,2) delimiter out |
| REQ-LINK-004 | U | `test_hk.c`: `test_REQ_LINK_004_hk_sid1_layout` | SID 1 fields and offsets match ICD §7.2 |
| | S | `link-system.test.ts`: `REQ-LINK-004: housekeeping every HK_PERIOD` | 30 consecutive TM(3,25): every interval within 1 s ± 10 %; mode, uptime and both counters present and consistent with the TCs sent |
| REQ-LINK-005 | U | `test_tm_tx.c`: `test_REQ_LINK_005_seq_count_wraps` | 16 385 TM packets: +1 each time, `0x3FFF` → 0 |
| | S | `link-system.test.ts`: `REQ-LINK-005: TM sequence count has no gaps` | All TM over a 10 s run, mixed HK/events/replies: +1 each time, starting at 0 after boot |
| REQ-LINK-006 | U | `test_tc_dispatch.c`: `test_REQ_LINK_006_accept_report_echoes_seq`, `…_reject_report_echoes_seq` | TM(1,1)/(1,2) carry the TC packet ID and sequence control; one report per TC |
| | S | `link-system.test.ts`: `REQ-LINK-006: every valid TC gets exactly one report` | Valid ping, unknown service, unknown subtype, bad app-data length; each gets exactly one report with the right sequence count and failure code |
| REQ-MOD-001 | U | `test_mode.c`: `test_REQ_MOD_001_boot_goes_to_safe` | BOOT → SAFE without any TC |
| | S | `link-system.test.ts`: `REQ-MOD-001: boot event then SAFE` | First TM after reset is event `BOOT` with a reset-cause field; first HK reports SAFE. Reset cause = power-on/unknown at M1 (see the note in requirements) |
| REQ-MOD-002 | U | `test_mode.c`: `test_REQ_MOD_002_safe_to_nominal_only_by_tc` | No transition after 1000 ticks without TC; transition on accepted TC(128,1) |
| | S | `link-system.test.ts`: `REQ-MOD-002: NOMINAL only after mode TC` | Mode stays SAFE for 10 s; after TC(128,1) NOMINAL: TM(1,1), `MODE_CHANGED`, next HK shows NOMINAL |
| REQ-MOD-003 | — | — | **M4** (no PPU before M4). Not verified at M1 |
| REQ-MOD-004 | U | `test_mode.c`: `test_REQ_MOD_004_transition_table` | Every (current, requested) pair is checked against the transition table (ICD §8.3) |
| | S | `link-system.test.ts`: `REQ-MOD-004: forbidden mode TC rejected` | Request BOOT, LOW_POWER, and an out-of-range value → TM(1,2); mode unchanged |
| REQ-QUA-003 | T | `make fw-test` | Host build of `app/` + `services/` with no Pico SDK on the include path (the CMake host target does not add it) |
| REQ-QUA-004 | U + TS | `test_golden_vectors.c`: `test_REQ_QUA_004_all_vectors`; `golden-vectors.test.ts`: `REQ-QUA-004: <vector id>` (one test per vector) | ICD §12, GV-1 to GV-4. Each suite writes the IDs it checked to `build/vectors-{c,ts}.txt`; `make check` diffs both lists against `shared/vectors/` |

### How the C suite reads the JSON vectors

The host Unity build does not parse JSON. A small Node script in `tools/`
turns `shared/vectors/*.json` into a generated C header under `build/`
before the build, and fails on any field it does not know. That way both
suites read the same source files, and nobody copies a vector by hand.

## Requirement review history

- 2026-11-28, M1 review: eight issues raised (counter naming, unknown APID, ping
  delay endpoints, HK period and tolerance, reset cause at M1, "valid" TC,
  missing transition table, C/TS codec equivalence). All accepted by the owner and
  resolved in `docs/requirements.md` v0.2 and `docs/icd-tmtc.md` v0.2.
