// Splits a received byte stream into COBS frames at each 0x00 (docs/icd-tmtc.md §3,
// FR-1 and FR-3). Mirror of fw/src/services/deframer.c.

import { cobsMaxEncodedLen } from './cobs';
import { PKT_MAX_LEN } from './packet';

/** Longest frame accepted, delimiter excluded: 258 bytes. */
export const DEFRAMER_MAX_FRAME = cobsMaxEncodedLen(PKT_MAX_LEN);

export type DeframerEvent =
  | { kind: 'none' }
  | { kind: 'frame'; frame: Uint8Array }
  | { kind: 'overflow' };

const NONE: DeframerEvent = { kind: 'none' };

export class Deframer {
  private buf = new Uint8Array(DEFRAMER_MAX_FRAME);
  private len = 0;
  private overflow = false;

  push(byte: number): DeframerEvent {
    if (byte === 0) {
      const { len, overflow } = this;
      this.len = 0;
      this.overflow = false;
      if (overflow || len === 0) return NONE;
      return { kind: 'frame', frame: this.buf.slice(0, len) };
    }
    if (this.overflow) return NONE;
    if (this.len >= DEFRAMER_MAX_FRAME) {
      this.overflow = true;
      return { kind: 'overflow' };
    }
    this.buf[this.len++] = byte;
    return NONE;
  }
}
