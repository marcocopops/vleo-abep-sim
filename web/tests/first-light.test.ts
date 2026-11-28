// M0 "first light": boot the real firmware (built by `make fw`) in rp2040js under Node,
// without the browser and without wall-clock pacing.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { benchmarkInterpreter } from '../src/emu/bench';
import { bootromB1 } from '../src/emu/bootrom';
import { Machine } from '../src/emu/machine';
import { RomTracer, romSymbols } from '../src/emu/rom-trace';

const FIRMWARE_PATH = fileURLToPath(new URL('../public/fw/firmware.bin', import.meta.url));
const NS_PER_S = 1e9;

let firmware: Uint8Array;

beforeAll(() => {
  try {
    firmware = new Uint8Array(readFileSync(FIRMWARE_PATH));
  } catch {
    throw new Error(`${FIRMWARE_PATH} not found: run "make fw" first`);
  }
});

/** Boot the firmware and collect UART0 lines with the emulated time they completed at. */
function boot(seconds: number) {
  const lines: { text: string; atNs: number }[] = [];
  let current = '';
  const machine = new Machine(bootromB1, firmware, {
    onUartByte: (port, byte) => {
      if (port !== 0) return;
      const ch = String.fromCharCode(byte);
      if (ch === '\n') {
        lines.push({ text: current, atNs: machine.nanos });
        current = '';
      } else if (ch !== '\r') {
        current += ch;
      }
    },
  });
  return { machine, lines, run: () => machine.runUntil(seconds * NS_PER_S) };
}

describe('M0 first light', () => {
  it('prints the boot line and a banner every second on UART0', () => {
    const { machine, lines, run } = boot(3.5);
    const t0 = performance.now();
    run();
    const wallMs = performance.now() - t0;

    const banners = lines.filter((l) => /^vleo-abep-sim fw \S+ \| uptime \d+ s$/.test(l.text));
    expect(lines.some((l) => /^vleo-abep-sim fw \S+ boot$/.test(l.text))).toBe(true);
    expect(banners.map((l) => l.text.replace(/.*uptime /, ''))).toEqual(['1 s', '2 s', '3 s']);

    // Absolute-time scheduling: banner n is printed n seconds after the schedule started
    // (shortly after boot). Allow 1 ms for boot time and printing.
    const start = banners[0].atNs - NS_PER_S;
    banners.forEach((b, i) => {
      expect(Math.abs(b.atNs - start - (i + 1) * NS_PER_S)).toBeLessThan(1e6);
    });

    console.info(
      `[first-light] ${machine.executedCycles} cycles executed for ` +
        `${(machine.nanos / NS_PER_S).toFixed(1)} s emulated in ${wallMs.toFixed(0)} ms wall ` +
        `(${(machine.executedCycles / wallMs / 1e3).toFixed(1)} MHz while executing)`,
    );
  });

  it('uses the boot ROM as documented in docs/emulator-support.md', () => {
    const { machine, run } = boot(5);
    const tracer = new RomTracer(machine, romSymbols(bootromB1));
    run();
    const usage = tracer.usage();
    console.info(`[rom-usage] ${JSON.stringify(usage)}`);

    // Reset vector reads (ROM words 0 and 1) happen inside RP2040.reset(), before the tracer
    // is attached; they are documented separately. After that, the firmware must not
    // call into or read the ROM at all. If this fails, update the doc and the stub plan.
    expect(usage).toEqual({ entries: [], dataReads: [] });
  });
});

describe('ROM tracer (positive control)', () => {
  it('detects a ROM data read and a call into the ROM', () => {
    // Without firmware; a hand-assembled Thumb program in SRAM does what rom_func_lookup does:
    //   0x20000000  movs r0, #0x14     0x2014  ; address of the func table pointer
    //   0x20000002  ldrh r0, [r0, #0]  0x8800  ; r0 = func table (ROM data read at 0x14)
    //   0x20000004  movs r1, r4        0x0021  ; r1 = code 'MS' (memset), preset in r4
    //   0x20000006  blx  r3            0x4798  ; call rom_table_lookup, preset in r3
    //   0x20000008  b    .             0xE7FE
    const machine = new Machine(bootromB1, new Uint8Array(0));
    const symbols = romSymbols(bootromB1);
    const tracer = new RomTracer(machine, symbols);
    const mcu = machine.mcu;
    [0x2014, 0x8800, 0x0021, 0x4798, 0xe7fe].forEach((op, i) => mcu.writeUint16(0x20000000 + 2 * i, op));
    // Read the lookup pointer from the image, not through the (traced) bus.
    const lookup = new DataView(bootromB1.buffer).getUint16(0x18, true) & ~1;
    mcu.core.registers[3] = lookup | 1;
    mcu.core.registers[4] = 0x534d; // 'M' | 'S' << 8
    mcu.core.PC = 0x20000000;
    machine.runUntil(1e5); // 100 µs emulated: plenty for the lookup to return

    const usage = tracer.usage();
    expect(usage.dataReads).toEqual([
      { address: 0x14, name: 'func table ptr / data table ptr', count: 1 },
    ]);
    expect(usage.entries).toEqual([{ address: lookup, name: 'rom_table_lookup', count: 1 }]);
  });
});

describe('rp2040js interpreter speed (report only)', () => {
  it('runs the SRAM benchmark loop', () => {
    const r = benchmarkInterpreter(bootromB1, 2000);
    console.info(
      `[bench] Node ${process.version}: ${r.instructions} instructions, ${r.cycles} cycles in ` +
        `${r.wallMs.toFixed(0)} ms = ${r.mhz.toFixed(1)} MHz emulated`,
    );
    // Sanity only: the loop must have executed. The figure itself is recorded in
    // docs/emulator-support.md, not asserted (it depends on the machine).
    expect(r.cycles).toBeGreaterThan(0);
  });
});
