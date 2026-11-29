// PPU-01 model against its datasheet (docs/devices/ppu01.md; section numbers in titles).

import { describe, expect, it } from 'vitest';
import { Ppu01, PPU01_FAULT, PPU01_STATUS, ppu01Crc8 } from '../../src/devices/ppu01';

const MS = 1e6;
const { THRUSTING, CMD_ERR, TIMED_OUT, FAULT } = PPU01_STATUS;

function setup() {
  const world = { nowNs: 0, airThrustUn: Infinity };
  const dev = new Ppu01({ nowNs: () => world.nowNs, airThrustUn: () => world.airThrustUn });
  const frame = (...mosi: number[]): number[] => {
    dev.select();
    const miso = mosi.map((b) => dev.transfer(b));
    dev.deselect();
    return miso;
  };
  const command = (value: number): number[] => {
    const c = [0x10, value >> 8, value & 0xff];
    return [...c, ppu01Crc8(c)];
  };
  const filler = [0, 0, 0, 0, 0, 0];
  const reply = (miso: number[]) => {
    expect(miso.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(miso[9]).toBe(ppu01Crc8(miso.slice(5, 9)));
    return { status: miso[5], fault: miso[6], meas: (miso[7] << 8) | miso[8] };
  };
  const set = (value: number) => reply(frame(...command(value), ...filler));
  /** Let time pass, sending the same setpoint every 100 ms, as the firmware does. */
  const hold = (value: number, ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      world.nowNs += 100 * MS;
      set(value);
    }
  };
  return { world, dev, frame, command, filler, reply, set, hold };
}

