// PPU-01 and control law system tests: the real firmware drives the virtual PPU-01 over the
// emulated SPI bus (docs/devices/ppu01.md).

import { describe, expect, it } from 'vitest';
import type { I2cTransaction } from '../src/devices/i2c-bus';
import { PPU01_FAULT, PPU01_STATUS, PPU01_THRUST_MAX, PPU01_TIMEOUT_NS, ppu01Crc8 } from '../src/devices/ppu01';
import type { SpiTransaction } from '../src/devices/spi-bus';
import { EVENT, MODE, PPU_STATUS, tcPing, tcSetMode } from '../src/link/tmtc';
import { Ground, loadFirmware, MS, S } from './helpers/ground';

const firmware = loadFirmware();

/** Control law of docs/physics.md §8, with exact integers. */
const expectedThrust = (densityPg: number): number =>
  Math.min(PPU01_THRUST_MAX, Number((BigInt(densityPg) * 13345n + 500000n) / 1000000n));

/** The firmware with both buses recorded. `prepare` runs before the first instruction. */
function boot(prepare: (g: Ground) => void = () => {}) {
  const g = new Ground(firmware);
  const spi: SpiTransaction[] = [];
  const reads: I2cTransaction[] = [];
  g.machine.spi0.onTransaction = (t) => spi.push(t);
  g.machine.i2c0.onTransaction = (t) => {
    if (t.read && t.bytes.length === 4) reads.push(t);
  };
  prepare(g);
  return { g, spi, reads };
}

/** Setpoint of a SET_THRUST frame, after checking its format. */
function setpoint(t: SpiTransaction): number {
  expect(t.mosi).toHaveLength(10);
  expect(t.mosi[0]).toBe(0x10);
  expect(t.mosi[3]).toBe(ppu01Crc8(t.mosi.slice(0, 3)));
  expect(t.mosi.slice(4)).toEqual([0, 0, 0, 0, 0, 0]);
  return (t.mosi[1] << 8) | t.mosi[2];
}

function setMode(g: Ground, mode: number): void {
  const from = g.tms.length;
  const { seqCount } = g.send(tcSetMode(mode));
  const ack = g.waitFor((r) => r.tm.kind === 'accept' && r.tm.tcSeqCount === seqCount, 50 * MS, from);
  expect(ack).toBeDefined();
}

const events = (g: Ground, id: number) =>
  g.tms.flatMap((r) => (r.tm.kind === 'event' && r.tm.id === id ? [r.tm] : []));

/** The next housekeeping report sent from now on. */
function nextHk(g: Ground) {
  const from = g.tms.length;
  const r = g.waitFor((t) => t.tm.kind === 'hk', 1.2 * S, from);
  if (r?.tm.kind !== 'hk') throw new Error('no housekeeping');
  return r.tm;
}

