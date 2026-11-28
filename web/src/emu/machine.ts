// rp2040js wrapper: loads the boot ROM and the firmware, hooks the UARTs, and runs the
// CPU up to a given emulated time. No Worker or DOM APIs here, so the same code runs in
// the browser worker and in Node (Vitest).
//
// rp2040js facts this relies on (rp2040js v1.4.3):
// - RP2040.loadBootrom() calls reset(), and reset() fills flash with 0xFF
//   (src/rp2040.ts: loadBootrom, reset), so firmware must be written to flash AFTER it.
// - The demos start execution at boot2 in flash (core.PC = 0x10000000) instead of letting
//   the boot ROM boot from flash (demo/emulator-run.ts). We do the same.
// - SimulationClock is not exported by the package; Simulator creates one (src/simulator.ts).
// - While the core sleeps in WFI/WFE (core.waiting), nothing executes; time is advanced
//   straight to the next clock alarm (same approach as Simulator.execute()).
// - RPUART.feedByte() pushes into a 32-entry RX FIFO and silently drops the byte when it is
//   full, with no baud-rate timing (src/peripherals/uart.ts, src/utils/fifo.ts). So bytes
//   for the firmware are queued here and fed at the line rate (docs/icd-tmtc.md §2.1).

import { Simulator, type Logger, type RP2040 } from 'rp2040js';
import { I2cBus } from '../devices/i2c-bus';
import { SpiBus } from '../devices/spi-bus';
import type { UartPort } from './protocol';

/** Start of boot2 (first 256 bytes of flash), where the rp2040js demos start the CPU. */
export const FLASH_BOOT2_ADDRESS = 0x10000000;

/** Ground link line rate (docs/icd-tmtc.md §2): 115200 baud, 8N1 = 10 bits per byte. */
export const LINK_BAUD = 115200;
export const UART_BYTE_NS = (10 * 1e9) / LINK_BAUD;

export type LogLevel = 'info' | 'warn' | 'error';

export interface MachineHooks {
  onUartByte?: (port: UartPort, byte: number) => void;
  onLog?: (level: LogLevel, source: string, message: string) => void;
}

export class EmulatorError extends Error {}

class ForwardingLogger implements Logger {
  constructor(private readonly hooks: MachineHooks) {}
  debug(): void {
    // rp2040js debug output is too verbose to forward.
  }
  info(source: string, message: string): void {
    this.hooks.onLog?.('info', source, message);
  }
  warn(source: string, message: string): void {
    this.hooks.onLog?.('warn', source, message);
  }
  error(source: string, message: string): void {
    // rp2040js reports conditions such as unaligned accesses as errors. Its own ConsoleLogger
    // throws by default; we do the same so a broken firmware stops visibly.
    this.hooks.onLog?.('error', source, message);
    throw new EmulatorError(`[${source}] ${message}`);
  }
}

export class Machine {
  readonly sim = new Simulator();
  readonly mcu: RP2040 = this.sim.rp2040;
  /** I2C0 bus. Empty until devices are attached (board.ts): every address gets a NACK. */
  readonly i2c0 = new I2cBus(this.mcu.i2c[0], () => this.nanos);
  /** SPI0 bus. Empty until devices are attached (board.ts): it always reads 0x00. */
  readonly spi0 = new SpiBus(this.mcu.spi[0], () => this.nanos);

  /** Total CPU cycles actually executed (sleep time excluded). */
  executedCycles = 0;

  /**
   * Optional per-instruction hook, called with the PC of the instruction about to run.
   * Only used by diagnostics (rom-trace.ts); it slows the emulator down when set.
   */
  beforeInstruction?: (pc: number) => void;

  /** Bytes waiting to be received by the firmware, per UART. */
  private readonly rxQueue: [number[], number[]] = [[], []];
  /** Emulated time (ns) at which the next queued byte is complete on the RX line, per UART. */
  private readonly rxNextNs: [number, number] = [0, 0];
  /** Earliest pending RX delivery over both UARTs (Infinity when nothing is queued). */
  private rxDueNs = Number.POSITIVE_INFINITY;

