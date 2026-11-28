# Requirements — vleo-abep-sim firmware

Owner: Marc-Antoine Meunier · Status: **draft v0.1**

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
| `HK_PERIOD` | 1 s (±10 %) | TBC |
| `CTRL_PERIOD` | 100 ms | TBC |
| `PING_MAX_DELAY` | 100 ms | TBC |
| `SENSOR_FAIL_LIMIT` | 3 consecutive failed reads | TBC |
| `SENSOR_STUCK_LIMIT` | 50 consecutive identical raw values | TBC |
| `DENSITY_MIN` | defined in `docs/devices/dens01.md` | TBC |
| `THRUST_MAX` | defined in `docs/devices/ppu01.md` | TBC |

## Ground link — M1

| ID | Requirement | Verif. |
|---|---|---|
| REQ-LINK-001 | The firmware shall exchange telecommands (TC) and telemetry (TM) over UART0 using the packet format, CRC-16/CCITT-FALSE and COBS framing defined in `docs/icd-tmtc.md`. | T |
| REQ-LINK-002 | The firmware shall discard, without executing it, any received frame with an invalid COBS encoding, an invalid CRC, an inconsistent length field or an unknown APID, and shall increment a rejected-TC counter. | T |
| REQ-LINK-003 | The firmware shall answer a ping TC with a ping TM within `PING_MAX_DELAY`. | T |
| REQ-LINK-004 | The firmware shall emit a housekeeping TM every `HK_PERIOD` containing at least: current mode, uptime, accepted-TC counter and rejected-TC counter. Fields from later milestones are added to the ICD. | T |
| REQ-LINK-005 | Each TM packet shall carry a sequence count, incremented per APID and wrapping modulo 2^14. | T |
| REQ-LINK-006 | The firmware shall answer every TC that passes REQ-LINK-002 checks with an acceptance or rejection report identifying the TC by its sequence count. | T |

## Modes — M1/M4

| ID | Requirement | Verif. |
|---|---|---|
| REQ-MOD-001 | After any reset, the firmware shall enter SAFE mode and emit a boot event containing the reset cause. | T |
| REQ-MOD-002 | The firmware shall leave SAFE mode for NOMINAL mode only on reception of a valid mode-change TC. | T |
| REQ-MOD-003 | In SAFE mode, the firmware shall command zero thrust. | T |
| REQ-MOD-004 | The firmware shall reject a mode-change TC that is not allowed by the mode transition table in `docs/architecture.md`. | T |

## Density sensor (DENS-01) — M2

| ID | Requirement | Verif. |
|---|---|---|
| REQ-SENS-001 | The firmware shall read DENS-01 over I2C every `CTRL_PERIOD`, as specified in `docs/devices/dens01.md`, and report the last valid value in housekeeping TM. | T |
| REQ-SENS-002 | At boot, the firmware shall check the DENS-01 identification register; if the device does not answer or the identifier does not match, it shall remain in SAFE mode and emit an event. | T |

## Control and propulsion (PPU-01) — M4

| ID | Requirement | Verif. |
|---|---|---|
| REQ-CTL-001 | In NOMINAL mode, the firmware shall compute a thrust command every `CTRL_PERIOD` that compensates the drag estimated from the measured density. | T |
| REQ-CTL-002 | The firmware shall saturate the thrust command to the range [0, `THRUST_MAX`]. | T |
| REQ-CTL-003 | When the measured density is below `DENSITY_MIN`, the firmware shall command zero thrust and emit an "insufficient intake" event. | T |
| REQ-PPU-001 | The firmware shall send the thrust command to PPU-01 over SPI every `CTRL_PERIOD` and read back its status, as specified in `docs/devices/ppu01.md`. | T |

## Fault detection and recovery — M5

| ID | Requirement | Verif. |
|---|---|---|
| REQ-FDIR-001 | If `SENSOR_FAIL_LIMIT` consecutive DENS-01 reads fail (NACK or timeout), the firmware shall switch to SAFE mode and emit an event. | T |
| REQ-FDIR-002 | The firmware shall treat a DENS-01 value as invalid if it is outside the physical range defined in `docs/devices/dens01.md` or identical for `SENSOR_STUCK_LIMIT` consecutive reads; after `SENSOR_FAIL_LIMIT` consecutive invalid values it shall switch to SAFE mode and emit an event. | T |
| REQ-FDIR-003 | If PPU-01 reports a fault, the firmware shall switch to SAFE mode and emit an event containing the PPU fault code. | T |

## Software quality — all milestones

| ID | Requirement | Verif. |
|---|---|---|
| REQ-QUA-001 | The firmware shall build without warnings using the flags defined in `CLAUDE.md`. | I |
| REQ-QUA-002 | The firmware shall not use dynamic memory allocation. | I, A |
| REQ-QUA-003 | `app/` and `services/` shall build and run their unit tests on the host without the Pico SDK. | T |

## Reserved for later milestones

`REQ-PWR-xxx` (INA219, eclipse, LOW_POWER mode) — M7 ·
`REQ-GNSS-xxx` (NMEA, altitude hold) — M8 ·
`REQ-WDG-xxx` (watchdog, reset record, parameter checksum) — M9
