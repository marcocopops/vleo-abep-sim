# Requirements — vleo-abep-sim firmware

Owner: Marc-Antoine Meunier · Status: **draft v0.5** (v0.2: M1 review; v0.3: M2 review; v0.4: M4 review; v0.5: M5 review, see `docs/verification.md`)

## Conventions

- One "shall" per requirement, observable from telemetry, events or the buses.
- IDs are never reused or renumbered. A removed requirement is marked *Deleted*.
- Values marked **TBC** are not final; they are defined once in the parameter
  table and referenced by name.
- Verification: **T** = Test, **A** = Analysis, **I** = Inspection.
- Tests cite the ID they verify (`REQ-LINK-002` in the test name or a comment).
- All times are in emulated time.
- Claude may propose changes in a PR, but never changes the meaning of a requirement on its own.

## Parameters

| Name | Value | Status |
|---|---|---|
| `HK_PERIOD` | 1 s (default of the ICD parameter `HK_PERIOD_MS`) | TBC |
| `CTRL_PERIOD` | 100 ms | TBC |
| `PING_MAX_DELAY` | 100 ms | TBC |
| `SENSOR_FAIL_LIMIT` | 3 consecutive reads without a valid value (default of the ICD parameter) | TBC |
| `SENSOR_STUCK_LIMIT` | 50 consecutive identical samples (default of the ICD parameter) | TBC |
| `PPU_FAIL_LIMIT` | 3 consecutive failed exchanges (default of the ICD parameter) | TBC |
| `FAULT_CLEAR_LIMIT` | 10 consecutive good cycles | TBC |
| `SHORTFALL_RATIO` | 90 % | TBC |
| `SHORTFALL_LIMIT` | 10 consecutive cycles | TBC |
| `DENSITY_MIN` | defined in `docs/devices/dens01.md` (default of the ICD parameter) | TBC |
| `THRUST_MAX` | defined in `docs/devices/ppu01.md` | TBC |

## Ground link — M1

| ID | Requirement | Verif. |
|---|---|---|
| REQ-LINK-001 | The firmware shall exchange telecommands (TC) and telemetry (TM) over UART0 using the packet format, CRC-16/CCITT-FALSE and COBS framing defined in `docs/icd-tmtc.md`. | T |
| REQ-LINK-002 | The firmware shall discard, without executing it, any received frame with an invalid COBS encoding, an invalid CRC, an inconsistent length field or an unknown APID, and shall increment a discarded-frame counter reported in housekeeping TM. | T |
| REQ-LINK-003 | The firmware shall transmit TM(17,2) no later than `PING_MAX_DELAY` after receiving the last byte of a TC(17,1) frame. | T |
| REQ-LINK-004 | Consecutive housekeeping TM packets shall be separated by `HK_PERIOD_MS` ± 10 %, whose default is `HK_PERIOD`, and shall contain at least: current mode, uptime, and the accepted-TC, rejected-TC and discarded-frame counters. | T |
| REQ-LINK-005 | Each TM packet shall carry a sequence count, incremented per APID and wrapping modulo 2^14. | T |
| REQ-LINK-006 | The firmware shall answer every TC that passes REQ-LINK-002 checks with an acceptance or rejection report identifying the TC by its sequence count. | T |

Note: housekeeping fields from later milestones are added to the ICD (§7.2, append-only).
REQ-MOD-001: at M1 only a power-on reset is observable in the emulator; the reset-cause values are verified at M9 (`REQ-WDG-xxx`).

## Modes — M1/M4

| ID | Requirement | Verif. |
|---|---|---|
| REQ-MOD-001 | After any reset, the firmware shall emit a boot event containing the reset cause, followed by a first housekeeping TM reporting SAFE mode. | T |
| REQ-MOD-002 | The firmware shall leave SAFE mode for NOMINAL mode only on an accepted mode-change TC (acknowledged by TM(1,1)). | T |
| REQ-MOD-003 | In SAFE mode, every thrust command sent by the firmware shall be zero. | T |
| REQ-MOD-004 | The firmware shall reject a mode-change TC that is not allowed by the mode transition table in `docs/icd-tmtc.md` §8.3. | T |

## Density sensor (DENS-01) — M2

| ID | Requirement | Verif. |
|---|---|---|
| REQ-SENS-001 | After a successful identification check (REQ-SENS-002), the firmware shall read DENS-01 over I2C every `CTRL_PERIOD`, as specified in `docs/devices/dens01.md`, and report the last valid value in housekeeping TM. | T |
| REQ-SENS-002 | At boot, the firmware shall check the DENS-01 identification register; if the device does not answer or the identifier does not match, it shall remain in SAFE mode until the next reset, rejecting any TC that requests NOMINAL mode, and emit an event. | T |

Note: "valid" in REQ-SENS-001 is defined in `docs/devices/dens01.md` §5. Stuck-value detection and the switch to SAFE come with REQ-FDIR-001/002 (M5).

## Control and propulsion (PPU-01) — M4

