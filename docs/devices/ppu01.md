# PPU-01: thruster power processing unit (SPI)

| | |
|---|---|
| Status | **Draft v0.2, owner approval pending** (v0.1: M4 plan defaults; v0.2: thrust limited by the air, and the firmware's reaction to faults, from the M5 plan; both accepted on 2026-11-29) |
| Owner | Marc-Antoine Meunier |
| Drafted by | Claude |
| Applies from | M4 |

PPU-01 is an **invented** device: it does not exist, and it is not modelled on any
particular product. It stands for the unit that powers the air-breathing thruster:
it receives a thrust setpoint and reports its state. This document is its
datasheet. The firmware driver (`fw/src/drivers/ppu01.c`) and the virtual device
(`web/src/devices/ppu01.ts`) are both written from it.

## 1. Bus

| Item | Value |
|---|---|
| Interface | SPI peripheral (slave), on RP2040 SPI0 |
| Pins | GP18 = SCK, GP19 = data to PPU-01 (MOSI), GP16 = data from PPU-01 (MISO), GP17 = CSn (Pico SDK defaults, `boards/pico.h`) |
| Format | **Mode 0** (CPOL = 0, CPHA = 0), 8 bits, most significant bit first |
| Speed | up to 1 MHz |
| Chip select | CSn, active low, **driven by software as a GPIO**. It stays low for the whole frame |
| CSn timing | at least 1 µs from CSn low to the first clock, from the last clock to CSn high, and between two frames (CSn high) |
| Pull-up | An external pull-up is required on CSn (M13). The RP2040 pads reset with their pull-down enabled, which could select PPU-01 until the firmware drives the pin |

Mode 0: the clock is low when idle, and both sides sample on its rising edge.

SPI has **no acknowledge**. A missing device cannot be told from a present one by
the bus alone: the controller always clocks in some value, often all 0 or all 1. The
checksums (§2.1) and the identifier are what detect it.

## 2. Frames

A frame starts when CSn goes low and ends when it goes high. SPI is full duplex: each
byte sent also receives one. The first byte sent is the opcode. Multi-byte values
are sent most significant byte first. `--` is a filler byte: the controller sends
0x00, and PPU-01 ignores it.

PPU-01 sends 0x00 outside its reply. The filler byte before each reply (the
**turnaround**) gives it one byte time to prepare that reply.

- **Unknown opcode:** the whole frame is ignored, and PPU-01 sends only 0x00.
- **Short frame:** CSn going high before the command checksum cancels the command. If
  it goes high during the reply, the command has already been executed.
- **Long frame:** extra bytes are ignored, and PPU-01 sends 0x00.

### 2.1 Checksum

CRC-8 as in the published variant **CRC-8/NRSC-5**: polynomial 0x31, initial value
0xFF, no reflection, no final XOR. Check value: 0xF7 for ASCII `123456789`.
Another known value: `BE EF` gives 0x92.

The initial value is not 0, so a reply of only 0x00 bytes is invalid: its checksum
would have to be 0x81 (`READ_ID`) or 0xD7 (`SET_THRUST`). A reply of only 0xFF bytes is
also invalid (0xAC and 0x66). This is how a missing device is detected. A CRC-8
cannot detect every error: about 1 random reply in 256 passes.

### 2.2 `READ_ID` (0x9F), 5 bytes

| Byte | 0 | 1 | 2 | 3 | 4 |
|---|---|---|---|---|---|
| To PPU-01 | 0x9F | -- | -- | -- | -- |
| From PPU-01 | 0x00 | 0x00 | `ID` = **0xB1** | `REV` = 0x01 | CRC of bytes 2–3 |

It changes nothing in the device, so the command has no checksum. It does not
restart the command timeout (§3.3).

```
to PPU-01:    9F 00 00 00 00
from PPU-01:  00 00 B1 01 D5
```

### 2.3 `SET_THRUST` (0x10), 10 bytes

| Byte | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|---|
| To PPU-01 | 0x10 | `SET_H` | `SET_L` | CRC of bytes 0–2 | -- | -- | -- | -- | -- | -- |
| From PPU-01 | 0x00 | 0x00 | 0x00 | 0x00 | 0x00 | `STATUS` | `FAULT_CODE` | `MEAS_H` | `MEAS_L` | CRC of bytes 5–8 |

- `SET` is the thrust setpoint and `MEAS` the thrust being produced. Both are
  unsigned 16-bit integers, 1 LSB = **1 µN**.
- The command is executed as soon as byte 3 arrives, if its checksum is right and
  `SET` ≤ `THRUST_MAX`. Otherwise it is **rejected**: the setpoint does not change,
  the command timeout does not restart, and `CMD_ERR` = 1. PPU-01 does not limit a
  setpoint that is too high. Limiting it is the firmware's job (REQ-CTL-002).
- The whole reply is latched after byte 3 has been processed, so it is coherent and
  includes the result of this command. `MEAS` is the output at that moment, so it
  does not show the new setpoint's effect yet (§3.2).

A 2 669 µN command (about the average drag at 200 km), when PPU-01 is already
producing that thrust. At 1 MHz, the 10 bytes take 80 µs:

```
to PPU-01:    10 0A 6D F6 00 00 00 00 00 00
from PPU-01:  00 00 00 00 00 01 00 0A 6D 55
```

Other setpoints: 0 µN is `10 00 00 EF`, and 6 000 µN is `10 17 70 D7`.

### 2.4 `STATUS` and `FAULT_CODE`

| Mask | Name | Meaning |
|---|---|---|
| 0x01 | `THRUSTING` | The output is above 0 |
| 0x02 | `CMD_ERR` | The command in this frame was rejected |
| 0x04 | `TIMED_OUT` | The command timeout has expired (§3.3). The reply to the next accepted `SET_THRUST` still shows it, and it is cleared once that reply has been latched |
| 0x80 | `FAULT` | Internal fault: see `FAULT_CODE` |

Other bits are reserved and read as 0.

| `FAULT_CODE` | Meaning |
|---|---|
| 0x00 | No fault (always the case when `FAULT` = 0) |
| 0x01 | Overcurrent |
| 0x02 | Overtemperature |
| 0x03 | Input undervoltage |

## 3. Operation

### 3.1 Power-on

The setpoint and the output are 0, there is no fault, and the timeout is not running.
It starts with the first accepted `SET_THRUST`.

### 3.2 Thrust output

The output moves towards the setpoint at up to **10 µN per ms**, up or down. Going
from 0 to `THRUST_MAX` takes 600 ms. The output can never go above `THRUST_MAX`.

**The air limits the thrust.** The thruster only has the air that the intake collects. The
thrust produced is the smaller of the ramped output above and the thrust this air allows
(`docs/physics.md` §9). The limit acts at once. The ramp continues underneath it, so thrust
comes back at once when the air does. PPU-01 does not report this as a fault:
only `MEAS` shows it.

`MEAS` is the thrust produced, rounded to 1 µN, and `THRUSTING` also refers to the thrust
produced. A real unit would estimate it from its electrical measurements. Here it has no error
or noise.

### 3.3 Command timeout

If no `SET_THRUST` is accepted for **500 ms** (five `CTRL_PERIOD`), the setpoint
becomes 0, the output ramps down and `TIMED_OUT` is set. A crashed or disconnected
controller therefore cannot leave the thruster on.

### 3.4 Faults

While `FAULT` = 1, the output is 0 **at once** (no ramp) and the setpoint is held at 0.
Valid commands still restart the timeout and are not reported as `CMD_ERR`, but their
setpoint is discarded.
`FAULT` is set for as long as the failure lasts. When it ends, the thruster stays off
until the next accepted `SET_THRUST` above 0.

## 4. Limits used by the firmware

| Name | Value | Use |
|---|---|---|
| `THRUST_MAX` | **6 000 µN** (6 mN), **TBC** | REQ-CTL-002. Compared with the drag in `docs/physics.md`: at 200 km it is 1.9 mN (night) to 3.5 mN (day). It reaches 6 mN at about 178 km on the day side, and at about 168 km on average over an orbit. Well below that, the thruster can no longer hold the orbit |

## 5. How the firmware uses it

**At boot:** send `READ_ID`. The check fails if the checksum or the identifier is
wrong. If it fails, the firmware sends nothing more to PPU-01 until the next reset.
That is safe: after a power-on the output is 0, and after a firmware-only reset the
command timeout brings it to 0 (REQ-PPU-002).

**Every `CTRL_PERIOD`**, in every mode, if the boot check passed (REQ-PPU-001): send
one `SET_THRUST`. The setpoint is 0 in SAFE mode (REQ-MOD-003). The checks run in this
order, and the first one that fails gives the status:

| Code | Name | Meaning |
|---|---|---|
| 0 | `OK` | Valid reply, command accepted, no fault |
| 1 | `NOT_READ` | No `SET_THRUST` exchange since boot |
| 2 | `BAD_CRC` | Wrong reply checksum: missing device or corrupted reply. The command may still have been executed |
| 3 | `BAD_ID` | Wrong `ID` (boot check only) |
| 4 | `FAULT` | `FAULT` = 1 |
| 5 | `CMD_REJECTED` | `CMD_ERR` = 1 |

After `BAD_CRC`, the reply's contents are not used. `STATUS`, `FAULT_CODE` and `MEAS`
keep their last valid values. There is no retry: the next cycle sends a fresh
command 100 ms later. Each frame takes a fixed time because the controller generates
the clock, so there is no bus timeout to handle (Pico SDK, `hardware_spi/spi.c`).

**Reactions** (from M5):

| Condition | Reaction |
|---|---|
| One valid reply with `FAULT` = 1 | `PPU_FAULT`, SAFE mode (REQ-FDIR-003). There is no waiting, because the reply checksum already rejects most corrupted replies |
| `PPU_FAIL_LIMIT` (3) consecutive `BAD_CRC` or `CMD_REJECTED` | `PPU_LINK_FAULT`, SAFE mode (REQ-FDIR-004), after about 300 ms. If PPU-01 no longer receives commands, its own 500 ms timeout (§3.3) stops the thrust |
| `MEAS` below 90 % of the **previous** command for 10 cycles, in NOMINAL | `THRUST_SHORTFALL`, no mode change (REQ-FDIR-006) |

The shortfall check uses the previous command, because `MEAS` is latched before the new command
takes effect (§2.3). The longest ramp, from 0 to 6 000 µN, gives 5 cycles below 90 %, so it
does not reach 10.

## 6. Virtual device and fault injection

The model is in `web/src/devices/ppu01.ts`. It works out its output and timeout
from the emulated time when they are needed, so it needs no timers. The worker sends
its output to the page, and the physics uses it as the thrust.

The bus adapter connects PPU-01 only when the SPI block is enabled, in controller
mode, with mode 0 and 8 bits. Otherwise the device does not respond, so a wrong
firmware setting shows up as `BAD_CRC`. With no device selected, the controller
reads 0x00.

| Fault | Effect | From |
|---|---|---|
| Disconnected | No reply: the controller reads 0x00, and commands have no effect | M4 |
| Wrong ID | `ID` reads 0x00, with a correct checksum | M4 |
| Corrupted reply | The reply's checksum is wrong, but the command is executed | M4 |
| Internal fault | `FAULT` = 1, with a chosen `FAULT_CODE` | M4 |

From M5, the page can inject all of these except "Wrong ID", which only the tests use. A fault
stays across a firmware reset: resetting the firmware does not repair the hardware.

Not modelled: the electrical side, the transfer time on the bus and the CSn timing
(rp2040js has no SPI timing), and the power used by the thruster (M7). Below `DENSITY_MIN`,
PPU-01 would still thrust: REQ-CTL-003 (too little air) is the firmware's job.
