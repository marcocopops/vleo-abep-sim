# CLAUDE.md — vleo-abep-sim

## 1. What this project is

An **interactive, in-browser simulation of a small satellite in Very Low Earth
Orbit (VLEO)** kept in orbit by an air-breathing electric propulsion (ABEP)
thruster. The interesting part is **under the hood**: the satellite's controller
is **real C firmware for the Raspberry Pi Pico (RP2040, ARM Cortex-M0+)**, built
with the Pico SDK and executed in the browser by the **rp2040js** emulator.
The firmware talks to **virtual devices** over real emulated buses (I2C, SPI,
UART), and those devices are driven by a simplified physics model.

The user watches the satellite orbit, changes environmental conditions (solar
storm, eclipse…) and breaks equipment (sensor failure, clogged intake, power
unit fault…), then sees how the firmware reacts: telemetry, events, mode changes,
thrust, altitude.

Purpose: personal portfolio project by Marc-Antoine Meunier (embedded software
engineer), built openly with Claude Code. It must show **firmware skills**: C on
an ARM MCU, drivers written from register maps, SPI/I2C/UART, a framed
communication protocol, modular firmware, fault handling, debugging and
documentation. The web side exists to make the firmware visible and fun.

### Hard constraints
- **No proprietary content.** Nothing from any employer
  or prospective employer: no code, documents, logos, product names or
  identifiers. The VLEO/ABEP theme is generic and public.
- **Honesty.** The physics is a toy model, not to scale, and is labelled as such
  in the UI and README. No claim of standards compliance (CCSDS/PUS "inspired by" only).
- **Public repo, English** for code, comments, commits and docs.
  `README.es.md` is the Spanish version (Claude drafts, Marc-Antoine validates).
- **Firmware must stay real.** The same firmware sources must build for a real
  Pico. Emulator-specific shortcuts are forbidden in `fw/` (no "if emulated"
  branches); everything emulator-specific lives in `web/`.
- **Licenses.** Check and record the license of rp2040js, the Pico SDK, the
  RP2040 bootrom image and any other dependency in `docs/third-party.md`
  before using them. Dependencies are pinned and never modified in place.

## 2. Working agreement

- **Marc-Antoine owns** the requirements (`docs/requirements.md`), the
  interface documents (`docs/icd-tmtc.md`, `docs/devices/*.md`) and the final
  say on design decisions. Claude proposes, Marc-Antoine decides.
- **Claude implements** firmware, web app, device models, physics and tooling.

Rules for Claude:
1. **No invented facts about APIs or hardware.** For rp2040js, read its source
   (peripheral implementations, I2C/UART/SPI callbacks, how firmware and bootrom
   are loaded) before using it, and cite the file. For the RP2040, cite the
   datasheet or the Pico SDK. For real chips modelled in `web/devices/`
   (e.g. INA219), cite the manufacturer datasheet section. If unsure, say so.
2. **Check feature support before building on it.** At M0, record in
   `docs/emulator-support.md` what rp2040js actually emulates for this project
   (UART0/UART1, I2C master, SPI, timers/alarms, watchdog, ADC, GDB, Node usage)
   and the measured emulation speed in the browser. Adapt the plan if something
   is missing; never patch rp2040js silently.
3. **Never weaken, skip or delete a test to make it pass.** Explain and ask.
4. **Explain embedded concepts** when introducing them (I2C start/stop/ACK/NACK,
   SPI modes, COBS, CRC, interrupt vs polling, volatile, linker sections,
   watchdog…). Short explanations go in commit bodies or `DEVLOG.md`.
   Marc-Antoine must be able to explain every line in an interview.
5. **Small, atomic commits**, Conventional Commits (`feat(fw): …`,
   `feat(web): …`, `test: …`, `docs: …`, `ci: …`).
6. Start each milestone in **plan mode** (files, requirements covered, how it
   will be checked) and wait for approval.
7. Run `make check` before declaring a task done and report the real result.
8. Update `DEVLOG.md` at the end of each session: done, decisions, open issues, next step.

## 3. Architecture

```
Browser
├── Web Worker: emulator
│   ├── rp2040js ── runs fw (Pico SDK build)
│   └── virtual devices, attached to emulated buses
│       ├── DENS-01  intake density sensor      I2C   (invented, documented register map)
│       ├── PPU-01   thruster power processing  SPI   (invented, documented command set)
│       ├── INA219   power monitor               I2C   (real chip register map)   [later]
│       └── GNSS     receiver sending NMEA       UART1 (real NMEA sentences)     [later]
├── Main thread
│   ├── physics model (toy): altitude, density, drag, ABEP thrust, eclipse, power
│   ├── ground segment: TM/TC codec over UART0, console, TC buttons
│   └── UI: orbit animation (canvas), charts, environment + fault controls,
│           bus monitor (logic-analyzer-like view of I2C/SPI/UART transactions)
└── Messages between worker and main thread: small typed messages, no shared mutable state
```

