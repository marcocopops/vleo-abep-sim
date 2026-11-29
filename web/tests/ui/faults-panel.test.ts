// Text shown when the conditions change. The controls are covered by the browser check.

import { expect, it } from 'vitest';
import { CALM, describeChanges, type Conditions } from '../../src/ui/faults-panel';

it('describes only what changed, in both directions', () => {
  const busy: Conditions = { storm: true, clog: 0.6, faults: { dens01: 'nack', ppu01: 'overcurrent' } };
  expect(describeChanges(CALM, CALM)).toEqual([]);
  expect(describeChanges(CALM, { ...CALM, clog: 0.35 })).toEqual(['intake 35 % clogged']);
  expect(describeChanges(CALM, busy)).toEqual([
    'solar storm on', 'intake 60 % clogged', 'DENS-01 fault: no answer (NACK)', 'PPU-01 fault: overcurrent',
  ]);
  expect(describeChanges(busy, CALM)).toEqual([
    'solar storm off', 'intake 0 % clogged', 'DENS-01 fault: none', 'PPU-01 fault: none',
  ]);
});
