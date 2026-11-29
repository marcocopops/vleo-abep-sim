// Toy orbit model against docs/physics.md (section numbers in the titles).

import { describe, expect, it } from 'vitest';
import {
  DIURNAL_AMPLITUDE,
  DIURNAL_PEAK_RAD,
  EARTH_RADIUS_M,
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
} from '../../src/physics/config';
import { densityAt, OrbitModel, speedAt } from '../../src/physics/model';

// Limits of the DENS-01 valid range, pg/m³ (docs/devices/dens01.md §4).
const DENS01_MIN = 1_000;
const DENS01_MAX = 10_000_000;

const relErr = (actual: number, expected: number) => Math.abs(actual / expected - 1);

/** Orbital energy per kilogram, J/kg. */
const energy = (altitudeM: number) => -MU / (2 * (EARTH_RADIUS_M + altitudeM));

describe('atmosphere', () => {
  it('§3: reference density, and a factor e per scale height', () => {
    const quarter = DIURNAL_PEAK_RAD + Math.PI / 2; // no day/night effect here
    expect(relErr(densityAt(REF_ALTITUDE_M, quarter), REF_DENSITY)).toBeLessThan(1e-12);
    expect(relErr(densityAt(REF_ALTITUDE_M + SCALE_HEIGHT_M, quarter), REF_DENSITY / Math.E)).toBeLessThan(1e-12);
  });

  it('§3: highest on the day side, lowest on the night side', () => {
    const day = densityAt(REF_ALTITUDE_M, DIURNAL_PEAK_RAD);
    const night = densityAt(REF_ALTITUDE_M, DIURNAL_PEAK_RAD + Math.PI);
    expect(relErr(day, REF_DENSITY * (1 + DIURNAL_AMPLITUDE))).toBeLessThan(1e-12);
    expect(relErr(night, REF_DENSITY * (1 - DIURNAL_AMPLITUDE))).toBeLessThan(1e-12);
  });
});

describe('orbit', () => {
  it('§4: one orbit takes 2π√(a³/μ)', () => {
    const m = new OrbitModel();
    const a = EARTH_RADIUS_M + START_ALTITUDE_M;
    const period = 2 * Math.PI * Math.sqrt(a ** 3 / MU);
    while (m.angleRad < 2 * Math.PI) {
      m.thrustN = m.dragN; // hold the altitude
      m.step();
    }
    expect(Math.abs(m.timeS - period)).toBeLessThanOrEqual(STEP_S);
    expect(period).toBeCloseTo(5301, 0);
  });

  // Independent of the dh/dt formula in the model: it only uses energy = force × distance.
  it.each([
    { name: 'drag only', thrustN: 0 },
    { name: 'thrust above drag', thrustN: 0.01 },
  ])('§4: the energy change is the work done by thrust and drag ($name)', ({ thrustN }) => {
    const m = new OrbitModel();
    m.thrustN = thrustN;
    const start = energy(m.altitudeM);
    let work = 0;
    for (let i = 0; i < 5301; i++) {
      work += ((m.thrustN - m.dragN) * m.speedMS * STEP_S) / MASS_KG;
      m.step();
    }
    expect(relErr(energy(m.altitudeM) - start, work)).toBeLessThan(1e-3);
  });

  it('§4: thrust equal to drag holds the altitude, more raises it, none lowers it', () => {
    const run = (thrust: (drag: number) => number) => {
      const m = new OrbitModel();
      for (let i = 0; i < 1000; i++) {
        m.thrustN = thrust(m.dragN);
        m.step();
      }
      return m.altitudeM;
    };
    expect(run((drag) => drag)).toBe(START_ALTITUDE_M);
    expect(run((drag) => 2 * drag)).toBeGreaterThan(START_ALTITUDE_M);
    expect(run(() => 0)).toBeLessThan(START_ALTITUDE_M);
  });

  it('§4: drag makes the satellite go faster', () => {
    const m = new OrbitModel();
    const before = m.speedMS;
    for (let i = 0; i < 1000; i++) m.step();
    expect(m.speedMS).toBeGreaterThan(before);
    expect(speedAt(150_000)).toBeGreaterThan(speedAt(200_000));
  });

  it('§4: halving the step barely changes the result', () => {
    const coarse = new OrbitModel();
    const fine = new OrbitModel();
    for (let i = 0; i < 5301; i++) {
      coarse.step(STEP_S);
      fine.step(STEP_S / 2);
      fine.step(STEP_S / 2);
    }
    const lost = START_ALTITUDE_M - coarse.altitudeM;
    expect(lost).toBeGreaterThan(1000);
    expect(Math.abs(coarse.altitudeM - fine.altitudeM)).toBeLessThan(lost * 1e-3);
  });
});

