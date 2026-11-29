// Closed-loop system test: density -> DENS-01 -> real firmware -> PPU-01 -> thrust -> orbit.
// The emulator and the physics exchange values every 20 ms of emulated time, as in the page,
// but without the message delays between threads (the browser check covers the page).

import { expect, it } from 'vitest';
import { MODE, tcSetMode } from '../src/link/tmtc';
import { OrbitModel } from '../src/physics/model';
import { SimClock } from '../src/physics/sim-clock';
import { Ground, loadFirmware, MS, S } from './helpers/ground';

const REPORT_NS = 20 * MS;
/** Time for the output to reach the command: less than 350 ms of ramp, and one cycle. */
const SETTLE_NS = 1 * S;

/** Fly one full orbit after the mode command (NOMINAL) or from the same time (SAFE). */
function fly(mode: number) {
  const g = new Ground(loadFirmware());
  const model = new OrbitModel();
  const clock = new SimClock();
  let firstCommandNs: number | null = null;
  let commands = 0;
  g.env.densityPgM3 = model.densityPgM3;
  g.env.airThrustUn = model.airThrustN * 1e6;
  g.machine.spi0.onTransaction = (t) => {
    if (t.mosi.length !== 10) return;
    commands++;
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
    g, firstCommandNs, commands, worstRatio,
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
