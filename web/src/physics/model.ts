// Toy orbit model (docs/physics.md): a nearly circular orbit, changed by drag and thrust.
// No DOM or worker APIs, so it runs the same way in the page and in the tests.

import {
  AREA_M2,
  DIURNAL_AMPLITUDE,
  DIURNAL_PEAK_RAD,
  DRAG_COEFF,
  EARTH_RADIUS_M,
  EXHAUST_SPEED_M_S,
  INTAKE_AREA_M2,
  INTAKE_EFFICIENCY,
  MASS_KG,
  MU,
  REENTRY_ALTITUDE_M,
  REF_ALTITUDE_M,
  REF_DENSITY,
  SCALE_HEIGHT_M,
  START_ALTITUDE_M,
  STEP_S,
  STORM_DENSITY_FACTOR,
  STORM_TIME_CONSTANT_S,
} from './config';

/** 1 kg/m³ in DENS-01 units (docs/devices/dens01.md §3.1). */
export const PG_PER_KG = 1e15;

/** Air density in kg/m³, without a storm (§3). */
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
  /** A solar storm is in progress: the storm level rises towards 1, otherwise it falls to 0 (§3.1). */
  storm = false;
  /** Blocked part of the intake, from 0 (clean) to 1 (§9). */
  clog = 0;

  private stormS = 0;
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

  /** Storm level, from 0 (calm) to 1 (full storm) (§3.1). */
  get stormLevel(): number {
    return this.stormS;
  }

  get densityKgM3(): number {
    return densityAt(this.altitude, this.angle) * (1 + (STORM_DENSITY_FACTOR - 1) * this.stormS);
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

  /** The most thrust that the collected air allows, N (§9). */
  get airThrustN(): number {
    const massFlow = (1 - this.clog) * INTAKE_EFFICIENCY * INTAKE_AREA_M2 * this.densityKgM3 * this.speedMS;
    return massFlow * EXHAUST_SPEED_M_S;
  }

  /** Advance by one step. Does nothing after re-entry. */
  step(dtS: number = STEP_S): void {
    if (this.ended) return;
    const n = angularRateAt(this.altitude);
    const climbRate = (2 * (this.thrustN - this.dragN)) / (MASS_KG * n);
    this.altitude += climbRate * dtS;
    this.angle += n * dtS;
    this.time += dtS;
    this.stormS += ((this.storm ? 1 : 0) - this.stormS) * (1 - Math.exp(-dtS / STORM_TIME_CONSTANT_S));
    if (this.altitude <= REENTRY_ALTITUDE_M) {
      this.altitude = REENTRY_ALTITUDE_M;
      this.ended = true;
    }
  }

  /** Back to the starting point. Thrust, the storm and the clog are conditions, so they are kept. */
  restart(): void {
    this.altitude = START_ALTITUDE_M;
    this.angle = 0;
    this.time = 0;
    this.ended = false;
  }
}