describe('PPU-01 model', () => {
  it('§2.1: CRC-8 check values, and all-0 and all-1 replies are invalid', () => {
    expect(ppu01Crc8(Array.from('123456789', (c) => c.charCodeAt(0)))).toBe(0xf7);
    expect(ppu01Crc8([0xbe, 0xef])).toBe(0x92);
    expect([ppu01Crc8([0, 0]), ppu01Crc8([0, 0, 0, 0])]).toEqual([0x81, 0xd7]);
    expect([ppu01Crc8([255, 255]), ppu01Crc8([255, 255, 255, 255])]).toEqual([0xac, 0x66]);
  });

  it('§2.2: READ_ID example', () => {
    const { frame } = setup();
    expect(frame(0x9f, 0, 0, 0, 0)).toEqual([0x00, 0x00, 0xb1, 0x01, 0xd5]);
  });

  it('§2.3: SET_THRUST example and the other setpoints', () => {
    const { frame, command, filler, hold } = setup();
    expect(command(0)).toEqual([0x10, 0x00, 0x00, 0xef]);
    expect(command(6000)).toEqual([0x10, 0x17, 0x70, 0xd7]);
    hold(2669, 500);
    expect(frame(0x10, 0x0a, 0x6d, 0xf6, ...filler)).toEqual([0, 0, 0, 0, 0, 0x01, 0x00, 0x0a, 0x6d, 0x55]);
  });

  it('§3.2: the air limits the thrust, MEAS and THRUSTING at once, and the ramp continues under it', () => {
    const { world, dev, set, hold } = setup();
    world.airThrustUn = 1500.4;
    set(3000);
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBeCloseTo(1000, 6); // below the limit: only the ramp
    set(3000);
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(1500.4);
    expect(set(3000)).toEqual({ status: THRUSTING, fault: 0, meas: 1500 });
    hold(3000, 200);
    world.airThrustUn = Infinity; // the ramp reached 3000 meanwhile
    expect(dev.outputUn).toBe(3000);
    world.airThrustUn = 0;
    expect(dev.outputUn).toBe(0);
    expect(set(3000)).toEqual({ status: 0, fault: 0, meas: 0 }); // not a fault
    world.airThrustUn = 5000; // above the output: no effect
    expect(set(3000)).toEqual({ status: THRUSTING, fault: 0, meas: 3000 });
  });

  it('§2: unknown opcodes are ignored, and extra bytes read 0x00', () => {
    const { world, dev, frame, command, filler } = setup();
    expect(frame(0x55, 0x9f, 0x10, 0, 0, 0, 0, 0)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(frame(0x9f, 0, 0, 0, 0, 0x10, 0)).toEqual([0, 0, 0xb1, 0x01, 0xd5, 0, 0]);
    expect(frame(...command(0), ...filler, 0x9f, 0, 0).slice(10)).toEqual([0, 0, 0]);
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(0);
  });

  it('§2: a frame cut before the checksum does nothing, after it the command is executed', () => {
    const { world, dev, frame, command } = setup();
    frame(...command(500).slice(0, 3));
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(0);
    frame(...command(500));
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(500);
  });

  it('§2.3: a wrong checksum or a setpoint above THRUST_MAX is rejected, and nothing changes', () => {
    const { world, dev, frame, command, filler, reply, set, hold } = setup();
    expect(set(6000).status & CMD_ERR).toBe(0);
    hold(1000, 700);
    expect(set(6001)).toEqual({ status: THRUSTING | CMD_ERR, fault: 0, meas: 1000 });
    const [op, h, l, crc] = command(3000);
    expect(reply(frame(op, h, l, crc ^ 1, ...filler)).status).toBe(THRUSTING | CMD_ERR);
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(1000);
    // Rejected commands did not restart the timeout, which began at the last accepted one.
    world.nowNs += 399 * MS;
    set(6001);
    expect(dev.outputUn).toBe(1000);
    world.nowNs += 1 * MS;
    expect(set(6001).status).toBe(THRUSTING | CMD_ERR | TIMED_OUT);
  });

  it('§3.1: no output and no timeout after power-on', () => {
    const { world, dev, frame, set } = setup();
    world.nowNs = 10_000 * MS;
    expect(dev.outputUn).toBe(0);
    frame(0x9f, 0, 0, 0, 0);
    expect(set(0)).toEqual({ status: 0, fault: 0, meas: 0 });
  });

  it('§3.2: the output ramps at 10 µN/ms, up and down; MEAS is the output before the command acts', () => {
    const { world, dev, set } = setup();
    expect(set(6000)).toEqual({ status: 0, fault: 0, meas: 0 });
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBeCloseTo(1000, 6);
    expect(set(6000)).toEqual({ status: THRUSTING, fault: 0, meas: 1000 });
    for (let i = 0; i < 5; i++) {
      world.nowNs += 100 * MS;
      set(6000);
    }
    expect(dev.outputUn).toBeCloseTo(6000, 6);
    world.nowNs += 100 * MS;
    expect(set(5500).meas).toBe(6000);
    world.nowNs += 20 * MS;
    expect(dev.outputUn).toBeCloseTo(5800, 6);
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(5500);
  });

  it('§3.3: without commands for 500 ms, the output ramps to 0; TIMED_OUT is shown once', () => {
    const { world, dev, frame, set, hold } = setup();
    hold(2000, 500);
    world.nowNs += 400 * MS;
    frame(0x9f, 0, 0, 0, 0); // READ_ID does not restart the timeout
    world.nowNs += 99 * MS;
    expect(dev.outputUn).toBe(2000);
    // The deadline falls inside this interval: the ramp starts there, not at the read.
    world.nowNs += 51 * MS;
    expect(dev.outputUn).toBeCloseTo(1500, 6);
    world.nowNs += 1000 * MS;
    expect(dev.outputUn).toBe(0);
    expect(set(100).status).toBe(TIMED_OUT);
    expect(set(100).status).toBe(0);
  });

  it('§3.4: a fault stops the output at once; thrust needs a new command afterwards', () => {
    const { world, dev, set, hold } = setup();
    hold(2000, 500);
    dev.setFault(PPU01_FAULT.OVERTEMPERATURE);
    expect(dev.outputUn).toBe(0);
    expect(set(2000)).toEqual({ status: FAULT, fault: 2, meas: 0 });
    hold(2000, 1000); // valid commands restart the timeout, but their setpoint is discarded
    expect(set(2000).status).toBe(FAULT);
    dev.setFault(PPU01_FAULT.NONE);
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(0);
    expect(set(2000)).toEqual({ status: 0, fault: 0, meas: 0 });
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBeCloseTo(1000, 6);
  });

  it('§6: disconnected, wrong identifier and corrupted replies', () => {
    const { world, dev, frame, command, filler } = setup();
    dev.faults.disconnected = true;
    expect(frame(0x9f, 0, 0, 0, 0)).toEqual([0, 0, 0, 0, 0]);
    expect(frame(...command(1000), ...filler)).toEqual(new Array(10).fill(0));
    world.nowNs += 50 * MS;
    expect(dev.outputUn).toBe(0);
    dev.faults.disconnected = false;

    dev.faults.wrongId = true;
    expect(frame(0x9f, 0, 0, 0, 0)).toEqual([0, 0, 0x00, 0x01, ppu01Crc8([0x00, 0x01])]);
    dev.faults.wrongId = false;

    dev.faults.corruptReply = true;
    expect(frame(0x9f, 0, 0, 0, 0)[4]).not.toBe(0xd5);
    const r = frame(...command(1000), ...filler);
    expect(r[9]).not.toBe(ppu01Crc8(r.slice(5, 9)));
    world.nowNs += 100 * MS;
    expect(dev.outputUn).toBe(1000); // the command was executed
  });
});
