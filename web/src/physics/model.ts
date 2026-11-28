// Toy orbit model (docs/physics.md): a nearly circular orbit, changed by drag and thrust.
// No DOM or worker APIs, so it runs the same way in the page and in the tests.

import {
  AREA_M2,
  DIURNAL_AMPLITUDE,
  DIURNAL_PEAK_RAD,
  DRAG_COEFF,
  EARTH_RADIUS_M,
  MASS_KG,
  MU,
  REENTRY_ALTITUDE_M,
  REF_ALTITUDE_M,
  REF_DENSITY,
  SCALE_HEIGHT_M,
  START_ALTITUDE_M,
  STEP_S,
} from './config';

/** 1 kg/m³ in DENS-01 units (docs/devices/dens01.md §3.1). */
export const PG_PER_KG = 1e15;

/** Air density in kg/m³ (§3). */
export function densityAt(altitudeM: number, angleRad: number): number {
  const mean = REF_DENSITY * Math.exp(-(altitudeM - REF_ALTITUDE_M) / SCALE_HEIGHT_M);
  return mean * (1 + DIURNAL_AMPLITUDE * Math.cos(angleRad - DIURNAL_PEAK_RAD));
}

/** Angular rate of a circular orbit, rad/s (§4). */
export function angularRateAt(altitudeM: number): number {
  return Math.sqrt(MU / (EARTH_RADIUS_M + altitudeM) ** 3);
}

/** Speed on a circular orbit, m/s (§4). */
export function speedAt(altitudeM: number): number {
  return angularRateAt(altitudeM) * (EARTH_RADIUS_M + altitudeM);
}

export class OrbitModel {
  /** Thrust along the velocity, N. In the page, the output of PPU-01 (§4). */
  thrustN = 0;

  private altitude = START_ALTITUDE_M;
  private angle = 0;
  private time = 0;
  private ended = false;

  get altitudeM(): number {
    return this.altitude;
  }

  /** Orbit angle since the start, not wrapped: 2π per orbit. */
  get angleRad(): number {
    return this.angle;
  }

  /** Simulated time since the start, s. */
  get timeS(): number {
    return this.time;
  }

  /** The satellite reached REENTRY_ALTITUDE_M, and the model has stopped (§5). */
  get reentered(): boolean {
    return this.ended;
  }

  get densityKgM3(): number {
    return densityAt(this.altitude, this.angle);
  }

  get densityPgM3(): number {
    return this.densityKgM3 * PG_PER_KG;
  }

  get speedMS(): number {
    return speedAt(this.altitude);
  }

  get dragN(): number {
    return 0.5 * this.densityKgM3 * this.speedMS ** 2 * DRAG_COEFF * AREA_M2;
  }

  /** Advance by one step. Does nothing after re-entry. */
  step(dtS: number = STEP_S): void {
    if (this.ended) return;
    const n = angularRateAt(this.altitude);
    const climbRate = (2 * (this.thrustN - this.dragN)) / (MASS_KG * n);
    this.altitude += climbRate * dtS;
    this.angle += n * dtS;
    this.time += dtS;
    if (this.altitude <= REENTRY_ALTITUDE_M) {
      this.altitude = REENTRY_ALTITUDE_M;
      this.ended = true;
    }
  }

  /** Back to the starting point. Thrust is an input, so it is kept. */
  restart(): void {
    this.altitude = START_ALTITUDE_M;
    this.angle = 0;
    this.time = 0;
    this.ended = false;
  }
}
