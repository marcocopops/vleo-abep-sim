# vleo-abep-sim

*[Versión en español](README.es.md)*

An interactive, in-browser simulation of a small satellite in Very Low Earth
Orbit (VLEO). An air-breathing electric thruster keeps it in orbit, using the thin
air around it instead of carrying propellant. The satellite's controller is **real C firmware for
the Raspberry Pi Pico (RP2040)**, built with the Pico SDK and run in the browser by
the [rp2040js](https://github.com/wokwi/rp2040js) emulator. It talks to virtual
devices over emulated I2C and SPI, and to the ground over UART.

![The satellite holds its altitude in NOMINAL mode. Its density sensor then stops answering, so the firmware reports the fault and switches to SAFE mode, and the thrust stops. After the sensor is repaired, a telecommand returns the satellite to NOMINAL mode.](docs/media/demo.gif)

*Recorded from the real page at its real speed: a sensor fault, the switch to SAFE mode, and the return
to NOMINAL by telecommand.*

> **Honesty note:** the physics is a toy model, simplified and not to scale, and the devices are invented.
> The protocol is inspired by CCSDS and PUS, but does not comply with them. The firmware, its drivers and
> the protocol are the real part. They have not run on a real Pico yet.

## What you can do

- Send telecommands, and watch the firmware's decoded telemetry.
- Start a solar storm, clog the intake, or break the sensor or the thruster unit.
- See how the firmware reacts: events, mode changes, thrust and altitude.

A sensor or thruster unit fault switches the firmware to SAFE mode (no thrust). Returning to NOMINAL needs
a telecommand. A clogged intake is only reported, because some thrust is better than none.
Some problems get no reaction, such as a noisy sensor.

## What it shows

| Topic | Where |
|---|---|
| Layered firmware in C, with no dynamic allocation | [`fw/src/`](fw/src), [`docs/architecture.md`](docs/architecture.md) |
| I2C and SPI drivers written from datasheets | [`fw/src/drivers/`](fw/src/drivers), [`docs/devices/`](docs/devices) |
| A framed protocol: COBS, CRC-16, telecommands and telemetry | [`docs/icd-tmtc.md`](docs/icd-tmtc.md) |
| Closed-loop control, operating modes and fault detection | [`fw/src/app/`](fw/src/app), [`docs/physics.md`](docs/physics.md) |
| Requirements linked to their tests | [`docs/requirements.md`](docs/requirements.md), [`docs/verification.md`](docs/verification.md) |
| A boot ROM stub in Thumb assembly, for the emulator only | [`web/bootrom/`](web/bootrom), [ADR 0003](docs/decisions/0003-bootrom-stub.md) |

## How it works

A Web Worker runs the emulator with the firmware, and the virtual devices on its buses. The page runs
the physics, the ground segment and the display. The physics gives the sensor its density, the
firmware works out a thrust from that measurement, and the thruster unit's actual output goes back to
the physics. The orbit runs 90 times faster than the firmware, so one orbit takes about a minute.

More in [`docs/architecture.md`](docs/architecture.md).

## Build and test

You need Docker, GNU Make and Git. The toolchain, the Pico SDK and Node.js are in the project's Docker image, with
pinned versions.

```sh
make image     # build the Docker image (large: about 2.4 GB)
make fw        # build the firmware and copy it to web/public/fw/
make web-dev   # development server on http://localhost:5173
make check     # all the automatic checks, as in CI
```

`make check` builds the firmware and the site, and checks the boot ROM stub, the licenses and the built site.
It also runs:

- the C unit tests on the host, with AddressSanitizer and UBSan
- the web tests, including system tests that run the **real firmware** in the emulator
- the same protocol examples (golden vectors) on the C and TypeScript code

Manual tools, which also need software on the host: `make browser-check` and `make demo-gif` (see
[`tools/`](tools/README.md)).

## Status and limits

Milestones M0 to M5 are complete: the ground link, the sensor, the physics, closed-loop control and
fault handling. M6 (polish and deployment) is in progress. Planned next: power and eclipse, GNSS and
altitude hold, a watchdog, and tests on a real Pico. The plan is in [`CLAUDE.md`](CLAUDE.md).

Known limits are in the documents and in [`DEVLOG.md`](DEVLOG.md). For example:

- The control law cancels the estimated drag, but does not regain lost altitude.
- I2C and SPI have no timing in the emulator.
- How a real I2C bus recovers after a fault has not been tested.

## Documentation

- [`docs/architecture.md`](docs/architecture.md): how the parts fit together
- [`docs/requirements.md`](docs/requirements.md) and [`docs/verification.md`](docs/verification.md): the
  firmware requirements, and the tests that check them
- [`docs/icd-tmtc.md`](docs/icd-tmtc.md): the ground link protocol
- [`docs/devices/`](docs/devices): datasheets of the (invented) devices
- [`docs/physics.md`](docs/physics.md): the toy physics model and its limits
- [`docs/emulator-support.md`](docs/emulator-support.md): what rp2040js emulates for this project
- [`docs/decisions/`](docs/decisions): design decisions
- [`docs/publishing.md`](docs/publishing.md): publishing and deploying
- [`docs/third-party.md`](docs/third-party.md): dependencies, versions and licenses
- [`DEVLOG.md`](DEVLOG.md): the development log

## About

A personal portfolio project by Marc-Antoine Meunier, embedded software engineer, built openly with
Claude Code. Marc-Antoine owns the requirements, the interfaces and the design decisions. Claude proposes
and implements. [`CLAUDE.md`](CLAUDE.md) describes how they work together.

## License

[MIT](LICENSE), © 2026 Marc-Antoine Meunier. Third-party components have their own licenses. See
[`docs/third-party.md`](docs/third-party.md), and the
[notices](web/public/THIRD-PARTY-NOTICES.txt) served with the site.
