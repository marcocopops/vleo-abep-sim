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

import { Simulator, type Logger, type RP2040 } from 'rp2040js';
import type { UartPort } from './protocol';

/** Start of boot2 (first 256 bytes of flash), where the rp2040js demos start the CPU. */
export const FLASH_BOOT2_ADDRESS = 0x10000000;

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

  /** Total CPU cycles actually executed (sleep time excluded). */
  executedCycles = 0;

  /**
   * Optional per-instruction hook, called with the PC of the instruction about to run.
   * Only used by diagnostics (rom-trace.ts); it slows the emulator down when set.
   */
  beforeInstruction?: (pc: number) => void;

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
      if (core.waiting) {
        // Sleeping: jump to the next alarm, but not past the target. nanosToNextAlarm is 0
        // when no alarm is pending; then only an external event can wake the core.
        const toAlarm = clock.nanosToNextAlarm;
        const remaining = targetNanos - clock.nanos;
        clock.tick(toAlarm > 0 ? Math.min(toAlarm, remaining) : remaining);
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
