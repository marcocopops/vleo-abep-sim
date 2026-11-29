// DENS-01 model against its datasheet (docs/devices/dens01.md; section numbers in titles).

import { describe, expect, it } from 'vitest';
import { Dens01, DENS01_FULL_SCALE, DENS01_NOISY_RATIO, DENS01_REG } from '../../src/devices/dens01';

const MS = 1e6;

function setup(density = 200_000, seed?: number) {
  const world = { nowNs: 0, density };
  const dev = new Dens01({ nowNs: () => world.nowNs, densityPgM3: () => world.density, seed });
  const write = (reg: number, ...data: number[]) => {
    expect(dev.connect(false)).toBe(true);
    for (const b of [reg, ...data]) expect(dev.writeByte(b)).toBe(true);
    dev.stop();
  };
  /** Pointer write, repeated START, then n reads. */
  const read = (reg: number, n: number): number[] => {
    dev.connect(false);
    dev.writeByte(reg);
    dev.connect(true);
    const out = Array.from({ length: n }, () => dev.readByte());
    dev.stop();
    return out;
  };
  const burst = () => {
    const [status, h, m, l] = read(DENS01_REG.STATUS, 4);
    return { status, density: (h << 16) | (m << 8) | l };
  };
  const enable = () => write(DENS01_REG.CTRL, 0x01);
  return { world, dev, write, read, burst, enable };
}

