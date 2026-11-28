// DENS-01 system tests: the real firmware reads the virtual sensor over the emulated I2C0
// bus, and the results are checked on the bus and in telemetry. Times are emulated time.
// Device: docs/devices/dens01.md. rp2040js has no I2C bus timing (docs/emulator-support.md).

import { beforeAll, describe, expect, it } from 'vitest';
import { DENS01_ADDRESS } from '../src/devices/dens01';
import type { I2cTransaction } from '../src/devices/i2c-bus';
import { DENS_STATUS, EVENT, MODE, tcPing, tcSetMode } from '../src/link/tmtc';
import { Ground, loadFirmware, MS, S } from './helpers/ground';

let firmware: Uint8Array;
beforeAll(() => {
  firmware = loadFirmware();
});

/** A ground segment that also records the I2C0 traffic, from boot. */
function withBusLog(): { g: Ground; bus: I2cTransaction[] } {
  const g = new Ground(firmware);
  const bus: I2cTransaction[] = [];
  g.machine.i2c0.onTransaction = (t) => bus.push(t);
  return { g, bus };
}

const lastHk = (g: Ground) => {
  const hk = g.hks().at(-1);
  if (!hk) throw new Error('no housekeeping received');
  return hk.tm;
};

const expectDensity = (actual: number | null, expected: number) => {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(expected * 0.001);
};

