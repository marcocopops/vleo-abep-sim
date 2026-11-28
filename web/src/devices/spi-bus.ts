// Virtual SPI bus: connects rp2040js's SPI controller to one virtual device per chip select.
//
// rp2040js facts this relies on (v1.4.3):
// - Each frame written to SSPDR calls onTransmit(value), finished by completeTransmit(rx).
//   There is no bus timing, and SSE and MS are not checked (dist/esm/peripherals/spi.js).
// - The SPI block has no chip select. CSn is a GPIO driven by software, and each change of
//   the pin calls its listeners (dist/esm/gpio-pin.js, dist/esm/sio.js).
// - spiMode swaps modes 2 and 3. Only mode 0 is used here (docs/emulator-support.md).
// - masterMode looks for MS in SSPCR0 instead of SSPCR1, where it is part of the frame size:
//   it is always false with 8-bit frames. SSPCR1 is read directly instead.

import { GPIOPinState, type GPIOPin, type RP2040 } from 'rp2040js';

/** Control register 1 and its MS bit: 1 = peripheral (slave) (Pico SDK hardware/regs/spi.h). */
const SSPCR1 = 0x04;
const CR1_MS = 1 << 2;

/** The SPI controller class, which rp2040js does not export. */
type RPSPI = RP2040['spi'][number];

export interface SpiDevice {
  /** CSn went low: a new frame starts. */
  select(): void;
  /** One byte in each direction. The returned byte is sent while `mosi` is received. */
  transfer(mosi: number): number;
  /** CSn went high: the frame is over. */
  deselect(): void;
}

/** One frame: everything exchanged while CSn was low. */
export interface SpiTransaction {
  /** Emulated time (ns) at which CSn went low. */
  atNs: number;
  mosi: number[];
  miso: number[];
}

interface Slot {
  device: SpiDevice;
  selected: boolean;
  current: SpiTransaction | null;
}

export class SpiBus {
  /** Called at the end of each frame (used by tests; the bus monitor comes at M10). */
  onTransaction?: (t: SpiTransaction) => void;

  private readonly slots: Slot[] = [];

  constructor(
    private readonly spi: RPSPI,
    private readonly nowNs: () => number,
  ) {
    spi.onTransmit = (value) => spi.completeTransmit(this.transfer(value));
  }

  /** Connect a device (mode 0, 8 bits) whose chip select, active low, is `csn`. */
  attach(csn: GPIOPin, device: SpiDevice): void {
    const slot: Slot = { device, selected: false, current: null };
    this.slots.push(slot);
    const update = (state: GPIOPinState): void => {
      // Only a driven low selects the device: an external pull-up, which rp2040js does not
      // model, keeps CSn high when the pin is not driven (docs/devices/ppu01.md §1).
      const selected = state === GPIOPinState.Low;
      if (selected === slot.selected) return;
      slot.selected = selected;
      if (selected) {
        slot.current = { atNs: this.nowNs(), mosi: [], miso: [] };
        device.select();
      } else {
        const t = slot.current;
        slot.current = null;
        device.deselect();
        if (t) this.onTransaction?.(t);
      }
    };
    csn.addListener(update);
    update(csn.value);
  }

  /** The settings that the devices need. With any other, they would receive garbage. */
  private get configured(): boolean {
    const { spi } = this;
    const controller = (spi.readUint32(SSPCR1) & CR1_MS) === 0;
    return spi.enabled && controller && spi.spiMode === 0 && spi.dataBits === 8;
  }

  private transfer(mosi: number): number {
    // Nothing drives MISO: the RP2040's pull-down, on by default, makes every bit read as 0.
    let miso = 0;
    for (const slot of this.slots) {
      if (!slot.selected) continue;
      const out = this.configured ? slot.device.transfer(mosi) & 0xff : 0;
      slot.current?.mosi.push(mosi);
      slot.current?.miso.push(out);
      miso |= out;
    }
    return miso;
  }
}