describe('PPU-01 and control law (firmware in rp2040js)', () => {
  it('REQ-PPU-002, REQ-PPU-001: READ_ID at boot, then one SET_THRUST every CTRL_PERIOD', () => {
    const { g, spi } = boot();
    g.run(5 * S);
    setMode(g, MODE.NOMINAL);
    g.run(5 * S);
    expect(spi[0].mosi).toEqual([0x9f, 0, 0, 0, 0]);
    expect(spi[0].miso).toEqual([0, 0, 0xb1, 0x01, 0xd5]);
    const commands = spi.slice(1);
    expect(commands.length).toBeGreaterThanOrEqual(99);
    expect(commands.length).toBeLessThanOrEqual(101);
    commands.forEach((t, i) => {
      setpoint(t);
      if (i > 0) expect(Math.abs(t.atNs - commands[i - 1].atNs - 100 * MS)).toBeLessThanOrEqual(1 * MS);
    });
    expect(nextHk(g)).toMatchObject({ ppuStatus: PPU_STATUS.OK, ppuFaultCode: 0, ppuErrors: 0 });
    expect(g.badFrames).toEqual([]);
  });

  it('REQ-MOD-003: only zero commands before NOMINAL, and from the next cycle after SAFE', () => {
    const { g, spi } = boot();
    g.run(3 * S);
    const before = spi.slice(1);
    expect(before.length).toBeGreaterThan(25);
    expect(before.every((t) => setpoint(t) === 0)).toBe(true);
    expect(g.board.ppu01.outputUn).toBe(0);

    setMode(g, MODE.NOMINAL);
    g.run(2 * S);
    expect(g.board.ppu01.outputUn).toBeGreaterThan(2600);

    const commandsBefore = spi.length;
    setMode(g, MODE.SAFE);
    const changedNs = g.nanos;
    g.run(1 * S);
    const after = spi.slice(commandsBefore).filter((t) => t.atNs > changedNs);
    expect(after.length).toBeGreaterThan(8);
    expect(after[0].atNs - changedNs).toBeLessThanOrEqual(100 * MS);
    expect(after.every((t) => setpoint(t) === 0)).toBe(true);
    expect(g.board.ppu01.outputUn).toBe(0); // at most 600 ms of ramp
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, thrustCmdUn: 0, thrustMeasUn: 0 });
  });

  it('REQ-CTL-001, REQ-CTL-002: each command matches the sample read in its cycle', () => {
    const { g, spi, reads } = boot();
    g.run(0.5 * S);
    setMode(g, MODE.NOMINAL);
    const first = spi.length;
    const distinct: number[] = [];
    for (const density of [140_000, 200_000, 260_000, 449_600, 900_000, 9_900_000]) {
      const from = spi.length;
      g.env.densityPgM3 = density;
      g.run(1 * S);
      distinct.push(new Set(spi.slice(from).map(setpoint)).size);
    }
    const commands = spi.slice(first);
    expect(commands.length).toBeGreaterThan(55);
    for (const t of commands) {
      const read = reads.filter((r) => r.atNs <= t.atNs).at(-1);
      if (!read) throw new Error('command before any sensor read');
      expect(t.atNs - read.atNs).toBeLessThan(1 * MS); // same cycle
      expect(read.bytes[0]).toBe(0x01); // DRDY, no fault
      const density = (read.bytes[1] << 16) | (read.bytes[2] << 8) | read.bytes[3];
      expect(setpoint(t)).toBe(expectedThrust(density));
    }
    const sent = commands.map(setpoint);
    expect(Math.max(...sent)).toBe(6000);
    // The ±0.1 % noise spans at least 3 µN below the limit, so the commands really follow
    // the samples. At 900 000 pg/m³ and above, every command is at the limit.
    for (const n of distinct.slice(0, 3)) expect(n).toBeGreaterThanOrEqual(3);
    expect(distinct.slice(4)).toEqual([1, 1]);
    expect(sent.slice(-15).every((v) => v === 6000)).toBe(true);
    expect(g.board.ppu01.outputUn).toBe(6000);
    const hk = nextHk(g);
    expect(hk).toMatchObject({ ppuStatus: PPU_STATUS.OK, ppuErrors: 0, thrustCmdUn: 6000, thrustMeasUn: 6000 });
    expect((hk.ppuFlags as number) & PPU01_STATUS.THRUSTING).toBe(PPU01_STATUS.THRUSTING);
  });

  it('REQ-CTL-001: zero in each cycle without a valid measurement', () => {
    const { g, spi } = boot();
    g.run(0.5 * S);
    setMode(g, MODE.NOMINAL);
    g.run(1 * S);
    for (const fault of ['nack', 'faultFlag'] as const) {
      const from = spi.length;
      g.board.dens01.faults[fault] = true;
      g.run(0.2 * S); // 2 cycles: one less than SENSOR_FAIL_LIMIT (fdir-system.test.ts goes further)
      g.board.dens01.faults[fault] = false;
      const during = spi.slice(from);
      expect(during.length).toBe(2);
      expect(during.every((t) => setpoint(t) === 0)).toBe(true);
      g.run(0.3 * S);
      expect(setpoint(spi[spi.length - 1])).toBeGreaterThan(2600);
    }
    expect(nextHk(g).mode).toBe(MODE.NOMINAL);
    expect(events(g, EVENT.INSUFFICIENT_INTAKE)).toEqual([]);
  });

  it('REQ-CTL-003: below DENSITY_MIN, zero thrust and one event each time it begins', () => {
    const { g, spi } = boot((b) => {
      b.env.densityPgM3 = 19_000;
    });
    g.run(1 * S);
    expect(events(g, EVENT.INSUFFICIENT_INTAKE)).toHaveLength(0); // not in SAFE
    setMode(g, MODE.NOMINAL);
    g.run(1 * S);
    const first = events(g, EVENT.INSUFFICIENT_INTAKE);
    expect(first).toHaveLength(1);
    expect(first[0].severity).toBe(3);
    const aux = new DataView(first[0].aux.buffer, first[0].aux.byteOffset);
    expect(Math.abs(aux.getUint32(0) - 19_000)).toBeLessThanOrEqual(19);
    expect(aux.getUint32(4)).toBe(20_000);
    expect(setpoint(spi[spi.length - 1])).toBe(0);

    // Noise of ±20 around the limit gives both zero and non-zero commands, but no new event.
    const from = spi.length;
    g.env.densityPgM3 = 20_000;
    g.run(5 * S);
    const sent = spi.slice(from).map(setpoint);
    expect(sent).toContain(0);
    expect(sent).toContain(267);
    expect(events(g, EVENT.INSUFFICIENT_INTAKE)).toHaveLength(1);

    g.env.densityPgM3 = 23_000; // ends the condition
    g.run(0.5 * S);
    g.env.densityPgM3 = 19_000;
    g.run(1 * S);
    expect(events(g, EVENT.INSUFFICIENT_INTAKE)).toHaveLength(2);
  });

  it('REQ-PPU-001, REQ-FDIR-003: a PPU-01 fault is reported, and after it thrust needs a NOMINAL TC', () => {
    const { g } = boot();
    g.run(0.5 * S);
    setMode(g, MODE.NOMINAL);
    g.run(1.5 * S);
    g.board.ppu01.setFault(PPU01_FAULT.UNDERVOLTAGE);
    expect(g.board.ppu01.outputUn).toBe(0);
    nextHk(g);
    const during = nextHk(g);
    expect(during).toMatchObject({ ppuStatus: PPU_STATUS.FAULT, ppuFaultCode: 3, thrustMeasUn: 0, mode: MODE.SAFE });
    expect(during.ppuFlags).toBe(PPU01_STATUS.FAULT);
    expect(during.ppuErrors).toBeGreaterThanOrEqual(10);
    expect(during.thrustCmdUn).toBe(0);
    g.board.ppu01.setFault(PPU01_FAULT.NONE);
    nextHk(g);
    nextHk(g);
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, ppuStatus: PPU_STATUS.OK, thrustCmdUn: 0, thrustMeasUn: 0 });
    setMode(g, MODE.NOMINAL);
    nextHk(g);
    const after = nextHk(g);
    expect(after).toMatchObject({ ppuStatus: PPU_STATUS.OK, ppuFaultCode: 0 });
    expect(after.thrustMeasUn).toBeGreaterThan(2600);
  });

  it('REQ-PPU-001: BAD_CRC keeps the last valid reply, for a corrupted reply and a lost PPU-01', () => {
    const { g, spi } = boot();
    g.run(0.5 * S);
    setMode(g, MODE.NOMINAL);
    g.run(2 * S);
    const before = nextHk(g);
    const { faults } = g.board.ppu01;

    // The commands still arrive: SAFE's first zero command, 400 ms after the last good exchange
    // (REQ-FDIR-004), lowers the output before the device timeout (500 ms) could.
    const outputBefore = g.board.ppu01.outputUn;
    const lastGoodNs = spi[spi.length - 1].atNs;
    faults.corruptReply = true;
    g.runTo(lastGoodNs + PPU01_TIMEOUT_NS - 10 * MS);
    expect(outputBefore - g.board.ppu01.outputUn).toBeGreaterThan(800); // 90 ms of ramp
    const corrupted = nextHk(g);
    expect(corrupted).toMatchObject({ ppuStatus: PPU_STATUS.BAD_CRC, ppuErrors: 10, ppuFlags: before.ppuFlags });
    expect(corrupted.thrustMeasUn).toBe(before.thrustMeasUn);
    expect(corrupted.mode).toBe(MODE.SAFE); // REQ-FDIR-004
    expect(g.board.ppu01.outputUn).toBe(0);
    faults.corruptReply = false;
    expect(nextHk(g)).toMatchObject({ ppuStatus: PPU_STATUS.OK, ppuErrors: 10 });
    nextHk(g); // the link fault ends after 10 good cycles
    setMode(g, MODE.NOMINAL);
    g.run(1 * S);
    expect(g.board.ppu01.outputUn).toBeGreaterThan(2600);

    // Commands no longer arrive: the device's own timeout stops the thrust.
    faults.disconnected = true;
    g.run(PPU01_TIMEOUT_NS + 400 * MS);
    expect(g.board.ppu01.outputUn).toBe(0);
    expect(nextHk(g).ppuStatus).toBe(PPU_STATUS.BAD_CRC);
    faults.disconnected = false;
    g.run(1 * S);
    expect(nextHk(g).ppuStatus).toBe(PPU_STATUS.OK);
    setMode(g, MODE.NOMINAL);
    g.run(1 * S);
    expect(g.board.ppu01.outputUn).toBeGreaterThan(2600);
  });

  it.each([
    { name: 'no device', fault: 'disconnected', status: PPU_STATUS.BAD_CRC, aux: [2, 0xb1, 0] },
    { name: 'wrong identifier', fault: 'wrongId', status: PPU_STATUS.BAD_ID, aux: [3, 0xb1, 0] },
  ] as const)('REQ-PPU-002: $name at boot: event, SAFE until reset, and no thrust command', ({ fault, status, aux }) => {
    const { g, spi } = boot((b) => {
      b.board.ppu01.faults[fault] = true;
    });
    g.run(1.5 * S);
    const failed = events(g, EVENT.PPU_INIT_FAILED);
    expect(failed).toHaveLength(1);
    expect(failed[0].severity).toBe(3);
    expect(Array.from(failed[0].aux)).toEqual([...aux]);

    g.board.ppu01.faults[fault] = false; // works again, but only a reset runs the check again
    const from = g.tms.length;
    const { seqCount } = g.send(tcSetMode(MODE.NOMINAL));
    const answer = g.waitFor((r) => r.tm.kind === 'reject' && r.tm.tcSeqCount === seqCount, 50 * MS, from);
    expect(answer?.tm).toMatchObject({ code: 7, failData: MODE.SAFE });
    g.run(2 * S);
    expect(spi).toHaveLength(1); // only READ_ID
    expect(nextHk(g)).toMatchObject({ mode: MODE.SAFE, ppuStatus: status, thrustCmdUn: 0, ppuErrors: 0 });
    expect(g.board.ppu01.outputUn).toBe(0);

    const ping = g.tms.length;
    g.send(tcPing());
    expect(g.waitFor((r) => r.tm.kind === 'alive', 100 * MS, ping)).toBeDefined();
  });
});
