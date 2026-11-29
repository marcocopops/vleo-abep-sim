# vleo-abep-sim

An interactive, in-browser simulation of a small satellite in Very Low Earth
Orbit, kept up by an air-breathing electric thruster. The satellite's controller
is **real C firmware for the Raspberry Pi Pico (RP2040)**, built with the Pico
SDK and executed in the browser by the [rp2040js](https://github.com/wokwi/rp2040js)
emulator. The firmware talks to virtual devices over emulated I2C, SPI and UART.

> **Status:** early development (milestone M4: closed loop). The firmware measures the air density
> of a toy orbit model over I2C, and commands a thruster over SPI to cancel the drag. In SAFE
> mode the satellite falls. In NOMINAL mode it holds its altitude.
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

- `docs/physics.md`: the toy physics model, the firmware's drag estimate, and their limits
- `docs/devices/`: datasheets of the (invented) virtual devices
- `docs/emulator-support.md`: what rp2040js emulates for this project
- `docs/third-party.md`: dependencies, versions and licenses
- `DEVLOG.md`: development log

## License

To be decided by the author before the first public release.
