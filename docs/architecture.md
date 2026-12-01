# Architecture

How the parts fit together. Interfaces have their own documents: the ground link
(`docs/icd-tmtc.md`), the devices (`docs/devices/`) and the physics (`docs/physics.md`).

## 1. Overview

```mermaid
flowchart LR
  subgraph main["Main thread"]
    UI["Page: controls, orbit,<br/>charts, panels, console"]
    PHY["Physics<br/>(toy model)"]
    GND["Ground segment<br/>(TM/TC codec)"]
    UI --- PHY
    UI --- GND
  end
  subgraph worker["Web Worker"]
    subgraph emu["rp2040js: emulated RP2040"]
      FW["Firmware (C, Pico SDK)"]
    end
    DENS["DENS-01<br/>density sensor"]
    PPU["PPU-01<br/>thruster unit"]
    FW <-->|I2C0| DENS
    FW <-->|SPI0| PPU
  end
  FW <-->|"UART0 bytes"| GND
  PHY -->|"density, thrust the air allows"| worker
  UI -->|"faults, run, pause, reset"| worker
  worker -->|"emulated time, actual thrust"| PHY
```

| Part | Real or simplified |
|---|---|
| Firmware | **Real:** the same sources build for a real Pico, with no special case for the emulator. It has not run on one yet (M13) |
| RP2040 | Emulated by rp2040js, one instruction at a time (`docs/emulator-support.md`) |
| I2C, SPI and UART | The firmware uses the real registers. The emulator has no timing for I2C and SPI |
| DENS-01, PPU-01 | Invented. Their models and drivers are written separately from the same datasheets |
| Physics | A toy model |
| Boot ROM | Our own stub, only for the emulator (ADR 0003) |

## 2. Firmware (`fw/src/`)

```mermaid
flowchart TB
  MAIN["main.c: hardware init and main loop"]
  APP["app/: control law, modes, fault detection,<br/>telecommands, housekeeping, events, parameters"]
  SVC["services/: COBS, CRC-16, packets, ring buffer"]
  DRV["drivers/: dens01, ppu01"]
  HAL["hal/: I2C, SPI, UART, timer, CPU"]
  SDK["Pico SDK"]
  MAIN --> APP
  MAIN --> HAL
  APP --> SVC
  APP --> DRV
  APP -->|"UART output"| HAL
  DRV --> HAL
  HAL -->|"ring buffers"| SVC
  HAL --> SDK
```

- `hal/` is the only layer that uses the Pico SDK. Its headers use standard types only, so `app/`,
  `services/` and `drivers/` also build on the host, with a fake HAL for the unit tests.
- **One exception to "dependencies point down":** `hal_uart` uses the ring buffer from `services/`. The
  ring buffer has no dependencies of its own, so there is no cycle.
- There is no dynamic allocation. All the state is static, and belongs to one module.
- **Interrupts** only move UART bytes and count timer ticks. All the other work runs in the main
  loop, so it is never interrupted by itself. While there is nothing to do, the CPU sleeps (`WFI`).

### One control cycle (every 100 ms)

```mermaid
sequenceDiagram
  participant T as Timer interrupt
  participant L as Main loop
  participant D as DENS-01 (I2C)
  participant P as PPU-01 (SPI)
  participant G as Ground (UART0)
  T->>L: tick
  L->>D: read the density
  L->>L: sensor faults (SAFE if needed)
  L->>L: control law: thrust command (0 unless NOMINAL)
  L->>P: command, and read its state back
  L->>L: PPU-01 faults (SAFE if needed)
  L->>G: housekeeping if due, then events
```

Each command uses the density read in the same cycle. If that reading is not valid, the command is zero.
Between cycles, the main loop also handles telecommands. After a device fails its boot check, the
firmware no longer uses it, and NOMINAL is refused until the next reset.

### Modes

```mermaid
stateDiagram-v2
  [*] --> BOOT
  BOOT --> SAFE: initialisation done
  SAFE --> NOMINAL: accepted telecommand
  NOMINAL --> SAFE: telecommand, or a fault
```

