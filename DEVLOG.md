# DEVLOG

## 2026-11-28: M0 Toolchain & first light

### Done
- Investigated rp2040js 1.4.3 at source level (peripherals, device callback APIs, boot and loading,
  run loop) and the licenses of rp2040js, the Pico SDK and the boot ROM. Findings are in
  `docs/emulator-support.md` and `docs/third-party.md`. The reasoning behind the emulator choice is
  in `docs/decisions/0001-rp2040js.md`.
- Brief moved from `README.md` to `CLAUDE.md`, plus a short public README.
- `docker/Dockerfile`: one pinned image with Node 24.22.3, Arm GNU Toolchain 15.2.rel1, Pico SDK 2.3.1
  (no submodules), picotool 2.3.1, and Debian from snapshot 20261127.
- `Makefile`: `image`, `fw`, `fw-test` (placeholder), `web-dev`, `web-build`, `web-test`, `check`.
  Everything runs in the image as the host user.
- `fw/src/main.c`: prints a UART0 banner once per second, using `hardware_uart` directly (no printf)
  and absolute-time scheduling. Firmware is 7.5 KB.
- `web/`: Vite + TypeScript app. rp2040js runs in a module worker with our own wall-clock pacing,
  UART0 shows in a console panel, and there are Run/Pause/Reset/Benchmark controls.
- Tests (Vitest, Node): first light (boot line, banners exactly 1 s apart in emulated time), ROM usage
  (none after reset), a ROM-tracer positive control, and a report-only speed benchmark.
- Browser check (headless, driven over CDP and WebDriver BiDi): banners at 1.00× real time in
  Chrome 156 and Firefox 158. Emulated speed: Chrome 99.6 MHz, Node 65–67 MHz, Firefox 52.7 MHz
  (real chip: 125 MHz).
- `make check`: exit 0, 4/4 tests passing, zero compiler warnings.
- Repeatable manual checks in `tools/`: `make browser-check` runs headless Chrome and Firefox
  against the production build (both PASS), and `make coldboot-experiment` reproduces the
  cold-boot finding.

### Decisions
- **Boot ROM:** for now we vendor rp2040js's `bootromB1` (development only). The firmware uses the
  *compiler* float, double, mem ops and bit ops (`pico_set_*_implementation(... compiler)`), so it
  does not use the ROM at all after reset. That was verified statically and with a ROM tracer.
  (Decided by Marc-Antoine.)
- **Start at boot2** (`PC = 0x10000000`), like the rp2040js demos. A cold boot from the ROM reset
  vector does not work in rp2040js 1.4.3: the ROM parks in WFE at 0x32, probably because
  VREG_AND_CHIP_RESET is unimplemented and reads 0xFFFFFFFF.
- The firmware artifact for the web app is the raw `.bin`, loaded at flash offset 0. The main
  thread fetches it and transfers it to the worker, so the static site works under any base path.
- UART0 is driven without stdio, because it becomes the binary TM/TC link at M1.
- Strict warning flags apply to our sources only (SDK sources compile inside our target).
- Vite's direct-`eval` warning about `rp2040js/dist/esm/utils/time.js` (an unreachable old-Node
  fallback) is filtered by exact code and file, not by patching the dependency.

### Concepts introduced (for interview prep)
- **Absolute-time scheduling vs `sleep_ms` in a loop:** `sleep_until(next); next += period`
  keeps the long-term rate exact, because the time spent doing work does not add up as drift.
- **boot2:** the first 256 bytes of flash. On a real chip the ROM copies boot2 to SRAM, checks its
  CRC, and runs it to configure the QSPI flash for fast execute-in-place (XIP). Then boot2 jumps to
  the application's vector table at 0x10000100.
- **WFE/WFI and emulated time:** while the core sleeps, the emulator executes nothing and skips
  straight to the next timer alarm. That is why an idle firmware costs almost no host CPU, and also
  why pacing against the wall clock is needed.
- **Vector table:** word 0 is the initial stack pointer and word 1 the reset handler address.
  The Cortex-M core loads both on reset.

### Open issues
- **BLOCKING before any public deploy (M6): replace `bootromB1` with the project's own MIT-licensed
  minimal bootrom stub.** Specification: "ROM usage" in `docs/emulator-support.md`. Today that means
  the initial SP (`0x20041F00`) and the reset vector, plus the recommended header and empty tables.
  This is also in the M6 definition of done (`CLAUDE.md` §9).
- Choose the project license (`README.md` says "to be decided").
- Firmware distribution must carry the newlib notices (M6). See `docs/third-party.md`.
- The SDK prints a CMake configure warning: "TinyUSB submodule has not been initialized". This is
  expected, since we deliberately build without USB, and the SDK has no switch to silence it. It is a
  configure message, not a compiler warning.
- Flash writes are not emulated by rp2040js, and `hardware_flash` would add ROM dependencies. Both
  need to be revisited if the M9 parameter store lives in flash.
- The speed figures come from headless browsers on one machine. They should be re-measured in a
  normal browser window.
- Not yet tested on a real Pico. The same `build/fw/vleo_fw.uf2` should print the banner on GP0 at
  115200 8N1.

### Next step
M1, ground link: COBS + CRC-16/CCITT-FALSE + TM/TC codec in C and TS, with shared golden vectors;
host Unity tests (`fw-test`); ping TC; 1 Hz housekeeping decoded in the UI. Needs
`docs/icd-tmtc.md` from Marc-Antoine, or a draft for him to approve.