describe('DENS-01 (firmware in rp2040js)', () => {
  it('REQ-SENS-002: at boot, the identifier is checked before measuring is enabled', () => {
    const { g, bus } = withBusLog();
    g.runTo(50 * MS);
    expect(bus).toMatchObject([
      { address: DENS01_ADDRESS, read: false, addressAck: true, bytes: [0x00] },
      { address: DENS01_ADDRESS, read: true, addressAck: true, bytes: [0xd1] },
      { address: DENS01_ADDRESS, read: false, addressAck: true, bytes: [0x02, 0x01], dataAck: true },
    ]);
    expect(lastHk(g)).toMatchObject({ density: 0, densStatus: DENS_STATUS.NOT_READY, densReadFailures: 0 });
  });

  it('REQ-SENS-001: one burst read every CTRL_PERIOD', () => {
    const { g, bus } = withBusLog();
    g.runTo(10.05 * S);
    const periodic = bus.slice(3); // after the boot check
    expect(periodic.length).toBe(200); // 100 cycles: a pointer write and a burst read each
    const reads = periodic.filter((t) => t.read);
    expect(reads.length).toBe(100);
    for (let i = 0; i < reads.length; i++) {
      expect(periodic[2 * i]).toMatchObject({ address: DENS01_ADDRESS, read: false, bytes: [0x03] });
      expect(periodic[2 * i + 1]).toBe(reads[i]);
      expect(reads[i].bytes.length).toBe(4);
      expect(reads[i].bytes[0]).toBe(0x01); // a new sample every time, no fault
      if (i > 0) expect(Math.abs(reads[i].atNs - reads[i - 1].atNs - 100 * MS)).toBeLessThanOrEqual(1 * MS);
    }
    expect(lastHk(g)).toMatchObject({ densStatus: DENS_STATUS.OK, densReadFailures: 0 });
    // HK reports exactly what the latest read before it returned.
    const hk = g.hks().at(-1);
    const before = reads.filter((t) => t.atNs <= (hk?.atNs ?? 0)).at(-1);
    const [, h, m, l] = before?.bytes ?? [];
    expect(hk?.tm.density).toBe((h << 16) | (m << 8) | l);
  });

  it('REQ-SENS-001: housekeeping follows the density', () => {
    const g = new Ground(firmware);
    g.runTo(1.5 * S);
    expectDensity(lastHk(g).density, 200_000);
    g.env.densityPgM3 = 5_000_000;
    g.run(1 * S);
    expectDensity(lastHk(g).density, 5_000_000);
    expect(lastHk(g).densStatus).toBe(DENS_STATUS.OK);
  });

  it('REQ-SENS-001: the last valid value is kept on a fault flag or an out-of-range value', () => {
    const g = new Ground(firmware);
    g.runTo(1.5 * S);

    g.board.dens01.faults.faultFlag = true;
    g.env.densityPgM3 = 400_000; // must not be reported while FAULT is set
    g.run(1 * S);
    expect(lastHk(g).densStatus).toBe(DENS_STATUS.FAULT);
    expectDensity(lastHk(g).density, 200_000);

    g.board.dens01.faults.faultFlag = false;
    g.env.densityPgM3 = 12_000_000; // above the valid range
    g.run(1 * S);
    expect(lastHk(g).densStatus).toBe(DENS_STATUS.OUT_OF_RANGE);
    expectDensity(lastHk(g).density, 200_000);

    g.env.densityPgM3 = 400_000;
    g.run(1 * S);
    expect(lastHk(g).densStatus).toBe(DENS_STATUS.OK);
    expectDensity(lastHk(g).density, 400_000);
  });

  // Also the regression test for the TX_EMPTY workaround in src/devices/i2c-bus.ts. Without it,
  // the status is TIMEOUT and the first read after the fault clears fails as well.
  it('REQ-SENS-001: a NACK is reported as NACK, and the first read after it works', () => {
    const { g, bus } = withBusLog();
    g.runTo(1.55 * S);
    const since = bus.length;
    g.board.dens01.faults.nack = true;
    g.run(1 * S);
    expect(lastHk(g).densStatus).toBe(DENS_STATUS.NACK);
    expectDensity(lastHk(g).density, 200_000);

    g.board.dens01.faults.nack = false;
    g.run(1 * S);
    const nacks = bus.slice(since).filter((t) => !t.addressAck);
    expect(nacks.length).toBe(10); // one failed pointer write per cycle, no retry
    expect(lastHk(g)).toMatchObject({ densStatus: DENS_STATUS.OK, densReadFailures: nacks.length });
  });

  it.each([
    { name: 'no device', fault: 'nack', status: DENS_STATUS.NACK },
    { name: 'wrong identifier', fault: 'wrongId', status: DENS_STATUS.BAD_ID },
  ] as const)('REQ-SENS-002: $name at boot: event, SAFE, and NOMINAL refused', ({ fault, status }) => {
    const { g, bus } = withBusLog();
    g.board.dens01.faults[fault] = true;
    g.runTo(500 * MS);

    const [boot, failed, modeChanged, hk] = g.tms.map((r) => r.tm);
    expect(boot).toMatchObject({ kind: 'event', id: EVENT.BOOT });
    expect(failed).toMatchObject({ kind: 'event', severity: 3, id: EVENT.DENS_INIT_FAILED });
    if (failed.kind === 'event') expect(Array.from(failed.aux)).toEqual([status, 0xd1, 0x00]);
    expect(modeChanged).toMatchObject({ kind: 'event', id: EVENT.MODE_CHANGED });
    expect(hk).toMatchObject({ kind: 'hk', mode: MODE.SAFE, density: 0, densStatus: status });

    // No retries or periodic reads, even when the device works again.
    const bootTraffic = bus.length;
    g.board.dens01.faults[fault] = false;
    g.run(2 * S);
    expect(bus.length).toBe(bootTraffic);
    expect(bus.some((t) => !t.read && t.bytes[0] === 0x02)).toBe(false); // EN never written

    const since = g.tms.length;
    g.send(tcSetMode(MODE.NOMINAL));
    g.send(tcPing());
    g.run(1.2 * S);
    const after = g.tms.slice(since).map((r) => r.tm);
    expect(after.filter((t) => t.kind === 'reject')).toMatchObject([{ code: 7, failData: MODE.SAFE }]);
    expect(after.some((t) => t.kind === 'event')).toBe(false);
    expect(after.some((t) => t.kind === 'alive')).toBe(true);
    expect(lastHk(g).mode).toBe(MODE.SAFE);
  });
});