describe('solar storm', () => {
  it('§3.1: the level follows 1 − e^(−t/τ) up and e^(−t/τ) down, and density follows it', () => {
    const m = new OrbitModel();
    expect([m.stormLevel, m.densityKgM3]).toEqual([0, densityAt(m.altitudeM, m.angleRad)]);
    m.storm = true;
    expect(m.stormLevel).toBe(0); // no jump
    for (let t = 0; t < STORM_TIME_CONSTANT_S; t += STEP_S) m.step();
    const peak = 1 - Math.exp(-1);
    expect(relErr(m.stormLevel, peak)).toBeLessThan(1e-9);
    const factor = 1 + (STORM_DENSITY_FACTOR - 1) * peak;
    expect(relErr(m.densityKgM3, factor * densityAt(m.altitudeM, m.angleRad))).toBeLessThan(1e-9);
    m.storm = false;
    for (let t = 0; t < STORM_TIME_CONSTANT_S; t += STEP_S) m.step();
    expect(relErr(m.stormLevel, peak * Math.exp(-1))).toBeLessThan(1e-9);
  });

  it('§3.1: the step size does not change the level, and restart keeps the storm', () => {
    const coarse = new OrbitModel();
    const fine = new OrbitModel();
    coarse.storm = fine.storm = true;
    for (let i = 0; i < 100; i++) {
      coarse.step(8);
      for (let k = 0; k < 8; k++) fine.step(1);
    }
    expect(relErr(coarse.stormLevel, fine.stormLevel)).toBeLessThan(1e-9);
    const level = coarse.stormLevel;
    coarse.clog = 0.5;
    coarse.restart();
    expect([coarse.storm, coarse.stormLevel, coarse.clog]).toEqual([true, level, 0.5]);
    expect(coarse.altitudeM).toBe(START_ALTITUDE_M);
  });

  it('§6: without thrust, density stays in the DENS-01 valid range until re-entry', () => {
    const m = new OrbitModel();
    m.storm = true;
    let highest = 0;
    for (let i = 0; i < 1_000_000 && !m.reentered; i++) {
      m.step();
      highest = Math.max(highest, m.densityPgM3);
    }
    expect(m.reentered).toBe(true);
    expect(highest).toBeGreaterThan(1_700_000); // denser than without a storm
    expect(highest).toBeLessThan(DENS01_MAX);
    expect(highest).toBeLessThan(3_900_000); // bound: K · ρ0 · e² · 1.3
  });
});

describe('intake', () => {
  it('§9: a clean intake allows 1.494 times the drag at 200 km, by day, by night and in a storm', () => {
    const m = new OrbitModel();
    expect(m.airThrustN / m.dragN).toBeCloseTo(1.494, 3);
    while (m.angleRad < Math.PI) {
      m.thrustN = m.dragN;
      m.step();
    }
    expect(m.airThrustN / m.dragN).toBeCloseTo(1.494, 3);
    m.storm = true;
    for (let i = 0; i < 5000; i++) {
      m.thrustN = m.dragN;
      m.step();
    }
    expect(m.stormLevel).toBeGreaterThan(0.99);
    expect(m.airThrustN / m.dragN).toBeCloseTo(1.494, 3);
  });

  it('§9: a clog reduces the available thrust in proportion, but not the density', () => {
    const m = new OrbitModel();
    const clean = m.airThrustN;
    const density = m.densityPgM3;
    m.clog = 0.5;
    expect(relErr(m.airThrustN, clean / 2)).toBeLessThan(1e-12);
    expect(m.densityPgM3).toBe(density);
    m.clog = 0.34; // just above the 33 % limit
    expect(m.airThrustN).toBeLessThan(m.dragN);
    m.clog = 0.32;
    expect(m.airThrustN).toBeGreaterThan(m.dragN);
    m.clog = 1;
    expect(m.airThrustN).toBe(0);
  });

  it('§9: the ratio is 1.485 at re-entry altitude', () => {
    const m = new OrbitModel();
    for (let i = 0; i < 1_000_000 && !m.reentered; i++) m.step();
    expect(m.altitudeM).toBe(REENTRY_ALTITUDE_M);
    expect(m.airThrustN / m.dragN).toBeCloseTo(1.485, 3);
  });
});

describe('re-entry', () => {
  it('§5, §6: without thrust, the model falls to the limit and stops there; restart resets it', () => {
    const m = new OrbitModel();
    let steps = 0;
    while (!m.reentered && steps < 1_000_000) {
      const before = m.altitudeM;
      m.step();
      steps++;
      if (!(m.altitudeM < before)) throw new Error(`altitude did not fall at step ${steps}`);
      // The sensor must be able to measure the whole fall.
      if (!(m.densityPgM3 >= DENS01_MIN && m.densityPgM3 <= DENS01_MAX)) {
        throw new Error(`density ${m.densityPgM3} pg/m³ outside the valid range at ${m.altitudeM} m`);
      }
      if (![m.angleRad, m.speedMS, m.dragN].every(Number.isFinite)) throw new Error(`not finite at step ${steps}`);
    }
    expect(m.reentered).toBe(true);
    expect(m.altitudeM).toBe(REENTRY_ALTITUDE_M);

    const { timeS, angleRad } = m;
    m.thrustN = 1;
    m.step();
    expect([m.altitudeM, m.timeS, m.angleRad]).toEqual([REENTRY_ALTITUDE_M, timeS, angleRad]);

    m.restart();
    expect([m.altitudeM, m.timeS, m.angleRad, m.reentered]).toEqual([START_ALTITUDE_M, 0, 0, false]);
    m.step();
    expect(m.timeS).toBe(STEP_S);
  });
});
