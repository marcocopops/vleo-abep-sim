// TM/TC packet codec (docs/icd-tmtc.md §4). Mirror of fw/src/services/packet.c.
// Big-endian everywhere. The decode checks run in the same order as in C, so both
// codecs give every golden vector the same rejection class (REQ-QUA-004).

import { cobsDecode, cobsEncode } from './cobs';
import { crc16 } from './crc16';

export const PKT_PRIMARY_HDR_LEN = 6;
export const PKT_TC_SEC_HDR_LEN = 2;
export const PKT_TM_SEC_HDR_LEN = 6;
export const PKT_CRC_LEN = 2;
export const PKT_MAX_LEN = 256;
export const PKT_TC_MIN_LEN = PKT_PRIMARY_HDR_LEN + PKT_TC_SEC_HDR_LEN + PKT_CRC_LEN;
export const PKT_TM_MIN_LEN = PKT_PRIMARY_HDR_LEN + PKT_TM_SEC_HDR_LEN + PKT_CRC_LEN;
export const APID_OBSW = 0x010;
export const SEQ_COUNT_MASK = 0x3fff;

export type PacketType = 'TM' | 'TC';

export interface Packet {
  type: PacketType;
  apid: number;
  seqCount: number;
  service: number;
  subtype: number;
  /** TM only: on-board time, ms since boot (0 for TC). */
  timeMs: number;
  /** Application data. */
  data: Uint8Array;
}

export interface DecodedPacket extends Packet {
  /** Raw header bytes 0-1 and 2-3, echoed by verification reports. */
  packetId: number;
  seqCtrl: number;
}

export type PacketError = 'cobs' | 'too_long' | 'too_short' | 'length' | 'crc' | 'header' | 'apid';

export type DecodeResult = { ok: true; packet: DecodedPacket } | { ok: false; error: PacketError };

const be16 = (b: Uint8Array, at: number): number => (b[at] << 8) | b[at + 1];
const be32 = (b: Uint8Array, at: number): number =>
  ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];

export function encodePacket(p: Packet): Uint8Array {
  const sec = p.type === 'TC' ? PKT_TC_SEC_HDR_LEN : PKT_TM_SEC_HDR_LEN;
  const total = PKT_PRIMARY_HDR_LEN + sec + p.data.length + PKT_CRC_LEN;
  if (p.apid < 0 || p.apid > 0x7ff) throw new RangeError(`APID out of range: ${p.apid}`);
  if (p.seqCount < 0 || p.seqCount > SEQ_COUNT_MASK) throw new RangeError(`sequence count out of range`);
  if (total > PKT_MAX_LEN) throw new RangeError(`packet too long: ${total} bytes`);

  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  v.setUint16(0, (p.type === 'TC' ? 0x1000 : 0) | 0x0800 | p.apid);
  v.setUint16(2, 0xc000 | p.seqCount);
  v.setUint16(4, total - PKT_PRIMARY_HDR_LEN - 1);
  out[6] = p.service;
  out[7] = p.subtype;
  if (p.type === 'TM') v.setUint32(8, p.timeMs >>> 0);
  out.set(p.data, PKT_PRIMARY_HDR_LEN + sec);
  v.setUint16(total - PKT_CRC_LEN, crc16(out.subarray(0, total - PKT_CRC_LEN)));
  return out;
}

/** Packet -> COBS -> 0x00 delimiter. */
export function encodeFrame(p: Packet): Uint8Array {
  const enc = cobsEncode(encodePacket(p));
  const frame = new Uint8Array(enc.length + 1);
  frame.set(enc);
  return frame;
}

export function decodePacket(pkt: Uint8Array): DecodeResult {
  const len = pkt.length;
  if (len < PKT_PRIMARY_HDR_LEN + PKT_CRC_LEN) return { ok: false, error: 'too_short' };
  const packetId = be16(pkt, 0);
  const seqCtrl = be16(pkt, 2);
  if (PKT_PRIMARY_HDR_LEN + be16(pkt, 4) + 1 !== len) return { ok: false, error: 'length' };
  if (crc16(pkt) !== 0) return { ok: false, error: 'crc' };
  if ((packetId & 0xe000) !== 0 || (packetId & 0x0800) === 0 || (seqCtrl & 0xc000) !== 0xc000) {
    return { ok: false, error: 'header' };
  }
  const type: PacketType = packetId & 0x1000 ? 'TC' : 'TM';
  const minLen = type === 'TC' ? PKT_TC_MIN_LEN : PKT_TM_MIN_LEN;
  if (len < minLen) return { ok: false, error: 'too_short' };
  const sec = type === 'TC' ? PKT_TC_SEC_HDR_LEN : PKT_TM_SEC_HDR_LEN;
  return {
    ok: true,
    packet: {
      type,
      apid: packetId & 0x7ff,
      seqCount: seqCtrl & SEQ_COUNT_MASK,
      service: pkt[6],
      subtype: pkt[7],
      timeMs: type === 'TM' ? be32(pkt, 8) : 0,
      data: pkt.slice(PKT_PRIMARY_HDR_LEN + sec, len - PKT_CRC_LEN),
      packetId,
      seqCtrl,
    },
  };
}

/**
 * Decode a frame (delimiter removed). `acceptApid` = null accepts any APID (the ground
 * listens to everything); a number rejects other APIDs with 'apid', as the firmware does.
 */
export function decodeFrame(frame: Uint8Array, acceptApid: number | null): DecodeResult {
  const c = cobsDecode(frame, PKT_MAX_LEN);
  if (!c.ok) return { ok: false, error: c.error === 'too_long' ? 'too_long' : 'cobs' };
  const r = decodePacket(c.data);
  if (r.ok && acceptApid !== null && r.packet.apid !== acceptApid) return { ok: false, error: 'apid' };
  return r;
}
