// SPI bus adapter, driven through rp2040js's SPI, SIO and IO registers, as firmware would
// drive it. Register offsets and bits: Pico SDK hardware/regs/spi.h, sio.h and io_bank0.h.

import { describe, expect, it } from 'vitest';
import type { SpiDevice, SpiTransaction } from '../../src/devices/spi-bus';
import { bootromB1 } from '../../src/emu/bootrom';
import { Machine } from '../../src/emu/machine';

const SSPCR0 = 0x00;
const SSPCR1 = 0x04;
const SSPDR = 0x08;
const SSPSR = 0x0c;
const CR0_8BIT = 0x07;
const CR0_SPO = 1 << 6;
const CR0_SPH = 1 << 7;
const CR1_SSE = 1 << 1;
const CR1_MS = 1 << 2;
const SR_RNE = 1 << 2;

const SIO_BASE = 0xd0000000;
const GPIO_OUT_SET = SIO_BASE + 0x014;
const GPIO_OUT_CLR = SIO_BASE + 0x018;
const GPIO_OE_SET = SIO_BASE + 0x024;
const IO_BANK0_BASE = 0x40014000;
const FUNC_SIO = 5;

const CSN = 17;

class RecordingDevice implements SpiDevice {
  readonly calls: string[] = [];
  select(): void {
    this.calls.push('select');
  }
  transfer(mosi: number): number {
    this.calls.push(`transfer ${mosi}`);
    return mosi ^ 0xff;
  }
  deselect(): void {
    this.calls.push('deselect');
  }
}

function setup({ cr0 = CR0_8BIT, cr1 = CR1_SSE } = {}) {
  const machine = new Machine(bootromB1, new Uint8Array(0));
  const { mcu } = machine;
  const spi = mcu.spi[0];
  const device = new RecordingDevice();
  const log: SpiTransaction[] = [];
  machine.spi0.attach(mcu.gpio[CSN], device);
  machine.spi0.onTransaction = (t) => log.push(t);
  spi.writeUint32(SSPCR0, cr0);
  spi.writeUint32(SSPCR1, cr1);
  const csn = (high: boolean) => mcu.writeUint32(high ? GPIO_OUT_SET : GPIO_OUT_CLR, 1 << CSN);
  /** CSn as hal_spi_init() sets it up: high before it becomes an output. */
  const initCsn = () => {
    mcu.writeUint32(IO_BANK0_BASE + CSN * 8 + 4, FUNC_SIO);
    csn(true);
    mcu.writeUint32(GPIO_OE_SET, 1 << CSN);
  };
  const exchange = (value: number): number => {
    spi.writeUint32(SSPDR, value);
    expect(spi.readUint32(SSPSR) & SR_RNE).toBe(SR_RNE);
    return spi.readUint32(SSPDR);
  };
  return { mcu, device, log, csn, initCsn, exchange };
}

describe('SPI bus adapter', () => {
  it('frames the bytes with CSn and exchanges them in both directions', () => {
    const { device, log, csn, initCsn, exchange } = setup();
    initCsn();
    csn(false);
    expect([exchange(0x10), exchange(0xa5)]).toEqual([0xef, 0x5a]);
    expect(log).toEqual([]); // not finished yet
    csn(true);
    csn(false);
    exchange(0x01);
    csn(true);
    expect(device.calls).toEqual([
      'select', 'transfer 16', 'transfer 165', 'deselect',
      'select', 'transfer 1', 'deselect',
    ]);
    expect(log).toMatchObject([
      { mosi: [0x10, 0xa5], miso: [0xef, 0x5a] },
      { mosi: [0x01], miso: [0xfe] },
    ]);
  });

  it('reads 0x00 when no device is selected', () => {
    const { device, log, initCsn, exchange } = setup();
    initCsn();
    expect(exchange(0x9f)).toBe(0);
    expect(device.calls).toEqual([]);
    expect(log).toEqual([]);
  });

  it('a pin that is not driven does not select the device', () => {
    const { mcu, device, csn, exchange } = setup();
    expect(exchange(0x9f)).toBe(0); // reset state: pull-down, not driven
    mcu.writeUint32(IO_BANK0_BASE + CSN * 8 + 4, FUNC_SIO);
    csn(false); // the output value is 0, but the output is not enabled
    expect(exchange(0x9f)).toBe(0);
    expect(device.calls).toEqual([]);
  });

  it('setting CSn high before enabling the output never selects the device', () => {
    const { device, initCsn } = setup();
    initCsn();
    expect(device.calls).toEqual([]);
  });

  it('enabling the output while its value is 0 selects the device', () => {
    const { mcu, device } = setup();
    mcu.writeUint32(IO_BANK0_BASE + CSN * 8 + 4, FUNC_SIO);
    mcu.writeUint32(GPIO_OE_SET, 1 << CSN);
    expect(device.calls).toEqual(['select']);
  });

  it.each([
    { name: 'mode 1', cr0: CR0_8BIT | CR0_SPH, cr1: CR1_SSE },
    { name: 'mode 2', cr0: CR0_8BIT | CR0_SPO, cr1: CR1_SSE },
    { name: 'mode 3', cr0: CR0_8BIT | CR0_SPO | CR0_SPH, cr1: CR1_SSE },
    { name: '16-bit frames', cr0: 0x0f, cr1: CR1_SSE },
    { name: 'SPI disabled', cr0: CR0_8BIT, cr1: 0 },
    { name: 'peripheral mode (MS is in SSPCR1)', cr0: CR0_8BIT, cr1: CR1_SSE | CR1_MS },
  ])('the device does not respond: $name', ({ cr0, cr1 }) => {
    const { device, log, csn, initCsn, exchange } = setup({ cr0, cr1 });
    initCsn();
    csn(false);
    expect(exchange(0x9f)).toBe(0);
    csn(true);
    expect(device.calls).toEqual(['select', 'deselect']);
    expect(log).toMatchObject([{ mosi: [0x9f], miso: [0] }]);
  });
});