SAFE always commands zero thrust. The firmware never leaves it without a telecommand. It also
refuses NOMINAL after a failed boot check, or while a sensor, PPU-01 or PPU-01 link fault is
active. A thrust shortfall (for example, a clogged intake) is only reported
(REQ-FDIR-006).

## 3. Web application (`web/src/`)

| Folder | Runs in | Contains |
|---|---|---|
| `emu/` | worker, except the message types (`protocol.ts`) and the list of faults (`board.ts`), also used by the page | The rp2040js wrapper (`machine.ts`), the board wiring (`board.ts`), pacing and messages (`worker.ts`) and the boot ROM stub (`bootrom.ts`) |
| `devices/` | worker | Device models, and the adapters between them and rp2040js's buses |
| `physics/` | main thread | Orbit, atmosphere, storm and intake |
| `link/` | main thread | COBS, CRC-16, packets, and telecommand and telemetry encoding and decoding |
| `ui/` | main thread | Orbit view, charts, panels and console |

The worker keeps the emulation away from the page, so a busy emulator does not freeze it. The two
sides only exchange small messages with their own data (`emu/protocol.ts`), and share no memory.
Node tests use the same machine, board, devices, link code and physics, without the worker.

### Who owns what

| State | Owner | After a firmware reset |
|---|---|---|
| Firmware memory, mode, parameters | Emulated RP2040 | Starts again |
| Device registers, thruster output | Devices (worker) | Power-cycled |
| Injected device faults | Worker, set from the page | **Kept:** a reset does not repair hardware |
| Density and air limit for the devices | Worker, updated by the physics | Kept |
| Orbit, storm and clog | Physics (main thread) | **Kept:** the satellite stays where it is |
| Partly received frames | Ground segment (main thread) | Dropped |
| Telecommand numbering | Ground segment (main thread) | Continues |

**Restart orbit** does the opposite: the satellite goes back to its starting point, but the firmware
keeps running, and the storm and the clog are kept.

### From density to thrust

1. The physics calculates the density and the thrust that the collected air allows, and sends
   both to the worker.
2. DENS-01 adds its noise and its fault, if any. The firmware reads it over I2C.
3. The firmware calculates a command and sends it to PPU-01 over SPI.
4. PPU-01 ramps its output, limited by the air.
5. The worker sends the **actual** thrust, with the emulated time. The physics uses it for the
   steps due at that time.

The firmware never reads the true state. It only knows what its devices report.

## 4. Three kinds of time

| Time | What sets it |
|---|---|
| Wall-clock | The person watching |
| Emulated | The RP2040's clock. The worker keeps it at the speed of the wall clock if it can, and it stops on pause |
| Simulated | The orbit, 90 times faster than emulated time (`TIME_WARP`) |

The physics advances in fixed steps worked out from the total emulated time since the boot. The way messages
are grouped therefore does not change the result, for the same thrust. If the emulator cannot keep
up, the orbit slows down with it (`docs/physics.md` §1).

## 5. Starting up

The page loads the firmware, and the worker writes it to the emulated flash. Execution starts at
**boot2**, as in the rp2040js demos. boot2 sets up the flash interface, then starts the firmware through
its vector table: `crt0`, then `main()`.

A real RP2040 runs its ROM first. The stub's reset code can also start boot2, and a test boots the real
firmware that way (ADR 0003).

## 6. Tests

| Level | What runs | Where |
|---|---|---|
| Host unit tests | C code without the SDK, with a fake HAL, AddressSanitizer and UBSan | `fw/tests/` |
| Web unit tests | Device models, bus adapters, physics, codec and page logic | `web/tests/` |
| Golden vectors | The same examples for the C and TypeScript codecs. A check makes sure both use them all | `shared/vectors/` |
| System tests | The **real firmware** in rp2040js with the virtual devices, checked on the buses and in telemetry | `web/tests/*-system.test.ts`, and others such as `bootrom.test.ts` |
| Build checks | The boot ROM stub, the third-party notices and linked objects, and the built site | `tools/` |
| Browser check | The built page in headless Chrome and Firefox. Manual: not part of `make check` | `tools/browser-check/` |

`make check` runs everything except the browser check, in a pinned Docker image. `docs/verification.md`
links each requirement to its tests.
