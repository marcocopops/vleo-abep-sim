// Ground segment link endpoint (no DOM): turns the UART0 byte stream from the firmware
// into decoded TM, and TC bodies into numbered frames.

import { Deframer } from './deframer';
import { decodeFrame, type DecodedPacket, type PacketError } from './packet';
import { decodeTm, TcSender, type TcBody, type Tm } from './tmtc';

export interface GroundHandlers {
  onTm(packet: DecodedPacket, tm: Tm, frame: Uint8Array): void;
  onBadFrame(error: PacketError | 'overflow', frame: Uint8Array | null): void;
}

export class GroundLink {
  private deframer = new Deframer();
  private readonly sender = new TcSender();

  constructor(private readonly handlers: GroundHandlers) {}

  /** Bytes received from the firmware (UART0 TX). */
  receive(bytes: Uint8Array): void {
    for (const b of bytes) {
      const ev = this.deframer.push(b);
      if (ev.kind === 'overflow') {
        this.handlers.onBadFrame('overflow', null);
      } else if (ev.kind === 'frame') {
        const r = decodeFrame(ev.frame, null);
        if (r.ok) this.handlers.onTm(r.packet, decodeTm(r.packet), ev.frame);
        else this.handlers.onBadFrame(r.error, ev.frame);
      }
    }
  }

  /** Number and frame a TC. */
  frame(body: TcBody): { seqCount: number; frame: Uint8Array } {
    return this.sender.frame(body);
  }

  /** After a firmware reset: drop any partial frame. TC numbering continues. */
  reset(): void {
    this.deframer = new Deframer();
  }
}
