// Emulated time to physics steps (docs/physics.md §1).

import { describe, expect, it } from 'vitest';
import { STEP_S, TIME_WARP } from '../../src/physics/config';
import { OrbitModel } from '../../src/physics/model';
import { SimClock } from '../../src/physics/sim-clock';

const END_NS = 10e9;
/** Emulated time of one physics step. */
const STEP_NS = (STEP_S * 1e9) / TIME_WARP;

/** Final state after reports at these emulated times. */
function run(times: number[]): number[] {
  const clock = new SimClock();
  const model = new OrbitModel();
  for (const t of times) {
    for (let n = clock.stepsDue(1, t); n > 0; n--) model.step();
  }
  return [model.timeS, model.altitudeM, model.angleRad];
}

describe('SimClock', () => {
  it('§1: the grouping of the reports does not change the result', () => {
    const every = (ns: number) => {
      const times = [];
      for (let t = ns; t < END_NS; t += ns) times.push(t);
      return [...times, END_NS];
    };
    const once = run([END_NS]);
    expect(once[0]).toBe(10 * TIME_WARP);
    expect(run(every(20e6))).toEqual(once);
    expect(run(every(1_234_567))).toEqual(once); // several reports per step
    expect(run([1, 5e6, 5e6, 3.3e9, 3.31e9, 9.999e9, END_NS])).toEqual(once);
  });

  it('§1: no steps without new emulated time', () => {
    const clock = new SimClock();
    expect(clock.stepsDue(1, 1e9)).toBe(TIME_WARP / STEP_S);
    expect(clock.stepsDue(1, 1e9)).toBe(0);
    expect(clock.stepsDue(1, 1e9 + 0.5 * STEP_NS)).toBe(0);
    expect(clock.stepsDue(1, 1e9 + 1.5 * STEP_NS)).toBe(1);
  });

  it('§1: after a firmware reset, counting restarts from 0 and the part step is dropped', () => {
    const clock = new SimClock();
    expect(clock.stepsDue(1, 10.9 * STEP_NS)).toBe(10);
    expect(clock.stepsDue(2, 0.5 * STEP_NS)).toBe(0); // 0.9 + 0.5 is not carried over
    expect(clock.stepsDue(2, 3.5 * STEP_NS)).toBe(3);
  });

  it('§1: a new boot is recognised even if its first report is later than the last one', () => {
    const clock = new SimClock();
    expect(clock.stepsDue(1, 2.5 * STEP_NS)).toBe(2);
    expect(clock.stepsDue(2, 5.5 * STEP_NS)).toBe(5);
  });

  it('§1, §5: a firmware reset does not move the satellite', () => {
    const clock = new SimClock();
    const model = new OrbitModel();
    for (let n = clock.stepsDue(1, END_NS); n > 0; n--) model.step();
    const { altitudeM, timeS } = model;
    for (let n = clock.stepsDue(2, 0); n > 0; n--) model.step();
    expect([model.altitudeM, model.timeS]).toEqual([altitudeM, timeS]);
  });
});
