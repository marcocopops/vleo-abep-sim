# Physics: toy orbit model

| | |
|---|---|
| Status | Draft v0.3, to be reviewed by Marc-Antoine (v0.2: thrust from PPU-01 and the firmware's drag estimate, M4; v0.3: solar storm and intake, M5) |
| Drafted by | Claude |
| Applies from | M3 |

This is a **toy model**. It gives the firmware a world that reacts plausibly, and
it is not a prediction tool. The constants were chosen for the demo. They do not
describe a real satellite, and the atmosphere is not a published model.

Code: `web/src/physics/`. All constants are in `web/src/physics/config.ts`.

## 1. Time

There are three kinds of time:

| Time | What it is |
|---|---|
| **Wall-clock** | Time for the person watching |
| **Emulated** | The RP2040's clock. At 1.00× real time it follows the wall clock. It stops on Pause, and restarts from 0 on a firmware reset |
| **Simulated** | The satellite's orbit. It advances `TIME_WARP` times faster than emulated time, and a firmware reset does not change it |

The physics follows **emulated** time, never the wall clock. If the emulator slows
down or pauses, so does the orbit.

The model advances in fixed steps of `STEP_S`. After each boot, the number of steps
done is always `floor(emulated time × TIME_WARP / STEP_S)`. The worker reports the
emulated time about every 20 ms, but the way these reports are grouped does not
change the result (for the same thrust). On a firmware reset, the count starts again
from 0 and the satellite stays where it is. The unfinished part of a step (less than
`STEP_S` of simulated time) is dropped.

The physics runs on the page's main thread and the devices in the worker. Each density
value therefore reaches the sensor, and each thrust value reaches the physics, after a
short message delay (§8).

## 2. State and constants

The state is the altitude `h`, the orbit angle `θ` (0 at the start, increasing in the
direction of flight) and the storm level `s` (§3.1).

| Constant | Name in `config.ts` | Value |
|---|---|---|
| Time warp | `TIME_WARP` | 90 |
| Step | `STEP_S` | 1 s (simulated) |
| Earth's gravitational parameter μ | `MU` | 3.986004418e14 m³/s² |
| Earth radius R (spherical) | `EARTH_RADIUS_M` | 6 371 km |
| Start altitude | `START_ALTITUDE_M` | 200 km |
| Re-entry altitude | `REENTRY_ALTITUDE_M` | 120 km |
| Reference altitude h0 | `REF_ALTITUDE_M` | 200 km |
| Density at h0, ρ0 | `REF_DENSITY` | 2e-10 kg/m³ |
| Scale height H | `SCALE_HEIGHT_M` | 40 km |
| Day/night variation A | `DIURNAL_AMPLITUDE` | 0.3 |
| Angle of the density maximum θ_day | `DIURNAL_PEAK_RAD` | 0 |
| Mass m | `MASS_KG` | 20 kg |
| Frontal area S | `AREA_M2` | 0.2 m² |
| Drag coefficient Cd | `DRAG_COEFF` | 2.2 |
| Storm density factor K | `STORM_DENSITY_FACTOR` | 2 |
| Storm time constant τ | `STORM_TIME_CONSTANT_S` | 600 s (simulated) |
| Intake efficiency η | `INTAKE_EFFICIENCY` | 0.4 |
| Intake area A_in | `INTAKE_AREA_M2` | 0.16 m² |
| Exhaust speed v_e | `EXHAUST_SPEED_M_S` | 40 km/s |

## 3. Atmosphere

```
ρ = ρ0 · exp(−(h − h0) / H) · (1 + A · cos(θ − θ_day))
```

- The **scale height** H is the climb that divides the density by e (about 2.72).
- The cosine stands for the real atmosphere's day-side bulge, with its maximum under
  the Sun. Here that is +30 % by day and −30 % by night. Density and drag therefore
  rise and fall once per orbit.

The sensor receives the density in pg/m³ (1 kg/m³ = 1e15 pg/m³).

### 3.1 Solar storm

A storm heats the upper atmosphere. It expands, so the air gets denser at a given altitude. The
density above is multiplied by `1 + (K − 1) · s`. The storm level `s` goes from 0 (calm) to
1 (full storm), and follows the page's storm switch (`target`, 0 or 1) with a first-order lag:

```
ds/dt = (target − s) / τ        each step of dt:  s += (target − s) · (1 − e^(−dt/τ))
```

This update is exact, so the step size does not change the storm level. At full strength, K = 2 doubles
the density and the drag. `K` and `τ` are demo values: a real storm builds up and fades much more slowly, and
its effect depends on its strength and on the altitude.

## 4. Drag and orbit

For a circular orbit of radius `a = R + h`:

```
n = √(μ / a³)                angular rate
v = n · a                    speed
D = ½ · ρ · v² · Cd · S      drag
```

The orbital energy per kilogram is `ε = −μ / (2a)`. Thrust `T` and drag act along
the velocity, so they change it at the rate `dε/dt = (T − D) · v / m`. Since
`dε/da = μ / (2a²)` and `μ = n² · a³`:

```
dh/dt = da/dt = 2 · (T − D) / (m · n)
dθ/dt = n
```

The orbit is assumed to stay circular, which is a good approximation as long as
`T − D` is small. With `T = D`, the altitude does not change.

**Drag makes the satellite go faster.** When it loses energy, it falls to a lower
orbit, where the circular speed `√(μ/a)` is higher. The fall releases twice as much
potential energy as drag removes, and the other half becomes speed.

Each step computes the forces from the state at its start, then updates `h` and
`θ` (explicit Euler). The altitude changes by less than 1 m per step at the start, so
a smaller step gives almost the same result (checked by a unit test).

Thrust is an input of the model. From M4 it is the **actual output of PPU-01**
(`docs/devices/ppu01.md` §3.2), not the firmware's command. The worker sends it with
the emulated time, and the physics uses it for the steps due at that time. A firmware
reset also power-cycles the devices, so thrust returns to 0. From M5 the air entering the
intake limits this output (§9).

## 5. Re-entry

At or below `REENTRY_ALTITUDE_M`, the altitude is held at that limit, the model
stops and the page shows "re-entry". The firmware keeps running and keeps measuring
the last density. **Restart orbit** puts the satellite back at its starting point
without resetting the firmware. A firmware reset does not move the satellite. The storm and
the clogged intake are conditions, not part of the starting point, so neither of these
changes them.

## 6. Resulting values

With the constants above and no thrust. Screen times are for 1.00× real time.

| | |
|---|---|
| Orbit at 200 km | 5 301 s (58.9 s on screen) |
| Drag at the start (day side) | 3.47 mN |
| Altitude lost in the first orbit | about 1.2 km |
| Time to 190 km / 120 km | about 7.2 min / 28.5 min on screen |
| Highest density before re-entry | about 1.7e-9 kg/m³, inside the DENS-01 valid range |
| `DENSITY_MIN` (2e-11 kg/m³, TBC) reached at | 278 km (night) to 303 km (day), 292 km on average |

## 7. Not modelled

- Elliptical orbits, the third dimension, Earth's shape and rotation, and other
  forces such as solar pressure.
- Attitude, lift, and winds or an atmosphere that turns with Earth.
- Real solar activity: the storm is only a density factor (§3.1).
- Eclipse and power (M7), so the power the thruster would need.
- Drag changes caused by a clogged intake.
- How the intake changes the air density: DENS-01 gets the density of the open
  atmosphere.
- Heating and break-up during re-entry.

## 8. Closed loop: the firmware's drag estimate

The firmware only measures density. It estimates the drag with the formula in §4 and the
same `Cd` and `S`, but it does not know its altitude until GNSS (M8). It therefore uses
the circular speed at 200 km, `v² = μ / (R + 200 km)` = 6.066e7 m²/s²:

```
D / ρ = ½ · v² · Cd · S = 1.33453e7 N per kg/m³ = 13 345 pN per pg/m³
thrust (µN) = (density (pg/m³) · 13345 + 500000) / 1000000      rounded, 64-bit product
```

The result is limited to `THRUST_MAX` (`docs/devices/ppu01.md` §4). The code is
`fw/src/app/ctrl.c`. If `Cd`, `S` or the start altitude change in `config.ts`, this
constant must change too.

- **This is feedforward:** the firmware cancels the drag it estimates, and does not
  correct the altitude. The satellite holds its altitude but does not regain what it
  has lost. Altitude hold comes at M8.
- **Speed error:** `v²` at 180 km is 0.3 % higher than at 200 km, so the estimate is
  0.3 % too low there.
- **Delay:** the sensor sample, the 100 ms control period, the output ramp and the two
  message delays make thrust lag behind drag. Density changes by at most about 3.2 % per
  second of emulated time (the day/night variation), so a 0.2 s lag is an error of at
  most about 0.6 %. It has the opposite sign when density rises and falls, so it mostly
  cancels out over an orbit. There is no altitude feedback loop that a delay could
  make oscillate.
- **Limit:** drag reaches `THRUST_MAX` at about 178 km on the day side, and at about
  168 km on average over an orbit. Well below that, the orbit cannot be held.

## 9. Intake and available thrust

The thruster has no propellant tank: it can only accelerate the air that the intake collects. The
mass flow and the most thrust it can give are:

```
ṁ = (1 − clog) · η · A_in · ρ · v        mass flow of collected air
T_air = ṁ · v_e                          the most thrust this air allows
thrust = min(PPU-01 ramped output, T_air)
```

`clog` goes from 0 (clean) to 1 (fully blocked) and is set on the page. The thrust limit is applied
in the virtual PPU-01, so `MEAS` reports the thrust really produced (`docs/devices/ppu01.md` §3.2).
DENS-01 is upstream of the blockage, so it still measures the open air.

**Thrust against drag.** Both are proportional to the density, so it cancels out:

```
T_air / D = 2 · (1 − clog) · η · A_in · v_e / (Cd · S · v)
```

With a clean intake, this is **1.494** at 200 km and 1.485 at 120 km, where the satellite is
slightly faster. It does not depend on the density, so it is the same by day, by night and during a storm. An
air-breathing thruster can therefore compensate drag at any density, as long as this ratio is
above 1 and the power unit can deliver the thrust. Here, that second limit is
`THRUST_MAX`.

| Clog at 200 km | Effect in NOMINAL |
|---|---|
| below about 33 % | None: the air still allows the commanded thrust |
| about 33 % to 40 % | Thrust is up to 10 % too low. The satellite slowly falls, and the firmware does not notice |
| above about 40 % | Also detected: `THRUST_SHORTFALL` (REQ-FDIR-006). The firmware stays in NOMINAL, because reduced thrust is better than none |

These limits apply while the command equals the drag. When `THRUST_MAX` limits the command, the air
can provide it for longer, so the limits are higher.

**A storm in NOMINAL.** At 200 km and full strength, drag is 3.7 to 6.9 mN, and 5.3 mN on average. On the
day side it is above `THRUST_MAX` (6 mN). There, the satellite loses altitude, about 100 m per orbit. The
drag-compensation law never regains it (§8). The firmware raises no event: it is
working as designed, and housekeeping shows the command at its limit.
