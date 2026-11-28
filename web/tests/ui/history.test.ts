// Chart history: sampling interval, limit, and firmware values never repeated.

import { describe, expect, it } from 'vitest';
import { STEP_S } from '../../src/physics/config';
import { OrbitModel } from '../../src/physics/model';
import { History, MAX_SAMPLES, SAMPLE_S } from '../../src/ui/history';

function setup() {
  const model = new OrbitModel();
  const history = new History();
  history.restart(model);
  const advance = (samples: number) => {
    for (let i = 0; i < (samples * SAMPLE_S) / STEP_S; i++) {
      model.step();
      history.onStep(model);
    }
  };
  return { model, history, advance };
}

describe('History', () => {
  it('takes a first sample, then one every SAMPLE_S of simulated time', () => {
    const { model, history, advance } = setup();
    advance(3);
    expect(history.samples.map((s) => s.timeS)).toEqual([0, SAMPLE_S, 2 * SAMPLE_S, 3 * SAMPLE_S]);
    expect(history.samples.at(-1)).toEqual({
      timeS: model.timeS,
      altitudeM: model.altitudeM,
      densityKgM3: model.densityKgM3,
      measuredKgM3: null,
      dragN: model.dragN,
      thrustN: 0,
    });
  });

  it('keeps the latest MAX_SAMPLES samples', () => {
    const { model, history, advance } = setup();
    advance(MAX_SAMPLES + 10);
    expect(history.samples.length).toBe(MAX_SAMPLES);
    expect(history.samples.at(-1)?.timeS).toBe(model.timeS);
    expect(history.samples[0].timeS).toBe(model.timeS - (MAX_SAMPLES - 1) * SAMPLE_S);
  });

  it('uses a firmware value for one sample only, and the latest one if there are several', () => {
    const { history, advance } = setup();
    history.addMeasurement(1e-10);
    history.addMeasurement(2e-10);
    advance(2);
    history.addMeasurement(3e-10);
    advance(1);
    expect(history.samples.map((s) => s.measuredKgM3)).toEqual([null, 2e-10, null, 3e-10]);
  });

  it('restart clears the samples and any firmware value not used yet', () => {
    const { model, history, advance } = setup();
    advance(2);
    history.addMeasurement(1e-10);
    const { version } = history;
    model.restart();
    history.restart(model);
    expect(history.version).toBeGreaterThan(version);
    expect(history.samples.map((s) => [s.timeS, s.measuredKgM3])).toEqual([[0, null]]);
    advance(1);
    expect(history.samples.map((s) => [s.timeS, s.measuredKgM3])).toEqual([[0, null], [SAMPLE_S, null]]);
  });
});
