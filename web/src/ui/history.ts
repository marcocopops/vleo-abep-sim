// Chart data (no DOM): samples of the physics at a fixed simulated interval, plus the
// densities reported by the firmware.

import { STEP_S } from '../physics/config';
import type { OrbitModel } from '../physics/model';

/** Simulated time between samples (0.5 s of emulated time at a time warp of 90). */
export const SAMPLE_S = 45;
/** About three orbits (5301 s each at the start). */
export const HISTORY_S = 3 * 5301;
export const MAX_SAMPLES = Math.ceil(HISTORY_S / SAMPLE_S);

const SAMPLE_STEPS = SAMPLE_S / STEP_S;

export interface Sample {
  /** Simulated time, s. */
  timeS: number;
  altitudeM: number;
  /** True density, kg/m³. */
  densityKgM3: number;
  /** Density in a housekeeping report received since the previous sample, or null. */
  measuredKgM3: number | null;
  dragN: number;
  thrustN: number;
}

export class History {
  readonly samples: Sample[] = [];
  /** Goes up whenever `samples` changes, so the charts know when to redraw. */
  version = 0;

  private steps = 0;
  private measured: number | null = null;

  /** Start again from the model's current state. */
  restart(m: OrbitModel): void {
    this.samples.length = 0;
    this.steps = 0;
    this.measured = null;
    this.add(m);
  }

  /** A new valid density from the firmware. It is used for the next sample only. */
  addMeasurement(densityKgM3: number): void {
    this.measured = densityKgM3;
  }

  /** Call after each step of the model. */
  onStep(m: OrbitModel): void {
    this.steps++;
    if (this.steps % SAMPLE_STEPS === 0) this.add(m);
  }

  private add(m: OrbitModel): void {
    this.samples.push({
      timeS: m.timeS,
      altitudeM: m.altitudeM,
      densityKgM3: m.densityKgM3,
      measuredKgM3: this.measured,
      dragN: m.dragN,
      thrustN: m.thrustN,
    });
    this.measured = null;
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    this.version++;
  }
}
