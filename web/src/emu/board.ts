// The satellite's board: the virtual devices wired to the emulated chip's buses.
// Used by both the browser worker and the Node tests.

import { Dens01, DENS01_ADDRESS } from '../devices/dens01';
import { Ppu01, PPU01_FAULT } from '../devices/ppu01';
import type { Machine } from './machine';

/** Physical inputs of the devices. */
export interface BoardEnv {
  /** Air density at the intake, pg/m³ (1e-15 kg/m³). */
  densityPgM3: number;
  /** The most thrust that the collected air allows, µN. */
  airThrustUn: number;
}

/**
 * 2e-10 kg/m³, and no air limit. Used until the owner sets values. The page sends the physics
 * values first.
 */
export const DEFAULT_ENV: Readonly<BoardEnv> = { densityPgM3: 200_000, airThrustUn: Infinity };

/** Injected faults: at most one per device (docs/devices/dens01.md §6, ppu01.md §6). */
export interface BoardFaults {
  dens01: 'none' | 'nack' | 'stuck' | 'noisy' | 'outOfRange' | 'faultFlag';
  ppu01: 'none' | 'disconnected' | 'corruptReply' | 'overcurrent' | 'overtemperature' | 'undervoltage';
}

export const NO_FAULTS: Readonly<BoardFaults> = { dens01: 'none', ppu01: 'none' };

const PPU01_FAULT_CODES: Partial<Record<BoardFaults['ppu01'], number>> = {
  overcurrent: PPU01_FAULT.OVERCURRENT,
  overtemperature: PPU01_FAULT.OVERTEMPERATURE,
  undervoltage: PPU01_FAULT.UNDERVOLTAGE,
};

/** GPIO wired to PPU-01's chip select (docs/devices/ppu01.md §1). */
export const PPU01_CSN_PIN = 17;

export class Board {
  readonly dens01: Dens01;
  readonly ppu01: Ppu01;

  /** The devices read `env` live, so the owner can change it at any time. */
  constructor(machine: Machine, env: BoardEnv) {
    this.dens01 = new Dens01({ nowNs: () => machine.nanos, densityPgM3: () => env.densityPgM3 });
    machine.i2c0.attach(DENS01_ADDRESS, this.dens01);
    this.ppu01 = new Ppu01({ nowNs: () => machine.nanos, airThrustUn: () => env.airThrustUn });
    machine.spi0.attach(machine.mcu.gpio[PPU01_CSN_PIN], this.ppu01);
  }

  /** Replace the injected faults. "Wrong ID" is not one of the choices, and is left alone. */
  applyFaults({ dens01, ppu01 }: BoardFaults): void {
    const d = this.dens01.faults;
    d.nack = dens01 === 'nack';
    d.stuck = dens01 === 'stuck';
    d.noisy = dens01 === 'noisy';
    d.outOfRange = dens01 === 'outOfRange';
    d.faultFlag = dens01 === 'faultFlag';
    this.ppu01.faults.disconnected = ppu01 === 'disconnected';
    this.ppu01.faults.corruptReply = ppu01 === 'corruptReply';
    this.ppu01.setFault(PPU01_FAULT_CODES[ppu01] ?? PPU01_FAULT.NONE);
  }
}
