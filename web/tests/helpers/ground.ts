// Test ground segment: boots the real firmware (built by `make fw`) in rp2040js under
// Node and talks to it over UART0 with the TypeScript codec (web/src/link/).
// All times are emulated time, in nanoseconds since reset.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Board, DEFAULT_ENV, type BoardEnv } from '../../src/emu/board';
import { bootromB1 } from '../../src/emu/bootrom';
import { Machine } from '../../src/emu/machine';
import { Deframer } from '../../src/link/deframer';
import { decodeFrame, type DecodedPacket, type PacketError } from '../../src/link/packet';
import { decodeTm, TcSender, type TcBody, type Tm } from '../../src/link/tmtc';

const FIRMWARE_PATH = fileURLToPath(new URL('../../public/fw/firmware.bin', import.meta.url));
export const MS = 1e6;
export const S = 1e9;

export function loadFirmware(): Uint8Array {
  try {
    return new Uint8Array(readFileSync(FIRMWARE_PATH));
  } catch {
    throw new Error(`${FIRMWARE_PATH} not found: run "make fw" first`);
  }
}

export interface ReceivedTm {
  packet: DecodedPacket;
  tm: Tm;
  /** Emulated time at which the frame's delimiter left the firmware. */
  atNs: number;
}

export class Ground {
  readonly machine: Machine;
  /** Device inputs; change them while the firmware runs. */
  readonly env: BoardEnv = { ...DEFAULT_ENV };
  /** The virtual devices. Set faults before the first run() to have them at boot. */
  readonly board: Board;
  readonly tms: ReceivedTm[] = [];
  /** Frames from the firmware that did not decode, and over-long frames. */
  readonly badFrames: (PacketError | 'overflow')[] = [];
  private readonly deframer = new Deframer();
  private readonly sender = new TcSender();
  /** UART0 bytes after the last delimiter (a well-formed stream leaves none). */
  pendingBytes = 0;

  constructor(firmware: Uint8Array) {
    this.machine = new Machine(bootromB1, firmware, {
      onUartByte: (port, byte) => {
        if (port === 0) this.onByte(byte);
      },
    });
    this.board = new Board(this.machine, this.env);
  }

  private onByte(byte: number): void {
    this.pendingBytes = byte === 0 ? 0 : this.pendingBytes + 1;
    const ev = this.deframer.push(byte);
    if (ev.kind === 'overflow') this.badFrames.push('overflow');
    if (ev.kind !== 'frame') return;
    const r = decodeFrame(ev.frame, null);
    if (!r.ok) {
      this.badFrames.push(r.error);
      return;
    }
    this.tms.push({ packet: r.packet, tm: decodeTm(r.packet), atNs: this.machine.nanos });
  }

  get nanos(): number {
    return this.machine.nanos;
  }

  /** Run until an absolute emulated time. */
  runTo(ns: number): void {
    this.machine.runUntil(ns);
  }

  /** Run for a duration. */
  run(ns: number): void {
    this.machine.runUntil(this.nanos + ns);
  }

  /** Send a TC. Returns its sequence count and the time its last byte is received. */
  send(body: TcBody): { seqCount: number; lastByteNs: number } {
    const { seqCount, frame } = this.sender.frame(body);
    return { seqCount, lastByteNs: this.machine.uartRx(0, frame) };
  }

  /** Send raw bytes (for corrupted frames). Returns the time the last byte is received. */
  sendRaw(bytes: Uint8Array): number {
    return this.machine.uartRx(0, bytes);
  }

  /**
   * Run in 1 ms steps until a TM received at or after `sinceIndex` matches, or timeout.
   * Returns the TM or undefined.
   */
  waitFor(pred: (r: ReceivedTm) => boolean, timeoutNs: number, sinceIndex = 0): ReceivedTm | undefined {
    const end = this.nanos + timeoutNs;
    for (;;) {
      const found = this.tms.slice(sinceIndex).find(pred);
      if (found || this.nanos >= end) return found;
      this.runTo(Math.min(end, this.nanos + MS));
    }
  }

  hks(): (ReceivedTm & { tm: Extract<Tm, { kind: 'hk' }> })[] {
    return this.tms.filter((r): r is ReceivedTm & { tm: Extract<Tm, { kind: 'hk' }> } => r.tm.kind === 'hk');
  }
}
