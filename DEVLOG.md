# DEVLOG

## 2026-11-28: M1 Ground link

Branch `m1-ground-link`, not pushed.

### Done
- **Docs:**
  - `docs/icd-tmtc.md` drafted. v0.2 has the §11 defaults and the requirements review
    accepted by Marc-Antoine. v0.3 adds §13, the clarifications from implementation,
    awaiting approval.
  - `docs/requirements.md` v0.2: the eight agreed rewordings, plus the new REQ-QUA-004.
  - `docs/verification.md`: maps every M1 REQ to its tests.
  - ADR 0002 (COBS framing).
- **Firmware:**
  - Layered as `services/` (CRC-16, COBS, deframer, packet codec, ring buffer),
    `app/` (obsw, tc_dispatch, mode, tm, hk, events, params) and `hal/` (interrupt-driven
    UART0, 100 ms timer tick, IRQ masking + WFI).
  - Size: 15.9 KB text and 3.4 KB bss, with no allocator linked (checked with `nm`).
- **Host tests (Unity v2.7.0, pinned in the image):** 12 executables, built with the
  strict flags plus AddressSanitizer and UBSan, without the Pico SDK.
- **Golden vectors:**
  - 52 vectors in `shared/vectors/`, produced by an independent Python generator that is
    anchored to the CRC check value and Wikipedia's 11 COBS examples.
  - Both the C and the TS suites check all of them, and `make vectors-check` proves it
    (REQ-QUA-004).
  - A deliberate mutation of the COBS encoder (adding the non-canonical trailing `01`)
    was caught only by the vectors, which is the point of having them.
- **Web:**
  - TS codec in `web/src/link/` that mirrors the C code step by step.
  - `Machine.uartRx()` feeds bytes at 115200 baud, because rp2040js silently drops bytes
    on RX FIFO overflow.
  - Decoded link console, housekeeping panel, and TC buttons (Ping, SAFE, NOMINAL, Get
    params, corrupted frame).
- **System tests (Vitest, real firmware in rp2040js):** REQ-LINK-001…006 and REQ-MOD-001/002/004.
  Worst-case ping delay is 54 µs, against a 100 ms limit.
- **`make browser-check`:** PASS in headless Chrome 156 and Firefox 158. A Ping is answered
  in the browser, and HK shows SAFE at 1.00× real time.
- `make check`: exit 0. 12/12 host test executables, 78/78 Vitest tests, all 52 vectors checked by both
  suites, web build OK, zero compiler warnings. The only warning is the known TinyUSB CMake configure
  message (see M0).

### Decisions
- Unknown APIDs are discarded silently, not rejected. This follows REQ-LINK-002, and
  suits a shared link with several nodes later.
- Separate counters `tc_rejected` (TM(1,2) sent) and `tc_discarded` (frames dropped), as
  agreed in the review.
- `HK_PERIOD_MS` must be a multiple of the 100 ms tick (ICD §13 item 3). Otherwise
  REQ-LINK-004's ±10 % cannot hold.
- Unity is pinned by tag and commit hash, not by tarball checksum, because GitHub
  archives are not byte-stable.
- `first-light.test.ts`: the M0 banner test was replaced, as agreed in the M1 plan (the
  behaviour it checked was retired). The ROM usage, tracer and benchmark tests are unchanged.
- One system test (REQ-MOD-002) was corrected, not weakened. It assumed nothing could
  arrive between a TC and its reply, but periodic HK legitimately can, so the order is now
  checked among the non-HK TMs.

### Concepts introduced (for interview prep)
- **COBS:** each run of non-zero bytes becomes a code byte (1 + run length) followed by
  the run, and the `0x00` that ended the run is implied. With no `0x00` left inside, `0x00`
  can mark frame ends, and a receiver resynchronises at the next one.
- **CRC residue:** running the CRC over a packet *including* its own CRC gives 0 if the
  packet is intact. The receiver needs no separate compare.
- **Big-endian serialisation with shifts** (`p[0] = v >> 8`), never by casting a struct
  onto the buffer. That avoids padding, alignment and host endianness issues, and the C
  and TS code read the same way.
- **ISR ↔ main loop handoff:** an SPSC ring buffer where each side writes only its own
  index. `volatile` makes the compiler re-read the other side's index. The storage is
  `volatile` too, because C only orders volatile accesses among themselves.
- **UART interrupts:**
  - The PL011 raises RX at a FIFO level, and RX-timeout once the line has been idle for 32
    bit times. Both are needed to get the last bytes of a frame.
  - TX is enabled only while bytes are queued.
