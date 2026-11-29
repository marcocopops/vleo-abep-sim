// Virtual I2C bus: connects rp2040js's I2C controller to virtual devices, by 7-bit address.
//
// rp2040js facts this relies on (v1.4.3, dist/esm/peripherals/i2c.js):
// - Each step is a callback (onStart, onConnect, onWriteByte, onReadByte, onStop) that the
//   host finishes by calling the matching complete…() method. Completing it inside the
//   callback makes the controller run its next command at once, so callbacks nest. Our own
//   state must therefore be up to date before each complete…() call.
// - There is no bus timing: a whole transfer takes no emulated time.
// - onStart(repeated) is not reliable: `repeated` follows the RESTART bit of the command,
//   which the SDK also sets on the first byte after a failed no-STOP write, when the bus
//   is idle. It is not used here.
// - After an address NACK, TX_EMPTY is never set (see nackAddress below).

import { I2CMode, type RPI2C } from 'rp2040js';

/** TX_EMPTY in IC_RAW_INTR_STAT (Pico SDK hardware/regs/i2c.h). */
const TX_EMPTY = 1 << 4;

export interface I2cDevice {
  /** Addressed, after a START or repeated START. Return true to acknowledge (ACK). */
  connect(read: boolean): boolean;
  /** A byte written by the controller. Return true to acknowledge it. */
  writeByte(value: number): boolean;
  /** The next byte to send to the controller. */
  readByte(): number;
  /** End of the transfer (STOP). Not called between the two halves of a write-then-read. */
  stop(): void;
}

/** One message on the bus: from a START or repeated START to the next one, or to STOP. */
export interface I2cTransaction {
  /** Emulated time (ns) at which the device was addressed. */
  atNs: number;
  address: number;
  read: boolean;
  /** Whether the address was acknowledged. */
  addressAck: boolean;
  /** Data bytes, including a last written byte that was not acknowledged. */
  bytes: number[];
  /** False if a written data byte was not acknowledged. */
  dataAck: boolean;
}

export class I2cBus {
  /** Called at the end of each message (used by tests; the bus monitor comes at M10). */
  onTransaction?: (t: I2cTransaction) => void;

  private readonly devices = new Map<number, I2cDevice>();
  /** The device that acknowledged its address and has not seen a STOP yet. */
  private active: I2cDevice | null = null;
  private current: I2cTransaction | null = null;
  private hung = false;
  /** The address phase that is waiting for the bus to stop hanging. */
  private waiting: { address: number; read: boolean } | null = null;

  constructor(
    private readonly i2c: RPI2C,
    private readonly nowNs: () => number,
  ) {
    i2c.onStart = () => {
      this.endMessage();
      i2c.completeStart();
    };
    i2c.onConnect = (address, mode) => this.connect(address, mode === I2CMode.Read);
    i2c.onWriteByte = (value) => {
      const ack = this.active?.writeByte(value) ?? false;
      if (this.current) {
        this.current.bytes.push(value);
        this.current.dataAck = ack;
      }
      i2c.completeWrite(ack);
    };
    i2c.onReadByte = () => {
      // Nothing drives the line: the pull-ups make every bit read as 1.
      const value = this.active?.readByte() ?? 0xff;
      this.current?.bytes.push(value);
      i2c.completeRead(value);
    };
    i2c.onStop = () => {
      this.endMessage();
      const device = this.active;
      this.active = null;
      device?.stop();
      i2c.completeStop();
    };
  }

  attach(address: number, device: I2cDevice): void {
    if (this.devices.has(address)) {
      throw new Error(`I2C address 0x${address.toString(16)} is already in use`);
    }
    this.devices.set(address, device);
  }

  /**
   * Hang the bus: address phases do not finish, as if a device held SCL low (endless clock
   * stretching). When it ends, the waiting address phase finishes. Only used by tests.
   */
  setHung(hung: boolean): void {
    this.hung = hung;
    const waiting = this.waiting;
    if (hung || !waiting) return;
    this.waiting = null;
    this.connect(waiting.address, waiting.read);
  }

  private connect(address: number, read: boolean): void {
    if (this.hung) {
      this.waiting = { address, read };
      return;
    }
    const device = this.devices.get(address);
    const ack = device?.connect(read) ?? false;
    this.active = ack && device ? device : null;
    this.current = { atNs: this.nowNs(), address, read, addressAck: ack, bytes: [], dataAck: true };
    if (ack) this.i2c.completeConnect(true);
    else this.nackAddress();
  }

  /**
   * NACK the address, then set TX_EMPTY, which rp2040js leaves at 0.
   *
   * The Pico SDK waits for TX_EMPTY after each written byte and only then looks for an abort
   * (hardware_i2c/i2c.c, i2c_write_blocking_internal). Without this, a write to a missing
   * device never returns, or with a timeout reports a timeout instead of a NACK, and the
   * stale abort makes the next good write fail. Reproduced on 2026-11-28; details and the
   * reasoning about the real chip are in docs/emulator-support.md.
   */
  private nackAddress(): void {
    this.i2c.completeConnect(false); // aborts: empties the TX FIFO and sends STOP
    this.i2c.intRaw |= TX_EMPTY;
    this.i2c.checkInterrupts();
  }

  private endMessage(): void {
    const t = this.current;
    this.current = null;
    if (t) this.onTransaction?.(t);
  }
}
