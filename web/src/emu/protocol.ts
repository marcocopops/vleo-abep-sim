// Messages between the main thread and the emulator worker.
// Small, typed, copy-only: no shared mutable state (CLAUDE.md §3).

import type { BoardFaults } from './board';

export type UartPort = 0 | 1;

export type MainToWorker =
  /** Firmware image (raw .bin, written at flash offset 0). Starts the emulator. */
  | { type: 'load'; firmware: Uint8Array }
  | { type: 'run' }
  | { type: 'pause' }
  | { type: 'reset' }
  /** Bytes for the firmware on a UART RX line, fed at the line rate (ground -> satellite). */
  | { type: 'uartFeed'; port: UartPort; bytes: Uint8Array }
  /** Physical inputs of the virtual devices (board.ts). Kept across a reset. */
  | { type: 'env'; densityPgM3: number; airThrustUn: number }
  /** Replace the injected device faults. Kept across a reset, which does not repair hardware. */
  | { type: 'faults'; faults: BoardFaults }
  /** Run the raw interpreter benchmark (bench.ts) for about 2 s; pauses the emulator meanwhile. */
  | { type: 'bench' };

export interface EmuStats {
  /** Emulated time since reset, seconds. */
  emuTimeS: number;
  /** Emulated seconds per wall-clock second over the last stats period (1.0 = real time). */
  realtimeRatio: number;
  /**
   * Firmware CPU usage: emulated cycles actually executed per wall-clock second, in MHz
   * (idle WFI/WFE time is skipped, not executed). Compare with clk_sys = 125 MHz.
   * Raw emulator capacity is measured separately (bench.ts).
   */
  cpuMHz: number;
  /** Fraction of wall time the worker spent executing instructions (0..1). */
  load: number;
}

export type WorkerToMain =
  | { type: 'ready'; firmwareBytes: number }
  | { type: 'state'; running: boolean }
  /**
   * Emulated time since reset. Drives the physics (docs/physics.md §1). Sent about every
   * 20 ms of emulated time, after the UART bytes, on pause and on reset, and when the conditions
   * change during a pause (the thrust may change). `boot` goes up each time a
   * machine is created, which is when `emuNs` restarts from 0. `thrustN` is PPU-01's actual
   * output at that time, with the air limit (not the firmware's command). It is in this message so that thrust
   * and time always belong to the same boot.
   */
  | { type: 'time'; boot: number; emuNs: number; thrustN: number }
  | { type: 'uart'; port: UartPort; bytes: Uint8Array }
  | { type: 'stats'; stats: EmuStats }
  | { type: 'bench'; mhz: number; instructions: number; wallMs: number }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; source: string; message: string }
  | { type: 'fatal'; message: string };
