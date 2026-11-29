// Closed-loop system test: density -> DENS-01 -> real firmware -> PPU-01 -> thrust -> orbit.
// The emulator and the physics exchange values every 20 ms of emulated time, as in the page,
// but without the message delays between threads (the browser check covers the page).

import { expect, it } from 'vitest';
import { EVENT, FAULT_BIT, MODE, tcSetMode } from '../src/link/tmtc';
import { OrbitModel } from '../src/physics/model';
import { SimClock } from '../src/physics/sim-clock';
import { Ground, loadFirmware, MS, S } from './helpers/ground';

const REPORT_NS = 20 * MS;
/** Time for the output to reach the command: less than 350 ms of ramp, and one cycle. */
const SETTLE_NS = 1 * S;

/**
 * Fly one full orbit after the mode command (NOMINAL) or from the same time (SAFE).
 * `prepare` sets the conditions before the firmware starts.
 */
function fly(mode: number, prepare: (model: OrbitModel) => void = () => {}) {
  const g = new Ground(loadFirmware());
  const model = new OrbitModel();
  prepare(model);
  const clock = new SimClock();
  let firstCommandNs: number | null = null;
  let commands = 0;
  let maxCommand = 0;
  g.env.densityPgM3 = model.densityPgM3;
  g.env.airThrustUn = model.airThrustN * 1e6;
  g.machine.spi0.onTransaction = (t) => {
    if (t.mosi.length !== 10) return;
    commands++;
    maxCommand = Math.max(maxCommand, (t.mosi[1] << 8) | t.mosi[2]);
    if (firstCommandNs === null && (t.mosi[1] !== 0 || t.mosi[2] !== 0)) firstCommandNs = t.atNs;
  };

  let t = 0;
  const advance = () => {
    t += REPORT_NS;
    g.runTo(t);
    // As main.ts does: the thrust first, then the steps due.
    model.thrustN = g.board.ppu01.outputUn * 1e-6;
    for (let n = clock.stepsDue(1, g.nanos); n > 0; n--) model.step();
    g.env.densityPgM3 = model.densityPgM3;
    g.env.airThrustUn = model.airThrustN * 1e6;
  };

  while (t < 1 * S) advance();
  if (mode === MODE.NOMINAL) g.send(tcSetMode(MODE.NOMINAL));
  const settledNs = t + 100 * MS + SETTLE_NS;
  while (t < settledNs) advance();

  const startAltitude = model.altitudeM;
  const startAngle = model.angleRad;
  let minAltitude = startAltitude;
  let maxAltitude = startAltitude;
  let worstRatio = 0;
  while (model.angleRad < startAngle + 2 * Math.PI) {
    advance();
    minAltitude = Math.min(minAltitude, model.altitudeM);
    maxAltitude = Math.max(maxAltitude, model.altitudeM);
    worstRatio = Math.max(worstRatio, Math.abs(model.thrustN / model.dragN - 1));
  }
  return {
    g, firstCommandNs, commands, maxCommand, worstRatio,
    eventIds: g.tms.flatMap(({ tm }) => (tm.kind === 'event' ? [tm.id] : [])),
    change: model.altitudeM - startAltitude,
    lowest: minAltitude - startAltitude,
    highest: maxAltitude - startAltitude,
  };
}

it('REQ-CTL-001, REQ-MOD-003: NOMINAL holds the altitude over a full orbit, SAFE does not', () => {
  const safe = fly(MODE.SAFE);
  expect(safe.firstCommandNs).toBeNull();
  expect(safe.commands).toBeGreaterThan(500);
  expect(safe.change).toBeLessThan(-1000);

  const nominal = fly(MODE.NOMINAL);
  expect(nominal.firstCommandNs).not.toBeNull();
  console.log(
    `[closed loop] one orbit: SAFE ${safe.change.toFixed(1)} m, NOMINAL ${nominal.change.toFixed(2)} m ` +
      `(range ${nominal.lowest.toFixed(2)} to ${nominal.highest.toFixed(2)} m), ` +
      `thrust within ${(nominal.worstRatio * 100).toFixed(2)} % of drag`,
  );
  expect(nominal.lowest).toBeGreaterThan(-10);
  expect(nominal.highest).toBeLessThan(10);
  expect(nominal.worstRatio).toBeLessThan(0.02);
  const hk = nominal.g.hks().at(-1)?.tm;
  expect(hk).toMatchObject({ mode: MODE.NOMINAL, ppuStatus: 0, ppuErrors: 0 });
  expect(nominal.g.badFrames).toEqual([]);
});

/** The events of a flight without any fault: boot, SAFE, NOMINAL. */
const NO_FAULT_EVENTS = [EVENT.BOOT, EVENT.MODE_CHANGED, EVENT.MODE_CHANGED];

it('REQ-CTL-002: in a full storm, thrust saturates and NOMINAL loses about 100 m per orbit, with no fault', () => {
  const storm = fly(MODE.NOMINAL, (model) => {
    model.storm = true;
    for (let i = 0; i < 6000; i++) model.step(); // ten time constants
    model.restart(); // keeps the storm
    expect(model.stormLevel).toBeGreaterThan(0.9999);
  });
  console.log(`[storm] one orbit in NOMINAL: ${storm.change.toFixed(1)} m, highest command ${storm.maxCommand} µN`);
  expect(storm.maxCommand).toBe(6000);
  expect(storm.change).toBeLessThan(-85); // docs/physics.md §9: about 100 m
  expect(storm.change).toBeGreaterThan(-115);
  expect(storm.eventIds).toEqual(NO_FAULT_EVENTS);
  expect(storm.g.hks().at(-1)?.tm).toMatchObject({ mode: MODE.NOMINAL, activeFaults: 0 });
});

it('REQ-FDIR-006: with a 50 % clog, one shortfall event, NOMINAL continues, and it falls less than in SAFE', () => {
  const clogged = fly(MODE.NOMINAL, (model) => {
    model.clog = 0.5;
  });
  const safe = fly(MODE.SAFE);
  console.log(`[clog 50 %] one orbit: NOMINAL ${clogged.change.toFixed(1)} m, SAFE ${safe.change.toFixed(1)} m`);
  expect(clogged.eventIds).toEqual([...NO_FAULT_EVENTS, EVENT.THRUST_SHORTFALL]);
  const hk = clogged.g.hks().at(-1)?.tm;
  expect(hk).toMatchObject({ mode: MODE.NOMINAL, activeFaults: FAULT_BIT.SHORTFALL });
  // The air allows 1.494 / 2 of the drag, so a quarter of it (25.3 %) is not compensated.
  expect(clogged.change / safe.change).toBeGreaterThan(0.24);
  expect(clogged.change / safe.change).toBeLessThan(0.27);
});

it('REQ-FDIR-006: with a 30 % clog, the air still allows the commanded thrust', () => {
  const clogged = fly(MODE.NOMINAL, (model) => {
    model.clog = 0.3;
  });
  expect(clogged.eventIds).toEqual(NO_FAULT_EVENTS);
  expect(clogged.lowest).toBeGreaterThan(-10);
  expect(clogged.worstRatio).toBeLessThan(0.02);
});
