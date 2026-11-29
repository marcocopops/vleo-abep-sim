// Fault detection system tests: the real firmware reacts to faults in the virtual devices.
// The reactions are checked on the buses and in telemetry. Times are emulated time.
// Storm and clogged intake over a full orbit: closed-loop-system.test.ts.

import { describe, expect, it } from 'vitest';
import type { I2cTransaction } from '../src/devices/i2c-bus';
import { PPU01_TIMEOUT_NS } from '../src/devices/ppu01';
import type { SpiTransaction } from '../src/devices/spi-bus';
import { NO_FAULTS, type BoardFaults } from '../src/emu/board';
import {
  DENS_STATUS, EVENT, FAULT_BIT, MODE, PARAM, PPU_STATUS, tcGetParams, tcPing, tcSetMode, tcSetParams, type TcBody,
} from '../src/link/tmtc';
import { Ground, loadFirmware, MS, S } from './helpers/ground';

const firmware = loadFirmware();
/** The firmware's answer to a fault: MODE_CHANGED NOMINAL -> SAFE, cause FDIR. */
const SAFE_BY_FDIR = [MODE.NOMINAL, MODE.SAFE, 1];

/** Boot with both buses recorded, and NOMINAL thrust settled unless `nominal` is false. */
function start(options: { nominal?: boolean; faults?: Partial<BoardFaults> } = {}) {
  const g = new Ground(firmware);
  g.board.applyFaults({ ...NO_FAULTS, ...options.faults });
  const i2c: I2cTransaction[] = [];
  const spi: SpiTransaction[] = [];
  g.machine.i2c0.onTransaction = (t) => i2c.push(t);
  g.machine.spi0.onTransaction = (t) => spi.push(t);
  g.run(0.55 * S);
  if (options.nominal ?? true) {
    expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(true);
    g.run(1 * S);
    expect(g.board.ppu01.outputUn).toBeGreaterThan(2600);
  }
  return { g, i2c, spi };
}

/** Send a TC. Returns whether it was accepted. */
function accepted(g: Ground, body: TcBody): boolean {
  const from = g.tms.length;
  const { seqCount } = g.send(body);
  const report = g.waitFor(
    ({ tm }) => (tm.kind === 'accept' || tm.kind === 'reject') && tm.tcSeqCount === seqCount, 50 * MS, from,
  );
  if (!report) throw new Error('no verification report');
  if (report.tm.kind === 'reject') expect(report.tm).toMatchObject({ code: 7, failData: MODE.SAFE });
  return report.tm.kind === 'accept';
}

/** Events received since `from`, as [ID, auxiliary data]. */
const events = (g: Ground, from = 0) =>
  g.tms.slice(from).flatMap(({ tm, atNs }) => (tm.kind === 'event' ? [{ id: tm.id, severity: tm.severity, aux: Array.from(tm.aux), atNs }] : []));

const setpoint = (t: SpiTransaction): number => (t.mosi[1] << 8) | t.mosi[2];

function nextHk(g: Ground) {
  const r = g.waitFor((t) => t.tm.kind === 'hk', 1.2 * S, g.tms.length);
  if (r?.tm.kind !== 'hk') throw new Error('no housekeeping');
  return r.tm;
}

/** Wait until `FAULT_CLEARED` for this bit arrives. */
function waitCleared(g: Ground, bit: number, from: number) {
  const cleared = g.waitFor(({ tm }) => tm.kind === 'event' && tm.id === EVENT.FAULT_CLEARED && tm.aux[0] === bit, 2 * S, from);
  expect(cleared).toBeDefined();
}

