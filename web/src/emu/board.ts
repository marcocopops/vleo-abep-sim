// The satellite's board: the virtual devices wired to the emulated chip's buses.
// Used by both the browser worker and the Node tests.

import { Dens01, DENS01_ADDRESS } from '../devices/dens01';
import type { Machine } from './machine';

/** Physical inputs of the devices. */
export interface BoardEnv {
  /** Air density at the intake, pg/m³ (1e-15 kg/m³). */
  densityPgM3: number;
}

/** 2e-10 kg/m³. Used until the owner sets a value. The page sends the physics density first. */
export const DEFAULT_ENV: Readonly<BoardEnv> = { densityPgM3: 200_000 };

export class Board {
  readonly dens01: Dens01;

  /** The devices read `env` live, so the owner can change it at any time. */
  constructor(machine: Machine, env: BoardEnv) {
    this.dens01 = new Dens01({ nowNs: () => machine.nanos, densityPgM3: () => env.densityPgM3 });
    machine.i2c0.attach(DENS01_ADDRESS, this.dens01);
  }
}
