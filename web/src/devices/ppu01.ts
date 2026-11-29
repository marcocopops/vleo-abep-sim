// PPU-01 virtual thruster power processing unit. Datasheet: docs/devices/ppu01.md
// (invented device).
//
// The output and the command timeout are worked out from the emulated time when they are
// needed, so the model needs no timers.

import type { SpiDevice } from './spi-bus';

export const PPU01_ID = 0xb1;
export const PPU01_REV = 0x01;
export const PPU01_OP = { SET_THRUST: 0x10, READ_ID: 0x9f } as const;
export const PPU01_STATUS = { THRUSTING: 0x01, CMD_ERR: 0x02, TIMED_OUT: 0x04, FAULT: 0x80 } as const;
export const PPU01_FAULT = { NONE: 0, OVERCURRENT: 1, OVERTEMPERATURE: 2, UNDERVOLTAGE: 3 } as const;
/** THRUST_MAX, µN. */
export const PPU01_THRUST_MAX = 6000;
/** 10 µN per ms. */
export const PPU01_SLEW_UN_PER_NS = 10 / 1e6;
export const PPU01_TIMEOUT_NS = 500e6;

/** CRC-8/NRSC-5 (§2.1): polynomial 0x31, initial value 0xFF, not reflected, no final XOR. */
export function ppu01Crc8(bytes: ArrayLike<number>): number {
  let crc = 0xff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x31) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

/** Fault injection (§6). The page chooses them with Board.applyFaults(). */
export interface Ppu01Faults {
  /** Not connected: no reply, and commands have no effect. */
  disconnected: boolean;
  /** ID reads 0x00, with a correct checksum. */
  wrongId: boolean;
  /** The checksum of every reply is wrong. Commands are still executed. */
  corruptReply: boolean;
}

export interface Ppu01Options {
  /** Emulated time, ns. */
  nowNs: () => number;
  /** The most thrust that the collected air allows, µN (§3.2). Default: no limit. */
  airThrustUn?: () => number;
}

export class Ppu01 implements SpiDevice {
  readonly faults: Ppu01Faults = { disconnected: false, wrongId: false, corruptReply: false };

  private fault = 0;
  private setpoint = 0;
  /** Ramped output at `updatedNs`, µN, not rounded and before the air limit. */
  private output = 0;
  private updatedNs = 0;
  /** When the command timeout expires, or null when it is not running. */
  private deadlineNs: number | null = null;
  private timedOut = false;

  /** Bytes received in this frame. */
  private received: number[] = [];
  /** Reply bytes, and the position in the frame of the first one. */
  private reply: number[] = [];
  private replyAt = 0;

  constructor(private readonly options: Ppu01Options) {}

  /** Thrust being produced, µN (§3.2). */
  get outputUn(): number {
    this.update();
    return this.thrust();
  }

  /** Start or end (0) an internal fault (§3.4). */
  setFault(code: number): void {
    this.update();
    this.fault = code;
    if (code !== 0) {
      this.setpoint = 0;
      this.output = 0;
    }
  }

  select(): void {
    this.received = [];
    this.reply = [];
    this.replyAt = 0;
  }

  transfer(mosi: number): number {
    if (this.faults.disconnected) return 0;
    const index = this.received.length;
    // Full duplex: this byte goes out while `mosi` comes in, so it cannot depend on it.
    const miso = this.reply[index - this.replyAt] ?? 0;
    this.received.push(mosi);
    if (index === 0 && mosi === PPU01_OP.READ_ID) {
      this.setReply(2, [this.faults.wrongId ? 0 : PPU01_ID, PPU01_REV]);
    } else if (index === 3 && this.received[0] === PPU01_OP.SET_THRUST) {
      this.setThrust();
    }
    return miso;
  }

  deselect(): void {
    this.received = [];
    this.reply = [];
  }

  private setReply(at: number, body: number[]): void {
    const crc = ppu01Crc8(body);
    this.replyAt = at;
    this.reply = [...body, this.faults.corruptReply ? crc ^ 0x01 : crc];
  }

  /** The command checksum of SET_THRUST has arrived (§2.3). */
  private setThrust(): void {
    this.update();
    const [, high, low, crc] = this.received;
    const value = (high << 8) | low;
    const accepted = ppu01Crc8(this.received.slice(0, 3)) === crc && value <= PPU01_THRUST_MAX;
    if (accepted) {
      this.setpoint = this.fault === 0 ? value : 0;
      this.deadlineNs = this.options.nowNs() + PPU01_TIMEOUT_NS;
    }
    const thrust = this.thrust();
    const meas = Math.round(thrust);
    const status =
      (thrust > 0 ? PPU01_STATUS.THRUSTING : 0) |
      (accepted ? 0 : PPU01_STATUS.CMD_ERR) |
      (this.timedOut ? PPU01_STATUS.TIMED_OUT : 0) |
      (this.fault !== 0 ? PPU01_STATUS.FAULT : 0);
    this.setReply(5, [status, this.fault, meas >> 8, meas & 0xff]);
    // The reply to the next accepted command still shows the timeout (§2.4).
    if (accepted) this.timedOut = false;
  }

  /** The ramped output, limited by the air. */
  private thrust(): number {
    return Math.min(this.output, Math.max(0, this.options.airThrustUn?.() ?? Infinity));
  }

  /** Bring the output and the timeout up to the current time. */
  private update(): void {
    const now = this.options.nowNs();
    if (this.deadlineNs !== null && now >= this.deadlineNs) {
      this.ramp(this.deadlineNs); // towards the old setpoint, until the timeout expired
      this.setpoint = 0;
      this.timedOut = true;
      this.deadlineNs = null;
    }
    this.ramp(now);
  }

  private ramp(toNs: number): void {
    const maxChange = (toNs - this.updatedNs) * PPU01_SLEW_UN_PER_NS;
    const change = this.setpoint - this.output;
    this.output += Math.max(-maxChange, Math.min(maxChange, change));
    this.updatedNs = toNs;
  }
}
