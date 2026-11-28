// "First light": boot the real firmware (built by `make fw`) in rp2040js under Node,
// without the browser and without wall-clock pacing; plus the boot ROM usage checks.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { benchmarkInterpreter } from '../src/emu/bench';
import { Board, DEFAULT_ENV } from '../src/emu/board';
import { bootromB1 } from '../src/emu/bootrom';
import { Machine } from '../src/emu/machine';
import { RomTracer, romSymbols } from '../src/emu/rom-trace';
import { EVENT } from '../src/link/tmtc';
import { Ground } from './helpers/ground';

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

/** Boot the firmware with the devices attached; UART output is not needed by the ROM checks below. */
function boot(seconds: number) {
  const machine = new Machine(bootromB1, firmware);
  new Board(machine, { ...DEFAULT_ENV });
  return { machine, run: () => machine.runUntil(seconds * NS_PER_S) };
}

// M0 checked a text banner on UART0. Since M1, UART0 carries only binary TM/TC
// (docs/icd-tmtc.md), so first light is now: the firmware boots and emits its BOOT event
// and housekeeping. The 1 s timing check moved to REQ-LINK-004 (link-system.test.ts).
describe('first light', () => {
  it('M1: boots and emits BOOT event + HK on UART0', () => {
    const g = new Ground(firmware);
    const t0 = performance.now();
    g.runTo(3.5 * NS_PER_S);
    const wallMs = performance.now() - t0;

    expect(g.badFrames).toEqual([]);
    expect(g.tms[0].tm).toMatchObject({ kind: 'event', id: EVENT.BOOT });
    expect(g.hks().length).toBe(4); // at boot, then 1 s, 2 s, 3 s

    console.info(
      `[first-light] ${g.machine.executedCycles} cycles executed for ` +
        `${(g.nanos / NS_PER_S).toFixed(1)} s emulated in ${wallMs.toFixed(0)} ms wall ` +
        `(${(g.machine.executedCycles / wallMs / 1e3).toFixed(1)} MHz while executing)`,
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
