# DENS-01: intake density sensor (I2C)

| | |
|---|---|
| Status | **Draft v0.2, owner approval pending** (v0.1: M2 plan defaults, accepted on 2026-11-28; v0.2: stuck-value check, new fault modes and sensor position, from the M5 plan accepted on 2026-11-29) |
| Owner | Marc-Antoine Meunier |
| Drafted by | Claude |
| Applies from | M2 |

DENS-01 is an **invented** device: it does not exist, and it is not modelled on any
particular product. It stands for a sensor that measures the air density at the
intake of the thruster. This document is its datasheet. The firmware driver
(`fw/src/drivers/dens01.c`) and the virtual device (`web/src/devices/dens01.ts`)
are both written from it.

The sensor sits at the mouth of the intake, **upstream of any blockage**. A clogged intake
therefore does not change its reading (`docs/physics.md` §9).

## 1. Bus

| Item | Value |
|---|---|
| Interface | I2C target (slave), on RP2040 I2C0 |
| Pins | GP4 = SDA, GP5 = SCL (Pico SDK defaults, `boards/pico.h`) |
| Speed | up to 400 kHz (Fast-mode) |
| Address | 7-bit **0x2A** |
| Pull-ups | Required on SDA and SCL. The RP2040's internal pull-ups are enabled, but they are weak: a real board needs external resistors (M13) |

Addresses 0x40–0x4F are left free for the INA219 planned at M7.

## 2. Transfers

S = START, Sr = repeated START, P = STOP, A = ACK, N = NACK.

- **Write:** `S, 0x2A+W, A, pointer, A, [data, A]…, P`. The first byte sets the
  **register pointer**. Each following byte is written to the register at the
  pointer.
- **Read:** `S, 0x2A+W, A, pointer, A, Sr, 0x2A+R, A, data, A, …, data, N, P`.
  The controller (master) sends NACK after the last byte it wants.
- The pointer goes up by one after each data byte, read or written, and wraps from
  0xFF to 0x00. It keeps its value between transfers.
- Writes to read-only or unmapped registers are acknowledged and ignored. Unmapped
  registers read as 0x00.

## 3. Register map

| Address | Name | Access | Reset | Content |
|---|---|---|---|---|
| 0x00 | `WHO_AM_I` | RO | 0xD1 | Device identifier |
| 0x01 | `REV_ID` | RO | 0x01 | Revision |
| 0x02 | `CTRL` | RW | 0x00 | mask 0x01: `EN`. Other bits reserved: write 0, they read as 0 |
| 0x03 | `STATUS` | RO | 0x00 | mask 0x01: `DRDY`, mask 0x02: `FAULT`. Other bits read as 0 |
| 0x04 | `DENS_H` | RO | 0x00 | Density, bits 23..16 |
| 0x05 | `DENS_M` | RO | 0x00 | Density, bits 15..8 |
| 0x06 | `DENS_L` | RO | 0x00 | Density, bits 7..0 |

### 3.1 Density format

Unsigned 24-bit integer, most significant byte first:

```
density = (DENS_H << 16) | (DENS_M << 8) | DENS_L      1 LSB = 1 pg/m³ = 1e-15 kg/m³
```

Example: `03 0D 40` = 200 000 pg/m³ = 2e-10 kg/m³. Full scale is 16 777 215 pg/m³;
above it, the output stays at full scale (it does not wrap).

### 3.2 Measuring

- `EN` = 0 (standby, the reset state): no measurements, and `DRDY` = 0. The density
  registers keep the last sample (0 after power-on).
- Setting `EN` from 0 to 1 starts measuring. A new sample is ready every **50 ms**,
  the first one 50 ms after `EN` is set. Writing 1 again while measuring changes nothing.
- `DRDY` is set when a new sample is ready. It is cleared by reading `DENS_L`, and by
  standby.
- A new sample replaces the previous one even if that one was never read.

### 3.3 Coherent reads

`STATUS` and the three density registers are **latched when the device is addressed
for a read**. All bytes of one read transfer therefore come from the same sample.
Without the latch, a sample that arrives between two bytes would give a *torn* value
(the high byte of one sample with the low byte of the next).

Read the four bytes 0x03–0x06 in **one** transfer. Separate transfers latch
separately, so they are not coherent with each other.

### 3.4 Noise

Each sample has uniform random noise of ±0.1 % of the value, and at least ±1 LSB.
A healthy sensor therefore never returns the same value for long, which the
stuck-value check at M5 relies on (REQ-FDIR-002).

### 3.5 Fault flag

`FAULT` = 1 means the sensor has detected an internal failure. Its density must not
be used. The flag is set for as long as the failure lasts.

## 4. Limits used by the firmware

