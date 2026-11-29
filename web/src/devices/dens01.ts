// DENS-01 virtual intake density sensor. Datasheet: docs/devices/dens01.md (invented device).
//
// Samples are worked out when a read needs them, from the emulated time since EN was set,
// so the model needs no timers. Only the latest sample matters: older ones would have been
// replaced anyway (§3.2). It uses the density input at the time of the read.

import type { I2cDevice } from './i2c-bus';

export const DENS01_ADDRESS = 0x2a;
export const DENS01_ID = 0xd1;
export const DENS01_SAMPLE_NS = 50e6;
export const DENS01_FULL_SCALE = 0xffffff;

export const DENS01_REG = { WHO_AM_I: 0x00, REV_ID: 0x01, CTRL: 0x02, STATUS: 0x03, DENS_H: 0x04, DENS_L: 0x06 } as const;

const REV_ID = 0x01;
const CTRL_EN = 0x01;
const STATUS_DRDY = 0x01;
const STATUS_FAULT = 0x02;
const NOISE_RATIO = 0.001;
export const DENS01_NOISY_RATIO = 0.2;

/** Fault injection (§6). The page chooses them with Board.applyFaults(). */
export interface Dens01Faults {
  /** Do not acknowledge the address, as if unplugged. */
  nack: boolean;
  /** WHO_AM_I reads 0x00. */
  wrongId: boolean;
  /** FAULT = 1 in STATUS. */
  faultFlag: boolean;
  /** Every sample repeats the last one, or the first one after power-on. */
  stuck: boolean;
  /** Noise of ±20 % instead of ±0.1 %. */
  noisy: boolean;
  /** Every sample reads full scale. */
  outOfRange: boolean;
}

/** Seeded pseudo-random numbers in [0, 1) (mulberry32), so test runs are repeatable. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Dens01Options {
  /** Emulated time, ns. */
  nowNs: () => number;
  /** True density at the intake, pg/m³. */
  densityPgM3: () => number;
  seed?: number;
}

export class Dens01 implements I2cDevice {
  readonly faults: Dens01Faults = {
    nack: false, wrongId: false, faultFlag: false, stuck: false, noisy: false, outOfRange: false,
  };

  private readonly random: () => number;
  private pointer = 0;
  /** The next written byte is the register pointer, not data. */
  private expectPointer = false;
  /** Emulated time at which EN was set, or null in standby. */
  private enabledAtNs: number | null = null;
  /** Number of the latest sample since EN was set (0 = none yet). */
  private sampleIndex = 0;
  private sample = 0;
  /** There has been a sample since power-on. */
  private hasSample = false;
  private drdy = false;
  /** STATUS and DENS_H/M/L as latched when the device was last addressed for a read. */
  private latched: [number, number, number, number] = [0, 0, 0, 0];

  constructor(private readonly options: Dens01Options) {
    this.random = mulberry32(options.seed ?? 1);
  }

  connect(read: boolean): boolean {
    if (this.faults.nack) return false;
    this.expectPointer = !read;
    if (read) this.latch();
    return true;
  }

  writeByte(value: number): boolean {
    if (this.expectPointer) {
      this.expectPointer = false;
      this.pointer = value;
      return true;
    }
    if (this.pointer === DENS01_REG.CTRL) this.writeCtrl(value);
    this.advance();
    return true;
  }

  readByte(): number {
    const reg = this.pointer;
    this.advance();
    if (reg >= DENS01_REG.STATUS && reg <= DENS01_REG.DENS_L) {
      if (reg === DENS01_REG.DENS_L) this.drdy = false;
      return this.latched[reg - DENS01_REG.STATUS];
    }
    switch (reg) {
      case DENS01_REG.WHO_AM_I:
        return this.faults.wrongId ? 0x00 : DENS01_ID;
      case DENS01_REG.REV_ID:
        return REV_ID;
      case DENS01_REG.CTRL:
        return this.enabledAtNs === null ? 0 : CTRL_EN;
      default:
        return 0;
    }
  }

  stop(): void {
    this.expectPointer = false;
  }

  private advance(): void {
    this.pointer = (this.pointer + 1) & 0xff;
  }

  private writeCtrl(value: number): void {
    const enable = (value & CTRL_EN) !== 0;
    if (enable === (this.enabledAtNs !== null)) return;
    if (enable) {
      this.enabledAtNs = this.options.nowNs();
      this.sampleIndex = 0;
    } else {
      this.update(); // standby keeps the last sample
      this.enabledAtNs = null;
      this.drdy = false;
    }
  }

  /** Take the latest sample if a new one is ready. */
  private update(): void {
    if (this.enabledAtNs === null) return;
    const index = Math.floor((this.options.nowNs() - this.enabledAtNs) / DENS01_SAMPLE_NS);
    if (index <= this.sampleIndex) return;
    this.sampleIndex = index;
    if (!this.faults.stuck || !this.hasSample) this.sample = this.measure();
    this.hasSample = true;
    this.drdy = true;
  }

  private measure(): number {
    if (this.faults.outOfRange) return DENS01_FULL_SCALE;
    const density = this.options.densityPgM3();
    const amplitude = Math.max(1, density * (this.faults.noisy ? DENS01_NOISY_RATIO : NOISE_RATIO));
    const noisy = Math.round(density + (2 * this.random() - 1) * amplitude);
    return Math.min(DENS01_FULL_SCALE, Math.max(0, noisy));
  }

  private latch(): void {
    this.update();
    const status = (this.drdy ? STATUS_DRDY : 0) | (this.faults.faultFlag ? STATUS_FAULT : 0);
    this.latched = [status, (this.sample >> 16) & 0xff, (this.sample >> 8) & 0xff, this.sample & 0xff];
  }
}