  constructor(bootrom: Uint32Array, firmware: Uint8Array, hooks: MachineHooks = {}) {
    if (firmware.length > this.mcu.flash.length) {
      throw new EmulatorError(`firmware (${firmware.length} B) larger than flash`);
    }
    this.mcu.logger = new ForwardingLogger(hooks);
    this.mcu.loadBootrom(bootrom); // resets the chip and erases flash: load firmware after
    this.mcu.flash.set(firmware, 0);
    this.mcu.uart[0].onByte = (byte) => hooks.onUartByte?.(0, byte);
    this.mcu.uart[1].onByte = (byte) => hooks.onUartByte?.(1, byte);
    this.mcu.core.PC = FLASH_BOOT2_ADDRESS;
  }

  /** Emulated time since reset, in nanoseconds. */
  get nanos(): number {
    return this.sim.clock.nanos;
  }

  /**
   * Send bytes to the firmware on a UART RX line, one every UART_BYTE_NS of emulated time,
   * after any bytes already queued. Returns the emulated time (ns) at which the last byte
   * will have been received.
   */
  uartRx(port: UartPort, bytes: Uint8Array): number {
    if (bytes.length === 0) return this.rxNextNs[port];
    const queue = this.rxQueue[port];
    if (queue.length === 0) {
      // Idle line: the first byte is complete one character time from now.
      this.rxNextNs[port] = Math.max(this.rxNextNs[port], this.nanos) + UART_BYTE_NS;
    }
    queue.push(...bytes);
    this.updateRxDue();
    return this.rxNextNs[port] + (queue.length - 1) * UART_BYTE_NS;
  }

  private updateRxDue(): void {
    const due = ([0, 1] as const).map((p) =>
      this.rxQueue[p].length > 0 ? this.rxNextNs[p] : Number.POSITIVE_INFINITY,
    );
    this.rxDueNs = Math.min(due[0], due[1]);
  }

  /** Feed every queued byte whose time has come. */
  private deliverRx(now: number): void {
    for (const port of [0, 1] as const) {
      const queue = this.rxQueue[port];
      while (queue.length > 0 && this.rxNextNs[port] <= now) {
        this.mcu.uart[port].feedByte(queue.shift() as number);
        if (queue.length > 0) this.rxNextNs[port] += UART_BYTE_NS;
      }
    }
    this.updateRxDue();
  }

  /**
   * Run until emulated time reaches `targetNanos`, or until `maxCycles` CPU cycles have been
   * executed (whichever comes first). Returns the number of cycles executed.
   */
  runUntil(targetNanos: number, maxCycles = Number.POSITIVE_INFINITY): number {
    const { clock } = this.sim;
    const { core } = this.mcu;
    const hook = this.beforeInstruction;
    // Cycle time follows clk_sys as configured by the firmware (125 MHz after SDK clock init).
    const cycleNanos = 1e9 / this.mcu.clkSys;
    let cycles = 0;

    while (clock.nanos < targetNanos && cycles < maxCycles) {
      if (this.rxDueNs <= clock.nanos) {
        this.deliverRx(clock.nanos); // raises the UART IRQ, which wakes a sleeping core
      }
      if (core.waiting) {
        // Sleeping: jump to the next alarm or RX byte, but not past the target.
        // nanosToNextAlarm is 0 when no alarm is pending.
        const toAlarm = clock.nanosToNextAlarm;
        const toRx = this.rxDueNs - clock.nanos;
        const remaining = targetNanos - clock.nanos;
        clock.tick(Math.min(toAlarm > 0 ? toAlarm : remaining, toRx, remaining));
      } else {
        hook?.(core.PC);
        const c = core.executeInstruction();
        cycles += c;
        clock.tick(c * cycleNanos);
      }
    }
    this.executedCycles += cycles;
    return cycles;
  }
}