describe('FDIR (firmware in rp2040js)', () => {
  it.each([
    { fault: 'nack', status: DENS_STATUS.NACK },
    { fault: 'faultFlag', status: DENS_STATUS.FAULT },
    { fault: 'outOfRange', status: DENS_STATUS.OUT_OF_RANGE },
  ] as const)('REQ-FDIR-001, REQ-FDIR-002, REQ-FDIR-005: $fault gives SAFE at the third read, then recovers', ({ fault, status }) => {
    const { g, spi } = start();
    const from = g.tms.length;
    const before = spi.length;
    g.board.applyFaults({ ...NO_FAULTS, dens01: fault });
    g.run(0.5 * S);

    const [sensorFault, safe, ...rest] = events(g, from);
    expect(sensorFault).toMatchObject({ id: EVENT.SENSOR_FAULT, severity: 4, aux: [status, 3] });
    expect(safe).toMatchObject({ id: EVENT.MODE_CHANGED, aux: SAFE_BY_FDIR });
    expect(rest).toEqual([]);
    // On the bus: zero from the first failed read, and the event in the third cycle.
    const after = spi.slice(before);
    expect(after.length).toBe(5);
    expect(after.every((t) => setpoint(t) === 0)).toBe(true);
    expect(sensorFault.atNs).toBeGreaterThan(after[2].atNs);
    expect(sensorFault.atNs).toBeLessThan(after[3].atNs);

    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, densStatus: status, activeFaults: FAULT_BIT.SENSOR });
    expect(g.board.ppu01.outputUn).toBe(0);
    expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(false);

    const clearFrom = g.tms.length;
    g.board.applyFaults(NO_FAULTS);
    g.run(0.5 * S);
    expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(false); // fewer than 10 good reads
    waitCleared(g, FAULT_BIT.SENSOR, clearFrom);
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, activeFaults: 0, thrustCmdUn: 0 }); // no automatic return
    expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(true);
    g.run(1 * S);
    expect(g.board.ppu01.outputUn).toBeGreaterThan(2600);
    expect(g.badFrames).toEqual([]);
  });

  it('REQ-FDIR-002: a stuck sensor is invalid from the 50th identical sample, and gives SAFE at the 52nd', () => {
    const { g, i2c, spi } = start();
    const from = g.tms.length;
    const firstRead = i2c.length;
    const firstCommand = spi.length;
    g.board.applyFaults({ ...NO_FAULTS, dens01: 'stuck' });
    g.run(7 * S);

    // The last sample before the fault is the first of the identical ones.
    const reads = i2c.filter((t) => t.read && t.bytes.length === 4);
    const last = i2c.slice(0, firstRead).filter((t) => t.read && t.bytes.length === 4).at(-1);
    if (!last) throw new Error('no read before the fault');
    const stuck = reads.slice(reads.indexOf(last));
    expect(new Set(stuck.map((t) => t.bytes.join())).size).toBe(1);
    const commands = spi.slice(firstCommand);
    // stuck[k] is identical sample k + 1. commands[k] uses stuck[k + 1], so sample k + 2.
    commands.forEach((t, k) => {
      if (k + 2 < 50) expect(setpoint(t)).toBeGreaterThan(2600);
      else expect(setpoint(t)).toBe(0);
    });
    const [sensorFault, safe, ...rest] = events(g, from);
    expect(sensorFault).toMatchObject({ id: EVENT.SENSOR_FAULT, aux: [DENS_STATUS.STUCK, 3] });
    expect(safe).toMatchObject({ id: EVENT.MODE_CHANGED, aux: SAFE_BY_FDIR });
    expect(rest).toEqual([]);
    expect(sensorFault.atNs).toBeGreaterThan(stuck[51].atNs);
    expect(sensorFault.atNs).toBeLessThan(stuck[52].atNs);

    g.board.applyFaults(NO_FAULTS);
    waitCleared(g, FAULT_BIT.SENSOR, from);
  });

  it('REQ-FDIR-002: a noisy sensor is not a fault: NOMINAL continues, and thrust follows the noise', () => {
    const { g, spi } = start();
    const from = g.tms.length;
    const before = spi.length;
    g.board.applyFaults({ ...NO_FAULTS, dens01: 'noisy' });
    g.run(20 * S);
    expect(events(g, from)).toEqual([]);
    expect(nextHk(g)).toMatchObject({ mode: MODE.NOMINAL, activeFaults: 0, densReadFailures: 0 });
    const sent = spi.slice(before).map(setpoint);
    expect(Math.min(...sent)).toBeLessThan(2669 * 0.85);
    expect(Math.max(...sent)).toBeGreaterThan(2669 * 1.15);
    const mean = sent.reduce((a, b) => a + b) / sent.length;
    expect(Math.abs(mean / 2669 - 1)).toBeLessThan(0.04); // standard deviation 0.8 %
  });

  it.each([
    { fault: 'overcurrent', code: 1 },
    { fault: 'overtemperature', code: 2 },
    { fault: 'undervoltage', code: 3 },
  ] as const)('REQ-FDIR-003, REQ-FDIR-005: PPU-01 $fault gives SAFE in the next cycle, then recovers', ({ fault, code }) => {
    const { g, spi } = start();
    const from = g.tms.length;
    const before = spi.length;
    g.board.applyFaults({ ...NO_FAULTS, ppu01: fault });
    expect(g.board.ppu01.outputUn).toBe(0); // the device stops by itself
    g.run(0.5 * S);
    const [ppuFault, safe, ...rest] = events(g, from);
    expect(ppuFault).toMatchObject({ id: EVENT.PPU_FAULT, severity: 4, aux: [code, 0x80] });
    expect(safe).toMatchObject({ id: EVENT.MODE_CHANGED, aux: SAFE_BY_FDIR });
    expect(rest).toEqual([]);
    const after = spi.slice(before);
    expect(ppuFault.atNs).toBeGreaterThan(after[0].atNs);
    expect(ppuFault.atNs).toBeLessThan(after[1].atNs);
    expect(after.slice(1).every((t) => setpoint(t) === 0)).toBe(true);
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, ppuFaultCode: code, activeFaults: FAULT_BIT.PPU });
    expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(false);

    const clearFrom = g.tms.length;
    g.board.applyFaults(NO_FAULTS);
    waitCleared(g, FAULT_BIT.PPU, clearFrom);
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, activeFaults: 0 });
    expect(g.board.ppu01.outputUn).toBe(0);
    expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(true);
    g.run(1 * S);
    expect(g.board.ppu01.outputUn).toBeGreaterThan(2600);
  });

  it.each(['disconnected', 'corruptReply'] as const)(
    'REQ-FDIR-004, REQ-FDIR-005: PPU-01 %s gives SAFE at the third exchange, before the device timeout, then recovers',
    (fault) => {
      const { g, spi } = start();
      const from = g.tms.length;
      const before = spi.length;
      const lastGoodNs = spi[before - 1].atNs;
      g.board.applyFaults({ ...NO_FAULTS, ppu01: fault });
      g.run(1 * S);
      const [linkFault, safe, ...rest] = events(g, from);
      expect(linkFault).toMatchObject({ id: EVENT.PPU_LINK_FAULT, severity: 4, aux: [PPU_STATUS.BAD_CRC, 3] });
      expect(safe).toMatchObject({ id: EVENT.MODE_CHANGED, aux: SAFE_BY_FDIR });
      expect(rest).toEqual([]);
      const after = spi.slice(before);
      expect(after.slice(0, 3).every((t) => setpoint(t) > 2600)).toBe(true);
      expect(after.slice(3).every((t) => setpoint(t) === 0)).toBe(true);
      expect(linkFault.atNs).toBeGreaterThan(after[2].atNs);
      expect(linkFault.atNs - lastGoodNs).toBeLessThan(PPU01_TIMEOUT_NS);
      expect(g.board.ppu01.outputUn).toBe(0);
      expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, activeFaults: FAULT_BIT.PPU_LINK });
      expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(false);

      const clearFrom = g.tms.length;
      g.board.applyFaults(NO_FAULTS);
      waitCleared(g, FAULT_BIT.PPU_LINK, clearFrom);
      expect(g.board.ppu01.outputUn).toBe(0);
      expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(true);
    },
  );

  it('REQ-FDIR-005: in SAFE, a fault is reported once and changes nothing else', () => {
    const { g } = start({ nominal: false });
    const from = g.tms.length;
    g.board.applyFaults({ dens01: 'nack', ppu01: 'overcurrent' });
    g.run(5 * S);
    const ids = events(g, from).map((e) => e.id);
    expect(ids.sort()).toEqual([EVENT.SENSOR_FAULT, EVENT.PPU_FAULT]);
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, activeFaults: FAULT_BIT.SENSOR | FAULT_BIT.PPU });
  });

  // A fault stays on the hardware across a firmware reset, so the new board starts with it.
  it.each([
    { faults: { dens01: 'nack' }, event: EVENT.DENS_INIT_FAILED },
    { faults: { ppu01: 'disconnected' }, event: EVENT.PPU_INIT_FAILED },
  ] as const)('REQ-FDIR-005: a fault present at boot fails the boot check, and is not monitored ($faults)', ({ faults, event }) => {
    const { g } = start({ nominal: false, faults });
    g.run(3 * S);
    expect(events(g).map((e) => e.id)).toEqual([EVENT.BOOT, event, EVENT.MODE_CHANGED]);
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, activeFaults: 0 });
    g.board.applyFaults(NO_FAULTS);
    g.run(2 * S);
    expect(accepted(g, tcSetMode(MODE.NOMINAL))).toBe(false); // until the next reset
  });

  it('REQ-FDIR-001: a hung I2C bus gives real SDK timeouts, SAFE, and a responsive firmware', () => {
    const { g, i2c, spi } = start();
    const from = g.tms.length;
    const before = spi.length;
    const cycles = g.machine.executedCycles;
    g.machine.i2c0.setHung(true);
    g.run(0.5 * S);
    const [sensorFault, safe, ...rest] = events(g, from);
    expect(sensorFault).toMatchObject({ id: EVENT.SENSOR_FAULT, aux: [DENS_STATUS.TIMEOUT, 3] });
    expect(safe).toMatchObject({ id: EVENT.MODE_CHANGED, aux: SAFE_BY_FDIR });
    expect(rest).toEqual([]);
    expect(spi.slice(before).every((t) => setpoint(t) === 0)).toBe(true);

    // Still 10 Hz, and a ping is answered. Each read waits 2 ms (hal_i2c.c), about 2 % of the time.
    g.run(2 * S);
    const during = spi.slice(before);
    during.slice(1).forEach((t, i) => expect(Math.abs(t.atNs - during[i].atNs - 100 * MS)).toBeLessThanOrEqual(1 * MS));
    expect((g.machine.executedCycles - cycles) / 125e6 / 2.5).toBeLessThan(0.05);
    const ping = g.tms.length;
    const { lastByteNs } = g.send(tcPing());
    const alive = g.waitFor((r) => r.tm.kind === 'alive', 100 * MS, ping);
    if (!alive) throw new Error('no ping reply');
    expect(alive.atNs - lastByteNs).toBeLessThan(100 * MS); // PING_MAX_DELAY

    // In rp2040js, the next read works once the device stops hanging. On real hardware: M13.
    const clearFrom = g.tms.length;
    const released = i2c.length;
    g.machine.i2c0.setHung(false);
    waitCleared(g, FAULT_BIT.SENSOR, clearFrom);
    expect(i2c.slice(released).filter((t) => t.read).length).toBe(10);
  });

  it('ICD §8.2: the limits can be read and changed by TC', () => {
    const { g } = start();
    const ids = [
      PARAM.DENSITY_MIN, PARAM.SENSOR_FAIL_LIMIT, PARAM.SENSOR_STUCK_LIMIT, PARAM.PPU_FAIL_LIMIT,
    ];
    const read = () => {
      const from = g.tms.length;
      expect(accepted(g, tcGetParams(ids))).toBe(true);
      const r = g.waitFor((t) => t.tm.kind === 'params', 50 * MS, from);
      return r?.tm.kind === 'params' ? r.tm.entries.map((e) => e.value) : [];
    };
    expect(read()).toEqual([20_000, 3, 50, 3]);
    expect(accepted(g, tcSetParams([{ id: PARAM.SENSOR_FAIL_LIMIT, value: 8 }]))).toBe(true);
    expect(read()).toEqual([20_000, 8, 50, 3]);

    const from = g.tms.length;
    g.board.applyFaults({ ...NO_FAULTS, dens01: 'nack' });
    g.run(0.7 * S);
    expect(events(g, from)).toEqual([]);
    g.run(0.1 * S);
    expect(events(g, from)[0]).toMatchObject({ id: EVENT.SENSOR_FAULT, aux: [DENS_STATUS.NACK, 8] });
  });
});
