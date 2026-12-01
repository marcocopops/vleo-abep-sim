# vleo-abep-sim

An interactive, in-browser simulation of a small satellite in Very Low Earth
Orbit, kept up by an air-breathing electric thruster. The satellite's controller
is **real C firmware for the Raspberry Pi Pico (RP2040)**, built with the Pico
SDK and executed in the browser by the [rp2040js](https://github.com/wokwi/rp2040js)
emulator. The firmware talks to virtual devices over emulated I2C, SPI and UART.

> **Status:** early development (milestone M5: faults and environment). The firmware measures the
> air density of a toy orbit model over I2C, and commands a thruster over SPI to cancel the drag.
> On the page you can start a solar storm, clog the intake, or break the sensor or the thruster
> unit, then watch the firmware detect the problem. A sensor or thruster unit fault switches it
> to SAFE mode (no thrust). A clogged intake is only reported, because some thrust is better
> than none. Some problems get no reaction, such as a noisy sensor.
>
> **Honesty note:** the physics is a toy model, simplified and not to scale.
> The firmware, the buses and the protocol are the real part.

## Build

Requires Docker and GNU Make. Nothing else needs to be installed on the host.

```sh
make image     # build the pinned toolchain image
make fw        # build the firmware, copy it into web/public/fw/
make web-dev   # Vite dev server on http://localhost:5173
make check     # what CI runs
```

## Documentation

- `docs/requirements.md` and `docs/verification.md`: firmware requirements, and the tests that check them
- `docs/icd-tmtc.md`: the ground link protocol
- `docs/physics.md`: the toy physics model (orbit, storm, intake), the firmware's drag estimate, and their limits
- `docs/devices/`: datasheets of the (invented) virtual devices
- `docs/emulator-support.md`: what rp2040js emulates for this project
- `docs/third-party.md`: dependencies, versions and licenses
- `DEVLOG.md`: development log

## License

[MIT](LICENSE), © 2026 Marc-Antoine Meunier. Third-party components have their own licenses:
see `docs/third-party.md`.
