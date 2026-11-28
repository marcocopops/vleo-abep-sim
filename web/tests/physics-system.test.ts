// Physics system test: the real firmware measures the density of the toy orbit model
// (docs/physics.md) through the virtual DENS-01. The emulator and the physics advance
// together here. In the page, worker messages connect them, which the browser check covers.

import { expect, it } from 'vitest';
import { STEP_S, TIME_WARP } from '../src/physics/config';
import { OrbitModel } from '../src/physics/model';
import { SimClock } from '../src/physics/sim-clock';
import { DENS_STATUS } from '../src/link/tmtc';
import { Ground, loadFirmware, MS, S } from './helpers/ground';

/** About how often the worker reports the emulated time (src/emu/worker.ts). */
const REPORT_NS = 20 * MS;

it('REQ-SENS-001: housekeeping follows the physics density over a full orbit', () => {
  const g = new Ground(loadFirmware());
  const model = new OrbitModel();
  const clock = new SimClock();
  g.env.densityPgM3 = model.densityPgM3;

  // The true density at each sensor read.
  const reads: { atNs: number; density: number }[] = [];
  g.machine.i2c0.onTransaction = (t) => {
    if (t.read && t.bytes.length === 4) reads.push({ atNs: t.atNs, density: g.env.densityPgM3 });
  };

  let t = 0;
  while (model.angleRad < 2 * Math.PI && t < 120 * S) {
    t += REPORT_NS;
    g.runTo(t);
    for (let n = clock.stepsDue(1, g.nanos); n > 0; n--) model.step();
    g.env.densityPgM3 = model.densityPgM3;
  }
  expect(model.angleRad).toBeGreaterThanOrEqual(2 * Math.PI);
  expect(Math.abs(model.timeS - (g.nanos / 1e9) * TIME_WARP)).toBeLessThanOrEqual(2 * STEP_S);

  const reports = g.hks().filter((r) => r.tm.densStatus !== DENS_STATUS.NOT_READY);
  expect(reports.length).toBeGreaterThan(50); // one per second, about 59 s per orbit
  for (const { tm, atNs } of reports) {
    expect(tm.densStatus).toBe(DENS_STATUS.OK);
    const read = reads.filter((r) => r.atNs <= atNs).at(-1);
    if (!read) throw new Error('housekeeping before any sensor read');
    // Noise (docs/devices/dens01.md §3.4), plus half an LSB for the rounding to whole pg/m³.
    const tolerance = Math.max(1, read.density * 0.001) + 0.5;
    expect(Math.abs((tm.density as number) - read.density)).toBeLessThanOrEqual(tolerance);
  }

  // It falls towards the night side (half an orbit), then rises again.
  const values = reports.map((r) => r.tm.density as number);
  const lowest = values.indexOf(Math.min(...values));
  expect(lowest / values.length).toBeGreaterThan(0.4);
  expect(lowest / values.length).toBeLessThan(0.6);
  expect(values[lowest]).toBeLessThan(0.6 * values[0]);
  expect(values.at(-1)).toBeGreaterThan(1.6 * values[lowest]);
  expect(g.badFrames).toEqual([]);
});