| ID | Requirement | Verif. |
|---|---|---|
| REQ-CTL-001 | In NOMINAL mode, the firmware shall compute a thrust command every `CTRL_PERIOD` that compensates the drag estimated from the measured density. If there is no valid measurement in that period, the command shall be zero. | T |
| REQ-CTL-002 | The firmware shall saturate the thrust command to the range [0, `THRUST_MAX`]. | T |
| REQ-CTL-003 | In NOMINAL mode, when the measured density is below `DENSITY_MIN`, the firmware shall command zero thrust. It shall emit one "insufficient intake" event each time this condition begins; for the event, the condition ends when the density reaches 110 % of `DENSITY_MIN` or the firmware leaves NOMINAL mode. | T |
| REQ-PPU-001 | After a successful identification check (REQ-PPU-002), the firmware shall send the thrust command to PPU-01 over SPI every `CTRL_PERIOD` and read back its status, as specified in `docs/devices/ppu01.md`. | T |
| REQ-PPU-002 | At boot, the firmware shall check the PPU-01 identifier; if the reply is invalid or the identifier does not match, it shall remain in SAFE mode until the next reset, rejecting any TC that requests NOMINAL mode, send no thrust command, and emit an event. | T |

## Fault detection and recovery — M5

| ID | Requirement | Verif. |
|---|---|---|
| REQ-FDIR-001 | If `SENSOR_FAIL_LIMIT` consecutive DENS-01 reads give no valid value, for any reason, the firmware shall emit a sensor fault event containing the status of the last read and, if in NOMINAL mode, switch to SAFE mode. | T |
| REQ-FDIR-002 | The firmware shall treat a DENS-01 value as invalid if it is outside the valid range defined in `docs/devices/dens01.md`, or from the `SENSOR_STUCK_LIMIT`-th consecutive identical sample on, counted as defined in `docs/devices/dens01.md` §5. The reaction is REQ-FDIR-001. | T |
| REQ-FDIR-003 | If a valid PPU-01 reply reports a fault, the firmware shall emit an event containing the PPU fault code and, if in NOMINAL mode, switch to SAFE mode. | T |
| REQ-FDIR-004 | If `PPU_FAIL_LIMIT` consecutive PPU-01 exchanges end with an invalid reply or a rejected command, the firmware shall emit an event containing the status of the last exchange and, if in NOMINAL mode, switch to SAFE mode. | T |
| REQ-FDIR-005 | A fault detected under REQ-FDIR-001, 003 or 004 shall be reported once when it starts, and shall end after `FAULT_CLEAR_LIMIT` consecutive good cycles. While one is active, the firmware shall reject any TC that requests a change from SAFE to NOMINAL mode. The end of a fault shall emit an event and shall not change the mode. Active faults shall be reported in housekeeping TM. A device that failed its boot check (REQ-SENS-002, REQ-PPU-002) is not monitored. | T |
| REQ-FDIR-006 | In NOMINAL mode, if the thrust measured by PPU-01 is below `SHORTFALL_RATIO` of the previous cycle's command for `SHORTFALL_LIMIT` consecutive cycles, the firmware shall emit one thrust shortfall event, report the condition in housekeeping TM and stay in NOMINAL mode. The condition shall end, with an event, after `FAULT_CLEAR_LIMIT` consecutive cycles without a shortfall, or in the first control cycle outside NOMINAL mode. | T |

Good cycles for REQ-FDIR-005:

| Fault | Good cycle | Not counted either way |
|---|---|---|
| Sensor (001) | a read with a valid value | — |
| PPU-01 fault (003) | a valid reply with `FAULT` = 0 | an invalid reply, which says nothing about the fault |
| PPU-01 link (004) | a valid reply with the command accepted, even with `FAULT` = 1 | — |

For REQ-FDIR-006, a cycle that follows a zero command has no shortfall, and a cycle with an invalid reply is
not counted either way. The reaction is an event only: in SAFE mode thrust is zero, so the satellite would
fall faster than with reduced thrust. Corrupted frames on the ground link are not a fault: they
are counted and reported (REQ-LINK-002), and never change the mode.

## Software quality — all milestones

| ID | Requirement | Verif. |
|---|---|---|
| REQ-QUA-001 | The firmware shall build without warnings using the flags defined in `CLAUDE.md`. | I |
| REQ-QUA-002 | The firmware shall not use dynamic memory allocation. | I, A |
| REQ-QUA-003 | `app/` and `services/` shall build and run their unit tests on the host without the Pico SDK. | T |
| REQ-QUA-004 | For every golden vector in `shared/vectors/`, the C and TypeScript implementations of COBS, CRC-16 and the TM/TC codec shall produce the same byte sequence when encoding, and shall accept or reject it identically, with the same decoded fields, when decoding. | T |

## Reserved for later milestones

`REQ-PWR-xxx` (INA219, eclipse, LOW_POWER mode) — M7 ·
`REQ-GNSS-xxx` (NMEA, altitude hold) — M8 ·
`REQ-WDG-xxx` (watchdog, reset record, parameter checksum) — M9