| Name | Value | Use |
|---|---|---|
| Valid range | **1 000 to 10 000 000 pg/m³**, limits included (1e-12 to 1e-8 kg/m³) | A value outside it is invalid (REQ-SENS-001, REQ-FDIR-002) |
| `DENSITY_MIN` | **20 000 pg/m³** (2e-11 kg/m³), **TBC** | Below it there is too little air for the thruster (REQ-CTL-003, M4). To be reviewed with the M3/M4 models |

A density can be valid but lower than `DENSITY_MIN`: the sensor is fine, and the
air is too thin.

## 5. How the firmware uses it

**At boot** (REQ-SENS-002): read `WHO_AM_I`. If it is 0xD1, write `CTRL` = 0x01.
If the device does not answer, the identifier is wrong, or the `CTRL` write fails,
the check has failed. The result holds until the next reset.

**Every `CTRL_PERIOD`**, if the boot check passed (REQ-SENS-001): read the four bytes
from 0x03. The value is **valid** if the transfer succeeds, `FAULT` = 0, `DRDY` = 1
and the density is within the valid range. The checks run in that order, and the
first one that fails gives the status:

| Code | Name | Meaning |
|---|---|---|
| 0 | `OK` | Valid value |
| 1 | `NOT_READY` | `DRDY` = 0, or nothing read since boot |
| 2 | `NACK` | Address or data not acknowledged (or another bus abort, see `hal_i2c.h`) |
| 3 | `TIMEOUT` | Transfer not finished in time |
| 4 | `BAD_ID` | Wrong `WHO_AM_I` (boot check only) |
| 5 | `FAULT` | `FAULT` = 1 |
| 6 | `OUT_OF_RANGE` | Density outside the valid range |
| 7 | `STUCK` | Same value for too many samples (below). Set by the density monitor, not by the driver, because it needs the previous samples |

**Stuck value** (REQ-FDIR-002): the monitor counts consecutive identical samples.

- Only samples that pass all the checks above are compared. The first one counts as 1.
- A different value restarts the count at 1. An out-of-range sample resets it to 0.
- `NOT_READY`, `NACK`, `TIMEOUT` and `FAULT` give no usable sample, so they neither add to the
  count nor reset it. An occasional NACK therefore cannot hide a stuck sensor.
- When the count reaches `SENSOR_STUCK_LIMIT`, that sample and the identical ones after it are
  `STUCK`, so invalid.

With the default limits (50 and 3), the 50th, 51st and 52nd identical samples are invalid, so the
sensor fault starts at the 52nd, after about 5 s. Until the 50th, the firmware uses the
stuck value. A healthy sensor almost never triggers this check. The worst case is at the bottom of the valid
range, where the noise is only ±1 LSB: each sample has at most about a 50 % chance of
repeating the previous one, so 50 in a row has a probability of about 0.5⁴⁹ ≈ 2e-15.

**Sensor fault** (REQ-FDIR-001): `SENSOR_FAIL_LIMIT` consecutive reads with any status other
than `OK`. A sensor that keeps failing less often than that (for example 2 reads out of 3) never
triggers it, but thrust is still zero in every failed cycle (REQ-CTL-001).

Bytes on the bus for one periodic read (200 000 pg/m³):

```
S 54 A 03 A Sr 55 A 01 A 03 A 0D A 40 N P
```

`54` and `55` are the address byte: 0x2A shifted left by one, plus the R/W bit (0 =
write, 1 = read). These 7 bytes take 9 clocks each, so about 160 µs at 400 kHz.

## 6. Virtual device and fault injection

The model is in `web/src/devices/dens01.ts`. Its density comes from the page: a manual
input at M2, the physics model from M3. Its noise generator is seeded, so test runs
are repeatable.

| Fault | Effect | From |
|---|---|---|
| NACK | The device does not acknowledge its address, as if it were unplugged | M2 |
| Wrong ID | `WHO_AM_I` reads 0x00 | M2 |
| Fault flag | `FAULT` = 1 | M2 |
| Stuck value | Every sample repeats the last one, or the first one after power-on. `DRDY` works normally | M5 |
| Noisy | Noise of ±20 % instead of ±0.1 % | M5 |
| Out of range | Every sample reads full scale (0xFFFFFF), like a saturated sensor | M5 |
| Hung bus | The device never answers when it is addressed, as if it held SCL low. Tests only | M5 |

The page can inject all of these except "Wrong ID" and "Hung bus", which only the tests use. A fault
stays across a firmware reset: resetting the firmware does not repair the hardware.

**The firmware does not react to noise.** The noisy values are still valid, so thrust jitters
with them. The errors mostly average out over an orbit.

Not modelled: the electrical side (pull-ups, rise times), the transfer time on the
bus, and clock stretching, except for the hung-bus fault above.
