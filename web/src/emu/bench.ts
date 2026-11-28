// Raw interpreter speed benchmark for rp2040js.
//
// The project firmware sleeps most of the time (WFE), so its run gives no useful speed figure.
// Instead, run a tight hand-assembled Thumb loop from SRAM, mixing ALU, load/store and branch:
//
//   0x20000000  loop: adds r0, #1        0x3001
//   0x20000002        str  r0, [r2, #0]  0x6010
//   0x20000004        ldr  r1, [r2, #0]  0x6811
//   0x20000006        b    loop          0xE7FB  (offset = (0 - (6 + 4)) / 2 = -5)
//
// Encodings: ARMv6-M Architecture Reference Manual, A6.7 (ADDS T2, STR imm T1, LDR imm T1, B T2).

import { Simulator } from 'rp2040js';

const SRAM_BASE = 0x20000000;
const LOOP = [0x3001, 0x6010, 0x6811, 0xe7fb];

export interface BenchResult {
  cycles: number;
  instructions: number;
  wallMs: number;
  /** Emulated CPU cycles per wall-clock second, in MHz. Real RP2040: 125 MHz. */
  mhz: number;
}

export function benchmarkInterpreter(bootrom: Uint32Array, durationMs: number): BenchResult {
  const sim = new Simulator();
  const mcu = sim.rp2040;
  mcu.loadBootrom(bootrom);
  LOOP.forEach((op, i) => mcu.writeUint16(SRAM_BASE + 2 * i, op));
  mcu.core.registers[2] = SRAM_BASE + 0x1000; // scratch word for the load/store
  mcu.core.PC = SRAM_BASE;

  const core = mcu.core;
  const cycleNanos = 1e9 / mcu.clkSys;
  let cycles = 0;
  let instructions = 0;
  const t0 = performance.now();
  let now = t0;
  while (now - t0 < durationMs) {
    for (let i = 0; i < 100_000; i++) {
      const c = core.executeInstruction();
      sim.clock.tick(c * cycleNanos);
      cycles += c;
    }
    instructions += 100_000;
    now = performance.now();
  }
  const wallMs = now - t0;
  return { cycles, instructions, wallMs, mhz: cycles / wallMs / 1e3 };
}
