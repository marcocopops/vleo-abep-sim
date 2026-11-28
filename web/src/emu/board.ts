// The satellite's board: the virtual devices wired to the emulated chip's buses.
// Used by both the browser worker and the Node tests.

import { Dens01, DENS01_ADDRESS } from '../devices/dens01';
import { Ppu01 } from '../devices/ppu01';
import type { Machine } from './machine';

/** Physical inputs of the devices. */
export interface BoardEnv {
  /** Air density at the intake, pg/m³ (1e-15 kg/m³). */
  densityPgM3: number;
}

/** 2e-10 kg/m³. Used until the owner sets a value. The page sends the physics density first. */
export const DEFAULT_ENV: Readonly<BoardEnv> = { densityPgM3: 200_000 };

/** GPIO wired to PPU-01's chip select (docs/devices/ppu01.md §1). */
export const PPU01_CSN_PIN = 17;

export class Board {
  readonly dens01: Dens01;
  readonly ppu01: Ppu01;

  /** The devices read `env` live, so the owner can change it at any time. */
  constructor(machine: Machine, env: BoardEnv) {
    this.dens01 = new Dens01({ nowNs: () => machine.nanos, densityPgM3: () => env.densityPgM3 });
    machine.i2c0.attach(DENS01_ADDRESS, this.dens01);
    this.ppu01 = new Ppu01({ nowNs: () => machine.nanos });
    machine.spi0.attach(machine.mcu.gpio[PPU01_CSN_PIN], this.ppu01);
  }
}
