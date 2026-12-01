# ADR 0003: Our own boot ROM stub

- **Status:** accepted (M6 plan, 2026-12-02)
- **Deciders:** Marc-Antoine Meunier, with evidence gathered by Claude

## Context

rp2040js needs a 16 KB boot ROM image. Until M6, the project used the real RP2040-B1 image, copied
from the rp2040js demo. Its floating-point library may only be used "on a Raspberry Pi RP2040
device", which arguably does not cover serving it from a website to run in an emulator
(`docs/third-party.md`). A test also shows that our firmware neither calls the ROM nor reads data
from it (`docs/emulator-support.md`, "ROM usage").

## Decision

Replace it with a **52-byte stub** under the MIT license, written in Thumb assembly
(`web/bootrom/bootrom.S`). `make bootrom` assembles it with the pinned toolchain and generates
`web/src/emu/bootrom.ts`. `make check` fails if that file does not match its source.

| Part | Content |
|---|---|
| Vector table | Initial SP (`0x20041F00`), reset, and a WFE loop for NMI and HardFault, so a fault stops the CPU |
| Fixed fields | Magic number, version 0, and pointers to two empty tables and the lookup function |
| Lookup function | Always returns 0 ("not found") |
| Reset code | Sets `LR` to 0, then jumps to boot2 at `0x10000000` |

Two details matter:

- **`LR` must be 0.** When it ends, boot2 checks the `LR` value it was started with. If it is 0, boot2
  starts the firmware. Otherwise it returns to that address (Pico SDK, `exit_from_boot2.S`).
- **Version 0.** In the SDK, versions 1, 2 and 3 mean B0, B1 and B2 (`pico/platform.h`). For any
  of them, the SDK's ROM float setup copies a table from the address the lookup returns
  (`float_init_rom_rp2040.c`). Here that would be address 0. With version 0, the copy is skipped.
  The M6 plan said version 1, to avoid claiming to be B1. Reading the SDK before writing the stub
  showed that 1 means B0. Our firmware uses neither the ROM float nor the ROM double code.

The app still starts at boot2 (`PC = 0x10000000`), so the ROM-usage test keeps its meaning. A test
also boots the real firmware from the stub's reset vector. A watchdog reboot (M9) can use that path.

## How it was written

It is our own code, but **not a strict clean-room implementation**. At M0, Claude read Raspberry
Pi's `bootrom_rt0.S` to document the ROM header, and saw the first words of the old image. The
fixed fields are an interface that the SDK relies on, and their offsets are in its BSD-3-Clause
headers (`boot/bootrom_constants.h` and `pico/platform.h`). The code after them was written for
this project from the needs listed above.

## Alternatives considered

- **Keep the real image:** its license is the reason for this change.
- **Build Raspberry Pi's sources without the float library:** the rest is BSD-3-Clause, so this could
  work, but it would add code that the firmware never uses.
- **Hand-write the words in TypeScript:** no assembler needed, but hard to review. Assembly can
  be read, rebuilt and checked.

## Consequences

- **Emulator only.** It has no USB boot, flash functions, boot2 checksum or core 1 support. It must
  never be described as a replacement for the real ROM. A real Pico always uses its own ROM.
- Firmware that uses the ROM, such as for flash writes, gets "not found". The ROM-usage test
  will fail if it happens during the boot and first seconds that the test covers.
- The old image is still in the git history. It must be removed before the history is made public
  (`docs/publishing.md`).