describe('DENS-01 model', () => {
  it('§3: reset values, and unmapped registers read as 0', () => {
    const { read } = setup();
    expect(read(0x00, 8)).toEqual([0xd1, 0x01, 0, 0, 0, 0, 0, 0]);
    expect(read(0x80, 1)).toEqual([0]);
  });

  it('§2: the pointer auto-increments, wraps from 0xFF to 0x00, and is kept between transfers', () => {
    const { dev, read } = setup();
    expect(read(0xff, 3)).toEqual([0, 0xd1, 0x01]);
    dev.connect(true); // read without writing the pointer: continues at CTRL (0x02)
    expect(dev.readByte()).toBe(0);
    dev.stop();
    read(0x00, 1);
    dev.connect(true);
    expect(dev.readByte()).toBe(0x01); // REV_ID
  });

  it('§2, §3: read-only and reserved bits ignore writes; writes auto-increment', () => {
    const { write, read } = setup();
    write(0x00, 0x55, 0x66, 0xff, 0x77); // WHO_AM_I, REV_ID, CTRL, STATUS
    expect(read(0x00, 4)).toEqual([0xd1, 0x01, 0x01, 0]); // only EN is stored; no sample yet
  });

  it('§3.2: standby never sets DRDY', () => {
    const { world, burst } = setup();
    world.nowNs = 1000 * MS;
    expect(burst()).toEqual({ status: 0, density: 0 });
  });

  it('§3.2: first sample 50 ms after EN, then one every 50 ms; reading DENS_L clears DRDY', () => {
    const { world, enable, read, burst } = setup();
    world.nowNs = 7 * MS;
    enable();
    world.nowNs = 56.9 * MS;
    expect(burst().status).toBe(0);
    world.nowNs = 57 * MS;
    expect(read(DENS01_REG.STATUS, 3)[0]).toBe(1); // up to DENS_M: DRDY stays set
    expect(burst().status).toBe(1);
    expect(burst().status).toBe(0);
    world.nowNs = 107 * MS;
    expect(burst().status).toBe(1);
  });

  it('§3.2: writing EN again does not restart; standby clears DRDY and keeps the sample', () => {
    const { world, enable, write, burst } = setup();
    enable();
    world.nowNs = 40 * MS;
    enable();
    world.nowNs = 50 * MS;
    write(DENS01_REG.CTRL, 0x00);
    const { status, density } = burst();
    expect(status).toBe(0);
    expect(Math.abs(density - 200_000)).toBeLessThanOrEqual(200);
  });

  it('§3.3: one read transfer is coherent even if a new sample arrives during it', () => {
    const { world, dev, enable, burst } = setup(0x00ffff);
    enable();
    world.nowNs = 50 * MS;
    dev.connect(false);
    dev.writeByte(DENS01_REG.STATUS);
    dev.connect(true);
    const first = [dev.readByte(), dev.readByte()];
    world.nowNs = 100 * MS;
    world.density = 0x800000;
    const rest = [dev.readByte(), dev.readByte()];
    dev.stop();
    expect(first[0]).toBe(1);
    const value = (first[1] << 16) | (rest[0] << 8) | rest[1];
    expect(Math.abs(value - 0x00ffff)).toBeLessThanOrEqual(67);
    // The sample that arrived meanwhile is not lost.
    const next = burst();
    expect(next.status).toBe(1);
    expect(Math.abs(next.density - 0x800000)).toBeLessThanOrEqual(8390);
  });

  it.each([1_000, 200_000, 10_000_000])('§3.4: noise stays within ±0.1 %% and varies (%i pg/m³)', (density) => {
    const { world, enable, burst } = setup(density);
    enable();
    const seen = new Set<number>();
    for (let i = 1; i <= 200; i++) {
      world.nowNs = i * 50 * MS;
      const s = burst();
      expect(s.status).toBe(1);
      expect(Math.abs(s.density - density)).toBeLessThanOrEqual(Math.max(1, density * 0.001));
      seen.add(s.density);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('§3.1: the output stops at full scale and at 0', () => {
    const { world, enable, burst } = setup(2 * DENS01_FULL_SCALE);
    enable();
    world.nowNs = 50 * MS;
    expect(burst().density).toBe(DENS01_FULL_SCALE);
    world.density = -1000;
    world.nowNs = 100 * MS;
    expect(burst().density).toBe(0);
  });

  it('§6: the same seed gives the same samples', () => {
    const run = (seed: number) => {
      const { world, enable, burst } = setup(200_000, seed);
      enable();
      return [1, 2, 3, 4, 5].map((i) => {
        world.nowNs = i * 50 * MS;
        return burst().density;
      });
    };
    expect(run(42)).toEqual(run(42));
    expect(run(42)).not.toEqual(run(43));
  });

  it('§6: faults (NACK, wrong ID, FAULT flag)', () => {
    const { dev, read, burst } = setup();
    dev.faults.wrongId = true;
    expect(read(DENS01_REG.WHO_AM_I, 1)).toEqual([0x00]);
    dev.faults.faultFlag = true;
    expect(burst().status & 0x02).toBe(0x02);
    dev.faults.nack = true;
    expect(dev.connect(false)).toBe(false);
    expect(dev.connect(true)).toBe(false);
  });

  it('§6: stuck repeats the last sample, with DRDY still working, and recovers', () => {
    const { world, dev, enable, burst } = setup();
    enable();
    world.nowNs = 50 * MS;
    const { density: last } = burst();
    dev.faults.stuck = true;
    world.density = 400_000;
    for (let i = 2; i <= 20; i++) {
      world.nowNs = i * 50 * MS;
      expect(burst()).toEqual({ status: 1, density: last });
      expect(burst().status).toBe(0); // read: no new sample yet
    }
    dev.faults.stuck = false;
    world.nowNs += 50 * MS;
    expect(Math.abs(burst().density - 400_000)).toBeLessThanOrEqual(400);
  });

  it('§6: stuck from power-on repeats the first sample, also after standby', () => {
    const { world, dev, enable, write, burst } = setup();
    dev.faults.stuck = true;
    enable();
    world.nowNs = 50 * MS;
    const first = burst();
    expect(first.status).toBe(1);
    expect(Math.abs(first.density - 200_000)).toBeLessThanOrEqual(200);
    world.density = 400_000;
    world.nowNs = 100 * MS;
    expect(burst()).toEqual(first);
    write(DENS01_REG.CTRL, 0x00);
    enable();
    world.nowNs = 200 * MS;
    expect(burst()).toEqual(first);
  });

  it('§6: noisy samples use the ±20 % range, centred on the true value', () => {
    const { world, dev, enable, burst } = setup();
    dev.faults.noisy = true;
    enable();
    const values: number[] = [];
    for (let i = 1; i <= 1000; i++) {
      world.nowNs = i * 50 * MS;
      values.push(burst().density / 200_000 - 1);
    }
    expect(Math.max(...values)).toBeLessThanOrEqual(DENS01_NOISY_RATIO);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(-DENS01_NOISY_RATIO);
    expect(Math.max(...values)).toBeGreaterThan(0.9 * DENS01_NOISY_RATIO);
    expect(Math.min(...values)).toBeLessThan(-0.9 * DENS01_NOISY_RATIO);
    // Uniform noise: the mean of 1000 samples has a standard deviation of 0.37 %.
    expect(Math.abs(values.reduce((a, b) => a + b) / values.length)).toBeLessThan(0.015);
  });

  it('§6: out of range reads full scale', () => {
    const { world, dev, enable, burst } = setup();
    dev.faults.outOfRange = true;
    enable();
    world.nowNs = 50 * MS;
    expect(burst()).toEqual({ status: 1, density: DENS01_FULL_SCALE });
    dev.faults.outOfRange = false;
    world.nowNs = 100 * MS;
    expect(Math.abs(burst().density - 200_000)).toBeLessThanOrEqual(200);
  });
});