- **Sleeping without losing a wake-up:** mask interrupts, check for work, `WFI`, unmask.
  A pending interrupt still ends WFI even when masked, and its handler runs at unmask.
  Without the mask, an interrupt between the check and the WFI could leave the core asleep
  with work waiting.
- **Fixed-rate timer:** `add_repeating_timer_ms` with a *negative* delay measures from
  start to start, so the tick does not drift by the callback's duration.
- **Sequence counters:** the TM count is per APID, 14 bits, and wraps. It is incremented
  only when a TM is actually queued, so gaps seen on the ground are real losses.
- **Sanitizers in host tests:** ASan and UBSan turn silent out-of-bounds accesses and
  undefined behaviour into test failures. That is cheap on the host and impossible on the MCU.
- **Changing a few bits of a register (worked example: UARTIFLS).**
  - *The Pico SDK* is Raspberry Pi's C library for the RP2040 (v2.3.1, `/opt/pico-sdk`).
    Its functions, such as `uart_set_irqs_enabled()`, are compiled into our firmware and
    run on the (emulated) CPU.
  - *Register:* a 32-bit value at a fixed address that controls hardware. UARTIFLS is at
    `0x40034000` (UART0 base) + `0x34` (offset) = `0x40034034`. Bits 5:3 are **RXIFLSEL**
    (RX interrupt FIFO level select: `000` = interrupt at 4 bytes) and bits 2:0 are
    TXIFLSEL. The reset value is `0x12` = `010 010` (half full for both). A **mask** says
    which bits to change: `0x38` = `0011 1000` = bits 5, 4, 3.
  - *`*addr`:* `addr` is a pointer holding the register's address, and `*addr` reads the
    value at that address, i.e. reads the register. Its type is `io_rw_32 *`
    (`volatile uint32_t`), so the compiler really performs every access.
  - *`hw_write_masked(addr, values, mask)`* (`hardware/address_mapped.h`) sets only the
    masked bits: `hw_xor_bits(addr, (*addr ^ values) & mask)`. `*addr ^ values` is 1
    wherever the current bit differs from the wanted one; `& mask` keeps only the
    differences inside the mask. The result is exactly the bits to flip.
  - *XOR alias* (RP2040 datasheet §2.1.2, "Atomic Register Access"): each peripheral
    register is reachable at four addresses.

    | Address | Writing V does |
    |---|---|
    | +`0x0000` | register = V |
    | +`0x1000` (XOR) | register ^= V |
    | +`0x2000` (SET) | register \|= V |
    | +`0x3000` (CLR) | register &= ~V |

    The hardware applies the change in one bus write and never touches bits outside V.
    A plain read-modify-write would write back *all* bits, and could undo a change made
    by an interrupt handler between the read and the write.
  - *Real Pico:* read `0x12`; `(0x12 ^ 0) & 0x38` = `0x10` (only bit 4); write `0x10` to
    the XOR alias; `0x12 ^ 0x10` = `0x02`. RXIFLSEL is `000`, TXIFLSEL is unchanged.
  - *rp2040js* has no UARTIFLS register and no XOR hardware, so this produces three
    warnings (`docs/emulator-support.md`):
    1. The SDK's `*addr` read returns `0xFFFFFFFF` (unimplemented).
    2. The SDK writes `(0xFFFFFFFF ^ 0) & 0x38` = `0x38` to the XOR alias. To emulate it,
       `BasePeripheral.writeUint32Atomic` reads the register again (`0xFFFFFFFF`).
    3. It writes `0xFFFFFFFF ^ 0x38` = `0xFFFFFFC7`, which is stored nowhere. JavaScript's
       `^` is signed, so the value is −57, printed as `0x-39`.

    The lost setting is harmless: rp2040js raises the RX interrupt on every byte anyway.

### Open issues
- **Owner approval needed:** ICD v0.3 §13 (six clarifications made during implementation).
- New rp2040js gaps, recorded in `docs/emulator-support.md`:
  - UARTIFLS (0x34) is not implemented. It causes three warnings, which are whitelisted
    exactly in the browser check.
  - The TX interrupt is always asserted while unmasked.
  - WFI with PRIMASK set enters the handler at once. That is harmless for our idiom.
- UART TX serialisation is not modelled by rp2040js, so measured TM latencies exclude
  about 87 µs per byte. Noted in the system tests.
- Reset cause is always 0 (unknown) until M9.
- Carried over from M0: the `bootromB1` replacement (blocks M6), the project license,
  newlib notices, and a test on a real Pico.

### Next step
M2: the DENS-01 virtual I2C device, its C driver and `docs/devices/dens01.md` (Marc-Antoine
owns the device doc; Claude can draft it). Add the density to HK SID 1 (append-only, ICD §7.1).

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
