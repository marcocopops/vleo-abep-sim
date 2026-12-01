// Our boot ROM stub (web/bootrom/bootrom.S, docs/decisions/0003-bootrom-stub.md).
// Offsets: Pico SDK boot/bootrom_constants.h and pico/platform.h.

import { describe, expect, it } from 'vitest';
import { bootrom } from '../src/emu/bootrom';
import { Machine } from '../src/emu/machine';
import { EVENT, MODE } from '../src/link/tmtc';
import { Ground, loadFirmware, MS, S } from './helpers/ground';

const view = new DataView(bootrom.buffer, bootrom.byteOffset, bootrom.byteLength);
const u8 = (at: number) => view.getUint8(at);
const u16 = (at: number) => view.getUint16(at, true);
const u32 = (at: number) => view.getUint32(at, true);

/** Size of the stub. It ends after the two table terminators. */
const STUB_BYTES = 0x34;

describe('boot ROM stub: contents', () => {
  it('has the initial SP, and Thumb addresses inside the stub for reset, NMI and HardFault', () => {
    expect(bootrom.length).toBe(4096); // 16 KB
    expect(u32(0x00)).toBe(0x20041f00);
    for (const at of [0x04, 0x08, 0x0c]) {
      expect(u32(at) & 1).toBe(1);
      expect(u32(at)).toBeGreaterThan(0x1a);
      expect(u32(at)).toBeLessThan(STUB_BYTES);
    }
    expect(u32(0x08)).toBe(u32(0x0c));
    expect(u32(0x04)).not.toBe(u32(0x08));
  });

  it('has the magic number, and version 0: not a real ROM (1, 2 and 3 are B0, B1 and B2)', () => {
    expect([u8(0x10), u8(0x11), u8(0x12), u8(0x13)]).toEqual([0x4d, 0x75, 1, 0]); // 'M', 'u', 1, 0
  });

  it('has empty function and data tables, and a Thumb lookup pointer', () => {
    const tables = [u16(0x14), u16(0x16)];
    expect(tables[0]).not.toBe(tables[1]);
    for (const table of tables) {
      expect(table).toBeGreaterThan(0x1a);
      expect(table).toBeLessThan(STUB_BYTES);
      expect(u16(table)).toBe(0); // end of the table
    }
    expect(u16(0x18) & 1).toBe(1);
    expect(u16(0x18)).toBeLessThan(STUB_BYTES);
  });

  it('has nothing after the stub: every other word is 0', () => {
    expect(Array.from(bootrom.subarray(STUB_BYTES / 4)).filter((w) => w !== 0)).toEqual([]);
  });
});

describe('boot ROM stub: code, on the emulated CPU', () => {
  it('the lookup returns 0 ("not found") to its caller', () => {
    // 0x20000000  blx r3   0x4798
    // 0x20000002  b   .    0xE7FE
    const { mcu, ...machine } = withProgram([0x4798, 0xe7fe]);
    mcu.core.registers[0] = u16(0x14); // table
    mcu.core.registers[1] = 0x534d; // 'M' | 'S' << 8 (memset)
    mcu.core.registers[3] = u16(0x18);
    machine.run();
    expect(mcu.core.registers[0]).toBe(0);
    expect(mcu.core.PC).toBe(0x20000002);
  });

  it('NMI and HardFault stop the CPU in a WFE loop', () => {
    const { mcu, ...machine } = withProgram([]);
    const handler = u32(0x0c) & ~1;
    mcu.core.PC = handler;
    machine.run();
    expect(mcu.core.waiting).toBe(true);
    mcu.core.waiting = false; // an event wakes it up: it must go back to waiting
    machine.run();
    expect(mcu.core.waiting).toBe(true);
    expect(mcu.core.PC).toBe(handler + 2);
  });

  // rp2040js ignores the Thumb bit of a BX address, so booting cannot check it. A real
  // Cortex-M0+ would fault without it.
  it('reset jumps to boot2 with the Thumb bit set, and LR = 0', () => {
    const { core } = new Machine(bootrom, new Uint8Array(0)).mcu;
    core.LR = 0x20000101;
    core.reset();
    for (let i = 0; i < 3; i++) core.executeInstruction(); // up to the jump
    expect(u16(core.PC)).toBe(0x4700); // bx r0
    expect(core.registers[0]).toBe(0x10000001);
    expect(core.LR).toBe(0);
    core.executeInstruction();
    expect(core.PC).toBe(0x10000000);
  });

  it('the real firmware boots from the reset vector, whatever LR was before', () => {
    const g = new Ground(loadFirmware());
    const { core } = g.machine.mcu;
    core.LR = 0x20000101; // would make boot2 return there instead of starting the firmware
    core.reset(); // loads SP and PC from the stub's vector table (rp2040js cortex-m0-core.js)
    expect(core.PC).toBe(u32(0x04) & ~1);
    expect(core.SP).toBe(0x20041f00);

    g.run(1.5 * S);
    expect(g.badFrames).toEqual([]);
    expect(g.tms[0].tm).toMatchObject({ kind: 'event', id: EVENT.BOOT });
    expect(g.tms[0].atNs).toBeLessThan(50 * MS);
    expect(g.hks().length).toBe(2); // at boot, then after 1 s
    expect(g.hks()[0].tm.mode).toBe(MODE.SAFE);
  });
});

/** A machine without firmware, with a Thumb program at the start of SRAM and PC set to it. */
function withProgram(opcodes: number[]) {
  const machine = new Machine(bootrom, new Uint8Array(0));
  opcodes.forEach((op, i) => machine.mcu.writeUint16(0x20000000 + 2 * i, op));
  machine.mcu.core.PC = 0x20000000;
  return { mcu: machine.mcu, run: () => machine.runUntil(machine.nanos + 10_000) };
}
