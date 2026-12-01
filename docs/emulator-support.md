# Emulator support (rp2040js)

What [rp2040js](https://github.com/wokwi/rp2040js) actually emulates for this project, read from its
source at **v1.4.3** (commit `a4068f7`, the version pinned in `web/package.json`) and checked by
measurement where stated. File references are paths in the rp2040js repository.

Status legend: **verified** = exercised by this project (test or browser run); **source** =
read in the source, not yet exercised; **missing** = not emulated.

## Peripherals

| Feature | Status | Notes | Source |
|---|---|---|---|
| UART0 TX | **verified** | `onByte(value)` is called right away on each write to UARTDR: no baud-rate timing, and the TX FIFO always reads empty (TXFE set) | `src/peripherals/uart.ts` |
| UART0/1 RX | source | `feedByte(value)` pushes into a 32-entry FIFO and raises the RX interrupt. **No error flags** (overrun, framing, parity, break) and no RX-timeout interrupt. A full FIFO **drops bytes silently** (`src/utils/fifo.ts`), so our `Machine.uartRx()` (`web/src/emu/machine.ts`) feeds one byte per 86.8 µs of emulated time (115200 baud, docs/icd-tmtc.md §2.1) | `src/peripherals/uart.ts` |
| UART FIFO level select | missing | UARTIFLS (offset 0x34) is not implemented: reads return 0xFFFFFFFF with a warning. The SDK's `uart_set_irqs_enabled()` sets the RX trigger level with `hw_write_masked()`: it reads the register, then writes `(old ^ new) & mask` = 0x38 to the XOR alias (`hardware/address_mapped.h`). That logs three warnings. (1) The SDK's read: `RPUART.readUint32` has no case for 0x34 and falls back to `BasePeripheral.readUint32`, which warns and returns 0xFFFFFFFF. (2) rp2040js emulates the alias: `RP2040.writeUint32` takes the alias type from address bits 13:12 (`(address & 0x3000) >> 12`; 1 = XOR) and the offset from bits 11:0, then calls `writeUint32Atomic`. For a non-normal type, that method reads the current value again (second read warning) and combines it with `atomicUpdate()` (`currentValue ^ newValue` for XOR). (3) It writes the result through `writeUint32`, which falls back to the base class and warns `write to 0x34: 0x-39`. JavaScript's `^` gives a signed 32-bit result: 0xFFFFFFFF ^ 0x38 = −57, and `(-57).toString(16)` prints `-39`. Nothing is stored, so later reads still return 0xFFFFFFFF. Harmless: rp2040js raises the RX interrupt on every received byte whatever the level (`feedByte()`, "TODO check if the FIFO has reached the threshold level"), and has no RX-timeout interrupt. On a real Pico the write sets the trigger level to 1/8 (4 bytes) and the RX-timeout interrupt delivers the last bytes of a frame | Read in the npm package 1.4.3 (compiled output; the sources are `src/…` in the repo): `dist/esm/peripherals/uart.js` (no 0x34 case; fallbacks at l. 147 and 184), `dist/esm/peripherals/peripheral.js` (`atomicUpdate` l. 5–17, `readUint32` → 0xFFFFFFFF l. 24–30, `writeUint32` warning l. 32, `writeUint32Atomic` l. 34–40), `dist/esm/rp2040.js` (alias decode l. 297–299) |
| UART TX interrupt | source | `checkInterrupts()` sets UARTTXINTR every time (the TX FIFO is never full), so the TX interrupt fires whenever it is unmasked. The firmware therefore enables it only while bytes are queued (`fw/src/hal/hal_uart.c`), which is also correct on real hardware | `src/peripherals/uart.ts` |
| WFI with PRIMASK set | source | When an interrupt becomes pending while the core waits in WFI with PRIMASK = 1, rp2040js enters the handler at once (`checkForInterrupts()` with `waiting`). A real Cortex-M0+ only leaves WFI and runs the handler when PRIMASK is cleared. For the main loop's masked-sleep idiom (`fw/src/main.c`) both orders give the same result: the handler's work is done before the loop checks for work again | `src/cortex-m0-core.ts` |
| UART DMA control | missing | UARTDMACR (offset 0x48) is not implemented. The SDK's `uart_init()` writes it (value 0x3), which logs `Unimplemented peripheral write to 0x48`. Harmless while we do not use UART DMA | `src/peripherals/uart.ts` |
| I2C0/1 master | **verified** (I2C0: 7-bit address, register write, repeated START, burst read, address NACK) | Device side is a callback/completion API: `onStart(repeated)`→`completeStart()`, `onConnect(addr, mode)`→`completeConnect(ack)`, `onWriteByte(v)`→`completeWrite(ack)`, `onReadByte(ack)`→`completeRead(value)`, `onStop()`→`completeStop()`. By default every address gets a NACK. An address NACK raises `ABRT_7B_ADDR_NOACK`, a data NACK raises `ABRT_TXDATA_NOACK`. Completions can be deferred. 16-entry FIFOs. No bus timing | `src/peripherals/i2c.ts` |
| I2C address NACK on a write | **gap, worked around in `web/`** | Writing IC_DATA_CMD clears TX_EMPTY. `nextCommand()` then returns right after `onStart()`, before the line that sets TX_EMPTY again; on an address NACK, `completeConnect(false)` aborts and nothing sets it. The SDK's `i2c_write_blocking_internal()` waits for TX_EMPTY after each byte and only then reads the abort source. **Reproduced** (2026-11-28, throwaway SDK 2.3.1 firmware, 200 ms of emulated time): a write with a timeout to a missing device returned −2 (timeout) instead of −1 (generic error, address NACK); the next write to a *present* device returned −1, because of the stale abort; a write without a timeout never returned. Reads are not affected: their loop checks TX_ABRT directly. **Workaround:** after an address NACK, our bus adapter sets TX_EMPTY using rp2040js's public `intRaw` and `checkInterrupts()` (`web/src/devices/i2c-bus.ts`). With it, the same firmware got −1, then success, and the call without a timeout returned. The dependency is not patched, and `fw/` has no special case. **Real chip:** the SDK register docs say that an abort flushes the TX FIFO, and that with TX_EMPTY_CTRL = 1 (set by `i2c_init()`) TX_EMPTY is set once the FIFO is at or below its threshold and the last address/data has been shifted out. The SDK also documents `PICO_ERROR_GENERIC` for this case. That TX_EMPTY is set after this NACK is **inferred** from these; to be confirmed on hardware (M13) | `dist/esm/peripherals/i2c.js` (`nextCommand`, `completeConnect`, `writeUint32`); SDK `hardware_i2c/i2c.c`, `hardware/i2c.h`, `hardware/regs/i2c.h` (TX_EMPTY, TX_ABRT) |
| I2C initialisation | partly missing | `i2c_init()` logs two warnings: `Unimplemented peripheral write to 0x88: 0x3` (IC_DMA_CR, not used: no DMA) and `Unimplemented write to IC_SDA_HOLD` (SDA hold time, which needs bus timing). Both are harmless here. Also, `RPReset` only stores the reset bits: the reset in `i2c_init()` does **not** reset the I2C block, so calling it again cannot recover a stuck controller (bus recovery: M13) | `dist/esm/peripherals/i2c.js`, `dist/esm/peripherals/reset.js` |
| I2C bus that hangs | **verified** (address phase never completed) | If `onConnect` is never followed by `completeConnect()`, the controller stays busy and TX_EMPTY stays clear, so the SDK's `i2c_write_timeout_us()` really times out (`PICO_ERROR_TIMEOUT`). Our adapter does this in tests only (`I2cBus.setHung()`). With the 2 ms timeout of `hal_i2c.c`, the firmware waits about 2 ms per cycle, keeps its 10 Hz rate and answered a ping in 1.2 ms (2026-11-29). When the late `completeConnect()` comes, the waiting write finishes, and the next read works with **no bus recovery**. Each SDK transfer disables then re-enables the block, and rp2040js empties both FIFOs on disable, so nothing builds up between timeouts. That should also keep `i2c_read_blocking_internal()` from getting stuck in its one wait without a timeout (`i2c_get_write_available()`): it starts with an empty FIFO and waits for each byte before requesting the next. rp2040js has no SDA/SCL levels, so it cannot show whether a real bus would recover: **M13** | `dist/esm/peripherals/i2c.js` (`nextCommand`, `completeConnect`, `writeUint32`: IC_ENABLE); SDK `hardware_i2c/i2c.c` |
| I2C slave mode | missing | Master only | `src/peripherals/i2c.ts` |
| SPI0/1 master | **verified** (SPI0: mode 0, 8-bit frames, up to 10 bytes, polled) | `onTransmit(value)` → `completeTransmit(rx)`: full duplex, one frame at a time, 4–16 bit frames, 8-entry FIFOs. No bus timing. `onTransmit` is called whatever the SSE (enable) and MS (controller/peripheral) bits say, so our adapter checks them (`web/src/devices/spi-bus.ts`) | `dist/esm/peripherals/spi.js` (`doTX`, `completeTransmit`, `writeUint32`) |
| SPI chip select | **verified** (GP17, driven by software) | None in the SPI block. A software CSn is a plain GPIO: each SIO write that changes a pin calls its listeners (`gpio[n].addListener()`). An undriven pin reads as an input state (`InputPullDown` after reset), not `Low`. External pull-ups are not modelled, so our adapter only counts a pin **driven** low as selected | `dist/esm/sio.js` (end of `writeUint32`), `dist/esm/gpio-pin.js` (`value`, `checkForUpdates`) |
| SPI controller mode getter | **gap, worked around in `web/`** | `masterMode` tests the MS bit (mask 0x4) in SSPCR0, but MS is in SSPCR1 (SDK `hardware/regs/spi.h`). In SSPCR0, that bit is part of the frame size (DSS), so `masterMode` is always false with 8-bit frames. Found by a failing adapter test (2026-11-29). Nothing else in `spi.js` uses it, so transfers are not affected. Our adapter reads MS from SSPCR1 with the public `readUint32()`. The dependency is not patched | `dist/esm/peripherals/spi.js` (`masterMode`) |
| SPI mode getter | **gap, no effect here** | `spiMode` swaps modes 2 and 3: with CPOL = 1 it returns 2 for CPHA = 1 and 3 for CPHA = 0 (the usual numbering is mode 2 = CPOL 1, CPHA 0). Modes 0 and 1 are right. PPU-01 uses mode 0, so this has no effect. The dependency is not patched | `dist/esm/peripherals/spi.js` (`spiMode`) |
| Timer / alarms | **verified** | 64-bit µs timer and 4 alarms with IRQs, on the simulation clock. Our `sleep_until()` banner lands exactly 1.000 s apart in emulated time | `src/peripherals/timer.ts` |
| Watchdog | source | Load/ctrl/reason/scratch, RP2040-E1 double tick. On expiry it **only calls `onWatchdogTrigger`**, and the default just logs. The host must implement the reset. `RP2040.reset()` also erases flash, so a watchdog reboot means reloading the image and keeping scratch/reason | `src/peripherals/watchdog.ts`, `src/rp2040.ts` |
| ADC | source | `channelValues[]`, or override `onADCRead` → `completeADCRead(value, error)` | `src/peripherals/adc.ts` |
| GPIO | source | Per-pin listeners (`addListener`) and `setInputValue()` | `src/gpio-pin.ts` |
| Second core | missing | Single core only. No core 1 and no SIO inter-core FIFO, so `multicore_*` cannot work. FreeRTOS (M12) must be the single-core port | `src/rp2040.ts`, `src/sio.ts` |
| ROSC, VREG_AND_CHIP_RESET, IO_QSPI | missing | Reads return `0xFFFFFFFF` with a warning | `src/rp2040.ts` (peripheral map) |
| Flash writes (SSI) | missing | The rp2040js README says the filesystem is read-only because the SSI flash-write path is not implemented. This matters for the M9 parameter store | `README.md`, `src/peripherals/ssi.ts` |
| GDB server | source | `GDBServer`/`GDBConnection` over any transport. The TCP server (`rp2040js/gdb-tcp-server`) is Node-only | `src/gdb/` |

## Boot

- **Loading:** `RP2040.loadBootrom()` calls `reset()`, and `reset()` fills flash with `0xFF`. The
  firmware must therefore be written to `mcu.flash` **after** the boot ROM (`src/rp2040.ts`). We
  load the raw `.bin` at flash offset 0 (`web/src/emu/machine.ts`).
- **Entry point:** like the rp2040js demos (`demo/emulator-run.ts`), we set `core.PC = 0x10000000`
  and start in boot2 in flash, skipping the ROM's flash-boot path.
- **Booting from the reset vector works with our stub** (verified, 2026-12-02): its reset code sets
  `LR` to 0 and jumps to boot2, and the real firmware boots (`web/tests/bootrom.test.ts`). A
  watchdog reboot (M9) can use this path. The app still starts at boot2 directly.
- **With the RP2040-B1 image used until M6, cold boot did not work** (verified, 2026-11-28): from its
  reset vector (PC `0xEE`), the ROM stopped in WFE at `0x32` after 26 instructions. Just before, it
  read VREG_AND_CHIP_RESET offset 0x8 (CHIP_RESET), which rp2040js does not implement, so the read
  returned `0xFFFFFFFF`. That is the likely cause; it was not investigated further.
- **The Thumb bit of a `BX` address is ignored** (verified, 2026-12-02): `BXWritePC()` does `address & ~1`
  (`dist/esm/cortex-m0-core.js`), but a real Cortex-M0+ faults if bit 0 is 0. Booting in the emulator
  cannot find this error, so a test checks the stub's exact jump address.

## ROM usage (specification of our boot ROM stub)

*Measured at M0 with the RP2040-B1 image. With our stub, used since M6, the firmware still does not use
the ROM: the same test passes (2026-12-02). What the stub contains: ADR 0003.*

Firmware is built with `pico_set_{float,double,mem_ops,bit_ops}_implementation(vleo_fw compiler)`
(`fw/CMakeLists.txt`). Two independent methods agree:

**Static** (`arm-none-eabi-nm` / `objdump -d` of `build/fw/vleo_fw.elf`, SDK 2.3.1):
- No `rom_func_lookup`, `rom_data_lookup` or `rom_table_lookup` symbol is linked. `memcpy`
  is newlib's (in flash). Float/double are libgcc's. Integer division is
  `__wrap___aeabi_uidiv` (SIO hardware divider, not ROM).
- The only ROM reference is in crt0, `_reset_handler`: if the core is not core 0, it re-enters the
  **ROM vector table at address 0** (`hold_non_core0_in_bootrom`), where core 1 waits for launch.
  This path is unreachable in rp2040js (single core).

**Dynamic** (`web/src/emu/rom-trace.ts`, test `uses the boot ROM as documented…` in
`web/tests/first-light.test.ts`): from boot2 through 5 s of runtime, **zero calls into the ROM and
zero data reads from the ROM** by code outside it. A positive-control test (a hand-assembled
program that reads `0x14` and calls `rom_table_lookup`) shows that the tracer does detect both.

**The stub therefore had to provide, for the current firmware:**

| ROM address | Content | Why |
|---|---|---|
| `0x0000` | Initial SP = `0x20041F00` (same as the real ROM) | Read by rp2040js `core.reset()`. boot2 runs on this stack before crt0 sets its own |
| `0x0004` | Reset vector | Read by `core.reset()`, unused on our `PC = 0x10000000` path. The stub points it at code that starts boot2 |
| everything else | not used | — |

It also has these extras, in case the firmware changes (with version 0, see ADR 0003): the header the real ROM has
after the vectors (`pico-bootrom-rp2040` `bootrom/bootrom_rt0.S`): `'M','u'` magic, compatibility
byte and version byte at `0x10`–`0x13`, and an empty function table and data table (pointers at `0x14`/`0x16`,
each pointing at a 0 terminator) plus a `rom_table_lookup` at `0x18` that returns 0. With those, an
unexpected `rom_func_lookup` returns NULL instead of jumping into garbage.

**Known future ROM users:** `hardware_flash` (flash erase/program calls ROM functions `IF`, `EX`,
`RE`, `RP`, `FC`, `CX`; SDK `src/rp2_common/hardware_flash/flash.c`, codes in
`src/rp2_common/boot_bootrom_headers/include/boot/bootrom_constants.h:168-173`) and `pico_unique_id` (reads the flash ID
through `hardware_flash`). Neither is linked today. If the M9 parameter store uses flash, the stub
(and rp2040js's missing flash-write support) must be revisited. The ROM-usage test will fail first.

## Running in a Web Worker and in Node

- The library has no DOM or Node imports except `src/gdb/gdb-tcp-server.ts` (`net`), which is a
  separate entry point. **Verified:** it runs in a module Web Worker (Chrome, Firefox) and in Node
  24 (Vitest).
- `dist/esm/utils/time.js` contains `eval('require')('perf_hooks')` as a fallback for runtimes
  without `performance`. It is unreachable in browsers and Node ≥ 16. Vite warns about the direct
  `eval`; `web/vite.config.ts` filters exactly that one warning (code `EVAL`, that file).
  The dependency is not patched.
- `SimulationClock` is not exported; we take it from `new Simulator().clock`.

## Time and pacing

- rp2040js uses a fixed cycle time in `Simulator.execute()` (125 MHz). Our `Machine.runUntil()` uses
  `mcu.clkSys`, which is 125 MHz after SDK clock init.
- While the core sleeps (WFI/WFE), nothing executes and the clock **jumps to the next alarm**.
  rp2040js has **no wall-clock pacing**, so a sleeping firmware runs far faster than real time. Our
  worker paces emulated time to wall-clock time (`web/src/emu/worker.ts`).
  **Verified:** 1.00× real time in Chrome and Firefox.

## Measured speed (2026-11-28, this dev machine, Linux x86-64)

Raw interpreter throughput, measured with a tight hand-assembled Thumb loop (ALU + load/store +
branch) running from SRAM (`web/src/emu/bench.ts`). It is reported as emulated MHz, where a real
RP2040 runs at 125 MHz. Each figure is a single 2 s run, so treat it as an order of magnitude.

| Runtime | Emulated MHz | % of real time at 125 MHz |
|---|---|---|
| Chrome 156 (headless), module worker | 99.6 | 80 % |
| Node 24.22.3 (Vitest) | 65.1 – 67.5 | 52 – 54 % |
| Firefox 158 (headless), module worker | 52.7 | 42 % |

The M0 firmware itself is idle almost all the time: about 13 k cycles for 3.5 s of emulated time,
so its worker load shows as ≈ 0 %. Real-time operation therefore only requires the firmware's
**average CPU usage** to stay below these figures. That is ample for a 10 Hz control loop. If it
ever becomes a limit, lowering `clk_sys` in firmware is a legitimate option.
