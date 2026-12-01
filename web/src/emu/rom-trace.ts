// Diagnostic: record how firmware uses the boot ROM (16 KB at 0x00000000-0x00003FFF;
// rp2040js: RP2040.bootrom = Uint32Array(4096), src/rp2040.ts).
// Feeds the "ROM usage" section of docs/emulator-support.md, the specification of our boot
// ROM stub (web/bootrom/bootrom.S). The stub's tables are empty, so only the fixed fields
// and the lookup function have names.
//
// ROM header layout, from pico-bootrom-rp2040 bootrom/bootrom_rt0.S: after the vectors,
// 0x10 'M','u' magic, 0x12 compatibility byte, 0x13 ROM version, then 16-bit pointers to the
// function table (0x14), the data table (0x16) and table_lookup+1 (0x18). Each table is a list
// of (16-bit code, 16-bit pointer) pairs terminated by code 0; codes are two ASCII characters,
// e.g. 'M','C' (bootrom_rt0.S function_table; SDK boot/bootrom_constants.h ROM_TABLE_CODE).

import type { Machine } from './machine';

export const ROM_SIZE = 0x4000;

export interface RomUsage {
  /** ROM addresses the CPU jumped to from code outside the ROM (calls into ROM). */
  entries: { address: number; name: string; count: number }[];
  /** ROM words read as data by code running outside the ROM. */
  dataReads: { address: number; name: string; count: number }[];
}

function code2(c: number): string {
  return String.fromCharCode(c & 0xff, (c >> 8) & 0xff);
}

/** Map ROM addresses to symbolic names using the ROM's own function and data tables. */
export function romSymbols(bootrom: Uint32Array): Map<number, string> {
  const bytes = new Uint8Array(bootrom.buffer, bootrom.byteOffset, bootrom.byteLength);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (a: number) => view.getUint16(a, true);
  const names = new Map<number, string>([
    [0x00, 'initial SP (vector 0)'],
    [0x04, 'reset vector (vector 1)'],
    [0x10, "magic 'Mu' + version byte"],
    [0x14, 'func table ptr / data table ptr'],
    [0x18, 'table lookup fn ptr'],
  ]);
  const walk = (tablePtr: number, kind: string) => {
    for (let p = tablePtr; p + 3 < bytes.length; p += 4) {
      const code = u16(p);
      if (code === 0) break;
      const target = u16(p + 2) & ~1;
      if (!names.has(target)) names.set(target, `${kind} '${code2(code)}'`);
    }
  };
  walk(u16(0x14), 'func');
  walk(u16(0x16), 'data');
  names.set(u16(0x18) & ~1, 'rom_table_lookup');
  return names;
}

export class RomTracer {
  private readonly entries = new Map<number, number>();
  private readonly dataReads = new Map<number, number>();
  private pc = 0;
  private prevInRom = false;

  constructor(
    private readonly machine: Machine,
    private readonly symbols: Map<number, string>,
  ) {
    machine.beforeInstruction = (pc) => {
      const inRom = pc < ROM_SIZE;
      if (inRom && !this.prevInRom) this.bump(this.entries, pc);
      this.prevInRom = inRom;
      this.pc = pc;
    };
    // Wrap the chip's memory read functions (the core reads through them,
    // src/cortex-m0-core.ts readUint32/16/8). Reads while executing inside the ROM are
    // instruction fetches or ROM-internal data and are not recorded.
    // rp2040js implements readUint16/readUint8 of ROM addresses through readUint32
    // (src/rp2040.ts), so only the outermost call of one CPU access is counted.
    const mcu = machine.mcu;
    let depth = 0;
    for (const fn of ['readUint32', 'readUint16', 'readUint8'] as const) {
      const original = mcu[fn].bind(mcu);
      mcu[fn] = (address: number) => {
        const a = address >>> 0;
        if (depth === 0 && a < ROM_SIZE && this.pc >= ROM_SIZE) this.bump(this.dataReads, a & ~3);
        depth++;
        try {
          return original(address);
        } finally {
          depth--;
        }
      };
    }
  }

  private bump(map: Map<number, number>, key: number): void {
    map.set(key, (map.get(key) ?? 0) + 1);
  }

  usage(): RomUsage {
    const list = (m: Map<number, number>) =>
      [...m.entries()]
        .sort(([a], [b]) => a - b)
        .map(([address, count]) => ({ address, name: this.symbols.get(address) ?? '?', count }));
    return { entries: list(this.entries), dataReads: list(this.dataReads) };
  }

  detach(): void {
    this.machine.beforeInstruction = undefined;
  }
}
