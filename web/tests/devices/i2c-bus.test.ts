// I2C bus adapter, driven through rp2040js's I2C registers, as firmware would drive it.
// Register offsets and bits: Pico SDK hardware/regs/i2c.h.

import { describe, expect, it } from 'vitest';
import type { I2cDevice, I2cTransaction } from '../../src/devices/i2c-bus';
import { bootromB1 } from '../../src/emu/bootrom';
import { Machine } from '../../src/emu/machine';

const IC_TAR = 0x04;
const IC_DATA_CMD = 0x10;
const IC_RAW_INTR_STAT = 0x34;
const IC_ENABLE = 0x6c;
const IC_TX_ABRT_SOURCE = 0x80;
const CMD_READ = 1 << 8;
const CMD_STOP = 1 << 9;
const CMD_RESTART = 1 << 10;
const TX_EMPTY = 1 << 4;
const TX_ABRT = 1 << 6;

class RecordingDevice implements I2cDevice {
  readonly calls: string[] = [];
  ackData = true;
  connect(read: boolean): boolean {
    this.calls.push(read ? 'connect read' : 'connect write');
    return true;
  }
  writeByte(value: number): boolean {
    this.calls.push(`write ${value}`);
    return this.ackData;
  }
  readByte(): number {
    this.calls.push('read');
    return 0x5a;
  }
  stop(): void {
    this.calls.push('stop');
  }
}

function setup() {
  const machine = new Machine(bootromB1, new Uint8Array(0));
  const i2c = machine.mcu.i2c[0];
  const device = new RecordingDevice();
  const log: I2cTransaction[] = [];
  machine.i2c0.attach(0x2b, device);
  machine.i2c0.onTransaction = (t) => log.push(t);
  const target = (address: number) => {
    i2c.writeUint32(IC_ENABLE, 0);
    i2c.writeUint32(IC_TAR, address);
    i2c.writeUint32(IC_ENABLE, 1);
  };
  return { machine, i2c, device, log, target };
}

describe('I2C bus adapter', () => {
  it('sets TX_EMPTY after an address NACK, with the abort reason (rp2040js gap)', () => {
    const { i2c, log, target } = setup();
    target(0x2a); // nothing there
    i2c.writeUint32(IC_DATA_CMD, 0x03);
    const raw = i2c.readUint32(IC_RAW_INTR_STAT);
    expect(raw & TX_ABRT).toBe(TX_ABRT);
    expect(raw & TX_EMPTY).toBe(TX_EMPTY);
    expect(i2c.readUint32(IC_TX_ABRT_SOURCE) & 0x1ff).toBe(1); // ABRT_7B_ADDR_NOACK
    expect(log).toMatchObject([{ address: 0x2a, read: false, addressAck: false, bytes: [] }]);
  });

  it('carries a write, a repeated START and a read to one device, with a single STOP', () => {
    const { i2c, device, log, target } = setup();
    target(0x2b);
    i2c.writeUint32(IC_DATA_CMD, 0x03);
    target(0x2b); // the SDK does this between the two halves
    i2c.writeUint32(IC_DATA_CMD, CMD_READ | CMD_RESTART);
    i2c.writeUint32(IC_DATA_CMD, CMD_READ | CMD_STOP);
    expect(device.calls).toEqual(['connect write', 'write 3', 'connect read', 'read', 'read', 'stop']);
    expect(log).toMatchObject([
      { address: 0x2b, read: false, addressAck: true, bytes: [0x03], dataAck: true },
      { address: 0x2b, read: true, addressAck: true, bytes: [0x5a, 0x5a] },
    ]);
  });

  it('accepts a RESTART bit on an idle bus (SDK behaviour after a failed no-STOP write)', () => {
    const { i2c, device, target } = setup();
    target(0x2b);
    i2c.writeUint32(IC_DATA_CMD, 0x07 | CMD_RESTART | CMD_STOP);
    expect(device.calls).toEqual(['connect write', 'write 7', 'stop']);
  });

  it('reports a data NACK', () => {
    const { i2c, device, log, target } = setup();
    device.ackData = false;
    target(0x2b);
    i2c.writeUint32(IC_DATA_CMD, 0x03);
    expect(i2c.readUint32(IC_RAW_INTR_STAT) & (TX_ABRT | TX_EMPTY)).toBe(TX_ABRT | TX_EMPTY);
    expect(log).toMatchObject([{ addressAck: true, bytes: [0x03], dataAck: false }]);
    expect(device.calls.at(-1)).toBe('stop');
  });

  it('refuses two devices at the same address', () => {
    const { machine } = setup();
    expect(() => machine.i2c0.attach(0x2b, new RecordingDevice())).toThrow(/0x2b/);
  });
});