### Time
- The firmware runs on **emulated time** (RP2040 clock). The physics advances by
  `emulated_dt × TIME_WARP` so that one orbit lasts tens of seconds on screen.
- `TIME_WARP` and all physics constants live in one config file
  (`web/src/physics/config.ts`) and are documented in `docs/physics.md`.
- The UI shows the emulation speed (effective MHz) and the time warp factor.

## 4. Firmware (`fw/`)

### Toolchain and rules
- Pico SDK + CMake + `arm-none-eabi-gcc`, built inside the Docker image
  (`docker/Dockerfile`), versions pinned there.
- C11 (Pico SDK requirement), `-Wall -Wextra -Werror -Wconversion -Wshadow`.
- **No dynamic allocation**, no recursion, fixed-width types, `static` for
  file-local symbols, `volatile` only where justified (shared with ISRs).
- Layering, with dependencies pointing down only:
  - `app/`      control loop, mode manager, FDIR, scheduler
  - `services/` TM/TC codec, COBS, CRC, NMEA parser, parameter store
  - `drivers/`  dens01, ppu01, ina219, gnss (each against a documented device)
  - `hal/`      thin wrappers over Pico SDK (`hardware_i2c`, `hardware_spi`,
                `hardware_uart`, timers, watchdog)
- `app/` and `services/` must compile on the host (no Pico SDK headers) so they
  can be unit-tested with fakes of the HAL and drivers.

### Behaviour (to be confirmed in `docs/requirements.md`)
- **Cooperative scheduler** driven by a hardware timer tick: control at 10 Hz,
  housekeeping telemetry at 1 Hz, TC handling on reception. FreeRTOS is a later milestone.
- **Modes:** `BOOT → SAFE → NOMINAL`, later `LOW_POWER`. Any detected fault →
  `SAFE` (thrust 0) + event. Leaving SAFE requires a telecommand.
- **Control law (v1):** drag compensation from measured density
  (thrust ≈ estimated drag), saturated to the PPU limits and to the available
  power. **v2** (with GNSS): altitude hold around a target band.
- **FDIR examples:** sensor NACK/timeout, stuck or out-of-range value, PPU
  fault flag, CRC errors on the ground link, later watchdog and corrupted
  parameters (checksum on the parameter store).
- **Ground link (UART0):** packets inspired by CCSDS Space Packets / PUS
  (primary header with APID and sequence count, service type/subtype,
  payload, CRC-16/CCITT-FALSE), framed with COBS and a `0x00` delimiter.
  Services: ping, housekeeping, events, mode change, parameter set/get.
  Defined in `docs/icd-tmtc.md`. Debug logs travel as event/log packets, not printf.

## 5. Web app (`web/`)

- Vite + TypeScript, no heavy framework (vanilla or Preact). Canvas 2D for the
  animation, a light chart library (e.g. uPlot).
- `src/emu/`      worker, rp2040js wrapper, firmware and bootrom loading
- `src/devices/`  one file per virtual device, implementing its documented
                  register map or command set, with fault-injection modes
                  (NACK, stuck value, noise, out-of-range, error flag)
- `src/physics/`  toy model + config
- `src/link/`     TS mirror of COBS, CRC and the TM/TC codec
- `src/ui/`       orbit view, charts, controls, console, bus monitor
- The page works as a **static site** (no backend), deployable on the homelab
  and mirrored on GitHub Pages.
- UI copy in English; a visible "About" panel explains what is real (firmware,
  buses, protocol) and what is simplified (physics, devices).

## 6. Tests (light, but real)

- **Firmware unit tests (host, Unity):** COBS, CRC, TM/TC codec, NMEA parser,
  control law saturation, mode manager transitions, FDIR decisions.
- **Web unit tests (Vitest):** TS codec, device models, physics sanity checks.
- **Golden vectors** in `shared/vectors/*.json`, used by both the C and the TS
  codecs, so both sides provably speak the same protocol.
- **Headless scenarios (later):** rp2040js runs in Node, so CI can boot the real
  firmware with the virtual devices and check scenarios, e.g.
  boot → SAFE → TC NOMINAL → thrust > 0; sensor NACK → SAFE + event.
