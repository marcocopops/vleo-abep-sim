// Fault choices of the board (docs/devices/dens01.md §6, docs/devices/ppu01.md §6).

import { describe, expect, it } from 'vitest';
import { PPU01_FAULT, PPU01_OP, PPU01_STATUS, ppu01Crc8 } from '../src/devices/ppu01';
import { Board, DEFAULT_ENV, NO_FAULTS, type BoardFaults } from '../src/emu/board';
import { bootromB1 } from '../src/emu/bootrom';
import { Machine } from '../src/emu/machine';

const board = () => new Board(new Machine(bootromB1, new Uint8Array(0)), { ...DEFAULT_ENV });

/** STATUS and FAULT_CODE in the reply to SET_THRUST 0. */
function ppuState(b: Board): number[] {
  const command = [PPU01_OP.SET_THRUST, 0, 0];
  b.ppu01.select();
  const miso = [...command, ppu01Crc8(command), 0, 0, 0, 0, 0, 0].map((v) => b.ppu01.transfer(v));
  b.ppu01.deselect();
  return miso.slice(5, 7);
}

describe('Board.applyFaults', () => {
  it.each(['nack', 'stuck', 'noisy', 'outOfRange', 'faultFlag'] as const)('DENS-01: only %s', (fault) => {
    const b = board();
    b.applyFaults({ ...NO_FAULTS, dens01: fault });
    const active = Object.entries(b.dens01.faults).filter(([, on]) => on);
    expect(active).toEqual([[fault, true]]);
    expect(Object.values(b.ppu01.faults)).not.toContain(true);
    b.applyFaults(NO_FAULTS);
    expect(Object.values(b.dens01.faults)).not.toContain(true);
  });

  it.each(['disconnected', 'corruptReply'] as const)('PPU-01: only %s', (fault) => {
    const b = board();
    b.applyFaults({ ...NO_FAULTS, ppu01: fault });
    expect(Object.entries(b.ppu01.faults).filter(([, on]) => on)).toEqual([[fault, true]]);
    expect(Object.values(b.dens01.faults)).not.toContain(true);
    b.applyFaults(NO_FAULTS);
    expect(ppuState(b)).toEqual([0, 0]);
  });

  it.each([
    ['overcurrent', PPU01_FAULT.OVERCURRENT],
    ['overtemperature', PPU01_FAULT.OVERTEMPERATURE],
    ['undervoltage', PPU01_FAULT.UNDERVOLTAGE],
  ] as [BoardFaults['ppu01'], number][])('PPU-01: %s sets its fault code, and a new choice replaces it', (fault, code) => {
    const b = board();
    b.applyFaults({ ...NO_FAULTS, ppu01: fault });
    expect(ppuState(b)).toEqual([PPU01_STATUS.FAULT, code]);
    b.applyFaults({ ...NO_FAULTS, dens01: 'nack' });
    expect(ppuState(b)).toEqual([0, 0]);
  });
});