- Tests reference requirement IDs in a comment or test name (`REQ-xxx`).

## 7. Repository layout

```
.
├── CLAUDE.md  DEVLOG.md  README.md  README.es.md  Makefile
├── docker/Dockerfile
├── .github/workflows/ci.yml
├── fw/
│   ├── CMakeLists.txt
│   ├── src/{app,services,drivers,hal}/
│   └── tests/unit/            # Unity, host build
├── web/
│   ├── package.json  vite.config.ts
│   ├── src/{emu,devices,physics,link,ui}/
│   └── tests/                 # Vitest
├── shared/vectors/            # golden vectors for the TM/TC codec
└── docs/
    ├── requirements.md        # owned by Marc-Antoine
    ├── architecture.md
    ├── icd-tmtc.md
    ├── devices/{dens01,ppu01,ina219,gnss}.md
    ├── physics.md
    ├── emulator-support.md
    ├── third-party.md
    └── decisions/             # short ADRs: why RP2040, why rp2040js, why COBS…
```

## 8. Make targets

| Target          | Does |
|-----------------|------|
| `make fw`       | Build firmware (Docker); copy the artifact rp2040js loads into `web/public/` |
| `make fw-test`  | Host unit tests (Unity) |
| `make web-dev`  | Vite dev server |
| `make web-build`| Static build in `web/dist/` |
| `make web-test` | Vitest |
| `make scenario` | Headless rp2040js scenarios in Node (later) |
| `make check`    | `fw` + `fw-test` + `web-test` + `web-build` (what CI runs) |
| `make deploy`   | Copy `web/dist/` to the homelab (target configured outside the repo) |

## 9. Milestones

**Weekend goal: M0 → M4, plus whatever of M5 fits, then deploy (M6).**

| #   | Milestone | Definition of done |
|-----|-----------|--------------------|
| M0  | Toolchain & first light | Docker build of a Pico SDK firmware; web app loads rp2040js + bootrom + firmware in a worker; bytes from UART0 appear in the console panel. `docs/emulator-support.md` filled. |
| M1  | Ground link | COBS + CRC + TM/TC codec in C and TS with shared golden vectors; ping TC works; 1 Hz housekeeping decoded in the UI |
| M2  | Density sensor | DENS-01 virtual I2C device + C driver + `docs/devices/dens01.md`; value shown in housekeeping |
| M3  | Physics & animation | Toy orbit model, satellite animation, altitude/density/thrust charts; DENS-01 reads the physics |
| M4  | Closed loop | PPU-01 over SPI (or documented fallback if SPI is unsupported); control loop; modes BOOT/SAFE/NOMINAL; plume visible when thrusting; altitude reacts |
| M5  | Faults & environment | UI controls: solar storm, sensor NACK/stuck/noise, clogged intake, PPU fault; firmware FDIR reactions visible as events and mode changes |
| M6  | Polish & deploy | README EN/ES with GIF, About panel, architecture doc, homelab deploy + GitHub Pages mirror, CI green. **Blocking:** rp2040js `bootromB1` replaced by the project's own MIT-licensed minimal bootrom stub (implementing the ROM usage listed in `docs/emulator-support.md`); no third-party ROM image is served |
| M7  | Power | INA219 model (real register map) + driver; eclipse; LOW_POWER mode |
| M8  | GNSS | NMEA over UART1, parser with unit tests; altitude-hold control law |
| M9  | Watchdog & memory faults | Watchdog (if emulated), bit flip in the parameter store detected by checksum, reset cause reported after reboot |
| M10 | Bus monitor | Logic-analyzer-like timeline of I2C/SPI/UART transactions (decoded), clearly labelled as a reconstruction |
| M11 | Headless scenarios in CI | Node-based scenario tests on the real firmware |
| M12 | FreeRTOS | Port the scheduler to FreeRTOS tasks; compare behaviour |
| M13 | Real hardware | Same firmware on a real Pico with a debug probe (SWD) and a logic analyzer; real I2C sensor and power monitor breakouts where possible; captures in `docs/hardware/` |
| M14 | CAN | MCP2515 (SPI CAN controller) virtual model + driver, link to a second virtual node |

## 10. Definition of done for any task
- Zero warnings; `make check` passes in the Docker image / CI.
- Behaviour linked to a requirement ID where one exists; tests added or updated.
- Docs updated when an interface or behaviour changed.
- `DEVLOG.md` updated.
